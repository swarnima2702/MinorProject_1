/**
 * Plan rules shared by checkout, admin and payments (pure functions, no DB).
 * Ported from plan_tier(), plan_days_for(), plan_price() and the coupon maths in PHP.
 */
import { round2 } from "../lib/body.js";
import { daysBetween } from "../lib/dates.js";

/** Payment statuses that count as "paid" (same list PHP used). */
export const PAID_STATES = ["completed", "active", "paid", "success", "captured"];
export const isPaid = (status) => PAID_STATES.includes(String(status ?? "").toLowerCase());

export const normalize = (planType) => String(planType ?? "").trim().toLowerCase();

export const isPurchasable = (planType) => ["daily", "weekly", "monthly"].includes(normalize(planType));

export function days(planType) {
  const t = normalize(planType);
  if (t.includes("monthly")) return 30;
  if (t.includes("weekly")) return 7;
  if (t.includes("daily")) return 1;
  if (t.includes("trial")) return 1;
  return 0;
}

/** Higher = better. trial 0, daily 1, weekly 2, monthly 3. */
export function tier(planType) {
  const t = normalize(planType);
  if (t.includes("monthly")) return 3;
  if (t.includes("weekly")) return 2;
  if (t.includes("daily")) return 1;
  return 0;
}

/** Settings key holding the live price, or null for trial/unknown. */
export function priceKey(planType) {
  const t = normalize(planType);
  if (t.includes("monthly")) return "priceMonthly";
  if (t.includes("weekly")) return "priceWeekly";
  if (t.includes("daily")) return "priceDaily";
  return null;
}

export function defaultPrice(planType) {
  const t = normalize(planType);
  if (t.includes("monthly")) return 1999;
  if (t.includes("weekly")) return 599;
  if (t.includes("daily")) return 99;
  return 0;
}

export function commissionKey(planType) {
  const t = normalize(planType);
  if (t.includes("monthly")) return "referralCommissionMonthly";
  if (t.includes("weekly")) return "referralCommissionWeekly";
  if (t.includes("daily")) return "referralCommissionDaily";
  return "referralCommissionWeekly"; // PHP fallback for custom names
}

/** Whole days left on a plan, counting from today (0 if it already ended). */
export function daysRemaining(today, endDate) {
  if (!endDate || endDate < today) return 0;
  return daysBetween(today, endDate);
}

/** Unused value of the current plan, credited on upgrade. */
export function prorataCredit(paidAmount, planDays, remaining) {
  const total = Math.max(1, planDays || 1);
  return round2((Number(paidAmount) * remaining) / total);
}

/** Coupon discount on `amount`; never more than the amount itself, never negative. */
export function couponDiscount(amount, discountType, discountValue) {
  let discount =
    String(discountType).toLowerCase() === "percent"
      ? round2((Number(amount) * Number(discountValue)) / 100)
      : round2(discountValue);
  if (discount > amount) discount = round2(amount);
  if (discount < 0) discount = 0;
  return discount;
}

export const nonNegative = (v) => (v < 0 ? 0 : round2(v));

/** Referral commission: fixed rupees, or a percentage of what the friend paid. */
export function commission(commissionType, value, paidAmount) {
  if (!(value > 0)) return 0;
  if (String(commissionType).toLowerCase() === "percentage") return round2((Number(paidAmount) * value) / 100);
  return round2(value);
}
