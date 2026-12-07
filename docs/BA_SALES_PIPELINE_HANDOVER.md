# Handover: Business Associate dashboard (state on 7 Dec 2026)

Current state only. Older history is in git (`git log -- docs/BA_SALES_PIPELINE_HANDOVER.md`) and in `docs/BA_SALES_PIPELINE_PROGRESS.md`.
Update this file at the end of every work session: replace what changed, delete what is finished or no longer true.

## 1. Project in two lines
AMUWA AI CRM: the Business Associate (BA) dashboard. Telecallers qualify leads and hand them to a BA. The BA contacts the lead, researches the
business, runs the demo, sends a quotation and converts the client.

## 2. Rules for any agent working on this
- Work on a new `claude/*` branch from the latest `origin/staging`, then open a pull request into `staging`. Never push to `staging` or `main`, never touch production.
- Follow `AGENTS.md`: merge (not rebase) staging, keep both sides of a conflict, a new migration gets a timestamp later than every other, migrations are safe to run twice.
- The owner runs migrations by pasting them in the Supabase SQL editor of the **staging** project (AI-CRM-STAGING). Never reset or delete staging data.
- No secrets in commits, logs or chat. No paid services without the owner's OK.
- Declined and not to be reopened: CAPTCHA bypass, Obscura (unvetted binary), logged-in scraping. Google Maps reading stays off by default (Google's terms).
- Never claim a test passed unless it ran. Say what was not checked.

## 3. Systems
| System | Name / address | State on 7 Dec |
|---|---|---|
| Repository | https://github.com/aistudio-hash/AI-CRM (was `shreya-amuwa/AI-CRM`, the old address redirects) | `staging` at `0e21f814` (#479, #480 merged) |
| Test site | https://test.amuwacorporation.com, Cloudflare Worker `ai-crm-staging` | Builds from `staging` about 2 to 3 minutes after a merge (checked 7 Dec: includes #480) |
| Production Worker | Cloudflare `ai-crm` | Its PR build ("Workers Builds: ai-crm") fails in 0 s; log not read (needs Cloudflare access) |
| GitHub Actions CI | `.github/workflows/ci.yml` | **Not running**: every job since run #1302 fails with "recent account payments have failed or your spending limit needs to be increased" |
| Staging database | Supabase project AI-CRM-STAGING | All BA migrations below are applied |
| Research worker | `research-worker/` (Playwright + Chromium) | Runs only on a PC (`npm run worker`); the hosted GitHub workflow is not set up |
| QA accounts | `qa.telecaller@example.com`, `qa.business.associate@example.com` | Passwords are not in the repo; the owner signs in |

## 4. What the BA dashboard has now (all live on the test site)
Menu since the 6 Dec navigation redesign (`src/components/business-associate/baNav.ts`):
Home, Sales pipeline, **Demos**, **Business research**, Crocodial, My tasks; then Quotations, Project scope, Customers, Customer follow-ups, Field visits, Calendar; billing; Daily reports, Demo languages; help.

| Feature | Where in the menu | Code |
|---|---|---|
| Lead Pipeline: 11 filters with counts, search, table (one-line action buttons, rows ~60px, #480) or Kanban, Log contact, last contacted, 8 extra stages with a guard | Demos → **Board** | `TasksPage.tsx` |
| Telecaller → BA hand-over, demo requests and the 10 demo statuses (staging's sync feature, `docs/TELECALLER_BA_SYNC.md`) | Demos → To schedule / Scheduled / Done / **All handovers** | `AssignedLeadsPage.tsx`, Demo Management |
| Home metrics and "Needs attention" | Home | `HomePage.tsx` |
| Business research: client list, research report, competitors, sales pitch, editable PDF, live Google rating (off: no key) | **Business research** (back in the sidebar since #479) | `ResearchWorkspacePage.tsx`, `server/ba/*` |
| Project scope (kept) | Selling → Project scope | `ScopePage.tsx` |
| "Warm" shown as **Mediocre** (stored value stays `WARM`) | everywhere | |

Only Business Associates receive hand-overs and give demos (owner, 6 Dec; migration `20270411000200`).

## 5. BA migrations (do not run again)
`20270327000100_telecaller_ba_sync`, `20270324000100_head_leads_speed`, `20270403000100` to `0700` (sales pipeline, digital profile,
research jobs, retry, pitch, research status, no daily limit). All checked as applied on 7 Dec (the pages that need them answer with data).
`20270411000200_ba_handover_business_associates_only` is another session's: applied state not checked by this work (unverified).

## 6. Research worker
- Run on a PC: `cd research-worker && npm run worker` (reads `../.env.local`, staging only). `RESEARCH_REUSE=0` for a clean re-test.
- Providers: Tavily, then Exa (web search); Geoapify and OpenStreetMap (maps); Google Places off until `GOOGLE_PLACES_API_KEY` is set (needs Google billing). Claude is not used.
- Keys live only in `.env.local` (gitignored): `TAVILY_API_KEY`, `EXA_API_KEY`, `GEOAPIFY_API_KEY`.
- Network guard: every browser request goes through `research-worker/src/egress.mjs` (public addresses, ports 80/443 only).
- Details: `research-worker/README.md`, `docs/BA_RESEARCH_REUSE_COMPARISON.md`.

## 6a. Research quality (checked 7 Dec)
- A fresh run on QA client Zara's Fitness Studio took a UK account (@zarafitnessuk) as its Instagram: fixed on `claude/ba-research-instagram-city` (city must be named, else "possible profile, ask the client").
- Google search by Playwright is **not possible**: Google showed its unusual-traffic CAPTCHA to the first logged-out headless search. Getting past it is forbidden (no CAPTCHA bypass, no stealth).
- n8n "Client Growth Story Pages" gets richer data from paid Apify scrapers (Google Maps, Instagram past the login wall) and Claude with web search. The owner does not want to spend (7 Dec): no Apify, no paid LLM.
- Fresh worker runs on 7 Dec (PC, with the city fix): Sabka Dentist got website, booking, WhatsApp, Instagram @sabkadentist (214K followers, 2,318 posts), Google listing link; competitors failed (map servers). P.C. Chandra: website checklist + 6 competitors, no Instagram or Google found. Cake of The Day: no website, Instagram only a possible match, no competitors. Texttures: website address dead, nothing else. No report has ratings, review text, products, prices or a written summary.
- Not built yet: "research any business" (a BA cannot create a client; needs a table + migration). No Shejari or saree-shop client exists on staging.
- n8n security: "Client Growth Story Pages" has the render server token hard-coded in its "Lead & Settings" node and it appeared in a session log on 7 Dec: the owner should rotate it and move it to an n8n credential.

## 7. Open items, in order
| # | What | Who |
|---|---|---|
| 1 | Fix GitHub billing (`aistudio-hash` → Settings → Billing & plans), then re-run CI on the latest `staging` commit and on open PRs. Everything merged on 7 Dec (#411, #473 to #477, #479) went in without CI | Owner |
| 1a | **Merge freeze (owner, 7 Dec):** nothing is merged into `staging` until the owner lifts it. Branches may still be pushed. Waiting: `claude/ba-handover-dec7` (this file), `claude/ba-research-instagram-city` (Instagram found by search must name the client's city) | Owner |
| 2 | Read the Cloudflare `ai-crm` build log (Build ID `f038944d-7091-48cf-88c2-3a2d1487c4bf`) | Someone with Cloudflare access |
| 3 | Delete the first Tavily key in the Tavily dashboard (its first 6 characters were printed in a session log on 5 Dec) | Owner |
| 4 | Hosted research worker: repository secrets (`RESEARCH_SUPABASE_URL`, `RESEARCH_SUPABASE_SERVICE_ROLE_KEY`, `PRODUCTION_SUPABASE_HOST`, the three provider keys), the workflow file on `main`, and `RESEARCH_DISPATCH_TOKEN` + `RESEARCH_DISPATCH_REPO` on the staging site | Owner |
| 5 | Remove the 18 QA clients when testing ends: `node --env-file=.env.local scripts/staging/ba-qa-clients.mjs --remove` | Owner / agent with OK |
| 6 | Not yet tested end to end: QA Telecaller saves a lead → QA Business Associate gets it → demo booked and completed, both dashboards agree | Owner signs in, agent checks |

Deferred by the owner (7 Dec): Lead Pipeline table keeps only "Open" per row and moves the other four actions into a "⋯" menu (cuts ~400px of sideways scroll).

Possible follow-ups (each needs the owner's OK): Google Places on; save edited research documents in the CRM (migration); rename the
"Scope of Project Pending" stage; Telecaller city / category fields (`docs/BA_TELECALLER_INTEGRATION.md`); fix the 9 unit tests already failing on staging.

Other teams' unmerged branches (not ours): `claude/crocodial-leads-demos` (#371), `claude/fix-demo-performance-test` (#478).

## 8. Local testing on this PC (Windows)
- PostgreSQL 16: `C:\Users\Admin\pgsql16\bin`, port 54329, localhost only. Needs `PGTZ=Asia/Kolkata` and `PGCLIENTENCODING=UTF8`.
- Database tests: `PGHOST=localhost PGPORT=54329 PGUSER=postgres bash supabase/tests/run.sh` (`npm run test:db` does not start on Windows).
  `run.sh` stops at `accounts_desk_test.sql` on Windows (its `\set` runs `sed` via cmd.exe): run that file with the check inlined.
- Unit tests: `bash supabase/tests/run-unit.sh`, or one test with `npx esbuild supabase/tests/<t>.test.ts --bundle --platform=node --format=esm --packages=external --outfile=.unit_<t>.tmp.mjs --define:import.meta.env={}` then `node`.
- `npm run build` fails here (space in the folder path, `scripts/copy-ocr-assets.mjs`); use `npm run typecheck` and `npx vite build`.
- Local app: launch config `crm-dev` (Vite on 127.0.0.1:3000 with staging env). It needs its own sign-in.
- `gh` is not installed: the owner opens and merges pull requests on github.com.

## 9. Last checks run (7 Dec)
- Test site signed in as QA Business Associate: all pages in section 4 load with data (18 clients, all Mediocre, all researched 5 Dec); Business research in the sidebar opens the list; phone bar unchanged.
- #480 on the test site: all 18 Lead Pipeline rows 60px (were 231px), action buttons on one line, table 2,398px wide (scrolls sideways).
- #479 locally: typecheck passed; 12 menu unit suites passed (`ba_nav` 34 checks). Not run: build, database, API and browser tests (CI blocked by billing).

## 10. First things for a new session
1. `git fetch origin` and read this file, `AGENTS.md` and `docs/BUSINESS_ASSOCIATE.md`.
2. Ask the owner whether GitHub billing (item 1) is fixed before trusting any green or red check.
3. Confirm the next task with the owner before changing code; start it on a fresh branch from `origin/staging`.
