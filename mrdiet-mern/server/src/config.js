/**
 * Everything that used to live in api/config/config.php — read from environment
 * variables (or a .env file next to package.json / in server/). No secret is
 * hard-coded in the source.
 *
 * Keys for OpenAI / Cashfree / Razorpay / OneSignal are FALLBACKS: if the admin
 * panel's Settings has a value (openai_api_key, razorpay_key_id …) that wins,
 * exactly like the PHP version.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// Load the first .env found: server/.env, then the project root .env.
for (const file of [path.resolve(here, "../.env"), path.resolve(here, "../../.env")]) {
  if (fs.existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}

const env = (key, fallback = "") => {
  const v = process.env[key];
  return v === undefined || v === "" ? fallback : v;
};
const bool = (key, fallback) => {
  const v = env(key, "");
  if (v === "") return fallback;
  return !["0", "false", "no", "off"].includes(v.toLowerCase());
};
const int = (key, fallback) => {
  const n = parseInt(env(key, ""), 10);
  return Number.isFinite(n) ? n : fallback;
};

export const config = {
  env: env("NODE_ENV", "development"),
  port: int("PORT", 5000),
  timezone: env("APP_TIMEZONE", "Asia/Kolkata"),
  publicUrl: env("APP_PUBLIC_URL", "https://mrdietplan.in").replace(/\/+$/, ""),
  mongoUri: env("MONGODB_URI", "mongodb://127.0.0.1:27017/mrdiet"),

  jwt: {
    secret: env("JWT_SECRET"), // REQUIRED — at least 32 random characters
    expiryDays: int("JWT_EXPIRY_DAYS", 30),
  },

  corsOrigins: env(
    "CORS_ORIGINS",
    "https://mrdietplan.in,https://www.mrdietplan.in,http://localhost:8080,http://localhost:5173",
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),

  google: {
    clientId: env("GOOGLE_CLIENT_ID", "785889991022-6jfg7dqe45cfecf1n0e3kubor89lof3p.apps.googleusercontent.com"),
  },
  openai: {
    apiKey: env("OPENAI_API_KEY"),
    model: env("OPENAI_MODEL", "gpt-4o-mini"),
    baseUrl: env("OPENAI_BASE_URL", "https://api.openai.com/v1").replace(/\/+$/, ""), // any OpenAI-compatible API
  },
  cashfree: {
    appId: env("CASHFREE_APP_ID"),
    secretKey: env("CASHFREE_SECRET_KEY"),
    apiVersion: env("CASHFREE_API_VERSION", "2022-09-01"),
  },
  razorpay: {
    keyId: env("RAZORPAY_KEY_ID"),
    keySecret: env("RAZORPAY_KEY_SECRET"),
    webhookSecret: env("RAZORPAY_WEBHOOK_SECRET"),
  },
  onesignal: {
    appId: env("ONESIGNAL_APP_ID"),
    restApiKey: env("ONESIGNAL_REST_API_KEY"),
  },

  remindersEnabled: bool("REMINDERS_ENABLED", true), // replaces the PHP cron job (every 5 min)
  aiMaxPerHour: int("AI_MAX_PER_HOUR", 30), // per user, protects your OpenAI bill
  authRateLimit: int("AUTH_RATE_LIMIT", 30), // login/signup attempts per IP per 15 min
  trustProxy: int("TRUST_PROXY", 1), // hosting puts 1 proxy in front of Node → real client IPs

  /** Built React app served by Express in production (npm run build → client/dist). */
  clientDist: env("CLIENT_DIST", path.resolve(here, "../../client/dist")),
};

// All "today" / plan-date logic runs in Indian time, same as the PHP cron did.
process.env.TZ = config.timezone;

export function assertConfig() {
  if (!config.jwt.secret || config.jwt.secret.length < 32) {
    throw new Error(
      "JWT_SECRET is missing or shorter than 32 characters. Set it in your environment (see server/.env.example).",
    );
  }
}
