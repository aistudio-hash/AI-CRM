# Demo allocation and Business Associate availability

Migration: `supabase/migrations/20270419000100_demo_allocation_and_ba_availability.sql` (run by hand in the Supabase SQL editor).
This builds on the demo pipeline (`docs/DEMO_PIPELINE.md`, migrations 20270316 to 20270318) and on the Telecaller ⇄ Business Associate sync
(migration 20270327000100). Those modules are extended, not duplicated: one booking function (`public.demo_book`), one matcher, one
`ba_contacts` hand-over per lead, one `ba_demos` row per demo.

## The workflow

| Who | Where the lead comes from | How the demo is booked |
| --- | --- | --- |
| Telecaller | A Crocodial call: the lead is added or updated (Hot / Mediocre / Cold) on the Telecaller's dashboard | **Book demo** on the lead (`BookDemoDialog`) |
| Sales Executive | A field visit: **Add lead** (`field_lead_quick_create`, source "Field visit") | **Schedule demo** in Field visits › Leads I added (same dialog) |
| Business Associate | A client already assigned to them | Demos › Scheduled (existing) or the same dialog |

The Business Associate is **always chosen by the database** (`public.demo_book`), never by the browser.

### Who may book (`private.demo_require_booker`)

* the MD (Super Admin);
* a Telecaller who may open the lead (`private.can_access_customer`);
* a Sales Executive or Business Associate for a field-visit lead they added (`field_visit_lead_routes.created_by`) or may open;
* a Business Associate for a client assigned to them.

Anyone else is refused (`FORBIDDEN`). A lead with an upcoming demo cannot get a second one (`CONFLICT`): move the existing demo instead. The
booking is idempotent (the dialog sends one key per attempt; a double tap books once) and serialised per Business Associate (advisory lock),
so two people cannot book the same Business Associate at the same time.

## Allocation

Mandatory (a Business Associate failing any of these is never offered):

1. same department as the lead (`customers.department_id`); a client who already has a Business Associate keeps them;
2. an active Business Associate with the product (`ba_product_skills`) and under their daily limit;
3. free: inside their working hours (`private.ba_hours_ok`), not on approved leave, not an office holiday, no demo or CRM meeting at that
   time (`private.demo_ba_free`).

Ranking of the free candidates (`private.demo_rank_facts`, `private.demo_pick`), in this order:

1. language: speaks the client's language natively, then fluently, then at working level (`ba_languages`); otherwise the booker interprets;
2. previous interaction with this client (earlier demos);
3. experience in the client's business category (completed demos in 12 months);
4. workload: demos this week, upcoming demos, demos that day;
5. round robin: the longest since their last demo.

Every booking writes one append-only row to `demo_allocations`: who booked, from which role (`TELECALLER`, `SALES_EXECUTIVE`,
`BUSINESS_ASSOCIATE`, `OTHER`), the chosen Business Associate, a reason in words ("X was chosen: same department; speaks Hindi (native);
fewest demos this week…") and every candidate with the facts above, taken just before the booking. `public.demo_allocation_get` shows the
reason to the Business Associate, the booker, the lead's Telecaller and the person who added the field lead; only the Business
Associate's managers and the MD see the other candidates.

When nobody is free, the dialog shows no slot and the reason (`public.demo_slots`); the next free times are simply the slots offered for a
later date range.

## My availability (Business Associate › Me › My availability)

* **Weekly working hours**: `public.meeting_availability` (the same hours the Meetings module uses; Mon–Sat 10:00–18:00 when none are set).
* **Date-specific hours** (`AVAILABLE`, one date): replace the weekly hours of that date.
* **Blocked time, breaks, meetings** (`BLOCKED`, `BREAK`, `MEETING`): one date, or every week (optionally between two dates).
* Stored in `public.ba_availability_blocks` (RLS on, no table grants; read and written only through the functions below).
* Day, week and month views; colours for available, booked demo, blocked, break, meeting, leave and holiday. Blocks are 15, 30, 45 or 60
  minutes or until a chosen time. Times are the Business Associate's time zone (`private.ba_tz`).
* A **booked demo is never hidden**: a change that would leave a booked demo outside the available time is refused (`CONFLICT`); the demo
  is moved or cancelled on the Demos page first. Cancelling or moving a demo releases its slot (the slot search only counts live demos).
* Waiting Telecallers and Sales Executives get one notification a day that the Business Associate's availability changed.

| Function | Who |
| --- | --- |
| `ba_availability_get(from, to, ba)` | the Business Associate (own, editable); their managers (read only); at most 62 days |
| `ba_availability_weekly_save(hours)` | the Business Associate, own hours only |
| `ba_availability_block_save(id, data)`, `ba_availability_block_delete(id)` | the Business Associate, own entries only |

Every change is audited (`BA_AVAILABILITY_*`).

## The Business Associate's screens

* **Demos › Dashboard** (`DemoBoardPage`, `public.ba_demo_board`): cards (all, today, upcoming, outcome pending, completed, rescheduled,
  cancelled, converted, from Telecallers, from field visits, Hot, Mediocre, Cold) that filter the list; search; each demo with the client,
  phone, category, temperature, call status, requirements, the lead's source ("Telecaller – Crocodial" / "Sales Executive – Field Visit"
  and who), the Crocodial summary, the latest field visit, the outcome and why the demo is theirs. Actions: View lead, Call history, Field
  visit, Business research (the existing research workspace), Join (when there is a meeting link), Manage (Demos › Scheduled, where the
  outcome is recorded). Filters only read.
* **Crocodial › Assigned clients** (`AssignedClientsCallsPanel`, `public.ba_assigned_calls`): Crocodial calls to the clients assigned to
  them, by anyone, apart from **My calls** (their own calling). Call history of one client: `public.ba_contact_crocodial`. Crocodial stays a
  read-only periodic sync; a client with no Crocodial link says so.
* **Me › My availability** (`MyAvailabilityPage`).

## Lifecycle and sync

The stored demo statuses are unchanged (`SCHEDULED`, `RESCHEDULED`, `COMPLETED`, `CANCELLED` plus `ba_contacts.demo_status`); the three
dashboards name them the same way through `private.demo_lifecycle`: Scheduled, In progress, Completed, Follow-up required, Converted, Not
interested, Rescheduled, Cancelled, Customer did not attend.

* A real change of a lead's temperature, call status, lead status or follow-up date (trigger `customers_ba_touch`) bumps the hand-over
  (`ba_contacts`, on Realtime) and writes a note on the client's timeline, so the Business Associate's open pages reload without a refresh.
  Saving without a change does nothing. A status change never books, cancels or moves a demo.
* A demo's outcome (trigger `ba_demos_tell_source`) is told once to the Sales Executive who booked it or added the field lead, as the
  Telecaller already was (20270327000100), without telling anyone twice.
* The Sales Executive sees the temperature, the demo and the Business Associate on Leads I added (`field_lead_my_added`, extended).

## Duplicates

`private.lead_duplicate_of` finds an open lead (Lead or Potential) of the same department with the same phone number (last 10 digits, as
Crocodial matching does). `telecaller_lead_save` and `field_lead_quick_create` refuse a **new** lead with such a number and say whose lead it
is (a retry of the same quick-add request still returns the lead it made). `GET /demo-pipeline/lead-duplicates?phone=` lets a form check
first. Ownership is never moved automatically.

## API

| Route | Function |
| --- | --- |
| `GET /demo-pipeline/demos/:id/allocation` | `demo_allocation_get` |
| `GET /demo-pipeline/leads/:id/demo` | `lead_demo_status` |
| `GET /demo-pipeline/availability?from&to&baId` | `ba_availability_get` |
| `PATCH /demo-pipeline/availability/weekly` | `ba_availability_weekly_save` |
| `POST /demo-pipeline/availability/blocks`, `PATCH`/`DELETE /demo-pipeline/availability/blocks/:id` | `ba_availability_block_save` / `_delete` |
| `GET /demo-pipeline/board?filter&search&page&pageSize` | `ba_demo_board` |
| `GET /demo-pipeline/contacts/:id/crocodial` | `ba_contact_crocodial` |
| `GET /demo-pipeline/assigned-calls?from&to&page&pageSize` | `ba_assigned_calls` |
| `GET /demo-pipeline/lead-duplicates?phone` | `lead_duplicate_check` |

Schemas: `shared/validation.ts` (block "Demo allocation and Business Associate availability"); types: `shared/contracts.ts`.

## Before the migration is run

The code deploys first. Until the migration is run the new routes answer with the database's "function not found" error, shown on the new
screens; booking, the existing Demos pages and Leads I added keep working (the new fields are optional), and the booking dialog simply does
not show the allocation reason. A Sales Executive's **Schedule demo** is refused by the old booking rules (Telecallers and the MD
only) until the migration is run, with the database's message.

## Tests

* `supabase/tests/demo_allocation_availability_test.sql`: department rule, ranking, allocation record and who sees it, availability
  (hours, blocks, the booked-demo guard), board, duplicates, the triggers, and the refusals for each role.
* `supabase/tests/api_integration.test.ts` (block "Demo allocation and Business Associate availability").
* `supabase/tests/ui_ba_availability.test.mjs` (browser), `supabase/tests/ba_nav.test.ts`, `supabase/tests/ui_ba_navigation.test.mjs`.

## Known limits

* Crocodial is read only and synced periodically; nothing in the CRM writes to Crocodial, and no Crocodial status is turned into Hot /
  Mediocre / Cold.
* "Skills" for ranking are the existing per-product skills (`ba_product_skills`, mandatory) and languages; there is no separate free-text
  skill list.
* The calendar grid shows 7 am to 10 pm; time outside still counts and is listed under "Your entries".

## Appointo V1 (migration `20270423000100`)

The demo-booking module is called **Appointo** (design: `docs/superpowers/specs/2026-12-08-appointo-design.md`; plan and audit:
`docs/superpowers/plans/2026-12-08-appointo-implementation.md`). It reuses everything above: no new table, booking API, calendar or
Crocodial connector. What changed:

* **Hybrid allocation.** Four people stay separate: the lead owner (`customers.owner_id`), the client's Business Associate (the
  relationship BA, `ba_contacts.assigned_to`), the presenter (`ba_demos.assigned_to`) and the booker (`ba_demos.booked_by`; a field lead's
  creator is `field_visit_lead_routes.created_by`). A **returning client** (the contact already has a completed demo) gets their own
  Business Associate as presenter when that person is eligible for the product, speaks the language (or nobody eligible does) and is free
  (`private.demo_preferred_ba`, ranked first by `private.demo_pick`). Otherwise the best free eligible Business Associate presents, and the
  client stays with their Business Associate, who is notified (`BA_DEMO_PRESENTED_BY_OTHER`). The allocation reason says which case it was.
* **Eligibility on every path.** `private.demo_ba_eligible`: an active Team Member Business Associate of the client's department with the
  product skill. `private.demo_candidates` no longer short-cuts to the holder of a hand-over (that let a Sales Executive be matched). The
  Business Associate's own form (`ba_demo_save`) refuses a holder who is not a Business Associate ("Only Business Associates give demos"),
  and checks the same availability as a booking (working hours, blocks, Sundays and holidays, other demos with their buffer), after the
  original overlap check.
* **Buffers.** An existing demo occupies `[start − gap, end + max(gap, product buffer))`; a demo without a product has no buffer.
  `private.demo_rematch` checks with the buffer too.
* **Idempotency.** A key repeats a booking only for the same booker and the same lead; any other reuse is `CONFLICT`.
* **Interpreter only when confirmed.** When nobody eligible speaks the client's language, `demo_book` refuses with "Confirm that you will
  interpret" unless `p_interpreter_confirmed` is true (the Book demo dialog has a checkbox; the button stays disabled until it is ticked). The
  9-argument `demo_book` replaces the 8-argument one; the API sends the new argument only when it is true, so booking works before the
  migration (without the check).
* **Reassignment.** `ba_contact_reassign` moves only the upcoming demos the old holder presents, and only when the new Business Associate
  gives the product and is free; the rest stay with their presenter (event `REASSIGN_KEPT`, counted as `demosKept` in the answer and the
  audit). A demo another Business Associate presents is not touched.
* **The presenter's access.** The presenter opens the client read only (`presenterOnly: true`, no quotations or scope documents), its
  Crocodial calls and its business research, while the demo is upcoming and for 14 days after it started. A cancelled demo gives nothing,
  and a reassignment of the client after the demo ends it (`private.demo_presenter_of`).
* **Who presents, everywhere.** The Telecaller's My appointments shows "X presents · client's BA Y" when they differ (`presenter` on the
  demo JSON); a Sales Executive's **Appointo › My appointments** lists the demos of the leads they added (`field_lead_my_added` with status
  `DEMO`), with the time, presenter, status and meeting link.
* **Google calendar.** For a booking, a connected Google calendar that cannot be read counts as busy for the window
  (`googleBusy(..., { onError: 'busy' })`); before, it counted as free.
* **Crocodial call-only imports.** A call, remark or follow-up stored by the sync bumps `ba_contacts.updated_at` of the linked clients (one
  statement-level trigger per table and event, set-based), so the Business Associate's pages that listen to `ba_contacts` refresh.
* **Menus.** The workspace is **Appointo** (address `/demos` unchanged). Business Associate tabs: To schedule, Upcoming (was Scheduled),
  History (was Done), All handovers, Board, Dashboard, My availability (moved from Me; `/availability` still opens it). Telecaller:
  Appointo › My appointments (was My bookings). Sales Executive: Appointo › My appointments (with the hand-over tabs for one who held a
  hand-over).

Before the migration is run: bookings work as before (no interpreter check), My appointments falls back to the page's leads that have a
demo, the presenter is not shown (the fields are optional), and the legacy form keeps its old checks.

Rollback: re-run, in the Supabase SQL editor, the previous definitions of the functions this migration replaces (each one names the migration
it otherwise follows), `drop function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean)` after restoring the
8-argument one from `20270419000100`, and drop the six `crocodial_ext_*_touch_ba_*` triggers. The `REASSIGN_KEPT` event kind can stay.

Tests: `supabase/tests/appointo_hybrid_allocation_test.sql` (eligibility, preference and fallback, buffers, keys, interpreter, legacy form,
presenter access and its end, reassignment, Crocodial wake-up, refusals for other departments and roles), the Appointo checks in
`supabase/tests/api_integration.test.ts`, `ui_book_demo.test.mjs`, `ui_ba_navigation.test.mjs`, `ba_nav.test.ts`, `tc_nav.test.ts`.

Known limits (Appointo V1): an alternate presenter's pages are not woken by a Crocodial call-only import (Realtime delivers a
`ba_contacts` row only to whoever may read it under RLS, which is the client's Business Associate); they refresh on focus or reload. The
failing-calendar-is-busy rule has no unit test (it needs a fake Google and a service client); it is one line in `googleBusy`.

### Appointo: booked from a Crocodial "Scheduled" status (migration `20270423000200`)

A lead whose Telecaller sets a chosen "Scheduled" status in Crocodial is booked by the sync through the same `demo_book`, as that Telecaller,
at the follow-up time saved in Crocodial. Every rule above applies (allocation, availability, skills, language, workload, department, locks).
Missing details or a time that is not free are never guessed or forced: the Telecaller completes them from My Demos. Details:
`docs/CROCODIAL_INTEGRATION.md` ("Scheduled → automatic demo booking").

### Running the Appointo migrations

Run `20270423000100_appointo_hybrid_allocation.sql`, then `20270423000200_appointo_crocodial_scheduled.sql`. Both build on earlier
migrations, above all `20270419000100_demo_allocation_and_ba_availability.sql`, and the second on `20270422000100_demo_ready_ba_own_lead.sql`
(it keeps that migration's Business Associate own-lead step; do not run `20270422000100` again after it). Each Appointo file first checks that these are there. If one is
missing it stops before changing anything, with the message "needs these migrations to be run first", naming the files. To see the
state beforehand, run `supabase/diagnostics/appointo_prerequisites_check.sql` (read only).

## Choosing the Business Associate, and Demo Ready on the Telecaller's Appointo (migration `20270426000100`)

**Why.** A lead marked "Demo ready" in Crocodial is handed to a Business Associate of the Telecaller's department (`private.ba_pick_for`,
`docs/CROCODIAL_INTEGRATION.md`). When the department has no eligible Business Associate (an active Business Associate with a department; for
a booking also with the product), the step closed the change as `NO_BA` and nobody was told, so the lead reached no Business Associate dashboard
and the Telecaller saw nothing. In the test environment this was the cause: the only Business Associate had no department. The department
rule is unchanged (it is the scope rule); a Business Associate must be put in the department through Employees by an admin or Department Head,
and given the product in Appointo › Business Associates.

**What changed.**

* `public.demo_ba_options(lead, service, language)`: the Business Associates who could present this lead's demo, the same pool as the
  allocation (active Business Associates of the **lead's** department with the product, speakers first), ranked like the hybrid allocation.
  An empty pool says why (the lead has no department, the department has no Business Associate, or none demos the product).
* `public.demo_slots_for_ba` / `public.demo_book_for_ba`: the free times of the chosen Business Associate only, and the booking goes to them
  after the same checks, inside their lock (eligible, free with the product buffer, daily limit). A busy or ineligible choice is refused
  (`CONFLICT` / `VALIDATION_ERROR`), never swapped for somebody else. `public.demo_slots` and `public.demo_book` keep their argument lists and
  answers; all four call one core (`private.demo_slots_core`, `private.demo_book_core`), so the rules cannot drift apart. Re-running an earlier
  migration that redefines `demo_book` or `demo_slots` cannot create a second function with the same name.
* The booking dialog (`BookDemoDialog`) has a **Business Associate** field once the product is chosen: one eligible Business Associate is
  chosen for the booker; with several, "Best free match (the system chooses)" stays the default. The browser only proposes; the database
  decides. Before the migration is run the field is not shown (the options route answers `unavailable`).
* Appointo › My appointments (Telecaller) shows **Demo Ready, not scheduled yet**: the Telecaller's leads in status Demo Required (Crocodial
  "Demo ready" or the CRM's "Demo required") without a booked demo, with the Business Associate and the time since. **Schedule demo** opens the
  booking. The lead becomes Demo Scheduled only when a booking is made; the hand-over keeps the lead id, and the Business Associate already sees
  the lead in their "To schedule" list.
* A Crocodial Demo Ready closed as `NO_BA` (not a preview) notifies the lead's owner once (`CROCODIAL_DEMO_READY_NO_BA`, Sales category).

**API.** `GET /api/demo-pipeline/leads/:id/business-associates?serviceCode=&language=`; `baId` (optional) on
`GET /api/demo-pipeline/leads/:id/slots` and `POST /api/demo-pipeline/leads/:id/book`.

**Tests.** `supabase/tests/appointo_choose_ba_test.sql` (the pool, refusals for another department, no product, busy, a Telecaller as
presenter; idempotency; one demo and one client per lead; the `NO_BA` notice once and not in preview); the choose-BA block of
`supabase/tests/api_integration.test.ts`.

**Not in this change (known limits).** The three-option demo status (Demo Ready / Scheduled / Done) and the extra lead views and date filters
asked for in the integration request are not built here: the demo lifecycle has more states (rescheduled, cancelled, no-show, follow-up) and
the demo incentive depends on "Completed with the authorised person present", so collapsing it needs the owner's decision.

## Appointo, the Telecaller's workspace (migration `20270426000300`)

The Telecaller's **Appointo › My appointments** page lists every lead of theirs that has a demo status. It reads the same lead, Business
Associate contact (`ba_contacts`) and demo (`ba_demos`) rows the Business Associate works on. Nothing is copied, so no duplicate can appear.

* **Cards:** Demo Ready Leads, Pending Assignment, Assigned, Scheduled (upcoming), Completed, Cancelled (`telecaller_appointo_metrics`).
  A card sets the matching filter.
* **Table columns:** Lead ID, Customer, Business, Contact, Department, Call status (the Crocodial disposition), Demo Ready date, Call remarks
  (the latest Crocodial remark, else the hand-over note), Business Associate, Demo date and time, Assignment status, Demo status, Action.
  The call status and the demo status are separate fields.
* **Assignment status:** *Assigned* once a demo is booked (Scheduled, Confirmed, Rescheduled, Completed, No-show, Follow-up), or an upcoming
  booking exists. Otherwise it is *Pending assignment*. The rule is `private.tc_assignment`.
* **Filters** (`telecaller_appointo_list`): demo status, assignment status, Business Associate (the client's BA or the presenter), date range
  (IST, the demo's date, else the status change), and search (name, business, phone or lead id). Bad values are refused:
  `VALIDATION_ERROR` from the database, 422 from the API.
* **Assign Business Associate** opens the usual booking (`BookDemoDialog` with `assign`). It offers only the lead's department's eligible
  Business Associates (`demo_ba_options`); the first one is the recommendation, with upcoming demos and this week's load. The free slot is
  reserved atomically by `demo_book_for_ba` (one booking per idempotency key).
  * Customer requirements, Telecaller remarks (pre-filled) and additional notes are sent as the booking note, at most 1000 characters.
  * "Send to Business Associate" books the demo; the presenter is notified by the existing booking notification.
* **Who sees it:** the Telecaller only (`private.require_telecaller`). Another Telecaller sees none of these leads, a Business Associate is
  refused, and `anon` has no execute.
* **Crocodial My leads** (`croc_leads`) gains `crm`: the linked CRM lead id and its demo status, Business Associate and time. Only a LINKED or
  PROTECTED link names the CRM lead. A link in conflict (for example `OWNER_CONFLICT`) may point at someone else's lead, so it names none.
  Crocodial stays read-only: nothing is written back.
* **Before the migration is run:** the API answers the older list and cards. The new filters are ignored (`filtersApplied: false`), and
  the new columns show "-".

Known limits (not built here):

* Offline (in-person) demo mode: a booking made in Appointo is online (Google Meet).
* A Telecaller cannot reschedule; the Business Associate does.
* The Business Associate's statuses map to the existing ones: started = In progress, no-show = Customer not available, and the end-of-demo
  form records Completed or Follow-up required.

## Appointo for a Sales Executive, and the demo request source (migration `20270502000200`)

A Sales Executive (a Team Member of a Sales team with no Sales sub-role) sends their own lead to Appointo. It goes the same way as a
Telecaller's lead: the same tables (`ba_contacts`, `ba_demos`), the same booking (`demo_book` → `private.demo_book_core`), the same hybrid
allocation and the same notifications. There is no second engine, no fixed pairing between a Sales Executive and a Business Associate, and
no copy of the lead.

* **Send to Appointo** sits next to Call and WhatsApp in Sales Pipeline › My Leads › lead details, and on each eligible row of the My Leads list.
  It calls `se_lead_send_to_appointo` (`POST /demo-pipeline/leads/:id/send-to-appointo`).
  * Refused unless the caller is a Sales Executive and owns the lead (`FORBIDDEN` / `NOT_FOUND`).
  * Refused unless the lead is still a lead (`CONFLICT`) and is in the caller's department (`FORBIDDEN`).
  * The lead becomes Demo Ready (`ba_contacts.demo_status = DEMO_REQUIRED`). It is handed to the least-loaded eligible Business Associate of the
    same department (`private.ba_handover_eligible`), never to the sender. A department with no Business Associate gets a clear
    `VALIDATION_ERROR`.
  * The owner, the creator and `lead_source` are unchanged, and the lead stays in My Leads and in the pipeline.
  * Pressing again returns `alreadySent: true` and changes nothing. The row is locked and the contact is unique per lead. A lead whose last demo
    was cancelled can be sent again.
  * Once sent, the button reads **View in Appointo**. The state comes from `se_appointo_status` (`GET /demo-pipeline/appointo/status?ids=`, at
    most 100 leads, the caller's own only). It answers `enabled: false` to anyone else, so the shared pipeline screens need no role check.
* **The Sales Executive's Appointo** (`se_appointo_list`, `GET /demo-pipeline/appointo/mine`) lists their leads in Appointo: sent, added in the
  field or booked by them. It filters by the three Appointo statuses and has a search.
  * **Schedule demo** on a Demo Ready lead opens the usual booking (`BookDemoDialog` with `salesExecutive`): product, language, date, free slot,
    customer requirements and additional notes. The Sales Executive does not choose the Business Associate: the hybrid allocation does.
  * A taken slot is refused and the other free times stay offered, as for a Telecaller.
  * Before the migration is run, the page shows the demos of the leads added in the field, as before (`unavailable: true`).
* **The three Appointo statuses** (`private.appointo_status`):
  * Demo Ready: Demo Required, Pending or Proposed.
  * Demo Scheduled: an upcoming booking, or Scheduled, Confirmed or Rescheduled.
  * Demo Done: Completed, or Follow-up after a completed demo.
  * The detailed statuses (cancelled, no-show, follow-up, rescheduled) are kept and still shown. The Business Associate's Assigned Leads filters
    by the three statuses (`ba_assigned_leads_by_source`), the Telecaller's My Demos has the same three buttons over its status filter, and the
    Sales Executive's page has the three tabs.
* **Demo request source.** When a contact enters Demo Required, the trigger `ba_contacts_demo_request_stamp` records who asked (the signed-in
  person, else the lead owner), when, and their kind (`demo_requested_by`, `demo_requested_at`, `demo_request_source`: TELECALLER,
  SALES_EXECUTIVE, BUSINESS_ASSOCIATE or OTHER).
  * The record stays on the contact, so it survives a reassignment. It never replaces the lead's own source: `request.leadGeneration` gives
    the channel (Field Visit, Crocodial, Sales Pipeline) and the recorded `lead_source`.
  * The Business Associate's Assigned Leads and Demo dashboard show it as a badge (Telecaller violet, Sales Executive teal) with the requester.
    The lead's view shows the full details: requester, designation, department, original lead creator, booked by, request and scheduled
    times, presenter and status.
  * Both pages filter by **All Sources / Telecaller / Sales Executive**, independently of the status filter. The filter is applied in
    `ba_assigned_leads_by_source` and `ba_demo_board_by_source`. The older functions keep their arguments, and the API calls the new ones only
    when a filter is chosen, so the pages work before the migration is run.
  * Contacts from before the migration fall back to the Telecaller, the first booker or the hand-over person.
* **Notifications** (with no polling: the screens reload on Supabase Realtime `notifications`):
  * The Business Associate's booking notice names the booker and their role: "New demo scheduled for Royal Salon by QA Sales Member —
    Sales Executive: … Please review the appointment and customer requirements in Appointo."
  * The Sales Executive who asked for the demo, or owns the lead, is told when it is scheduled, rescheduled, completed or cancelled (entity
    `se_lead`). The notification opens their Appointo on that lead. A booker is never told about their own booking.

Tests: `supabase/tests/appointo_sales_executive_test.sql` (database), `appointo_sales_executive.test.ts` (unit), and the "Appointo: Sales
Executive send to Appointo" block of `api_integration.test.ts`.

## Demo Meet link (20270430000100)

An online demo gets its Google Meet link on the **presenting Business Associate's own Google Calendar** a few seconds after it is booked.
Reassigning the demo to another Business Associate (same department, as before) deletes the old event and creates one on the new BA's
calendar, with a new link. The client is not a Google guest: the CRM sends the client the confirmation, the new time, the new link or the
cancellation (by e-mail when the client has an address; WhatsApp follows in a later change). The details are in
`docs/MEETINGS_GOOGLE_CALENDAR.md` ("Demo Meet link on the Business Associate's own calendar").
