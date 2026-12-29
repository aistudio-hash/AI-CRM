# Lead workspace and contact history

Migration `supabase/migrations/20270707000100_lead_interactions.sql` (needs `20270529000100_sales_stage_history.sql`, already on `main`; safe to run twice).
PR 3 of the plan in `docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md`. *verified* = seen in a test run; *decision* = chosen on purpose.

## The workspace

Opening a lead (the customer pop-up of every Sales list) now shows tabs, for every customer that is not yet a customer (a lead, Potential, Onboarding or Lost):

| Tab | Shows |
| --- | --- |
| Overview | the Sales stage section (`20270529000100_sales_stage_history.sql`), the key facts, services and the last conversation |
| Customer | all the details, AI Website onboarding, payments and the delete button |
| Contact History | times contacted, last contacted, the form to log a contact, the list; WhatsApp status and Crocodial calls |
| Demo | the lead's current or latest demo (status, time, Business Associate, service, language, why that Business Associate), read only, from `GET /demo-pipeline/leads/:id/demo` (`lead_demo_status`) |
| Quotations | the lead's quotations (number, revision, status, approval, total, who and when), read only, from `GET /quotations?customerId=` (`quotation_list`) |
| Timeline | every activity of the lead (`customer_activities`) |

A customer (lifecycle CUSTOMER) keeps the single page it had. **Decision:** a tab is added only when its data exists. Demo and Quotations read what the demo pipeline and the quotation screens already hold; they add no table or function, so nothing needs to be run, and booking, rescheduling, making, approving and sending stay in those screens (a discount cannot skip its approval from here). There is no Follow-ups tab: the next follow-up shows in Overview and is set by the contact history, and `main`'s follow-up tables belong to their owner. The tab strip is keyboard usable (arrow keys, Home, End), scrolls sideways on a phone,
and each panel is labelled by its tab.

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
* `shared/leadInteraction.ts`, `server/services/LeadInteractionService.ts`, `src/components/leads/ContactHistoryTab.tsx`, `WorkspaceTabs.tsx`, `src/components/team-member/pipeline/CustomerQuickView.tsx`.

## Rollout

The code works before the migration is run: the Contact History tab shows the database's "function not found" error; the other tabs and every existing screen are unaffected. Nothing is deleted;
no existing function is changed.

## Tests

`supabase/tests/lead_interactions_test.sql` (database: validation, status / stage / follow-up effects, count and last contact, who may read and log, direct table access refused, a customer refused),
the "Contact history of a lead" block of `api_integration.test.ts`, `lead_interaction.test.ts` (shapes), `ui_lead_workspace.test.mjs` (tabs, keyboard, logging and refusal at 1280 and 390 px, a customer keeps the single page).

## Not here

Product pitches already exist on `main`; price versions are a separate change (docs/LEAD_PRICE_VERSIONS.md); a Follow-ups tab; reports (the existing pipeline and Sales performance reports are enough unless a missing number is named). Existing call and WhatsApp logs (Crocodial, lead WhatsApp) are shown in the tab but are not copied into the new table.
