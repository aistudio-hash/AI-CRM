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

## Telecaller <-> BA sync is staging's own feature (not this branch)

On 2 Dec 2026 another session merged "Telecaller and Business Associate dashboards share one lead and one demo" into `staging`
(`docs/TELECALLER_BA_SYNC.md`, migration `20270327000100_telecaller_ba_sync.sql`): Telecaller -> BA links set by the Super Admin / Department Head
(*Demo setup*), automatic hand-over when a linked Telecaller saves a lead, *Demo required*, a ten-value demo status, the BA pages
*Assigned Leads* and *Demo Management*, My Demos for every lead, notifications both ways and live updates. This covers the QA Telecaller /
QA Business Associate pairing (link them in *Demo setup*).

This branch had built a smaller version of the demo sync the same day. It was **reverted** (commit "Revert ... Telecaller My Demos and the BA see
the same demos") so nothing is done twice. What this branch adds on top of staging is the pipeline below; its page is now called
**Lead Pipeline** (`tasks`), next to staging's *Assigned Leads*. Staging's *Assigned Leads* "open contact" goes to the Lead Pipeline page.

## Audit of the original request (2 Dec 2026)

| Requirement | State | Where / what is missing |
|---|---|---|
| Single lead record Telecaller -> BA, Hot / Mediocre / Cold | Done | `customers` + `ba_contacts` (one per lead), label "Mediocre" for WARM |
| BA assignment in the department, history, reassignment with reason | Done | `telecaller_lead_convert`, `ba_contact_reassign` (Team Lead added) |
| Assignment queue when no BA is free, round-robin weights | Pending (PR 2) | today: a linked BA, else fewest open contacts; error when the department has none |
| Telecaller form fields, Telecaller progress view, Excel "Mediocre" | Pending (PR 2) | |
| BA Home metrics, needs attention, Lead Pipeline table + Kanban | Done | `HomePage.tsx`, `TasksPage.tsx` |
| Lead workspace with 11 tabs | Partial (PR 5) | detail page has facts, research, demos, quotations, scope, history; not tabbed |
| My Demos <-> BA demo sync, links, notifications, live updates | Done on staging | `docs/TELECALLER_BA_SYNC.md` (another session's work) |
| Google Calendar event + Meet link | Done (existing) | `server/meetings/google.ts`, conferenceDataVersion 1; staging sends no Google updates |
| Invitation e-mail | Done (existing) | meeting mirror + `stagingGuard` redirects every staging e-mail to the test inbox |
| Post-demo outcome (interested / quotation / lost) | Partial (PR 5) | Completed / Cancelled / no-show + feedback exist; no outcome form, completed demo still moves to Scope pending |
| Quotation generation, lead conversion to Accounts | Done (existing) | `ba_quotations`, payment workflow `PENDING_PAYMENT_CONFIRMATION` |
| AI research: identity check, website, sources | Partial (existing) | `server/ba/research.ts`: Tavily -> Claude web search, profile suggestions with sources, `uncertainMatch` flag, 30-day cache |
| Website analysis, Instagram / social analysis, competitors, comparison, AI sales recommendations | Pending (PR 3) | |
| Chromium + Playwright POC, provider abstraction, job queue | Pending (PR 4) | Obscura evaluated on paper only (owner's decision) |

## PR 1: files

- `supabase/migrations/20270402000100_ba_sales_pipeline.sql` (new)
- `supabase/tests/ba_sales_pipeline_test.sql` (new), `supabase/tests/run.sh` (one line)
- `shared/contracts.ts`, `shared/validation.ts` (BA block only)
- `server/repositories/BusinessAssociateRepository.ts`, `server/services/BusinessAssociateService.ts`, `server/controllers/index.ts`, `server/routes.ts` (`POST /ba/contacts/:id/contact-log`)
- `src/lib/api/endpoints.ts`, `src/components/business-associate/{BusinessAssociateDashboard,HomePage,TasksPage,ui}.tsx`
- "Warm" shown as "Mediocre": `src/components/telecaller/{ui,LeadsPage}.tsx`, `src/components/sales-head/{LeadList,SalesOverview,SalesReports}.tsx`, `src/components/departments/shared/DepartmentSalesOS.tsx`
- Browser tests updated for the new labels: `supabase/tests/e2e/{business-associate,field-visit,telecaller}.e2e.mjs`

## Migrations to run on staging (in order)

1. `supabase/migrations/20270402000100_ba_sales_pipeline.sql`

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

- Merged 17 staging commits; the migration moved from `20270326000100` (taken by Daily Report) to `20270327000100`; pushed the branch.
- Built a Telecaller <-> BA demo sync (13,450 database checks passed), then found staging had merged a fuller one (7 commits) the same day.
  On the owner's go-ahead: reverted ours, moved the migration to `20270328000100` (staging took `20270327000100`), merged staging,
  renamed this branch's page to **Lead Pipeline**, and updated `business-associate.e2e.mjs` to the merged menu.
- After the merge: typecheck and build passed; database 13,532 checks passed, 0 failed (both sync and pipeline suites).
- Staging's own `telecaller_ba_sync.test.ts` needs `--define:import.meta.env={}`, which `run-unit.sh` does not give it, so `npm run test:unit`
  fails it on staging too (it passes, 20 checks, with the define). Not this branch's file; reported, not changed.
- Windows note: `run.sh` stops at `accounts_desk_test.sql` (its backtick `\set` shells out to `sed` through cmd.exe). Run that file with the
  check inlined, then the suites after it, by hand. CI on Linux runs it normally.

## Next action

- Open the PR into `staging` (https://github.com/shreya-amuwa/AI-CRM/compare/staging...claude/ba-sales-pipeline) with the migration listed; check CI.
- After the owner runs the migration on staging and merges: link QA Telecaller to QA Business Associate in *Demo setup* (if not done), then the
  two-account browser check on https://test.amuwacorporation.com/ (each account signed in by a person).
- Then PR 2 (assignment queue, Telecaller form fields, Telecaller progress view, Excel "Mediocre").
