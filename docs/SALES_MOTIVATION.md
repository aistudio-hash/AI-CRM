# Sales Motivation & Performance Notifications

Status marks: **verified** (seen running in the test named), **decision**, **known limit**. Design and the decisions taken: [SALES_MOTIVATION_ARCHITECTURE.md](SALES_MOTIVATION_ARCHITECTURE.md).
Stages: **1 foundation (this)**, 2 facts and rules, 3 employee Notification Center, 4 Super Admin settings and leaderboard, 5 scheduled summaries and push.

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

* Nothing earns points or sends a notice yet: stage 2 adds the facts (calls, demos, follow-ups, conversions), the triggers and the 5-minute evaluation.
* `occurred_at` on an event is the time the activity is credited to (the caller's `at`), `created_at` is when it was recorded.
* Not run: the live database or `test:worker`.
