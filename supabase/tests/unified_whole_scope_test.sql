-- =============================================================================
-- International and Reseller are whole departments in EVERY scope source (migration 20270331000100): the Sales CEO's Team attendance.
-- The case 20270329000100 / 20270330000100 missed: a Sales CEO whose home department is International (placed there with the function SALES
-- before the department was flagged unified, and not listed in operations_head_departments) and who holds Reseller through an older
-- department_access grant with the function SALES. Synthetic people only (lh.*@example.com); the departments are the seeded ones.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 302. International / Reseller whole in every scope source (Sales CEO Team attendance, home department and older grants)'
reset role;
select set_config('request.jwt.claims', '', false);

delete from attendance_records where profile_id in (select id from profiles where email like 'lh.%@example.com');
delete from auth.users where email like 'lh.%@example.com';
delete from test.users where name like 'lh\_%';

create or replace function test.lhdept(p_slug text) returns uuid language sql stable as $$ select id from public.departments where slug = p_slug $$;
create or replace function test.lhmk(p_name text, p_role text, p_slug text, p_division text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'lh.' || p_name || '@example.com', jsonb_build_object('full_name', 'LH ' || p_name),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_role = 'DEPARTMENT_HEAD' then test.lhdept(p_slug) end,
      'provisioned_team_id', case when p_role <> 'DEPARTMENT_HEAD' then (select t.id from public.teams t where t.department_id = test.lhdept(p_slug)
                                                                            and (p_division is null or t.division::text = p_division) order by t.name limit 1) end,
      'provisioned_head_division', case when p_role = 'DEPARTMENT_HEAD' then p_division end,
      'provisioned_operations_head', case when p_ops then true end))) $$;
-- every active employee placed in a department, read as the test owner (the reference list)
create or replace function test.lhpeople(p_slug text) returns setof uuid language sql stable security definer as $$
  select p.id from public.profiles p where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and private.base_department(p.department_id) = test.lhdept(p_slug) $$;
create or replace function test.lhrows(p_overview jsonb, p_slug text) returns setof uuid language sql stable as $$
  select (r ->> 'profileId')::uuid from jsonb_array_elements(p_overview -> 'rows') r where r ->> 'departmentId' = test.lhdept(p_slug)::text $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.lhmk('lh_ceo', 'DEPARTMENT_HEAD', 'wabastore', 'SALES', true);
select test.lhmk('lh_i_lead', 'TEAM_HEAD', 'international');
select test.lhmk('lh_i_mem', 'TEAM_MEMBER', 'international');
select test.lhmk('lh_r_mem', 'TEAM_MEMBER', 'reseller');
select test.lhmk('lh_ws_sales', 'TEAM_MEMBER', 'wabastore', 'SALES');
select test.lhmk('lh_ws_supp', 'TEAM_MEMBER', 'wabastore', 'SUPPORT');
select test.lhmk('lh_mp_sales', 'TEAM_MEMBER', 'mpillar', 'SALES');

-- her four other departments, as the Super Admin's CEOs screen saves them (International and Reseller are NOT in this list)
set role authenticated;
select test.login('sa');
select operations_head_scope_set(test.id('lh_ceo'), array[test.lhdept('wabastore'), test.lhdept('dtalk'), test.lhdept('wabastar'), test.lhdept('whatsbox')], null) is not null;
reset role;
-- the older data the live CRM can hold (written before International / Reseller were flagged unified, so no trigger cleared the function):
-- home department International with the function SALES, and a Reseller grant with the function SALES
set session_replication_role = replica;
update profiles set department_id = test.lhdept('international'), head_division = 'SALES' where id = test.id('lh_ceo');
insert into department_access (profile_id, department_id, division) values (test.id('lh_ceo'), test.lhdept('reseller'), 'SALES') on conflict do nothing;
set session_replication_role = origin;

insert into attendance_records (profile_id, attendance_date, punch_in_at)
select test.id(n), private.office_today(), (private.office_today()::text || ' ' || t || ' Asia/Kolkata')::timestamptz
  from (values ('lh_i_mem', '09:55'), ('lh_i_lead', '10:45'), ('lh_r_mem', '10:10'), ('lh_ws_sales', '10:00'), ('lh_mp_sales', '09:50')) v(n, t)
on conflict do nothing;

\echo '   before: the previous fix (20270330000100) leaves both departments narrowed to Sales, so nobody is listed'
\i supabase/migrations/20270330000100_sales_ceo_unified_attendance_scope.sql
select test.check((select count(*) = 2 from private.scopes_of(test.id('lh_ceo')) s
                    where s.department_id in (test.lhdept('international'), test.lhdept('reseller')) and s.division = 'SALES'),
  'reproduced: International (home) and Reseller (older grant) are Sales-only scopes');
set role authenticated;
select test.login('lh_ceo');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r
                               where r ->> 'profileId' in (test.id('lh_i_mem')::text, test.id('lh_i_lead')::text, test.id('lh_r_mem')::text)),
  'reproduced: no International or Reseller employee in Team attendance');
reset role;

\echo '   after 20270331000100 (run twice)'
\i supabase/migrations/20270331000100_unified_departments_whole_in_every_scope.sql
\i supabase/migrations/20270331000100_unified_departments_whole_in_every_scope.sql
select test.check((select count(*) = 2 from private.scopes_of(test.id('lh_ceo')) s
                    where s.department_id in (test.lhdept('international'), test.lhdept('reseller')) and s.division is null),
  'International and Reseller: whole departments (Sales and Support)');
select test.check(not exists (select 1 from private.scopes_of(test.id('lh_ceo')) s
                               where s.department_id in (test.lhdept('international'), test.lhdept('reseller')) and s.division is not null),
  'no Sales-only leftover for either department');
select test.check((select bool_and(s.division = 'SALES') and count(*) = 4 from private.scopes_of(test.id('lh_ceo')) s
                    where s.department_id in (test.lhdept('wabastore'), test.lhdept('dtalk'), test.lhdept('wabastar'), test.lhdept('whatsbox'))),
  'D Talk Corporation, Wabastar, Wabastore, Whatsbox: unchanged (her Sales function)');
select test.check((select count(*) = 6 from (select distinct department_id from private.scopes_of(test.id('lh_ceo'))) s),
  'no department is added: the same six departments as before');

set role authenticated;
select test.login('lh_ceo');
create temp table lh_o (k text primary key, o jsonb);
grant all on lh_o to authenticated;
insert into lh_o values ('all', attendance_team_overview()),
                        ('intl', attendance_team_overview(null, test.lhdept('international'))),
                        ('resl', attendance_team_overview(null, test.lhdept('reseller'))),
                        ('late', attendance_team_overview(null, test.lhdept('international'), null, 'LATE_ARRIVALS'));

select test.check((select count(*) = 2 from lh_o, jsonb_array_elements(o -> 'departmentOptions') d where k = 'all'
                    and ((d ->> 'name' = 'International' and d ->> 'id' = test.lhdept('international')::text) or (d ->> 'name' = 'Reseller' and d ->> 'id' = test.lhdept('reseller')::text))),
  'the Department dropdown offers International and Reseller (exact names, real ids)');
select test.check((select array_agg(x order by x) from test.lhrows((select o from lh_o where k = 'intl'), 'international') x)
                  = (select array_agg(x order by x) from test.lhpeople('international') x),
  'International: every active employee is listed (Department Head, Team Leads, Team Members)');
select test.check((select array_agg(x order by x) from test.lhrows((select o from lh_o where k = 'resl'), 'reseller') x)
                  = (select array_agg(x order by x) from test.lhpeople('reseller') x),
  'Reseller: every active employee is listed');
select test.check((select (o -> 'totals' ->> 'total')::int = (select count(*) from test.lhpeople('international'))
                          and (o -> 'totals' ->> 'present')::int >= 2 from lh_o where k = 'intl'),
  'International: the summary cards count its people and their punches');
select test.check((select (d ->> 'total')::int = (select count(*) from test.lhpeople('reseller')) from lh_o, jsonb_array_elements(o -> 'departments') d
                    where k = 'all' and d ->> 'name' = 'Reseller'),
  'Availability by department: Reseller with its real employee count');
select test.check((select bool_and((d ->> 'total')::int = (select count(*) from jsonb_array_elements(a.o -> 'rows') r where r ->> 'departmentId' = d ->> 'id'))
                     from lh_o a, jsonb_array_elements(a.o -> 'departments') d where a.k = 'all'),
  'each department''s availability count matches the employee table');
select test.check((select count(*) = 1 from lh_o, jsonb_array_elements(o -> 'rows') r where k = 'late' and r ->> 'profileId' = test.id('lh_i_lead')::text)
                  and (select count(*) = 0 from lh_o, jsonb_array_elements(o -> 'rows') r where k = 'late' and r ->> 'profileId' = test.id('lh_i_mem')::text),
  'Late arrivals: 10:45 is late, 09:55 is not (the 10:30 rule is unchanged)');
select test.check((select count(*) = 1 from lh_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' = test.id('lh_ws_sales')::text)
                  and (select count(*) = 0 from lh_o, jsonb_array_elements(o -> 'rows') r where k = 'all' and r ->> 'profileId' = test.id('lh_ws_supp')::text),
  'Wabastore unchanged: Sales listed, Support still outside a Sales CEO''s scope');
select test.check((select count(*) = 0 from lh_o, jsonb_array_elements(o -> 'rows') r where r ->> 'profileId' = test.id('lh_mp_sales')::text)
                  and not exists (select 1 from lh_o, jsonb_array_elements(o -> 'departmentOptions') d where d ->> 'id' = test.lhdept('mpillar')::text),
  'a department she was not given stays hidden');

select test.login('lh_i_lead');
select test.check(not exists (select 1 from jsonb_array_elements(attendance_team_overview() -> 'rows') r where r ->> 'departmentId' <> test.lhdept('international')::text),
  'the International Team Lead still sees only International');
reset role;
\echo '=== UNIFIED WHOLE-SCOPE TESTS PASSED ==='
