# Development workflow: how a change is made here

The method behind `AGENTS.md` §8, in the order it is done. Scale it to the task: a one-line fix needs a minute of steps 1 to 3 and a
sentence of plan; a workflow change needs all of it written down.

## 1. The ten steps

### 1. Understand the requirement

Restate it as a short list of requirements and acceptance checks before opening a file. Name, specifically for this CRM:

- which **roles** are affected ([BUSINESS_RULES.md](BUSINESS_RULES.md) §1), and for a Department Head which **side** (Sales, Support, none);
- which **departments** and **divisions**;
- which existing workflow it touches, and what must stay exactly as it is.

Ask only when an ambiguity changes correctness, security or business behaviour: money, permissions, deleting data, who sees what,
anything sent to a customer. Otherwise take the safest reasonable reading and say so in the pull request.

### 2. Investigate what exists

Trace the feature end to end before deciding where to change it: the screen (`src/components/<area>/`), its call
(`src/lib/api/endpoints.ts`), the route (`server/routes.ts`), controller, service, repository, and the database function. For the
function, `grep -n "function public.<name>" supabase/migrations/*.sql` and read the **last** file listed: earlier definitions are
history. Then its tests (`ls supabase/tests | grep <word>`) and its `docs/*.md`.

Two things that mislead here:

- The first file that contains the keyword is often an older layer. `src/components/departments/*` and `src/context/LeadStoreContext.tsx`
  are the legacy panels; the current pipeline is `src/components/team-member/pipeline/` and `server/services/PipelineService.ts`.
- A feature document can describe an earlier version. The latest migration is the truth.

Check that the work is not already done or under way: `git fetch origin` then `git branch -r | grep -i <word>`, the open pull
requests, and `docs/architecture/IMPLEMENTATION_PROGRESS.md`.

### 3. Find the root cause (for a bug)

Reproduce it first, then locate the layer: screen state, the request, validation, the service, the database function, row-level
security, a cache, an outside service, configuration, timing. Do not patch the symptom in the layer where it is visible. Typical here:

| Symptom | Usual cause |
| --- | --- |
| "Record not found" for something that exists | row-level security hides rows as missing: the caller is outside the scope. Check the scope helper, not the screen |
| "canceling statement due to statement timeout" | a function doing per-row work (see [DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5), not "the database is slow" |
| "The CRM is busy right now" on many screens at once | one slow request holding the database connections ([ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) L-01) |
| A function "does not exist" on one environment | its migration was not run there (migrations are run by hand) |
| A list shows old results after fast typing | an older answer arriving after a newer one ([CODE_PATTERNS.md](CODE_PATTERNS.md) §1.4) |
| Works for the Super Admin, wrong for a Department Head | the active department or side (`X-Active-Department`), or a per-department scope |

### 4. Weigh the alternatives (for anything significant)

Compare two or three real options on correctness, round trips to the database, security, regression risk and how much code they add.
Take the simplest one that fully meets the requirement, and write the trade-off down (pull request; an ADR if it sets a pattern,
§7). The questions of §2 are the checklist.

### 5. Plan

`AGENTS.md` §8.2 lists what the plan covers (what changes, data, permissions, API, edge cases, impact, tests, rollout). Add the
rollback. Split large work into pull requests that each work alone, database and API first.

### 6. Implement

Follow [CODE_PATTERNS.md](CODE_PATTERNS.md) and [DATABASE_GUIDE.md](DATABASE_GUIDE.md). Reuse before writing. Change only what the
task needs: unrelated clean-ups cause merge conflicts for every other branch (`AGENTS.md` §4).

### 7. Test

[TESTING_GUIDE.md](TESTING_GUIDE.md). A passing build proves nothing about behaviour. Test the workflow the user performs, as the
roles that may and may **not** do it.

### 8. Review your own diff

`git diff origin/staging...HEAD` from top to bottom, as a reviewer who did not write it (§5).

### 9. Document

The feature's `docs/*.md`; and if something reusable was learned, the knowledge base (§9).

### 10. Report

What changed and why; files; migrations to run; each check run **with its real result**; what was not tested; remaining risks; what
the owner must do before or after release. Never write that something works unless it was seen working. A check that could not be
run is reported as not run, with the reason.

## 2. The questions to ask of any solution

1. What is the business requirement, in one sentence?
2. What does the code already do for it? What can be reused?
3. What is the root cause, or the real limitation?
4. Which constraints apply: the database is the security boundary; every database call is a network round trip; migrations are run by hand and may lag the code; the database server is small and shared?
5. Which option adds the least?
6. What else reads or writes the same data? (`grep` the table and the function names.)
7. Database cost: rows read per call, per-row function calls, new writes, new indexes?
8. API cost: how many round trips per request, how many requests per screen?
9. Who may do this, and where is that enforced? What does somebody outside the scope get?
10. Two people at once, a double click, a retry: what happens?
11. The outside service is down or slow: what happens to this request and to unrelated screens?
12. How is it tested, including the refusals?
13. How is it undone, and does the code work before the migration is run?

## 3. Reasoning that is specific to this system

- **Prefer one database function over several calls.** A workflow step that reads, checks and writes belongs in one `security definer`
  function: it is one round trip, one transaction and one place for the permission check.
- **Prefer set-based SQL over per-row functions.** A helper called once per row is the cause of every large slowdown found here.
- **Prefer exactness over speed for business numbers.** Totals, money and counts stay exact unless the screen says otherwise.
- **Prefer no cache over a clever cache.** Permissions and account status are never cached; lists are not kept after the request.
- **Prefer the boring option for infrastructure.** No new service (Redis, queues, a second database) without a measured problem it solves.
- **Backward compatible by default.** The code is deployed automatically; the migration is run by a person, later. Both orders must work.

## 4. Git

Canonical rules: `AGENTS.md` §1 to §4 and §7. In short: verify the remote (`git remote -v` shows `aistudio-hash/AI-CRM`) and the
branch; look at uncommitted changes before touching anything; branch from the latest `staging`; one task, one branch, one pull request
into `staging`; `git merge origin/staging` before pushing (a merge, not a rebase); never push to `main` or `staging`, never force-push
a branch somebody else created; a merged branch is not reused. If the pull request of the branch was merged while more work was
being added, start again from `staging` and open a new pull request for the rest.

## 5. Self-review before calling it done

- Did I solve the actual problem, or the symptom?
- Is any existing behaviour different that the task did not ask to change?
- Is there a simpler way? Did I add an abstraction that has one user?
- Did I duplicate something that exists (a helper, a schema, a permission function)?
- Can anybody read or change a record they should not: by calling the API directly, by passing another id, another department, the other side?
- Can a retry or a double click write twice?
- How many database round trips did I add? Is any function now called once per row?
- What happens when the outside service fails?
- Which roles did I actually test, including one that must be refused?
- Did I use the screen the way the user does, or only run the function?
- Does the code work before its migration is run, and the migration before the code?
- Is anything in the diff unrelated to the task? Any debugging left in?

For a risky change (permissions, money, a rewrite of a hot function) get an independent check: a second reviewer or review agent
that is given the code, not your conclusion.

## 6. Definition of Done

A change is done when every applicable line is true. A line that cannot be verified is written in the pull request as **pending** or
**blocked**, with the reason; it is never silently counted as done.

- [ ] The requirement and its acceptance checks are met.
- [ ] Permissions are enforced in the database and proved by a test that a person outside the scope is refused.
- [ ] Inputs are validated by the shared Zod schema and again in the database function.
- [ ] Loading, empty, error and not-allowed states exist on every new screen; it works at phone width.
- [ ] A retry or double submit does not duplicate anything.
- [ ] Tests were added for the new behaviour, positive and negative; the existing tests of the area pass unchanged, or were changed for a stated reason.
- [ ] `npm run typecheck` and `npm run build` pass.
- [ ] `npm run test:db`, `npm run test:api` and `npm run test:worker` pass (or the ones that apply; say which were run).
- [ ] `npm run test:unit` shows no failure that the change caused ([TESTING_GUIDE.md](TESTING_GUIDE.md) §6 lists the ones that exist already).
- [ ] The effect on round trips, rows read and bundle size was considered; anything performance-sensitive was measured before and after.
- [ ] No new dependency, or a stated reason. `package-lock.json` unchanged unless a dependency changed on purpose.
- [ ] No secret, key or real customer data in code, tests, logs or documents.
- [ ] Migrations are safe to run twice, later in number than every migration on `staging` and `main`, and listed in the pull request with their rollback.
- [ ] The code works before the migration is run.
- [ ] The branch contains the latest `staging` with no conflicts; nothing unrelated is in the diff.
- [ ] The feature's document is updated; anything reusable is in the knowledge base.
- [ ] The pull request says what the owner must do (migrations, settings) and what was **not** tested.

There is no lint step: the repository has no linter configured. Type checking and the convention guard tests
([TESTING_GUIDE.md](TESTING_GUIDE.md) §5) take its place.

## 7. Decisions worth recording

Write an ADR in `docs/architecture/decisions/` when a choice sets a pattern others will follow, rejects an obvious alternative, or
would be expensive to rediscover. The template and the index are in that folder's `README.md`. An ADR records the context and the
evidence, so that it can be revisited when the evidence changes; it is not a prohibition.

## 8. Hand-over: stopping in the middle

Work is often interrupted (a usage limit, a model switch, the end of a session). Before stopping, and at each meaningful checkpoint,
update the **"Current state"** section at the top of `docs/architecture/IMPLEMENTATION_PROGRESS.md`:

- the task and the branch; the pull request, if open;
- what is finished and committed; what is half done and in which files;
- decisions taken and why;
- tests run and their real results; measurements;
- what is blocked and on whom; approvals needed;
- **the exact next step**, concrete enough that somebody else can do it without asking.

Commit and push work in progress to the task's own branch (the container a cloud session runs in is discarded). Never leave a
migration half written without saying so, and never leave a production operation in an unknown state: if one was started, the note says
what was run and what was not.

To continue somebody's work: read that section, `git log --oneline origin/staging..origin/<branch>`, and the pull request's description
before reading code.

## 9. What to write back into the knowledge base

After a significant change, ask whether it revealed something the next person would otherwise have to rediscover:

| Found | Write it in |
| --- | --- |
| a mistake, a trap, a surprising cause | [ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) |
| a reusable pattern, with the file that shows it | [CODE_PATTERNS.md](CODE_PATTERNS.md) or [DATABASE_GUIDE.md](DATABASE_GUIDE.md) |
| a measurement, a new bottleneck, something tried that did not help | [PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md) |
| a security rule or a new kind of negative test | [SECURITY_GUIDE.md](SECURITY_GUIDE.md) |
| a business rule, a role, a workflow dependency | [BUSINESS_RULES.md](BUSINESS_RULES.md) and the feature's `docs/*.md` |
| a limit of an outside API or of the server | [CROCODIAL_GUIDE.md](CROCODIAL_GUIDE.md) / [INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md) |
| an open problem | the issue register in `docs/architecture/ARCHITECTURE_AUDIT.md` §5 |
| a decision | an ADR (§7) |

Say what kind of statement it is: verified, a decision, a proposal, a known limit, an open question. Do not record trivial changes, and
do not record a fix as validated unless it was tested. Earlier entries are evidence, not law: if one is wrong or out of date, correct it.
