# Careers welcome WhatsApp

**Every** candidate who creates an account on the careers site gets **one** pre-approved welcome message on the mobile number they gave,
sent through its **own** WhatsApp automation webhook. (Owner's decisions, 18 Dec 2026: everyone gets it, there is no separate tick box; its own
webhook, not the onboarding / invoice one; the HR name is "The Amuwa HR team" for the first version; the draft template is `careers_welcome_v1`.)
WhatsApp expects people to have agreed to be messaged, so the careers sign-up's agreement line (which has to be accepted to create an account) and
the Privacy Policy say that a welcome message is sent on WhatsApp. Migration `20270525000100_career_welcome_whatsapp.sql`.

## What happens

1. The sign-up form has no extra field: the agreement the candidate accepts says a welcome message is sent on WhatsApp.
2. After the account is created (`POST /api/v1/candidate-auth/register`) the CRM queues one row in `career_welcome_whatsapp` (first name and the ten-digit mobile only). One row per
   sign-in account, ever: a second request does nothing. The row is deleted with the account. A failure here never fails the sign-up.
3. Right after the response the server sends it (`careerWelcomeQuietly`); the scheduled dispatch (every 5 minutes) sends the rest and the retries.
4. The server POSTs JSON to **`CAREERS_WHATSAPP_WEBHOOK_URL`**. The automation behind it routes on `stage_code = CANDIDATE_WELCOME` and sends the
   Meta template named in the payload. **Without that webhook** it goes straight through the WhatsApp API (next section).

## Straight through the WhatsApp API (23 Dec 2026)

No webhook to build: when `CAREERS_WHATSAPP_WEBHOOK_URL` is not set, the welcome uses the connection the demo messages use (`WHATSAPP_API_URL`,
`WHATSAPP_PHONE_NUMBER_ID`, the secret `WhatsApp_Access_Token`; `docs/DEMO_WHATSAPP.md`), so it comes **from the same WhatsApp number as the demo
messages** and the template must be approved for that number's account. One sender for both: `WhatsAppApiSender` in `server/demos/whatsapp.ts`.

**The careers messages' own number (24 Dec 2026).** A template exists only on the number it was approved for: on another number WhatsApp answers
`#132001 Template name does not exist in the translation`. When the careers templates are on another number than the demo ones, set
**`CAREERS_WHATSAPP_PHONE_NUMBER_ID`** and the secret **`CAREERS_WHATSAPP_ACCESS_TOKEN`** (panel: Channels, the three dots of that number, Access Token).
The candidate and the partner welcome then use that number; demo messages keep theirs. With only one of the two nothing is sent. This connection uses
the provider's direct address, because the other one answers with a queue number instead of a message id, which the CRM records as FAILED.

It starts only when **`CAREERS_WELCOME_TEMPLATE`** is set. Set it after Meta has approved the template: an unapproved one is refused, and a refused
welcome is FAILED and never sent again. Until then the welcomes wait in the queue, so look at the queue before setting it on a site with older
sign-ups. A request that got no answer in time is FAILED too ("may have been sent") and is never repeated.

## The payload

The onboarding keys (`name`, `email`, `phone`, `department`, `website`, `whatsapp_number`, `number`, `status`, `source`, `automation`, `event_key`),
then `stage_code` `CANDIDATE_WELCOME`, `automation` `Careers Welcome`, `template_name` (`careers_welcome_v1`, or `CAREERS_WELCOME_TEMPLATE`),
`template_language` `en`, `template_parameters` and the event fields. Headers: `Content-Type: application/json`, `Idempotency-Key: careers-welcome:<id>`.

`template_parameters` are the template's `{{1}}`, `{{2}}`, `{{3}}`, never empty (WhatsApp refuses an empty variable):

| # | Value (first version) |
| --- | --- |
| `{{1}}` | the candidate's first name (a name typed in lower case gets a capital letter) |
| `{{2}}` | `The Amuwa HR team` |
| `{{3}}` | `as you get started` (a later version can say `for your application to <vacancy>`) |

So the template sentence must read well with those values, for example *"Your profile is ready. {{2}} will be your point of contact {{3}}."* (the space before {{3}} is in the template: WhatsApp may trim a space at the start of a variable value)
(not "{{2}} from our HR team"). The two buttons (Open my dashboard, Know Amuwa) carry fixed addresses, so the test site and the live site each need
their own template (set `CAREERS_WELCOME_TEMPLATE` on each) or a button address with a variable ending.

Answer: 2xx = accepted. 408, 429, 5xx, a timeout (10 s) or no answer are tried again after 10 and 30 minutes, then FAILED; any other 4xx is FAILED. The
reply body is never stored. A live attempt whose result was lost (the server stopped) is FAILED, not repeated.

## The partner welcome (24 Dec 2026)

A new partner request gets one WhatsApp welcome beside its e-mail (`partnerWelcomeQuietly`), through the same WhatsApp API and with the same mode and rules.
It is on once `PARTNER_WELCOME_TEMPLATE` names the approved template (`amuwa_partner_welcome`; one variable, the first name). Owner decision: only these two
welcomes go by WhatsApp; every other step stays on e-mail. No queue and no migration: a failed send is logged and not repeated.

## Settings (Worker variables)

| Variable | Meaning |
| --- | --- |
| `AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP` | `off` (nothing queued or sent), `dry_run` (**default**: decided and logged, nothing sent; the row is final as DRY_RUN and is not sent later when the mode changes), `live`. When not set, `AUTOMATION_MODE` decides. |
| `CAREERS_WHATSAPP_WEBHOOK_URL` | the careers webhook (a Worker **secret**, https). Never falls back to `WHATSAPP_WEBHOOK_URL` or `business`. |
| `CAREERS_WELCOME_TEMPLATE` | the Meta template name for this site (webhook: default `careers_welcome_v1`). Setting it is what switches on the WhatsApp API route. |
| `AUTOMATION_TEST_RECIPIENTS` | on the test site only these numbers are ever sent to (`guardPhone`); elsewhere it still limits who receives a message when it is set. |

To go live: Meta approves the template, the owner runs the migration, sets the template name (and the webhook secret when a webhook is used), then
`AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP=live`. A first live check with the owner's own number comes before anyone else.

## Before the migration is run / before the careers site is updated

* Code before the migration: the sign-up works; the queue call and the dispatcher find no function and say so in the log (no error).
* Careers site and the CRM are independent: the sign-up call is unchanged, so either can be released first.

## Tests

`career_welcome_whatsapp.test.ts` (payload, modes, webhook, outcomes, every new candidate is queued once) and `career_welcome_whatsapp_test.sql`
(one row per account, cleaned number and name, claim, finish, retries, lost attempt, only the service role, deletion with the account).
Not covered by the API suite: the full sign-up needs the sign-in service, which the suite does not run.

## Not built (decisions for later)

* A way for a candidate to say no. Everyone is messaged once (the owner's decision); the Privacy Policy tells them. WhatsApp's own "Block" on the
  business number is the candidate's way out.

* The HR name from the vacancy the candidate came from (the CRM's sign-up call does not carry the job today).
* Delivery reports (delivered / read): the dispatch ends as ACCEPTED.
