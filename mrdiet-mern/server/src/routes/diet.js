/**
 * Day plans, AI generation, meal swaps, check-ins and unlock timers
 * (was daily_diet_plans.php, generate_plan.php, checkin.php and timers.php).
 * Every call checks the plan belongs to the logged-in user.
 */
import { Router } from "express";
import { DailyDietPlan, DailyLog, GenerationTimer, Profile, Subscription } from "../models/index.js";
import { upsert } from "../db.js";
import { ApiError } from "../lib/errors.js";
import { dbl, has, int, obj, str, text, truthy } from "../lib/body.js";
import { addDays, fmtDateTimeUtc, parseYmd, today } from "../lib/dates.js";
import { row } from "../lib/serialize.js";
import * as plans from "../core/plans.js";
import { normalizeHeightCm, targetCalories } from "../core/nutrition.js";
import { planPhase } from "../core/cycle.js";
import * as prompt from "../core/mealPrompt.js";
import * as openai from "../services/openai.js";
import { checkAiLimit } from "../services/rateLimiter.js";

const router = Router();
const MAX_MEAL_CHANGES_PER_DAY = 5;

const posInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : 0;
};

/** The subscription if it belongs to this user, else 404. */
export async function ownedSubscription(me, subscriptionId) {
  const sub = await Subscription.findOne({ _id: subscriptionId, user_id: me.id }).lean();
  if (!sub) throw ApiError.notFound("Plan not found");
  return sub;
}

/** Paid & owned plan, or — for subscription 0 — the user's still-unused free day. */
async function requireAccess(me, subId) {
  if (subId > 0) {
    const sub = await ownedSubscription(me, subId);
    if (!plans.isPaid(sub.payment_status)) throw ApiError.paymentRequired("This plan is not active yet");
    if (sub.end_date && sub.end_date < today()) throw ApiError.paymentRequired("This plan has expired");
    return;
  }
  if (await Subscription.exists({ user_id: me.id, plan_type: /^trial$/i })) {
    throw ApiError.paymentRequired("Please choose a plan to continue");
  }
}

// ---------------------------------------------------------------- day plans

router.get("/diet-plans", async (req, res) => {
  const subId = posInt(req.query.subscription_id);
  if (subId <= 0) return res.json([]);
  await ownedSubscription(req.user, subId);
  const days = await DailyDietPlan.find({ subscription_id: subId }).sort({ day_number: 1 }).lean();
  res.json(days.map((d) => ({ ...row(d), meal_plan: d.meal_plan ?? null, is_unlocked: Boolean(d.is_unlocked) })));
});

router.post("/diet-plans/batch", async (req, res) => {
  const rowsIn = req.body;
  if (!Array.isArray(rowsIn) || rowsIn.length === 0) throw ApiError.badRequest("Invalid data format");
  const planDays = new Map();
  for (const r of rowsIn) {
    const subId = int(r, "subscription_id", 0);
    const day = int(r, "day_number", 0);
    if (!planDays.has(subId)) planDays.set(subId, (await ownedSubscription(req.user, subId)).plan_days ?? 0);
    if (day < 1 || day > planDays.get(subId)) throw ApiError.badRequest(`Day ${day} is outside this plan`);
    if (await DailyDietPlan.exists({ subscription_id: subId, day_number: day })) continue; // INSERT IGNORE behaviour
    const date = parseYmd(str(r, "plan_date")) ?? addDays(today(), day - 1);
    try {
      await DailyDietPlan.create({
        subscription_id: subId,
        day_number: day,
        plan_date: date,
        is_unlocked: truthy(r, "is_unlocked"),
        user_name: str(r, "user_name", "Unknown"),
      });
    } catch (err) {
      if (err?.code !== 11000) throw err; // created by a parallel request
    }
  }
  res.json({ message: "Plans created successfully" });
});

router.patch("/diet-plans/:subscriptionId/days/:day", async (req, res) => {
  const subId = posInt(req.params.subscriptionId);
  const day = posInt(req.params.day);
  await ownedSubscription(req.user, subId);
  const d = req.body ?? {};
  const set = {};
  if (has(d, "meal_plan")) set.meal_plan = d.meal_plan;
  if (has(d, "is_unlocked")) set.is_unlocked = truthy(d, "is_unlocked");
  if (has(d, "unlocked_at")) set.unlocked_at = new Date();
  if (Object.keys(set).length === 0) return res.json({ message: "No changes" });
  await DailyDietPlan.updateOne({ subscription_id: subId, day_number: day }, { $set: set });
  res.json({ message: "Updated successfully" });
});

// ---------------------------------------------------------------- AI generation

/** Array → list of strings; "a" → ["a"]; '["a","b"]' → ["a","b"]. */
function list(v) {
  if (v == null) return [];
  let node = v;
  if (typeof v === "string" && v.trim().startsWith("[")) {
    try {
      node = JSON.parse(v);
    } catch {
      /* treat as plain text */
    }
  }
  if (Array.isArray(node)) {
    return node
      .filter((x) => x != null && String(typeof x === "object" ? JSON.stringify(x) : x).trim() !== "")
      .map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x)));
  }
  const s = typeof node === "object" ? JSON.stringify(node) : String(node);
  return s.trim() === "" ? [] : [s];
}
const joined = (v) => list(v).join(", ");
const firstText = (...vals) => vals.map(joined).find((s) => s.trim() !== "") ?? "";

/** Dish names from the last 7 days of this plan, so the AI doesn't repeat them. */
async function pastMeals(subId, day) {
  if (subId <= 0) return [];
  const names = new Set();
  const days = await DailyDietPlan.find(
    { subscription_id: subId, day_number: { $lt: day }, meal_plan: { $ne: null } },
    { meal_plan: 1 },
  )
    .sort({ day_number: -1 })
    .limit(7)
    .lean();
  const add = (n) => {
    if (typeof n === "string" && n.trim()) names.add(n);
  };
  for (const d of days) {
    const timeline = Array.isArray(d.meal_plan?.timeline) ? d.meal_plan.timeline : [];
    for (const slot of timeline) {
      add(slot?.option_1?.name);
      add(slot?.option_2?.name);
      if (slot?.option_1 === undefined) add(slot?.name);
    }
  }
  return [...names];
}

async function substitute(me, body) {
  const subId = int(body, "subscription_id", 0);
  const day = int(body, "day_number", 1);
  const userHas = text(body, "user_has", "");
  if (!userHas) throw ApiError.badRequest("user_has is required for meal substitution");

  let used = 0;
  if (subId > 0) {
    await ownedSubscription(me, subId);
    const dayPlan = await DailyDietPlan.findOne({ subscription_id: subId, day_number: day }, { meal_changes_count: 1 }).lean();
    used = dayPlan?.meal_changes_count ?? 0;
    if (used >= MAX_MEAL_CHANGES_PER_DAY) {
      throw ApiError.tooMany(`You've used all ${MAX_MEAL_CHANGES_PER_DAY} meal swaps for today`);
    }
  } else {
    await requireAccess(me, 0);
  }
  checkAiLimit(me.id);

  const m = obj(body.target_macros) ?? {};
  const meal = await openai.json(
    prompt.SUBSTITUTION_SYSTEM_PROMPT,
    prompt.substitutionPrompt(userHas, dbl(m, "calories", 500), dbl(m, "protein", 25), dbl(m, "carbs", 60), dbl(m, "fat", 15)),
    0.3,
  );

  let remaining = MAX_MEAL_CHANGES_PER_DAY;
  if (subId > 0) {
    await DailyDietPlan.updateOne({ subscription_id: subId, day_number: day }, { $set: { meal_changes_count: used + 1 } });
    remaining = Math.max(0, MAX_MEAL_CHANGES_PER_DAY - (used + 1));
  }
  return { meal, changes_remaining: remaining };
}

/**
 * Was generate_plan.php. Now requires a login, an active plan you own (or your
 * unused free day), and is rate-limited — the PHP endpoint was open to anyone.
 */
router.post("/diet-plans/generate", async (req, res) => {
  const me = req.user;
  const input = req.body ?? {};
  const body = obj(input.body) ?? input;
  if (str(body, "action") === "substitute_meal") return res.json(await substitute(me, body));

  const day = int(body, "dayNumber", int(body, "day_number", 1));
  const subId = int(body, "subscription_id", 0);
  await requireAccess(me, subId);
  checkAiLimit(me.id);

  const up = obj(body.userProfile) ?? {};
  const ext = obj(up.extended_data) ?? {};
  const gender = (str(up, "gender", "male") ?? "male").toLowerCase();
  const weight = dbl(up, "weight", 70);
  const goal = str(up, "goal", "weight-loss");
  const activity = str(up, "activity_level", "moderate");
  const kcal = targetCalories(weight, dbl(up, "height", 170), dbl(up, "age", 30), gender, activity, goal);

  let phase = null;
  if (gender === "female" || gender === "women") {
    const p = await Profile.findOne({ user_id: me.id }, { cycle_length: 1, period_duration: 1, last_period_start: 1 }).lean();
    if (p?.last_period_start) phase = planPhase(p.last_period_start, today(), p.cycle_length ?? 28, p.period_duration ?? 5);
  }

  const client = {
    name: str(up, "name", "the client"),
    age: str(up, "age", "30"),
    gender: str(up, "gender", "male"),
    weight: str(up, "weight", "70"),
    heightCm: normalizeHeightCm(dbl(up, "height", 170)),
    goal,
    activityLevel: activity,
    targetCalories: kcal,
    language: text(body, "language", "English"),
    notes: str(body, "notes", ""),
    allergies: joined(up.allergies),
    dietTypes: list(ext.dietType),
    dietaryRestrictions: list(up.dietary_restrictions),
    foodsDislike: joined(ext.foodsDislike),
    specialInstructions: joined(ext.specialInstructions),
    expectedWeight: dbl(ext, "expectedWeight"),
    weightKg: weight,
    medicalConditions: firstText(ext.medicalConditions, ext.medicalHistory),
    bloodGroup: joined(ext.bloodGroup),
    sleepHours: joined(ext.sleepHours),
    stressLevel: joined(ext.stressLevel),
    location: firstText(ext.location, up.city, up.state),
    periodPhase: phase,
  };

  const userPrompt = prompt.userPrompt(client, day, await pastMeals(subId, day), today());
  const mealPlan = await openai.json(prompt.SYSTEM_PROMPT, userPrompt, 0.85);
  res.json({ mealPlan });
});

router.post("/diet-plans/substitute", async (req, res) => {
  res.json(await substitute(req.user, req.body ?? {}));
});

// ---------------------------------------------------------------- check-ins

router.post("/checkins", async (req, res) => {
  const d = req.body ?? {};
  const subId = int(d, "subscription_id", 0);
  const day = int(d, "day_number", 0);
  if (subId <= 0) return res.json({ success: true, message: "Free day — nothing to save" });
  if (day <= 0) throw ApiError.badRequest("Missing subscription_id or day_number");
  await ownedSubscription(req.user, subId);
  await upsert(
    DailyLog,
    { subscription_id: subId, day_number: day },
    { $set: { weight_log: dbl(d, "weight"), mood_log: str(d, "mood"), notes: str(d, "notes") } },
  );
  res.json({ success: true, message: "Daily log saved successfully" });
});

// ---------------------------------------------------------------- timers (UTC, like PHP)

router.get("/timers", async (req, res) => {
  const subId = posInt(req.query.subscription_id);
  const day = posInt(req.query.day_number);
  if (subId <= 0) return res.json({ timer: null });
  await ownedSubscription(req.user, subId);
  const t = await GenerationTimer.findOne({ subscription_id: subId, day_number: day }).lean();
  if (!t) return res.json({ timer: null });
  res.json({ timer: { ...row(t), unlock_at: `${fmtDateTimeUtc(t.unlock_at).replace(" ", "T")}Z` } });
});

router.post("/timers", async (req, res) => {
  const d = req.body ?? {};
  const subId = int(d, "subscription_id", 0);
  const day = int(d, "day_number", 0);
  const unlockMs = int(d, "unlock_at");
  if (subId <= 0) return res.json({ success: true });
  if (day <= 0 || unlockMs == null) throw ApiError.badRequest("Missing fields");
  await ownedSubscription(req.user, subId);
  const unlockAt = new Date(Math.floor(unlockMs / 1000) * 1000);
  if (Number.isNaN(unlockAt.getTime())) throw ApiError.badRequest("Missing fields");
  await upsert(GenerationTimer, { subscription_id: subId, day_number: day }, { $set: { unlock_at: unlockAt } });
  res.json({ success: true, unlock_at: fmtDateTimeUtc(unlockAt) });
});

router.delete("/timers", async (req, res) => {
  const subId = posInt(req.query.subscription_id);
  const day = posInt(req.query.day_number);
  if (subId > 0) {
    await ownedSubscription(req.user, subId);
    await GenerationTimer.deleteOne({ subscription_id: subId, day_number: day });
  }
  res.json({ success: true });
});

export default router;
