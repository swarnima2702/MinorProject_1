/**
 * Asks Google who a token belongs to. The old "verify_google_manual" action
 * trusted whatever email the browser sent, so anyone could log in as anyone.
 * Now the backend checks the token with Google, and that it was issued to OUR
 * client id, before trusting the email.
 */
import { config } from "../config.js";
import { ApiError } from "../lib/errors.js";
import { fetchJson } from "../lib/http.js";
import * as settings from "./settings.js";

/**
 * @param accessToken from useGoogleLogin() (implicit flow), or
 * @param idToken     a "credential" from the One-Tap / GoogleLogin button.
 * @returns {{sub, email, name, picture}}
 */
export async function verifyGoogle(accessToken, idToken) {
  const clientId = await settings.get("google_client_id", config.google.clientId);
  const useIdToken = typeof idToken === "string" && idToken.trim() !== "";
  const token = useIdToken ? idToken : accessToken;
  if (typeof token !== "string" || token.trim() === "") throw ApiError.badRequest("Missing Google token");

  const param = useIdToken ? "id_token" : "access_token";
  const info = await fetchJson(`https://oauth2.googleapis.com/tokeninfo?${param}=${encodeURIComponent(token)}`, {
    timeoutMs: 15_000,
  });
  const b = info.data;
  if (!info.ok || !b || typeof b !== "object") throw ApiError.unauthorized("Google sign-in could not be verified");
  if (clientId !== b.aud && clientId !== b.azp) throw ApiError.unauthorized("Google token was issued to a different app");

  const sub = String(b.sub ?? "");
  const email = String(b.email ?? "").toLowerCase();
  const verified = String(b.email_verified ?? "false").toLowerCase() === "true";
  if (!sub || !email || !verified) throw ApiError.unauthorized("Your Google email is not verified");

  let name = String(b.name ?? "");
  let picture = String(b.picture ?? "");
  if (!useIdToken) {
    // tokeninfo for access tokens has no name/picture — fetch the profile.
    const profile = await fetchJson("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 15_000,
    });
    if (profile.ok && profile.data && typeof profile.data === "object") {
      name = profile.data.name || name;
      picture = profile.data.picture || picture;
    }
  }
  if (!name.trim()) name = email.includes("@") ? email.slice(0, email.indexOf("@")) : email;
  return { sub, email, name, picture };
}
