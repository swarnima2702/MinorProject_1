export { User } from "./User.js";
export { Profile } from "./Profile.js";
export { Subscription } from "./Subscription.js";
export { PaymentOrder } from "./PaymentOrder.js";
export { DailyDietPlan, DailyLog, GenerationTimer } from "./DietPlan.js";
export { Coupon } from "./Coupon.js";
export { ReferralEarning, Withdrawal } from "./Partner.js";
export { Setting, Page, HealthMetric } from "./Content.js";
export { PeriodLog } from "./Period.js";
export { NotificationPreference, NotificationLog } from "./Notification.js";

import { User } from "./User.js";
import { Profile } from "./Profile.js";
import { Subscription } from "./Subscription.js";
import { PaymentOrder } from "./PaymentOrder.js";
import { DailyDietPlan, DailyLog, GenerationTimer } from "./DietPlan.js";
import { Coupon } from "./Coupon.js";
import { ReferralEarning, Withdrawal } from "./Partner.js";
import { Setting, Page, HealthMetric } from "./Content.js";
import { PeriodLog } from "./Period.js";
import { NotificationPreference, NotificationLog } from "./Notification.js";

/** Every model — used to build indexes and keep the id counters in sync. */
export const ALL_MODELS = [
  User, Profile, Subscription, PaymentOrder, DailyDietPlan, DailyLog, GenerationTimer, Coupon,
  ReferralEarning, Withdrawal, Setting, Page, HealthMetric, PeriodLog, NotificationPreference, NotificationLog,
];
