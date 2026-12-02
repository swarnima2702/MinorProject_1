/**
 * Every error leaves the API in the same JSON shape the React app already reads
 * ({ error, message }). Internal details (stack traces, database errors) are
 * logged on the server and never sent to the browser.
 */
import multer from "multer";
import mongoose from "mongoose";
import { ApiError, errorBody, isDuplicateKey } from "../lib/errors.js";

export function notFound(_req, res) {
  res.status(404).json(errorBody("Not found"));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (res.headersSent) return;
  if (err instanceof ApiError) {
    return res.status(err.status).json({ ...errorBody(err.message), ...(err.extra ?? {}) });
  }
  if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large") {
    return res
      .status(err.type === "entity.too.large" ? 413 : 400)
      .json(errorBody(err.type === "entity.too.large" ? "Request is too large" : "Invalid request data"));
  }
  if (err instanceof multer.MulterError) {
    return res
      .status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400)
      .json(errorBody(err.code === "LIMIT_FILE_SIZE" ? "File is too large (max 10 MB)" : "Invalid upload"));
  }
  if (isDuplicateKey(err)) return res.status(409).json(errorBody("This record already exists"));
  if (err instanceof mongoose.Error.CastError || err instanceof mongoose.Error.ValidationError) {
    return res.status(400).json(errorBody("Invalid request data"));
  }
  console.error(`Unhandled error on ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json(errorBody("Something went wrong. Please try again."));
}
