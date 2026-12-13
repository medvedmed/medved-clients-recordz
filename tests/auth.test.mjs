// Run: node tests/auth.test.mjs   (no real Google calls; fetch is mocked)
process.env.GOOGLE_CLIENT_ID = "test-client";
process.env.GOOGLE_CLIENT_SECRET = "test-secret";
process.env.SESSION_SECRET = "x".repeat(48);
process.env.ALLOWED_GOOGLE_EMAILS = "staff@medved.example";

let tokenResponse = { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("oauth2.googleapis.com/token"))
    return { ok: true, status: 200, json: async () => tokenResponse };
  if (u.includes("userinfo"))
    return { ok: true, status: 200, json: async () => ({ email: "staff@medved.example" }) };
  if (u.includes("revoke")) return { ok: true, status: 200, json: async () => ({}) };
  throw new Error("unexpected fetch " + u);
};

const { default: handler } = await import("../netlify/functions/auth.mjs");
const assert = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } console.log("ok -", m); };
const base = "https://earnest-hamster-73cca8.netlify.app";

// config
let r = await handler(new Request(base + "/api/auth/config"));
assert((await r.json()).enabled === true, "config enabled");

// start -> Google offline+consent, state cookie
r = await handler(new Request(base + "/api/auth/start"));
const loc = r.headers.get("location");
assert(loc.includes("access_type=offline") && loc.includes("prompt=consent"), "start asks offline+consent (refresh token)");
const state = new URL(loc).searchParams.get("state");
assert(r.headers.get("set-cookie").includes("HttpOnly"), "state cookie HttpOnly");

// callback -> long-lived encrypted HttpOnly refresh cookie
r = await handler(new Request(`${base}/api/auth/callback?code=abc&state=${state}`, {
  headers: { cookie: `medpodo_oauth_state=${state}` },
}));
const setCookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie")];
const refreshCookie = setCookies.find((c) => c.startsWith("medpodo_refresh="));
assert(refreshCookie && refreshCookie.includes("HttpOnly") && refreshCookie.includes("Secure") && refreshCookie.includes("SameSite=Lax"), "refresh cookie HttpOnly/Secure/Lax");
assert(/Max-Age=15552000/.test(refreshCookie), "refresh cookie Max-Age = 180 days");
assert(!refreshCookie.includes("rt-1"), "refresh token encrypted, not plaintext in cookie");
const cookiePair = refreshCookie.split(";")[0];

// token -> fresh access token + sliding renewal cookie
tokenResponse = { access_token: "at-2", expires_in: 3600 };
r = await handler(new Request(base + "/api/auth/token", { method: "POST", headers: { cookie: cookiePair } }));
const body = await r.json();
assert(body.access_token === "at-2", "token refresh returns access token");
assert((r.headers.getSetCookie?.() || []).some((c) => c.startsWith("medpodo_refresh=") && /Max-Age=15552000/.test(c)), "sliding renewal re-issues 180d cookie");

// no cookie -> 401 (frontend shows Connect)
r = await handler(new Request(base + "/api/auth/token", { method: "POST" }));
assert(r.status === 401, "no session -> 401");

// logout clears cookie
r = await handler(new Request(base + "/api/auth/logout", { method: "POST", headers: { cookie: cookiePair } }));
assert(r.status === 200 && (r.headers.getSetCookie?.() || []).some((c) => c.includes("Max-Age=0")), "logout clears cookie");

console.log("ALL PASS");
