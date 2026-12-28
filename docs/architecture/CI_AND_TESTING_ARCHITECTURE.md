# CI cost and testing architecture: audit and proposal

*December 2026. Status: **audit done; the workflow and test changes (M1 to M4, M8, M9) are in `ci.yml` and the test runners, approved
by the owner on 6 Dec 2026 ("can you do the CI for me"). The runner itself is not installed: that needs the owner's machine (§12 steps 2
to 5, 7).* Nothing in GitHub's settings, in billing or on any server was changed. Until the variable `CI_RUNS_ON` is set, CI runs on
GitHub's runners exactly as before, apart from the database suite being skipped on pull requests that do not reach it. How to install the runner: [`docs/engineering/SELF_HOSTED_RUNNER.md`](../engineering/SELF_HOSTED_RUNNER.md).

> **Update, 28 December 2026.** CI was split into parallel jobs with new check names, and a nightly full run was added; `TESTING_GUIDE.md` §1.3
> describes what runs now. On that day the repository was **public** (GitHub's API said so), although this document says it stays private.
> The rest of this page is the audit as it was written at the start of December.

The GitHub Actions allowance of this **private** repository is used up, and every CI job has been refused since 5 December 2026. The
repository stays private. This document measures where the minutes went, what can be run elsewhere, and proposes a self-hosted runner
that keeps every existing check.

Kinds of statement: **measured** (from GitHub's API or a local run, with the date), **estimate** (a calculation, method given),
**proposal** (needs approval), **not verified** (could not be checked from here).

## 1. Summary

| | |
| --- | --- |
| Why the minutes ran out | Every CI run is about 27 billed minutes, almost all of it the database suite (median 24 min). About 600 runs a month in Oct and Nov 2026. November alone was an estimated 7,000 minutes, against a free allowance of the order of 2,000 |
| What will make it worse | Two jobs added since (API + Worker on 5 Dec in batch 3, unit and browser tests in batch 6) have never completed on GitHub. With them a run is an estimated 60+ minutes |
| What fixes it without weakening anything | Run `ci.yml` on a **self-hosted runner** on a separate machine (not the production server). Same jobs, same check names, same suites. GitHub-hosted minutes then drop to the backup and research workflows, an estimated 200 to 300 a month |
| What helps on top | Path-based selection of the database suite on pull requests (about a quarter of pull requests do not touch anything it reads); caching PostgREST and Chromium; never a full run on a branch push without a pull request (already so) |
| **Most urgent finding** | **The nightly database backup has never taken a backup.** All 39 runs since 27 Oct 2026 lasted 16 seconds or less: its secrets are not set, so the dump, encryption and upload steps are skipped, and the run still reports "success" (I-10) |
| Found on the way | No branch protection exists at all (the plan refuses it for a private repository); the test scripts would drop and create databases on any server `PGHOST` points at (fixed: M8); the backup-check workflow has never run (schedules run only from `main`); the repository was public from 30 Sep 2026, so the two keys committed in September were public |

## 2. Current CI architecture (measured, 6 Dec 2026)

Four workflow files. GitHub lists three as registered workflows: `db-backup-verify.yml` exists only on `staging`.

| Workflow | Triggers | Jobs (runner) | Secrets it reads | Timeout |
| --- | --- | --- | --- | --- |
| `ci.yml` "CI" | `pull_request` (every push to an open pull request); `push` to `main` and `staging` | `build` "Typecheck, build & secret scan"; `database` "RLS + API integration tests" (`test:db`); `api` "API + Worker end-to-end tests" (`test:api`, `test:worker`); `unit` "Unit and browser tests" (`test:unit`). All `ubuntu-latest`, in parallel | **none** | 15 / 35 / 25 / 40 min |
| `db-backup.yml` | schedule 01:47 IST daily; manual | `backup` (`ubuntu-latest`): `pg_dump` of production, encrypt, upload to R2 | `SUPABASE_DB_URL` (production), R2 keys, passphrase | 30 min |
| `db-backup-verify.yml` | schedule daily and Sunday (only once it is on `main`); manual | `verify`: newest backup age and size; on Sundays a restore drill into a service container | R2 keys, passphrase | 30 min |
| `research-worker.yml` | manual / API dispatch | `research`: Playwright research jobs of the STAGING CRM | staging service-role key, production host name (to refuse it) | 30 min |

What is already right, and must stay:

- `concurrency` per pull request (or per branch for a push) with `cancel-in-progress: true` in `ci.yml`: a newer push cancels the older run (85 runs were cancelled this way). The backup workflows use a non-cancelling group, correctly.
- `permissions: contents: read` everywhere; no `pull_request_target`; `ci.yml` reads no secret; the database jobs use a throw-away `postgres:16` service container with a fixed local password.
- Push runs only for `main` and `staging` (since mid-November), so a branch with a pull request is not tested twice.
- npm cache through `actions/setup-node`.

## 3. Execution history and cost

**Measured** from the API on 6 Dec 2026: 1,357 workflow runs from 6 Oct to 6 Dec 2026: 1,318 CI (745 push, 573 pull request),
39 database backups. CI outcomes: 1,080 success, 153 failure, 85 cancelled. GitHub's per-run billing figures (`/timing`) are reported as
0 for this account, so minutes below are **estimates**.

Job durations (**measured**, 125 completed CI runs, 30 Nov to 6 Dec 2026):

| Job | Median | p90 | Max | Billed (rounded up per job) |
| --- | --- | --- | --- | --- |
| Typecheck, build & secret scan | 2.7 min | 3.4 | 3.6 | ~3.2 min |
| RLS + API integration tests (`test:db`; before 5 Dec it also ran `test:api` and `test:worker`) | 24.1 min | 31.3 | 34.2 | ~23.3 min |
| API + Worker end-to-end tests | never completed (added 5 Dec; every job refused since) | | | est. 12 to 15 |
| Unit and browser tests | never completed (added 5 Dec) | | | est. 25 to 35 (20 min on a 4-vCPU machine locally, plus Chromium install and build) |

Billed minutes per month (**estimate**: each run's wall time rounded up, plus 3 minutes for the build job that runs beside it):

| Month | Runs | Estimated minutes | Of which: push on feature branches | Of which: push on `main` / `staging` |
| --- | --- | --- | --- | --- |
| Oct 2026 | 579 | ~3,000 | ~1,260 | ~840 |
| Nov 2026 | 577 | ~7,000 | ~900 | ~2,300 |
| 1 to 6 Dec 2026 | 114 | ~2,800 | 0 | ~900 |

Not verified: the account's plan and exact allowance (the billing API is not reachable from here; older GitHub documentation gives
2,000 minutes a month on the Free plan), and on which date the repository became private again (minutes run while it was public were
free). Since 5 December every job ends within seconds: 49 refused jobs in the sample, the refusal reason given in the check annotations
("recent account payments have failed or your spending limit needs to be increased").

**Projected** cost per change once all four CI jobs run on GitHub-hosted runners: about 3 + 24 + 13 + 30 ≈ 70 billed minutes per run,
and a change runs at least three times (its pull request, the merge into `staging`, the release to `main`). At about 80 pull requests a
month, with a median of 1 and a p90 of 4 runs per pull request, that is in the order of 15,000 to 20,000 minutes a month.

## 4. Inefficiencies found

| # | Finding | Evidence | Cost | Action |
| --- | --- | --- | --- | --- |
| I-1 | Branch pushes used to run CI as well as their pull request | 345 push runs on feature branches until 16 Nov; 269 commits ran twice (push and pull request) | ~2,200 min in Oct-Nov | **Already fixed** (push only on `main` / `staging`) |
| I-2 | Every push to an open pull request runs every suite | median 1, p90 4 runs per pull request; one long-lived branch had 138 runs | the largest recurring cost | Keep (it is the pull request check), but run it on the self-hosted runner; superseded runs are already cancelled |
| I-3 | The same change is tested three times: pull request, merge into `staging`, release to `main` | `push` triggers on both branches | 2 extra full runs per change | Keep: the `staging` run catches conflicts between pull requests merged at the same time (several agents merge daily); the `main` run checks the released tree. Run both on the self-hosted runner |
| I-4 | The database suite runs when no file it reads changed | 20 of the last 81 pull requests (#339-#419) changed nothing under `supabase/migrations/`, `supabase/tests/*.sql`, `run.sh` or the shim | ~24 min each | **Proposal:** path-based selection on pull requests only (§8, M4); always full on `staging` and `main` |
| I-5 | Each job repeats set-up work | `npm ci` in all four jobs; `apt-get install postgresql-client` in two; PostgREST downloaded in two; Chromium with its system packages in one; the unit job builds again | ~1 to 3 min per job | **Proposal:** cache PostgREST and Chromium by version; skip apt when the tool is already installed (self-hosted) (M3) |
| I-6 | No branch protection at all | `GET .../branches/main/protection` and `.../rulesets` answer 403 "Upgrade to GitHub Pro or make this repository public" (measured 6 Dec 2026); `main` and `staging` report `protected: false` | not a cost; a gap | Nothing enforces "only through a reviewed, green pull request" today: `AGENTS.md` §1 is a convention. Options in §9 |
| I-7 | The backup check and restore drill never ran | `db-backup-verify.yml` is on `staging` only; scheduled workflows run from the default branch (`main`) | none | Reaches `main` with the next release; nothing to change |
| I-8 | The test runners have no guard against a real database | `run.sh`, `run-api.sh`, `run-worker.sh` run `drop database if exists` / `create database` on `PGHOST`, then the shim creates roles (cluster-wide) | risk, not cost | **Fixed** (M8, 6 Dec 2026): `supabase/tests/test_db_guard.sh` in every runner that drops databases |
| I-10 | **The "Database backup" workflow has never produced a backup, and reports success** | all 39 runs (27 Oct to 5 Dec 2026) took 3 to 16 s; the job steps of the latest runs show "Dump the database: skipped", "Upload to R2: skipped" (measured) | none: it costs seconds | **Owner:** set the secrets listed in `db-backup.yml` for the self-hosted database (or decide on a server-side backup, `SELF_HOSTED_SUPABASE_OPERATIONS.md` §6), run it by hand, check the bucket. **Proposal:** make the workflow fail (red) instead of passing when it is not configured, so a missing backup cannot look green |
| I-9 | The repository was public from 30 Sep 2026 | the repository event log has a `PublicEvent` at 2026-09-30T10:21:55Z | security | The two keys committed in September (`ENGINEERING_LEARNINGS.md` L-16) were public: rotating them is not optional |

Not inefficient, checked: docs-only pull requests are rare (2 of 81); the build must run for them anyway (it builds the documentation
sites). Splitting the database suite into parallel shards would shorten the wait but **increase** minutes (each shard builds its own
database from 360 migrations), so it is not proposed for cost.

## 5. What each workload needs

| Check | Command | Needs | Docker? | PostgreSQL? | Playwright / Chromium? | Supabase? | Local time (4 vCPU) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Type check | `npm run typecheck` | Node 22 | no | no | no | no | 1 min |
| Build | `npm run build` | Node 22 | no | no | no | no | 2 min |
| Unit (logic) | `*.test.ts` in `test:unit` | Node 22 | no | no | no | no | part of 20 min |
| Browser | `ui_*.test.mjs` in `test:unit` | Node 22, a build, Playwright 1.63.0 + Chromium | no | no | **yes** | no | part of 20 min |
| Database | `npm run test:db` | PostgreSQL 15+ **superuser on a throw-away server**, `psql` | only for CI's service container | **yes** | no | **no** (a shim provides the roles and `auth` schema) | 25 min |
| API | `npm run test:api` | the same + PostgREST v12.2.3 binary | same | **yes** | no | no | 10 min |
| Worker | `npm run test:worker` | the same + a build; workerd comes with `wrangler` in `node_modules` | same | **yes** | no | no | 5 min |
| End-to-end flows | `supabase/tests/e2e/run-<area>.sh` | the same + `playwright-core` + Chromium | same | **yes** | **yes** | no | per script |
| Backup, backup check | `db-backup*.yml` | production database URL, R2 keys | service container for the drill | the drill only | no | **production** (read-only `pg_dump`) | minutes |
| Research worker | `research-worker.yml` | staging service-role key, Chromium | no | no | yes | **staging** | 2-3 min a run |

No suite needs Supabase, Docker or any real credential. Docker is used in CI only to give each job its own fresh PostgreSQL; a native
PostgreSQL works the same locally (that is how every batch so far was tested).

## 6. Local testing strategy (proposal)

Three tiers. The commands exist today (`docs/engineering/TESTING_GUIDE.md`); what is new is when each is required.

| Tier | When | What | Typical time |
| --- | --- | --- | --- |
| 1. While developing | after each change | `npm run typecheck`; the one unit test you touched; the one SQL test on a scratch database | seconds to 2 min |
| 2. Before calling a feature done | before pushing for review | the suites the changed paths reach (table below), on the developer's machine or agent container | 10 to 35 min |
| 3. Before merging a significant change | in the pull request | all six suites; CI on the pull request repeats them on the runner | 60 min locally; CI in parallel |

Which suites a path reaches (the same table drives M4):

| Changed | Suites |
| --- | --- |
| `supabase/migrations/**`, `supabase/tests/*.sql`, `supabase/tests/run.sh`, `supabase_shim.sql` | `test:db`, `test:api`, `test:worker` |
| `server/**`, `shared/**`, `worker/**`, `api/**` | `test:unit`, `test:api`, `test:worker` (and `test:db` if a migration came with it) |
| `src/**` | `test:unit` (after a build), `test:worker` (it serves the built app) |
| `package.json`, `package-lock.json`, `.github/workflows/**`, `wrangler.jsonc`, `tsconfig*` | everything |
| `docs/**`, `*.md` only | build (it renders the documentation sites) |

"Significant" (tier 3 before merge): any migration; anything about permissions, row-level security, authentication, money, invoices,
payments, GST or audit; `shared/validation.ts` / `shared/contracts.ts`; routes; workflow files; dependency changes; a change across more
than one area. Every other change still gets the full suite on the pull request in CI; tier 3 is about running it **locally** too.

Rule that does not change: never skip, delete or weaken a test to save time or minutes (`AGENTS.md` §0.3 point 4, §6).

## 7. Self-hosted runner architecture (proposal)

### 7.1 Where it runs: the options

| Option | Isolation | Availability | Cost | Verdict |
| --- | --- | --- | --- | --- |
| A. The production Contabo server | none: branch code next to the live database | always on | none extra | **Rejected** (owner's rule; shares 4 vCPU / 8 GB with production; a runner executes any collaborator's or agent's branch code) |
| B. A separate small Linux server or VM (4 vCPU, 8 GB, 40+ GB SSD) used only for CI | strong: its own machine, nothing else on it | always on | a small monthly VPS fee or an existing spare machine; **needs approval and a quote** | **Recommended** |
| C. The owner's Windows computer, WSL2 (a dedicated Ubuntu distribution) | medium: same hardware as personal data; WSL must be locked down (§8 of the guide) | only while the computer is on and awake; a queued job waits (GitHub cancels it after 24 h) | none extra | **Acceptable as a start or a fallback** |
| D. Native Windows runner | weak; the scripts are bash and service containers need Linux | | | **Rejected** |
| E. Stay on GitHub-hosted, pay per minute | GitHub's | always | at $0.006 a minute (rate since Jan 2026, per secondary sources; check GitHub's page), 15,000-20,000 minutes ≈ $90-120 a month | Possible, the most expensive |

Note on price (**not verified with GitHub**): GitHub announced a $0.002-a-minute platform charge for self-hosted runners in private
repositories from March 2026 and postponed it; sources from October and November 2026 say it is not charged. Check GitHub's billing
documentation before relying on "free".

### 7.2 Design

```
GitHub (private repository aistudio-hash/AI-CRM)
  │  job queued for labels [self-hosted, linux, x64, ai-crm-ci]   (outbound HTTPS only; no inbound port)
  ▼
CI machine (option B or C) ── nothing else runs here; no production credential exists here
  └─ user "runner" (no sudo) ── actions-runner service, registered to THIS repository only
       └─ each job: fresh checkout (git clean), its own postgres:16 service container on a random port, removed after the job
```

- **Only `ci.yml` moves.** `db-backup.yml`, `db-backup-verify.yml` and `research-worker.yml` stay on GitHub-hosted runners: they hold the
  production database URL, R2 keys and the staging service key, which must never reach a machine that runs branch code. They use an
  estimated 200 to 300 minutes a month, inside the free allowance.
- **The runner is chosen by a repository variable**, not hard-coded: `runs-on` reads `vars.CI_RUNS_ON` and falls back to
  `ubuntu-latest`. Setting the variable moves CI to the runner; deleting it moves CI back to GitHub-hosted runners, without a commit.
- **One runner instance to start.** A run's four jobs then queue one after another (about 45 to 60 minutes per run). A second instance
  on the same machine (8 GB is enough for two) halves that; each job already gets its own database container on its own port (M2).
- **Ephemeral later.** The first step is a persistent runner with a clean checkout and per-job containers. Re-registering a fresh runner
  for every job (`--ephemeral`, or GitHub's official runner image recreated per job) is phase 2: it needs a token to register runners
  stored on the machine and a supervisor, and buys isolation between jobs of the same repository.

## 8. Security requirements

1. **Not on the production server**, and with no network route to it beyond what any internet host has.
2. **No production or staging credential on the CI machine** or in `ci.yml`: no Supabase service key, database URL, Cloudflare token, R2
   key, SSH key to a server, `.env` with real values. `ci.yml` must keep reading no secret; adding a `secrets.` reference to it is a
   review-blocking change.
3. **Registered to this repository only** (a personal account has no runner groups; a repository-level runner cannot run other
   repositories' jobs). Custom label `ai-crm-ci`; `runs-on` asks for it explicitly.
4. **Fork pull requests do not run workflows** (Settings → Actions → General → "Fork pull request workflows in private repositories":
   leave unchecked). No `pull_request_target`.
5. **Who can run code on it:** anyone who can push a branch to this repository, including every coding agent, because a pull request
   runs the workflow file of its own branch. So the machine is treated as running untrusted code: dedicated, unprivileged `runner` user,
   no sudo, nothing of value on it, outbound-only firewall, automatic security updates.
6. **Docker group = root on that machine.** Accepted only because the machine is dedicated to CI.
7. **Actions allowed:** GitHub-owned only (`actions/checkout`, `actions/setup-node`, `actions/cache`), set in Settings → Actions →
   General. No third-party action in `ci.yml`.
8. **`GITHUB_TOKEN` read-only** (`permissions: contents: read`, already so).
9. **Isolated test databases:** every database suite runs against a throw-away PostgreSQL (a per-job container in CI, a scratch server
   locally) and, after M8, refuses any other.
10. **Logs:** the runner's `_diag` logs and job logs hold no secret (none is passed); job logs are visible to repository collaborators only.

## 9. Branch protection compatibility

- **Today there is none to preserve** (I-6, measured). GitHub refuses protected branches and rulesets for a private repository on this
  plan. Pull request checks still show on every pull request, and the owner merges by hand.
- **Check names do not change.** The proposal keeps each job's `name:` ("Typecheck, build & secret scan", "RLS + API integration tests",
  "API + Worker end-to-end tests", "Unit and browser tests"), so whatever enforcement is added later works with either runner.
- **Selection must skip jobs, never workflows.** A job skipped by `if:` reports "skipped", which GitHub counts as passing for a required
  check; a workflow skipped by `paths:` never reports, and a required check would wait forever. M4 is written that way.
- **To get enforcement while staying private** (needs approval, costs money): GitHub Pro for the account owner (protected branches and
  required checks on private repositories, and more included minutes), or move the repository to an organization on GitHub Team. Then
  protect `main` and `staging`: pull request required, the four checks required, no force push, no deletion.

## 10. Workflow modifications (applied 6 Dec 2026 unless marked otherwise)

Each is small, keeps every suite, and is reversible by reverting its commit.

**M1. Runner chosen by a repository variable** (every job of `ci.yml`):

```yaml
    runs-on: ${{ vars.CI_RUNS_ON && fromJSON(vars.CI_RUNS_ON) || 'ubuntu-latest' }}
```

The owner sets the variable `CI_RUNS_ON` to `["self-hosted","linux","x64","ai-crm-ci"]` once the runner is online. Unset: GitHub-hosted, as today.

**M2. A random host port for the database container**, so two jobs on one machine never collide:

```yaml
    services:
      postgres:
        ports: ['5432']                    # was '5432:5432': the runner picks a free host port
    steps:
      # the `job` context is not available in a job's `env`, so the port is passed on from the first step
      - run: echo "PGPORT=${{ job.services.postgres.ports['5432'] }}" >> "$GITHUB_ENV"
```

**M3. Set-up that is not repeated:** install `postgresql-client` only if `psql` is missing; install Chromium's system packages only where
the runner has sudo (GitHub's runners; the CI machine has them pre-installed and its runner has no sudo). **Changed while applying it:**
PostgREST is not cached. It is downloaded into the job's own `$RUNNER_TEMP` each time (a few seconds): a copy kept between jobs on a
persistent machine could be replaced by one branch's code and then used by every later job, and the old shared `/tmp/postgrest` would let
two jobs at once overwrite each other's copy. The Playwright browser is kept between jobs on the CI machine without any cache action
(it lives in the runner's home folder), and `actions/setup-node` already caches npm.

**M4. Database suite selected by path on pull requests only.** A first job, "Choose the suites", checks the pull request out as its merge
commit (depth 2), lists the files it changes (`git diff --no-renames --name-only HEAD^1 HEAD`, no third-party action) and asks
`scripts/ci/database-suite-needed.sh` whether the database suite is needed (paths in §6; anything under `supabase/` counts except
TypeScript / JavaScript tests and Markdown; if the files cannot be listed, it runs). The
`database` job runs when `github.event_name != 'pull_request'` **or** that answer is yes. Pushes to `staging` and `main` always run
everything. Saves about a quarter of database-suite runs on pull requests (I-4). `api`, `unit` and `build` keep running on every
pull request: nearly every code change reaches them.

**M5. A clean workspace on the self-hosted runner: not added.** `actions/checkout` cleans the work folder at the start of every job
(`clean: true`, which removes untracked and ignored files, `dist/` and `node_modules` included); the test runners delete their own temporary
folders on exit; PostgREST now lives in `$RUNNER_TEMP`, which the runner empties after each job; service containers are removed by the
runner. A clean-up step would repeat all of that.

**M6. Concurrency:** keep as is. Superseded pull request runs are cancelled; backup runs never are.

**M7. No change** to `db-backup.yml`, `db-backup-verify.yml`, `research-worker.yml` (they stay GitHub-hosted, §7.2).

**M8. A guard in the test runners:** `supabase/tests/test_db_guard.sh`, called first by `run.sh`, `run-api.sh`, `run-worker.sh`,
`staging_migrations.sh` and the 38 `e2e/run-*.sh` that create their own database. Refuses unless `PGHOST` is local (`localhost`,
`127.x`, `::1`, a socket directory, empty) or equals `ALLOW_TEST_DB_HOST`; refuses a non-loopback `PGHOSTADDR`, `PGSERVICE`, and a `TEST_DB`
that is not a plain name. Then refuses a server that looks real. **Changed while applying it:** the role `supabase_admin` alone is not
the sign, because `scripts/ops/restore-drill.sh` (and the scratch servers it ran on) create it without login; the signs are a Supabase
role that **can log in**, the CRM's tables in the `postgres` database, or the `_supabase` database. Tests:
`supabase/tests/test_db_guard_test.sh` (72 checks, in `test:db`), including that every one of those runners refuses a remote host. This is
the code side of "never run destructive tests against production".

**M9. Documents:** `AGENTS.md` §6 and `CLAUDE.md` describe the tiers (§6), the guard and the runner variable; `TESTING_GUIDE.md` §1.1
and §1.2 have the tiers, the path table and the guard.

## 11. Expected savings (estimates)

| Scenario | GitHub-hosted minutes a month | Notes |
| --- | --- | --- |
| Today's workflows, all four CI jobs on GitHub-hosted | 15,000 to 20,000 | projected from §3 |
| The same with M3 and M4 only | about 12,000 to 17,000 | selection saves ~25% of the database job on pull requests only |
| `ci.yml` on the self-hosted runner (M1) | **about 200 to 300** | backups, backup check and research stay hosted; within the free allowance |

Self-hosted cost: the machine (option B: a small VPS fee, to be quoted and approved; option C: none) and someone to keep it updated.
Not counted: GitHub's postponed self-hosted charge, if it is ever introduced (at $0.002 a minute, 15,000 minutes would be $30 a month).

## 12. Implementation plan

| Step | What | Who | Approval |
| --- | --- | --- | --- |
| 1 | M8 (test database guard) and M2, M3, M5 (harmless on GitHub-hosted runners too): one pull request into `staging` | agent | **done** (with steps 6 and 10, same pull request) |
| 2 | Choose option B or C; for B, get a quote | owner | **yes (spend)** |
| 3 | Prepare the machine (`docs/engineering/SELF_HOSTED_RUNNER.md` §2-§5) | owner, or an agent on that machine | yes (it is infrastructure) |
| 4 | Check repository settings: fork pull request workflows off; Actions limited to GitHub-owned; workflow permissions read-only | owner | - |
| 5 | Register the runner to this repository with label `ai-crm-ci` | owner | - |
| 6 | M1 (+ M4): pull request into `staging`. Behaviour unchanged until the variable is set | agent | **done** |
| 7 | Set `CI_RUNS_ON`; re-run the latest pull request's checks from its page (no empty commit); compare the results and times with a local run | owner | - |
| 8 | Watch a week: queue times, disk, failures that are about the machine and not the code | owner / agent | - |
| 9 | Optional: GitHub Pro (or Team) to protect `main` and `staging` with the four required checks | owner | **yes (spend)** |
| 10 | Update `AGENTS.md`, `CLAUDE.md`, `TESTING_GUIDE.md` with the approved tiers and runner | agent | **done** |
| 11 | Phase 2, optional: ephemeral runners | agent + owner | yes |

Until step 7, CI stays refused (the allowance is spent); the local suites in `AGENTS.md` §6 are the gate, as they have been since 5 December.

## 13. Rollback

| To undo | Do | Effect |
| --- | --- | --- |
| The runner (fastest) | Delete the repository variable `CI_RUNS_ON` | the next run is on GitHub-hosted runners again; no commit |
| A runner that misbehaves | Settings → Actions → Runners → the runner → Remove; on the machine `sudo ./svc.sh stop && ./config.sh remove` | queued jobs wait for another runner (or the variable is deleted) |
| M1 to M5 | revert the pull request | `ci.yml` as before |
| M8 | revert the pull request | the runners no longer refuse a remote server (not recommended) |
| The machine | wipe it; nothing on it is needed (no state, no secret) | none |

## 14. Pull requests that "disappear" when the repository's visibility changes

Asked: why pull requests may temporarily disappear when the repository is switched between public and private.

- **Measured:** all 419 pull request numbers (#1 to #419) answer through the API today, open and closed; no number is missing. Nothing
  was deleted. The event log shows the repository was made public on 30 Sep 2026; it is private now.
- **Likely cause (not verified, GitHub does not expose it):** the pull request list and search on github.com are served from GitHub's
  search index, which is rebuilt for the repository after a visibility change. Until it is rebuilt, lists and filters can show fewer or
  no pull requests, while each one still opens by its address (`/pull/<number>`). Forks are also re-arranged when visibility changes,
  which can change what a fork's pull request shows.
- **What to do:** do not change visibility (the repository stays private; owner's decision). If it was changed, wait, open pull requests
  by number to confirm they exist, and do not recreate or delete any.
- **Side effect that matters:** while public, everything in the history was public, including the two keys committed in September (I-9).

## 15. Decisions needed from the owner

1. ~~Approve step 1~~: approved 6 Dec 2026, done.
2. Runner location: B (separate server: approve a quote) or C (the Windows computer, WSL2) to start. **Open.**
3. ~~Approve M1 and M4~~: approved 6 Dec 2026, done.
4. Optional spend: GitHub Pro (or Team) for branch protection on the private repository.
5. Rotate the two keys committed in September (public from 30 Sep).
6. Backups (I-10): configure the backup workflow's secrets, or choose a server-side backup; and approve making an unconfigured backup run fail instead of pass.
