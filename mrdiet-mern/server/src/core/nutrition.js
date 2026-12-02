/** Daily calorie target — Mifflin-St Jeor, ported 1:1 from generate_plan.php. */

const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725 };

/** Height in cm, metres (< 3) or feet (< 10) → cm, like PHP did. */
export function normalizeHeightCm(h) {
  if (h < 3) return h * 100;
  if (h < 10) return h * 30.48;
  return h;
}

export function targetCalories(weightKg, heightRaw, age, gender, activity, goal) {
  const height = normalizeHeightCm(heightRaw);
  const g = String(gender ?? "male").toLowerCase();
  const female = g === "female" || g === "women";
  const bmr = female
    ? 10 * weightKg + 6.25 * height - 5 * age - 161
    : 10 * weightKg + 6.25 * height - 5 * age + 5;
  const tdee = bmr * (ACTIVITY[activity ?? "moderate"] ?? 1.55);
  const target = goal === "weight-loss" ? tdee - 500 : goal === "muscle-gain" ? tdee + 300 : tdee;
  return Math.round(target);
}
