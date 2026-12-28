# Sales Motivation & Performance Notifications

Status marks: **verified** (seen running in the test named), **decision**, **known limit**. Design and the decisions taken: [SALES_MOTIVATION_ARCHITECTURE.md](SALES_MOTIVATION_ARCHITECTURE.md).
Stages: 1 foundation, 2 facts and rules, **3 employee Notification Center (last section)**, 4 Super Admin settings and leaderboard, 5 scheduled summaries and push.

## Stage 1: the foundation (migration `20270608000100_sales_motivation_foundation.sql`, database only)

Nothing a user can see changes. No trigger, no cron and no screen use these tables yet, and the system is **switched off** (`sales_motivation_settings.enabled = false`).
Safe to run twice; run by the owner in the Supabase SQL editor; it does not depend on `20270606000100`.

### Tables (RLS on, no grant to any user role: every access is a `security definer` function)

| Table | Holds |
| --- | --- |
| `sales_motivation_settings` | one row: on/off, quiet hours (default 21:00 to 09:00 India), daily limit of notices (default 4), cooldown (default 60 min), push switch, email switch (**cannot be on**: no template or sender approved), length of a "successful" call (default 60 s) |
| `sales_motivation_targets` | per Sales role and metric: daily and monthly value, effective dates, history. The Telecaller **call** target is refused here: it stays in `telecaller_targets` (one truth, leave-adjusted) |
| `sales_motivation_rules` | the points rules, seeded with the suggested values: daily call target 20, each 5 extra calls 5, a demo 5, 5 demos in a day 25, all follow-ups done 10, a qualified lead 5, a conversion 30. The Super Admin changes points, threshold, daily limit, roles and on/off; the kind of a rule is fixed |
| `sales_motivation_points` | the **ledger**: one row per award or reversal, unique `dedupe_key`, **append-only** (an update raises, even for the database owner; a mistake is a reversal row), a row is reversed at most once |
| `sales_motivation_events` | every notice-worthy event with a unique `dedupe_key`; `SENT` ones point to their `notifications` row, `SUPPRESSED` ones say why (quiet hours, daily cap, cooldown) |

### Who is eligible (`private.sm_role_of`, verified in test 142)

An **active** **Team Member** of a **Sales** team who is a Telecaller, a Business Associate, a Business Partner, or a Sales Executive (no Sales role). Never: Support,
Technical, Accounts, HR or any non-Sales team member; Team Leads and Department Heads (they are viewers, decision of the architecture report); Influencer and Visit Sales;
a suspended account; the Managing Director.

### The writers (private; no user role can call them)

* `sm_award(profile, rule, day, source, ref, dedupe_key)`: nothing when the system is off, the person is not eligible, the rule is off or not for their role, the rule's
  daily limit is used up (a reversed award frees its place), or the same activity was already awarded.
* `sm_reverse(dedupe_key)`: takes an award back once, when its activity stops being valid. Works while the system is off, so the ledger stays true.
* `sm_emit(profile, kind, category, metric, day, dedupe_key, title, body, points, link, at)`: records the event, then writes the person's notice unless held back:
  **quiet hours** (reminders and targets), the **daily cap** (everything except an achievement that earned points) or the **cooldown** (same kind and metric within the cooldown, not for
  achievements). Quiet hours, the day and the cooldown run on the India clock whatever the session time zone. An achievement at night reaches the bell with `data.quiet = true`, so
  stage 5 sends no push for it (the push is queued by `sm_emit` itself, and never in the quiet hours).
* **The trap this avoids:** `private.notify` / `notify_once` silently drop a notice whose recipient is the signed-in user. A motivation notice is about the person's own action, so
  `sm_emit` inserts the `notifications` row itself (type `SM_<KIND>`, no actor). Test 142 shows `private.notify` sending nothing and `sm_emit` sending the notice for the same person.

### The Super Admin's functions (public; each refuses everyone but the Managing Director with `FORBIDDEN`)

`sales_motivation_settings_get / _set(jsonb)`, `sales_motivation_targets_list(history)`, `sales_motivation_target_set(role, metric, daily, monthly)` (a change closes the old row the
day before; a change on the day it began edits it), `sales_motivation_target_end`, `sales_motivation_rules_list`, `sales_motivation_rule_set(code, jsonb)`. Every change is validated
(`VALIDATION_ERROR`) and written to the audit log (`SM_SETTINGS_UPDATED`, `SM_TARGET_SET`, `SM_TARGET_ENDED`, `SM_RULE_SET`). Points already awarded keep the value they had.
There is no API route or screen for them yet (stage 4).

### Separate from money (verified)

No foreign key joins these tables to incentives, payments, salary or a wallet; the test checks it. Points are not paid anywhere.

### Tests: `supabase/tests/sales_motivation_foundation_test.sql` (142, 124 checks)

Eligibility of every role and every excluded team; nothing written while off; every refusal (Department Head, Team Lead, employee, visitor); validation of each setting, target
and rule field; target history; award limits, duplicates and reversals; the append-only ledger; notices to the signed-in person, duplicates, daily cap, cooldown and quiet hours
(also in a UTC session); the India day and month boundaries; off-switch behaviour; no direct table access or writer call for an employee or the Managing Director.

### Known limits

* (Stage 1 alone earned nothing: stage 2 adds the facts, the triggers and the 5-minute evaluation.)
* `occurred_at` on an event is the time the activity is credited to (the caller's `at`), `created_at` is when it was recorded.
* Not run: the live database or `test:worker`.

## Stage 2: facts and rules (migration `20270609000100_sales_motivation_engine.sql`, plus one line in the Worker's 5-minute run)

Needs the stage 1 migration. Still **switched off** until the Super Admin turns `enabled` on: while off, every function returns at once and writes nothing (verified, test 143
section 1: a demo and a hand-over while off earn nothing and write no notice). Safe to run twice; no data is changed or deleted; no table is added.

### Where each number comes from (decisions taken in the architecture report; everything is read from the table that owns it)

| What | Source | Rule |
| --- | --- | --- |
| Telecaller calls | `crocodial_ext_calls` through the approved Crocodial mapping (the attribution `private.tc_calls` uses, on the India day) | outgoing calls; "successful" = connected and at least `successful_call_seconds` (default 60). Incoming, unmapped and withdrawn (`missing_since`) calls never count |
| Telecaller call target | `telecaller_targets` (`private.tc_target_for`) | no target (or no call yet) = no progress notice, never a made-up number |
| Valid demo (Business Associate, Sales Executive) | `ba_demos` | `COMPLETED`, the authorised person attended, and not a no-show; the same rule the incentives use. Counted on the India day the demo started |
| Qualified lead (Telecaller) | `ba_contacts` | a lead handed over to a Business Associate with the Telecaller recorded on it |
| Conversion | `customers.lifecycle_stage` LEAD/POTENTIAL to ONBOARDING/CUSTOMER, only when Sales acquired the lead (`acquisition_division`, fixed when the lead is created) | credited to the owner **and** to the Telecaller on the hand-over; once per person and lead |
| Follow-ups, Telecaller | `crocodial_ext_followups` planned for the day and marked done | all planned for today are done |
| Follow-ups, Business Associate and Sales Executive | `lead_pitch_history.follow_up_at` today on the person's open leads | answered by a later pitch entry with a real note (at least 10 characters) |
| Monthly revenue | `deal_amount` of the leads the person owns that became customers this month, against a `REVENUE` target of the role | one notice at 50%, 80% and 100% |

### When it runs

* **At the moment it happens** (AFTER triggers, never block the action; a failure writes `SM_ERROR` to the audit log, as the incentives do): a demo (`ba_demos`), a hand-over
  (`ba_contacts`) and a conversion (`customers.lifecycle_stage`). A demo that stops being valid (cancelled afterwards, unattended, no-show) **reverses** its points, and the 5-demos
  bonus when fewer than five valid demos remain; when it becomes valid again the points come back once.
* **Every 5 minutes** (`public.sales_motivation_run`, `service_role` only, called from `/internal/attendance/reminders`, behind the switch): the call milestones of the
  Telecallers whose calls were synchronised in the last 20 minutes (50%, 80%, the target with its points, each block of extra calls), and the "all follow-ups done" check of
  everyone who has follow-ups planned today. Bounded: at most 500 Telecallers and 1,000 people per run and a time budget, so a late run catches up on the next.
  Calls arrive with the Crocodial sync, so call notices are as fresh as the last sync, not real time (known limit of the source).
* Every award and notice carries a dedupe key with the person and the India day, so running the job again, twice, or late changes nothing (verified).

### The ledger refinement

`sm_award` now counts an activity as awarded only while its newest award is **not reversed**; a new award after a reversal is stored under `<key>#<n>` so the ledger keeps every
step and the unique key still prevents a double award. `sm_reverse` reverses the newest standing award of the key.

### Tests: `supabase/tests/sales_motivation_engine_test.sql` (143, 53 checks) and an API check

Off-switch; qualified lead, with no Telecaller and with a Support employee; scheduled, cancelled, unattended and no-show demos earn nothing; a valid demo, saving it again, reversal and
re-award, no-show and clearing it; four and five demos and the bonus, and its removal; a Support employee earns nothing; conversion of an owner and a Telecaller, a later stage
change, a Support-acquired lead, a Sales Executive; revenue notice only with a target; calls (incoming, unmapped, withdrawn and not-connected ones), 50%, 80%, the target, extra calls,
replays of the job; follow-ups for both sources (two letters is not a note); the runner refused to a signed-in Super Admin and to nobody; off-switch again. The API check proves the
5-minute run reports `DISABLED` when off, evaluates when on and still returns the attendance counts.

### Known limits (stage 2)

* Quotations are not evaluated yet: the architecture report left open what "sent" means (`ba_quotations` FINAL, or a published `quotation_proposals`); decided with the owner before it is added.
* A Sales Executive has no demo table of their own: a demo they hold in `ba_demos` as `assigned_to` counts; if Sales Executives record demos elsewhere, that source is added later.
* Business Partner is still not evaluated (its workflow does not exist yet).
* Only a person's own activity earns points: nothing is awarded to a Team Lead or Department Head.
* The employee Notification Center, the Super Admin screen, the leaderboard, the daily/weekly/monthly summaries and push are stages 3 to 5.
* Not run: the live database.

## Stage 3: the employee Notification Center (migration `20270609000200_sales_motivation_center.sql`, API, one section of the Notification Center page)

Needs stages 1 and 2. Read-only for the employee, except "mark as read" on their own motivation notices. Nothing is shown until the Super Admin switches the system on.

### What the employee sees

On the existing **Notification Center** page (every dashboard already has it; the Telecaller, Business Associate and Sales Executive dashboards use it), above the ordinary list, a
**Sales motivation** section appears **only** for an eligible person while the system is on (verified in the browser test: not for anybody else, not when off, not when the migration
is not run, not when the summary cannot be read):

* **Points**: today, this week (Monday to Sunday, India), this month, in total. A line says points are recognition, not salary, wallet or incentive money.
* **Progress** against today's and this month's targets, by role. A metric with no target shows the number and "No target set", never a made-up percentage.
  Telecaller: calls (target = the existing `telecaller_targets` call target), successful calls, follow-ups, qualified leads today, customers won this month.
  Business Associate and Sales Executive: demos, follow-ups, customers won, revenue won this month.
* **Notices** with the filters **All, Unread, Achievements, Targets, Reminders** (with counts), five to a page; clicking an unread one marks it read; "Mark motivation notices read".
* **Points history** (expandable): the person's own ledger, newest first, reversals shown as "Reversed: ..." with negative points.
* Motivation notices (`SM_*`) are ordinary notifications, so they also show in the bell and the general list, category **Sales**.

### The database functions (public, `authenticated`; **none takes a person's id**, so nobody can ask for another person's data; verified in test 144)

| Function | Answers |
| --- | --- |
| `sales_motivation_me()` | `eligible`, `enabled`, `role`; when eligible and on: points (today, week, month, total), unread counts by kind, progress. Not eligible (Support, Technical, Accounts, HR, Team Lead, Department Head, the Managing Director) or off: only the first three |
| `sales_motivation_notices(filter, page, pageSize)` | the person's own `SM_*` notices, newest first; filter `ALL`, `UNREAD`, `ACHIEVEMENT`, `TARGET`, `REMINDER` (case-insensitive); page size 1 to 50; anything else is a `VALIDATION_ERROR` |
| `sales_motivation_mark_read(id?)` | marks one own notice read (`NOT_FOUND` for somebody else's, for an unknown one, and for an ordinary non-motivation notification), or all the person's unread motivation notices; returns how many changed |
| `sales_motivation_points_history(page, pageSize)` | the person's own ledger with the rule name |

A person can still read their earlier notices when the system is switched off (they are theirs); the screen simply hides the section.

### The API (`/api/v1/sales-motivation/me/...`, all for the signed-in person)

`GET /me`, `GET /me/notices?filter&page&pageSize`, `PATCH /me/notices/:id/read`, `POST /me/notices/read-all`, `GET /me/points?page&pageSize`. Strict query schemas (an unknown
parameter such as `employee=` is a 422). Before the migration is run the API answers "not eligible" and empty lists instead of an error, so the code deploys first.

### Tests

`supabase/tests/sales_motivation_center_test.sql` (144, 51 checks): off-switch, who is eligible, points by period and a reversal, history paging, every filter, the unread counts, mark
read (own only, one and all, ordinary notifications untouched), progress against targets for a Telecaller and a Sales Executive, validation, no profile-id parameter, anonymous refusal.
`supabase/tests/ui_sales_motivation.test.mjs` (53 checks, desktop and phone): the cases above in the browser. API checks in `api_integration.test.ts`.

### Known limits (stage 3)

* The section is part of the shared Notification Center page: there is no separate menu entry. A person who opens another page does not see motivation numbers except through the bell.
* "Customers won" and revenue use `customers.stage_changed_at` in the month (the same rule as the stage 2 revenue notice): a customer who moves from onboarding to customer later in the
  month moves with it. A Business Partner has no progress yet.
* The Super Admin settings screen and the leaderboard are stage 4; summaries and push are stage 5 (below).

## Stage 4: the Super Admin settings and the leaderboard (migration `20270613000100_sales_motivation_admin.sql`, API, two screens)

Needs stages 1 to 3. **Read-only functions only**: the migration writes nothing, creates no table and changes no earlier function. The settings screen reuses the stage 1 functions.

### What people see

* **Managing Director, Settings → "Sales motivation"** (Automations workspace): the on/off switch (a confirmation each way), quiet hours, notices a day, minutes between notices, the length of a
  successful call, push on/off, e-mail shown as "Not available yet" (no switch; the API refuses `emailEnabled: true`), the **targets** of each role (only what the engine measures; a role with no
  target shows no percentage; setting one starts today and keeps the old one in the history; "Business Partner: not evaluated yet"; the Telecaller's daily call target stays in the Telecaller
  targets) and the **points of each activity** (points, threshold, at most a day, active, roles). Anybody else who reaches it is told it is the Managing Director's.
* **Leaderboard** for three people, each with their own scope **decided in the database** (`sm_scope_people`): the Managing Director (Rankings tab group "Motivation leaderboard"): everybody in Sales;
  a Sales Department Head (Team workspace): their department; a Sales Team Lead (Team menu): their team. Nobody else (members, Support, clients) can call it (403).
  Filters: Today, This week (from Monday), This month, Custom range (at most 93 days, the future is clamped to today), department (Managing Director only) and role.
  Columns: rank, employee, role, department, points, calls, demos, customers won, target %. Plus totals, top performers, department-wise performance, achievements (today, week, month and the last
  days), notices sent / held back / unread, and a collapsible **Notice delivery** list (All, Sent, Held back with the reason Quiet hours / Daily limit / Cooldown, Unread).
  An employee's **points history** opens under their row (outside the caller's scope it is `NOT_FOUND`).
* Only a name, a role, a department and numbers are returned: no e-mail, phone or salary (checked in the SQL, API and browser tests).

### The database functions (public, `authenticated`)

| Function | Answers |
| --- | --- |
| `sales_motivation_leaderboard(period, from, to, department, role, page, pageSize<=50)` | the ranked page, `total`, and `scope` COMPANY / DEPARTMENT / TEAM |
| `sales_motivation_overview(period, from, to, department, role)` | totals, notices, achievements, by day, departments, by role, top 5 |
| `sales_motivation_person_points(profile, page, pageSize)` | one person's ledger, only inside the caller's scope |
| `sales_motivation_deliveries(from, to, status, page, pageSize)` | the notice events (SENT / SUPPRESSED + reason, read or unread), last 7 days by default, at most 93 |

Private helpers: `sm_scope_people` (the one place the scope is decided: Managing Director all or one department; Department Head their own department and only if it covers Sales; Team Lead their
direct reports), `sm_period`, `sm_check_filters`, `sm_board_rows` (set-based: no per-row function calls over a growing table), `sm_range_percent` (target % only for the rows of the page).

How the numbers are counted: points from the ledger by India day; calls from `crocodial_ext_calls` joined to the approved employee mapping in force at the time of the call (outgoing, connected,
the latest mapping only, so a call is never counted twice); demos from `ba_demos` (COMPLETED); customers won from `customers.stage_changed_at`. Target %: Telecaller = calls divided by the sum of
the daily call targets over the period; Business Associate and Sales Executive = demos divided by the sum of the daily demo targets; Business Partner or no target = none.

### The API

`GET/PATCH /api/v1/sales-motivation/settings`, `GET/POST /targets`, `POST /targets/end`, `GET /rules`, `PATCH /rules/:code` (Managing Director only, 403 for the rest) and
`GET /leaderboard`, `GET /overview`, `GET /employees/:id/points`, `GET /deliveries` (Managing Director, Department Head, Team Lead). Strict schemas; before the migration is run the API
answers "not set up in the database yet" (422), so the code deploys first.

### Tests

`supabase/tests/sales_motivation_admin_test.sql` (145, 101 checks): who may call, the three scopes (including a Support-function head and another department), numbers, periods, filters and
paging, overview, person points, deliveries, nothing written. The API block in `api_integration.test.ts` and `supabase/tests/ui_sales_motivation_admin.test.mjs` (98 checks, desktop and phone).

### Known limits (stage 4)

* The milestone percentages (50, 80, 100) are not configurable yet; the settings show the points, limits and targets.
* Target % counts calendar days (no holiday or leave adjustment). A Business Partner is not evaluated.
* "Notice delivery" showed the in-app notice only; stage 5 adds the push outcome of each notice.
* The leaderboard ranks by points in the period; ties share the order of the names.

## Stage 5: push, the daily reminder and the weekly and monthly summaries (migration `20270614000100_sales_motivation_summaries.sql`, the Worker run, two settings)

### What people get

* **Push** for every motivation notice that reaches the bell, to the person's active devices (the 10 newest), unless push is switched off or the notice is written in the quiet hours (then
  it is in the app only). A notice held back by the daily limit or the cooldown is not pushed. A reminder or a target notice is valid for 3 hours, an achievement for 24; after that the
  push service is not asked any more. Tapping the push opens the CRM (there is no deep link to the Notification Center yet).
* **Daily reminder** at the reminder time (default 17:30 India time, always outside the quiet hours; the run accepts it up to 3 hours later), once a day, only to a person who still has
  something open: a Telecaller below the call target (and what reaching it earns) or with Crocodial follow-ups pending; a Business Associate or Sales Executive below the demo target or
  with pitch follow-ups pending. Nothing is sent to somebody on target with nothing pending.
* **Weekly summary** on Monday from 09:30 for the week before (Monday to Sunday): calls or demos, points earned, and the share of the target. **Monthly summary** on the 1st from 09:30
  for the month before, with customers won and the revenue against the monthly target for a Business Associate or Sales Executive. Nothing is sent to a person who did nothing in the period.
* Summaries are achievements with no points; a reminder is a Reminder. They follow the same rules as every other notice (daily limit, cooldown, recipients: Telecaller, Business
  Associate, Sales Executive; never Support, Technical, Accounts, HR, a Team Lead or a Department Head). A summary never shows a personal rank. E-mail stays off.

### Settings (Managing Director)

`reminderTime` (HH:MM, refused when it falls inside the quiet hours, and the quiet hours cannot be changed over it) and `summariesEnabled` (the switch of the reminder and both summaries;
the system switch and the push switch still apply). Both are on the Sales motivation settings screen.

### The database

* `sales_motivation_schedule_run(p_now)` (service role only): three bounded batches (about 300 people each), skips with `DISABLED`, `SUMMARIES_OFF` or `QUIET_HOURS`. `sales_motivation_schedule_log`
  (job, period, person, outcome NOTICE / NOTHING_DUE / FAILED) makes a second run in the same day, week or month write nothing, and a person who failed is logged and the rest go on.
* `sm_emit` now also queues the push (`notification_deliveries`, kind `SALES_MOTIVATION`, tag `sm-<event id>`); `sm_summary_rows` is the set-based number builder (test 146 checks it equals the
  leaderboard's numbers for the same people).
* `sales_motivation_deliveries` carries `push: { devices, delivered, waiting, failed }` for each notice, read through the tag. The Managing Director's "Notice delivery" list shows it.

### The Worker

The existing 5-minute run (`POST /internal/attendance/reminders`) calls the scheduled run after the call and follow-up check, then sends up to 30 queued pushes within 7 seconds (the
delivery step of the attendance reminders ran earlier in the same call). Before the migration is run the new part reports `MIGRATION_NOT_RUN` and nothing else changes.

### Tests

`supabase/tests/sales_motivation_summaries_test.sql` (146, 64 checks): off / summaries off / quiet hours / outside the window, reminder text per role and nobody when nothing is due, push per
device and in no excluded case, delivery counts, weekly and monthly texts with the leaderboard's numbers, repeats and late runs, the daily limit, settings validation, who may run it. The API
block in `api_integration.test.ts` and the browser test `ui_sales_motivation_admin.test.mjs` (102 checks).

### Known limits (stage 5)

* A notice written by a trigger (a demo, a conversion) is pushed at the next 5-minute run, so up to 5 minutes late.
* The milestone percentages and the weekly / monthly send time (09:30) are not configurable. A person who joins mid-period gets a summary for the part they worked.
* The reminder uses the time the run is called: if the Worker run is down for more than 3 hours after the reminder time, that day's reminder is skipped.
* E-mail is still off; a Business Partner is still not evaluated.

## Stage 6: a tapped push opens the Notification Center (no migration; service worker and two dashboards)

* `public/sw.js` gives every push whose tag is `sm-<event id>` (the tag stage 5 sets, also used to read the delivery status) the address `/?open=notifications`, whatever address the server
  sent. Tapped with the CRM closed, it opens the CRM on that address; tapped with the CRM open, it posts `open-notification-center` to the window.
* `src/components/notifications/notificationCenterEvents.ts` reads the address (once, at the first render, before the layout cleans it) and the message. The **Telecaller** dashboard and the
  **Business Associate / Sales Executive** dashboard (the only places a motivation notice goes) open their Notification Center page, which holds the Sales motivation section.
* **Why by tag and not by the push address:** nothing in the database changes, so there is no migration to run, and pushes already queued by stage 5 (address `/`) open the right page too.
  A device that still has the old service worker opens the CRM home (or Attendance, when it is already open) until its worker updates on the next page load.
* Tests: `supabase/tests/sales_motivation_push_open.test.ts` (12 checks: the address, the message, the worker in a sandbox, other pushes unchanged), and checks in `ui_tc_navigation.test.mjs`
  and `ui_ba_navigation.test.mjs` (address and message, Telecaller, Business Associate and Sales Executive).
* Known limit: the page opens on the Notification Center, not on the one notice that was tapped.

## Stage 7: demo targets for Business Associates, the morning message and the new-target message (migration `20270617000100_sales_demo_targets.sql`)

### Demo targets

* **Where:** Telecaller Performance > **Demo targets** (HR, the Sales Department Head and the Team Lead already have that page), next to the call targets.
* **Who sets them (decision of the owner: the same people as the call targets):** the department's head, its CEO, HR leadership and the Super Admin (`private.tc_can_manage`). A Team Lead reads
  what applies to their team. A Business Associate sees only their own number, as progress in their Notification Center.
* **For whom:** a department, a Sales team or one Business Associate. The person's own target counts first, then the team's, then the department's, then the one number for the role that the Managing
  Director sets on the settings screen (unchanged). A target starts today or later; the old one ends the day before and stays in the history. Removing one brings the next wider one back.
* `sales_motivation_demo_targets` (RLS on, no grant). `private.sm_demo_target_for(person, role, day)` is the one answer to "what is the demo target"; progress, target percentages (leaderboard, summaries)
  and the evening reminder read it. Days before a target started keep the target of then. A Sales Executive still has the role's number only.
* Functions: `sales_motivation_demo_targets_list()`, `_demo_target_set(jsonb)`, `_demo_target_end(uuid)`. The department that is checked is looked up from the team or the person, never taken from the request.
  API: `GET` and `POST /api/v1/sales-motivation/demo-targets`, `POST /api/v1/sales-motivation/demo-targets/:id/end`.

### What people get

| Message | Who | When |
| --- | --- | --- |
| Progress: "2 of 4 demos done. Halfway there, keep going!" | Business Associate with a target | at each completed demo of today: great start, halfway, almost there, target completed (once a day), beyond the target. Points and the five-demos bonus are as before and stand in the same notice |
| "Good morning! Today's target is 80 calls. You can do it!" | Telecaller and Business Associate with a target | once a day at `morningTime` (default 10:00, up to 2 hours later), on working days, not on approved leave that covers the morning. Under the switch of the reminder and the summaries |
| "Your new daily target is 4 demos, starting today. You can do it!" | those to whom the new target applies | when a call or demo target is set or changed. Not for a number they already have and were last told. In the quiet hours nothing is sent; the morning message follows |

* The Telecaller's progress notices (halfway, almost there, completed, beyond) are those of stage 2, unchanged.
* **Decision:** the new-target message ignores the cooldown and takes no place in the daily limit, so that a corrected target never leaves a wrong number as the last thing a person read.
  The morning message counts in the daily limit (default 4) like any other.
* The message is written by triggers on the target tables (`telecaller_targets`, `sales_motivation_demo_targets`, `sales_motivation_targets`), so every way of setting a target is covered. A failure is
  written to the audit log (`SM_ERROR`) and never stops the target from being saved.

### Tests

`supabase/tests/sales_demo_targets_test.sql` (147, 105 checks): the refusals (Business Associate, Team Lead, Support, another department's head, also with their own department id sent along), validation, which
target applies, history, each progress text, points unchanged, the new-target message and when it stays silent, the morning message (leave, half days, Sunday, holiday), the setting, grants. An API block, and the
browser tests `ui_telecaller_performance.test.mjs` and `ui_sales_motivation_admin.test.mjs`.

### Known limits (stage 7)

* A target removed sends no message: the next morning message (or the progress) shows the number that applies then.
* A demo entered today for an earlier day keeps the text of stage 2; it is not counted against today's target.
* If the 5-minute run is down for the 2 hours after the morning time, that day's morning message is skipped.

## Notices about the performance score (migration `20270701000100_sales_performance_notices.sql`)

80% and 100% of a monthly target, the personal best and a better week than the one before: described in [SALES_PERFORMANCE.md](SALES_PERFORMANCE.md), stage 7. Kinds `MONTH_TARGET_80`, `MONTH_TARGET_DONE`,
`PERSONAL_BEST`, `SCORE_UP`; no points. The best score and the better week belong to the `summariesEnabled` switch, the monthly targets to the main switch.
