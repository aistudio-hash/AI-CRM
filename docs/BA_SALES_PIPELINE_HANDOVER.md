# Handover: Business Associate sales pipeline (2 Dec 2026)

Everything done on this branch, how it fits with what is already on `staging`, what is left, and exactly what the owner does next.
The day-to-day resume file is `docs/BA_SALES_PIPELINE_PROGRESS.md`. The design is in `docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md`.

## 1. Where the work is

| | |
|---|---|
| Repository | https://github.com/shreya-amuwa/AI-CRM |
| Branch | `claude/ba-sales-pipeline`, up to date with `staging` (including the Telecaller / BA sync merged on 2 Dec 2026) |
| Target | `staging`. Never `main`, never production |
| Pull request | https://github.com/shreya-amuwa/AI-CRM/compare/staging...claude/ba-sales-pipeline (not opened yet) |
| Database migration | `supabase/migrations/20270328000100_ba_sales_pipeline.sql`, **not run on staging yet** |
| Test site | https://test.amuwacorporation.com/ (deploys itself when `staging` changes) |

## 2. How this branch fits with staging

On 2 Dec 2026 another session merged the **Telecaller ⇄ Business Associate sync** into `staging` (`docs/TELECALLER_BA_SYNC.md`,
migration `20270327000100_telecaller_ba_sync.sql`). That feature owns:
- the Telecaller → BA **link** (Super Admin / Department Head, *Demo setup*) and the automatic hand-over when a linked Telecaller saves a lead;
- *Demo required*, the ten-value demo status, the BA pages **Assigned Leads** and **Demo Management**, My Demos, notifications both ways, live updates.

This branch built a smaller demo sync the same day. It was **reverted** so nothing is done twice. What this branch adds on top:

| Added by this branch | Where |
|---|---|
| 8 more sales stages (Contacted, Demo proposed, Demo completed, Follow-up pending, Quotation sent, Negotiation, Conversion submitted, Lost) and a guard against impossible changes (e.g. Demo scheduled needs a booked demo; a converted client is frozen) | database |
| **Log contact** (call / WhatsApp / e-mail / meeting / other) and "last contacted" | `POST /ba/contacts/:id/contact-log`, lead page and table |
| **Lead Pipeline** page (was "BA Tasks", same address `/tasks`): 11 filters with counts, search, stage filter, table (13 columns) or Kanban | `TasksPage.tsx` |
| Home: "Lead pipeline" cards (each opens Lead Pipeline filtered) and "Needs attention" (demo soon, hot not contacted, overdue follow-up, awaiting quotation, not contacted, no research; max 10) | `HomePage.tsx` |
| Team Lead may reassign within their team; every reassignment may carry a reason (history + audit log) | `ba_contact_reassign` |
| "Warm" shown as **Mediocre** on the Telecaller and Sales Head screens (stored value stays `WARM`) | several screens |

The BA menu now reads: … Calendar, **Assigned Leads**, **Demo Management** (staging's sync), **Lead Pipeline** (this branch), Quotation, Demo Schedule, …
"Open contact" on staging's Assigned Leads opens the lead on the Lead Pipeline page.

## 3. QA Telecaller and QA Business Associate

Both accounts exist (made by `scripts/seed-test-accounts.mjs`, same team: QA Sandbox, Sales). To connect them, use staging's feature:
sign in as the Super Admin or the QA Sandbox Department Head → *Demo setup* → *Telecaller → Business Associate* → link QA Telecaller to
QA Business Associate. From then on every lead QA Telecaller saves goes to QA Business Associate at once (one record, no duplicates).
Nothing is hard-coded and no script writes to staging.

## 4. What the owner does next (in this order)

1. **Open the pull request** into `staging` from the link above. CI runs typecheck, build, the database suite, API and Worker tests on Linux.
   Wait for green checks.
2. **Make sure staging's own sync migration has run** on the staging database (`20270327000100_telecaller_ba_sync.sql`, from the other session).
   Mine must run after it.
3. **Run this branch's migration on staging** (not production): staging Supabase project → SQL editor → paste the whole of
   `supabase/migrations/20270328000100_ba_sales_pipeline.sql` → Run. Additive, safe to run twice, deletes nothing.
   Do it **before or together with the merge**: the Lead Pipeline page and Home call functions this migration creates.
4. **Check it ran** (SQL editor): `select count(*) from pg_proc where proname in ('ba_contact_log', 'ba_stage_refusal', 'ba_filter_ok');` → `3`.
5. **Merge the PR** into `staging`. Cloudflare deploys the test site by itself.
6. **Smoke test**: link the QA accounts (section 3); QA Telecaller saves a Hot, a Mediocre and a Cold lead → QA Business Associate sees them in
   Assigned Leads and Lead Pipeline (Hot / Mediocre / Cold filters, Home cards) → Log contact on one → its stage becomes Contacted →
   demo flow through staging's Demo Management → both dashboards agree after a refresh.

### Rollback considerations
- Everything is additive: one column (`ba_contacts.last_contacted_at`), a widened stage check, new and redefined functions, one index.
- A rollback means re-running the earlier definitions of the redefined functions (from `20261119000100_business_associate.sql` and
  `20261127000100_sales_member_business_associate.sql`). Do **not** narrow the stage check back while any contact has one of the new stages.

## 5. Tests (local, Windows, PostgreSQL 16.16)

| Check | Result |
|---|---|
| `npm run typecheck` | passed (after the merge with staging) |
| `tsc && vite build` | passed (after the merge). `npm run build` itself fails on this PC only: `scripts/copy-ocr-assets.mjs` breaks on a path with spaces |
| Unit: `telecaller_sheet` (33), `sales_dashboard_routing` (27), staging's `telecaller_ba_sync` (20, with the env define) | passed |
| Database: every migration + every SQL suite after the merge (incl. staging's `telecaller_ba_sync_test.sql` and this branch's `ba_sales_pipeline_test.sql`) | 13,532 checks passed, 0 failed |
| `staging_migrations.sh` | not run on Windows (psql argument order); CI runs it |
| API and Worker tests | not run locally (no PostgREST); CI runs them on the PR |
| Browser (Playwright) tests | not run: Playwright and PostgREST are not installed here. `business-associate.e2e.mjs` was updated to the merged menu |
| Screenshots / visual check | not done yet; the first look is on the test site after step 5 |

Known test issues that are not this branch's:
- On Windows `run.sh` stops at `accounts_desk_test.sql` (its backtick `\set` runs `sed` through cmd.exe); run that file with the check inlined.
- Staging's `telecaller_ba_sync.test.ts` needs `--define:import.meta.env={}`, which `run-unit.sh` does not pass, so `npm run test:unit` fails it on staging.
- Older failures: the credential scan flags `src/dashboard-preview/runtime/demoSupabase.ts:180`; the `cloudflare_worker` cache test needs a prior
  build; `ai_studio` "the seven report statuses".

## 6. Status of the original request

| Requirement | State |
|---|---|
| Single lead record, Hot / Mediocre / Cold, BA assignment, reassignment with reason | Done |
| Telecaller ⇄ BA link, lead and demo sync, notifications, live updates | Done on staging (other session) |
| BA Home metrics, needs attention, Lead Pipeline (table + Kanban), Log contact, stage guard | Done (this branch) |
| Google Calendar event + Meet link, invitation e-mail | Already existed (`server/meetings/google.ts`; staging redirects every e-mail to the test inbox and sends no Google updates) |
| Quotations, conversion to Accounts | Already existed |
| Assignment queue / round-robin, Telecaller form fields, Telecaller progress view, Excel "Mediocre" | Pending (PR 2) |
| AI research: website, Instagram / social, competitors, comparison, sales recommendations | Partial: profile research with sources and an "uncertain match" flag exists (`server/ba/research.ts`); the rest pending (PR 3) |
| Chromium + Playwright proof of concept, browser-provider abstraction, job queue | Pending (PR 4); Obscura evaluated on paper only |
| Lead workspace with tabs, post-demo outcome form | Partial / pending (PR 5) |

## 7. Open points

- The PR is not opened yet (`gh` is not installed; open it on github.com).
- Neither migration may be on the staging database yet; check step 2 before step 3.
- Two lead lists now exist for the BA (staging's Assigned Leads for hand-over and demos, this branch's Lead Pipeline for stages, filters and
  Kanban). Merging them into one page is a later design decision.
- Known gaps: Lost contacts still count as open load when picking a BA; a completed demo still moves the contact to Scope pending, not Demo
  completed; the Kanban shows the newest 100 leads of a filter.
