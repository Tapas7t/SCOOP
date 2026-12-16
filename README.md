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

| Role           | Where                                | Email                                                                                                |
| -------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Platform owner | http://localhost:5173/platform/login | `owner@scoop.example`                                                                                |
| Business admin | http://localhost:5173/login          | `admin@acme-realty.example`, `admin@bright-coaching.example`                                         |
| Agent          | http://localhost:5173/login          | `rahul@`, `priya@`, `imran@acme-realty.example`; `arjun@`, `neha@`, `vikram@bright-coaching.example` |

- Admins land on `/admin`, agents on `/agent`, the platform owner on `/platform`.
- The platform owner and business logins are separate: business accounts don't work on
  `/platform/login`, and the other way round.
- To try the invite flow: as the platform owner, add a business. Copy the
  `/accept-invite#token=...` link the backend console prints, open it (a private window if you're
  logged in), set a password, then log in as that new admin.
- 5 wrong passwords lock an account for 15 minutes.

### Checks (same as CI)

In each of `backend/` and `frontend/`:

```sh
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
```

The frontend build needs `VITE_API_BASE_URL` set (from `frontend/.env` or the environment).
