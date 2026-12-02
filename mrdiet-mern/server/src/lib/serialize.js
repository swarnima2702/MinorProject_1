import { fmtDateTime } from "./dates.js";

/**
 * Flags the PHP API sent as 1/0 (MySQL tinyint). Stored as real booleans in
 * MongoDB, turned back into 1/0 here so pages comparing `=== 1` keep working.
 */
const INT_FLAGS = new Set(["is_admin", "is_active", "is_admin_adjustment", "updated_by_admin"]);

/**
 * MongoDB document → the JSON "row" the React app expects:
 * `_id` → `id` (numeric, same ids as the old MySQL tables), dates as
 * "YYYY-MM-DD HH:mm:ss" local strings, no `__v`, and never a password hash.
 */
export function row(doc) {
  if (doc == null) return null;
  const src = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const out = {};
  if (src._id !== undefined) out.id = src._id;
  for (const [k, v] of Object.entries(src)) {
    if (k === "_id" || k === "__v" || k === "password") continue;
    if (v instanceof Date) out[k] = fmtDateTime(v);
    else if (INT_FLAGS.has(k) && typeof v === "boolean") out[k] = v ? 1 : 0;
    else out[k] = v;
  }
  return out;
}

export const rows = (docs) => docs.map(row);
