/** Pure business rules — no database needed. */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.APP_TIMEZONE = "Asia/Kolkata";
const plans = await import("../src/core/plans.js");
const { targetCalories, normalizeHeightCm } = await import("../src/core/nutrition.js");
const cycle = await import("../src/core/cycle.js");
const prompt = await import("../src/core/mealPrompt.js");
const { round2, truthy, str, dbl } = await import("../src/lib/body.js");
const dates = await import("../src/lib/dates.js");
const { readDump, parseTuples } = await import("../scripts/migrate-mysql.js");

test("money rounds half-up like BigDecimal", () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(-2.675), -2.68);
  assert.equal(round2(213.565), 213.57);
  assert.equal(round2(0.1 + 0.2), 0.3);
  assert.equal(round2(0), 0);
});

test("plan rules", () => {
  assert.equal(plans.days("Monthly"), 30);
  assert.equal(plans.days("weekly"), 7);
  assert.equal(plans.days("trial"), 1);
  assert.ok(plans.tier("monthly") > plans.tier("weekly"));
  assert.equal(plans.isPurchasable("trial"), false);
  assert.equal(plans.prorataCredit(299, 7, 5), 213.57); // the upgrade credit the demo showed
  assert.equal(plans.couponDiscount(999, "percent", 10), 99.9);
  assert.equal(plans.couponDiscount(100, "fixed", 150), 100); // never more than the price
  assert.equal(plans.commission("percentage", 50, 209.6), 104.8);
  assert.equal(plans.commission("fixed", 40, 999), 40);
  assert.equal(plans.daysRemaining("2026-11-25", "2026-11-30"), 5);
  assert.equal(plans.daysRemaining("2026-11-25", "2026-11-20"), 0);
  assert.ok(plans.isPaid("SUCCESS") && !plans.isPaid("pending"));
});

test("calories (Mifflin-St Jeor) and height units", () => {
  assert.equal(normalizeHeightCm(1.7), 170);
  assert.equal(Math.round(normalizeHeightCm(5.5)), 168);
  // 70kg 170cm 30y male moderate maintenance: (700+1062.5-150+5)*1.55
  assert.equal(targetCalories(70, 170, 30, "male", "moderate", "maintain"), Math.round(1617.5 * 1.55));
  assert.equal(targetCalories(70, 170, 30, "male", "moderate", "weight-loss"), Math.round(1617.5 * 1.55 - 500));
  assert.ok(targetCalories(60, 160, 30, "female", "light", "x") < targetCalories(60, 160, 30, "male", "light", "x"));
});

test("cycle phases and summary", () => {
  assert.equal(cycle.planPhase("2026-11-01", "2026-11-03", 28, 5).phase, "period");
  assert.equal(cycle.planPhase("2026-11-01", "2026-11-10", 28, 5).phase, "follicular");
  assert.equal(cycle.planPhase("2026-11-01", "2026-11-15", 28, 5).phase, "ovulation");
  assert.equal(cycle.planPhase("2026-11-01", "2026-11-25", 28, 5).phase, "luteal");

  const s = cycle.summary("2026-11-01", "2026-11-10", 28, 5, ["2026-09-06", "2026-09-07", "2026-10-04", "2026-10-05", "2026-11-01"]);
  assert.equal(s.current_cycle_day, 10);
  assert.equal(s.next_period_date, "2026-11-29");
  assert.equal(s.ovulation_date, "2026-11-15");
  assert.equal(s.days_until_next_period, 19);
  assert.deepEqual(s.history.map((h) => h.length), [28, 28]);
  assert.equal(cycle.summary(null, "2026-11-10", 0, 0, []).current_phase, "unknown");
});

test("date helpers", () => {
  assert.equal(dates.addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(dates.daysBetween("2026-02-27", "2026-03-01"), 2);
  assert.equal(dates.parseYmd("2026-02-30"), null);
  assert.equal(dates.normalizeTime("8:05"), "08:05:00");
  assert.equal(dates.normalizeTime("25:00"), null);
  assert.equal(dates.addMonths("2026-12-01", 1), "2027-01-01");
  // config sets TZ=Asia/Kolkata: midnight IST is 18:30 UTC the day before
  assert.equal(dates.localMidnight("2026-11-25").toISOString(), "2026-11-24T18:30:00.000Z");
  assert.equal(dates.fmtDateTime(new Date("2026-05-10T12:43:29Z")), "2026-05-10 18:13:29");
});

test("request body readers never return objects (no NoSQL operators)", () => {
  assert.equal(str({ email: { $ne: null } }, "email"), '{"$ne":null}');
  assert.equal(dbl({ a: "12.5" }, "a"), 12.5);
  assert.equal(dbl({ a: { $gt: 0 } }, "a", 7), 7);
  assert.equal(truthy({ a: "0" }, "a"), false);
  assert.equal(truthy({ a: [] }, "a"), false);
  assert.equal(truthy({ a: 1 }, "a"), true);
});

test("meal prompt keeps the PHP structure", () => {
  const p = prompt.userPrompt(
    {
      name: "Asha", age: "30", gender: "female", weight: "62", heightCm: 165, goal: "pcos", activityLevel: "moderate",
      targetCalories: 1700, language: "Hindi", notes: "Bloating", allergies: "peanuts", dietTypes: ["Vegetarian"],
      dietaryRestrictions: ["No onion"], foodsDislike: "", specialInstructions: "", expectedWeight: 58, weightKg: 62,
      medicalConditions: "", bloodGroup: "", sleepHours: "", stressLevel: "", location: "Pune",
      periodPhase: { phase: "luteal", cycleDay: 22, cycleLength: 28, daysUntilNext: 6 },
    },
    3,
    ["Poha", "Dal Makhani"],
    "2026-11-25",
  );
  assert.match(p, /Day 3/);
  assert.match(p, /MUST be written in 'Hindi'/);
  assert.match(p, /Target: lose 4 kg to reach 58kg goal weight/);
  assert.match(p, /FOOD ALLERGIES \(LIFE-CRITICAL\): peanuts/);
  assert.match(p, /Autumn\/Post-Monsoon/);
  assert.match(p, /Bengali/); // day 3 cuisine rotation
  assert.match(p, /AVOID THESE DISHES: Poha, Dal Makhani/);
  assert.match(p, /Current Phase: Luteal Phase \| Cycle Day: 22\/28/);
  assert.match(p, /"total_calories": 1700/);
  assert.doesNotMatch(p, /\{\{/);
});

test("SQL dump reader handles phpMyAdmin escaping", () => {
  assert.deepEqual(parseTuples(`(1, 'it\\'s', NULL, 2.50), (2, 'a''b', '{\\"k\\":\\"v\\"}', -1)`), [
    ["1", "it's", null, "2.50"],
    ["2", "a'b", '{"k":"v"}', "-1"],
  ]);
  const dump = `-- comment; with semicolon
SET time_zone = "+00:00";
CREATE TABLE \`t\` (
  \`id\` int(11) NOT NULL,
  \`note\` text
) ENGINE=InnoDB;
INSERT INTO \`t\` (\`id\`, \`note\`) VALUES
(1, 'semi; colon'),
(2, 'line\\nbreak');
INSERT INTO \`t\` VALUES (3, 'no column list');`;
  assert.deepEqual(readDump(dump).t, [
    { id: "1", note: "semi; colon" },
    { id: "2", note: "line\nbreak" },
    { id: "3", note: "no column list" },
  ]);
});
