# Engineering knowledge base: start here

What a developer or an AI coding agent needs to know to change this CRM without re-discovering it. `AGENTS.md` (repository root) holds
the rules every change follows and is the only file agents load automatically; this folder holds the knowledge behind the rules, split
so that a task needs two or three files, not all of them.

**Rule of use:** read `AGENTS.md`, then only the rows below that match the task. Do not read the whole folder for a small change.

## 1. What to read for which task

| Task | Read | Then inspect in the code |
| --- | --- | --- |
| Any task, first time in the repository | [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md), [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) | |
| A new screen or a change to one | [CODE_PATTERNS.md](CODE_PATTERNS.md) §1, [TESTING_GUIDE.md](TESTING_GUIDE.md), `docs/MOBILE_UI_GUIDELINES.md` | the screen in `src/components/<area>/`, its calls in `src/lib/api/endpoints.ts` |
| A new or changed API endpoint | [CODE_PATTERNS.md](CODE_PATTERNS.md) §2, [SECURITY_GUIDE.md](SECURITY_GUIDE.md), `docs/BACKEND.md` | `server/routes.ts`, the controller, service and repository of the area |
| A database change or a migration | [DATABASE_GUIDE.md](DATABASE_GUIDE.md), [SECURITY_GUIDE.md](SECURITY_GUIDE.md), `AGENTS.md` §3 | the latest definition of the function (`grep` in `supabase/migrations/`), its tests |
| A slow screen, endpoint or query | [PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md), [DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5 | `docs/architecture/PERFORMANCE_BASELINE.md`, `scripts/perf/`, `scripts/load/` |
| Who may see or do what; a visibility bug | [BUSINESS_RULES.md](BUSINESS_RULES.md), [SECURITY_GUIDE.md](SECURITY_GUIDE.md), `docs/ROLE_AND_PERMISSION_MATRIX.md` | the `private.*` helper that decides it, the SQL test of the area |
| A business workflow (lead, payment, invoice, onboarding, handover) | [BUSINESS_RULES.md](BUSINESS_RULES.md), the workflow's own `docs/*.md` | `server/services/PipelineService.ts`, the workflow functions in the migrations |
| Crocodial (accounts, mapping, sync, calls, leads) | [CROCODIAL_GUIDE.md](CROCODIAL_GUIDE.md), then the part of `docs/CROCODIAL_INTEGRATION.md` it points to | `server/crocodial/`, `supabase/tests/crocodial*` |
| Sign-in, sessions, password links | [SECURITY_GUIDE.md](SECURITY_GUIDE.md) §1, [INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md) §5 | `server/auth/authenticate.ts`, `src/context/AuthContext.tsx` |
| The server, Supabase containers, backups, an outage | [INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md), `docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md`, `docs/OUTAGES.md` | `scripts/ops/`, `supabase/maintenance/` |
| Deploying or rolling back | `docs/DEPLOYMENT_AND_ROLLBACK.md`, `docs/TESTING_ENVIRONMENT.md`, `docs/architecture/FINAL_REPORT.md` §4 and §5 | `wrangler.jsonc` |
| Continuing somebody's unfinished work | `docs/architecture/IMPLEMENTATION_PROGRESS.md` (top section), [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) §8 | the open pull requests and the branch named there |
| Reversing or questioning an earlier design choice | [docs/architecture/decisions/](../architecture/decisions/README.md) | |
| "Has this been tried or measured before?" | [ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md), [PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md) §5 | |

## 2. The files

| File | Holds |
| --- | --- |
| [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) | The verified facts: stack, environments, infrastructure, sizes, and what is **not** verified |
| [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) | Where everything lives; how a request, a sign-in and a scheduled job travel; which folder owns which module |
| [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) | The ten steps of a change, the decision questions, the self-review, the Definition of Done, hand-over and what to write back |
| [CODE_PATTERNS.md](CODE_PATTERNS.md) | The approved frontend and API patterns, each with the file that shows it |
| [DATABASE_GUIDE.md](DATABASE_GUIDE.md) | How to read and change the database safely; the performance traps found here; the equivalence-test method |
| [SECURITY_GUIDE.md](SECURITY_GUIDE.md) | The security model, the rules for privileged calls, the negative tests every protected feature needs |
| [PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md) | What was slow and why, what fixed it (measured), budgets, caching and freshness, what was tried and rejected |
| [TESTING_GUIDE.md](TESTING_GUIDE.md) | The real commands, what each suite proves, how to set a local stack up, the role matrix for tests |
| [BUSINESS_RULES.md](BUSINESS_RULES.md) | Roles as stored, hierarchy and scope, ownership, the lead-to-support workflow |
| [CROCODIAL_GUIDE.md](CROCODIAL_GUIDE.md) | The integration in two pages: accounts, mapping, sync, limits, traps |
| [INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md) | Production safety boundaries, environments, what needs approval, troubleshooting |
| [SELF_HOSTED_RUNNER.md](SELF_HOSTED_RUNNER.md) | Proposal: a CI runner on a separate Linux server or WSL2, its security rules, install and removal (`docs/architecture/CI_AND_TESTING_ARCHITECTURE.md` has the audit) |
| [ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) | Mistakes and discoveries, each with cause, fix and how to avoid it |

Deliberately **not** separate files, to keep one source for each thing:

| Looking for | It is in |
| --- | --- |
| The role and permission matrix | `docs/ROLE_AND_PERMISSION_MATRIX.md` (kept current by feature work); summary and storage model in [BUSINESS_RULES.md](BUSINESS_RULES.md) |
| Known issues and open findings | the issue register, `docs/architecture/ARCHITECTURE_AUDIT.md` §5 |
| API guide | [CODE_PATTERNS.md](CODE_PATTERNS.md) §2 and `docs/BACKEND.md` |
| Troubleshooting | [INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md) §6 |
| Definition of Done | [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) §6 (short form in `AGENTS.md` §8.5) |

## 3. The rest of `docs/`

About 150 feature documents, one per feature, named after it (`ATTENDANCE_MANAGEMENT.md`, `QUOTATIONS.md`, `PAYMENTS_ACCOUNTS.md`, ...).
Find the one for an area with `ls docs | grep -i <word>`. They describe what a feature does and which migration it came from; some
describe an earlier state of the system (three are marked in `docs/architecture/ARCHITECTURE_AUDIT.md`, OPS-03). When a feature document
and the code disagree, the code and the latest migration are right: fix the document.

`docs/architecture/` is the December 2026 audit: findings, measurements, roadmap, server plan, progress log, decisions.

## 4. How facts are marked

Every document here separates what is known from what is assumed:

- **Verified**: read in the code, or measured on a database built from the migrations. Reproducible.
- **Stated by the owner**: told to us, not checkable from the repository (the server's size and location, which secrets are set).
- **Not verified**: needs the live system. Never present these as facts; say how to verify them.
- **Decision**: chosen on purpose; the reason is in an ADR. Can be revisited with new evidence.

Keep that distinction when adding to these files.

## 5. Ten worked scenarios

A check that the instructions answer real tasks, and a quick reference. "Approval" means the owner's explicit go-ahead
(`AGENTS.md` §0.3 and §9). Every scenario ends with the Definition of Done ([DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) §6).

| # | Task | Read | Inspect first | Rules that bite | Tests | Needs approval |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | A new Sales feature | [BUSINESS_RULES.md](BUSINESS_RULES.md) §1 to §4, [CODE_PATTERNS.md](CODE_PATTERNS.md) | `src/components/sales-head/`, `src/components/team-member/pipeline/`, `server/services/PipelineService.ts` | Sales and Support are separate sides; ownership is derived from the owner; one database function per workflow step | a new `*_test.sql` with the role matrix ([TESTING_GUIDE.md](TESTING_GUIDE.md) §5), an API block, a `ui_*` test; `supabase/tests/e2e/run-sales-head.sh` | running the migration |
| 2 | A dashboard shows records to the wrong role, or hides them | [BUSINESS_RULES.md](BUSINESS_RULES.md) §2 and §3, [SECURITY_GUIDE.md](SECURITY_GUIDE.md) §8, [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) §1 step 3 | the function the screen calls and the `private.*` scope helper it uses; the person's role, side, team and direct Team Lead | fix the rule in the database, never by filtering in the screen; "not found" for out-of-scope | reproduce as that persona in SQL; add the refusal and the allowed case; `dashboards_test.sql`, `run-department-head-division.sh` | running the migration |
| 3 | A new API endpoint | [CODE_PATTERNS.md](CODE_PATTERNS.md) §2, [SECURITY_GUIDE.md](SECURITY_GUIDE.md) | a neighbouring route end to end (`server/routes.ts` → repository → function) | one database call; shapes in `shared/`; the database function checks the caller; extend or add (§2.2) | SQL test of the function, an API block in `api_integration.test.ts`, negative cases | no (unless it adds a migration) |
| 4 | A slow PostgreSQL query | [PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md) §6, [DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5 and §6 | the current function body; its plan with `auto_explain` on scale data, as a Department Head and a Team Lead | no per-row functions; totals stay exact; same answer as before | an equivalence test against the old body; before and after timings | running the migration; any server setting |
| 5 | A new Crocodial Admin account | [CROCODIAL_GUIDE.md](CROCODIAL_GUIDE.md) §3 and §6 | Super Admin → Crocodial Integration; `crocodial_admin_accounts_test.sql`, `crocodial_overlap_test.sql` | no code change; the connection is part of every key; a Crocodial user is mapped on one account only; sides stay apart | after set-up: heads of each side see only their side; no double counting | the owner sets the Worker secret and approves the mappings |
| 6 | A fault in the onboarding workflow | [BUSINESS_RULES.md](BUSINESS_RULES.md) §4, `docs/CLIENT_ONBOARDING_JOURNEY.md`, `docs/PAYMENTS_ACCOUNTS.md` | the transition function of the failing step; `customer_onboarding`; the audit entries | do not change a step's meaning; money and state in one function with a row lock; messages are queued, never sent by tests | `journeys_test.sql`, `payment_workflow_test.sql`, `client_test.sql`; `run-consultant-meta.sh`; the invalid transitions | running the migration; any change to the workflow itself |
| 7 | A database migration | `AGENTS.md` §3, [DATABASE_GUIDE.md](DATABASE_GUIDE.md) §1 to §4 | the latest definition of everything it replaces; the latest timestamps on `staging` and `main` | safe to run twice; no temporary tables; both orders work; new index, new name | apply it twice on a scratch database; the full `npm run test:db`; the schema guard | running it anywhere but a scratch database |
| 8 | A problem on the self-hosted Supabase server | [INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md) §4 to §6, `docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md`, `docs/OUTAGES.md` | `GET /api/v1/health/database`; the Worker log; the two read-only diagnostics (run by the owner) | state only what is verified; propose, do not apply | reproduce on a local stack where possible | every change on the server, every restart |
| 9 | A new Support dashboard or page | [CODE_PATTERNS.md](CODE_PATTERNS.md) §1.3 to §1.7, [BUSINESS_RULES.md](BUSINESS_RULES.md) §3 | `src/components/support-lead/`, `src/components/support-member/`, `src/lib/support.ts` | pages load on demand, the landing page does not; ask for counts, not lists; shared Realtime channel; access follows the hand-over | a `ui_*` browser test; `tickets_test.sql`; the Sales side must not see it | no (unless it adds a migration) |
| 10 | Continuing an interrupted task | `docs/architecture/IMPLEMENTATION_PROGRESS.md` "Current state", [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) §8 | the branch's commits and the pull request's state (it may have been merged meanwhile) | do not redo finished work; do not push to a merged pull request's branch without starting again from `staging` | re-run the checks the note says were pending | whatever the note lists |
