/** Was subscriptions.php. The user always comes from the login token. */
import { Router } from "express";
import { PaymentOrder, Profile, Subscription } from "../models/index.js";
import { ApiError } from "../lib/errors.js";
import { int, str } from "../lib/body.js";
import { addDays, today } from "../lib/dates.js";
import * as plans from "../core/plans.js";
import * as pricing from "../services/pricing.js";
import { activate } from "../services/activator.js";

const router = Router();

/** A profile id that belongs to this user (the body's, or their own). */
async function resolveProfile(me, requested) {
  if (requested > 0) {
    const owned = await Profile.findOne({ _id: requested, user_id: me.id }, { _id: 1 }).lean();
    if (owned) return owned._id;
  }
  const own = await Profile.findOne({ user_id: me.id }, { _id: 1 }).lean();
  if (!own) throw ApiError.badRequest("Please complete your profile first");
  return own._id;
}

const sanitizeMethod = (m) => {
  const s = String(m ?? "online").replace(/[^A-Za-z0-9_-]/g, "");
  return s === "" ? "online" : s.slice(0, 50);
};

const result = (id, userId, profileId, status, amount) => ({
  id,
  user_id: userId,
  profile_id: profileId,
  payment_status: status,
  amount,
});

/**
 * PATCH /api/subscriptions/:id — the React app calls this after payment.
 * It can only move a plan to "completed" if the gateway already confirmed a
 * payment for it (see payments verify). Otherwise → 402.
 */
async function updateStatus(me, id, body) {
  const sub = await Subscription.findOne({ _id: id, user_id: me.id }).lean();
  if (!sub) throw ApiError.notFound("Subscription not found");
  const requested = (str(body, "payment_status") ?? "").toLowerCase();
  const current = String(sub.payment_status ?? "").toLowerCase();

  if (plans.isPaid(requested)) {
    if (plans.isPaid(current)) return { success: true };
    const order = await PaymentOrder.findOne({ subscription_id: id, status: "paid" }).sort({ _id: -1 }).lean();
    if (!order) throw ApiError.paymentRequired("Payment not confirmed yet");
    await activate(id, order.payment_id ?? order.order_id);
    return { success: true };
  }
  if ((requested === "failed" || requested === "cancelled") && current === "pending") {
    await Subscription.updateOne({ _id: id, payment_status: "pending" }, { $set: { payment_status: requested } });
    return { success: true };
  }
  throw ApiError.badRequest("Status change not allowed");
}

/** Active plan or JSON null. */
router.get("/active", async (req, res) => {
  res.json(await pricing.activeSubscription(req.user.id));
});

router.get("/", async (req, res) => {
  const subs = await Subscription.find({ user_id: req.user.id }).sort({ start_date: -1, _id: -1 }).lean();
  res.json(subs.length ? await pricing.withNames(subs) : []);
});

router.get("/preview", async (req, res) => {
  const newPlan = str(req.query, "new_plan");
  if (!newPlan || !newPlan.trim()) throw ApiError.badRequest("new_plan required");
  res.json(await pricing.preview(req.user.id, newPlan));
});

/**
 * Creates a plan for the logged-in user. The browser's amount, end date and
 * payment_status are IGNORED — the server prices it, and a paid plan stays
 * "pending" until the payment gateway confirms it.
 */
router.post("/", async (req, res) => {
  const me = req.user;
  const body = req.body ?? {};
  // GetStarted.jsx re-uses this endpoint to report a finished Razorpay payment.
  if (str(body, "action") === "update_status" && int(body, "id", 0) > 0) {
    return res.json(await updateStatus(me, int(body, "id"), body));
  }

  const planType = plans.normalize(str(body, "plan_type"));
  const profileId = await resolveProfile(me, int(body, "profile_id", 0));
  const method = sanitizeMethod(str(body, "payment_method", "online"));

  if (planType === "trial") {
    if (await Subscription.exists({ user_id: me.id, plan_type: /^trial$/i })) {
      throw ApiError.conflict("Your free trial has already been used");
    }
    const sub = await Subscription.create({
      user_id: me.id,
      profile_id: profileId,
      plan_type: "trial",
      plan_days: 1,
      end_date: addDays(today(), 1),
      amount: 0,
      payment_method: "free",
      payment_status: "completed",
    });
    return res.json(result(sub._id, me.id, profileId, "completed", 0));
  }

  if (!plans.isPurchasable(planType)) throw ApiError.badRequest(`Unknown plan: ${planType}`);

  const q = await pricing.quote(me.id, planType, str(body, "coupon_code"));
  if (q.blocked) throw ApiError.badRequest(q.message);

  const sub = await Subscription.create({
    user_id: me.id,
    profile_id: profileId,
    plan_type: planType,
    plan_days: q.days,
    end_date: q.endDate,
    amount: q.finalAmount,
    payment_method: method,
    payment_status: "pending",
    coupon_code: q.couponCode,
    replaces_subscription_id: q.replacesSubscriptionId,
  });

  let status = "pending";
  if (q.finalAmount === 0) {
    // Upgrade credit + coupon covered everything — nothing to pay.
    await activate(sub._id, `FREE-${sub._id}`);
    status = "completed";
  }
  res.json(result(sub._id, me.id, profileId, status, q.finalAmount));
});

router.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw ApiError.notFound("Subscription not found");
  res.json(await updateStatus(req.user, id, req.body ?? {}));
});

export default router;
