-- =============================================================================
-- Appointo: the booker chooses the Business Associate (migration 20270426000100). The options are the allocation's own pool (active
-- Business Associates of the LEAD's department with the product); a chosen BA gets only their own free times and the booking, after the
-- same checks inside their lock; a BA of another department, without the product or busy is refused; without a choice nothing changes.
-- A Crocodial Demo Ready closed as NO_BA tells the lead's owner once (not in preview). Own departments (cba, cba2). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo: choose the Business Associate'
reset role;
\i supabase/migrations/20270426000100_appointo_telecaller_choose_ba.sql
\i supabase/migrations/20270426000100_appointo_telecaller_choose_ba.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('cba', 'CBA Choose'), ('cba2', 'CBA Other'), ('cba3', 'CBA Empty') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug in ('cba', 'cba2', 'cba3') and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.cba_team(p_slug text default 'cba') returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) and t.name = 'Sales' $$;
create or replace function test.cba_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'CBA ' || p_name), p_meta);
  end if;
end $$;
select test.cba_user('cba_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('cba'), 'provisioned_head_division', 'SALES'));
select test.cba_user('cba_dh2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('cba2'), 'provisioned_head_division', 'SALES'));
select test.cba_user('cba_dh3', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('cba3'), 'provisioned_head_division', 'SALES'));
select test.cba_user('cba_tl', jsonb_build_object('provisioned_by', test.id('cba_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.cba_team()));
select test.cba_user('cba_tl2', jsonb_build_object('provisioned_by', test.id('cba_dh2'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.cba_team('cba2')));
select test.cba_user('cba_tl3', jsonb_build_object('provisioned_by', test.id('cba_dh3'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.cba_team('cba3')));
select test.cba_user('cba_tc', jsonb_build_object('provisioned_by', test.id('cba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.cba_team()));
select test.cba_user('cba_tc3', jsonb_build_object('provisioned_by', test.id('cba_tl3'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.cba_team('cba3')));
select test.cba_user('cba_ba1', jsonb_build_object('provisioned_by', test.id('cba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.cba_team()));
select test.cba_user('cba_ba2', jsonb_build_object('provisioned_by', test.id('cba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.cba_team()));
select test.cba_user('cba_ba3', jsonb_build_object('provisioned_by', test.id('cba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.cba_team()));
select test.cba_user('cba_bax', jsonb_build_object('provisioned_by', test.id('cba_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.cba_team('cba2')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'cba%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('cba_tc'), test.id('cba_tc3'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate'
 where id in (test.id('cba_ba1'), test.id('cba_ba2'), test.id('cba_ba3'), test.id('cba_bax'));

set session_replication_role = replica;
delete from demo_allocations where lead_id in (select id from customers where name like 'CBA %');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'CBA %');
delete from meetings where host_id in (select id from test.users where name like 'cba_%');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'CBA %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'CBA %');
delete from ba_contacts where lead_id in (select id from customers where name like 'CBA %');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CBATEST';
delete from customers where name like 'CBA %';
delete from notifications where recipient_id in (select id from test.users where name like 'cba%');
set session_replication_role = origin;

select code as cba_svc from crm_services where is_active order by sort_order limit 1 \gset
-- ba1 and ba2 demo the product; ba3 does not; bax is in another department
insert into ba_product_skills (ba_id, service_code, active) values (test.id('cba_ba1'), :'cba_svc', true), (test.id('cba_ba2'), :'cba_svc', true), (test.id('cba_bax'), :'cba_svc', true)
  on conflict (ba_id, service_code) do update set active = true;
update ba_product_skills set active = false where ba_id = test.id('cba_ba3');
insert into staff_locale (profile_id, languages, timezone) values
  (test.id('cba_ba1'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'), (test.id('cba_ba2'), '[{"code":"hi","level":"FLUENT"}]', 'Asia/Kolkata'),
  (test.id('cba_ba3'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'), (test.id('cba_bax'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) select id, 6, 0 from test.users where name like 'cba_ba%'
  on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;
update demo_settings set min_notice_minutes = 30, slot_grid_minutes = 15, search_horizon_days = 14 where id;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'cba_svc', 45, 15)
  on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;

insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('CBA Chosen', 'Mehta Steel', '+919833300001', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('CBA Auto', 'Shah Foods', '+919833300002', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('CBA Empty Dept', 'Iyer Prints', '+919833300003', test.dept('cba3'), test.cba_team('cba3'), test.id('cba_tc3'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
create or replace function test.cba_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
create or replace function test.cba_day(p_n integer default 0) returns date language sql stable as $$
  select d::date from generate_series(current_date + 2, current_date + 16, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset p_n limit 1 $$;
create or replace function test.cba_at(p_hhmm text, p_n integer default 0) returns timestamptz language sql stable as $$
  select (test.cba_day(p_n)::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   the options are the allocation''s pool: same department as the lead, with the product'
select test.login('cba_tc');
select (demo_ba_options(test.cba_lead('CBA Chosen'), :'cba_svc', 'hi') -> 'items') as cba_opts \gset
select test.check(jsonb_array_length(:'cba_opts'::jsonb) = 2, 'two Business Associates of the department demo the product');
select test.check(not (select bool_or(e ->> 'id' = test.id('cba_ba3')::text) from jsonb_array_elements(:'cba_opts'::jsonb) e), 'a BA without the product is not offered');
select test.check(not (select bool_or(e ->> 'id' = test.id('cba_bax')::text) from jsonb_array_elements(:'cba_opts'::jsonb) e), 'a BA of another department is not offered');
select test.check((:'cba_opts'::jsonb -> 0 ->> 'id') = test.id('cba_ba1')::text, 'ranked like the allocation (the native speaker first)');

\echo '   an empty pool says why'
select test.login('cba_tc3');
select test.check((demo_ba_options(test.cba_lead('CBA Empty Dept'), :'cba_svc', null) ->> 'reason') like '%no active Business Associate%',
  'a department with no Business Associate says to add one');
select test.check(jsonb_array_length(demo_slots(test.cba_lead('CBA Empty Dept'), :'cba_svc', null, 'Asia/Kolkata') -> 'slots') = 0, 'and has no free time');
select test.must_fail(format('select demo_ba_options(test.cba_lead(''CBA Chosen''), %L, null)', :'cba_svc'), 'another department''s lead is not found for this Telecaller', 'NOT_FOUND');

\echo '   a chosen Business Associate: only their free times, and the booking goes to them'
select test.login('cba_tc');
-- ba2 is the one chosen; their Google busy times are given as p_busy
select test.check((select count(*) from jsonb_array_elements(demo_slots_for_ba(test.cba_lead('CBA Chosen'), :'cba_svc', 'hi', 'Asia/Kolkata', test.id('cba_ba2'), test.cba_day(), test.cba_day(),
        jsonb_build_object(test.id('cba_ba2')::text, jsonb_build_array(jsonb_build_object('start', test.cba_at('10:00'), 'end', test.cba_at('18:00')))), 30) -> 'slots')) = 0,
  'a chosen BA busy all day has no free time that day, even when another BA is free');
select test.check((demo_slots_for_ba(test.cba_lead('CBA Chosen'), :'cba_svc', 'hi', 'Asia/Kolkata', test.id('cba_ba2'), test.cba_day(), test.cba_day(),
        jsonb_build_object(test.id('cba_ba2')::text, jsonb_build_array(jsonb_build_object('start', test.cba_at('10:00'), 'end', test.cba_at('18:00')))), 30) ->> 'reason') like 'This Business Associate is not free%',
  'and says so');
select test.check(jsonb_array_length(demo_slots_for_ba(test.cba_lead('CBA Chosen'), :'cba_svc', 'hi', 'Asia/Kolkata', test.id('cba_ba2'), test.cba_day(), test.cba_day(), '{}'::jsonb, 30) -> 'slots') > 0,
  'a free chosen BA has free times');
select test.must_fail(format('select demo_slots_for_ba(test.cba_lead(''CBA Chosen''), %L, ''hi'', ''Asia/Kolkata'', %L::uuid)', :'cba_svc', test.id('cba_bax')),
  'a BA of another department cannot be chosen for the free times', 'cannot give this demo');
select test.must_fail(format('select demo_book_for_ba(test.cba_lead(''CBA Chosen''), %L, ''hi'', ''Asia/Kolkata'', test.cba_at(''11:00''), ''key-cba-x-00001'', %L::uuid, ''{}''::jsonb)', :'cba_svc', test.id('cba_bax')),
  'a BA of another department cannot be chosen for the booking', 'cannot give this demo');
select test.must_fail(format('select demo_book_for_ba(test.cba_lead(''CBA Chosen''), %L, ''hi'', ''Asia/Kolkata'', test.cba_at(''11:00''), ''key-cba-3-00001'', %L::uuid, ''{}''::jsonb)', :'cba_svc', test.id('cba_ba3')),
  'a BA without the product cannot be chosen', 'cannot give this demo');
select test.must_fail(format('select demo_book_for_ba(test.cba_lead(''CBA Chosen''), %L, ''hi'', ''Asia/Kolkata'', test.cba_at(''11:00''), ''key-cba-b-00001'', %L::uuid, %L::jsonb)', :'cba_svc', test.id('cba_ba2'),
  jsonb_build_object(test.id('cba_ba2')::text, jsonb_build_array(jsonb_build_object('start', test.cba_at('10:00'), 'end', test.cba_at('18:00'))))),
  'a busy chosen BA is refused, never swapped for somebody else', 'not free at that time');
select demo_book_for_ba(test.cba_lead('CBA Chosen'), :'cba_svc', 'hi', 'Asia/Kolkata', test.cba_at('11:00'), 'key-cba-ok-0001', test.id('cba_ba2'), '{}'::jsonb) as cba_booked \gset
reset role;
select test.check((select d.assigned_to from ba_demos d where d.idempotency_key = 'key-cba-ok-0001') = test.id('cba_ba2'), 'the chosen BA presents (ba1 ranks first but was not chosen)');
select test.check((select c.assigned_to from ba_contacts c where c.lead_id = test.cba_lead('CBA Chosen')) = test.id('cba_ba2'), 'a new lead is handed to the chosen BA (the lead id is kept)');
select test.check((select (e.data ->> 'chosenByBooker')::boolean from ba_demo_events e join ba_demos d on d.id = e.demo_id where d.idempotency_key = 'key-cba-ok-0001' and e.kind = 'BOOKED'),
  'the booking event records that the booker chose the BA');
select test.check((select count(*) from notifications where recipient_id = test.id('cba_ba2') and type = 'BA_DEMO_BOOKED') = 1, 'the chosen BA is told');
select test.login('cba_tc');
select test.check((demo_book_for_ba(test.cba_lead('CBA Chosen'), :'cba_svc', 'hi', 'Asia/Kolkata', test.cba_at('11:00'), 'key-cba-ok-0001', test.id('cba_ba2'), '{}'::jsonb) ->> 'repeated')::boolean,
  'a retried booking (same key) answers the same demo');
select test.must_fail(format('select demo_book_for_ba(test.cba_lead(''CBA Chosen''), %L, ''hi'', ''Asia/Kolkata'', test.cba_at(''15:00''), ''key-cba-ok-0002'', %L::uuid, ''{}''::jsonb)', :'cba_svc', test.id('cba_ba1')),
  'a second booking for a lead with a demo coming up is refused', 'already has a demo coming up');
reset role;
select test.check((select count(*) from ba_demos d join ba_contacts c on c.id = d.contact_id where c.lead_id = test.cba_lead('CBA Chosen')) = 1, 'one demo, one BA client: no duplicates');

\echo '   no choice: the hybrid allocation picks as before (demo_book unchanged)'
select test.login('cba_tc');
select demo_book(test.cba_lead('CBA Auto'), :'cba_svc', 'hi', 'Asia/Kolkata', test.cba_at('12:00', 1), 'key-cba-auto-001') as cba_auto \gset
reset role;
select test.check((select d.assigned_to from ba_demos d where d.idempotency_key = 'key-cba-auto-001') in (test.id('cba_ba1'), test.id('cba_ba2')), 'an eligible BA was picked');

\echo '   a Crocodial Demo Ready with no Business Associate tells the lead''s owner once (not in preview)'
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('CBA', 'CROCODIAL_TOKEN_CBATEST', true, 'Asia/Kolkata');
insert into crocodial_status_transitions (connection_id, external_lead_id, to_status, mode, customer_id)
select id, x.n, 'demo ready', 'ON', test.cba_lead('CBA Empty Dept') from crocodial_connections, (values (9101), (9102)) x(n) where credential_ref = 'CROCODIAL_TOKEN_CBATEST';
select private.croc_demo_ready_close(t.id, 'NO_BA', 'Preview: the department has no Business Associate to give it to.', t.customer_id)
  from crocodial_status_transitions t join crocodial_connections k on k.id = t.connection_id where k.credential_ref = 'CROCODIAL_TOKEN_CBATEST' and t.external_lead_id = 9102;
select test.check((select count(*) from notifications where recipient_id = test.id('cba_tc3') and type = 'CROCODIAL_DEMO_READY_NO_BA') = 0, 'a preview tells nobody');
select private.croc_demo_ready_close(t.id, 'NO_BA', 'The department has no Business Associate to give it to.', t.customer_id)
  from crocodial_status_transitions t join crocodial_connections k on k.id = t.connection_id where k.credential_ref = 'CROCODIAL_TOKEN_CBATEST' and t.external_lead_id = 9101;
select test.check((select count(*) from notifications where recipient_id = test.id('cba_tc3') and type = 'CROCODIAL_DEMO_READY_NO_BA') = 1, 'the Telecaller who owns the lead is told');
update crocodial_status_transitions set detail = 'again' where external_lead_id = 9101 and outcome = 'NO_BA';
select test.check((select count(*) from notifications where recipient_id = test.id('cba_tc3') and type = 'CROCODIAL_DEMO_READY_NO_BA') = 1, 'once');
select test.check(not has_function_privilege('anon', 'public.demo_ba_options(uuid, text, text)', 'execute'), 'anon cannot list Business Associates');

select test.check((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('demo_book', 'demo_slots')) = 2,
  'one demo_book and one demo_slots (no second version with the same name)');
\echo '--- Appointo choose-BA: all checks passed'
