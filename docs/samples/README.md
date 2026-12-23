# Sample import files

Use these with **Admin → Imports** (or `POST /api/v1/imports` in Postman).

| File | Rows | What it shows |
| --- | --- | --- |
| `leads-sample.csv` | 30 | Real-estate leads with mixed phone formats (`98765 43210`, `+91 …`, bare 10 digits), extra columns (Budget, Property Type) kept as extra fields, and 5 problem rows: no phone or email, a short phone number, a bad email, a duplicate phone inside the file, and a formula-looking name (`=HYPERLINK(…)`, stored as plain text and escaped in the report). Expect 26 imported (the formula row included), 3 invalid and 1 duplicate skipped. |
| `leads-coaching-clean.csv` | 12 | A clean file for a coaching business (Course as an extra field). Import it twice to see the duplicate policies: **Skip** skips all 12, **Update** updates them. |

Headers are matched automatically (Full Name → name, Mobile → phone, Lead Source → source, Remarks → notes); you can change the mapping before importing.

Excel files are not accepted yet: open them in Excel and use **File → Save As → CSV (UTF-8)**.
