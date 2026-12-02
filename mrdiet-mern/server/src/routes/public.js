/** Routes anyone may call: public settings, health check, CMS pages, coupon check, uploaded images. */
import { Router } from "express";
import { Page } from "../models/index.js";
import { money, str } from "../lib/body.js";
import { row } from "../lib/serialize.js";
import { serveUpload } from "../lib/files.js";
import * as settings from "../services/settings.js";
import * as coupons from "../services/coupons.js";

const router = Router();

/** Was settings_public.php — every setting except secrets. */
router.get("/settings/public", async (_req, res) => {
  res.json(await settings.publicSettings());
});

router.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

/** Was coupons.php?action=validate. */
router.post("/coupons/validate", async (req, res) => {
  const b = req.body ?? {};
  const check = await coupons.check(str(b, "code"), str(b, "plan_type", "all"), money(b, "amount", 0));
  res.json(coupons.toJson(check));
});

/** Public CMS pages (privacy policy, terms …). */
router.get("/pages", async (_req, res) => {
  res.json(await Page.find({}, { _id: 0, slug: 1, title: 1 }).sort({ title: 1 }).lean());
});

/** The page, or JSON null (PHP returned false/null for a missing slug). */
router.get("/pages/:slug", async (req, res) => {
  res.json(row(await Page.findOne({ slug: String(req.params.slug) }).lean()));
});

/** Logos / favicons / payout screenshots (stored in MongoDB GridFS). */
router.get("/uploads/:name", serveUpload);

export default router;
