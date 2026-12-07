# Daily Reports: "This feature needs a database update" - the repair migration

## Symptom

Operations Head (also Department Head and Team Lead) -> **Daily Reports** -> **Department Reports** shows:

> This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.

## Root cause

* The screen (`src/components/reports/hierarchy/DailyReportHierarchy.tsx`) calls `GET /work-reports/hierarchy`, which calls the database function
  `public.daily_reports_hierarchy(...)` (`server/repositories/WorkReportRepository.ts`). The full report view calls `public.daily_report_view`, and
  Previous Reports / My Reports call `public.work_reports_previous`, `work_report_previous_get` and `work_report_edit_resubmit`.
* Those functions are created only by `20270401000100_daily_report_direct_visibility.sql` and `20270326000100_daily_report_previous_reports.sql`.
  The screens reached the live CRM with PR #391, merged straight to `main`; the SQL is a manual step in the Supabase SQL editor and was not
  run on production. (`20270401000100` also stops on purpose when an earlier report migration, such as `20270326000100`, is missing.)
* PostgREST answers `PGRST202` ("Could not find the function public.daily_reports_hierarchy(...) in the schema cache"); `server/http/errors.ts`
  maps `PGRST202` / `42883` / `42P01` to the message above and logs `[api] the database is missing an update` with the code and the function name.

Running the old files one by one is not safe on a database that has newer, unrelated migrations: older files redefine shared helpers that later
migrations replaced (for example `private.scopes_of`), and the one-time backfill of `20261217000100` would now rewrite valid reports of Team
Members who have no Team Lead (their `tl_status` is null since `20270401000100`).

## The fix: `supabase/migrations/20270416000100_daily_reports_repair.sql`

One file, safe to run twice, nothing deleted. It brings every Daily Reports object to the definition on `main`, whatever subset of the report
migrations a database has run:

| Part | What it does |
| --- | --- |
| Preflight | Checks the tables and columns of other modules the reports read (profiles, departments, teams, Operations Head departments, AI Studio, ...). If one is missing it stops **before changing anything** and names the migration file to run first. |
| Report tables | `work_reports`, `work_report_events`, `work_report_packages`, `work_report_package_events`, `work_report_signals`, `daily_report_revisions`, `report_settings`: created when missing; missing columns, constraints, indexes and triggers added. Constraints are added `NOT VALID` and then validated, so an old row never blocks the run. |
| Backfills | The two one-time backfills of `20261217000100` / `20261221000100` run only when their columns are added by this run. Existing reports are otherwise untouched. |
| Report functions (99 names, 104 with overloads) | The latest definition (`create or replace`); out-of-date overloads of the same names are dropped so the API never finds two versions. |
| Other modules' helpers (30) | Created only if missing, never replaced. |
| Security | RLS stays on; policies and grants as on `main`; functions callable by `authenticated` only (they check the caller); nothing for `anon`. |
| End | `commit`, then `notify pgrst, 'reload schema'` so the API sees the functions at once. |

Visibility (unchanged): a submitted daily report is visible at once, without any approval, to the author's Team Lead, the Department Head(s) of
the department and its Operations Head(s); an Operations Head sees only the departments assigned to them (several are supported); AI Studio keeps
its own hierarchy (`docs/DAILY_REPORT_DIRECT_VISIBILITY.md`).

The file is generated from the migrations by `scripts/generate_daily_reports_repair.py` (it reads a scratch database with every migration applied).
Regenerate it, do not edit it by hand, if a later migration changes a Daily Reports function.

## Run it on production

1. (Read only) run `supabase/diagnostics/daily_reports_check.sql` and note the report count.
2. Paste the whole of `supabase/migrations/20270416000100_daily_reports_repair.sql` into the Supabase SQL editor and run it once.
   * If it stops with "Daily Reports repair stopped before changing anything: run these migrations first ...", run the named file(s), then run
     the repair again.
3. Verify (read only):

   ```sql
   select to_regprocedure('public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text)') is not null as department_reports,
          to_regprocedure('public.daily_report_view(uuid)') is not null as report_view,
          to_regprocedure('public.work_reports_previous(date,date,text,text,integer,integer)') is not null as my_reports,
          to_regclass('public.daily_report_revisions') is not null as revisions,
          (select count(*) from public.work_reports) as reports_total;
   ```

   All `true`, and `reports_total` the same as in step 1. Then open Daily Reports -> Department Reports again.

**Rollback:** the file runs in one transaction: if any statement fails, nothing is kept. After a successful run there is nothing to undo: it only
adds missing objects and brings report functions to the version the deployed screens expect (rolling back would bring the error back). No
report, employee, department or reporting relationship is changed.

## Tests

* `supabase/tests/daily_reports_repair_test.sql` (in `run.sh`): removes the Department Reports and Previous Reports functions, a column, an index and
  a trigger; checks that a missing prerequisite table stops the repair with the file name and changes nothing; runs the repair twice; checks every
  object is back, RLS and grants, no duplicate overloads, every existing report unchanged (including a Team Member with no Team Lead), and that an
  Operations Head can load Department Reports.
* Checked when building the fix: on a fully migrated database the repair changes nothing (every function, constraint, index, policy, trigger, grant
  and column identical after two runs); on databases missing `20270401000100`, missing `20270326000100` + `20270401000100`, and missing
  `20270312000100` + `20270319000100` + `20270326000100` + `20270401000100`, the repaired schema equals the fully migrated one, existing reports are kept
  (same rows, same checksum), and the full SQL test suite passes.
