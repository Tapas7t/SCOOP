# Scoop — Product Requirements Document

Dec 4, 2026 · @Tapas

## 1. Overview

Scoop is a multi-tenant lead management web app: a business imports its leads, Scoop shares them out among salespeople, and every lead is tracked until it is Won or Lost. v1 is free for all businesses; pricing is deferred but the system records usage from day one so it can be added later.

**Problem.** Businesses collect leads from ads, website forms, events and bought lists, usually as a spreadsheet. Passed around by hand, leads get forgotten or called twice, nobody knows who is working what, and nobody can say which leads became sales.

**Product vision.** One shared, secure place per business where every lead has an owner, a status and a next step, and where a lead that is being ignored gets noticed automatically.

**Built on the reference repo.** The cloned app covers upload and split-among-agents with a read-only agent list. Scoop keeps that idea, rebuilds it to the Full-Stack Project Blueprint v2.2 (MERN + TypeScript), fixes its bugs and security holes, and adds statuses, notes, history, follow-ups, reassignment, response-time rules and reporting.

### Goals (v1)

- Any business can be set up and running with its team in under 30 minutes.
- Every lead is assigned to an agent within 1 minute of import.
- No lead sits untouched past its response-time rule without the admin being told.
- Admins see conversion by agent, by source and by lost reason without exporting to a spreadsheet.
- Each business's data is fully isolated from every other business.

### Non-goals (v1)

- Pricing, billing, plans or seat limits (usage is counted, not charged).
- Manager role (Admin and Agent only).
- Built-in calling, call recording or SMS gateway (Scoop opens the phone dialler or WhatsApp).
- Inbound integrations (website form webhook, Facebook / Google lead ads), custom fields, native mobile apps.
- Email marketing, quotes, invoices or a full CRM pipeline.

### Success metrics

| Metric | Target for pilot businesses |
| --- | --- |
| Median time from assignment to first contact | Under 2 hours |
| Leads with no activity for 7+ days | Under 5% of open leads |
| Leads closed with a Won / Lost outcome and reason | Over 90% of closed leads |
| Weekly active agents / total agents | Over 80% |
| Import success rate (valid rows saved / valid rows uploaded) | 100% |
| Cross-tenant data access incidents | 0 |

## 2. Users and roles

Scoop has two roles inside a business, Admin and Agent, plus a platform owner account outside every business. A user belongs to exactly one business (tenant) in v1.

| Role | Scope | What they do |
| --- | --- | --- |
| Platform owner | All tenants, metadata only | Creates, suspends and deletes businesses; sees tenant usage (agents, leads, last active); handles support. Cannot read a tenant's lead contents unless the tenant admin grants temporary support access. |
| Admin | Own business | Sets up the business, invites and deactivates agents, imports leads, configures distribution and response-time rules, reassigns leads, sees all leads and reports. A business can have more than one admin. |
| Agent | Own leads only | Logs in, sees only leads assigned to them, calls or WhatsApps leads, logs outcomes, adds notes, changes status, schedules follow-ups. |

### Permissions matrix

| Action | Platform owner | Admin | Agent |
| --- | --- | --- | --- |
| Create / suspend a business | Yes | No | No |
| Invite, edit, deactivate users | No | Yes | No |
| Import leads (CSV / Excel) | No | Yes | No |
| Create a single lead manually | No | Yes | Yes (assigned to self) |
| View leads | No | All in business | Assigned to self |
| Edit lead contact details | No | Yes | Yes, own leads |
| Change status, add notes, log calls | No | Yes | Yes, own leads |
| Reassign leads | No | Yes | No |
| Delete leads | No | Yes (soft delete) | No |
| Configure distribution and response-time rules | No | Yes | No |
| View dashboard and reports | Usage only | Whole business | Own stats only |
| Export leads | No | Yes | No |
| Business settings (name, timezone, lost reasons) | No | Yes | No |

The Manager role is out of scope for v1. The role model must store role as an enum on the membership so Manager can be added later without a migration of existing users.

## 3. Lead lifecycle and core journeys

Every lead moves through five statuses and must close as Won (with a deal value) or Lost (with a reason), so reports can explain outcomes.

&#91;embedded content: lead lifecycle · 5 statuses\]

Overdue and Stale are flags on open leads, not statuses. An admin can reopen a Won or Lost lead to Contacted; the reopen is logged.

### Journey A — Admin sets up a business

1. Platform owner creates the business and invites its first admin.
2. Admin accepts the invite, sets a password, confirms timezone, sources and lost reasons.
3. Admin invites agents; each accepts and logs in.
4. Admin sets the open-lead cap and response-time rule, or keeps the defaults.

### Journey B — Admin imports and distributes leads

1. Admin uploads a CSV or Excel file.
2. Scoop suggests column mappings; admin confirms and checks the 20-row preview.
3. Admin picks the duplicate policy and "auto-distribute now".
4. Scoop processes in the background, assigns leads round-robin to eligible agents and notifies each agent.
5. Admin sees the summary and downloads the failed-row report if any.

### Journey C — Agent works their day

1. Agent opens Scoop on their phone and sees Follow-ups due first, then New leads.
2. Agent taps Call or WhatsApp, then logs the outcome in one tap plus an optional note.
3. Agent moves the lead forward, schedules a follow-up, or closes it as Won or Lost.
4. Scoop reminds the agent when each follow-up is due.

### Journey D — Admin keeps leads moving

1. Admin opens the dashboard: funnel, per-agent table, Overdue and Stale lists.
2. Admin reassigns stuck leads in bulk or lets the auto-reassign rule do it.
3. Admin reviews lost reasons and source performance to decide where to buy or run ads next.

## 4. Functional requirements (v1)

v1 = Phases 0–2 of the roadmap. Each requirement has an ID for tickets and tests; P0 = must ship, P1 = ship if time allows within the phase.

### 4.1 Accounts, tenants and authentication

| ID | Requirement | Priority |
| --- | --- | --- |
| AUTH-1 | Platform owner creates a business (name, timezone, first admin email); the first admin gets an invite email. | P0 |
| AUTH-2 | Email + password login; Google OAuth login when its env vars are set. | P0 |
| AUTH-3 | Access JWT 15 min in `Authorization` header; refresh token 7 days in `HttpOnly; Secure; SameSite=Strict` cookie, hashed in DB, rotated on every refresh, all sessions revoked on reuse. | P0 |
| AUTH-4 | Every token carries `userId`, `tenantId` and `role`; every request is scoped to that tenant. | P0 |
| AUTH-5 | Invite flow: admin invites by email, token from `crypto.randomBytes(32)`, expires in 72 h, generic error on invalid token. | P0 |
| AUTH-6 | Forgot / reset password by email, token expires in 1 h, single use. | P0 |
| AUTH-7 | Account lockout: 5 failed logins → 15 min lock. | P0 |
| AUTH-8 | Users can see and revoke their active sessions. | P1 |
| AUTH-9 | Suspended business: all its users are logged out and blocked with `TENANT_SUSPENDED`. | P0 |
| AUTH-10 | Public business signup at `/signup` (business name, industry, owner name, email, phone, password). The business starts `pending`; the owner is its admin. Email verification link (24 h, single use). The platform owner approves or rejects (optional reason) from a pending list; the owner is emailed either way. Platform setting `signupMode`: approval (default), open (active once verified) or closed. Honeypot field, 5 signups per hour per IP, and the same response whether or not the email or phone is taken. Moved into v1 from Phase 4. | P0 |
| AUTH-11 | Log in with email **or** phone number + password. Phones are normalised to E.164 (+91 when no code is typed); same generic error and lockout either way. Phone and email are each unique across Scoop. OTP login by SMS/WhatsApp is in the backlog. | P0 |

### 4.2 Team management

| ID | Requirement | Priority |
| --- | --- | --- |
| TEAM-1 | Admin invites agents and admins, edits name / phone, deactivates users. | P0 |
| TEAM-2 | Deactivating an agent asks the admin where their open leads go: redistribute by the active rule, or to one named agent. | P0 |
| TEAM-3 | Agent availability toggle (Available / Away); Away agents receive no new leads. Admin can set it for anyone. | P0 |
| TEAM-4 | Admin cannot deactivate or demote themselves if they are the last admin (`CANNOT_SELF_DEMOTE`). | P0 |
| TEAM-5 | Anyone can change their own name and phone on My profile (`PATCH /users/me`). Email and role stay with admins. Audited with field names only. | P1 |
| TEAM-6 | Team → Add member offers two ways: invite link (TEAM-1) or create with a temporary password (name, phone required, email optional, role). The member must set their own password on first login before anything else. Audited without the password. | P0 |

### 4.3 Lead import

| ID | Requirement | Priority |
| --- | --- | --- |
| IMP-1 | Upload `.csv`, `.xlsx`, `.xls` up to 10 MB / 50,000 rows; type and size checked client and server side. | P0 |
| IMP-2 | Column mapping screen: Scoop guesses mappings from headers (name, or first and last name; phone, email, city, source, notes); a guess it is not sure of is applied only when the admin confirms it; the status is never imported (new leads start as New); unmapped columns can be kept as extra fields. Mapping can be saved as a template. | P0 |
| IMP-3 | Preview of the first 20 mapped rows before anything is saved, with every row of the file checked: valid, invalid or duplicate, and why. | P0 |
| IMP-4 | Validation: phone or email required; phones normalised to E.164 using the business's default country (India `+91`); emails lowercased. | P0 |
| IMP-5 | Duplicate check within the file and against existing leads in the business (by normalised phone, then email). A match on either is a duplicate; within the file the first row wins. Admin picks: skip duplicates, or update existing leads (never their phone or email). | P0 |
| IMP-6 | Large files processed in the background; progress shown; admin can leave the page. | P0 |
| IMP-7 | Import summary: total, created, updated, skipped as duplicate, failed; downloadable CSV of failed rows with the reason per row. | P0 |
| IMP-8 | Each lead records its import batch and source; admin can undo an import within 24 h if none of its leads has been worked. | P1 |
| IMP-9 | Uploaded files are deleted from storage once processed; only the parsed records and the summary remain. | P0 |

### 4.4 Lead distribution

| ID | Requirement | Priority |
| --- | --- | --- |
| DIST-1 | Round-robin assignment across eligible agents; the pointer persists so the next import continues the rotation. | P0 |
| DIST-2 | Eligible = active, Available, and below their open-lead cap (cap set per business, override per agent; blank = no cap). | P0 |
| DIST-3 | On import, admin chooses: auto-distribute now, assign all to one agent, or leave unassigned. | P0 |
| DIST-4 | Manually created or unassigned leads can be assigned or bulk-assigned by the admin. | P0 |
| DIST-5 | If no agent is eligible, leads stay in an Unassigned queue and the admin is notified. | P0 |
| DIST-6 | Weighted distribution (agent A gets 2 for every 1 to agent B). | P1 |
| DIST-7 | Every assignment and reassignment is logged with who, when and why (import, manual, rule, deactivation). | P0 |

### 4.5 Agent workspace

| ID | Requirement | Priority |
| --- | --- | --- |
| WORK-1 | Mobile-first "My leads" list with tabs: New, Follow-ups due, All open, Closed; search by name / phone / email; filter by status and source. | P0 |
| WORK-2 | Lead detail: contact info, status, source, assigned date, next follow-up, activity timeline. | P0 |
| WORK-3 | One-tap Call (`tel:`) and WhatsApp (`https://wa.me/<E.164>`) buttons. | P0 |
| WORK-4 | After tapping Call or WhatsApp, a quick log prompt: No answer, Busy, Call back later, Interested, Not interested, Wrong number — plus an optional note. | P0 |
| WORK-5 | Status changes along the lifecycle (section 3); first logged contact moves New → Contacted automatically. | P0 |
| WORK-6 | Marking Lost requires a lost reason from the business's list; marking Won requires a deal value (INR, editable per business currency). | P0 |
| WORK-7 | Notes: free text, max 2,000 characters, rendered as plain text. | P0 |
| WORK-7a | Notes can be edited or deleted by their author in the first 15 minutes; admins can delete any note at any time. The history shows "edited" or "Note deleted by …"; deleted text is removed for good. Each change is audited (ids only). | P1 |
| WORK-8 | Do-not-call flag hides Call / WhatsApp buttons and excludes the lead from response-time rules. | P0 |

### 4.6 Follow-ups and reminders

| ID | Requirement | Priority |
| --- | --- | --- |
| FUP-1 | Agent schedules a follow-up (date, time, optional note) on any open lead; one active follow-up per lead. | P0 |
| FUP-2 | Due follow-ups appear at the top of "Follow-ups due"; overdue ones are highlighted. | P0 |
| FUP-3 | In-app notification when a follow-up is due; email reminder 15 min before (agent can turn email off). | P0 |
| FUP-4 | Daily 9:00 summary email (business timezone) of today's follow-ups and overdue items per agent. | P1 |

### 4.7 Response-time and stale-lead rules

| ID | Requirement | Priority |
| --- | --- | --- |
| SLA-1 | First-contact rule: a New lead not contacted within X hours of assignment (default 4 working hours) is flagged Overdue and the agent and admins are notified. | P0 |
| SLA-2 | Stale rule: an open lead with no activity for N days (default 7) is flagged Stale. | P0 |
| SLA-3 | Optional auto-reassign: Overdue or Stale leads move to the next eligible agent after a further Y hours; off by default. | P0 |
| SLA-4 | Working hours and days are set per business; rules only count working time. | P1 |
| SLA-5 | A cron job evaluates rules every 5 minutes; each flag and reassignment is logged. | P0 |

### 4.8 Activity history

| ID | Requirement | Priority |
| --- | --- | --- |
| ACT-1 | Every lead event is stored as an immutable activity: created, imported, assigned, reassigned, status changed, call / WhatsApp logged, note added, follow-up set / done, flagged, edited. | P0 |
| ACT-2 | Timeline on the lead shows activities newest first with actor and time. | P0 |
| ACT-3 | Admin audit log of user and settings changes (invites, deactivations, rule changes, exports). | P0 |

### 4.9 Dashboard and reports

| ID | Requirement | Priority |
| --- | --- | --- |
| REP-1 | Admin dashboard with a date range filter: total leads, leads by status, funnel New → Contacted → Qualified → Won, Won value. | P0 |
| REP-2 | Per-agent table: assigned, contacted, won, lost, conversion %, median time to first contact, overdue count. | P0 |
| REP-3 | Breakdown by source and by lost reason. | P0 |
| REP-4 | Overdue and Stale lists with one-click reassign. | P0 |
| REP-5 | Agent's own stats card: today's calls, follow-ups due, won this month. | P1 |
| REP-6 | CSV export of filtered leads (admin only, logged in audit). | P1 |

### 4.10 Business settings

| ID | Requirement | Priority |
| --- | --- | --- |
| SET-1 | Business name, timezone, default phone country, currency. | P0 |
| SET-2 | Editable lists: lead sources, lost reasons (defaults: Price, No response, Wrong number, Not interested, Chose competitor, Other). | P0 |
| SET-3 | Distribution, cap, response-time and stale-rule settings. | P0 |
| SET-4 | Delete business: admin types the business name to confirm; data is soft-deleted, then purged after 30 days. | P0 |
| SET-5 | Industry presets: the industry picked at signup (Real estate, Education, Insurance, Finance, Other) pre-fills lead sources, lost reasons and the deal value label. All editable afterwards. | P1 |
| SET-6 | Deal value: `settings.dealValue { enabled, label }`. The label (Deal value, Course fee, Premium, Loan amount…) is used wherever the amount shows. Turned off: Won asks for no amount, and the dashboard, reports and exports hide amounts. | P1 |

## 5. Multi-tenancy and data model

Scoop uses one shared MongoDB database with a `tenantId` on every tenant-owned document, enforced automatically on the server so no query can forget it. A database-per-tenant model is rejected for v1 (cost and operational load), but nothing in the design prevents moving a large tenant to its own database later.

### Isolation rules

1. `tenantId` is read only from the verified JWT, never from the request body, query or URL.
2. A Mongoose plugin adds `tenantId` to every `find`, `update`, `delete`, `count` and `aggregate` on tenant-owned models, and stamps it on every create. A query without tenant context throws instead of running.
3. Every compound index starts with `tenantId`.
4. `assertOwnership()` from the blueprint is extended to `assertTenantResource(Model, id, req.auth)`: matches `_id` + `tenantId`, and for agents also `assignedTo = userId`. Wrong tenant or not yours → always `404 NOT_FOUND`.
5. Socket.io rooms are named `tenant:<tenantId>` and `user:<userId>`; the socket guard joins only the rooms from the verified token.
6. Background jobs (import worker, rule cron) iterate tenant by tenant and pass tenant context explicitly.
7. Automated tests create two tenants and assert that every endpoint returns 404 across tenants.

### Collections

| Collection | Key fields | Notes |
| --- | --- | --- |
| `tenants` | name, status (active / suspended / deleted), timezone, country, currency, settings (rules, caps, lists), rrPointer, usage counters | Platform-level, not tenant-scoped. |
| `users` | tenantId, name, email, passwordHash, googleId, role (admin / agent), status (invited / active / deactivated), availability, leadCap, failedLogins, lockUntil | Unique index on `email` platform-wide in v1 (one user, one tenant). |
| `platformAdmins` | email, passwordHash, mfaSecret | Separate collection and login route from tenant users. |
| `sessions` | tenantId, userId, refreshTokenHash, userAgent, ip, expiresAt | TTL index on `expiresAt`. |
| `invites` | tenantId, email, role, tokenHash, expiresAt | TTL index; token stored hashed. |
| `leads` | tenantId, name, phoneE164, email, city, source, extra (map), status, lostReason, wonValue, assignedTo, assignedAt, firstContactAt, lastActivityAt, nextFollowUpAt, flags (overdue, stale), doNotCall, importId, isDeleted, deletedAt | Indexes: (tenantId, phoneE164), (tenantId, email), (tenantId, assignedTo, status), (tenantId, nextFollowUpAt); text index on name, email, city only. |
| `activities` | tenantId, leadId, actorId, type, payload, createdAt | Append-only; index (tenantId, leadId, createdAt). |
| `imports` | tenantId, uploadedBy, fileName, mapping, status, counts, errorReportKey, createdAt | Error report kept 30 days. |
| `followUps` | tenantId, leadId, agentId, dueAt, note, status (pending / done / cancelled), remindedAt | Index (tenantId, agentId, status, dueAt). |
| `notifications` | tenantId, userId, type, leadId, readAt, createdAt | TTL 90 days. |
| `auditLogs` | tenantId, actorId, action, target, meta, createdAt | Admin and platform actions. |

Denormalised fields on `leads` (`lastActivityAt`, `firstContactAt`, `nextFollowUpAt`, flags) are updated in the same service call that writes the activity, so lists and rule checks never scan `activities`.

## 6. Technical architecture

Scoop is built exactly to the Full-Stack Project Blueprint v2.2 (MERN + TypeScript); this section lists only what Scoop adds or decides on top of it.

&#91;embedded content: system architecture · web, API, data and services\]

The browser never talks to the database or storage directly; every read and write goes through the API, where tenant scope is applied.

### Stack decisions beyond the blueprint

| Need | Choice | Why |
| --- | --- | --- |
| Spreadsheet parsing | `exceljs` (xlsx) + `csv-parse` (csv), streamed | Handles 50,000 rows without loading the whole file; verify versions and advisories first. |
| Phone normalisation | `libphonenumber-js` | E.164 for duplicate checks and `wa.me` links. |
| File upload | `multer` to temp disk, then MongoDB until processed (no object storage needed) | Size and type limits at the edge. |
| Background work | Import jobs stored in `imports`, claimed by a worker loop with a lease, so they survive restarts and never run twice; BullMQ + Redis when one server is not enough | No extra infrastructure for the pilot. |
| Charts | Recharts | Blueprint's analytics add-on. |
| UI kit | Tailwind CSS + a headless component library | Fast, accessible, mobile-first. |
| Hosting | Vercel (web), Render (API), MongoDB Atlas, S3-compatible storage; Mumbai region where offered | Blueprint defaults. |

### Additions to the blueprint structure

- Backend modules: `auth`, `users`, `team`, `tenants` (platform), `leads`, `activities`, `imports`, `followUps`, `reports`, `notifications`, `settings`, `audit`.
- `src/middleware/tenantContext.ts` runs right after `requireAuth`: reads `tenantId` from the token, checks the tenant is active, stores it in AsyncLocalStorage for the Mongoose plugin.
- `src/db/plugins/tenantScope.ts` (the isolation plugin) and `src/utils/assertTenantResource.ts`.
- `src/jobs/`: `importWorker.ts`, `slaRules.ts` (every 5 min), `followUpReminders.ts` (every minute), `dailyDigest.ts`.
- Frontend features: `leads`, `imports`, `team`, `followUps`, `dashboard`, `settings`, `notifications`; route groups `/admin/*`, `/agent/*`, `/platform/*` with role guards.

### Middleware order

Blueprint order unchanged, with tenant context inserted after auth: Sentry → helmet → cors → json (10 kb; upload route uses multer instead) → mongo-sanitize → health routes → rate limits → routes \[ `requireAuth` → `tenantContext` → `roleGuard` → `validate` → controller \] → Sentry error handler → `errorHandler`.

### Environment variables added

```env
PLATFORM_JWT_SECRET=replace_with_different_64_char_hex
STORAGE_BUCKET=scoop-uploads
STORAGE_REGION=ap-south-1
STORAGE_ACCESS_KEY_ID=your_key_id
STORAGE_SECRET_ACCESS_KEY=your_secret
IMPORT_MAX_ROWS=50000
IMPORT_MAX_MB=10
DEFAULT_PHONE_COUNTRY=IN
```

Each is added to `.env.example` and the Zod env schema, per blueprint Section 13.

## 7. API surface (v1)

All routes live under `/api/v1`, use the blueprint's response shapes (`{ success, data }` / `{ success: false, error: { code, message, fields? } }`), validate body, query and params with Zod, and paginate every list with `?page&limit` (default 20, max 100). Each endpoint is documented in full with the blueprint Section 5 template and covered in the Postman collection.

| Module | Method and path | Role | Purpose |
| --- | --- | --- | --- |
| health | `GET /health`, `GET /ready` | Public | Liveness; readiness checks Mongo. Outside `/api` rate limits. |
| auth | `POST /auth/login` | Public | Email + password; returns access token, sets refresh cookie. |
| auth | `GET /auth/google`, `GET /auth/google/callback` | Public | OAuth with validated `state`. |
| auth | `POST /auth/refresh`, `POST /auth/logout` | Cookie | Rotate refresh token; clear cookie + session. |
| auth | `POST /auth/forgot-password`, `POST /auth/reset-password` | Public | Generic response, no email enumeration. |
| auth | `POST /auth/accept-invite` | Public | Set password from invite token. |
| auth | `GET /auth/sessions`, `DELETE /auth/sessions/:id` | Any | List and revoke sessions. |
| users | `GET /users/me`, `PATCH /users/me`, `PATCH /users/me/availability` | Any | Profile and Available / Away. |
| users | `GET /users/me/export`, `DELETE /users/me` | Any | Data export; deletion with confirm text. |
| team | `GET /team`, `POST /team/invites`, `PATCH /team/:id`, `POST /team/:id/deactivate` | Admin | Manage users; deactivate with lead handover choice. |
| leads | `GET /leads` | Admin, Agent | List with filters (status, source, assignee, flags, date, search). Agents get own leads only. |
| leads | `POST /leads` | Admin, Agent | Create one lead (duplicate check). |
| leads | `GET /leads/:id`, `PATCH /leads/:id` | Admin, Agent (own) | Detail; edit contact fields. |
| leads | `POST /leads/:id/status` | Admin, Agent (own) | Status change; Lost needs `lostReason`, Won needs `wonValue`. |
| leads | `POST /leads/:id/activities` | Admin, Agent (own) | Log call / WhatsApp outcome or note. |
| leads | `GET /leads/:id/activities` | Admin, Agent (own) | Timeline, cursor-paginated. |
| leads | `POST /leads/assign` | Admin | Bulk assign / reassign `{ leadIds, agentId \| "auto" }`. |
| leads | `DELETE /leads/:id` | Admin | Soft delete. |
| leads | `GET /leads/export` | Admin | CSV of current filter; audited. |
| follow-ups | `GET /follow-ups`, `POST /leads/:id/follow-up`, `PATCH /follow-ups/:id` | Admin, Agent (own) | Due list; schedule; complete or cancel. |
| imports | `POST /imports` | Admin | Upload file (multipart); returns detected headers and suggested mapping. |
| imports | `POST /imports/:id/check` | Admin | Checks every row with a mapping; saves nothing. |
| imports | `POST /imports/:id/confirm` | Admin | Mapping, duplicate policy, distribution choice; starts processing. |
| imports | `GET /imports`, `GET /imports/:id`, `GET /imports/:id/errors.csv` | Admin | History, progress, failed-row report. |
| reports | `GET /reports/summary`, `/reports/agents`, `/reports/sources`, `/reports/lost-reasons` | Admin | Dashboard data for a date range. |
| reports | `GET /reports/me` | Agent | Own stats. |
| notifications | `GET /notifications`, `POST /notifications/read` | Any | In-app notifications. |
| settings | `GET /settings`, `PATCH /settings` | Admin | Business settings, lists and rules. |
| audit | `GET /audit` | Admin | Audit log. |
| platform | `POST /platform/auth/session` | Cookie | After a page reload: the session of the sign-in in this browser, until it ends (15 minutes). |
| platform | `POST /platform/auth/login`, `GET/POST /platform/tenants`, `PATCH /platform/tenants/:id` | Platform owner | Separate router and secret; create, suspend, view usage. |

Socket.io events (server → client): `lead:assigned`, `lead:updated`, `followup:due`, `notification:new`, `import:progress`.

### Error codes added to the blueprint list

| HTTP | Code | When |
| --- | --- | --- |
| 400 | `IMPORT_INVALID_FILE` | Wrong type, too large, unreadable, or no rows |
| 400 | `LOST_REASON_REQUIRED` / `WON_VALUE_REQUIRED` | Closing a lead without the required field |
| 400 | `INVALID_STATUS_TRANSITION` | Transition not allowed by the lifecycle |
| 403 | `TENANT_SUSPENDED` | Business suspended by platform owner |
| 409 | `DUPLICATE_LEAD` | Manual create matches an existing phone or email; response includes the existing lead id if the caller may see it |
| 403 | `NOTE_LOCKED` | Editing or deleting a note that is not yours, or after its first 15 minutes (admins may still delete) |
| 409 | `NO_ELIGIBLE_AGENT` | Auto-assign requested with no eligible agent |
| 423 | `ACCOUNT_LOCKED` | Too many failed logins |

## 8. Security, privacy and compliance

Scoop adopts the blueprint's backend (Section 6) and frontend (Section 8) security checklists in full as release gates; the items below are the additions that being multi-tenant and holding other people's contact data require.

### Additions to the blueprint checklists

- Tenant isolation enforced by the Mongoose plugin and covered by cross-tenant tests on every endpoint (section 5).
- Platform owner login is a separate route, secret and collection, with TOTP MFA required; all platform actions are audit-logged.
- Support access to a tenant's leads only when that tenant's admin grants it, time-limited to 24 h and logged.
- Rate limits: global `/api` 100 req/min per IP; `/auth` 10 req/min; imports 10 per hour per tenant; export 5 per hour per tenant.
- Import hardening: parse files server-side with a streaming parser, reject macros and formulas (cells starting with `=`, `+`, `-`, `@` are stored as text), cap rows and file size.
- CSV export escapes cells that start with `=`, `+`, `-`, `@` to prevent spreadsheet formula injection.
- Phone numbers and emails never appear in Winston logs or Sentry events; log lead ids only.
- Uploaded files are kept in MongoDB, scoped to their business, and are deleted after processing.
- Fix-list for the reference repo: audit its auth, password storage, upload handling and missing ownership checks before reusing any code; nothing is copied without review.

### Privacy and data handling

- Scoop processes leads on behalf of each business: the business decides why leads are contacted; Scoop stores and processes them.
- India's Digital Personal Data Protection Act, 2023 applies. Before onboarding pilot businesses, have a lawyer confirm the current rules and review the Terms of Service, Privacy Policy and a data processing agreement.
- Do-not-call flag per lead; admins can delete a lead's personal data on request (hard delete of contact fields, activities kept with the contact fields removed).
- Retention: deleted leads purged after 30 days; deleted businesses purged after 30 days; import error reports after 30 days.
- Admins export all their business's data on request; users export their own profile (`GET /users/me/export`).
- Businesses are responsible for calling rules such as India's telemarketing / DND regulations; Scoop shows a reminder in the import flow and supports the do-not-call flag.

## 9. Non-functional requirements

Targets are sized for the pilot: up to 50 businesses, 20 agents each, 200,000 leads per business.

| Area | Requirement |
| --- | --- |
| Performance | Lead list and lead detail API p95 under 300 ms at 200,000 leads per tenant; dashboard under 1 s. |
| Import throughput | 10,000 rows processed in under 60 s; 50,000 rows in under 5 min. |
| Availability | 99.5% monthly for the pilot; `GET /health` and `GET /ready` wired to the host's checks. |
| Backups | MongoDB Atlas daily snapshots, 7-day retention; restore tested once before the pilot. |
| Mobile | Agent screens usable at 360 px width; tap targets at least 44 px; works on Chrome Android and Safari iOS. |
| Browsers | Latest two versions of Chrome, Edge, Firefox, Safari. |
| Accessibility | WCAG 2.1 AA for colour contrast, keyboard navigation and form labels. |
| Time and money | Dates stored in UTC, shown in the business timezone; money stored as integer paise / cents. |
| Localisation | English UI in v1; strings kept in one file so Hindi can be added later. |
| Observability | Winston structured logs with request id and tenant id; Sentry on backend and frontend with PII scrubbing. |
| Quality | TypeScript strict; CI runs `npm ci`, lint, `tsc --noEmit`, tests and `npm audit --audit-level=high` on every PR; tenant-isolation tests must pass to merge. |

## 10. Phased roadmap

v1 is Phases 0–2 and is the full spec of section 4; Phases 3–5 are a roadmap that real usage will reshape. Each phase starts only when the previous one meets its exit criteria.

&#91;embedded content: roadmap · 6 phases, v1 = phases 0–2\]

Pricing and billing are not on the roadmap; Scoop stays free until a decision is made, and usage counters on `tenants` keep that option open.

### What each phase delivers

- **Phase 0 · Foundations:** monorepo per blueprint, Zod env, health routes, security middleware, auth (email, Google, refresh rotation, lockout), tenant plugin and cross-tenant test harness, platform owner login and tenant creation, invites, CI pipeline, Postman collection skeleton.
- **Phase 1 · Core MVP:** team management (TEAM-*), import with mapping and error report (IMP-*), round-robin distribution with caps (DIST-*), agent workspace with Call / WhatsApp and quick logging (WORK-*), follow-ups (FUP-1 to FUP-3), activity timeline (ACT-\*), basic dashboard (REP-1).
- **Phase 2 · No lead slips:** response-time and stale rules with auto-reassign (SLA-*), in-app and email notifications, Socket.io live updates, Won / Lost reporting, per-agent, source and lost-reason reports (REP-2 to REP-4), settings (SET-*).
- **Phase 3 · Pilot:** production deploy (Mumbai region), Atlas backups and a tested restore, Sentry and logging, Terms of Service, Privacy Policy and data processing agreement reviewed by a lawyer, 2–3 businesses onboarded by hand, weekly feedback and fixes.
- **Phase 4 · Self-serve:** guided onboarding (public signup with approval moved into v1, AUTH-10) (invite team, first import), in-app help, marketing page, abuse limits for free signups.
- **Phase 5 · Growth backlog:** website-form webhook / API key, Facebook and Google lead-ad sync, Manager role, custom fields and statuses, weighted and rule-based assignment, browser push, bulk actions, Hindi UI, pricing if ever needed.

## 11. Risks, open questions and build instructions

### Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| A query misses `tenantId` and leaks data across businesses | Critical | Mongoose tenant plugin that throws without context; cross-tenant tests on every endpoint; review gate on any raw `aggregate`. |
| Reference repo code carries its bugs and holes into Scoop | High | Rebuild to the blueprint; reuse ideas, not code, unless reviewed line by line. |
| Messy real-world spreadsheets fail import | High | Column mapping, preview, per-row error report; collect sample files from pilot businesses early. |
| Agents don't log activity, so reports and rules are wrong | High | One-tap logging after Call / WhatsApp; auto New → Contacted; stale rules make gaps visible. |
| Scope creep before anyone uses it | Medium | v1 frozen to Phases 0–2; new ideas go to the Phase 5 backlog. |
| Legal exposure from storing personal data | Medium | Lawyer review of terms and privacy policy before the pilot; do-not-call and deletion built in. |
| Free tier attracts abuse (spam imports) | Medium | New signups wait for the platform owner's approval by default (AUTH-10); signup and import rate limits. |

### Open questions

- Which industry do we target first (real estate, education, insurance, loans)? This sets default sources, lost reasons and pilot outreach.
- Who are the 2–3 pilot businesses, and can they share a sample lead file now?
- Do agents need to see each other's leads in read-only mode, e.g. to avoid calling a duplicate? (Assumed no.)
- Should Qualified be optional, so agents can go Contacted → Won directly? (Assumed yes.)
- Hosting region: deploy in India (Mumbai) for latency and data-location expectations? (Assumed yes.)
- Product name and domain: is "Scoop" final, and is the domain available?

### Instructions for AI coding assistants

When building Scoop with Cursor, Copilot or Claude, give the assistant this PRD plus PROJECT\_BLUEPRINT.md and use the blueprint's Section 11.1 Full-Stack Bootstrap Prompt with:

- Industry: lead management / sales CRM, multi-tenant SaaS
- Primary resources: tenants, users, leads, activities, imports, follow-ups, notifications
- Domain UI: mobile-first lead list and lead detail; Recharts for the admin dashboard
- Extra rules: the tenant isolation rules in section 5 apply to every model, route, socket and job.

Follow the blueprint's Version Safety Rule: web search and run `npm show <pkg> version` for every dependency (including `xlsx` or `exceljs`, `csv-parse`, `libphonenumber-js`, `multer`, `recharts`), check for advisories, and never copy version numbers from any doc. Build one phase at a time and do not start a phase until the previous phase's exit criteria pass.
