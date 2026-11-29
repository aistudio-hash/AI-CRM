# Design: Global client demo pipeline (telecaller → Business Associate)

Status: approved in conversation on 2026-11-29 (owner). Part 3 of 3. A project: built in several pull requests (see Phases).

## Intent

A telecaller, anywhere in the world, is on a call; the client says "just show me the demo". The telecaller books a Business Associate (BA)
demo **during the call**; the BA runs it; when it is completed the demo incentive is split between the telecaller and the BA (existing
rule, credited to both Wallets). This must work for **thousands of remote telecallers**, clients in many **languages and time zones**, and
give a **fair performance** measure - a long-term system, not a stop-gap.

## What the owner decided

1. **The system matches the BA** (not the telecaller): the telecaller gives the client's language, time zone, product and preferred times;
   the CRM offers the earliest slots across every suitable BA and books instantly; the least-loaded BA gets it; a BA can hand a demo back.
2. **No BA speaks the client's language** → the **telecaller joins the demo as interpreter** (their share set by the CEO), **plus a language
   gap report** (demos needing interpreters, leads waiting, by language and country) to guide hiring.
3. **Overruns**: realistic slot lengths + buffer; the BA taps Start / End; when a demo runs into the BA's next demo, the next demo is
   **re-matched automatically** to another free BA at the same time; if nobody is free the client is told it will start late, with a
   one-tap reschedule.
4. **Performance headline = demos completed successfully** (completed with the authorised person present), as a **setting the MD can
   change** (the owner will discuss with the MD). Show rate, demos booked, calls and demo → sale are shown alongside, not ranked.
5. **Payouts stay India-only (rupees, Razorpay) for now**; international payouts are a separate future project, but **earnings get a currency
   column now** so the door stays open.

## Goals

- Booking a demo takes **under a minute** while the client is on the phone; slots are shown in the **client's local time**.
- **No double booking**, even with thousands of telecallers booking at once.
- Work is **spread fairly** across BAs; a BA is never booked outside their working hours, on leave/holidays, over a Google Calendar event,
  or over their daily demo limit.
- An overrunning demo never makes the next client wait silently.
- Every step leaves a record (booked, reminded, started, ended, outcome, handed back, re-matched, interpreter) - the basis for performance.
- Language and region are first-class data for people and clients.

## Non-goals

- International payouts / multi-currency wallets (decided: later project).
- Automatic lead distribution to telecallers by language (recommended as the next project once language data exists; not part of this one).
- Call recording / quality scoring of calls (Crocodial does not provide dispositions or quality in the stored calls).
- AI live translation (the interpreter is a person; captions may be used informally).

## Anti-goals

- Two telecallers booking the same BA slot.
- A client receiving times in the wrong time zone (DST included).
- Telecallers ranked against peers in a different language market.
- A missing data source (sync delay, no mapping) making someone look like a low performer.
- Telecallers "farming" bookings that never happen (the headline counts completed demos only).

## Current state (what this builds on)

- **Meetings engine** (`20270101000500_meetings_google_calendar.sql` and later): `meeting_host_settings` (time zone per host),
  `meeting_availability` (weekly working hours), Google Calendar free/busy (`server/meetings/google.ts googleBusy`), `meetings` (with time
  zone, mode, Meet link), `private.mtg_lock_host` (advisory lock per host - the double-booking guard), reminders (24 h / 1 h), guest mail
  outbox, guest private links (cancel / accept a proposed time).
- **BA**: `ba_contacts` (one per lead: `lead_id → customers`, `telecaller_id`, `assigned_to` = the BA), `ba_demos` (SCHEDULED /
  RESCHEDULED / COMPLETED / CANCELLED, `authorised_person_attended`), mirrored into `meetings`.
- **Incentives**: `DEMO_COMPLETED` rules pay the participants (`private.ba_demos_incentives` → `private.earn_event('DEMO_COMPLETED', …,
  [BA, telecaller])`), reversed if the demo is un-completed; Wallet shows them.
- **Telecaller performance** (`20270312000300_telecaller_performance.sql`): Crocodial calls, weekly targets × working days (leave, holidays),
  PRELIMINARY / FINAL weeks, "not evaluated" when data is missing.
- **Scheduled runs**: the Cloudflare Worker cron (daily today; a 5-minute schedule is needed for overrun detection and reminders - see
  Phase 3).
- **Missing**: languages, country and time zone for people and for clients; BA product skills; demo lengths per product; real demo start/end.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Build on the CRM's Meetings engine**; matching in the database | Reuses hours, time zones, Google busy and the per-host lock; one system, one set of permissions and records | **Chosen** |
| An outside scheduling product (Calendly-style) via API | Polished booking pages, but no language rules, fairness, incentives or permissions; per-seat cost for thousands of telecallers; matching still to build | Rejected |
| A separate scheduling service (own server + queue) | Only pays off far beyond thousands of bookings a day; a second system to run and keep in sync | Rejected (revisit only if booking volume outgrows Postgres) |

## Design

### Data

- **People** (`profiles`, or a `staff_locale` table if profiles should stay lean - builder's call): `languages` (array of
  `{code: ISO 639-1, level: NATIVE|FLUENT|WORKING}`), `country` (ISO 3166-1 alpha-2), `timezone` (IANA). BAs' working hours keep living in
  `meeting_availability` / `meeting_host_settings`; their time zone is the same field.
- **BA skills**: `ba_product_skills (ba_id, service_code, active)` - which products a BA can demo. Set by the BA's Department Head.
- **BA capacity**: `ba_capacity (ba_id, max_demos_per_day default 6, min_gap_minutes default 0)`.
- **Clients** (`customers`): `language` (ISO 639-1), `country`, `timezone` (IANA; pre-filled from the phone number's country code, editable
  - countries with several zones are asked).
- **Demo settings per product**: `demo_product_settings (service_code, duration_minutes, buffer_minutes default 15, suggested_duration
  computed from history)`; set by the CEO / MD.
- **Demo record**: keep `ba_demos` as the demo; add `service_code`, `language`, `client_timezone`, `booked_by` (telecaller), `booked_via`
  ('PIPELINE'), `interpreter_id` (telecaller when interpreting), `started_at`, `ended_at`, `handed_back_from` (previous BA), `rematch_count`,
  `late_notice_sent_at`, `no_show` (CLIENT | BA | null), `idempotency_key` (unique, from the browser, so a double tap books once).
- **Demo events**: `ba_demo_events (demo_id, kind, actor, at, data)` - BOOKED, REMINDED, STARTED, ENDED, RUNNING_LONG, HANDED_BACK,
  REMATCHED, LATE_NOTICE, RESCHEDULED, CANCELLED, COMPLETED, NO_SHOW. Append-only (trigger like `meeting_events_append_only`).
- **Settings**: `demo_settings` (singleton): `headline_metric` (`DEMOS_COMPLETED` default; also `SHOW_RATE`, `DEMO_TO_SALE`, `DEMOS_BOOKED`),
  `overrun_warning_minutes` (10), `search_horizon_days` (14), `interpreter_share` per department (CEO-set, see incentives).
- **Earnings**: add `currency text not null default 'INR'` to `earnings` (owner decision 5). Wallet keeps showing INR; non-INR is refused at
  withdrawal until the international payouts project.

### Matching and booking (database functions; security definer; permissions inside)

`demo_slots(lead_id, language, service_code, client_tz, window_from, window_to)` → up to N slots (default 10) in the client's time:

1. Candidate BAs: ACTIVE, skill for `service_code`, `languages` contains `language` (any level ≥ WORKING); if none → candidates are all BAs
   with the skill, and each slot is marked **needs interpreter** (the telecaller, who speaks it).
2. For each candidate, free intervals in the window = working hours (their tz) − approved leave − holidays − existing demos/meetings
   (with buffer) − Google busy (fetched by the server for the candidate set and passed in, as meetings already does) − days at capacity.
3. Slots on a 15-minute grid, length = product duration + buffer, honouring a minimum notice (e.g. 30 min).
4. For each slot time, the BA picked is the one with the **fewest demos this week** among those free (tie: fewest today, then longest since
   last demo). The telecaller does not choose the BA.

`demo_book(lead_id, slot_start, language, service_code, client_tz, client_contact, idempotency_key)`:

- caller is a Telecaller (or anyone with that permission later) who can see the lead;
- re-computes the BA for that slot **inside** the per-BA advisory lock (`private.mtg_lock_host`), re-checks freedom and capacity, then
  creates/updates the `ba_contacts` row (lead → BA, telecaller), the `ba_demos` row, the mirrored meeting (Google Meet link through the BA's
  connected calendar), invites the client (email / WhatsApp) **in the client's time zone**, notifies the BA; if the slot was just taken,
  returns `CONFLICT` with fresh slots (the screen refreshes them).
- idempotent on `idempotency_key`.

Scale: candidate filtering by indexed skill + language (GIN on languages); the window is bounded (`search_horizon_days`); the expensive work
is per-request and per-BA lock only (no global lock). Postgres handles thousands of bookings a day comfortably; if volume grows past that,
the matching function can move behind a cache of free intervals without changing the API.

### During and after the demo

- **Start / End**: the BA taps Start demo / End demo (sets `started_at` / `ended_at`, events). Completion keeps the existing rule
  (COMPLETED + authorised person present) → existing DEMO_COMPLETED incentive; the interpreter, if any, is added as a participant with the
  CEO-set interpreter share.
- **Overrun detection** (every 5 minutes, scheduled run): a demo STARTED and not ENDED within `overrun_warning_minutes` of the BA's next demo
  start → push / in-app prompt to the BA: "Running long? Hand over next demo / I'll make it". No answer by 5 minutes before → treated as
  running long.
- **Re-match**: the next demo keeps its time; `demo_book`-style matching for that exact slot excluding the current BA; on success the demo is
  reassigned (`handed_back_from`, REMATCHED event), the client is told the new BA's name, same time and link; on failure the client gets a
  "starts about N minutes late" message with a one-tap reschedule link (existing guest private-link mechanism).
- **Hand back** (BA, any time before start): same re-match path.
- **Learning slot lengths**: nightly, per product, the median and 80th percentile of real durations; shown to the CEO as a suggested
  duration (not changed automatically).
- **No-shows**: BA marks client no-show (or the system marks BA no-show if not started 15 min after start); counted in show rate; one-off
  no-shows do not affect anyone's headline.

### Language gap report

For CEO / MD / HR: per language and country, over a period: demos booked with interpreter, slots requested with no BA available,
leads by language waiting for a demo; trend. Paged; exportable.

### Performance

- **Telecaller headline** = the MD's `headline_metric` (default completed demos) per week; targets via the existing target system (daily ×
  working days); **peer groups by language + region** (country or region set) for ranking.
- Supporting: calls (Crocodial), demos booked, show rate, demo → sale (a sale on that lead within N days of the demo; N = setting).
- **BA**: demos completed, show rate, overruns, hand-backs, demo → sale.
- Reuse the PRELIMINARY / FINAL week model and "not evaluated" rules of `telecaller_performance`.

### Screens

- Telecaller: **Book demo** on the lead (language, time zone, product, preferred window → slot list in client time → Book); "My demos".
- BA: today's demos with Start / End / Hand back / No-show; skills, languages and working hours under Settings (hours = existing Meetings
  settings).
- Department Head / CEO: demo pipeline board (booked, today, running, completed, no-show), reassignment, product demo settings, BA skills
  and capacity, gap report, performance.

### Permissions

Telecaller sees own bookings and their leads; BA sees own demos; Team Lead / Department Head their scope; CEO departments they own; MD all.
Client contact details stay masked where they are masked today.

## Phases (each a pull request with its own plan and tests)

1. **Language, country, time zone** for people and clients; BA skills and capacity; demo product settings; `earnings.currency`.
2. **Matching + booking** (`demo_slots`, `demo_book`, Book demo screen, invites in client time, BA notification).
3. **Run-time**: Start / End, 5-minute scheduled run (needs the Worker's 5-minute cron), overrun prompt, re-match, late notice, hand back,
   interpreter booking, no-shows, slot-length suggestions.
4. **Performance + gap report** (headline setting, peer groups, BA metrics, report).

## Tests

Per phase: SQL (matching respects hours/leave/holidays/Google busy/capacity/skills/language; least-loaded choice; concurrent booking of one
slot - one succeeds, the other gets CONFLICT; DST boundary in client tz; idempotent double tap; re-match keeps the time; interpreter path;
incentive credited once to BA, telecaller and interpreter; headline setting switch), API integration, browser tests for Book demo and the BA
day view at phone width.

## Left to the builder

Exact slot grid and minimum notice values; notification wording; board layout; whether people's locale fields live on `profiles` or a side
table.
