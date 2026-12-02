/**
 * Was payment.php?action=create_order|verify. Important changes:
 *  1. The amount charged is the pending subscription's server-side price —
 *     the browser can no longer choose what it pays.
 *  2. When the gateway confirms payment, THIS code activates the plan.
 *  3. New: gateway webhooks, so a plan still activates if the customer pays and
 *     closes the tab before the browser reports back.
 */
import { Router } from "express";
import crypto from "node:crypto";
import { config } from "../config.js";
import { PaymentOrder, Subscription } from "../models/index.js";
import { ApiError } from "../lib/errors.js";
import { round2, str, text } from "../lib/body.js";
import { dig, fetchJson } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import * as settings from "../services/settings.js";
import { activate } from "../services/activator.js";

const router = Router();
export const webhooks = Router();

// ------------------------------------------------------------------ helpers

/** Test payments (no real money) only while an admin has switched them on in Settings. */
export const testPaymentsOn = async () => (await settings.get("enable_test_payments", "0")) === "1";

/** Admin picks the gateway in Settings; razorpay wins if both are on (same as PHP). */
async function resolveGateway(requested) {
  const razor = (await settings.get("enable_razorpay", "0")) === "1";
  const cashfree = (await settings.get("enable_cashfree", "0")) === "1";
  const test = await testPaymentsOn();
  if (requested === "test" && test) return "test";
  if (!requested && test) return "test";
  if (requested === "razorpay" && razor) return "razorpay";
  if (requested === "cashfree" && cashfree) return "cashfree";
  if (razor) return "razorpay";
  return "cashfree";
}

async function razorpayKeys() {
  return {
    keyId: await settings.get("razorpay_key_id", config.razorpay.keyId),
    keySecret: await settings.get("razorpay_key_secret", config.razorpay.keySecret),
    webhookSecret: await settings.get("razorpay_webhook_secret", config.razorpay.webhookSecret),
  };
}

const basicAuth = (id, secret) => `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

async function cashfree() {
  const appId = await settings.get("cashfree_app_id", config.cashfree.appId);
  const secret = await settings.get("cashfree_secret_key", config.cashfree.secretKey);
  if (!appId || !secret) throw ApiError.badRequest("Cashfree keys not configured");
  const sandbox = appId.toUpperCase().startsWith("TEST") || secret.toLowerCase().includes("cfsk_ma_test");
  return {
    appId,
    secret,
    sandbox,
    baseUrl: sandbox ? "https://sandbox.cashfree.com/pg" : "https://api.cashfree.com/pg",
    headers: { "x-client-id": appId, "x-client-secret": secret, "x-api-version": config.cashfree.apiVersion || "2022-09-01" },
  };
}

/** Constant-time comparison of two signatures. */
export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

export const hmacHex = (data, secret) => crypto.createHmac("sha256", secret).update(data).digest("hex");
export const hmacBase64 = (data, secret) => crypto.createHmac("sha256", secret).update(data).digest("base64");

const sanitizePhone = (raw) => {
  const digits = String(raw ?? "").replace(/[^0-9]/g, "");
  return digits.length < 10 ? "9999999999" : digits.slice(-10);
};

/** Only send customers back to our own site after a Cashfree payment. */
function safeReturnUrl(url) {
  const fallback = `${config.publicUrl}/dashboard?order_id={order_id}`;
  if (!url) return fallback;
  try {
    const origin = new URL(url).origin;
    const allowed = [new URL(config.publicUrl).origin, ...config.corsOrigins];
    return allowed.includes(origin) ? url : fallback;
  } catch {
    return fallback;
  }
}

async function recordOrder(orderId, userId, subId, gateway, amount) {
  await PaymentOrder.create({ order_id: orderId, user_id: userId, subscription_id: subId, gateway, amount, status: "created" });
}

async function markPaidAndActivate(order, paymentId) {
  await PaymentOrder.updateOne(
    { _id: order._id, status: { $ne: "paid" } },
    { $set: { status: "paid", payment_id: paymentId, paid_at: new Date() } },
  );
  if (order.subscription_id != null) await activate(order.subscription_id, paymentId);
}

/** Ask Cashfree for the order; activate if it's PAID for at least our amount. Returns Cashfree's JSON. */
async function checkCashfreeOrder(order) {
  const cf = await cashfree();
  const r = await fetchJson(`${cf.baseUrl}/orders/${encodeURIComponent(order.order_id)}`, { headers: cf.headers, timeoutMs: 20_000 });
  if (!r.ok || !r.data || typeof r.data !== "object") {
    console.warn(`Cashfree verify failed (${r.status}):`, r.data);
    return null;
  }
  const paid = Number(r.data.order_amount ?? 0);
  if (String(r.data.order_status ?? "").toUpperCase() === "PAID" && paid >= round2(order.amount)) {
    await markPaidAndActivate(order, String(r.data.cf_order_id ?? order.order_id));
  }
  return r.data;
}

// ------------------------------------------------------------------ create

router.post("/orders", requireAuth, async (req, res) => {
  const me = req.user;
  const body = req.body ?? {};
  const planType = text(body, "plan_type");
  const filter = { user_id: me.id, payment_status: "pending" };
  if (planType) filter.plan_type = planType.toLowerCase();
  const sub = await Subscription.findOne(filter).sort({ _id: -1 }).lean();
  if (!sub) throw ApiError.badRequest("No pending plan found. Please choose your plan again.");

  const amount = round2(sub.amount);
  if (!(amount > 0)) throw ApiError.badRequest("Nothing to pay for this plan");

  const phone = sanitizePhone(str(body, "customer_phone"));
  const name = text(body, "customer_name", me.name || "Customer");
  const email = text(body, "customer_email", me.email);
  const gateway = await resolveGateway(str(body, "gateway"));

  if (gateway === "test") {
    // No gateway involved: the test payment page confirms it with one click (see /verify).
    const orderId = `TEST_${crypto.randomBytes(8).toString("hex")}`;
    await recordOrder(orderId, me.id, sub._id, "test", amount);
    return res.json({ gateway: "test", order_id: orderId, amount, currency: "INR", plan_type: sub.plan_type });
  }

  if (gateway === "razorpay") {
    const { keyId, keySecret } = await razorpayKeys();
    if (!keyId || !keySecret) throw ApiError.badRequest("Razorpay keys not configured");
    const r = await fetchJson("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { Authorization: basicAuth(keyId, keySecret) },
      body: {
        amount: Math.round(amount * 100), // paise
        currency: "INR",
        receipt: `SUB_${sub._id}_${Date.now()}`.slice(0, 40),
        notes: { customer_id: String(me.id), customer_name: name, customer_email: email, customer_phone: phone },
      },
      timeoutMs: 30_000,
    });
    if (!r.ok || !dig(r.data, "id")) {
      console.warn(`Razorpay order failed (${r.status}):`, r.data);
      throw ApiError.upstream(dig(r.data, "error", "description") ?? "Razorpay order failed");
    }
    await recordOrder(r.data.id, me.id, sub._id, "razorpay", amount);
    return res.json({
      gateway: "razorpay",
      order_id: r.data.id,
      amount: Number(r.data.amount ?? Math.round(amount * 100)),
      currency: r.data.currency ?? "INR",
      key_id: keyId,
      prefill: { name, email, contact: phone },
    });
  }

  const cf = await cashfree();
  const orderId = `ORDER_${crypto.randomBytes(7).toString("hex").slice(0, 13)}_${Math.floor(Date.now() / 1000)}`;
  const r = await fetchJson(`${cf.baseUrl}/orders`, {
    method: "POST",
    headers: cf.headers,
    body: {
      order_id: orderId,
      order_amount: amount,
      order_currency: "INR",
      customer_details: { customer_id: `CUST_${me.id}`, customer_name: name, customer_email: email, customer_phone: phone },
      order_meta: { return_url: safeReturnUrl(str(body, "return_url")) },
    },
    timeoutMs: 30_000,
  });
  if (!r.ok || !dig(r.data, "payment_session_id")) {
    console.warn(`Cashfree order failed (${r.status}):`, r.data);
    throw ApiError.badRequest(dig(r.data, "message") ?? "Payment initiation failed");
  }
  await recordOrder(orderId, me.id, sub._id, "cashfree", amount);
  res.json({ ...r.data, gateway: "cashfree", cf_mode: cf.sandbox ? "sandbox" : "production" });
});

// ------------------------------------------------------------------ verify (browser, after checkout)

router.post("/verify", requireAuth, async (req, res) => {
  const me = req.user;
  const body = req.body ?? {};
  const gateway = str(body, "gateway") ?? (await resolveGateway(null));

  if (gateway === "test") {
    const orderId = str(body, "order_id");
    const order = orderId ? await PaymentOrder.findOne({ order_id: orderId, user_id: me.id, gateway: "test" }).lean() : null;
    const out = { gateway: "test", order_id: orderId };
    if (!order) return res.json({ ...out, order_status: "FAILED", error: "Order not found" });
    if (!(await testPaymentsOn())) return res.json({ ...out, order_status: "FAILED", error: "Test payments are turned off" });
    await markPaidAndActivate(order, `TEST-${orderId}`);
    return res.json({ ...out, order_status: "PAID" });
  }

  if (gateway === "razorpay") {
    const orderId = str(body, "razorpay_order_id");
    const paymentId = str(body, "razorpay_payment_id");
    const signature = str(body, "razorpay_signature");
    const { keySecret } = await razorpayKeys();
    const out = { gateway: "razorpay", order_id: orderId, payment_id: paymentId };
    if (!orderId || !paymentId || !signature || !keySecret) {
      return res.json({ ...out, order_status: "FAILED", error: "Missing params" });
    }
    const order = await PaymentOrder.findOne({ order_id: orderId, user_id: me.id }).lean();
    const valid = Boolean(order) && safeEqual(hmacHex(`${orderId}|${paymentId}`, keySecret), signature.trim().toLowerCase());
    if (valid) await markPaidAndActivate(order, paymentId);
    return res.json({ ...out, order_status: valid ? "PAID" : "FAILED" });
  }

  const orderId = str(body, "order_id");
  if (!orderId) throw ApiError.badRequest("order_id required");
  const order = await PaymentOrder.findOne({ order_id: orderId, user_id: me.id }).lean();
  if (!order) return res.json({ order_status: "FAILED", error: "Order not found" });
  const data = await checkCashfreeOrder(order);
  if (!data) return res.json({ order_status: "UNKNOWN", error: "Could not reach payment gateway" });
  res.json(data); // React reads order_status from Cashfree's own response, as before
});

// ------------------------------------------------------------------ webhooks (gateway → server)
// Mounted with express.raw() so req.body is the exact bytes the signature covers.

/** Razorpay: Dashboard → Webhooks → URL https://<site>/api/payments/webhooks/razorpay, events payment.captured + order.paid. */
webhooks.post("/razorpay", async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
  const { keyId, keySecret, webhookSecret } = await razorpayKeys();
  if (!webhookSecret) return res.status(503).json({ error: "Webhook secret not configured" });
  if (!safeEqual(hmacHex(raw, webhookSecret), String(req.get("x-razorpay-signature") ?? ""))) {
    return res.status(400).json({ error: "Invalid signature" });
  }
  let event;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Invalid JSON" });
  }
  const orderId = dig(event, "payload", "payment", "entity", "order_id") ?? dig(event, "payload", "order", "entity", "id");
  const paymentId = dig(event, "payload", "payment", "entity", "id") ?? orderId;
  const order = orderId ? await PaymentOrder.findOne({ order_id: orderId, gateway: "razorpay" }).lean() : null;
  if (order && order.status !== "paid" && keyId && keySecret) {
    // Don't trust the payload's numbers: ask Razorpay for the order itself.
    const r = await fetchJson(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: basicAuth(keyId, keySecret) },
      timeoutMs: 20_000,
    });
    const fullyPaid = r.ok && dig(r.data, "status") === "paid" && Number(dig(r.data, "amount_paid") ?? 0) >= Math.round(order.amount * 100);
    if (fullyPaid) await markPaidAndActivate(order, String(paymentId));
  }
  res.json({ ok: true }); // 200 for unknown orders too, so Razorpay stops retrying
});

/** Cashfree: Developers → Webhooks → URL https://<site>/api/payments/webhooks/cashfree (payment success). */
webhooks.post("/cashfree", async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const secret = await settings.get("cashfree_secret_key", config.cashfree.secretKey);
  if (!secret) return res.status(503).json({ error: "Cashfree keys not configured" });
  const timestamp = String(req.get("x-webhook-timestamp") ?? "");
  if (!timestamp || !safeEqual(hmacBase64(timestamp + raw, secret), String(req.get("x-webhook-signature") ?? ""))) {
    return res.status(400).json({ error: "Invalid signature" });
  }
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: "Invalid JSON" });
  }
  const orderId = dig(event, "data", "order", "order_id");
  const order = orderId ? await PaymentOrder.findOne({ order_id: String(orderId), gateway: "cashfree" }).lean() : null;
  if (order && order.status !== "paid") await checkCashfreeOrder(order); // re-checks the order with Cashfree
  res.json({ ok: true });
});

export default router;
