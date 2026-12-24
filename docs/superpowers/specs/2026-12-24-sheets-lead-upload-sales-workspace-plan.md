# Google Sheets lead upload and the Sales lead workspace: audit and plan

Status: **proposal, nothing built yet.** Written from reading the code on `staging` (24 Dec 2026). Statements marked *verified* were read in the code
or its docs; everything under "Plan" is a proposal for the owner to approve (`AGENTS.md` §8).

## 1. Audit (Phase 1)

| # | Asked | What exists (verified) | Reuse |
| --- | --- | --- | --- |
| 1 | Upload Leads screen | `src/components/leads/LeadUpload.tsx` (586 lines), shown in every Sales dashboard's Lead section (`docs/LEAD_UPLOAD.md`) | Replace the screen's front; keep its history and results parts |
| 2 | Excel/CSV import | `shared/leadUpload.ts`, `server/services/LeadUploadService.ts`, `LeadUploadRepository.ts`, migration `20270104000100_lead_bulk_upload.sql`: 100 rows a request, per-row sub-transaction, `lead_upload_rows` (a row is recorded once), advisory lock per department, duplicate rule `private.find_duplicate_customer`, batch id on `customers.lead_upload_batch_id`, summary notifications | **All of it.** Sheets rows go through the same database function, so rules cannot drift |
| 3 | Lead schema and APIs | A lead is a `customers` row (`lifecycle_stage` LEAD → POTENTIAL → ONBOARDING → CUSTOMER / LOST; `lead_status` NEW / CONTACTED / INTERESTED / READY_TO_BUY), made by `public.create_lead`. `customer_activities` is the timeline. `crm_leads` is only the inbound queue | Yes. No second lead table |
| 4 | Pipeline stages | The two columns above, plus lead tags and call/demo status that follow calls and demos (`20270505000100_lead_progress_from_calls_and_demos.sql`) | Map; see §3 decision A |
| 5 | Assignment | `private.can_assign_customer_owner` (Team Member: self; Team Lead: own members; Department Head: a Sales employee of the department); owner decides team and department by trigger | Yes. Email column is resolved to a person, then checked by this rule |
| 6 | Products and services | `crm_services` (catalogue), `customer_services`, `catalog_packages`, `service_prices` (`20270520000100`, `20270521000100`, `20270522000100`) | Yes |
| 7 | Quotation and pricing | `docs/QUOTATIONS.md`: numbered quotations (QT-YYYY-NNNNN), GST, DRAFT → FINAL → SENT → ACCEPTED / REJECTED / EXPIRED, revisions, **discount approval by the CEO enforced by trigger**, proposals and negotiations (`quotation_proposals`, `quotation_negotiations`) | Yes. Employees create quotations here; the new price versions feed them, never bypass approval |
| 8 | Conversion and Accounts | `record_customer_payment` → `start_customer_onboarding` → Accounts verification → CUSTOMER; documents; send to Accounts dialog | Yes, unchanged. "WON" is this flow |
| 9 | Google Sheets and Apps Script | **Support "CRM Sync" for customers** (`docs/CUSTOMER_SHEET_SYNC.md`): per-person key `crmss_...`, only the SHA-256 hash stored, shown once, revocable; a generated Apps Script (`src/lib/sheetSyncScript.ts`); `POST /api/v1/integrations/customer-sheet/sync`; the database function runs **as the person who connected the sheet**; rate limit per key and IP; run log. Also the read-only Sales Automation API (`docs/SALES_AUTOMATION_API.md`) | **This is the pattern to copy.** It already meets the security list in the request |
| 10 | Auth, RLS, permissions | RLS on `customers` by owner → team → department; `private.can_upload_leads()`; service-role-only functions for integrations | Unchanged |

Also exists: Demo pipeline (`BookDemo`, `docs/DEMO_PIPELINE.md`), BA follow-ups and `customers.next_follow_up_at`, Crocodial call events, lead WhatsApp, lead tags.
**Not found:** per-lead product pitch records, price versions with revision history, a Sales "lead workspace" with the tabs asked for, an 11-stage field, a loss reason on leads.

## 2. Plan (several small pull requests; each works alone, each into `staging`)

**PR 1: Google Sheets upload (Phases 2 to 4, 5).** The core of the request.
- *Data:* `lead_sheet_connections` (one ACTIVE per person; key hash + last 4; same shape as `customer_sheet_connections`), `lead_sheet_runs` (who, when, counts, per-row results = the audit trail). Nullable new `customers` columns only where the template needs them and none exists (alternate phone, state, country, industry, address: checked first; if absent they go to new nullable columns, never into notes).
- *API:* `POST /leads/sheet-connect` and `DELETE` (signed in, audited), `GET /leads/sheet-status` (connection, last upload, history, totals), and `POST /api/v1/integrations/lead-sheet/upload` with `Authorization: Bearer crmls_...` (no cookie). Max 100 rows a request, 12 requests a minute per key, per-IP flood limit.
- *Database:* `lead_sheet_apply(key_hash, batch_id, rows)` (service role only): finds the active connection, refuses a revoked key or a person no longer allowed, sets the JWT claims **for that transaction only to the connecting person**, then calls the existing `lead_upload` chunk function. So RLS, ownership, duplicate and assignment rules are the ones the Excel upload already has. **Authorization is the key's owner. The "Assigned Employee Email" column is only a request to give the lead to someone, checked by `can_assign_customer_owner`; a refusal marks that row failed.** No service-role key, no shared secret in the sheet.
- *Idempotency:* the script writes a hidden "CRM Import Key" (random UUID) per row once; the server uses `sheet:<connection>:<key>` as the row's stable import id (`lead_upload_rows`), so a repeated upload returns the same CRM Lead ID and creates nothing. Phone/e-mail duplicates are the existing rule (reported as DUPLICATE).
- *Apps Script* (built by the page with the CRM address and the key, like `sheetSyncScript.ts`): menu **Amuwa CRM** with the 7 items asked; validation of required fields, phone and e-mail formats before any call; writes Import Status, CRM Lead ID, Import Date, Error Message; summary dialog "SUCCESS / FAILED / DUPLICATES" with each failed row's real error. Template columns exactly as listed; the template is offered as a downloadable `.xlsx` to import into Google Sheets and a "copy the sheet" instruction (a live Google template link needs a Google account of ours: **owner input needed**).
- *Screen:* "Upload Leads from Google Sheets": connect, instructions, copy script, status, last upload, history, totals (uploaded / successful / failed / duplicate). The Excel/CSV upload stays behind a small "Use an Excel or CSV file instead" link (it is the tested fallback and Telecaller/other flows rely on it); the primary path becomes the Sheets one.
- *Tests:* database (key refused after revoke, suspended owner, department access, duplicate, repeated upload, wrong-team assignee), API (bad key shape, rate limit, 101 rows), unit (script validation, key hashing), browser (screen states).

**PR 2: Pipeline stage + history (Phase 10).** One new `customers.sales_stage` text (11 values) kept in step with the existing columns by one function; every change writes `customer_activities` (who, when, from, to). LOST needs a `loss_reason`. **WON cannot be set by hand: it is set when Accounts verification makes the customer CUSTOMER** (so payment verification and onboarding approvals cannot be skipped).

**PR 3: Lead workspace + contact history (Phases 6, 11).** Tabbed lead page (Overview, Customer, Contact History, Product Pitch, Packages & Pricing, Demos, Follow-ups, Quotations, Timeline), built on `customer_activities`; new `lead_interactions` (call outcome, notes, requirements, objections, next action) only if `customer_activities` cannot hold them.

**PR 4: Pitch + pricing versions (Phases 7, 8).** `lead_pitches` (append-only history; pitched ≠ quoted ≠ purchased ≠ activated, each its own record) and `lead_price_versions` (versions + `lead_price_revisions`: who, old, new, when, reason). Totals computed **in the database** (base − discount = taxable; GST; final), validated; discounts above what the user may give go through the existing approval, never around it.

**PR 5: Demos, follow-ups, quotations tab (Phase 9).** Use the existing demo pipeline, follow-ups and quotations; this PR is mainly the tabs and "Create quotation from the chosen packages".

**PR 6: Reports (Phase 12).** Counts from the real tables (uploaded, assigned, contacted, pitched, demos, quotations, won/lost, conversion, revenue), Sales ownership kept separate from Support.

## 3. Decisions needed from the owner

- **A. Stages.** The CRM today has LEAD/POTENTIAL/ONBOARDING/CUSTOMER/LOST + lead_status. Recommended: add the 11-stage `sales_stage` as above and keep the existing columns working (no existing screen or report changes). Alternative: map only, with no new column (the 11 stages are then computed and cannot hold PITCH IN PROGRESS / NEGOTIATION).
- **B. Order.** Recommended: PR 1 first (what employees will use at once), then 2 to 6.
- **C. Excel upload.** Kept as a fallback link (recommended) or removed.
- **D. Google template.** We cannot publish a Google Sheet from this repository; the page offers an Excel template to import into Google Sheets, plus the script. A shared Google template link needs the company's Google account to publish it.

## 4. Risks and what is not changed

Migrations are run by hand later; every PR works before its migration is run (the screen shows "not set up yet"). Nothing is deleted. Sales Automation API, Customer Sheet Sync and the Excel upload are untouched. No policy is weakened.
