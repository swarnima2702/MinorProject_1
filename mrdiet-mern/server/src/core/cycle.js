/**
 * Menstrual-cycle maths (pure functions, dates are "YYYY-MM-DD" strings).
 * Two separate ports, kept exactly as the PHP had them because the dashboard and
 * the AI prompt relied on each:
 *  - planPhase() — from generate_plan.php (feeds the AI prompt)
 *  - summary()   — from period_tracker.php getCycleSummary()
 */
import { addDays, daysBetween, monthShort } from "../lib/dates.js";

const floorMod = (a, n) => ((a % n) + n) % n;

/** generate_plan.php: day 1..periodDur = period, ≤13 follicular, ≤16 ovulation, else luteal. */
export function planPhase(lastStart, today, cycleLength, periodDuration) {
  const len = cycleLength > 0 ? cycleLength : 28;
  const dur = periodDuration > 0 ? periodDuration : 5;
  const daysSince = Math.abs(daysBetween(lastStart, today)); // PHP ->diff()->days is absolute
  const cycleDay = (daysSince % len) + 1;
  let phase;
  if (cycleDay <= dur) phase = "period";
  else if (cycleDay <= 13) phase = "follicular";
  else if (cycleDay <= 16) phase = "ovulation";
  else phase = "luteal";
  return { phase, cycleDay, cycleLength: len, daysUntilNext: len - cycleDay };
}

/** period_tracker.php getCycleSummary(). periodDaysAsc = logged period days, oldest first. */
export function summary(lastPeriodStart, today, cycleLengthIn, periodDurationIn, periodDaysAsc) {
  const cycleLength = !cycleLengthIn ? 28 : cycleLengthIn;
  const periodDuration = !periodDurationIn ? 5 : periodDurationIn;

  let nextPeriodDate = null;
  let fertileStart = null;
  let fertileEnd = null;
  let ovulationDate = null;
  let currentCycleDay = null;
  let daysUntilNext = null;
  let phase = "unknown";

  if (lastPeriodStart) {
    const daysSinceStart = daysBetween(lastPeriodStart, today); // signed, like PHP invert
    let cycleDay = (daysSinceStart % cycleLength) + 1; // JS % keeps the sign, like Java
    if (cycleDay < 1) cycleDay += cycleLength;
    currentCycleDay = cycleDay;

    const cyclesPassed = Math.floor(daysSinceStart / cycleLength) + 1;
    const nextStart = addDays(lastPeriodStart, cyclesPassed * cycleLength);
    nextPeriodDate = nextStart;
    daysUntilNext = Math.abs(daysBetween(today, nextStart));

    const ovulationDay = cycleLength - 14;
    const ov = addDays(nextStart, -14);
    ovulationDate = ov;
    fertileStart = addDays(ov, -5);
    fertileEnd = addDays(ov, 1);

    if (cycleDay <= periodDuration) phase = "period";
    else if (cycleDay < ovulationDay - 5) phase = "follicular";
    else if (cycleDay <= ovulationDay + 1) phase = "ovulation";
    else phase = "luteal";
  }

  return {
    last_period_start: lastPeriodStart || null,
    next_period_date: nextPeriodDate,
    cycle_length: cycleLength,
    period_duration: periodDuration,
    current_cycle_day: currentCycleDay,
    fertile_window_start: fertileStart,
    fertile_window_end: fertileEnd,
    ovulation_date: ovulationDate,
    days_until_next_period: daysUntilNext,
    current_phase: phase,
    history: history(periodDaysAsc),
  };
}

/** Groups logged period days into cycles (gap > 4 days = new period), keeps the last 4 lengths. */
export function history(daysAsc) {
  const out = [];
  if (!daysAsc || daysAsc.length === 0) return out;
  const starts = [];
  let eventStart = daysAsc[0];
  let last = daysAsc[0];
  for (let i = 1; i < daysAsc.length; i++) {
    const d = daysAsc[i];
    if (daysBetween(last, d) > 4) {
      starts.push(eventStart);
      eventStart = d;
    }
    last = d;
  }
  starts.push(eventStart);

  for (let i = 0; i < starts.length - 1; i++) {
    const length = Math.abs(daysBetween(starts[i], starts[i + 1]));
    if (length >= 20 && length <= 60) out.push({ month: monthShort(starts[i]), length, date: starts[i] });
  }
  return out.length > 4 ? out.slice(out.length - 4) : out;
}

export { floorMod };
