# BA sales intelligence: progress (resume file)

A new session reads this file, `git log`, `git status` and the latest test logs first, then continues from **Next action**.
Design and decisions: `docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md`.

- **Branch:** `claude/ba-sales-pipeline`, from `origin/staging` (commit `54d5e100`). Pull request into `staging` (not `main`).
- **Push:** works since 2 Dec 2026 (write access granted). `gh` is not installed, so the PR is opened on github.com.
- **Deploy:** the staging Worker deploys itself when `staging` changes (Cloudflare Git integration). A person merges the PR; nobody runs `wrangler deploy`.
- **Database:** migrations are pasted by the owner into the **staging** Supabase SQL editor (owner's decision). Nothing has been run on staging yet.

## Decisions taken with the owner (2 Dec 2026)

| Question | Answer |
|---|---|
| How work reaches staging | Owner grants write access; push a `claude/*` branch and open a PR into `staging` |
| Obscura | Not downloaded. Chromium + Playwright POC only; Obscura evaluated on paper only |
| Migrations on staging | Owner pastes them into the SQL editor |
| First slice | Pipeline + BA dashboard (PR 1) |
| Local DB tests | Official PostgreSQL 16.16 binaries extracted to `C:\Users\Admin\pgsql16` (no service), throwaway cluster on port 54329 |

## Phases (mapped to the request's 10 phases)

| Request phase | PR | State |
|---|---|---|
| 1 Investigation + plan | - | Done (design doc) |
| 2 Lead pipeline | PR 1 (stages, guard, last contacted, Team Lead reassign) + PR 2 (queue, Telecaller form fields, Telecaller progress view) | PR 1 implemented, PR 2 not started |
| 3 BA dashboard | PR 1 (Home metrics, needs attention, Assigned Leads, Kanban) + PR 5 (lead workspace tabs) | PR 1 implemented |
| 4 Browser POC | PR 4 | Not started |
| 5 Research engine | PR 3 | Not started |
| 6 AI sales intelligence | PR 3 | Not started |
| 7 Demo scheduling | PR 5 (Google Meet creation already exists in `server/meetings/google.ts`) | Not started |
| 8 Post-demo workflow | PR 5 | Not started |
| 9 QA | each PR | PR 1: see Tests |
| 10 Staging deployment | each PR | Blocked on push access |

## PR 1: Telecaller -> BA sync (session 2, same migration)

The QA accounts need no code of their own: `scripts/seed-test-accounts.mjs` puts QA Telecaller and QA Business Associate in the same team
(QA Sandbox, Sales). A hand-over with no BA chosen goes to an active BA of the Telecaller's department, so QA Telecaller's leads reach QA Business
Associate while that is the only BA there. `supabase/diagnostics/qa_telecaller_ba_check.sql` (read-only, staging) shows both accounts' ids, roles
and teams, every BA a hand-over can reach, and each QA lead with who has it. Nothing is hard-coded and nothing writes to staging.

- Lead data: the BA already saw name, company, phone, e-mail, address, call summary (`notes`), interested services, temperature, call status,
  hand-over note, Telecaller and assignment date (one `customers` row = the canonical lead id on both sides). Added: the Telecaller's follow-up date.
- Demos: My Demos and the BA read the same `ba_demos` row. Fixed: My Demos now also lists demos the BA scheduled for the Telecaller's handed-over
  leads, shows Hot / Mediocre / Cold, the Meet link, client no-show, how often it moved and the follow-up date; the Telecaller is notified
  (`BA_DEMO_UPDATED`) when someone else schedules, moves, completes or cancels a demo of their lead.
- Not changed on purpose: the hand-over stays the Telecaller's **Convert** button (call status Interested). Converting automatically on
  "Interested" would change every Telecaller's workflow; it needs the owner's decision. No separate "demo request" status: the Telecaller's
  Book demo is the request and the BA's reschedule is the confirmation (a new status would ripple through slots, reminders and the meeting mirror).

## Audit of the original request (2 Dec 2026)

| Requirement | State | Where / what is missing |
|---|---|---|
| Single lead record Telecaller -> BA, Hot / Mediocre / Cold | Done | `customers` + `ba_contacts` (one per lead), label "Mediocre" for WARM |
| BA assignment in the department, history, reassignment with reason | Done | `telecaller_lead_convert`, `ba_contact_reassign` (Team Lead added) |
| Assignment queue when no BA is free, round-robin weights | Pending (PR 2) | today: fewest open contacts, error when the department has none |
| Telecaller form fields, Telecaller progress view, Excel "Mediocre" | Pending (PR 2) | |
| BA Home metrics, needs attention, Assigned Leads table + Kanban | Done | `HomePage.tsx`, `TasksPage.tsx` |
| Lead workspace with 11 tabs | Partial (PR 5) | detail page has facts, research, demos, quotations, scope, history; not tabbed |
| My Demos <-> BA demo sync, notifications | Done | this file, section above |
| Google Calendar event + Meet link | Done (existing) | `server/meetings/google.ts`, conferenceDataVersion 1; staging sends no Google updates |
| Invitation e-mail | Done (existing) | meeting mirror + `stagingGuard` redirects every staging e-mail to the test inbox |
| Post-demo outcome (interested / quotation / lost) | Partial (PR 5) | Completed / Cancelled / no-show + feedback exist; no outcome form, completed demo still moves to Scope pending |
| Quotation generation, lead conversion to Accounts | Done (existing) | `ba_quotations`, payment workflow `PENDING_PAYMENT_CONFIRMATION` |
| AI research: identity check, website, sources | Partial (existing) | `server/ba/research.ts`: Tavily -> Claude web search, profile suggestions with sources, `uncertainMatch` flag, 30-day cache |
| Website analysis, Instagram / social analysis, competitors, comparison, AI sales recommendations | Pending (PR 3) | |
| Chromium + Playwright POC, provider abstraction, job queue | Pending (PR 4) | Obscura evaluated on paper only (owner's decision) |

## PR 1: files

- `supabase/migrations/20270327000100_ba_sales_pipeline.sql` (new)
- `supabase/tests/ba_sales_pipeline_test.sql` (new), `supabase/tests/run.sh` (one line)
- `shared/contracts.ts`, `shared/validation.ts` (BA block only)
- `server/repositories/BusinessAssociateRepository.ts`, `server/services/BusinessAssociateService.ts`, `server/controllers/index.ts`, `server/routes.ts` (`POST /ba/contacts/:id/contact-log`)
- `src/lib/api/endpoints.ts`, `src/components/business-associate/{BusinessAssociateDashboard,HomePage,TasksPage,ui}.tsx`
- Session 2: `src/components/demo-pipeline/MyDemosPage.tsx`, `supabase/diagnostics/qa_telecaller_ba_check.sql`
- "Warm" shown as "Mediocre": `src/components/telecaller/{ui,LeadsPage}.tsx`, `src/components/sales-head/{LeadList,SalesOverview,SalesReports}.tsx`, `src/components/departments/shared/DepartmentSalesOS.tsx`
- Browser tests updated for the new labels: `supabase/tests/e2e/{business-associate,field-visit,telecaller}.e2e.mjs`

## Migrations to run on staging (in order)

1. `supabase/migrations/20270327000100_ba_sales_pipeline.sql`

## Tests

Baseline before any change (2 Dec 2026, Windows, Node 24): `npm run typecheck` passed. `npm run test:unit` had 3 failures, none in this
project's files: the credential scan flags `src/dashboard-preview/runtime/demoSupabase.ts:180`, `cloudflare_worker` "built assets are cached
for a year" needs a prior build, and `ai_studio` "the seven report statuses and their wording".

PR 1 results (2 Dec 2026, local PostgreSQL 16.16 on Windows):

| Check | Result |
|---|---|
| `npm run typecheck` | passed |
| `tsc && vite build` (main + preview bundles) | passed. `npm run build` itself stops in `scripts/copy-ocr-assets.mjs` on this PC: a path with spaces becomes `C:\C:\...%20...` (a Windows-only issue in that script, not this change) |
| unit `telecaller_sheet` (33, incl. 7 new), `sales_dashboard_routing` (19) | passed |
| `test:db`: all migrations + every SQL suite, incl. `ba_sales_pipeline_test.sql` | passed. The final `staging_migrations.sh` step fails on Windows only: psql there ignores options after the database name (`role "-v" does not exist`). CI on Linux runs it normally |
| `test:api`, browser e2e | not run locally (no PostgREST / Playwright). The e2e scripts were updated for the new labels and are unverified until CI or a run with Playwright |
| Visual check | not done. The Dashboard Explorer preview did not render outside its host (stayed on sign-in); first look is on the test site after merge |

## Known gaps / follow-ups

- The Excel lead import still accepts only Hot / Warm / Cold text (`20261121000100`); accepting "Mediocre" belongs to PR 2.
- `telecaller_lead_convert` load-balances on `stage <> 'COMPLETED'`; Lost contacts still count as open load. PR 2.
- A completed demo still moves the contact to `SCOPE_PENDING` (existing behaviour), not `DEMO_COMPLETED`. Revisit in PR 5.
- The Kanban shows the newest 100 leads of the filter (one API page).

## Session log

### Session 1 (2 Dec 2026)

- Investigated the staging branch; wrote the design doc; implemented PR 1; local commit `4d67d408` on `claude/ba-sales-pipeline`.

### Session 2 (2 Dec 2026)

- Merged 17 staging commits; renamed the migration to `20270327000100` (staging took `20270326000100`); pushed the branch.
- Telecaller <-> BA demo sync and the QA check (section above). `ba_sales_pipeline_test.sql` grew to cover hand-over, My Demos and notifications.
- Full database suite after the demo sync: 13,450 checks passed, 0 failed (54 in `ba_sales_pipeline_test.sql`).
- Windows note: `run.sh` stops at `accounts_desk_test.sql` (its backtick `\set` shells out to `sed` through cmd.exe). Run that file with the
  check inlined, then the suites after it, by hand. CI on Linux runs it normally.

## Next action

- Open the PR into `staging` (https://github.com/shreya-amuwa/AI-CRM/compare/staging...claude/ba-sales-pipeline) with the migration listed; check CI.
- After the owner runs the migration on staging and merges: run `supabase/diagnostics/qa_telecaller_ba_check.sql` on staging, then the two-account
  browser check on https://test.amuwacorporation.com/ (QA Telecaller and QA Business Associate, each signed in by a person).
- Then PR 2 (assignment queue, Telecaller form fields, Telecaller progress view, Excel "Mediocre").
