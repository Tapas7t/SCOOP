# Scoop security checklist (v1 release gate)

Walk-through of the blueprint's **Section 6 (backend)** and **Section 8 (frontend)** checklists and the
**PRD section 8 additions**, item by item, as of the Phase 2 security pass (December 2026).

Status key: **Done**, **N/A** (not applicable, with the reason), **Deferred** (not done yet; when
and why). "Ops" items can only be checked in the hosting / Atlas consoles at deployment time; they
are repeated in [DEPLOYMENT_NOTES.md](DEPLOYMENT_NOTES.md).

Automated proof lives in the tests named in the Evidence column (`backend/src/...`,
`frontend/src/...`). Every one runs in CI.

## Backend (blueprint Section 6)

### Environment and configuration

| Item | Status | Evidence / reason |
| --- | --- | --- |
| All secrets in `.env`, none hardcoded | Done | `config/envSchema.ts` reads every secret from the environment; tests use their own fake values (`test/testApp.ts`). |
| `.env` and `.env.*` git-ignored | Done | Root and package `.gitignore`; only `.env.example` is committed. `backend/.env.secrets.local` is ignored too. |
| Env validated with Zod at startup; bad config crashes | Done | `config/envSchema.ts`, `envSchema.test.ts`; `npm run env:check` reports names only, never values. |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` different, ≥ 64 chars | Done | `secret(64)` for both and for `PLATFORM_JWT_SECRET`; the schema refuses equal secrets. |
| `ENCRYPTION_KEY` is 32 random bytes (64 hex), env only | Done | Regex-checked in `envSchema.ts`; now used for platform MFA secrets (`utils/secretBox.ts`). |
| MongoDB user is restricted (not root) | Deferred (Ops) | Checked in the Atlas console at deployment: a user with `readWrite` on the app database only. |
| Atlas IP allowlist | Deferred (Ops) | Set to the API host's outbound IPs at deployment; `0.0.0.0/0` must not stay on in production. |

### Authentication

| Item | Status | Evidence / reason |
| --- | --- | --- |
| Access 15 min, refresh 7 days | Done | `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` defaults; `auth.test.ts`. |
| Access token in `Authorization` header only | Done | `middleware/auth.ts`; Socket.io takes it in the handshake `auth` field, never in the URL (`realtime/socketServer.ts`). |
| Refresh token in `HttpOnly; Secure; SameSite=Strict` cookie | Done | `auth.routes.ts` `cookieOptions` (Secure in production), path limited to `/api/v1/auth`. |
| Refresh tokens hashed before storing | Done (SHA-256) | `auth/tokens.ts`. The token is 32 random bytes, so a fast hash is as strong as bcrypt here and allows the indexed lookup; bcrypt is kept for passwords. |
| Refresh rotation on every `/auth/refresh` | Done | `auth.service.ts` refresh; `auth.test.ts`. |
| Reused refresh token revokes all the user's sessions | Done | `previousTokenHashes` + reuse check in `auth.service.ts`; `auth.test.ts`. |
| `crypto.timingSafeEqual()` for token comparisons | Done | Tokens are compared by looking up their hash (no string `===` on secrets); TOTP codes use `timingSafeEqual` (`utils/totp.ts`). |
| OAuth `state` validation | N/A | v1 has no OAuth sign-in (email + password only). |
| Lockout: 5 failures → 15 min | Done | Users and platform owners (`MAX_FAILED_LOGINS`, `LOCKOUT_MS`); a wrong MFA code counts as a failure; `auth.test.ts`, `platform.test.ts`. |
| Users can view and revoke sessions | Done | `GET /auth/sessions`, `DELETE /auth/sessions/:id`; `auth.test.ts`. |

### API security

| Item | Status | Evidence / reason |
| --- | --- | --- |
| `helmet()` | Done | `app.ts` step 2 (CSP, HSTS, frameguard, noSniff…). |
| CORS with an explicit origin list | Done | `CORS_ORIGINS` parsed and validated; `credentials: true` never with `*`. |
| NoSQL injection sanitising | Done | `middleware/sanitize.ts` (Express 5 compatible version of express-mongo-sanitize; `sanitize.test.ts`) strips `$` / `.` keys. |
| Rate limits, strict on auth | Done | `/api` 100/min/IP, `/auth` and `/platform/auth` 10/min, imports 10/h/business, **export 5/h/business** (new, `leadsExport.test.ts`). |
| `express.json({ limit: '10kb' })` | Done | `app.ts` step 4. |
| Zod on every route with body/query/params | Done | `validate()` on every route; unknown fields refused where the schema is `.strict()`. |
| Ownership check on every resource (`assertOwnership`) | Done | Tenant plugin adds `tenantId` to every query; `assertTenantResource` + role checks; **cross-tenant test on every endpoint** (`test/crossTenantEndpoints.test.ts`, below). |
| Queries filtered by owner | Done | Same: `db/plugins/tenantScope.ts` refuses unscoped queries unless wrapped in `withoutTenantScope(reason)`. |
| Soft-delete filter `isDeleted: false` | Done | Leads list, detail, reports and export all filter it; purge job removes them after 30 days. |
| Public endpoints rate limited separately | Done | Invite preview / accept and password reset are under `/auth` (10/min/IP). |

### Data and privacy

| Item | Status | Evidence / reason |
| --- | --- | --- |
| bcrypt passwords, cost ≥ 10 | Done | `auth/password.ts` (cost 12). |
| Third-party tokens encrypted with AES-256-GCM | Done / N/A | v1 stores no third-party tokens. The only sealed secret is the platform owner's TOTP key (`utils/secretBox.ts`, tamper test in `utils/totp.test.ts`). |
| Invite tokens from `crypto.randomBytes(32)` | Done | `auth/tokens.ts`; stored hashed, TTL index. |
| Generic invite / login errors (no enumeration) | Done | `INVALID_CREDENTIALS`, generic forgot-password reply, invite errors as "link invalid". Known limit: emails are unique platform-wide, so inviting an email that another business uses answers "already in use" (needed for email-only login). |
| `DELETE /users/me` with confirmation text | N/A (replaced) | Members don't delete themselves: an admin deactivates them (TEAM-2), and the whole business is deleted with a typed name (`POST /settings/delete-business`, `CONFIRM_TEXT_MISMATCH`; `settings.test.ts`). |
| `GET /users/me/export` | Done (new) | Profile, preferences, sessions, notifications and action counts as a JSON download, audited; `leads/privacy.test.ts`. |
| TTL indexes on ephemeral data | Done | Invites, password resets, sessions (`expires`), import row issues (30 d), notifications (90 d). Soft-deleted leads and deleted businesses: daily purge job (TTL can't cascade to related collections). Login attempts live on the user (counter + `lockUntil`), no collection. |
| Text search index only on non-sensitive fields | N/A | No text index; search is an anchored, escaped regex on name / email / city / phone within one business. |

### Infrastructure

| Item | Status | Evidence / reason |
| --- | --- | --- |
| `GET /health`, `GET /ready` (DB check) | Done | `routes/health.ts`; outside every rate limit. |
| Health routes outside aggressive limits | Done | Mounted before the `/api` limiter. |
| No secrets or PII in logs | Done | Logger fields are ids and error names; messages of unexpected errors only in development; audit `meta` holds ids, filters and counts. Reviewed every `logger.*` call in this pass. |
| Sentry with scrubbing | Done (backend) | `instrument.ts` `beforeSend` drops request data and user fields. Frontend: see below. |
| `npm audit` clean (high/critical) | Done | CI step; 0 vulnerabilities at this commit in both packages. |
| Dependabot or Snyk | Done (new) | `.github/dependabot.yml`: weekly npm (backend, frontend) and GitHub Actions. |
| `npm ci` in CI | Done | `.github/workflows/ci.yml`. |
| `/api/v1/` prefix | Done | `routes/v1.ts`. |
| Socket.io validates the JWT before joining rooms | Done | `realtime/socketServer.ts`; rooms come from the token only; `socketServer.test.ts`. |
| HTTPS enforced | Deferred (Ops) | Terminated by the host (Render / Railway / Vercel); HSTS is sent by helmet. Check at deployment. |

## Frontend (blueprint Section 8)

| Item | Status | Evidence / reason |
| --- | --- | --- |
| Access token in memory only | Done | `lib/auth/tokenStore.ts`. Only UI preferences (sidebar, back-navigation trail) use storage; no tokens or PII. |
| Refresh token HttpOnly cookie | Done | Set by the API; never readable by JS. |
| Single-flight refresh | Done | `lib/api/refreshInterceptor.ts`; `refreshInterceptor.test.ts`. |
| Refused refresh → clear + login | Done | Same tests; the login page shows "session expired". No connection, a server error or a 429 is not a refusal: the session is kept and the page offers "Try again" (`sessionRestore.test.tsx`). |
| OAuth callback clears token from URL | N/A | No OAuth. Invite / reset tokens are read from the URL hash and cleared (`useHashToken.ts`). |
| No sensitive data in console logs | Done | No `console.log/info/debug` in app code. |
| No `dangerouslySetInnerHTML` / `innerHTML` / `document.write` | Done | None in the codebase; all user content is rendered as React text. |
| URLs from user input only `http(s)` | Done | No user-supplied URLs are rendered as links; `tel:`, `mailto:` and WhatsApp links are built from normalised phone / email. |
| CSP verified | Partly done | The API sends helmet's CSP. The SPA's own CSP must be set by the static host (headers file) at deployment: Deferred (Ops), listed in DEPLOYMENT_NOTES.md. |
| DOMPurify for rich text | N/A | No rich text or markdown is rendered. |
| CSRF: JWT in header | Done | Every state-changing call uses the bearer token; the only cookies (tenant refresh, platform session) are `SameSite=Strict`, path-limited and accepted from the app's own origins only. |
| No state change on GET | Done | All writes are POST / PATCH / DELETE. (CSV and JSON exports are GETs that only read; they are audited.) |
| `npm audit` clean, `npm ci` in CI | Done | CI. |
| No hardcoded secrets | Done | Only `VITE_API_BASE_URL` (public). |
| `VITE_*` validated with Zod | Done | Checked at build time (`vite.config.ts` fails the build without a valid `VITE_API_BASE_URL`) and again with Zod at start-up (`lib/env.ts`). |
| Forms validated with RHF + Zod | Done | All forms; server field errors mapped back to fields. |
| API errors shown as messages, not objects | Done | `toApiError()` everywhere. |
| Loading and error states | Done | Skeletons, `ErrorState` with retry. |
| Paginated lists | Done | Leads (25/page), team, imports, notifications, infinite list on My leads. |
| Uploads validated client and server side | Done | `.csv` type and size checked in the import step and again by multer + the streaming parser. |
| Passwords not kept in state | Done | Only inside the RHF form until submit. |
| `RequireAuth`, role guards, 404, return-to after login | Done | `features/auth/guards.tsx`, `NotFoundPage`, `state.from`; `guards.test.tsx`. |

## PRD section 8 additions

| Item | Status | Evidence / reason |
| --- | --- | --- |
| Tenant isolation by plugin + cross-tenant tests on every endpoint | Done (new) | `test/crossTenantEndpoints.test.ts`: every tenant-scoped route (44 cases) is called with another business's admin or agent token. Id routes answer 404/403, list and "my" routes return only the caller's data, and no id, name, email or note of the other business appears in any response. A final check reads all route files and fails if a new route has no case. |
| Platform login separate (route, secret, collection) | Done | `/platform/auth/login`, `PLATFORM_JWT_SECRET`, `platformAdmins`; `platform.test.ts` "token separation". |
| Platform owner **TOTP MFA required** | Done (new) | RFC 6238 on `node:crypto` (`utils/totp.ts`, RFC test vectors in `totp.test.ts`). Secret sealed with AES-256-GCM; one step of clock drift; a used code can't be replayed (`mfaLastStep`, claimed atomically); a wrong code counts towards lockout. `npm run platform:create-admin` shows the setup key once; `npm run platform:reset-mfa` issues a new one. Owners without a key get `MFA_SETUP_REQUIRED`. |
| Platform session survives a page reload | Done | Sign-in also sets the same 15-minute token as an `HttpOnly; Secure; SameSite=Strict` cookie limited to `/api/v1/platform/auth`. Only `POST /platform/auth/session` reads it, checks the owner's record (removed, deactivated, signed out, new authenticator key: 401) and hands the token back; nothing is renewed. `platformSession.test.ts`, `platformSessionRestore.test.tsx`. |
| Platform refresh flow | Deferred | Platform sessions still end 15 minutes after signing in, then password + code again. Acceptable for one owner doing occasional admin; add a rotating refresh token (own path and secret) if owners need longer sessions. |
| All platform actions audited | Done | Login, lockout, tenant create / suspend / activate (`recordPlatformAudit`). |
| Support access only when the tenant grants it (24 h, logged) | N/A in v1 | There is no support-access feature: platform routes cannot read any business's leads at all. Build the grant flow before adding any such access. |
| Rate limits (api 100/min, auth 10/min, imports 10/h, export 5/h) | Done | `app.ts`, `imports.routes.ts`, `leads.routes.ts` (export). |
| Import hardening (streaming, formula cells as text, caps) | Done | `imports/csvFile.ts` (csv-parse stream), row and size caps, `csvFile.test.ts`. |
| CSV export escapes `= + - @` | Done (new) | Also tab / CR; `leadsExport.test.ts` asserts each. |
| No phones / emails in logs or Sentry | Done | See Infrastructure; audit entries for exports store filters and row counts only. |
| Uploads in private storage, deleted after processing | Done | Tenant-scoped pieces in MongoDB (`imports/fileStore.ts`), never served back; deleted in the same transaction that ends the import, and by the hourly cleanup job for uploads never confirmed (24 h). |
| Reference repo reviewed before reuse | Done | Nothing was copied from `reference-app/` (git-ignored, read-only). |

### Privacy and data handling

| Item | Status | Evidence / reason |
| --- | --- | --- |
| Do-not-call flag | Done | Per lead; shown on the lead and in the call buttons. |
| Admin deletes a lead's personal data on request | Done (new) | `POST /leads/:id/erase`: removes name, phone, email, city and extra fields, clears notes and follow-up notes, keeps the history and statuses, marks do-not-call, audits it; `leads/privacy.test.ts`. |
| Retention: deleted leads, deleted businesses 30 days; import errors 30 days | Done (new) | `jobs/purgeDeleted.ts` daily (`settings.test.ts`); row issues TTL. |
| Admin exports the business's data | Done (leads) | CSV export of all (or filtered) leads. A full multi-collection business export (activities, follow-ups) is Deferred: on request, run a `mongodump --query '{"tenantId":…}'` per collection until there is demand for a self-serve button. |
| User exports own profile (`GET /users/me/export`) | Done (new) | See Data and privacy. |
| DND / telemarketing reminder in the import flow | Done | Import step copy (`features/imports/steps.tsx`). |
| Lawyer review (DPDP Act, ToS, DPA) | Deferred (business) | Before onboarding pilot businesses; not an engineering task. |

## Performance check (PRD section 9)

Targets: lead list and detail p95 < 300 ms, dashboard < 1 s. Measured with
`npm run perf:check` (backend): one business with **50,000 leads**, 20 agents, ~93,000 history
entries and ~13,000 pending follow-ups, seeded into a throwaway in-memory MongoDB (never Atlas);
40 timed requests per row through the real Express app, after 3 warm-up requests. Developer
laptop, Node 24, MongoDB 8 (mongodb-memory-server).

| Request | p50 | p95 | Target (p95) | Result |
| --- | --- | --- | --- | --- |
| Leads: first page (newest) | 148 ms | 185 ms | < 300 ms | pass |
| Leads: open, by agent | 15 ms | 20 ms | < 300 ms | pass |
| Leads: search "Patel" | 171 ms | 197 ms | < 300 ms | pass |
| Leads: search by phone | 107 ms | 145 ms | < 300 ms | pass |
| Leads: overdue flag | 12 ms | 18 ms | < 300 ms | pass |
| Leads: won, closed in 30 days | 17 ms | 22 ms | < 300 ms | pass |
| Leads: page 40, oldest first | 197 ms | 244 ms | < 300 ms | pass |
| Leads: agent, follow-ups due | 16 ms | 23 ms | < 300 ms | pass |
| Lead detail | 5 ms | 7 ms | < 300 ms | pass |
| Lead history | 8 ms | 9 ms | < 300 ms | pass |
| Dashboard: last 30 days | 77 ms | 101 ms | < 1000 ms | pass |
| Dashboard: last 90 days | 305 ms | 345 ms | < 1000 ms | pass |
| Dashboard: 180 days, all leads | 777 ms | 902 ms | < 1000 ms | pass |
| Agent page (one agent, 90 days) | 39 ms | 43 ms | < 1000 ms | pass |
| Agent stats card | 7 ms | 9 ms | < 300 ms | pass |

**What changed to get there.** The first run failed the dashboard (30 days p95 1,045 ms; 90 days
3,704 ms): the report looked up each lead's history with a per-lead `$lookup` to find Lost leads
that had been Qualified. It now runs one indexed query for those lead ids first (new index
`activities {tenantId, type, createdAt}`), the same way the Leads list's "reached Qualified"
filter already worked. No summary collection was needed.

**Limits of this measurement and follow-ups.**

- In-memory MongoDB on a laptop is not Atlas. Re-run against the production tier before the pilot.
- The PRD sizes the pilot at up to 200,000 leads per business; this run used 50,000 as asked.
  The wide-range dashboard (all 50,000 leads in range: 902 ms) grows with the number of leads in
  the range, so at 200,000 leads a 180-day range would miss 1 s. If real businesses get there,
  add a daily summary collection (counts per business, day, agent, source, status) and read
  long ranges from it. Deferred until real data shows the need.
- The list's first page includes an exact total count; above ~200,000 leads consider an
  estimated count for unfiltered views.
