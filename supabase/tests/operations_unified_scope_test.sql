-- =============================================================================
-- An Operations Head whose function is Sales supervises International and Reseller (unified Sales + Support departments; migration 20270329000100).
-- Synthetic people only: ou_aarti (Operations Head, function SALES, home department ou-s, assigned ou-s + international + reseller),
-- the three roles of International and Reseller, a real Sales department ou-s with a Sales and a Support team, and ou-x (never assigned to her).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 300. Operations Head (function Sales) over the unified departments International and Reseller'
reset role;
select set_config('request.jwt.claims', '', false);

-- the migration, twice (it must be re-runnable)
\i supabase/migrations/20270329000100_operations_head_unified_departments.sql
\i supabase/migrations/20270329000100_operations_head_unified_departments.sql

delete from customers where name like 'OU %';
delete from work_report_packages where title like 'OU weekly %';
delete from meetings where title like 'OU %';
delete from work_tasks where title like 'OU task %';
delete from attendance_records where profile_id in (select id from test.users where name like 'ou\_%');
delete from auth.users where email like 'ou.%@example.com';
delete from test.users where name like 'ou\_%';
delete from teams where department_id in (select id from departments where slug in ('ou-s', 'ou-x', 'ou-i', 'ou-r'));
delete from departments where slug in ('ou-s', 'ou-x', 'ou-i', 'ou-r');
insert into departments (slug, name) values ('ou-s', 'OU Sales Shop'), ('ou-x', 'OU Other');
-- two unified Sales + Support departments (the shape of International and Reseller: the flag, one General team); own slugs so the test does not depend on the seeded ones
insert into departments (slug, name, unified_sales_support) values ('ou-i', 'OU International', true), ('ou-r', 'OU Reseller', true);
insert into teams (department_id, name, division) select d.id, d.name || ' Team', 'GENERAL' from departments d where d.slug in ('ou-i', 'ou-r');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('ou-s', 'ou-x');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug in ('ou-s', 'ou-x');

create or replace function test.oumk(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ou.' || p_name || '@example.com', jsonb_build_object('full_name', 'OU ' || p_name),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_role = 'DEPARTMENT_HEAD' then test.dept(p_dept) end,
      'provisioned_team_id', case when p_role <> 'DEPARTMENT_HEAD' then (select t.id from public.teams t where t.department_id = test.dept(p_dept)
                                                                            and (p_team is null or t.name = p_team) limit 1) end,
      'provisioned_head_division', p_division, 'provisioned_operations_head', case when p_ops then true end))) $$;
create or replace function test.hdr(p_department uuid, p_division text default null) returns void language sql as $$
  select set_config('request.headers', jsonb_strip_nulls(jsonb_build_object('x-active-department', p_department::text, 'x-active-division', p_division))::text, false) $$;
create or replace function test.nohdr() returns void language sql as $$ select set_config('request.headers', '', false) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.oumk('ou_aarti', 'DEPARTMENT_HEAD', 'ou-s', null, 'SALES', true);
select test.oumk('ou_i_head', 'DEPARTMENT_HEAD', 'ou-i');
select test.oumk('ou_i_lead', 'TEAM_HEAD', 'ou-i');
select test.oumk('ou_i_mem', 'TEAM_MEMBER', 'ou-i');
select test.oumk('ou_r_head', 'DEPARTMENT_HEAD', 'ou-r');
select test.oumk('ou_r_lead', 'TEAM_HEAD', 'ou-r');
select test.oumk('ou_r_mem', 'TEAM_MEMBER', 'ou-r');
select test.oumk('ou_s_sales', 'TEAM_MEMBER', 'ou-s', 'Sales');
select test.oumk('ou_s_supp', 'TEAM_MEMBER', 'ou-s', 'Support');
select test.oumk('ou_x_sales', 'TEAM_MEMBER', 'ou-x', 'Sales');
select test.oumk('ou_x_supp', 'TEAM_MEMBER', 'ou-x', 'Support');

set role authenticated;
select test.login('sa');
select operations_head_assign_new(test.id('ou_aarti'), array[test.dept('ou-s'), test.dept('ou-i'), test.dept('ou-r')]);
reset role;

-- the data: a lead and a customer / ticket in each department, a task, attendance (one on time, one late), one person in ou-x
insert into customers (owner_id, name, phone, lifecycle_stage) values
  (test.id('ou_i_mem'), 'OU Intl Lead', '+919833000001', 'LEAD'), (test.id('ou_i_lead'), 'OU Intl Customer', '+919833000002', 'CUSTOMER'),
  (test.id('ou_r_mem'), 'OU Resl Lead', '+919833000003', 'LEAD'), (test.id('ou_r_lead'), 'OU Resl Customer', '+919833000004', 'CUSTOMER'),
  (test.id('ou_s_sales'), 'OU Shop Lead', '+919833000005', 'LEAD'), (test.id('ou_s_supp'), 'OU Shop Customer', '+919833000006', 'CUSTOMER'),
  (test.id('ou_x_sales'), 'OU Other Lead', '+919833000007', 'LEAD'), (test.id('ou_x_supp'), 'OU Other Customer', '+919833000008', 'CUSTOMER');
insert into support_tickets (customer_id, department_id, team_id, subject, created_by, assignee_id)
select c.id, p.department_id, p.team_id, 'OU ticket ' || c.name, p.id, p.id
  from customers c join profiles p on p.id = c.owner_id where c.name like 'OU % Customer';
insert into work_tasks (department_id, team_id, title, assigned_by, assignee_id, due_date)
select p.department_id, p.team_id, 'OU task ' || p.full_name, test.id('sa'), p.id, private.office_today() + 2
  from profiles p where p.id in (test.id('ou_i_mem'), test.id('ou_r_mem'), test.id('ou_s_sales'), test.id('ou_x_sales'));
insert into task_daily_reports (task_id, author_id, department_id, team_id, report_date, work_completed, progress, status)
select w.id, w.assignee_id, w.department_id, w.team_id, private.office_today(), 'Called the leads and updated the sheet', 50, 'PENDING'
  from work_tasks w where w.title in ('OU task OU ou_i_mem', 'OU task OU ou_r_mem', 'OU task OU ou_x_sales');
update task_daily_reports set status = 'APPROVED' where author_id = test.id('ou_r_mem');
insert into work_report_packages (department_id, period_type, period_start, period_end, title, status, submitted_by_name) values
  (test.dept('ou-i'), 'WEEKLY', private.office_today() - 6, private.office_today(), 'OU weekly International', 'PENDING_OPERATIONS_HEAD', 'OU ou_i_head'),
  (test.dept('ou-r'), 'WEEKLY', private.office_today() - 6, private.office_today(), 'OU weekly Reseller draft', 'DRAFT', 'OU ou_r_head');
insert into meetings (kind, title, host_id, created_by, starts_at, ends_at, status, booked_via)
select 'DEMO', 'OU demo', test.id('ou_i_mem'), test.id('ou_i_mem'), now() - interval '3 hours', now() - interval '2 hours', 'SCHEDULED', 'STAFF';
insert into attendance_records (profile_id, attendance_date, punch_in_at)
select test.id(n), private.office_today(), (private.office_today()::text || ' ' || t || ' Asia/Kolkata')::timestamptz
  from (values ('ou_i_mem', '09:55'), ('ou_i_lead', '10:45'), ('ou_r_mem', '10:20'), ('ou_r_head', '10:50'), ('ou_s_sales', '10:00'), ('ou_x_sales', '09:50')) v(n, t)
on conflict do nothing;

create temp table ou_ids (k text primary key, v uuid);
grant all on ou_ids to authenticated;
insert into ou_ids select 'reseller_team', id from teams where department_id = test.dept('ou-r') limit 1;
insert into ou_ids select 'shop_team', id from teams where department_id = test.dept('ou-s') limit 1;

\echo '   the scope: International and Reseller are whole departments (both sides) although her function is Sales'
select test.check((select head_division = 'SALES' and is_operations_head from profiles where id = test.id('ou_aarti')), 'she is an Operations Head with the function Sales');
select test.check((select count(*) = 3 from private.scopes_of(test.id('ou_aarti'))), 'three scopes: her home department and the two unified departments (no duplicates)');
select test.check((select division is null from private.scopes_of(test.id('ou_aarti')) where department_id = test.dept('ou-i')), 'International: whole department');
select test.check((select division is null from private.scopes_of(test.id('ou_aarti')) where department_id = test.dept('ou-r')), 'Reseller: whole department');
select test.check((select division = 'SALES' from private.scopes_of(test.id('ou_aarti')) where department_id = test.dept('ou-s')), 'an ordinary department keeps her function (Sales only)');
select test.check(not exists (select 1 from private.scopes_of(test.id('ou_aarti')) where department_id = test.dept('ou-x')), 'ou-x is not in her scope');

set role authenticated;
select test.login('ou_aarti');
\echo '   attendance'
select test.check((select (o -> 'totals' ->> 'total')::int from (select attendance_team_overview() o) s) = 8,
  'attendance lists International (3), Reseller (3), herself and the Sales team of ou-s: 8 people');
select test.check((select count(*) = 6 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'department' in ('OU International', 'OU Reseller')), 'all six International and Reseller people are listed');
select test.check((select count(*) = 3 from jsonb_array_elements(attendance_team_overview(null, test.dept('ou-i')) -> 'rows')), 'department filter: International');
select test.check((select count(*) = 3 from jsonb_array_elements(attendance_team_overview(null, test.dept('ou-r')) -> 'rows')), 'department filter: Reseller');
select test.check((select count(*) = 2 from jsonb_array_elements(attendance_team_overview(null, null, null, 'LATE_ARRIVALS') -> 'rows') r where r ->> 'department' in ('OU International', 'OU Reseller')),
  'late arrivals: after 10:30 only (10:45 and 10:50), 10:20 is on time');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'department' = 'OU Other'), 'nobody from ou-x');
select test.check((select count(*) = 0 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'name' = 'OU ou_s_supp'), 'the Support team of her Sales-only department stays out of her scope');

\echo '   Sales and Support data of the two departments (the department she works in is the active one, as the header switch sends it)'
select test.hdr(test.dept('ou-i'));
select test.check((select count(*) = 2 from customers where name like 'OU Intl %'), 'International active: its lead (Sales) and its customer (Support)');
select test.check((select count(*) = 1 from support_tickets where subject like 'OU ticket OU Intl%'), 'International active: its support ticket');
select test.check((select count(*) = 1 from work_tasks where title = 'OU task OU ou_i_mem'), 'International active: its task');
select test.check((select count(*) = 0 from customers where name like 'OU Resl %' or name like 'OU Other %'), 'International active: nothing of Reseller or of a department she does not have');
select test.hdr(test.dept('ou-r'));
select test.check((select count(*) = 2 from customers where name like 'OU Resl %') and (select count(*) = 1 from support_tickets where subject like 'OU ticket OU Resl%')
                  and (select count(*) = 1 from work_tasks where title = 'OU task OU ou_r_mem'), 'Reseller active: its leads, customers, tickets and tasks');
select test.check((select count(*) = 0 from customers where name like 'OU Intl %'), 'Reseller active: nothing of International');
select test.hdr(test.dept('ou-x'));
select test.check((select count(*) = 0 from customers where name like 'OU Other %') and (select count(*) = 0 from support_tickets where subject like 'OU ticket OU Other%'),
  'a department she was not given cannot be made active: nothing of ou-x');
select test.hdr(test.dept('ou-s'));
select test.check((select count(*) = 1 from customers where name like 'OU Shop %'), 'her ordinary Sales department stays Sales only (the lead, not the Support customer)');
select test.nohdr();

\echo '   the Operations dashboard'
select test.check((select count(*) = 2 from jsonb_array_elements(operations_dashboard() -> 'departments') d where d ->> 'name' in ('OU International', 'OU Reseller')), 'International and Reseller are on the dashboard under their names');
select test.check((select (d ->> 'leads')::int + (d ->> 'customers')::int = 2 from jsonb_array_elements(operations_dashboard() -> 'departments') d where d ->> 'name' = 'OU International'), 'International counts its lead and its customer');
select test.check((select count(*) = 3 from jsonb_array_elements(operations_dashboard() -> 'departments') d), 'only her three departments');

\echo '   the supervision view: the twelve figures, the department selector, the other sections'
create temp table ou_o (k text primary key, j jsonb);
grant all on ou_o to authenticated;
insert into ou_o select 'all', unified_supervision('OVERVIEW');
insert into ou_o select 'intl', unified_supervision('OVERVIEW', test.dept('ou-i'));
insert into ou_o select 'resl', unified_supervision('OVERVIEW', test.dept('ou-r'));
select test.check((select jsonb_array_length(j -> 'departments') = 2 and (select array_agg(x ->> 'name' order by x ->> 'name') from jsonb_array_elements(j -> 'departments') x) = array['OU International', 'OU Reseller']
                     from ou_o where k = 'all'), 'the selector lists exactly International and Reseller (not her other departments), under their own names');
select test.check((select jsonb_array_length(j -> 'rows') = 2 from ou_o where k = 'all') and (select jsonb_array_length(j -> 'rows') = 1 from ou_o where k = 'intl') and (select j -> 'rows' -> 0 ->> 'name' = 'OU International' from ou_o where k = 'intl'),
  'All Assigned Departments: two rows; International alone: one row, only International');
select test.check((select (r ->> 'employees')::int = 3 and (r ->> 'present')::int = 2 and (r ->> 'late')::int = 1 from ou_o, jsonb_array_elements(j -> 'rows') r where k = 'all' and r ->> 'name' = 'OU International'),
  'International: 3 employees, 2 present, 1 late (10:45)');
select test.check((select (r ->> 'employees')::int = 3 and (r ->> 'present')::int = 2 and (r ->> 'late')::int = 1 from ou_o, jsonb_array_elements(j -> 'rows') r where k = 'all' and r ->> 'name' = 'OU Reseller'),
  'Reseller: 3 employees, 2 present, 1 late (10:50; 10:20 is on time)');
select test.check((select (r ->> 'tasksAssigned')::int = 1 and (r ->> 'tasksPending')::int = 1 and (r ->> 'tasksCompleted')::int = 0 and (r ->> 'reportsSubmitted')::int = 1 and (r ->> 'reportsPending')::int = 1
                     and (r ->> 'leads')::int = 1 and (r ->> 'appointments')::int = 1 and (r ->> 'salesActivities')::int = 2 and (r ->> 'supportActivities')::int = 1
                     from ou_o, jsonb_array_elements(j -> 'rows') r where k = 'all' and r ->> 'name' = 'OU International'),
  'International: task, pending report, lead + demo (2 Sales activities), 1 ticket (Support activity)');
select test.check((select (r ->> 'reportsSubmitted')::int = 1 and (r ->> 'reportsPending')::int = 0 from ou_o, jsonb_array_elements(j -> 'rows') r where k = 'all' and r ->> 'name' = 'OU Reseller'), 'Reseller: its report is approved, none pending');
select test.check((select sum((r ->> 'employees')::int) = 6 and sum((r ->> 'tasksAssigned')::int) = 2 and sum((r ->> 'present')::int) = 4 from ou_o, jsonb_array_elements(j -> 'rows') r where k = 'all'),
  'the combined figures are the sum of the two departments: no duplicates, nothing of ou-s or ou-x');
select test.check((select count(*) = 6 from jsonb_array_elements(unified_supervision('TEAM') -> 'rows') r where r ->> 'department' in ('OU International', 'OU Reseller'))
                  and (select count(*) = 6 from jsonb_array_elements(unified_supervision('TEAM') -> 'rows')), 'Team: the Department Heads, Team Leads and Team Members of both departments');
select test.check((select count(*) = 3 from jsonb_array_elements(unified_supervision('TEAM', test.dept('ou-r')) -> 'rows') r where r ->> 'department' = 'OU Reseller' and r ->> 'designation' is not null), 'Team filtered to Reseller');
select test.check((select jsonb_array_length(unified_supervision('SALES') -> 'rows') = 2 from (select 1) x), 'Sales: the leads of both departments');
select test.check((select jsonb_array_length(unified_supervision('SALES', test.dept('ou-r')) -> 'rows') = 1 and jsonb_array_length(unified_supervision('SALES') -> 'appointments') = 1 from (select 1) x), 'Sales: filter, and the demo');
select test.check((select jsonb_array_length(unified_supervision('SUPPORT') -> 'rows') = 2 and (unified_supervision('SUPPORT') ->> 'customers')::int = 2 from (select 1) x), 'Support: the tickets and customers of both departments');
select test.check((select jsonb_array_length(unified_supervision('TASKS') -> 'rows') = 2 from (select 1) x), 'Tasks: both departments, none of ou-s or ou-x');
select test.check((select jsonb_array_length(unified_supervision('REPORTS') -> 'daily') = 2 and jsonb_array_length(unified_supervision('REPORTS') -> 'weekly') = 1
                     and unified_supervision('REPORTS') #>> '{weekly,0,title}' = 'OU weekly International' from (select 1) x), 'Reports: the daily reports with their status; only the weekly report already submitted to her (not the draft)');
select test.check((select count(*) = 6 from jsonb_array_elements(unified_supervision('PERFORMANCE') -> 'rows')) and
                  (select (r ->> 'daysLate')::int = 1 and (r ->> 'daysPresent')::int = 1 from jsonb_array_elements(unified_supervision('PERFORMANCE') -> 'rows') r where r ->> 'name' = 'OU ou_i_lead'), 'Performance: one row per person, from the real tasks, reports and attendance');
select test.check((select count(*) = 1 from jsonb_array_elements(unified_supervision('PERFORMANCE', test.dept('ou-i'), null, test.id('ou_i_mem')) -> 'rows')), 'Performance: employee filter');
select test.check((select count(*) = 2 from jsonb_array_elements(unified_supervision('PERFORMANCE', null, (select v from ou_ids where k = 'reseller_team')) -> 'rows')), 'Performance: team filter (the Team Lead and the Team Member; a Department Head is in no team)');
select test.check((select jsonb_array_length(unified_supervision('MEETINGS') -> 'rows') = 1 from (select 1) x), 'Meetings of the two departments');
select test.check((select jsonb_array_length(unified_supervision('TASKS', null, null, null, private.office_today() + 5, private.office_today() + 9) -> 'rows') = 0 from (select 1) x), 'date range: tasks created outside it are not listed');

\echo '   permissions: nothing outside her two departments, nothing for anyone who does not supervise them'
select test.must_fail($$select unified_supervision('OVERVIEW', test.dept('ou-x'))$$, 'ou-x (not assigned, not unified) is refused', 'not found');
select test.must_fail($$select unified_supervision('OVERVIEW', test.dept('ou-s'))$$, 'her own ordinary Sales department is not part of this view', 'not found');
select test.must_fail($$select unified_supervision('OVERVIEW', null, (select v from ou_ids where k = 'shop_team'))$$, 'a team of another department is refused', 'not found');
select test.must_fail(format($$select unified_supervision('PERFORMANCE', null, null, %L)$$, test.id('ou_s_sales')), 'an employee of another department is refused', 'not found');
select test.must_fail($$select unified_supervision('OVERVIEW', null, null, null, private.office_today(), private.office_today() - 1)$$, 'a reversed date range is refused', 'date range');
select test.must_fail($$select unified_supervision('BOGUS')$$, 'an unknown section is refused', 'unknown section');
select test.login('ou_i_lead');
select test.must_fail($$select unified_supervision('OVERVIEW')$$, 'a Team Lead is refused', 'supervisors');
select test.login('ou_i_mem');
select test.must_fail($$select unified_supervision('OVERVIEW')$$, 'a Team Member is refused', 'supervisors');
select test.login('ou_s_sales');
select test.must_fail($$select unified_supervision('OVERVIEW')$$, 'a member of another department is refused', 'supervisors');
select test.login('ou_i_head');
select test.check((select jsonb_array_length(j -> 'departments') = 1 and j -> 'departments' -> 0 ->> 'name' = 'OU International' and jsonb_array_length(j -> 'rows') = 1 from (select unified_supervision('OVERVIEW') j) x), 'the Department Head of International sees International only');
select test.must_fail($$select unified_supervision('OVERVIEW', test.dept('ou-r'))$$, 'and not Reseller', 'not found');
select test.login('sa');
select test.check((select jsonb_array_length(j -> 'departments') >= 2 from (select unified_supervision('OVERVIEW') j) x), 'the Super Admin sees every unified department');
reset role;
select test.check(not has_function_privilege('anon', 'public.unified_supervision(text, uuid, uuid, uuid, date, date)', 'execute')
                  and has_function_privilege('authenticated', 'public.unified_supervision(text, uuid, uuid, uuid, date, date)', 'execute'), 'grants: signed-in users only');
select test.check((select count(*) = 1 from pg_proc where proname = 'scopes_of' and pronamespace = 'private'::regnamespace), 'one scopes_of');

\echo '   a new employee and a new attendance record appear by themselves'
select test.oumk('ou_i_new', 'TEAM_MEMBER', 'ou-i');
insert into attendance_records (profile_id, attendance_date, punch_in_at) values (test.id('ou_i_new'), private.office_today(), (private.office_today()::text || ' 11:05 Asia/Kolkata')::timestamptz);
set role authenticated;
select test.login('ou_aarti');
select test.check((select (r ->> 'employees')::int = 4 and (r ->> 'present')::int = 3 and (r ->> 'late')::int = 2 from jsonb_array_elements(unified_supervision('OVERVIEW') -> 'rows') r where r ->> 'name' = 'OU International'),
  'International: the new employee is counted, and the late punch-in (11:05) shows in her figures');
select test.check((select count(*) = 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'name' = 'OU ou_i_new' and (r ->> 'late')::boolean), 'and in her Attendance list');
reset role;

\echo '   a person suspended no longer counts; the department stays'
update profiles set status = 'SUSPENDED' where id = test.id('ou_i_new');
set role authenticated;
select test.login('ou_aarti');
select test.check((select (r ->> 'employees')::int = 3 from jsonb_array_elements(unified_supervision('OVERVIEW') -> 'rows') r where r ->> 'name' = 'OU International'), 'a suspended employee is not counted');
reset role;

\echo '   she is not a Super Admin: no other department, no other function'
set role authenticated;
select test.login('ou_aarti');
select test.check((select count(*) = 0 from customers where name like 'OU Other %'), 'still nothing of a department she was not given');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'department' = 'OU Other'), 'attendance: nobody of a department she was not given');
reset role;
\echo '=== OPERATIONS HEAD / UNIFIED DEPARTMENTS TESTS PASSED ==='
