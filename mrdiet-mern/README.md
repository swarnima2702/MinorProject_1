# Mr. Diet: MERN stack

The same Mr. Diet site and features, rebuilt on **MongoDB · Express · React · Node.js**.
It replaces both the old PHP `api/` folder and the Java/Spring Boot version.

| Layer | Now |
|---|---|
| Frontend | React 18 + JavaScript + Tailwind + shadcn/ui (`client/`). Same pages, Light/Dark/System themes and food animations |
| Backend | Node.js 22 + Express 5 (`server/`) |
| Database | MongoDB + Mongoose (MongoDB Atlas free tier works) |
| AI | OpenAI `gpt-4o-mini` in JSON mode. The prompts are ported word for word |
| Payments | Razorpay + Cashfree, switchable in Admin → Settings. The server verifies every payment, and **webhooks** are new. A **test checkout** (tap anywhere to pay) is there for demos |
| Push | OneSignal + a built-in 5-minute scheduler (no cron job) |
| Auth | Email + password **or** Continue with Google. The same email is the same account. Signed JWT tokens; old PHP passwords still work |
| Uploads | Logos and payout screenshots are stored **in MongoDB**, so they survive redeploys |

```
mrdiet-mern/
├─ package.json        ← one install for everything (npm workspaces)
├─ server.js           ← entry file for hosting panels
├─ client/             ← React app (Vite)
└─ server/
   ├─ src/
   │  ├─ index.js      ← starts the API
   │  ├─ app.js        ← Express routes and security
   │  ├─ models/       ← Mongoose schemas (one per old MySQL table)
   │  ├─ routes/       ← auth, profile, subscriptions, payments, diet, partner, period, notifications, admin
   │  ├─ services/     ← pricing, activation, coupons, referrals, OpenAI, OneSignal, reminders
   │  └─ core/         ← pure rules: plans, calories, cycle maths, the AI prompt
   ├─ scripts/         ← migrate-mysql, make-admin, seed
   └─ test/            ← 48 automated tests
```

---

## 1. Run it on your computer (Windows, Mac or Linux)

**You need:**
- **Node.js 22 LTS** from nodejs.org.
- **A MongoDB database**, either:
  - **MongoDB Atlas (free, nothing to install):** see section 3, then use its connection string.
  - **Local:** "MongoDB Community Server" from mongodb.com. It runs at `mongodb://127.0.0.1:27017`.

```bash
npm install                                # installs client + server
copy server\.env.example server\.env       # Mac/Linux: cp server/.env.example server/.env
#   → open server/.env, set MONGODB_URI and JWT_SECRET
npm run make-admin -- you@example.com "YourPassword"   # your admin login
npm run dev                                # API on :5000 + React on :8080
```

Open **http://localhost:8080**. The admin panel is at **/admin/auth**.

**Production mode locally:** run `npm run build` and then `npm start`. One server on **http://localhost:5000** serves both the API and the site.

**Demo mode (no database):** `npm run build:demo` builds `client/dist-demo/`, a copy with the backend simulated in the browser.

---

## 2. Move your data from MySQL (users, plans, payments …)

Every record keeps its old id, and password hashes are copied as-is.
Everyone logs in with their usual email and password, and referral links keep working.

1. **Export:** Hostinger → Databases → **phpMyAdmin** → select `mrdietweb` (yours is `u132027053_mrdiet`) → **Export** → *Quick*, *SQL* → Go.
2. **Point `server/.env`** at the MongoDB you'll use in production (your Atlas string).
3. **Run it:**

```bash
npm run migrate:mysql -- --dump "C:\path\to\u132027053_mrdiet.sql" --uploads "C:\path\to\Diet Plan web\api\uploads"
```

- `--uploads`: copies the old logos and payout screenshots into MongoDB.
- `--drop`: replaces data that's already in MongoDB. Use it when re-running.
- `--mysql "mysql://user:pass@host:3306/db"`: reads a live MySQL database instead of a file. This needs Remote MySQL access on Hostinger.

**Checked with your real export:** 5 users, 3 profiles, 8 subscriptions, 61 meal-plan days, 45 settings and the uploaded screenshot were all imported. Logins work through the new API.

> **Theme default:** your old settings have `default_theme = light`, so after migrating, visitors who never chose a theme see **light**.
> Change it in Admin → Settings → Theme & Brand if you want *System* or *Dark*.

---

## 3. Deploy: MongoDB Atlas + Hostinger Node.js web app

Hostinger runs Node.js apps on its **Business** and **Cloud** plans. It doesn't need a VPS.

### a) MongoDB Atlas (database)
1. On **mongodb.com/atlas**, create a **Free** cluster. Pick the region nearest your users (e.g. Mumbai).
2. **Database Access:** add a user with a strong password.
3. **Network Access:** add `0.0.0.0/0`. Hostinger's outgoing IP can change, and the database password still protects it.
4. **Connect → Drivers:** copy the string and add the database name: `…mongodb.net/mrdiet?retryWrites=true&w=majority`.
5. **Migrate your data** into it from your PC (section 2). Hostinger can't run npm commands over SSH on these plans.

### b) Hostinger (the app)
1. **Upload the code:** push this folder to a private GitHub repo, or zip it *without* `node_modules`.
2. **Create the web app:** hPanel → **Websites → Create site → Web App** → import the repo or upload the zip.
3. **Build and output settings:**

| Field | Value |
|---|---|
| Framework preset | Express (or Other) |
| Node version | **22.x** |
| Root directory | `/` (the folder with this README) |
| Package manager | npm |
| Build command | `npm run build` |
| Entry file | `server.js` |

4. **Environment Variables:** add at least `MONGODB_URI`, `JWT_SECRET` and `APP_PUBLIC_URL=https://mrdietplan.in`.
   The full list is in `server/.env.example`. Payment, OpenAI and OneSignal keys can stay in Admin → Settings as before.
5. **Deploy.** Then open `https://<temp-domain>/api/health`, which should show `{"status":"ok"}`.
6. **Switch the domain:** point `mrdietplan.in` to the web app. Remove the old PHP site's `api/` folder, `*.sql` files and logs from `public_html`.

> The build tools (Vite, Tailwind) are regular dependencies, so the build works even if Hostinger skips dev packages.
> **Plan B:** run `npm run build` on your PC, upload the zip *including* `client/dist`, and set Build command to *None*.

### c) Google sign-in
Google only allows sign-in from web addresses you approve.
In Google Cloud Console → APIs & Services → Credentials → your OAuth client (`785889991022-…`) → **Authorized JavaScript origins**, add:
`https://mrdietplan.in`, `https://www.mrdietplan.in`, your temporary Hostinger domain, and `http://localhost:8080` + `http://localhost:5000` for testing on your PC.

How it behaves:
- **Same email, same account:** someone who signed up with email + password and later uses Google with the same Gmail lands in the same account.
- **Google-only accounts:** if someone who only ever used Google types a password, they're told to use Google. They can set a password later from their profile.

### d) Payment webhooks (new, recommended)
Webhooks activate a plan even if the customer pays and closes the tab before returning to the site.
- **Razorpay:** Dashboard → Settings → **Webhooks** → URL `https://mrdietplan.in/api/payments/webhooks/razorpay`.
  Events: `payment.captured` and `order.paid`. Type a secret, then save that same secret as `RAZORPAY_WEBHOOK_SECRET`
  (env) or `razorpay_webhook_secret` (Admin → Settings).
- **Cashfree:** Developers → **Webhooks** → URL `https://mrdietplan.in/api/payments/webhooks/cashfree`, payment events.
  It's signed with your Cashfree secret key, so there's nothing extra to set.

Both webhooks re-check the order with the gateway before activating anything.

### e) Test payments (demos only)
**Admin → Settings → Payments → Test payments.** While it's on, checkout skips Razorpay and Cashfree and opens a
page marked "Test payment, no real money". A click, tap or Enter anywhere on that page marks the plan as paid.
- It's **off by default**. Leave it off on mrdietplan.in, because anyone who checks out while it's on gets the plan free.
- The server still sets the price, and only the person who placed the order can confirm it.
- If you switch it off, test orders that are still open stop working at once.
- Test orders show up with payment method `test` and a transaction ID that starts with `TEST-`.

---

## 4. Environment variables

| Name | Needed | What it is |
|---|---|---|
| `MONGODB_URI` | ✅ | MongoDB connection string |
| `JWT_SECRET` | ✅ | 32+ random characters. Changing it logs everyone out |
| `APP_PUBLIC_URL` | | Your site URL. Used in payment return links and push links |
| `CORS_ORIGINS` | | Other sites allowed to call the API (comma-separated) |
| `APP_TIMEZONE` | | Default `Asia/Kolkata` |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | | Fallback if Admin → Settings has no key |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | | Fallbacks. Admin → Settings wins |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY` | | Fallbacks. `TEST…` app ids use the sandbox |
| `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY` | | Fallbacks |
| `AI_MAX_PER_HOUR` | | Default 30 AI calls per user per hour |
| `AUTH_RATE_LIMIT` | | Default 30 login/signup tries per IP per 15 minutes |
| `REMINDERS_ENABLED` | | Default `true` |

---

## 5. How the data is stored

- **Collections:** each MySQL table became a MongoDB collection with the same name and field names, e.g. `users`, `subscriptions`, `daily_diet_plans`.
- **Ids:** documents keep **numeric ids** (`_id: 14`), so old links, bookmarks and referral codes keep working.
  A small `counters` collection hands out the next id, like AUTO_INCREMENT did.
- **JSON columns:** `meal_json`, `extended_data`, `dietary_restrictions` and `symptoms` are real objects now, not text.
  `meal_json` is called `meal_plan`.
- **Dates:** calendar days are `"YYYY-MM-DD"` strings. Moments are real dates, sent to the browser as `"YYYY-MM-DD HH:mm:ss"` in Indian time.
- **Unchanged API:** the routes and JSON shapes are the same as before, so `client/src/lib/api.js` needed no changes.

### Old PHP → new routes

| PHP | Express |
|---|---|
| `auth.php` | `POST /api/auth/signup`, `/login`, `/google`, `GET /api/auth/me` |
| `profiles.php` | `GET/POST /api/profile` |
| `subscriptions.php` | `GET /api/subscriptions`, `/active`, `/preview`, `POST /api/subscriptions`, `PATCH /api/subscriptions/:id` |
| `payment.php` | `POST /api/payments/orders`, `/verify`, plus `/webhooks/razorpay`, `/webhooks/cashfree` |
| `daily_diet_plans.php`, `generate_plan.php` | `/api/diet-plans`, `/batch`, `/:sub/days/:day`, `/generate`, `/substitute` |
| `checkin.php`, `timers.php` | `POST /api/checkins`, `GET/POST/DELETE /api/timers` |
| `coupons.php`, `settings_public.php` | `POST /api/coupons/validate`, `GET /api/settings/public` |
| `partner.php` | `GET /api/partner/stats`, `POST /api/partner/payouts` |
| `period_tracker.php` | `/api/period/logs`, `/summary`, `/config` |
| `notifications.php` | `/api/notifications/preferences`, `/device`, `/test` |
| `admin/*.php` | `/api/admin/...`, admins only, checked in the database on every request |
| `cron/send_reminders.php` | `services/reminders.js`, which runs automatically |

---

## 6. Security

These fixes from the rewrite are kept:
- **Logins:** real signed tokens. Admin rights are checked in the database on every request.
- **Google sign-in:** the token is verified with Google, including your client ID.
- **Pricing:** the server prices every plan, and a plan activates only after the gateway confirms payment.
- **AI:** generation needs a login and an active plan, and is rate-limited.
- **Payouts:** the balance can't be withdrawn twice.
- **Admin editing:** only whitelisted profile fields can be changed.
- **Uploads:** images only (plus PDF for payout proofs).
- **Privacy:** password hashes are never sent to the browser.

New in this version:
- **NoSQL injection blocked.** Request values are always read as plain text or numbers, and `$`-keys are stripped.
  A login body like `{"email": {"$ne": null}}` gets nowhere.
- **Brute-force limit on login and signup,** counted per IP + email, so people sharing an IP aren't locked out.
- **Payment webhooks** with signature checks and constant-time comparisons.
- **Payouts:** a short per-user lock makes two simultaneous clicks create only one payout.
- **Reminders:** a unique index guarantees each one is sent once.
- **Cashfree return URL:** it can only point back to your own site.
- **Security headers via Helmet.** Google's sign-in popup still works.

---

## 7. Tests

```bash
npm test        # needs MongoDB running locally (or set TEST_MONGODB_URI)
```

There are 48 tests. OpenAI, Razorpay, Cashfree, Google and OneSignal are faked, so nothing real is charged or sent. They cover:
- **Accounts:** signup and login, Google + email on the same account, forged tokens, injection attempts, admin-only routes, the login limit.
- **Plans:** server-side pricing, upgrade credit, coupons, Razorpay and Cashfree verify, webhooks, the test checkout switch.
- **AI:** generation and meal swaps.
- **Partners:** referral commission and payout race conditions.
- **Other features:** period tracker, reminders, every admin screen.
- **Migration:** a sample phpMyAdmin dump.

---

## 8. Food animations

Everything is in `client/src/components/food/`:
- **Hero:** a thali that fills itself beside the main button, with ingredients drifting around it.
- **Dish strip:** a slow band of dishes under the hero. It pauses on hover.
- **Cooking screen:** a kadhai with ingredients dropping in while the AI writes the day's plan.
- **Food confetti:** when a plan is ready or a payment goes through (including the test checkout).
- **Loaders:** hopping-ingredient loaders on the dashboard, checkout and health metrics.
- **Login page:** a few ingredients floating around it.

They all turn off for visitors whose device has "reduce motion" switched on.

## 9. Good next steps
- **Old OpenAI key:** if it leaked with the PHP code, rotate it and paste the new one into Admin → Settings.
- **AI rate limit:** it is kept in memory. That's fine for one server; use Redis if you ever run several copies.
- **PayPal:** the toggle exists in settings but was never wired up, here or in the PHP version.
- **Coupons:** checkout no longer has a coupon box. Admin → Coupons still exists, so remove that page too if you won't use codes again.
