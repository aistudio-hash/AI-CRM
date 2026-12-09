# Automatic demo booking for Demo Ready leads (design)

Status: owner's decisions taken on 9 December 2026 (below). Built in two pull requests on top of the Demo Ready hand-over
(`20270413000100`) and the Business Associate's own lead (`20270422000100`).

## Decisions (the owner, 9 December 2026)

| Question | Decision |
| --- | --- |
| When does the client get the invitation? | **The Business Associate confirms first.** The time is held on their calendar; the invitation (Google Calendar, Meet link, e-mail) goes out only when they press **Confirm**. Not confirmed in time: the slot is released. |
| How soon? | **The earliest free slot at least 2 hours ahead**, within working hours (the existing minimum notice still applies). |
| A lead with no product or language | **Account defaults:** a default product and language per Crocodial account, on the Demo Ready panel. The lead's own product and language win. |
| Which Business Associate? | **The lead's Business Associate first** (the one who has the contact); when they have no free slot within the search window, **the best free Business Associate** of the department (product, language, then the existing ranking). |
| Confirmation window (default chosen, a setting) | Released when not confirmed **1 hour before the start**. |

## What it does

1. The Demo Ready run marks a lead Demo required (a Telecaller's hand-over, or a Business Associate's own lead). When **Auto-book** is on
   for that Crocodial account, the change is queued for booking (`crocodial_status_transitions.autobook_state = 'PENDING'`).
2. Right after, the sync step reads the Google Calendar busy times of the possible Business Associates (as manual booking does) and asks
   the database to book.
3. The database finds the earliest free slot (at least the lead time ahead, inside the search horizon), with the lead's Business Associate
   first, and books it through **the same booking code as a person** (`demo_book`, now on a shared core). The demo is **held**
   (`ba_demos.hold_expires_at`): no CRM meeting is made for it yet, so Google and the client hear nothing.
4. The Business Associate is notified ("Demo held for you … call the client and confirm") and sees **To confirm** with a **Confirm**
   button. Confirm clears the hold: the meeting is made, and the usual invitation, Meet link and reminders follow.
5. Not confirmed by the deadline: the scheduled run cancels the held demo, puts the lead back to **Demo required** and tells the Business
   Associate to book it by hand.

Anything that cannot be booked (no product, no Business Associate speaks the language, nobody free in the window, the lead already has a
demo) stays Demo required, and the panel says why. **Preview** says what would be booked and books nothing. Off by default.

## Data (additive; nothing deleted)

* `crocodial_demo_ready_settings`: `autobook_mode` (OFF / PREVIEW / ON), `autobook_service`, `autobook_language`,
  `autobook_lead_minutes` (default 120), `autobook_confirm_minutes` (default 60).
* `crocodial_status_transitions`: `autobook_state` (PENDING / PREVIEW / BOOKED / SKIPPED / FAILED), `autobook_detail`, `autobook_demo_id`.
* `ba_demos`: `hold_expires_at`, `confirmed_at`, `confirmed_by`, `auto_booked`.
* `demo_allocations.booked_from` also allows `AUTOMATIC`.

## Rules kept

* One booking code: `public.demo_book` keeps its signature and behaviour; it calls `private.demo_book_core` with the signed-in person.
* The database chooses the Business Associate, inside their lock; nothing from the browser decides it.
* A held demo blocks its slot like any demo (it is SCHEDULED), so nobody else can take it.
* A held demo cannot be handed back (it would e-mail the client); it is confirmed, moved or cancelled.
* Who may confirm: the demo's Business Associate (the same check as their other demo actions, `private.demo_mine`). They are the one who
  calls the client.

## Pull requests

* **A: database, sync step and API.** Migration, `server/crocodial/sync.ts`, routes for confirm and the auto-book settings, SQL and unit
  tests. Usable but switched off.
* **B: screens.** The Auto-book settings on the Demo Ready panel; To confirm / Confirm for the Business Associate; browser tests.
