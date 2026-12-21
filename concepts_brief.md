# CEO Crocodial mapping and CEO daily reports

* **Author:** (to confirm)
* **Date:** 2026-12-21

## Overview

"CEO" on screen is the Operations Head: stored role `DEPARTMENT_HEAD` with `is_operations_head`, assigned departments in
`operations_head_departments`. "Managing Director" (MD) is `SUPER_ADMIN`.

Two separate requests, which share no tables, functions or screens:

1. **Crocodial.** CEOs make calls on their own Crocodial logins, in the same Crocodial account their teams use. HR wants to see a CEO's
   calls per person in HR > Crocodial Activity, the same way it sees Team Leads and Team Members. Today a CEO does not appear in the
   mapping list. Decision: a CEO's calls count under their **home department** (`profiles.department_id`), like any employee.
2. **CEO daily report (new).** CEOs fill in the same daily report form as everyone else. When they submit, the report goes to the MD and
   to **all central HR** (every HR member who is not a Recruiter), inside the CRM only, with an in-app notification. No email.
   Department HR does not receive it.

Seven independent reviewers read the plan against the code (every migration cited is the latest definition). Their findings are merged
below. Nothing was run against a database, and no live data was looked at.

## Analysis

### 1. Crocodial: the CEO is probably missing because of data, not a rule

All seven reviewers reached the same reading of the code:

* The mapping list (`croc_mapping_candidates`, `20270330000100_crocodial_branch_division.sql:296`) shows only people whose home
  department is the department being mapped.
* The eligibility check (`private.croc_profile_check`, `20270401000100_crocodial_unified_departments.sql:20-26`) already accepts a
  `DEPARTMENT_HEAD`, CEOs included, when their scope (`private.scopes_of`) covers that department and side. Only the MD is excluded.
  There is even a test that expects a CEO to be mappable in their home department (`supabase/tests/crocodial_ceo_connections_test.sql:141`).
* So a CEO disappears from the list only in one of these cases:
  1. **Their home department is not linked to that Crocodial connection.** They would then never show anywhere, because the list is per
     department. Every reviewer rated this the most likely cause.
  2. **Their home department is set to Support** in their CEO scope, and the link being mapped is Sales (or the other way round).
  3. **Their home department is a "facet" department** (such as a unified International/Reseller facet). The check compares the raw
     department id, while the scope holds the base department's id, so they never match.
  4. **It is the Crocodial login that is missing**, not the CRM person: the login list hides users outside the link's Crocodial branch and
     users already mapped elsewhere (`src/components/crocodial/CrocodialAdminPage.tsx:139`).
* **Find the cause first.** The existing check `croc_mapping_check`, run for one real CEO, returns `inDepartment`, `inFunction` and
  `eligible`. That tells us which case applies. Fixes by case: (1) link the home department on the connection (a setting, no code);
  (2) correct the CEO's scope data; (3) a small code correction that compares base departments on both sides, which adds nothing to
  anyone's scope; (4) set the branch or revoke the other mapping.
* **Once mapped, HR needs no change.** HR > Crocodial Activity lists every approved mapping with no role filter
  (`croc_report_roster`, `20270503000100_crocodial_hr_activity.sql:29-53`) and already labels CEOs "Operations Head".

**Side effects of mapping a CEO**, which the owner has not yet agreed to:

* **A CEO can approve their own mapping.** A CEO who manages the connection can propose and approve "my CRM profile = Crocodial user N"
  for any user in the account, including a team member's login. `croc_mapping_approve` (`20270307000100_crocodial_ceo_connections.sql:490-516`)
  checks only that the caller manages the connection. Four of seven reviewers flagged this. The fix (refuse self-approval unless the
  caller is the MD) tightens a check, but it changes a workflow, so it is the owner's call.
* **Who else sees the CEO's calls.** Counting under the home department means the Department Head of that department and any other
  CEO covering it see the CEO's calls (`croc_can_view`, `20270115000100:165-167`), and so does that department's Department HR
  (`croc_report_visible`, `20270503000100:23-24`). The calls also go into that department's totals.
* **Nothing ends a mapping when a CEO changes department.** Only a manual revoke sets `ended_at`. After a move, their calls keep counting
  under the old department until someone revokes the mapping. This is true for every employee today; note it, do not fix it here.

### 2. CEO daily report: "same form, existing screens" is not true today

* **The database refuses a CEO's report.** `report_level()` gives a CEO `OPERATIONS_HEAD` (`20270416000100_daily_reports_repair.sql:1178`),
  `report_kind_of` turns that into nothing (`:2098`), and `work_report_save` / `work_report_submit` answer FORBIDDEN (`:3517`, `:3610`).
  The report table allows only three kinds: MEMBER, TEAM_LEAD, DEPARTMENT_HEAD (`:378`). The screen shows a CEO no Submit tab either
  (`src/components/reports/ReportsWorkspace.tsx:122,134`).
* **Neither reader's screen would show it.**
  * *Central HR:* HR > Daily Reports (`hr_daily_reports`, `20270510000100`) works out Sales/Support from the author's team. A CEO has no
    team, so the report fits neither tab and never appears (`:101-105`). Its designation filter knows only three kinds (`:45`). And it gives
    Department HR every report of their department (`:112`), which breaks "not Department HR" unless the CEO's report is kept out.
  * *MD:* Department Reports (`daily_reports_hierarchy`) builds its people list from `daily_report_people`, which leaves CEOs out
    (`:1532`). The MD may open any report (`can_view_report`, `:1309`), but no list shows it.
  * HR can open a report only after it is released through the weekly cycle (`:1316`). A CEO's report has no weekly cycle.
* **Who is notified.** `private.notify_hr_leadership` (`20270427000100:153-160`) already picks exactly the MD plus central HR. But it is
  hard-wired to recruitment postings, so a click would open the wrong page. Reuse its recipient rule, not the function.
* **A trap for whoever runs migrations.** `20270416000100_daily_reports_repair.sql` is a generated file that puts back its own versions
  of every report function and of the kind rule. Running it again after this change would silently block CEO reports. Either regenerate
  it (`scripts/generate_daily_reports_repair.py`) or document "do not re-run it after this migration", as `20270510000100` did.

### The core tension and the end state to aim for

The report must use the same table and form, so the CEO gets the familiar screen. But it must take part in none of the hierarchy's
routing: no reviewer, no Operations Head approval, no weekly package, no Department Head or Department HR access. Today, who reads a report
follows from its kind and department, so storing it as a Department Head report would hand it to the wrong people.

The way out is to keep the storage shared but give the report **its own kind** (`OPERATIONS_HEAD`), which every existing rule simply does
not match, and then add one positive rule for who reads it: the author, the MD and central HR (`private.is_hr_leadership()`, which
already means exactly "MD plus every non-Recruiter HR member").

End state: no new table and no new service. The CEO sees the existing Submit tab. The report appears for central HR and the MD in an
existing screen, under a "CEO" label. Every other report function behaves exactly as before. For Crocodial, ideally no code at all.

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Each CEO can be mapped on their own Crocodial login, in the account their teams use. Calls count under the home department and show
    in HR > Crocodial Activity.
  * A CEO submits the existing daily report form.
  * The MD and all central HR can read it in the CRM and each get one in-app notification per submission or resubmission.
  * Enforced in the database, with refusals tested for: Department HR of the home department, an HR Recruiter, the home Department
    Head, a Team Lead, another CEO.
  * The code works before the migration is run (the CEO then gets a clear refusal); the migration is safe to run twice.
* **Out-of-Scope Non-Goals:**
  * Email of any kind.
  * Department HR as a reader of CEO reports.
  * An approval or review step for CEO reports, and a weekly cycle for CEOs.
  * CEOs reading each other's reports.
  * Counting a CEO's calls under an assigned department other than their home department.
  * Ending mappings automatically when someone changes department (a gap for every employee; recorded, not fixed here).

## Alternatives Weighed

* **Store the CEO report as kind `DEPARTMENT_HEAD`, with one extra branch in submit.** Smallest change; proposed by the scope reviewer.
  Rejected by the other six reviewers for technical reasons: the existing routing sends it to the department's Operations Heads (the
  CEO themself or a peer CEO) as reviewers (`report_reviewers_of` → `report_oh_ids`, `:1251`); HR > Daily Reports shows it to Department HR,
  which the owner excluded; it labels the CEO "Department Head"; and every other function that reads Department Head reports (weekly
  packages, counts, edit-and-resubmit) would have to be checked to exclude it anyway.
* **A separate `ceo_daily_reports` table, form and screens.** Fully isolated from the hierarchy, but it is a second form and API, against
  the owner's "same form" and the rule to reuse what exists (AGENTS.md §8.1). Kept only as a fallback if the new-kind change proves too wide.
* **Crocodial: allow mapping a CEO under any department they are assigned to.** Rejected: it moves their calls away from the home
  department, against the owner's decision, and widens scope.
* **Crocodial: change the code before finding the cause.** Rejected: if the cause is an unlinked home department, a code change would
  widen a security rule to fix what is a setting.

## Key Decisions & Staging for Next Steps

**Decided by the owner**

* CEOs have their own Crocodial logins in the same account as their teams.
* A CEO's calls count under their home department.
* CEO daily reports: same form, read inside the CRM, by the MD and all central HR. No email. Not Department HR.

**Recommended (from the review)**

* Crocodial: diagnose one real CEO with `croc_mapping_check` before any code. Link the home department if that is the cause.
* Daily report: new report kind `OPERATIONS_HEAD`. Every place that decides by "kind is not X" becomes an explicit match. Add explicit
  branches in `report_kind_of`, `work_report_save`, `work_report_submit`, `work_report_edit_resubmit` (no reviewer, skip the weekly
  re-flag), `work_reports_context`, `can_view_report` (central HR clause; the Operations Head clause excludes the new kind) and
  `hr_daily_reports` (central HR only, a "CEO" label and filter). Recipients: a helper that lists the MD and central HR by the same rule
  as `is_hr_leadership`, with a test that the two agree.
* Split into pull requests into `staging`: (A) Crocodial fix, if code is needed at all; (B) the report database change and tests;
  (C) the API and screens; docs with each.

**Open questions for the owner**

1. **Which CEO is missing, on which connection, and what is their home department?** Is that department linked to the account their
   team uses? (Decides whether part 1 needs any code.)
2. **May a CEO approve their own Crocodial mapping, or must the MD approve it?**
3. **May the home department's Department Head, peer CEOs and that department's Department HR see the CEO's calls?** That is what
   happens today once a CEO is mapped. Should CEO calls count toward department targets or incentives?
4. **Where does the MD read CEO reports:** in HR > Daily Reports (no new screen work, since the MD already has access there) or in a new
   "CEOs" section of Department Reports?
5. **In HR > Daily Reports, should CEO reports sit under Sales, Support, both, or their own "CEO" filter?**
6. **Should a CEO who did not submit count as "pending"** in the report counts, or should only submitted reports show?
7. **Can a CEO edit and resubmit a submitted report?** Today editing is unlocked only by a "revision required" decision, which a CEO
   report would never get.

**Not checked by any reviewer:** live data (actual CEO home departments and links), the server routes and contracts, notification
de-duplication, `croc_hr_can_read`, and the exact inclusion of CEOs in the weekly-package and compliance counts.
