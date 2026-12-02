/**
 * The key/value "settings" collection the admin panel edits (prices, gateway
 * keys, toggles …). Read through a 10-second cache because almost every request
 * looks at a few settings; saving from the admin panel clears the cache at once.
 */
import { Setting } from "../models/index.js";
import { isDuplicateKey } from "../lib/errors.js";

const PRIVATE_MARKERS = ["secret", "api_key", "key_secret", "password", "webhook"];
const TTL_MS = 10_000;

let cache = null; // { at, map: Map<key, value> }

async function load() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.map;
  const docs = await Setting.find({}, { setting_key: 1, setting_value: 1 }).sort({ _id: 1 }).lean();
  const map = new Map(docs.map((d) => [d.setting_key, d.setting_value]));
  cache = { at: Date.now(), map };
  return map;
}

export const clearSettingsCache = () => {
  cache = null;
};

/** Every setting as { key: value } (admin panel). */
export async function all() {
  return Object.fromEntries(await load());
}

/** Value, or `fallback` when missing/blank (PHP setting_get()). */
export async function get(key, fallback = "") {
  const v = (await load()).get(key);
  return v == null || String(v).trim() === "" ? fallback : String(v).trim();
}

export async function getNumber(key, fallback) {
  const n = Number(await get(key, String(fallback)));
  return Number.isFinite(n) ? n : fallback;
}

export async function put(key, value) {
  const v = value == null ? null : String(value);
  const res = await Setting.updateOne({ setting_key: key }, { $set: { setting_value: v, updated_at: new Date() } });
  if (res.matchedCount === 0) {
    try {
      await Setting.create({ setting_key: key, setting_value: v });
    } catch (err) {
      if (!isDuplicateKey(err)) throw err; // created by a parallel request — update it instead
      await Setting.updateOne({ setting_key: key }, { $set: { setting_value: v, updated_at: new Date() } });
    }
  }
  clearSettingsCache();
}

/** Settings safe to show in the browser — anything that looks like a secret is dropped. */
export async function publicSettings() {
  const out = {};
  for (const [k, v] of await load()) {
    const lower = k.toLowerCase();
    if (!PRIVATE_MARKERS.some((m) => lower.includes(m))) out[k] = v;
  }
  return out;
}
