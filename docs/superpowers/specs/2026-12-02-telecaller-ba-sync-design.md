# Telecaller ⇄ Business Associate: one lead, one demo, both dashboards

Migration: `supabase/migrations/20270327000100_telecaller_ba_sync.sql`. Feature doc: `docs/TELECALLER_BA_SYNC.md`.

## Why (root causes found in the existing code)

The data model already has one chain per lead: `customers` (the lead) → `ba_contacts` (`lead_id` unique; `telecaller_id`, `assigned_to`) → `ba_demos`. Both dashboards could read it. They did not agree because:

1. **No assignment unless someone converts.** A lead reaches a Business Associate only through *Convert* (call status must be *Interested*) or *Book demo*. Nothing connects a Telecaller to "their" Business Associate, so a freshly created Hot lead is invisible to the BA.
2. **Telecaller's My Demos filtered on `booked_by = me`** (`demo_bookings_mine`). A demo the Business Associate schedules (`ba_demo_save`, `booked_by` null) for a lead the Telecaller handed over never appeared. Reschedule / complete / cancel by the BA were invisible for the same reason.
3. **No lead-level demo status.** "Demo required" had nowhere to live before a `ba_demos` row exists, and the 10-step workflow of the request maps onto only 4 stored demo statuses.
4. **No notifications to the Telecaller** when the BA schedules / reschedules / completes / cancels (`ba_demo_save`, `ba_demo_status` never call `notify`), and **no navigation** for the `ba_contact` / `ba_demo` notification types.
5. **No Realtime** for `ba_contacts` / `ba_demos` (only `customers` and `notifications` are published); the BA pages load once.
6. BA overview cards miss hot/mediocre/cold, pending/today/completed/cancelled demos and pending follow-ups.

## Design (additive, backward compatible)

| Piece | Decision |
| --- | --- |
| Relationship | `telecaller_ba_links (telecaller_id pk, ba_id)` set by Super Admin / Department Head (`telecaller_ba_link_set`, `telecaller_ba_links_list`). Same department, active, `ba_eligible`. **No ids or e-mails in code.** A Telecaller without a link behaves exactly as today. |
| Assignment | `telecaller_lead_save` (create and update) calls `private.ba_sync_lead`: for a linked Telecaller it creates the single `ba_contacts` row (`on conflict (lead_id) do nothing`) and notifies the BA once. Existing *Convert* is untouched. |
| Demo status | `ba_contacts.demo_status` with the 10 workflow values (`DEMO_REQUIRED … FOLLOW_UP_REQUIRED`). The Telecaller sets `DEMO_REQUIRED` (new argument `p_demo_required` on a new function `telecaller_lead_demo_required`); the BA sets `PENDING / PROPOSED / CONFIRMED / FOLLOW_UP_REQUIRED` (`ba_demo_status_set`); a trigger on `ba_demos` derives `SCHEDULED / RESCHEDULED / COMPLETED / CANCELLED / CLIENT_NO_SHOW` from the one real demo row. There is never a second demo record. |
| Qualification | `customers.lead_temperature` stays the source (HOT / WARM / COLD). The screens call WARM **Mediocre**. One lead row, so Cold → Hot never duplicates. |
| BA reads | `ba_assigned_leads(...)` (leads + latest demo, filters, paging) and `ba_dashboard_metrics()`; both read the same rows, so cards and tables agree. |
| Telecaller reads | `telecaller_demos_list(...)` and `telecaller_demo_metrics()`: every lead where `ba_contacts.telecaller_id = me` or the lead is mine, with the canonical status and demo. |
| BA actions | Reuse `ba_demo_save` (schedule / reschedule), `ba_demo_status` (complete / cancel), `demo_client_no_show`, `ba_contact_update` (follow-up). New: `ba_demo_summary_add`, `ba_contact_touch` (Contact Client log). |
| Notifications | `private.notify_once` with dedupe keys. BA: new lead / demo required / qualification changed. Telecaller: demo scheduled / rescheduled / completed / cancelled / no-show. Types `ba_contact`, `ba_demo` (BA) and `tc_lead` (Telecaller) open the right page. |
| Realtime | Publish `ba_contacts`, `ba_demos`; BA pages use `listenToTables`; the Telecaller page listens to `notifications` (RLS already limits it to the recipient) and its own leads. Focus / visibility / `online` refetch covers reconnection. |
| Security | Every function is `security definer`, checks the caller (`private.require_*`); another BA gets `NOT_FOUND`; a non-Telecaller / non-BA gets `FORBIDDEN`. No new table grants. |

## Non-goals
Changing quotation, invoice, payment or incentive behaviour; changing the Convert flow; moving the Google Calendar integration.

## Tests
`supabase/tests/telecaller_ba_sync_test.sql` (access, assignment, no duplicates, status mapping, metrics, notifications dedupe), API block in `api_integration.test.ts`, unit tests for the status mapping, Playwright with two authenticated browser contexts.

## Rollout
One migration to run in the Supabase SQL editor (staging first). The new screens call new functions: before it runs they show the server's error banner and the old pages keep working.
