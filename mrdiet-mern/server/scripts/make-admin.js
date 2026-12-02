#!/usr/bin/env node
/**
 * Give someone admin rights (they can then use /admin).
 *
 *   npm run make-admin -- you@example.com                    → existing account becomes admin
 *   npm run make-admin -- you@example.com "StrongPass123"    → creates the account if it doesn't exist
 *   npm run make-admin -- you@example.com --remove           → takes admin rights away
 */
import bcrypt from "bcryptjs";
import { config } from "../src/config.js";
import { connectDb, disconnectDb, syncCounters } from "../src/db.js";
import { ALL_MODELS, User } from "../src/models/index.js";

const [emailArg, second] = process.argv.slice(2);
if (!emailArg) {
  console.log('Usage: npm run make-admin -- <email> ["new password" | --remove]');
  process.exit(1);
}
const email = emailArg.trim().toLowerCase();

await connectDb(config.mongoUri);
try {
  await syncCounters(ALL_MODELS);
  const user = await User.findOne({ email });
  if (second === "--remove") {
    if (!user) throw new Error(`No account with email ${email}`);
    await User.updateOne({ _id: user._id }, { $set: { is_admin: false } });
    console.log(`${email} is no longer an admin.`);
  } else if (user) {
    await User.updateOne({ _id: user._id }, { $set: { is_admin: true } });
    console.log(`${email} (id ${user._id}) is now an admin.`);
  } else {
    if (!second || second.length < 6) throw new Error("No such account. Add a password (6+ characters) to create it.");
    const created = await User.create({
      email,
      name: email.split("@")[0],
      password: await bcrypt.hash(second, 10),
      is_admin: true,
    });
    console.log(`Created admin ${email} (id ${created._id}).`);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
