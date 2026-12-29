# Sales leads from a Google Sheet (bulk upload through the Sales Automation API)

Migration: `supabase/migrations/20270527000100_sales_leads_bulk_upload.sql` (safe to run twice; run it **after** `20270518000100_sales_automation_api.sql`).
Script: `docs/sales-sheets/AmuwaCrmLeadUpload.gs`. Template headings: `docs/sales-sheets/lead-upload-template.csv`.
This is phase 1 of the plan in [SALES_PIPELINE_PLAN.md](SALES_PIPELINE_PLAN.md). The read endpoints are in [SALES_AUTOMATION_API.md](SALES_AUTOMATION_API.md).

> This is the upload with one key per **department**. Each employee's own Google Sheet is described in [PERSONAL_LEAD_SHEET.md](PERSONAL_LEAD_SHEET.md).

## 1. What it is (and is not)

A person fills a Google Sheet; a menu **Amuwa CRM > Upload leads** checks the rows with the CRM, shows what would happen, and after a confirmation
sends them. It is **not a second lead system**: a row becomes a lead exactly as an *Upload Leads* row does (`docs/LEAD_UPLOAD.md`): the same
checks (`private.lead_upload_evaluate`), the same duplicate rule, the same `public.create_lead`, the same ownership triggers (department and team
follow the owner; revenue attribution is fixed at insert) and the same history tables (`lead_upload_batches`, `lead_upload_rows`).

The script talks **only** to the CRM's Sales Automation API over HTTPS with an integration key (`sak_...`). It never connects to the database and
holds no database or service-role key. The key lives in the user's own Google properties, not in the sheet or the script.

## 2. Who can do what

| Step | Who |
| --- | --- |
| Switch **lead upload** on or off for a key | the Managing Director only (Super Admin > Automations > Sales API > *Allow lead upload*; `PATCH /sales-automation/integrations/:id/lead-upload`). **Off for every key until switched on**: a key made before this feature stays read only. |
| Use the key to upload | whoever holds that key; the key only reaches the departments the Managing Director ticked for it |
| Who owns the lead | the employee named in *Assigned Employee Email*; with none, the **Sales Department Head** of the row's department (the same as a Department Head's own *Add Lead*, "Myself") |

## 3. How a row is decided (all in the database; nothing here trusts the sheet)

1. **The key** is checked (active, not expired) and must have lead upload switched on.
2. **The department** of the row (*Department* column: slug, name or id; empty = the key's only department) must be one of the key's departments.
   Anything else, known or unknown, gets the same answer: "this integration key may not upload leads into this department" (nothing is revealed about
   other departments). This is the **cross-department block**.
3. The database then **acts, for this one transaction, as the Sales Department Head of that department** (as the customer sheet sync acts as the person
   who connected the sheet). So the existing rules apply unchanged: the owner must be an **active employee of a Sales team of that department**
   (`private.can_assign_customer_owner`), never a Support/HR employee, never somebody from another department, never replaced by somebody else when
   the name is wrong. A department with no active Sales Department Head refuses its rows with that reason.
4. **Fields**: Customer Name and Business Name required; mobile a real 10-digit Indian mobile (+91 / 0 allowed, stored as 10 digits); e-mail valid
   (stored lower case); WhatsApp as the mobile; address up to 500 characters; a source that is empty becomes *Other*. The website is kept in the lead's
   notes as `Website: ...` (the CRM has no website column; adding one is a later phase). *Interested Services* is **optional** here (the sheet template
   has no service column; the Add Lead form still requires one); names or codes from the catalogue, separated by `;`.
5. **Duplicates**: the existing rule (`private.find_duplicate_customer`): the same e-mail, or the same last 10 digits of the mobile, **in the same
   department**, in any stage; also a mobile or e-mail twice in the same request. A duplicate is reported, **never created and never changes the existing
   record**.
6. **Each row is its own sub-transaction**: a row that fails leaves nothing half-made and does not stop the others (**partial success**).
7. **Recorded** for every created lead (`lead_upload_rows.detail.assignment`): owner, department, team, Team Lead, Department Head, CEO, the integration
   (creator), "created via Google Sheets" and the time. The lead's own history says "Imported from Google Sheets (<integration>, batch <id>)". The
   owner gets one summary notification and each Team Lead one summary (the existing upload notifications).

## 4. Idempotency (a retry never creates a lead twice)

Every request carries a `batch_id` (8 to 64 letters, digits, `-`, `_`). The first answer for `(key, batch_id, department)` is stored with the rows.
The same `batch_id` with the same rows returns **that answer** (`"replayed": true`) and creates nothing; the same `batch_id` with **different** rows is
refused (`409 CONFLICT`). Two requests at the same moment for one department run one after the other (an advisory lock shared with *Upload Leads*).
The script builds the `batch_id` from the rows themselves, so a second click or a retry after a network error is safe. The same people sent under a
**new** `batch_id` are duplicates, not new leads.

## 5. Endpoints (base: `https://<crm>/api/v1/sales-automation`, header `Authorization: Bearer sak_...`, JSON)

| Method and path | Purpose |
| --- | --- |
| `POST /leads/bulk/validate` | The preview: the same checks, **saves nothing**. `batch_id` optional. |
| `POST /leads/bulk` | The upload (1 to 500 leads per request). |
| `GET /leads/bulk?page=&limit=` | The import history of **this key** (never another key's, never a manual upload). |
| `GET /leads/bulk/:import_id` | One import: its counts and every row with its result and, for a created lead, who owns it. |
| `GET /leads/bulk/:import_id?format=csv` | The rows that were **not** created, as a CSV to fix and send again (formula-safe). |

Request (`leads[].row` is the row number in the sheet, unique in the request; unknown fields are refused, so an owner id or a department id cannot be sent):

```json
{
  "batch_id": "sheet-4f1c0b7e2a6d49d3b8e1",
  "file_name": "June leads",
  "leads": [
    { "row": 2, "customer_name": "Asha Rao", "business_name": "Rao Traders", "mobile": "+91 98765 43211", "whatsapp": "98765 43212",
      "email": "asha@example.com", "city": "Pune", "business_address": "1 Main Road", "business_category": "Retail", "lead_source": "Google Sheet",
      "assigned_employee_email": "meera@example.com", "department": "Sales One", "website": "www.rao.example.com", "notes": "wants a demo",
      "interested_services": "AI_CRM; Starter Package" }
  ]
}
```

Answer (`200`; `data.results` has one entry per row, in any case of partial failure; `status` is `CREATED`, `DUPLICATE`, `INVALID`, `FAILED`, or `READY` in a preview):

```json
{
  "success": true,
  "message": "Leads processed: 1 created, 1 duplicate, 1 not created.",
  "data": {
    "dry_run": false, "replayed": false, "batch_id": "sheet-4f1c0b7e2a6d49d3b8e1",
    "summary": { "rows": 3, "created": 1, "ready": 0, "duplicates": 1, "invalid": 1, "failed": 0 },
    "imports": [ { "import_id": "…", "department_id": "…", "department_name": "Sales One", "status": "COMPLETED", "total": 3, "created": 1, "duplicates": 1, "invalid": 1, "failed": 0 } ],
    "results": [
      { "row": 2, "status": "CREATED", "lead_id": "…", "lead_code": "CUS-01234", "assignment": { "owner_name": "Meera", "team_lead_id": "…", "department_head_id": "…", "ceo_id": "…" } },
      { "row": 3, "status": "DUPLICATE", "message": "Already in the CRM: Old Lead (lead). The existing record was not changed.", "duplicate_of": "…" },
      { "row": 4, "status": "INVALID", "message": "Enter a 10-digit mobile number (with or without +91)." }
    ]
  }
}
```

Errors: `401` no / wrong / disabled / expired key; `403` the key may not upload leads; `409` the `batch_id` was used with different rows;
`422` the request is malformed (not JSON, unknown field, more than 500 leads, a row number twice); `413` the body is over 1 MB; `429` the key's quota
(`rate_limit_per_minute`) or the upload quota (30 upload requests a minute per key); `503` the migration has not been run yet.

```bash
curl -s -X POST "$CRM/api/v1/sales-automation/leads/bulk/validate" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"leads":[{"row":2,"customer_name":"Asha Rao","business_name":"Rao Traders","mobile":"9876543211"}]}'
```

## 6. The Google Sheet and the script

Template (row 1 of a tab named **Leads**; the order of the columns does not matter, the headings do; `*` = required):

| Col | Heading | Rule |
| --- | --- | --- |
| A | Customer Name * | up to 200 |
| B | Business Name * | up to 200 |
| C | Mobile Number * | real Indian mobile, 10 digits (+91 / 0 allowed) |
| D | WhatsApp Number | same rule |
| E | Email | valid address |
| F | City | up to 120 |
| G | Business Address | up to 500 |
| H | Business Category | up to 120 |
| I | Lead Source | empty = *Other* |
| J | Assigned Employee Email | an active employee of a Sales team of the department; empty = the Department Head keeps the lead |
| K | Department | name or short name; empty if the key covers one department |
| L | Website | kept in the notes |
| M | Notes | up to 5000 |
| N | Interested Services (extra, optional) | catalogue names or codes, separated by `;` |
| O to Q | CRM Status, CRM Message, CRM Lead ID | written by the script |

Install (once per sheet, a few minutes):

1. Open the sheet > **Extensions > Apps Script**; delete the sample code; paste all of `docs/sales-sheets/AmuwaCrmLeadUpload.gs`; **Save**; reload the sheet.
2. **Amuwa CRM > Connection settings**: the CRM address (`https://<crm>/api/v1/sales-automation`) and the key the Managing Director gave you. Google asks
   you to allow the script once (it asks for this sheet and for "connect to an external service").
3. **Amuwa CRM > Set up the "Leads" tab** (writes the headings), then **Test the connection** (shows the departments of your key).
4. Fill the rows. **Amuwa CRM > Upload leads**: the CRM checks every row (nothing saved), the script shows *ready / duplicate / invalid* with the first
   problems, you press **Yes**, the rows go in chunks of 200, and each row's result is written to the sheet. **Check leads only** does just the check.
5. Fix the rows that are not *Created* and run it again: rows already *Created* are never sent again.

Limits: 5,000 new rows per run. If a run is cut short (6-minute Google limit, a lost connection) run it again: nothing is created twice.
To replace a key: the Managing Director makes a new key (the old one stops at once) and each user repeats step 2.

## 7. Security

* The key is a bearer secret: only its SHA-256 hash is stored; it is shown once; **lead upload is a separate permission** the Managing Director grants
  per key and can withdraw at once (the next request is refused).
* Department, owner and creator are decided by the database from the key and the Department Head; the request cannot name an id, a role or a department outside the key.
* Every request is in `sales_automation_audit` (counts, batch id, never the rows or the key); the integration, rows and results are in the import history.
* The CSV of failed rows writes any cell that starts with `=`, `+`, `-`, `@` as text.
* The script has no database address and no service key; the API's service-role key stays on the CRM server.

## 8. Rollout

1. Merge and deploy the code. Before the migration is run the new endpoints answer `503`/`404` and the screen hides the switch; nothing else changes.
2. The owner runs `supabase/migrations/20270527000100_sales_leads_bulk_upload.sql` in the Supabase SQL editor (idempotent). It changes **no existing
   behaviour**: two backward-compatible changes in `lead_upload_evaluate` (a service optional only while the bulk function sets a transaction setting;
   WhatsApp and address carried into the fields), additive columns on `lead_upload_batches` / `lead_upload_rows`, and the new functions.
3. The Managing Director switches **Allow lead upload** on for the key of the team that will upload.

## 9. Known limits

* Duplicates are checked **within the department** (the CRM's rule), not across departments.
* Website, WhatsApp-as-a-separate-contact and priority are not new CRM fields yet (website goes to the notes): see the plan, phase 2.
* A department's rows are all refused until it has an active Sales Department Head.
* The sheet's rows are checked on the CRM side; the script does not validate (so the CRM's message is always the truth).
