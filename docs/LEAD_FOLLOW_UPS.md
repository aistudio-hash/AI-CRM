# Follow-ups of a lead

Migration `20270711000100_packages_follow_ups_lead_fields.sql` (after `20270709000300`; the same file has the packages and prices, `QUOTATION_CART_AND_PROPOSALS.md` "Packages and prices",
and the alternate phone, website and state of a lead, `PERSONAL_LEAD_SHEET.md`).

## What it does

A lead had one follow-up date and nothing else. It now has a list of follow-ups, each with a **date and time**, a **purpose** (call back, send details, demo, meeting or visit, quotation, price
discussion, payment, collect documents, general), **notes**, a **status** and **what happened**.

* **The Follow-ups tab of a lead** plans, changes and closes them. *Add result* asks how, what happened and the conversation notes, and can plan the next follow-up in the same step. *Not needed* cancels with
  an optional reason. Earlier follow-ups stay below with their result.
* **Leads › Follow-ups** is the work list over all leads the reader works on: Overdue, Today, Upcoming (with counts) and Closed (90 days), by purpose and, for a manager, by employee. Team Leads
  (Team Customers) and Sales Department Heads (Department leads) have it next to their list of leads. The Managing Director's department page has the same list, to read and open the lead.

| Status | Meaning |
| --- | --- |
| Planned | still to do; shown as **Overdue** once its time has passed (worked out, never stored) |
| Done | the customer was reached, or a message was sent |
| Not reached | no answer, busy, not reachable, wrong number |
| Cancelled | not needed any more |

## One date, kept in step

`customers.next_follow_up_at` stays **the** follow-up date that lists, dashboards, reminders and reports read. It is always the earliest planned follow-up (`private.lead_follow_up_sync`).
Many other places write that date (the lead form, a contact, a pitch, a field visit, a Telecaller, Crocodial). Nothing there changed; the trigger `customers_follow_up_upd` turns the date into a follow-up:

* a new date **moves** the follow-up planned for the old date;
* a new date that came with a contact or a pitch, when the old follow-up was due by today: that contact **was** the follow-up, so it is closed with what was said and the next one is planned;
* no date: the follow-up of the old date is cancelled.

The migration makes one planned follow-up from every date an open lead already has, and changes no lead. A lead that becomes a customer keeps its follow-ups for reading; they leave the Sales list.

## Who may do what

Reading: whoever may see the lead (`private.can_view_customer`). Planning and closing: whoever may work on it (`private.lock_accessible_customer`), while it is a lead or a potential customer and not with
Accounts. The list uses the same rule on each row. The table has RLS on and no grants. Every change is in the audit log (`FOLLOW_UP_PLANNED`, `FOLLOW_UP_CHANGED`, `FOLLOW_UP_CLOSED`) and planning, moving and
cancelling are in the timeline. The result goes into the contact history through `lead_interaction_add`, so a New lead becomes Contacted as with any contact.

## API and code

* `GET /pipeline/follow-ups?view=OVERDUE|TODAY|UPCOMING|CLOSED&ownerId&departmentId&purpose&page&pageSize`
* `GET`, `POST /pipeline/leads/:id/follow-ups`; `PATCH .../:followUpId`; `POST .../:followUpId/close`; `POST .../:followUpId/cancel`. Every change answers with the lead's list.
* A date must carry its time zone. A second click on the same time is refused (unique index).
* `shared/leadFollowUps.ts`, `LeadFollowUpService`, `LeadFollowUpRepository`, `src/components/leads/FollowUpPlanner.tsx`, `FollowUpForms.tsx`, `src/components/team-member/pipeline/FollowUpsView.tsx`, `LeadsWithFollowUps.tsx`.

## Rollout

The code works before the migration: the tab keeps the one date it had, the list says that a database update is needed. The older code works after it.

## Not changed (known limits)

* Sales performance and Sales motivation keep counting follow-ups from Crocodial and the pitch history. A follow-up closed on the lead counts there only as the contact it logs. Changing that is a scoring
  decision, not a technical one.
* The "Follow-up completion" report still reads the pitch history.
* Before this change the next action date of a **contact** was saved 5 hours 30 minutes late (`ENGINEERING_LEARNINGS.md` L-55). It is right from now on; dates saved earlier are not corrected.

## Tests

`supabase/tests/lead_follow_ups_test.sql` (also packages and the lead fields), the "Follow-ups, packages and prices" block of `api_integration.test.ts`, `ui_lead_follow_ups.test.mjs` (1280 and 390 px),
`ui_lead_workspace.test.mjs` (the tab on a database without the migration).
