# Staging First, Then Main Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a pull request into `main` fails CI unless it comes from this repository's `staging` branch; every Claude session works into `staging`; the team has a one-page guide.

**Architecture:** a pure function decides whether a PR may target `main`; a tiny CLI wraps it for a new CI job. `AGENTS.md` carries the rule and a new `CLAUDE.md` imports it (Claude Code reads `CLAUDE.md`, not `AGENTS.md`). `docs/TEAM_WORKFLOW.md` explains the flow and the GitHub settings to switch on after the Pro upgrade.

**Tech Stack:** Node ESM script, GitHub Actions, esbuild-bundled unit tests (`supabase/tests/run-unit.sh`).

**Spec:** `docs/superpowers/specs/2026-12-02-staging-then-main-design.md`

## Global Constraints
- Allowed into `main`: head branch exactly `staging` AND head repository equal to this repository. Everything else into `main` is refused.
- Pull requests into any other branch are never refused by this check.
- Refusal message: `Pull requests into main must come from the staging branch (this one comes from <head>). Open it into staging instead; main is updated by one staging -> main release PR after testing on test.amuwacorporation.com.`
- CI job name: `Only staging into main`.

## Review Focus
- A PR from a branch named `staging` in a fork (head repo differs) must be refused. Tested in Task 1.
- A PR from `staging-fix` or `Staging` (near-miss names) must be refused. Tested in Task 1.
- A push to `main` (no pull request) must not run or fail the job. Covered by the job's `if:` in Task 1, checked by reading the workflow.
- A PR into `staging` from any branch passes. Tested in Task 1.

---

### Task 1: The check and its CI job

**Files:**
- Create: `scripts/ci/staging-only.mjs` — exports `mainPrRefusal({ base, head, headRepo, repo }): string | null`; when run directly, reads `BASE_REF`, `HEAD_REF`, `HEAD_REPO`, `REPO` from the environment, prints the message and exits 1 when refused, prints `ok` otherwise.
- Modify: `.github/workflows/ci.yml` — job `staging-only` named `Only staging into main`, `if: github.event_name == 'pull_request'`, runs the script with `BASE_REF: ${{ github.base_ref }}`, `HEAD_REF: ${{ github.head_ref }}`, `HEAD_REPO: ${{ github.event.pull_request.head.repo.full_name }}`, `REPO: ${{ github.repository }}`. No checkout of dependencies needed beyond `actions/checkout`.
- Test: `supabase/tests/staging_only.test.ts` (add to `run-unit.sh`).

- [ ] Step 1: test — `mainPrRefusal({base:'main', head:'staging', headRepo:'o/r', repo:'o/r'}) === null`; head `claude/x` → message containing `must come from the staging branch` and `claude/x`; head `staging` with headRepo `fork/r` → refused; heads `staging-fix`, `Staging` → refused; base `staging` with head `claude/x` → null.
- [ ] Step 2: run `ut.sh staging_only` → fails (module missing).
- [ ] Step 3: implement the script and the job.
- [ ] Step 4: run → all pass; `node scripts/ci/staging-only.mjs` with refused env → exit 1; with allowed env → exit 0; parse ci.yml with `node -e` (js-yaml if present, else `npx yaml`) → valid.
- [ ] Step 5: commit.

### Task 2: Claude sessions follow it

**Files:** Modify `AGENTS.md` (sections 1, 2, 3 and the done-checklist: start from `staging`, merge `origin/staging`, PR into `staging`, migrations compared against `staging`, release PR only when the owner asks). Create `CLAUDE.md` containing `@AGENTS.md` plus one line saying so.

- [ ] Step 1: `grep -n "origin/main\|into \`main\`" AGENTS.md` lists the lines to change (baseline).
- [ ] Step 2: edit; `grep -n "checkout -b .* origin/staging" AGENTS.md` finds the new start command; no line tells an agent to open a PR into `main` except the release rule.
- [ ] Step 3: commit.

### Task 3: Team guide

**Files:** Create `docs/TEAM_WORKFLOW.md` (flow, release, database changes, emergencies, what is enforced now vs after GitHub Pro with the exact Settings → Rules clicks). Modify `docs/TESTING_ENVIRONMENT.md` §1 to link it.

- [ ] Step 1: write; `npm run docs:check` OK.
- [ ] Step 2: commit; push; PR into `staging`.
