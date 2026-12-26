# Demo Google Meet: the Business Associate is the host

**Symptom (26 Dec 2026).** A Business Associate (BA) who clicks **Join Google Meet** on the Appointo dashboard is asked by Google to
wait for the host. The same BA, opening the same demo from their own Google Calendar, joins as host.

Google makes the **organiser of the calendar event** the host of its Meet, and only when that person joins **signed in as the Google
account that holds the event**. The CRM already puts a demo's event on the presenting BA's own calendar
(`20270430000100_demo_meet_on_ba_calendar.sql`). Three things still sent the BA in as a guest. Migration
`20270621000100_demo_meet_presenter_host.sql` and the dashboard change fix each one.

| Cause | What the BA saw | Fix |
| --- | --- | --- |
| The browser's first Google account is not the one the BA connected (for example a personal Gmail first, the work account second). Calendar opens Meet as the calendar's account; a plain link opens it as the browser's first account. | Calendar: host. Dashboard: "wait for the host". | Every BA join button (Today's demos: Start Demo & Join, Join, Rejoin; Assigned Leads; Demo Board) adds `authuser=<connected Google address>` to the Meet link, so Meet opens as the connected account. If that account is not signed in, Google asks the BA to sign in to it. The card says "You host this Meet: it opens as …". **Copy Link** still copies the plain link, for the client. |
| A stale copy of the link. The BA's reschedule form fills "Meeting link" with the current link, and saving stored Google's generated link in `ba_demos.meeting_link` as if it had been typed. From then on the dashboard showed that copy first, the meeting became "a link typed by hand" (`ONLINE_LINK`), and after a reassignment or move the new event got no Meet of its own. | The dashboard link differed from the Calendar event's link; the old Meet belonged to someone else. | `ba_demos_generated_link` (a `before` trigger) never stores the demo's generated link as typed, whoever writes it. A meeting going back from `ONLINE_LINK` to `GOOGLE_MEET` drops the copied link, and the worker records the event's own Meet link again (`mtg_sync_done` stores what Google returns for the event). Once, the migration clears the stored copies (see below). |
| An event on someone else's calendar. Demos booked before `20270430000100`, or booked before the BA connected Google, kept the Telecaller as organiser. | "Wait for the host" every time. | An upcoming demo whose event is on another person's calendar moves to the presenter's calendar as soon as the presenter has Google connected: when they connect, at any change of the demo, and once when the migration runs. The old event is deleted quietly (`meeting_stale_events`) and a new Meet is made on the BA's calendar. |

Nothing makes a meeting public, and Google's host controls are not touched. Google OAuth is unchanged.

## What the BA sees (Today's demos)

* **You host this Meet: it opens as name@… Sign in to that Google account in this browser.** The event is on the BA's calendar (`meetHost` = `PRESENTER`).
* **This Meet is still on another person's Google Calendar … It is being moved to your calendar.** (`OTHER`, BA connected) A new link
  appears within a minute, and the client is sent it.
* **This Meet is on another person's Google Calendar, so Google will ask you to wait for the host. Connect your Google Calendar …** (`OTHER`, BA
  not connected) The BA keeps the old link until they connect, because a link with a waiting room is better than no link.
* The existing warnings stay: no Meet link yet without Google, Google refused the link, Meet link pending.

`meetHost` comes from `private.demo_day_row`: `PRESENTER`, `OTHER`, `TYPED` (a link typed in Demo Management, such as Zoom), or null (no
link yet, in person, or a database without the migration). Before the migration is run the dashboard still adds `authuser`; it just shows no host line.

## Reassignment

Unchanged: a demo given to another BA leaves the old BA's calendar (the old BA must not host it). It goes to the new BA's calendar, which
makes a new Meet link. A new BA without Google sees the connect warning and has no link until they connect.

## The one-time repair

For every upcoming online demo whose `ba_demos.meeting_link` is a `meet.google.com` link while the CRM keeps a Google event for it, the
migration copies the link into `demo_meet_link_repairs` (demo id, old link, time) and clears it on the demo. Links to other services are
never touched. Running the migration again never clears a link typed after the repair. To put a link back that someone really typed:
`update ba_demos set meeting_link = (select old_link from demo_meet_link_repairs where demo_id = '<id>') where id = '<id>';`

## What stays the same

* **Demo WhatsApp:** a new link after a move goes to the client through the existing trigger (`meetings_demo_whatsapp`, a "rescheduled"
  message with the new link). No message is ever sent without a link.
* **Gemini notes and duration tracking:** they read as the demo's organiser, who is now always the BA.
* **HR reports:** no change.

## Verifying on the test site (not done from the development container)

The container has no Google accounts and no CRM sign-in, so this has to be checked by a person on test.amuwacorporation.com once the
migration is run there:

1. A BA connects Google Calendar (Meetings › Google Calendar). Note the address it shows.
2. A Telecaller books an online demo for a client; the CRM picks the BA.
3. Within a minute the BA's Google Calendar has the event, and Today's demos shows the same Meet code and "You host this Meet: it opens as …".
4. In a browser where a *different* Google account is signed in first, the BA clicks **Join Google Meet**: Meet opens as the connected
   account (or asks to sign in to it), with the host controls, and no "wait for the host".
5. A second person joins with the client's link: the BA is asked to admit them and admits them.
6. Reschedule the demo, then reassign it to another connected BA: the dashboard link always matches that BA's Calendar event, and the new
   BA is the host.
