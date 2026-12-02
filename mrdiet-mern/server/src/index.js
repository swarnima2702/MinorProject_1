/**
 * Mr. Diet API — Node.js + Express + MongoDB (replaces the old PHP "api/" folder).
 *
 *   npm run dev     → API with auto-restart on http://localhost:5000
 *   npm start       → production (also serves the built React app)
 */
import { assertConfig, config } from "./config.js"; // first: loads .env and sets the time zone
import { connectDb, syncCounters } from "./db.js";
import { ALL_MODELS } from "./models/index.js";
import { createApp } from "./app.js";
import { startReminders, stopReminders } from "./services/reminders.js";
import { ensureDefaults } from "./services/defaults.js";

async function main() {
  assertConfig();
  await connectDb(config.mongoUri);
  console.log("Connected to MongoDB");

  await Promise.all(ALL_MODELS.map((m) => m.syncIndexes())); // unique keys, lookups
  await syncCounters(ALL_MODELS); // numeric ids continue after imported data
  await ensureDefaults(); // starting prices/toggles on an empty database (never overwrites)

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`Mr. Diet API listening on port ${config.port} (${config.env}, ${config.timezone})`);
  });
  startReminders();

  const shutdown = (signal) => {
    console.log(`${signal} received — shutting down`);
    stopReminders();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("Failed to start:", err.message);
  process.exit(1);
});
