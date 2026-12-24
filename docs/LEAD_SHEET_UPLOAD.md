# Upload Leads from Google Sheets

Migration `supabase/migrations/20270616000100_lead_sheet_upload.sql` (run after `20270615000100_job_role_choice.sql`; safe to run twice).
Plan and the wider Sales workspace: `docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md` (this is **PR 1** of it).

*Status of statements:* **verified** = seen in a test run; **decision** = chosen on purpose; **limit** = known and accepted.

## What it is

A Sales employee keeps leads in a Google Sheet and clicks **Amuwa CRM > Upload All New Leads** inside it. The leads go straight into the CRM; no Excel
file is downloaded and uploaded by hand. It is **not a second lead system**: each row is saved by the same database function as the Excel upload
(`lead_upload_rows` → `create_lead`), so the owner rule, the duplicate rule, the services check, the audit and the notifications are the ones that already exist.
The Excel / CSV upload is unchanged and stays one link away ("Use an Excel or CSV file instead") as the fallback.

## Who has it

The Upload Leads button of every Sales dashboard (`docs/LEAD_UPLOAD.md`), for the same people (`private.can_upload_leads()`): active Sales Team Members
(any Sales role), Team Leads and the Sales Department Head. Everyone else is refused by the database.

## The screen (Upload Leads > "Upload Leads from Google Sheets")

* Connection status (Connected / Not connected), **Last successful upload**, **Total uploaded leads**, **Successful**, **Failed**, **Duplicate** records,
  **Sync status** (result of the last upload), the key's last 4 characters, and the **upload history** (one line per click in the sheet).
* Steps and the column guide; **download the template** (an `.xlsx` to import into Google Sheets: *File > Import*).
* **Connect Google Sheet** makes a key and shows the Apps Script **once**; **Get a new script** replaces the key (the old script stops at once); **Disconnect**.

## The sheet

Columns (the script finds them by their headings, so they may be reordered): **Business Name\***, Contact Person, **Phone Number\***, Alternate Phone Number,
Email, Website, Address, City, State, Country, Industry, **Interested Service\***, Lead Source, Remarks, Department, Assigned Employee Email, Assigned Team Lead Email;
the script adds **Import Status**, **CRM Lead ID**, **Import Date**, **Error Message** and a hidden **CRM Import Key**. A blank sheet gets the headings by itself.

* **Interested Service is required** although the request's column list did not have it: the CRM's lead rule needs at least one service (it is how a lead is made
  in Add Lead). **Decision:** keep the rule; the column is in the template.
* Contact Person becomes the lead's customer name (empty = the business name); Business Name is the company. Industry → business type; City → city; Lead Source
  as in Add Lead. **Limit (decision for PR 1):** Alternate Phone, Website, Address, State and Country have no column on a lead yet, so they are saved as lines in the
  lead notes ("Alternate phone: ...") instead of changing the hot `create_lead` function.
* **Department** and **Assigned Team Lead Email** are for information: the lead goes to the department and team of its **owner** (existing trigger), and the
  Team Lead is the owner's own. They are never used as permission.

### Menu (Amuwa CRM)

Connect to Amuwa CRM (checks the key, says who you are connected as) · Validate Leads (marks rows Ready / Invalid, nothing sent) · Preview Leads · Upload Selected Rows ·
**Upload All New Leads** · Check Upload History · View Failed Rows.
Upload shows `SUCCESS: n leads uploaded. FAILED: n leads. DUPLICATES: n leads.` and, for every failed row, its real error. Import Status values: Ready, Invalid, Uploaded, Duplicate, Failed.
Before sending, the script checks Business Name, Phone (10-digit Indian mobile, +91 / 0 allowed), Interested Service and the e-mail formats; blank rows are skipped.
Rows already **Uploaded** or **Duplicate** are not sent again by *Upload All New Leads*; **Failed / Invalid** rows are, after the person fixes them.

## Security (the request's list)

| Requirement | How |
| --- | --- |
| Secure server-to-server authentication, no shared credentials | A per-person key `crmls_<43 chars>`: only its SHA-256 hash is stored (plus the last 4 characters), shown once, revocable, one ACTIVE per person. Sent as `Authorization: Bearer ...`; no cookies. A malformed key (or a customer-sheet `crmss_` key) is refused before the database is asked. |
| No service-role key or CRM secret in Apps Script | The script holds only this person's upload key and the CRM address. Test: the generated script contains no `service_role` / Supabase text. |
| Authorization is the connected person, never the spreadsheet | `lead_sheet_apply` (service role only) sets the JWT claims **for that transaction only** to the key's owner, then calls `lead_upload_rows`. An owner who is suspended, or who can no longer upload, is refused. |
| Employee e-mail in the sheet is only a request | "Assigned Employee Email" is resolved and then checked by `private.can_assign_customer_owner`: a Team Member only themselves, a Team Lead their own members, the Department Head a Sales employee of their department. Anything else makes that row *Invalid*; the lead is never given to somebody else instead. A name instead of an e-mail is refused by the API (422). |
| Idempotency, no duplicates on a repeated upload | The script writes a random **import key** into each row before the first send. `lead_sheet_rows (connection, import key)` records a CREATED row; sending it again returns **ALREADY** with the same CRM Lead ID and creates nothing. A fixed row (same key, was Invalid) is created. The same phone / e-mail under a new key is a **Duplicate** by the existing rule. |
| Rate limits and batches | At most 100 rows a request (the script batches by itself); 30 requests a minute per key and 120 per address; one upload at a time per sheet (row lock, `CONFLICT` for a second); on HTTP 429 the script waits and retries 3 times. |
| Audit trail | `LEAD_SHEET_CONNECTED` / `_DISCONNECTED` audit rows; every request is a `lead_upload_batches` row (kind `SHEET`) with the existing `LEAD_UPLOAD_COMPLETED` audit and per-row results (`lead_upload_rows`), and a `lead_sheet_runs` row. |
| No RLS bypass | RLS is on for the three new tables with no grants; the only entry is the service-role function, which acts as the person. The existing tables and policies are unchanged. |

## API

| Call | Who | Purpose |
| --- | --- | --- |
| `GET /lead-sheet`, `POST /lead-sheet`, `DELETE /lead-sheet` | the signed-in employee | status / connect or replace the key (returned once) / disconnect |
| `POST /api/v1/integrations/lead-sheet/upload` | the sheet (Bearer key) | `{ uploadId, sheetName, scriptVersion, rows: [{ r, importKey, businessName, ... }] }` → `{ results: [{ row, importKey, outcome, leadId, message }], summary }` (outcome: CREATED, ALREADY, DUPLICATE, INVALID, FAILED) |
| `GET /api/v1/integrations/lead-sheet/status` | the sheet (Bearer key) | key check, who it is connected as, totals, history |

Code: `shared/leadSheet.ts` (columns, schema, row mapping), `server/services/LeadSheetService.ts`, `src/lib/leadSheetScript.ts`, `src/components/leads/LeadSheetPanel.tsx`,
`LeadUpload.tsx` (the dialog opens on Google Sheets).

## Rollout

The code works before the migration is run: the Upload Leads screen shows the error from the missing function and the Excel / CSV upload still works. Run the migration, then
each employee connects their sheet. Nothing is deleted; the one change to an existing object is `lead_upload_batches.file_type` allowing the value `SHEET`.

## Tests

`supabase/tests/lead_sheet_upload_test.sql` (database), the "Upload Leads from Google Sheets" block of `api_integration.test.ts` (HTTP), `lead_sheet_upload.test.ts` (key,
schema, row mapping and the Apps Script run against a simulated sheet), `ui_lead_upload.test.mjs` (the screen at 1280 and 390 px).

## Not in this PR (see the plan)

The 11-stage `sales_stage`, the lead workspace tabs, pitch and price versions, demos / follow-ups / quotation tabs and the reports are PR 2 to 6. A shared Google template link needs
the company's Google account to publish a sheet: the page offers the template file instead. Verified against a **simulated** Google Sheet only: a real Apps Script run needs a person with a Google account.
