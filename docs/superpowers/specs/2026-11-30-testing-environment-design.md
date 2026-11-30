# Testing environment (staging) — design

## Why
Amuwa has a manual testing team. They need to test the whole CRM — every role, every screen, the e-mails and WhatsApp messages — without
any risk to real data or real people. Today the only shared place to test is production: pull-request previews and the test accounts
(`scripts/seed-test-accounts.mjs`) both use the live database, and anything sent from there reaches real people.

## Goals
- A second, complete copy of the CRM ("staging") at its own address, with its **own database**, that testers use every day.
- Changes reach staging before production: merge to a `staging` branch → the test site updates automatically → testers approve → the
  change goes to `main` → production.
- **Made-up data only**: a login for every role and sample customers / leads, created by script. No real customer or employee data.
- **Nothing reaches a real person from staging:**
  - E-mails to anyone not on the testers' list are redirected to one shared test inbox, with the original recipient shown in the subject.
  - E-mails to the testers' own addresses (the approved list) are delivered for real.
  - WhatsApp messages and AI calls go only to approved-list numbers; every other one is skipped and logged.
  - Push notifications work for real (only testers' devices subscribe on staging).
  - Scheduled jobs run, so reminders can be tested.
- Testers always know they are on staging (a visible banner).
- A short guide for the testing team, and a setup guide for the owner.

## Non-goals
- A database per pull request (Supabase branching: paid, more than a manual team needs).
- Copying production data, scrambled or not. It could be added later.
- Automating the owner's account setup (Supabase project, Cloudflare Worker, DNS): those are one-time dashboard steps, documented.
- Changing anything about how production behaves.

## Anti-goals (a failure even if everything else works)
- Staging talking to the production database — for example a wrong `SUPABASE_URL` pasted into the staging Worker.
- A tester's action e-mailing, WhatsApp-ing or calling a real customer or employee.
- Production picking up a staging-only switch and starting to redirect or skip real messages.

## Approaches considered
1. **A full staging copy with its own database — chosen by the owner.** A second free Supabase project, a second Cloudflare Worker at
   `test.amuwacorporation.com`, and a `staging` branch. Cost: one more free project and a free Worker. The database can move to the Contabo
   server later, next to production.
2. Keep testing in production with sandbox departments (today) — rejected: live tables, real scheduled jobs and real notifications.
3. A fresh database per pull request (Supabase branching) — rejected: paid, and too much for manual testing.

## Decided with the owner
- Approach 1, with made-up data.
- E-mail: a shared test inbox catches everything, and the testers' own addresses get real e-mails (the approved list).
- WhatsApp: only approved numbers get real messages; others are logged only.

## Design

### 1. Environments
- `CRM_ENVIRONMENT` already exists (`wrangler.jsonc` vars: `production`). Staging sets it to `staging`.
- `wrangler.jsonc` gains an `env.staging` block:
  - Worker name `ai-crm-staging`;
  - the same crons;
  - `CRM_ENVIRONMENT=staging`;
  - its own rate-limit namespace.
- The owner adds the custom domain `test.amuwacorporation.com` to that Worker in Cloudflare.
- Deploy: a second Workers Builds connection, on the `staging` branch, runs `npx wrangler deploy --env staging`. Its build variables
  (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CRM_ENVIRONMENT=staging`) point at the staging Supabase project.
- Staging has its own secrets: Supabase keys, `CRON_SECRET`, auth hook secret and VAPID keys.
- Staging has its own private R2 bucket, `ai-crm-staging-files`. The Turnstile keys come from a separate widget for the test hostname.

### 2. The staging guard (the code change)
One small module, `server/security/stagingGuard.ts`, used by every sender that reaches a person:

- **`isStaging()`** is true only when `CRM_ENVIRONMENT` is exactly `staging`. Production, local and unset are never staging, so nothing
  changes there.
- **`guardEmail(to, subject)`** decides what happens to an e-mail on staging:
  - If `to` is on `AUTOMATION_TEST_RECIPIENTS`, it is delivered as is.
  - Otherwise, if `STAGING_CATCH_ALL_EMAIL` is set, it is redirected there, with the subject `[TEST → original@address] original subject`.
    CC and BCC are dropped.
  - Otherwise it is not sent, and logged as `Staging: not a test recipient`.
- **`guardPhone(number)`** decides what happens to a WhatsApp message or a call on staging: an approved number is allowed; anything else is
  skipped with `Staging: not a test recipient`.
- **Where the guard goes:** it is applied at the lowest level, so no caller can miss it:
  - `sendEmail` in `server/automations/providers.ts`. Every e-mail goes through it, including the Supabase Auth hook, invoices, HR,
    meetings and quotations.
  - `postWhatsApp` in the same file.
  - The other WhatsApp and call senders:
    - `server/invoices/whatsapp.ts`
    - `server/automations/subscriptionMessages.ts`
    - `server/leads/whatsapp.ts`
    - `server/automations/bolify.ts`
  - `AutomationService` webhooks that carry a person's contact details: on staging they are only sent to approved recipients.
  - The existing per-caller `testRecipients` checks stay as they are. On staging the guard comes on top of them.
- **Refuse the production database.** On staging, the Worker refuses every request with 503 "Staging is pointed at the production database"
  when `SUPABASE_URL`'s host equals `PRODUCTION_SUPABASE_HOST`. That variable is set on staging only, to production's host. The check also runs
  in the scheduled handler.
- **Status in `/api/v1/health`:** the response reports `environment` and, on staging, whether the catch-all and the approved list are set.
  Addresses are never shown.

### 3. The banner
When `VITE_CRM_ENVIRONMENT=staging`, every page — staff, client portal and the login screen — shows a thin fixed banner: "TEST ENVIRONMENT
— made-up data; messages go to the test inbox". The browser tab title is prefixed with `[TEST]`. Production builds never render it.

### 4. The database
- `scripts/staging/apply-migrations.sh "$STAGING_DB_URL"` applies every file in `supabase/migrations/` in filename order with
  `psql -v ON_ERROR_STOP=1`. It refuses to run when the URL's host is `PRODUCTION_SUPABASE_HOST`, or when the database already has CRM tables
  unless `--continue` is given.
- Later migrations are pasted by hand into staging first, then into production, as today. Staging is the rehearsal.
- **Reset:** documented as "delete and re-create the Supabase project, then run the setup again". A data-wipe script is not built (YAGNI).

### 5. Made-up data
- **Logins:** `npm run seed:test-accounts` already does every role, through the API, with `--domain` and `--prefix`. It is pointed at
  staging, and the guide gives the exact command. The script itself does not change.
- **Sample business data:** a new `scripts/staging/seed-sample-data.mjs` creates, through the staging API, as the Super Admin:
  - 30 customers and 40 leads, spread over the sandbox departments and stages, with fake Indian names, `example.com` e-mails and
    `+91 90000 0xxxx` numbers;
  - one subscription close to expiry;
  - a handful of attendance days for the test staff.
  - It refuses to run unless `/api/v1/health` reports `environment: staging`. Re-running adds nothing twice (it looks up by an `[SAMPLE]` tag
    or name).

### 6. Guides
- `docs/TESTING_ENVIRONMENT.md` covers:
  - **For the owner:** the one-time setup checklist — Supabase project, migrations, auth settings and hook, Cloudflare Worker, domain,
    variables, R2 bucket, Turnstile, the Workers Builds connection, seeding, and the approved list;
  - the `staging` branch flow;
  - how to reset;
  - what is real and what is caught.
- **For testers:** the address, the logins file, the test inbox, how to add their own e-mail or phone to the approved list (ask the owner),
  and how to report a bug (the CRM's own Bugs page on staging, or production's).
- `docs/TESTING_CHECKLIST.md` and `docs/DEPLOYMENT_AND_ROLLBACK.md` link to it, and gain the step "tested on staging".

## Testing the code change
- **Unit tests for `stagingGuard`:**
  - production and unset → unchanged;
  - staging + listed → delivered;
  - staging + unlisted + catch-all → redirected, with the subject and no CC / BCC;
  - staging + unlisted, no catch-all → not sent;
  - phone listed / unlisted;
  - the production-database refusal.
- **Unit tests at each sender**, with fetch stubbed: on staging, `sendEmail`, `postWhatsApp`, and the invoice, subscription, lead and Bolify
  senders send only what the guard allows, and the Resend / SES / SMTP request carries the redirected address.
- **Browser test:** the banner shows with `VITE_CRM_ENVIRONMENT=staging` and is absent otherwise.
- **The full existing suites stay green.**

## Settled after the builder check (my calls, checked in the code)
- **"AI calls" means BolifyAI voice calls** (`bolify.ts`, both the webhook and API senders). LLM calls (`server/ba/ai.ts` and the other
  `*/ai.ts`) reach no person and are untouched; with made-up data nothing personal reaches them. Crocodial's client is read-only (GET only)
  and is untouched; staging simply has no Crocodial tokens.
- **E-mail has one exit:** every e-mail sender (invoices, auth hook, HR, recruitment, welcome, wallet PIN, staff passwords, customer import,
  meetings, quotations) calls `sendEmail`, so guarding it covers them all.
- **Phone senders guarded:**
  - `postWhatsApp`;
  - `invoices/whatsapp.ts`;
  - the WhatsApp sender in `subscriptionMessages.ts`;
  - `leads/whatsapp.ts`;
  - both Bolify senders;
  - the three `AutomationService` Google Apps Script webhooks (EMAIL, WHATSAPP, AI_CALLING). On staging a webhook call is skipped unless its
    target e-mail or phone is on the list.
- **The guard runs regardless of `AUTOMATION_MODE`, and fails closed.** Staging sets `AUTOMATION_MODE=live`, so messages really flow through
  the guard. With no approved list:
  - nothing is sent to any phone;
  - e-mail goes to the catch-all, or nowhere if none is set.
- **Wrangler:** `vars`, `ratelimits` (own `namespace_id`) and `version_metadata` are not inherited, so `env.staging` repeats them. Its vars are
  `CRM_PLATFORM=cloudflare`, `CRM_ENVIRONMENT=staging`, `SCHEDULED_ENABLED=true` and `AUTOMATION_MODE=live`. Assets, the crons, `alias` and
  `compatibility_*` are checked with `wrangler deploy --dry-run --env staging` and repeated if needed.
- **Migrations from empty:** CI already builds the whole chain from an empty Postgres on every run, with `supabase/tests/supabase_shim.sql`
  standing in for Supabase's own `auth` / `storage`. A real Supabase project has those, so the shim is not applied there.
  - The `supabase/run_these_*.sql` files are older paste bundles of the same migrations and are not applied.
  - "Already has CRM tables" means `public.profiles` exists.
  - If a migration fails on the real project, the script stops at that file, and the guide says how to report it.
- **Push:** staging has its own VAPID keys and its own subscriptions table, so production devices can never get a staging push.
- **CI:** `ci.yml` also runs on pushes to `staging`.

## Left to the builder
- Exact sample names and numbers, the banner's colour (a neutral amber strip in the brand style), and the log wording.
- Whether `guardEmail` lives in `providers.ts` or its own module (own module preferred, for testing).
