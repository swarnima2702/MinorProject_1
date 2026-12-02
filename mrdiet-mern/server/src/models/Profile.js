import { makeModel, Mixed } from "./base.js";

/** One health profile per user. extended_data holds the full Get Started form. */
export const Profile = makeModel(
  "Profile",
  "profiles",
  {
    user_id: { type: Number, required: true },
    name: { type: String, default: "" },
    email: { type: String, default: "" },
    age: { type: Number, default: 0 },
    gender: { type: String, default: "" },
    height: { type: Number, default: 0 },
    weight: { type: Number, default: 0 },
    goal: { type: String, default: "" },
    activity_level: { type: String, default: "" },
    dietary_restrictions: { type: Mixed, default: [] },
    allergies: { type: String, default: "" },
    meal_preference: { type: String, default: "" },
    extended_data: { type: Mixed, default: {} },
    created_at: { type: Date, default: Date.now },
    bmi: { type: Number, default: null },
    cycle_length: { type: Number, default: 28 },
    period_duration: { type: Number, default: 5 },
    last_period_start: { type: String, default: null }, // "YYYY-MM-DD"
  },
  { indexes: [[{ user_id: 1 }, { unique: true }]] },
);
