# Testing guide

The real commands, what each suite proves, how to get a local stack, and what a change must test. `docs/TESTING_CHECKLIST.md` has the
manual smoke test after a deployment; `docs/TESTING_ENVIRONMENT.md` describes the testing site.

## 1. The commands that exist

There is no linter and no separate frontend test runner. These are all of them (`package.json`):

| Command | What it runs | Needs | Time (local) |
| --- | --- | --- | --- |
| `npm run typecheck` | `tsc` for the frontend, the server and the Worker | - | 1 min |
| `npm run build` | type check, Vite build, the documentation sites | - | 2 min |
| `npm run test:unit` | `supabase/tests/run-unit.sh`: every `*.test.ts` (logic, validation, guards, with fakes) and every `ui_*.test.mjs` (Chromium, real components, mocked API) | Chromium for the browser part; a current build for some | 20 min |
| `npm run test:db` | `supabase/tests/run.sh`: builds a database from every migration, then about 250 SQL test files (permissions and rules, as each role) | PostgreSQL 15+ superuser on a throw-away server | 25 min |
| `npm run test:api` | `supabase/tests/run-api.sh`: the real API → PostgREST → PostgreSQL over HTTP | PostgreSQL + a PostgREST 12 binary (`POSTGREST_BIN`) | 10 min |
| `npm run test:worker` | `supabase/tests/run-worker.sh`: the built app in the real Workers runtime, with cron and the lead webhook | the same | 5 min |
| `supabase/tests/e2e/run-<area>.sh` | 39 end-to-end browser flows against a throw-away stack (chat, dashboards, invoices, telecaller, ...) | the same + `playwright-core` + Chromium; see `supabase/tests/e2e/README.md` | per script |
| `node scripts/mobile-audit/run.mjs` | no sideways scroll at 9 widths | a build | optional |
| `scripts/perf/bench-*.sh`, `scripts/load/local-load.sh` | benchmarks and the load test | a scratch database with scale data | on demand |
| `scripts/ops/restore-drill.sh <dump>` | restores a backup into a new scratch database and checks it | a scratch server | on demand |

CI (`.github/workflows/ci.yml`) runs typecheck, build, `test:unit` (it fails if any browser test reports `SKIPPED`), `test:db`, `test:api` and
`test:worker`, in parallel jobs (§1.3). A pull request into `staging` runs the suites its changed files reach (§1.1); a pull request into
`main`, every push to `staging` and `main`, and the nightly run (`nightly.yml`) run everything. Where CI runs is chosen by the repository
variable `CI_RUNS_ON` (GitHub's runners when it is not set; the self-hosted CI machine, `docs/engineering/SELF_HOSTED_RUNNER.md`, when it
is). Run the suites locally too: if CI shows failures with no log, read the check run's annotations: in December 2026 every job was once
refused for an account billing reason, so nothing ran.

### 1.1 When to run what

| Tier | When | What | Time |
| --- | --- | --- | --- |
| 1. While developing | after each change | `npm run typecheck`; the one unit or browser test you touched; the one SQL test, on the database a full run left behind (below) | seconds to 2 min |
| 2. Before calling a feature done | before pushing for review | the suites the changed paths reach (table below) | 10 to 35 min |
| 3. Before merging a significant change | in the pull request | all of `AGENTS.md` §6, locally; CI repeats them on the pull request | about 60 min locally |

"Significant": any migration; anything about permissions, row-level security, authentication, money, invoices, payments, GST or audit;
`shared/validation.ts` or `shared/contracts.ts`; routes; workflow files; dependencies; a change across more than one area.

Which suites a changed path reaches:

| Changed | Suites |
| --- | --- |
| `supabase/migrations/**`, `supabase/tests/*.sql`, the shell runners in `supabase/tests/` (and `e2e/run-*.sh`), `supabase_shim.sql`, `scripts/staging/**`, `scripts/ci/**` | `test:db`, `test:api`, `test:worker` |
| `server/**`, `shared/**`, `worker/**`, `api/**` | `test:unit`, `test:api`, `test:worker` (and `test:db` if a migration came with it) |
| `src/**` | `test:unit` (after a build), `test:worker` (it serves the built app) |
| `package.json`, `package-lock.json`, `.github/workflows/**`, `wrangler.jsonc`, `tsconfig*` | everything |
| `docs/**`, `*.md` only | `npm run build` (it renders the documentation sites) |

CI applies this table to pull requests into `staging`: `scripts/ci/suites-needed.sh` (and `database-suite-needed.sh` for the database suite)
decide from the changed files. A path they do not know reaches everything. Tests: `supabase/tests/ci_selection_test.sh`. Typecheck, build
and the secret scan always run. A suite that is left out is reported as "not run: this change does not reach it", never as passed. Never
skip, delete or weaken a test to save time or CI minutes.

### 1.2 The test-database guard

Every runner that drops and creates databases (`run.sh`, `run-api.sh`, `run-worker.sh`, `staging_migrations.sh`, `e2e/run-*.sh`) first
calls `supabase/tests/test_db_guard.sh`. It refuses, before any connection is made, a `PGHOST` that is not this machine (`localhost`,
`127.x`, `::1`, a socket directory or empty), a non-loopback `PGHOSTADDR`, `PGSERVICE`, and a `TEST_DB` that is not a plain name (`psql -d`
also takes a connection string). Then it refuses a server that looks real: a Supabase role that can log in, the CRM's tables in the
`postgres` database, or Supabase's `_supabase` database. A CI job that reaches its throw-away database by another name sets
`ALLOW_TEST_DB_HOST` to exactly that name. Never set it for a server that holds anything of value. Tests:
`supabase/tests/test_db_guard_test.sh` (run by `test:db`; it briefly gives the role `supabase_functions_admin` a login, so a suite started
on the same server in that second is refused, which is safe; start it again).

A single test, without the whole suite:

```bash
# one unit test
t=crocodial_sync; npx esbuild supabase/tests/$t.test.ts --bundle --platform=node --format=esm --packages=external \
  --outfile=./.unit_$t.tmp.mjs --log-level=warning && node ./.unit_$t.tmp.mjs; rm -f ./.unit_$t.tmp.mjs
# one browser test (after npm run build)
node supabase/tests/ui_crocodial.test.mjs
# one SQL test, on a database a full run left behind (tests are written to run in the suite's order)
PGTZ=Asia/Kolkata psql -q -v ON_ERROR_STOP=1 -d crm_rls_test -o /dev/null -f supabase/tests/<name>_test.sql
```

### 1.3 How CI runs the suites in parallel

Locally every suite still runs in one piece, in its written order. CI shares the work out with these settings; each also works locally.

| Suite | Jobs | Setting | How it is shared |
| --- | --- | --- | --- |
| `test:unit` | 5 | `UNIT_SHARD=2/5`, `UNIT_JOBS=2` | whole test files, balanced by `supabase/tests/unit-durations.json` |
| `test:db` | 4 | `DB_PART=2/4`, `TEST_JOBS=3` | the slow files in `supabase/tests/sql-leaf-files.txt` run beside the rest, each on a copy of the database taken at its turn, and are shared between the jobs; every other file runs in each job, because later files need it |
| `test:api` | 2 | `API_PART=2/2` | the top-level `{ ... }` blocks of `api_integration.test.ts`, balanced by `api-durations.json`; every part runs the shared beginning |
| `test:worker` | 1 | `SKIP_BUILD=1` | uses the `dist` of the build job |

Measured on GitHub's runners on 28 Dec 2026 (whole run, first job to last): before, 27 to 31 min for every pull request. After: 5 min 0 s for
a screen-only change (6 min 26 s when other runs were using the machines),
6 min 20 s and 6 min 42 s when everything runs (one
earlier run took 7 min 47 s). What limits it now: the
database suite, whose files build on each other (each of its four jobs repeats about 4 to 6 min of them, depending on the machine
GitHub gives), and GitHub's limit on jobs at the same time: a full run uses up to 15, so runs of two pull requests wait for each other.

* **A new unit or browser test** needs nothing: a file without a known duration counts as average.
* **A new API block** that uses something an earlier block made: people (`tokens.set('sh', ...)`) are found by themselves. For anything else write
  `// needs: <the first words of a check in the other block>` at its top. A forgotten one fails in CI in the part where the block runs alone.
* **A new SQL test** needs nothing. Add it to `sql-leaf-files.txt` only when it is slow **and** no later file uses what it leaves behind;
  the suite must pass both with `TEST_JOBS=3` and without.
* `supabase/tests/ci_parts.test.ts` proves that every unit file and every API block is in exactly one part, so nothing can be lost.
* **"CI result"** is the one check to require before a merge. It fails when a suite the change needs failed, was cancelled or did not run.
* **`nightly.yml`** runs every suite on `main` and `staging` in one piece and in the written order, so an order the parallel jobs hide is
  found within a day. GitHub starts schedules only from `main`: it begins once this file is released there. Start it by hand with
  "Run workflow" when a release should be checked in full.

## 2. A local database and stack

```bash
# a throw-away PostgreSQL (any 15+; never Supabase, never anything with real data)
initdb -D ~/crm_scratch -A trust -U postgres && pg_ctl -D ~/crm_scratch -o '-p 5433' -l ~/crm_scratch/log start
export PGHOST=localhost PGPORT=5433 PGUSER=postgres

npm run test:db                                   # creates and fills the database crm_rls_test (TEST_DB=<name> to choose another)
POSTGREST_BIN=/path/to/postgrest npm run test:api # PostgREST v12.2.3, the version CI downloads (see ci.yml)
POSTGREST_BIN=/path/to/postgrest npm run test:worker
```

To inspect the schema or time a query without running the tests, build a database by hand:

```bash
psql -q -c "create database crm_audit"
psql -q -d crm_audit -f supabase/tests/supabase_shim.sql          # the roles and the auth schema Supabase provides
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d crm_audit -f "$f" >/dev/null; done
psql -q -d crm_audit -o /dev/null -f supabase/tests/rls_test.sql   # the test organisation and personas (optional)
```

All 361 migrations apply in about 20 seconds.

## 3. Writing a SQL test

The SQL suite is where permissions are proved. Conventions (see any `supabase/tests/*_test.sql`):

```sql
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- <area>: <what>'
reset role;
\i supabase/migrations/<your migration>.sql      -- twice: proves it is safe to run again
\i supabase/migrations/<your migration>.sql

set role authenticated;
select test.login('tm_a');                        -- act as a persona
select test.must_fail($$select public.thing(...)$$, 'a Team Member of another team is refused', 'NOT_FOUND');
reset role;
select test.check((select ...), 'what must be true');
\echo '=== <AREA> TESTS PASSED ==='
```

- Helpers (defined in `supabase/tests/rls_test.sql`): `test.login(name)`, `test.id(name)`, `test.dept(slug)`, `test.team(slug, name)`,
  `test.check(bool, label)`, `test.must_fail(sql, label, pattern)`.
- Personas created by `rls_test.sql` include `sa` (Super Admin), `dh_wab`, `dh_wbx`, `dh_acc` (Department Heads), `th_wab`, `th_wbx`,
  `th_gen`, `sup_th` (Team Leads), `tm_a`, `tm_b`, `tm_c`, `tm_d1`, `tm_s2` (Team Members), `acc_m`, `hr_head`, `tc_dash`, `rm_lead`,
  `rm_member`, `client_a`, and pending / late accounts. Later suites add their own; create what a test needs and remove it at the end.
- Register the file with **one line** in `supabase/tests/run.sh` (never remove another line). A test that must see a clean schema goes
  right after `rls_test.sql`; one that benefits from everybody's data goes near the end.
- Synthetic data only. Use `now()`-relative dates and remember the business day is India's (`PGTZ=Asia/Kolkata` in the runner).
- To change a function without changing its answer, use the equivalence method ([DATABASE_GUIDE.md](DATABASE_GUIDE.md) §6).

API checks go in **one `{ ... }` block** just before the final line of `supabase/tests/api_integration.test.ts`; unit tests are a new
`supabase/tests/<name>.test.ts` added to the list in `supabase/tests/run-unit.sh` (`AGENTS.md` §4).

## 4. What a change must test

| Kind | Cases |
| --- | --- |
| Positive | the expected result; the right rows written; the right notification or audit entry; the screen shows it |
| Negative | invalid and missing input; signed out; an inactive account; a person outside the scope (§5); a wrong id; an invalid state transition |
| Edge | empty lists; the page-size limits; a double submit and a retry; two people at once on the same record; the outside service failing; an older database without the new migration |
| Regression | the existing tests of the area, unchanged; the workflows that share the same tables |
| Security | the same refusals through the API as through the screen; counts, exports and search restricted like the list ([SECURITY_GUIDE.md](SECURITY_GUIDE.md) §8) |
| Performance | for a list, counter, policy or permission helper: timed on scale data as a Department Head and a Team Lead, before and after ([PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md) §6) |

A feature is not verified because it builds, or because the function returns: use the screen as the role that will use it. Automated
tests must never send a real e-mail, WhatsApp message or push (the suites use fakes; the testing site delivers only to testers).

## 5. Role matrix for a feature

Fill this in for every protected feature (in the plan, then as tests). "Sees" means lists, detail, counts, search and exports alike.

| Role | May open it? | Which records | May do which actions | Test as |
| --- | --- | --- | --- | --- |
| Super Admin (Managing Director) | | all, or one department | | `sa` |
| CEO (Operations Head: Sales, Support or both) | | the departments and side in their scope | | an Operations Head persona |
| Department Head: Sales side / Support side / no side | | own department; own side only | | `dh_wab` and a head of the other side |
| Department Head of another department | | none of this department | | `dh_wbx` |
| Team Lead | | own team; own direct people | | `th_wab` |
| Team Lead of another team | | none | | `th_wbx` |
| Team Member | | own records | | `tm_a` |
| Another Team Member, same team | | not the first one's | | `tm_b` |
| Telecaller / Business Associate | | own contacts and leads | | their personas |
| Technical Consultant / Meta Verifier | | customers handed to them | | `tc_dash` and the verifier |
| Accounts: Head, Team Lead, Member | | finance records, by department where set | | `dh_acc`, `acc_m` |
| HR: Admin Head, Recruiter, Assistant | | HR records; nothing of the pipeline | | `hr_head` |
| Client | | own customer only | | `client_a` |
| Signed out; pending / suspended account | | nothing | | no login; `pending_d` |

Do not assume that access to a page means access to every record or action on it: test the record of another team, another
department and the other side explicitly. The approved permissions are in `docs/ROLE_AND_PERMISSION_MATRIX.md` and
[BUSINESS_RULES.md](BUSINESS_RULES.md); if they do not answer a case, ask before deciding.

## 6. Failures that are not yours (re-check; they may have been fixed)

On 5 December 2026 twelve tests failed on `staging` without any change. Batch 6 fixed all of them; each one was a test left behind
by a feature change, or a test fake answering with the wrong shape, not a fault in the product:

| Test | What was wrong |
| --- | --- |
| `no_hardcoded_secrets` | a token-shaped placeholder in `src/dashboard-preview/runtime/demoSupabase.ts` |
| `no_native_dialogs` | flagged the method name `confirm(` in the internship repository and service; the check now skips method declarations |
| `notification_category` | `DAILY_REPORT_SUBMITTED`, `DAILY_REPORT_UPDATED` had no category (now Reports) |
| `ai_studio`, `issue_routing`, `sales_role_dashboards`, `performance_sidebar` | expectations older than the feature (new statuses, a new page, a moved column, a changed condition) |
| `ui_hr_shell`, `ui_lead_upload` | the fake API answered routes it did not know with `[]`; the component crashed on the wrong shape |
| `ui_task_reports_performance` | "today" in the harness was the UTC date: failed after 18:30 UTC |
| `ui_hr_awards` | waited for a text that is on the page twice (table and hidden phone card) |
| `telecaller_ba_sync` | needed `import.meta.env` defined when bundled (`run-unit.sh`) |

**How to find failures in the log:** a crashing test prints no "FAILED" line, so grepping for failures under-counts (the first count
here was eight, the real one twelve). List the tests that printed no pass line instead:

```bash
npm run test:unit > unit.log 2>&1
awk '/^=== [a-z0-9_]+$/{if(n!=""&&!ok)print n; n=$2; ok=0; next} /PASSED|passed|SKIPPED/{ok=1} END{if(n!=""&&!ok)print n}' unit.log
```

If one of yours fails and you suspect it is not your change, tell them apart: run the failing test on an untouched copy of `staging` (`git worktree add /tmp/wt origin/staging`, link
`node_modules`, run the one test). Never skip, delete or weaken a test to get green; if a test must change because behaviour changed
on purpose, say so in the pull request.

## 7. Traps

- **Browser tests read `dist/assets`**: run `npm run build` first, or they test the old build.
- **A label change** breaks every browser test that reads that text.
- **`npm run test:db` takes about 25 minutes**; run the one SQL test while developing, the whole suite before pushing.
- **`run.sh` is read by bash as it runs**: editing it during a run changes that run.
- **SQL tests depend on order**: one that passes in the suite can fail when re-run alone on a used database.
- **`npm audit fix --omit=dev` prunes development dependencies** from `node_modules`; run `npm install` afterwards.
- **A loaded machine** makes browser tests time out: do not run the unit suite together with a load test.
- **Leftover scratch tables**: some suites create tables in `public`; a whole-schema assertion must run right after the migrations.
