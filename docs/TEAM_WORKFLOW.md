# Team workflow: staging first, then main

How every change reaches the live CRM. It applies to everyone, and to every Claude session (they read `CLAUDE.md` → `AGENTS.md`).

| Branch | Website | Database | Who changes it |
| --- | --- | --- | --- |
| `staging` | test.amuwacorporation.com | the test Supabase project (made-up data) | pull requests from feature branches |
| `main` | crm.amuwacorporation.com (live) | the live Supabase project | **only** the `staging` → `main` release pull request |

## 1. Making a change

1. **Start from `staging`.** In a Claude session, describe the task. The session creates its own branch from `staging` (`claude/<task>`).
2. **Open the pull request into `staging`**, never into `main`. The automatic checks (CI) run on it.
3. **Review and merge into `staging`** once the checks are green. Merging deploys the test site within a few minutes.
4. **If the PR has a database change** (a file in `supabase/migrations/`), run that file in the **test** project's SQL editor right after
   merging. Never run it on the live project at this stage.
5. **Test it on test.amuwacorporation.com** with the test logins (`docs/TESTING_ENVIRONMENT.md` §5). Report problems on the test site's
   Bugs page. A fix is a new pull request into `staging`.

## 2. Releasing to the live CRM

When the changes on `staging` have passed testing:

1. **Ask a Claude session for a release.** It opens one pull request from `staging` into `main`. The PR lists:
   - every database change it brings, in order;
   - what was tested on the test site.
2. **Take a backup:** Actions → Database backup → Run (`docs/DEPLOYMENT_AND_ROLLBACK.md`).
3. **Run the listed database changes** on the **live** project's SQL editor, in order.
4. **Merge the release PR.** The live site deploys within a few minutes.
5. **Do the smoke test** in `docs/TESTING_CHECKLIST.md` §2.

## 3. Emergencies

An urgent fix still goes through `staging`, just faster:

1. Open the pull request into `staging`.
2. Merge it, and check that one thing on the test site.
3. Open the release PR straight away.

There is no shortcut to `main`. If something is badly broken on the live site, roll back the deployment instead
(`docs/DEPLOYMENT_AND_ROLLBACK.md` §3).

## 4. What enforces this

| Rule | Enforced today | How |
| --- | --- | --- |
| A pull request into `main` comes from `staging` | ⚠️ Warns | The CI check **Only staging into main** fails (red ❌), but GitHub still lets someone merge |
| Claude sessions work from and into `staging` | ✅ | `CLAUDE.md` / `AGENTS.md` |
| No direct pushes, force-pushes or deletions of `main` / `staging`, and no merge while a check is red | ❌ Not yet | Needs GitHub branch rules, below |

**GitHub branch rules need GitHub Pro** (the owner's personal plan) because the repository is private. On the free plan, GitHub answers
"Upgrade to GitHub Pro or make this repository public". After upgrading, a Claude session can apply the rules, or set them by hand:

Settings → Rules → Rulesets → New ruleset → New branch ruleset:

**Ruleset 1: `main`**
- Name: `main`.
- Enforcement status: **Active**.
- Bypass list: **empty**. Leaving it empty means the rules apply to admins too.
- Target branches → Add target → Include by pattern: `main`.
- Turn on:
  - **Restrict deletions**;
  - **Block force pushes**;
  - **Require a pull request before merging**, with required approvals set to 0, because everyone shares one account today;
  - **Require status checks to pass**, with these checks added:
    - `Only staging into main`
    - `Typecheck, build & secret scan`
    - `RLS + API integration tests`

**Ruleset 2: `staging`**
- The same settings, targeting `staging`.
- Leave out the `Only staging into main` check.

Do **not** add the Cloudflare "Workers Builds" checks as required: they report the Workers' own build status. A second person's approval
can be required once each person has their own GitHub account.
