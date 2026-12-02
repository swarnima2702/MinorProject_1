/**
 * Uploaded logos / favicons / payout screenshots, stored INSIDE MongoDB (GridFS)
 * instead of on disk. Managed Node.js hosting (Hostinger web apps) rebuilds the
 * app folder on every deploy, so files saved to disk would disappear; files in
 * the database survive deploys and backups.
 *
 * Values saved in settings / withdrawals keep PHP's format: "uploads/<file>",
 * served at /api/uploads/<file>.
 */
import mongoose from "mongoose";
import { Readable } from "node:stream";
import { ApiError } from "./errors.js";

export const IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "ico"];
export const IMAGES_AND_PDF = ["png", "jpg", "jpeg", "gif", "webp", "pdf"];

const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  pdf: "application/pdf",
};

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "uploads" });

export const extOf = (name) => {
  const s = String(name ?? "");
  const dot = s.lastIndexOf(".");
  return dot < 0 ? "" : s.slice(dot + 1).toLowerCase();
};

/** Store a file under its final name (used by uploads and by the MySQL migration). */
export async function storeBuffer(filename, buffer) {
  const b = bucket();
  for (const old of await b.find({ filename }).toArray()) await b.delete(old._id);
  await new Promise((resolve, reject) => {
    Readable.from(buffer)
      .pipe(b.openUploadStream(filename, { metadata: { contentType: TYPES[extOf(filename)] ?? "application/octet-stream" } }))
      .on("finish", resolve)
      .on("error", reject);
  });
}

/** multer file → "uploads/<prefix>_<timestamp>.<ext>". Only whitelisted extensions are accepted. */
export async function saveUpload(file, prefix, allowed) {
  const ext = extOf(file.originalname);
  if (!allowed.includes(ext)) {
    throw ApiError.badRequest(`Unsupported file type .${ext}. Allowed: ${allowed.join(", ")}`);
  }
  const safePrefix = String(prefix).replace(/[^A-Za-z0-9_-]/g, "_");
  const name = `${safePrefix}_${Date.now()}.${ext}`;
  await storeBuffer(name, file.buffer);
  return `uploads/${name}`;
}

/** Express handler for GET /api/uploads/:name */
export async function serveUpload(req, res) {
  const name = String(req.params.name ?? "");
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(name)) throw ApiError.notFound("Not found");
  const [file] = await bucket().find({ filename: name }).sort({ uploadDate: -1 }).limit(1).toArray();
  if (!file) throw ApiError.notFound("Not found");
  res.set("Content-Type", file.metadata?.contentType ?? TYPES[extOf(name)] ?? "application/octet-stream");
  res.set("Content-Length", String(file.length));
  res.set("Cache-Control", "public, max-age=86400");
  await new Promise((resolve, reject) => {
    bucket().openDownloadStream(file._id).on("error", reject).on("end", resolve).pipe(res);
  });
}
