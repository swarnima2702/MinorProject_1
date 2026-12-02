/**
 * Replaces cron/send_reminders.php + cron/trigger.php. Runs inside the Node app
 * every 5 minutes (Indian time) — no Hostinger cron job or secret URL needed.
 */
import cron from "node-cron";
import { config } from "../config.js";
import { NotificationLog, NotificationPreference, Profile } from "../models/index.js";
import { addDays, daysBetween, hhmmss, minutesOf, ymd } from "../lib/dates.js";
import * as oneSignal from "./onesignal.js";

const MEALS = [
  { column: "breakfast_time", type: "breakfast", title: "🍳 Breakfast Time", body: "Your breakfast is ready! Don't skip the most important meal of the day." },
  { column: "lunch_time", type: "lunch", title: "🥗 Lunch Time", body: "It's lunch time! Check your diet plan for today's meal." },
  { column: "dinner_time", type: "dinner", title: "🍽️ Dinner Time", body: "Time for a healthy dinner. Follow your meal plan!" },
];

/** Send once per (user, type, day, slot): the unique index on notification_logs makes this race-free. */
async function notifyOnce(userId, player, type, date, slot, title, body, url) {
  try {
    await NotificationLog.create({ user_id: userId, type, sent_date: date, sent_time: slot });
  } catch (err) {
    if (err?.code === 11000) return; // already sent
    throw err;
  }
  const r = await oneSignal.send(player, title, body, url);
  if (r.success) console.log(`${type} reminder sent to user ${userId}`);
  else await NotificationLog.deleteOne({ user_id: userId, type, sent_date: date, sent_time: slot }); // retry next run
}

/** @param now a Date (tests pass a fixed one) */
export async function sendDue(now = new Date()) {
  const date = ymd(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const dashboard = `${config.publicUrl}/dashboard`;

  const prefs = await NotificationPreference.find({ onesignal_player_id: { $type: "string", $ne: "" }, notifications_paused: { $ne: true } }).lean();
  const profiles = new Map(
    (await Profile.find({ user_id: { $in: prefs.map((p) => p.user_id) } }, { user_id: 1, gender: 1, cycle_length: 1, last_period_start: 1 }).lean()).map(
      (p) => [p.user_id, p],
    ),
  );

  for (const u of prefs) {
    const player = u.onesignal_player_id;

    // 💧 Water — every N minutes inside the user's window
    if (u.water_reminder_enabled) {
      const start = minutesOf(u.water_reminder_start, 8 * 60);
      const end = minutesOf(u.water_reminder_end, 22 * 60);
      const interval = Math.max(1, u.water_reminder_interval ?? 60);
      if (nowMinutes >= start && nowMinutes <= end && nowMinutes % interval === 0) {
        await notifyOnce(u.user_id, player, "water", date, hhmmss(nowMinutes), "💧 Water Reminder",
          "Time to drink a glass of water! Stay hydrated for your health goals.", dashboard);
      }
    }

    // 🍽 Meals — in the 5 minutes before each meal time
    if (u.meal_reminder_enabled) {
      for (const meal of MEALS) {
        const mealMinutes = minutesOf(u[meal.column], -1);
        if (mealMinutes >= 0 && nowMinutes >= mealMinutes - 5 && nowMinutes <= mealMinutes) {
          await notifyOnce(u.user_id, player, meal.type, date, hhmmss(mealMinutes), meal.title, meal.body, dashboard);
        }
      }
    }

    // 🌸 Period — once at 9 AM when the next period is within N days
    const p = profiles.get(u.user_id);
    const gender = String(p?.gender ?? "").trim().toLowerCase();
    if (u.period_reminder_enabled && (gender === "women" || gender === "female") && p?.last_period_start && now.getHours() === 9) {
      const cycle = Math.max(1, p.cycle_length ?? 28);
      let next = addDays(p.last_period_start, cycle);
      while (next < date) next = addDays(next, cycle);
      const daysUntil = daysBetween(date, next);
      if (daysUntil <= (u.period_reminder_days_before ?? 2)) {
        const when = daysUntil === 0 ? "today" : daysUntil === 1 ? "tomorrow" : `in ${daysUntil} days`;
        await notifyOnce(u.user_id, player, "period", date, "09:00:00", "🌸 Period Reminder",
          `Your period is expected ${when}. Stay prepared and take care!`, `${config.publicUrl}/period-tracker`);
      }
    }
  }
}

let task = null;

export function startReminders() {
  if (!config.remindersEnabled || task) return;
  task = cron.schedule(
    "*/5 * * * *",
    async () => {
      try {
        if (!(await oneSignal.configured())) return; // nothing to send with
        await sendDue(new Date());
      } catch (err) {
        console.error("Reminder run failed:", err);
      }
    },
    { timezone: config.timezone, name: "reminders" },
  );
  console.log(`Reminders scheduled every 5 minutes (${config.timezone})`);
}

export function stopReminders() {
  task?.stop();
  task = null;
}
