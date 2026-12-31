# HR dashboard upgrade: confirmation reviews, attendance statement, Telecaller performance, internship reviews

Branch: `claude/hr-dashboard-upgrade`.

Every change extends the existing modules. No second employee, attendance, meeting, call or e-mail system is created.

## Phase 0: what exists today (audit)

| Area | What is there | Where |
| --- | --- | --- |
| Employees | CRM accounts in `profiles`, with role, department, team, `position`, `sales_sub_role` and `hr_sub_role`. HR records live in `hr_employees`, whose `status` is one of `Full-Time`, `Training / Probation`, `Intern` or `Left`. Add-Member details live in `employee_personal_details`, which holds the joining date and date of birth. The single merged view is `private.hr_mail_employees()`. | `20261006000000`, `20261107000100` |
| Probation / confirmation | `hr_probation_cycles` holds one cycle per (employee, joining date). The end date is 6 calendar months from joining. Statuses: PENDING → CONFIRMING (Confirm pressed, e-mail queued) → APPROVED (the confirmation e-mail was sent), plus DISMISSED. The approval page is **Probation Confirmations**. The deciders are the HR head or team head, the employee's Department Head, Department HR or the Super Admin. | `20261107000100`, `20270223000100` |
| Reminder e-mails | `hr_email_events` is the queue. It uses unique event keys, statuses, retries, leases and dry-run / test-recipient modes. `public.hr_schedule_emails()` is the daily planner, and `server/automations/hrDispatcher.ts` sends through the shared provider. Today's reminders: the employee and HR at T-7, then weekly overdue reminders to HR. | `20261115000100`, `server/automations/hrTemplates.ts` |
| Scheduler | `/api/v1/internal/automations/dispatch` runs from Vercel Cron at 09:00 IST (`30 3 * * *`), with a retry pass at 10:30 IST (`0 5 * * *`). pg_cron every 15 minutes is optional. | `vercel.json`, `AutomationService` |
| Paid leave | Credits 2 days a month after an **APPROVED** probation cycle (`effective_date`). It is switched off by policy until HR enables it. | `20261231000200` |
| Internships | No review workflow exists. Interns are `hr_employees.status = 'Intern'` and get no probation cycle. | — |
| Attendance | `attendance_records` holds one row per person and day, with the effective `punch_in_at` / `punch_out_at`. `attendance_events` holds the punch events, `attendance_lunches` the breaks (several per day) and `attendance_correction_requests` the corrections. `biometric_login_at` exists but is never filled. | `20261027000100`, `20261230000400…0700`, `20270205000200` |
| Status rules | `private.attendance_team_rows(date)` gives one status per person: SHIFT_COMPLETED, ON_BREAK, HALF_DAY, LATE (after 10:30), PRESENT, APPROVED_LEAVE, WEEKLY_OFF, HOLIDAY, SHIFT_NOT_STARTED, NOT_PUNCHED_IN or ABSENT. Working days come from `attendance_settings.reminder_days`. Start and end times come from `private.reminder_times`. | `20270212000100` |
| Leave | `leave_requests` holds FULL_DAY or HALF_DAY (MORNING/AFTERNOON) leave and goes through a Department Head → HR chain. Only APPROVED leave counts. | `20261027000100`, `20261225000200` |
| Holidays | **There is no holiday calendar.** The only switch is HR's single "off today" date (`attendance_settings.reminders_paused_on`). | — |
| Shifts | One office day in India time per person, with individual start and end times. **Overnight shifts are not supported** (as documented in ATTENDANCE_MANAGEMENT.md). | — |
| Attendance reports | HR's register and Team attendance cover a **single date** (`attendance_team_overview`). There are no range filters and no export. | `AttendancePage` |
| Excel / CSV | `src/lib/xlsxWriter.ts` writes a single sheet of text cells. `toCsv` and `saveBlob` exist. | — |
| Crocodial | `crocodial_ext_calls` is keyed by (connection, external id), so one provider call is one row. It holds `called_by_ext`, `call_type` (outgoing, incoming, missed, …), `duration_seconds`, `connected` and `call_at`. The caller at the time of the call is `private.croc_person_at` (approved mappings, never names). `crocodial_sync_state` tracks each resource's last complete read. Call dispositions are on leads, not calls, and calls have no campaign. | `20270115…`, `20270304000100` |
| Telecallers | `profiles.sales_sub_role = 'TELECALLER'` (TEAM_MEMBER in Sales). | `20261118000100` |
| Meetings | The `meetings` engine provides kinds, `source_type` / `source_id` mirrors (`private.mtg_mirror`), attendees, `mtg_next_free_slot` (host availability and conflicts), notifications (`mtg_notify_staff`, `notify_once`), Google sync and an e-mail outbox. | `20270101000500`, `20270116000400` |
| Notifications | `private.notify_once(profile, type, title, body, entity, id, data, priority)`, the in-app notification centre, and the AppFeedback toasts and confirmations. | — |
| Hierarchy | A CEO is a DEPARTMENT_HEAD with `is_operations_head`. Scopes use `private.scopes_of` and `private.scope_covers(profile, dept, division)`. Department Head = DEPARTMENT_HEAD of the department. HR staff = `private.is_hr_staff()`. Department HR = `private.department_hr_scope()`. | `DEPARTMENT_SCOPES.md` |

## Problems found

1. The confirmation process is a single "Confirm" click. There are no Department Head, CEO or HR evaluations, no extension, no on-hold and no "not confirmed" outcome.
2. The reminders go out at T-7 to HR only. The Department Head and CEO are never asked for anything.
3. Interns have no review at all.
4. Attendance can only be viewed one day at a time and cannot be exported, so reconciliation with the biometric machine is manual.
5. There are no Telecaller targets and no weekly performance record. Calls exist only as raw Crocodial rows.
6. There is no holiday calendar, so a public holiday shows as an absence.

## Architecture (decisions)

- **One review engine for probation and internship.** `hr_probation_cycles` gains:
  - `cycle_type` (PROBATION | INTERNSHIP);
  - `original_end`;
  - `review_round`;
  - the assigned reviewers (`dh_reviewer_id`, `ceo_reviewer_id`, `hr_reviewer_id`);
  - the decision fields;
  - new final statuses (EXTENDED is a round, not a status; ON_HOLD, NOT_CONFIRMED, COMPLETED, CONVERTED, NOT_CONTINUED).

  The existing unique key (employee, start date) stays, so no second cycle can be opened for the same period.
- **An extension moves the same cycle to the next round.** `review_round + 1` and a new end date. The original end date is kept, the history goes to `hr_review_extensions`, and obsolete queued reminders are marked SKIPPED.
- **Evaluations are stored separately.** `hr_review_evaluations` holds one row per (cycle, round, reviewer role: DH / CEO / HR). Its states are DRAFT, SUBMITTED and RETURNED. Each submission is copied to `hr_review_evaluation_versions`, so revision history is never lost. Assignment changes go to `hr_review_assignments`.
- **Confirming reuses the existing path** (CONFIRMING → e-mail → APPROVED), so paid-leave eligibility and the confirmation e-mails work as before and are never granted twice. Internship outcomes never use APPROVED, so they can never start paid leave.
- **Reminders go through the existing queue** (`hr_email_events`), with new kinds `REVIEW_FIRST` and `REVIEW_SECOND`. The key is `REVIEW_<stage>:<cycle>:<round>:<role>:<recipient>`, which makes duplicates impossible. In-app notifications use `notify_once`.
  - The stage is chosen from the current end date: 5–10 days left → first, 0–4 days left → second. After downtime only the current stage is sent, with the real number of days.
  - The send time is 10:00 IST by default (`crm_settings` key `hr.review_reminder_time`).
- **The attendance day engine** is `private.att_day_rows(from, to, profiles[])`. It is the existing per-day status rule, extended over a date range. It adds holidays, breaks summed per day, net hours and early departure, and it never fabricates a missing punch-out. The statement, summaries, register, export, review summaries and Telecaller working days all use it.
- **The holiday calendar** is `office_holidays`, managed by HR. `private.office_working_day` honours it.
- **Telecaller performance** is calculated from `crocodial_ext_calls`:
  - an eligible call = outgoing, has a provider id, is attributed by `croc_person_at`, and is not a missing-at-source copy;
  - the targets are `telecaller_targets`, with a department / team / employee scope, an effective date and history;
  - `telecaller_weekly_performance` holds one row per (employee, week), PRELIMINARY → FINAL, with an audited recalculation;
  - the review policy is `telecaller_review_policy`, and it is **disabled until management approves the thresholds**.
- **Review meetings** use `meetings` (kind HR_MEETING, `source_type = 'performance_review'`, through `private.mtg_mirror`).
  - When no free slot can be found, a **Pending scheduling** request goes to HR instead of a made-up time.
  - Reports and improvement plans are stored in `performance_review_reports` and `performance_improvement_plans`.

## Roles

| Role | Confirmation / internship reviews | Attendance statement | Telecaller performance |
| --- | --- | --- | --- |
| HR staff (not recruiters) | All cycles. Assign, return, decide (final decision: HR head / team head / Super Admin; Department HR for their department) | All employees, plus export | All, plus targets view, meetings and reports |
| Department Head | Their department's cycles. Submit the DH evaluation | — (existing team attendance) | Their department |
| CEO (Operations Head) | Cycles in their scope. Submit the CEO evaluation | — | Their scope |
| Team Lead | — | — | Their team |
| Telecaller | — | — | Their own figures and meeting invitations |
| Employee | Never sees management reports | — | — |

The database enforces all of this. The screens only follow it.

## Security

- Every function is `security definer` with `search_path=''`. Each table has RLS on and is revoked from anon and authenticated; access goes through the functions only.
- Exports are generated from the same scoped function.
- Each export is audited (who, filters, type, rows) in `attendance_export_log`. No file is stored on the server.
- CSV and Excel cells that start with `= + - @` or a tab are prefixed, to block formula injection.
- Review comments never appear in the employee's notifications.

## Testing

- DB tests: `hr_review_cycles_test.sql`, `attendance_statement_test.sql`, `telecaller_performance_test.sql`.
- API checks for each area.
- Unit tests for the date rules and the export writer.
- A browser test for the new HR pages at desktop and phone width.

## Acceptance criteria

These are the phase requirements of the task. Each is ticked in **Progress** only after it is implemented and tested.

## Risks and open points

- **Holiday calendar:** it is new, and it changes `office_working_day`. A configured holiday stops reminders and stops being counted as an absence.
- **Crocodial data:** call dispositions, campaigns, follow-up calls per Telecaller and quality data are not in the calls the CRM stores, so they are shown as *unavailable*. Calls carry no campaign: the screens offer no campaign filter, the list says so (`campaign.available = false`), and a campaign filter sent to the API is refused with a clear message instead of returning an empty list.
- **Overnight shifts:** not supported by the existing attendance model, and that is unchanged.
- **Biometric reconciliation:** the biometric columns are left blank. `hr_employees.data.biometricId` is read if HR has entered one. Nothing is imported.
- **Automatic review meetings:** off until management approves the thresholds (policy `enabled = false`).

## Progress

### Phase 1: Employee confirmation reviews (migration `20270312000100_employee_review_cycles.sql`)

**Implemented and tested:**

- **Review cycles** on the existing `hr_probation_cycles`:
  - one per employee and period;
  - an extension is the next round of the same cycle, with `original_end` kept and the history in `hr_review_extensions`;
  - obsolete queued reminders are SKIPPED.
- **Reminders:**
  - **T-10 (first) and T-4 (second)** go to HR, the Department Head and the CEO, as e-mail (`REVIEW_FIRST` / `REVIEW_SECOND` in `hr_email_events`) and in-app (`hr_review_notice_log`).
  - The wording is role-specific. The second reminder shows each report's status and acknowledges one already submitted.
  - A cycle found late gets its current stage with the real days left. After downtime only the current stage goes out.
  - A person who is both HR and a reviewer gets a single copy.
  - Reminders go out at 10:00 IST (`crm_settings.hr.review_reminder_time`).
- **Reviewers:**
  - the Department Head is taken from the hierarchy (`head_covers`), the CEO from `operations_owner_for`, else the CEO whose scope covers the department and function;
  - HR reviewer: the HR Department Head;
  - a missing or inactive reviewer is a **configuration issue** shown to HR (once per issue);
  - HR reassigns, and the history is kept in `hr_review_assignments`.
- **Evaluations:**
  - one per cycle, round and role (`hr_review_evaluations`): DRAFT → SUBMITTED; HR can return a report for revision; every submitted version is kept;
  - criteria come from `shared/hrUpgrade.ts` (role-family extras for Telecaller, design, support and accounts); 1–5 or Not applicable;
  - an extension or a "not recommended" needs its reasons and fields;
  - a reviewer sees only their own report; HR and the decision-makers see all.
- **Final decision** (`hr_review_decide`), taken by the HR Department Head / Team Head, Department HR or the Super Admin:
  - Confirm runs the existing CONFIRMING → e-mail → APPROVED path, so paid leave is not granted twice;
  - Extend, Not confirmed (no account change) and On hold (next review date and owner; it comes back to HR on that date);
  - both management reports are required, unless the HR Department Head / Super Admin records an exceptional decision with a documented reason;
  - the old Confirm button refuses a started review unless both reports are in and a decision-maker presses it (it then records the decision).
- **Shared foundation:** the attendance day engine `private.att_day_rows` and the holiday calendar `office_holidays` (HR managed; `office_working_day` honours it).
- **Screens:**
  - HR > **Employee Confirmations** (cards that filter, filters, list, the review page);
  - Department HR's page;
  - Department Head / CEO dashboards > **Employee Confirmation Reviews** (Department Head and Sales Department Head dashboards, CEO included).
  - Reviews open from notifications and from the e-mail link (`/?review=<id>`) over any dashboard.
- **API:** `GET /hr/reviews`, `/hr/reviews/mine`, `/hr/reviews/:id`; `POST /hr/reviews/:id/evaluation|return|reassign|start|decide`; `GET|POST /hr/holidays`.

**Tests:**

- `hr_review_cycles_test.sql`;
- `hr_email_test.sql` and the API "HR automation" checks, updated: HR's 7-day copy became the review reminder, and Confirm comes after the reports;
- the API "reviews API" checks;
- `hr_email_templates.test.ts` (36 checks);
- `ui_hr_reviews` (32 browser checks, desktop and phone).

**Limits:**

- There is no employee-specific probation length beyond extensions, because the CRM has no such field. The policy stays at 6 calendar months.
- Other dashboards (unified, AI Studio, HR heads) reach their reviews through the notifications and e-mail links rather than a menu entry.

### Phase 2: Attendance statement and export (migration `20270312000200_attendance_statement.sql`), verified

**Checked against the brief:**

- presets (Today to This year) and a custom range, both dates included, India calendar, cross-month / cross-year and leap years (`attendance_statement.test.ts`);
- the filters (department, team, searchable multi-select employees that follow the department / team, inactive employees when chosen, designation, employment type, employee status, attendance status, shift), checked again in the database (`attendance_statement_test.sql`);
- the statuses: Present, Absent, Late, Half day, Approved leave, Weekly off, Holiday, Missing punch-out, Early departure and Discrepancy, plus Before joining, In progress / Not started for today and Upcoming (never an absence). A "missing punch-in" cannot occur in the CRM (a Punch Out needs a Punch In), so a scheduled day without a punch is Absent;
- the cards cover the whole filtered set and separate employee-days from unique employees; the detailed columns, the employee summary and the monthly register (with its legend); several breaks a day are summed; a missing Punch Out stays incomplete (no hours);
- the exports (Excel / CSV): detailed, employee summary, monthly register, raw punch events, reconciliation, every filtered row, a header sheet (organisation, range, selection, generated on / by, time zone, legend), real date / time cells, codes kept as text, UTF-8 CSV with BOM, formula-safe cells, blank biometric columns; HR / Department HR only, scoped, audited (`attendance_export_log`), no file kept on the server.

**Fixed:**

- the brief's messages: Apply says "Attendance report generated successfully." (or "No attendance records found for the selected dates."), a failure "Unable to generate attendance report. Please try again.", and a download exactly "Attendance statement downloaded successfully.";
- a **Complete workbook** export (Excel only): Report Summary, Detailed Attendance, Employee Summary, Raw Punch Events and Biometric Reconciliation in one file; each part is fetched as its own export type, so each is in the export log;
- only the latest request fills the table: a slower, earlier answer (another view, sort or page) no longer overwrites it;
- `telecaller_performance_test.sql` runs in `run.sh`; `20270312000100` lists the Phase 3 e-mail kind, so running it again after `20270312000300` does not fail on queued review invitations.

**Tests:** `attendance_statement_test.sql`, `attendance_statement.test.ts`, the API "attendance statement API" checks, `ui_attendance_statement` (desktop and phone, with the messages and the complete workbook).

### Phase 3: Telecaller weekly performance (migration `20270312000300_telecaller_performance.sql`)

**Implemented and tested** (database functions, API, validation in `shared/hrUpgrade.ts`, client `telecallerPerformanceApi` in `src/lib/api/endpoints.ts`, screens in `src/components/hr/performance/`). Every route is one database function that applies the caller's scope (`private.tc_can_view`): a Telecaller sees only themselves; a Team Lead their own team; a Department Head their department; a CEO their scope; Department HR their own department (read only); HR staff and the Super Admin everyone. Out of scope is *not found* (404); in scope without the role is *forbidden* (403).

| Route | What | Who may |
| --- | --- | --- |
| `GET /performance/telecallers` | list and cards: a week, or a range of whole weeks (at most 26, both dates), department, team, Telecaller, category, meeting status; campaign is unavailable (refused); the sync state (not for a Telecaller); the filter choices within scope; the review thresholds for management only. "Evaluated" and the average exclude Not evaluated, Insufficient data, Sync pending, Data pending and Exempt | scoped |
| `GET /performance/telecallers/:id` | profile: daily activity, weekly history, monthly trend, current target and today's remaining calls, the leave / holiday / weekly-off adjustments, reviews, meetings, reports (never to the Telecaller), plans with their weekly tracking (closing remarks never to the Telecaller), action items, follow-up dates | scoped |
| `GET /performance/telecallers/me` | the Telecaller's own figures | a Telecaller (anyone else: 404) |
| `POST /performance/weeks/:id/recalculate` | an authorised recalculation of a FINAL week only, with a reason (before / after kept, audited) | HR, the department's head / CEO |
| `GET / POST /performance/telecallers/targets`, `PATCH /performance/telecallers/targets/:id` | targets with history: a change ends the old row the day before; replacing a target already used by finalised weeks from an earlier date is a conflict | read: HR, Department Heads / CEOs (their departments), Team Leads (their team, read only); write: the department's head, its CEO, the HR Department Head, the Super Admin |
| `GET / POST /performance/telecallers/policy` | the review policy (off by default); the request must say `enabled`; the HR reviewer must be an active HR member | read: management; write: HR Department Head, a CEO, the Super Admin |
| `GET /performance/reviews`, `GET /performance/reviews/pending`, `GET /performance/weeks/:id` | the reviews, HR's Pending scheduling queue, one review with its meeting, participants, report, plan and recalculations | scoped (reports never to the Telecaller) |
| `POST /performance/weeks/:id/schedule`, `/cancel` | schedule or move the review meeting through the existing meetings engine (`private.mtg_mirror`: the same meeting, a new version), cancel it or withdraw a request still waiting; one open review per Telecaller | HR staff |
| `POST /performance/weeks/:id/report` | HR's meeting report: meeting date, participants, gap, employee explanation, observations, department feedback, technical challenges, training, workload, support, expectations, remarks, action items (action, responsible person, deadline), follow-up date, outcome (the brief's nine), attachments as https links; an improvement plan is required for "Improvement plan initiated". Nothing disciplinary is created | HR staff |
| `POST /performance/plans`, `PATCH /performance/plans/:id`, `POST /performance/plans/:id/close` | open (one open plan per Telecaller), update (targets, support, commitments, dates, follow-up; a closed plan cannot change) and close with remarks; audited | HR staff |

**Screens:** HR > Telecaller Performance (weekly list, cards that filter, targets, review policy, one Telecaller's history with the meeting actions, HR's report form with action items, attachments and the improvement plan); the managers' dashboards use the same screen (the database scopes it); the Telecaller's My Call Performance.

**Tests:** `telecaller_performance_test.sql` (scope isolation for Team Lead, Department Head, CEO and Telecaller; filters, target history, policy, recalculation, reviews, reports, plans); the API "telecaller performance / targets / review policy / recalculation / review meetings / review report / improvement plan" checks (each route's success and its 403 / 404 / 409 / 422, Department HR's scope); `ui_telecaller_performance` (desktop and phone).

**Limits:**

- Attachments of the meeting report are references (a name and an https link); there is no file upload for them.
- Department HR's scope is tested in the API test only: the SQL suite re-runs older migrations that clear the Department HR role.
- The screens do not yet offer "change a target from a date" (`PATCH`), the review list / Pending queue page or editing an open plan; the API has them.


## HR-only employee confirmation (migration `20270321000100_hr_only_employee_confirmation.sql`)

Employee confirmations (probation cycles) are now approved by **HR only**. Internship reviews are unchanged (Department Head, CEO and HR reports).
The migration is additive and safe to run twice; it replaces functions only and clears the "reviewer missing" flag on open probation cycles.

**HR > Employee Confirmations** table: Employee | Department | Designation | Type | Joining | Confirmation | Remaining | HR | Status | Confirm.
The Department Head and CEO columns and the "Pending Department Head / CEO reviews" cards are gone from this page (they stay on Internship Reviews).
The employee's name opens the review page, as "View details" did.

**Confirm** (`POST /hr/reviews/:id/confirm`, `{ note? }` -> `hr_review_confirm`):

- Who: the HR Department Head / Team Head, the department's own HR (Department HR) and the Super Admin (`private.rv_can_decide`, the same people who record
  the final decision) **and, since `20270420000100`, every other active member of the HR department except an HR Recruiter (HR Assistants, who are
  Team Members of the HR department: see "HR team members can confirm" below)**. Never the employee. Department Heads of other departments, CEOs, Team Leads,
  Recruiters and ordinary Team Members cannot confirm; the database refuses (`FORBIDDEN` / `NOT_FOUND`).
  The list's `canConfirm` only decides whether the button is shown.
- What: confirms the **existing** record (Pending / Upcoming, Overdue, Awaiting HR decision or On hold) through the existing path: CONFIRMING, the confirmation
  e-mails queued and sent, APPROVED once sent (paid leave follows APPROVED, as before). No new record is created.
- Saved: `approved_by` / `approved_at` (who and when), the decision fields, one `hr_review_decisions` row with `wasOverdue`, `daysOverdue`, `previousStatus` and
  the due date, the audit entry `EMPLOYEE_CONFIRMED_BY_HR` (before / after). `EMPLOYEE_CONFIRMED` stays the audit of the moment the e-mail is sent.
- The joining date and the confirmation due date are never changed. A confirmed employee leaves the Overdue list and can never become overdue again
  (only PENDING cycles are overdue). The Remaining column shows **Completed**, with "Confirmed <date> by <HR person> · N days late" under it (history is kept).
- A second press (double click, retry) changes nothing and returns `duplicate: true`.

**The Employee Confirmations table** (`src/components/hr/reviews/EmployeeReviews.tsx`): Employee, Department, Designation, Type, Joining Date, Confirmation Date,
Remaining, Status, Confirm. There is no separate HR column (Internship Reviews keep theirs). Status reads Overdue, Pending, Upcoming or **Confirmed** (a
record whose confirmation e-mail is still queued already reads Confirmed: HR's decision is what counts). The Confirm column shows:

| Record | Confirm column |
| --- | --- |
| Overdue, Pending (review started or due within 10 days), On hold | **Confirm** button (authorized HR only) |
| Upcoming and more than 10 days away | Not yet due |
| Confirmed | a disabled **Confirmed ✓** |

The button opens "Are you sure you want to confirm this employee?" (Cancel / Confirm Employee), disables itself while the request runs, and on success the
row, the Overdue / Pending / Confirmed cards and any open filter update at once; the list is then reloaded from the server. Viewers who are not allowed to
confirm (`canConfirm` false) see "No access" (it was a bare dash until `20270420000100`); the database refuses them anyway. No migration belongs to this screen change.

**What else changed for probation cycles:** no Department Head / CEO reviewer is assigned (`rv_assign`), reminders go to HR only (`rv_remind`, e-mail wording
"press Confirm in Employee Confirmations"), `hr_review_my_queue` lists internships only (the Department Head / CEO menu entry is now **Internship Reviews**),
`hr_review_save` / `hr_review_reassign` refuse the DH / CEO roles (`CONFLICT`), and neither `hr_review_decide` nor `hr_confirm_probation` waits for those
reports. `hr_confirm_probation` no longer lets the employee's own (non-HR) Department Head confirm; they still see and may close the record as before.
The HR report status reads **Confirmed** once HR confirmed; a started, undecided confirmation reads **Awaiting HR decision**. Earlier Department Head / CEO
reports stay in the database (history).

**Tests:** `hr_review_cycles_test.sql` (HR-only reminders and decisions, the Confirm button on Pending, Overdue and On hold, saved dates, duplicates,
every refusal, no re-overdue after a planner run; the Department Head / CEO mechanics on an internship cycle), `hr_email_test.sql`, and the
"reviews API" checks of `api_integration.test.ts`.

## The HR menu (project 4 of the dashboard simplification)

The owner approved the proposal in `docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md`. The HR Admin Head and the HR
Assistant still use the department sidebar (`Sidebar.tsx`). Its entries are unchanged; `src/components/layout/hrNav.ts` groups them:

* The shared top entries: Attendance, Meetings, Notice Board, Managing Director Availability, Wallet.
* The Dashboard, with no heading.
* **People:**
  * from the proposal: Employee requests, Confirmations, Internship reviews, Paid leave, Employee issues, Team members, Attendance statement
  * placed here by us: HR & Operations, Add member, Access control, Meeting requests
* **Recruitment:** Recruitment management, Recruitment portal, Training.
* **Letters:** NDA, Offer, Experience.
* **Reports:**
  * from the proposal: AI Studio daily reports, Department weekly reports, Telecaller performance, Performance reviews
  * placed here by us: Field visit tracking, Recharge reminder calls
* **Help:** Client notices, Raise an issue, Chat, Notifications.

Phone tabs: Home · People · Recruitment · Letters · Help. Each opens the first entry of its section that the person has; Help opens
Notifications. A tab whose entries the person does not have is left out. Other departments' sidebars are unchanged.

Tests: `hr_nav.test.ts` (every entry in exactly one section) and `ui_hr_shell.test.mjs`.

## HR team members can confirm (migration `20270420000100_hr_team_can_confirm_employees.sql`)

**Problem (verified in the code and the SQL tests; the production profile row of the person who reported it was not read).** On HR > Employee Confirmations the
Confirm column showed a dash for an HR Assistant (a `TEAM_MEMBER` of the HR department, shown as "Team Member"; the report was for Payal Chinchghare) although she
could see every overdue employee. The screen draws the button only when `hr_reviews_list` returns `canConfirm = true`, and three database gates refused every HR
member who is not the HR Department Head / Team Head, Department HR or the Super Admin: `hr_reviews_list.canConfirm`, `hr_review_confirm` (`rv_can_decide`) and
`hr_confirm_probation` (`can_confirm_probation` **and** `rv_can_decide`). Viewing was fine (`rv_can_view` -> `is_hr_staff()`), confirming was not: the screen's own
tests used an HR Assistant as the person who *cannot* confirm.

**Change (owner's decision: HR confirms, directly).** New `private.rv_can_confirm(cycle)` = everything `rv_can_decide` allows, **plus** `private.is_hr_staff()` (an active
member of the HR department who is not an HR Recruiter) for **PROBATION** cycles, never for oneself. It replaces the guard in `hr_review_confirm` and `hr_confirm_probation`
and feeds `canConfirm` (now `is_hr_staff() or department_hr_scope() is not null or HR head`). Deliberately **not** changed: `rv_can_decide` (the final decisions Extend / Not
confirm / Hold and every internship decision stay with the HR heads and the Super Admin), `can_confirm_probation` (close, retry the e-mail, correct the confirmation date),
the e-mail queue, paid leave and the confirmation path itself (CONFIRMING -> e-mail -> APPROVED). Department HR keeps its own department only. The migration is safe to run
twice, deletes nothing, and the code works before and after it (before it, those members see "No access").

Tests: `hr_review_cycles_test.sql` (an HR Assistant confirms an overdue employee: saved with approver and time, leaves the Overdue list, second press changes nothing, one
e-mail, audited; refused: Recruiter, Team Lead, ordinary Team Member, oneself, internships, the final decisions), `hr_email_test.sql` (HR team member approves through the
older `hr_confirm_probation`), `ui_hr_reviews.test.mjs` ("No access"). The suites that re-run `20270321000100` now re-run this migration right after it.

## Extend probation (migration `20270423000300_hr_probation_extend.sql`)

**Need.** HR could only Confirm. Extending a probation meant the full "final decision" form, which the HR team members who confirm do not get. Employee Confirmations now has an
**Extend** column right before **Confirm** (order: Status, Extend, Confirm).

**Who.** Exactly who may press Confirm (`private.rv_can_confirm`: HR heads, Department HR, the Super Admin and, since `20270420000100`, every active HR team member except a Recruiter),
never for oneself, never for an internship. The list's `canConfirm` shows the button; others see "No access". The database refuses everybody else (`FORBIDDEN` / `NOT_FOUND`).

**What the button does** (`public.hr_review_extend(cycle, days, new_date, reason, expected_end)`, API `POST /hr/reviews/:id/extend`). The modal shows the employee, the joining date and the
current end date; the duration is 15 / 30 / 60 / 90 days or a custom date (after the current end, at most 12 months later); the revised end date is calculated; a reason is required.
"Confirm Extension" saves; "Cancel" sends nothing. In one transaction the function:

- moves `probation_end` through the existing engine `private.rv_extend` (round + 1, `original_end` kept, the old reminders and overdue reminders dropped, the next reminders follow the new date);
- writes the **history**: `hr_review_extensions` (old date, new date, reason, who, when) and `hr_review_decisions` (`EXTEND`, details `source: HR_EXTEND`, `wasOverdue`, `days`);
- records the approving HR user (`decided_by`), writes the audit entry `EMPLOYEE_PROBATION_EXTENDED` and the in-app notice to the HR people;
- keeps the cycle `PENDING`: the employee stays eligible for Confirm. Overdue is derived from the new date (`private.rv_overall`), so it disappears when the revised date has not passed and
  stays (with the new number of days) when it has;
- queues **one** e-mail to the employee (`PROBATION_EXTENDED_EMPLOYEE`, key `…:cycle:round`) with the previous and revised dates (the reason stays inside HR). The server sends it at once through the
  same sender as the confirmation e-mail (Resend, dry-run / live as configured); on failure it stays queued for the next automatic run. Nothing is sent twice.

**No duplicates.** `expected_end` is the end date the screen showed. If it moved meanwhile (someone else extended or confirmed) the call is refused with `CONFLICT`. The same person pressing the same
extension again within five minutes gets the first result back (`duplicate: true`) and nothing is written or sent. A confirmed (`CONFIRMING` / `APPROVED`) or otherwise decided employee cannot be
extended (`CONFLICT`).

**Screen.** After an extension the Status column reads **Probation Extended** (until the revised date passes, when it reads Overdue again, as before), the Confirmation Date column shows the new date
with "was <original>", and the Confirm button stays available even when the revised date is more than 10 days away (an extended employee is never "Not yet due"). Confirm itself is unchanged:
Confirmed, overdue removed, confirmation date recorded, no further extension, one confirmation e-mail.

**Rollout.** Run `20270423000300_hr_probation_extend.sql` in the Supabase SQL editor (it adds the e-mail kind to `hr_email_events_kind_check`, redefines the per-cycle sender `hr_email_claim_cycle` to include
the new kind, and adds `hr_review_extend`; safe to run twice, deletes nothing). Before it is run the Extend request fails with a clear error and nothing changes; the rest of the page works.

Tests: `hr_review_cycles_test.sql` (refusals for Recruiter, Team Lead, Team Member, Department Head, Operations Head, the employee, internships, stale date, invalid input; overdue stays overdue after a short
extension and clears after a long one; history, decision log, audit and one e-mail each; duplicate press; Confirm after an extension; extension after confirmation refused), `ui_hr_reviews.test.mjs` (column
order, modal, calculated date, validation, failure keeps the modal open, request body, "Probation Extended", "No access"), `hr_email_templates.test.ts`, `api_integration.test.ts` (HTTP statuses).

## Employee Confirmations: everybody is on the page (20270716000100)

* **Why names were missing:** a record is opened only for people who joined less than about seven months ago, so longer-serving employees never had a row.
  `hr_reviews_list` now returns every active employee without a record as `withoutRecord` (HR and Department HR only), with the reason. No record is created
  for them: it would be overdue at once and send reminders every week. Interns stay on Internship Reviews.
* **HR's own confirmation** is in their list, marked "You". Opening, confirming and extending it stay refused (`rv_can_view` is unchanged).
* A decided confirmation no longer leaves the list after 180 days.
* A record the CRM closed by itself opens again at the next daily check when the account is active again or the joining date is back. What a person closed stays closed.
* **Self-confirmation** (20270717000100): `hr_self_confirmers` names the HR members who may press Confirm on their own row (only Payal Chinchghare), within 10
  days of the due date and not when it is on hold. Recorded as "Self-confirmed."; opening, extending and deciding one's own review stay refused.
