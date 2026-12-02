/** End-to-end API tests against a real MongoDB (gateways and OpenAI are faked). */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { api, calls, createProfile, makeAdmin, mockFetch, models, settings, setup, signup, teardown } from "./helpers.js";
import jwt from "jsonwebtoken";

const { addDays, today } = await import("../src/lib/dates.js");
const { sendDue } = await import("../src/services/reminders.js");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const hmacHex = (data, key) => crypto.createHmac("sha256", key).update(data).digest("hex");

const MEAL_PLAN = {
  day_title: "Day of Balance",
  target_stats: { calories: 1700 },
  timeline: [
    { title: "Breakfast", option_1: { name: "Moong Dal Cheela" }, option_2: { name: "Ragi Dosa" } },
    { title: "Mid-Morning Snack", name: "Roasted Chana" },
  ],
};

/** Fake outside world. Razorpay orders are "paid" unless told otherwise. */
function fakeServices({ razorpayPaid = true, cashfreeStatus = "PAID" } = {}) {
  const orders = new Map();
  mockFetch([
    [/api\.razorpay\.com\/v1\/orders$/, (_u, init) => {
      const body = JSON.parse(init.body);
      const id = `order_${crypto.randomBytes(4).toString("hex")}`;
      orders.set(id, body.amount);
      return { body: { id, amount: body.amount, currency: "INR", status: "created" } };
    }],
    [/api\.razorpay\.com\/v1\/orders\/(.+)$/, (u) => {
      const id = decodeURIComponent(u.split("/").pop());
      return { body: { id, status: razorpayPaid ? "paid" : "attempted", amount_paid: razorpayPaid ? orders.get(id) ?? 0 : 0 } };
    }],
    [/sandbox\.cashfree\.com\/pg\/orders$/, (_u, init) => {
      const body = JSON.parse(init.body);
      orders.set(body.order_id, body.order_amount);
      return { body: { order_id: body.order_id, payment_session_id: "session_123", order_status: "ACTIVE" } };
    }],
    [/sandbox\.cashfree\.com\/pg\/orders\/(.+)$/, (u) => {
      const id = decodeURIComponent(u.split("/").pop());
      return { body: { order_id: id, cf_order_id: 98765, order_status: cashfreeStatus, order_amount: orders.get(id) ?? 0 } };
    }],
    ["api.openai.com", (_u, init) => {
      const req = JSON.parse(init.body);
      const isSwap = req.messages[0].content.startsWith("You are a precise nutrition JSON API");
      const content = isSwap ? { name: "Paneer Bowl", calories: 500, protein: 30 } : MEAL_PLAN;
      return { body: { choices: [{ message: { content: JSON.stringify(content) } }] } };
    }],
    ["onesignal.com", () => ({ body: { id: "notif_1" } })],
    ["oauth2.googleapis.com/tokeninfo", (u) =>
      u.includes("good-token")
        ? { body: { aud: "785889991022-6jfg7dqe45cfecf1n0e3kubor89lof3p.apps.googleusercontent.com", sub: "g-123", email: "Gmail.User@gmail.com", email_verified: "true", name: "G User" } }
        : u.includes("link-token")
          ? { body: { aud: "785889991022-6jfg7dqe45cfecf1n0e3kubor89lof3p.apps.googleusercontent.com", sub: "g-asha", email: "asha@example.com", email_verified: "true", name: "Asha G" } }
        : u.includes("other-app")
          ? { body: { aud: "someone-else", sub: "g-9", email: "x@gmail.com", email_verified: "true" } }
          : { status: 400, body: { error: "invalid_token" } }],
  ]);
}

/** Buy a plan through Razorpay and confirm it like the browser would. */
async function buyWithRazorpay(auth, planType, extra = {}) {
  const sub = (await api().post("/api/subscriptions").set("Authorization", auth).send({ plan_type: planType, ...extra }).expect(200)).body;
  if (sub.payment_status === "completed") return sub;
  const order = (await api().post("/api/payments/orders").set("Authorization", auth).send({ gateway: "razorpay", plan_type: planType }).expect(200)).body;
  const paymentId = `pay_${crypto.randomBytes(4).toString("hex")}`;
  const verify = await api()
    .post("/api/payments/verify")
    .set("Authorization", auth)
    .send({ gateway: "razorpay", razorpay_order_id: order.order_id, razorpay_payment_id: paymentId, razorpay_signature: hmacHex(`${order.order_id}|${paymentId}`, "rzp_test_secret") })
    .expect(200);
  assert.equal(verify.body.order_status, "PAID");
  return { ...sub, order };
}

before(async () => {
  await setup();
  fakeServices();
});
after(teardown);

// ===================================================================== auth

describe("auth", () => {
  test("signup, case-insensitive email, login, me", async () => {
    const a = await signup("Asha@Example.com", { name: "Asha" });
    assert.equal(a.user.email, "asha@example.com");
    assert.equal(a.user.is_admin, 0);
    assert.match(a.user.referral_code, /^[A-Z2-9]{8}$/);
    assert.equal(a.user.token, a.token); // pages save data.user — the token travels with it

    const dup = await api().post("/api/auth/signup").send({ email: "ASHA@example.com", password: "secret12" }).expect(400);
    assert.equal(dup.body.message, "Email already registered");

    await api().post("/api/auth/login").send({ email: "asha@example.com", password: "wrong-pass" }).expect(401);
    const login = await api().post("/api/auth/login").send({ email: "  ASHA@EXAMPLE.COM ", password: "secret12" }).expect(200);
    const me = await api().get("/api/auth/me").set("Authorization", `Bearer ${login.body.token}`).expect(200);
    assert.equal(me.body.name, "Asha");
    assert.equal(me.body.password, undefined);
  });

  test("validation", async () => {
    await api().post("/api/auth/signup").send({ email: "short@example.com", password: "123" }).expect(400);
    await api().post("/api/auth/signup").send({ email: "not-an-email", password: "secret12" }).expect(400);
    await api().post("/api/auth/login").send({}).expect(400);
  });

  test("NoSQL-injection style bodies don't log anyone in", async () => {
    const r = await api().post("/api/auth/login").send({ email: { $ne: null }, password: { $ne: null } });
    assert.ok(r.status === 400 || r.status === 401);
    assert.equal(r.body.token, undefined);
  });

  test("forged or tampered tokens are rejected", async () => {
    const forged = jwt.sign({}, "some-other-secret-that-is-long-enough!!", { subject: "1" });
    await api().get("/api/profile").set("Authorization", `Bearer ${forged}`).expect(401);
    await api().get("/api/profile").set("Authorization", "Bearer mock_token_1").expect(401); // the old PHP token
    await api().get("/api/profile").expect(401);
  });

  test("Google sign-in checks the token with Google and our client id", async () => {
    await api().post("/api/auth/google").send({ credential: "bad" }).expect(401);
    await api().post("/api/auth/google").send({ credential: "other-app" }).expect(401);
    const r = await api().post("/api/auth/google").send({ credential: "good-token" }).expect(200);
    assert.equal(r.body.user.email, "gmail.user@gmail.com");
    const again = await api().post("/api/auth/google").send({ credential: "good-token" }).expect(200);
    assert.equal(again.body.user.id, r.body.user.id);
  });

  test("Google + email: same email is the same account, with clear messages", async () => {
    // Asha signed up with email + password earlier; Google with that email lands in the same account
    const asha = await models.User.findOne({ email: "asha@example.com" }).lean();
    const g = await api().post("/api/auth/google").send({ credential: "link-token" }).expect(200);
    assert.equal(g.body.user.id, asha._id);
    await api().post("/api/auth/login").send({ email: "asha@example.com", password: "secret12" }).expect(200); // password still works

    // A Google-only account trying a password gets told to use Google
    const login = await api().post("/api/auth/login").send({ email: "gmail.user@gmail.com", password: "whatever1" }).expect(401);
    assert.match(login.body.message, /signs in with Google/);
    const signup = await api().post("/api/auth/signup").send({ email: "Gmail.User@gmail.com", password: "secret12" }).expect(400);
    assert.match(signup.body.message, /through Google/);
  });
});

// ===================================================================== access control

describe("access control", () => {
  test("users can't reach admin routes or become admin", async () => {
    const u = await signup("mallory@example.com");
    await api().get("/api/admin/users").set("Authorization", u.auth).expect(403);
    await api().post("/api/profile").set("Authorization", u.auth).send({ is_admin: 1, name: "M" }).expect(200);
    await api().get("/api/admin/analytics").set("Authorization", u.auth).expect(403);
    assert.equal((await models.User.findById(u.id).lean()).is_admin, false);
  });

  test("admin rights are checked live from the database", async () => {
    const u = await signup("temp-admin@example.com");
    await makeAdmin(u.id);
    await api().get("/api/admin/users").set("Authorization", u.auth).expect(200);
    await models.User.updateOne({ _id: u.id }, { $set: { is_admin: false } });
    await api().get("/api/admin/users").set("Authorization", u.auth).expect(403);
  });
});

// ===================================================================== profile + plans + payments

describe("profile, plans and payments", () => {
  let asha;
  let weekly;

  before(async () => {
    asha = await signup("asha2@example.com", { name: "Asha Two" });
  });

  test("profile: empty, create, merge extended data, email conflicts", async () => {
    const empty = (await api().get("/api/profile").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(empty.id, null);
    assert.equal(empty.name, "Asha Two");

    await createProfile(asha.auth, { extended_data: { city: "Pune", dietType: ["Vegetarian"] }, phone: "98765 43210" });
    await api().post("/api/profile").set("Authorization", asha.auth).send({ formData: { sleepHours: "7" } }).expect(200);
    const p = (await api().get("/api/profile").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(p.gender, "female");
    assert.equal(p.city, "Pune");
    assert.equal(p.phone, "98765 43210");
    assert.deepEqual(p.extended_data.dietType, ["Vegetarian"]);
    assert.equal(p.extended_data.sleepHours, "7"); // merged, not overwritten
    assert.equal(await models.Profile.countDocuments({ user_id: asha.id }), 1);

    await signup("taken@example.com");
    const clash = await api().post("/api/profile").set("Authorization", asha.auth).send({ email: "taken@example.com" }).expect(409);
    assert.match(clash.body.message, /already used/);
  });

  test("free trial once", async () => {
    const t = (await api().post("/api/subscriptions").set("Authorization", asha.auth).send({ plan_type: "trial" }).expect(200)).body;
    assert.equal(t.payment_status, "completed");
    await api().post("/api/subscriptions").set("Authorization", asha.auth).send({ plan_type: "trial" }).expect(409);
  });

  test("the server prices plans and ignores the browser's amount/status", async () => {
    const sub = (
      await api()
        .post("/api/subscriptions")
        .set("Authorization", asha.auth)
        .send({ plan_type: "weekly", amount: 1, payment_status: "completed", end_date: "2030-01-01" })
        .expect(200)
    ).body;
    assert.equal(sub.payment_status, "pending");
    assert.equal(sub.amount, 299);
    const stored = await models.Subscription.findById(sub.id).lean();
    assert.equal(stored.end_date, addDays(today(), 7));

    // can't self-activate without a confirmed payment
    await api().patch(`/api/subscriptions/${sub.id}`).set("Authorization", asha.auth).send({ payment_status: "completed" }).expect(402);
    await api().post("/api/subscriptions").set("Authorization", asha.auth).send({ action: "update_status", id: sub.id, payment_status: "paid" }).expect(402);
  });

  test("Razorpay: bad signature fails, good signature activates", async () => {
    const order = (await api().post("/api/payments/orders").set("Authorization", asha.auth).send({ gateway: "razorpay", plan_type: "weekly", customer_phone: "+91 98765-43210" }).expect(200)).body;
    assert.equal(order.gateway, "razorpay");
    assert.equal(order.amount, 29900); // paise, from the server's price
    assert.equal(order.key_id, "rzp_test_key");
    assert.equal(calls.at(-1).body.notes.customer_phone, "9876543210");

    const bad = await api().post("/api/payments/verify").set("Authorization", asha.auth)
      .send({ gateway: "razorpay", razorpay_order_id: order.order_id, razorpay_payment_id: "pay_1", razorpay_signature: "deadbeef" }).expect(200);
    assert.equal(bad.body.order_status, "FAILED");

    const sig = hmacHex(`${order.order_id}|pay_1`, "rzp_test_secret");
    const ok = await api().post("/api/payments/verify").set("Authorization", asha.auth)
      .send({ gateway: "razorpay", razorpay_order_id: order.order_id, razorpay_payment_id: "pay_1", razorpay_signature: sig }).expect(200);
    assert.equal(ok.body.order_status, "PAID");

    weekly = (await api().get("/api/subscriptions/active").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(weekly.plan_type, "weekly");
    assert.equal(weekly.transaction_id, "pay_1");
    assert.equal(weekly.profile_name, "Asha");
    assert.match(weekly.start_date, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/); // PHP-style date strings

    // the browser's follow-up PATCH is now accepted (already paid)
    await api().patch(`/api/subscriptions/${weekly.id}`).set("Authorization", asha.auth).send({ payment_status: "completed" }).expect(200);
    // someone else's order can't be verified with your login
    const eve = await signup("eve@example.com");
    const stolen = await api().post("/api/payments/verify").set("Authorization", eve.auth)
      .send({ gateway: "razorpay", razorpay_order_id: order.order_id, razorpay_payment_id: "pay_1", razorpay_signature: sig }).expect(200);
    assert.equal(stolen.body.order_status, "FAILED");
  });

  test("upgrade gets credit, downgrade is blocked, coupons apply", async () => {
    const down = (await api().get("/api/subscriptions/preview?new_plan=daily").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(down.mode, "downgrade");
    assert.equal(down.blocked, true);
    await api().post("/api/subscriptions").set("Authorization", asha.auth).send({ plan_type: "daily" }).expect(400);

    const up = (await api().get("/api/subscriptions/preview?new_plan=monthly").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(up.mode, "upgrade");
    assert.equal(up.credit, 299); // 7 of 7 days unused
    assert.equal(up.final_amount, 700);
    assert.equal(up.current_sub_id, weekly.id);

    await models.Coupon.create({ code: "SAVE10", discount_type: "percent", discount_value: 10, is_active: true });
    const check = (await api().post("/api/coupons/validate").send({ code: "save10", plan_type: "monthly", amount: 999 }).expect(200)).body;
    assert.deepEqual([check.valid, check.discount_amount, check.final_amount], [true, 99.9, 899.1]);

    const monthly = await buyWithRazorpay(asha.auth, "monthly", { coupon_code: "Save10" });
    assert.equal(monthly.amount, 600.1); // 999 − 299 credit − 99.90 coupon
    const old = await models.Subscription.findById(weekly.id).lean();
    assert.equal(old.payment_status, "upgraded");
    assert.equal((await models.Coupon.findOne({ code: "SAVE10" }).lean()).used_count, 1);
    const active = (await api().get("/api/subscriptions/active").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(active.plan_type, "monthly");

    const all = (await api().get("/api/subscriptions").set("Authorization", asha.auth).expect(200)).body;
    assert.equal(all.length, 3);
  });

  test("Cashfree: order, verify, and only our own site as return URL", async () => {
    await settings.put("enable_cashfree", "1");
    const bob = await signup("bob@example.com");
    await createProfile(bob.auth, { gender: "male" });
    await api().post("/api/subscriptions").set("Authorization", bob.auth).send({ plan_type: "daily" }).expect(200);
    const order = (
      await api().post("/api/payments/orders").set("Authorization", bob.auth)
        .send({ gateway: "cashfree", plan_type: "daily", return_url: "https://evil.example/steal?order_id={order_id}" }).expect(200)
    ).body;
    assert.equal(order.gateway, "cashfree");
    assert.equal(order.cf_mode, "sandbox");
    assert.match(calls.at(-1).body.order_meta.return_url, /^https:\/\/mrdietplan\.in\/dashboard/);
    assert.equal(calls.at(-1).body.order_amount, 49);

    const orderId = calls.at(-1).body.order_id;
    const v = (await api().post("/api/payments/verify").set("Authorization", bob.auth).send({ gateway: "cashfree", order_id: orderId }).expect(200)).body;
    assert.equal(v.order_status, "PAID");
    assert.equal((await api().get("/api/subscriptions/active").set("Authorization", bob.auth)).body.plan_type, "daily");
    await settings.put("enable_cashfree", "0");
  });

  test("a ₹0 checkout (coupon covers everything) activates without a gateway", async () => {
    await models.Coupon.create({ code: "FREEDAY", discount_type: "fixed", discount_value: 5000, applies_to: "daily", is_active: true });
    const cara = await signup("cara@example.com");
    await createProfile(cara.auth);
    const sub = (await api().post("/api/subscriptions").set("Authorization", cara.auth).send({ plan_type: "daily", coupon_code: "freeday" }).expect(200)).body;
    assert.equal(sub.payment_status, "completed");
    assert.equal(sub.amount, 0);
  });
});

// ===================================================================== diet plans + AI

describe("diet plans and AI", () => {
  let user;
  let sub;

  before(async () => {
    user = await signup("diet@example.com", { name: "Dia" });
    await createProfile(user.auth, { name: "Dia", extended_data: { city: "Chennai" }, allergies: "peanuts" });
    sub = await buyWithRazorpay(user.auth, "weekly");
  });

  test("batch create days, only inside the plan, only your own plan", async () => {
    const days = Array.from({ length: 7 }, (_, i) => ({ subscription_id: sub.id, day_number: i + 1, user_name: "Dia" }));
    await api().post("/api/diet-plans/batch").set("Authorization", user.auth).send(days).expect(200);
    await api().post("/api/diet-plans/batch").set("Authorization", user.auth).send(days).expect(200); // INSERT IGNORE
    assert.equal(await models.DailyDietPlan.countDocuments({ subscription_id: sub.id }), 7);
    await api().post("/api/diet-plans/batch").set("Authorization", user.auth).send([{ subscription_id: sub.id, day_number: 8 }]).expect(400);

    const other = await signup("nosy@example.com");
    await api().get(`/api/diet-plans?subscription_id=${sub.id}`).set("Authorization", other.auth).expect(404);
    await api().post("/api/diet-plans/batch").set("Authorization", other.auth).send([{ subscription_id: sub.id, day_number: 1 }]).expect(404);
  });

  test("generate a day with OpenAI, save it, and avoid repeats next day", async () => {
    const profile = (await api().get("/api/profile").set("Authorization", user.auth)).body;
    const gen = await api().post("/api/diet-plans/generate").set("Authorization", user.auth)
      .send({ userProfile: profile, dayNumber: 1, language: "English", notes: "Bloating", subscription_id: sub.id }).expect(200);
    assert.equal(gen.body.mealPlan.day_title, "Day of Balance");
    const sent = calls.at(-1).body;
    assert.equal(sent.model, "gpt-4o-mini");
    assert.deepEqual(sent.response_format, { type: "json_object" });
    assert.match(sent.messages[1].content, /Name: Dia/);
    assert.match(sent.messages[1].content, /FOOD ALLERGIES \(LIFE-CRITICAL\): peanuts/);
    assert.match(sent.messages[1].content, /Client Location: Chennai/);
    assert.match(sent.messages[1].content, /Bloating/);

    await api().patch(`/api/diet-plans/${sub.id}/days/1`).set("Authorization", user.auth)
      .send({ is_unlocked: true, unlocked_at: new Date().toISOString(), meal_plan: gen.body.mealPlan }).expect(200);
    const list = (await api().get(`/api/diet-plans?subscription_id=${sub.id}`).set("Authorization", user.auth).expect(200)).body;
    assert.equal(list[0].is_unlocked, true);
    assert.equal(list[0].meal_plan.day_title, "Day of Balance");
    assert.match(list[0].unlocked_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(list[1].is_unlocked, false);

    await api().post("/api/diet-plans/generate").set("Authorization", user.auth)
      .send({ userProfile: profile, dayNumber: 2, subscription_id: sub.id }).expect(200);
    assert.match(calls.at(-1).body.messages[1].content, /AVOID THESE DISHES: Moong Dal Cheela, Ragi Dosa, Roasted Chana/);
  });

  test("AI needs a paid plan of yours (or the unused free day)", async () => {
    const stranger = await signup("stranger@example.com");
    await api().post("/api/diet-plans/generate").set("Authorization", stranger.auth).send({ subscription_id: sub.id }).expect(404);
    await api().post("/api/diet-plans/generate").set("Authorization", stranger.auth).send({ subscription_id: 0, userProfile: {} }).expect(200); // free day
    await createProfile(stranger.auth);
    await api().post("/api/subscriptions").set("Authorization", stranger.auth).send({ plan_type: "trial" }).expect(200);
    await api().post("/api/diet-plans/generate").set("Authorization", stranger.auth).send({ subscription_id: 0 }).expect(402); // used it
    const pending = (await api().post("/api/subscriptions").set("Authorization", stranger.auth).send({ plan_type: "weekly" }).expect(200)).body;
    await api().post("/api/diet-plans/generate").set("Authorization", stranger.auth).send({ subscription_id: pending.id }).expect(402);
  });

  test("meal swaps: 5 per day", async () => {
    for (let i = 4; i >= 0; i--) {
      const r = await api().post("/api/diet-plans/substitute").set("Authorization", user.auth)
        .send({ subscription_id: sub.id, day_number: 1, user_has: "paneer, rice", target_macros: { calories: 500 } }).expect(200);
      assert.equal(r.body.meal.name, "Paneer Bowl");
      assert.equal(r.body.changes_remaining, i);
    }
    await api().post("/api/diet-plans/substitute").set("Authorization", user.auth)
      .send({ subscription_id: sub.id, day_number: 1, user_has: "dal" }).expect(429);
    await api().post("/api/diet-plans/substitute").set("Authorization", user.auth).send({ subscription_id: sub.id, day_number: 2 }).expect(400);
  });

  test("check-ins and unlock timers", async () => {
    for (const weight of [70, 69.5]) {
      await api().post("/api/checkins").set("Authorization", user.auth).send({ subscription_id: sub.id, day_number: 1, weight, mood: "good" }).expect(200);
    }
    const logs = await models.DailyLog.find({ subscription_id: sub.id }).lean();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].weight_log, 69.5);

    const unlock = Date.UTC(2026, 10, 25, 10, 0, 0);
    const created = (await api().post("/api/timers").set("Authorization", user.auth).send({ subscription_id: sub.id, day_number: 2, unlock_at: unlock }).expect(200)).body;
    assert.equal(created.unlock_at, "2026-11-25 10:00:00");
    const t = (await api().get(`/api/timers?subscription_id=${sub.id}&day_number=2`).set("Authorization", user.auth).expect(200)).body.timer;
    assert.equal(t.unlock_at, "2026-11-25T10:00:00Z");
    await api().delete(`/api/timers?subscription_id=${sub.id}&day_number=2`).set("Authorization", user.auth).expect(200);
    assert.equal((await api().get(`/api/timers?subscription_id=${sub.id}&day_number=2`).set("Authorization", user.auth)).body.timer, null);
  });
});

// ===================================================================== partner program

describe("partner program", () => {
  let referrer;
  let admin;

  before(async () => {
    referrer = await signup("partner@example.com", { name: "Pat" });
    admin = await signup("boss@example.com", { name: "Boss" });
    await makeAdmin(admin.id);
  });

  test("a friend's paid plan earns commission (once)", async () => {
    const friend = await signup("friend@example.com", { name: "Fran", referral: referrer.user.referral_code.toLowerCase() });
    await createProfile(friend.auth, { gender: "male", name: "Fran" });
    await buyWithRazorpay(friend.auth, "weekly");
    // verifying twice must not pay twice
    await api().patch(`/api/subscriptions/${(await models.Subscription.findOne({ user_id: friend.id }).lean())._id}`)
      .set("Authorization", friend.auth).send({ payment_status: "completed" }).expect(200);

    const s = (await api().get("/api/partner/stats").set("Authorization", referrer.auth).expect(200)).body;
    assert.equal(s.referrals, 1);
    assert.equal(s.stats.total_earned, "149.50"); // 50% of ₹299
    assert.equal(s.balance, "149.50");
    assert.equal(s.referredUsers[0].name, "Fran");
    assert.equal(s.recentEarnings[0].referred_user_name, "Fran");
    assert.equal(await models.ReferralEarning.countDocuments({ user_id: referrer.id }), 1);
  });

  test("payouts: minimum, balance, admin adjustments, no double spending", async () => {
    let r = await api().post("/api/partner/payouts").set("Authorization", referrer.auth).send({ amount: 100 }).expect(400);
    assert.match(r.body.message, /Minimum payout is ₹203/);
    await api().post("/api/partner/payouts").set("Authorization", referrer.auth).send({ amount: 210 }).expect(400); // only 149.50

    await api().post("/api/admin/balance-adjustments").set("Authorization", admin.auth)
      .send({ user_id: referrer.id, amount: 300, type: "add", description: "Bonus" }).expect(200);

    // two clicks at the same moment: only one payout may go through
    const [a, b] = await Promise.all([
      api().post("/api/partner/payouts").set("Authorization", referrer.auth).send({ amount: 400 }),
      api().post("/api/partner/payouts").set("Authorization", referrer.auth).send({ amount: 400 }),
    ]);
    const statuses = [a.status, b.status];
    assert.equal(statuses.filter((s) => s === 200).length, 1);
    assert.ok([400, 409].includes(statuses.find((s) => s !== 200))); // locked, or "Insufficient balance"
    assert.equal(await models.Withdrawal.countDocuments({ user_id: referrer.id }), 1);

    r = (await api().get("/api/partner/stats").set("Authorization", referrer.auth).expect(200)).body;
    assert.equal(r.stats.pending_withdrawal, "400.00");
    assert.equal(r.balance, "49.50");
    assert.equal(r.recentEarnings[0].is_admin_adjustment, 1);
    assert.equal(r.recentEarnings[0].user_name, "Boss");
  });
});

// ===================================================================== period tracker

describe("period tracker", () => {
  test("only for women, logs and cycle summary", async () => {
    const man = await signup("man@example.com");
    await createProfile(man.auth, { gender: "male" });
    await api().get("/api/period/summary").set("Authorization", man.auth).expect(403);

    const w = await signup("woman@example.com");
    await createProfile(w.auth, { gender: "women" });
    await api().put("/api/period/config").set("Authorization", w.auth).send({ cycle_length: 70, period_duration: 5 }).expect(400);
    const cfg = (await api().put("/api/period/config").set("Authorization", w.auth)
      .send({ cycle_length: 30, period_duration: 4, last_period_start: addDays(today(), -10) }).expect(200)).body;
    assert.equal(cfg.summary.current_cycle_day, 11);
    assert.equal(cfg.summary.next_period_date, addDays(today(), 20));

    const day = addDays(today(), -10);
    await api().post("/api/period/logs").set("Authorization", w.auth)
      .send({ log_date: day, is_period_day: true, flow_level: "medium", symptoms: ["cramps"], mood: "tired" }).expect(200);
    await api().post("/api/period/logs").set("Authorization", w.auth).send({ log_date: day, is_period_day: 1, flow_level: "heavy" }).expect(200);
    const logs = (await api().get(`/api/period/logs?month=${day.slice(0, 7)}`).set("Authorization", w.auth).expect(200)).body;
    assert.equal(logs.length, 1);
    assert.equal(logs[0].flow_level, "heavy");
    assert.equal(logs[0].is_period_day, true);
    await api().post("/api/period/logs").set("Authorization", w.auth).send({ log_date: "2026-02-30" }).expect(400);
    await api().delete(`/api/period/logs?log_date=${day}`).set("Authorization", w.auth).expect(200);
    assert.equal(await models.PeriodLog.countDocuments({ user_id: w.id }), 0);
  });
});

// ===================================================================== notifications + reminders

describe("notifications", () => {
  test("preferences, device, test push, reminders sent once", async () => {
    const u = await signup("pushy@example.com");
    const d = (await api().get("/api/notifications/preferences").set("Authorization", u.auth).expect(200)).body;
    assert.equal(d.water_reminder_interval, 60);
    await api().post("/api/notifications/preferences").set("Authorization", u.auth).send({ water_reminder_interval: 5 }).expect(400);
    await api().post("/api/notifications/test").set("Authorization", u.auth).expect(404); // no device yet

    await api().post("/api/notifications/device").set("Authorization", u.auth).send({ player_id: "player-1" }).expect(200);
    await api().post("/api/notifications/preferences").set("Authorization", u.auth)
      .send({ meal_reminder_enabled: true, breakfast_time: "08:00", water_reminder_enabled: "0" }).expect(200);
    const p = (await api().get("/api/notifications/preferences").set("Authorization", u.auth).expect(200)).body;
    assert.equal(p.meal_reminder_enabled, true);
    assert.equal(p.breakfast_time, "08:00:00");
    assert.equal(p.onesignal_player_id, "player-1");

    await api().post("/api/notifications/test").set("Authorization", u.auth).expect(200);

    const before = calls.filter((c) => c.url.includes("onesignal")).length;
    const at = new Date(2026, 10, 25, 7, 57); // 07:57 local → breakfast reminder window
    await sendDue(at);
    await sendDue(at); // same slot again: must not send twice
    const sent = calls.filter((c) => c.url.includes("onesignal")).slice(before);
    assert.equal(sent.filter((c) => c.body.include_player_ids[0] === "player-1").length, 1);
    assert.match(sent[0].body.headings.en, /Breakfast/);
  });
});

// ===================================================================== admin

describe("admin", () => {
  let admin;
  let target;

  before(async () => {
    admin = await signup("admin@example.com", { name: "Admin" });
    await makeAdmin(admin.id);
    target = await signup("member@example.com", { name: "Member" });
  });

  test("analytics and user list (never password hashes)", async () => {
    const a = (await api().get("/api/admin/analytics").set("Authorization", admin.auth).expect(200)).body;
    assert.ok(a.stats.totalUsers >= 10);
    assert.ok(a.stats.totalRevenue > 0);
    assert.ok(Array.isArray(a.revenueHistory) && a.recentTransactions.length > 0);

    const users = (await api().get("/api/admin/users").set("Authorization", admin.auth).expect(200)).body;
    assert.ok(users.every((u) => !("password" in u)));
    const me = users.find((u) => u.id === admin.id);
    assert.equal(me.is_admin, 1);
  });

  test("assign a plan (creates the day rows) and manage transactions", async () => {
    const r = (await api().post(`/api/admin/users/${target.id}/plan`).set("Authorization", admin.auth).send({ plan_type: "monthly" }).expect(200)).body;
    assert.equal(r.plan_days, 30);
    assert.equal(r.amount, 999);
    assert.equal(await models.DailyDietPlan.countDocuments({ subscription_id: r.subscription_id }), 30);

    const tx = (await api().get("/api/admin/transactions?q=member@example").set("Authorization", admin.auth).expect(200)).body;
    assert.equal(tx.transactions.length, 1);
    assert.equal(tx.transactions[0].user_name, "Member");
    assert.equal(tx.stats.completed_count, 1);

    const pending = await models.Subscription.create({ user_id: target.id, profile_id: r.subscription_id, plan_type: "weekly", plan_days: 7, end_date: today(), amount: 299, payment_method: "upi" });
    await api().patch(`/api/admin/transactions/${pending._id}`).set("Authorization", admin.auth).send({ payment_status: "bogus" }).expect(400);
    await api().patch(`/api/admin/transactions/${pending._id}`).set("Authorization", admin.auth)
      .send({ payment_status: "completed", transaction_id: "UTR123", admin_note: "paid by UPI" }).expect(200);
    const after = await models.Subscription.findById(pending._id).lean();
    assert.deepEqual([after.payment_status, after.transaction_id, after.admin_note], ["completed", "UTR123", "paid by UPI"]);
  });

  test("profiles: whitelisted edits, phone into extended data, health metrics", async () => {
    await createProfile(target.auth, { name: "Member" });
    const p = (await api().get("/api/admin/profiles").set("Authorization", admin.auth).expect(200)).body.find((x) => x.user_id === target.id);
    assert.equal(p.active_plan, "monthly");
    await api().patch(`/api/admin/profiles/${p.id}`).set("Authorization", admin.auth)
      .send({ weight: "61.5", phone: "9000000000", user_id: 1, is_admin: true, name: null, nonsense: "x" }).expect(200);
    const saved = (await api().get(`/api/admin/profiles/${p.id}`).set("Authorization", admin.auth).expect(200)).body;
    assert.equal(saved.weight, 61.5);
    assert.equal(saved.user_id, target.id); // not editable
    assert.equal(saved.name, "Member"); // required fields can't be nulled
    assert.equal(saved.extended_data.phone, "9000000000");
    assert.equal(saved.nonsense, undefined);

    for (const bmi of [22.1, 22.4]) {
      await api().post("/api/admin/health-metrics").set("Authorization", admin.auth).send({ profile_id: p.id, bmi, target_calories: 1800 }).expect(200);
    }
    const hm = (await api().get(`/api/admin/health-metrics?profile_id=${p.id}`).set("Authorization", admin.auth).expect(200)).body;
    assert.equal(hm.bmi, 22.4);
    assert.equal(hm.updated_by_admin, 1);
    assert.equal(await models.HealthMetric.countDocuments({ profile_id: p.id }), 1);
  });

  test("settings form with logo upload; secrets stay private", async () => {
    await api().post("/api/admin/settings").set("Authorization", admin.auth)
      .field("priceWeekly", "349").field("razorpay_key_secret", "shh").field("default_theme", "dark")
      .attach("logo_light", PNG, "logo.png").expect(200);
    const pub = (await api().get("/api/settings/public").expect(200)).body;
    assert.equal(pub.priceWeekly, "349");
    assert.equal(pub.default_theme, "dark");
    assert.equal(pub.razorpay_key_secret, undefined);
    assert.match(pub.logo_light, /^uploads\/logo_light_\d+\.png$/);
    const img = await api().get(`/api/${pub.logo_light}`).expect(200);
    assert.equal(img.headers["content-type"], "image/png");
    assert.equal(img.body.length, PNG.length);
    const all = (await api().get("/api/admin/settings").set("Authorization", admin.auth).expect(200)).body;
    assert.equal(all.razorpay_key_secret, "shh");

    await api().post("/api/admin/settings").set("Authorization", admin.auth).attach("logo_light", Buffer.from("<?php echo 1;"), "shell.php").expect(400);
    await api().post("/api/admin/settings").set("Authorization", admin.auth).field("bad key!", "1").expect(400);
    await settings.put("priceWeekly", "299");
    await settings.put("razorpay_key_secret", ""); // blank → back to the env value
  });

  test("payout processing with screenshot", async () => {
    const w = await models.Withdrawal.create({ user_id: target.id, amount: 250 });
    const list = (await api().get("/api/admin/withdrawals").set("Authorization", admin.auth).expect(200)).body;
    assert.equal(list.find((x) => x.id === w._id).email, "member@example.com");
    const r = (await api().post("/api/admin/withdrawals").set("Authorization", admin.auth)
      .field("id", String(w._id)).field("status", "approved").field("transaction_id", "UTR9").attach("screenshot", PNG, "proof.png").expect(200)).body;
    assert.match(r.screenshot_url, /^uploads\/withdrawal_\d+_\d+\.png$/);
    const saved = await models.Withdrawal.findById(w._id).lean();
    assert.deepEqual([saved.status, saved.transaction_id], ["approved", "UTR9"]);
    await api().post("/api/admin/withdrawals").set("Authorization", admin.auth).field("id", String(w._id)).field("status", "paid").expect(400);
  });

  test("coupons and CMS pages", async () => {
    const c = (await api().post("/api/admin/coupons").set("Authorization", admin.auth)
      .send({ code: "diwali", discount_type: "fixed", discount_value: 100, max_uses: "", valid_until: "2030-11-01T23:59", is_active: true }).expect(200)).body;
    await api().post("/api/admin/coupons").set("Authorization", admin.auth).send({ code: "DIWALI" }).expect(400);
    await api().patch(`/api/admin/coupons/${c.id}`).set("Authorization", admin.auth).send({ max_uses: 2, is_active: 0 }).expect(200);
    const list = (await api().get("/api/admin/coupons").set("Authorization", admin.auth).expect(200)).body;
    const d = list.find((x) => x.id === c.id);
    assert.deepEqual([d.code, d.max_uses, d.is_active, d.valid_until], ["DIWALI", 2, 0, "2030-11-01 23:59:00"]);
    const stats = (await api().get("/api/admin/coupons/analytics").set("Authorization", admin.auth).expect(200)).body;
    assert.ok(stats.total_coupons >= 3);
    assert.equal((await api().post("/api/coupons/validate").send({ code: "diwali", amount: 999 })).body.message, "Coupon is inactive");
    await api().delete(`/api/admin/coupons/${c.id}`).set("Authorization", admin.auth).expect(200);

    await api().post("/api/admin/pages").set("Authorization", admin.auth).send({ slug: "Bad Slug!", title: "x" }).expect(400);
    await api().post("/api/admin/pages").set("Authorization", admin.auth).send({ slug: "privacy-policy", title: "Privacy", content: "<p>v1</p>" }).expect(200);
    await api().post("/api/admin/pages").set("Authorization", admin.auth).send({ slug: "privacy-policy", title: "Privacy", content: "<p>v2</p>" }).expect(200);
    assert.equal((await api().get("/api/pages/privacy-policy").expect(200)).body.content, "<p>v2</p>");
    assert.equal((await api().get("/api/pages/missing").expect(200)).body, null);
  });

  test("delete users: everything of theirs goes, admins are protected", async () => {
    const victim = await signup("leaving@example.com");
    await createProfile(victim.auth);
    await buyWithRazorpay(victim.auth, "daily");
    const subId = (await models.Subscription.findOne({ user_id: victim.id }).lean())._id;

    const r = (await api().delete("/api/admin/users").set("Authorization", admin.auth).send({ userIds: [victim.id, admin.id] }).expect(200)).body;
    assert.equal(r.deleted, 1);
    assert.equal(await models.User.exists({ _id: victim.id }), null);
    assert.equal(await models.Subscription.countDocuments({ user_id: victim.id }), 0);
    assert.equal(await models.PaymentOrder.countDocuments({ subscription_id: subId }), 0);
    assert.ok(await models.User.exists({ _id: admin.id }));
    await api().delete("/api/admin/users").set("Authorization", admin.auth).send({ userId: admin.id }).expect(400);
  });
});

// ===================================================================== webhooks

describe("payment webhooks", () => {
  test("Razorpay webhook activates a plan when the browser never came back", async () => {
    const u = await signup("closed-tab@example.com");
    await createProfile(u.auth);
    await api().post("/api/subscriptions").set("Authorization", u.auth).send({ plan_type: "daily" }).expect(200);
    const order = (await api().post("/api/payments/orders").set("Authorization", u.auth).send({ gateway: "razorpay" }).expect(200)).body;

    const event = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_hook", order_id: order.order_id, amount: 4900 } } } });
    await api().post("/api/payments/webhooks/razorpay").set("Content-Type", "application/json").set("X-Razorpay-Signature", "nope").send(event).expect(400);
    await api().post("/api/payments/webhooks/razorpay").set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", hmacHex(event, "rzp_webhook_secret")).send(event).expect(200);
    const active = (await api().get("/api/subscriptions/active").set("Authorization", u.auth).expect(200)).body;
    assert.equal(active.transaction_id, "pay_hook");
  });

  test("Cashfree webhook re-checks the order with Cashfree before activating", async () => {
    await settings.put("enable_cashfree", "1");
    const u = await signup("cf-hook@example.com");
    await createProfile(u.auth);
    await api().post("/api/subscriptions").set("Authorization", u.auth).send({ plan_type: "weekly" }).expect(200);
    await api().post("/api/payments/orders").set("Authorization", u.auth).send({ gateway: "cashfree" }).expect(200);
    const orderId = calls.at(-1).body.order_id;

    const body = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: orderId } } });
    const ts = String(Date.now());
    const sig = crypto.createHmac("sha256", "cfsk_ma_test_secret").update(ts + body).digest("base64");
    await api().post("/api/payments/webhooks/cashfree").set("Content-Type", "application/json")
      .set("x-webhook-timestamp", ts).set("x-webhook-signature", "bad").send(body).expect(400);
    await api().post("/api/payments/webhooks/cashfree").set("Content-Type", "application/json")
      .set("x-webhook-timestamp", ts).set("x-webhook-signature", sig).send(body).expect(200);
    assert.equal((await api().get("/api/subscriptions/active").set("Authorization", u.auth)).body.plan_type, "weekly");
    await settings.put("enable_cashfree", "0");
  });
});

describe("test payments (click-anywhere checkout)", () => {
  test("off by default, only the owner can confirm, and switching off stops it", async () => {
    const u = await signup("tester@example.com");
    await createProfile(u.auth);
    await api().post("/api/subscriptions").set("Authorization", u.auth).send({ plan_type: "weekly", payment_method: "test" }).expect(200);

    // switch is off: asking for "test" falls back to the real gateway
    const off = (await api().post("/api/payments/orders").set("Authorization", u.auth).send({ gateway: "test" }).expect(200)).body;
    assert.equal(off.gateway, "razorpay");
    const fake = (await api().post("/api/payments/verify").set("Authorization", u.auth).send({ gateway: "test", order_id: "TEST_madeup" }).expect(200)).body;
    assert.equal(fake.order_status, "FAILED");
    assert.equal((await api().get("/api/subscriptions/active").set("Authorization", u.auth)).body, null);

    await settings.put("enable_test_payments", "1");
    const order = (await api().post("/api/payments/orders").set("Authorization", u.auth).send({ gateway: "test" }).expect(200)).body;
    assert.equal(order.gateway, "test");
    assert.equal(order.amount, 299); // still the server's price
    assert.match(order.order_id, /^TEST_[0-9a-f]{16}$/);

    const stranger = await signup("not-the-buyer@example.com");
    const stolen = (await api().post("/api/payments/verify").set("Authorization", stranger.auth).send({ gateway: "test", order_id: order.order_id }).expect(200)).body;
    assert.equal(stolen.order_status, "FAILED");

    const paid = (await api().post("/api/payments/verify").set("Authorization", u.auth).send({ gateway: "test", order_id: order.order_id }).expect(200)).body;
    assert.equal(paid.order_status, "PAID");
    const active = (await api().get("/api/subscriptions/active").set("Authorization", u.auth).expect(200)).body;
    assert.equal(active.plan_type, "weekly");
    assert.equal(active.transaction_id, `TEST-${order.order_id}`);
    assert.equal(active.payment_method, "test");

    // an order made while it was on can't be confirmed after it's switched off
    await api().post("/api/subscriptions").set("Authorization", u.auth).send({ plan_type: "monthly", payment_method: "test" }).expect(200);
    const later = (await api().post("/api/payments/orders").set("Authorization", u.auth).send({ gateway: "test" }).expect(200)).body;
    await settings.put("enable_test_payments", "0");
    const blocked = (await api().post("/api/payments/verify").set("Authorization", u.auth).send({ gateway: "test", order_id: later.order_id }).expect(200)).body;
    assert.deepEqual([blocked.order_status, blocked.error], ["FAILED", "Test payments are turned off"]);
    assert.equal((await api().get("/api/subscriptions/active").set("Authorization", u.auth)).body.plan_type, "weekly");
  });
});

describe("misc", () => {
  test("unknown API routes give JSON errors; health is public", async () => {
    const u = await signup("misc@example.com");
    const r = await api().get("/api/nope").set("Authorization", u.auth).expect(404);
    assert.equal(r.body.message, "Not found");
    await api().get("/api/health").expect(200);
    await api().post("/api/profile").set("Authorization", u.auth).set("Content-Type", "application/json").send("{bad json").expect(400);
  });
});
