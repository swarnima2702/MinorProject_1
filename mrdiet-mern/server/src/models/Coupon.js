import { makeModel } from "./base.js";

/** Discount codes. Codes are stored in UPPERCASE and matched case-insensitively. */
export const Coupon = makeModel(
  "Coupon",
  "coupons",
  {
    code: { type: String, required: true, uppercase: true, trim: true },
    discount_type: { type: String, enum: ["percent", "fixed"], default: "percent" },
    discount_value: { type: Number, default: 0 },
    max_uses: { type: Number, default: null },
    used_count: { type: Number, default: 0 },
    min_amount: { type: Number, default: 0 },
    applies_to: { type: String, default: "all" },
    valid_from: { type: Date, default: null },
    valid_until: { type: Date, default: null },
    is_active: { type: Boolean, default: true },
    created_at: { type: Date, default: Date.now },
  },
  { indexes: [[{ code: 1 }, { unique: true }]] },
);
