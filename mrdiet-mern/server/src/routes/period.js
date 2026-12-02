/** Was period_tracker.php. Only for the logged-in user, and only if their profile says female. */
import { Router } from "express";
import { PeriodLog, Profile } from "../models/index.js";
import { ApiError } from "../lib/errors.js";
import { has, int, str, text, truthy } from "../lib/body.js";
import { addMonths, parseYmd, today } from "../lib/dates.js";
import { row } from "../lib/serialize.js";
import { summary } from "../core/cycle.js";
import { upsert } from "../db.js";

const router = Router();

async function requireFemaleProfile(me) {
  const p = await Profile.findOne(
    { user_id: me.id },
    { gender: 1, cycle_length: 1, period_duration: 1, last_period_start: 1 },
  ).lean();
  if (!p) throw ApiError.forbidden("Your health profile is missing. Please complete health metrics first.");
  const g = String(p.gender ?? "").trim().toLowerCase();
  if (g !== "women" && g !== "female") throw ApiError.forbidden("Period tracking is only available for female users.");
  return p;
}

function parseDate(s) {
  if (s == null || String(s).trim() === "") throw ApiError.badRequest("Invalid data. log_date is required.");
  const d = parseYmd(s);
  if (!d) throw ApiError.badRequest("Dates must look like 2026-11-19");
  return d;
}

async function summaryFor(userId, profile) {
  let last = profile.last_period_start ?? null;
  if (!last) {
    const latest = await PeriodLog.findOne({ user_id: userId, is_period_day: true }, { log_date: 1 }).sort({ log_date: -1 }).lean();
    last = latest?.log_date ?? null;
  }
  const days = (await PeriodLog.find({ user_id: userId, is_period_day: true }, { log_date: 1 }).sort({ log_date: 1 }).lean()).map(
    (r) => r.log_date,
  );
  return summary(last, today(), profile.cycle_length ?? null, profile.period_duration ?? null, days);
}

const result = async (message, me) => ({
  success: true,
  message,
  summary: await summaryFor(me.id, await requireFemaleProfile(me)),
});

router.get("/logs", async (req, res) => {
  await requireFemaleProfile(req.user);
  const month = str(req.query, "month");
  let first;
  if (!month || !month.trim()) first = `${today().slice(0, 7)}-01`;
  else {
    first = parseYmd(`${month.trim().slice(0, 7)}-01`);
    if (!first) throw ApiError.badRequest("month must look like 2026-11");
  }
  const logs = await PeriodLog.find({ user_id: req.user.id, log_date: { $gte: first, $lt: addMonths(first, 1) } })
    .sort({ log_date: 1 })
    .lean();
  res.json(logs.map((l) => ({ ...row(l), is_period_day: Boolean(l.is_period_day), symptoms: l.symptoms ?? [] })));
});

router.get("/summary", async (req, res) => {
  res.json(await summaryFor(req.user.id, await requireFemaleProfile(req.user)));
});

router.post("/logs", async (req, res) => {
  const me = req.user;
  const profile = await requireFemaleProfile(me);
  const d = req.body ?? {};
  const date = parseDate(str(d, "log_date"));
  await upsert(
    PeriodLog,
    { user_id: me.id, log_date: date },
    {
      $set: {
        is_period_day: truthy(d, "is_period_day"),
        flow_level: str(d, "flow_level"),
        symptoms: has(d, "symptoms") ? d.symptoms : null,
        mood: str(d, "mood"),
        notes: str(d, "notes"),
        updated_at: new Date(),
      },
      $setOnInsert: { profile_id: profile._id },
    },
  );
  res.json(await result("Log saved successfully.", me));
});

router.delete("/logs", async (req, res) => {
  await requireFemaleProfile(req.user);
  await PeriodLog.deleteOne({ user_id: req.user.id, log_date: parseDate(str(req.query, "log_date")) });
  res.json(await result("Log deleted.", req.user));
});

router.put("/config", async (req, res) => {
  await requireFemaleProfile(req.user);
  const d = req.body ?? {};
  if (!has(d, "cycle_length") || !has(d, "period_duration")) {
    throw ApiError.badRequest("Cycle length and period duration are required.");
  }
  const cycle = int(d, "cycle_length", 28);
  const duration = int(d, "period_duration", 5);
  if (cycle < 15 || cycle > 60 || duration < 1 || duration > 15) {
    throw ApiError.badRequest("Please enter a realistic cycle length and period duration.");
  }
  const last = text(d, "last_period_start");
  await Profile.updateOne(
    { user_id: req.user.id },
    { $set: { cycle_length: cycle, period_duration: duration, last_period_start: last ? parseDate(last) : null } },
  );
  res.json(await result("Config updated.", req.user));
});

export default router;
