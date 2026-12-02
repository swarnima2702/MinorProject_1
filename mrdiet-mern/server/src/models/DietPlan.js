import { makeModel, Mixed } from "./base.js";

/** One row per plan day. meal_plan is the AI's JSON (was the meal_json text column). */
export const DailyDietPlan = makeModel(
  "DailyDietPlan",
  "daily_diet_plans",
  {
    subscription_id: { type: Number, required: true },
    day_number: { type: Number, required: true },
    plan_date: { type: String, required: true }, // "YYYY-MM-DD"
    meal_plan: { type: Mixed, default: null },
    is_unlocked: { type: Boolean, default: false },
    unlocked_at: { type: Date, default: null },
    user_name: { type: String, default: null },
    meal_changes_count: { type: Number, default: 0 },
  },
  { indexes: [[{ subscription_id: 1, day_number: 1 }, { unique: true }]] },
);

/** Daily check-in (weight, mood, notes). */
export const DailyLog = makeModel(
  "DailyLog",
  "daily_logs",
  {
    subscription_id: { type: Number, required: true },
    day_number: { type: Number, required: true },
    weight_log: { type: Number, default: null },
    mood_log: { type: String, default: null },
    notes: { type: String, default: null },
    created_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ subscription_id: 1, day_number: 1 }, { unique: true }]] },
);

/** "Your next day unlocks in …" timers. */
export const GenerationTimer = makeModel(
  "GenerationTimer",
  "generation_timers",
  {
    subscription_id: { type: Number, required: true },
    day_number: { type: Number, required: true },
    unlock_at: { type: Date, required: true },
    created_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ subscription_id: 1, day_number: 1 }, { unique: true }]] },
);
