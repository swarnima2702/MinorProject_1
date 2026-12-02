import { makeModel } from "./base.js";

/**
 * A plan a user bought (or got as a trial / from an admin).
 * payment_status "completed" = active and paid. A paid plan is created as
 * "pending" and only becomes "completed" through SubscriptionActivator.
 */
export const Subscription = makeModel(
  "Subscription",
  "subscriptions",
  {
    user_id: { type: Number, required: true },
    profile_id: { type: Number, required: true },
    plan_type: { type: String, required: true },
    plan_days: { type: Number, required: true },
    start_date: { type: Date, default: Date.now },
    end_date: { type: String, required: true }, // "YYYY-MM-DD"
    amount: { type: Number, required: true },
    payment_method: { type: String, required: true },
    payment_status: { type: String, default: "pending" },
    transaction_id: { type: String, default: null },
    admin_note: { type: String, default: null },
    status: { type: String, enum: ["active", "expired", "cancelled"], default: "active" },
    coupon_code: { type: String, default: null },
    replaces_subscription_id: { type: Number, default: null },
  },
  {
    indexes: [
      [{ user_id: 1, payment_status: 1, end_date: -1 }, {}],
      [{ payment_status: 1, start_date: -1 }, {}],
      [{ start_date: -1 }, {}],
    ],
  },
);
