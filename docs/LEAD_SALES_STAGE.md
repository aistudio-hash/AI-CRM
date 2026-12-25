# The 11-stage Sales pipeline

Migration `supabase/migrations/20270617000100_lead_sales_stage.sql` (run after `20270616000100_lead_sheet_upload.sql`; safe to run twice).
PR 2 of the plan in `docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md`. *verified* = seen in a test run; *decision* = chosen on purpose.

## Stages

NEW → ASSIGNED → CONTACTED → PITCH IN PROGRESS → INTERESTED → DEMO SCHEDULED → DEMO COMPLETED → QUOTATION SENT → NEGOTIATION → WON, or LOST at any point.
Stored as codes in `customers.sales_stage` (`PITCH_IN_PROGRESS`, ...); labels in `shared/leadStage.ts`.

## It does not replace the existing columns (decision)

`lifecycle_stage` (LEAD / POTENTIAL / ONBOARDING / CUSTOMER / LOST) and `lead_status` (NEW / CONTACTED / INTERESTED / READY_TO_BUY) still drive every existing
screen, count, report, tag and automation, unchanged. `sales_stage` sits beside them and a trigger (`customers_sales_stage`) keeps them in step:

* A new lead is `NEW`. Giving a `NEW` lead to someone else makes it `ASSIGNED`.
* When the lead status or lifecycle changes by an existing flow, a stage that still agrees with it is **kept** (PITCH IN PROGRESS fits the statuses CONTACTED and INTERESTED,
  the three demo / quotation stages fit CONTACTED to READY_TO_BUY, NEGOTIATION fits INTERESTED, READY_TO_BUY, Potential and Onboarding); otherwise the stage is worked out from
  the two columns (`private.sales_stage_derive`). Moving to Potential gives NEGOTIATION.
* **WON is never set by hand.** It is set when the customer becomes `CUSTOMER`, i.e. after the Accounts verification of the payment and onboarding. The screen and
  `set_lead_sales_stage` refuse it.
* Rows from before the migration keep `sales_stage` empty; their stage is worked out when read (no mass update of `customers`).

## Moving a lead by hand

`public.set_lead_sales_stage(lead, stage, reason)`: only for a **lead** (or a lost lead, to reopen it) the caller may work on (`private.lock_accessible_customer`, the check
the move to Potential uses; anyone else gets NOT_FOUND). It sets the stage and, when the current lead status does not fit the new stage, the lead status that does
(NEW/ASSIGNED → NEW; CONTACTED, PITCH → CONTACTED; the rest → INTERESTED). It refuses a lead with Accounts for payment confirmation, and a customer past the lead stage
(Potential / Onboarding / Customer: their stage follows the payment flow).
**LOST needs a reason** (3 to 500 characters) and sets `lifecycle_stage = LOST` and `loss_reason`. Moving a lost lead to another stage reopens it (a lead again, the
reason cleared; the history keeps it).

## History

`lead_stage_history` (from, to, reason, MANUAL / AUTO, who, when): every change, manual or automatic. A person's move is also on the lead's timeline (`customer_activities`, type
`STAGE_CHANGED`, with the reason) and in the audit log (`LEAD_STAGE_CHANGED`); an automatic move is only in the history (the status or payment change that caused it already has
its own timeline entry). The table has RLS on and no grants; `lead_sales_stage_get(lead)` returns the stage, whether the caller may move it, and the last 100 entries,
only for a customer the caller may see.

## API and screen

* `GET /api/v1/pipeline/leads/:id/stage` and `POST /api/v1/pipeline/leads/:id/stage` `{ stage, reason? }` (strict; `WON` and an owner id are refused, 422).
* The customer pop-up (`CustomerQuickView`) shows **Sales stage**: the current stage, the 11 stages, "Move to" with a note (a reason is required for Lost), and the history. A customer
  past the lead stage shows a short explanation instead of the control. Code: `src/components/leads/LeadStageCard.tsx`, `server/services/LeadStageService.ts`.

## Rollout

The code works before the migration is run: the stage card shows the database's "function not found" error and nothing else on the page changes. Nothing is deleted; no existing
function is changed. After the migration every lead gets its stage from then on (older rows are derived when read).

## Tests

`supabase/tests/lead_sales_stage_test.sql` (database: stages, ASSIGNED, who may read / move, WON refused, LOST reason and reopen, history, timeline, audit, Potential and WON, rows
from before), the "11-stage Sales pipeline" block of `api_integration.test.ts`, `lead_stage.test.ts` (shapes), `ui_lead_stage.test.mjs` (the card at 1280 and 390 px).

## Not here

The tabbed lead workspace, contact history, pitch and price versions, demo / follow-up / quotation tabs and the reports (PR 3 to 6) and **setting the stage from the demo and
quotation flows** (for now a person moves DEMO SCHEDULED / QUOTATION SENT themselves; wiring those flows is part of PR 5).
