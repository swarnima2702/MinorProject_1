/**
 * Works out what a plan costs RIGHT NOW for this user — on the server.
 * (In the PHP version the browser sent the amount and the backend trusted it.)
 */
import { Profile, Subscription, User } from "../models/index.js";
import * as plans from "../core/plans.js";
import * as settings from "./settings.js";
import * as coupons from "./coupons.js";
import { addDays, today } from "../lib/dates.js";
import { round2 } from "../lib/body.js";
import { row } from "../lib/serialize.js";

export async function planPrice(planType) {
  const key = plans.priceKey(planType);
  if (!key) return 0;
  return round2(await settings.getNumber(key, plans.defaultPrice(planType)));
}

/** Adds profile_name / user_name like the SQL JOIN did. */
export async function withNames(subs) {
  const list = Array.isArray(subs) ? subs : [subs];
  const [profiles, users] = await Promise.all([
    Profile.find({ _id: { $in: list.map((s) => s.profile_id) } }, { name: 1 }).lean(),
    User.find({ _id: { $in: list.map((s) => s.user_id) } }, { name: 1 }).lean(),
  ]);
  const pName = new Map(profiles.map((p) => [p._id, p.name]));
  const uName = new Map(users.map((u) => [u._id, u.name]));
  const out = list.map((s) => ({ ...row(s), profile_name: pName.get(s.profile_id) ?? null, user_name: uName.get(s.user_id) ?? null }));
  return Array.isArray(subs) ? out : out[0];
}

/** The user's current paid plan (raw document) or null. */
export function findActive(userId) {
  return Subscription.findOne({ user_id: userId, payment_status: "completed", end_date: { $gte: today() } })
    .sort({ start_date: -1, _id: -1 })
    .lean();
}

/** Active plan as API JSON (with profile_name / user_name) or null. */
export async function activeSubscription(userId) {
  const sub = await findActive(userId);
  return sub ? withNames(sub) : null;
}

export async function quote(userId, planType, couponCode) {
  const plan = plans.normalize(planType);
  const todayStr = today();
  const base = await planPrice(plan);
  const days = plans.days(plan);
  const current = await findActive(userId);

  let mode = "new";
  let credit = 0;
  let startBase = todayStr;
  let replaces = null;
  let blocked = false;
  let message = "No active plan — full price applies.";
  let daysRem = 0;

  if (current) {
    const curTier = plans.tier(current.plan_type);
    const newTier = plans.tier(plan);
    const curEnd = current.end_date;
    daysRem = plans.daysRemaining(todayStr, curEnd);
    if (newTier === curTier) {
      mode = "renew";
      if (curEnd && curEnd > todayStr) startBase = curEnd;
      message = `Renewal — your access will extend by ${days} day(s) after the current period.`;
    } else if (newTier < curTier) {
      mode = "downgrade";
      blocked = true;
      message = `Downgrade not allowed mid-cycle. Your ${current.plan_type} plan is active till ${curEnd}.`;
    } else {
      mode = "upgrade";
      credit = plans.prorataCredit(round2(current.amount), current.plan_days || 1, daysRem);
      replaces = current._id;
      message = `Upgrade — ₹${credit.toFixed(2)} credit from your remaining ${daysRem} day(s) applied.`;
    }
  }

  // Coupon is measured against the full plan price (same as the checkout page shows it).
  let discount = 0;
  let appliedCoupon = null;
  if (couponCode && String(couponCode).trim()) {
    const c = await coupons.check(couponCode, plan, base);
    if (c.valid) {
      discount = c.discount;
      appliedCoupon = c.code;
    }
  }
  const finalAmount = plans.nonNegative(base - credit - discount);
  return {
    mode,
    planType: plan,
    basePrice: base,
    credit,
    discount,
    finalAmount,
    days,
    startBase,
    endDate: addDays(startBase, days),
    replacesSubscriptionId: replaces,
    couponCode: appliedCoupon,
    blocked,
    message,
    current,
    daysRemaining: daysRem,
  };
}

/** JSON for GET /api/subscriptions/preview — same keys as subscriptions.php?action=preview_change. */
export async function preview(userId, newPlan) {
  const q = await quote(userId, newPlan, null);
  const out = { mode: q.mode, current_plan: q.current ? q.current.plan_type : null };
  if (q.replacesSubscriptionId != null) out.current_sub_id = q.replacesSubscriptionId;
  out.new_plan = q.planType;
  if (q.current) out.current_end = q.current.end_date;
  out.new_price = q.basePrice;
  out.credit = q.credit;
  out.final_amount = q.finalAmount;
  out.days_remaining = q.daysRemaining;
  if (q.blocked) out.blocked = true;
  out.message = q.message;
  return out;
}
