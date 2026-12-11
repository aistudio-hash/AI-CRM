# Demo WhatsApp

The client of a Business Associate demo gets the demo's date, time, Business Associate and Google Meet link on WhatsApp. A new message goes
when the demo moves (time, Business Associate or link) and a short one when it is cancelled. Migration `20270429000200_demo_whatsapp.sql`
(it needs `20270429000100_demo_meet_on_ba_calendar.sql` first: the Meet link is made on the presenting BA's own Google Calendar).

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
