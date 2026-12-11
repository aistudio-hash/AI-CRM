-- =============================================================================
-- Task Reports > View Report (migration 20270428000200): public.employee_daily_reports(employee, from, to, limit, offset).
-- One employee's submitted daily reports with their written content, for the person who manages them, and for nobody else.
-- Own synthetic departments and people (prefix edr). Each test person writes into their own corner; nothing else is touched.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Task Reports: View Report (one employee''s daily reports)'
reset role;
select set_config('request.jwt.claims', '', false);
-- twice: the migration must be safe to run again (earlier suites may also have re-applied older copies of the functions it reads)
\i supabase/migrations/20270428000200_employee_daily_reports_view.sql
\i supabase/migrations/20270428000200_employee_daily_reports_view.sql

delete from public.work_report_signals;
delete from public.notifications where entity_type = 'work_report' and entity_id in (select id from public.work_reports where department_id in (select id from departments where slug like 'edr-%'));
delete from public.daily_report_revisions where report_id in (select id from public.work_reports where department_id in (select id from departments where slug like 'edr-%'));
delete from public.work_reports where department_id in (select id from departments where slug like 'edr-%');
delete from public.work_tasks where department_id in (select id from departments where slug like 'edr-%');
delete from public.department_operations_owner where department_id in (select id from departments where slug like 'edr-%');
delete from public.operations_head_departments where department_id in (select id from departments where slug like 'edr-%');
delete from auth.users where email like 'edr.%@example.com';
delete from test.users where name like 'edr\_%';
delete from teams where department_id in (select id from departments where slug like 'edr-%');
delete from departments where slug like 'edr-%';
insert into departments (slug, name) values ('edr-home', 'EDR Home'), ('edr-a', 'EDR Alpha'), ('edr-b', 'EDR Beta');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('edr-a', 'edr-b');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug = 'edr-a';

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.edrmk(p_name text, p_role text, p_dept text, p_team text default null) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'edr.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'EDR ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', test.dept(p_dept), 'provisioned_team_id', case when p_team is null then null else test.team(p_dept, p_team) end)))
$$;
create or replace function test.dw(n integer) returns text language sql immutable as $$ select string_agg('word' || g, ' ') from generate_series(1, n) g $$;
create or replace function test.edrsave(p_date date, p_content jsonb) returns uuid language sql as $$
  select (work_report_save(null, 'Daily report', p_date, 'DAILY', p_date, p_date, p_content) ->> 'id')::uuid $$;
-- the report days: the three latest working days of the last 10 days (d(0) the latest)
create or replace function test.edrd(n integer) returns date language sql stable security definer set search_path = '' as $$
  select g.d::date from generate_series(private.office_today() - 10, private.office_today(), interval '1 day') g (d)
   where exists (select 1 from public.report_settings s where s.working_days @> array[extract(isodow from g.d)::integer])
   order by g.d desc offset n limit 1 $$;
create or replace function test.edr(p_emp text, p_from date default null, p_to date default null, p_limit integer default 30, p_offset integer default 0) returns jsonb language sql as $$
  select public.employee_daily_reports(test.id(p_emp), p_from, p_to, p_limit, p_offset) $$;
create table if not exists edr (k text primary key, v uuid);
grant all on edr to authenticated;
create or replace function test.edrid(p text) returns uuid language sql stable security definer set search_path = '' as $$ select v from public.edr where k = p $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   people: a Superadmin, an Operations Head of Alpha, Department Heads of Alpha and Beta, Team Leads, Team Members'
select test.service(); select test.edrmk('edr_oh', 'DEPARTMENT_HEAD', 'edr-home');
select test.service(); select test.edrmk('edr_dha', 'DEPARTMENT_HEAD', 'edr-a');
select test.service(); select test.edrmk('edr_dhb', 'DEPARTMENT_HEAD', 'edr-b');
select test.service(); select test.edrmk('edr_tl1', 'TEAM_HEAD', 'edr-a', 'Sales');
select test.service(); select test.edrmk('edr_tl2', 'TEAM_HEAD', 'edr-a', 'Support');
select test.service(); select test.edrmk('edr_tlb', 'TEAM_HEAD', 'edr-b', 'Sales');
select test.service(); select test.edrmk('edr_m1', 'TEAM_MEMBER', 'edr-a', 'Sales');
select test.service(); select test.edrmk('edr_m2', 'TEAM_MEMBER', 'edr-a', 'Sales');
select test.service(); select test.edrmk('edr_m3', 'TEAM_MEMBER', 'edr-a', 'Support');
select test.service(); select test.edrmk('edr_mb', 'TEAM_MEMBER', 'edr-b', 'Sales');
reset role;
select set_config('request.jwt.claims', '', false);
-- joined a month ago; a designation for the Team Member whose report is read
update public.profiles set created_at = now() - interval '30 days', approved_at = now() - interval '30 days'
 where id in (select id from test.users where name like 'edr\_%');
update public.profiles set "position" = 'Graphic Designer' where id = test.id('edr_m1');
select test.check((select count(*) = 10 from profiles where id in (select id from test.users where name like 'edr\_%') and status = 'ACTIVE'), 'the synthetic people exist and are active');

set role authenticated;
select test.login('sa');
select set_operations_head(test.id('edr_oh'), true, 'test');
select operations_head_scope_set(test.id('edr_oh'), array[test.dept('edr-a')], array[test.dept('edr-a')]);
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(private.owner_of_department(test.dept('edr-a')) = test.id('edr_oh'), 'fixtures: the Operations Head is in charge of Alpha, not Beta');
select test.check(private.direct_lead_of(test.id('edr_m1')) = test.id('edr_tl1') and private.direct_lead_of(test.id('edr_m3')) = test.id('edr_tl2'), 'fixtures: each member has the expected Team Lead');

-- a task for m1 (its report links it); m2's reports link none
create or replace function test.edrtask(p_owner text, p_title text) returns uuid language sql security definer set search_path = '' as $$
  insert into public.work_tasks (department_id, team_id, title, assigned_by, assignee_id, status, progress)
  values (test.dept('edr-a'), test.team('edr-a', 'Sales'), p_title, test.id('sa'), test.id(p_owner), 'IN_PROGRESS', 40)
  returning id $$;
insert into edr select 't1', test.edrtask('edr_m1', 'EDR design a banner') on conflict (k) do update set v = excluded.v;

\echo '   fixtures: m1 reports on three days (the oldest with a task), m2 one report with no task and one draft, m3 and mb one report each'
set role authenticated;
select test.login('edr_m1');
insert into edr select 'm1_0', test.edrsave(test.edrd(0), jsonb_build_object('workCompleted', 'Designed the Diwali banner for the festival campaign and shared the proof', 'pendingWork', 'Waiting for the client logo', 'remarks', 'Client call at 4 pm')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('m1_0'));
insert into edr select 'm1_1', test.edrsave(test.edrd(1), jsonb_build_object('workCompleted', 'Finished the brochure layout for the new dental clinic client today')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('m1_1'));
insert into edr select 'm1_2', test.edrsave(test.edrd(2), jsonb_build_object('assignedTasks', jsonb_build_array(test.edrid('t1')), 'workCompleted', 'Started the banner design and prepared three colour options for review', 'pendingWork', 'Colours')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('m1_2'));
select test.login('edr_m2');
insert into edr select 'm2_0', test.edrsave(test.edrd(0), jsonb_build_object('workCompleted', 'Written five captions for the Instagram posts of the coffee shop client', 'pendingWork', 'Hashtags')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('m2_0'));
-- a draft: saved, never submitted
insert into edr select 'm2_draft', test.edrsave(test.edrd(1), jsonb_build_object('workCompleted', 'DRAFT TEXT NOBODY SHOULD READ')) on conflict (k) do update set v = excluded.v;
select test.login('edr_m3');
insert into edr select 'm3_0', test.edrsave(test.edrd(0), jsonb_build_object('workCompleted', 'Handled the support design requests of the day for two clients')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('m3_0'));
select test.login('edr_mb');
insert into edr select 'mb_0', test.edrsave(test.edrd(0), jsonb_build_object('workCompleted', 'Completed the Beta department social media creatives for the whole week')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('mb_0'));
select test.login('edr_tl1');
insert into edr select 'tl1_0', test.edrsave(test.edrd(0), jsonb_build_object('workCompleted', 'Reviewed the team designs and planned the weekly work for everyone')) on conflict (k) do update set v = excluded.v;
select work_report_submit(test.edrid('tl1_0'));
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   Team Lead: their own Team Members only'
set role authenticated;
select test.login('edr_tl1');
select test.check((test.edr('edr_m1') #>> '{employee,name}') = 'EDR m1' and (test.edr('edr_m1') #>> '{employee,designation}') = 'Graphic Designer'
                  and (test.edr('edr_m1') #>> '{employee,department}') = 'EDR Alpha' and (test.edr('edr_m1') #>> '{employee,team}') = 'Sales',
  'the Team Lead gets the employee''s name, designation, department and team');
select test.check(jsonb_array_length(test.edr('edr_m1') -> 'reports') = 3, 'all three submitted reports of the Team Member are returned');
select test.check((test.edr('edr_m1') #>> '{reports,0,workCompleted}') = 'Designed the Diwali banner for the festival campaign and shared the proof' and (test.edr('edr_m1') #>> '{reports,0,workPending}') = 'Waiting for the client logo'
                  and (test.edr('edr_m1') #>> '{reports,0,additionalNote}') = 'Client call at 4 pm', 'the actual Work Completed, Work Pending and Additional Note are returned');
select test.check((test.edr('edr_m1') #>> '{reports,0,submittedAt}') is not null and (test.edr('edr_m1') #>> '{reports,0,reportDate}') = test.edrd(0)::text, 'the report date and the submission time are returned');
select test.check((select array_agg(r ->> 'reportDate' order by ord) = array[test.edrd(0)::text, test.edrd(1)::text, test.edrd(2)::text]
                     from jsonb_array_elements(test.edr('edr_m1') -> 'reports') with ordinality t (r, ord)), 'the latest report comes first');
select test.check((test.edr('edr_m1') #>> '{reports,1,workPending}') is null and (test.edr('edr_m1') #>> '{reports,1,additionalNote}') is null, 'an empty field is null, not an empty text');
select test.check((test.edr('edr_m1') #>> '{reports,2,workCompleted}') = 'Started the banner design and prepared three colour options for review' and (test.edr('edr_m1') #>> '{reports,2,assignedTaskCount}') = '1', 'a report that links a task is returned with its text');
select test.check((test.edr('edr_m2') #>> '{reports,0,workCompleted}') = 'Written five captions for the Instagram posts of the coffee shop client' and (test.edr('edr_m2') #>> '{reports,0,assignedTaskCount}') = '0',
  'a report submitted without an assigned task is returned too');
select test.check(jsonb_array_length(test.edr('edr_m2') -> 'reports') = 1 and not (test.edr('edr_m2')::text like '%DRAFT TEXT%'), 'a draft is never returned');
select test.check(not exists (select 1 from jsonb_array_elements(test.edr('edr_m1') -> 'reports') r where r ->> 'workCompleted' in ('Written five captions for the Instagram posts of the coffee shop client', 'Reviewed the team designs and planned the weekly work for everyone', 'Handled the support design requests of the day for two clients')),
  'one employee''s reports never carry another employee''s text');
select test.check(test.edr('edr_tl1')::text is not null, 'a Team Lead may read their own reports');
select test.must_fail($$select test.edr('edr_m3')$$, 'a Team Member of another team (Support) is refused', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_mb')$$, 'a Team Member of another department is refused', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_tl2')$$, 'another Team Lead is refused', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_dha')$$, 'the Department Head is refused', 'FORBIDDEN');
select test.must_fail($$select public.employee_daily_reports(gen_random_uuid())$$, 'an id that belongs to nobody is refused with the same message', 'FORBIDDEN');

\echo '   date range, paging, empty period'
select test.check(jsonb_array_length(test.edr('edr_m1', test.edrd(0), test.edrd(0)) -> 'reports') = 1 and (test.edr('edr_m1', test.edrd(0), test.edrd(0)) #>> '{reports,0,workCompleted}') = 'Designed the Diwali banner for the festival campaign and shared the proof',
  'a one-day range returns that day only');
select test.check(jsonb_array_length(test.edr('edr_m1', test.edrd(1), null) -> 'reports') = 2 and jsonb_array_length(test.edr('edr_m1', null, test.edrd(1)) -> 'reports') = 2, 'an open-ended range (from only, to only)');
select test.check(jsonb_array_length(test.edr('edr_m1', current_date + 5, current_date + 9) -> 'reports') = 0 and (test.edr('edr_m1', current_date + 5, current_date + 9) ->> 'hasMore') = 'false',
  'a period with no report returns an empty list (the screen says so)');
select test.check(jsonb_array_length(test.edr('edr_m1', null, null, 2, 0) -> 'reports') = 2 and (test.edr('edr_m1', null, null, 2, 0) ->> 'hasMore') = 'true'
                  and jsonb_array_length(test.edr('edr_m1', null, null, 2, 2) -> 'reports') = 1 and (test.edr('edr_m1', null, null, 2, 2) ->> 'hasMore') = 'false'
                  and (test.edr('edr_m1', null, null, 2, 2) #>> '{reports,0,workCompleted}') = 'Started the banner design and prepared three colour options for review', 'paging: the next page continues where the first stopped; hasMore tells when it ends');
select test.must_fail($$select test.edr('edr_m1', current_date, current_date - 1)$$, 'a range that ends before it starts is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.edr('edr_m1', null, null, 0, 0)$$, 'a page size of 0 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.edr('edr_m1', null, null, 101, 0)$$, 'a page size over 100 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.edr('edr_m1', null, null, 10, -1)$$, 'a negative offset is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.employee_daily_reports(null)$$, 'no employee is refused', 'VALIDATION_ERROR');

\echo '   Department Head: the Team Leads and Team Members of their own department'
select test.login('edr_dha');
select test.check(jsonb_array_length(test.edr('edr_m1') -> 'reports') = 3 and jsonb_array_length(test.edr('edr_m3') -> 'reports') = 1 and jsonb_array_length(test.edr('edr_tl1') -> 'reports') = 1,
  'the Department Head reads Team Members of both teams and a Team Lead of their department');
select test.check((test.edr('edr_tl1') #>> '{employee,level}') = 'TEAM_LEAD' and (test.edr('edr_m1') #>> '{employee,level}') = 'MEMBER', 'the level of the employee is returned');
select test.must_fail($$select test.edr('edr_mb')$$, 'a Team Member of another department is refused', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_tlb')$$, 'a Team Lead of another department is refused', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_dhb')$$, 'another Department Head is refused', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_oh')$$, 'the Operations Head above them is refused', 'FORBIDDEN');
select test.login('edr_dhb');
select test.check(jsonb_array_length(test.edr('edr_mb') -> 'reports') = 1 and (test.edr('edr_mb') #>> '{reports,0,workCompleted}') = 'Completed the Beta department social media creatives for the whole week', 'the other Department Head reads their own member');
select test.must_fail($$select test.edr('edr_m1')$$, 'and cannot read Alpha''s member', 'FORBIDDEN');

\echo '   Operations Head: the departments they are in charge of'
select test.login('edr_oh');
select test.check(jsonb_array_length(test.edr('edr_m1') -> 'reports') = 3 and jsonb_array_length(test.edr('edr_tl2') -> 'reports') = 0, 'the Operations Head reads Alpha''s Team Members and Team Leads');
select test.must_fail($$select test.edr('edr_mb')$$, 'but not a department they are not in charge of', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_tlb')$$, 'nor its Team Lead', 'FORBIDDEN');

\echo '   Superadmin: the whole organisation'
select test.login('sa');
select test.check(jsonb_array_length(test.edr('edr_mb') -> 'reports') = 1 and jsonb_array_length(test.edr('edr_m1') -> 'reports') = 3 and jsonb_array_length(test.edr('edr_dha') -> 'reports') = 0,
  'the Superadmin reads every department');

\echo '   everybody else is refused'
select test.login('edr_m1');
select test.must_fail($$select test.edr('edr_m2')$$, 'a Team Member cannot read a colleague''s reports', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_tl1')$$, 'a Team Member cannot read their Team Lead''s reports', 'FORBIDDEN');
select test.must_fail($$select test.edr('edr_m1')$$, 'a Team Member cannot even read their own reports through this function (they have My Reports)', 'FORBIDDEN');
reset role;
select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.employee_daily_reports(gen_random_uuid())$$, 'a signed-out caller cannot run it', 'permission denied');
reset role;
select set_config('request.jwt.claims', '', false);
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select test.edr('edr_m1')$$, 'a person outside the reporting line (the HR head) is refused', 'FORBIDDEN');
select test.login('client_a');
select test.must_fail($$select test.edr('edr_m1')$$, 'a client is refused', 'FORBIDDEN');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   an edited and resubmitted report shows its latest saved text, once'
set role authenticated;
select test.login('edr_m1');
select test.check((work_report_edit_resubmit(test.edrid('m1_0'), 'Designed the Diwali banner for the festival campaign and two Instagram stories', 'Logo from the client', 'Moved the call', null) ->> 'id') = test.edrid('m1_0')::text, 'the Team Member edits and resubmits the latest report');
select test.login('edr_tl1');
select test.check(jsonb_array_length(test.edr('edr_m1') -> 'reports') = 3, 'still three reports, not four (the same record)');
select test.check((test.edr('edr_m1') #>> '{reports,0,workCompleted}') = 'Designed the Diwali banner for the festival campaign and two Instagram stories' and (test.edr('edr_m1') #>> '{reports,0,workPending}') = 'Logo from the client'
                  and (test.edr('edr_m1') #>> '{reports,0,additionalNote}') = 'Moved the call', 'the Team Lead reads the new text');
select test.check((test.edr('edr_m1') #>> '{reports,0,editCount}') = '1' and (test.edr('edr_m1') #>> '{reports,0,lastEditedAt}') is not null
                  and (test.edr('edr_m1') #>> '{reports,0,submittedAt}') is not null, 'the edit is recorded and the first submission time is kept');
select test.login('edr_dha');
select test.check((test.edr('edr_m1') #>> '{reports,0,workCompleted}') = 'Designed the Diwali banner for the festival campaign and two Instagram stories', 'and so does the Department Head');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   no direct table access, and the function grants'
set role authenticated;
select test.login('edr_dha');
select test.must_fail($$select count(*) from public.work_reports$$, 'the app role still cannot read the table directly', 'permission denied');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(not has_function_privilege('anon', 'public.employee_daily_reports(uuid,date,date,integer,integer)', 'execute')
                  and has_function_privilege('authenticated', 'public.employee_daily_reports(uuid,date,date,integer,integer)', 'execute'), 'only signed-in users can run the function');
select test.check((select prosecdef and array_to_string(proconfig, ',') = 'search_path=""' from pg_proc where oid = 'public.employee_daily_reports(uuid,date,date,integer,integer)'::regprocedure),
  'the function is security definer with an empty search_path');
\echo '=== TASK REPORTS VIEW REPORT TESTS PASSED ==='
