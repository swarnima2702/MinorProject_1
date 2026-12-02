/**
 * Non-secret starting values for a FRESH install (copied from the live site).
 * Only missing keys are added — existing settings are never touched.
 * Payment / OpenAI / OneSignal keys are NOT here: enter them in Admin → Settings
 * or as environment variables.
 */
import { Setting } from "../models/index.js";
import { upsert } from "../db.js";
import { clearSettingsCache } from "./settings.js";

export const DEFAULT_SETTINGS = {
  priceDaily: "49",
  originalPriceDaily: "199",
  priceWeekly: "299",
  originalPriceWeekly: "1399",
  priceMonthly: "999",
  originalPriceMonthly: "5999",
  referralEnabled: "1",
  referralCommissionType: "percentage",
  referralCommissionDaily: "50",
  referralCommissionWeekly: "50",
  referralCommissionMonthly: "50",
  minWithdrawalAmount: "203",
  enable_razorpay: "1",
  enable_cashfree: "0",
  enable_paypal: "0",
  enable_test_payments: "0", // click-anywhere test checkout — keep OFF on the live site
  enableRegenerate: "0",
  enableDummyData: "0",
  enableGenerationTimer: "0",
  timerMinHours: "1",
  timerMaxHours: "2",
  default_theme: "system",
  offerEnabled: "1",
  offerDurationDays: "30",
};

export async function ensureDefaults() {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    // $setOnInsert only: an existing value (yours) always wins
    await upsert(Setting, { setting_key: key }, { $setOnInsert: { setting_value: value } });
  }
  clearSettingsCache();
}
