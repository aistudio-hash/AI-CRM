# Handover: Business Associate sales pipeline and research (state on 9 Dec 2026)

Current state only. Older history is in git (`git log -- docs/BA_SALES_PIPELINE_HANDOVER.md`). How the research engine works:
`docs/BA_RESEARCH_N8N.md`. Telecaller side: `docs/TELECALLER_BA_SYNC.md`, `docs/BA_TELECALLER_INTEGRATION.md`, and the short briefing
`docs/BA_UPDATE_FOR_TELECALLER_TEAM.md`.

## 1. Where everything is
- **Repository:** `aistudio-hash/AI-CRM` (the old remote `shreya-amuwa/AI-CRM` redirects there). `gh` is not installed on this PC.
- **All BA work is in `staging`** (last: PR #512, merged 9 Dec). Merged branches, do not reuse them: `claude/ba-sales-pipeline`,
  `claude/ba-free-research-providers`, `claude/ba-research-mobile-cards` (PR #502), `claude/ba-video-form-dropdowns`, `claude/ba-mobile-simple` (PR #512).
- **Not merged:** `claude/ba-handover-dec8` (this file and `docs/BA_UPDATE_FOR_TELECALLER_TEAM.md`, docs only).
- **Not on `main` (live CRM) yet.** The owner releases `staging` to `main` after testing.
- **Test site:** https://test.amuwacorporation.com/ deploys from `staging` automatically (checked 8 Dec: the new video form was served
  within minutes of the push).
- **Merging into `staging`:** the owner merges the PRs (#502 on 8 Dec, #512 on 9 Dec) and once asked for a direct push (`00a886db`, 8 Dec).
  An agent never merges or pushes to `staging` unless the owner says so for that change.

## 2. What the BA side has (all on the test site)
| Feature | Where |
|---|---|
| Lead Pipeline (`/tasks`, Appointo › Board): 11 filters, table or Kanban (cards on a phone), 8 extra stages with a guard, Log contact, Team Lead reassignment with reason | `TasksPage.tsx`, migration `20270403000100` |
| **No Scope of Project for BAs** (owner, 9 Dec): gone from the menu, Home and the client page; old Scope links open Business research. The stage `SCOPE_PENDING` is shown as **Proposal Pending** (label only). A Sales Executive who held a hand-over keeps a Project scope tab | `baNav.ts`, `shared/contracts.ts` `BA_STAGE_LABELS` |
| **Phone layout:** Home shows Today, 4 numbers (Hot, Uncontacted, Follow-ups due, Research pending), Needs attention, Upcoming demos, Quick actions; the other number grids and side widgets show from tablet width. All handovers is one card per lead with the same Actions menu | `HomePage.tsx`, `AssignedLeadsPage.tsx` |
| "Warm" shown as **Mediocre** on BA, Telecaller and Sales Head screens (stored value stays `WARM`) | `QUALIFICATION_LABEL` |
| Business Research: searchable client list, one click opens the report; Back / Research another client | `ResearchWorkspacePage.tsx` |
| Research engine: n8n workflow, **at most ₹5 a report** (at most 4 paid web searches, Haiku 5.5 writer, budget reserved before each paid step, cost recorded per report); competitors only from cited pages | `n8n/ba-research/`, `docs/BA_RESEARCH_N8N.md` |
| **Always pitch AIQR:** every report adds "Also pitch" (AIQR first, then other catalogue products, up to 5 with the evidence-based ones), each with a talking point, a question and a demo | `server/ba/researchRecommend.ts` `ALSO_PITCH` |
| Sales pitch (editable, saved), Edit & download PDF | `src/lib/baPitch.ts`, `src/lib/baResearchDoc.ts` |
| **Personalized Business Journey Video** prompt: 8 scenes from the report, Hinglish by default, dropdowns only (language, length, style, narrator, setting worded for the trade and city) plus "Anything to add"; branding always minimal; names the business in every scene. Save (retry-safe), Previous prompts, Open, Delete with confirmation, Copy. No paid call | `src/lib/baVideoPrompt.ts` |

## 3. Systems
- **n8n workflow `MZFBkFUUx36PTbSy`** (research): unpublished, **manual runs only**. Never execute, publish or activate it without the owner.
  Rollback: n8n version history. Each paid test needs the owner's approval first.
- **Node research worker (`research-worker/`)**: kept **inactive** (owner's decision). Its keys stay in the gitignored `.env.local`.
- **Supabase:** test project `efjjomtcfwffswgbuobe` (used by the test site); production `sawufdziibpsmpxyerqe`. No SQL on either from an
  agent; the owner runs migrations by hand.

## 4. Migrations
- **To run on production when `staging` is released to `main`** (Supabase SQL editor, in order, both safe to run twice):
  1. `supabase/migrations/20270420000100_ba_video_prompts.sql`
  2. `supabase/migrations/20270420000200_ba_video_prompt_retry_delete.sql`
  Every other BA migration is already on `main`. Before these run, the video card still generates and copies; Save and Delete need them.
- **Test database:** both already run (under their earlier names `20270418000200` / `…0300`; the content is the same).

## 5. Last checks
- **9 Dec, local app at phone width (375 px), QA Business Associate:** Home, Lead Pipeline (18 cards), All handovers (10 cards, Actions
  menu fully on screen), Business Research list and report, Appointo tabs, Leads and Quotations: no page scrolls sideways; no Scope left
  but an old history line. Stage list shows Proposal Pending. Typecheck, build, `ba_nav` (46) and `role_nav` (34) passed. The BA browser test
  (`e2e/business-associate.e2e.mjs`, not run by CI and already behind the menu) had its Scope steps replaced; it was not run.
- **8 Dec:** on the test site, signed in as QA Business Associate, client "The White Door": the new form (5 dropdowns + "Anything to add", no branding
  field), Generate (8 scenes, the name 17 times, `@thewhitedoorindia`), Save ("Saving…" then "Saved in the CRM as a new version",
  count 1 → 2), Previous prompts (newest first, both versions open; the old-format one opens with defaults), Delete (confirmation, "Deleted.",
  count 2 → 1). The test version was deleted; the 3:21 pm prompt remains.
- Local: typecheck and build pass; unit suites video prompt 54, pitch 28, research view 43, recommend 20.
- **Not run on this PC** (no PostgreSQL): `test:db` (incl. `ba_video_prompt_test.sql`, which covers "another BA cannot delete"), `test:api`,
  the full `test:unit`. The direct push `00a886db` skipped CI; the next push to `staging` runs it all.
- Paid test 5586 (The White Door, 8 Dec): 3 searches, ₹3.27 estimated, 34.8 s.

## 6. Open items
1. The map-match fix (`baMapMatch`, map places tied to a cited business only on distinctive-name match) is verified offline only, not on a
   paid run. More paid runs only with the owner's approval.
2. CRM contacts need an address for "competitors near the client"; competitor ratings and followers rarely come back cited.
3. Telecaller lead fields for research (city, business category, website / Instagram, requirements at conversion): proposals P2 to P4 in
   `docs/BA_TELECALLER_INTEGRATION.md`, not agreed or built.
4. Deferred: Lead Pipeline "⋯" actions menu (only "Open" per row today).
4a. PR #512 (no Scope, phone layout) was checked in the local app only: look at it once on the test site from a real phone.
5. Nine unit tests already fail on `staging` and are not BA code (list in `PRE_EXISTING_UNIT_FAILURES_staging.md`, next to the repo folder).
6. Security: the first Tavily key had its first 6 characters printed in a session log on 5 Dec. Delete that key in the Tavily dashboard if it
   still exists.
7. Remove the 18 QA clients when testing is over: `node --env-file=.env.local scripts/staging/ba-qa-clients.mjs --remove`.

## 7. Working on this PC
- Local CRM: `crm-dev` in `.claude/launch.json`, http://127.0.0.1:3000, staging env vars.
- Local PostgreSQL 16: `C:\Users\Admin\pgsql16\bin`. Run test scripts with bash (`bash supabase/tests/run-unit.sh`); `npm run test:db` does
  not start on Windows.
- QA accounts: QA Telecaller and QA Business Associate (team QA Sandbox, Sales), linked through Demo setup → Telecaller → Business Associate.
