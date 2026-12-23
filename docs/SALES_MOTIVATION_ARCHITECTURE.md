# Sales Motivation & Performance Notifications: architecture and database impact report

Status marks: **verified** (read in the code/migrations named), **proposal**, **decision needed**, **not verified**. Written 23 Dec 2026, **before any code**.
Nothing here changes behaviour. Plan format follows `AGENTS.md` §8.2.

## 1. What already exists (reuse, do not rebuild)

| Need | Existing piece | Status |
| --- | --- | --- |
| In-app notice | `public.notifications` (recipient, `type` UPPER_SNAKE, title, body, priority, entity, `data jsonb`, `read_at`); bell with live unread count in every dashboard layout; `private.notify` / `private.notify_once` | verified (`20261006000100`, `20261210000100`) |
| Push to phone/computer | `notification_deliveries` outbox + `push_subscriptions`, sent by `server/automations/notificationDelivery.ts`; `kind` is a closed list (`ATTENDANCE_REMINDER`, `TEST`, `SA_ATTENDANCE`, `COMPANY_NOTICE`, `MEETING`) | verified (`20270208000200`); a new kind needs a migration |
| Scheduling | The Worker's `*/5 * * * *` cron (`worker/index.ts` `runScheduledReminders`) already carries attendance reminders and the Crocodial sync; the daily `30 3` and `0 5` UTC crons run the automations dispatch. No new service needed (ADR 0003) | verified |
| Calls | `crocodial_ext_calls` (synced), attributed to people through approved `crocodial_employee_mappings` and `private.croc_person_at`; `private.tc_calls(profile, from, to)` already returns per-day outgoing / connected / not connected in India days | verified (`20270312000300`) |
| Call targets | `telecaller_targets` (department / team / designation defaults and employee overrides, effective dates, history) with `private.tc_target_for`, and the weekly performance engine with leave-adjusted targets. Managed by HR Head, Sales Department Head, CEO, Super Admin (`private.tc_can_manage`) | verified |
| Demos | `ba_demos` (`SCHEDULED/RESCHEDULED/COMPLETED/CANCELLED`, `assigned_to`, `no_show`, `authorised_person_attended`) with an AFTER trigger already paying incentives (`private.ba_demos_incentives`) | verified (`20261119000100`, `20270119000100`) |
| Follow-ups | `lead_pitch_history.follow_up_at` + later entries (Phase 2 / 4b), `member_follow_ups`, `crocodial_ext_followups` (`done`, `completed_at`), `customers.next_follow_up_at` | verified (tables); which one is "the" follow-up per role is a decision (§6) |
| Leads, stage, won | `customers` + `private.sales_stage_of` (11 stages), `lead_stage_history`, won = ONBOARDING/CUSTOMER acquired by Sales; scoped read model `private.sales_pipeline_rows` (4a, PR #654 merged) | verified |
| Quotations | `ba_quotations`, `quotation_proposals(+versions,+responses)` | tables verified; what counts as "shared/sent" **not verified** |
| Money rewards | `incentive_rules` / earnings ledger (SALE_PAID, DEMO_COMPLETED, VISIT_COMPLETED), paid through Accounts | verified (`docs/SALES_INCENTIVES.md`). **Motivation points stay completely separate** |
| Leaderboard | Super Admin "Performance Leaderboard" is about tasks, reports and HR ratings, not sales activity | verified (`20261221000400`): not reusable for this |
| Roles | Telecaller, Business Associate, Sales Executive (= Sales member with **no** sub-role, never stored), Influencer, Visit Sales, Business Partner (`profiles.sales_sub_role`) | verified (`docs/SALES_ROLES.md`) |

## 2. Findings that change the design

1. **`private.notify` and `private.notify_once` silently drop a notice whose recipient is the signed-in user** (`where p_recipient is distinct from auth.uid()`, verified in `20261006000200` and `20261210000100`). A motivation notice is *about the person's own action* (they just completed a demo), so using either function from a trigger would send nothing. The motivation engine must write its own rows (no actor, or the system as actor) and must have a test for exactly this.
2. **Calls are not real-time.** They arrive with the Crocodial sync (rides the 5-minute cron, itself throttled by `crocodialSyncDue`). "Real-time" for calls means "within one sync", not on the click of the dial button. Demos, quotations and conversions are real-time (trigger on the source table).
3. **A second target table would fork the truth.** The Telecaller daily call target already exists with history and leave adjustment. The engine reads it; it must not store a different number for the same thing.
4. **Business Partner has no dashboard, no workflow and no activity data** (a "not set up yet" page). It cannot be evaluated from real CRM activity today (§6).
5. **Sales Executive has no target table at all**; revenue, conversions and demos come from the pipeline and `ba_demos`/quotations, so their targets are new configuration.
6. **Push `kind` is a check-constrained list**; a new kind must restate the full latest list in a new migration (the last one is `20270208000200`).

## 3. Proposed architecture (one engine, read-only on the sources)

```
 source tables (unchanged)         evaluator (security definer, server-side only)           outputs
 crocodial_ext_calls / mappings ─┐
 ba_demos / ba_quotations        ├─► private.sm_progress(profile, day|month)  ─► private.sm_evaluate(profile, now)
 customers / lead_stage_history  │      (facts per role, India days)               │  1. rules → points ledger rows (idempotent)
 lead_pitch_history / follow-ups ┘                                                 │  2. milestones/reminders → motivation events
                                                                                   │  3. one in-app notice per event (+ push)
 triggers (demo done, quotation, won) ─► sm_evaluate(that person)                  └─► cooldown, daily cap, quiet hours checked here
 */5 cron  ─► sm_run(now): evaluates active Sales employees with recent activity; daily 'reminder' / weekly Mon / monthly 1st by IST clock
```

* **The browser sends nothing that counts.** Employees can only read their own points, events and notices; no function lets a caller write a point, a target or an event. All writes are inside `security definer` functions with `search_path = ''`, called by triggers, the cron path (`service_role`) or the Super Admin's setting functions.
* **Idempotent by construction:** every ledger row and event carries a `dedupe_key` (e.g. `DEMO_COMPLETED:<demo id>`, `DAILY_CALL_TARGET:<profile>:<IST day>`, `PCT80:<profile>:<metric>:<day>`) with a unique index, and is inserted `on conflict do nothing`. Replaying the cron, a retry or a double trigger awards and sends nothing twice.
* **Validity:** points come only from rows in a valid state: demo `COMPLETED` (and, by decision §6, the incentive rule's "authorised person attended"), not `CANCELLED`/no-show; calls from approved mappings, `missing_since is null`, outgoing, with a minimum talk time for "successful conversation"; a conversion only when the existing Won rule says so (acquired by Sales). When a source later leaves the valid state (demo reopened/cancelled, payment reversed) a **reversal row** is added (the ledger is append-only), the same way incentives reverse.
* **Eligibility (never other departments):** an active profile whose department is a Sales department and whose role is Team Member. Heads are *viewers*, not recipients (decision §6). Support, Technical, Accounts, HR and the rest are excluded in the one eligibility function, with a test for each.
* **Time zone:** a "day" is `(ts at time zone 'Asia/Kolkata')::date`, a month starts on the 1st IST, the week starts Monday: the same as `tc_calls`. Tests run with the session time zone set to UTC and to Asia/Kolkata and around midnight.
* **Delivery:** in-app row always; push through the existing outbox with a new kind `SALES_MOTIVATION` (lock-screen-safe text, tag per metric/day so a newer one replaces an older one); email off by default and not built until the owner approves a template and sender.
* **Limits (configurable, Super Admin):** global on/off, quiet hours (default 21:00 to 09:00 IST: no push, in-app only and no reminders), a daily cap per person (default 4 notices), a cooldown per event type, no reminder when the target is already met.

## 4. Database impact

Everything is additive, safe to run twice, run by the owner in the SQL editor, and the code works before it is run (screens show "needs a database update", as the pipeline screens do).

| New table | Purpose | Key constraints |
| --- | --- | --- |
| `sales_motivation_settings` | one row: `enabled`, quiet hours, daily cap, cooldown minutes, `push_enabled`, `email_enabled` (false), `updated_by/at` | single-row check; RLS on, no grants |
| `sales_motivation_targets` | per sales role and metric: daily and monthly value, `effective_from`, `ended_at` (a change closes the old row: history). Telecaller **calls** are *read from `telecaller_targets`*, not stored here | unique open row per (role, metric); check values > 0 |
| `sales_motivation_rules` | the points rules: `code`, role(s), metric, threshold, points, `active`, per-rule daily cap, start date | `points` 0..1000; unique active code |
| `sales_motivation_points` | the **ledger**: profile, rule, IST day, points (+/−), reason, `source_type/source_id`, `dedupe_key`, `reverses_id`, `created_at` | unique `dedupe_key`; no update/delete grant; balance = sum |
| `sales_motivation_events` | every notification-worthy event: kind (PROGRESS_50/80/100, EXCEEDED, REMINDER, PENDING_FOLLOWUPS, PERSONAL_BEST, WEEKLY, MONTHLY …), category (ACHIEVEMENT/TARGET/REMINDER), metric, day, `points`, `dedupe_key`, `notification_id`, `suppressed_reason` (quiet hours, cap, cooldown, disabled) | unique `dedupe_key`; indexes (profile, created_at desc) |

* **No separate "delivery history" table:** the in-app notice is the `notifications` row (read/unread already there) and the push outcome is the existing `notification_deliveries` row, joined through `sales_motivation_events.notification_id`. Super Admin's "delivery status" view is a join, not a third copy.
* **Existing tables touched:** only `notification_deliveries` (check constraint gets the new kind, restating the existing five). `notifications` is unchanged: motivation notices use `type` `SM_*` and `data` (`category`, `points`, `metric`, `link`). No change to `profiles`, `customers`, `ba_demos`, `crocodial_*`, incentives, salary or wallet.
* **Indexes:** the unique `dedupe_key`s, plus (profile, day) on the ledger and events and a partial index on active rules. Read paths aggregate in the database; no per-row function calls in a policy or `where` (DATABASE_GUIDE §5).
* **Audit:** every setting, target and rule change goes to `audit_logs` (`SM_SETTINGS_UPDATED`, `SM_TARGET_SET`, `SM_RULE_SET`).
* **Performance budget:** the 5-minute run evaluates only eligible people with activity since their last evaluation, in batches, with a time budget; measured on a scratch database before merging (the live server is a shared 4 vCPU machine).

## 5. Who sees what

| | Employee | Team Lead | Department Head | Managing Director |
| --- | --- | --- | --- | --- |
| Own notices, points, history, progress | yes | yes (if eligible) | no | no |
| Team members' progress and points | no | own team | own department | all |
| Leaderboard | names, role, department, points, calls, demos, conversions, target % **of the scope they may already see** | team | department | all |
| Settings, rules, targets, on/off | no | no | no | **yes** (Super Admin only) |
| Points history and delivery status of anyone | own only | team | department | all |

No salary, phone numbers, lead names or other private data appear in any motivation view or notice text.

## 6. Decisions needed before the build (proposed answers in bold)

1. **Business Partner.** No workflow or activity data exists. **Ship targets, rules and notices for Telecaller, Business Associate and Sales Executive; list Business Partner in the settings as "not evaluated: no workflow yet" and add it when its workflow exists.** Inventing activity for it would break "based on real CRM activity".
2. **Telecaller targets.** **Reuse `telecaller_targets` for calls**; the Super Admin settings screen links to / edits them through the existing function. Monthly = daily × eligible working days (the existing rule), not a second number.
3. **"Successful conversation".** No definition exists. **A connected outgoing call with at least 60 seconds of talk time (configurable).** "Leads generated" = leads the telecaller created that reached a defined status (decision with the existing Telecaller lead statuses).
4. **A valid demo for points.** **`COMPLETED`, not no-show, and "authorised person attended" ticked, the same rule incentives use**, so the two systems never disagree. A scheduled-but-not-completed demo triggers a reminder, never points.
5. **Follow-up completed.** **Telecaller: Crocodial follow-up done; Business Associate / Sales Executive: a later pitch entry or stage move on the lead after the planned date** (the 4b rule). Mixed sources are not summed.
6. **Who gets notices and points.** **Team Members of Sales departments in the four roles above. Team Leads and Department Heads are viewers.** Say if Team Leads should also be motivated.
7. **Defaults.** Points as in your table; quiet hours 21:00 to 09:00 IST; daily cap 4; Sales Executive/BA daily targets start **empty** (no target → no progress notice, not a made-up number) until the Super Admin sets them.
8. **Order with Phase 4c** (lead assigned/reassigned/follow-up due notices). They are different notices on the same bell. **Build motivation first as asked; 4c stays paused** unless you say otherwise.

## 7. Delivery stages (each its own pull request, none breaks existing workflows)

1. **Foundation (database only):** the five tables, eligibility, settings/targets/rules functions with audit, point-ledger and event writers (with the self-notify fix), reversals, SQL tests: every role, every excluded department, duplicate replay, reversal, day/month boundaries in two time zones, RLS/refusals. No trigger, no cron, no screen.
2. **Facts and rules:** `sm_progress` per role from the sources above, the demo/quotation/conversion triggers, the cron evaluator and its Worker hook behind a switch (`SALES_MOTIVATION_ENABLED` via the settings row, off by default), tests with seeded activity, cancelled/invalid cases and the 5-minute replay.
3. **Employee Notification Center:** API (`/sales-motivation/me/*`) + a page and bell integration on the Sales dashboards: list, unread count, mark read / all, history, filters All/Unread/Achievements/Targets/Reminders, points and progress cards, links to the activity. Browser tests at desktop and phone width.
4. **Super Admin "Sales Motivation Settings" + leaderboard:** on/off, targets, points, milestones, frequency, quiet hours, employee/department views, top performers, points history, delivery status; leaderboard with Today / week / month / custom range, department and role filters, scope-limited for Team Leads and Department Heads.
5. **Scheduled summaries and push:** daily reminder, weekly summary (Mon), monthly achievement (1st), the `SALES_MOTIVATION` push kind and its tests; email stays off.

Each stage ends with: typecheck, build, `test:db`, `test:api`, `test:unit`, docs and changelog, and a PR into `main` listing the migration to run.

## 8. Risks

* Notice fatigue or gaming if targets are mis-set: caps, cooldowns, quiet hours, no-target-no-notice, ledger visible to managers, reversals.
* Evaluation cost on the shared server: batch + budget + measured before merge.
* Crocodial lag: notices about calls are only as fresh as the sync; the wording never says "just now".
* Not verified: what "quotation sent" is in `ba_quotations`/`quotation_proposals`; how Sales Executives record a demo (the `ba_demos` table belongs to Business Associates' contacts); the Telecaller lead statuses for "qualified lead". These are confirmed in stage 2 and written back here.
