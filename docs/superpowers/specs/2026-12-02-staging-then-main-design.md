# Staging first, then main — short design (approved 2026-12-02)

**Why:** the team (7–8 people, all working through Claude sessions on the owner's account) must test every change on the test site
(test.amuwacorporation.com, branch `staging`) before it reaches the live CRM (`main`). Today PRs go to either branch.

**Goals:** a PR into `main` is refused unless it comes from `staging`; nobody pushes to `main` or `staging` directly; every Claude session
follows this by default; a short guide the owner can hand to the team.

**Non-goals (decided later by the owner):** separate GitHub / Claude accounts per person, a project-management tool, per-person reports.

**Approaches:** one sensible way — a CI check + GitHub branch rules + the rule in AGENTS.md. Hooks on people's machines do not apply (all work
happens in Claude sessions); an auto-revert bot on `main` would fight emergency fixes and hide mistakes instead of preventing them.

**Design:**
1. CI job `staging-only-into-main` in `.github/workflows/ci.yml`: on a pull request whose base is `main`, it fails unless the head is the
   `staging` branch of this repository.
2. GitHub rules (rulesets, no bypass): `main` and `staging` change only through pull requests whose required checks pass; no force-push or
   deletion. **Constraint found:** the repository is private on GitHub Free, where rulesets and branch protection are unavailable (HTTP 403
   "Upgrade to GitHub Pro"). Until the owner upgrades, (1) shows a red check but cannot block a merge. The guide lists the exact settings to
   apply after the upgrade. A second-person approval cannot be required while everyone uses one account.
3. `AGENTS.md` (read by every Claude session): branch from `staging`, open PRs into `staging`, never into `main`; a release is one
   `staging` → `main` PR, opened only when the owner asks; database changes run on the test database first.
4. `docs/TEAM_WORKFLOW.md`: the flow, release steps, emergencies (still through `staging`), and the branch rules to switch on.

**Left to the builder:** wording; where in AGENTS.md the rule sits (near the top).
