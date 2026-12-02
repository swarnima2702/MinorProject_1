/**
 * Null-safe readers for JSON request bodies. They mirror the PHP idioms the old
 * controllers used ($data['x'] ?? default, isset, !empty) AND they always return
 * plain strings/numbers — so a body like {"email": {"$ne": null}} can never turn
 * into a MongoDB operator (NoSQL injection).
 */

/** PHP isset(): key exists and is not null. */
export const has = (o, field) => o != null && typeof o === "object" && o[field] !== undefined && o[field] !== null;

export const str = (o, field, def = null) => {
  if (!has(o, field)) return def;
  const v = o[field];
  return typeof v === "object" ? JSON.stringify(v) : String(v);
};

/** Trimmed string, or default when missing/blank (PHP !empty()). */
export const text = (o, field, def = null) => {
  const v = str(o, field);
  return v === null || v.trim() === "" ? def : v.trim();
};

export const dbl = (o, field, def = null) => {
  if (!has(o, field)) return def;
  const v = o[field];
  if (typeof v === "number") return Number.isFinite(v) ? v : def;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v !== "string") return def;
  const s = v.trim();
  if (s === "") return def;
  const n = Number(s);
  return Number.isFinite(n) ? n : def;
};

export const lng = (o, field, def = null) => {
  const d = dbl(o, field, null);
  return d === null ? def : Math.floor(d);
};

export const int = lng;

/** Money with 2 decimals (rupees). */
export const money = (o, field, def = null) => {
  const d = dbl(o, field, null);
  return d === null ? def : round2(d);
};

/** PHP empty() inverted: false for missing, null, false, 0, "0", "", [] and {}. */
export const truthy = (o, field) => {
  if (!has(o, field)) return false;
  const v = o[field];
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return !(v === "" || v === "0" || v.toLowerCase() === "false");
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v).length > 0;
  return true;
};

/** Plain object (not array) or null. JSON strings are parsed. */
export const obj = (v) => {
  if (v == null) return null;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return typeof v === "object" && !Array.isArray(v) ? v : null;
};

/**
 * Round half-up (away from zero) to 2 decimals, like Java's BigDecimal HALF_UP,
 * without binary float surprises: 1.005 → 1.01, -2.675 → -2.68.
 */
export function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v === 0) return 0;
  const abs = Number(Math.abs(v).toFixed(10)); // trims float noise
  if (abs < 0.001) return 0; // (also avoids "1e-7"-style strings below)
  const r = Math.round(Number(`${abs}e2`)) / 100;
  return v < 0 && r !== 0 ? -r : r;
}

/** "104.8" → "104.80" (what PHP number_format / BigDecimal.toPlainString printed). */
export const fmt2 = (n) => round2(n).toFixed(2);
