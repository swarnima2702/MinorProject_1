/** Coupon checks shared by the public "Apply coupon" button and the server-side price quote. */
import { Coupon } from "../models/index.js";
import { couponDiscount, nonNegative } from "../core/plans.js";
import { round2 } from "../lib/body.js";

const invalid = (message, amount) => ({ valid: false, message, code: null, discount: 0, finalAmount: amount });

/** Codes are saved in UPPERCASE (the migration upper-cases old ones), so this is case-insensitive. */
export async function findByCode(rawCode) {
  const code = String(rawCode ?? "").trim().toUpperCase();
  if (!code) return null;
  return Coupon.findOne({ code }).lean();
}

/** @returns {{valid, message, code, discountType, discountValue, discount, finalAmount}} */
export async function check(rawCode, planType, amount) {
  const code = String(rawCode ?? "").trim().toUpperCase();
  const plan = String(planType ?? "").trim() === "" ? "all" : String(planType).trim().toLowerCase();
  if (!code) return invalid("Enter a coupon code", amount);
  if (amount == null || !(amount > 0)) return invalid("Invalid amount", amount);

  const c = await findByCode(code);
  if (!c) return invalid("Coupon not found", amount);

  const applies = String(c.applies_to ?? "all").toLowerCase();
  if (applies !== "all" && applies !== plan) return invalid("Coupon not applicable to this plan", amount);
  if (!c.is_active) return invalid("Coupon is inactive", amount);

  const now = new Date();
  if (c.valid_from && c.valid_from > now) return invalid("Coupon not yet active", amount);
  if (c.valid_until && c.valid_until < now) return invalid("Coupon expired", amount);
  if (c.max_uses != null && (c.used_count ?? 0) >= c.max_uses) return invalid("Coupon limit reached", amount);

  const min = round2(c.min_amount ?? 0);
  if (amount < min) return invalid(`Minimum order ₹${min.toFixed(2)} required`, amount);

  const type = c.discount_type || "percent";
  const value = round2(c.discount_value ?? 0);
  const discount = couponDiscount(amount, type, value);
  return {
    valid: true,
    message: "Coupon applied!",
    code: c.code,
    discountType: type,
    discountValue: value,
    discount,
    finalAmount: nonNegative(amount - discount),
  };
}

export async function markUsed(code) {
  if (!code || !String(code).trim()) return;
  await Coupon.updateOne({ code: String(code).trim().toUpperCase() }, { $inc: { used_count: 1 } });
}

/** JSON for POST /api/coupons/validate — same keys as coupons.php. */
export function toJson(c) {
  const out = { valid: c.valid };
  if (c.valid) {
    out.code = c.code;
    out.discount_type = c.discountType;
    out.discount_value = c.discountValue;
    out.discount_amount = c.discount;
    out.final_amount = c.finalAmount;
  }
  out.message = c.message;
  return out;
}
