-- =============================================================================
-- Migration 20270509000100: HR's "Sync All Employee Data" (refresh scope HR, croc_hr_sync_status) and HR > Daily Reports (hr_daily_reports).
-- Synthetic data only. Runs after rls_test.sql (reuses sa, hr_head, dh_wab).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- HR sync and daily reports'
reset role;
select set_config('request.jwt.claims', '', false);
-- other test files re-run older migrations: the newest definitions are restored
\i supabase/migrations/20270503000100_crocodial_hr_activity.sql
-- the job role (20270602000100) goes on top of the older definitions re-applied above
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270608000100_job_role_choice.sql
\i supabase/migrations/20270509000100_hr_crocodial_sync_and_daily_reports.sql
\i supabase/migrations/20270509000100_hr_crocodial_sync_and_daily_reports.sql
-- (20270510000100) drops the seven-argument function this file creates and replaces it with the one with a department
\i supabase/migrations/20270510000100_hr_daily_reports_department_filter.sql
\i supabase/migrations/20270510000100_hr_daily_reports_department_filter.sql

create or replace function test.hs_user(p_name text, p_full text, p_role text, p_team text) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', p_full),
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('mpillar', p_team)));
  end if;
end $$;
select test.hs_user('hs_tc', 'HS Telecaller', 'TEAM_MEMBER', 'Sales');
select test.hs_user('hs_tl', 'HS Lead', 'TEAM_HEAD', 'Sales');
select test.hs_user('hs_sup', 'HS Support Member', 'TEAM_MEMBER', 'Support');
select test.hs_user('hs_supl', 'HS Support Lead', 'TEAM_HEAD', 'Support');
insert into departments (slug, name) values ('hs-home', 'HS Home') on conflict (slug) do nothing;
select test.create_auth_user('hs_dh', 'hs.dh@example.com', '{"full_name":"HS Head"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('hs-home')))
  where not exists (select 1 from test.users where name = 'hs_dh');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'hs\_%');
-- a Department HR of another department (Digitree)
select test.create_auth_user('hs_dhr', 'hs.dhr@example.com', '{"full_name":"HS Digitree HR"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Digitree HR')))
  where not exists (select 1 from test.users where name = 'hs_dhr');
-- a department's own HR (department_hr_scope reads this flag): set without the profile triggers, as other files re-apply older versions of the trigger that derives it
set session_replication_role = replica;
update profiles set status = 'ACTIVE', hr_sub_role = 'HR_DEPARTMENT' where id = test.id('hs_dhr');
set session_replication_role = origin;

set session_replication_role = replica;
delete from department_access where profile_id = test.id('hs_dh');
insert into department_access (profile_id, department_id, division) values (test.id('hs_dh'), test.dept('mpillar'), 'SALES');
-- a clean slate for a rerun
delete from work_reports where title like 'HS %';
delete from crocodial_refresh_requests where requested_by in (select id from test.users where name in ('hr_head', 'sa', 'hs_dh'));
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_HSTEST';
delete from crocodial_employee_mappings where connection_id not in (select id from crocodial_connections);
delete from crocodial_sync_state where connection_id not in (select id from crocodial_connections);
delete from crocodial_department_links where connection_id not in (select id from crocodial_connections);
create temp table hs_off as select id from crocodial_connections where enabled;
update crocodial_connections set enabled = false where enabled;
create temp table hs (k text primary key, id uuid);
grant all on hs to authenticated;
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('HS', 'CROCODIAL_TOKEN_HSTEST', true, 'Asia/Kolkata');
insert into hs select 'c', id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_HSTEST';
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('mpillar'), 'SALES', true), (test.dept('mpillar'), 'SUPPORT', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled) select id, test.dept('mpillar'), d, true from hs, unnest(array['SALES', 'SUPPORT']) d;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select (select id from hs), e, n, test.id(p), test.dept('mpillar'), dv, 'APPROVED', now() - interval '30 days', now() - interval '30 days'
  from (values (7001, 'tc', 'hs_tc', 'SALES'), (7002, 'sup', 'hs_sup', 'SUPPORT')) v(e, n, p, dv);

-- daily reports: Sales (Member, Team Lead, Department Head), Support (Member), a draft, an old one
insert into work_reports (kind, author_id, author_name, author_designation, department_id, team_id, title, report_date, period_start, period_end, content, status, submitted_at)
select v.kind, test.id(v.p), v.n, null, test.dept('mpillar'), (select team_id from profiles where id = test.id(v.p)), 'HS ' || v.n, (now() at time zone 'Asia/Kolkata')::date - v.d, (now() at time zone 'Asia/Kolkata')::date - v.d,
       (now() at time zone 'Asia/Kolkata')::date - v.d, jsonb_build_object('workCompleted', 'Completed ' || v.n, 'pendingWork', 'Pending ' || v.n, 'remarks', 'Note ' || v.n), v.st, now() - (v.d || ' days')::interval
  from (values ('MEMBER', 'hs_tc', 'HS Telecaller', 0, 'SUBMITTED'), ('TEAM_LEAD', 'hs_tl', 'HS Lead', 0, 'APPROVED'), ('DEPARTMENT_HEAD', 'hs_dh', 'HS Head', 1, 'SUBMITTED'),
               ('MEMBER', 'hs_sup', 'HS Support Member', 0, 'SUBMITTED'), ('MEMBER', 'hs_tc', 'HS Telecaller', 2, 'DRAFT'), ('MEMBER', 'hs_tc', 'HS Telecaller', 80, 'SUBMITTED')) v(kind, p, n, d, st);
set session_replication_role = origin;

create temp table pr (k text primary key, v jsonb);
grant all on pr to authenticated;
-- other test files leave their own submitted reports in these departments: only this file's people (HS ...) are counted
create function pg_temp.names(p_v jsonb) returns text language sql as $$ select coalesce(string_agg(r ->> 'employeeName', ',' order by r ->> 'employeeName'), '') from jsonb_array_elements(p_v -> 'reports') r where r ->> 'employeeName' like 'HS %' $$;
create function pg_temp.n(p_v jsonb) returns integer language sql as $$ select count(*)::int from jsonb_array_elements(p_v -> 'reports') r where r ->> 'employeeName' like 'HS %' $$;
grant execute on all functions in schema pg_temp to authenticated;

\echo '   Sync All Employee Data'
set role authenticated;
select test.login('hr_head');
insert into pr select 'req', public.croc_refresh_request('HR');
insert into pr select 'again', public.croc_refresh_request('HR');
reset role;
select test.check((select (v ->> 'scope') = 'HR' and (v ->> 'people')::int = 2 and (v ->> 'connections')::int = 1 and v ->> 'outcome' = 'QUEUED' and jsonb_array_length(v -> 'kick') = 1 and v ->> 'state' = 'REFRESH_QUEUED' from pr where k = 'req'),
  'HR asks for every connected employee (Sales and Support) in one request: one read of the one connection');
select test.check((select (v ->> 'repeated')::boolean and v ->> 'id' = (select v ->> 'id' from pr where k = 'req') from pr where k = 'again'), 'a second click within 30 seconds is the same request (nothing is queued twice)');
select test.check((select count(*) = 1 from crocodial_refresh_requests where scope = 'HR' and requested_by = test.id('hr_head')), 'one request is recorded');
set role authenticated;
select test.login('hr_head');
insert into pr select 'st1', public.croc_hr_sync_status((select (v ->> 'id')::uuid from pr where k = 'req'));
reset role;
select test.check((select jsonb_array_length(v -> 'employees') = 2 and (select bool_and(e ->> 'state' = 'REFRESH_QUEUED' or e ->> 'state' = 'NOT_SYNCED') from jsonb_array_elements(v -> 'employees') e)
                          and exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'HS Telecaller' and e ->> 'departmentName' = 'M Pillar Corporation')
                          and exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'HS Support Member')
                     from pr where k = 'st1'), 'the status lists each employee (Sales and Support) with their state while the read waits');
-- the read finishes: every kind of data read after the request
update crocodial_sync_state set last_ok_at = now() + interval '1 second', last_run_at = now() + interval '1 second', last_error = null, running_since = null, next_page = null where connection_id = (select id from hs);
insert into crocodial_sync_state (connection_id, resource, checkpoint, last_full_at, last_ok_at, last_run_at)
select (select id from hs), r, now(), now(), now() + interval '1 second', now() + interval '1 second' from unnest(array['leads', 'call-logs', 'followups', 'remarks']) r
 where not exists (select 1 from crocodial_sync_state where connection_id = (select id from hs));
set role authenticated;
select test.login('hr_head');
insert into pr select 'st2', public.croc_hr_sync_status((select (v ->> 'id')::uuid from pr where k = 'req'));
reset role;
select test.check((select v ->> 'state' = 'UP_TO_DATE' and v ->> 'finished' = 'true' and (select bool_and(e ->> 'state' = 'UP_TO_DATE') from jsonb_array_elements(v -> 'employees') e) and v ->> 'lastSyncAt' is not null from pr where k = 'st2'),
  'after the read every employee is up to date and the last synchronised time is known');
-- an employee's failed read is shown against that employee
update crocodial_sync_state set last_error = 'boom', last_ok_at = now() - interval '1 day' where connection_id = (select id from hs) and resource = 'leads';
set role authenticated;
select test.login('hr_head');
insert into pr select 'st3', public.croc_hr_sync_status((select (v ->> 'id')::uuid from pr where k = 'req'));
reset role;
select test.check((select v ->> 'state' = 'SYNC_FAILED' and (select bool_and(e ->> 'state' = 'SYNC_FAILED') from jsonb_array_elements(v -> 'employees') e) from pr where k = 'st3'), 'a read that failed is shown as failed for the employees it covers');

\echo '   who may sync'
set role authenticated;
select test.login('hs_dh');
select test.must_fail($$select public.croc_refresh_request('HR')$$, 'a Department Head cannot use the HR scope', 'Only HR');
select test.login('hs_tc');
select test.must_fail($$select public.croc_refresh_request('HR')$$, 'an employee cannot use the HR scope', 'Only HR');
select test.login('hs_dhr');
select test.must_fail($$select public.croc_refresh_request('HR')$$, 'a Department HR with nobody connected in their department is told so', 'No employee is connected');
select test.login('hs_dh');
select test.must_fail(format($$select public.croc_hr_sync_status(%L)$$, (select v ->> 'id' from pr where k = 'req')), 'nobody else opens HR''s request', 'not found');
select test.must_fail($$select public.croc_refresh_request('NOPE')$$, 'an unknown scope is refused', 'Unknown refresh scope');
set role anon;
select test.must_fail($$select public.croc_hr_sync_status(gen_random_uuid())$$, 'signed out: refused', 'permission denied');
reset role;
-- the other scopes still work as before
set role authenticated;
select test.login('hs_tc');
select test.must_fail($$select public.croc_refresh_request('TEAM')$$, 'the old scopes are unchanged (a Team Member has no team scope)', 'None of your team');
reset role;

\echo '   HR > Daily Reports'
set role authenticated;
select test.login('hr_head');
insert into pr select 'sales', public.hr_daily_reports('SALES', null, null, null, null, 100, 0);
insert into pr select 'support', public.hr_daily_reports('SUPPORT', null, null, null, null, 100, 0);
insert into pr select 'des', public.hr_daily_reports('SALES', null, null, 'TEAM_LEAD', null, 100, 0);
insert into pr select 'emp', public.hr_daily_reports('SALES', null, null, null, test.id('hs_tc'));
insert into pr select 'wide', public.hr_daily_reports('SALES', (now() at time zone 'Asia/Kolkata')::date - 120, (now() at time zone 'Asia/Kolkata')::date, null, null, 100, 0);
insert into pr select 'page1', public.hr_daily_reports('SALES', null, null, null, null, 1, 0);
insert into pr select 'page2', public.hr_daily_reports('SALES', null, null, null, null, 1, 1);
insert into pr select 'oneday', public.hr_daily_reports('SALES', (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date, null, null, 100, 0);
insert into pr select 'dept_mp', public.hr_daily_reports('SALES', null, null, null, null, 100, 0, test.dept('mpillar'));
insert into pr select 'dept_other', public.hr_daily_reports('SALES', null, null, null, null, 100, 0, test.dept('digitree'));
select test.login('sa');
insert into pr select 'sa', public.hr_daily_reports('SALES', null, null, null, null, 100, 0);
select test.login('hs_dhr');
insert into pr select 'dept_hr', public.hr_daily_reports('SALES', null, null, null, null, 100, 0);
reset role;
select test.check((select pg_temp.names(v) like '%HS Head%' and pg_temp.names(v) like '%HS Lead%' and pg_temp.names(v) like '%HS Telecaller%' and pg_temp.names(v) not like '%HS Support Member%' from pr where k = 'sales'),
  'Sales: the Department Head, the Team Lead and the Team Member are listed, the Support member is not');
select test.check((select (select count(*) from jsonb_array_elements(v -> 'reports') r where r ->> 'employeeName' like 'HS %') = 3 from pr where k = 'sales'), 'a draft and a report older than 30 days are not listed by default');
select test.check((select pg_temp.names(v) = 'HS Support Member' from pr where k = 'support'), 'Support: only the Support side');
select test.check((select (r ->> 'workCompleted') = 'Completed HS Telecaller' and (r ->> 'workPending') = 'Pending HS Telecaller' and (r ->> 'additionalNote') = 'Note HS Telecaller' and r ->> 'status' = 'SUBMITTED' and r ->> 'designation' = 'Team Member'
                          and r ->> 'reportDate' is not null and r ->> 'departmentName' = 'M Pillar Corporation'
                     from pr, jsonb_array_elements(v -> 'reports') r where k = 'sales' and r ->> 'employeeName' = 'HS Telecaller'), 'a row carries Work Completed, Work Pending, the Additional Note, the status, the designation and the date');
select test.check((select pg_temp.names(v) = 'HS Lead' from pr where k = 'des'), 'the designation filter');
select test.check((select pg_temp.names(v) = 'HS Telecaller' and jsonb_array_length(v -> 'reports') = 1 from pr where k = 'emp'), 'the employee filter');
select test.check((select pg_temp.n(v) = 4 and (select count(*) from jsonb_array_elements(v -> 'reports') r where r ->> 'employeeName' = 'HS Telecaller') = 2 from pr where k = 'wide'), 'the date filter widens to 120 days: the older report appears, the draft never does');
select test.check((select pg_temp.n(v) = 2 and not exists (select 1 from jsonb_array_elements(v -> 'reports') r where r ->> 'employeeName' = 'HS Head') from pr where k = 'oneday'), 'a single day shows that day''s reports only');
select test.check((select (a.v ->> 'hasMore')::boolean and jsonb_array_length(a.v -> 'reports') = 1 and jsonb_array_length(b.v -> 'reports') = 1 and (a.v -> 'reports' -> 0 ->> 'id') <> (b.v -> 'reports' -> 0 ->> 'id') from pr a, pr b where a.k = 'page1' and b.k = 'page2'), 'paging: the next page holds other reports');
select test.check((select exists (select 1 from jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'HS Telecaller' and p ->> 'designation' = 'MEMBER')
                          and exists (select 1 from jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'HS Head' and p ->> 'designation' = 'DEPARTMENT_HEAD')
                          and not exists (select 1 from jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'HS Support Member') from pr where k = 'sales'), 'the employee choices are the people of that side');
select test.check((select pg_temp.n(v) = 3 and exists (select 1 from jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'HS Telecaller') from pr where k = 'dept_mp'), 'the Department dropdown: M Pillar''s Sales reports, and its people for the Employee Name choice');
select test.check((select pg_temp.n(v) = 0 and not exists (select 1 from jsonb_array_elements(v -> 'people') p where p ->> 'name' like 'HS %') from pr where k = 'dept_other'), 'another department''s choice shows none of M Pillar''s reports or people');
select test.check((select exists (select 1 from jsonb_array_elements(v -> 'departments') d where d ->> 'name' = 'M Pillar Corporation') from pr where k = 'sales') and (select exists (select 1 from jsonb_array_elements(v -> 'departments') d where d ->> 'name' = 'M Pillar Corporation') from pr where k = 'dept_other'), 'the list of departments to choose from is not narrowed by the department chosen');
select test.check((select pg_temp.names(v) like '%HS Head%' from pr where k = 'sa'), 'the Super Admin reads them too');
select test.check((select pg_temp.n(v) = 0 and not exists (select 1 from jsonb_array_elements(v -> 'reports') r where r ->> 'departmentName' = 'M Pillar Corporation') from pr where k = 'dept_hr'), 'a Department HR of another department sees none of M Pillar''s reports');

\echo '   who may read'
set role authenticated;
select test.login('hs_dh');
select test.must_fail($$select public.hr_daily_reports('SALES')$$, 'a Department Head is not HR here', 'Only HR');
select test.login('hs_tc');
select test.must_fail($$select public.hr_daily_reports('SALES')$$, 'an employee is refused', 'Only HR');
select test.login('hr_head');
select test.must_fail($$select public.hr_daily_reports('GENERAL')$$, 'only Sales or Support', 'Choose Sales or Support');
select test.must_fail($$select public.hr_daily_reports('SALES', null, null, 'CEO')$$, 'only the three designations', 'Department Head, Team Lead or Team Member');
select test.must_fail($$select public.hr_daily_reports('SALES', current_date - 500, current_date)$$, 'at most one year', 'at most one year');
select test.must_fail($$select public.hr_daily_reports('SALES', null, null, null, null, 500, 0)$$, 'page size', 'page size');
set role anon;
select test.must_fail($$select public.hr_daily_reports('SALES')$$, 'signed out: refused', 'permission denied');
reset role;

-- clean up
set session_replication_role = replica;
delete from work_reports where title like 'HS %';
delete from crocodial_refresh_requests where scope = 'HR';
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_HSTEST';
delete from crocodial_employee_mappings where connection_id not in (select id from crocodial_connections);
delete from crocodial_sync_state where connection_id not in (select id from crocodial_connections);
delete from crocodial_department_links where connection_id not in (select id from crocodial_connections);
update crocodial_connections set enabled = true where id in (select id from hs_off) and id in (select id from crocodial_connections);
set session_replication_role = origin;
\echo '=== HR SYNC AND DAILY REPORTS TESTS PASSED ==='
