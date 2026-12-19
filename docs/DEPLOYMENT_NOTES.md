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

## 4. Domains and cookies: `app.` and `api.` on one site

- Serve the SPA at `https://app.<domain>` and the API at `https://api.<domain>`.
- The refresh cookie is `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. `SameSite=Strict`
  only sends it on **same-site** requests: `app.` and `api.` under one registrable domain are the
  same site, so refresh works. Two unrelated hosts (e.g. `scoop.vercel.app` + `scoop-api.onrender.com`)
  are cross-site, the cookie would never be sent, and every user would be logged out after 15
  minutes. Use the custom domains from day one.
- Set `CLIENT_URL=https://app.<domain>` (links in emails) and
  `CORS_ORIGINS=https://app.<domain>` (API and Socket.io CORS).
- Build the SPA with `VITE_API_BASE_URL=https://api.<domain>` (checked at build time).
- HTTPS only. Helmet sends HSTS from the API; enable "always HTTPS" on the static host too.
- The static host must serve `index.html` for unknown paths (SPA routing) and set the SPA's own
  security headers: a Content-Security-Policy allowing scripts from self and `connect-src` to
  `https://api.<domain>` and `wss://api.<domain>`, plus `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin` and `frame-ancestors 'none'`.
- Hashed assets (`/assets/*`) can be cached for a year; `index.html` must not be cached.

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
| `NODE_ENV` | yes | `production` (secure cookies, SMTP required, trust proxy). |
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
