/**
 * Date helpers. config.js sets process.env.TZ = APP_TIMEZONE (Asia/Kolkata), so
 * the "local" Date methods below are Indian time — the same "today" the PHP site
 * used.
 *
 * Storage conventions in MongoDB:
 *  - calendar dates (end_date, plan_date, log_date …) → "YYYY-MM-DD" strings
 *  - clock times (breakfast_time …)                   → "HH:mm:ss" strings
 *  - moments (created_at, start_date, paid_at …)      → real Date values
 * In API responses moments are sent as "YYYY-MM-DD HH:mm:ss" (local time),
 * exactly the format the PHP API used, so the React pages need no changes.
 */

const pad = (n, len = 2) => String(n).padStart(len, "0");

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** Date → "YYYY-MM-DD" (local). */
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const today = () => ymd(new Date());

/** "YYYY-MM-DD…" → "YYYY-MM-DD", or null if it isn't a real date. */
export function parseYmd(s) {
  if (s == null) return null;
  const m = YMD_RE.exec(String(s).trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

const toUtc = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Calendar maths on "YYYY-MM-DD" strings (no time zone involved). */
export function addDays(s, n) {
  const d = new Date(toUtc(s) + n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Whole days from a to b (negative if b is before a). */
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000);

export function addMonths(s, n) {
  const [y, m] = s.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`;
}

/** Local midnight of a "YYYY-MM-DD" day as a Date. */
export function localMidnight(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/** Date → "YYYY-MM-DD HH:mm:ss" (local), the PHP/MySQL format. */
export function fmtDateTime(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Date → "YYYY-MM-DD HH:mm:ss" in UTC (generation timers were stored in UTC by PHP). */
export function fmtDateTimeUtc(d) {
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

/**
 * "2026-11-19", "2026-11-19T10:30" (datetime-local), "2026-11-19 10:30:00" →
 * Date in local time; null for blank; throws on garbage.
 */
export function parseLocalDateTime(s) {
  if (s == null || String(s).trim() === "") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s).trim());
  if (!m) throw new Error(`Invalid date: ${s}`);
  const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (Number.isNaN(d.getTime()) || !parseYmd(`${m[1]}-${m[2]}-${m[3]}`)) throw new Error(`Invalid date: ${s}`);
  return d;
}

/** "08:30" / "08:30:00" → "08:30:00", or null if not a valid time. */
export function normalizeTime(s) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s ?? "").trim());
  if (!m) return null;
  const [h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
  if (h > 23 || mi > 59 || se > 59) return null;
  return `${pad(h)}:${pad(mi)}:${pad(se)}`;
}

/** "08:30:00" → minutes after midnight, or fallback. */
export function minutesOf(s, fallback) {
  const t = normalizeTime(s);
  if (!t) return fallback;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

export const hhmmss = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthShort = (s) => MONTHS[Number(s.slice(5, 7)) - 1];
export const monthYear = (s) => `${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
