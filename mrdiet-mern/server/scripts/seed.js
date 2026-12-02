#!/usr/bin/env node
/**
 * Prepares an EMPTY database: creates the indexes and the starting settings
 * (prices, referral %, gateway toggles …). Existing settings are never changed.
 * The API does the same on every start, so this is only needed if you want the
 * database ready before the first start.
 *
 *   npm run seed
 */
import { config } from "../src/config.js";
import { connectDb, disconnectDb, syncCounters } from "../src/db.js";
import { ALL_MODELS } from "../src/models/index.js";
import { ensureDefaults } from "../src/services/defaults.js";

await connectDb(config.mongoUri);
try {
  await Promise.all(ALL_MODELS.map((m) => m.syncIndexes()));
  await syncCounters(ALL_MODELS);
  await ensureDefaults();
  console.log("Database ready ✔  Next: npm run make-admin -- you@example.com \"YourPassword\"");
} finally {
  await disconnectDb();
}
