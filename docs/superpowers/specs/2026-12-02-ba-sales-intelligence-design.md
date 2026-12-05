# Business Associate sales intelligence: design

Request: turn the Business Associate (BA) dashboard into a lead-conversion workspace, with one pipeline from Telecaller to BA, an AI business
research engine, and BA-scheduled Google Meet demos. Target: branch `staging`, test site test.amuwacorporation.com.
Progress and the resume point: `docs/BA_SALES_PIPELINE_PROGRESS.md`.

## 1. What already exists (reuse, do not rebuild)

| Requirement | Already in the codebase | Where |
|---|---|---|
| One lead record from Telecaller to BA | `ba_contacts.lead_id` is **unique** and points at the same `customers` row; nothing is copied | `20261119000100_business_associate.sql` |
| Telecaller qualifies and hands over | `telecaller_lead_convert` (only call status *Interested*); picks the department BA with the fewest open contacts | `20261127000100_sales_member_business_associate.sql` |
| Lead temperature separate from status | `customers.lead_temperature` HOT/WARM/COLD and `customers.call_status`; `ba_contacts.stage` is the BA pipeline | `20261118000100_telecaller.sql` |
| Assignment by language / product / load | Demo pipeline: `private.demo_candidates`, `demo_pick` (language, product skill, working hours, leave, calendar, least loaded), advisory lock per BA | `20270316000100_demo_pipeline_booking.sql` |
| Reassignment with history | `ba_contact_reassign` (Super Admin, Department Head), `ba_contact_events`, audit | same |
| Demos, Google Meet, invitations | `ba_demos`; `server/meetings/google.ts` creates the event with `conferenceDataVersion=1`, a unique `requestId`, reads the Meet link back, `sendUpdates=all` (none on staging) | `docs/MEETINGS_GOOGLE_CALENDAR.md`, `docs/DEMO_PIPELINE.md` |
| Demo runtime | start / end / client no-show / hand back / running long, 5-minute cron | `20270317000100_demo_pipeline_runtime.sql` |
| Client research | `server/ba/research.ts`: Tavily, then Claude web search; 30-day reuse; 15 a day per person; phone numbers and e-mails removed; each suggestion **Verified** or **Assumption** with sources | `20270225000100_ba_client_research.sql` |
| Quotations, scope, PDFs | `ba_quotations`, standard quotations, `ba_scope_docs`, `server/ba/pdf.ts` | `docs/BUSINESS_ASSOCIATE.md`, `docs/QUOTATIONS.md` |
| Conversion | `send_lead_to_accounts` / Accounts confirmation; a lead becomes a customer only there | `docs/PAYMENTS_ACCOUNTS.md` |
| E-mail on staging | every sender goes through `server/security/stagingGuard.ts` (test inbox, testers' list) | `docs/TESTING_ENVIRONMENT.md` |
| SSRF-safe fetching | `server/net/safeFetch.ts` (DNS checked at connection time, private ranges refused, manual redirects) | |
| Notifications | `private.notify(...)` with dedupe and the bell / push | `docs/NOTIFICATION_ARCHITECTURE.md` |

## 2. Gaps this project fills

1. **Pipeline stages**: the six stages do not cover Contacted, Demo proposed/completed, Follow-up pending, Quotation sent, Negotiation,
   Conversion submitted, Lost. There is no "last contacted" date and no guard against impossible stage changes.
2. **BA dashboard**: no assigned-lead filters by temperature, contact, research or demo state; no Kanban; the Home misses most of the requested metrics.
3. **Mediocre**: the UI says *Warm*; the requested label is *Mediocre*. The stored value stays `WARM` (history, the Excel import, reports and the
   constraint are unchanged).
4. **Team Lead reassignment** and a **reason** on reassignment.
5. **Assignment queue** when no BA is eligible (today the conversion is refused).
6. **Research engine**: identity confidence, website analysis, social profiles, competitors, a background job queue, a browser-provider abstraction
   and the Chromium POC.
7. **Lead workspace** with the eleven tabs, and the BA's own demo scheduling form around the existing `ba_demos` + Google Meet.
8. **Post-demo outcome** fields and the Telecaller's read-only view of BA progress.

## 3. Decisions

- **Stages.** Extend `ba_contacts.stage` additively. The old values keep their meaning. *Converted* is **not** a stage anyone sets: a contact counts
  as converted when its lead has left `lifecycle_stage = 'LEAD'` (the existing Accounts confirmation). *Contact pending* is a filter
  (never contacted), not a stage.
- **Transition guard** (database): no change once the lead is converted; *Demo scheduled* needs an upcoming demo, *Demo completed* a completed demo,
  *Quotation sent* a final or sent quotation, *Conversion submitted* a lead sent to Accounts. Everything else may be set by the BA.
- **Research status** is derived from `ba_client_research` (a row exists or not) until the job queue lands; then from the job table.
- **Browser engines.** A Cloudflare Worker cannot run a native browser. Obscura was **not downloaded** (owner's decision, 2 Dec 2026). The POC uses
  Playwright + Chromium locally, outside the Worker bundle and outside `dependencies`. On the Worker, research uses direct HTTP (with an SSRF guard
  built for `fetch`) and the existing Tavily / Claude providers. Cloudflare Browser Run needs a binding and may need billing: documented, not enabled.
- **Job queue**: a database job table claimed with `for update skip locked`, drained by the existing `*/5` cron. No Cloudflare Queues (no binding, no new billing).
- **Demos**: the BA books through the existing `ba_demo_save` + calendar sync, so Meet links, `stagingGuard` and reminders are reused. No second e-mail path.
- **Migrations** are pasted by the owner into the staging SQL editor. They are additive and safe to run twice.

## 4. Pull requests (each works on its own)

| # | Scope | State |
|---|---|---|
| 1 | Stages + guard, last contacted, Mediocre label, Assigned Leads (filters, table, Kanban, actions), BA Home metrics, Team Lead reassign with reason | in progress |
| 2 | Assignment queue (nullable assignee), Telecaller view of BA progress, Telecaller form fields (city, PIN, category, website, social links, preferred demo time) | not started |
| 3 | Research jobs table + cron worker, website analysis (direct HTTP), identity confidence, social links, competitors, report tabs | not started |
| 4 | Browser-provider abstraction + local Chromium POC with benchmarks | not started |
| 5 | Lead workspace tabs, BA demo form (Meet), demo management board, post-demo outcome | not started |

## 5. Permissions (unchanged model)

A BA reads and changes only their own contacts (`ba_contacts.assigned_to = my_id()`); the Team Lead of the team, the Department Head of the
department and the Super Admin read them (`private.ba_can_read`). Reassignment: Super Admin, Department Head (department), and now Team Lead (own team,
to a BA of the same department). Every rule is in a `security definer` function; the browser is never trusted for ids or roles.
