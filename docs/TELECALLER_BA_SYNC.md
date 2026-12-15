# Telecaller ⇄ Business Associate: one lead, one demo, both dashboards

Design: `docs/superpowers/specs/2026-12-02-telecaller-ba-sync-design.md`. Migration: `supabase/migrations/20270327000100_telecaller_ba_sync.sql` (paste the whole file into the Supabase SQL editor; safe to run again; changes no existing data).

## What it does

A Telecaller and a Business Associate (BA) read **the same rows**: the lead (`customers`), the contact that hands it to a BA (`ba_contacts`, one per lead) and the demo (`ba_demos`). Nothing is copied between dashboards, so they cannot disagree.

1. **Link.** The Super Admin or the Department Head links a Telecaller to a BA of the same department (*Demo setup → Telecaller → Business Associate*, or `PATCH /telecaller/ba-links/:telecallerId` with `{ "baId": "<uuid>" }`, `null` removes it). It is a row in `telecaller_ba_links`; no id or e-mail address is in the code, so it works for any Telecaller and BA.
2. **Hand-over.** When a linked Telecaller saves a lead (new or changed), the lead goes to the linked BA at once: one `ba_contacts` row per lead (a unique key, so Cold → Hot never duplicates), and the BA gets one notification. A Telecaller **without** a link works as before (the *Convert* button).
3. **Demo required.** The Telecaller presses **Demo required** on a lead. The lead's `demo_status` becomes *Demo Required* and the BA is told: "New Hot Lead received from QA Telecaller. Demo coordination required." Without a link, the department's least-busy BA is used (the same rule as *Convert*).
4. **The BA coordinates.** *Assigned Leads* and *Demo Management* (BA dashboard) list the leads. Actions: View Lead, Contact Client, Schedule Demo, Reschedule Demo, Cancel Demo, Join Google Meet, Mark Demo Done, Mark Client No-show, Add Demo Summary, Schedule Follow-up (see "The Business Associate's three demo statuses" below).
5. **The Telecaller follows.** *My Demos* shows every one of their leads with a demo status, the BA, the date, the time and the Meet link. Each step the BA takes is a notification to the Telecaller.

## One demo status, ten values

`ba_contacts.demo_status`, shown on both dashboards.

| Status | Who or what sets it |
| --- | --- |
| Demo Required | the Telecaller |
| Demo Pending, Demo Proposed, Demo Confirmed, Follow-up Required | the BA (*Confirmed* only for a scheduled demo; *Pending / Proposed / Follow-up* only when no demo is scheduled) |
| Demo Scheduled, Demo Rescheduled, Demo Done (stored DEMO_COMPLETED), Demo Cancelled, Client No-show | **the demo itself**: a trigger on `ba_demos` derives them, whoever saves it (BA screen, Book demo, the demo runtime) |

A lead that already has demos gets its status once when the migration runs. The existing demo statuses (`SCHEDULED / RESCHEDULED / COMPLETED / CANCELLED`, and `no_show`) are unchanged; this is a mapping on top, not a second demo record.

**Qualification.** The database stores `HOT / WARM / COLD`. The BA and My Demos screens and the notifications call `WARM` **Mediocre**. The Telecaller's own lead form keeps the word *Warm*, because the rest of the CRM uses it.

## Cards

| BA dashboard (`GET /ba/metrics`) | Counts |
| --- | --- |
| Total Assigned Leads | contacts assigned to the BA |
| Hot / Mediocre / Cold | those contacts by the lead's qualification |
| Pending Demos | demo status Required, Pending or Proposed |
| Upcoming Demos | scheduled or rescheduled demos that have not ended |
| Today's Demos | scheduled, rescheduled or completed demos today (India time) |
| Completed / Cancelled Demos | demos with that status |
| Pending Follow-ups | not-completed contacts with a follow-up date due, or the status Follow-up Required |

Telecaller (`GET /telecaller/demo-metrics`): Total Leads (their leads), My Demos (their leads that have a demo status), and the split by waiting / scheduled / completed / cancelled. The cards and the tables are computed from the same rows.

## Live updates

`ba_contacts` and `ba_demos` are added to Supabase Realtime (RLS-filtered: a BA receives only their own). The BA pages listen to them through the shared channel (`src/lib/realtimeShared.ts` via `useLiveReload`). A Telecaller cannot read `ba_contacts`, so their pages listen to their own `notifications` rows instead: every BA step sends one. Every page also reloads when the tab is shown again, the window is focused or the network comes back, so a dropped connection catches up and a refresh, or a new sign-in, shows the same data.

## Notifications (one per event; `notify_once` dedupe keys)

| To | When | Opens |
| --- | --- | --- |
| BA | a new lead from a linked Telecaller; demo required; the qualification really changed | Assigned Leads / Demo Management on that lead |
| Telecaller | demo scheduled, rescheduled, completed, cancelled, client no-show; BA set Pending / Proposed / Confirmed / Follow-up | My Demos on that lead |

Saving a lead again without a change sends nothing. A client no-show of a demo the same Telecaller booked is announced by the existing demo runtime, not twice.

## Who can see what

Every function checks the caller in the database. A BA reads and changes only contacts assigned to them (another BA gets *not found*; the tables return no rows); a Telecaller sees only their own leads' demos; a Telecaller cannot open BA pages and a BA cannot open Telecaller pages; a Support member can open neither. Heads and the Super Admin keep their existing read access to contacts.

## Known limits

* A demo handed back to another Business Associate (`demo_hand_back` / the re-match sweep) changes the demo's Business Associate but not the contact's. The new Business Associate runs it from Demo Schedule and may add the summary; the Assigned Leads list and the cards count by the contact, so they stay with the contact's Business Associate.
* A change that only moves a demo's end time (not its start) does not notify the Telecaller.
* The Telecaller cannot read `ba_contacts`, so their pages reload from their own notifications (every status change sends one) and when the tab is shown again.
* A lead that is reassigned to another Telecaller takes its demo news with it: notifications and My Demos follow the lead's current owner.

## The root cause this fixes

* A lead reached a BA only through *Convert* (call status *Interested*) or *Book demo*; nothing connected a Telecaller to their BA.
* *My Demos* listed only `booked_by = me` (`demo_bookings_mine`), so demos the BA scheduled for a lead never appeared there, and neither did a reschedule, completion or cancellation by the BA.
* "Demo required" had no place to live before a demo row exists.
* `ba_demo_save` / `ba_demo_status` never notified the Telecaller; `ba_contact` / `ba_demo` notifications had no page to open.
* `ba_contacts` / `ba_demos` were not on Realtime; the BA pages loaded once.

## Setting it up for staging / production

1. Run `supabase/migrations/20270327000100_telecaller_ba_sync.sql` in the Supabase SQL editor (staging first).
2. As Department Head or Super Admin: *Demo setup → Telecaller → Business Associate*, choose the BA for each Telecaller, Save.
3. **Existing leads.** Linking does not move leads the Telecaller saved earlier (that would flood the BA). Open the lead and press **Save changes** (or *Convert*), and it is handed over; the database refuses a second contact.
4. Google Meet links and e-mail invitations come from the existing Google Calendar and e-mail integration (`ba_demos` is mirrored to *Meetings*). On the test site, invitations obey the staging guard (`docs/TESTING_ENVIRONMENT.md`): only testers' addresses receive anything.

## Tests

`supabase/tests/telecaller_ba_sync_test.sql` (database: link, hand-over, no duplicates, status mapping, notifications, cards, access), `telecaller_ba_sync.test.ts` (unit: words, routing, validation), the "Telecaller ⇄ Business Associate synchronisation" block of `api_integration.test.ts`, `ui_book_demo.test.mjs` (My Demos at phone width) and `supabase/tests/e2e/run-telecaller-ba-sync.sh` (two signed-in browsers, Realtime, screenshots).

## Hand-overs go to Business Associates only (migration 20270411000200, December 2026)

The owner decided on 6 December 2026 that only Business Associates give demos. Since this migration:

* A Telecaller hand-over (Convert, the automatic hand-over through a Telecaller link, "Demo required", a reassignment) can only be given
  to a **Business Associate** (`private.ba_handover_eligible`). Sales Executives (Sales Team Members with no Sales role) are no longer
  picked, offered, linked or accepted. Members of the unified departments (International, Reseller) keep the earlier rule.
* A Sales Executive keeps every hand-over they already hold and keeps working it (contact, notes, quotations, scope documents, demos):
  `private.ba_eligible` and `private.is_business_associate` are unchanged.
* Managers move those hand-overs: the Sales Department Head's Business Associate list and the Sales Team Lead's Team Members page show
  "Hand-overs held by Sales Executives" with a Reassign button (`GET /ba/held-by-sales-executives`,
  `public.ba_contacts_held_by_sales_executives()`; Super Admin: all, Department Head: their department, Team Lead: their team).
  A Team Lead can move one only to a Business Associate of their own team, as before.
* An existing Telecaller link to a Sales Executive is no longer used; the hand-over falls back to the department's least busy Business
  Associate when one is asked for. Nothing in the data was changed or deleted.

## Hand-over details for the Business Associate's research (migration 20270425000100, December 2026)

Proposals P2 to P4 of `docs/BA_TELECALLER_INTEGRATION.md` Part 2, built for the Telecaller dashboard. The research is only as good as what the
lead carries, so the Telecaller can now give the BA what the research reads:

* **City and Type of Business** in the Telecaller's *Add Lead* / *Edit lead* form (also the BA's own Leads page, which uses the same form).
  Stored in `customers.city` and `customers.business_category` through the existing `telecaller_lead_save`; the type of business is one of
  `AI_WEBSITE_BUSINESS_TYPES`. `private.telecaller_lead_json` now returns `city` and `businessCategory`. An edit sends them only when they
  were changed, so a lead read before the migration runs (no `city` in the answer) is never cleared by saving it.
* **Website, Instagram and requirements**: in the *Convert* dialog, and through **Client details** on any lead that is already with a BA (the
  only way for a linked Telecaller, whose leads are handed over automatically on save).
  `POST /telecaller/leads/:id/handover-details` `{ website?, instagram?, requirements? }` (`telecallerHandoverDetailsSchema`; `example.com`
  becomes `https://example.com`, `@name` becomes `https://instagram.com/name`) → `public.telecaller_lead_handover_details`.
  * Telecaller only, own lead, still a lead, and already handed over (otherwise *Hand this lead over … first*). Another Telecaller's lead is
    *not found*; a BA gets *forbidden*.
  * The website goes to `ba_contacts.profile.website` (where `ba_research_begin` and the digital profile read it) **only if the BA has none**;
    a different website the BA already wrote stays (the answer lists it as `kept`). The Instagram link is added to
    `profile.digitalPresence` as `Instagram: <link>`. The requirements fill `ba_contacts.requirements`, or are added after the BA's own as
    `From <Telecaller> (Telecaller): …`. Other profile fields are untouched.
  * Sending the same again changes nothing and tells nobody. When something was saved: one `ba_contact_events` row (who added what), one
    notification to the BA (`BA_CONTACT_DETAILS_ADDED`, opens Assigned Leads) and an audit row (`BA_CONTACT_HANDOVER_DETAILS`).
  * The Telecaller still cannot read `ba_contacts`: the answer only says what was saved and what was kept. The stage, the demo status and
    research are not touched (research is still run by the BA).
* **Before the migration runs**: city and type of business are saved but not shown back; *Client details* and the details in *Convert* answer
  that the database needs an update (the lead is still converted, and the dialog says the details were not saved).

Tests: `telecaller_handover_details_test.sql`, `telecaller_handover_details.test.ts`, `ui_telecaller_handover_details.test.mjs` and the
"Telecaller hand-over details" block of `api_integration.test.ts`.

## The Business Associate's three demo statuses (December 2026, owner's decision)

* **What the BA sees:** the demo status filter of Assigned Leads / Demo Management offers exactly **Demo Ready** (`DEMO_REQUIRED`, the
  Telecaller's "Demo required"), **Demo Scheduled** and **Demo Done** (`DEMO_COMPLETED`, set by *Mark Demo Done* once the demo has started).
  The Actions menu no longer offers *Mark Demo Pending / Proposed / Confirmed / Follow-up Required*. Rescheduling and cancelling stay separate
  actions.
* **Labels only:** no status was added or removed in the database. `DEMO_COMPLETED` reads "Demo Done" on every screen. A lead already in
  another status (Demo Pending, Confirmed, Rescheduled, …) still shows it on its badge and under "All demo statuses".
* **API unchanged:** `POST /ba/contacts/:id/demo-status` still accepts the four statuses for older clients; the screen no longer sends them.
* **Tests:** `ui_ba_actions_menu.test.mjs` (the menu and the three choices), `telecaller_ba_sync.test.ts` (labels), e2e `telecaller-ba-sync.e2e.mjs`.

