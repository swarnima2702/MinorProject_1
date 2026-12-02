/** processReferralCommission() from subscriptions.php — one commission per paid subscription. */
import { ReferralEarning, Subscription, User } from "../models/index.js";
import * as settings from "./settings.js";
import { commission, commissionKey, PAID_STATES } from "../core/plans.js";
import { isDuplicateKey } from "../lib/errors.js";

export async function processCommission(subscriptionId, buyerUserId, planType, amountPaid) {
  if (!(amountPaid > 0)) return; // free / 100%-coupon plans earn nothing
  const buyer = await User.findById(buyerUserId, { referred_by: 1 }).lean();
  const referredBy = buyer?.referred_by;
  if (referredBy == null || referredBy === buyerUserId) return;
  if (await ReferralEarning.exists({ subscription_id: subscriptionId })) return;
  if ((await settings.get("referralEnabled", "0")) !== "1") return;

  const value = await settings.getNumber(commissionKey(planType), 0);
  const amount = commission(await settings.get("referralCommissionType", "fixed"), value, amountPaid);
  if (amount > 0) {
    try {
      await ReferralEarning.create({
        user_id: referredBy,
        referred_user_id: buyerUserId,
        subscription_id: subscriptionId,
        amount,
        status: "pending",
      });
    } catch (err) {
      if (!isDuplicateKey(err)) throw err; // a parallel call already paid this one
    }
  }
}

/** Back-fills commissions for a referrer's paid referrals that were missed (partner.php "stats"). */
export async function backfill(referrerId) {
  const referees = await User.find({ referred_by: referrerId }, { _id: 1 }).lean();
  if (referees.length === 0) return;
  const subs = await Subscription.find(
    { user_id: { $in: referees.map((u) => u._id) }, payment_status: { $in: PAID_STATES } },
    { user_id: 1, plan_type: 1, amount: 1 },
  ).lean();
  if (subs.length === 0) return;
  const paidOut = new Set(
    (await ReferralEarning.find({ subscription_id: { $in: subs.map((s) => s._id) } }, { subscription_id: 1 }).lean()).map(
      (e) => e.subscription_id,
    ),
  );
  for (const s of subs) {
    if (!paidOut.has(s._id)) await processCommission(s._id, s.user_id, s.plan_type, s.amount);
  }
}
