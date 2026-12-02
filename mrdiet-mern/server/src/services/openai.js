/** Chat Completions in JSON mode — the curl call from openai_service.php. */
import { config } from "../config.js";
import { ApiError } from "../lib/errors.js";
import { dig, fetchJson } from "../lib/http.js";
import * as settings from "./settings.js";

/** Parse JSON, or the {...} block inside it if the model wrapped it in text. */
function parseLenient(content) {
  if (typeof content !== "string") return null;
  try {
    return JSON.parse(content);
  } catch {
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(content.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** @returns the parsed JSON object the model produced. */
export async function json(systemPrompt, userPrompt, temperature) {
  // Admin panel value first (like PHP), then the OPENAI_API_KEY env variable.
  const key = await settings.get("openai_api_key", config.openai.apiKey);
  if (!key || key === "YOUR_OPENAI_KEY_HERE") {
    throw ApiError.badRequest("Server Configuration Error: OpenAI Key Missing");
  }
  const r = await fetchJson(`${config.openai.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: {
      model: config.openai.model || "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature,
      response_format: { type: "json_object" },
    },
  });
  if (r.status === 0) throw ApiError.upstream("Connection failed. Please check your internet or try again later.");
  if (!r.ok || dig(r.data, "error")) {
    console.warn(`OpenAI error (${r.status}):`, dig(r.data, "error") ?? r.data);
    throw ApiError.upstream(`AI service error: ${dig(r.data, "error", "message") ?? "Unknown API Error"}`);
  }
  const parsed = parseLenient(dig(r.data, "choices", 0, "message", "content"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw ApiError.upstream("Failed to parse AI response");
  return parsed;
}
