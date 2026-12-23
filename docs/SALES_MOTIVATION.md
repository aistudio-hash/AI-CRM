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
  stage 5 sends no push for it.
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
* The Super Admin settings screen and the leaderboard are stage 4; summaries and push are stage 5.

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
* "Notice delivery" is the in-app notice only; push delivery status arrives with the scheduled summaries (stage 5).
* The leaderboard ranks by points in the period; ties share the order of the names.
