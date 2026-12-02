/**
 * Test setup: a throw-away MongoDB database (needs a local mongod, or set
 * TEST_MONGODB_URI) and a fake `fetch` for OpenAI / Razorpay / Cashfree / Google /
 * OneSignal so tests never call the real services.
 */
process.env.JWT_SECRET = "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI ?? `mongodb://127.0.0.1:27017/mrdiet_test_${process.pid}`;
process.env.REMINDERS_ENABLED = "false";
process.env.AUTH_RATE_LIMIT = process.env.TEST_AUTH_RATE_LIMIT ?? "10000";
process.env.CLIENT_DIST = "/nonexistent"; // API only
process.env.RAZORPAY_KEY_ID = "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "rzp_webhook_secret";
process.env.CASHFREE_APP_ID = "TEST_cf_app";
process.env.CASHFREE_SECRET_KEY = "cfsk_ma_test_secret";
process.env.OPENAI_API_KEY = "sk-test";
process.env.OPENAI_BASE_URL = "https://api.openai.com/v1";
process.env.APP_PUBLIC_URL = "https://mrdietplan.in";
process.env.ONESIGNAL_APP_ID = "os-app";
process.env.ONESIGNAL_REST_API_KEY = "os-key";

const { default: mongoose } = await import("mongoose");
const { default: supertest } = await import("supertest");
const { config } = await import("../src/config.js");
const { connectDb, syncCounters } = await import("../src/db.js");
const models = await import("../src/models/index.js");
const { createApp } = await import("../src/app.js");
const { ensureDefaults } = await import("../src/services/defaults.js");
const settings = await import("../src/services/settings.js");
const { resetAiLimits } = await import("../src/services/rateLimiter.js");

export { mongoose, models, config, settings };

let app;
export const api = () => supertest(app);

export async function setup() {
  await connectDb(config.mongoUri);
  await mongoose.connection.db.dropDatabase();
  await Promise.all(models.ALL_MODELS.map((m) => m.syncIndexes()));
  await syncCounters(models.ALL_MODELS);
  await ensureDefaults();
  app = createApp();
  resetAiLimits();
}

export async function teardown() {
  globalThis.fetch = realFetch;
  await mongoose.connection.db.dropDatabase();
  await mongoose.disconnect();
}

// ------------------------------------------------------------ fake fetch

const realFetch = globalThis.fetch;
export const calls = [];

/** routes: [[RegExp | string, (url, init) => {status, body}]] — first match wins. */
export function mockFetch(routes) {
  calls.length = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init, body: init.body ? safeJson(init.body) : undefined });
    for (const [pattern, handler] of routes) {
      if (typeof pattern === "string" ? u.includes(pattern) : pattern.test(u)) {
        const { status = 200, body = {} } = await handler(u, init);
        return new Response(typeof body === "string" ? body : JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    throw new Error(`Unexpected outgoing request in test: ${u}`);
  };
}

const safeJson = (b) => {
  try {
    return JSON.parse(b);
  } catch {
    return b;
  }
};

// ------------------------------------------------------------ users

/** Sign up and return { token, id, auth } where auth is the header value. */
export async function signup(email, { name = "Test User", password = "secret12", referral } = {}) {
  const res = await api()
    .post("/api/auth/signup")
    .send({ email, password, data: { name, referral_code: referral } })
    .expect(200);
  return { token: res.body.token, id: res.body.user.id, auth: `Bearer ${res.body.token}`, user: res.body.user };
}

export async function makeAdmin(id) {
  await models.User.updateOne({ _id: id }, { $set: { is_admin: true } });
}

export async function createProfile(auth, extra = {}) {
  return (
    await api()
      .post("/api/profile")
      .set("Authorization", auth)
      .send({ name: "Asha", age: 30, gender: "female", height: 165, weight: 62, goal: "weight-loss", activity_level: "moderate", ...extra })
      .expect(200)
  ).body;
}
