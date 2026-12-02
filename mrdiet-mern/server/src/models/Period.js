import { makeModel, Mixed } from "./base.js";

/** One row per user per day in the period tracker. */
export const PeriodLog = makeModel(
  "PeriodLog",
  "period_logs",
  {
    user_id: { type: Number, required: true },
    profile_id: { type: Number, required: true },
    log_date: { type: String, required: true }, // "YYYY-MM-DD"
    is_period_day: { type: Boolean, default: false },
    flow_level: { type: String, default: null },
    symptoms: { type: Mixed, default: null },
    mood: { type: String, default: null },
    notes: { type: String, default: null },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ user_id: 1, log_date: 1 }, { unique: true }]] },
);
