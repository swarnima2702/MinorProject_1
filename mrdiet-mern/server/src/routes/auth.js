/** Was auth.php?action=signup|login|verify_google|verify_google_manual. */
import { Router } from "express";
import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import { User } from "../models/index.js";
import { ApiError, isDuplicateKey } from "../lib/errors.js";
import { str } from "../lib/body.js";
import { issueToken, requireAuth } from "../middleware/auth.js";
import { verifyGoogle } from "../services/google.js";
import { googleLimiter, loginLimiter, signupLimiter } from "../middleware/limits.js";

const router = Router();

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GOOGLE_ONLY_LOGIN = "This email signs in with Google. Use “Continue with Google” above.";
const GOOGLE_ONLY_SIGNUP = "This email already has an account through Google. Use “Continue with Google” above.";
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Same fields as before — and never the password hash. */
function publicUser(u, token) {
  const out = {
    id: u._id,
    email: u.email,
    name: u.name,
    is_admin: u.is_admin ? 1 : 0,
    referral_code: u.referral_code ?? null,
  };
  if (token) out.token = token;
  return out;
}

/**
 * Covers every format the React app reads: data.user, data.token and
 * data.session.access_token. The token is also put INSIDE user, because the
 * pages save only data.user to localStorage — that way they need no changes.
 */
function session(u) {
  const token = issueToken(u._id);
  return { user: publicUser(u, token), token, session: { access_token: token } };
}

/** Referral code (e.g. "A1B2C3D4") or, like before, a numeric user id. */
async function resolveReferrer(code) {
  const c = String(code ?? "").trim();
  if (!c) return null;
  const byCode = await User.findOne({ referral_code: c.toUpperCase() }, { _id: 1 }).lean();
  if (byCode) return byCode._id;
  if (/^\d+$/.test(c)) {
    const byId = await User.findById(Number(c), { _id: 1 }).lean();
    if (byId) return byId._id;
  }
  return null;
}

async function newReferralCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = "";
    for (let i = 0; i < 8; i++) code += CODE_CHARS[randomInt(CODE_CHARS.length)];
    if (!(await User.exists({ referral_code: code }))) return code;
  }
  throw new Error("Could not generate a unique referral code");
}

/** Body: { email, password, data: { name, referral_code } } — same as before. */
router.post("/signup", signupLimiter, async (req, res) => {
  const b = req.body ?? {};
  const data = b.data && typeof b.data === "object" ? b.data : {};
  const email = (str(b, "email") ?? "").trim().toLowerCase();
  const password = str(b, "password");
  const name = str(data, "name", str(b, "name"));
  const referral = str(data, "referral_code", str(b, "referral_code"));

  if (!email || !password) throw ApiError.badRequest("Email and password required");
  if (!EMAIL_RE.test(email)) throw ApiError.badRequest("Please enter a valid email address");
  if (password.length < 6) throw ApiError.badRequest("Password must be at least 6 characters");
  const taken = await User.findOne({ email }, { password: 1 }).lean();
  if (taken) throw ApiError.badRequest(taken.password ? "Email already registered" : GOOGLE_ONLY_SIGNUP);

  try {
    const user = await User.create({
      email,
      password: await bcrypt.hash(password, 10),
      name: name && name.trim() ? name.trim() : email.slice(0, email.indexOf("@")),
      referral_code: await newReferralCode(),
      referred_by: await resolveReferrer(referral),
    });
    res.json(session(user.toObject()));
  } catch (err) {
    if (isDuplicateKey(err)) throw ApiError.badRequest("Email already registered");
    throw err;
  }
});

router.post("/login", loginLimiter, async (req, res) => {
  const email = (str(req.body, "email") ?? "").trim().toLowerCase();
  const password = str(req.body, "password");
  if (!email || !password) throw ApiError.badRequest("Email and password required");
  const user = await User.findOne({ email }).lean();
  // Account made with Google and no password yet: say so instead of "wrong password".
  if (user && !user.password) throw ApiError.unauthorized(GOOGLE_ONLY_LOGIN);
  // Same message for "no such user" and "wrong password".
  const ok = user?.password && (await bcrypt.compare(password, user.password));
  if (!ok) throw ApiError.unauthorized("Invalid email or password");
  res.json(session(user));
});

/** Body: { access_token, referral_code } or { credential } (Google ID token). */
router.post("/google", googleLimiter, async (req, res) => {
  const g = await verifyGoogle(str(req.body, "access_token"), str(req.body, "credential"));
  let user = await User.findOne({ google_id: g.sub }).lean();
  if (!user) {
    const byEmail = await User.findOne({ email: g.email }).lean();
    if (byEmail) {
      // Safe to link: Google has confirmed this person owns the email.
      user = await User.findByIdAndUpdate(byEmail._id, { $set: { google_id: g.sub } }, { returnDocument: "after" }).lean();
    } else {
      try {
        user = (
          await User.create({
            email: g.email,
            google_id: g.sub,
            name: g.name,
            referral_code: await newReferralCode(),
            referred_by: await resolveReferrer(str(req.body, "referral_code")),
          })
        ).toObject();
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        user = await User.findOne({ email: g.email }).lean(); // double click: created by the other request
      }
    }
  }
  res.json(session(user));
});

router.get("/me", requireAuth, async (req, res) => {
  const user = await User.findById(req.user.id).lean();
  if (!user) throw ApiError.unauthorized("Please log in again");
  res.json(publicUser(user, null));
});

export default router;
