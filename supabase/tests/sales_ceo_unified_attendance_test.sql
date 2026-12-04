-- =============================================================================
-- Sales CEO (Operations Head, function Sales) over the REAL International and Reseller departments: Attendance
-- (migrations 20270329000100 + 20270330000100). Synthetic people only (sc.*@example.com); the departments are the seeded ones, found by
-- their slug, so the names checked are exactly "International" and "Reseller". Her other departments are D Talk Corporation, Wabastar,
-- Wabastore and Whatsbox (the list of the bug report); M Pillar Corporation is never given to her.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 301. Sales CEO: International and Reseller in Attendance (department dropdown, records, cards, availability, corrections, lunch)'
reset role;
select set_config('request.jwt.claims', '', false);

-- both migrations, twice each (they must be re-runnable)
\i supabase/migrations/20270329000100_operations_head_unified_departments.sql
\i supabase/migrations/20270330000100_sales_ceo_unified_attendance_scope.sql
\i supabase/migrations/20270330000100_sales_ceo_unified_attendance_scope.sql

delete from attendance_lunches where profile_id in (select id from profiles where email like 'sc.%@example.com');
delete from attendance_correction_requests where profile_id in (select id from profiles where email like 'sc.%@example.com');
delete from attendance_records where profile_id in (select id from profiles where email like 'sc.%@example.com');
delete from auth.users where email like 'sc.%@example.com';
delete from test.users where name like 'sc\_%';

create or replace function test.scdept(p_slug text) returns uuid language sql stable as $$ select id from public.departments where slug = p_slug $$;
create or replace function test.scmk(p_name text, p_role text, p_slug text, p_division text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sc.' || p_name || '@example.com', jsonb_build_object('full_name', 'SC ' || p_name),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_role = 'DEPARTMENT_HEAD' then test.scdept(p_slug) end,
      'provisioned_team_id', case when p_role <> 'DEPARTMENT_HEAD' then (select t.id from public.teams t where t.department_id = test.scdept(p_slug)
                                                                            and (p_division is null or t.division::text = p_division) order by t.name limit 1) end,
      'provisioned_head_division', case when p_role = 'DEPARTMENT_HEAD' then p_division end,
      'provisioned_operations_head', case when p_ops then true end))) $$;
-- the people the overview lists for a department, as profile ids
create or replace function test.scrows(p_overview jsonb, p_dept text) returns setof uuid language sql stable as $$
  select (r ->> 'profileId')::uuid from jsonb_array_elements(p_overview -> 'rows') r where r ->> 'departmentId' = test.scdept(p_dept)::text $$;
-- every active employee placed in a department (who must be listed: Department Head, Team Leads, Team Members)
-- (security definer: the reference list is read as the test owner, not through the signed-in person's row-level security)
create or replace function test.scpeople(p_dept text) returns setof uuid language sql stable security definer as $$
  select p.id from public.profiles p where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and private.base_department(p.department_id) = test.scdept(p_dept) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.check((select count(*) = 2 from departments where slug in ('international', 'reseller') and name in ('International', 'Reseller') and unified_sales_support),
  'the departments are the existing International and Reseller (exact names, unified Sales + Support)');

select test.scmk('sc_ceo', 'DEPARTMENT_HEAD', 'wabastore', 'SALES', true);
-- the Department Heads only when the department has none yet (one head per department; another suite may have made one)
select test.scmk('sc_i_head', 'DEPARTMENT_HEAD', 'international') where not exists (
  select 1 from profiles h where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status in ('ACTIVE', 'SUSPENDED') and h.department_id = test.scdept('international'));
select test.scmk('sc_r_head', 'DEPARTMENT_HEAD', 'reseller') where not exists (
  select 1 from profiles h where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status in ('ACTIVE', 'SUSPENDED') and h.department_id = test.scdept('reseller'));
select test.scmk('sc_i_lead', 'TEAM_HEAD', 'international');
select test.scmk('sc_i_mem', 'TEAM_MEMBER', 'international');
select test.scmk('sc_r_lead', 'TEAM_HEAD', 'reseller');
select test.scmk('sc_r_mem', 'TEAM_MEMBER', 'reseller');
select test.scmk('sc_ws_sales', 'TEAM_MEMBER', 'wabastore', 'SALES');
select test.scmk('sc_ws_supp', 'TEAM_MEMBER', 'wabastore', 'SUPPORT');
select test.scmk('sc_mp_sales', 'TEAM_MEMBER', 'mpillar', 'SALES');

-- her departments, as the Super Admin's Operations Heads screen saves them (no "approves heads" change: p_primary null)
set role authenticated;
select test.login('sa');
select operations_head_scope_set(test.id('sc_ceo'), array[test.scdept('wabastore'), test.scdept('dtalk'), test.scdept('wabastar'), test.scdept('whatsbox'),
                                                       test.scdept('international'), test.scdept('reseller')], null) is not null;
reset role;

-- today: one on time, one late (after 10:30), one on lunch; and a correction waiting
insert into attendance_records (profile_id, attendance_date, punch_in_at)
select test.id(n), private.office_today(), (private.office_today()::text || ' ' || t || ' Asia/Kolkata')::timestamptz
  from (values ('sc_i_mem', '09:55'), ('sc_i_lead', '10:45'), ('sc_r_mem', '10:20'), ('sc_ws_sales', '10:00'), ('sc_mp_sales', '09:50')) v(n, t)
on conflict do nothing;
insert into attendance_lunches (profile_id, attendance_date, started_at) values (test.id('sc_r_mem'), private.office_today(), now() - interval '10 minutes');
insert into attendance_correction_requests (profile_id, attendance_date, kind, requested_time, reason, client_request_id)
values (test.id('sc_i_mem'), private.office_today() - 1, 'SET_PUNCH_OUT', '18:30', 'Forgot to punch out yesterday', gen_random_uuid());

\echo '   her scope: International and Reseller are whole departments, her other departments keep her Sales function'
select test.check((select count(*) = 2 from private.scopes_of(test.id('sc_ceo')) s where s.department_id in (test.scdept('international'), test.scdept('reseller')) and s.division is null),
  'International and Reseller: whole departments (Sales and Support)');
select test.check((select bool_and(s.division = 'SALES') from private.scopes_of(test.id('sc_ceo')) s
                    where s.department_id in (test.scdept('wabastore'), test.scdept('dtalk'), test.scdept('wabastar'), test.scdept('whatsbox'))),
  'D Talk Corporation, Wabastar, Wabastore, Whatsbox: unchanged (her Sales function)');

set role authenticated;
select test.login('sc_ceo');
create temp table sc_o (k text primary key, o jsonb);
grant all on sc_o to authenticated;
insert into sc_o values ('all', attendance_team_overview()),
                        ('intl', attendance_team_overview(null, test.scdept('international'))),
                        ('resl', attendance_team_overview(null, test.scdept('reseller'))),
                        ('late', attendance_team_overview(null, null, null, 'LATE_ARRIVALS'));

\echo '   the Department dropdown'
select test.check((select count(*) = 2 from sc_o, jsonb_array_elements(o -> 'departmentOptions') d where k = 'all'
                    and ((d ->> 'name' = 'International' and d ->> 'id' = test.scdept('international')::text) or (d ->> 'name' = 'Reseller' and d ->> 'id' = test.scdept('reseller')::text))),
  'International and Reseller are offered, with their real department ids');
select test.check(not exists (select 1 from sc_o, jsonb_array_elements(o -> 'departmentOptions') d where d ->> 'name' ilike 'amuwa international' or d ->> 'name' ilike 'amuwa reseller'),
  'no "Amuwa" prefix: the exact department names');
select test.check((select array_agg(d ->> 'id' order by d ->> 'id') from sc_o, jsonb_array_elements(o -> 'departmentOptions') d where k = 'all')
                  = (select array_agg(distinct s.department_id::text order by s.department_id::text) from private.scopes_of(test.id('sc_ceo')) s),
  'the dropdown is exactly her authorised departments (the same scope the database enforces), each once');
select test.check(not exists (select 1 from sc_o, jsonb_array_elements(o -> 'departmentOptions') d where d ->> 'id' = test.scdept('mpillar')::text),
  'a department she was not given is not offered');

\echo '   the records'
select test.check((select array_agg(x order by x) from test.scrows((select o from sc_o where k = 'intl'), 'international') x)
                  = (select array_agg(x order by x) from test.scpeople('international') x),
  'International: every active employee (Department Head, Team Leads, Team Members) is listed');
select test.check((select array_agg(x order by x) from test.scrows((select o from sc_o where k = 'resl'), 'reseller') x)
                  = (select array_agg(x order by x) from test.scpeople('reseller') x),
  'Reseller: every active employee is listed');
select test.check((select bool_and(r ->> 'department' = 'International') from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'intl')
                  and (select bool_and(r ->> 'department' = 'Reseller') from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'resl'),
  'selecting a department shows only that department');
select test.check((select (o -> 'totals' ->> 'total')::int = (select count(*) from test.scpeople('international')) from sc_o where k = 'intl')
                  and (select (o -> 'totals' ->> 'total')::int = (select count(*) from test.scpeople('reseller')) from sc_o where k = 'resl'),
  'the summary cards recalculate for the selected department');
select test.check((select count(*) = 2 from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' in (test.id('sc_i_mem')::text, test.id('sc_r_mem')::text)),
  'All in my scope includes International and Reseller');
select test.check((select count(*) = 1 from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' = test.id('sc_i_mem')::text),
  'no duplicate rows');
select test.check((select r ->> 'status' = 'LATE' and (r ->> 'late')::boolean and r ->> 'department' = 'International' and r ->> 'punchInAt' is not null
                     from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' = test.id('sc_i_lead')::text),
  'a punch in at 10:45 is Late (the 10:30 rule), with the punch time and department');
select test.check((select r ->> 'status' in ('PRESENT', 'SHIFT_COMPLETED') and not (r ->> 'late')::boolean from sc_o, jsonb_array_elements(o -> 'rows') r
                    where k = 'all' and r ->> 'profileId' = test.id('sc_i_mem')::text), '09:55 is Present');
select test.check((select r ->> 'status' = 'ON_BREAK' and (r ->> 'onBreak')::boolean from sc_o, jsonb_array_elements(o -> 'rows') r
                    where k = 'all' and r ->> 'profileId' = test.id('sc_r_mem')::text), 'Reseller: lunch break shown');
select test.check((select count(*) = 1 from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'late' and r ->> 'profileId' = test.id('sc_i_lead')::text),
  'the Late arrivals card lists the International Team Lead');
select test.check((select count(*) = 1 from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' = test.id('sc_ws_sales')::text)
                  and (select count(*) = 0 from sc_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' = test.id('sc_ws_supp')::text),
  'Wabastore unchanged: its Sales team is listed, its Support team stays out of a Sales CEO''s scope');
select test.check((select count(*) = 0 from sc_o, jsonb_array_elements(o -> 'rows') r where r ->> 'profileId' = test.id('sc_mp_sales')::text),
  'nobody of a department she was not given (in any view)');

\echo '   Availability by department'
select test.check((select count(*) = 2 from sc_o, jsonb_array_elements(o -> 'departments') d where k = 'all' and d ->> 'name' in ('International', 'Reseller')),
  'International and Reseller each have their availability row');
select test.check((select (d ->> 'total')::int = (select count(*) from test.scpeople('international')) and (d ->> 'late')::int >= 1
                     from sc_o, jsonb_array_elements(o -> 'departments') d where k = 'all' and d ->> 'name' = 'International'),
  'International: its real employee count and late arrivals');
select test.check((select jsonb_array_length(o -> 'departments') = 1 and o -> 'departments' -> 0 ->> 'name' = 'Reseller' from sc_o where k = 'resl'),
  'the availability list follows the department filter');

\echo '   Corrections and lunch breaks: the same scope'
select test.check((select count(*) = 1 from jsonb_array_elements(attendance_corrections('DECIDE') -> 'items') i
                    where i ->> 'profileId' = test.id('sc_i_mem')::text and (i ->> 'canDecide')::boolean and i ->> 'department' = 'International'),
  'an International correction is hers to decide');
select test.check((select count(*) >= 1 from jsonb_array_elements(attendance_lunch_overview(private.office_today(), private.office_today()) -> 'rows') x
                    where x ->> 'profileId' = test.id('sc_r_mem')::text), 'a Reseller lunch break is in her lunch overview');
select test.check((select count(*) = 0 from jsonb_array_elements(attendance_corrections('MINE') -> 'items') i where i ->> 'profileId' <> test.id('sc_ceo')::text),
  'My attendance corrections stay her own');

\echo '   a new employee and a new punch appear by themselves'
reset role;
select test.scmk('sc_r_new', 'TEAM_MEMBER', 'reseller');
insert into attendance_records (profile_id, attendance_date, punch_in_at)
values (test.id('sc_r_new'), private.office_today(), (private.office_today()::text || ' 10:35 Asia/Kolkata')::timestamptz) on conflict do nothing;
set role authenticated;
select test.login('sc_ceo');
select test.check((select (r ->> 'late')::boolean and r ->> 'department' = 'Reseller' from jsonb_array_elements(attendance_team_overview(null, test.scdept('reseller')) -> 'rows') r
                    where r ->> 'profileId' = test.id('sc_r_new')::text), 'the new Reseller employee and their late punch are listed with no other change');

\echo '   nobody else gains anything'
select test.login('sc_i_lead');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'department' <> 'International'),
  'the International Team Lead sees only International');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'departmentOptions') d where d ->> 'name' = 'Reseller'),
  '... and is not offered Reseller');
select test.login('sc_i_mem');
select test.must_fail($$select attendance_team_overview()$$, 'a Team Member has no team attendance', 'FORBIDDEN');

\echo '   taking International away removes it at once (nothing is deleted)'
select test.login('sa');
select operations_head_scope_set(test.id('sc_ceo'), array[test.scdept('wabastore'), test.scdept('dtalk'), test.scdept('wabastar'), test.scdept('whatsbox'),
                                                       test.scdept('reseller')], null) is not null;
select test.login('sc_ceo');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'departmentOptions') d where d ->> 'name' = 'International')
                  and exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'departmentOptions') d where d ->> 'name' = 'Reseller'),
  'International is no longer offered; Reseller still is');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'department' = 'International'),
  'and no International record is listed');
reset role;
select test.check((select count(*) = 1 from attendance_records where profile_id = test.id('sc_i_mem')), 'the International attendance record itself is kept');
\echo '=== SALES CEO INTERNATIONAL / RESELLER ATTENDANCE TESTS PASSED ==='
