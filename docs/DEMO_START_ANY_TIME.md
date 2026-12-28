# Demos: Start and End at any time, the right Google account, notes of short demos

Migration `20270622000100_demo_start_any_time.sql`, after `20270621000100`. Code and migration work in either order: before the migration an early Start is
refused with the old message and the coming days are not listed.

## Start / End

* Every scheduled or rescheduled demo has **Start Demo**, whatever its time: Appointo › Upcoming (today, and "Coming days") and Appointo › Dashboard.
  A demo that runs has **End Demo** in both.
* More than 15 minutes early the CRM asks first. Ending a demo closes that booking (completed or cancelled), also when its booked time is still to come.
* The Business Associate no-show, "Running long?" and the incentive rule are unchanged.

## "Waiting for the host" on some demos only

The CRM stored whose calendar holds a demo's event (the person), not which Google account. After a Business Associate connected another
Google account, the demos booked before stayed on the old account's calendar. Connecting Google now sends the upcoming demos to the
connected account again: with the same account nothing changes, with another one Google does not know the event and a new event with a
new Meet link is made. The client gets the new link as for any change of link. The old event stays on the old account's calendar: the CRM has no access
to it any more, so delete it by hand. The migration does this once for the upcoming demos last sent before the connection was made. Demos already started keep their Meet.

## Notes

Since 28 Dec 2026 the notes of a demo are the CRM's own meeting summary, not Gemini's (`DEMO_MEETING_NOTES.md`). The feedback written at End Demo is shown while there is none.

## To check on the test site

Real Google behaviour cannot be tested in the development container: (1) start a demo of another day, talk three minutes with a second person and end it; (2) after the migration, the demos booked before the Google account was changed have a new Meet link and
the Business Associate is the host.

Tests: `demo_start_any_time_test.sql`, `demo_runtime.test.ts`, `ui_demo_day.test.mjs`.

Since 20270627000100 a demo completed before its booked time gives that time back, and counts on the day it was held: `docs/APPOINTO_SLOTS.md`.
