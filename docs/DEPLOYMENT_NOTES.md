# Deployment notes

What production needs, written down before the first deployment. Scoop v1 is a React SPA
(`frontend/`, static files) and one Express + Socket.io API (`backend/`) on MongoDB Atlas.
Security items that can only be checked at deployment are marked "Ops" in
[SECURITY_CHECKLIST.md](SECURITY_CHECKLIST.md).

## 1. Topology: one API server for now

- Run **exactly one** API instance. Two things assume a single process today:
  - **Socket.io rooms** live in that process's memory: a second instance would not see the
    events the first one emits (see section 2).
  - **Background jobs** (`jobs/scheduler.ts`: follow-up reminders and emails, response-time
    rules, daily digest, import cleanup, the 30-day purge) are started by `server.ts` in every
    process. The rules job and the digest already take per-business locks in MongoDB, so a
    second copy would be safe there, but reminders would be sent twice. Before scaling out, run
    the jobs in one dedicated worker process (or behind a leader lock).
  Imports are not one of them: files and queue are in MongoDB, and an import is claimed by one
  instance at a time (section 5).
- `npm ci && npm run build`, then `npm start` (`node --import ./dist/instrument.js dist/server.js`).
  Sentry is initialised by `instrument.js` before Express loads.
- Health checks: liveness `GET /health`, readiness `GET /ready` (checks the database). Both are
  outside the rate limits.
- The process exits when MongoDB is unreachable at start; let the host restart it.
- `trust proxy` defaults to one hop in production. Vercel in front of Render needs
  `TRUST_PROXY=4` (measured, section 9.4); with a wrong count, rate limits and audit entries use a
  proxy's IP.

## 2. Scaling to several API servers: Socket.io Redis adapter

When one instance is no longer enough:

1. Add Redis (managed: Upstash, Redis Cloud, or the host's add-on).
2. Install `@socket.io/redis-adapter` and `redis` (Version Safety Rule: check the versions and
   advisories first) and call `io.adapter(createAdapter(pub, sub))` in `realtime/socketServer.ts`.
   `emitToUser` / `emitToTenant` in `realtime/hub.ts` then reach every instance unchanged.
3. Enable sticky sessions on the load balancer, or force WebSocket-only transport on the client,
   because the HTTP long-polling fallback needs every request of a session on the same instance.
4. Move the jobs to one worker (section 1).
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

This section is the custom-domain deployment. The zero-cost deployment (section 9) reaches the
API through the web app's own `https://<app>.vercel.app` origin instead; its settings are in
section 9.1, and where they differ from this section, section 9.1 applies to that deployment.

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

**The default domains do not work with sign-in when the browser calls the API host directly.**
`vercel.app` and `onrender.com` are on the Public Suffix List, so every project subdomain is a
site of its own: `scoop.vercel.app` calling `scoop-api.onrender.com` is **cross-site**. The refresh cookie is `SameSite=Strict`, so the browser
never sends it there, and every user is signed out when the 15-minute access token expires (and
`CORS_ORIGINS` / the CSP would have to name those hosts too). Even two `vercel.app` subdomains are
cross-site. (The zero-cost deployment avoids this differently: the browser calls `/api` on the
web app's own origin and Vercel forwards it to Render, so the cookie is first-party. Section 9.1.)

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
  the refresh-route Origin check) only accept `CORS_ORIGINS`. Do not add preview origins (or any
  `*.vercel.app` wildcard) to `CORS_ORIGINS` to make them work. The one exception is the
  zero-cost deployment's single production origin, `https://<app>.vercel.app`, listed exactly
  (section 9.1).
- In the zero-cost deployment, set the Vercel `ORIGIN_LOCK_SECRET` for the Production environment
  only, so preview deployments never reach the production API (section 9.2).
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

- **Import files are kept in MongoDB** (collection `importfilechunks`, gzipped pieces) from
  upload until the import ends, so they survive restarts and free hosts that lose their disk.
  `IMPORT_UPLOAD_DIR` (default: the OS temp folder) only holds a file while the upload request
  reads it. No object storage is needed; the `STORAGE_*` variables stay unused.
- **Space**: a 50,000-row file takes roughly 0.5 to 3 MB. A business can have at most 3 uploads
  waiting for confirmation (a 4th retires the oldest), and unconfirmed ones go after 24 hours.
  The rows left out of an import stay 30 days for the error report.
- **The import queue** is the `imports` collection (`modules/imports/importWorker.ts`). A worker
  claims an import with a 2-minute lease, renewed by every saved batch of 500 rows. On SIGTERM it
  finishes the batch and hands the import back; after a crash the lease runs out. Either way the
  next instance continues after the last saved batch: at start-up, or within a minute by the
  `import-queue` job. A batch and its progress are one transaction, so no lead is created twice.
  Five runs in a row without a saved batch end the import as failed; its leads stay.
- A free host that is asleep doesn't process anything: an import continues when it wakes up.
- **First deploy of this version**: imports still running on the old version can't be continued
  (their file was on its disk). They are marked failed after 10 minutes without progress, and
  uploads waiting from before must be uploaded again.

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
    It also signs that owner out everywhere.
  - `npm run platform:set-status -- --email <owner> --status deactivated` (or `active`): a
    deactivated owner loses access with their next request and can't sign in. The last active
    owner can't be deactivated.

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
| `CLIENT_URL` | yes | `https://app.<domain>`. Zero-cost deployment: `https://<app>.vercel.app` (section 9.1). |
| `CORS_ORIGINS` | yes | `https://app.<domain>` (comma-separated if more). Zero-cost deployment: exactly `https://<app>.vercel.app` (section 9.1). |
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
| `ORIGIN_LOCK` | no | `on` (default) or `off`. Section 9. Leave `on` unless the API has its own domain and no proxy. |
| `ORIGIN_LOCK_SECRET` | yes in production while `ORIGIN_LOCK=on` | 32+ random characters (64 hex recommended). The same value is set as the Vercel project's `ORIGIN_LOCK_SECRET`. Never a `VITE_` variable. |
| `ORIGIN_LOCK_SECRET_PREVIOUS` | no | Only during a rotation (section 9.3); must differ from the current secret. |
| `ORIGIN_LOCK_HOP_DIAGNOSTIC`, `ORIGIN_LOCK_TESTER_IP_SHA256` | staging only | Hop measurement for `TRUST_PROXY` (section 9.4). Off afterwards. |
| `BREVO_API_KEY` | instead of SMTP | Brevo HTTPS email API (section 9.5). Not together with `SMTP_HOST`. |
| `DEMO_TENANT_IDS` | demo only | Comma-separated ids printed by `npm run db:seed-demo` (section 9.6). Turns on the nightly demo reset. |

Generate secrets on the server, for example
`node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` (32 bytes for
`ENCRYPTION_KEY`), and store them only in the host's secret store.

Frontend (build-time, public: never put secrets here):

| Variable | Required | Notes |
| --- | --- | --- |
| `VITE_API_BASE_URL` | yes | `https://api.<domain>`; the build fails without a valid http(s) URL. |
| `VITE_REALTIME_URL` | zero-cost deployment only | The API host itself (`https://<service>.onrender.com`): live updates and the cold-start check go there directly. Setting it turns on the "Starting the demo server" gate. A Vercel build checks it matches the `/api/(.*)` route's `dest` in `vercel.json`. |

Vercel project variable (server-side, not exposed to the browser): `ORIGIN_LOCK_SECRET`, the same
value as on the API. It is used only by the `/api` route's header transform in `vercel.json`.

## 9. Zero-cost deployment (Vercel Hobby + Render free + Atlas M0)

The plan and its reasoning are in `docs/PHASE_3_ZERO_COST_DEPLOYMENT_PLAN.md`. This section is the
operating procedure. Nothing here is verified on real infrastructure until the acceptance results
are recorded below.

### 9.1 Topology

- The browser talks to one origin, `https://<app>.vercel.app` (the project's production domain;
  never a preview URL). `vercel.json` serves the SPA and proxies `/api/*` to the Render API, so
  the refresh cookie stays first-party and `SameSite=Strict` is unchanged.
- Socket.io and `GET /ready` go straight to Render (`VITE_REALTIME_URL`); both are exempt from the
  origin lock or outside Express, and carry no cookie.

The one app origin, `https://<app>.vercel.app`, is used everywhere an origin is configured:

| Setting | Value | What uses it |
| --- | --- | --- |
| `CLIENT_URL` (Render) | `https://<app>.vercel.app` | Links in emails: invites, password resets, signup verification, follow-up reminders and the digest. |
| `CORS_ORIGINS` (Render) | `https://<app>.vercel.app`, exactly: no wildcard, no preview URLs | API CORS; the Origin check on refresh and logout (the browser sends the app origin, and Vercel must pass it through unchanged: section 9.8); Socket.io CORS (the browser connects to Render from the app origin); the cold-start `GET /ready` check. |
| `VITE_API_BASE_URL` (Vercel build) | `https://<app>.vercel.app` | The build checks and the CSP. REST calls themselves go to the address the page was opened at, through the `/api` proxy there. |
| `VITE_REALTIME_URL` (Vercel build) | `https://<service>.onrender.com` | Socket.io and the cold-start check; must match the `/api/(.*)` route's `dest`. |

If the project has a second production address, each one must be in `CORS_ORIGINS`: the login
cookies belong to the address the app was opened at, and refresh refuses other origins. (Until
December 2026 the app always called `VITE_API_BASE_URL`, so at a second address the calls were
cross-site, the browser dropped the cookies, and reloading the page signed the user out.)

If the production origin changes (a custom domain later), change all four together and
redeploy both. Preview deployments keep their own URLs and cannot sign in; that is expected.
- Before deploying, replace `https://replace-with-render-service.invalid` in the `/api/(.*)`
  route of `frontend/vercel.json` with the real Render URL. A Vercel build refuses the
  placeholder or any host other than `VITE_REALTIME_URL`.

### 9.2 Origin lock

Every API request except exact `GET`/`HEAD` `/health` and `/ready` must carry `x-origin-lock`
equal to `ORIGIN_LOCK_SECRET` (or the previous secret during a rotation); otherwise 403, before
CORS and rate limits. Vercel sets the header from its own variable (`transforms`, op `set`).
Rejections log the method, whether the header was present, why it was refused (`missing`,
`unresolved-reference` = Vercel sent the literal `$ORIGIN_LOCK_SECRET`, `too-short`, `mismatch`)
and the supplied length, never its value. API responses
are `Cache-Control: no-store`.

If the Vercel variable is missing, the transform sends the literal text `$ORIGIN_LOCK_SECRET`,
which the API refuses (values starting with `$` are never accepted): the app fails closed.

Set the Vercel `ORIGIN_LOCK_SECRET` for the **Production** environment only. Preview deployments
then send the literal text and are refused, so a preview build of any branch can never call the
production API.

### 9.3 Rotating the origin-lock secret

1. On Render: set `ORIGIN_LOCK_SECRET_PREVIOUS` to the current value and `ORIGIN_LOCK_SECRET` to
   a new one; deploy.
2. On Vercel: set `ORIGIN_LOCK_SECRET` to the new value; redeploy.
3. On Render: remove `ORIGIN_LOCK_SECRET_PREVIOUS`; deploy.

### 9.4 Measuring proxy hops before setting `TRUST_PROXY` (staging only)

Do not change `TRUST_PROXY` without this measurement.

**Measured on 2026-12-23: `TRUST_PROXY=4`** for browser → Vercel → Render. All 25 requests (two
batches five minutes apart, and five with a forged `X-Forwarded-For`) had
`forwardedForEntries: 4` and `clientHopFromRight: 4`. This relies on Vercel overwriting a
client-sent `X-Forwarded-For` and on the origin lock refusing requests that skip Vercel. Measure
again if the route changes (a custom API domain, another CDN or host).

1. Compute the SHA-256 of your own public IP (lower-case hex) on your machine. Set it as
   `ORIGIN_LOCK_TESTER_IP_SHA256` and `ORIGIN_LOCK_HOP_DIAGNOSTIC=true` on the staging API.
2. Send at least 10 requests through the Vercel URL, across several minutes and two networks if
   possible.
3. Read the log lines "Proxy hop diagnostic": `forwardedForEntries` and `clientHopFromRight`.
   No IP is logged.
4. If `clientHopFromRight` is the same in every line, set `TRUST_PROXY` to it. If it varies or is
   missing, stop: keep the current value and use the plan's C2-B alternative (a client-IP header
   set by Vercel). Record the results below.
5. Turn the diagnostic off and remove the hash.

### 9.5 Email over the Brevo API

`BREVO_API_KEY` sends through `POST https://api.brevo.com/v3/smtp/email` (Render's free plan
blocks SMTP ports). `EMAIL_FROM` must be a sender verified in Brevo.

- Retried: 429, 502, 503 and connection failures before the request was sent. Not retried: a
  timeout after sending, 500, 504 and other errors, because the email may already have gone.
- Logs never contain recipients, tokens, links or Brevo's raw response body.
- A refused email logs `Email not delivered` with Brevo's own `providerCode` and a cleaned
  `providerMessage`. Read the message, not just the status: a restricted key and an account Brevo
  hasn't activated yet can both be 403 `permission_denied`.
- Addresses ending in `.invalid` (the demo accounts) are never sent to, in any environment.
- **A 201 from Brevo means accepted, not delivered.** Before saying email works, send a real
  signup verification, an invite and a password reset to an inbox you control and check they
  arrive (and not in spam).

### 9.6 Demo businesses

- `npm run db:seed-demo -- --yes` creates or refreshes three demo businesses (`scoop-demo-1..3`)
  with users at `@demo.invalid`, generates new passwords for the published admin and agent of
  each, and prints them once with `DEMO_TENANT_IDS`. It refuses to touch a business with those
  slugs that isn't marked demo, or demo addresses used elsewhere. `npm run db:seed` still refuses
  production.
- Run it only against the intended database, by someone who will store the printed passwords.
- Demo users can't invite or add members, change names/emails/phones/roles, deactivate members,
  change their own profile or password, or delete the business; emails to them are suppressed.
  Each demo business holds at most 2,000 leads and imports at most 500 rows per file.
- Reset: with `DEMO_TENANT_IDS` set, the API resets due demo businesses when it starts and at
  03:55 UTC while awake, at most once per 20 hours (atomic claim, safe with several instances).
  A reset revokes every demo session, deletes demo leads and activity, reseeds sample leads and
  restores settings. Published passwords and the audit log are kept. Each id is checked first:
  it must be marked demo, active, one of the demo slugs, and have only `@demo.invalid` users;
  otherwise it is refused and nothing is changed.
- Manual: `npm run db:reset-demo -- --dry-run` shows what would happen and changes nothing.
  Resetting needs `--yes` (`npm run db:reset-demo -- --yes`); add `--force` to ignore the 20-hour
  spacing. Without `--yes` the command only explains this and exits before reading `.env`.

### 9.7 Missed reminders while the API sleeps (C10)

Render's free plan sleeps after 15 minutes idle and nothing is set up to keep it awake. When it
wakes, the scheduler runs each job once (in-app reminders, reminder emails, SLA alerts, digest).

- Reminder emails cover follow-ups due in the last 2 hours; older ones are skipped (the in-app
  overdue list still shows them). Late ones say "Overdue" and when they were due.
- Each reminder is claimed atomically before sending, and the claim re-checks it is still open
  and in the window, so overlapping runs or instances never send twice and a rescheduled or
  closed follow-up is not emailed.
- Limitation: while nobody uses the app, nothing is sent. A follow-up that falls due and is more
  than 2 hours old by the next visit gets no email.

### 9.8 Acceptance results (fill in on staging; nothing here is verified yet)

| Check | Result |
| --- | --- |
| Login, refresh, rotation and logout through the Vercel proxy (Set-Cookie and Cookie forwarded, cookie flags kept) | not run |
| `Origin` reaches the API unchanged; a foreign `Origin` gets 403 | not run |
| Query strings reach the API unchanged (e.g. `GET /api/v1/leads?status=new&page=2&search=a%20b` returns the filtered page 2; repeated and encoded parameters survive) | not run |
| A client-sent `x-origin-lock` is replaced by Vercel's value (or the request is refused) | not run |
| Direct request to Render without the header gets 403 | not run |
| `/api` responses not cached by Vercel (two users, `x-vercel-cache` absent or MISS) | not run |
| Security headers present on app pages and assets | not run |
| `routes` accepted by Vercel alongside the other settings | not run |
| Proxy hops stable (section 9.4) | passed 2026-12-23: 4 in 25 of 25 requests |
| Cold start: notice shown, single refresh after `/ready`, no forced sign-out | not run |
| Brevo: verification, invite and reset arrive in a real inbox | not run |
