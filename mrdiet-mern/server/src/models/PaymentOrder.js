import { makeModel } from "./base.js";

/** Every gateway order we created, so verify/webhooks only trust orders we know (new — PHP had none). */
export const PaymentOrder = makeModel(
  "PaymentOrder",
  "payment_orders",
  {
    order_id: { type: String, required: true },
    user_id: { type: Number, required: true },
    subscription_id: { type: Number, default: null },
    gateway: { type: String, required: true },
    amount: { type: Number, required: true },
    status: { type: String, default: "created" }, // created | paid
    payment_id: { type: String, default: null },
    created_at: { type: Date, default: Date.now },
    paid_at: { type: Date, default: null },
  },
  { indexes: [[{ order_id: 1 }, { unique: true }], [{ subscription_id: 1, status: 1 }, {}]] },
);
