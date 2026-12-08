# Appointo V1: hybrid allocation, booking safeguards, scoped presenter access, Appointo navigation

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline) or superpowers:subagent-driven-development. Steps use
> checkbox (`- [ ]`) syntax.

**Goal:** Turn the existing demo pipeline into Appointo V1 as the approved spec defines it
(`docs/superpowers/specs/2026-12-08-appointo-design.md`), with no new tables, services or booking APIs.

**Architecture:** One additive migration redefines the demo functions where the audit found gaps (latest definitions copied, changes
marked `appointo:`). One small server change keeps a failing Google calendar from counting as free time. The UI changes are navigation and
display only: the existing `demos` workspace is labelled **Appointo** for every role, the Sales Executive gets it, and the existing pages are
its tabs. Existing addresses (`/demos`, `/demos/scheduled`, …), page ids and notification links do not change.

**Tech stack:** PostgreSQL `security definer` functions (Supabase), Hono → controller → service (Zod) → repository, React 18 + Vite.
Tests: SQL (`supabase/tests/*_test.sql`), unit (`supabase/tests/*.test.ts`), browser (`ui_*.test.mjs`), API (`api_integration.test.ts`).

## 1. Repository audit (staging `00a886d`, 8 December 2026)

Verified by reading the latest definition of every function below (`grep -n "function public.<name>" supabase/migrations/*.sql`, last
match). "Deployed" was **not** verified: no access to the testing or live database. The migrations were applied to a scratch PostgreSQL 16.

| Area | Already implemented (reused as is) | Gap found | Fix in this plan |
| --- | --- | --- | --- |
| One booking engine | `demo_slots` / `demo_book` for Telecaller, Sales Executive (field lead) and BA; `BookDemoDialog` used by all three | none | – |
| Candidate rules | department, active BA, product skill, language, capacity, hours, leave, holiday, meetings, demos (`demo_candidates`, `demo_ba_free`) | **A lead with any `ba_contacts` row returns only that holder**, with no role, department or skill check. A Sales Executive still holding an old hand-over is returned as the presenter; a BA without the product is too; a busy holder means "no slot" although others are free. | T1: hybrid candidates |
| Ranking | `demo_rank_facts` lexicographic ranking, deterministic tie-breaker | Relationship BA is not preferred for returning customers (beyond `worked_with_client`) | T1: `preferred` first for a returning customer only |
| Buffers | proposed demo + product buffer | an **existing** demo's own product buffer is ignored (`ba_capacity.min_gap_minutes`, default 0, only) → a demo may start the minute another ends; `demo_rematch` rechecks without the buffer | T2 |
| Idempotency | key per attempt, per booker | a key reused by the same booker for **another lead** returns the first lead's demo as if it were this one | T3 |
| Interpreter | slot shows `needsInterpreter` | `demo_book` silently records the Telecaller as interpreter (spec §4.7: never assume) | T3: `p_interpreter_confirmed` |
| Legacy BA writer | `ba_demo_save` locks the BA, checks overlap with the BA's own demos | no working hours, blocks, leave, holiday, CRM meetings, buffers or daily limit; uses the contact holder, not the demo's presenter; a Sales Executive holder can create a demo | T4 |
| Hand-over reassignment | `ba_contact_reassign` (scoped managers, audited) | moves every upcoming demo to the new holder with no product or availability check, including demos an alternate presents | T5 |
| Alternate presenter | board, start/end/no-show/hand-back/summary use the demo's `assigned_to` | `ba_contact_get`, `ba_contact_crocodial`, research reads refuse the presenter (`NOT_FOUND`) | T6: read-only, time-bounded |
| Presenter shown to bookers | `demo_row` (booking result), `lead_demo_status` | Telecaller's My demos and Leads I added show the **relationship** BA only | T7: `presenter` field |
| Call-only refresh | `customers_ba_touch` bumps `ba_contacts` (Realtime) on lead status changes | a Crocodial call, remark or follow-up import changes no Realtime table → the BA's open pages stay stale until focus | T8: statement trigger bumps `ba_contacts.updated_at` |
| Google Calendar | free/busy for candidates passed to the database | a connected calendar whose free/busy **fails** is treated as free | T9: unverified = busy for automatic booking |
| Availability | `MyAvailabilityPage`, weekly hours, date hours, blocks, breaks, booked-demo guard, audit | none | – |
| Crocodial | read-only sync, checkpoints, dedupe, out-of-order guard (`external_updated_at`), mappings, reconciliation, 60-minute default | webhook support: not documented in the repository; not invented | – (documented limit) |
| Duplicates | department-scoped phone match, no ownership move | none | – |
| Incentives | `ba_demos_incentives`: one credit per demo (`DEMO:<id>`) to presenter + Telecaller | none (relationship BA ≠ presenter does not double-credit) | – (tested) |
| Navigation | BA "Demos" workspace (To schedule, Scheduled, Done, All handovers, Board, Dashboard); Telecaller "Demos" (My bookings); Sales Executive Schedule demo in Field visits › Leads I added | not named Appointo; availability only under Me; Sales Executive has no appointments list | T10 |

Baseline: `npm run test:db` on unchanged staging (results recorded in the pull request).

## 2. Decisions (proposed defaults of the spec, applied)

1. **Returning customer** = the lead's contact has a `COMPLETED` demo. Only then is the relationship BA preferred, and only when eligible
   (active BA of the lead's department with the product) and, when a language is asked, a speaker of it (or nobody speaks it).
2. A relationship holder who is not an eligible BA is simply not a candidate (never a Sales Executive or Telecaller).
3. The relationship (`ba_contacts.assigned_to`) and `customers.owner_id` are never changed by booking, re-matching or presenting.
4. Interpreter: a slot that needs one is booked only when the booker confirms they interpret (`p_interpreter_confirmed`); the booker is
   recorded as interpreter. Otherwise `VALIDATION_ERROR` asks for another slot.
5. Presenter access: read-only, while the presenter has a live demo of the client or one that started in the last 14 days. Quotations and
   scope documents are not shown to a presenter who is not the relationship BA.
6. Calendar: a connected calendar whose free/busy fails makes that BA busy for that search/booking (automatic confirmation excluded).
   Unconnected calendars: CRM-only availability, as today.
7. The legacy BA form keeps working for the BA's own clients; a new demo by a non-BA holder is refused with a message to ask the manager.

## 3. Tasks

### T0. Branch and baseline — done
- [x] `feature/appointo-integration` from `origin/staging` (user's branch name), upstream unset (no accidental push to staging).
- [x] scratch PostgreSQL 16; full `test:db` baseline on staging in a separate worktree.

### T1–T8. Migration `supabase/migrations/20270422000100_appointo_hybrid_allocation.sql` (TDD)

Test first: `supabase/tests/appointo_hybrid_allocation_test.sql` (own departments `apt`, `apt2`), added to `run.sh` after
`demo_allocation_availability_test.sql`. Each check is written, run red against the current functions, then the function changed.

- [ ] **T1 hybrid candidates.** `private.demo_ba_eligible(ba, dept, service)`, `private.demo_preferred_ba(lead, service, language)`;
  `demo_candidates` = eligible pool of the department (fixed shortcut removed); `demo_pick` orders `preferred` first; allocation record says
  "returning client: their Business Associate" or "presents for <relationship BA>, who keeps the client". Tests: SE holder never offered;
  unskilled holder not offered; new lead → best BA becomes the relationship; handed-over lead without completed demo → pool ranked;
  returning client → relationship BA preferred; relationship BA busy → alternate, relationship and owner unchanged; relationship BA
  notified.
- [ ] **T2 buffers.** `demo_ba_free` adds each existing demo's own product buffer after it; `demo_rematch` rechecks with the buffer.
  Tests: a demo cannot start inside the previous demo's buffer; a demo can end exactly where the next one's start (no buffer before).
- [ ] **T3 booking.** `demo_book(..., p_interpreter_confirmed boolean default false)` (old 8-argument signature dropped; named calls
  unchanged); a key reused for another lead → `CONFLICT`; interpreter only when confirmed. Tests: both.
- [ ] **T4 legacy BA writer.** `ba_demo_save` checks `demo_ba_free` (presenter of the demo, product buffer, except itself) inside the BA
  and meeting-host locks whenever the time changes; a non-BA holder cannot create. Tests: outside hours, on leave, inside a block,
  overlapping a CRM meeting, refused; inside hours accepted; edit without moving accepted.
- [ ] **T5 reassignment.** `ba_contact_reassign` moves only upcoming demos the old holder presents, and only when the new holder is
  eligible for the product and free (locked); the others stay with their presenter, an event `REASSIGN_KEPT` and the result
  `demosKept` say so. Tests: moved when free; kept when busy; alternate's demo untouched.
- [ ] **T6 presenter access.** `private.demo_presenter_of(contact)`; `ba_contact_get` (presenter view without quotations / scopes),
  `ba_contact_crocodial`, `ba_research_latest`, `ba_research_status`, `ba_research_pitch_get` accept the presenter. Tests: presenter reads;
  another BA refused; writes (`ba_contact_update`, `ba_research_request`) still refused; access ends 14 days after the demo.
- [ ] **T7 presenter shown.** `ba_rep_demo_json` + `field_lead_my_added` demo carry `presenter`. Test: Telecaller and creator see it.
- [ ] **T8 call-only refresh.** statement-level triggers on `crocodial_ext_calls`, `crocodial_ext_remarks`, `crocodial_ext_followups`
  (insert and update, transition tables) bump `ba_contacts.updated_at` of linked leads. Tests: a call insert bumps the linked contact only.
- [ ] Incentive regression check: completed demo by an alternate presenter credits the presenter + Telecaller once.

### T9. Server: unverified calendars (`server/meetings/worker.ts`, `DemoPipelineService.ts`)
- [ ] `googleBusy(ids, from, to, db, { onError: 'skip' | 'busy' })` (default `skip`: Meetings unchanged); the demo pipeline passes
  `busy`. Repository passes `p_interpreter_confirmed` only when true (works before the migration). Zod `demoBookSchema` gets optional
  `interpreterConfirmed`. Unit test with an injected busy function.

### T10. Appointo navigation and display (`workspaces.ts`, `baNav.ts`, `tcNav.ts`, `MyDemosPage.tsx`, `BookDemo.tsx`, field-visit list)
- [ ] `WORKSPACES.demos.label` → `Appointo` (segment `demos` unchanged).
- [ ] BA: Appointo tabs Dashboard (board) · Upcoming (Scheduled) · To schedule · History (Done) · My availability · All handovers ·
  Board; `availability` keeps its old address as an alias.
- [ ] Telecaller: Appointo › My appointments (`demos`), Schedule demo (My leads), History (My appointments filtered to completed).
- [ ] Sales Executive: Appointo › My appointments = Field visits › Leads I added (same page, alias), always shown.
- [ ] Presenter shown where it differs from the relationship BA; booking dialog asks for interpreter confirmation.
- [ ] Update `ba_nav.test.ts`, `tc_nav.test.ts`, `role_nav.test.ts` and the browser menu tests for the new label/tabs.

### T11. Verification and hand-off
- [ ] typecheck, build, `test:unit`, `test:db` (compare with baseline), `test:api` / `test:worker` if PostgREST is available.
- [ ] Docs: `docs/DEMO_ALLOCATION_AND_AVAILABILITY.md` new section "Appointo V1"; `docs/architecture/IMPLEMENTATION_PROGRESS.md`.
- [ ] Self-review of the diff; merge `origin/staging`; push `feature/appointo-integration`; PR into `staging` only when the owner asks.

### T12. Crocodial "Scheduled" disposition → automatic booking (spec §12)
- [x] Migration `20270422000200_appointo_crocodial_scheduled.sql`: `schedule_statuses`, transition `kind` / `details` / `alternatives` /
  `demo_id` and outcomes, the trigger and `croc_demo_ready_process` keep Demo Ready unchanged, `private.croc_schedule_details`,
  `croc_schedule_prepare`, `croc_schedule_book` (as the Telecaller, through `demo_book`), `croc_schedule_requests_mine`,
  `croc_demo_ready_schedule_set`, `croc_demo_ready_get` with `scheduleStatuses`.
- [x] SQL test `appointo_crocodial_scheduled_test.sql` (CS01–CS07), Demo Ready test re-run with the new migration on top.
- [x] Sync step `scheduledBookings` after `demoReadyHandovers` (`server/crocodial/sync.ts`), unit checks in `crocodial_sync.test.ts`.
- [x] API: `POST /crocodial/connections/:id/demo-ready/scheduled`, `GET /demo-pipeline/scheduling-requests` (empty before the migration).
- [x] UI: "Statuses that mean Scheduled" in the Demo Ready panel; the Telecaller's open requests on My Demos (browser test).
- [x] Docs: this plan, spec §12, `docs/CROCODIAL_INTEGRATION.md`, `docs/DEMO_ALLOCATION_AND_AVAILABILITY.md`.

## 4. Rollout and rollback
- Code first, migration later: before `20270422000100` runs, booking behaves as today (the repository omits the new argument unless an
  interpreter is confirmed, and the old function ignores nothing else); the new `presenter` fields are optional.
- `20270422000200` runs after `20270422000100`. Before it, the sync step and the requests list fail quietly / answer empty, and the panel
  hides the Scheduled list. Rollback: empty the Scheduled statuses (or switch the account Off); re-run `20270413000100`'s
  `tg_croc_demo_ready_seen`, `croc_demo_ready_process` and `croc_demo_ready_get` to restore the old definitions (the added columns are harmless).
- The migration is additive (`create or replace`, one `drop function if exists` of the old `demo_book` signature immediately replaced,
  new triggers with `drop trigger if exists`). Safe to run twice. Rollback: re-run the previous definitions from
  `20270419000100` / `20270327000100` / `20270411000200` / `20270225000100` / `20270403000300` / `20270403000500` (no data to undo).
