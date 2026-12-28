# Demo WhatsApp

The client of a Business Associate demo gets the demo's date, time, Business Associate and Google Meet link on WhatsApp. A new message goes
when the demo moves (time, Business Associate or link) and a short one when it is cancelled. Migration `20270430000200_demo_whatsapp.sql`
(it needs `20270430000100_demo_meet_on_ba_calendar.sql` first: the Meet link is made on the presenting BA's own Google Calendar).

## When a message goes

| Event | Message | Template (default name) |
| --- | --- | --- |
| An online demo is scheduled and its Meet link exists | BOOKED | `demo_confirmation_ba` |
| The time or the link changes after the client was told (a new BA gives a new Meet link) | RESCHEDULED | `amuwa_demo_rescheduled` |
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

## The templates submitted to Meta (Utility, English)

`demo_confirmation_ba` (approved wording, 11 Dec 2026). `{{1}}` client name, `{{2}}` date, `{{3}}` time, `{{4}}` Business Associate, `{{5}}` Meet link:

```
Hello {{1}},
Greetings from Amuwa Corporation!
Your personalized business demonstration has been successfully scheduled.
📅 Date: {{2}}
🕒 Time: {{3}}
👤 Business Associate: {{4}}
🔗 Meeting Link: {{5}}
During this session, we will discuss your business requirements, digital growth opportunities and personalized solutions designed to enhance your business operations.
We look forward to connecting with you!
For any queries or rescheduling requests, please feel free to contact us.
Best Regards,
{{4}}
Business Associate
Amuwa Corporation
```

**The six-variable confirmation (23 Dec 2026).** The webhook gets the five above plus `{{6}}`, the client's own reschedule link (also
`reschedule_link`), for `DEMO_BOOKED` **and** `DEMO_RESCHEDULED`. It is never posted with five: without a link the message is FAILED with the
reason and the BA and the Telecaller are told. Wabastore (no webhook set) still gets five. For the same wording after a move, give "Demo
moved" the same template name in the settings and tick it approved.

## The client's reschedule page (`/book/demo/<demo id>.<signature>`)

Migration `20270607000100`; `server/demos/reschedule.ts`; `src/components/meetings/DemoReschedulePage.tsx`. No login.

* **The link** is unique to the demo and signed (HMAC, `MEETING_LINK_SECRET`, else `GOOGLE_TOKEN_KEY`; its own key, so a meeting link never opens
  a demo). Changing that secret ends every link sent before. It starts with `APP_URL`.
* **What it can do:** show the demo and move it to a free time of its **own** Business Associate (working hours, leave, holidays, other demos
  and meetings, daily limit, Google Calendar), checked again inside the BA's locks. Not once the demo started, ended, was cancelled, or is in person.
* **It moves the same `ba_demos` row**, so there is never a second appointment. The existing triggers do the rest: meeting and Google event,
  the BA's and Telecaller's screens and notices, the client's e-mail, one new WhatsApp message.
* **What the page shows** (`20270701000100`, `demo_public_slots`): every date of the booking period (free, full, closed) and the day's half hours from the first to the last working time:
  Available, Busy (another demo, a CRM meeting they host or are invited to, Google Calendar, a full day), Unavailable (outside the hours, a break, leave, a holiday) or the client's own
  time. Only the state is sent: never a reason, a name or another client. Before the migration the page offers the free times alone.
* **The presenter's open screen follows at once.** The policy on `ba_demos` let only the client's Business Associate read the row, so Realtime told nobody when somebody else presented
  the demo; the presenter may now read it too. The Telecaller's and the Sales Executive's screens follow their notification.
* **Earlier times are kept** (`ba_demo_events`, RESCHEDULED: from, to, by) and shown when a demo is opened in Upcoming.
* The database functions (`demo_public_get / _slots / _reschedule`) are for the service role only.
* **Until the migration is run the live webhook messages wait** (the Worker logs `demo whatsapp not sent` with the reason), so no client gets
  a link that does not open. Run it before, or right after, the code is deployed.

`amuwa_demo_rescheduled`, same variables: `Hi {{1}}, your demo has been moved to {{2}} at {{3}} with {{4}}. Join here: {{5}}`

`amuwa_demo_cancelled`, `{{1}}` client name, `{{2}}` date and time they were told, `{{3}}` Business Associate:
`Hi {{1}}, your demo on {{2}} with {{3}} has been cancelled.`

Meta sample values: `Ravi`, `15 Dec 2026`, `03:00 PM`, `Priya`, `https://meet.google.com/abc-defg-hij`.

## Settings and going live

Super Admin (Automations › Demo WhatsApp) and Sales Department Head (Settings › Demo WhatsApp). It starts **switched off with no template
approved**. Changing a template's name or language withdraws its approval. In live mode a message whose template is not approved yet waits
(it is looked at again every 15 minutes) and never holds up the others.

Server: `AUTOMATION_MODE_DEMO_WHATSAPP` = `off` | `dry_run` (default) | `live` (falls back to `AUTOMATION_MODE`). Live also needs Wabastore
(`WABASTORE_WEBHOOK_URL`, `WABASTORE_API_KEY`) and an approved template; `AUTOMATION_TEST_RECIPIENTS` still limits who receives it.

To go live: Meta approves the three templates → the owner runs the migration → switch on and tick "approved" for each → set
`AUTOMATION_MODE_DEMO_WHATSAPP=live`. Until then every message is a test run (logged, not sent).

## API

| Route | Who |
| --- | --- |
| `GET/POST /sales/demo-whatsapp/settings` | Super Admin, Sales Department Head |
| `GET /ba/demos/:id/whatsapp` | the presenter, the client's BA, the Telecaller, the booker, the presenter's managers |
| `POST /ba/demos/:id/whatsapp/retry` | the presenting BA or their manager |

Delivery reports come to the existing Wabastore status endpoint; a reference `demo-whatsapp:<id>` (or the provider's id) is matched.

## Screens

The BA's **View Lead** (Demo Management) and the Telecaller's **My Demos › View details** show the WhatsApp state (waiting, test run, sent,
delivered, read, will be tried again, failed, skipped) and, separately, the e-mail state. Read on demand (one request when the details open),
not for every row of the list.

## Tests

`supabase/tests/demo_whatsapp_test.sql` and `demo_client_reschedule_test.sql` (database), `ui_meetings.test.mjs` (the client's page), `demo_whatsapp.test.ts` (sender), the "demo WhatsApp" block of `api_integration.test.ts`,
`ui_demo_whatsapp.test.mjs` (screens).

## Sending through the WhatsApp automation webhook (`WHATSAPP_WEBHOOK_URL`)

**The demo booking webhook comes first (26 Dec 2026, the owner's choice).** When the Worker secret `APPOINTO_WHATSAPP_WEBHOOK_URL` is set
(https), every demo message (booked, moved, cancelled) is POSTed to that webhook (`demoWebhookPayload`, below) and the 1automations workflow
behind it sends the WhatsApp; the WhatsApp API does **not** send it as well. Remove the secret and the API sends again. The shared webhooks
(`business`, `WHATSAPP_WEBHOOK_URL`) stay behind the API. The address is set in the Cloudflare dashboard (Worker › Settings › Variables and
Secrets, type Secret), never in code. Super Admin › Automations › Demo WhatsApp says which sender is in use.

**Straight through the WhatsApp API (23 Dec 2026, the owner's choice; behind the demo webhook since 26 Dec).** With the secret `WhatsApp_Access_Token` and the variables
`WHATSAPP_API_URL` and `WHATSAPP_PHONE_NUMBER_ID` (in `wrangler.jsonc` for staging) the message is sent as a WhatsApp template to
`<WHATSAPP_API_URL>/<phone number id>/messages`, and **no webhook gets it**. The template is the one named in the settings; its name and language must
match WhatsApp exactly. **Five** body variables for booked and moved (`demoApiParameters`; the approved `booking_234` template, Catalan `ca`, on the
number 17113825093, the owner's choice of 26 Dec 2026): the client's name / "Your business demo with Amuwa Corporation is confirmed." (moved: "has been
rescheduled.") / date, time and Business Associate / the Meet link / the client's reschedule link. The lines themselves, labels included, are the
variables; another number of them is refused (#132000). Three for cancelled. The settings must name this template for **both** booked and moved, and
`WHATSAPP_PHONE_NUMBER_ID` and `WhatsApp_Access_Token` must be those of the number that has it. Verified against the API on 23 Dec 2026: the version (`v19.0`)
must be in the address, and an error can come with **HTTP 200**, so only a message id counts as accepted. There is no idempotency key: a request
that times out is FAILED ("may have been sent") and never repeated. "Accepted" is not "delivered".

**The address must be the provider's direct one (25 Dec 2026):** `https://crmdirectapi.1automations.com/api/meta_v2/v19.0`. The other address
(`crmapi.../api/meta/v19.0`) puts the message in the provider's queue and answers HTTP 200 with a queue number and **no message id**, so the CRM
recorded every message as FAILED ("no message id in the answer") and never repeated it. Seen on the live CRM on 24 Dec 2026; the direct address
answered with WhatsApp's own error then, and with a message id for an approved template on 25 Dec. The value is in `wrangler.jsonc`, so a
change made only in the Cloudflare dashboard is undone by the next deployment.

**Own secret for demos (`APPOINTO_WHATSAPP_WEBHOOK_URL`).** `WHATSAPP_WEBHOOK_URL` is shared with the onboarding and invoice messages, so the demo
confirmations use the Worker secret `APPOINTO_WHATSAPP_WEBHOOK_URL` when it is set (https), before `business` and `WHATSAPP_WEBHOOK_URL`. One
webhook only: a booking is never posted to two.

When the server has `WHATSAPP_WEBHOOK_URL` (https; set as a Worker secret, never in code), each demo message is **POSTed as JSON to that
webhook** instead of Wabastore, and the automation behind it sends the WhatsApp. Never both: one message per booking.

* **Trigger:** the same as above. A booking (Telecaller or Sales Executive, `POST /demo-pipeline/leads/:id/book`, or a BA's own booking) writes
  `ba_demos`; the trigger `ba_demos_whatsapp` (and `meetings_demo_whatsapp` when Google writes the Meet link on the BA's calendar) queues the
  message in `demo_whatsapp_dispatches`; `runDemoWhatsApp` (right after the request, and the 5-minute dispatch) claims it with
  `demo_whatsapp_claim` and `WebhookDemoSender.send` posts `demoWebhookPayload(job)` (`server/demos/whatsapp.ts`).
* **Headers:** `Content-Type: application/json`, `Idempotency-Key: demo-whatsapp:<message id>` (the same on every attempt).
* **Body:** the WhatsApp Automation Builder keys the onboarding and paid-invoice messages already send (`name`, `email`, `phone`,
  `department`, `website`, `whatsapp_number`, `number`, `status`, `source`, `automation`, `event_key`, `stage_code`), so the builder routes it
  on **`stage_code` = `DEMO_BOOKED` / `DEMO_RESCHEDULED` / `DEMO_CANCELLED`**; then the demo as flat fields for the template; then the same
  grouped, with ids and exact times. Built by `demoWebhookPayload` (`server/demos/whatsapp.ts`):

```json
{
  "name": "client name", "email": "or empty", "phone": "91XXXXXXXXXX", "department": "department name", "website": "",
  "whatsapp_number": "91XXXXXXXXXX", "number": "XXXXXXXXXX", "status": "Demo Booked", "stage_code": "DEMO_BOOKED",
  "source": "WHATSAPP_SOURCE (default Google Sheets)", "automation": "Demo Booking", "event_key": "demo-whatsapp:<message id>",
  "company": "", "demo_date": "15 Dec 2026", "demo_time": "03:00 PM", "demo_end_time": "03:45 PM", "demo_timezone": "Asia/Kolkata",
  "meet_link": "https://meet.google.com/... (empty when cancelled)", "ba_name": "", "requested_by": "",
  "request_source": "TELECALLER | SALES_EXECUTIVE | BUSINESS_ASSOCIATE | OTHER", "service": "",
  "template_name": "demo_confirmation_ba", "template_language": "en", "template_parameters": ["name", "date", "time", "BA", "link", "reschedule link"],
  "reschedule_link": "https://<APP_URL>/book/demo/<demo id>.<signature>",
  "event": "demo.booked", "eventId": "<message id>", "idempotencyKey": "demo-whatsapp:<message id>", "attempt": 1, "sentAt": "<ISO>",
  "customer": { "name": "", "company": "", "phone": "+91XXXXXXXXXX", "email": null },
  "appointment": { "demoId": "", "status": "SCHEDULED", "mode": "ONLINE", "service": "", "serviceName": "", "startsAt": "<ISO>", "endsAt": "<ISO>",
                   "timezone": "Asia/Kolkata", "date": "15 Dec 2026", "time": "03:00 PM", "endTime": "03:45 PM", "meetLink": "..." },
  "businessAssociate": { "id": "", "name": "" },
  "requestedBy": { "id": "", "name": "", "role": "TELECALLER" },
  "requestSource": "TELECALLER",
  "departmentInfo": { "id": "", "name": "" }
}
```

* **Answer:** 2xx is ACCEPTED; 408, 429, 5xx, a timeout (10 s) or no answer is tried again (+10, +30 minutes, then FAILED, and the BA and the
  Telecaller are told); any other 4xx is FAILED. The reply body is never stored. The booking is never affected.
* **Safety:** the same as Wabastore: switched on in the settings with the template marked approved, `AUTOMATION_MODE_DEMO_WHATSAPP=live`, and
  `AUTOMATION_TEST_RECIPIENTS` (only those numbers are posted while it is set; staging posts nothing else).
* **Tests:** `demo_whatsapp.test.ts` (the payload, the headers, each answer, the test-recipient rule, the webhook winning over Wabastore).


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
| 6 | Migration `20270607000100` is run and the Worker has `MEETING_LINK_SECRET` (or `GOOGLE_TOKEN_KEY`), 32+ characters | `select to_regprocedure('public.demo_public_get(uuid)');` must be non-null; a missing secret is a FAILED row that says so |
| 6b | The Worker: `WhatsApp_Access_Token` with its two variables, or `APPOINTO_WHATSAPP_WEBHOOK_URL` (or `business`, or `WHATSAPP_WEBHOOK_URL`) is set (https; a Worker secret), the mode is live (`AUTOMATION_MODE_DEMO_WHATSAPP` or `AUTOMATION_MODE`), and on the test site `AUTOMATION_TEST_RECIPIENTS` lists the number (an empty list sends nothing to any phone) | Super Admin › Automations › Demo WhatsApp shows the server's mode and sender in words (`demoWhatsAppDelivery`) |
| 7 | Something runs the sender: right after a booking (the API route kicks the Google sync, then the WhatsApp run), the 5-minute cron (since 23 Dec 2026; before, a Meet link that came late or a retry waited for the next morning) and the daily dispatch | `select status, kind, attempts, response_code, detail, created_at from demo_whatsapp_dispatches order by created_at desc limit 10;` |

What the dispatch's `status` says: no row = gates 1 to 4 (the message was never queued); `PENDING` = waiting for a run (gate 7) or for an approved
template (gate 2); `DRY_RUN` = the mode is not live (gate 6); `SKIPPED` + `detail` = the reason; `RETRY` / `FAILED` + `response_code` = the webhook's
answer; `ACCEPTED` = the automation took it (the delivery to the phone is then the automation's / Meta's).

**Worker logs** (Cloudflare → the Worker → Logs; JSON lines, never a full number, name or Meet link):

* `demo whatsapp dispatch`: one per message: `dispatch`, `demo`, `kind`, `mode`, `attempt`, `outcome`, `responseCode`, masked `to`, `hasMeetLink`.
* `demo whatsapp not sent`: the run could not start, with the `reason` (no sender connected, migration not run, no service key).
* `meeting google sync`: one per Google sync: `meeting`, `source` (`ba_demo`), `ok`, `skipped` + `reason` (the organiser has no connected Google
  Calendar), `hasMeetLink`, `conferenceStatus` (Google's own state of the Meet request: `success`, `pending`, `failure`), `error` on a refusal.
