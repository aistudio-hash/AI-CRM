-- =============================================================================
-- Daily reports, direct visibility (migration 20270401000100): a submitted daily report is visible at once to every higher authority of the
-- author's hierarchy (Team Lead, Department Head, Operations Head), with or without assigned tasks, whatever its review status.
-- Own synthetic departments and people (prefix drv). Report date: the latest working day of the last week.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Daily reports: direct visibility through the hierarchy, no approval needed'
reset role;
select set_config('request.jwt.claims', '', false);
-- earlier suites re-apply older copies of these functions: apply this migration again (twice: it must be safe to run twice)
\i supabase/migrations/20270401000100_daily_report_direct_visibility.sql
\i supabase/migrations/20270401000100_daily_report_direct_visibility.sql

delete from public.work_report_signals;
delete from public.notifications where entity_type = 'work_report' and entity_id in (select id from public.work_reports where department_id in (select id from departments where slug like 'drv-%'));
delete from public.daily_report_revisions where report_id in (select id from public.work_reports where department_id in (select id from departments where slug like 'drv-%'));
delete from public.work_reports where department_id in (select id from departments where slug like 'drv-%');
delete from public.work_tasks where department_id in (select id from departments where slug like 'drv-%');
delete from public.department_operations_owner where department_id in (select id from departments where slug like 'drv-%');
delete from public.operations_head_departments where department_id in (select id from departments where slug like 'drv-%');
delete from auth.users where email like 'drv.%@example.com';
delete from test.users where name like 'drv\_%';
delete from teams where department_id in (select id from departments where slug like 'drv-%');
delete from departments where slug like 'drv-%';
insert into departments (slug, name) values ('drv-home', 'DRV Home'), ('drv-home2', 'DRV Home Two'), ('drv-a', 'DRV Alpha'), ('drv-b', 'DRV Beta'), ('drv-c', 'DRV Gamma');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug like 'drv-%';
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug like 'drv-%';
insert into teams (department_id, name, division) select d.id, 'Field', 'SALES' from departments d where d.slug = 'drv-a';

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.drvmk(p_name text, p_role text, p_dept text, p_team text default null) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'drv.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'DRV ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', test.dept(p_dept), 'provisioned_team_id', case when p_team is null then null else test.team(p_dept, p_team) end)))
$$;
create or replace function test.login_uuid(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false) $$;
create or replace function test.dw(n integer) returns text language sql immutable as $$ select string_agg('word' || g, ' ') from generate_series(1, n) g $$;
-- the report date: the latest working day of the last 7 days (the counts expect a report on working days only)
create or replace function test.dday() returns date language sql stable security definer set search_path = '' as $$
  select max(g.d)::date from generate_series(private.office_today() - 6, private.office_today(), interval '1 day') g (d)
   where exists (select 1 from public.report_settings s where s.working_days @> array[extract(isodow from g.d)::integer]) $$;
create or replace function test.drvsave(p_date date, p_content jsonb) returns uuid language sql as $$
  select (work_report_save(null, 'Daily report', p_date, 'DAILY', p_date, p_date, p_content) ->> 'id')::uuid $$;
create or replace function test.drvr(p_id uuid) returns public.work_reports language sql stable security definer set search_path = '' as $$ select * from public.work_reports where id = p_id $$;
-- a person's card in the caller's hierarchy (null when the caller cannot see the person)
create or replace function test.drvcard(h jsonb, p_person uuid) returns jsonb language sql immutable as $$
  select c from jsonb_array_elements(h -> 'departments') d,
    lateral (select x from jsonb_array_elements(d -> 'departmentHeads') x union all select x from jsonb_array_elements(d -> 'teamLeads') x
             union all select m from jsonb_array_elements(d -> 'teams') t, jsonb_array_elements(t -> 'members') m
             union all select x from jsonb_array_elements(d -> 'directMembers') x) q (c)
   where c ->> 'id' = p_person::text limit 1 $$;
create or replace function test.drvhas(h jsonb, p_person uuid, p_report uuid) returns boolean language sql immutable as $$
  select coalesce((select bool_or(r ->> 'id' = p_report::text) from jsonb_array_elements(test.drvcard(h, p_person) -> 'reports') r), false) $$;
create or replace function test.drvh() returns jsonb language sql as $$ select daily_reports_hierarchy(test.dday(), test.dday()) $$;
create or replace function test.drvnotes(p_person text, p_report uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce(string_agg(n.type, ',' order by n.type), '') from public.notifications n where n.recipient_id = test.id(p_person) and n.entity_id = p_report $$;
create table if not exists drv (k text primary key, v uuid);
grant all on drv to authenticated;
create or replace function test.drv(p text) returns uuid language sql stable security definer set search_path = '' as $$ select v from public.drv where k = p $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   people: an Operations Head of Alpha and Gamma, another of Beta, Department Heads, Team Leads and Team Members'
select test.service(); select test.drvmk('drv_oh', 'DEPARTMENT_HEAD', 'drv-home');
select test.service(); select test.drvmk('drv_ohb', 'DEPARTMENT_HEAD', 'drv-home2');
select test.service(); select test.drvmk('drv_dha', 'DEPARTMENT_HEAD', 'drv-a');
select test.service(); select test.drvmk('drv_dhb', 'DEPARTMENT_HEAD', 'drv-b');
select test.service(); select test.drvmk('drv_dhc', 'DEPARTMENT_HEAD', 'drv-c');
select test.service(); select test.drvmk('drv_tl1', 'TEAM_HEAD', 'drv-a', 'Sales');
select test.service(); select test.drvmk('drv_tl2', 'TEAM_HEAD', 'drv-a', 'Support');
select test.service(); select test.drvmk('drv_tlb', 'TEAM_HEAD', 'drv-b', 'Sales');
select test.service(); select test.drvmk('drv_tlc', 'TEAM_HEAD', 'drv-c', 'Sales');
select test.service(); select test.drvmk('drv_m1', 'TEAM_MEMBER', 'drv-a', 'Sales');
select test.service(); select test.drvmk('drv_m2', 'TEAM_MEMBER', 'drv-a', 'Sales');
select test.service(); select test.drvmk('drv_m3', 'TEAM_MEMBER', 'drv-a', 'Support');
select test.service(); select test.drvmk('drv_m4', 'TEAM_MEMBER', 'drv-a', 'Field');
select test.service(); select test.drvmk('drv_mb', 'TEAM_MEMBER', 'drv-b', 'Sales');
select test.service(); select test.drvmk('drv_mc', 'TEAM_MEMBER', 'drv-c', 'Sales');
reset role;
select set_config('request.jwt.claims', '', false);
-- joined a month ago, so every working day of the range is expected
update public.profiles set created_at = now() - interval '30 days', approved_at = now() - interval '30 days'
 where id in (select id from test.users where name like 'drv\_%');
select test.check((select count(*) = 15 from profiles where id in (select id from test.users where name like 'drv\_%') and status = 'ACTIVE'), 'the synthetic people exist and are active');
select test.check(private.direct_lead_of(test.id('drv_m4')) is null, 'fixtures: the Field team has no Team Lead (m4 reports to the Department Head)');

set role authenticated;
select test.login('sa');
select set_operations_head(test.id('drv_oh'), true, 'test');
select operations_head_scope_set(test.id('drv_oh'), array[test.dept('drv-a'), test.dept('drv-c')], array[test.dept('drv-a'), test.dept('drv-c')]);
select set_operations_head(test.id('drv_ohb'), true, 'test');
select operations_head_scope_set(test.id('drv_ohb'), array[test.dept('drv-b')], array[test.dept('drv-b')]);
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(private.owner_of_department(test.dept('drv-a')) = test.id('drv_oh') and private.owner_of_department(test.dept('drv-c')) = test.id('drv_oh')
                  and private.owner_of_department(test.dept('drv-b')) = test.id('drv_ohb'), 'fixtures: one Operations Head for Alpha and Gamma, another for Beta');

-- m1 has a task (the report links it); m2 has none
create or replace function test.drvtask(p_owner text, p_title text, p_status text) returns uuid language sql security definer set search_path = '' as $$
  insert into public.work_tasks (department_id, team_id, title, assigned_by, assignee_id, status, progress, completed_at)
  values (test.dept('drv-a'), test.team('drv-a', 'Sales'), p_title, test.id('sa'), test.id(p_owner), p_status, case when p_status = 'COMPLETED' then 100 else 40 end,
          case when p_status = 'COMPLETED' then now() end)
  returning id $$;
insert into drv select 't1', test.drvtask('drv_m1', 'DRV Follow up leads', 'IN_PROGRESS') on conflict (k) do update set v = excluded.v;

\echo '   the word limits: Work Completed 150, Work Pending 100, Additional Note 50'
select private.report_word_limits(test.dw(150), test.dw(100), test.dw(50));
select test.check(true, 'Work Completed 150, Work Pending 100 and an Additional Note of 50 words are accepted');
select test.must_fail($$select private.report_word_limits(test.dw(10), test.dw(101), null)$$, 'Work Pending with 101 words is refused', 'Work Pending can have at most 100 words');
select test.must_fail($$select private.report_word_limits(test.dw(151), null, null)$$, 'Work Completed with 151 words is refused', 'Work Completed can have at most 150 words');
select test.must_fail($$select private.report_word_limits(test.dw(10), null, test.dw(51))$$, 'an Additional Note with 51 words is refused', 'Additional Note can have at most 50 words');

\echo '   Scenario A and B: a Team Member submits with and without assigned tasks'
set role authenticated;
select test.login('drv_m1');
select test.check((select jsonb_array_length(c -> 'visibleTo') = 3 from (select work_reports_context() c) x),
  'the form names the three people the report becomes visible to (Team Lead, Department Head, Operations Head)');
insert into drv select 'r1', test.drvsave(test.dday(), jsonb_build_object('assignedTasks', jsonb_build_array(test.drv('t1')), 'workCompleted', test.dw(20), 'pendingWork', test.dw(5)))
  on conflict (k) do update set v = excluded.v;
select test.check((work_report_submit(test.drv('r1')) ->> 'status') = 'SUBMITTED', 'Scenario A: the report with an assigned task is submitted');
select test.login('drv_m2');
insert into drv select 'r2', test.drvsave(test.dday(), jsonb_build_object('workCompleted', test.dw(15), 'pendingWork', test.dw(8), 'remarks', test.dw(4)))
  on conflict (k) do update set v = excluded.v;
select test.check((work_report_submit(test.drv('r2')) ->> 'status') = 'SUBMITTED', 'Scenario B: the report with no assigned task is submitted');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check((select count(*) = 1 from public.work_reports where author_id = test.id('drv_m2') and report_date = test.dday()), 'one report record, not one per recipient');

\echo '   visible at once to the Team Lead, the Department Head and the Operations Head (no approval yet)'
set role authenticated;
select test.login('drv_tl1');
select test.check(test.drvhas(test.drvh(), test.id('drv_m1'), test.drv('r1')) and test.drvhas(test.drvh(), test.id('drv_m2'), test.drv('r2')),
  'the Team Lead sees both reports at once (with and without tasks)');
select test.check((daily_report_view(test.drv('r2')) #>> '{content,workCompleted}') = test.dw(15), 'the Team Lead opens the full report');
select test.check((select test.drvh() #>> '{departments,0,teams,0,members,0,teamId}') = test.team('drv-a', 'Sales')::text
                  and test.drvcard(test.drvh(), test.id('drv_m3')) is null,
  'the Team Lead sees only their own team (not the Support team''s member)');
select test.login('drv_dha');
select test.check(test.drvhas(test.drvh(), test.id('drv_m1'), test.drv('r1')) and test.drvhas(test.drvh(), test.id('drv_m2'), test.drv('r2')),
  'the Department Head sees both reports while the Team Lead has not approved them');
select test.check((daily_report_view(test.drv('r1')) -> 'tasks' -> 0 ->> 'title') = 'DRV Follow up leads', 'the Department Head opens it, with the assigned task');
select test.check(jsonb_array_length(daily_report_view(test.drv('r2')) -> 'tasks') = 0, 'a report with no task opens too (no task linked)');
select test.login('drv_oh');
select test.check(test.drvhas(test.drvh(), test.id('drv_m1'), test.drv('r1')) and test.drvhas(test.drvh(), test.id('drv_m2'), test.drv('r2')),
  'the Operations Head sees the Team Members'' reports at once (no weekly report, no approval)');
select test.check((daily_report_view(test.drv('r2')) ->> 'status') = 'SUBMITTED', 'the Operations Head opens it; opening it changes nothing');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check((test.drvr(test.drv('r1'))).status = 'SUBMITTED', 'reading by a higher authority does not mark the report "under review"');
select test.check(test.drvnotes('drv_tl1', test.drv('r2')) = 'REPORT_SUBMITTED' and test.drvnotes('drv_dha', test.drv('r2')) = 'DAILY_REPORT_SUBMITTED'
                  and test.drvnotes('drv_oh', test.drv('r2')) = 'DAILY_REPORT_SUBMITTED',
  'the Team Lead, the Department Head and the Operations Head are each notified once');
select test.check(test.drvnotes('drv_tl2', test.drv('r2')) = '' and test.drvnotes('drv_dhb', test.drv('r2')) = '' and test.drvnotes('drv_ohb', test.drv('r2')) = '',
  'nobody outside the hierarchy is notified');

\echo '   nobody else sees it'
set role authenticated;
select test.login('drv_tl2');
select test.must_fail($$select daily_report_view(test.drv('r1'))$$, 'another team''s Team Lead cannot open it', 'NOT_FOUND');
select test.login('drv_tlb');
select test.must_fail($$select daily_report_view(test.drv('r1'))$$, 'another department''s Team Lead cannot open it', 'NOT_FOUND');
select test.login('drv_dhb');
select test.must_fail($$select daily_report_view(test.drv('r1'))$$, 'another department''s Department Head cannot open it', 'NOT_FOUND');
select test.check(test.drvcard(test.drvh(), test.id('drv_m1')) is null, 'and does not list the member');
select test.login('drv_ohb');
select test.must_fail($$select daily_report_view(test.drv('r1'))$$, 'another department''s Operations Head cannot open it', 'NOT_FOUND');
select test.check(test.drvcard(test.drvh(), test.id('drv_m1')) is null and test.drvcard(test.drvh(), test.id('drv_mb')) is not null,
  'and lists only their own department''s people');
select test.login('drv_m2');
select test.must_fail($$select daily_report_view(test.drv('r1'))$$, 'a colleague cannot open it', 'NOT_FOUND');
select test.must_fail($$select test.drvh()$$, 'a Team Member has no hierarchy view', 'FORBIDDEN');
select test.check((daily_report_view(test.drv('r2')) ->> 'id') = test.drv('r2')::text, 'the author opens their own report');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   a Team Lead''s and a Department Head''s own reports'
set role authenticated;
select test.login('drv_tl1');
insert into drv select 'rtl', test.drvsave(test.dday(), jsonb_build_object('workCompleted', test.dw(12))) on conflict (k) do update set v = excluded.v;
select test.check((work_report_submit(test.drv('rtl')) ->> 'status') = 'SUBMITTED', 'the Team Lead submits their own report');
select test.login('drv_dha');
select test.check(test.drvhas(test.drvh(), test.id('drv_tl1'), test.drv('rtl')), 'the Department Head sees it at once');
select test.login('drv_oh');
select test.check(test.drvhas(test.drvh(), test.id('drv_tl1'), test.drv('rtl')), 'the Operations Head sees it at once, without the Department Head''s approval');
select test.login('drv_dha');
insert into drv select 'rdh', test.drvsave(test.dday(), jsonb_build_object('workCompleted', test.dw(12))) on conflict (k) do update set v = excluded.v;
select test.check((work_report_submit(test.drv('rdh')) ->> 'status') = 'SUBMITTED', 'the Department Head submits their own report');
select test.login('drv_oh');
select test.check(test.drvhas(test.drvh(), test.id('drv_dha'), test.drv('rdh')), 'the Operations Head sees the Department Head''s report');
select test.login('drv_tl1');
select test.must_fail($$select daily_report_view(test.drv('rdh'))$$, 'a Team Lead cannot open the Department Head''s report', 'NOT_FOUND');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(test.drvnotes('drv_dha', test.drv('rtl')) = 'REPORT_SUBMITTED' and test.drvnotes('drv_oh', test.drv('rtl')) = 'DAILY_REPORT_SUBMITTED'
                  and test.drvnotes('drv_oh', test.drv('rdh')) = 'REPORT_SUBMITTED', 'the Team Lead''s report notifies the Department Head and the Operations Head; the Department Head''s the Operations Head');

\echo '   a Team Member with no Team Lead submits to the Department Head'
set role authenticated;
select test.login('drv_m4');
select test.check((select c #>> '{reportsTo,0,id}' = test.id('drv_dha')::text from (select work_reports_context() c) x), 'the form names the Department Head');
insert into drv select 'r4', test.drvsave(test.dday(), jsonb_build_object('workCompleted', test.dw(11))) on conflict (k) do update set v = excluded.v;
select test.check((work_report_submit(test.drv('r4')) ->> 'status') = 'PENDING_DEPARTMENT_HEAD', 'the report is submitted (it was refused before)');
select test.login('drv_dha');
select test.check(test.drvhas(test.drvh(), test.id('drv_m4'), test.drv('r4'))
                  and exists (select 1 from jsonb_array_elements(test.drvh() #> '{departments,0,directMembers}') x where x ->> 'id' = test.id('drv_m4')::text),
  'the Department Head sees it among the members reporting to them directly');
select test.check((daily_report_view(test.drv('r4')) ->> 'canReview')::boolean, 'and may review it');
select test.check((work_report_review(test.drv('r4'), 'APPROVED', null) ->> 'status') = 'APPROVED', 'the Department Head''s review completes it');
select test.login('drv_oh');
select test.check(test.drvhas(test.drvh(), test.id('drv_m4'), test.drv('r4')), 'the Operations Head sees it too');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   reviews are information only'
set role authenticated;
select test.login('drv_tl1');
select test.check((work_report_review(test.drv('r1'), 'REVISION_REQUIRED', 'Name the customers') ->> 'status') = 'REVISION_REQUIRED', 'the Team Lead sends one report back');
select test.login('drv_dha');
select test.check(test.drvhas(test.drvh(), test.id('drv_m1'), test.drv('r1')), 'the Department Head still sees it');
select test.login('drv_oh');
select test.check(test.drvhas(test.drvh(), test.id('drv_m1'), test.drv('r1')) and (daily_report_view(test.drv('r1')) ->> 'reviewed')::boolean,
  'and so does the Operations Head, with the review shown as information');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   counts, the Operations Head''s departments and the filters'
set role authenticated;
select test.login('drv_oh');
select test.check((select jsonb_agg(d ->> 'name' order by d ->> 'name') = '["DRV Alpha", "DRV Gamma"]'::jsonb from jsonb_array_elements(test.drvh() -> 'departments') d),
  'the Operations Head sees every assigned department (Alpha and Gamma), not Beta');
select test.check((select (d #>> '{summary,departmentHeads}')::int = 1 and (d #>> '{summary,teamLeads}')::int = 2 and (d #>> '{summary,teamMembers}')::int = 4
                     and (d #>> '{summary,expected}')::int = 7 and (d #>> '{summary,submitted}')::int = 5 and (d #>> '{summary,pending}')::int = 2
                     and (d #>> '{summary,percent}')::int = 71
                     from jsonb_array_elements(test.drvh() -> 'departments') d where d ->> 'name' = 'DRV Alpha'),
  'Alpha: 1 Department Head, 2 Team Leads, 4 Team Members; 7 expected, 5 submitted, 2 pending, 71%');
select test.check((test.drvcard(test.drvh(), test.id('drv_m3')) ->> 'status') = 'PENDING', 'a member who did not submit is Pending Submission');
select test.check((select jsonb_array_length(h -> 'departments') = 1 and test.drvcard(h, test.id('drv_mc')) is not null and test.drvcard(h, test.id('drv_m1')) is null
                     from (select daily_reports_hierarchy(test.dday(), test.dday(), test.dept('drv-c')) h) x), 'the department filter');
select test.check((select test.drvcard(h, test.id('drv_m3')) is not null and test.drvcard(h, test.id('drv_m1')) is null
                     from (select daily_reports_hierarchy(test.dday(), test.dday(), null, test.team('drv-a', 'Support')) h) x), 'the team filter');
select test.check((select test.drvcard(h, test.id('drv_m3')) is not null and test.drvcard(h, test.id('drv_m2')) is null
                     from (select daily_reports_hierarchy(test.dday(), test.dday(), null, null, null, null, 'PENDING') h) x), 'Pending Reports');
select test.check((select test.drvcard(h, test.id('drv_m2')) is not null and test.drvcard(h, test.id('drv_m3')) is null
                     from (select daily_reports_hierarchy(test.dday(), test.dday(), null, null, null, null, 'SUBMITTED') h) x), 'Submitted Reports');
select test.check((select test.drvcard(h, test.id('drv_m2')) is not null and test.drvcard(h, test.id('drv_m1')) is null
                     from (select daily_reports_hierarchy(test.dday(), test.dday(), null, null, null, 'drv M2') h) x), 'the employee name search');
select test.check(jsonb_array_length(daily_reports_hierarchy(test.dday() - 6, test.dday()) #> '{options,teams}') >= 4, 'filter options come from the authorised scope');
select test.must_fail($$select daily_reports_hierarchy(test.dday(), test.dday() - 1)$$, 'a range that ends before it starts is refused', 'VALIDATION_ERROR');
select test.must_fail($$select daily_reports_hierarchy(test.dday() - 120, test.dday())$$, 'a range longer than 93 days is refused', 'VALIDATION_ERROR');
select test.must_fail($$select daily_reports_hierarchy(test.dday(), test.dday(), null, null, null, null, 'APPROVED')$$, 'an unknown status filter is refused', 'VALIDATION_ERROR');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   editing a previous report: the same record, the first submission kept, visible at once'
select test.check((test.drvr(test.drv('r2'))).first_submitted_at is not null, 'fixtures: the first submission time is recorded');
insert into drv select 'first', null on conflict (k) do nothing;
create or replace function test.drvfirst(p uuid) returns timestamptz language sql stable security definer set search_path = '' as $$ select first_submitted_at from public.work_reports where id = p $$;
create table if not exists drv_ts (k text primary key, v timestamptz);
grant all on drv_ts to authenticated;
insert into drv_ts select 'r2', test.drvfirst(test.drv('r2')) on conflict (k) do update set v = excluded.v;
set role authenticated;
select test.login('drv_m2');
select work_report_edit_resubmit(test.drv('r2'), test.dw(18), test.dw(6), null, null);
select test.login('drv_oh');
select test.check((daily_report_view(test.drv('r2')) #>> '{content,workCompleted}') = test.dw(18), 'the Operations Head sees the updated text at once');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check((select count(*) = 1 from public.work_reports where author_id = test.id('drv_m2') and report_date = test.dday()), 'still one report record');
select test.check((select r.first_submitted_at = (select v from drv_ts where k = 'r2') and r.last_edited_at is not null and r.edit_count = 1
                     from public.work_reports r where r.id = test.drv('r2')), 'the original submission time is kept; the latest edit is recorded');
select test.check(test.drvnotes('drv_oh', test.drv('r2')) = 'DAILY_REPORT_SUBMITTED,DAILY_REPORT_UPDATED' and test.drvnotes('drv_dha', test.drv('r2')) = 'DAILY_REPORT_SUBMITTED,DAILY_REPORT_UPDATED',
  'the Department Head and the Operations Head are told of the update, once each');
set role authenticated;
select test.login('drv_m4');
select test.check((work_report_edit_resubmit(test.drv('r4'), test.dw(13), null, null, null) ->> 'id') = test.drv('r4')::text,
  'a member with no Team Lead can edit and resubmit too');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check((test.drvr(test.drv('r4'))).status = 'PENDING_DEPARTMENT_HEAD', 'it goes back to the Department Head');

\echo '   no direct table access'
set role authenticated;
select test.login('drv_oh');
select test.must_fail($$select count(*) from public.work_reports$$, 'the app role still cannot read the table directly');
reset role;
select set_config('request.jwt.claims', '', false);
\echo '   daily reports direct visibility: done'
