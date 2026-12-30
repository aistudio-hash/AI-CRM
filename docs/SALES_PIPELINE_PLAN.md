# Sales pipeline, lead assignment, service selection and Google Sheets upload: audit and plan

Status marks: **verified** (read in the code or seen running), **decision**, **proposal** (not built), **open question**. Written 19 Dec 2026.
The request came as one large specification (nine parts). It is built in several small pull requests, each working on its own
(`AGENTS.md` section 8). Hand-over for the next session: the status table in section 4 and the open questions in section 5.

## 1. Audit: what the CRM already has (verified)

| Requirement | What exists | Where |
| --- | --- | --- |
| A lead | A `customers` row: `lifecycle_stage` LEAD, POTENTIAL, ONBOARDING, CUSTOMER, LOST and `lead_status` NEW, CONTACTED, INTERESTED, READY_TO_BUY. Customers are hard-deleted. | `LEADS_ONBOARDING.md` |
| Create a lead | `public.create_lead(fields, services[])` (security invoker; the ownership triggers decide department, team and attribution). | `20261022000100_dashboard_v2_leads_onboarding.sql` |
| Owner / hierarchy | `private.transfer_head_for`, `transfer_ceo_for`, `direct_lead_of`, `can_assign_customer_owner`; a reassignment is audited (`CUSTOMER_REASSIGNED`). No separate assignment-history table. | `20270503000250_employee_transfer.sql` |
| Bulk upload (Excel / CSV) | `/lead-uploads`, `lead_upload_*` functions, `lead_upload_batches` / `lead_upload_rows`, duplicate rule, partial success, failed-rows download. | `LEAD_UPLOAD.md` |
| Google Sheet import of customers | an Apps Script generator and `sheet_sync_*` (Support customers, not leads). | `CUSTOMER_SHEET_SYNC.md` |
| Service catalogue | `crm_services` (21 services in 4 groups, `code`, name, group) and `customer_services` (which services a lead wants). **No packages, quantities, pitch dates or responses.** | `20261007000300_lead_lifecycle_onboarding.sql` |
| Prices | `service_prices` (unit price, GST, max discount) and standard quotations (DRAFT, FINAL, SENT, ACCEPTED, REJECTED, EXPIRED) with discount approval. | `QUOTATIONS.md` |
| Activity history | `customer_activities` (immutable rows). No stage history. | |
| Follow-up | `customers.next_follow_up_at` (one date); telecaller follow-ups; `member_follow_ups`. | |
| Demo | the demo pipeline (telecaller books, Business Associate gives). | `DEMO_PIPELINE.md` |
| Conversion | POTENTIAL, onboarding, send to Accounts (payment confirmation), Support handover; all in database functions. | `LEADS_ONBOARDING.md`, `CLIENT_ONBOARDING_JOURNEY.md` |
| Notifications | `private.notify(...)`, `notifications` table. | |
| External API | The Sales Automation API (read) and its Managing Director screen. | `SALES_AUTOMATION_API.md` |

Not there: service **packages**, a per-service interest/pitch/quote/purchase record, pitch history, stage history, the 11-stage board, a
website column, a priority column, lead reports by service / package / lost reason, and the bulk endpoint for an external sheet.

## 2. Phases (each its own pull request; each must work with the old code and the old database)

1. **Google Sheets bulk upload** (this change): `POST /sales-automation/leads/bulk` (+ preview, history, failed rows), the lead-upload permission per
   key, the Apps Script, tests and docs. Reuses the Upload Leads checks and history tables; no new lead system. See `SALES_LEADS_SHEETS_UPLOAD.md`.
2. **Interest and pitch** (proposal): `lead_service_interests` (lead, service, status: INTERESTED / QUOTED / PURCHASED / ACTIVATED, package, price,
   billing frequency, quantity or duration, remarks, who and when), `service_packages` (catalogue extension, additive), `lead_pitch_history`
   (append only: date, customer response, interest level, follow-up, next action, quotation and demo status). A "Customer Interest and Sales Pitch"
   section on the lead. `customer_services` stays as the list the onboarding checklists read.
3. **Stages and follow-ups** (proposal): `lead_stage_history` (append only: from, to, who, when, reason) and the 11-stage board mapped onto the
   existing values (section 3); LOST needs a reason, WON needs the sale details.
4. **Board, filters, lead profile, reports and notifications** (proposal): cards, Kanban, table, employee-wise and department-wise views with the
   requested filters; reports (conversion by employee / department / CEO, service and package interest, follow-up completion, lost reasons, source
   performance, import history); notifications for assigned, reassigned, follow-up due, demo, quotation, won and lost through `private.notify`.
5. **WON conversion** (proposal): see decision 2 below.

## 3. Decisions (proposed; **the owner has not answered the two questions in section 5**)

1. **Stages are a view, not a second status system.** The 11 stages (NEW LEAD, ASSIGNED, CONTACTED, PITCH IN PROGRESS, INTERESTED, DEMO SCHEDULED, DEMO
   COMPLETED, QUOTATION SENT, NEGOTIATION, WON, LOST) are stored as a new nullable stage on the lead and mapped onto the existing values so that
   today's dashboards, counts and Accounts flows do not change: NEW LEAD, ASSIGNED, CONTACTED, PITCH IN PROGRESS, INTERESTED = `LEAD` with
   `lead_status` NEW / NEW / CONTACTED / CONTACTED / INTERESTED; DEMO SCHEDULED to NEGOTIATION = `POTENTIAL`; WON = the existing move to onboarding;
   LOST = `LOST`. Every move writes `lead_stage_history`.
2. **WON never skips Accounts.** WON calls the existing conversion (move to onboarding, then send to Accounts for payment confirmation, then Support
   handover) with the same lead id, owner and attribution. It never marks a customer onboarded, never creates a second customer, never changes the owner.
3. **Interested, quoted, purchased and activated are four states of one row** per (lead, service); "activated" is written by the existing Support
   handover, not by Sales.
4. **Bulk-upload actor.** The integration acts as the department's Sales Department Head for the transaction (as the customer sheet sync does), so the
   ownership rules are the existing ones. A lead with no Assigned Employee stays with that Department Head.

## 4. Status

| Phase | State |
| --- | --- |
| Audit | done (section 1) |
| 1. Sheets bulk upload | built; tests: SQL `sales_leads_bulk_upload_test.sql`, unit `sales_leads_bulk_unit.test.ts` (rules, CSV, the Apps Script against a fake sheet and CRM), API block in `api_integration.test.ts`, browser test of the screen switch. Not run: the real Google Apps Script runtime, a real Google Sheet, the live database. |
| 2. Interest and pitch | built (see `SALES_SERVICE_INTEREST_PITCH.md`): packages, per-service interest, pitch history, two sections on the lead page. Tests: SQL `sales_service_interest_pitch_test.sql` (72 checks), API block in `api_integration.test.ts`, browser `ui_lead_interest_pitch.test.mjs`. Not built: a screen for the Managing Director to manage packages (API only), the sections on the Potential page, interests in the Sales Automation API and in reports (Phase 4). |
| 3. Stage history and the 11 stages | built (see `SALES_STAGE_HISTORY.md`): computed stage, append-only history, lost reasons, a Sales stage card on the lead page. Tests: SQL `sales_stage_history_test.sql` (139), API block in `api_integration.test.ts`, browser `ui_lead_stage.test.mjs`. Deviates from decision 1: a stage change never moves a lead to Potential. |
| 4a. Overview and stage board | built (see `SALES_PIPELINE_BOARD.md`): summary cards, filters, Kanban / table / employee-wise / department-wise on the Sales Team Member and Managing Director (Wabastore Sales) lead pages. Tests: SQL `sales_pipeline_board_test.sql` (140), API block, browser `ui_stage_board.test.mjs`. Not on the Team Lead / Department Head dashboards yet. |
| 4b. Reports | built (see `SALES_PIPELINE_REPORTS.md`): nine reports (conversion per employee / department / CEO, service and package interest, follow-up completion, lost reasons, lead sources, Sheets imports) in a Reports tab beside the board. Tests: SQL `sales_pipeline_reports_test.sql` (141), API block in `api_integration.test.ts`, browser `ui_sales_reports.test.mjs`. Not on the Team Lead / Department Head dashboards yet; no export. |
| 1b. Google Sheet per employee | built (see `PERSONAL_LEAD_SHEET.md`): a personal key, the *Amuwa CRM* menu, the Upload Leads from Google Sheets window. Tests: SQL `personal_lead_sheet_test.sql`, unit `personal_lead_sheet.test.ts`, API block, browser `ui_lead_upload.test.mjs`. Not run: Google's own Apps Script runtime. |
| 4c. Notifications | built (see `LEAD_FOLLOW_UPS.md`, Reminders): a planned follow-up is told when it is due, the overdue ones once a morning. Lead assigned, upload summary, demos, quotation approval, client's answers, payment and onboarding notices existed. Not built (decision): a notice to the Team Lead for each lost lead or overdue follow-up; they have the list and the reports |
| 5. WON conversion | the existing Accounts workflow is kept: Won follows the verified payment, never a click. The whole path from the Google Sheet to onboarding is one block of `api_integration.test.ts` ("the whole path") |

## 5. Open questions for the owner

1. Is decision 1 (stages as a mapped view; `lead_status` and `lifecycle_stage` unchanged) acceptable?
2. Is decision 2 (WON goes through the existing move to onboarding and Accounts) what is wanted?
3. Should the Google Sheet upload be per **key** (now) or also per employee (each employee uploads their own leads with their own login)? Per key is
   built because a sheet cannot hold a login safely.
   **Answered (December 2026): also per employee.** The key is kept in the person's own Google user properties, not in the sheet (`PERSONAL_LEAD_SHEET.md`).
