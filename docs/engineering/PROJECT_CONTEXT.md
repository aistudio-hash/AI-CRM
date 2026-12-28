# Project context: the verified facts

What this system is, as checked in December 2026. Each line says how it is known (see `README.md` §4). Update a line when it stops
being true; do not add assumptions.

## 1. The product

A CRM for the Amuwa group: sales pipeline, accounts and invoicing, client onboarding and Meta verification, support, HR and
recruitment, attendance, meetings, reports, chat, notifications, and the Crocodial calling integration. Single tenant; the business
units are **departments** (Wabastore, Whatsbox, Dtalk, Digitree, MPillar, Wabastar, HR, Accounts, AI Studio, ...), each with **teams**
that belong to a **division**: `SALES`, `SUPPORT` or `GENERAL`. Staff, clients (customer logins) and job candidates all sign in.

## 2. Repository and release path (verified)

| | |
| --- | --- |
| Repository | `https://github.com/aistudio-hash/AI-CRM` (not the older `shreya-amuwa/AI-CRM`) |
| Branches | `staging` deploys the testing site; `main` deploys the live CRM. Work happens on `claude/<name>` or `codex/<name>` branches cut from `staging` |
| Release path | pull request into `staging` → test.amuwacorporation.com → the owner releases `staging` to `main` → crm.amuwacorporation.com (`docs/TESTING_ENVIRONMENT.md`) |
| Migrations | 361 files in `supabase/migrations/`, run **by hand** in the SQL editor, never automatically. The latest definition of a function wins |
| CI | `.github/workflows/ci.yml`: typecheck, build, unit and browser, database, API and Worker suites in parallel jobs; `nightly.yml`: all of them in one piece (`TESTING_GUIDE.md` §1.3) |

## 3. Stack (verified in `package.json` and the code)

| Part | What |
| --- | --- |
| Frontend | React 18.3, Vite 5.4, Tailwind 3.4, TypeScript 5.5. Single-page app, hand-written router (`src/utils/router.ts`). **No data-fetching library**: a typed API client plus hooks |
| API | Hono 4.13: one app, about 1,050 routes, 70 services, 65 repositories |
| Runtime | One Cloudflare Worker serves the built app and the API and runs the cron jobs (`worker/`, `wrangler.jsonc`). `api/` and `vercel.json` are a legacy Vercel path still in the tree |
| Database access | `@supabase/supabase-js` over HTTPS to PostgREST. **The Worker opens no PostgreSQL connection** |
| Database | PostgreSQL behind self-hosted Supabase: 376 tables (all with row-level security), about 2,750 functions, 143 policies, 245 triggers, 38 tables published to Realtime |
| Auth | Supabase Auth. The browser signs in directly; the API verifies every request in the database |
| Files | Cloudflare R2 (`STORAGE_PROVIDER`; Supabase Storage is the fallback driver) |
| Validation | Zod 3, one schema per payload in `shared/validation.ts`, used by the form and the server |
| Other | Sentry, Tesseract (OCR, loaded on demand), pdf-lib, JSZip (loaded on demand), nodemailer |

## 4. Environments

| | Production | Testing |
| --- | --- | --- |
| Site | crm.amuwacorporation.com | test.amuwacorporation.com |
| Worker | `ai-crm` | `ai-crm-staging` (`wrangler.jsonc` → `env.staging`); Smart Placement on, to be judged |
| Branch | `main` | `staging` |
| Database, Auth, secrets | its own | its own, **per the documentation**. Not verified against the live settings: confirm before running anything that writes or loads |
| Outbound e-mail and WhatsApp | real | reach only the testers (`docs/TESTING_ENVIRONMENT.md`) |

## 5. Infrastructure (stated by the owner unless marked)

| | |
| --- | --- |
| Database server | Contabo Cloud VPS Plus 4: 4 vCPU AMD EPYC, 8 GB RAM, 150 GB NVMe, 500 Mbit/s port, 5 snapshots |
| Endpoint | `https://supabase.amuwacorporation.com` |
| What runs on it | the self-hosted Supabase Docker stack. **Not verified**: which containers, their versions, the gateway (the stock stack uses Kong; do not write "Kong" or "Envoy" as fact until the server report shows it), PostgreSQL's settings, the firewall, where the server is located |
| How to find out | `scripts/ops/contabo-readonly-diagnostics.sh` on the server and `supabase/maintenance/performance_diagnostics.sql` in Studio (both read-only) |
| Sizing consequence | PostgreSQL shares 8 GB and 4 cores with the whole stack. Tuning advice for a dedicated 32 GB database server does not apply (`docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md`) |

`docs/SELF_HOSTING_SUPABASE.md` is the earlier migration plan, written for a larger server; its security and backup rules hold, its sizing does not.

## 6. Scheduled work (verified, `wrangler.jsonc`, `worker/index.ts`)

| When | What |
| --- | --- |
| Every 5 minutes | attendance reminders, meeting reminders, scheduled notifications, push delivery; and the Crocodial sync on the ticks set by `CROCODIAL_SYNC_EVERY_MINUTES` (default 60) |
| 03:30 and 05:00 UTC | the automations dispatch (e-mail, WhatsApp, finance mail, HR mail, subscription reminders), the safety net for anything not sent at once |
| Nightly, GitHub Actions | database backup to R2 (`.github/workflows/db-backup.yml`); checked by `.github/workflows/db-backup-verify.yml` |

Scheduled work runs only when the Worker variable `SCHEDULED_ENABLED` is `"true"`.

## 7. Third parties (verified in the code)

Crocodial (calls and leads, read-only, five Admin accounts), Resend / SES / SMTP (e-mail), a WhatsApp provider, Google Calendar,
RazorpayX (payouts), Bolify (AI calling), Cloudflare Turnstile, Sentry, an IP-location service (optional). All are called from the
server only; their keys are Worker secrets.

## 8. Known state on 5 December 2026 (re-check before relying on it)

- **GitHub Actions refused every job** for an account billing reason: no CI ran on recent pull requests and the nightly backup was
  refused too (`docs/architecture/ARCHITECTURE_AUDIT.md`, OPS-04). If check runs show "failure" with no log, look at their annotations first.
- **Four migrations were merged and waiting to be run** by the owner (`docs/architecture/FINAL_REPORT.md` §4); batch 7 adds a fifth.
- **Twelve unit and browser tests failed on `staging`** independently of current work; all were fixed in batch 6, which also added
  the unit suite to CI ([TESTING_GUIDE.md](TESTING_GUIDE.md) §6).
- Nothing on the live system had been measured: every figure in `docs/architecture/` is from a scratch database or a build.
