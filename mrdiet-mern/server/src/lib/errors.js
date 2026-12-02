/**
 * Throw an ApiError anywhere in a route or service to send
 * {"error": "...", "message": "..."} with that status — the shape the React app
 * already reads (error.message || error.error).
 */
export class ApiError extends Error {
  constructor(status, message, extra = undefined) {
    super(message);
    this.status = status;
    this.extra = extra; // extra JSON fields merged into the response body
  }

  static badRequest(msg) { return new ApiError(400, msg); }
  static unauthorized(msg) { return new ApiError(401, msg); }
  static paymentRequired(msg) { return new ApiError(402, msg); }
  static forbidden(msg) { return new ApiError(403, msg); }
  static notFound(msg) { return new ApiError(404, msg); }
  static conflict(msg) { return new ApiError(409, msg); }
  static tooMany(msg) { return new ApiError(429, msg); }
  static upstream(msg) { return new ApiError(502, msg); }
}

export const errorBody = (message) => ({ error: message, message });

/** MongoDB duplicate-key error (unique index). */
export const isDuplicateKey = (err) => err?.code === 11000 || err?.cause?.code === 11000;
