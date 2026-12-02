import { makeModel, uniqueWhenString } from "./base.js";

/** Accounts. Passwords are bcrypt hashes — the $2y$ hashes from PHP still verify. */
export const User = makeModel(
  "User",
  "users",
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    password: { type: String, default: null }, // null for Google-only accounts
    name: { type: String, required: true },
    google_id: { type: String, default: null },
    created_at: { type: Date, default: Date.now },
    is_admin: { type: Boolean, default: false },
    referral_code: { type: String, default: null },
    referred_by: { type: Number, default: null },
    payout_lock: { type: Date, default: null }, // short lock so two payout clicks can't both pass
  },
  {
    indexes: [
      [{ email: 1 }, { unique: true }],
      uniqueWhenString("google_id"),
      uniqueWhenString("referral_code"),
      [{ referred_by: 1 }, {}],
    ],
  },
);
