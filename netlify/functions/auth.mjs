// MedPodo Google Drive auth — server-side OAuth authorization-code flow.
//
// Why this exists: the frontend GIS token client only gets a ~1 hour access
// token, stored in sessionStorage. iPad Safari clears that (tab close / ITP),
// so staff had to sign in again. This function keeps a Google *refresh token*
// in an encrypted, HttpOnly, long-lived cookie and silently mints fresh
// access tokens at POST /api/auth/token. The cookie is re-issued (sliding
// renewal) on every successful refresh, so an iPad used at least once every
// SESSION_DAYS stays signed in indefinitely.
//
// Required Netlify env vars:
//   GOOGLE_CLIENT_ID       OAuth web client id
//   GOOGLE_CLIENT_SECRET   OAuth web client secret
//   SESSION_SECRET         long random string (>=32 chars) for cookie encryption
// Optional:
//   ALLOWED_GOOGLE_EMAILS  comma-separated staff allowlist (recommended)
//   SESSION_DAYS           cookie lifetime in days (default 180)
//
// Google Cloud: add redirect URI  https://<site>/api/auth/callback
// and publish the OAuth consent screen to "In production" — in Testing mode
// Google expires refresh tokens after 7 days, which is exactly the
// "logs out in a few days" symptom.

const COOKIE = "medpodo_refresh";
const STATE_COOKIE = "medpodo_oauth_state";
const SCOPE = "https://www.googleapis.com/auth/drive openid email";

const rawEnv = (k) => (typeof Netlify !== "undefined" ? Netlify.env.get(k) : process.env[k]) || "";
const DEFAULT_CLIENT_ID = "333278209899-tfhq0f8r6dr3ejstvbljg6mktsnft243.apps.googleusercontent.com";
const DEFAULT_ALLOWED = "medved.podo@gmail.com,medved.resources1@gmail.com,medved.resources@gmail.com,medved.sp.qa@gmail.com";
const env = (k) => {
  if (k === "GOOGLE_CLIENT_ID") return rawEnv(k) || rawEnv("GOOGLE_OAUTH_CLIENT_ID") || DEFAULT_CLIENT_ID;
  if (k === "GOOGLE_CLIENT_SECRET") return rawEnv(k) || rawEnv("GOOGLE_OAUTH_CLIENT_SECRET");
  if (k === "SESSION_SECRET") return rawEnv(k) || rawEnv("AUTH_SECRET") || rawEnv("GOOGLE_CLIENT_SECRET") || rawEnv("GOOGLE_OAUTH_CLIENT_SECRET");
  if (k === "ALLOWED_GOOGLE_EMAILS") return rawEnv(k) || DEFAULT_ALLOWED;
  if (k === "SESSION_DAYS") return rawEnv(k) || "180";
  return rawEnv(k);
};
const sessionDays = () => Math.min(365, Math.max(7, Number(env("SESSION_DAYS")) || 180));
const configured = () => Boolean(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET") && env("SESSION_SECRET").length >= 32);

const b64url = (buf) => Buffer.from(buf).toString("base64url");
const unb64url = (s) => Buffer.from(s, "base64url");

async function key() {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env("SESSION_SECRET")));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(plain));
  return `${b64url(iv)}.${b64url(ct)}`;
}
async function unseal(value) {
  const [iv, ct] = String(value || "").split(".");
  if (!iv || !ct) return "";
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(iv) }, await key(), unb64url(ct));
    return new TextDecoder().decode(pt);
  } catch { return ""; }
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
function readCookie(req, name) {
  const hit = (req.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(name + "="));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : "";
}
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });

async function googleToken(params) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...params }),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export default async function handler(req) {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/(api\/auth|\.netlify\/functions\/auth)\/?/, "");
  const origin = url.origin;
  const redirectUri = `${origin}/api/auth/callback`;

  if (route === "config") return json({ enabled: configured() });
  if (!configured()) return json({ error: "auth_not_configured" }, 503);

  if (route === "start") {
    const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.search = new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      redirect_uri: redirectUri,
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",   // <-- gets the refresh token
      prompt: "consent",        // <-- guarantees a refresh token is issued
      state,
    }).toString();
    return new Response(null, { status: 302, headers: { location: auth.toString(), "set-cookie": cookie(STATE_COOKIE, state, 600), "cache-control": "no-store" } });
  }

  if (route === "callback") {
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    if (!code || !state || state !== readCookie(req, STATE_COOKIE))
      return Response.redirect(`${origin}/?auth=denied`, 302);
    const { ok, data } = await googleToken({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
    if (!ok || !data.refresh_token) return Response.redirect(`${origin}/?auth=denied`, 302);

    const allow = env("ALLOWED_GOOGLE_EMAILS").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allow.length) {
      const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { authorization: `Bearer ${data.access_token}` },
      }).then((r) => r.json()).catch(() => ({}));
      if (!allow.includes(String(info.email || "").toLowerCase()))
        return Response.redirect(`${origin}/?auth=denied`, 302);
    }
    const headers = new Headers({ location: `${origin}/`, "cache-control": "no-store" });
    headers.append("set-cookie", cookie(COOKIE, encodeURIComponent(await seal(data.refresh_token)), sessionDays() * 86400));
    headers.append("set-cookie", cookie(STATE_COOKIE, "", 0));
    return new Response(null, { status: 302, headers });
  }

  if (route === "token" && req.method === "POST") {
    const refresh = await unseal(readCookie(req, COOKIE));
    if (!refresh) return json({ error: "no_session" }, 401);
    const { ok, data } = await googleToken({ refresh_token: refresh, grant_type: "refresh_token" });
    if (!ok || !data.access_token) {
      // Refresh token dead (revoked / Testing-mode 7-day expiry / password change):
      // clear cookie so frontend shows Connect instead of looping.
      return json({ error: data.error || "refresh_failed" }, 401, { "set-cookie": cookie(COOKIE, "", 0) });
    }
    // Sliding renewal: re-issue cookie every refresh (frontend calls this
    // whenever the 1h access token expires), pushing expiry out each time.
    const nextRefresh = data.refresh_token || refresh;
    return json(
      { access_token: data.access_token, expires_in: data.expires_in || 3600 },
      200,
      { "set-cookie": cookie(COOKIE, encodeURIComponent(await seal(nextRefresh)), sessionDays() * 86400) },
    );
  }

  if (route === "logout" && req.method === "POST") {
    const refresh = await unseal(readCookie(req, COOKIE));
    if (refresh) {
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refresh }),
      }).catch(() => {});
    }
    return json({ ok: true }, 200, { "set-cookie": cookie(COOKIE, "", 0) });
  }

  return json({ error: "not_found" }, 404);
}
