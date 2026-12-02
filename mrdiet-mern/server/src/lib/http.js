/**
 * Outgoing HTTP calls (OpenAI, Cashfree, Razorpay, Google, OneSignal) — what
 * the curl_* blocks did in PHP. Never throws on 4xx/5xx: callers look at
 * `ok` and decide what to tell the user. status 0 = could not connect.
 */
export async function fetchJson(url, { method = "GET", headers = {}, body, timeoutMs = 120_000 } = {}) {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const textBody = await res.text();
    let data = null;
    if (textBody) {
      try {
        data = JSON.parse(textBody);
      } catch {
        data = textBody;
      }
    }
    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    return { status: 0, ok: false, data: `Connection failed: ${err.message}` };
  }
}

/** Safe nested read: dig(obj, "error", "message"). */
export const dig = (o, ...path) => path.reduce((v, k) => (v != null && typeof v === "object" ? v[k] : undefined), o);
