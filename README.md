# Scoop

Multi-tenant lead management SaaS (MongoDB, Express, React, Node, TypeScript).
Scope and architecture: [docs/SCOOP_PRD.md](docs/SCOOP_PRD.md) and
[docs/PROJECT_BLUEPRINT.md](docs/PROJECT_BLUEPRINT.md).

## Getting started

### Prerequisites

- Node.js 26 LTS (see `.nvmrc`; CI uses it) and npm
- A MongoDB database (MongoDB Atlas or local). Tests don't need one: they use an in-memory server.

### 1. Install

```sh
npm --prefix backend ci
npm --prefix frontend ci
```

### 2. Environment files

Never commit `.env` files; they are git-ignored. Copy each `.env.example` and fill in the values.

**`backend/.env`** (copy `backend/.env.example`):

| Variable                                                         | Notes                                                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `MONGODB_URI`                                                    | Required. Connection string; the database name is part of it                                     |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `PLATFORM_JWT_SECRET` | Required. Random, at least 64 characters, all different                                          |
| `ENCRYPTION_KEY`                                                 | Required. 64 hex characters (32 bytes)                                                           |
| `CLIENT_URL`, `CORS_ORIGINS`                                     | Required. Locally `http://localhost:5173` for both                                               |
| `NODE_ENV`, `PORT`, `LOG_LEVEL`, `DNS_SERVERS`                   | Optional (defaults: `development`, `5000`)                                                       |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Optional in development: without SMTP, invite and reset links are printed in the backend console |

Generate a secret with:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

(`randomBytes(32)` gives a valid `ENCRYPTION_KEY`.)

The other variables in `.env.example` (Google, VAPID, Sentry, storage, imports) are optional for now.

**`frontend/.env`** (copy `frontend/.env.example`):

| Variable            | Notes                                     |
| ------------------- | ----------------------------------------- |
| `VITE_API_BASE_URL` | Required. Locally `http://localhost:5000` |

### 3. Check the setup and seed demo data

Run these in `backend/`:

| Script                                                                        | What it does                                                                                |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `npm run env:check`                                                           | Validates `backend/.env` (prints variable names only, never values)                         |
| `npm run db:ping`                                                             | Connects to MongoDB and reports the database name                                           |
| `npm run db:seed`                                                             | Creates demo businesses, users and a demo platform owner (development only, safe to re-run) |
| `npm run platform:create-admin -- --email you@example.com --name "Your Name"` | Creates a real platform owner; asks for the password at a hidden prompt (12+ characters)    |

### 4. Run

Use two terminals:

```sh
npm --prefix backend run dev    # API on http://localhost:5000
npm --prefix frontend run dev   # app on http://localhost:5173
```

On the login page, the browser console shows one `401` from `/auth/refresh`: that is the app
checking for a saved session, and is expected when you're logged out.

### 5. Log in as each role

After `npm run db:seed`, every demo account uses the password `scoop-dev-password`
(development only):

| Role           | Where                                | Email                                                                                                                              |
| -------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Platform owner | http://localhost:5173/platform/login | `owner@scoop.example`                                                                                                              |
| Business admin | http://localhost:5173/login          | `admin@acme-realty.example`, `admin@bright-coaching.example`                                                                       |
| Agent          | http://localhost:5173/login          | `rahul@acme-realty.example`, `priya@acme-realty.example`, `imran@acme-realty.example`; `arjun@bright-coaching.example`, `neha@bright-coaching.example`, `vikram@bright-coaching.example` |

### 6. Authentication, signup & provisioning

- **Platform Owner vs. Business Admin / Agent authentication:**
  - **Platform Owners** authenticate at `/platform/login` (using `PLATFORM_JWT_SECRET` and a separate session from tenant users) with email, password, and a 6-digit TOTP authenticator code, and land on `/platform` to manage businesses and signup mode. Business accounts cannot log in on `/platform/login`.
  - **Business Admins** and **Agents** authenticate at `/login` (using `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` with an `HttpOnly; SameSite=Strict` refresh cookie scoped to `/api/v1/auth`). Admins land on `/admin` and Agents on `/agent`. Platform-owner accounts cannot log in on `/login`.
  - 5 wrong passwords lock an account for 15 minutes.
- **Demo owner vs. real platform-owner provisioning (and MFA setup):**
  - `npm run db:seed` is development-only (it refuses to run when `NODE_ENV=production`) and creates the demo platform owner `owner@scoop.example` with password `scoop-dev-password`, **without** an authenticator secret. Because `/platform/login` enforces TOTP MFA (returning `MFA_SETUP_REQUIRED` until configured), run `npm run platform:reset-mfa -- --email owner@scoop.example` in an interactive terminal in `backend/` and scan/enter the printed setup key into an authenticator app before logging in as `owner@scoop.example`.
  - For real environments, provision platform owners with `npm run platform:create-admin -- --email you@example.com --name "Your Name"`, which prompts for a 12+ character password at a hidden prompt and prints the one-time authenticator setup key in that terminal.
- **Public business signup, email verification & platform approval:**
  - New businesses can sign up at `/signup` (`POST /auth/signup`), which creates a `pending` business and its initial admin account and sends a single-use 24-hour verification link (`/verify-email#token=...` -> `POST /auth/verify-email`).
  - Once email is verified, activation follows the platform `signupMode`: `approval` keeps the business `pending` until a platform owner approves it from `/platform`; `open` activates it immediately; `closed` disables public signup.
  - Platform owners can also invite a business directly from `/platform` (`/accept-invite#token=...`). Without SMTP configured in development, verification, invite, and reset links are printed in the backend console.

## Deployment architecture

Scoop is deployed across **Vercel**, **Render**, and **MongoDB Atlas** (details in [docs/DEPLOYMENT_NOTES.md](docs/DEPLOYMENT_NOTES.md)):

- **Frontend (Vercel):** Static React SPA (`frontend/`) built with `VITE_API_BASE_URL` pointing to the API origin and SPA rewrites serving `index.html`.
- **Backend (Render):** Single Node.js Express + Socket.io instance (`backend/`, `npm ci && npm run build`, `npm start`), running in-process Socket.io rooms and scheduled jobs (`jobs/scheduler.ts`) with `trust proxy` configured for one hop, explicit `CORS_ORIGINS` (`credentials: true`), and `/health` / `/ready` probes.
- **Database (MongoDB Atlas):** Replica set cluster required for multi-document transactions (lead history, assignments, 500-row CSV import batches) and unique partial lead indexes (`npm run db:migrate-lead-indexes`).
- **Custom domains required (default Vercel + Render hostnames are not supported):** The refresh cookie is set with `HttpOnly; Secure; SameSite=Strict` on `/api/v1/auth`. Because default hostnames (`*.vercel.app` and `*.onrender.com`) are cross-site, browsers will not send a `SameSite=Strict` cookie between them and users will be logged out when the 15-minute access token expires. You must serve both under custom subdomains of the same registrable domain (e.g. `https://app.<domain>` on Vercel and `https://api.<domain>` on Render) with `CLIENT_URL=https://app.<domain>`, `CORS_ORIGINS=https://app.<domain>`, and `VITE_API_BASE_URL=https://api.<domain>`. Production also requires `SMTP_HOST` and `EMAIL_FROM`.

### Checks (same as CI)

In each of `backend/` and `frontend/`:

```sh
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
```

The frontend build needs `VITE_API_BASE_URL` set (from `frontend/.env` or the environment).
