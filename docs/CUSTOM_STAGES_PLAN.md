# Custom pipeline stages: plan

PRD Phase 5 backlog item "custom fields and statuses" (statuses only here). Agreed 18 Dec 2026, not started.

## Goal

An admin can rename, recolour, add, reorder and retire the stages between New and the end of the pipeline
(for example "Site visit" or "Negotiation" for a real-estate team), in Settings. Reports, rules and the
agent app follow the business's own stages.

## The core idea: every stage has a fixed kind

Most of the code does not care what a stage is called. It cares whether a lead is **new**, **open**,
**won** or **lost**. Overdue and stale rules, distribution caps, follow-ups, the agent's queues and Won
value all work this way. So each stage gets a `kind`, the code keys off the kind, and admins only change
the stages themselves.

| Kind | How many        | Admin can                              | Today                |
| ---- | --------------- | -------------------------------------- | -------------------- |
| new  | exactly 1       | rename, recolour                       | New                  |
| open | 1 to 6, ordered | add, rename, recolour, reorder, retire | Contacted, Qualified |
| won  | exactly 1       | rename, recolour                       | Won                  |
| lost | exactly 1       | rename, recolour                       | Lost                 |

At most 9 stages, which keeps the funnel and the pill tabs readable on a phone. Lost reasons stay the
way to tell kinds of loss apart.

## Data

- `tenant.settings.stages: [{ key, label, kind, order, color, retired }]`.
  - `key` is a slug made once and never changed, so history and URLs stay valid when a stage is renamed.
  - `color` is picked from a fixed palette of 8 colours, each with a text colour that passes 4.5:1 on it.
- Every business gets the five current stages as defaults, **with today's keys** (`new`, `contacted`,
  `qualified`, `won`, `lost`). Existing `lead.status` values stay valid, so there is no data rewrite.
- `Lead.status` keeps the stage key. The Mongoose enum goes; the service checks the key against the
  tenant's stages.
- New `Lead.stageKind` (`new | open | won | lost`), stored with the status. A stage's kind never
  changes, so this is safe to store, and every `status: { $in: OPEN_STATUSES }` query becomes
  `stageKind: 'open' | 'new'` with an index. This touches slaRules, distribution, team, followUps,
  followUpEmails and reports.
- New `Lead.reachedStages: string[]`, the keys a lead has been in. This drives the funnel and replaces
  today's `qualifiedBefore` activity lookup.
- One backfill script sets `stageKind` and `reachedStages` from the current status plus the status-change
  history.

## Rules

- **Moves:**
  - New goes to any open stage.
  - An open stage goes to any later open stage (skipping is allowed), or to Won or Lost.
  - **Agents can move a lead back one open stage** (for example Negotiation back to Site visit).
    The move is logged in the lead's history like any other change.
  - Only admins can move a lead back further, or reopen a Won or Lost lead to the first open stage.
- **Logging a call or WhatsApp** on a New lead moves it to the first open stage (today: Contacted).
  First-contact time and the overdue rule stay tied to that first contact, not to a stage name.
- **Retiring a stage that still has leads:**
  - The admin picks where those leads move. One bulk move, audited.
  - Retired stages keep their label in history and old reports.
  - A stage with no leads and no history can be deleted outright.
- **Reordering** stages changes the funnel order only. "Reached" is worked out at report time from
  `reachedStages` against the current order.
- **Audit:** every stage change is written to the audit log.

## Reports

- **Funnel rows:** New, then each open stage in order, then Won. A lead counts on a row if the furthest
  stage it reached, in the current order, is that row or later. So a lead that jumped from Contacted to Won
  still counts as reaching any stage in between, like today.
- **"Where they are now":** one segment per stage, coloured with the stage's colour.
- **Unchanged:** drill-down links (`status=<key>`, `reached=<key>`), the CSV export (uses labels), and
  the leads filters, which list the tenant's stages.

## Frontend

- `lib/status.ts`: the hard-coded `STATUS_ORDER`, `STATUS_LABEL` and `STATUS_CLASS` become a
  `useStages()` hook fed by the session bootstrap, with one place to look up a label or colour.
- **Components:**
  - StatusBadge, the dashboard, drill-down and filters render from the hook.
  - Lead detail shows the allowed next stages as buttons.
  - The activity text falls back to the stored key for a deleted stage.
- **Agent My leads tabs** (New, Due, Open, Closed) are built on kinds, so they don't change.
- **New Settings tab "Pipeline":**
  - The stages in order, each with rename, colour, move up/down buttons (keyboard friendly, no drag
    library) and retire.
  - "Add stage" between New and Won, and a live funnel preview.
  - "Reset to default stages": brings back New, Contacted, Qualified, Won, Lost. Custom stages that
    still have leads go through the same "Move N leads to..." step first. Audited.
  - Retiring a stage that has leads opens a "Move N leads to..." dialog.

## Build order (each part is its own commit and leaves the app working)

1. **Model and backfill:**
   - Stages on the tenant, with defaults.
   - `stageKind` and `reachedStages` on leads.
   - Backfill script.
   - No visible change.
2. **Backend on kinds:**
   - Queries and rules move to `stageKind`, and moves are checked against the tenant's stages.
   - The funnel reads `reachedStages`.
   - The existing 286 tests must still pass with default stages.
3. **Stages API:**
   - `GET/PUT /settings/stages` and the retire-and-move endpoint, with validation (counts per kind,
     max 9, unique labels).
   - Audit log entries, Postman, and tests covering tenant isolation and every rule above.
4. **Frontend on stages:** the `useStages()` hook replaces the fixed lists everywhere, with no visual
   change for default stages.
5. **Pipeline settings tab:** the editor, retire dialog and funnel preview, with tests and screenshots
   at 1440px and 375px.

## Decisions (18 Dec 2026)

- Agents can move a lead back one stage. Further back, and reopening, stays admin-only.
- One Won and one Lost stage only. Won value and lost reasons tell them apart.
- Admins can reset to the default stages.
- Every list an agent picks from is set by the admin: stages (this plan), lead sources and lost
  reasons (already in Settings, Lists; agents pick a lost reason when they mark a lead Lost).

## Also agreed: agent notes visible to the admin

Ships on its own, before the stages work (small, no dependency on it).

- `Lead.lastNote: { text (first 140 chars), by, at }`, set when an agent adds a note. Backfill from the
  latest note in each lead's history.
- **Admin leads list:**
  - A note icon and a one-line preview of the latest note under the lead's name, with who wrote it
    and when.
  - Notes from the last 24 hours get a light highlight, so new ones stand out.
  - On phones the preview sits in the lead's card.
- **Lead drawer:** the latest note pinned under the contact panel; the full list stays in the history.
- **Filter:** "Has notes in the last 24h", added as a leads quick view.
- Tests: tenant isolation, an agent only adds notes on their own leads (unchanged), the preview is
  trimmed and plain text (no HTML).

Open: should "new" mean "in the last 24 hours" (simple, same for every admin) or "not yet opened by
this admin" (needs per-admin read tracking)? The plan uses 24 hours.
