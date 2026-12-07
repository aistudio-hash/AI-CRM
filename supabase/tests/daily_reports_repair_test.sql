-- =============================================================================
-- Daily Reports repair (migration 20270407000100): a database that missed the Daily Reports migrations is brought to the state main defines,
-- in one run, without losing a report; a missing table of another module stops it before anything changes; running it twice changes nothing.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Daily reports repair: missing functions, columns and tables come back; existing reports are kept'
reset role;
select set_config('request.jwt.claims', '', false);

-- legacy reports to keep
insert into public.departments (slug, name) values ('drr-home', 'DRR Home') on conflict do nothing;
delete from public.work_reports where department_id = (select id from public.departments where slug = 'drr-home');
insert into public.work_reports (kind, author_name, department_id, title, report_date, period_start, period_end, content, status, submitted_at, tl_status)
select k, 'DRR ' || k || ' ' || s, d.id, 'Daily report ' || n, current_date - n, current_date - n, current_date - n,
       jsonb_build_object('workCompleted', 'Finished item ' || n), s, now() - (n || ' days')::interval, case when k = 'MEMBER' and s <> 'DRAFT' then 'PENDING' end
  from public.departments d, (values ('MEMBER', 'SUBMITTED', 1), ('TEAM_LEAD', 'SUBMITTED', 2), ('MEMBER', 'DRAFT', 3)) v(k, s, n)
 where d.slug = 'drr-home';
-- a Team Member with no Team Lead (20270401000100): tl_status stays null; an old backfill must not rewrite it
insert into public.work_reports (kind, author_name, department_id, title, report_date, period_start, period_end, status, submitted_at, dh_status)
select 'MEMBER', 'DRR no lead', d.id, 'Daily report 4', current_date - 4, current_date - 4, current_date - 4, 'PENDING_DEPARTMENT_HEAD', now(), 'PENDING'
  from public.departments d where d.slug = 'drr-home';
create table if not exists test.drr_before as
  select id, kind, status, tl_status, dh_status, author_name, content, report_date from public.work_reports where department_id = (select id from public.departments where slug = 'drr-home');

-- the state of a database that never ran 20270326000100 / 20270401000100
drop function public.daily_reports_hierarchy(date, date, uuid, uuid, text, text, text);
drop function public.daily_report_view(uuid);
drop function public.work_reports_previous(date, date, text, text, integer, integer);
drop function public.work_report_previous_get(uuid);
drop function private.report_heads_of(uuid, uuid);
drop index if exists public.work_reports_author_report_date_idx;
drop trigger if exists work_reports_first_submitted on public.work_reports;
alter table public.work_reports drop column if exists last_edited_at;
alter table public.work_report_packages drop column if exists daily_edit_note;
select test.check(to_regproc('public.daily_reports_hierarchy') is null, 'fixture: Department Reports function missing (what production shows)');

-- 1. another module's table is missing: the repair stops with the file to run, and changes nothing
alter table public.operations_head_departments rename to drr_ohd_away;
-- run in a second connection, as the SQL editor does: it stops at the preflight (exit code 3) and prints which file to run
\setenv PGDATABASE :DBNAME
\! psql -X -q -v ON_ERROR_STOP=1 -f supabase/migrations/20270407000100_daily_reports_repair.sql > /dev/null 2> /tmp/drr_preflight.txt; echo "exit=$?" >> /tmp/drr_preflight.txt
alter table public.drr_ohd_away rename to operations_head_departments;
create temp table drr_preflight (line text);
\copy drr_preflight from '/tmp/drr_preflight.txt'
select test.check(exists (select 1 from drr_preflight where line like '%Daily Reports repair stopped before changing anything%20261218000100_operations_head_creation.sql%')
              and exists (select 1 from drr_preflight where line = 'exit=3'), 'preflight: a missing prerequisite stops the repair and names the migration to run');
\! rm -f /tmp/drr_preflight.txt
select test.check(to_regproc('public.daily_reports_hierarchy') is null, 'preflight: nothing was created when a prerequisite table is missing');
select test.check(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_reports' and column_name = 'last_edited_at'),
  'preflight: nothing was added when a prerequisite table is missing');

-- 2. the repair, twice
\i supabase/migrations/20270407000100_daily_reports_repair.sql
\i supabase/migrations/20270407000100_daily_reports_repair.sql

select test.check(to_regprocedure('public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text)') is not null, 'Department Reports function is back');
select test.check(to_regprocedure('public.daily_report_view(uuid)') is not null, 'full report view is back');
select test.check(to_regprocedure('public.work_reports_previous(date,date,text,text,integer,integer)') is not null
              and to_regprocedure('public.work_report_previous_get(uuid)') is not null, 'Previous Reports / My Reports functions are back');
select test.check(to_regprocedure('private.report_heads_of(uuid,uuid)') is not null, 'private helper is back');
select test.check(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_reports' and column_name = 'last_edited_at')
              and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_report_packages' and column_name = 'daily_edit_note'),
  'missing columns are added');
select test.check(exists (select 1 from pg_constraint where conname = 'work_report_packages_daily_edit_note_check'), 'the column''s check constraint is added');
select test.check(to_regclass('public.work_reports_author_report_date_idx') is not null, 'missing index is added');
select test.check(exists (select 1 from pg_trigger where tgname = 'work_reports_first_submitted' and tgrelid = 'public.work_reports'::regclass), 'missing trigger is added');
select test.check((select relrowsecurity from pg_class where oid = 'public.work_reports'::regclass), 'row level security stays on');
select test.check(not has_function_privilege('anon', 'public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text)', 'execute')
              and has_function_privilege('authenticated', 'public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text)', 'execute'),
  'only signed-in users may call it (the function checks who they are)');
select test.check(not has_table_privilege('authenticated', 'public.work_reports', 'select'), 'no direct table access for signed-in users');
select test.check((select count(*) from test.drr_before) = 4
              and not exists (select 1 from test.drr_before b left join public.work_reports r on r.id = b.id
                               where r.id is null or (r.kind, r.status, r.tl_status, r.dh_status, r.author_name, r.content, r.report_date)
                                 is distinct from (b.kind, b.status, b.tl_status, b.dh_status, b.author_name, b.content, b.report_date)),
  'every existing report is kept unchanged (including a Team Member with no Team Lead)');
select test.check(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                               where n.nspname = 'public' and p.proname = 'daily_reports_hierarchy' group by p.proname having count(*) > 1),
  'one version of the function (no ambiguous overloads)');

-- 3. the Department Reports read works for an Operations Head right after the repair (no "needs a database update")
do $$
declare
  v_oh uuid := (select p.id from public.profiles p where p.is_operations_head and p.status = 'ACTIVE' limit 1);
  v jsonb;
begin
  if v_oh is null then
    raise notice 'ok - (no Operations Head fixture in this database: the read is covered by daily_report_direct_visibility_test.sql)';
    return;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_oh, 'role', 'authenticated')::text, true);
  v := public.daily_reports_hierarchy(current_date - 6, current_date, null, null, null, null, null);
  perform test.check(v is not null, 'Operations Head: Department Reports loads after the repair');
end $$;
select set_config('request.jwt.claims', '', false);

delete from public.work_reports where department_id = (select id from public.departments where slug = 'drr-home');
delete from public.departments where slug = 'drr-home';
drop table test.drr_before;
\echo '--- Daily reports repair: passed'
