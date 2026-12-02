/**
 * The ONLY place a subscription becomes "completed". Called after a gateway
 * confirms payment, for ₹0 checkouts, and by admins — never directly by the
 * browser. Safe to call twice: the status flip is a single atomic update, so the
 * second call finds nothing to change and does nothing.
 */
import { Subscription } from "../models/index.js";
import { PAID_STATES } from "../core/plans.js";
import { today } from "../lib/dates.js";
import * as coupons from "./coupons.js";
import * as referrals from "./referrals.js";

/** @returns true if this call activated it, false if it was already active. */
export async function activate(subscriptionId, transactionId = null) {
  const set = { payment_status: "completed" };
  if (transactionId) set.transaction_id = transactionId;
  const sub = await Subscription.findOneAndUpdate(
    { _id: subscriptionId, payment_status: { $nin: PAID_STATES } },
    { $set: set },
    { returnDocument: "after" },
  ).lean();
  if (!sub) return false;

  // Upgrade: close the old plan only now that the new one is paid for
  // (PHP closed it before payment, so an abandoned checkout lost the old plan).
  if (sub.replaces_subscription_id != null) {
    await Subscription.updateOne(
      { _id: sub.replaces_subscription_id, user_id: sub.user_id },
      { $set: { payment_status: "upgraded", end_date: today() } },
    );
  }
  await coupons.markUsed(sub.coupon_code);
  await referrals.processCommission(sub._id, sub.user_id, sub.plan_type, sub.amount);
  return true;
}
