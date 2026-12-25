# Backlog

Work deliberately left out of a phase, with the reason. Pick items up in a later phase.

| Item | Why it waits | Notes |
| --- | --- | --- |
| Excel import (safe parser) | `exceljs` 4.4.0 (last release, 2024) fails `npm audit --audit-level=high` (Zip Slip in `unzipper`) and has open advisories for crashes and prototype pollution when loading crafted `.xlsx` files; legacy `.xls` needs SheetJS, whose npm build has an unfixed prototype-pollution CVE (fixed builds only on its own CDN). | Until then `.xlsx` / `.xls` are refused with `IMPORT_INVALID_FILE` and the hint "Excel files: open in Excel and use File → Save As → CSV (UTF-8)". Options: a small reader on `fflate` + the sheet XML with row/size caps, or a maintained parser once one passes the Version Safety Rule. Parse in a worker thread with resource limits. |
| Follow-up email reminder 15 min before (FUP-3) | Phase 1.5 covers the in-app notification only. | Needs a per-agent email opt-out setting. |
| Daily 9:00 follow-up summary email (FUP-4, P1) | P1. | Business time zone. |
| Import mapping templates (IMP-2) | Not in phase 1.6. | Save / reuse a mapping per business. |
| Undo an import within 24 h (IMP-8, P1) | P1. | Only if none of its leads has been worked. |
| Import files in object storage | Not needed: files wait in MongoDB until processed (DEPLOYMENT_NOTES section 5). | Only if uploads ever take too much database space. |
| Weighted distribution (DIST-6, P1) | P1. | |
| Phone/WhatsApp OTP login | Needs an SMS provider (e.g. MSG91 or Twilio) and TRAI DLT registration (sender ID and message templates) before any SMS can reach Indian numbers. | Phone numbers are already stored in E.164 and unique across Scoop (AUTH-11), so OTP can be added on top of the phone login. Rate-limit OTP sends per phone and per IP; codes hashed, 5-minute expiry, single use. |
