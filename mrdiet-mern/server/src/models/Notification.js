import { makeModel } from "./base.js";

/** Reminder settings + the OneSignal device id, one row per user. Times are "HH:mm:ss". */
export const NotificationPreference = makeModel(
  "NotificationPreference",
  "notification_preferences",
  {
    user_id: { type: Number, required: true },
    onesignal_player_id: { type: String, default: null },
    water_reminder_enabled: { type: Boolean, default: false },
    water_reminder_interval: { type: Number, default: 60 },
    water_reminder_start: { type: String, default: "08:00:00" },
    water_reminder_end: { type: String, default: "22:00:00" },
    meal_reminder_enabled: { type: Boolean, default: false },
    breakfast_time: { type: String, default: "08:00:00" },
    lunch_time: { type: String, default: "12:30:00" },
    dinner_time: { type: String, default: "19:00:00" },
    period_reminder_enabled: { type: Boolean, default: false },
    period_reminder_days_before: { type: Number, default: 2 },
    notifications_paused: { type: Boolean, default: false },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ user_id: 1 }, { unique: true }]] },
);

/** Which reminders were already sent, so each one goes out once per slot. */
export const NotificationLog = makeModel(
  "NotificationLog",
  "notification_logs",
  {
    user_id: { type: Number, required: true },
    type: { type: String, required: true },
    sent_date: { type: String, required: true }, // "YYYY-MM-DD"
    sent_time: { type: String, required: true }, // "HH:mm:ss"
    created_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ user_id: 1, type: 1, sent_date: 1, sent_time: 1 }, { unique: true }]] },
);
