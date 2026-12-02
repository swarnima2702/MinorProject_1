/** Was notifications.php — reminder preferences and device registration. */
import { Router } from "express";
import { config } from "../config.js";
import { NotificationPreference } from "../models/index.js";
import { upsert } from "../db.js";
import { ApiError } from "../lib/errors.js";
import { int, str, text, truthy } from "../lib/body.js";
import { normalizeTime } from "../lib/dates.js";
import { row } from "../lib/serialize.js";
import * as oneSignal from "../services/onesignal.js";

const router = Router();
const FLAGS = ["water_reminder_enabled", "meal_reminder_enabled", "period_reminder_enabled", "notifications_paused"];

function time(body, field, def) {
  const t = normalizeTime(text(body, field, def));
  if (!t) throw ApiError.badRequest(`Invalid time for ${field}`);
  return t;
}

router.get("/preferences", async (req, res) => {
  const p = await NotificationPreference.findOne({ user_id: req.user.id }).lean();
  if (!p) {
    return res.json({
      user_id: req.user.id,
      onesignal_player_id: null,
      water_reminder_enabled: false,
      water_reminder_interval: 60,
      water_reminder_start: "08:00:00",
      water_reminder_end: "22:00:00",
      meal_reminder_enabled: false,
      breakfast_time: "08:00:00",
      lunch_time: "12:30:00",
      dinner_time: "19:00:00",
      period_reminder_enabled: false,
      period_reminder_days_before: 2,
      notifications_paused: false,
    });
  }
  const out = row(p);
  for (const f of FLAGS) out[f] = Boolean(p[f]);
  res.json(out);
});

router.post("/preferences", async (req, res) => {
  const b = req.body ?? {};
  const interval = int(b, "water_reminder_interval", 60);
  if (interval < 15 || interval > 480) throw ApiError.badRequest("Water reminder interval must be 15–480 minutes");
  await upsert(
    NotificationPreference,
    { user_id: req.user.id },
    {
      $set: {
        water_reminder_enabled: truthy(b, "water_reminder_enabled"),
        water_reminder_interval: interval,
        water_reminder_start: time(b, "water_reminder_start", "08:00:00"),
        water_reminder_end: time(b, "water_reminder_end", "22:00:00"),
        meal_reminder_enabled: truthy(b, "meal_reminder_enabled"),
        breakfast_time: time(b, "breakfast_time", "08:00:00"),
        lunch_time: time(b, "lunch_time", "12:30:00"),
        dinner_time: time(b, "dinner_time", "19:00:00"),
        period_reminder_enabled: truthy(b, "period_reminder_enabled"),
        period_reminder_days_before: int(b, "period_reminder_days_before", 2),
        notifications_paused: truthy(b, "notifications_paused"),
        updated_at: new Date(),
      },
    },
  );
  res.json({ success: true, message: "Preferences saved" });
});

router.post("/device", async (req, res) => {
  const playerId = str(req.body, "player_id");
  if (!playerId || !playerId.trim()) throw ApiError.badRequest("player_id is required");
  await upsert(
    NotificationPreference,
    { user_id: req.user.id },
    { $set: { onesignal_player_id: playerId.trim(), updated_at: new Date() } },
  );
  res.json({ success: true, message: "Device registered" });
});

router.delete("/device", async (req, res) => {
  await NotificationPreference.updateOne({ user_id: req.user.id }, { $set: { onesignal_player_id: null } });
  res.json({ success: true, message: "Device unregistered" });
});

router.post("/test", async (req, res) => {
  const p = await NotificationPreference.findOne({ user_id: req.user.id }, { onesignal_player_id: 1 }).lean();
  if (!p?.onesignal_player_id) {
    throw ApiError.notFound("No device registered for this user. Please enable notifications first.");
  }
  const r = await oneSignal.send(
    p.onesignal_player_id,
    "✅ Test Notification",
    "Notifications are working! You will receive reminders as configured.",
    `${config.publicUrl}/dashboard`,
  );
  if (r.success) return res.json({ success: true, message: "Test notification sent" });
  throw new ApiError(400, "OneSignal Error", { details: r.error, code: r.code });
});

export default router;
