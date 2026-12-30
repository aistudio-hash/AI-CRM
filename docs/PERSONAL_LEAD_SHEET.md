# Upload Leads from Google Sheets (each employee's own sheet)

Migration: `supabase/migrations/20270709000200_personal_sheet_own_names.sql` (safe to run twice; run it **after** `20270527000100_sales_leads_bulk_upload.sql`).
**Do not run `20270709000100_personal_lead_sheet.sql`**: it is the first form of the same migration, replaced by this one, and it stops on a database that has the older version (§8).
Screen: **Upload Leads** in the Lead section of every Sales dashboard. The file upload ([LEAD_UPLOAD.md](LEAD_UPLOAD.md)) stays, behind *Upload a file instead*.

## 1. What it is

A Sales employee connects their own Google Sheet once. After that, **Amuwa CRM > Upload All New Leads** in the sheet sends the new rows to the CRM, and
each row shows its result: *Uploaded* with the CRM Lead ID (`CUS-01234`), *Duplicate*, or *Failed* with the reason.

There are now three ways to add many leads. All three use the same checks (`private.lead_upload_evaluate`) and the same history (`lead_upload_batches`):

| | Who connects | Leads are saved as | Doc |
| --- | --- | --- | --- |
| Google Sheet, personal | every employee who may upload leads | that employee | this file |
| Excel / CSV file | the same employees | that employee | [LEAD_UPLOAD.md](LEAD_UPLOAD.md) |
| Google Sheet, department key | the Managing Director hands out a key per department | the Sales Department Head | [SALES_LEADS_SHEETS_UPLOAD.md](SALES_LEADS_SHEETS_UPLOAD.md) |

## 2. How an employee sets it up

1. **Upload Leads** in the CRM. *Open a new Google Sheet*, or download the template and open it with File > Import.
2. *Copy the script*. In the sheet: Extensions > Apps Script, delete what is there, paste, Save, reload the sheet.
3. *Get my key* in the CRM and copy it. In the sheet: Amuwa CRM > Connect to Amuwa CRM, paste the key. Google asks once to allow the script.
4. Fill one lead per row; Amuwa CRM > Upload All New Leads.

| Menu item | What it does |
| --- | --- |
| Connect to Amuwa CRM | asks for the key, checks it with the CRM, says whose key it is. An empty sheet gets the headings |
| Validate Leads | checks the required columns and formats in the sheet; sends nothing |
| Preview Leads | asks the CRM what would happen (new and for whom, duplicate, wrong) and saves nothing; the first 500 new rows |
| Upload Selected Rows / Upload All New Leads | sends rows that are not uploaded yet, 100 per request |
| Check Upload History | the totals and the last uploads, from the CRM |
| View Failed Rows | the rows to correct, with the reason |

## 3. The columns

Business Name and Phone Number are required. Columns may be in any order; missing optional columns are fine.

| Column | Where it goes |
| --- | --- |
| Business Name, Phone Number, Email, Address, City, Industry, Lead Source, Remarks | the lead's own fields (Industry = business type) |
| Contact Person | the lead's name; empty: the Business Name |
| Alternate Phone Number, Website, State | the lead's own fields (`customers.alternate_phone`, `website`, `state`, migration 20270711000100). Also lines in the notes and `personal_sheet_rows.details`, as before; leads uploaded earlier have them in the notes only |
| Country | a line in the lead's notes, and `personal_sheet_rows.details` |
| Interested Service | optional; a service name or code; several with `;` |
| Assigned Employee Email | empty: the lead is the uploader's. Otherwise the existing owner rule decides (`private.can_assign_customer_owner`): a member keeps their own leads, a Team Lead gives to their team, a Department Head to their Sales teams |
| Department, Assigned Team Lead Email | never used to decide anything. If filled, they must be the ones the lead really gets, else the row fails and says which one is right |
| Import Status, CRM Lead ID, Import Date, Error Message | written by the script |
| CRM Import Key (hidden) | written by the script; see section 5 |

## 4. Security

* **The key** (`crmls_` + 32 random bytes) is made by the API and shown once. The database keeps its SHA-256 hash and last 4 characters. One active key per
  person; a new one replaces the old one at once; *Disconnect* cancels it.
* **The key is not in the script or the sheet.** It is typed into a prompt and kept in the person's own Google *user properties*, so a copied or shared sheet does
  not carry it. Known limit: whoever can edit the sheet can also edit its script. Give edit access to people you trust.
* **The upload acts as the owner of the key**, for one transaction (`private.personal_sheet_act_as`): the same row-level rules, owner rule, triggers and audit as if they
  had uploaded a file. The key can only add leads and read that person's own upload totals.
* It is checked on **every** request: an unknown, replaced or cancelled key, a suspended employee, or one who no longer works in Sales is refused.
* `personal_sheet_apply` and `personal_sheet_check` can be called by the server only (service role). Both tables have row-level security and no grants.
* An owner id is not part of the request (the schema is strict). An e-mail in the sheet is a request, not a permission.
* 60 requests a minute per key; one upload per key at a time (a second one gets `CONFLICT`); at most 5,000 leads per upload.

## 5. No lead twice

* Before anything is sent, the script writes a random key into each row's hidden column. `personal_sheet_rows` remembers by (person, key) what became of it: a row
  that made a lead returns that lead again, also with a new key, a new sheet, or after the lead was deleted in the CRM.
* A request sent again because its answer was lost gets its first answer.
* A **copied** row brings the hidden key along. The script gives the copy a new key; the database, too, treats a known key with another phone number as a new lead.
* The usual duplicate check applies on top: a mobile number or e-mail already in the CRM is a *Duplicate* and the existing record is not changed.

## 6. History and notifications

One click in the sheet is one line in `lead_upload_batches` (`file_type = 'GOOGLE_SHEET'`, `source = 'GOOGLE_SHEETS'`, `integration_id` empty), however many
requests it takes. The last request closes it with the existing `lead_upload_finish`: one summary to each employee who was given leads and to each Team Lead,
and the audit entry `LEAD_UPLOAD_COMPLETED`. An upload that was cut short is closed by the person's next one. Connecting and disconnecting are audited
(`LEAD_SHEET_CONNECTED`, `LEAD_SHEET_DISCONNECTED`).

## 7. Endpoints

| | |
| --- | --- |
| `GET /api/v1/lead-sheet` | the signed-in person's connection, totals and last 15 uploads |
| `POST /api/v1/lead-sheet` | a new key (the only answer that holds it) |
| `DELETE /api/v1/lead-sheet` | cancel the key |
| `POST /api/v1/integrations/lead-sheet/upload` | the sheet: `{ uploadId, sheetName, last, preview, rows }` with `Authorization: Bearer <key>` |
| `GET /api/v1/integrations/lead-sheet/status` | the sheet: whose key it is, totals and history |

## 8. Before the migration has run

The window says that a database update is needed and still offers the file upload. Nothing else changes.

A database may have run the older version of this feature (`20270616000100_lead_sheet_upload.sql`, on `staging` only, never on `main`). This migration runs there too: its tables and functions have names of
their own (`personal_sheet_*`), so `lead_sheet_connections`, `lead_sheet_rows` and `lead_sheet_runs` stay as they are. A key made with that version does not work here: the person clicks *Get my key* once.

## 9. Tests

`supabase/tests/personal_lead_sheet_test.sql` (database), `personal_lead_sheet.test.ts` (rules, and the script against a simulated sheet and CRM), a block in
`api_integration.test.ts`, `ui_lead_upload.test.mjs` (1280 and 390 px). **Not tested:** the script inside Google's own Apps Script, and a real Google Sheet.

## 10. Known limits

* The *Sheets imports* report counted department-key uploads only until migration `20270713000100`; it now lists these uploads too, with the employee's name.
* The script is a copy in each sheet: a later version must be pasted again.
