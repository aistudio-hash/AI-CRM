# Appointo: slots, hours, Google Calendar and the day a meeting took place

Migration: `supabase/migrations/20270627000100_appointo_slots.sql` (run by hand in the Supabase SQL editor, safe to run twice). The code works before
it is run: hours, lists and Google behave as before until then.

## Four things that are kept apart

| | Where | Changes when |
| --- | --- | --- |
| Reservation (is the time taken?) | `ba_demos.status` SCHEDULED / RESCHEDULED, the BA's `meetings` row, Google's busy times | booked, moved, reassigned, cancelled, completed |
| Appointment | `ba_demos.status` | End Demo, cancel, or an early meeting's record (below) |
| Transcript and summary | `meet_sessions`, `transcript_summaries` | only the Meeting Assistant. Nothing in this document reads or writes them |
| History | `ba_demo_events`, `meeting_events`, `ba_contact_events`, `audit_logs` | only added to |

A completed or cancelled demo never holds its booked time, whatever became of its transcript. Nothing here deletes a row.

## Why slots stayed blocked (causes found, 27 Dec 2026)

1. Nothing ever asked Google whether an event still exists. Worse, the next change of such a demo made a **new** event.
2. A completed demo's event stayed at the booked time in Google, and Google's busy times are part of the availability check.
3. A meeting held days early with the extension left the demo **Scheduled** unless the BA also pressed End Demo.
4. A demo completed early still counted towards the booked day's limit, and reports used the booked date.
5. Cancelled events that failed to be removed were given up after six tries, and retried only by the two daily runs.

## A time is released

| What happens | What the CRM does | When |
| --- | --- | --- |
| Demo cancelled in the CRM | slot free at once; Google event removed | seconds; retried every 5 minutes |
| Demo moved / given to another BA | old time free at once; the event moves / leaves the previous calendar | seconds |
| End Demo (completed) before the booked time | slot free at once; the Google event moves to when it was held, is marked free and loses its reminders | seconds |
| The Meeting Assistant's record is closed at least 30 minutes before the booked time, and the client was in the meeting | the demo is completed as of that meeting (`private.demo_complete_early`), then as above. The BA is told and can still tick "decision maker attended" | when the meeting ends; about 5 minutes if the browser was closed |
| The organiser deletes the event in Google | the demo is cancelled, the slot is free, the BA, the booker and the client are told as for any cancellation | seconds when Google notifies the CRM; else at the next search for free times, or within 5 minutes |
| The event is deleted after the demo was completed | nothing: it stays completed | |
| A demo that is being held | its event may disappear; the demo stays | |

**Not a deletion:** no answer, an error, too many calls, no permission, an expired or missing connection, or an event unknown to a Google account that was
connected after the event was written. The demo stays, the reason is written to `demo_calendar_checks.error`, and it is asked again.

Only demos are compared, not other meetings. A new time typed into Google Calendar is not taken over: move a demo in the CRM.

### How it runs (`server/meetings/calendarCheck.ts`)

* **Push**: Google calls `POST /api/v1/integrations/google/calendar-changes` when a calendar changes. The channel is opened by the 5-minute run, lasts a
  week, and is renewed. Its token is signed by the server; the message names no event. If Google refuses the address, the reason is in
  `demo_calendar_checks.channel_error` and the other two ways go on.
* **Before free times are shown or booked** the candidates' calendars are compared if that was more than a minute ago (at most 4 seconds).
* **Every 5 minutes** (`POST /internal/demos/calendar`, on the existing cron) everything that waits for Google is sent, then the calendars are compared.
* One Google call per calendar reads only event ids, states and the CRM's own mark, never titles or guests. Each missing event is asked about by itself
  before anything is decided. The decision is the database's: `public.demo_event_deleted`.
* A second copy of a demo's event is removed, only if this CRM made it (its text names the CRM's address) and without an e-mail.

## Hours

`private.ba_hours_ok`, in this order: the date's own hours (`AVAILABLE`), else the weekly hours, else the company's default; plus additional hours
(`EXTRA`). Then blocks, breaks and meetings are taken away. Several ranges a day, any day, any time; ranges that touch are one, and a demo may pass
midnight when both days are open. Holidays, leave, buffers, the daily limit and Google's busy times apply as before.

* **The company's default** applies only to someone who has saved no hours: `demo_settings.default_start / default_end / default_weekdays`, first set to
  Monday to Saturday, 8:00 to 22:00. The CEO or the MD changes it in Demo setup. Sunday is not in it: nobody is open on a Sunday without saying so.
* The notice before a demo (`min_notice_minutes`) is 0 unless somebody has set it: the next quarter of an hour can be booked.
* An empty week is refused: it would silently mean the default.
* Booking links and the CEO's queue in Meetings keep their own default (Mon to Sat, 10:00 to 18:00); they are not demos.

The booking screens never offer a Business Associate to choose. A choice sent by an older screen is ignored (`private.demo_chosen_ba`).

## The day it took place

`ba_demos.held_at` is set for a completed demo: when the BA joined (Meeting Assistant), else Google's record, else Start Demo, else the booked time.
`starts_at` never changes. Lists, counts, daily and weekly reports, performance and the daily limit use `coalesce(held_at, starts_at)`, in Indian time.
A new report must do the same.

Its length is `ba_demos.held_seconds` (`20270628000100`): the BA's time in the meeting as the Meeting Assistant measured it, else Google's record; `held_until` is when it
ended. Start Demo to End Demo is only the last resort, because End Demo is often pressed much later. The screens show the actual day and "Booked for …" beside it when they differ.

## Repairing what was left behind

```sql
select * from public.demo_reservations_reconcile(false);            -- list only
select * from public.demo_reservations_reconcile(true);             -- correct
select * from public.demo_reservations_reconcile(true, 'Riddhi');   -- one client
```

It finds: held early but still booked; completed early but still in the calendar; completed or cancelled but still occupied; moved but still at the old
time; cancelled but still in Google; two bookings of one client (only listed). It deletes nothing, writes each correction to the audit log, and a second
run finds nothing. It is **not** run by the migration. Run it on the test database only, until a release is approved.

## Tests

`supabase/tests/appointo_slots_test.sql` (rules and refusals), `demo_calendar_check.test.ts` (Google, with a stand-in that also fails), the block "Appointo
slots" in `api_integration.test.ts`, `ui_ba_availability.test.mjs`, `ui_book_demo.test.mjs`.
