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

- the time is within their working hours, in their own time zone. These are the Meetings working hours; with none set, Mon–Sat 10:00–18:00 applies;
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

## Still to come (later pull requests)

- **Phase 3, during the demo:**
  - Start / End taps;
  - the 5-minute scheduled run, which needs the Worker's 5-minute cron;
  - the overrun prompt and automatic re-matching of the next demo;
  - the "starts late" notice;
  - handing a demo back;
  - no-shows;
  - the interpreter's incentive share;
  - suggested demo lengths from real durations.
- **Phase 4:**
  - telecaller performance by the MD's headline metric, with peer groups by language and region;
  - BA metrics;
  - the language gap report.
