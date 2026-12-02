#!/usr/bin/env node
/**
 * Copies your existing Mr. Diet data from MySQL into MongoDB — users (with their
 * passwords: the bcrypt hashes are kept, so everyone logs in as before),
 * profiles, plans, day-by-day meal plans, payments, partners, settings …
 * Every record keeps its old numeric id.
 *
 * From a phpMyAdmin export (easiest — Hostinger → Databases → phpMyAdmin → Export → SQL):
 *   npm run migrate:mysql -- --dump ./u132027053_mrdiet.sql --uploads "./Diet Plan web/api/uploads"
 *
 * Straight from a MySQL server you can reach (Hostinger → Remote MySQL):
 *   npm run migrate:mysql -- --mysql "mysql://USER:PASSWORD@HOST:3306/DBNAME"
 *
 * Options:
 *   --uploads <folder>   also copy the old api/uploads files (logos, payout screenshots) into MongoDB
 *   --drop               empty the MongoDB collections first (needed if they already have data)
 *
 * The target is MONGODB_URI from server/.env (or the environment).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { config } from "../src/config.js";
import { connectDb, syncCounters } from "../src/db.js";
import * as M from "../src/models/index.js";
import { ensureDefaults } from "../src/services/defaults.js";
import { storeBuffer } from "../src/lib/files.js";
import { parseLocalDateTime } from "../src/lib/dates.js";

// ---------------------------------------------------------------- reading a .sql dump

/** Split SQL text into statements, respecting quotes and comments. */
export function splitStatements(sql) {
  const out = [];
  let buf = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === "`") {
      const q = c;
      buf += c;
      i++;
      while (i < n) {
        const d = sql[i];
        buf += d;
        i++;
        if (d === "\\" && q !== "`") {
          if (i < n) buf += sql[i++];
        } else if (d === q) {
          if (sql[i] === q) {
            buf += sql[i++]; // doubled quote
          } else break;
        }
      }
    } else if (c === "-" && sql[i + 1] === "-" && (sql[i + 2] === " " || sql[i + 2] === "\n" || sql[i + 2] === "\r")) {
      while (i < n && sql[i] !== "\n") i++;
    } else if (c === "#") {
      while (i < n && sql[i] !== "\n") i++;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === ";") {
      if (buf.trim()) out.push(buf.trim());
      buf = "";
      i++;
    } else {
      buf += c;
      i++;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

const ESCAPES = { 0: "\0", b: "\b", n: "\n", r: "\r", t: "\t", Z: "\x1a", "\\": "\\", "'": "'", '"': '"' };

/** Parse "(1, 'a', NULL), (2, 'b\'c', 3.5)" → [["1","a",null], ["2","b'c","3.5"]]. */
export function parseTuples(text) {
  const rows = [];
  let i = 0;
  const n = text.length;
  const skipWs = () => {
    while (i < n && /\s/.test(text[i])) i++;
  };
  while (i < n) {
    skipWs();
    if (text[i] === ",") {
      i++;
      continue;
    }
    if (text[i] !== "(") break;
    i++;
    const row = [];
    for (;;) {
      skipWs();
      if (text.startsWith("_binary", i) || text.startsWith("_utf8mb4", i)) i = text.indexOf("'", i);
      if (text[i] === "'" || text[i] === '"') {
        const q = text[i++];
        let s = "";
        while (i < n) {
          const d = text[i];
          if (d === "\\") {
            const e = text[i + 1];
            s += e === "%" || e === "_" ? `\\${e}` : (ESCAPES[e] ?? e);
            i += 2;
          } else if (d === q) {
            if (text[i + 1] === q) {
              s += q;
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            s += d;
            i++;
          }
        }
        row.push(s);
      } else {
        let start = i;
        while (i < n && text[i] !== "," && text[i] !== ")") i++;
        const raw = text.slice(start, i).trim();
        row.push(raw.toUpperCase() === "NULL" ? null : raw);
      }
      skipWs();
      if (text[i] === ",") {
        i++;
        continue;
      }
      if (text[i] === ")") {
        i++;
        break;
      }
      throw new Error(`Unexpected character "${text[i]}" while reading values`);
    }
    rows.push(row);
  }
  return rows;
}

/** { table: [ {column: "raw value" | null}, … ] } from a mysqldump / phpMyAdmin file. */
export function readDump(sql) {
  const columns = {}; // from CREATE TABLE, for INSERTs without a column list
  const tables = {};
  for (const st of splitStatements(sql)) {
    const create = /^CREATE TABLE(?: IF NOT EXISTS)?\s+`?(\w+)`?\s*\(([\s\S]*)\)/i.exec(st);
    if (create) {
      columns[create[1]] = [...create[2].matchAll(/^\s*`(\w+)`/gm)].map((m) => m[1]);
      continue;
    }
    const ins = /^INSERT(?: IGNORE)? INTO\s+`?(\w+)`?\s*(\(([^)]*)\))?\s*VALUES\s*/i.exec(st);
    if (!ins) continue;
    const table = ins[1];
    const cols = ins[3] ? ins[3].split(",").map((c) => c.trim().replace(/`/g, "")) : columns[table];
    if (!cols) throw new Error(`No column list for table ${table}`);
    tables[table] ??= [];
    for (const values of parseTuples(st.slice(ins[0].length))) {
      tables[table].push(Object.fromEntries(cols.map((c, k) => [c, values[k] ?? null])));
    }
  }
  return tables;
}

// ---------------------------------------------------------------- reading a live MySQL database

async function readMysql(url) {
  let mysql;
  try {
    mysql = await import("mysql2/promise");
  } catch {
    throw new Error("The mysql2 package is missing. Run: npm install mysql2 -w server");
  }
  // UTC + strings for dates, so values come out exactly like in a phpMyAdmin export.
  const conn = await mysql.createConnection({ uri: url, dateStrings: true, timezone: "Z", supportBigNumbers: true });
  await conn.query("SET time_zone = '+00:00'");
  const [list] = await conn.query("SHOW TABLES");
  const tables = {};
  for (const t of list.map((r) => Object.values(r)[0])) {
    const [rows] = await conn.query(`SELECT * FROM \`${t}\``);
    tables[t] = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? null : String(v)])));
  }
  await conn.end();
  return tables;
}

// ---------------------------------------------------------------- converting values

const nul = (v) => v == null || v === "";
const s = (v) => (v == null ? null : String(v));
const num = (v) => (nul(v) || !Number.isFinite(Number(v)) ? null : Number(v));
const int = (v) => (num(v) == null ? null : Math.trunc(num(v)));
const bool = (v) => !nul(v) && v !== "0" && String(v).toLowerCase() !== "false";
const day = (v) => (nul(v) || String(v).startsWith("0000") ? null : String(v).slice(0, 10));
const time = (v, def) => (nul(v) ? def : String(v).slice(0, 8));
/** MySQL TIMESTAMP/DATETIME text (UTC, as the old server stored it) → Date */
const utc = (v) => {
  if (nul(v) || String(v).startsWith("0000")) return null;
  const d = new Date(`${String(v).trim().replace(" ", "T").slice(0, 19)}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Wall-clock time an admin typed (coupon validity) → Date in APP_TIMEZONE */
const local = (v) => {
  try {
    return nul(v) || String(v).startsWith("0000") ? null : parseLocalDateTime(String(v));
  } catch {
    return null;
  }
};
const json = (v, fallback) => {
  if (nul(v)) return fallback;
  try {
    return JSON.parse(v);
  } catch {
    return v; // keep text that isn't JSON as it was
  }
};
const jsonObject = (v) => {
  const o = json(v, {});
  return o && typeof o === "object" && !Array.isArray(o) ? o : {};
};

/** table → [Model or collection name, row → document] */
const PLAN = {
  users: [M.User, (r) => ({
    _id: int(r.id), email: String(r.email ?? "").trim().toLowerCase(), password: s(r.password) || null,
    name: s(r.name) || String(r.email ?? "").split("@")[0], google_id: s(r.google_id) || null, created_at: utc(r.created_at) ?? new Date(),
    is_admin: bool(r.is_admin), referral_code: s(r.referral_code) || null, referred_by: int(r.referred_by),
  })],
  profiles: [M.Profile, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), name: s(r.name) ?? "", email: s(r.email) ?? "", age: int(r.age) ?? 0,
    gender: s(r.gender) ?? "", height: num(r.height) ?? 0, weight: num(r.weight) ?? 0, goal: s(r.goal) ?? "",
    activity_level: s(r.activity_level) ?? "", dietary_restrictions: json(r.dietary_restrictions, []), allergies: s(r.allergies) ?? "",
    meal_preference: s(r.meal_preference) ?? "", extended_data: jsonObject(r.extended_data), created_at: utc(r.created_at) ?? new Date(),
    bmi: num(r.bmi), cycle_length: int(r.cycle_length), period_duration: int(r.period_duration), last_period_start: day(r.last_period_start),
  })],
  subscriptions: [M.Subscription, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), profile_id: int(r.profile_id), plan_type: s(r.plan_type) ?? "", plan_days: int(r.plan_days) ?? 0,
    start_date: utc(r.start_date) ?? new Date(), end_date: day(r.end_date), amount: num(r.amount) ?? 0, payment_method: s(r.payment_method) ?? "",
    payment_status: s(r.payment_status) ?? "pending", transaction_id: s(r.transaction_id), admin_note: s(r.admin_note), status: s(r.status) ?? "active",
    coupon_code: s(r.coupon_code), replaces_subscription_id: int(r.replaces_subscription_id),
  })],
  payment_orders: [M.PaymentOrder, (r) => ({
    _id: int(r.id), order_id: s(r.order_id), user_id: int(r.user_id), subscription_id: int(r.subscription_id), gateway: s(r.gateway),
    amount: num(r.amount) ?? 0, status: s(r.status) ?? "created", payment_id: s(r.payment_id), created_at: utc(r.created_at) ?? new Date(), paid_at: utc(r.paid_at),
  })],
  daily_diet_plans: [M.DailyDietPlan, (r) => ({
    _id: int(r.id), subscription_id: int(r.subscription_id), day_number: int(r.day_number), plan_date: day(r.plan_date),
    meal_plan: json(r.meal_json, null), is_unlocked: bool(r.is_unlocked), unlocked_at: utc(r.unlocked_at), user_name: s(r.user_name),
    meal_changes_count: int(r.meal_changes_count) ?? 0,
  })],
  daily_logs: [M.DailyLog, (r) => ({
    _id: int(r.id), subscription_id: int(r.subscription_id), day_number: int(r.day_number), weight_log: num(r.weight_log),
    mood_log: s(r.mood_log), notes: s(r.notes), created_at: utc(r.created_at) ?? new Date(),
  })],
  generation_timers: [M.GenerationTimer, (r) => ({
    _id: int(r.id), subscription_id: int(r.subscription_id), day_number: int(r.day_number), unlock_at: utc(r.unlock_at),
    created_at: utc(r.created_at) ?? new Date(),
  })],
  coupons: [M.Coupon, (r) => ({
    _id: int(r.id), code: String(r.code ?? "").trim().toUpperCase(), discount_type: s(r.discount_type) ?? "percent",
    discount_value: num(r.discount_value) ?? 0, max_uses: int(r.max_uses), used_count: int(r.used_count) ?? 0, min_amount: num(r.min_amount) ?? 0,
    applies_to: s(r.applies_to) ?? "all", valid_from: local(r.valid_from), valid_until: local(r.valid_until), is_active: bool(r.is_active),
    created_at: utc(r.created_at) ?? new Date(),
  })],
  referral_earnings: [M.ReferralEarning, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), referred_user_id: int(r.referred_user_id), subscription_id: int(r.subscription_id),
    amount: num(r.amount) ?? 0, status: s(r.status) ?? "completed", created_at: utc(r.created_at) ?? new Date(), description: s(r.description),
    adjusted_by_admin_id: int(r.adjusted_by_admin_id), is_admin_adjustment: bool(r.is_admin_adjustment),
  })],
  withdrawals: [M.Withdrawal, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), amount: num(r.amount) ?? 0, status: s(r.status) ?? "pending", transaction_id: s(r.transaction_id),
    screenshot_url: s(r.screenshot_url), requested_at: utc(r.requested_at) ?? new Date(), processed_at: utc(r.processed_at), notes: s(r.notes),
  })],
  settings: [M.Setting, (r) => ({
    _id: int(r.id), setting_key: s(r.setting_key), setting_value: s(r.setting_value),
    created_at: utc(r.created_at) ?? new Date(), updated_at: utc(r.updated_at) ?? new Date(),
  })],
  pages: [M.Page, (r) => ({
    _id: int(r.id), slug: s(r.slug), title: s(r.title) ?? "", content: s(r.content) ?? "",
    created_at: utc(r.created_at) ?? new Date(), updated_at: utc(r.updated_at) ?? new Date(),
  })],
  health_metrics: [M.HealthMetric, (r) => ({
    _id: int(r.id), profile_id: int(r.profile_id), bmi: num(r.bmi), target_calories: int(r.target_calories), calculated_bmi: num(r.calculated_bmi),
    calculated_calories: int(r.calculated_calories), last_updated: utc(r.last_updated) ?? new Date(), updated_by_admin: bool(r.updated_by_admin), notes: s(r.notes),
  })],
  period_logs: [M.PeriodLog, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), profile_id: int(r.profile_id), log_date: day(r.log_date), is_period_day: bool(r.is_period_day),
    flow_level: s(r.flow_level), symptoms: json(r.symptoms, null), mood: s(r.mood), notes: s(r.notes),
    created_at: utc(r.created_at) ?? new Date(), updated_at: utc(r.updated_at) ?? new Date(),
  })],
  notification_preferences: [M.NotificationPreference, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), onesignal_player_id: s(r.onesignal_player_id) || null,
    water_reminder_enabled: bool(r.water_reminder_enabled), water_reminder_interval: int(r.water_reminder_interval) ?? 60,
    water_reminder_start: time(r.water_reminder_start, "08:00:00"), water_reminder_end: time(r.water_reminder_end, "22:00:00"),
    meal_reminder_enabled: bool(r.meal_reminder_enabled), breakfast_time: time(r.breakfast_time, "08:00:00"),
    lunch_time: time(r.lunch_time, "12:30:00"), dinner_time: time(r.dinner_time, "19:00:00"),
    period_reminder_enabled: bool(r.period_reminder_enabled), period_reminder_days_before: int(r.period_reminder_days_before) ?? 2,
    notifications_paused: bool(r.notifications_paused), created_at: utc(r.created_at) ?? new Date(), updated_at: utc(r.updated_at) ?? new Date(),
  })],
  notification_logs: [M.NotificationLog, (r) => ({
    _id: int(r.id), user_id: int(r.user_id), type: s(r.type), sent_date: day(r.sent_date), sent_time: time(r.sent_time, "00:00:00"),
    created_at: utc(r.created_at) ?? new Date(),
  })],
  // Old tables the app no longer uses — copied as-is so nothing is lost.
  checkins: ["checkins", (r) => ({ ...r, _id: int(r.id), id: undefined, subscription_id: int(r.subscription_id), day_number: int(r.day_number), created_at: utc(r.created_at) })],
  timers: ["timers", (r) => ({ ...r, _id: int(r.id), id: undefined, subscription_id: int(r.subscription_id), day_number: int(r.day_number) })],
  withdrawal_requests: ["withdrawal_requests", (r) => ({ ...r, _id: int(r.id), id: undefined, user_id: int(r.user_id), amount: num(r.amount), created_at: utc(r.created_at) })],
};

const stripUndefined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ---------------------------------------------------------------- main

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--drop") out.drop = true;
    else if (a.startsWith("--")) out[a.slice(2)] = argv[++i];
  }
  return out;
}

export async function migrate({ tables, uploads, drop, log = console.log }) {
  const db = mongoose.connection.db;
  const collectionOf = (target) => (typeof target === "string" ? db.collection(target) : target.collection);

  if (!drop) {
    for (const [target] of Object.values(PLAN)) {
      const count = await collectionOf(target).estimatedDocumentCount();
      // a fresh API start only adds default settings; anything else means real data
      if (count > 0 && target !== M.Setting) {
        throw new Error(`MongoDB already has data in "${collectionOf(target).collectionName}". Re-run with --drop to replace it.`);
      }
    }
  }

  const summary = [];
  for (const [table, [target, convert]] of Object.entries(PLAN)) {
    const coll = collectionOf(target);
    if (drop || target === M.Setting) await coll.deleteMany({});
    if (typeof target !== "string") await target.syncIndexes();
    const source = tables[table] ?? [];
    const docs = source.map((r) => stripUndefined(convert(r))).filter((d) => d._id != null);
    let inserted = 0;
    const problems = [];
    if (docs.length) {
      try {
        const res = await coll.insertMany(docs, { ordered: false });
        inserted = res.insertedCount;
      } catch (err) {
        inserted = err.result?.insertedCount ?? err.insertedCount ?? 0;
        for (const e of err.writeErrors ?? [err]) problems.push(`id ${docs[e.index]?._id ?? "?"}: ${e.errmsg ?? e.message}`);
      }
    }
    summary.push({ table, rows: source.length, imported: inserted });
    for (const p of problems) log(`  ⚠ ${table} ${p}`);
  }

  await syncCounters(M.ALL_MODELS);
  await ensureDefaults(); // adds only settings your old database didn't have

  let files = 0;
  if (uploads) {
    for (const name of fs.readdirSync(uploads)) {
      const full = path.join(uploads, name);
      if (fs.statSync(full).isFile() && /^[A-Za-z0-9._-]{1,200}$/.test(name)) {
        await storeBuffer(name, fs.readFileSync(full));
        files++;
      }
    }
  }
  return { summary, files };
}

async function main() {
  const a = args(process.argv.slice(2));
  if (!a.dump && !a.mysql) {
    console.log('Usage: npm run migrate:mysql -- --dump <file.sql> | --mysql "mysql://user:pass@host:3306/db"  [--uploads <folder>] [--drop]');
    process.exit(1);
  }
  const tables = a.dump ? readDump(fs.readFileSync(a.dump, "utf8")) : await readMysql(a.mysql);
  console.log(`Read ${Object.keys(tables).length} tables from ${a.dump ? a.dump : "MySQL"}`);

  await connectDb(config.mongoUri);
  console.log(`Writing to ${config.mongoUri.replace(/\/\/[^@]*@/, "//***@")}`);
  try {
    const { summary, files } = await migrate({ tables, uploads: a.uploads, drop: Boolean(a.drop) });
    console.table(summary.filter((r) => r.rows > 0 || r.imported > 0));
    if (a.uploads) console.log(`Copied ${files} uploaded file(s) into MongoDB`);
    console.log("Done ✔  Start the app and log in with your usual email + password.");
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`Migration failed: ${err.message}`);
    process.exit(1);
  });
}
