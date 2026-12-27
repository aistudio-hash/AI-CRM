# Demo pipeline: telecaller → Business Associate

Design: `docs/superpowers/specs/2026-11-29-global-demo-pipeline-design.md`.

Migration: `supabase/migrations/20270316000100_demo_pipeline_booking.sql`. It is safe to run twice. This pull request covers **phases 1 and 2**.

## How a booking works

1. A Telecaller presses **Book demo** on a lead while the client is on the call.
2. They choose three things:
   - the product to demo;
   - the client's language;
   - the client's time zone. This is guessed from the phone's country code and can be changed. Countries with several time zones are asked.
3. **Find free times** shows the earliest free times across every suitable Business Associate, in the **client's** time.
4. **Book demo** books one of those times. The Telecaller never picks the BA: the system does.

### Who can give the demo

A BA is a candidate when they are active, the product is among their skills, and they speak the client's language.

- **When no BA speaks the language,** every BA with the product is a candidate. The slot says **"You interpret"**, and the Telecaller joins the demo as interpreter.
- **When the lead already has a BA,** the demo stays with them. One BA per client.

### When a BA counts as free

All of these must hold:

- the time is within their working hours, in their own time zone. These are the Meetings working hours; with none set, the company's default applies (`APPOINTO_SLOTS.md`);
- they are not on approved leave, and the day is not an office holiday;
- they have no other demo or meeting then. The product's buffer and the BA's gap are counted around it;
- they are not busy in their Google Calendar (the server reads this);
- they are under their daily demo limit.

### Which free BA gets it

The least loaded one:

1. fewest demos this week;
2. then fewest today;
3. then the longest since their last demo.

### No double booking

- The booking takes the chosen BA's lock and checks the time again inside it.
- When two Telecallers race for the last free BA, one books and the other gets **"That time was just taken"** with fresh times.
- Every booking carries a key from the browser, so a double tap books once.

### What a booking creates

The demo is the existing Business Associate demo (`ba_demos`). So everything that already works for demos keeps working:

- the BA's calendar and Google Meet;
- reminders;
- the client's invitation;
- the demo incentive when the demo is completed with the authorised person present.

The booking also records:

- the client's language and time zone, on the lead;
- the BA's contact for the client;
- a BOOKED event in `ba_demo_events`, which is append-only;
- a notification to the BA.

## Setup

| Who | Where | What |
|---|---|---|
| Everyone (BA: My Languages) | Demo setup | own languages (native / fluent / working), country, time zone |
| Department Head, CEO, MD | Demo setup → Business Associates | the products each BA demos; demos a day (default 6) |
| CEO, MD | Demo setup → How long each product's demo takes | minutes and buffer (default 45 + 15) |
| MD | Demo setup → Telecaller headline metric | default: demos completed successfully |

Earnings now have a `currency` column (default `INR`). Payouts stay in rupees.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/demo-pipeline/leads/:id` | the form's starting data |
| GET | `/demo-pipeline/leads/:id/slots?serviceCode&language&clientTimezone&from&to` | |
| POST | `/demo-pipeline/leads/:id/book` | body `{ serviceCode, language, clientTimezone, startsAt, idempotencyKey, note }` |
| PATCH | `/demo-pipeline/leads/:id/locale` | |
| GET | `/demo-pipeline/mine` | |
| GET / PATCH | `/demo-pipeline/config` | |
| PATCH | `/demo-pipeline/products/:code` | |
| GET | `/demo-pipeline/business-associates` | |
| PATCH | `/demo-pipeline/business-associates/:id` | |
| GET / PATCH | `/demo-pipeline/locale` | the caller's own |
| PATCH | `/demo-pipeline/people/:id/locale` | |

## During the demo (phase 3, migration `20270317000100_demo_pipeline_runtime.sql`)

### The BA's day

The **Today's demos** panel at the top of the BA's Demo Schedule shows the day in the BA's own time zone and refreshes every minute.

- **Start demo:** available from 15 minutes before the start.
- **End demo:** the BA picks completed or not completed. For a completed demo they also tick whether the client's authorised person attended, which the demo incentive needs. They can add feedback.
- **Client didn't join:** available from the start time. It closes the demo, counts in the show rate, and tells the telecaller.
- **Hand back:** available before the start. Another free BA takes the demo at the same time, and the client gets an e-mail with the new BA's name; the time and the link stay the same. When nobody else is free, the hand-back is refused and says why.

### Every 5 minutes

The check runs with the attendance reminders, on the Worker's existing 5-minute cron.

1. **Running long?**
   - **When:** a demo is still running, and the BA's next demo starts within `overrun_warning_minutes` (default 10).
   - **The prompt:** the BA gets "Running long?" with two answers, *Hand over the next demo* and *I'll make it*.
   - **No answer:** if the BA hasn't answered 5 minutes before the next demo starts, it is treated as running long.
2. **Re-match.**
   - **When it succeeds:** the next demo keeps its time and goes to the least-loaded free BA. The meeting moves to that BA's calendar. The client, the old BA, the new BA and the telecaller are all told.
   - **When nobody is free:** the client gets an e-mail that the demo starts about N minutes late, with their private link to choose another time, and the telecaller is told. This happens once per demo.
3. **BA no-show.** A demo not started 15 minutes after its start is marked as a BA no-show, and the BA and the telecaller are told. Starting it after all clears the mark.

The e-mails and calendar changes from a re-match or a late notice go out in the same run. They don't wait for the daily dispatch.

**Limitation:** the 5-minute run cannot read Google Calendar busy times. It checks the BA's CRM meetings and demos. Booking a demo does check Google.

### Suggested demo lengths

Demo setup shows each product's real demo lengths: the usual length and the length 8 in 10 demos finish within. It uses completed demos from the last 90 days, once there are at least 3. The lengths are never changed automatically.

### API (phase 3)

| Method | Path | Notes |
|---|---|---|
| GET | `/demo-pipeline/day?day=YYYY-MM-DD` | |
| POST | `/demo-pipeline/demos/:id/start` | |
| POST | `/demo-pipeline/demos/:id/end` | body `{ completed, authorisedPersonAttended, feedback }` |
| POST | `/demo-pipeline/demos/:id/client-no-show` | |
| POST | `/demo-pipeline/demos/:id/hand-back` | body `{ reason }` |
| POST | `/demo-pipeline/demos/:id/running-long` | body `{ answer: 'HAND_OVER' \| 'WILL_MAKE_IT' }` |

## Performance and the language gap (phase 4, migration `20270318000100_demo_pipeline_performance.sql`)

### Who sees what

The **Demo performance** page is on these dashboards: the Sales Head / CEO, the Department Head dashboard (for a CEO), the MD, and the sales Team Lead.

| Person | Sees |
|---|---|
| Telecaller | their own figures, at the top of My Demos |
| Team Lead | their team |
| Department Head | their department |
| CEO | the departments they run, plus the language gap report |
| MD | everyone, plus the language gap report |
| HR | everyone, plus the language gap report (through the API; HR's own menu is unchanged) |

### Telecallers (per week, Monday to Sunday)

- **Headline:** the MD's choice in Demo setup. The default is **demos completed successfully**: completed, with the client's authorised person present.
- **Ranking:** within a **peer group** of the same language and country, the telecaller's first language and their country.
- **Alongside the headline:**
  - demos booked;
  - show rate: demos held of those due. A client who didn't join counts against it; a BA who didn't start doesn't;
  - demo → sale: completed demos whose lead became a customer within `sale_window_days` (30, editable by the CEO or MD);
  - calls (Crocodial, from the weekly telecaller performance).
- **Not evaluated:** someone with nothing to count is marked *not evaluated* and isn't ranked. They're never shown as a low performer.
- **Week status:** a week is *preliminary* until it's over, then *final*.

### Business Associates

Per week: completed demos, show rate, demo → sale, demos that ran long, demos handed back, and BA no-shows.

### Language gap report

The report covers the MD, the CEO and HR, for a chosen period (default the last 28 days). Each row is one client language and country, with:

- the demos that needed the telecaller to interpret;
- the searches for demo times in a language no BA with the product speaks (recorded once a day per lead);
- the leads in that language still waiting for a demo;
- how many BAs speak the language.

Each figure is shown against the period before. The biggest need comes first. **Download CSV** gives every row; values that would start a spreadsheet formula are made text.

### API (phase 4)

| Method | Path |
|---|---|
| GET | `/demo-pipeline/performance?role=TELECALLER\|BA&week=YYYY-MM-DD&departmentId&page&pageSize` |
| GET | `/demo-pipeline/language-gap?from&to&page&pageSize` |
| GET | `/demo-pipeline/language-gap/export?from&to` |

## Allocation, availability and the Sales Executive's bookings (migration `20270419000100_demo_allocation_and_ba_availability.sql`)

Same department only, ranking by language, earlier work with the client, business category, workload and round robin, an allocation record
with its reason, the Business Associate's own availability calendar (My availability), the demo dashboard and Crocodial › Assigned clients,
Sales Executives booking demos for the field leads they added, and duplicate checks by phone: `docs/DEMO_ALLOCATION_AND_AVAILABILITY.md`.

## Still to come (later pull requests)

- **The interpreter's own incentive share** (phase 3 follow-up): the interpreter is always the telecaller who booked the demo, and they already earn the telecaller share of the demo incentive. A separate CEO-set interpreter amount needs a new incentive event type.
- **Automatic lead distribution to telecallers by language** (the design's recommended next project, now that language data exists).
- **International payouts** (a separate project; earnings already carry a currency).

## Booking form: business details for the Business Research (20270502000200)

The Telecaller's and the Sales Executive's demo form (`BookDemoDialog`, also the Assign Business Associate form) collects the few details the
**existing** Business Research reads, so the Business Associate does not have to ask the client again. Nothing about the research changes: its
n8n workflow, algorithms, providers and cost controls are untouched, **no research starts automatically** (it runs once per client and is paid;
only the Business Associate's Generate button starts it).

| Detail | Where it is kept | Asked when | Research reads it |
| --- | --- | --- | --- |
| Customer name, contact number, business name | the lead (`customers`) | never (shown) | business name |
| Business category | `customers.business_category` | missing: **required** | yes (picks the engine's business type) |
| City | `customers.city` | missing: **required** | yes (competitor lookup and map search need it) |
| Area / address | `customers.address` | missing: optional | yes |
| Website | the client's profile (`ba_contacts.profile.website`) | missing: optional | yes |
| Instagram | the client's "digital presence" text | missing: optional | no (shown to the Business Associate) |
| Customer requirements | `ba_contacts.requirements` | optional | no (shown to the Business Associate) |

* **Prefill:** `demo_booking_context` returns a `business` block with what the lead already has; the form shows it and asks only for the rest.
  A database without the migration returns none and the form shows nothing new.
* **Save:** `POST /demo-pipeline/leads/:id/business-details` (`demo_business_details_save`), for whoever may book the demo for that lead
  (Telecaller, Sales Executive, Super Admin, the client's own Business Associate). **Only empty fields are filled; a value already there is kept**
  and reported; the website a Business Associate already has stays; requirements and Instagram are added to the text there, never twice. No lead
  and no contact is created. The category and city are required by the database too. The form saves before the booking (a refusal stops it: the
  research runs once, so it must not start from weak details) and again after it, when the Business Associate's client record exists (a failure
  there never undoes the booking).
* **Business Associate:** *Assigned Leads › View Lead* has a **Business details** section and **View Business Research**. The research page
  shows **Business details the research will use** before it is started, and the client's own Business Associate can complete what is missing
  (the same function; nothing is overwritten). An alternate demo presenter reads only (`presenterOnly`) and ownership does not move.
* **Tests:** `demo_business_details_test.sql` (database, including that `ba_research_start` receives the collected values unchanged),
  `demo_business_details.test.ts` (request schema), `ui_book_demo_business`, `ui_ba_business_details`, `ui_ba_research_inputs` (browser).
