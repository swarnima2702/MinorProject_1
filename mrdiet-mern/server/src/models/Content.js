import { makeModel } from "./base.js";

/** The key/value settings the admin panel edits (prices, gateway keys, toggles, logos …). */
export const Setting = makeModel(
  "Setting",
  "settings",
  {
    setting_key: { type: String, required: true },
    setting_value: { type: String, default: null },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ setting_key: 1 }, { unique: true }]] },
);

/** CMS pages (privacy policy, terms …). */
export const Page = makeModel(
  "Page",
  "pages",
  {
    slug: { type: String, required: true },
    title: { type: String, required: true },
    content: { type: String, default: "" },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ slug: 1 }, { unique: true }]] },
);

/** Admin-entered BMI / calorie targets per profile. */
export const HealthMetric = makeModel(
  "HealthMetric",
  "health_metrics",
  {
    profile_id: { type: Number, required: true },
    bmi: { type: Number, default: null },
    target_calories: { type: Number, default: null },
    calculated_bmi: { type: Number, default: null },
    calculated_calories: { type: Number, default: null },
    last_updated: { type: Date, default: Date.now },
    updated_by_admin: { type: Boolean, default: false },
    notes: { type: String, default: null },
  },
  { indexes: [[{ profile_id: 1 }, { unique: true }]] },
);
