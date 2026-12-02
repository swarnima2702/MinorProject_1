/**
 * The Express app (no listen() here, so tests can use it directly).
 *
 *   /api/auth/*, /api/settings/public, /api/pages/*, /api/coupons/validate,
 *   /api/uploads/*, /api/health, /api/payments/webhooks/*   → anyone
 *   /api/admin/*                                            → admins only
 *   every other /api/*                                      → logged-in users
 *   anything else                                           → the React app (client/dist)
 */
import fs from "node:fs";
import path from "node:path";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import { config } from "./config.js";
import { authenticate, requireAdmin, requireAuth } from "./middleware/auth.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { stripDollarKeys } from "./middleware/sanitize.js";
import authRoutes from "./routes/auth.js";
import publicRoutes from "./routes/public.js";
import profileRoutes from "./routes/profile.js";
import subscriptionRoutes from "./routes/subscriptions.js";
import paymentRoutes, { webhooks } from "./routes/payments.js";
import dietRoutes from "./routes/diet.js";
import partnerRoutes from "./routes/partner.js";
import periodRoutes from "./routes/period.js";
import notificationRoutes from "./routes/notifications.js";
import adminRoutes from "./routes/admin/index.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: false, // the React app loads Google, Razorpay, Cashfree and OneSignal scripts
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }, // Google sign-in popup
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(
    "/api",
    cors({
      origin: config.corsOrigins,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "Cache-Control", "Pragma", "Expires", "X-Requested-With"],
      maxAge: 3600,
    }),
  );
  app.use(compression());

  // Gateway webhooks need the exact raw bytes to check signatures — before the JSON parser.
  app.use("/api/payments/webhooks", express.raw({ type: () => true, limit: "1mb" }), webhooks);

  app.use("/api", express.json({ limit: "2mb" }), stripDollarKeys, authenticate);
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store"); // API answers are per-user — never cache them
    next();
  });

  // public
  app.use("/api/auth", authRoutes);
  app.use("/api", publicRoutes);

  // admins
  app.use("/api/admin", requireAdmin, adminRoutes);

  // logged-in users
  app.use("/api/profile", requireAuth, profileRoutes);
  app.use("/api/subscriptions", requireAuth, subscriptionRoutes);
  app.use("/api/payments", requireAuth, paymentRoutes);
  app.use("/api/partner", requireAuth, partnerRoutes);
  app.use("/api/period", requireAuth, periodRoutes);
  app.use("/api/notifications", requireAuth, notificationRoutes);
  app.use("/api", requireAuth, dietRoutes); // /diet-plans, /checkins, /timers

  app.use("/api", notFound);

  // The built React app (npm run build). Unknown paths get index.html so
  // React Router can handle /dashboard, /admin/users … on refresh.
  const indexHtml = path.join(config.clientDist, "index.html");
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(config.clientDist, {
        index: false,
        setHeaders: (res, file) => {
          // hashed assets can be cached forever; everything else must be re-checked
          if (file.includes(`${path.sep}assets${path.sep}`)) res.set("Cache-Control", "public, max-age=31536000, immutable");
          else res.set("Cache-Control", "no-cache");
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      res.set("Cache-Control", "no-cache");
      res.sendFile(indexHtml);
    });
  }

  app.use(errorHandler);
  return app;
}
