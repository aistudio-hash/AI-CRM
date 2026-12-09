# Appointo V1 — Design Specification

**Date:** 8 December 2026 | **Version:** 1.0

**Status:** Hybrid allocation explicitly approved; specification finalized for design review and subsequent planning. No implementation authorization, deployment or runtime verification is implied.

**Repository:** [aistudio-hash/AI-CRM](https://github.com/aistudio-hash/AI-CRM). Target: staging/testing CRM. Source review baseline: [`98d4b94a1df2ba13a8a6a10b748556e2edf193f9`](https://github.com/aistudio-hash/AI-CRM/tree/98d4b94a1df2ba13a8a6a10b748556e2edf193f9). Refresh the baseline at implementation time.

**Method:** [Superpowers brainstorming](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/brainstorming/SKILL.md), adapted using the Amuwa Superpowers Playbook. This is a design, not an implementation prompt or task plan.

## 1. Intent, goals and non-goals

Appointo connects field-generated and call-generated leads to customer demos without replacing the existing CRM sales lifecycle. Sales Executives and Telecallers book appointments; eligible Business Associates conduct demos and maintain availability; authorized management configures capacity and handles exceptions. All authorized participants see consistent lead and appointment information.

Success: both entry points use the same authoritative booking engine; BA allocation is automatic, explainable and safe; availability edits and concurrent bookings cannot create conflicts; customer relationship and sales attribution survive reassignment; Crocodial changes become visible after ingestion without requiring a manual page refresh.

Non-goals: standalone SaaS or public booking portal, separate database or authentication, new paid AI matching, replacement calendar library, changes to HR/attendance/Accounts, broad CRM redesign, WhatsApp bot, or changes to incentive formulas. Anti-goals: duplicate lead or appointment records, silently transferred ownership, cross-department data exposure, silent calendar or sync failures, and unrelated branch changes.

## 2. Approaches considered

| Approach | Tradeoff | Decision |
|---|---|---|
| Standalone Appointo service | Independent product but duplicates auth, booking and sync boundaries | Rejected for V1 |
| Internal Appointo workspace powered by existing Demo Pipeline | Maximum reuse; targeted fixes to booking, assignment and live refresh | Selected |
| Rename existing Demos navigation only | Minimal UI effort but leaves behavioral gaps | Rejected |

Allocation alternatives: fully dynamic (weak continuity), permanently fixed (weak availability and workload balancing), hybrid (continuity with flexible appointment presenters). The user explicitly approved hybrid. Other precise policies in this specification are proposed design defaults, not separate user approvals.

## 3. Existing system and source of truth

Reuse the current React/Vite UI, Hono/Cloudflare backend, PostgreSQL/Supabase Auth/RLS, existing Google Calendar/Meet integration and Crocodial connector. Preserve existing route IDs, links, notification behavior and the `/demo-pipeline` API namespace. Do not add a parallel appointment engine or persistent store.

| Existing entity | Authority |
|---|---|
| `customers` | Master CRM lead and its existing owner, department, qualification and sales stage |
| `ba_contacts` | Relationship BA and handover; one per lead |
| `ba_demos` | Actual appointment and its presenting BA (`assigned_to`), booker (`booked_by`), time, state |
| `field_visit_lead_routes` | Original field lead attribution |
| `telecaller_ba_links` | Existing routing/relationship preference, not a hard constraint on presenter selection |
| `ba_product_skills`, `staff_locale`, `ba_capacity` | Product qualification, languages, capacity |
| `meeting_availability`, `ba_availability_blocks` | Recurring hours and exceptions |
| `demo_settings`, `demo_product_settings` | Existing notice, duration, buffer and other booking policies |
| `demo_allocations`, `ba_demo_events` | Allocation explanation and demo audit trail |
| Existing Crocodial linked records and call logs | External call data, mappings and reconciliation |

No new domain tables are proposed for V1. A narrowly scoped additive migration may be needed for eligibility, locking, permissions or refresh events; only introduce a new persistent entity if existing mechanisms cannot meet a demonstrated requirement.

## 4. Hybrid allocation contract

1. Keep lead owner, relationship BA, appointment presenter, original source and booking employee distinct. Never change `customers.owner_id` as a side effect of scheduling. Preserve the original handover and creator attribution.
2. For a lead without a relationship BA, choose the best eligible BA and establish the existing single contact record as part of booking, according to current handover rules.
3. For a lead with a preassigned BA but no completed demo, do not pin the first appointment to that BA. Rank the eligible pool; the existing relationship remains unless an authorized handover explicitly changes it.
4. For a returning customer with a prior completed demo, prefer the relationship BA when qualified, available and compatible with the customer's language/meeting requirements. Otherwise choose the best eligible alternate at the requested slot. Do not move the relationship merely because an alternate presents a demo.
5. An alternate presenter may access the assigned appointment and the minimum relevant client context, call history, research and outcome actions. This access is enforced by backend/RLS and limited to the assignment and legitimate historical records. It does not grant general lead management, unrelated contacts, ownership transfer or unrestricted quotation/payment permissions. The relationship BA retains the existing relationship and follow-up responsibility; authorized handover changes are explicit and audited.
6. All candidates, including previously assigned BAs, must be active Business Associates of the lead's authorized department, qualified for the selected product, under configured capacity, and available throughout the appointment plus required buffer. Respect approved leave, holidays, CRM meetings and connected calendar busy information. No cross-department fallback by default.
7. Prefer native, fluent, then working language proficiency. When no qualified language match is available, offer another slot or an explicit interpreter-assisted option if an authorized, available interpreter can be confirmed and the customer agrees. Never silently assume the Sales Executive or Telecaller can interpret.
8. Reuse the existing lexicographic ranking for the remaining eligible pool: language proficiency, prior customer interaction, category experience, weekly workload, upcoming workload, daily workload and least recently allocated. Use a deterministic final tie-breaker. No new scoring engine or LLM. Retain current per-product duration, buffer and daily limits, rather than hardcoding new values. Consider minutes-based workload in a later version.
9. If the preferred presenter is unavailable, consider other eligible BAs for the selected slot. If none remain, return an honest no-availability response and offer alternate slots; never bypass mandatory eligibility. Log actual presenter and reason using existing allocation history.

## 5. Workflows and interface

**Sales Executive:** Field Visits → existing Add Lead → Leads I Added → Schedule Demo (existing `BookDemoDialog`) → Appointo My Appointments. Track appointment status and presenter after the lead is routed to a Telecaller, subject to creator access. No new field-visit lead capture flow.

**Telecaller:** Crocodial / My Leads → existing linked lead → Book Demo → same dialog → Appointo My Appointments. Preserve existing Demo Required handover; a status alone must not schedule an appointment or choose a customer time.

**Shared booking:** select existing lead, service, language, client timezone and preferred date; show server-computed free times; confirm atomically; return actual assigned presenter, date/time, duration, booking status and meeting-link status. The slot list is provisional, not a reservation. Recheck at confirmation. Retry with the same key for uncertain responses, not a new booking.

**BA:** Appointo Dashboard, Scheduled/Upcoming, calendar, availability and history use existing Demo Board, Demo Schedule and My Availability pages. The assigned presenter sees relevant client research and call activity. Existing Google Meet, start/end, client no-show, hand-back, reschedule and cancel actions remain. Existing research, proposal, quotation and onboarding modules are linked, not recreated. Relationship owner handles ongoing follow-up unless explicitly delegated under existing permissions.

**Management:** reuse Demo Setup and Demo Performance for existing scoped managers. Provide the existing allocation reason and authorized reassignment controls; preserve audit and incentives. Avoid a duplicate analytics engine. Navigation should expose one Appointo workspace per role (existing Demos routes retained as compatible aliases); no unrelated sidebar changes.

## 6. Booking, availability and lifecycle safeguards

Use `demo_slots`, `demo_book`, `demo_candidates`, `demo_pick`, `demo_ba_free`, current availability RPCs and the existing service/repository. The legacy BA create/update/reschedule path and automatic hand-back/rematch must enforce equivalent eligibility and availability checks. Audit all writers; avoid relying solely on the new UI.

Booking is a database transaction with lead serialization, BA scheduling locks, meeting-host coordination, conflict recheck, idempotency and one live upcoming demo per lead (existing V1 business rule). All writers must follow compatible lock ordering and recheck availability including the correct product buffers on both existing and proposed appointments. Test races across BA creation, availability edits, rescheduling, CRM meetings and hand-back. Idempotency must be bound to the authorized booker/lead and request; repeated requests return the original result, mismatched reuse is rejected. A retry after an uncertain response must not duplicate the appointment. Consider an additional database invariant only if necessary after auditing existing writers and data.

Existing duplicate lookup uses department-scoped normalized phone matching. Preserve that scope, test concurrent creates across field and call/import paths and avoid assuming every same number is the same business. If ambiguous, route to an authorized owner/manager for resolution; no automatic ownership transfer. Avoid revealing restricted details through duplicate errors.

BA availability retains weekly hours, date overrides, blocked time, breaks and existing holidays/leave. A block that would invalidate a live appointment is refused until the demo is moved or cancelled. Unexpected leave/deactivation flags affected demos for authorized reassignment or rescheduling; no silent cancellation. Changes to a displayed slot list are reflected on refresh/requery; the database always validates the final booking. Store absolute instants and show explicit local time zones; verify midnight/DST boundaries where applicable.

Keep stored appointment statuses and existing lifecycle mappings, rather than inventing a second state machine. Lead qualification, external disposition, appointment state and sales stage are separate. Cancelled appointments release time; reschedule moves the same appointment and preserves history; a failed reassignment preserves the original appointment and records the exception. Completed/cancelled/no-show history remains. Customer notification and calendar delivery use existing integration mechanisms, with retry/dedupe and visible pending/error states; no false success if Meet link creation fails.

Google Calendar default proposal: for an expected connected calendar whose free/busy check fails, mark availability unverified and exclude it from automatic confirmation until verified. For an intentionally unconnected BA, use CRM-only availability if permitted by the current configured policy and make that limitation explicit. External calendar races cannot be eliminated by a CRM database lock; reconcile and flag later conflicts without silent changes.

## 7. Crocodial and internal synchronization

Crocodial remains read-only. Use existing account mappings, status mappings, lead reconciliation, checkpoints, deduplication and sync scheduling. External status and call activity become visible after successful ingestion; internal CRM changes propagate via existing scoped Realtime/notifications. Do not promise external instantaneous delivery: documented default sync is 60 minutes; actual runtime configuration and provider webhook support require verification. If supported, authenticated webhook events should enter the existing ingestion path; otherwise tune incremental polling within verified rate budgets. Show last successful sync and pending/stale/error state. Never sync Crocodial on every browser refresh or write back in V1.

Explicit configured external status changes can update mapped CRM lead tags/statuses under existing conflict policies. A dashboard filter does not mutate data. Do not infer qualification or cancel appointments from unconfigured call outcomes. Existing Demo Ready handover may mark Demo Required, but does not create a time booking. Handle duplicate/out-of-order events with existing connector identity and checkpoints; do not overwrite newer authoritative edits or create duplicate notifications.

Known source gap: BA call panels subscribe to `ba_contacts`/`ba_demos`, which may not change on call-only updates. Reuse the existing authorized invalidation/notification mechanism to refresh affected call views. Field creators may need a scoped notification after routing when direct lead subscriptions no longer deliver updates. Ensure all relevant parties re-query authorized APIs after changes, on reconnect, and on focus. Do not widen RLS or broadcast unrelated customer data.

## 8. Security, attribution and integration boundaries

Existing roles and department boundaries remain authoritative; no new authentication or employee role. Bookers may only book accessible leads or their own authorized field creations; presenters have scoped demo access; managers retain their existing scopes. Do not rely on a client-supplied BA or department ID for authorization. Reassignment does not grant unrelated CRM access. Audit actor, reason, old/new presenter, booking source and timestamps. Preserve original incentives, customer lifecycle, account confirmation, reporting and existing Google Calendar/notification safeguards. Verify no duplicate credits when relationship BA and presenter differ, and no real customer notification from test fixtures.

## 9. Acceptance criteria / review focus

These are required verification scenarios, not passed test results.

| ID | Scenario | Required outcome |
|---|---|---|
| AC01 | Field lead and Crocodial lead each booked | One shared booking engine; correct source and booker retained |
| AC02 | Preassigned BA unavailable/unskilled; eligible alternate exists | Alternate presented/assigned; original relationship retained |
| AC03 | Returning customer, eligible relationship BA available | Existing relationship BA preferred |
| AC04 | Inactive/wrong-role/wrong-department BA or missing product skill | Never offered or assigned, including fixed or rematch path |
| AC05 | No matching language, no confirmed interpreter | No silent unsuitable allocation; alternatives offered |
| AC06 | Two requests same BA/time; same lead with different keys | No overlapping appointment and no duplicate live demo |
| AC07 | Response lost; repeated booking key | One appointment, stable response; incompatible key reuse refused |
| AC08 | BA blocks slot concurrently with booking; legacy BA save and reschedule | Consistent conflict guard, no invalid appointment |
| AC09 | Adjacent demos with different buffers; day boundary | Correct availability and capacity in applicable timezone |
| AC10 | Alternate presenter opens research and records outcome | Authorized assigned client only; relationship and incentives intact |
| AC11 | Call-only event, status update, repeated or stale external update | Affected authorized views refresh; no unrelated mutations or duplicate activity |
| AC12 | Field lead routed to another employee; appointment changes | Creator retains permitted tracking and notifications |
| AC13 | Calendar outage, Meet delivery failure | Honest unverified/pending/error state; no duplicate booking or misleading link |
| AC14 | Cancellation, reschedule, hand-back, leave or deactivation | Existing history retained, correct slot release and visible exception workflow |
| AC15 | Unauthorized role/department, guessed IDs, direct API request | Denied without sensitive information leakage |
| AC16 | Concurrent same-phone lead creation | Duplicate handling or explicit review; no silent merge/owner transfer |
| AC17 | Three concurrent authenticated sessions and reconnect | Consistent authorized appointment status after CRM ingestion |
| AC18 | Existing sales, research, Accounts, incentive, attendance/HR regressions | No unrelated functional change; existing test baseline preserved and blockers documented |

Reuse repository SQL, API, UI and E2E suites, including `demo_allocation_availability_test.sql`, `demo_pipeline_test.sql`, `demo_runtime_test.sql`, `telecaller_ba_sync_test.sql`, `crocodial_telecaller_demos_test.sql`, `field_visit_test.sql`, `ui_ba_availability.test.mjs`, `ui_book_demo.test.mjs` and `e2e/telecaller-ba-sync.e2e.mjs`. Extend to three role sessions, concurrent writes, alternative presenter access and call-only updates. No completion claims based on source inspection or a checked mockup.

## 10. Rollout, rollback and remaining verification

Plan from current staging, using an isolated feature branch (proposed `feature/appointo-integration`), with initial PR to staging only. Main and staging were diverged at inspection; refresh comparison before development. No direct main push or bulk merge. Verify existing migrations and prerequisites in the test database before adding changes; never modify already-applied migrations. Keep legacy routes and existing records backward-compatible, gate Appointo navigation/behavior through existing rollout mechanism if available, and design additive changes for safe rollback. If rollback is necessary, preserve appointments, audit events and assignments; restore prior routing/behavior via reviewed rollback, not destructive deletion. No production deployment without explicit authorization.

Unverified: current deployed database functions/migration history; connected Google Calendar behavior and credential policy; Crocodial webhook capability and actual polling interval; effective RLS of alternate presenter and field creator; complete set of demo writers/locks, buffer semantics and status refresh coverage; live regression/test results. Resolve before release. This spec does not modify code, branches, database or deployment.

## 12. Crocodial "Scheduled" disposition → automatic booking (mandatory addition, 8 December 2026)

**Requirement.** When a Telecaller sets a Crocodial lead to a "Scheduled" disposition, the CRM books the demo itself through Appointo; the
Telecaller does not book it again. Nothing is invented: a lead without a date and time or a product waits as "Pending scheduling details"
with a way to complete it, and a time that is not free is not booked (the next free times are offered instead).

**What Crocodial offers (verified 8 December 2026).** No public API documentation was found (web search). What the repository knows from
the Outbound API it already reads (`docs/CROCODIAL_INTEGRATION.md`, `server/crocodial/sync.ts`):

| Need | Crocodial | Used as |
| --- | --- | --- |
| Custom dispositions | A lead's `status` is the disposition, per account (custom statuses exist: the status mapping lists those seen) | The trigger: a change **into** a chosen status |
| Appointment date and time | No appointment field. A lead's `next_followup_at` and the follow-ups (`scheduled_at`, `done`) | The latest open follow-up in the future, else `next_followup_at` in the future; else missing |
| Product | `products` (free text); `custom_fields` only for keys an account configured | Matched to exactly one CRM product by code or name; else the lead's only product in the CRM; else missing |
| Language | No native field | The CRM lead's language, else a `language` custom field, else none (the usual language rules apply) |
| Webhooks | **None** (the repository documents polling only) | The existing incremental sync; the booking happens on the sync after the change, **not instantly** |

**Design (reuses, adds no second booking path).**
* Settings: the existing Demo Ready settings of the account get a second list, "statuses that mean Scheduled", under the same Off / Preview /
  On and the same managers (`croc_demo_ready_schedule_set`, audited). A status cannot mean both.
* Detection: the existing Demo Ready trigger records the change in `crocodial_status_transitions`, now with `kind = 'SCHEDULED'`.
* Reconciliation: the existing LINKED Crocodial link finds the CRM lead (no lead is created here); waiting and the 3-day limit as Demo Ready.
* Booking: after the Demo Ready step of each sync, `croc_schedule_prepare` settles what it can and returns the requests ready to book with
  their candidate Business Associates; the Worker reads their Google busy times (unreadable = busy); `croc_schedule_book` books **as the
  lead's Telecaller** through the same `demo_book`: hybrid allocation, availability, product skill, language / interpreter, workload,
  department, row locks, Google Meet through the existing meeting, notifications to the Business Associate, and the CRM's records.
* Idempotency: one booking key per transition (`croc-sched-<id>`); a settled request returns its result; a lead with a demo coming up is
  "already booked"; `demo_book` refuses a second live demo.
* Ownership: `customers.owner_id`, `ba_contacts.assigned_to` and the other ownership columns are only changed as a booking by hand changes them.
* Telecaller: notified when booked (`DEMO_AUTO_BOOKED`) and once when details are missing (`DEMO_SCHEDULING_DETAILS`); My Demos lists
  the requests still open, with what is missing or the free times, and "Book now" opens the usual booking.

**Mandatory end-to-end cases** (database test `appointo_crocodial_scheduled_test.sql`, API block, unit and browser tests):

| ID | Case | Expected |
| --- | --- | --- |
| CS01 | Off (default) / a non-manager sets the statuses | Nothing recorded / refused |
| CS02 | Scheduled with time, product, language | Booked at that time, for that product, eligible BA, booked by the Telecaller, on the BA's calendar, both notified, audited |
| CS03 | The same change synced again / the booking retried / Scheduled again while booked | One demo |
| CS04 | No time or no product | Pending scheduling details, nothing booked, one notice; booked by a later sync once Crocodial has them |
| CS05 | The time is taken (CRM or Google) | Not booked; the next free times recorded and shown |
| CS06 | Lead not owned by a Telecaller / not linked / Preview | Not booked; no lead created; Preview only describes |
| CS07 | Another Telecaller | Does not see the request |
| CS08 | Before the migration | The sync and the screens work as before |

## 11. Source references

Baseline repository files (read during earlier inspection; refresh before implementation):
- [Allocation and availability migration](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/supabase/migrations/20270419000100_demo_allocation_and_ba_availability.sql), especially candidate rules, booking locks, availability edits, duplicate guard and source triggers.
- [Demo pipeline design](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/docs/DEMO_PIPELINE.md) and [allocation/availability documentation](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/docs/DEMO_ALLOCATION_AND_AVAILABILITY.md).
- [Telecaller–BA sync and limitations](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/docs/TELECALLER_BA_SYNC.md).
- [Crocodial integration](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/docs/CROCODIAL_INTEGRATION.md).
- [DemoPipelineService](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/server/services/DemoPipelineService.ts), [BookDemo](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/src/components/demo-pipeline/BookDemo.tsx), [DemoSchedulePage](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/src/components/business-associate/DemoSchedulePage.tsx), [MyAvailabilityPage](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/src/components/business-associate/MyAvailabilityPage.tsx), [AssignedClientsCallsPanel](https://github.com/aistudio-hash/AI-CRM/blob/98d4b94a1df2ba13a8a6a10b748556e2edf193f9/src/components/business-associate/AssignedClientsCallsPanel.tsx).

**Next phase:** Superpowers writing-plans, using this design as source of truth once the remaining proposed policy defaults have been reviewed. Recommended repository path: `docs/superpowers/specs/2026-12-08-appointo-design.md`. Committed with the implementation plan `docs/superpowers/plans/2026-12-08-appointo-implementation.md`.
