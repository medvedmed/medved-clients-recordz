# MedPodo iPad logout fix — diagnosis & setup

## Diagnosis (from the shipped bundle + live site, 2026-12-13)

- Frontend already tries server auth first: `GET /api/auth/config`
  (live site returns `{"enabled":true}`), `POST /api/auth/token` silent
  refresh on load + every 15s check + on Drive 401, `/api/auth/start`,
  `/api/auth/logout`. Access token (~1h) is kept in `sessionStorage`
  (`medpodo-session`) — correct, it is meant to be short-lived.
- **But this repo contains no auth function at all** (`netlify.toml` only
  published static files with an SPA fallback). Whatever serves
  `/api/auth/*` in production is not in version control, and its
  session/refresh lifetime is evidently only a few days.
- Fallback when server auth is off is GIS `initTokenClient`
  (`prompt: select_account`): a 1-hour access token, **no refresh token**,
  in `sessionStorage`. iPad Safari clears sessionStorage on tab close and
  ITP caps script-writable storage — staff must sign in again.
- Classic "logs out after a few days" cause even with a refresh token:
  **Google OAuth consent screen still in "Testing" publishing status →
  refresh tokens expire after 7 days.** Also possible: short cookie
  Max-Age, or a session (non-persistent) cookie.

## Fix in this folder

`netlify/functions/auth.mjs` implements the exact API the frontend already
calls, with:

- Authorization-code flow, `access_type=offline` + `prompt=consent`
  (guarantees a refresh token).
- Refresh token **AES-GCM encrypted** in an `HttpOnly; Secure;
  SameSite=Lax` cookie, `Max-Age` 180 days (env `SESSION_DAYS`).
- **Sliding renewal**: every `POST /api/auth/token` re-issues the cookie,
  so an iPad used at least once per 180 days never logs out.
- State-cookie CSRF check, optional staff email allowlist, logout revokes
  the refresh token at Google and clears the cookie.
- `netlify.toml`: functions dir + `/api/auth/*` redirect before SPA fallback.

No frontend/design/function changes. Tests: `node tests/auth.test.mjs`
(mocked Google, all pass).

## What Mohamed must approve / configure before deploy

1. **Google Cloud Console** (project of the existing OAuth client):
   - APIs & Services → OAuth consent screen → **Publish app**
     (Testing → In production). Without this, refresh tokens die in
     7 days no matter what the code does. Drive scope is sensitive;
     Google may ask verification — internal/staff-only use with the
     allowlist usually still works, but unverified apps show a warning
     screen once at consent.
   - Credentials → the Web OAuth client → Authorized redirect URIs add:
     `https://earnest-hamster-73cca8.netlify.app/api/auth/callback`
     (plus the custom domain / deploy-preview origin if used).
2. **Netlify** site → Environment variables:
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (from that OAuth client)
   - `SESSION_SECRET` — long random string ≥32 chars
   - `ALLOWED_GOOGLE_EMAILS` — comma-separated staff Google emails
     (recommended; otherwise any Google account that consents gets in,
     limited only by Drive sharing)
   - optional `SESSION_DAYS` (default 180)
3. Approve push/deploy. After deploy, each work iPad signs in **once**
   more (new cookie), then stays signed in.
4. Verify production `/api/auth/config` still returns `{"enabled":true}`
   and a test iPad survives >7 days / tab close / restart.

## Local preview

Static UI only (auth needs Netlify + env):
`cd medved-clients-recordz-fix && python3 -m http.server 8000`
→ http://localhost:8000 (Connect will fall back to GIS popup locally).
Full auth preview needs `netlify dev` with the env vars above and
`http://localhost:8888/api/auth/callback` added as a redirect URI.
