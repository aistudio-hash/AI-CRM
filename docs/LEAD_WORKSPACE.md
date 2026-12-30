# Lead workspace and contact history

Migration `supabase/migrations/20270707000100_lead_interactions.sql` (needs `20270529000100_sales_stage_history.sql`, already on `main`; safe to run twice).
PR 3 of the plan in `docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md`. *verified* = seen in a test run; *decision* = chosen on purpose.

## The workspace

One workspace, `src/components/leads/LeadWorkspace.tsx`, on both screens that open a lead: the salesperson's own lead page (`EditLeadView`: My Leads, the board) and the lead pop-up of the heads,
managers and the Potential list (`CustomerQuickView`). Both show, for every customer that is not yet a customer (a lead, Potential, Onboarding or Lost):

* **eight facts** at the top: business, contact person, phone, assigned to, department, sales stage, lead source, next follow-up;
* **action buttons**: Call, WhatsApp (the phone's own app), Add interaction, Pitch product, Add package & price, Schedule demo, Add follow-up, Create quotation, Update stage. A button opens the tab
  that does it, with the form ready;
* **nine tabs**:

| Tab | Shows |
| --- | --- |
| Overview | the Sales stage section (`20270529000100_sales_stage_history.sql`) and the last conversation; on the lead page also the status steps, tag, "ready to buy" and the journey |
| Customer Information | the details, services, AI Website onboarding; on the lead page they are edited here (with the subscription); in the pop-up they are read, with payments and the delete button |
| Contact History | times contacted, last contacted, the form to log a contact, the list; conversations (lead page), WhatsApp status and Crocodial calls |
| Product Pitch | the services of interest and the pitch history (`20270528000100_sales_service_interest_pitch.sql`) |
| Packages & Pricing | the price versions (`docs/LEAD_PRICE_VERSIONS.md`) |
| Demos | the current or latest demo (`lead_demo_status`), and the CRM's own booking window (`BookDemoDialog`) |
| Follow-ups | the next follow-up (`customers.next_follow_up_at`), set or removed through the lead update (`PATCH /pipeline/leads/:id`), and the dates noted with contacts and pitches |
| Quotations | the lead's quotations (`quotation_list`); "New quotation" and "Open" use the Quotations screen's own editor, on top of the lead |
| Activity Timeline | every activity of the lead (`customer_activities`), with who did it |

A customer (lifecycle CUSTOMER) keeps the single page it had.

**Decisions.** The workspace adds no table, function or rule: every tab and button uses the API that already decides who may read or change what, and shows its refusal. So booking a demo keeps its
rule (Telecallers, field Sales Executives and Business Associates; anybody else reads the reason), a discount still needs its approval, and a price stays internal. While a lead is with Accounts the
actions the database refuses are off. Tabs with a form (Customer Information, Contact History, Product Pitch, Packages & Pricing) stay in place once opened, so a half-written note is not lost by looking
at another tab; the others are read again each time. "Save changes" on the lead page saves from any tab, says "Not saved yet" while there is something to save, and opens Customer Information when a field there is
refused. A save on a tab brings its effects (follow-up date, status, tag, timeline) into the page without touching what the person is typing. Escape closes the window on top only.

The tab strip is keyboard usable (arrow keys, Home, End), scrolls sideways on a phone and slides to the opened tab; each panel is labelled by its tab.

**Known limits.** A follow-up has a date but no purpose or status of its own (planned: stage 4 of the sales pipeline work). A booked or completed demo, a sent
quotation and a client's price request move the sales stage by themselves once `20270710000100` is run (docs/SALES_STAGE_HISTORY.md); the header shows it when the booking or the quotation is closed.

## Contact history

`lead_interactions`: one row per attempt to reach the lead: **how** (call, WhatsApp, e-mail, meeting, visit, other), **what happened** (connected, no answer, busy, not reachable, call back later,
wrong number, message sent, replied, met), the **notes** (3 to 2000 characters), the customer's **requirements** and **objections**, the **next action** and its date, who logged it and when.
It is **append-only** (no edit, no delete): a wrong entry is answered by a new one, so the history stays honest. The count and the last contact are worked out from the rows (no counters to keep in step).

`public.lead_interaction_add(lead, payload)`: SECURITY DEFINER; the caller must be allowed to work on the customer (`private.lock_accessible_customer`, the check the move to Potential
uses), else NOT_FOUND. Refused for a customer (their contacts are support tickets) and for a lead with Accounts for payment confirmation. Effects, all through existing columns:

* the timeline gets a `CONTACT_LOGGED` entry;
* a **connected** contact (connected, replied, met) moves a lead whose status is NEW to CONTACTED, and the sales stage follows (the stage follows the status, as that migration defines). Any other outcome changes nothing but the history;
* a **next action date** (must be in the future) becomes the lead's `next_follow_up_at`.

`public.lead_interactions_get(lead)`: the count, the last contact, whether the caller may log (`canLog`, the database's answer), and the last 50 entries; only for a customer the caller may see
(`private.can_view_customer`). The table has RLS on and no grants.

## API and code

* `GET` and `POST /api/v1/pipeline/leads/:id/interactions` (strict schema: an owner id or a lead status in the body is refused, 422; an empty optional box is "not given").
* `shared/leadInteraction.ts`, `server/services/LeadInteractionService.ts`, `src/components/leads/ContactHistoryTab.tsx`, `WorkspaceTabs.tsx`, `LeadWorkspace.tsx`, `FollowUpsTab.tsx`, `LeadQuotationEditor.tsx`, `src/components/team-member/pipeline/CustomerQuickView.tsx`, `LeadForms.tsx`.
* `GET /pipeline/customers/:id` also answers `departmentName`, and each activity `actorName` (null when the reader may not see that person).

## Rollout

The code works before the migration is run: the Contact History tab shows the database's "function not found" error; the other tabs and every existing screen are unaffected. Nothing is deleted;
no existing function is changed.

## Tests

`supabase/tests/lead_interactions_test.sql` (database: validation, status / stage / follow-up effects, count and last contact, who may read and log, direct table access refused, a customer refused),
the "Contact history of a lead" block of `api_integration.test.ts`, `lead_interaction.test.ts` (shapes), `ui_lead_workspace.test.mjs` (the nine tabs, facts and actions on both screens at 1280 and 390 px, keyboard, logging and refusals, edits kept across tabs, closed roles, a lead with Accounts, a customer keeps the single page).

## Not here

Product pitches already exist on `main`; price versions are a separate change (docs/LEAD_PRICE_VERSIONS.md); reports (the existing pipeline and Sales performance reports are enough unless a missing number is named). Existing call and WhatsApp logs (Crocodial, lead WhatsApp) are shown in the tab but are not copied into the new table.
