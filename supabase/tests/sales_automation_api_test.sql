-- =============================================================================
-- Sales Automation API (migration 20270518000100): the read-only feed of Sales leads for an external application.
-- Synthetic departments only:
--   sao-a: two Sales teams (Sales One: tl1, m1, m2; Sales Two: tl2, m3) and a Support team (sup); Sales Department Head dha; Sales CEO ceo
--   sao-b: one Sales team (mb); Department Head dhb; Sales CEO ceo (the same person covers sao-a and sao-b: one CEO, two departments)
--   sao-c: one Sales team (mc); Department Head dhc; Sales CEO ceo2
--   sao-s: a Support team only (no Sales team: it can never be in an integration's list)
-- Integration A: sao-a and sao-b.  Integration B: sao-b only, e-mail of employees shared.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 136. Sales Automation API: scope, ownership, filters, paging, sync, history, privileges, audit'
reset role;
\i supabase/migrations/20270518000100_sales_automation_api.sql
\i supabase/migrations/20270518000100_sales_automation_api.sql

delete from sales_automation_integrations;
delete from customers where department_id in (select id from departments where slug like 'sao-%');
delete from department_access where profile_id in (select id from profiles where email like 'sao.%@example.com');
delete from department_function_owner where department_id in (select id from departments where slug like 'sao-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'sao-%');
delete from operations_head_departments where department_id in (select id from departments where slug like 'sao-%');
delete from auth.users where email like 'sao.%@example.com';
delete from test.users where name like 'sao\_%';
delete from teams where department_id in (select id from departments where slug like 'sao-%');
delete from departments where slug like 'sao-%';
insert into departments (slug, name) values ('sao-a', 'SAO Alpha'), ('sao-b', 'SAO Beta'), ('sao-c', 'SAO Gamma'), ('sao-s', 'SAO Support Only');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sao-a', 'Sales One', 'SALES'), ('sao-a', 'Sales Two', 'SALES'), ('sao-a', 'Support', 'SUPPORT'), ('sao-b', 'Sales', 'SALES'),
               ('sao-c', 'Sales', 'SALES'), ('sao-s', 'Support', 'SUPPORT')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.saman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sao.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SAO ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division, 'provisioned_operations_head', case when p_ops then true end))) $$;
-- the hash the server sends for a key, and thin wrappers that call the service-role functions the way the server does
create or replace function test.sahash(p_key text) returns text language sql immutable as $$ select encode(sha256(convert_to(p_key, 'UTF8')), 'hex') $$;
create or replace function test.sa_leads(p_key text, p_f jsonb default '{}') returns jsonb language sql as $$ select public.sales_automation_leads(test.sahash(p_key), p_f, '{"request_id":"t"}') $$;
create or replace function test.sa_lead(p_key text, p_id uuid) returns jsonb language sql as $$ select public.sales_automation_lead(test.sahash(p_key), p_id, '{}') $$;
create or replace function test.sa_acts(p_key text, p_id uuid, p_f jsonb default '{}') returns jsonb language sql as $$ select public.sales_automation_lead_activities(test.sahash(p_key), p_id, p_f, '{}') $$;
create or replace function test.sa_sync(p_key text, p_f jsonb default '{}', p_cursor jsonb default null) returns jsonb language sql
  as $$ select public.sales_automation_sync(test.sahash(p_key), p_f, p_cursor, '{"settle_seconds":0}') $$;
create or replace function test.sa_names(p_page jsonb) returns text language sql as $$
  select coalesce(string_agg(x ->> 'lead_name', ',' order by x ->> 'lead_name'), '') from jsonb_array_elements(p_page -> 'items') x $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.saman('sao_dha', 'DEPARTMENT_HEAD', 'sao-a', null, 'SALES');
select test.service(); select test.saman('sao_dhb', 'DEPARTMENT_HEAD', 'sao-b', null, 'SALES');
select test.service(); select test.saman('sao_dhc', 'DEPARTMENT_HEAD', 'sao-c', null, 'SALES');
select test.service(); select test.saman('sao_ceo', 'DEPARTMENT_HEAD', 'sao-a', null, 'SALES', true);
select test.service(); select test.saman('sao_ceo2', 'DEPARTMENT_HEAD', 'sao-c', null, 'SALES', true);
select test.service(); select test.saman('sao_tl1', 'TEAM_HEAD', 'sao-a', 'Sales One');
select test.service(); select test.saman('sao_tl2', 'TEAM_HEAD', 'sao-a', 'Sales Two');
select test.service(); select test.saman('sao_m1', 'TEAM_MEMBER', 'sao-a', 'Sales One');
select test.service(); select test.saman('sao_m2', 'TEAM_MEMBER', 'sao-a', 'Sales One');
select test.service(); select test.saman('sao_m3', 'TEAM_MEMBER', 'sao-a', 'Sales Two');
select test.service(); select test.saman('sao_mb', 'TEAM_MEMBER', 'sao-b', 'Sales');
select test.service(); select test.saman('sao_mc', 'TEAM_MEMBER', 'sao-c', 'Sales');
select test.service(); select test.saman('sao_sup', 'TEAM_MEMBER', 'sao-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);
set role authenticated;
select test.login('sa');
select operations_head_scope_apply(test.id('sao_ceo'), 'SALES', jsonb_build_array(
  jsonb_build_object('departmentId', test.dept('sao-a'), 'primary', true), jsonb_build_object('departmentId', test.dept('sao-b'), 'primary', true)));
select operations_head_scope_apply(test.id('sao_ceo2'), 'SALES', jsonb_build_array(jsonb_build_object('departmentId', test.dept('sao-c'), 'primary', true)));
reset role;
select set_config('request.jwt.claims', '', false);
-- the members' direct Team Lead (a member with a resolvable lead): tl1 leads Sales One, tl2 Sales Two (each team has exactly one Team Lead)
select test.check(private.direct_lead_of(test.id('sao_m1')) = test.id('sao_tl1') and private.direct_lead_of(test.id('sao_m3')) = test.id('sao_tl2'), 'fixture: m1 is tl1''s member, m3 tl2''s');
select test.check(private.transfer_ceo_for(test.dept('sao-a'), 'SALES') = test.id('sao_ceo') and private.transfer_ceo_for(test.dept('sao-b'), 'SALES') = test.id('sao_ceo')
              and private.transfer_ceo_for(test.dept('sao-c'), 'SALES') = test.id('sao_ceo2'), 'fixture: one CEO covers sao-a and sao-b, another sao-c');

-- the leads (customers). team and department come from the owner by the existing trigger
insert into customers (owner_id, name, company, email, phone, whatsapp, city, lead_source, business_category, lifecycle_stage, lead_status, lead_temperature, next_follow_up_at, created_at)
select test.id(o), n, c, e, p, w, ci, src, cat, stage, st, temp, fu, now() - make_interval(mins => ord)
  from (values
    ('sao_m1', 'Lead One',   'Acme Traders', 'one@example.com',   '+919000000001', '+919000000011', 'Pune',   'Website',  'Retail',  'LEAD',      'NEW',        'HOT',  now() + interval '2 days', 60),
    ('sao_m1', 'Lead Two',   'Beta Foods',   'two@example.com',   '+919000000002', null,            'Mumbai', 'Referral', 'Food',    'LEAD',      'CONTACTED',  'WARM', now() - interval '1 day', 50),
    ('sao_m2', 'Lead Three', 'Gamma Tech',   'three@example.com', '+919000000003', null,            'Pune',   'Website',  'Tech',    'POTENTIAL', 'INTERESTED', null,   null, 40),
    ('sao_tl1', 'Lead Four', 'Delta Wear',   'four@example.com',  '+919000000004', null,            'Delhi',  'Referral', 'Retail',  'LEAD',      'NEW',        null,   null, 30),
    ('sao_m3', 'Lead Five',  'Eps Metals',   'five@example.com',  '+919000000005', null,            'Pune',   'Website',  'Industry','LEAD',      'NEW',        null,   null, 20),
    ('sao_mb', 'Lead Six',   'Zeta Cafe',    'six@example.com',   '+919000000006', null,            'Surat',  'Website',  'Food',    'LEAD',      'NEW',        null,   null, 10),
    ('sao_mc', 'Lead Seven', 'Eta Labs',     'seven@example.com', '+919000000007', null,            'Pune',   'Website',  'Tech',    'LEAD',      'NEW',        null,   null, 5),
    ('sao_sup', 'Lead Eight','Theta Care',   'eight@example.com', '+919000000008', null,            'Pune',   'Website',  'Care',    'LEAD',      'NEW',        null,   null, 4)
  ) v(o, n, c, e, p, w, ci, src, cat, stage, st, temp, fu, ord);
create temp table sl (k text primary key, v uuid);
grant all on sl to authenticated, service_role;
insert into sl select 'L' || x.i, c.id from (values (1, 'Lead One'), (2, 'Lead Two'), (3, 'Lead Three'), (4, 'Lead Four'), (5, 'Lead Five'), (6, 'Lead Six'), (7, 'Lead Seven'), (8, 'Lead Eight')) x(i, n)
  join customers c on c.name = x.n and c.department_id in (select id from departments where slug like 'sao-%');
select test.check((select count(*) = 8 from sl), 'fixture: eight leads');
-- the creation trigger always stamps now(); the fixture needs distinct, known creation times (scratch database only: triggers are off for this one statement)
set session_replication_role = replica;
update customers c set created_at = now() - make_interval(mins => x.m) from (values ('L1', 60), ('L2', 50), ('L3', 40), ('L4', 30), ('L5', 20), ('L6', 10), ('L7', 5), ('L8', 4)) x(k, m)
 where c.id = (select v from sl where sl.k = x.k);
reset session_replication_role;

\echo '   1. integrations are managed by the Managing Director only; the key is never stored'
create temp table si (k text primary key, v uuid);
grant all on si to authenticated, service_role;
set role authenticated;
select test.login('sao_dha');
select test.must_fail(format($$select sales_automation_integration_create('X', '%s', 'abcd', array['%s'::uuid])$$, test.sahash('test-integration-key-x'), test.dept('sao-a')), 'a Department Head cannot create an integration', 'Managing Director');
select test.must_fail($$select sales_automation_integrations_list()$$, 'nor list them', 'Managing Director');
select test.login('sao_ceo');
select test.must_fail(format($$select sales_automation_integration_create('X', '%s', 'abcd', array['%s'::uuid])$$, test.sahash('test-integration-key-x'), test.dept('sao-a')), 'nor a CEO', 'Managing Director');
select test.login('sa');
select test.must_fail(format($$select sales_automation_integration_create('A', '%s', 'abcd', '{}')$$, test.sahash('test-integration-key-a')), 'no department: refused (there is no "all departments")', 'at least one department');
select test.must_fail(format($$select sales_automation_integration_create('A', '%s', 'abcd', array['%s'::uuid])$$, test.sahash('test-integration-key-a'), test.dept('sao-s')), 'a department with no Sales team is refused', 'Sales team');
select test.must_fail(format($$select sales_automation_integration_create('A', '%s', 'abcd', array[gen_random_uuid()])$$, test.sahash('test-integration-key-a')), 'a department that does not exist is refused', 'Sales team');
select test.must_fail(format($$select sales_automation_integration_create('A', 'not-a-hash', 'abcd', array['%s'::uuid])$$, test.dept('sao-a')), 'a key hash must be a SHA-256 hex string', 'check');
insert into si select 'A', (sales_automation_integration_create('Integration A', test.sahash('test-integration-key-a'), 'ey-a', array[test.dept('sao-a'), test.dept('sao-b')]) ->> 'id')::uuid;
insert into si select 'B', (sales_automation_integration_create('Integration B', test.sahash('test-integration-key-b'), 'ey-b', array[test.dept('sao-b')], 60, true) ->> 'id')::uuid;
select test.check((select count(*) = 2 from jsonb_array_elements(sales_automation_integrations_list()) x where x ->> 'name' like 'Integration %'), 'the Managing Director lists both');
select test.check((select not (sales_automation_integrations_list()::text ~ 'key_hash|test-integration-key|[0-9a-f]{64}')), 'the list shows no key and no hash');
select test.check((select (x ->> 'share_employee_email')::boolean and x ->> 'key_hint' = 'ey-b' from jsonb_array_elements(sales_automation_integrations_list()) x where x ->> 'name' = 'Integration B'), 'B shares employee e-mails, A does not (default off)');
select test.must_fail($$select * from sales_automation_integrations$$, 'the table is closed to a signed-in person', 'permission denied');
reset role;
select test.check((select key_hash = test.sahash('test-integration-key-a') from sales_automation_integrations where name = 'Integration A') and
                  (select count(*) = 0 from sales_automation_integrations where key_hash like '%test-integration-key%'), 'only the hash is stored');

\echo '   2. only the server (service role) may call the feed; a wrong, disabled or expired key is refused'
set role authenticated;
select test.login('sa');
select test.must_fail($$select public.sales_automation_leads('00', '{}', '{}')$$, 'a signed-in Managing Director cannot call the data function', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select public.sales_automation_leads('00', '{}', '{}')$$, 'signed out: refused', 'permission denied');
select test.must_fail($$select public.sales_automation_integrations_list()$$, 'signed out cannot manage', 'permission denied');
reset role;
set role service_role;
select test.service();
select test.must_fail($$select test.sa_leads('test-integration-key-wrong')$$, 'an unknown key is refused', 'UNAUTHENTICATED');
select test.must_fail($$select public.sales_automation_leads(null, '{}', '{}')$$, 'no key is refused', 'UNAUTHENTICATED');
select test.check(public.sales_automation_authenticate(test.sahash('test-integration-key-wrong')) is null, 'authenticate answers nothing for an unknown key');
select test.check((public.sales_automation_authenticate(test.sahash('test-integration-key-a')) ->> 'rate_limit_per_minute')::int = 120
              and jsonb_array_length(public.sales_automation_authenticate(test.sahash('test-integration-key-a')) -> 'departments') = 2, 'authenticate: the rate limit and exactly the two departments');
reset role;
select test.check((select last_used_at is not null from sales_automation_integrations where name = 'Integration A'), 'last_used_at is kept');
set role authenticated;
select test.login('sa');
select sales_automation_integration_update((select v from si where k = 'B'), p_status => 'DISABLED');
reset role;
set role service_role;
select test.service();
select test.must_fail($$select test.sa_leads('test-integration-key-b')$$, 'a disabled integration is refused at once', 'UNAUTHENTICATED');
reset role;
set role authenticated;
select test.login('sa');
select sales_automation_integration_update((select v from si where k = 'B'), p_status => 'ACTIVE');
reset role;
update sales_automation_integrations set expires_at = now() - interval '1 minute' where name = 'Integration B';
set role service_role;
select test.service();
select test.must_fail($$select test.sa_leads('test-integration-key-b')$$, 'an expired key is refused', 'UNAUTHENTICATED');
reset role;
update sales_automation_integrations set expires_at = null where name = 'Integration B';

\echo '   3. the scope: only Sales-owned leads of the integration''s departments'
set role service_role;
select test.service();
select test.check(test.sa_names(test.sa_leads('test-integration-key-a')) = 'Lead Five,Lead Four,Lead One,Lead Six,Lead Three,Lead Two', 'A (sao-a, sao-b) sees six leads: not sao-c, not the Support-owned one');
select test.check((test.sa_leads('test-integration-key-a') ->> 'total')::int = 6, 'the total is six');
select test.check(test.sa_names(test.sa_leads('test-integration-key-b')) = 'Lead Six', 'B (sao-b only) sees one lead');
select test.check(test.sa_lead('test-integration-key-a', (select v from sl where k = 'L1')) ->> 'lead_name' = 'Lead One', 'a lead by id');
select test.must_fail(format($$select test.sa_lead('test-integration-key-a', '%s')$$, (select v from sl where k = 'L7')), 'a lead of another department is "not found"', 'NOT_FOUND');
select test.must_fail(format($$select test.sa_lead('test-integration-key-a', '%s')$$, (select v from sl where k = 'L8')), 'a Support-owned lead of an allowed department is "not found" too', 'NOT_FOUND');
select test.must_fail(format($$select test.sa_lead('test-integration-key-b', '%s')$$, (select v from sl where k = 'L1')), 'B cannot read A''s sao-a lead', 'NOT_FOUND');
select test.must_fail(format($$select test.sa_acts('test-integration-key-b', '%s')$$, (select v from sl where k = 'L1')), 'nor its activities', 'NOT_FOUND');
select test.must_fail(format($$select test.sa_leads('test-integration-key-b', '{"department_id":"%s"}')$$, test.dept('sao-a')), 'asking for a department outside the list is forbidden', 'not allowed to read that department');
select test.must_fail(format($$select test.sa_leads('test-integration-key-a', '{"department_id":"%s"}')$$, test.dept('sao-c')), 'including one that exists but was never granted', 'not allowed to read that department');
select test.check((select (test.sa_leads('test-integration-key-a', jsonb_build_object('employee_id', test.id('sao_mc'))) ->> 'total')::int = 0), 'an employee of another department returns nothing, not an error');

\echo '   4. ownership: employee, team, Team Lead, Department Head, CEO, and the original acquisition'
select test.check((select x #>> '{ownership,employee_name}' = 'SAO m1' and x #>> '{ownership,employee_role}' = 'SALES_EXECUTIVE' and (x #>> '{ownership,employee_id}')::uuid = test.id('sao_m1')
                     and x #>> '{ownership,team_name}' = 'Sales One' and (x #>> '{ownership,team_lead_id}')::uuid = test.id('sao_tl1') and x #>> '{ownership,team_lead_name}' = 'SAO tl1'
                     and x #>> '{ownership,department_name}' = 'SAO Alpha' and (x #>> '{ownership,department_head_id}')::uuid = test.id('sao_dha')
                     and (x #>> '{ownership,ceo_id}')::uuid = test.id('sao_ceo') and x #>> '{ownership,ceo_name}' = 'SAO ceo'
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead One"}') -> 'items') x), 'Lead One: employee, team, Team Lead, Department Head and CEO are the real ones');
select test.check((select x #>> '{ownership,team_name}' = 'Sales Two' and (x #>> '{ownership,team_lead_id}')::uuid = test.id('sao_tl2')
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead Five"}') -> 'items') x), 'Lead Five (second team): its own Team Lead');
select test.check((select (x #>> '{ownership,employee_id}')::uuid = test.id('sao_tl1') and x #>> '{ownership,employee_role}' = 'TEAM_LEAD' and (x #>> '{ownership,team_lead_id}')::uuid = test.id('sao_tl1')
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead Four"}') -> 'items') x), 'a lead owned by a Team Lead: the Team Lead is the owner and the lead');
select test.check((select (x #>> '{ownership,department_head_id}')::uuid = test.id('sao_dhb') and (x #>> '{ownership,ceo_id}')::uuid = test.id('sao_ceo')
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead Six"}') -> 'items') x), 'sao-b: its own Department Head, and the same CEO as sao-a (one CEO, two departments)');
select test.check((select x #>> '{ownership,employee_email}' is null and not (x::text like '%sao.m1@example.com%')
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead One"}') -> 'items') x), 'A does not share employee e-mails: none in the answer');
select test.check((select x #>> '{ownership,employee_email}' = 'sao.mb@example.com' from jsonb_array_elements(test.sa_leads('test-integration-key-b') -> 'items') x), 'B shares them: the owner''s e-mail');
select test.check((select x #>> '{acquisition,acquired_by_name}' = 'SAO m1' and x #>> '{acquisition,department_name}' = 'SAO Alpha' and x #>> '{acquisition,division}' = 'SALES'
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead One"}') -> 'items') x), 'the original acquirer, department and side are returned');
select test.check((select x ->> 'lead_status' = 'NEW' and x ->> 'lifecycle_stage' = 'LEAD' and x ->> 'lead_source' = 'Website' and x ->> 'lead_category' = 'Retail' and x ->> 'company_name' = 'Acme Traders'
                     and x ->> 'phone' = '+919000000001' and x ->> 'alternate_phone' = '+919000000011' and x ->> 'location' = 'Pune' and x ->> 'email' = 'one@example.com'
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead One"}') -> 'items') x), 'the lead fields map to the stored ones');
select test.check((select not (x::text ~* 'password|pin|token|wallet|service_role|key_hash') from jsonb_array_elements(test.sa_leads('test-integration-key-a') -> 'items') x limit 1), 'nothing sensitive is in a lead');

\echo '   5. filters (they combine, and only narrow)'
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('employee_id', test.id('sao_m1')))) = 'Lead One,Lead Two', 'employee_id');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('team_id', test.team('sao-a', 'Sales Two')))) = 'Lead Five', 'team_id');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('team_lead_id', test.id('sao_tl1')))) = 'Lead Four,Lead One,Lead Three,Lead Two', 'team_lead_id: the lead''s own and their members'' leads');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('department_id', test.dept('sao-b')))) = 'Lead Six', 'department_id');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"department_name":"sao beta"}')) = 'Lead Six', 'department_name (any capitals)');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('ceo_id', test.id('sao_ceo')))) = 'Lead Five,Lead Four,Lead One,Lead Six,Lead Three,Lead Two', 'ceo_id: all of that CEO''s departments');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('ceo_id', test.id('sao_ceo2')))) = '', 'ceo_id of a CEO whose department was never granted: nothing');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"lead_status":"CONTACTED"}')) = 'Lead Two', 'lead_status');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"lifecycle_stage":"POTENTIAL"}')) = 'Lead Three', 'lifecycle_stage');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"lead_source":"referral"}')) = 'Lead Four,Lead Two', 'lead_source (any capitals)');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('created_from', now() - interval '45 minutes', 'created_to', now() - interval '15 minutes'))) = 'Lead Five,Lead Four,Lead Three', 'created_from / created_to');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('follow_up_from', now(), 'follow_up_to', now() + interval '5 days'))) = 'Lead One', 'follow_up_from / follow_up_to');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"search":"acme"}')) = 'Lead One', 'search by company');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"search":"9000000003"}')) = 'Lead Three', 'search by phone digits');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', '{"search":"%"}')) = '', 'a % in the search is text, not a wildcard');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('lead_source', 'Website', 'team_id', test.team('sao-a', 'Sales One')))) = 'Lead One,Lead Three', 'filters combine');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', jsonb_build_object('updated_since', now() + interval '1 hour'))) = '', 'updated_since in the future: nothing');
select test.must_fail($$select test.sa_leads('test-integration-key-a', '{"lead_status":"BOGUS"}')$$, 'an unknown status is refused', 'lead_status must be');
select test.must_fail($$select test.sa_leads('test-integration-key-a', '{"lifecycle_stage":"x"}')$$, 'an unknown lifecycle stage is refused', 'lifecycle_stage must be');
select test.must_fail($$select test.sa_leads('test-integration-key-a', '{"employee_id":"not-a-uuid"}')$$, 'a malformed id is refused', 'uuid');
select test.must_fail($$select test.sa_leads('test-integration-key-a', '{"created_from":"yesterday-ish"}')$$, 'a malformed date is refused', 'timestamp');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a', $f${"lead_source":"x' or 1=1 --"}$f$)) = '', 'an injection attempt in a value is just text');

\echo '   6. paging: stable, no duplicates, none missing'
select test.check((test.sa_leads('test-integration-key-a', '{"limit":2,"page":1}') ->> 'has_more')::boolean and (test.sa_leads('test-integration-key-a', '{"limit":2,"page":3}') ->> 'has_more')::boolean = false, 'has_more is true until the last page');
select test.check((select string_agg(x ->> 'lead_name', ',' order by p, ord) from (
                    select p, ord, x from generate_series(1, 3) p, lateral jsonb_array_elements(test.sa_leads('test-integration-key-a', jsonb_build_object('limit', 2, 'page', p)) -> 'items') with ordinality t(x, ord)) q)
                = 'Lead One,Lead Two,Lead Three,Lead Four,Lead Five,Lead Six', 'three pages of two: all six, in creation order, each once');
select test.check((test.sa_leads('test-integration-key-a', '{"limit":1000}') ->> 'limit')::int = 100, 'the page size is capped at 100');
select test.check((test.sa_leads('test-integration-key-a', '{"limit":2,"page":9}') ->> 'total')::int = 6 and jsonb_array_length(test.sa_leads('test-integration-key-a', '{"limit":2,"page":9}') -> 'items') = 0, 'a page past the end: empty, with the total');

\echo '   7. follow-up and activity: real data only, null / empty otherwise'
select test.check((select x #>> '{follow_up,status}' = 'SCHEDULED' and (x #>> '{follow_up,next_follow_up_at}') is not null and x #>> '{follow_up,priority}' = 'HOT' and x #>> '{follow_up,next_action,type}' = 'FOLLOW_UP'
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead One"}') -> 'items') x), 'Lead One: a scheduled follow-up, HOT, and it is the next action');
select test.check((select x #>> '{follow_up,status}' = 'OVERDUE' from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead Two"}') -> 'items') x), 'Lead Two: its follow-up date has passed: OVERDUE');
select test.check((select x #>> '{follow_up,status}' = 'NONE' and x #> '{follow_up,next_follow_up_at}' = 'null'::jsonb and x #> '{follow_up,next_action}' = 'null'::jsonb and (x #>> '{follow_up,count}')::int = 0
                         and (x #>> '{activity_summary,calls_made}')::int = 0 and (x #>> '{activity_summary,emails_sent}')::int = 0 and x #> '{activity_summary,last_note}' = 'null'::jsonb
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead Three"}') -> 'items') x), 'Lead Three: nothing recorded, so null / zero (nothing is invented)');
reset role;
insert into lead_conversations (customer_id, note, source, occurred_at, created_by) values
  ((select v from sl where k = 'L1'), 'Asked for a demo next week', 'MANUAL', now() - interval '3 hours', test.id('sao_m1')),
  ((select v from sl where k = 'L1'), 'Sent the price list', 'MANUAL', now() - interval '1 hour', test.id('sao_tl1'));
insert into customer_activities (customer_id, actor_id, type, note, occurred_at) values ((select v from sl where k = 'L1'), test.id('sao_m1'), 'LEAD_UPDATED', 'Changed the status', now() - interval '2 hours');
insert into tc_followups (customer_id, department_id, assigned_to, status, reason, eligible_at, due_at, completed_at, completed_by, last_outcome)
  select c.id, c.department_id, test.id('sao_m1'), 'DONE', 'First call', now() - interval '5 hours', now() - interval '4 hours', now() - interval '4 hours', test.id('sao_m1'), 'INTERESTED' from customers c where c.id = (select v from sl where k = 'L1');
set role service_role;
select test.service();
select test.check((select (x #>> '{activity_summary,notes}')::int = 2 and x #>> '{activity_summary,last_note}' = 'Sent the price list' and x #>> '{follow_up,last_outcome}' = 'INTERESTED' and (x #>> '{follow_up,count}')::int = 1
                         and (x #>> '{follow_up,last_follow_up_at}') is not null and (x #>> '{activity_summary,last_activity_at}') is not null
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead One"}') -> 'items') x), 'Lead One: the notes, the follow-up and the last activity come from the real tables');
select test.check((test.sa_acts('test-integration-key-a', (select v from sl where k = 'L1')) ->> 'total')::int = 4, 'the activity list holds the four recorded items (2 notes, 1 event, 1 follow-up)');
select test.check((select string_agg(x ->> 'type', ',' order by ord) from jsonb_array_elements(test.sa_acts('test-integration-key-a', (select v from sl where k = 'L1')) -> 'items') with ordinality t(x, ord))
                = 'NOTE,CRM_EVENT,NOTE,FOLLOW_UP', 'newest first');
select test.check((select x #>> '{owner,employee_name}' = 'SAO tl1' and x ->> 'note' = 'Sent the price list' from jsonb_array_elements(test.sa_acts('test-integration-key-a', (select v from sl where k = 'L1'), '{"type":"NOTE","limit":1}') -> 'items') x),
  'filter by type, and each item names its owner');
select test.check((test.sa_acts('test-integration-key-a', (select v from sl where k = 'L1'), '{"limit":3}') ->> 'has_more')::boolean, 'activities page too');
select test.check((test.sa_acts('test-integration-key-a', (select v from sl where k = 'L3')) ->> 'total')::int = 0 and test.sa_acts('test-integration-key-a', (select v from sl where k = 'L3')) -> 'items' = '[]'::jsonb, 'a lead with none: an empty list');
select test.must_fail(format($$select test.sa_acts('test-integration-key-a', '%s', '{"type":"SMOKE_SIGNAL"}')$$, (select v from sl where k = 'L1')), 'an unknown activity type is refused', 'type must be');
select test.check(test.sa_lead('test-integration-key-a', (select v from sl where k = 'L1')) -> 'activities' @> '[{"type":"NOTE"}]'::jsonb, 'the single lead carries its latest activities');

\echo '   8. historical ownership: reassigning never rewrites who acquired the lead'
reset role;
update customers set owner_id = test.id('sao_m2') where id = (select v from sl where k = 'L2');
set role service_role;
select test.service();
select test.check((select x #>> '{ownership,employee_name}' = 'SAO m2' and x #>> '{acquisition,acquired_by_name}' = 'SAO m1'
                from jsonb_array_elements(test.sa_leads('test-integration-key-a', '{"search":"Lead Two"}') -> 'items') x), 'Lead Two now belongs to m2; the original acquirer is still m1');
select test.check((select jsonb_array_length(h) = 2 and h -> 0 ->> 'event' = 'CREATED' and (h -> 0 ->> 'employee_id')::uuid = test.id('sao_m1') and h -> 1 ->> 'event' = 'REASSIGNED'
                         and (h -> 1 ->> 'from_employee_id')::uuid = test.id('sao_m1') and (h -> 1 ->> 'employee_id')::uuid = test.id('sao_m2')
                from (select test.sa_lead('test-integration-key-a', (select v from sl where k = 'L2')) -> 'ownership_history' h) q), 'the ownership history lists the creation and the reassignment, with both people');

\echo '   9. incremental sync: a cursor, no duplicates, none missing, updates, deletions'
create temp table sy (n int, names text, cur jsonb);
grant all on sy to service_role;
-- the first page of two, then the next ones until the feed is exhausted
insert into sy select 1, test.sa_names(r), r -> 'cursor' from (select test.sa_sync('test-integration-key-a', '{"limit":2}') r) q;
insert into sy select 2, test.sa_names(r), r -> 'cursor' from (select test.sa_sync('test-integration-key-a', '{"limit":2}', (select cur from sy where n = 1)) r) q;
insert into sy select 3, test.sa_names(r), r -> 'cursor' from (select test.sa_sync('test-integration-key-a', '{"limit":2}', (select cur from sy where n = 2)) r) q;
insert into sy select 4, test.sa_names(r), r -> 'cursor' from (select test.sa_sync('test-integration-key-a', '{"limit":2}', (select cur from sy where n = 3)) r) q;
select test.check((select count(*) filter (where names <> '') = 3 from sy), 'six leads come in three pages of two (the fourth is empty)');
select test.check((select string_agg(names, ',' order by n) from sy) like '%Lead%' and (select count(distinct x) = 6 and count(x) = 6 from (select unnest(string_to_array(string_agg(names, ',' order by n) filter (where names <> ''), ',')) x from sy) q), 'every lead once, none twice, none missing');
select test.check((test.sa_sync('test-integration-key-a', '{"limit":2}') ->> 'has_more')::boolean and not (test.sa_sync('test-integration-key-a', '{"limit":2}', (select cur from sy where n = 3)) ->> 'has_more')::boolean, 'has_more says so');
select test.check(test.sa_sync('test-integration-key-a', '{"limit":2}', (select cur from sy where n = 4)) -> 'items' = '[]'::jsonb, 'after the last page, an empty feed');
select test.check((select jsonb_typeof(cur -> 'di') = 'string' and jsonb_typeof(cur -> 'u') = 'string' from sy where n = 1), 'the cursor positions are text (a JSON number above 2^53 loses digits in JavaScript)');
reset role;
update customers set city = 'Pune', company = 'Gamma Tech Ltd' where id = (select v from sl where k = 'L3');
set role service_role;
select test.service();
select test.check(test.sa_names(test.sa_sync('test-integration-key-a', '{}', (select cur from sy where n = 4))) = 'Lead Three', 'an update returns that lead again, and only that one');
select test.check((select x ->> 'city' = 'Pune' and x ->> 'company_name' = 'Gamma Tech Ltd' from jsonb_array_elements(test.sa_sync('test-integration-key-a', '{}', (select cur from sy where n = 4)) -> 'items') x), 'with its new values');
select test.check((select (r -> 'cursor' ->> 'u')::timestamptz >= (select max(updated_at) from customers where id = (select v from sl where k = 'L3')) from (select test.sa_sync('test-integration-key-a', '{}', (select cur from sy where n = 4)) r) q), 'the cursor moves past the update');
-- a Support-owned or other-department change never reaches A's feed
reset role;
update customers set city = 'Goa' where id in (select v from sl where k in ('L7', 'L8'));
set role service_role;
select test.service();
select test.check(test.sa_names(test.sa_sync('test-integration-key-a', '{}', (select test.sa_sync('test-integration-key-a', '{}', (select cur from sy where n = 4)) -> 'cursor'))) = '', 'a change in another department or a Support-owned lead is not in the feed');
select test.check(test.sa_names(test.sa_sync('test-integration-key-a', jsonb_build_object('updated_since', now() - interval '1 hour'))) <> '', 'updated_since starts the feed from a date');
select test.check(test.sa_names(test.sa_sync('test-integration-key-a', jsonb_build_object('employee_id', test.id('sao_m1')))) = 'Lead One', 'sync takes the same filters');
-- the settling time: a row changed just now is not served until it is a few seconds old (a transaction still open cannot slip behind the cursor)
select test.check((public.sales_automation_sync(test.sahash('test-integration-key-a'), '{"limit":50}', (select cur from sy where n = 4), '{}') -> 'items') = '[]'::jsonb, 'with the real settling time, a row changed a moment ago is not served yet');
-- a deleted lead comes as a tombstone, with no lead data
reset role;
delete from customers where id = (select v from sl where k = 'L5');
set role service_role;
select test.service();
select test.check((select jsonb_array_length(r -> 'deleted') = 1 and (r -> 'deleted' -> 0 ->> 'lead_id')::uuid = (select v from sl where k = 'L5') and r -> 'deleted' -> 0 ? 'deleted_at'
                         and not (r -> 'deleted' -> 0)::text ~* 'Eps|five@|phone|company'
                from (select test.sa_sync('test-integration-key-a', '{}', (select cur from sy where n = 4)) r) q), 'a deleted lead is reported once, as a tombstone with its id, department and time only');
select test.check((select jsonb_array_length(test.sa_sync('test-integration-key-a', '{}', (select r -> 'cursor' from (select test.sa_sync('test-integration-key-a', '{}', (select cur from sy where n = 4)) r) q)) -> 'deleted') = 0), 'and not again');
select test.check((select jsonb_array_length(test.sa_sync('test-integration-key-b', '{}') -> 'deleted') = 0), 'B (sao-b) is not told about sao-a''s deletion');

\echo '  10. departments and employees'
select test.check((select count(*) = 2 and bool_and(d ->> 'ceo_name' = 'SAO ceo') from jsonb_array_elements(public.sales_automation_departments(test.sahash('test-integration-key-a'), '{}')) d), 'A is given its two departments, each with its CEO');
select test.check((select d ->> 'department_head_name' = 'SAO dha' and jsonb_array_length(d -> 'teams') = 2 and (d ->> 'lead_count')::int = 4
                     and (select bool_and(t -> 'team_leads' <> '[]'::jsonb) from jsonb_array_elements(d -> 'teams') t)
                from jsonb_array_elements(public.sales_automation_departments(test.sahash('test-integration-key-a'), '{}')) d where d ->> 'department_name' = 'SAO Alpha'), 'sao-a: its head, its two Sales teams (not the Support team) with their Team Leads, and its lead count');
select test.check((select count(*) = 1 from jsonb_array_elements(public.sales_automation_departments(test.sahash('test-integration-key-b'), '{}')) d), 'B is given only sao-b');
select test.check((select count(*) = 9 and bool_and(e ->> 'role' is not null) from jsonb_array_elements(public.sales_automation_employees(test.sahash('test-integration-key-a'), '{"limit":100}') -> 'items') e),
  'employees of A: nine people, each with a role');
select test.check((select string_agg(e ->> 'employee_name', ',' order by e ->> 'employee_name') from jsonb_array_elements(public.sales_automation_employees(test.sahash('test-integration-key-a'), '{"limit":100}') -> 'items') e)
                = 'SAO ceo,SAO dha,SAO dhb,SAO m1,SAO m2,SAO m3,SAO mb,SAO tl1,SAO tl2', 'employees of A: the Sales teams, the two Sales heads and the CEO; not sao-c, not the Support member');
select test.check((select e ->> 'role' = 'CEO' from jsonb_array_elements(public.sales_automation_employees(test.sahash('test-integration-key-a'), '{"search":"ceo"}') -> 'items') e), 'the CEO is labelled CEO');
select test.check((select e ->> 'role' = 'SALES_EXECUTIVE' and (e ->> 'team_lead_id')::uuid = test.id('sao_tl1') and e ->> 'employee_email' is null
                from jsonb_array_elements(public.sales_automation_employees(test.sahash('test-integration-key-a'), '{"search":"m1"}') -> 'items') e), 'a member: role, direct Team Lead, no e-mail for A');
select test.check((select e ->> 'employee_email' = 'sao.mb@example.com' from jsonb_array_elements(public.sales_automation_employees(test.sahash('test-integration-key-b'), '{"search":"mb"}') -> 'items') e), 'e-mail for B, which shares it');
select test.check((select count(*) = 0 from jsonb_array_elements(public.sales_automation_employees(test.sahash('test-integration-key-b'), '{"limit":100}') -> 'items') e where e ->> 'employee_name' like 'SAO m_' and e ->> 'employee_name' <> 'SAO mb'), 'B does not see sao-a''s employees');
select test.must_fail(format($$select public.sales_automation_employees(test.sahash('test-integration-key-b'), '{"department_id":"%s"}')$$, test.dept('sao-a')), 'an employee list for a department outside the list is forbidden', 'not allowed to read that department');

\echo '  11. the audit trail'
reset role;
select test.check((select count(*) > 10 from sales_automation_audit where action in ('READ', 'SYNC')), 'requests are logged');
select test.check((select count(*) = 0 from sales_automation_audit where detail::text ~ 'Lead One|Acme|acme|9000000003|test-integration-key|[0-9a-f]{64}'), 'the audit holds no filter value, no key and no hash');
select test.check((select detail -> 'filters' ? 'search' and not detail::text like '%Lead%' from sales_automation_audit where endpoint = 'leads' and detail -> 'filters' ? 'search' limit 1), 'only the NAMES of the filters are kept');
select test.check((select count(*) >= 2 from sales_automation_audit where action = 'INTEGRATION_CREATED'), 'the creation of each integration is logged');
set role authenticated;
select test.login('sa');
select test.check((select count(*) > 0 from jsonb_array_elements(sales_automation_integration_audit((select v from si where k = 'A'), 200)) x where x ->> 'endpoint' = 'leads'), 'the Managing Director can read an integration''s recent requests');
select test.login('sao_dha');
select test.must_fail(format($$select sales_automation_integration_audit('%s')$$, (select v from si where k = 'A')), 'nobody else can', 'Managing Director');
reset role;

\echo '  12. rotating a key stops the old one at once; narrowing the list narrows the feed'
set role authenticated;
select test.login('sa');
select sales_automation_integration_rotate_key((select v from si where k = 'A'), test.sahash('test-integration-key-a2'), 'ey-2');
select sales_automation_integration_update((select v from si where k = 'A'), p_departments => array[test.dept('sao-b')]);
reset role;
set role service_role;
select test.service();
select test.must_fail($$select test.sa_leads('test-integration-key-a')$$, 'the old key stops working', 'UNAUTHENTICATED');
select test.check(test.sa_names(test.sa_leads('test-integration-key-a2')) = 'Lead Six', 'the new key works, and with the shorter list it sees only sao-b');
reset role;

delete from customers where department_id in (select id from departments where slug like 'sao-%');
delete from sales_automation_integrations;
\echo '=== SALES AUTOMATION API TESTS PASSED ==='
