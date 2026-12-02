/** Was profiles.php. You can only ever read or change YOUR OWN profile. */
import { Router } from "express";
import bcrypt from "bcryptjs";
import { Profile, User } from "../models/index.js";
import { upsert } from "../db.js";
import { ApiError, isDuplicateKey } from "../lib/errors.js";
import { dbl, has, int, obj, str, text } from "../lib/body.js";
import { row } from "../lib/serialize.js";

const router = Router();

const firstNonBlank = (...vals) => vals.find((v) => v != null && String(v).trim() !== "") ?? "";
const restrictionsOut = (v) => (v == null || v === "" ? [] : v);

/** Same shape as profiles.php GET. */
router.get("/", async (req, res) => {
  const me = req.user;
  const [user, p] = await Promise.all([
    User.findById(me.id, { name: 1, email: 1 }).lean(),
    Profile.findOne({ user_id: me.id }).lean(),
  ]);
  if (!user) throw ApiError.notFound("Account not found");
  const ext = obj(p?.extended_data) ?? {};
  const form = obj(ext.formData) ?? {};
  res.json({
    id: p?._id ?? null,
    user_id: me.id,
    name: firstNonBlank(p?.name, user.name, "User"),
    email: firstNonBlank(p?.email, user.email),
    phone: firstNonBlank(ext.phone, form.phone),
    city: firstNonBlank(ext.city, form.city),
    weight: p?.weight ?? 0,
    height: p?.height ?? 0,
    age: p?.age ?? 0,
    gender: p?.gender ?? "",
    bmi: p?.bmi ?? 0,
    goal: p?.goal ?? "",
    activity_level: p?.activity_level ?? "",
    dietary_restrictions: restrictionsOut(p?.dietary_restrictions),
    allergies: p?.allergies ?? "",
    meal_preference: p?.meal_preference ?? "",
    cycle_length: p?.cycle_length ?? null,
    period_duration: p?.period_duration ?? null,
    last_period_start: p?.last_period_start ?? null,
    extended_data: ext,
  });
});

/** Create-or-update, merging extended_data instead of overwriting it (as profiles.php POST did). */
router.post("/", async (req, res) => {
  const me = req.user;
  const d = req.body ?? {};
  const ex = (await Profile.findOne({ user_id: me.id }).lean()) ?? {};

  const ext = { ...(obj(ex.extended_data) ?? {}), ...(obj(d.extended_data) ?? {}), ...(obj(d.formData) ?? {}) };
  if (has(d, "phone")) ext.phone = str(d, "phone");
  if (has(d, "city")) ext.city = str(d, "city");

  const fields = {
    name: text(d, "name", ex.name ?? me.name ?? ""),
    email: text(d, "email", ex.email ?? me.email ?? ""),
    age: has(d, "age") ? int(d, "age", 0) : (ex.age ?? 0),
    gender: has(d, "gender") ? str(d, "gender") : (ex.gender ?? ""),
    height: has(d, "height") ? dbl(d, "height", 0) : (ex.height ?? 0),
    weight: has(d, "weight") ? dbl(d, "weight", 0) : (ex.weight ?? 0),
    goal: has(d, "goal") ? str(d, "goal") : (ex.goal ?? ""),
    activity_level: has(d, "activity_level") ? str(d, "activity_level") : (ex.activity_level ?? ""),
    dietary_restrictions: has(d, "dietary_restrictions") ? d.dietary_restrictions : (ex.dietary_restrictions ?? []),
    allergies: has(d, "allergies") ? str(d, "allergies") : (ex.allergies ?? ""),
    meal_preference: has(d, "meal_preference") ? str(d, "meal_preference") : (ex.meal_preference ?? ""),
    extended_data: ext,
    bmi: has(d, "bmi") ? dbl(d, "bmi") : (ex.bmi ?? null),
  };
  await upsert(Profile, { user_id: me.id }, { $set: fields });

  // Account fields (users collection)
  const account = {};
  if (text(d, "name")) account.name = text(d, "name");
  if (text(d, "email")) account.email = text(d, "email").toLowerCase();
  const newPassword = str(d, "password");
  if (newPassword && newPassword.trim()) {
    if (newPassword.length < 6) throw ApiError.badRequest("Password must be at least 6 characters");
    account.password = await bcrypt.hash(newPassword, 10);
  }
  if (Object.keys(account).length > 0) {
    try {
      await User.updateOne({ _id: me.id }, { $set: account });
    } catch (err) {
      if (isDuplicateKey(err)) throw ApiError.conflict("That email is already used by another account");
      throw err;
    }
  }

  const saved = row(await Profile.findOne({ user_id: me.id }).lean());
  const savedExt = obj(saved.extended_data) ?? {};
  res.json({
    ...saved,
    dietary_restrictions: restrictionsOut(saved.dietary_restrictions),
    extended_data: savedExt,
    phone: savedExt.phone ?? "",
    city: savedExt.city ?? "",
    message: "Profile updated securely without data loss.",
  });
});

export default router;
