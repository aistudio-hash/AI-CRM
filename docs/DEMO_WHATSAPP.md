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

`supabase/tests/demo_whatsapp_test.sql` (database), `demo_whatsapp.test.ts` (sender), the "demo WhatsApp" block of `api_integration.test.ts`,
`ui_demo_whatsapp.test.mjs` (screens).

## Sending through the WhatsApp automation webhook (`WHATSAPP_WEBHOOK_URL`)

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
  "template_name": "demo_confirmation_ba", "template_language": "en", "template_parameters": ["name", "date", "time", "BA", "link"],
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


## Troubleshooting: no Meet link, or no WhatsApp after a booking (December 2026)

Every link in the chain is a precondition of the next, so check them **in this order** and stop at the first that fails. All the queries are
read-only; run them in the staging SQL editor.

1. **Both migrations run** (`20270430000100` Meet on the BA's calendar, then `20270430000200` demo WhatsApp). Before they run, nothing new
   happens and the screens look as before:

   ```sql
   select to_regclass('public.meeting_stale_events') as meet_migration, to_regclass('public.demo_whatsapp_settings') as whatsapp_migration;
   ```

2. **Google is configured on the Worker** (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` in `ai-crm-staging` → Settings →
   Variables and Secrets; `docs/MEETINGS_GOOGLE_CALENDAR.md`). Without them the CRM treats Google as not configured: no "Connect Google
   Calendar" banner appears and every online demo shows "Meet link pending" for ever.

3. **The presenting Business Associate has connected Google** (the demo goes on the BA's own calendar, never the Telecaller's):

   ```sql
   select p.email, g.status, g.last_error, g.connected_at
     from public.google_calendar_connections g join public.profiles p on p.id = g.profile_id
    where p.email = 'qa.business.associate@example.com';   -- no row: not connected
   ```

4. **The demo's meeting synced and got its link:**

   ```sql
   select d.id as demo_id, d.starts_at, d.status, m.google_sync_status, m.google_sync_error, m.google_sync_attempts, m.meet_link is not null as has_link
     from public.ba_demos d left join public.meetings m on m.source_type = 'ba_demo' and m.source_id = d.id
    order by d.created_at desc limit 10;
   ```

   `NOT_CONNECTED`: step 3. `FAILED` with an error: Google refused (the error says why). `PENDING` that never moves: the sync has not run
   (it runs right after a booking and on the cron).

5. **The demo WhatsApp is on and the template approved** (the migration creates it OFF and not approved; Super Admin → Demo WhatsApp also
   shows the server's own note: mode, and whether `WHATSAPP_WEBHOOK_URL` is set):

   ```sql
   select enabled, booked_template, booked_approved, rescheduled_approved, cancelled_approved from public.demo_whatsapp_settings;
   ```

6. **What happened to each message** (no row for a demo: nothing was queued, because the demo has no Meet link yet or step 5 is off):

   ```sql
   select demo_id, kind, status, attempts, response_code, detail, recipient_masked, created_at
     from public.demo_whatsapp_dispatches order by created_at desc limit 20;
   ```

   `DRY_RUN`: the server is not in live mode. `SKIPPED` "not in AUTOMATION_TEST_RECIPIENTS": add the QA number to that variable on staging.
   `SKIPPED` "template is not approved": step 5. `FAILED` "no valid Indian mobile number": the lead's phone. `ACCEPTED` (HTTP 2xx) but no
   message on the phone: the WhatsApp automation received it; check its run for `stage_code` `DEMO_BOOKED` and the template there.
