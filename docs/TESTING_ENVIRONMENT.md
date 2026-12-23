# Testing environment (staging)

A second, complete copy of the CRM where the testing team tests every change before it reaches staff and customers. It has its own address,
its own database and made-up data. Nothing done there touches the live CRM or reaches a real customer or employee.

| | Live CRM | Testing environment |
| --- | --- | --- |
| Address | crm.amuwacorporation.com | test.amuwacorporation.com |
| Database | the production Supabase project | its own Supabase project |
| Cloudflare Worker | `ai-crm` (branch `main`) | `ai-crm-staging` (branch `staging`) |
| Data | real | made up: `[SAMPLE]` customers / leads, `@example.com` logins |
| How you can tell | — | a **TEST ENVIRONMENT** label at the bottom of every page, and `[TEST]` in the browser tab |

Design: `docs/superpowers/specs/2026-11-30-testing-environment-design.md`.

## 1. How a change travels

```
feature branch (from staging) ──PR──▶ staging ──(test on test.amuwacorporation.com)──▶ release PR: staging ──▶ main ──▶ live CRM
```

1. A developer starts the change from the latest `staging` on its own branch (`AGENTS.md` §1), and opens a pull request **into `staging`**.
   CI runs the automatic checks.
2. Once it's merged, the test site updates by itself within a few minutes. If the change has a database migration, the owner pastes it into
   the **staging** SQL editor first.
3. The testing team tests it there (§5), and reports problems on the test site's own **Bugs** page.
4. When the team signs off, a pull request from `staging` into `main` releases it to the live CRM (§1.1, `DEPLOYMENT_AND_ROLLBACK.md`).

A new database migration is pasted into the **staging** SQL editor first, then, at release, into production. Staging is the rehearsal.

### 1.1 Releasing what was tested (staging → main)

On GitHub:

1. **Pull requests → New pull request.** Set **base: `main`** and **compare: `staging`**.
2. Title: `Release YYYY-MM-DD`. In the description, list:
   - the pull requests it contains (GitHub shows them under **Commits**);
   - every new migration to run in production;
   - the testing team's sign-off.
3. Wait for CI to be green. Merging it deploys the live CRM straight away.
4. **Run the new migrations in the production SQL editor** before you merge, or right after, in timestamp order (`DEPLOYMENT_AND_ROLLBACK.md`
   has a query that shows which have run). The screens work before their migration is run, but the new feature is missing until it is.
5. Merge with **"Create a merge commit"**, never "Squash and merge" or "Rebase and merge". A squash gives `main` new commits that `staging`
   does not have, so the next release shows old changes again and can conflict.
6. Check the live CRM (`TESTING_CHECKLIST.md` §2). After the merge, `main` and `staging` hold the same code.

From the command line, the same release is:

```bash
git fetch origin
git checkout -b release/2026-12-02 origin/staging
git push -u origin release/2026-12-02        # then open a pull request: base main, compare release/2026-12-02
```

**A change that failed testing** must not go out with the others: on its pull request into `staging`, click **Revert** (GitHub opens a revert
pull request into `staging`), merge that, and release the rest. The fixed version comes back through a new pull request into `staging`.

### 1.2 Keeping staging up to date

- **After a release,** nothing is needed: `staging` and `main` match.
- **A hotfix** that had to go straight to `main`: afterwards open a pull request **base `staging`, compare `main`** and merge it, so the next
  release does not undo it and the test site has it too.
- **To refresh the test site with everything on `main`** (e.g. `staging` fell behind): the same pull request, base `staging`, compare `main`.
  If it conflicts, resolve it on a branch made from `staging`, keeping both sides.

## 2. What is real and what is caught

On the test site (`CRM_ENVIRONMENT=staging`), every sender that reaches a person checks the testers' list `AUTOMATION_TEST_RECIPIENTS`
(the code is in `server/security/stagingGuard.ts`):

**Exception, the owner's decision (Dec 2026):** the demo confirmation WhatsApp (`server/demos/whatsapp.ts`, posted to the `business` webhook)
does **not** check this list on the test site. Every demo booked, moved or cancelled there messages the client's real number, as on the live CRM.

| What | On the test site |
| --- | --- |
| **E-mails** (welcome, password links, invoices, HR, meetings, quotations…) | To a tester on the list: delivered for real, with copies (CC / BCC) only to other testers. To anyone else: redirected to the shared test inbox `STAGING_CATCH_ALL_EMAIL`, with the real recipient in the subject (`[TEST → customer@…] Invoice …`) and no CC / BCC. With no test inbox set, not sent at all. |
| **Candidate e-mails** (the careers website: application received, test invited, stage, interview, offer, new role) | Off until the test Worker has `CAREER_EMAIL_MODE=live` (`off` is the default, `dry_run` prepares without sending). Once on, they follow the same rule as every other e-mail: a tester on the list receives them, anyone else goes to the shared test inbox. They are sent by the 5-minute scheduled run, at most 10 a run and in no particular order, so with older ones waiting a new one can take a few runs (and by the 09:00 and 10:30 India time runs). On the live CRM a testers' list still holds all of them back. |
| **Google Calendar invitations** (if Google is connected on staging) | Google is told not to e-mail the guests. The event is still made, so the meeting screens can be tested. |
| **WhatsApp** (onboarding, invoices, subscription reminders, leads) | Only to numbers on the list. Every other one is skipped, and its record says "Staging: not a test recipient". |
| **AI calls** (BolifyAI) and the Google Sheet automations | Only to numbers / e-mails on the list. |
| **Push notifications** | Real. Only testers' phones and browsers are signed up on the test site. |
| **Scheduled jobs** (reminders, review e-mails, dispatch) | On, so they can be tested. What they send is caught as above. |
| **Crocodial** | Not connected (no tokens on staging). |

If the testers' list is empty, nothing is sent to any phone. The test site also refuses to run (every API call, scheduled job and the lead
webhook answer **503**, and nothing is written) when:

- it is pointed at the production database;
- `PRODUCTION_SUPABASE_HOST` is not set;
- `APP_URL` is not set to the test site's own address.

The 503 message says which one. Note that `CRM_ENVIRONMENT` must be exactly `staging` (it comes from `wrangler.jsonc`); a misspelt value would behave
like production.

### 2.1 Opening WhatsApp on the test site (optional, off by default)

By default a WhatsApp message on the test site goes only to a number on `AUTOMATION_TEST_RECIPIENTS`; any other number is recorded as
**Skipped: "Staging: not a test recipient"**. If the owner wants the test site to send WhatsApp to **any** number (for example to see the
real paid-invoice message arrive), set one Worker variable on `ai-crm-staging`:

| Variable | Value |
| --- | --- |
| `STAGING_WHATSAPP_OPEN` | `true` (exactly; anything else, or unset, keeps WhatsApp closed) |

- **What it opens:** WhatsApp messages only: paid and other invoices, proposals, the careers welcome, subscription reminders and the
  Client Onboarding WhatsApp. A number must still be a valid 10-digit mobile number.
- **What it does not open:** AI calls (BolifyAI), the Google Sheet automations and e-mail. They keep the tester rules.
- **Only on staging:** it has no effect on the live Worker.
- **The risk:** the test site's data is made up, but when someone enters a real customer's number there, a real person gets the message.
  Turn it on for a test, then delete the variable (or set it to anything else) and save. Failed or skipped messages can be sent again from the
  invoice's **Send again** button once the switch is on.
- The code is `whatsappOpen()` in `server/security/stagingGuard.ts`; the tests are in `supabase/tests/staging_guard.test.ts`.

## 3. One-time setup (owner, about 1–2 hours)

Do these in order. Keep every key in a password manager, never in chat or the repository.

1. **Supabase:**
   - Create a new project, e.g. `ai-crm-staging` in Mumbai (`ap-south-1`).
   - From Project Settings → Database, copy its connection string (the direct `db.<ref>.supabase.co` one).
2. **Build its database:**

   ```bash
   PRODUCTION_SUPABASE_HOST=<production ref>.supabase.co \
   bash scripts/staging/apply-migrations.sh "postgresql://postgres:<password>@db.<staging ref>.supabase.co:5432/postgres"
   ```

   - It applies every migration in order. It refuses the production project, and a database that already has the CRM's tables.
   - If it stops at a file, send that file name to a developer. After the fix, run it again with `--continue`.
3. **Supabase Auth** for the staging project:
   - Sign-up closed (`Authentication → Providers → Email: allow new users to sign up` off).
   - Email OTP expiry 86400 seconds.
   - Site URL `https://test.amuwacorporation.com`.
   - The **Send Email hook** pointing at `https://test.amuwacorporation.com/api/v1/internal/auth/email-hook`, with a new secret
     (`docs/EMPLOYEE_WELCOME_EMAIL.md`).
4. **Cloudflare:**
   - Workers & Pages → Create → Import a repository, the same GitHub repository.
   - Production branch `staging`. Build command `npm run build`. Deploy command `npx wrangler deploy --env staging`. This creates the Worker
     `ai-crm-staging` (its name and the `CRM_ENVIRONMENT=staging` variable come from `wrangler.jsonc` `env.staging`).
   - **Branch settings** (the Worker → Settings → Build). Check all three, then **Save**:
     - **Production branch:** `staging`, not `main`. With `main`, every merge to `main` is deployed to the test site as well, so nothing is
       tested before it is live.
     - **Deploy command:** `npx wrangler deploy --env staging`. Without `--env staging`, the build targets the live Worker's settings
       (`ai-crm`).
     - **Previews (the "Previews" tab next to "Production", or Branch control) → "Builds for non-production branches": off**, the same as on
       the live Worker `ai-crm`, which posts no check on pull requests. Otherwise every pull request branch is also built on
       `ai-crm-staging` with the default non-production command (`npx wrangler versions upload`, no `--env staging`), which Cloudflare
       refuses. Each pull request then shows a red **Workers Builds: ai-crm-staging** check, although its code is fine. (To keep staging
       preview builds per pull request instead, leave it on and set **Non-production branch deploy command** to
       `npx wrangler versions upload --env staging`.)
   - **Build variables:**
     - `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the **staging** project);
     - `VITE_CRM_ENVIRONMENT=staging`;
     - `VITE_TURNSTILE_SITE_KEY` (a Turnstile widget made for `test.amuwacorporation.com`).
5. **Custom domain:** in the Worker, Settings → Domains & Routes → add `test.amuwacorporation.com`.
6. **Worker variables and secrets** (Settings → Variables and Secrets), all for staging, none copied from production. `DEPLOYMENT_CLOUDFLARE.md`
   explains each.

   | Name | Value |
   | --- | --- |
   | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | the **staging** project's |
   | `PRODUCTION_SUPABASE_HOST` | the **production** project's host, e.g. `<ref>.supabase.co` (so staging refuses it). Required: staging will not run without it |
   | `APP_URL` | `https://test.amuwacorporation.com`. Required: the links in the test site's e-mails must open the test site, not the live CRM |
   | `STAGING_CATCH_ALL_EMAIL` | the shared test inbox, e.g. a `qa@amuwacorporation.com` mailbox the testing team can open |
   | `AUTOMATION_TEST_RECIPIENTS` | the testers' own e-mails and mobile numbers, comma separated |
   | `CRON_SECRET`, `SUPABASE_AUTH_HOOK_SECRET` | new values (the hook secret is the one set in step 3) |
   | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | a new pair (`docs/NOTIFICATION_RELIABILITY.md`), so phones signed up on staging never get live pushes and the other way round |
   | E-mail provider (`EMAIL_PROVIDER`, keys, `EMAIL_FROM`) | the same provider is fine; e.g. `EMAIL_FROM=Amuwa Test <meta@amuwa.com>` |
   | WhatsApp / Wabastore / Bolify | only if the team tests those; the testers' list limits who receives them |
   | `R2_*` | a separate private bucket `ai-crm-staging-files` with its own token (`docs/CLOUDFLARE_R2.md`) |

   - Leave unset: Crocodial tokens, `AUTOMATION_*_WEBHOOK_URL` (Google Sheets), Razorpay, the `GOOGLE_*` calendar settings (unless meetings with
     Google Meet links are being tested), and anything else that touches a real account.
   - `SCHEDULED_ENABLED=true` and `AUTOMATION_MODE=live` already come from `wrangler.jsonc`.
7. **The branch:** create `staging` from `main` on GitHub. That push deploys the test site.
8. **First Super Admin:** follow `scripts/bootstrap-super-admin.mjs` against the **staging** project.
9. **Test logins and sample data:**

   ```bash
   API_URL=https://test.amuwacorporation.com/api/v1 SUPABASE_URL=https://<staging ref>.supabase.co SUPABASE_ANON_KEY=<staging anon key> \
   SA_EMAIL=<staging super admin> npm run seed:test-accounts -- --same-password --out qa-accounts.local.md
   API_URL=... SUPABASE_URL=... SUPABASE_ANON_KEY=... SA_EMAIL=... npm run seed:sample-data
   ```

   - The first command makes one login per role (`qa.<role>@example.com`). Their passwords are only in `qa-accounts.local.md`; share that file
     with the testing team privately.
   - The second adds 30 customers and 40 leads marked `[SAMPLE]`. It refuses to run against anything but the staging API.
10. **Check:**
    - `https://test.amuwacorporation.com/api/v1/health` shows `"environment": "staging"`, `"catchAll": true` and the number of testers.
    - The label is on the page.
    - A password reset for a `qa.` login lands in the test inbox.

The live Worker's deploy (`npx wrangler deploy`) now prints a warning that several environments are defined. It is only a warning; the live
CRM still deploys as `ai-crm` with `CRM_ENVIRONMENT=production`.

## 4. Reset

To start again from clean data: delete the staging Supabase project, create a new one, and repeat steps 1–3, 6 (the new keys) and 8–9.
Nothing in production is involved.

## 5. For the testing team

- **Where:** https://test.amuwacorporation.com. Check for the **TEST ENVIRONMENT** label; if it is missing, you are on the live CRM, so stop.
- **Logins:** `qa-accounts.local.md` from the owner. There is one login per role: Managing Director, CEO, Department Head, Team Lead,
  Team Member, HR, Accounts, Support and the client portal.
- **E-mails:** sent to `@example.com` logins and `[SAMPLE]` customers, they arrive in the shared test inbox, with the original recipient in the
  subject. Password links work from there.
- **Your own phone and inbox:** to receive real WhatsApp messages and e-mails, ask the owner to add your e-mail and mobile number to the
  testers' list. Then create a test customer with your own number and e-mail.
- **What to test:** `TESTING_CHECKLIST.md` §2 and §5, plus the change being released.
- **Reporting:** the test site's **Bugs** page, with the steps, the login used, and a screenshot.
- **Data:** anything you create is made up and can be deleted. Never type a real customer's details into the test site.
