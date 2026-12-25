# Demo WhatsApp

The client of a Business Associate demo gets the demo's date, time, Business Associate and Google Meet link on WhatsApp. A new message goes
when the demo moves (time, Business Associate or link) and a short one when it is cancelled. Migration `20270430000200_demo_whatsapp.sql`
(it needs `20270430000100_demo_meet_on_ba_calendar.sql` first: the Meet link is made on the presenting BA's own Google Calendar).

## When a message goes

| Event | Message | Template |
| --- | --- | --- |
| An online demo is scheduled and its Meet link exists | BOOKED | `booking_system` |
| The time or the link changes after the client was told (a new BA gives a new Meet link) | RESCHEDULED | `booking_system` |
| The demo is cancelled after the client was told | CANCELLED | `amuwa_demo_cancelled` |

* **Never before the link.** A demo booked while the BA's Google is not connected waits; the message goes once the link exists.
* **Never twice.** A message is queued only when the time or link differs from the demo's latest message: a re-save, a double click, a
  retried request, a second sync or a delivery report add nothing. A demo moved twice before anything went sends one BOOKED with the latest
  time; moved back before the change went, nothing more is sent; moved back after it went, the first time is sent again.
* **A new BA keeping a link typed by hand** (not Google Meet) sends nothing: the client's time and link stand. A new BA without a connected
  Google has no link yet: the message waits for it.
* **In person:** no WhatsApp. **No valid Indian mobile number:** SKIPPED with the reason, and the BA and the Telecaller are told to share the
  link themselves.
* **Cancelled before the client was told:** SKIPPED ("the client was never told"). In test mode a test-run message counts as told.
* **Times** are in the demo's client time zone (`ba_demos.client_timezone`), else Asia/Kolkata: `15 Dec 2026`, `03:00 PM`.
* **Failed** (3 attempts: now, +10 min, +30 min, or a FAILED delivery report): the presenting BA and the Telecaller (and whoever booked it) get
  one notification each, "WhatsApp to <client> failed", and the BA can use **Send again**. A live attempt whose result was lost (the server
  stopped) is FAILED, not repeated, and told the same way. They can always copy the link by hand.
* **E-mail is independent.** The CRM e-mails the client too when the lead has an address (`docs/MEETINGS_GOOGLE_CALENDAR.md`). Without an
  address (the lead's, else the BA contact's) the screens show "E-mail not available", never "failed", and nothing is blocked.

## The templates (Utility)

`booking_system`, language `ca` (approved 23 Dec 2026), for a booked **and** a moved demo. Its own text is only the greeting and the last
paragraph, so the CRM sends the other lines, labels included, as **nine** variables (`demoWhatsAppParameters`):

| Variable | Sent |
| --- | --- |
| `{{1}}` | the client's name (after "Hello") |
| `{{2}}` | Your business demo with Amuwa Corporation is confirmed. (moved: "has been rescheduled.") |
| `{{3}}` | 📅 Date: 15 Dec 2026 |
| `{{4}}` | 🕒 Time: 03:00 PM |
| `{{5}}` | 👤 Business Associate: Priya |
| `{{6}}` | 🔗 Meeting Link: https://meet.google.com/abc-defg-hij |
| `{{7}}` | We look forward to discussing your business requirements and suitable solutions. |
| `{{8}}`, `{{9}}` | Regards, / Team Amuwa |

A template with another number of variables (the earlier `demo_confirmation_ba`, five) is refused by WhatsApp. The database's first settings
still name the earlier templates: change them in the settings.

## The client's reschedule page (`/book/demo/<demo id>.<signature>`)

Migration `20270607000100`; `server/demos/reschedule.ts`; `DemoPage` in `src/components/meetings/PublicBooking.tsx`. No login.

* **The link** is unique to the demo and signed (HMAC, `MEETING_LINK_SECRET`, else `GOOGLE_TOKEN_KEY`; its own key, so a meeting link never opens
  a demo). Changing that secret ends every link sent before. It starts with `APP_URL`.
* **What it can do:** show the demo and move it to a free time of its **own** Business Associate (working hours, leave, holidays, other demos
  and meetings, daily limit, Google Calendar), checked again inside the BA's locks. Not once the demo started, ended, was cancelled, or is in person.
* **It moves the same `ba_demos` row**, so there is never a second appointment. The existing triggers do the rest: meeting and Google event,
  the BA's and Telecaller's screens and notices, the client's e-mail, one new WhatsApp message.
* **The link is not in the WhatsApp message.** The approved `booking_system` template has nine variables and no place for it (the owner's
  API-only decision, 23 Dec 2026, replaced the six-variable webhook confirmation); `demoRescheduleUrl` makes it for any other channel.
* The database functions (`demo_public_get / _slots / _reschedule`) are for the service role only.


`amuwa_demo_cancelled`, `{{1}}` client name, `{{2}}` date and time they were told, `{{3}}` Business Associate:
`Hi {{1}}, your demo on {{2}} with {{3}} has been cancelled.`

## Settings and going live

Super Admin (Automations › Demo WhatsApp) and Sales Department Head (Settings › Demo WhatsApp). It starts **switched off with no template
approved**. Changing a template's name or language withdraws its approval. In live mode a message whose template is not approved yet waits
(it is looked at again every 15 minutes) and never holds up the others.

Server: `AUTOMATION_MODE_DEMO_WHATSAPP` = `off` | `dry_run` (default) | `live` (falls back to `AUTOMATION_MODE`). Live also needs the WhatsApp API
(below) and an approved template; `AUTOMATION_TEST_RECIPIENTS` still limits who receives it.

**To move to the API and `booking_system`, in this order** (nothing is lost: messages wait until the last step):

1. In the settings give "Demo booked" and "Demo moved" the name `booking_system` and the language `ca`, and save. This withdraws their
   approval, so the messages wait. Leave "Demo cancelled" unticked until its own template is approved in WhatsApp.
2. Deploy, and set the Worker secret `WhatsApp_Access_Token`.
3. Tick "approved" for "Demo booked" and "Demo moved" and save. Book an online demo for your own number and check it arrives.

## API

| Route | Who |
| --- | --- |
| `GET/POST /sales/demo-whatsapp/settings` | Super Admin, Sales Department Head |
| `GET /ba/demos/:id/whatsapp` | the presenter, the client's BA, the Telecaller, the booker, the presenter's managers |
| `POST /ba/demos/:id/whatsapp/retry` | the presenting BA or their manager |
| `POST /ba/demos/:id/booking-event/retry` | the presenting BA or their manager |

Delivery reports come to the existing Wabastore status endpoint; a reference `demo-whatsapp:<id>` (or the provider's id) is matched.

## Screens

The BA's **View Lead** (Demo Management) and the Telecaller's **My Demos › View details** show the WhatsApp state (waiting, test run, sent,
delivered, read, will be tried again, failed, skipped) and, separately, the e-mail state. Read on demand (one request when the details open),
not for every row of the list.

## Tests

`supabase/tests/demo_whatsapp_test.sql` and `demo_client_reschedule_test.sql` (database), `ui_meetings.test.mjs` (the client's page), `demo_whatsapp.test.ts` (sender), the "demo WhatsApp" block of `api_integration.test.ts`,
`ui_demo_whatsapp.test.mjs` (screens).

## Sending through the WhatsApp API

Demo messages go **only** through the WhatsApp API (the owner's decision, 23 Dec 2026): `POST <WHATSAPP_API_URL>/<WHATSAPP_PHONE_NUMBER_ID>/messages`
with the Worker secret `WhatsApp_Access_Token`. The two variables are in `wrangler.jsonc`. No webhook (`business`, `WHATSAPP_WEBHOOK_URL`) and
not Wabastore's own webhook is used for these messages any more, set or not (a Telecaller's booking has its own webhook: "The DEMO_SCHEDULED
event" below); the onboarding, invoice and other messages still use theirs.

* **Not set up:** nothing is claimed. The messages wait, the settings page and the Worker's log say what is missing. A message still waiting
  when its demo starts is SKIPPED.
* **Trigger:** a booking writes `ba_demos`; the trigger `ba_demos_whatsapp` (and `meetings_demo_whatsapp` when Google writes the Meet link)
  queues the message in `demo_whatsapp_dispatches`; `runDemoWhatsApp` (right after the request, and the 5-minute dispatch) claims and sends it.
* **Answer:** only a message id is ACCEPTED, because this API also answers HTTP 200 with an error. Too many requests, 5xx or no connection is
  tried again; anything else is FAILED with WhatsApp's reason. A request that times out (15 s) is FAILED ("may have been sent") and never
  repeated: the API has no idempotency key. "Accepted" is not "delivered".
* **The address must be the provider's direct one (25 Dec 2026):** `https://crmdirectapi.1automations.com/api/meta_v2/v19.0`. The other address
  (`crmapi.../api/meta/v19.0`) puts the message in the provider's queue and answers HTTP 200 with a queue number and **no message id**, so the CRM
  recorded every message as FAILED ("no message id in the answer") and never repeated it. Seen on the live CRM on 24 Dec 2026; the direct address
  answered with WhatsApp's own error then, and with a message id for an approved template on 25 Dec. The value is in `wrangler.jsonc`, so a
  change made only in the Cloudflare dashboard is undone by the next deployment.
* **Safety:** switched on in the settings, the template marked approved, `AUTOMATION_MODE_DEMO_WHATSAPP=live`; `AUTOMATION_TEST_RECIPIENTS`
  limits who receives it, except on the test site.

## The DEMO_SCHEDULED event (`AMUWA_DEMO_WHATSAPP_WEBHOOK_URL`)

When a **Telecaller** books a demo ("Send to Business Associate"), the server posts one `DEMO_SCHEDULED` event to the 1automations webhook in this
Worker secret. Migration `20270625000100_demo_scheduled_event.sql`; `server/demos/scheduledEvent.ts`. The automation decides who receives a message
(client, Business Associate or both), its template and its language; the CRM sends the facts.

**One confirmation, not two (the owner's choice, 25 Dec 2026).** While the secret is set (and the mode is live), the automation is the only booking
confirmation of a Telecaller's demo:

* The CRM's own BOOKED message stands down (`demo_event_take_over`, before each run of the CRM's own messages): it waits while the event is on its way
  and is then not sent. Demos booked by anybody else keep the CRM's own message, and so does everything while the secret is not set.
* The CRM's own **moved** and **cancelled** messages go on: a sent event counts as "the client was told". They still need Demo WhatsApp switched on.
* **The Meet link:** the event waits for Google to make it, at most 15 minutes, and has it as `google_meet_link`. **The automation's template must
  show it**: no other WhatsApp brings it. A Business Associate without a connected Google Calendar has no link: the event goes at once without
  one, and if a link comes later the Business Associate and the Telecaller are told to share it. Without a link the CRM's own moved and cancelled
  messages do not go either (known limit, as before).
* An event that failed does not fall back to the CRM's own message (after a timeout the client may have it): the people are told and can send again.
* **Switching on:** a client who already has the CRM's own confirmation gets no event ("already told by the CRM's own message").

* **Trigger:** `private.demo_book_core` writes the demo with its Business Associate and then one append-only `demo_allocations` row. A trigger on that
  row (`booked_from = 'TELECALLER'`) queues the event in `demo_events`, in the same transaction. A refused or rolled-back booking queues nothing. One
  event per demo (unique). A move, a new Business Associate, an edit or a cancellation adds nothing. A Sales Executive's booking has none.
* **When it goes:** right after the booking's answer (after the Google sync, so the Meet link is usually in it), else on the 5-minute cron. It needs the secret (https) and `AUTOMATION_MODE_DEMO_WHATSAPP` (else `AUTOMATION_MODE`) = `live`. It does not need the Demo
  WhatsApp switch or an approved template. On the test site only numbers in `AUTOMATION_TEST_RECIPIENTS` are posted.
* **States:** `PENDING` → `PROCESSING` → `SENT` (the automation answered 2xx: not proof that a phone got it) or `FAILED`. 408, 429, 5xx, a timeout (10 s)
  or a lost result: again after 5, 15, 60 and 240 minutes, 5 attempts. Any other 4xx: `FAILED` at once. Not sent: no valid number, the demo was
  cancelled or has started, or a day has passed since the booking. A failure tells the Business Associate and the Telecaller; the booking always stands.
* **Repeats:** every attempt has the same `event_id` (also `event_key` and the `Idempotency-Key` header). After a timeout the automation may get it
  twice, so **the automation must ignore an `event_key` it has seen**.
* **History:** `demo_events` keeps the state, attempts, times, HTTP status and a short reason. No name, number, payload or address.
* **Screens and API:** the line "Booking confirmation ..." in the demo's messages (`GET /ba/demos/:id/whatsapp`, `bookingEvent`);
  `POST /ba/demos/:id/booking-event/retry` for the presenting Business Associate or their manager, on a failed event.

**The body.** 1automations gave no schema for this webhook, so it starts with the keys every CRM message to 1automations already uses
(`name`, `email`, `phone`, `whatsapp_number`, `number`, `department`, `website`, `status`, `stage_code`, `source`, `automation`, `event_key`), then flat
fields for a template, then groups. **Not yet confirmed with the automation behind this webhook.** Built by `demoScheduledPayload`:

```json
{
  "name": "Ravi", "email": "", "phone": "91XXXXXXXXXX", "whatsapp_number": "91XXXXXXXXXX", "number": "XXXXXXXXXX", "department": "", "website": "",
  "status": "Demo Scheduled", "stage_code": "DEMO_SCHEDULED", "source": "WHATSAPP_SOURCE", "automation": "Demo Scheduled", "event_key": "<event id>",
  "customer_name": "", "business_name": "", "product": "", "demo_date": "15 Dec 2026", "demo_time": "03:00 PM", "demo_end_time": "03:45 PM",
  "demo_timezone": "Asia/Kolkata", "language": "hi", "language_name": "Hindi", "customer_requirements": "", "telecaller_remarks": "", "additional_notes": "",
  "telecaller_name": "", "telecaller_phone": "", "business_associate_name": "", "business_associate_phone": "", "google_meet_link": "", "reschedule_link": "",
  "event_type": "DEMO_SCHEDULED", "event_id": "", "event_timestamp": "<ISO>", "sent_at": "<ISO>", "attempt": 1, "application": "Amuwa CRM",
  "customer": { "id": "", "name": "business", "contact_person": "", "phone": "+91XXXXXXXXXX", "email": null },
  "demo": { "id": "", "status": "SCHEDULED", "product": "", "service_code": "", "mode": "ONLINE", "date": "", "start_time": "", "end_time": "",
            "starts_at": "<ISO>", "ends_at": "<ISO>", "timezone": "", "language": "hi", "remarks": "", "additional_notes": "", "customer_requirements": "", "meet_link": null },
  "telecaller": { "id": "", "name": "", "phone": null }, "business_associate": { "id": "", "name": "", "phone": null },
  "assigned_department": { "id": "", "name": "" }, "crm": { "lead_id": "", "demo_id": "", "client_record_id": "" }
}
```

**Tests:** `demo_scheduled_event_test.sql`, `demo_scheduled_event.test.ts`, the DEMO_SCHEDULED block of `api_integration.test.ts`,
`ui_demo_whatsapp.test.mjs`. All use a local fake webhook.

## Today's demos: Start Demo & Join (20270501000600)

The Business Associate's **Today's demos** card (`DemoDayPanel`) shows, for an online demo, the state of its Google Meet link and the buttons that
go with the demo's state:

| State | Shown |
| --- | --- |
| Link made | "Google Meet link available" |
| Link being made | "Meet link pending" |
| Google refused (`meetSync` FAILED) | an error: "Google could not create the Meet link…" (tried again automatically) |
| The BA's Google Calendar is not connected (`NOT_CONNECTED`) | "No Meet link yet: connect your Google Calendar" (opens the connection) |
| In person | "In person", no Meet link at all |
| Before the start | **Start Demo & Join**, Join Google Meet, Copy Link, Client didn't join, Hand back |
| Running | Running, **Rejoin Google Meet**, Copy Link, End Demo |
| Completed | Completed and the meeting's details (times, Meet link) |

**Start Demo & Join** opens the new tab inside the tap (a browser refuses a tab opened after waiting for the server), starts the demo, and only
then points the tab at the demo's own Meet link: a refused start closes the tab and never shows Running. Only an `https` link is ever clickable.
A demo without a link starts as plain **Start Demo**. The two fields come from `private.demo_day_row` (migration `20270501000600`; before it is
run the card treats every demo as online with an unknown link state, as before). Google's own error text never reaches the screen.

## A message did not arrive: the gates, in order

A demo message goes only when **every** gate below holds; each one that fails is silent for the person who booked. The code of the whole chain
is tested end to end (`demo_whatsapp.test.ts`, `demo_meet_google.test.ts`, `demo_whatsapp_test.sql`), so when nothing arrives look at the
configuration and the data of that environment first. Read-only checks (Supabase SQL editor of the environment):

| # | Gate | Check |
| --- | --- | --- |
| 1 | Migrations `20270430000100` and `20270430000200` (and `20270501000600`) are run on **that** database | `select to_regclass('public.demo_whatsapp_dispatches'), to_regclass('public.meeting_stale_events');` (both must be non-null) |
| 2 | Demo WhatsApp is switched **on** (it starts off) and the templates are ticked **approved** (they start unapproved: live waits, looking again every 15 minutes) | `select enabled, booked_template, booked_approved, rescheduled_approved, cancelled_approved from demo_whatsapp_settings;` |
| 3 | The BA has connected Google, and the Worker has `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` | `select status from google_calendar_connections where profile_id = '<the BA>';` must be CONNECTED. Without it the meeting is `NOT_CONNECTED` and has no link |
| 4 | The demo is **online**, scheduled, in the future, and the meeting has its link | `select google_sync_status, google_sync_error, meet_link is not null from meetings where source_type = 'ba_demo' and source_id = '<the demo>';` |
| 5 | The client has a valid Indian mobile number | the dispatch row is SKIPPED with `NO_VALID_NUMBER` |
| 6 | Migration `20270607000100` is run and the Worker has `MEETING_LINK_SECRET` (or `GOOGLE_TOKEN_KEY`), 32+ characters, for the client's reschedule page | `select to_regprocedure('public.demo_public_get(uuid)');` must be non-null |
| 6b | The Worker: `WhatsApp_Access_Token` is set (a Worker secret), the mode is live (`AUTOMATION_MODE_DEMO_WHATSAPP` or `AUTOMATION_MODE`), and on the test site `AUTOMATION_TEST_RECIPIENTS` lists the number (an empty list sends nothing to any phone) | Super Admin › Automations › Demo WhatsApp shows the server's mode and sender in words (`demoWhatsAppDelivery`) |
| 7 | Something runs the sender: right after a booking (the API route kicks the Google sync, then the WhatsApp run), the 5-minute cron (since 23 Dec 2026; before, a Meet link that came late or a retry waited for the next morning) and the daily dispatch | `select status, kind, attempts, response_code, detail, created_at from demo_whatsapp_dispatches order by created_at desc limit 10;` |

What the dispatch's `status` says: no row = gates 1 to 4 (the message was never queued); `PENDING` = waiting for a run (gate 7) or for an approved
template (gate 2); `DRY_RUN` = the mode is not live (gate 6); `SKIPPED` + `detail` = the reason; `RETRY` / `FAILED` + `response_code` = the WhatsApp API's
answer; `ACCEPTED` = WhatsApp took it (the delivery to the phone is then Meta's).

**Worker logs** (Cloudflare → the Worker → Logs; JSON lines, never a full number, name or Meet link):

* `demo whatsapp dispatch`: one per message: `dispatch`, `demo`, `kind`, `mode`, `attempt`, `outcome`, `responseCode`, masked `to`, `hasMeetLink`.
* `demo whatsapp not sent`: the run could not start, with the `reason` (no sender connected, migration not run, no service key).
* `meeting google sync`: one per Google sync: `meeting`, `source` (`ba_demo`), `ok`, `skipped` + `reason` (the organiser has no connected Google
  Calendar), `hasMeetLink`, `conferenceStatus` (Google's own state of the Meet request: `success`, `pending`, `failure`), `error` on a refusal.
