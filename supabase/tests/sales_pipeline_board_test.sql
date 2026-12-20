-- =============================================================================
-- Sales pipeline Phase 4a (migration 20270530000100): the pipeline overview and the stage board.
-- Synthetic departments only:
--   sbd-a: Sales team "Sales One" (tl1 Team Lead; m1, m2 members), Sales team "Sales Two" (tl2; m3), a Support team (sup); Department Head dha
--   sbd-b: Sales team (mb); Department Head dhb
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 140. Sales Phase 4a: pipeline overview and stage board'
reset role;
\i supabase/migrations/20270530000100_sales_pipeline_board.sql
\i supabase/migrations/20270530000100_sales_pipeline_board.sql

delete from customers where department_id in (select id from departments where slug like 'sbd-%') or name like 'SBD %';
delete from department_access where profile_id in (select id from profiles where email like 'sbd.%@example.com');
delete from auth.users where email like 'sbd.%@example.com';
delete from test.users where name like 'sbd\_%';
delete from teams where department_id in (select id from departments where slug like 'sbd-%');
delete from departments where slug like 'sbd-%';
insert into departments (slug, name) values ('sbd-a', 'SBD Alpha'), ('sbd-b', 'SBD Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sbd-a', 'Sales One', 'SALES'), ('sbd-a', 'Sales Two', 'SALES'), ('sbd-a', 'Support', 'SUPPORT'), ('sbd-b', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.sbdman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sbd.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SBD ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.sbdman('sbd_dha', 'DEPARTMENT_HEAD', 'sbd-a', null, 'SALES');
select test.service(); select test.sbdman('sbd_dhb', 'DEPARTMENT_HEAD', 'sbd-b', null, 'SALES');
select test.service(); select test.sbdman('sbd_tl1', 'TEAM_HEAD', 'sbd-a', 'Sales One');
select test.service(); select test.sbdman('sbd_tl2', 'TEAM_HEAD', 'sbd-a', 'Sales Two');
select test.service(); select test.sbdman('sbd_m1', 'TEAM_MEMBER', 'sbd-a', 'Sales One');
select test.service(); select test.sbdman('sbd_m2', 'TEAM_MEMBER', 'sbd-a', 'Sales One');
select test.service(); select test.sbdman('sbd_m3', 'TEAM_MEMBER', 'sbd-a', 'Sales Two');
select test.service(); select test.sbdman('sbd_mb', 'TEAM_MEMBER', 'sbd-b', 'Sales');
select test.service(); select test.sbdman('sbd_sup', 'TEAM_MEMBER', 'sbd-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);

-- a check that also shows the value it saw when it fails
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
create temp table sb (k text primary key, v uuid);
grant all on sb to authenticated, service_role;
-- the overview / list of the signed-in person, narrowed to the fixture department(s)
create or replace function test.ov(p_extra text default '{}') returns jsonb language sql as $$
  select public.sales_pipeline_overview(jsonb_build_object('departmentId', test.dept('sbd-a')) || p_extra::jsonb) $$;
create or replace function test.pl(p_extra text default '{}', p_page int default 1, p_size int default 25) returns jsonb language sql as $$
  select public.sales_pipeline_leads(jsonb_build_object('departmentId', test.dept('sbd-a')) || p_extra::jsonb, p_page, p_size) $$;
create or replace function test.n(p_ov jsonb, p_stage text) returns int language sql as $$ select coalesce((p_ov -> 'stages' ->> p_stage)::int, 0) $$;

\echo '   1. fixtures: leads of the two members at different stages'
set role authenticated;
select test.login('sbd_m1');
insert into sb select 'A1', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_m1'), 'name', 'SBD A1', 'company', 'SBD Co A1', 'phone', '9876540401', 'leadSource', 'Instagram'), array['AI_CRM']);
insert into sb select 'A2', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_m1'), 'name', 'SBD A2', 'company', 'SBD Co A2', 'phone', '9876540402', 'leadSource', 'Referral'), array['AI_CRM', 'STARTER_PACKAGE']);
insert into sb select 'A3', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_m1'), 'name', 'SBD A3', 'company', 'SBD Co A3', 'phone', '9876540403', 'leadSource', 'Instagram'), array['STARTER_PACKAGE']);
insert into sb select 'A4', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_m1'), 'name', 'SBD A4', 'company', 'SBD Co A4', 'phone', '9876540404', 'leadSource', 'Instagram'), array['AI_CRM']);
select public.lead_stage_set((select v from sb where k = 'A2'), 'CONTACTED');
select public.lead_stage_set((select v from sb where k = 'A3'), 'QUOTATION_SENT');
select public.lead_stage_set((select v from sb where k = 'A4'), 'LOST', 'NOT_NOW', 'later');
select test.login('sbd_m2');
insert into sb select 'B1', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_m2'), 'name', 'SBD B1', 'company', 'SBD Co B1', 'phone', '9876540405', 'leadSource', 'Instagram'), array['AI_CRM']);
select public.lead_stage_set((select v from sb where k = 'B1'), 'INTERESTED');
select test.login('sbd_m3');
insert into sb select 'C1', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_m3'), 'name', 'SBD C1', 'company', 'SBD Co C1', 'phone', '9876540406', 'leadSource', 'Referral'), array['AI_CRM']);
select test.login('sbd_dha');
insert into sb select 'H1', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_dha'), 'name', 'SBD H1', 'company', 'SBD Co H1', 'phone', '9876540407', 'leadSource', 'Instagram'), array['AI_CRM']);
select test.login('sbd_mb');
insert into sb select 'X1', public.create_lead(jsonb_build_object('ownerId', test.id('sbd_mb'), 'name', 'SBD X1', 'company', 'SBD Co X1', 'phone', '9876540408', 'leadSource', 'Instagram'), array['AI_CRM']);
reset role;
select set_config('request.jwt.claims', '', false);
-- a converted lead (Sales acquired it) and a customer Support imported (not a sale)
update customers set lifecycle_stage = 'ONBOARDING' where id = (select v from sb where k = 'C1');
select set_config('request.jwt.claims', jsonb_build_object('sub', test.id('sbd_m1'), 'role', 'authenticated')::text, false);
insert into customers (owner_id, name, phone, lifecycle_stage) select test.id('sbd_m1'), 'SBD Imported', '9876540499', 'CUSTOMER';
select set_config('app.attribution_edit', '1', false);
update customers set acquisition_division = 'SUPPORT' where name = 'SBD Imported';
select set_config('app.attribution_edit', '', false);
-- a follow-up due, and one next week
update customers set next_follow_up_at = now() - interval '1 day' where id = (select v from sb where k = 'A1');
update customers set next_follow_up_at = now() + interval '7 days' where id = (select v from sb where k = 'A2');
-- a package interest
insert into service_packages (service_code, name) values ('AI_CRM', 'SBD Plan') on conflict do nothing;
insert into sb select 'PK', id from service_packages where name = 'SBD Plan';
insert into lead_service_interests (customer_id, service_code, package_id, status) select (select v from sb where k = 'A2'), 'AI_CRM', (select v from sb where k = 'PK'), 'INTERESTED';

\echo '   2. the Department Head sees the whole department'
set role authenticated;
select test.login('sbd_dha');
select test.check((test.ov() ->> 'total')::int = 7, 'the overview counts the seven leads of the department (the imported Support customer is not a sale)', test.ov() ->> 'total');
select test.check(test.n(test.ov(), 'ASSIGNED') = 1 and test.n(test.ov(), 'NEW_LEAD') = 1 and test.n(test.ov(), 'CONTACTED') = 1 and test.n(test.ov(), 'INTERESTED') = 1
  and test.n(test.ov(), 'QUOTATION_SENT') = 1 and test.n(test.ov(), 'LOST') = 1 and test.n(test.ov(), 'WON') = 1, 'the stage counts: assigned (A1), new lead (the head''s), contacted, interested, quotation sent, lost, won', test.ov() -> 'stages');
select test.check((select sum(value::int) from jsonb_each_text(test.ov() -> 'stages')) = (test.ov() ->> 'total')::int, 'the stage counts add up to the total');
select test.check((test.ov() ->> 'followUpsDue')::int = 1, 'one follow-up is due (an open lead whose date has passed; the next-week one is not)');
select test.check((select count(*) = 4 from jsonb_array_elements(test.ov() -> 'byEmployee')), 'employee-wise: m1, m2, m3 and the head');
select test.check((select (e ->> 'total')::int = 4 and (e ->> 'lost')::int = 1 from jsonb_array_elements(test.ov() -> 'byEmployee') e where e ->> 'ownerId' = test.id('sbd_m1')::text), 'employee-wise: m1 has four leads, one lost');
select test.check((select count(*) = 1 and bool_and((d ->> 'total')::int = 7 and d ->> 'name' = 'SBD Alpha') from jsonb_array_elements(test.ov() -> 'byDepartment') d), 'department-wise: the one department with its total');
select test.check((test.pl() ->> 'total')::int = 7 and jsonb_array_length(test.pl() -> 'items') = 7, 'the list holds the same seven leads');
select test.check(test.pl('{"stage":"LOST"}') -> 'items' -> 0 ->> 'name' = 'SBD A4' and (test.pl('{"stage":"LOST"}') ->> 'total')::int = 1, 'a stage column holds only its leads');
select test.check(test.pl('{"stage":"WON"}') -> 'items' -> 0 ->> 'name' = 'SBD C1', 'the converted lead is Won; the imported customer is not in the pipeline');

select test.check(test.pl('{"stage":"WON"}') -> 'items' -> 0 ->> 'lifecycleStage' = 'ONBOARDING' and test.pl('{"stage":"LOST"}') -> 'items' -> 0 ->> 'lifecycleStage' = 'LOST' and test.pl('{"stage":"CONTACTED"}') -> 'items' -> 0 ->> 'lifecycleStage' = 'LEAD', 'each card says which page it lives on (lead, lost, onboarding)');

\echo '   3. each stage on the board is the stage on the lead'
select test.check((select bool_and(i ->> 'stage' = public.lead_stage((i ->> 'id')::uuid) ->> 'stage') from jsonb_array_elements(test.pl() -> 'items') i where i ->> 'stage' <> 'WON'), 'the board and the lead''s own page agree on the stage');

\echo '   4. filters'
select test.check((test.ov('{"ownerId":"' || test.id('sbd_m1') || '"}') ->> 'total')::int = 4, 'filter: one employee');
select test.check((test.ov('{"source":"Referral"}') ->> 'total')::int = 2, 'filter: lead source');
select test.check((test.ov('{"serviceCode":"STARTER_PACKAGE"}') ->> 'total')::int = 2, 'filter: service interested in');
select test.check((test.ov('{"packageId":"' || (select v from sb where k = 'PK') || '"}') ->> 'total')::int = 1 and test.pl('{"packageId":"' || (select v from sb where k = 'PK') || '"}') -> 'items' -> 0 ->> 'name' = 'SBD A2', 'filter: package selected');
select test.check((test.ov('{"leadStatus":"CONTACTED"}') ->> 'total')::int = 1, 'filter: lead status');
select test.check((test.ov('{"saleStatus":"OPEN"}') ->> 'total')::int = 5 and (test.ov('{"saleStatus":"WON"}') ->> 'total')::int = 1 and (test.ov('{"saleStatus":"LOST"}') ->> 'total')::int = 1, 'filter: sale status (open, won, lost)');
select test.check((test.ov('{"teamLeadId":"' || test.id('sbd_tl1') || '"}') ->> 'total')::int = 5, 'filter: team lead (his members'' leads)', test.ov('{"teamLeadId":"' || test.id('sbd_tl1') || '"}') ->> 'total');
select test.check((test.ov('{"createdFrom":"' || current_date || '","createdTo":"' || current_date || '"}') ->> 'total')::int = 7, 'filter: created today');
select test.check((test.ov('{"createdTo":"2000-01-01"}') ->> 'total')::int = 0, 'filter: created before 2000');
select test.check((test.ov('{"followUpTo":"' || current_date || '"}') ->> 'total')::int = 1, 'filter: follow-up date up to today');
select test.check((test.ov('{"stage":"CONTACTED","source":"Instagram"}') ->> 'total')::int = 0, 'filters combine (contacted and Instagram: none)');
select test.must_fail($$select public.sales_pipeline_overview('[1]'::jsonb)$$, 'filters must be an object', 'filters are not valid');

\echo '   5. paging'
select test.check(jsonb_array_length(test.pl('{}', 1, 4) -> 'items') = 4 and jsonb_array_length(test.pl('{}', 2, 4) -> 'items') = 3 and (test.pl('{}', 2, 4) ->> 'total')::int = 7, 'a page of four, then the last three');
select test.check((select count(distinct i ->> 'id') = 7 from (select jsonb_array_elements(test.pl('{}', 1, 4) -> 'items') i union all select jsonb_array_elements(test.pl('{}', 2, 4) -> 'items')) x), 'the pages do not repeat a lead');
select test.check(jsonb_array_length(test.pl('{}', 1, 1000) -> 'items') = 7 and (test.pl('{}', 1, 1000) ->> 'pageSize')::int = 100, 'a page is at most 100 leads');
select test.check((select bool_and(i -> 'services' is not null and i ->> 'department' = 'SBD Alpha') from jsonb_array_elements(test.pl() -> 'items') i), 'each card carries its services and department');

\echo '   6. who sees what'
select test.login('sbd_m1');
select test.check((test.ov() ->> 'total')::int = 4 and (select count(*) = 1 from jsonb_array_elements(test.ov() -> 'byEmployee')), 'a member sees only their own leads');
select test.login('sbd_tl1');
select test.check((test.ov() ->> 'total')::int = 5, 'a Team Lead sees their members'' leads (m1 and m2), not the other team''s');
select test.login('sbd_tl2');
select test.check((test.ov() ->> 'total')::int = 1, 'the other Team Lead sees only their own team (the converted lead is Won)', test.ov() ->> 'total');
select test.login('sbd_mb');
select test.check((public.sales_pipeline_overview('{}') ->> 'total')::int = 1, 'a member of another department sees only their own, whatever the filter');
select test.check((public.sales_pipeline_overview(jsonb_build_object('departmentId', test.dept('sbd-a'))) ->> 'total')::int = 0, 'and asking for another department''s leads returns nothing');
select test.login('sbd_dhb');
select test.check((public.sales_pipeline_overview('{}') ->> 'total')::int = 1, 'a Department Head of another department sees only theirs');
select test.login('sbd_sup');
select test.check((public.sales_pipeline_overview('{}') ->> 'total')::int = 0, 'a Support member sees no lead of the department');
select test.login('sa');
select test.check((test.ov() ->> 'total')::int = 7 and (public.sales_pipeline_overview('{}') ->> 'total')::int >= 8, 'the Managing Director sees every department');
select test.must_fail($$select * from private.sales_pipeline_rows('{}'::jsonb)$$, 'the row source is not callable directly', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select public.sales_pipeline_overview('{}'::jsonb)$$, 'signed out: refused', 'permission denied');
select test.must_fail($$select public.sales_pipeline_leads('{}'::jsonb)$$, 'signed out: refused (the list)', 'permission denied');
reset role;

\echo '   7. it follows a change at once'
set role authenticated;
select test.login('sbd_m1');
select public.lead_stage_set((select v from sb where k = 'A1'), 'DEMO_SCHEDULED');
select test.check(test.n(test.ov(), 'DEMO_SCHEDULED') = 1 and test.n(test.ov(), 'ASSIGNED') = 0, 'moving a lead moves it between the stage counts');
reset role;
delete from lead_service_interests where customer_id = (select v from sb where k = 'A2');
delete from service_packages where name = 'SBD Plan';

\echo '--- 140. OK'
