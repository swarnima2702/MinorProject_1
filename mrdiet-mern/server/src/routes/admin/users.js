/** Was admin/analytics.php, admin/users.php, admin/profiles.php and admin/health_metrics.php. */
import { Router } from "express";
import mongoose from "mongoose";
import {
  DailyDietPlan, DailyLog, GenerationTimer, HealthMetric, NotificationLog, NotificationPreference, PaymentOrder,
  PeriodLog, Profile, ReferralEarning, Subscription, User, Withdrawal,
} from "../../models/index.js";
import { upsert } from "../../db.js";
import { ApiError } from "../../lib/errors.js";
import { dbl, has, int, obj, round2, str } from "../../lib/body.js";
import { addDays, fmtDateTime, localMidnight, monthYear, parseYmd, today, ymd } from "../../lib/dates.js";
import { row } from "../../lib/serialize.js";
import * as plans from "../../core/plans.js";
import { planPrice } from "../../services/pricing.js";

const router = Router();

/** Columns an admin may edit on a profile (PHP accepted ANY key → SQL injection through column names). */
const PROFILE_FIELDS = new Set([
  "name", "email", "age", "gender", "height", "weight", "goal", "activity_level", "dietary_restrictions", "allergies",
  "meal_preference", "extended_data", "bmi", "cycle_length", "period_duration", "last_period_start",
]);
const REQUIRED_FIELDS = new Set(["name", "email", "age", "gender", "height", "weight", "goal", "activity_level"]);
const NUMBER_FIELDS = new Set(["age", "height", "weight", "bmi", "cycle_length", "period_duration"]);

const PAID = { payment_status: { $in: ["completed", "SUCCESS"] } };

async function sum(model, match, field = "$amount") {
  const [r] = await model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field } } }]);
  return round2(r?.total ?? 0);
}

/** user_id → latest active (completed, not ended) subscription. */
async function activeByUser(userIds) {
  const filter = { payment_status: "completed", end_date: { $gte: today() } };
  if (userIds) filter.user_id = { $in: userIds };
  const subs = await Subscription.find(filter, { user_id: 1, plan_type: 1, end_date: 1 }).sort({ end_date: -1, _id: -1 }).lean();
  const map = new Map();
  for (const s of subs) if (!map.has(s.user_id)) map.set(s.user_id, s);
  return map;
}

// ------------------------------------------------------------- analytics

router.get("/analytics", async (_req, res) => {
  const todayStr = today();
  const startOfToday = localMidnight(todayStr);
  const startOfTomorrow = localMidnight(addDays(todayStr, 1));

  const totalUsers = await User.countDocuments();
  const totalProfiles = await Profile.countDocuments();
  const active = await Subscription.countDocuments({ ...PAID, end_date: { $gte: todayStr } });

  const stats = {
    totalUsers,
    totalProfiles,
    totalRevenue: await sum(Subscription, PAID),
    mrr: await sum(Subscription, { ...PAID, plan_days: { $gte: 28 }, end_date: { $gte: todayStr } }),
    pendingPayments: await Subscription.countDocuments({ payment_status: "pending" }),
    revenueToday: await sum(Subscription, { ...PAID, start_date: { $gte: startOfToday, $lt: startOfTomorrow } }),
    activeSubscriptions: active,
    totalReferralPayout: await sum(ReferralEarning, {}),
    pendingWithdrawalsCount: await Withdrawal.countDocuments({ status: "pending" }),
    pendingWithdrawalsAmount: await sum(Withdrawal, { status: "pending" }),
    conversionRate: totalProfiles > 0 ? Math.round((active * 1000) / totalProfiles) / 10 : 0,
  };

  // Revenue per month for the last 6 months
  const sixMonthsAgo = new Date(startOfToday);
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const byMonth = new Map();
  for (const s of await Subscription.find({ ...PAID, start_date: { $gte: sixMonthsAgo } }, { start_date: 1, amount: 1 }).lean()) {
    const m = `${ymd(s.start_date).slice(0, 7)}-01`;
    byMonth.set(m, round2((byMonth.get(m) ?? 0) + (s.amount ?? 0)));
  }
  const revenueHistory = [...byMonth.keys()].sort().map((m) => ({ month: monthYear(m), revenue: byMonth.get(m) }));

  const thirtyDaysAgo = localMidnight(addDays(todayStr, -30));
  const signups = new Map();
  for (const u of await User.find({ created_at: { $gte: thirtyDaysAgo } }, { created_at: 1 }).lean()) {
    const d = ymd(u.created_at);
    signups.set(d, (signups.get(d) ?? 0) + 1);
  }
  const growthChart = [...signups.keys()].sort().map((date) => ({ date, count: signups.get(date) }));

  const daily = new Map();
  for (const s of await Subscription.find({ ...PAID, start_date: { $gte: thirtyDaysAgo } }, { start_date: 1, amount: 1 }).lean()) {
    const d = ymd(s.start_date);
    daily.set(d, round2((daily.get(d) ?? 0) + (s.amount ?? 0)));
  }
  const revenueChart = [...daily.keys()].sort().map((date) => ({ date, amount: daily.get(date) }));

  const recent = await Subscription.find().sort({ start_date: -1, _id: -1 }).limit(10).lean();
  const people = new Map(
    (await User.find({ _id: { $in: recent.map((s) => s.user_id) } }, { name: 1, email: 1 }).lean()).map((u) => [u._id, u]),
  );
  const recentTransactions = recent
    .filter((s) => people.has(s.user_id)) // was an INNER JOIN
    .map((s) => ({ ...row(s), name: people.get(s.user_id).name, email: people.get(s.user_id).email }));

  res.json({ stats, recentTransactions, growthChart, revenueChart, revenueHistory });
});

// ------------------------------------------------------------- users

/** Same columns as before, minus the password hash (PHP sent u.* — including hashes — to the browser). */
router.get("/users", async (_req, res) => {
  const users = await User.find({}, { password: 0, payout_lock: 0 }).sort({ created_at: -1, _id: -1 }).lean();
  const [activeSubs, subCounts, earned, committed] = await Promise.all([
    activeByUser(null),
    Subscription.aggregate([{ $group: { _id: "$user_id", n: { $sum: 1 } } }]),
    ReferralEarning.aggregate([{ $group: { _id: "$user_id", total: { $sum: "$amount" } } }]),
    Withdrawal.aggregate([{ $match: { status: { $in: ["approved", "pending"] } } }, { $group: { _id: "$user_id", total: { $sum: "$amount" } } }]),
  ]);
  const toMap = (arr, key) => new Map(arr.map((x) => [x._id, x[key]]));
  const counts = toMap(subCounts, "n");
  const earnedMap = toMap(earned, "total");
  const committedMap = toMap(committed, "total");

  res.json(
    users.map((u) => {
      const a = activeSubs.get(u._id);
      const totalEarned = round2(earnedMap.get(u._id) ?? 0);
      return {
        ...row(u),
        google_id: u.google_id ?? null,
        referral_code: u.referral_code ?? null,
        referred_by: u.referred_by ?? null,
        active_subscription_id: a?._id ?? null,
        active_plan: a?.plan_type ?? null,
        active_plan_end_date: a?.end_date ?? null,
        sub_count: counts.get(u._id) ?? 0,
        total_earned: totalEarned,
        current_balance: round2(totalEarned - (committedMap.get(u._id) ?? 0)),
      };
    }),
  );
});

router.post("/users/:id/plan", async (req, res) => {
  const admin = req.user;
  const userId = Number(req.params.id);
  const planType = plans.normalize(str(req.body, "plan_type"));
  if (!plans.isPurchasable(planType)) throw ApiError.badRequest("user_id and a valid plan_type are required");
  const target = Number.isInteger(userId) ? await User.findById(userId, { name: 1, email: 1 }).lean() : null;
  if (!target) throw ApiError.notFound("User not found");

  const todayStr = today();
  const days = plans.days(planType);
  const amount = await planPrice(planType);
  const end = addDays(todayStr, days);

  let profile = await Profile.findOne({ user_id: userId }, { _id: 1 }).lean();
  if (!profile) {
    profile = (await Profile.create({ user_id: userId, name: target.name, email: target.email, dietary_restrictions: [], extended_data: {} })).toObject();
  }

  const note = `Admin changed plan to ${planType} on ${todayStr}`;
  for (const s of await Subscription.find({ user_id: userId, payment_status: "completed", end_date: { $gte: todayStr } }, { admin_note: 1 }).lean()) {
    await Subscription.updateOne(
      { _id: s._id },
      { $set: { status: "expired", end_date: addDays(todayStr, -1), admin_note: s.admin_note ? `${s.admin_note}\n${note}` : note } },
    );
  }

  const stamp = fmtDateTime(new Date()).replace(/\D/g, ""); // yyyyMMddHHmmss, local time
  const sub = await Subscription.create({
    user_id: userId,
    profile_id: profile._id,
    plan_type: planType,
    plan_days: days,
    end_date: end,
    amount,
    payment_method: "admin",
    payment_status: "completed",
    transaction_id: `ADMIN-${stamp}-${userId}`,
    admin_note: `Plan assigned by admin #${admin.id} on ${todayStr}`,
  });
  const name = target.name || "User";
  await DailyDietPlan.create(
    Array.from({ length: days }, (_, i) => ({
      subscription_id: sub._id,
      day_number: i + 1,
      plan_date: addDays(todayStr, i),
      is_unlocked: false,
      user_name: name,
    })),
  );

  res.json({ success: true, subscription_id: sub._id, user_id: userId, plan_type: planType, plan_days: days, end_date: end, amount });
});

/** Body: { "userIds": [1,2,3] } or { "userId": 4 }. Admin accounts are never deleted. */
router.delete("/users", async (req, res) => {
  const b = req.body ?? {};
  const requested = [];
  if (has(b, "userId")) requested.push(int(b, "userId"));
  if (Array.isArray(b.userIds)) requested.push(...b.userIds.map((v) => Math.floor(Number(v))));
  const ids = [...new Set(requested.filter((id) => Number.isInteger(id) && id > 0 && id !== req.user.id))];
  if (ids.length === 0) throw ApiError.badRequest("No user IDs provided");

  const deletable = (await User.find({ _id: { $in: ids }, is_admin: { $ne: true } }, { _id: 1 }).lean()).map((u) => u._id);
  if (deletable.length === 0) return res.json({ success: true, deleted: 0, message: "0 user(s) deleted successfully" });
  const byUser = { user_id: { $in: deletable } };

  const subIds = (await Subscription.find(byUser, { _id: 1 }).lean()).map((s) => s._id);
  const profileIds = (await Profile.find(byUser, { _id: 1 }).lean()).map((p) => p._id);
  const db = mongoose.connection.db;

  if (subIds.length) {
    const bySub = { subscription_id: { $in: subIds } };
    await Promise.all([
      DailyDietPlan.deleteMany(bySub),
      DailyLog.deleteMany(bySub),
      GenerationTimer.deleteMany(bySub),
      db.collection("checkins").deleteMany(bySub), // legacy tables kept by the migration
      db.collection("timers").deleteMany(bySub),
      ReferralEarning.updateMany(bySub, { $set: { subscription_id: null } }),
    ]);
  }
  if (profileIds.length) await HealthMetric.deleteMany({ profile_id: { $in: profileIds } });
  await Promise.all([
    PaymentOrder.deleteMany(byUser),
    PeriodLog.deleteMany(byUser),
    Subscription.deleteMany(byUser),
    Profile.deleteMany(byUser),
    ReferralEarning.deleteMany(byUser),
    db.collection("withdrawal_requests").deleteMany(byUser),
    Withdrawal.deleteMany(byUser),
    NotificationLog.deleteMany(byUser),
    NotificationPreference.deleteMany(byUser),
  ]);
  await ReferralEarning.updateMany({ referred_user_id: { $in: deletable } }, { $set: { referred_user_id: null } });
  await User.updateMany({ referred_by: { $in: deletable } }, { $set: { referred_by: null } });
  const { deletedCount } = await User.deleteMany({ _id: { $in: deletable }, is_admin: { $ne: true } });
  res.json({ success: true, deleted: deletedCount, message: `${deletedCount} user(s) deleted successfully` });
});

// ------------------------------------------------------------- profiles

router.get("/profiles", async (_req, res) => {
  const [profiles, active] = await Promise.all([Profile.find().sort({ created_at: -1, _id: -1 }).lean(), activeByUser(null)]);
  res.json(profiles.map((p) => ({ ...row(p), active_plan: active.get(p.user_id)?.plan_type ?? "Trial" })));
});

const profileId = (req) => {
  const id = Number(req.params.id);
  return Number.isInteger(id) ? id : -1;
};

router.get("/profiles/:id", async (req, res) => {
  res.json(row(await Profile.findById(profileId(req)).lean()));
});

router.patch("/profiles/:id", async (req, res) => {
  const id = profileId(req);
  const existing = await Profile.findById(id).lean();
  if (!existing) throw ApiError.notFound("Profile not found");
  const data = req.body ?? {};
  const set = {};
  let ext = null;
  for (const [field, value] of Object.entries(data)) {
    if (!PROFILE_FIELDS.has(field)) continue;
    if (field === "extended_data") {
      ext = obj(value) ? { ...obj(value) } : {};
      continue;
    }
    if (value === null && REQUIRED_FIELDS.has(field)) continue; // these must always have a value
    if (field === "last_period_start") set[field] = value === null ? null : parseYmd(value);
    else if (NUMBER_FIELDS.has(field)) set[field] = value === null ? null : dbl(data, field);
    else if (field === "dietary_restrictions") set[field] = value;
    else set[field] = value === null ? null : typeof value === "object" ? JSON.stringify(value) : String(value);
  }
  // "phone" isn't a field — it lives in extended_data (the PHP version crashed on it).
  if (has(data, "phone")) {
    ext ??= { ...(obj(existing.extended_data) ?? {}) };
    ext.phone = str(data, "phone");
  }
  if (ext) set.extended_data = ext;
  if (Object.keys(set).length === 0) throw ApiError.badRequest("ID and data required");
  await Profile.updateOne({ _id: id }, { $set: set });
  res.json({ success: true });
});

router.delete("/profiles/:id", async (req, res) => {
  const id = profileId(req);
  await HealthMetric.deleteMany({ profile_id: id });
  await Profile.deleteOne({ _id: id });
  res.json({ success: true, deleted: id });
});

router.get("/health-metrics", async (req, res) => {
  const id = Math.floor(Number(req.query.profile_id));
  res.json(Number.isInteger(id) ? row(await HealthMetric.findOne({ profile_id: id }).sort({ last_updated: -1 }).lean()) : null);
});

/** One document per profile (PHP's plain INSERT failed on the 2nd save because of UNIQUE(profile_id)). */
router.post("/health-metrics", async (req, res) => {
  const d = req.body ?? {};
  const id = int(d, "profile_id", 0);
  if (id <= 0 || !(await Profile.exists({ _id: id }))) throw ApiError.badRequest("Profile ID required");
  await upsert(
    HealthMetric,
    { profile_id: id },
    {
      $set: {
        bmi: dbl(d, "bmi", 0),
        target_calories: int(d, "target_calories", 0),
        notes: str(d, "notes", ""),
        updated_by_admin: true,
        last_updated: new Date(),
      },
    },
  );
  res.json({ success: true });
});

export default router;
