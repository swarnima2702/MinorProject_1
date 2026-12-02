/**
 * Was admin/coupons.php, admin/transactions.php, admin/withdrawals.php,
 * admin/adjust_balance.php, admin/settings.php and admin/cms.php (POST).
 */
import { Router } from "express";
import multer from "multer";
import { Coupon, Page, Profile, ReferralEarning, Subscription, User, Withdrawal } from "../../models/index.js";
import { upsert } from "../../db.js";
import { ApiError, isDuplicateKey } from "../../lib/errors.js";
import { dbl, has, int, money, str, text, truthy } from "../../lib/body.js";
import { parseLocalDateTime } from "../../lib/dates.js";
import { IMAGES, IMAGES_AND_PDF, saveUpload } from "../../lib/files.js";
import { row } from "../../lib/serialize.js";
import { isPaid } from "../../core/plans.js";
import * as settings from "../../services/settings.js";
import { activate } from "../../services/activator.js";

const router = Router();

const TXN_STATUSES = ["pending", "completed", "failed", "cancelled", "upgraded", "refunded"];
const WITHDRAWAL_STATUSES = ["pending", "approved", "rejected"];
const SETTING_KEY = /^[A-Za-z0-9_-]{1,100}$/;

// multipart forms (settings with logo uploads, payout screenshots) — files kept in memory, max 10 MB
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 10, fields: 300 } });

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const first = (v) => (Array.isArray(v) ? v[0] : v);

function dateField(b, field) {
  try {
    return parseLocalDateTime(str(b, field));
  } catch {
    throw ApiError.badRequest(`Invalid date: ${str(b, field)}`);
  }
}

const maxUses = (b) => {
  const raw = str(b, "max_uses");
  if (raw == null || raw.trim() === "") return null;
  return int(b, "max_uses");
};

function discountType(b) {
  const t = str(b, "discount_type", "percent");
  if (t !== "percent" && t !== "fixed") throw ApiError.badRequest("discount_type must be percent or fixed");
  return t;
}

// ------------------------------------------------------------- coupons

router.get("/coupons", async (_req, res) => {
  res.json((await Coupon.find().sort({ _id: -1 }).lean()).map(row));
});

router.get("/coupons/analytics", async (_req, res) => {
  const docs = await Coupon.find(
    {},
    { code: 1, discount_type: 1, discount_value: 1, applies_to: 1, used_count: 1, max_uses: 1, is_active: 1, valid_until: 1, created_at: 1 },
  )
    .sort({ used_count: -1, _id: -1 })
    .lean();
  const now = new Date();
  let redemptions = 0;
  let activeCount = 0;
  let expired = 0;
  let exhausted = 0;
  for (const c of docs) {
    const used = c.used_count ?? 0;
    redemptions += used;
    if (c.is_active) activeCount++;
    if (c.valid_until && c.valid_until < now) expired++;
    if (c.max_uses != null && used >= c.max_uses) exhausted++;
  }
  res.json({
    total_coupons: docs.length,
    active_coupons: activeCount,
    expired_coupons: expired,
    exhausted_coupons: exhausted,
    total_redemptions: redemptions,
    top_coupons: docs.slice(0, 5).map(row),
  });
});

router.post("/coupons", async (req, res) => {
  const b = req.body ?? {};
  const code = (text(b, "code", "") ?? "").toUpperCase();
  if (!code) throw ApiError.badRequest("Code required");
  try {
    const c = await Coupon.create({
      code,
      discount_type: discountType(b),
      discount_value: dbl(b, "discount_value", 0),
      max_uses: maxUses(b),
      min_amount: dbl(b, "min_amount", 0),
      applies_to: text(b, "applies_to", "all"),
      valid_from: dateField(b, "valid_from"),
      valid_until: dateField(b, "valid_until"),
      is_active: truthy(b, "is_active"),
    });
    res.json({ success: true, id: c._id });
  } catch (err) {
    if (isDuplicateKey(err)) throw ApiError.badRequest("Coupon code already exists");
    throw err;
  }
});

router.patch("/coupons/:id", async (req, res) => {
  const b = req.body ?? {};
  const set = {};
  const present = (f) => Object.prototype.hasOwnProperty.call(b, f);
  if (present("code")) set.code = (text(b, "code", "") ?? "").toUpperCase();
  if (present("discount_type")) set.discount_type = discountType(b);
  if (present("discount_value")) set.discount_value = dbl(b, "discount_value", 0);
  if (present("max_uses")) set.max_uses = maxUses(b);
  if (present("min_amount")) set.min_amount = dbl(b, "min_amount", 0);
  if (present("applies_to")) set.applies_to = str(b, "applies_to");
  if (present("valid_from")) set.valid_from = dateField(b, "valid_from");
  if (present("valid_until")) set.valid_until = dateField(b, "valid_until");
  if (present("is_active")) set.is_active = truthy(b, "is_active");
  if (Object.keys(set).length === 0) return res.json({ success: true });
  try {
    await Coupon.updateOne({ _id: Number(req.params.id) }, { $set: set });
  } catch (err) {
    if (isDuplicateKey(err)) throw ApiError.badRequest("Coupon code already exists");
    throw err;
  }
  res.json({ success: true });
});

router.delete("/coupons/:id", async (req, res) => {
  await Coupon.deleteOne({ _id: Number(req.params.id) });
  res.json({ success: true });
});

// ------------------------------------------------------------- transactions

router.get("/transactions", async (req, res) => {
  const status = (str(req.query, "status") ?? "all").toLowerCase();
  const gateway = (str(req.query, "gateway") ?? "all").toLowerCase();
  const q = (str(req.query, "q") ?? "").trim();

  const filter = {};
  if (status && status !== "all") filter.payment_status = status;
  if (gateway && gateway !== "all") filter.payment_method = new RegExp(escapeRe(gateway), "i");
  if (q) {
    const like = new RegExp(escapeRe(q), "i");
    const users = await User.find({ $or: [{ email: like }, { name: like }] }, { _id: 1 }).lean();
    filter.$or = [{ user_id: { $in: users.map((u) => u._id) } }, { transaction_id: like }];
    if (/^\d+$/.test(q)) filter.$or.push({ _id: Number(q) });
  }

  const subs = await Subscription.find(filter, { status: 0, coupon_code: 0, replaces_subscription_id: 0 })
    .sort({ start_date: -1, _id: -1 })
    .limit(500)
    .lean();
  const [users, profiles] = await Promise.all([
    User.find({ _id: { $in: subs.map((s) => s.user_id) } }, { name: 1, email: 1 }).lean(),
    Profile.find({ _id: { $in: subs.map((s) => s.profile_id) } }, { name: 1 }).lean(),
  ]);
  const u = new Map(users.map((x) => [x._id, x]));
  const p = new Map(profiles.map((x) => [x._id, x]));
  const transactions = subs.map((s) => ({
    ...row(s),
    email: u.get(s.user_id)?.email ?? null,
    user_name: u.get(s.user_id)?.name ?? null,
    profile_name: p.get(s.profile_id)?.name ?? null,
  }));

  const [agg] = await Subscription.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        revenue: { $sum: { $cond: [{ $eq: ["$payment_status", "completed"] }, "$amount", 0] } },
        completed_count: { $sum: { $cond: [{ $eq: ["$payment_status", "completed"] }, 1, 0] } },
        pending_count: { $sum: { $cond: [{ $eq: ["$payment_status", "pending"] }, 1, 0] } },
        failed_count: { $sum: { $cond: [{ $in: ["$payment_status", ["failed", "cancelled"]] }, 1, 0] } },
      },
    },
  ]);
  const stats = agg
    ? { total: agg.total, revenue: Math.round(agg.revenue * 100) / 100, completed_count: agg.completed_count, pending_count: agg.pending_count, failed_count: agg.failed_count }
    : { total: 0, revenue: 0, completed_count: 0, pending_count: 0, failed_count: 0 };
  res.json({ transactions, stats });
});

/** Manual status change. Marking a plan "completed" runs the full activation (referral, coupon, upgrade). */
router.patch("/transactions/:id", async (req, res) => {
  const b = req.body ?? {};
  const id = Number(req.params.id);
  const status = str(b, "payment_status");
  if (!status) throw ApiError.badRequest("id and payment_status required");
  if (!TXN_STATUSES.includes(status)) throw ApiError.badRequest(`Invalid status. Allowed: ${TXN_STATUSES.join(", ")}`);
  const sub = Number.isInteger(id) ? await Subscription.findById(id).lean() : null;
  if (!sub) throw ApiError.notFound("Subscription not found");

  if (status === "completed" && !isPaid(sub.payment_status)) await activate(id, str(b, "transaction_id"));
  else await Subscription.updateOne({ _id: id }, { $set: { payment_status: status } });

  const set = {};
  if (has(b, "transaction_id")) set.transaction_id = str(b, "transaction_id");
  if (has(b, "admin_note")) set.admin_note = str(b, "admin_note");
  if (Object.keys(set).length) await Subscription.updateOne({ _id: id }, { $set: set });
  res.json({ success: true });
});

// ------------------------------------------------------------- withdrawals & balance

router.get("/withdrawals", async (_req, res) => {
  const list = await Withdrawal.find().sort({ requested_at: -1, _id: -1 }).lean();
  const users = new Map((await User.find({ _id: { $in: list.map((w) => w.user_id) } }, { name: 1, email: 1 }).lean()).map((x) => [x._id, x]));
  res.json(
    list
      .filter((w) => users.has(w.user_id)) // was an INNER JOIN
      .map((w) => ({ ...row(w), name: users.get(w.user_id).name, email: users.get(w.user_id).email })),
  );
});

router.post("/withdrawals", upload.any(), async (req, res) => {
  const b = req.body ?? {};
  const id = int({ id: first(b.id) }, "id", 0);
  const status = str({ s: first(b.status) }, "s");
  if (!id || !status || !WITHDRAWAL_STATUSES.includes(status)) throw ApiError.badRequest("ID and status required");
  const w = await Withdrawal.findById(id, { screenshot_url: 1 }).lean();
  if (!w) throw ApiError.notFound("Withdrawal not found");
  let url = w.screenshot_url ?? "";
  const shot = (req.files ?? []).find((f) => f.fieldname === "screenshot" && f.size > 0);
  if (shot) url = await saveUpload(shot, `withdrawal_${id}`, IMAGES_AND_PDF);
  await Withdrawal.updateOne(
    { _id: id },
    { $set: { status, transaction_id: str({ t: first(b.transaction_id) }, "t", ""), screenshot_url: url, processed_at: new Date() } },
  );
  res.json({ success: true, screenshot_url: url });
});

router.post("/balance-adjustments", async (req, res) => {
  const b = req.body ?? {};
  const userId = int(b, "user_id", 0);
  const amount = money(b, "amount");
  const type = str(b, "type", "add");
  if (userId <= 0) throw ApiError.badRequest("Missing required parameters");
  if (amount == null || !(amount > 0)) throw ApiError.badRequest("Invalid amount. Must be a positive number.");
  if (type !== "add" && type !== "remove") throw ApiError.badRequest('Invalid type. Must be "add" or "remove".');
  if (!(await User.exists({ _id: userId }))) throw ApiError.notFound("User not found");
  await ReferralEarning.create({
    user_id: userId,
    referred_user_id: null,
    subscription_id: null,
    amount: type === "remove" ? -amount : amount,
    description: str(b, "description", ""),
    adjusted_by_admin_id: req.user.id,
    is_admin_adjustment: true,
    status: "completed",
  });
  res.json({ success: true, message: "Balance adjusted successfully" });
});

// ------------------------------------------------------------- settings & CMS

router.get("/settings", async (_req, res) => {
  res.json(await settings.all());
});

/** multipart/form-data like the PHP form: text fields + optional logo / favicon files. */
router.post("/settings", upload.any(), async (req, res) => {
  for (const [key, value] of Object.entries(req.body ?? {})) {
    if (key === "admin_id" || key === "_t") continue; // old PHP form field / cache-buster
    if (!SETTING_KEY.test(key)) throw ApiError.badRequest(`Invalid setting name: ${key}`);
    await settings.put(key, first(value));
  }
  for (const file of req.files ?? []) {
    if (!file.size) continue;
    if (!SETTING_KEY.test(file.fieldname)) throw ApiError.badRequest(`Invalid setting name: ${file.fieldname}`);
    await settings.put(file.fieldname, await saveUpload(file, file.fieldname, IMAGES));
  }
  res.json({ success: true });
});

router.post("/pages", async (req, res) => {
  const b = req.body ?? {};
  const slug = text(b, "slug", "");
  if (!slug || !/^[a-z0-9-]{1,100}$/.test(slug)) throw ApiError.badRequest("Slug required (a-z, 0-9, -)");
  await upsert(Page, { slug }, { $set: { title: str(b, "title", ""), content: str(b, "content", ""), updated_at: new Date() } });
  res.json({ success: true });
});

export default router;
