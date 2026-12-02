/**
 * Brute-force protection for login / signup (new — PHP had none).
 * Counted per IP *and* email: behind a hosting CDN many visitors can share one
 * IP, so a plain per-IP limit could lock real people out of their accounts.
 */
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { config } from "../config.js";
import { errorBody } from "../lib/errors.js";

const makeLimiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.authRateLimit, // attempts per IP + email per 15 minutes
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      return `${ipKeyGenerator(req.ip ?? "")}|${email}`;
    },
    message: errorBody("Too many attempts. Please wait a few minutes and try again."),
  });

// separate counters, so signing up doesn't use up login attempts
export const loginLimiter = makeLimiter();
export const signupLimiter = makeLimiter();
export const googleLimiter = makeLimiter();
