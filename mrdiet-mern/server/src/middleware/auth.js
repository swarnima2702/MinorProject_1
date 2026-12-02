/**
 * Real signed login tokens (JWT, HS256). Replaces PHP's 'mock_token_' . $id,
 * which anyone could forge by typing a number.
 *
 * The user is loaded fresh from MongoDB on every request — so removing someone's
 * admin flag (or deleting them) takes effect immediately.
 */
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { User } from "../models/index.js";
import { ApiError } from "../lib/errors.js";

export function issueToken(userId) {
  return jwt.sign({}, config.jwt.secret, {
    algorithm: "HS256",
    subject: String(userId),
    expiresIn: `${config.jwt.expiryDays > 0 ? config.jwt.expiryDays : 30}d`,
  });
}

/** @returns the user id inside a valid token, or null if the token is bad/expired. */
export function userIdFrom(token) {
  try {
    const payload = jwt.verify(token, config.jwt.secret, { algorithms: ["HS256"] });
    const id = Number(payload.sub);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/** Reads "Authorization: Bearer <jwt>" and sets req.user = { id, email, name, admin } (or leaves it unset). */
export async function authenticate(req, _res, next) {
  const header = req.get("authorization") || "";
  if (header.startsWith("Bearer ")) {
    const id = userIdFrom(header.slice(7).trim());
    if (id) {
      const u = await User.findById(id, { email: 1, name: 1, is_admin: 1 }).lean();
      if (u) req.user = { id: u._id, email: u.email, name: u.name, admin: Boolean(u.is_admin) };
    }
  }
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) throw ApiError.unauthorized("Please log in again");
  next();
}

/** Admin routes: checked on the server from the database — the old "?admin_id=1" trick no longer works. */
export function requireAdmin(req, _res, next) {
  if (!req.user) throw ApiError.unauthorized("Please log in again");
  if (!req.user.admin) throw ApiError.forbidden("Forbidden");
  next();
}
