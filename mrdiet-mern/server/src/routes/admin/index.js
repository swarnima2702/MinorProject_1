/**
 * Everything under admin/*.php. Mounted behind requireAdmin, which checks
 * is_admin in the database on every request.
 */
import { Router } from "express";
import users from "./users.js";
import commerce from "./commerce.js";

const router = Router();
router.use(users);
router.use(commerce);

export default router;
