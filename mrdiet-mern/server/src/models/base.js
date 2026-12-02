import mongoose from "mongoose";
import { autoIncrement } from "../db.js";

export const { Mixed } = mongoose.Schema.Types;

/**
 * Shared schema setup: numeric auto-increment _id, no __v, keep empty objects
 * ({} stays {} instead of disappearing), snake_case field names identical to
 * the old MySQL columns so the API responses keep the same keys.
 */
export function makeModel(name, collection, fields, { indexes = [] } = {}) {
  const schema = new mongoose.Schema(
    { _id: { type: Number }, ...fields },
    { collection, versionKey: false, minimize: false, strict: true },
  );
  schema.plugin(autoIncrement);
  for (const [spec, options] of indexes) schema.index(spec, options);
  return mongoose.models[name] || mongoose.model(name, schema);
}

/** Unique index that ignores documents where the field is null/missing. */
export const uniqueWhenString = (field) => [{ [field]: 1 }, { unique: true, partialFilterExpression: { [field]: { $type: "string" } } }];
