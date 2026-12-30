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

## Reminders (20270713000100)

`public.lead_follow_ups_remind` (service role only) runs on the 5-minute scheduled run (`server/automations/followUpReminders.ts`; the result is `followUps`), before the step that sends the pushes.

| Notification | When | To | Opens |
| --- | --- | --- | --- |
| `LEAD_FOLLOW_UP_DUE` | at its time, once; again if it is moved to another time. Several due at once are one notice | the owner of the lead: bell, and a push for who turned notifications on | the lead (one), nothing for several |
| `LEAD_FOLLOW_UPS_OVERDUE` | once a day, 10:00 to 12:00 on a working day, when follow-ups of earlier days are open | the owner of the leads: bell | nothing (it names Leads › Follow-ups) |

Only 8:00 to 21:00 India time: one due in the night is told at 8. Nothing for one more than 12 hours late, so the first run does not send the old ones. Not for a lead that is won or lost, or an owner who is not active.
The push has the business and the time, not the notes; tapping it opens the CRM, where the bell opens the lead. `lead_follow_ups.reminded_for` keeps the time that was told.

## Rollout

The code works before the migration: the tab keeps the one date it had, the list says that a database update is needed. The older code works after it.

## Not changed (known limits)

* **Sales performance** counts the contact history and these follow-ups from 1 January 2027 (docs/SALES_PERFORMANCE.md, "Contact history and follow-ups"; owner's decision of 30 Dec 2026). Before that day it counts
  follow-ups from Crocodial and the pitch history only.
* **Sales motivation** (daily points and notices) still counts follow-ups from Crocodial and the pitch history, and contacts from Crocodial, pitches, conversations and visits.
* Before this change the next action date of a **contact** was saved 5 hours 30 minutes late (`ENGINEERING_LEARNINGS.md` L-55). It is right from now on; dates saved earlier are not corrected.

## Tests

`supabase/tests/lead_follow_ups_test.sql` (also packages and the lead fields), the "Follow-ups, packages and prices" block of `api_integration.test.ts`, `ui_lead_follow_ups.test.mjs` (1280 and 390 px),
`ui_lead_workspace.test.mjs` (the tab on a database without the migration).
Reminders: `activity_report_follow_up_reminders_test.sql`, the whole-path block of `api_integration.test.ts`, `ui_lead_follow_ups.test.mjs` (the lead opens). **Not tested:** a real push on a real phone.
