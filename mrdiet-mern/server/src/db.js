import mongoose from "mongoose";

/**
 * Documents keep NUMERIC ids (_id: 1, 2, 3 …) — the same ids the MySQL tables
 * had — so migrated data, referral links ("?ref=12"), bookmarks like
 * /plan/15 and the React pages all keep working. New ids come from a small
 * "counters" collection, the MongoDB equivalent of AUTO_INCREMENT.
 */
const counterSchema = new mongoose.Schema({ _id: String, seq: { type: Number, default: 0 } }, { versionKey: false });
export const Counter = mongoose.models.Counter || mongoose.model("Counter", counterSchema, "counters");

export async function nextId(name) {
  const c = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after" },
  ).lean();
  return c.seq;
}

/** Plugin: give every new document the next numeric id for its collection. */
export function autoIncrement(schema) {
  schema.pre("save", async function assignId() {
    if (this.isNew && (this._id === undefined || this._id === null)) {
      this._id = await nextId(this.constructor.collection.collectionName);
    }
  });
}

/**
 * "UPDATE … ; if nothing matched, INSERT" in one call, giving a new document its
 * numeric id. Two requests racing to insert the same row (unique index) end up
 * as one insert + one update instead of an error.
 */
export async function upsert(model, filter, update) {
  const res = await model.updateOne(filter, update);
  if (res.matchedCount > 0) return { inserted: false };
  const id = await nextId(model.collection.collectionName);
  try {
    await model.updateOne(filter, { ...update, $setOnInsert: { ...(update.$setOnInsert ?? {}), _id: id } }, { upsert: true });
    return { inserted: true, id };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    await model.updateOne(filter, update);
    return { inserted: false };
  }
}

/** After an import, make sure counters are ahead of the highest existing id. */
export async function syncCounters(models) {
  for (const model of models) {
    const top = await model.findOne({}, { _id: 1 }).sort({ _id: -1 }).lean();
    if (top && typeof top._id === "number") {
      await Counter.updateOne({ _id: model.collection.collectionName }, { $max: { seq: top._id } }, { upsert: true });
    }
  }
}

export async function connectDb(uri) {
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });
  return mongoose.connection;
}

export const disconnectDb = () => mongoose.disconnect();
