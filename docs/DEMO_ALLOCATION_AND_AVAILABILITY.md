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
