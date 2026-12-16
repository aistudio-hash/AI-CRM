-- =============================================================================
-- An Operations Head sees the Department Heads of their own departments and functions (migration 20270423000100).
-- Synthetic departments (all prefixed ohd-):
--   ohd-a  Sales + Support teams, a SALES Department Head and a SUPPORT Department Head
--   ohd-b  Sales + Support teams, ONE Department Head with no fixed side (both functions)
--   ohd-c  Sales + Support teams, a SALES and a SUPPORT head: assigned to NO Operations Head here
--   ohd-t  D Talk shape: Sales + Support teams, Support facet department ohd-tw, a SALES head and a head with no side
-- Operations Heads: Sales only (a, b), Support only (a, b), both (a, b), Support only over the facet ohd-tw.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Operations Head sees Department Heads: attendance, lunch, corrections, department page, people, tasks, reports'
reset role;
select set_config('request.jwt.claims', '', false);
select set_config('request.headers', '', false);
-- earlier suites re-apply older migrations: bring back the latest definitions first, then the migration under test, twice (re-runnable)
\i supabase/migrations/20270416000100_daily_reports_repair.sql
\i supabase/migrations/20270423000100_oh_sees_department_heads.sql
\i supabase/migrations/20270423000100_oh_sees_department_heads.sql
\i supabase/tests/legacy_correction_request.sql

delete from work_tasks where department_id in (select id from departments where slug like 'ohd-%');
delete from attendance_correction_requests where profile_id in (select id from test.users where name like 'ohd\_%');
delete from department_function_owner where department_id in (select id from departments where slug like 'ohd-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'ohd-%');
delete from auth.users where email like 'ohd.%@example.com';
delete from test.users where name like 'ohd\_%';
delete from teams where department_id in (select id from departments where slug like 'ohd-%');
delete from departments where facet_of in (select id from departments where slug like 'ohd-%');
delete from departments where slug like 'ohd-%';
insert into departments (slug, name) values ('ohd-a', 'OHD Alpha'), ('ohd-b', 'OHD Beta'), ('ohd-c', 'OHD Gamma'), ('ohd-t', 'OHD Talk');
insert into departments (slug, name, facet_of, facet_division) select 'ohd-tw', 'OHD Talk Support', id, 'SUPPORT' from departments where slug = 'ohd-t';
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('ohd-a', 'ohd-b', 'ohd-c', 'ohd-t');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug in ('ohd-a', 'ohd-b', 'ohd-c', 'ohd-t');

create or replace function test.ohd_mk(p_name text, p_role text, p_dept text, p_division text default null, p_team text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ohd.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'OHD ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division, 'provisioned_operations_head', case when p_ops then true end))) $$;
-- the request headers of the department switch
create or replace function test.ohd_hdr(p_dept text, p_division text default null) returns void language sql as $$
  select set_config('request.headers', jsonb_strip_nulls(jsonb_build_object('x-active-department', test.dept(p_dept)::text, 'x-active-division', p_division))::text, false) $$;
create or replace function test.ohd_nohdr() returns void language sql as $$ select set_config('request.headers', '', false) $$;
-- which of the synthetic Department Heads / Team Leads / Team Members appear anywhere in a JSON result (their names are unique)
create or replace function test.ohd_dhs(j jsonb) returns text language sql immutable as $$
  select coalesce(string_agg(n, ' ' order by n), '-') from unnest(array['dha_s', 'dha_p', 'dhb_n', 'dhc_s', 'dhc_p', 'dht_s', 'dht_n']) n where j::text like '%"OHD ' || n || '"%' $$;
create or replace function test.ohd_people(j jsonb) returns text language sql immutable as $$
  select coalesce(string_agg(n, ' ' order by n), '-') from unnest(array['tla_s', 'tla_p', 'tma_s', 'tma_p', 'tlb_s', 'tmb_s', 'tmb_p', 'tlc_s', 'tmc_s', 'tlt_s', 'tmt_p']) n where j::text like '%"OHD ' || n || '"%' $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   people'
select test.ohd_mk('ohd_dha_s', 'DEPARTMENT_HEAD', 'ohd-a', 'SALES');
select test.ohd_mk('ohd_dha_p', 'DEPARTMENT_HEAD', 'ohd-a', 'SUPPORT');
select test.ohd_mk('ohd_dhb_n', 'DEPARTMENT_HEAD', 'ohd-b');
select test.ohd_mk('ohd_dhc_s', 'DEPARTMENT_HEAD', 'ohd-c', 'SALES');
select test.ohd_mk('ohd_dhc_p', 'DEPARTMENT_HEAD', 'ohd-c', 'SUPPORT');
select test.ohd_mk('ohd_dht_s', 'DEPARTMENT_HEAD', 'ohd-t', 'SALES');
select test.ohd_mk('ohd_dht_n', 'DEPARTMENT_HEAD', 'ohd-t');
select test.ohd_mk('ohd_tla_s', 'TEAM_HEAD', 'ohd-a', null, 'Sales');
select test.ohd_mk('ohd_tla_p', 'TEAM_HEAD', 'ohd-a', null, 'Support');
select test.ohd_mk('ohd_tma_s', 'TEAM_MEMBER', 'ohd-a', null, 'Sales');
select test.ohd_mk('ohd_tma_p', 'TEAM_MEMBER', 'ohd-a', null, 'Support');
select test.ohd_mk('ohd_tlb_s', 'TEAM_HEAD', 'ohd-b', null, 'Sales');
select test.ohd_mk('ohd_tmb_s', 'TEAM_MEMBER', 'ohd-b', null, 'Sales');
select test.ohd_mk('ohd_tmb_p', 'TEAM_MEMBER', 'ohd-b', null, 'Support');
select test.ohd_mk('ohd_tlc_s', 'TEAM_HEAD', 'ohd-c', null, 'Sales');
select test.ohd_mk('ohd_tmc_s', 'TEAM_MEMBER', 'ohd-c', null, 'Sales');
select test.ohd_mk('ohd_tlt_s', 'TEAM_HEAD', 'ohd-t', null, 'Sales');
select test.ohd_mk('ohd_tmt_p', 'TEAM_MEMBER', 'ohd-t', null, 'Support');
select test.ohd_mk('ohd_ops_sal', 'DEPARTMENT_HEAD', 'ohd-a', 'SALES', null, true);
select test.ohd_mk('ohd_ops_sup', 'DEPARTMENT_HEAD', 'ohd-a', 'SUPPORT', null, true);
select test.ohd_mk('ohd_ops_all', 'DEPARTMENT_HEAD', 'ohd-a', null, null, true);
select test.ohd_mk('ohd_ops_tw', 'DEPARTMENT_HEAD', 'ohd-t', 'SUPPORT', null, true);
set role authenticated;
select test.login('sa');
select operations_head_assign_new(test.id('ohd_ops_sal'), array[test.dept('ohd-a'), test.dept('ohd-b')]);
select operations_head_assign_new(test.id('ohd_ops_sup'), array[test.dept('ohd-a'), test.dept('ohd-b')]);
select operations_head_assign_new(test.id('ohd_ops_all'), array[test.dept('ohd-a'), test.dept('ohd-b')]);
select operations_head_assign_new(test.id('ohd_ops_tw'), array[test.dept('ohd-tw')]);
reset role;
-- who is accountable for the reports of each function (the reports follow the accountable Operations Head, as for Team Leads and Members)
update department_operations_owner set operations_head_id = test.id('ohd_ops_all') where department_id in (test.dept('ohd-a'), test.dept('ohd-b'));
insert into department_function_owner (department_id, division, operations_head_id)
select d, 'SALES', test.id('ohd_ops_sal') from unnest(array[test.dept('ohd-a'), test.dept('ohd-b')]) d
union all select d, 'SUPPORT', test.id('ohd_ops_sup') from unnest(array[test.dept('ohd-a'), test.dept('ohd-b')]) d
on conflict (department_id, division) do update set operations_head_id = excluded.operations_head_id;
select test.check((select count(*) = 22 from profiles where id in (select id from test.users where name like 'ohd\_%') and status = 'ACTIVE'), 'the people exist');

-- everybody punched in today and had a lunch break (so every list has rows)
insert into attendance_records (profile_id, attendance_date, punch_in_at)
select p.id, private.office_today(), now() - interval '4 hours' from profiles p where p.email like 'ohd.%@example.com'
on conflict (profile_id, attendance_date) do update set punch_in_at = excluded.punch_in_at;
insert into attendance_lunches (profile_id, attendance_date, started_at, ended_at)
select p.id, private.office_today(), now() - interval '3 hours', now() - interval '2 hours' from profiles p where p.email like 'ohd.%@example.com';

\echo '   the new rule, directly'
select test.check(private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('ohd_dha_s')), 'Sales Operations Head: the Sales Department Head of their department');
select test.check(private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('ohd_dhb_n')), 'Sales Operations Head: a Department Head with no side (both functions)');
select test.check(not private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('ohd_dha_p')), 'Sales Operations Head: not the Support Department Head');
select test.check(not private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('ohd_dhc_s')) and not private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('ohd_dhc_p')),
  'nobody of a department that is not assigned');
select test.check(private.oh_supervises_head(test.id('ohd_ops_sup'), test.id('ohd_dhb_n')) and not private.oh_supervises_head(test.id('ohd_ops_sup'), test.id('ohd_dha_s')), 'Support Operations Head: the side-less head, not the Sales head');
select test.check(private.oh_supervises_head(test.id('ohd_ops_all'), test.id('ohd_dha_s')) and private.oh_supervises_head(test.id('ohd_ops_all'), test.id('ohd_dha_p'))
  and private.oh_supervises_head(test.id('ohd_ops_all'), test.id('ohd_dhb_n')), 'Sales + Support Operations Head: all three, in both departments');
select test.check(not private.oh_supervises_head(test.id('ohd_ops_all'), test.id('ohd_ops_sal')), 'never another Operations Head');
select test.check(not private.oh_supervises_head(test.id('ohd_dha_s'), test.id('ohd_dha_p')) and not private.oh_supervises_head(test.id('ohd_dhb_n'), test.id('ohd_dha_s')),
  'a plain Department Head is not an Operations Head: the rule never applies to them');
select test.check(not private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('ohd_tla_s')) and not private.oh_supervises_head(test.id('ohd_ops_sal'), test.id('sa')),
  'and it is about Department Heads only (not a Team Lead, not the Super Admin)');
select test.check(private.oh_supervises_head(test.id('ohd_ops_tw'), test.id('ohd_dht_n')) and not private.oh_supervises_head(test.id('ohd_ops_tw'), test.id('ohd_dht_s')),
  'a facet department (Wabatalk shape): the Support Operations Head of D Talk Support sees the side-less head, not the Sales head');
set role authenticated;
select test.login('ohd_ops_sal');
select test.must_fail($$select private.oh_supervises_head(auth.uid(), auth.uid())$$, 'the helper is not callable from the browser', 'permission denied');
reset role;

\echo '   Attendance > Team attendance (and the dashboard card): attendance_team_overview'
set role authenticated;
select test.ohd_nohdr();
select test.login('ohd_ops_sal');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dha_s dhb_n', 'Sales OH: the Sales head and the side-less head of both departments, nobody else');
select test.check(test.ohd_people(attendance_team_overview()) = 'tla_s tlb_s tma_s tmb_s', 'Sales OH: the Sales Team Leads and Members as before');
select test.check((select bool_and(e ->> 'status' is not null and e ->> 'punchInAt' is not null) from jsonb_array_elements(attendance_team_overview() -> 'rows') e where e ->> 'name' like 'OHD dh%'),
  'the Department Heads come with their status and Punch In time');
select test.check(test.ohd_dhs(attendance_team_overview(null, test.dept('ohd-b'))) = 'dhb_n' and test.ohd_dhs(attendance_team_overview(null, test.dept('ohd-a'))) = 'dha_s', 'the department drop-down narrows to that department''s heads');
select test.check(attendance_team_overview()::text not like '%"OHD ops_all"%' and attendance_team_overview()::text not like '%"OHD ops_sup"%',
  'no other Operations Head is added to the list');
select test.login('ohd_ops_sup');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dha_p dhb_n', 'Support OH: the Support head and the side-less head');
select test.check(test.ohd_people(attendance_team_overview()) = 'tla_p tma_p tmb_p', 'Support OH: the Support Team Leads and Members as before');
select test.login('ohd_ops_all');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dha_p dha_s dhb_n', 'Sales + Support OH with two departments: the Department Heads of both departments and both functions');
select test.check(test.ohd_dhs(attendance_team_overview()) !~ 'dhc|dht', 'and none of the unassigned departments');
select test.login('ohd_ops_tw');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dht_n', 'a Support OH of a facet department: the side-less head of the base department, not its Sales head');
select test.check(test.ohd_people(attendance_team_overview()) = 'tmt_p', 'and its Support people only');

\echo '   nobody else gains anything'
select test.login('ohd_dha_s');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dha_s', 'a Sales Department Head sees what they saw before: themselves, not the Support head, not the side-less head of another department');
select test.login('ohd_dhb_n');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dhb_n', 'a Department Head with no side sees only the department''s own');
select test.login('ohd_tla_s');
select test.check(test.ohd_dhs(attendance_team_overview()) = '-' and test.ohd_people(attendance_team_overview()) like '%tla_s%' and test.ohd_people(attendance_team_overview()) !~ 'tla_p|tlb_s|tmb',
  'a Team Lead sees their own team only, no Department Head');
select test.login('ohd_tma_s');
select test.must_fail($$select attendance_team_overview()$$, 'a Team Member has no team attendance', 'FORBIDDEN');
reset role;

\echo '   Attendance > Lunch breaks: attendance_lunch_overview'
set role authenticated;
select test.login('ohd_ops_sal');
select test.check(test.ohd_dhs(attendance_lunch_overview(private.office_today(), private.office_today())) = 'dha_s dhb_n', 'Sales OH: the Sales head and the side-less head');
select test.check((select bool_and(e ->> 'role' is not null) from jsonb_array_elements(attendance_lunch_overview(private.office_today(), private.office_today()) -> 'rows') e where e ->> 'name' like 'OHD %'), 'every row names the role');
select test.check((select count(*) = 1 from jsonb_array_elements(attendance_lunch_overview(private.office_today(), private.office_today()) -> 'rows') e where e ->> 'name' = 'OHD dhb_n' and e ->> 'role' = 'DEPARTMENT_HEAD'), 'the Department Head row says DEPARTMENT_HEAD');
select test.check(attendance_lunch_overview(private.office_today(), private.office_today())::text not like '%"OHD ops_%', 'no Operations Head is listed (Sales OH)');
select test.login('ohd_ops_sup');
select test.check(test.ohd_dhs(attendance_lunch_overview(private.office_today(), private.office_today())) = 'dha_p dhb_n', 'Support OH: the Support head and the side-less head');
select test.login('ohd_ops_all');
select test.check(test.ohd_dhs(attendance_lunch_overview(private.office_today(), private.office_today())) = 'dha_p dha_s dhb_n', 'Sales + Support OH: all three; none of the unassigned departments');
select test.login('ohd_dha_s');
select test.must_fail($$select attendance_lunch_overview(private.office_today(), private.office_today())$$, 'a Department Head still has no lunch overview', 'FORBIDDEN');
reset role;

\echo '   Attendance > Corrections: who may decide a Department Head''s correction'
select test.check(private.attendance_can_approve(test.id('ohd_ops_sal'), test.id('ohd_dhb_n')) and private.attendance_can_approve(test.id('ohd_ops_sup'), test.id('ohd_dhb_n')),
  'the Sales and the Support OH may both decide the side-less head''s correction (the head works in both)');
select test.check(private.attendance_can_approve(test.id('ohd_ops_sal'), test.id('ohd_dha_s')) and not private.attendance_can_approve(test.id('ohd_ops_sal'), test.id('ohd_dha_p')),
  'the Sales OH decides the Sales head''s, never the Support head''s');
select test.check(not private.attendance_can_approve(test.id('ohd_ops_sal'), test.id('ohd_dhc_s')) and not private.attendance_can_approve(test.id('ohd_ops_all'), test.id('ohd_dhc_p')),
  'nobody of an unassigned department');
select test.check(not private.attendance_can_approve(test.id('ohd_dha_s'), test.id('ohd_dhb_n')) and not private.attendance_can_approve(test.id('ohd_dhb_n'), test.id('ohd_dha_s'))
  and not private.attendance_can_approve(test.id('ohd_tla_s'), test.id('ohd_dhb_n')), 'a Department Head or Team Lead decides nothing for a Department Head');
-- end to end: the side-less head asks to resume the day, the Sales Operations Head decides (a write they already have for fixed-side heads)
update attendance_records set punch_out_at = punch_in_at + interval '1 hour' where profile_id = test.id('ohd_dhb_n') and attendance_date = private.office_today();
insert into attendance_events (profile_id, attendance_date, kind, occurred_at, client_request_id, location_status)
  select test.id('ohd_dhb_n'), private.office_today(), 'PUNCH_OUT', now() - interval '3 hours', gen_random_uuid(), 'UNAVAILABLE';
set role authenticated;
select test.login('ohd_dhb_n');
select test.legacy_correction_request(private.office_today(), 'RESUME_DAY', null, 'I clicked Punch Out by mistake', null, '00000000-0000-4000-8000-00000000d0b1');
reset role;
select id as ohd_corr from attendance_correction_requests where profile_id = test.id('ohd_dhb_n') \gset
set role authenticated;
-- 20270510000100: corrections are decided only by HR and the Developers Team Lead (team_attendance_test.sql); the Operations Heads no longer are
select test.login('ohd_ops_sal');
select test.check((select count(*) = 0 from jsonb_array_elements(attendance_corrections('DECIDE') -> 'items') e where e::text like '%OHD dhb_n%'), 'it is no longer in the Sales OH''s list');
select test.must_fail(format('select attendance_correction_decide(%L, true, %L)', :'ohd_corr', 'ok'), 'and the Sales OH cannot decide it', 'NOT_FOUND');
select test.login('ohd_ops_all');
select test.check((select count(*) = 0 from jsonb_array_elements(attendance_corrections('DECIDE') -> 'items') e where e::text like '%OHD dhb_n%'), 'nor in the list of the OH of both functions');
select test.login('ohd_dha_s');
select test.check((select count(*) = 0 from jsonb_array_elements(attendance_corrections('DECIDE') -> 'items') e where e::text like '%OHD dhb_n%'), 'nor in a Department Head''s');
reset role;
select test.check((select status = 'PENDING' from attendance_correction_requests where profile_id = test.id('ohd_dhb_n')), 'it still waits for HR and the Developers Team Lead');

\echo '   Department attendance page: head_attendance_list (the department the head has open)'
set role authenticated;
select test.login('ohd_ops_sal');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(head_attendance_list()) = 'dha_s' and test.ohd_people(head_attendance_list()) = 'tla_s tma_s', 'Sales OH, Alpha: the Sales head only (the Support head no longer leaks in), the Sales people');
select test.ohd_hdr('ohd-b');
select test.check(test.ohd_dhs(head_attendance_list()) = 'dhb_n', 'Sales OH, Beta: the side-less head');
select test.login('ohd_ops_sup');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(head_attendance_list()) = 'dha_p' and test.ohd_people(head_attendance_list()) = 'tla_p tma_p', 'Support OH, Alpha: the Support head only (not the Sales head)');
select test.ohd_hdr('ohd-b');
select test.check(test.ohd_dhs(head_attendance_list()) = 'dhb_n', 'Support OH, Beta: the side-less head');
select test.login('ohd_ops_all');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(head_attendance_list()) = 'dha_p dha_s', 'both functions: both heads of Alpha');
select test.ohd_hdr('ohd-c');
select test.check(test.ohd_dhs(head_attendance_list()) !~ 'dhc' and test.ohd_people(head_attendance_list()) !~ 'tlc|tmc', 'asking for an unassigned department through the header shows none of it');
select test.login('ohd_dha_s');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(head_attendance_list()) = 'dha_p dha_s', 'a Department Head: the page lists what it listed before (both heads of the department)');
select test.ohd_nohdr();
reset role;

\echo '   the people a head may read (row-level security): task people, Members and access, search'
create or replace function test.ohd_profiles() returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(full_name order by full_name), '[]') from profiles where email like 'ohd.%@example.com' and role <> 'SUPER_ADMIN' $$;
grant execute on function test.ohd_profiles() to authenticated;
set role authenticated;
select test.login('ohd_ops_sal');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dha_s', 'Sales OH, Alpha: the Sales head, not the Support head');
select test.ohd_hdr('ohd-b');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dhb_n', 'Sales OH, Beta: the side-less head (was hidden), and nobody of Alpha');
select test.check(test.ohd_people(test.ohd_profiles()) = 'tlb_s tmb_s', 'and the Sales Team Lead and Member of Beta as before');
select test.ohd_hdr('ohd-c');
select test.check(test.ohd_dhs(test.ohd_profiles()) !~ 'dhc' and test.ohd_people(test.ohd_profiles()) !~ 'tlc|tmc', 'an unassigned department opened through the header: nothing of it');
select test.login('ohd_ops_sup');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dha_p', 'Support OH, Alpha: the Support head only (the Sales head no longer leaks in)');
select test.ohd_hdr('ohd-b');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dhb_n', 'Support OH, Beta: the side-less head');
select test.login('ohd_ops_all');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dha_p dha_s', 'both functions: both heads');
select test.ohd_hdr('ohd-b');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dhb_n', 'both functions, Beta: the side-less head');
select test.login('ohd_dha_s');
select test.ohd_hdr('ohd-a');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dha_s', 'a Sales Department Head: as before (their own side, not the Support head)');
select test.login('ohd_dhb_n');
select test.ohd_nohdr();
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dhb_n', 'a side-less Department Head: sees the department''s people as before');
select test.login('ohd_tlb_s');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dhb_n', 'a Team Lead still sees their department''s head');
select test.login('ohd_tmb_s');
select test.check(test.ohd_dhs(test.ohd_profiles()) = 'dhb_n', 'a Team Member still sees their department''s head');
select test.ohd_nohdr();
reset role;

\echo '   Tasks: the tasks given to Department Heads and their progress; the people the Assign page offers'
-- an Operations Head's task to the side-less head, and the head's own task to a Sales Team Lead of Beta (a Sales task)
insert into work_tasks (department_id, team_id, division, title, priority, assigned_by, assignee_id, status, progress)
values (test.dept('ohd-b'), null, null, 'OHD task for the side-less head', 'MEDIUM', test.id('ohd_ops_all'), test.id('ohd_dhb_n'), 'IN_PROGRESS', 40),
       (test.dept('ohd-a'), null, 'SALES', 'OHD task for the Sales head', 'MEDIUM', test.id('ohd_ops_sal'), test.id('ohd_dha_s'), 'IN_PROGRESS', 60),
       (test.dept('ohd-c'), null, 'SALES', 'OHD task in the unassigned department', 'MEDIUM', test.id('sa'), test.id('ohd_dhc_s'), 'ASSIGNED', 0);
insert into work_tasks (department_id, team_id, division, title, priority, assigned_by, assignee_id, status, progress)
select test.dept('ohd-b'), p.team_id, 'SALES', 'OHD head task to a Team Lead', 'MEDIUM', test.id('ohd_dhb_n'), p.id, 'ASSIGNED', 10 from profiles p where p.id = test.id('ohd_tlb_s');
set role authenticated;
select test.ohd_nohdr();
select test.login('ohd_ops_sal');
select test.check(test.ohd_dhs(operations_task_assignees()) = 'dha_s dhb_n', 'Assign page, Sales OH: the Sales head and the side-less head of both departments');
select test.login('ohd_ops_sup');
select test.check(test.ohd_dhs(operations_task_assignees()) = 'dha_p dhb_n', 'Assign page, Support OH: the Support head and the side-less head');
select test.login('ohd_ops_all');
select test.check(test.ohd_dhs(operations_task_assignees()) = 'dha_p dha_s dhb_n', 'Assign page, both functions: three heads from two departments');
select test.check((select count(distinct e ->> 'departmentId') = 2 from jsonb_array_elements(operations_task_assignees()) e), 'from BOTH assigned departments');
select test.check((select count(*) = 1 from jsonb_array_elements(operations_tasks()) e where e::text like '%OHD task for the side-less head%' and e::text like '%"progress": 40%'), 'their own task to the side-less head, with its progress');
select test.ohd_hdr('ohd-b');
select test.check((select count(*) = 2 from work_tasks where title like 'OHD %' and department_id = test.dept('ohd-b')), 'Beta''s tasks (the Operations Head''s and the head''s own) are readable by an Operations Head who has Beta open');
select test.login('ohd_ops_sal');
select test.check((select count(*) = 2 from work_tasks where title like 'OHD %' and department_id = test.dept('ohd-b')), 'a Sales OH also reads them: tasks of the side-less head and of the Sales team');
select test.login('ohd_ops_sup');
select test.check((select count(*) = 1 from work_tasks where title like 'OHD %' and department_id = test.dept('ohd-b')), 'a Support OH reads the head''s task but not the head''s Sales task to a Sales Team Lead');
select test.ohd_hdr('ohd-c');
select test.check((select count(*) = 0 from work_tasks where title like 'OHD %' and department_id = test.dept('ohd-c')), 'an unassigned department''s task is not readable, whatever the header says');
select test.login('ohd_ops_all');
select test.check((select count(*) = 0 from work_tasks where title like 'OHD %' and department_id = test.dept('ohd-c')), 'not for the OH of both functions either');
select test.ohd_nohdr();
reset role;

\echo '   Reports: the Operations dashboard, Department Head activity, daily reports and people'
set role authenticated;
select test.login('ohd_ops_sal');
select test.check(test.ohd_dhs(operations_dashboard()) = 'dha_s dhb_n', 'Operations dashboard, Sales OH: both departments'' heads of the function');
select test.check(jsonb_typeof(operations_department_activity(test.dept('ohd-b'))) = 'array', 'Department Head activity opens for an assigned department');
select test.must_fail(format('select operations_department_activity(%L)', test.dept('ohd-c')), 'and not for an unassigned one', 'NOT_FOUND');
select test.check(test.ohd_dhs(daily_reports_hierarchy(private.office_today() - 7, private.office_today())) = 'dha_s dhb_n', 'Daily reports hierarchy, Sales OH: the Department Heads section lists them');
select test.check(test.ohd_dhs(operations_people_daily(test.dept('ohd-b'), private.office_today() - 7, private.office_today())) = 'dhb_n', 'People and daily reports, Beta: the side-less head');
select test.must_fail(format('select operations_people_daily(%L, current_date - 7, current_date)', test.dept('ohd-c')), 'an unassigned department''s people are refused', 'NOT_FOUND');
select test.login('ohd_ops_sup');
select test.check(test.ohd_dhs(operations_dashboard()) = 'dha_p dhb_n', 'Operations dashboard, Support OH: the Support head and the side-less head');
select test.check(test.ohd_dhs(daily_reports_hierarchy(private.office_today() - 7, private.office_today())) = 'dha_p dhb_n', 'Daily reports hierarchy, Support OH');
select test.login('ohd_ops_all');
select test.check(test.ohd_dhs(operations_dashboard()) = 'dha_p dha_s dhb_n', 'Operations dashboard, both functions: three heads of two departments');
select test.check(test.ohd_dhs(daily_reports_hierarchy(private.office_today() - 7, private.office_today())) = 'dha_p dha_s dhb_n', 'Daily reports hierarchy, both functions: both departments');
select test.check((select count(*) = 2 from jsonb_array_elements(operations_dashboard() -> 'departments')), 'the dashboard lists exactly the two assigned departments');
select test.login('ohd_dha_s');
select test.must_fail($$select operations_dashboard()$$, 'a Department Head has no Operations dashboard', 'FORBIDDEN');
select test.must_fail($$select operations_people_daily(null, current_date - 7, current_date)$$, 'nor the company people report', 'FORBIDDEN');
select test.login('ohd_tla_s');
select test.must_fail($$select operations_dashboard()$$, 'a Team Lead neither', 'FORBIDDEN');
reset role;

\echo '   Performance: no Department Head performance record exists, so nothing is shown or widened'
select test.check(not exists (select 1 from performance_records where subject_id in (select id from profiles where role = 'DEPARTMENT_HEAD')), 'performance records are for Team Leads and Members only (a decision for the owner, see docs/OPERATIONS_HEAD.md)');

\echo '   running the migration again changes nothing'
\i supabase/migrations/20270423000100_oh_sees_department_heads.sql
set role authenticated;
select test.login('ohd_ops_sal');
select test.check(test.ohd_dhs(attendance_team_overview()) = 'dha_s dhb_n', 'same answer after a third run');
reset role;

-- clean up: later suites count profiles and departments
delete from work_tasks where department_id in (select id from departments where slug like 'ohd-%');
delete from attendance_correction_requests where profile_id in (select id from test.users where name like 'ohd\_%');
delete from department_function_owner where department_id in (select id from departments where slug like 'ohd-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'ohd-%');
delete from auth.users where email like 'ohd.%@example.com';
delete from test.users where name like 'ohd\_%';
delete from teams where department_id in (select id from departments where slug like 'ohd-%');
delete from departments where facet_of in (select id from departments where slug like 'ohd-%');
delete from departments where slug like 'ohd-%';
select set_config('request.headers', '', false);
\echo '=== OPERATIONS HEAD / DEPARTMENT HEADS TESTS PASSED ==='
