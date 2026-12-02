/**
 * Removes object keys that start with "$" from JSON bodies, so nothing a browser
 * sends can ever reach MongoDB as a query/update operator. (The body readers in
 * lib/body.js already return plain strings/numbers; this is a second layer.)
 */
function clean(value, depth = 0) {
  if (depth > 40 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (!k.startsWith("$")) out[k] = clean(v, depth + 1);
  }
  return out;
}

export function stripDollarKeys(req, _res, next) {
  if (req.body && typeof req.body === "object") req.body = clean(req.body);
  next();
}
