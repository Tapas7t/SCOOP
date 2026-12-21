# Deployment notes

What production needs, written down before the first deployment. Scoop v1 is a React SPA
(`frontend/`, static files) and one Express + Socket.io API (`backend/`) on MongoDB Atlas.
Security items that can only be checked at deployment are marked "Ops" in
[SECURITY_CHECKLIST.md](SECURITY_CHECKLIST.md).

## 1. Topology: one API server for now

- Run **exactly one** API instance. Three things assume a single process today:
  - **Socket.io rooms** live in that process's memory: a second instance would not see the
    events the first one emits (see section 2).
  - **Background jobs** (`jobs/scheduler.ts`: follow-up reminders and emails, response-time
    rules, daily digest, import cleanup, the 30-day purge) are started by `server.ts` in every
    process. The rules job and the digest already take per-business locks in MongoDB, so a
    second copy would be safe there, but reminders would be sent twice. Before scaling out, run
    the jobs in one dedicated worker process (or behind a leader lock).
  - **Import uploads** wait on the local disk between upload and confirm (section 5).
- `npm ci && npm run build`, then `npm start` (`node --import ./dist/instrument.js dist/server.js`).
  Sentry is initialised by `instrument.js` before Express loads.
- Health checks: liveness `GET /health`, readiness `GET /ready` (checks the database). Both are
  outside the rate limits.
- The process exits when MongoDB is unreachable at start; let the host restart it.
- `trust proxy` is set to one hop in production (Render / Railway style). Change it if there are
  more proxies in front, or rate limits will key on the proxy's IP.

## 2. Scaling to several API servers: Socket.io Redis adapter

When one instance is no longer enough:

1. Add Redis (managed: Upstash, Redis Cloud, or the host's add-on).
2. Install `@socket.io/redis-adapter` and `redis` (Version Safety Rule: check the versions and
   advisories first) and call `io.adapter(createAdapter(pub, sub))` in `realtime/socketServer.ts`.
   `emitToUser` / `emitToTenant` in `realtime/hub.ts` then reach every instance unchanged.
3. Enable sticky sessions on the load balancer, or force WebSocket-only transport on the client,
   because the HTTP long-polling fallback needs every request of a session on the same instance.
4. Move the jobs to one worker (section 1) and the upload folder to shared storage (section 5).
5. `express-rate-limit` counts per process: use a shared store (`rate-limit-redis`) so the
   100/min, 10/min, imports 10/h and exports 5/h limits hold across instances.

## 3. Email (SMTP provider)

- Production refuses to start without `SMTP_HOST` and `EMAIL_FROM` (env schema). Without SMTP
  in development, invites and reset links are written to the log instead.
- Use a transactional provider (Amazon SES, Postmark, SendGrid, Brevo, Mailgun…) with SMTP
  credentials: `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465), `SMTP_USER`, `SMTP_PASS`.
- Set up SPF, DKIM and DMARC for the sending domain (e.g. `mail.scoop.example`), or invites and
  digests will land in spam.
- Volume: invites, password resets, follow-up reminders (per due follow-up) and one digest per
  agent per working day.
- Timeouts and retries (`backend/src/services/mailer.ts`): 5 s to connect, 5 s for the greeting,
  15 s of silence mid-session. A send is retried (up to 3 attempts, within 8 s) only when the
  server provably did not take the message: a 4xx reply, DNS failure, a refused or unreachable
  host, or a connect or greeting timeout. A mid-session drop or idle timeout is not retried (the
  message may have been accepted; no duplicates). An unreachable server costs a request about
  11 s at most. Failures are logged as "Email not delivered" with codes only (no address, link or
  server reply); an invite then answers `inviteEmailSent: false` and the admin can resend.

## 3a. Passwords (Argon2id)

- New and changed passwords are hashed with Argon2id (19 MiB, 2 passes, 1 lane: OWASP's
  recommendation) by the `argon2` package, which ships prebuilt binaries for Linux x64/arm64
  (glibc and musl), macOS and Windows: no compiler is needed on Render. If `npm ci` ever has to
  build it from source, the host needs `python3`, `make` and a C++ compiler.
- Hashing runs on libuv's thread pool (4 at once by default), so password work peaks at about
  76 MiB of memory. Keep that in mind on a 512 MB instance.
- Older bcrypt hashes keep working and are replaced with Argon2id at the user's next successful
  sign-in. No one has to reset their password, and no migration script is needed.
- Raising the Argon2id parameters later is safe: weaker hashes are upgraded on sign-in, and a hash
  that is already stronger is never lowered.

## 4. Domains and cookies: `app.` and `api.` on one site (Vercel + Render)

- Serve the SPA at `https://app.<domain>` and the API at `https://api.<domain>`.
- The refresh cookie is `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. `SameSite=Strict`
  only sends it on **same-site** requests: `app.` and `api.` under one registrable domain are the
  same site, so refresh works. Two unrelated hosts (e.g. `scoop.vercel.app` + `scoop-api.onrender.com`)
  are cross-site, the cookie would never be sent, and every user would be logged out after 15
  minutes. Use the custom domains from day one.
- Set `CLIENT_URL=https://app.<domain>` (links in emails) and
  `CORS_ORIGINS=https://app.<domain>` (API and Socket.io CORS).
- Build the SPA with `VITE_API_BASE_URL=https://api.<domain>` (checked at build time).
- HTTPS only. Helmet sends HSTS from the API; the web app's headers come from `frontend/vercel.json` (below).

### 4.1 Vercel (web app) + Render (API): use custom domains

**The default domains do not work with sign-in.** `vercel.app` and `onrender.com` are on the Public
Suffix List, so every project subdomain is a site of its own: `scoop.vercel.app` calling
`scoop-api.onrender.com` is **cross-site**. The refresh cookie is `SameSite=Strict`, so the browser
never sends it there, and every user is signed out when the 15-minute access token expires (and
`CORS_ORIGINS` / the CSP would have to name those hosts too). Even two `vercel.app` subdomains are
cross-site.

**Do not "fix" this by relaxing the cookie** (`SameSite=None`): that opens the refresh route to
cross-site requests and depends on third-party cookies, which browsers increasingly block. The
fix is the domain strategy:

| Where | Setting |
| --- | --- |
| Vercel project | Root Directory `frontend`. Custom domain `app.<domain>`. Environment variable `VITE_API_BASE_URL=https://api.<domain>` (Production). It is baked into the bundle **and the CSP** at build time: redeploy after changing it. |
| Render web service | Custom domain `api.<domain>`. `NODE_ENV=production`, `CLIENT_URL=https://app.<domain>`, `CORS_ORIGINS=https://app.<domain>`, `TRUST_PROXY` per section 8 (verify the recorded client IP). |
| DNS | `app` → Vercel, `api` → Render, both under the same registrable `<domain>`. |

Vercel preview deployments (`*.vercel.app`):

- They build too, so set `VITE_API_BASE_URL` for the **Preview** environment as well, or every
  preview build fails. A Vercel build (production or preview) refuses an `http://` or local API URL.
- They can show pages but cannot sign in: the cookie is cross-site there, and the API's CORS (and
  the refresh-route Origin check) only accept `CORS_ORIGINS`. Do not add `*.vercel.app` origins to
  `CORS_ORIGINS` to make them work.
- The CSP blocks Vercel's preview toolbar and comments script (`vercel.live`). Expect a console
  error there, or turn the toolbar off for the project; do not widen the policy for it.
- For a staging pair that can sign in, use `app-staging.<domain>` + `api-staging.<domain>` with
  their own build variable and the API's `CLIENT_URL` / `CORS_ORIGINS`.

### 4.2 Web app security headers (`frontend/vercel.json` + build)

- **Content-Security-Policy, two parts, both enforced by the browser:**
  - a `<meta>` CSP that the build writes into `index.html` (`frontend/csp/csp.ts`):
    `default-src 'self'`, scripts / styles / fonts from `'self'` only, images from `'self'`,
    `data:` and `https://images.unsplash.com`, `connect-src 'self'` plus exactly the API origin from
    `VITE_API_BASE_URL` and its `wss://` twin, and `object-src` / `frame-src` / `worker-src 'none'`.
    No `unsafe-inline`, no `unsafe-eval`, no wildcards. (The API origin is only known at build
    time, and `vercel.json` can't read variables, hence the meta tag.)
  - a header CSP from `vercel.json` for what a meta tag can't carry: `frame-ancestors 'none'`, plus
    `base-uri`, `object-src`, `form-action` and `upgrade-insecure-requests`.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `Strict-Transport-Security: max-age=63072000; includeSubDomains`, and a `Permissions-Policy`
  that turns off camera, microphone, geolocation, payment and USB.
- **HSTS scope:** sent from `app.<domain>`, `includeSubDomains` covers only hosts *under*
  `app.` (e.g. `x.app.<domain>`), not `api.` or other siblings; the API sends its own (helmet).
  Browsers remember it for 2 years, so HTTPS on `app.` must never be switched off. There is no
  `preload` and nothing is set on the apex domain: putting HSTS with `includeSubDomains` or
  `preload` on `<domain>` itself would force HTTPS on every subdomain of the company and is a
  separate decision. Vercel may add its own HSTS header; the check below makes sure one value
  arrives.
- **HTTPS redirect:** Vercel always redirects `http://` to `https://` on its domains (not
  configurable); Render does the same for the API. Verify it below rather than assume it.
- SPA routing: every path except `/assets/*` is served `index.html`; a missing asset answers 404
  instead of the app. Hashed `/assets/*` files are cached for a year (`immutable`); `index.html`
  keeps Vercel's default (revalidate on every load).
- A new third-party resource (an image host, an analytics script, Sentry for the browser) must be
  added to `frontend/csp/csp.ts` by exact origin, or the browser blocks it.

### 4.3 Verify the deployed headers (after each first deploy, and after changing them)

From PowerShell use `curl.exe` (plain `curl` is an alias for `Invoke-WebRequest` there):

```powershell
curl.exe -sI https://app.<domain>/
curl.exe -sI https://app.<domain>/leads
curl.exe -sI http://app.<domain>/
curl.exe -sI https://app.<domain>/assets/does-not-exist.js
curl.exe -s https://app.<domain>/ | Select-String -Pattern 'Content-Security-Policy'
curl.exe -sI https://api.<domain>/health
```

Expect:

1. `/` and `/leads`: `200`, with `content-security-policy` (`frame-ancestors 'none'`…),
   `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy`,
   `strict-transport-security` (exactly one, `max-age=63072000; includeSubDomains`) and
   `permissions-policy`.
2. `http://…`: a `308` redirect to `https://…`.
3. The missing asset: `404` (not the app's HTML).
4. The page source: the `<meta http-equiv="Content-Security-Policy">` tag, whose `connect-src`
   names exactly `https://api.<domain>` and `wss://api.<domain>`.
5. The API: `strict-transport-security` from helmet.
6. Cookie: sign in on `https://app.<domain>`, then DevTools → Application → Cookies →
   `https://api.<domain>` shows `scoop_rt` with HttpOnly, Secure, SameSite Strict, path
   `/api/v1/auth` and **no Domain** (host-only on `api.`). Reload after 15 minutes: you stay signed
   in (the refresh call carried the cookie).
7. In the browser, signed in: open the dashboard, a lead (live updates connect) and a CSV export
   with DevTools open; the console shows no "Content Security Policy" errors.

## 5. Files

- Import uploads go to `IMPORT_UPLOAD_DIR` (default: the OS temp folder) and are deleted after
  confirm or cancel, and hourly for abandoned uploads. On hosts with an ephemeral disk this is
  fine for one instance. For several instances, or to survive restarts mid-import, move uploads
  to private object storage (S3, R2, GCS); `STORAGE_*` variables are reserved for that.

## 6. MongoDB Atlas

- **Backups**: daily snapshots with at least 7-day retention (PRD section 9). Test a restore into
  a scratch cluster once before the pilot and write down how long it took.
- Tier: a dedicated tier (M10+) for the pilot. Shared tiers have tight connection and
  operation limits, and no point-in-time restore.
- **Database user**: `readWrite` on the Scoop database only, never an Atlas admin.
- **Replica set required (transactions)**: a lead's change and its history entry, an
  assignment and its follow-ups, and each 500-row import batch are written in one MongoDB
  transaction, and round-robin runs for a business take turns through one. Transactions need a
  replica set or sharded cluster; every Atlas tier is one. With `NODE_ENV=production` the API
  refuses to start on a standalone `mongod`. For a local standalone server (development only)
  it warns and writes without transactions; to get them locally, start `mongod --replSet rs0`
  and run `rs.initiate()` once. Tests use a one-node in-memory replica set.
- **Duplicate-lead indexes**: `live_phone_unique` and `live_email_unique` (one live lead per
  phone number, and per email, in each business; deleted and erased leads and blank values
  don't count). MongoDB can't build them while duplicates exist, and with
  `NODE_ENV=production` the API refuses to start without them (elsewhere it logs an error and
  runs on the app's own check). So before deploying this version:
  1. `npm run db:migrate-lead-indexes -- --check`: read-only (Mongoose's automatic index
     builds and collection creation are switched off for the script); counts shared numbers /
     emails and affected businesses (never prints them) and lists missing indexes.
  2. If it finds duplicates, merge or delete those leads, then check again.
  3. `npm run db:migrate-lead-indexes`: checks once more, builds the indexes and confirms they
     exist. Safe to re-run, also after a failed or interrupted run.
  4. Verify: `npm run db:migrate-lead-indexes -- --check` again should print
     `Missing indexes: none.`
- **Agent attribution fields** (`firstContactBy` / `firstContactOwner`, `closedBy` /
  `closedOwner`) are set from this version on and are not backfilled. Reports credit leads
  first contacted or closed earlier to their current owner, as before.
- **Network access**: allow only the API host's outbound IPs; remove `0.0.0.0/0`.
- Indexes are created by Mongoose on start (`autoIndex`). For large collections, create new
  indexes from the Atlas UI first (rolling build), then deploy.
- Re-run `npm run perf:check` (it uses an in-memory database) and compare with a run against a
  staging cluster of the production tier.
- One-off scripts after deploying this version:
  - `npm run db:backfill-closed-at`: sets `closedAt` on old Won / Lost leads (safe to re-run).
  - `npm run platform:reset-mfa -- --email <owner>`: gives each existing platform owner an
    authenticator key; owners without one can no longer sign in (`MFA_SETUP_REQUIRED`).

## 7. Monitoring

- `SENTRY_DSN` for the API (PII is scrubbed in `instrument.ts`). Frontend Sentry is not wired yet
  (deferred): add `@sentry/react` with the same scrubbing when a DSN exists.
- Logs are JSON (Winston) with request id and tenant id; ship them to the host's log store.
  `LOG_LEVEL=info` in production.
- Alert on: `/ready` failing, 5xx rate, "Job failed" log lines, and Atlas disk / connections.

## 8. Environment variables in production

Backend (`backend/.env` on the server, or the host's secret store; never committed). Values are
validated at start-up by `src/config/envSchema.ts`; `npm run env:check` reports problems by name
without printing values.

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` (secure cookies, SMTP required, trust proxy, https-only `CLIENT_URL` / `CORS_ORIGINS`). Start-up refuses a public `https://` `CLIENT_URL` without it. |
| `TRUST_PROXY` | no | Reverse proxies in front of Node, as a hop count 0-5 (default 1 in production). Count every proxy that appends to `X-Forwarded-For` (host load balancer, plus a CDN if any). Start-up logs the value used; confirm on the host that the recorded session IP is a real client address. |
| `PORT` | host | Usually injected by the host. |
| `LOG_LEVEL` | no | `info`. |
| `MONGODB_URI` | yes | Atlas SRV string for the restricted user. |
| `DNS_SERVERS` | no | Only if the host's resolver can't do SRV lookups. |
| `CLIENT_URL` | yes | `https://app.<domain>`. |
| `CORS_ORIGINS` | yes | `https://app.<domain>` (comma-separated if more). |
| `JWT_ACCESS_SECRET` | yes | 64+ random characters; different from the other secrets. |
| `JWT_REFRESH_SECRET` | yes | 64+ random characters (reserved; refresh tokens are opaque). |
| `PLATFORM_JWT_SECRET` | yes | 64+ random characters; separate from tenant secrets. |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` | no | Defaults 15m / 7d. |
| `ENCRYPTION_KEY` | yes | 32 random bytes as 64 hex characters. Seals platform MFA keys: **keep it stable**; changing it locks owners out until `platform:reset-mfa`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | yes (host, from) | Section 3. |
| `SENTRY_DSN` | recommended | Section 7. |
| `IMPORT_MAX_ROWS`, `IMPORT_MAX_MB`, `IMPORT_UPLOAD_DIR` | no | Defaults 50,000 rows, 10 MB, the OS temp folder. |
| `DEFAULT_PHONE_COUNTRY` | no | Default for new businesses; each business can change it in Settings. |
| `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | later | Reserved for object storage (section 5). |
| `GOOGLE_*`, `VAPID_*` | no | Reserved for later features (Google sign-in, push); unused in v1. |

Generate secrets on the server, for example
`node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` (32 bytes for
`ENCRYPTION_KEY`), and store them only in the host's secret store.

Frontend (build-time, public: never put secrets here):

| Variable | Required | Notes |
| --- | --- | --- |
| `VITE_API_BASE_URL` | yes | `https://api.<domain>`; the build fails without a valid http(s) URL. |
