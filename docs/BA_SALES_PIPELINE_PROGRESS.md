# BA sales intelligence: progress (resume file)

A new session reads this file, `git log`, `git status` and the latest test logs first, then continues from **Next action**.
Design and decisions: `docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md`.

- **Branch:** `claude/ba-sales-pipeline`, from `origin/staging` (commit `54d5e100`). Pull request into `staging` (not `main`).
- **Push:** blocked on 2 Dec 2026. The GitHub account on the developer PC got HTTP 403 on `shreya-amuwa/AI-CRM`. The owner is granting write access.
  Until then the work is committed locally only. `gh` is not installed, so the PR is opened on github.com.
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

## PR 1: files

- `supabase/migrations/20270326000100_ba_sales_pipeline.sql` (new)
- `supabase/tests/ba_sales_pipeline_test.sql` (new), `supabase/tests/run.sh` (one line)
- `shared/contracts.ts`, `shared/validation.ts` (BA block only)
- `server/repositories/BusinessAssociateRepository.ts`, `server/services/BusinessAssociateService.ts`, `server/controllers/index.ts`, `server/routes.ts` (`POST /ba/contacts/:id/contact-log`)
- `src/lib/api/endpoints.ts`, `src/components/business-associate/{BusinessAssociateDashboard,HomePage,TasksPage,ui}.tsx`
- "Warm" shown as "Mediocre": `src/components/telecaller/{ui,LeadsPage}.tsx`, `src/components/sales-head/{LeadList,SalesOverview,SalesReports}.tsx`, `src/components/departments/shared/DepartmentSalesOS.tsx`
- Browser tests updated for the new labels: `supabase/tests/e2e/{business-associate,field-visit,telecaller}.e2e.mjs`

## Migrations to run on staging (in order)

1. `supabase/migrations/20270326000100_ba_sales_pipeline.sql`

## Tests

Baseline before any change (2 Dec 2026, Windows, Node 24): `npm run typecheck` passed. `npm run test:unit` had 3 failures, none in this
project's files: the credential scan flags `src/dashboard-preview/runtime/demoSupabase.ts:180`, `cloudflare_worker` "built assets are cached
for a year" needs a prior build, and `ai_studio` "the seven report statuses and their wording".

PR 1 results: see the Session log.

## Known gaps / follow-ups

- The Excel lead import still accepts only Hot / Warm / Cold text (`20261121000100`); accepting "Mediocre" belongs to PR 2.
- `telecaller_lead_convert` load-balances on `stage <> 'COMPLETED'`; Lost contacts still count as open load. PR 2.
- A completed demo still moves the contact to `SCOPE_PENDING` (existing behaviour), not `DEMO_COMPLETED`. Revisit in PR 5.
- The Kanban shows the newest 100 leads of the filter (one API page).

## Session log

### Session 1 (2 Dec 2026)

- Investigated the staging branch; wrote the design doc; implemented PR 1.

## Next action

- Finish PR 1 verification (`test:db`, `test:unit`, `build`), commit locally, push once access is granted, open the PR into `staging`.
- Then PR 2.
