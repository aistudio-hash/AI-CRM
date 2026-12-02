# Handover: Business Associate dashboard and sales pipeline (2 Dec 2026)

Everything done so far on the Telecaller → Business Associate (BA) pipeline, what is left, and exactly what the owner has to do next.
The day-to-day resume file is `docs/BA_SALES_PIPELINE_PROGRESS.md`. The design is in `docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md`.

## 1. Where the work is

| | |
|---|---|
| Repository | https://github.com/shreya-amuwa/AI-CRM |
| Branch | `claude/ba-sales-pipeline` (pushed), up to date with `staging` as of 2 Dec 2026 |
| Target | `staging`. Never `main`, never production |
| Pull request | https://github.com/shreya-amuwa/AI-CRM/compare/staging...claude/ba-sales-pipeline (not opened yet) |
| Database migration | `supabase/migrations/20270327000100_ba_sales_pipeline.sql`, **not run on staging yet** |
| Test site | https://test.amuwacorporation.com/ (deploys itself when `staging` changes) |

Commits on the branch:

| Commit | What |
|---|---|
| `4d67d408` | Assigned Leads, more stages, Home metrics, "Mediocre" label |
| `6151d617` | Test results in the progress file |
| `b49eaf7b` | Merge of 17 new `staging` commits |
| `9eb390fe` | Migration renamed from `20270326000100` to `20270327000100` (staging had taken that number for Daily Report) |
| `0dd60991` | Migration number in a unit-test comment |
| `e2321b84` | Telecaller My Demos and the BA see the same demos; QA check script (local commit, pushed after the database suite finishes) |

## 2. Decisions taken with the owner

| Question | Answer |
|---|---|
| How work reaches staging | Push a `claude/*` branch, open a PR into `staging`; a person merges |
| Obscura | Not downloaded. Chromium + Playwright proof of concept only; Obscura evaluated on paper |
| Migrations on staging | The owner pastes them into the staging Supabase SQL editor |
| First slice | Pipeline + BA dashboard |
| Local database tests | PostgreSQL 16.16 binaries in `C:\Users\Admin\pgsql16`, throwaway cluster on port 54329 |

## 3. What was built

### Lead pipeline (database + API)
- One lead record for both sides: the Telecaller's `customers` row; the BA's `ba_contacts` row points to it (one per lead).
- Temperature shown as **Hot / Mediocre / Cold** everywhere. The stored value stays `WARM`, so old data, imports and reports keep working.
- New BA stages: Contacted, Demo proposed, Demo completed, Follow-up pending, Quotation sent, Negotiation, Conversion submitted, Lost
  (the six old stages keep their meaning).
- Stage guard: Demo scheduled needs a booked demo, Demo completed a completed demo, Quotation sent a final quotation, Conversion submitted
  the lead sent to Accounts; a converted client's stage is frozen.
- **Log contact** (call / WhatsApp / e-mail / meeting / other): sets "last contacted", writes history, moves a new lead to Contacted.
  Route `POST /ba/contacts/:id/contact-log`.
- Assigned Leads filters with counts: All, Hot, Mediocre, Cold, Newly assigned, Contact pending, Research pending / completed,
  Demo scheduled, Follow-up required, Converted.
- Reassignment: the Team Lead may now reassign within their own team (Department Head and Super Admin as before), with an optional reason
  (500 characters max) kept in history and in the audit log; the new BA is notified.

### BA dashboard (screens)
- Home: "Lead pipeline" cards (each opens Assigned Leads with the same filter) and a "Needs attention" list (demo soon, hot not contacted,
  overdue follow-up, awaiting quotation, not contacted, no research), at most 10, one per lead.
- "BA Tasks" renamed **Assigned Leads**: stat cards, 11 filter tabs, search, stage filter, table (13 columns) or Kanban view, row actions
  (Open, Log contact, Demo, Research, Quotation).
- Lead page: Log contact, last contacted, research date, Telecaller's follow-up date.

### Telecaller ↔ BA sync
- The BA already received everything the Telecaller entered: name, company, phone, e-mail, address, call summary, interested services,
  temperature, call status, hand-over note, Telecaller name and assignment date. Added: the Telecaller's follow-up date.
- **My Demos** (Telecaller) and the BA's demos are the same `ba_demos` row. My Demos used to show only demos the Telecaller booked; it now
  also shows the demos the BA scheduled for the Telecaller's handed-over leads, with temperature, status (Booked / Rescheduled / Completed /
  Cancelled), times moved, client no-show, follow-up date and the Meet link while it is upcoming.
- The Telecaller is notified (`BA_DEMO_UPDATED`) when someone else schedules, moves, completes or cancels a demo of their lead.
  The BA was already notified of a new lead (`BA_CONTACT_ASSIGNED`) and a booked demo (`BA_DEMO_BOOKED`).

### QA accounts (QA Telecaller and QA Business Associate)
- No code or hard-coded ids. The seed script (`scripts/seed-test-accounts.mjs`) puts both in the same team (QA Sandbox, Sales).
  A hand-over with no BA chosen goes to an active BA of the Telecaller's department, so QA Telecaller's leads go to QA Business Associate while
  it is the only BA in QA Sandbox. The Telecaller can also pick the BA by name when converting.
- `supabase/diagnostics/qa_telecaller_ba_check.sql` (read-only) shows the real ids, roles, Sales roles, departments and teams of both accounts,
  every BA a hand-over can reach, and each QA Telecaller lead with who has it now.
- Existing QA leads are not moved by script. A lead is handed over when QA Telecaller presses **Convert** on it (call status Interested);
  the check script lists the ones still waiting.

## 4. What the owner does next (in this order)

1. **Open the pull request** into `staging` from the link above. CI runs typecheck, build, the database suite, API and Worker tests on Linux.
2. **Run the migration on staging** (not production): open the *staging* Supabase project → SQL editor → paste the whole of
   `supabase/migrations/20270327000100_ba_sales_pipeline.sql` → Run. It is additive and safe to run twice; no data is deleted.
   Run it **before or together with the merge**: the new Assigned Leads page calls functions this migration creates and shows an error without it.
3. **Check it ran**: paste `supabase/diagnostics/qa_telecaller_ba_check.sql` → Run. The first line must say `OK`.
   The output also shows the two QA accounts and which BAs a hand-over can reach (it should list only QA Business Associate).
4. **Merge the PR** into `staging`. Cloudflare deploys https://test.amuwacorporation.com/ by itself.
5. **Smoke test with both accounts** (each person signs in themselves):
   QA Telecaller creates a Hot lead with call status Interested → Convert → QA Business Associate sees it under Assigned Leads (Hot) →
   repeat for Mediocre and Cold → Telecaller books a demo → BA sees it, reschedules it → Telecaller's My Demos shows Rescheduled and a
   notification → BA marks it completed → both sides show Completed after a refresh.

### Rollback considerations
- Everything is additive (one new column `ba_contacts.last_contacted_at`, a widened stage check, new/redefined functions, one index, one trigger).
- To switch off only the Telecaller notifications: `drop trigger if exists ba_demos_tell_telecaller on public.ba_demos;`
- A full rollback means re-running the earlier definitions of the redefined functions (from `20261119000100_business_associate.sql`,
  `20261127000100_sales_member_business_associate.sql`, `20270316000100_demo_pipeline_booking.sql`). Do **not** narrow the stage check back
  while any contact has one of the new stages; leave the column in place.

## 5. Tests

| Check | Result |
|---|---|
| `npm run typecheck` | passed |
| `tsc && vite build` | passed (`npm run build` itself fails on this PC only: `scripts/copy-ocr-assets.mjs` breaks on a path with spaces) |
| Unit: `telecaller_sheet` (33), `sales_dashboard_routing` (19) | passed |
| Database, before the demo sync (every migration + every SQL suite) | 13,440 checks passed, 0 failed. On Windows `run.sh` stops at `accounts_desk_test.sql` (its backtick `\set` runs `sed` through cmd.exe); that file was run with the check inlined (79 passed), then `notice_meeting_delivery` (47) and `daily_report_previous` (62) |
| `ba_sales_pipeline_test.sql` after the demo sync | 54 checks passed (filters, Log contact, stage guard, Home, reassignment, automatic hand-over, My Demos sync, notifications, another Telecaller cannot see it) |
| Full database suite after the demo sync | running at the time of writing; see the progress file |
| `staging_migrations.sh` | not run on Windows (psql argument order); CI runs it |
| API tests, Worker tests | not run locally (no PostgREST); CI runs them on the PR |
| Browser (Playwright) tests | not run: Playwright and PostgREST are not installed on this PC. The e2e scripts were updated for the new labels only |
| Visual check / screenshots | not done yet. The local preview stayed on the sign-in screen; the first real look is on the test site after step 4 |

Unrelated failures that were already there before this work: the credential scan flags `src/dashboard-preview/runtime/demoSupabase.ts:180`,
the `cloudflare_worker` cache test needs a prior build, and `ai_studio` "the seven report statuses".

## 6. Status of the original request

| Requirement | State |
|---|---|
| Single lead record, Hot / Mediocre / Cold, BA assignment, reassignment with reason | Done |
| BA Home metrics, needs attention, Assigned Leads (table + Kanban) | Done |
| Telecaller ↔ BA lead data and demo sync, notifications | Done (not yet seen in a browser) |
| Google Calendar event + Meet link, invitation e-mail | Already existed (`server/meetings/google.ts`; staging redirects all e-mail to the test inbox and sends no Google updates) |
| Quotations, conversion to Accounts | Already existed |
| Assignment queue / round-robin, Telecaller form fields, Telecaller progress view, Excel "Mediocre" | Pending (PR 2) |
| AI research: website, Instagram / social, competitors, comparison, sales recommendations | Partial: profile research with sources and an "uncertain match" flag exists (`server/ba/research.ts`); the rest is pending (PR 3) |
| Chromium + Playwright proof of concept, browser-provider abstraction, job queue | Pending (PR 4) |
| Lead workspace with tabs, post-demo outcome form | Partial / pending (PR 5) |

## 7. Open points and blockers

- The PR is not opened yet (`gh` is not installed; open it on github.com).
- The migration is not run on staging; nothing is on the test site until step 2 and step 4 are done.
- Browser tests and screenshots need either Playwright + PostgREST installed on this PC (downloads, needs approval) or the test site after merge.
- Decision for the owner: should a lead be handed over automatically when the Telecaller sets it to Interested? Today it is the Convert button;
  changing it affects every Telecaller, so it was not done.
- Known gaps: Lost contacts still count as open load when picking a BA; a completed demo still moves the contact to Scope pending, not
  Demo completed; the Kanban shows the newest 100 leads of a filter.
