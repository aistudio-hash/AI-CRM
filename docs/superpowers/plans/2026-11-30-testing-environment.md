# Testing Environment (staging) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the CRM run as a separate staging copy, with its own database, that can never message a real person or touch production data.
The plan covers the code, config, scripts and guides; the owner does the one-time account setup.

**Architecture:**
- One module, `server/security/stagingGuard.ts`, decides on staging who may receive an e-mail, a WhatsApp message or a call.
- The guard is applied inside every low-level sender: `sendEmail`, `postWhatsApp` and the other phone senders.
- Middleware refuses to serve when staging points at the production database.
- A banner marks the staging build.
- `wrangler.jsonc` gains `env.staging`.
- Scripts build the staging database and fill it with made-up data.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers (wrangler), Supabase / Postgres, React + Vite, esbuild-bundled Node test scripts
(`supabase/tests/*.test.ts`, run by `supabase/tests/run-unit.sh`).

**Spec:** `docs/superpowers/specs/2026-11-30-testing-environment-design.md`

## Global Constraints
- Staging is on only when `CRM_ENVIRONMENT` (server) or `VITE_CRM_ENVIRONMENT` (browser), trimmed and lower-cased, equals `staging`. Any other
  value leaves production behaviour unchanged.
- The approved list is the existing `AUTOMATION_TEST_RECIPIENTS`:
  - It is parsed by `automationSettings().testRecipients` (`server/automations/config.ts`).
  - E-mails are matched lower-cased.
  - Phones are matched on their last 10 digits.
- Catch-all variable: `STAGING_CATCH_ALL_EMAIL`. Redirected subject: `[TEST → <original address>] <original subject>`. Redirected mail has no CC
  and no BCC.
- Log / result text when not sent: `Staging: not a test recipient`.
- Production database guard: `PRODUCTION_SUPABASE_HOST`. The 503 message is `Staging is pointed at the production database`.
- Banner text: `TEST ENVIRONMENT — made-up data; messages go to the test inbox`. Tab title prefix: `[TEST] `.
- Made-up data:
  - e-mails `@example.com`;
  - phones `+91 90000 0xxxx`;
  - names start with `[SAMPLE]`;
  - 30 customers and 40 leads.
- Never log or return an address or phone in full. Use the existing `maskEmail` (`server/automations/...`) style.
- Commit trailers: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01DRUuwCMovMyFKFp36qpAjo`.

## Review Focus
- `CRM_ENVIRONMENT=" Staging"` (spaces or capitals): it must still count as staging, or messages would reach real people. This is tested in
  Task 1.
- A list entry such as `Tester@Mail.com ` or a phone written as `+91 98765-43210` must still match. Tested in Task 1.
- `EMAIL_CC` / `EMAIL_BCC` set on the staging Worker must not carry a redirected e-mail to a real person. Tested in Task 2.
- `SUPABASE_URL` written with a trailing slash or capitals still matches `PRODUCTION_SUPABASE_HOST`. Tested in Task 4.
- A sensitive e-mail (a password link) on staging still goes to the catch-all, because testers need the link. Tested in Task 2.

---

### Task 1: The staging guard module

**Files:**
- Create: `server/security/stagingGuard.ts`
- Test: `supabase/tests/staging_guard.test.ts`
- Modify: `supabase/tests/run-unit.sh` (add `staging_guard` to the unit list on line 9)

**Interfaces:**
- Produces:
  - `isStaging(env?: Record<string, string | undefined>): boolean`. It defaults to `process.env`.
  - `type EmailDecision = { action: 'SEND' } | { action: 'REDIRECT'; to: string; subject: string } | { action: 'BLOCK'; detail: string }`
  - `guardEmail(to: string, subject: string, tests: { emails: Set<string> } | null, env?): EmailDecision`. Outside staging it always returns
    `SEND`.
  - `guardPhone(phone: unknown, tests: { phones: Set<string> } | null, env?): { allowed: true } | { allowed: false; detail: string }`
  - `productionDatabaseRefusal(env?): string | null`. It returns the 503 message, or null.
  - `STAGING_NOT_RECIPIENT = 'Staging: not a test recipient'`

- [ ] **Step 1:** Write `staging_guard.test.ts`, in the `check()` style of `password_link_lifetime.test.ts`. Assertions:
  - **Outside staging:**
    - `isStaging({})` is false; `isStaging({CRM_ENVIRONMENT:'production'})` is false; `isStaging({CRM_ENVIRONMENT:' Staging '})` is true.
    - With production env: `guardEmail('a@b.com','Hi',null,prod)` gives `{action:'SEND'}`, and `guardPhone('9876543210',null,prod)` is allowed.
  - **E-mail on staging** (env `{CRM_ENVIRONMENT:'staging', STAGING_CATCH_ALL_EMAIL:'qa@amuwa.test'}`, list `{emails:new Set(['tester@mail.com'])}`):
    - `guardEmail('Tester@Mail.com ','Hi',list,env)` gives `SEND`.
    - `guardEmail('real@cust.com','Invoice 12',list,env)` gives `{action:'REDIRECT', to:'qa@amuwa.test', subject:'[TEST → real@cust.com] Invoice 12'}`.
    - With no `STAGING_CATCH_ALL_EMAIL`, it gives `{action:'BLOCK', detail:'Staging: not a test recipient'}`.
    - With `tests === null`, everything is redirected (or blocked when there is no catch-all).
  - **Phone on staging:**
    - `guardPhone('+91 98765-43210',{phones:new Set(['9876543210'])},env)` is allowed.
    - `guardPhone('9000000001', sameList, env)` gives `{allowed:false, detail:'Staging: not a test recipient'}`.
    - `guardPhone(null, sameList, env)` is not allowed.
  - **Production database:**
    - `productionDatabaseRefusal({CRM_ENVIRONMENT:'staging', SUPABASE_URL:'https://ABC.supabase.co/', PRODUCTION_SUPABASE_HOST:'abc.supabase.co'})`
      gives `'Staging is pointed at the production database'`.
    - A different host gives null.
    - In production it gives null even when the hosts match.
- [ ] **Step 2:** Run `bash supabase/tests/run-unit.sh 2>&1 | grep -A3 "=== staging_guard"`. Expected: an esbuild error, because the module
  does not exist.
- [ ] **Step 3:** Implement the module with the signatures above. Normalise e-mails with trim + lower-case and phones with the last 10
  digits.
- [ ] **Step 4:** Re-run. Expected: every `ok -` line, no `FAILED`.
- [ ] **Step 5:** Commit: `Staging guard: who may receive e-mail, WhatsApp and calls on the test environment`.

### Task 2: Guard every e-mail and `postWhatsApp`

**Files:**
- Modify: `server/automations/providers.ts`. `sendEmail` (line ~262) gets the guard first, before provider routing and the ledger.
  `postWhatsApp` (line ~559) gets `guardPhone` on `payload.phone`.
- Test: `supabase/tests/staging_senders.test.ts` (new; add `staging_senders` to `run-unit.sh`).

**Interfaces:**
- Consumes: Task 1's `guardEmail`, `guardPhone`, `STAGING_NOT_RECIPIENT`.
- Produces: `sendEmail` and `postWhatsApp` keep their signatures.
  - A blocked e-mail returns `{ ok:false, retry:false, code:null, ref:null, detail: STAGING_NOT_RECIPIENT, errorCategory:'SUPPRESSED' }`.
  - A redirected e-mail is sent to the catch-all, with the new subject, `cc: []` and `bcc: []`, overriding `s.email.cc` / `s.email.bcc`.

- [ ] **Step 1:** Write the tests:
  - **Setup:** set `process.env` to staging, `EMAIL_PROVIDER=resend`, a dummy `RESEND_API_KEY`, `EMAIL_CC=boss@real.com`,
    `STAGING_CATCH_ALL_EMAIL=qa@amuwa.test`, `AUTOMATION_TEST_RECIPIENTS=tester@mail.com,9876543210`, `WHATSAPP_WEBHOOK_URL=https://wa.example/hook`.
  - Stub `globalThis.fetch` to record each request URL and JSON body and answer 200 `{"id":"x"}`.
  - Build the settings with `automationSettings()`, and pass `opts.ledger = null`.
  - **E-mail checks:**
    - `sendEmail(s,{email:'real@cust.com',name:'R'},{subject:'Invoice 12',html:'h',text:'t'},undefined,{ledger:null})`: the recorded body
      `to` contains only `qa@amuwa.test`, the subject is `[TEST → real@cust.com] Invoice 12`, and there is no `cc` / `bcc` containing
      `boss@real.com`.
    - The same for `tester@mail.com`: the body's `to` is `tester@mail.com` and the subject is unchanged.
    - The same with `{category:'AUTH'}` (sensitive) to `real@cust.com`: redirected to the catch-all.
    - With `STAGING_CATCH_ALL_EMAIL` removed (settings rebuilt): the result's `detail === 'Staging: not a test recipient'` and fetch was not
      called.
  - **WhatsApp checks:**
    - `postWhatsApp(s,{...payload, phone:'9000000001'})`: not ok, the detail is the staging text, and no fetch.
    - With `phone:'+91 98765 43210'`: fetch is called once.
  - **Production:** with `CRM_ENVIRONMENT=production`, `sendEmail` to `real@cust.com` sends to `real@cust.com`. This guards against a regression.
  - Reset the cached settings between cases if `automationSettings` caches. Check `config.ts`; if it caches, use its existing reset export,
    or construct the settings directly.
- [ ] **Step 2:** Run the `staging_senders` block of `run-unit.sh`. Expected: `FAILED` on the first redirect check.
- [ ] **Step 3:** Implement the guard at the top of `sendEmail`:
  - **REDIRECT:** replace `to.email` and `mail.subject`, and force empty CC / BCC, including the settings' CC / BCC.
  - **BLOCK:** return the blocked result.
  - Apply `guardPhone` in `postWhatsApp` before the webhook check.
- [ ] **Step 4:** Re-run. Expected: all `ok`. Then run `npm run typecheck`. Expected: exit 0.
- [ ] **Step 5:** Commit: `Staging: e-mail goes to testers or the test inbox; WhatsApp webhook only to test numbers`.

### Task 3: Guard the other phone senders and the automation webhooks

**Files (modify each send function so it consults `guardPhone`, or `guardEmail` for an e-mail-only webhook target, before any fetch):**
- `server/invoices/whatsapp.ts`: where it already checks `testRecipients` (~line 145).
- `server/automations/subscriptionMessages.ts`: the WhatsApp sender (~line 181).
- `server/leads/whatsapp.ts`: its send function.
- `server/automations/bolify.ts`: `BolifyWebhookSender.post` and `BolifyApiSender.post`.
- `server/services/AutomationService.ts`: the EMAIL / WHATSAPP / AI_CALLING webhook post. Allow it when the target's e-mail is a test
  recipient (EMAIL) or its phone is (WHATSAPP, AI_CALLING). Otherwise skip, with the staging detail.
- Test: extend `supabase/tests/staging_senders.test.ts`.

**Interfaces:**
- Consumes: Task 1's `guardPhone`, `guardEmail`, `STAGING_NOT_RECIPIENT`.
- Produces: each sender returns its existing "skipped / not sent" shape, with `detail` (or the outcome detail) `Staging: not a test recipient`.
  Each sender's outcome enum keeps its existing values: use `SKIPPED` where the sender has it, otherwise its "not sent" equivalent.

- [ ] **Step 1:** For each of the five senders, add a pair of checks in the same staging env with fetch stubbed:
  - an unlisted number gives no fetch and the staging detail;
  - a listed number gives exactly one fetch.
  - **Call them through the function each module exports** (look up each module's export: for example the invoice WhatsApp job runner,
    `new BolifyApiSender(cfg).callCustomer(...)`). Where a module's send is not exported, export the smallest existing function that does the
    send, rather than writing a new wrapper.
- [ ] **Step 2:** Run. Expected: `FAILED` on the first unlisted-number check.
- [ ] **Step 3:** Add the guard in each sender before its fetch.
- [ ] **Step 4:** Run `staging_senders`, then the existing `bolify`, `invoice_whatsapp`, `lead_whatsapp` and `subscription_messages` unit
  tests. Expected: all pass. They run with no `CRM_ENVIRONMENT`, so behaviour is unchanged.
- [ ] **Step 5:** Commit: `Staging: invoice / subscription / lead WhatsApp, Bolify calls and automation webhooks only reach test recipients`.

### Task 4: Refuse the production database, and the environment in /health

**Files:**
- Modify: `server/app.ts`:
  - a middleware registered before the routes: if `productionDatabaseRefusal()` returns a message, answer 503
    `{ ok:false, error:{ code:'MISCONFIGURED', message } }` for every path;
  - `/health` (line ~135) adds `environment` (`'staging'` or `'production'`), and on staging `staging: { catchAll: boolean, testRecipients:
    number }`, a count only.
- Test: `supabase/tests/staging_app.test.ts` (new; add to `run-unit.sh`), using `app.request('/api/v1/health')` (check how other unit tests
  import the Hono app, e.g. `health_database.test.ts`).

**Interfaces:**
- Consumes: Task 1's `isStaging`, `productionDatabaseRefusal`.

- [ ] **Step 1:** Write the tests:
  - with staging env, `SUPABASE_URL=https://Prod.supabase.co/` and `PRODUCTION_SUPABASE_HOST=prod.supabase.co`: `GET /api/v1/health` gives
    503, and the body contains `Staging is pointed at the production database`;
  - a different host: `/health` gives 200, `data.environment === 'staging'`, `data.staging.catchAll === true`, and the body contains no `@`;
  - production env: no `staging` key.
- [ ] **Step 2:** Run. Expected: `FAILED` (503 not returned).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `staging_app` and `health_database`. Expected: pass.
- [ ] **Step 5:** Commit: `Staging refuses to run against the production database; /health shows the environment`.

### Task 5: The TEST ENVIRONMENT banner

**Files:**
- Create: `src/components/common/EnvironmentBanner.tsx`, exporting:
  - `environmentBannerText(env: string | undefined): string | null`;
  - `EnvironmentBanner()`, which reads `import.meta.env.VITE_CRM_ENVIRONMENT`, renders a fixed top strip (amber, small, `role="status"`)
    and prefixes `document.title` with `[TEST] ` once.
- Modify: `src/main.tsx`: render `<EnvironmentBanner />` as the first child inside `<ErrorBoundary>`, so it appears on every entry (staff,
  client, booking, set-password).
- Modify: `src/vite-env.d.ts` (or wherever `ImportMetaEnv` is declared): add `VITE_CRM_ENVIRONMENT?: string`.
- Test: `supabase/tests/environment_banner.test.ts` (unit; add it to the `run-unit.sh` list and to the `--define:import.meta.env={}` group).

- [ ] **Step 1:** Write the test:
  - `environmentBannerText('staging')` equals `'TEST ENVIRONMENT — made-up data; messages go to the test inbox'`;
  - `environmentBannerText(' Staging ')` is the same;
  - `'production'`, `''` and `undefined` give null.
- [ ] **Step 2:** Run. Expected: esbuild error (missing module).
- [ ] **Step 3:** Implement. The strip must not cover the app's top bar: reserve its height with a spacer div of the same height.
- [ ] **Step 4:** Run the test, `npm run typecheck` and `npm run build`. Expected: pass. Then `grep -l "TEST ENVIRONMENT" dist/assets/*.js` finds
  the text (it is bundled, but shown only on staging).
- [ ] **Step 5:** Commit: `Test environment banner on every page of the staging build`.

### Task 6: `env.staging` in wrangler, and CI on the staging branch

**Files:**
- Modify: `wrangler.jsonc`. Add:
  ```
  "env": { "staging": {
    "name": "ai-crm-staging",
    "vars": { "CRM_PLATFORM": "cloudflare", "CRM_ENVIRONMENT": "staging", "SCHEDULED_ENABLED": "true", "AUTOMATION_MODE": "live" },
    "ratelimits": [ { "name": "FLOOD_LIMITER", "namespace_id": "1002", "simple": { "limit": 600, "period": 60 } } ],
    "version_metadata": { "binding": "CF_VERSION_METADATA" },
    "triggers": { "crons": ["30 3 * * *", "0 5 * * *", "*/5 * * * *"] }
  } }
  ```
  Repeat any other key that the dry run reports as not inherited.
- Modify: `.github/workflows/ci.yml`: `push.branches: [main, staging]`.

- [ ] **Step 1:** Run `npm run build && npx wrangler deploy --dry-run --env staging --outdir /tmp/claude-0/-home-user/e72dd6b8-fd49-5529-9433-b20deaf89c4f/scratchpad/wr-staging`
  before the change. Expected: a warning or error that no `staging` environment exists.
- [ ] **Step 2:** Edit `wrangler.jsonc` and `ci.yml`.
- [ ] **Step 3:** Run the same dry run. Expected: it succeeds, names `ai-crm-staging`, and lists the vars `CRM_ENVIRONMENT: "staging"` and
  `FLOOD_LIMITER`, with no "not inherited" warnings left. Then run `npx wrangler deploy --dry-run` (production). Expected: it still names `ai-crm`
  with `CRM_ENVIRONMENT: "production"`.
- [ ] **Step 4:** Commit: `wrangler: staging environment (ai-crm-staging); CI also runs on the staging branch`.

### Task 7: Build the staging database from the migrations

**Files:**
- Create: `scripts/staging/apply-migrations.sh`.
  - **Usage:** `apply-migrations.sh <database-url> [--continue]`, with `PRODUCTION_SUPABASE_HOST` read from the environment.
  - It refuses with exit 2 when the URL's host (case-insensitive) equals `PRODUCTION_SUPABASE_HOST`, or when `PRODUCTION_SUPABASE_HOST` is
    unset.
  - It refuses with exit 3 when `select to_regclass('public.profiles') is not null` is true, unless `--continue` is given.
  - Otherwise it applies every `supabase/migrations/*.sql` in `ls` order with `psql -v ON_ERROR_STOP=1 -q`, printing each file name. It stops
    at the first failure, naming the file.
- Test: `supabase/tests/staging_migrations.sh` (new). This is not in CI's unit list: it needs local Postgres, so it is called from `run.sh` at
  the end, the same way the other SQL checks are.

- [ ] **Step 1:** Write the test:
  - create the database `crm_staging_test`, apply `supabase/tests/supabase_shim.sql` (standing in for Supabase's auth / storage), then run the
    script against `postgresql:///crm_staging_test` with `PRODUCTION_SUPABASE_HOST=prod.example.co`;
  - expect exit 0 and `public.profiles` to exist;
  - run it again: expect exit 3;
  - run it with `PRODUCTION_SUPABASE_HOST` equal to the URL's host: expect exit 2;
  - run it with `PRODUCTION_SUPABASE_HOST` unset: expect exit 2;
  - drop the database at the end.
- [ ] **Step 2:** Run `PGHOST=/var/run/postgresql PGUSER=root bash supabase/tests/staging_migrations.sh`. Expected: fails, because the script is
  missing.
- [ ] **Step 3:** Implement the script. Use the URL as given for psql. Extract the host with
  `node -e "console.log(new URL(process.argv[1]).hostname)"`; for `postgresql:///db` the host is empty, which is "not production".
- [ ] **Step 4:** Run the test again. Expected: `=== STAGING MIGRATIONS CHECKS PASSED ===`.
- [ ] **Step 5:** Commit: `Script that builds the staging database from the migrations, never against production`.

### Task 8: Made-up sample data

**Files:**
- Create: `scripts/staging/sample-data.mjs`. It exports `sampleCustomers(): object[]` (30) and `sampleLeads(): object[]` (40). The data is
  deterministic:
  - names `[SAMPLE] <Indian first name> <surname>`;
  - e-mails `sample.<n>@example.com`;
  - phones `+91 90000 0<4-digit n>`;
  - spread over stages and the two QA sandbox departments by name.
  The exact field names are those of the API create bodies found in step 3.
- Create: `scripts/staging/seed-sample-data.mjs`.
  - **Usage:** `API_URL=... SUPABASE_URL=... SUPABASE_ANON_KEY=... SA_EMAIL=... node scripts/staging/seed-sample-data.mjs [--dry-run]`.
  - It signs in like `seed-test-accounts.mjs` (reuse its sign-in pattern, with the password prompt and no echo).
  - It first calls `GET ${API_URL}/health` and refuses (exit 2) unless `data.environment === 'staging'`.
  - It then creates any missing customers and leads through the existing create endpoints, looked up by name, so it is safe to re-run.
- Not seeded: attendance days. Punches are made by each person themselves through the API, so testers create attendance by punching in
  with their test logins. This is a ruling against spec §5's "a handful of attendance days".
- Modify: `package.json`: add the script `"seed:sample-data": "node scripts/staging/seed-sample-data.mjs"`.
- Test: `supabase/tests/staging_sample_data.test.ts` (unit; add to `run-unit.sh`).

- [ ] **Step 1:** Write the test:
  - 30 customers and 40 leads;
  - every e-mail ends `@example.com`;
  - every phone matches `/^\+91 90000 0\d{4}$/`;
  - every name starts with `[SAMPLE] `;
  - all e-mails and phones are unique;
  - two calls give deep-equal output.
- [ ] **Step 2:** Run. Expected: an error, because the module is missing.
- [ ] **Step 3:** Find the customer and lead create endpoints and their zod bodies in `server/routes.ts` and `shared/validation.ts`, then
  implement both files to match them.
- [ ] **Step 4:** Run the test. Then run `node scripts/staging/seed-sample-data.mjs --dry-run` with `API_URL` set to a local stub that answers
  `/health` with `environment: 'production'`. Expected: exit 2 and the message "This is not a staging environment".
- [ ] **Step 5:** Commit: `Made-up sample customers and leads for the staging environment`.

### Task 9: Guides

**Files:**
- Create: `docs/TESTING_ENVIRONMENT.md`, with the sections the spec §6 names:
  - **Owner one-time setup checklist, in order:**
    1. Supabase project (region nearest India).
    2. `apply-migrations.sh`.
    3. Auth settings: sign-up closed, OTP expiry 86400, and the send-email hook pointing at the staging Worker.
    4. Cloudflare Worker `ai-crm-staging`, with a Workers Builds connection on branch `staging`, deploy command
       `npx wrangler deploy --env staging`, and build variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CRM_ENVIRONMENT=staging`
       and `VITE_TURNSTILE_SITE_KEY`.
    5. Custom domain `test.amuwacorporation.com`.
    6. Worker secrets and variables: Supabase keys, `PRODUCTION_SUPABASE_HOST`, `STAGING_CATCH_ALL_EMAIL`, `AUTOMATION_TEST_RECIPIENTS`,
       `CRON_SECRET`, the hook secret, VAPID, the e-mail provider, the R2 bucket `ai-crm-staging-files`, and Turnstile.
    7. Create the `staging` branch from `main`.
    8. Seed the logins and the sample data.
  - **The flow:** feature PR → `staging` → testers → `main`.
  - **What is real and what is caught:** the table from the conversation.
  - **Reset.**
  - **For testers:** the address, the logins file, the inbox, how to get added to the list, and reporting bugs.
- Modify:
  - `docs/TESTING_CHECKLIST.md` and `docs/DEPLOYMENT_AND_ROLLBACK.md`: a "Tested on staging" step, with a link.
  - `.env.example`: `STAGING_CATCH_ALL_EMAIL`, `PRODUCTION_SUPABASE_HOST` and `VITE_CRM_ENVIRONMENT`, commented, with one line each.
  - Any docs index that `npm run docs:check` requires to list new pages.

- [ ] **Step 1:** Run `npm run docs:check`. Expected: OK at the start (baseline).
- [ ] **Step 2:** Write the files.
- [ ] **Step 3:** Run `npm run docs:check`. Expected: OK, with the page count one higher if docs are counted.
- [ ] **Step 4:** Commit: `Guide: setting up and using the testing environment`.

### Finish
- Run the full suites: `npm run typecheck`, `npm run build`, `bash supabase/tests/run-unit.sh` (known failures on main are not ours; compare
  them with the `main` baseline) and `run.sh`.
- Final whole-branch review (opus).
- Open one PR into `main`. Do not merge or deploy.
