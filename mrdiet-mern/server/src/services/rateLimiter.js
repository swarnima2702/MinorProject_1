/** Simple per-user limit on AI calls so nobody can run up your OpenAI bill (in memory, per process). */
import { config } from "../config.js";
import { ApiError } from "../lib/errors.js";

const HOUR = 60 * 60 * 1000;
const calls = new Map(); // userId → timestamps (ms) of recent calls

export function checkAiLimit(userId) {
  const max = config.aiMaxPerHour > 0 ? config.aiMaxPerHour : 30;
  const now = Date.now();
  const recent = (calls.get(userId) ?? []).filter((t) => t > now - HOUR);
  if (recent.length >= max) {
    calls.set(userId, recent);
    throw ApiError.tooMany("Too many AI requests. Please try again in a little while.");
  }
  recent.push(now);
  calls.set(userId, recent);
}

/** Tests only. */
export const resetAiLimits = () => calls.clear();
