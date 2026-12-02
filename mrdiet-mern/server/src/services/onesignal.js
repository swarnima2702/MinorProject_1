/** Sends one push notification to one device (sendOneSignalNotification() in PHP). */
import { config } from "../config.js";
import { fetchJson } from "../lib/http.js";
import * as settings from "./settings.js";

const appId = () => settings.get("onesignal_app_id", config.onesignal.appId);
const apiKey = () => settings.get("onesignal_rest_api_key", config.onesignal.restApiKey);

export async function configured() {
  const [id, key] = await Promise.all([appId(), apiKey()]);
  return Boolean(id) && Boolean(key) && !id.startsWith("YOUR_");
}

/** @returns {{success, code, error}} */
export async function send(playerId, title, message, url) {
  if (!(await configured())) {
    console.warn("OneSignal keys not configured");
    return { success: false, code: 0, error: "OneSignal keys not configured" };
  }
  const key = await apiKey();
  const body = {
    app_id: await appId(),
    include_player_ids: [playerId],
    headings: { en: title },
    contents: { en: message },
  };
  if (url) body.url = url;

  // Newer OneSignal keys ("os_v2_…") use the "Key" scheme on api.onesignal.com;
  // older REST keys use "Basic" on onesignal.com — the PHP code used the latter.
  const v2 = key.startsWith("os_v2_");
  const r = await fetchJson(v2 ? "https://api.onesignal.com/notifications" : "https://onesignal.com/api/v1/notifications", {
    method: "POST",
    headers: { Authorization: `${v2 ? "Key" : "Basic"} ${key}` },
    body,
    timeoutMs: 20_000,
  });
  if (r.ok) return { success: true, code: r.status, error: null };
  console.warn(`OneSignal error ${r.status}:`, r.data);
  return { success: false, code: r.status, error: r.data };
}
