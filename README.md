# Scoop

Scoop is a multi-tenant CRM for managing business leads, teams, assignments and reporting.

## Live application

- [Open Scoop](https://scoop-demo-iota.vercel.app)
- [Alternate production URL](https://scoop-tapas-6f3b.vercel.app)

New business registrations require email verification and platform-owner approval.

## Features

- Separate Platform Owner, Business Admin and Agent roles
- Lead capture, assignment, status tracking and activity history
- Team and business management
- CSV lead import and report exports
- Dashboards, trends and operational reports
- Real-time updates
- Tenant-scoped access controls, secure sessions and audit logging

## Technology

- **Frontend:** React, TypeScript, Vite and Tailwind CSS
- **Backend:** Node.js, Express and TypeScript
- **Database:** MongoDB Atlas with Mongoose
- **Deployment:** Vercel (frontend), Render (API)

## Run locally

**Requirements:** Node.js (version in `.nvmrc`), npm and MongoDB.

1. Install dependencies:

   ```bash
   npm --prefix backend ci
   npm --prefix frontend ci
   ```

2. Create local environment files from `backend/.env.example` and `frontend/.env.example`. Set the required values for your local MongoDB and API connection. Never commit real `.env` files or secrets.

3. Start the API and frontend in separate terminals:

   ```bash
   npm --prefix backend run dev
   npm --prefix frontend run dev
   ```

   The API runs on `http://localhost:5000` and the frontend on `http://localhost:5173`.

## Checks

Run from each project directory:

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

## Project documentation

- [Product requirements](docs/SCOOP_PRD.md)
- [Project blueprint](docs/PROJECT_BLUEPRINT.md)
- [Deployment notes](docs/DEPLOYMENT_NOTES.md)
- [Security checklist](docs/SECURITY_CHECKLIST.md)

## Security

Environment files, credentials, private keys and production data must stay out of Git. Frontend variables prefixed with `VITE_` are included in the public browser bundle and must never contain secrets.
