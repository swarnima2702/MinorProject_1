/** MySQL dump → MongoDB migration, then the migrated users log in through the API. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { api, models, setup, teardown } from "./helpers.js";

const { readDump, migrate } = await import("../scripts/migrate-mysql.js");

let dump;

before(async () => {
  await setup();
  // PHP's password_hash() writes "$2y$" — same algorithm as "$2b$"
  const hash = (await bcrypt.hash("oldpass99", 10)).replace(/^\$2b\$/, "$2y$");
  dump = `-- phpMyAdmin SQL Dump
SET time_zone = "+00:00";
INSERT INTO \`users\` (\`id\`, \`email\`, \`password\`, \`name\`, \`google_id\`, \`created_at\`, \`is_admin\`, \`referral_code\`, \`referred_by\`) VALUES
(1, 'Owner@Example.com', '${hash}', 'Owner', NULL, '2026-03-31 05:44:27', 1, '6A0B0501', NULL),
(7, 'friend@example.com', '${hash}', 'Friend', NULL, '2026-04-02 10:00:00', 0, 'EB92B531', 1);
INSERT INTO \`profiles\` (\`id\`, \`user_id\`, \`name\`, \`email\`, \`age\`, \`gender\`, \`height\`, \`weight\`, \`goal\`, \`activity_level\`, \`dietary_restrictions\`, \`allergies\`, \`meal_preference\`, \`extended_data\`, \`created_at\`, \`bmi\`, \`cycle_length\`, \`period_duration\`, \`last_period_start\`) VALUES
(23, 7, 'Friend', 'friend@example.com', 29, 'women', 160.00, 58.50, 'Weight Loss', 'Moderate', '[\\"None\\"]', 'None', 'Veg', '{\\"city\\":\\"Mumbai\\",\\"hormonalGoals\\":[\\"Reduce acidity \\\\/ bloating\\"]}', '2026-04-02 10:05:00', NULL, 28, 5, '2026-11-01');
INSERT INTO \`subscriptions\` (\`id\`, \`user_id\`, \`profile_id\`, \`plan_type\`, \`plan_days\`, \`start_date\`, \`end_date\`, \`amount\`, \`payment_method\`, \`payment_status\`, \`transaction_id\`, \`admin_note\`, \`status\`) VALUES
(14, 7, 23, 'monthly', 30, '2026-05-10 12:43:29', '2099-06-09', 999.00, 'razorpay', 'completed', 'pay_abc', NULL, 'active');
INSERT INTO \`daily_diet_plans\` (\`id\`, \`subscription_id\`, \`day_number\`, \`plan_date\`, \`meal_json\`, \`is_unlocked\`, \`unlocked_at\`, \`user_name\`, \`meal_changes_count\`) VALUES
(69, 14, 1, '2026-05-10', '{\\"day_title\\":\\"It\\'s Day 1\\",\\"timeline\\":[]}', 1, '2026-05-10 13:00:00', 'Friend', 2),
(70, 14, 2, '2026-05-11', NULL, 0, NULL, 'Friend', 0);
INSERT INTO \`coupons\` (\`id\`, \`code\`, \`discount_type\`, \`discount_value\`, \`max_uses\`, \`used_count\`, \`min_amount\`, \`applies_to\`, \`valid_from\`, \`valid_until\`, \`is_active\`, \`created_at\`) VALUES
(3, 'welcome50', 'fixed', 50.00, NULL, 4, 0.00, 'all', NULL, '2099-12-31 23:59:00', 1, '2026-04-01 00:00:00');
INSERT INTO \`settings\` (\`id\`, \`setting_key\`, \`setting_value\`, \`created_at\`, \`updated_at\`) VALUES
(1, 'priceMonthly', '999', '2026-03-31 05:44:27', '2026-03-31 05:44:27'),
(2, 'default_theme', 'light', '2026-03-31 05:44:27', '2026-03-31 05:44:27'),
(3, 'logo_light', 'uploads/logo_light_1.png', '2026-03-31 05:44:27', '2026-03-31 05:44:27');
INSERT INTO \`withdrawals\` (\`id\`, \`user_id\`, \`amount\`, \`status\`, \`transaction_id\`, \`screenshot_url\`, \`requested_at\`, \`processed_at\`, \`notes\`) VALUES
(1, 1, 499.00, 'approved', 'utr1', NULL, '2026-05-10 12:46:12', '2026-05-10 12:46:34', NULL);
`;
});
after(teardown);

test("imports a phpMyAdmin dump with ids, hashes, JSON and dates intact", async () => {
  const { summary } = await migrate({ tables: readDump(dump), drop: true, log: () => {} });
  const imported = Object.fromEntries(summary.map((r) => [r.table, r.imported]));
  assert.deepEqual(
    [imported.users, imported.profiles, imported.subscriptions, imported.daily_diet_plans, imported.coupons, imported.withdrawals],
    [2, 1, 1, 2, 1, 1],
  );

  const owner = await models.User.findById(1).lean();
  assert.equal(owner.email, "owner@example.com");
  assert.equal(owner.is_admin, true);
  const p = await models.Profile.findById(23).lean();
  assert.deepEqual(p.dietary_restrictions, ["None"]);
  assert.deepEqual(p.extended_data.hormonalGoals, ["Reduce acidity / bloating"]);
  assert.equal(p.last_period_start, "2026-11-01");
  const day1 = await models.DailyDietPlan.findById(69).lean();
  assert.equal(day1.meal_plan.day_title, "It's Day 1");
  assert.equal(day1.is_unlocked, true);
  assert.equal((await models.Coupon.findById(3).lean()).code, "WELCOME50");
  // old settings replace the defaults, missing defaults are added
  assert.equal((await models.Setting.findOne({ setting_key: "default_theme" }).lean()).setting_value, "light");
  assert.ok(await models.Setting.exists({ setting_key: "referralEnabled" }));
});

test("migrated users log in with their old password and see their data", async () => {
  const login = await api().post("/api/auth/login").send({ email: "FRIEND@example.com", password: "oldpass99" }).expect(200);
  const auth = `Bearer ${login.body.token}`;
  assert.equal(login.body.user.id, 7);
  assert.equal(login.body.user.referral_code, "EB92B531");

  const active = (await api().get("/api/subscriptions/active").set("Authorization", auth).expect(200)).body;
  assert.equal(active.id, 14);
  assert.equal(active.start_date, "2026-05-10 18:13:29"); // stored in UTC, shown in Indian time
  const days = (await api().get("/api/diet-plans?subscription_id=14").set("Authorization", auth).expect(200)).body;
  assert.equal(days.length, 2);
  assert.equal(days[0].meal_changes_count, 2);

  const coupon = (await api().post("/api/coupons/validate").send({ code: "Welcome50", amount: 999 }).expect(200)).body;
  assert.equal(coupon.final_amount, 949);

  // admin from the old site is still admin
  const ownerLogin = await api().post("/api/auth/login").send({ email: "owner@example.com", password: "oldpass99" }).expect(200);
  await api().get("/api/admin/users").set("Authorization", `Bearer ${ownerLogin.body.token}`).expect(200);
});

test("new records continue after the imported ids", async () => {
  const r = await api().post("/api/auth/signup").send({ email: "new@example.com", password: "secret12", data: { referral_code: "6a0b0501" } }).expect(200);
  assert.equal(r.body.user.id, 8);
  assert.equal((await models.User.findById(8).lean()).referred_by, 1);
});

test("refuses to import over existing data without --drop", async () => {
  await assert.rejects(() => migrate({ tables: readDump(dump), drop: false, log: () => {} }), /already has data/);
});
