# Rules for AI coding agents (Codex, Claude Code and others)

Every agent working in this repository follows these rules. They exist so that several agents (and people) can work at the
same time without breaking `main`, without merge conflicts and without losing anyone's work, and so that nobody has to rediscover how
this system works before changing it.

This file is the **canonical** instruction file. `CLAUDE.md` only points here. The knowledge behind the rules is in
`docs/engineering/` (start at `docs/engineering/README.md`): read the two or three files its table names for your task, not all of them.

**Every change goes through the testing environment first** (`docs/TESTING_ENVIRONMENT.md`): pull requests go into `staging`, which deploys
test.amuwacorporation.com. The owner releases tested work from `staging` to `main` (the live CRM).

**Before writing code, plan the change (section 8).** Then build it on its own branch (section 1), keep it conflict-free (sections 2 to 4)
and prove it works (section 6).

## 0. Start here

### 0.1 The system in ten lines

* **What:** the Amuwa group's CRM: sales pipeline, accounts and invoices, client onboarding, support, HR, attendance, meetings, reports,
  chat, and the Crocodial calling integration. Repository: `aistudio-hash/AI-CRM`.
* **Frontend:** React 18 + Vite + Tailwind single-page app (`src/`), a hand-written router, **no data-fetching library**.
* **API:** one Hono app (`server/`), about 1,050 routes: route → controller → service (Zod) → repository (one database call).
* **Runtime:** one Cloudflare Worker serves the app and the API and runs the cron jobs (`worker/`, `wrangler.jsonc`).
* **Database:** PostgreSQL behind **self-hosted Supabase** on a small shared server (4 vCPU, 8 GB), reached over HTTPS through PostgREST.
  The Worker opens no PostgreSQL connection. Every database call is a network round trip.
* **Security:** the database is the boundary. All data access is made as the signed-in person; row-level security and
  `security definer` functions decide everything. Roles are four stored values plus flags (`docs/engineering/BUSINESS_RULES.md`).
* **Schema changes:** migrations in `supabase/migrations/`, run **by hand** by the owner, possibly days after the code is deployed.
* **Tests:** `supabase/tests/` (SQL, unit, browser, API, Worker). There is no linter.

### 0.2 What to read

| Task | Read (in `docs/engineering/` unless a path is given) |
| --- | --- |
| First time here | `PROJECT_CONTEXT.md`, `ARCHITECTURE_MAP.md` |
| A screen | `CODE_PATTERNS.md` §1, `TESTING_GUIDE.md` |
| An API endpoint | `CODE_PATTERNS.md` §2, `SECURITY_GUIDE.md` |
| A migration or a database function | `DATABASE_GUIDE.md`, `SECURITY_GUIDE.md`, section 3 below |
| Something slow | `PERFORMANCE_GUIDE.md`, `DATABASE_GUIDE.md` §5 |
| Who may see or do what | `BUSINESS_RULES.md`, `docs/ROLE_AND_PERMISSION_MATRIX.md` |
| A business workflow | `BUSINESS_RULES.md` §4 and the feature's `docs/*.md` |
| Crocodial | `CROCODIAL_GUIDE.md` |
| The server, an outage, backups, a deployment | `INFRASTRUCTURE_GUIDE.md` |
| Continuing unfinished work | `docs/architecture/IMPLEMENTATION_PROGRESS.md` ("Current state") |
| Questioning an earlier design choice | `docs/architecture/decisions/` |

### 0.3 Never

These hold whatever the task says, unless the owner explicitly asks for that exact thing in that conversation:

1. Never push to `main` or `staging`, force-push a shared branch, or merge untested work.
2. Never run a migration or any writing SQL on the production or testing database. Prepare it, prove it on a scratch database, list it in the pull request.
3. Never change server, Docker, firewall, SSH, Supabase Auth or production Worker configuration, restart a container, rotate a secret, or deploy to production.
4. Never switch off or weaken row-level security, a permission check or a test to make something work or go faster.
5. Never trust a role, id, department, side, price or total sent by the browser. Never rely on hiding something in the screen.
6. Never put a secret, key, token or real customer data in code, tests, logs, documents or chat; never expose the service-role key to the browser.
7. Never delete data or drop a column unless the task explicitly says so.
8. Never send a real e-mail, WhatsApp message or push from a test; never load-test production.
9. Never change a role, a scope rule or a business workflow to simplify an implementation. Ask.
10. Never report something as working, tested or faster unless you saw it. Say what was not verified.

Section 9 has the detail on production; `docs/engineering/SECURITY_GUIDE.md` on security.

## 1. Branches: never push to `main` or `staging`

* **Never commit or push to `main` or `staging`.** They change only by merging a reviewed pull request: `staging` deploys the test site,
  `main` the live CRM.
* Start every task from the latest `staging`, on a new branch:

  ```bash
  git fetch origin staging
  git checkout -b codex/<short-task-name> origin/staging      # Codex: codex/...   Claude: claude/...
  ```

* One task = one branch = one pull request. Do not reuse a branch whose pull request is already merged; start a new one from `staging`.
* Push only your own branch: `git push -u origin codex/<short-task-name>`.
* Never force-push, rebase or rewrite history on a branch someone else created, and never delete other people's branches.
* Open a pull request **into `staging`** (base branch `staging`, not `main`) and stop. A person reviews and merges it, and the testing team
  tests it on test.amuwacorporation.com.
* **Do not open pull requests into `main`.** The owner releases `staging` to `main` after testing (`docs/TESTING_ENVIRONMENT.md` §1.1). The
  only exception is an urgent fix the owner explicitly asks to go straight to `main`; then also bring it back into `staging` (§1.2).

## 2. Before you push: get up to date with `staging`

Other agents merge to `staging` all the time. Right before pushing (and again if the pull request says "This branch has conflicts"):

```bash
git fetch origin staging
git merge origin/staging       # a merge commit, not a rebase
```

If there are conflicts, resolve them so that **both sides' work is kept** (see section 4), run the checks (section 6) and push again.

## 3. Database migrations (`supabase/migrations/`)

* **Read the current definition before changing a function.** About 360 migrations redefine functions many times and the latest wins:
  `grep -in "function public.<name>" supabase/migrations/*.sql` (later files write `CREATE OR REPLACE` in upper case) and read the last
  match, or ask a scratch database (`docs/engineering/DATABASE_GUIDE.md` §1).
* **Never edit a migration that is already on `staging` or `main`.** It may already have been run on the test or the live database. Fix
  things in a new migration.
* **Name a new migration with a timestamp later than every migration on the latest `staging` and `main`:** `YYYYMMDDHHMMSS_short_name.sql`.
  Check with `git fetch origin staging main` and `git ls-tree --name-only origin/staging supabase/migrations/ | tail -3` (and the same for
  `origin/main`). Two branches must never use the same timestamp: if `staging` gets a later one before you merge, rename yours to a newer
  timestamp.
* Every migration must be **safe to run twice**: `create table if not exists`, `add column if not exists`,
  `create or replace function`, `drop ... if exists` before `create`, `insert ... on conflict do nothing / do update`.
* It must run **pasted as one script in the Supabase SQL editor**. That editor may run each statement on a different connection, so
  **do not use temporary tables** across statements. Use a `with ... as (values ...)` list inside a single statement, or a `do $$ ... $$` block.
* Follow the existing security model: RLS on, no direct table grants to `authenticated` for sensitive tables, access through
  `security definer` functions with `set search_path = ''` that check the caller (`private.*` helpers), errors as
  `raise exception 'NOT_FOUND: ...' / 'VALIDATION_ERROR: ...' / 'FORBIDDEN: ...' / 'CONFLICT: ...'`, and `revoke all ... from public, anon` +
  `grant execute ... to authenticated` after each public function.
* Never delete data or drop columns in a migration unless the task explicitly asks for it.
* **The code must work before the migration is run, and the migration with the old code:** the code deploys automatically, the migration is
  run by a person later.
* **No per-row function calls** in a policy or a `where` over a table that grows: every large slowdown found in this database had that
  shape (`docs/engineering/DATABASE_GUIDE.md` §5). To change a hot function without changing its answer, keep the old body in a test and
  compare (§6 there).
* In the pull request description, list every migration file that the owner must run in the Supabase SQL editor.

## 4. Avoiding merge conflicts

The files below are edited by almost every task. Conflicts there are normal: resolve them by **keeping both sides**.

| File | How to add to it |
| --- | --- |
| `shared/validation.ts`, `shared/contracts.ts` | Add your new schemas / types in **one block for your feature** with a heading comment. Do not reorder, reformat or rename existing exports. |
| `server/routes.ts`, `server/controllers/index.ts` | Add your routes / handlers next to related ones; never reorder or reformat the rest. |
| `supabase/tests/run.sh` | Add **one line** for your new SQL test file. Never remove another feature's line. |
| `supabase/tests/run-unit.sh` | Add your test name to the `for t in ...` list; keep everyone else's. Remove a name only if your task deletes that test file. |
| `supabase/tests/api_integration.test.ts` | Add your checks as **one `{ ... }` block** just before the final `console.log(... API INTEGRATION CHECKS PASSED ...)` line. After resolving a conflict, check the braces still match (`npx esbuild supabase/tests/api_integration.test.ts --bundle --platform=node --format=esm --packages=external --outfile=/dev/null`). |
| `docs/*.md` | Add a new section for your feature; do not rewrite other sections. |

General rules:

* Change only what the task needs. **No unrelated refactors, renames, reformatting or "clean-ups"** of code you were not asked to touch:
  they cause conflicts with everyone else's branches.
* Keep each pull request small and focused. Large tasks are split into several pull requests.
* Never commit `package-lock.json` changes unless you added or removed a dependency on purpose.
* Never commit `.env` files, keys, tokens, passwords or real customer data.

## 5. Code conventions

* Frontend: React + Vite + Tailwind (`src/`). The client dashboard is `src/client/*` and uses its own `client.css` (`.cd-*` classes).
* API: Hono routes in `server/routes.ts` -> controller (`server/controllers/index.ts`) -> service (`server/services/*`, validates with Zod from
  `shared/validation.ts`) -> repository (`server/repositories/*`, calls the database function). No route trusts an id or a role sent by the browser
  for authorization: the database function checks the caller.
* Validate on both sides: the same Zod schema in the form and in the service; the database function checks again.
* Keep existing financial, invoice, payment, GST and audit behaviour unchanged unless the task is about it.

## 6. Checks to run before pushing

```bash
npm ci                 # once
npm run typecheck      # frontend + server + Worker
npm run build
npm run test:unit      # unit tests and the browser tests (browser tests read dist/: build first)
npm run test:db        # needs a local PostgreSQL (see supabase/tests/run.sh)
npm run test:api       # needs PostgreSQL + PostgREST (see supabase/tests/run-api.sh)
npm run test:worker    # the built app in the Workers runtime (same needs)
```

`docs/engineering/TESTING_GUIDE.md` has the set-up, how to run one test, and what a change must test (including the refusals for each role).

When to run which (`TESTING_GUIDE.md` §1.1):

1. **While developing:** `npm run typecheck` and the one test you touched.
2. **Before pushing for review:** typecheck, build, and every suite the changed paths reach (the table in `TESTING_GUIDE.md` §1.1).
3. **Before a significant change is merged** (any migration; permissions, RLS, authentication, money, invoices, payments, GST, audit;
   `shared/validation.ts`, `shared/contracts.ts`; routes; workflows; dependencies; several areas at once): all of the above, locally.

The suites drop and create databases and roles: run them only against a throw-away local PostgreSQL. `supabase/tests/test_db_guard.sh`
refuses any other server; never work around it, and never point the suites at the testing or the production database.

GitHub (`.github/workflows/ci.yml`) runs typecheck, build, `test:unit`, `test:db`, `test:api` and `test:worker` in parallel jobs. A pull
request into `staging` runs the suites its files reach (`scripts/ci/suites-needed.sh`); a pull request into `main`, every push to `staging`
and `main`, and the nightly run (`nightly.yml`) run everything. The check "CI result" sums them up. A new API test block that uses what an
earlier block made needs a `// needs:` line (`TESTING_GUIDE.md` §1.3). CI may run on GitHub's runners or on the self-hosted CI machine (repository variable `CI_RUNS_ON`,
`docs/engineering/SELF_HOSTED_RUNNER.md`). `ci.yml` reads no secret: never add one, and never add a third-party action to it. Run the suites
locally all the same: CI can be switched off (`TESTING_GUIDE.md` §1). **Do not push a branch that fails these checks because of your change**, and never
skip, delete or weaken a test to make it pass, or to save time or CI minutes. If a check fails that your change did not touch, `TESTING_GUIDE.md` §6 shows how to tell
whether it fails on `staging` too. If you remove a feature, update the tests that used it (including `supabase/tests/e2e/*`).

## 7. Commits and pull requests

* Commit messages: a short summary line, a blank line, then what changed and why.
* Pull request description: what changed, the migrations to run (if any), and the checks you ran with their results.
* If the pull request shows red checks or "This branch has conflicts", fix it on the **same branch** (section 2) instead of opening a new one.

## 8. Plan and design before coding

### 8.1 Understand first

* Read the request fully and restate it as a short list of requirements and acceptance checks. If something is genuinely ambiguous
  (money, permissions, deleting data, who can see what), ask before building; otherwise choose the safest reasonable option and say so in the pull request.
* Read the existing code for the same area before writing anything: the page in `src/`, its API route, service, repository, the
  database functions it calls (`grep` the function name in `supabase/migrations/`, the **latest** definition wins) and its tests in `supabase/tests/`.
* Read the relevant `docs/*.md` (for example `ARCHITECTURE.md`, `BACKEND.md`, the feature's own doc).
* Find what already exists and **reuse it** (helpers in `private.*`, shared components, `shared/validation.ts` schemas, existing upload,
  notification, audit and permission functions). Do not build a second version of something the codebase already has.

### 8.2 Write a short plan

Before coding, write (in the task / pull request description) a plan that covers:

1. **What changes**: the user-visible behaviour, screen by screen.
2. **Data**: tables / columns / functions to add or change, and why existing ones are not enough. Prefer adding over changing; never
   change the meaning of an existing column.
3. **Permissions**: who may read and who may write, enforced in the database function (not only hidden in the UI). Include the
   "someone else's record" and "a client / another department" cases.
4. **API**: routes, request and response shapes (types in `shared/contracts.ts`, validation in `shared/validation.ts`).
5. **Edge cases and failures**: empty data, missing optional columns on an older database, duplicates, double clicks / retries,
   concurrent edits, large inputs, network errors, what the user sees in each case.
6. **Impact on existing features**: what else reads or writes the same data (search the code), and how it stays correct.
7. **Tests**: the database, API and unit checks you will add, including permission-denied cases.
8. **Rollout**: the migration(s) the owner must run, and whether the code still works before they are run.

Split a large plan into several small pull requests that each work on their own (for example: database + API first, then the screens).

### 8.3 System design principles for this codebase

* **The database is the source of truth and the security boundary.** Business rules and permission checks live in `security definer`
  functions; the API and the UI call them and never re-implement or bypass them. The browser is never trusted for ids, roles, prices or totals.
* **Layering:** UI -> API route -> controller -> service (validation) -> repository (one database call) -> database function. Keep each
  layer thin and in its own place; no database calls from components, no business rules in controllers.
* **Single source of truth for shapes:** one Zod schema and one TypeScript type per payload, shared by the form and the server.
* **Least privilege:** each role sees and changes only its own scope (own records, own team, own department, own customer for clients).
  Clients use only `client_*` functions that take no customer id.
* **Idempotent and safe writes:** retries must not create duplicates (unique keys, `on conflict`, dedupe keys for notifications);
  money and stock-like values are changed in one transaction with row locks (`for update`).
* **Auditability:** important changes (money, status, permissions, personal data) are written to the audit log with who, when and before/after.
* **Backward compatibility:** new columns are nullable or have defaults; new API fields are optional; old clients keep working
  until the migration runs. Never remove or rename something other code still uses in the same pull request.
* **Performance:** filter, sort and paginate in the database (not in the browser); add an index for every new frequent filter;
  avoid one query per row (N+1); no polling timers where realtime or reload-on-action works.
* **Files:** uploads go straight to storage with a signed, single-use link; the server checks size and real content type; files are
  private and opened with short-lived signed links.
* **Observability:** errors returned to users are clear and actionable (`VALIDATION_ERROR: Enter the amount in whole rupees.`); internal
  details (SQL, stack traces, keys) are never shown to users or logged with personal data.

### 8.4 Coding practices

* Small, readable functions with clear names; follow the style, naming and comment density of the surrounding code.
* TypeScript strictly typed: no `any` for new code unless unavoidable at a boundary, no `@ts-ignore`.
* Handle loading, empty, error and permission-denied states on every new screen; forms disable the button while saving and show the server's message.
* Accessible UI: labels for inputs, buttons with clear text or `aria-label`, keyboard usable, works on mobile widths.
* No hard-coded sample data in production screens; empty states say so.
* No secrets, credentials or customer data in code, tests, logs or commits.
* Comments explain **why**, not what. Update the relevant `docs/*.md` when behaviour changes.
* Remove code that your change makes unused, but only code that belongs to your change.

### 8.5 Definition of done

A task is done only when: the plan's requirements are met, permissions are enforced in the database and tested (including a refusal for
somebody outside the scope), all checks in section 6 pass, the branch is up to date with `staging` with no conflicts, the docs are updated,
and the pull request lists the migrations to run, the checks performed **with their real results**, and what was not tested. Anything that
could not be verified is marked pending or blocked, never counted as done. The full checklist is `docs/engineering/DEVELOPMENT_WORKFLOW.md` §6.

### 8.6 The ten steps, and the review before you finish

Understand → investigate → root cause → alternatives → plan → implement → test → review your diff → document → report.
`docs/engineering/DEVELOPMENT_WORKFLOW.md` has each step for this codebase, the questions to ask of any solution, the common symptoms
and their usual causes, and the self-review to run before calling a change done.

## 9. Production and infrastructure

* The database server is a 4 vCPU, 8 GB machine shared with the whole Supabase stack. Do not propose settings sized for a larger,
  dedicated database server; do not propose raising `max_connections`.
* What the repository does **not** tell you (the containers, PostgreSQL's settings, the gateway, where the server is, whether the
  testing environment is isolated, whether backups run): do not state it as fact. `docs/engineering/PROJECT_CONTEXT.md` marks what is verified.
* Anything on the list in section 0.3 points 2, 3 and 8 needs the owner's explicit approval, each time. A proposal gives the evidence,
  the benefit, the risk, the downtime, the backup needed first and the way back (`docs/engineering/INFRASTRUCTURE_GUIDE.md` §2).
* Before testing against a deployed system, confirm which database it uses and that its outbound messages are in test mode.
* No new service (Redis, queues, KV, Hyperdrive, a replica) without a measured problem it solves (`docs/architecture/decisions/0003-no-new-infrastructure.md`).

## 10. Keep the knowledge current

* **Stopping part-way** (a usage limit, a switch to another model or agent): commit and push to your branch, and update the "Current state"
  section at the top of `docs/architecture/IMPLEMENTATION_PROGRESS.md` with what is done, what is half done, the test results, the blockers
  and the exact next step (`docs/engineering/DEVELOPMENT_WORKFLOW.md` §8).
* **After a significant change**, write back what the next person would otherwise have to rediscover: a trap or cause in
  `docs/engineering/ENGINEERING_LEARNINGS.md`, a pattern in `CODE_PATTERNS.md` or `DATABASE_GUIDE.md`, a measurement in
  `PERFORMANCE_GUIDE.md`, a decision as an ADR in `docs/architecture/decisions/`, an open problem in the register of
  `docs/architecture/ARCHITECTURE_AUDIT.md` §5. Not for trivial changes.
* Mark what kind of statement it is (verified, decision, proposal, known limit, open question), and correct an earlier entry that is
  wrong: previous work is evidence, not law.
* When a document and the code disagree, the code and the latest migration are right; fix the document.
