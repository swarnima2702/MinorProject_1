import { makeModel } from "./base.js";

/** Commission earned by a referrer (or a manual admin adjustment, which can be negative). */
export const ReferralEarning = makeModel(
  "ReferralEarning",
  "referral_earnings",
  {
    user_id: { type: Number, required: true },
    referred_user_id: { type: Number, default: null },
    subscription_id: { type: Number, default: null },
    amount: { type: Number, required: true },
    status: { type: String, enum: ["pending", "completed"], default: "completed" },
    created_at: { type: Date, default: Date.now },
    description: { type: String, default: null },
    adjusted_by_admin_id: { type: Number, default: null },
    is_admin_adjustment: { type: Boolean, default: false },
  },
  {
    indexes: [
      [{ user_id: 1, created_at: -1 }, {}],
      // one commission per paid subscription, enforced by the database
      [{ subscription_id: 1 }, { unique: true, partialFilterExpression: { subscription_id: { $type: "number" } } }],
    ],
  },
);

/** Payout requests from partners. */
export const Withdrawal = makeModel(
  "Withdrawal",
  "withdrawals",
  {
    user_id: { type: Number, required: true },
    amount: { type: Number, required: true },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    transaction_id: { type: String, default: null },
    screenshot_url: { type: String, default: null },
    requested_at: { type: Date, default: Date.now },
    processed_at: { type: Date, default: null },
    notes: { type: String, default: null },
  },
  { indexes: [[{ user_id: 1, status: 1 }, {}], [{ requested_at: -1 }, {}]] },
);
