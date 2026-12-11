-- =============================================================================
-- Appointo: Sales Executive → Appointo → Business Associate (migration 20270429000100). A Sales Executive sends their own lead to Appointo
-- (Demo Ready, handed to a Business Associate of the same department, owner and source kept, once only), books it through the same
-- engine as a Telecaller (hybrid allocation, double booking refused), and the Business Associate sees who asked, from which side, who
-- created the lead and who booked it, with a source filter separate from the Appointo status filter. The Sales Executive hears of every
-- change; the Telecaller workflow is unchanged. Own departments (ase, ase2). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo: Sales Executive → Appointo → Business Associate'
reset role;
\i supabase/migrations/20270429000100_appointo_sales_executive.sql
\i supabase/migrations/20270429000100_appointo_sales_executive.sql
-- the live state of the booking: one demo_book (as 20270423000100 leaves it; an earlier test may have re-run 20270419000100)
drop function if exists public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text);
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('ase', 'ASE Sales'), ('ase2', 'ASE Other') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug in ('ase', 'ase2') and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.ase_team(p_slug text default 'ase') returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) and t.name = 'Sales' $$;
create or replace function test.ase_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'ASE ' || p_name), p_meta);
  end if;
end $$;
select test.ase_user('ase_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('ase'), 'provisioned_head_division', 'SALES'));
select test.ase_user('ase_dh2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('ase2'), 'provisioned_head_division', 'SALES'));
select test.ase_user('ase_tl', jsonb_build_object('provisioned_by', test.id('ase_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.ase_team()));
select test.ase_user('ase_tl2', jsonb_build_object('provisioned_by', test.id('ase_dh2'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.ase_team('ase2')));
select test.ase_user('ase_se', jsonb_build_object('provisioned_by', test.id('ase_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.ase_team()));
select test.ase_user('ase_se2', jsonb_build_object('provisioned_by', test.id('ase_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.ase_team()));
select test.ase_user('ase_sex', jsonb_build_object('provisioned_by', test.id('ase_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.ase_team('ase2')));
select test.ase_user('ase_tc', jsonb_build_object('provisioned_by', test.id('ase_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.ase_team()));
select test.ase_user('ase_ba1', jsonb_build_object('provisioned_by', test.id('ase_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.ase_team()));
select test.ase_user('ase_ba2', jsonb_build_object('provisioned_by', test.id('ase_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.ase_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'ase%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('ase_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('ase_ba1'), test.id('ase_ba2'));
update profiles set sales_sub_role = null where id in (test.id('ase_se'), test.id('ase_se2'), test.id('ase_sex'));

set session_replication_role = replica;
delete from demo_allocations where lead_id in (select id from customers where name like 'ASE %');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'ASE %');
delete from meetings where host_id in (select id from test.users where name like 'ase_%');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'ASE %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'ASE %');
delete from ba_contacts where lead_id in (select id from customers where name like 'ASE %');
delete from customers where name like 'ASE %';
delete from notifications where recipient_id in (select id from test.users where name like 'ase%');
set session_replication_role = origin;

select code as ase_svc from crm_services where is_active order by sort_order limit 1 \gset
insert into ba_product_skills (ba_id, service_code, active) values (test.id('ase_ba1'), :'ase_svc', true), (test.id('ase_ba2'), :'ase_svc', true)
  on conflict (ba_id, service_code) do update set active = true;
insert into staff_locale (profile_id, languages, timezone) values
  (test.id('ase_ba1'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'), (test.id('ase_ba2'), '[{"code":"hi","level":"FLUENT"}]', 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) select id, 6, 0 from test.users where name like 'ase_ba%'
  on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;
update demo_settings set min_notice_minutes = 30, slot_grid_minutes = 15, search_horizon_days = 14 where id;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'ase_svc', 45, 15)
  on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;

insert into customers (name, company, phone, department_id, team_id, owner_id, created_by, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('ASE Royal', 'Royal Salon', '+919844400001', test.dept('ase'), test.ase_team(), test.id('ase_se'), test.id('ase_se'), 'LEAD', 'NEW', 'HOT', 'Referral'),
  ('ASE Second', 'Second Shop', '+919844400002', test.dept('ase'), test.ase_team(), test.id('ase_se'), test.id('ase_se'), 'LEAD', 'NEW', 'WARM', 'Walk-in'),
  ('ASE Wrong Dept', 'Wrong Dept Co', '+919844400003', test.dept('ase2'), test.ase_team('ase2'), test.id('ase_se'), test.id('ase_se'), 'LEAD', 'NEW', 'HOT', 'Referral'),
  ('ASE Lonely', 'No BA Co', '+919844400004', test.dept('ase2'), test.ase_team('ase2'), test.id('ase_sex'), test.id('ase_sex'), 'LEAD', 'NEW', 'HOT', 'Referral'),
  ('ASE Dental', 'ABC Dental Clinic', '+919844400005', test.dept('ase'), test.ase_team(), test.id('ase_tc'), test.id('ase_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
-- a lead follows its owner's department (a trigger): an older record in another department is made with the triggers off
set session_replication_role = replica;
update customers set department_id = test.dept('ase2'), team_id = test.ase_team('ase2') where name = 'ASE Wrong Dept';
set session_replication_role = origin;
create or replace function test.ase_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
create or replace function test.ase_day(p_n integer default 0) returns date language sql stable as $$
  select d::date from generate_series(current_date + 2, current_date + 16, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset p_n limit 1 $$;
create or replace function test.ase_at(p_hhmm text, p_n integer default 0) returns timestamptz language sql stable as $$
  select (test.ase_day(p_n)::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   who may send a lead to Appointo'
select test.login('ase_tc');
select test.must_fail(format('select se_lead_send_to_appointo(%L::uuid)', test.ase_lead('ASE Royal')), 'a Telecaller cannot use the Sales Executive''s trigger', 'Only Sales Executives');
select test.login('ase_ba1');
select test.must_fail(format('select se_lead_send_to_appointo(%L::uuid)', test.ase_lead('ASE Royal')), 'a Business Associate cannot either', 'Only Sales Executives');
select test.login('ase_se2');
select test.must_fail(format('select se_lead_send_to_appointo(%L::uuid)', test.ase_lead('ASE Royal')), 'another Sales Executive''s lead is not found', 'NOT_FOUND');
select test.check((se_appointo_status(array[test.ase_lead('ASE Royal')]) -> 'items') = '[]'::jsonb, 'nor is its Appointo state shown to them');
select test.login('ase_se');
select test.must_fail(format('select se_lead_send_to_appointo(%L::uuid)', test.ase_lead('ASE Wrong Dept')), 'a lead of another department is refused (same-department rule)', 'another department');
select test.login('ase_sex');
select test.must_fail(format('select se_lead_send_to_appointo(%L::uuid)', test.ase_lead('ASE Lonely')), 'a department with no Business Associate says so', 'no Business Associate');
reset role;
select test.check(not exists (select 1 from ba_contacts where lead_id in (test.ase_lead('ASE Wrong Dept'), test.ase_lead('ASE Lonely'))), 'and nothing was handed over');
select test.check(not has_function_privilege('anon', 'public.se_lead_send_to_appointo(uuid, text)', 'execute'), 'anon cannot send');

\echo '   Send to Appointo: Demo Ready, with a Business Associate of the department; owner and source kept'
select test.login('ase_se');
select test.check((se_appointo_status(array[test.ase_lead('ASE Royal')]) -> 'items' -> 0 ->> 'canSend')::boolean, 'before: the lead can be sent');
select se_lead_send_to_appointo(test.ase_lead('ASE Royal'), 'Wants online booking') as ase_sent \gset
select test.check((:'ase_sent'::jsonb ->> 'appointoStatus') = 'DEMO_READY' and not (:'ase_sent'::jsonb ->> 'alreadySent')::boolean, 'the answer says Demo Ready');
reset role;
select test.check((select c.demo_status from ba_contacts c where c.lead_id = test.ase_lead('ASE Royal')) = 'DEMO_REQUIRED', 'the hand-over is Demo Required (Demo Ready)');
select test.check((select c.assigned_to from ba_contacts c where c.lead_id = test.ase_lead('ASE Royal')) in (test.id('ase_ba1'), test.id('ase_ba2')), 'given to a Business Associate of the same department');
select test.check((select owner_id from customers where id = test.ase_lead('ASE Royal')) = test.id('ase_se'), 'the lead keeps its owner');
select test.check((select lead_source from customers where id = test.ase_lead('ASE Royal')) = 'Referral', 'and its original source');
select test.check((select c.demo_requested_by = test.id('ase_se') and c.demo_request_source = 'SALES_EXECUTIVE' and c.demo_requested_at is not null
                     from ba_contacts c where c.lead_id = test.ase_lead('ASE Royal')), 'who asked, from which side and when is recorded');
select test.check((select count(*) from notifications n join ba_contacts c on c.assigned_to = n.recipient_id where c.lead_id = test.ase_lead('ASE Royal')
                     and n.type = 'BA_DEMO_REQUIRED' and n.body like '%Royal Salon from ASE ase_se — Sales Executive%' and n.entity_type = 'ba_contact' and n.entity_id = c.id) = 1,
  'the Business Associate is told who asked and from which side, linked to the lead');

\echo '   pressing again changes nothing'
select test.login('ase_se');
select test.check((se_lead_send_to_appointo(test.ase_lead('ASE Royal')) ->> 'alreadySent')::boolean, 'a second press answers "already sent"');
select test.check(not (se_appointo_status(array[test.ase_lead('ASE Royal')]) -> 'items' -> 0 ->> 'canSend')::boolean, 'and the lead cannot be sent again (View in Appointo)');
reset role;
select test.check((select count(*) from ba_contacts where lead_id = test.ase_lead('ASE Royal')) = 1, 'one hand-over');
select test.check((select count(*) from notifications n join ba_contacts c on c.assigned_to = n.recipient_id where c.lead_id = test.ase_lead('ASE Royal') and n.type = 'BA_DEMO_REQUIRED') = 1, 'one notice');

\echo '   the Sales Executive''s Appointo lists it under Demo Ready'
select test.login('ase_se');
select se_appointo_list('DEMO_READY', null, 1, 20) as ase_ready \gset
select test.check((:'ase_ready'::jsonb ->> 'total')::int = 1 and (:'ase_ready'::jsonb -> 'items' -> 0 ->> 'leadId') = test.ase_lead('ASE Royal')::text, 'Demo Ready lists the lead');
select test.check((:'ase_ready'::jsonb -> 'items' -> 0 ->> 'canSchedule')::boolean, 'which the owner can schedule');
select test.check((se_appointo_list('DEMO_SCHEDULED', null, 1, 20) ->> 'total')::int = 0, 'nothing is scheduled yet');
select test.must_fail('select se_appointo_list(''DEMO_MAYBE'')', 'an unknown status is refused', 'Unknown Appointo status');
select test.login('ase_tc');
select test.must_fail('select se_appointo_list()', 'a Telecaller cannot open the Sales Executive''s Appointo', 'FORBIDDEN');
select test.check(not (se_appointo_status(array[test.ase_lead('ASE Royal')]) ->> 'enabled')::boolean, 'and gets no trigger in My Leads');

\echo '   the Telecaller workflow is unchanged, and its source is told apart'
select test.login('ase_tc');
select telecaller_lead_demo_required(test.ase_lead('ASE Dental'), true, 'Crocodial call') as ase_tc_req \gset
reset role;
select test.check((select c.demo_request_source = 'TELECALLER' and c.demo_requested_by = test.id('ase_tc') from ba_contacts c where c.lead_id = test.ase_lead('ASE Dental')),
  'a Telecaller''s demo request records the Telecaller');
select test.login('ase_tc');
select test.check((select bool_and(e ->> 'leadId' <> test.ase_lead('ASE Royal')::text) from jsonb_array_elements(telecaller_appointo_list() -> 'items') e),
  'the Telecaller''s Appointo does not show the Sales Executive''s lead');
select test.check((select bool_or(e ->> 'leadId' = test.ase_lead('ASE Dental')::text) from jsonb_array_elements(telecaller_appointo_list() -> 'items') e),
  'and still shows their own');

\echo '   the Business Associate: source column and filter, separate from the Appointo status'
-- both leads with ba1, so one Business Associate sees both sources
reset role;
update ba_contacts set assigned_to = test.id('ase_ba1') where lead_id in (test.ase_lead('ASE Royal'), test.ase_lead('ASE Dental'));
select test.check((select demo_requested_by from ba_contacts where lead_id = test.ase_lead('ASE Royal')) = test.id('ase_se'), 'a reassignment keeps who asked for the demo');
select test.login('ase_ba1');
select ba_assigned_leads(null, null, null, true, 1, 50) as ase_all \gset
select (select e from jsonb_array_elements(:'ase_all'::jsonb -> 'items') e where e ->> 'leadId' = test.ase_lead('ASE Royal')::text) as ase_row \gset
select test.check((:'ase_row'::jsonb -> 'request' ->> 'source') = 'SALES_EXECUTIVE' and (:'ase_row'::jsonb -> 'request' ->> 'sourceLabel') = 'Sales Executive', 'the request source is Sales Executive');
select test.check((:'ase_row'::jsonb -> 'request' -> 'requestedBy' ->> 'name') = 'ASE ase_se', 'requested by the Sales Executive');
select test.check((:'ase_row'::jsonb -> 'request' ->> 'designation') = 'Sales Executive', 'with their designation');
select test.check((:'ase_row'::jsonb -> 'request' -> 'department' ->> 'name') = 'ASE Sales', 'and department');
select test.check((:'ase_row'::jsonb -> 'request' -> 'leadGeneration' ->> 'channel') = 'Sales Pipeline' and (:'ase_row'::jsonb -> 'request' -> 'leadGeneration' ->> 'recorded') = 'Referral',
  'the lead generation source is the Sales Pipeline with its recorded source (not the request source)');
select test.check((:'ase_row'::jsonb -> 'request' -> 'leadCreator' ->> 'name') = 'ASE ase_se', 'the original lead creator');
select test.check((:'ase_row'::jsonb ->> 'appointoStatus') = 'DEMO_READY', 'Appointo status Demo Ready');
select (select e from jsonb_array_elements(:'ase_all'::jsonb -> 'items') e where e ->> 'leadId' = test.ase_lead('ASE Dental')::text) as ase_tcrow \gset
select test.check((:'ase_tcrow'::jsonb -> 'request' ->> 'source') = 'TELECALLER' and (:'ase_tcrow'::jsonb -> 'request' -> 'leadGeneration' ->> 'channel') = 'Crocodial',
  'the Telecaller''s request: source Telecaller, generated by Crocodial');
select test.check((select bool_and(e -> 'request' ->> 'source' = 'SALES_EXECUTIVE') and count(*) >= 1 from jsonb_array_elements(ba_assigned_leads_by_source(null, null, null, true, 1, 50, 'SALES_EXECUTIVE') -> 'items') e),
  'the Sales Executive filter lists only Sales Executive requests');
select test.check((select bool_and(e -> 'request' ->> 'source' = 'TELECALLER') and count(*) >= 1 from jsonb_array_elements(ba_assigned_leads_by_source(null, null, null, true, 1, 50, 'TELECALLER') -> 'items') e),
  'the Telecaller filter lists only Telecaller requests');
select test.check((ba_assigned_leads_by_source(null, null, null, true, 1, 50, 'SALES_EXECUTIVE', 'DEMO_SCHEDULED') ->> 'total')::int = 0, 'the two filters combine (no Sales Executive demo scheduled yet)');
select test.check((ba_assigned_leads_by_source(null, null, null, true, 1, 50, null, null) -> 'sourceCounts' ->> 'SALES_EXECUTIVE')::int = 1, 'the source counts');
select test.must_fail('select ba_assigned_leads_by_source(null, null, null, true, 1, 50, ''ROBOT'')', 'an unknown source is refused', 'Unknown demo request source');
select test.login('ase_ba2');
select test.check((ba_assigned_leads(null, null, null, true, 1, 50) ->> 'total')::int = 0, 'another Business Associate sees none of them');

\echo '   the Sales Executive schedules the demo: same engine, hybrid allocation, no double booking'
select test.login('ase_se');
select demo_book(test.ase_lead('ASE Royal'), :'ase_svc', 'hi', 'Asia/Kolkata', test.ase_at('11:00'), 'key-ase-royal-001', '{}'::jsonb, 'Customer requirements: online booking') as ase_booked \gset
reset role;
select test.check((select d.assigned_to from ba_demos d where d.idempotency_key = 'key-ase-royal-001') in (test.id('ase_ba1'), test.id('ase_ba2')), 'an eligible Business Associate of the department presents');
select test.check((select a.booked_from from demo_allocations a join ba_demos d on d.id = a.demo_id where d.idempotency_key = 'key-ase-royal-001') = 'SALES_EXECUTIVE', 'the allocation records a Sales Executive booking');
select test.check((select count(*) from notifications n join ba_demos d on d.assigned_to = n.recipient_id and n.entity_id = d.id where d.idempotency_key = 'key-ase-royal-001'
                     and n.type = 'BA_DEMO_BOOKED' and n.body like 'New demo scheduled for Royal Salon by ASE ase_se — Sales Executive%Appointo.') = 1,
  'the presenter is told who scheduled it and from which side');
select test.check((select private.appointo_status(c) from ba_contacts c where c.lead_id = test.ase_lead('ASE Royal')) = 'DEMO_SCHEDULED', 'the lead is Demo Scheduled');
select test.login('ase_se');
select test.check((demo_book(test.ase_lead('ASE Royal'), :'ase_svc', 'hi', 'Asia/Kolkata', test.ase_at('11:00'), 'key-ase-royal-001', '{}'::jsonb) ->> 'repeated')::boolean,
  'a retried booking (same key) answers the same demo');
select test.must_fail(format('select demo_book(%L::uuid, %L, ''hi'', ''Asia/Kolkata'', test.ase_at(''15:00''), ''key-ase-royal-002'')', test.ase_lead('ASE Royal'), :'ase_svc'),
  'a second booking with a new key is refused', 'already has a demo coming up');
select test.check((se_appointo_list('DEMO_SCHEDULED', null, 1, 20) -> 'items' -> 0 -> 'request' -> 'bookedBy' ->> 'name') = 'ASE ase_se', 'the Sales Executive sees it scheduled, booked by them');
reset role;
select test.check((select count(*) from ba_demos d join ba_contacts c on c.id = d.contact_id where c.lead_id = test.ase_lead('ASE Royal')) = 1, 'one demo');
select test.check((select count(*) from notifications where recipient_id = test.id('ase_se') and type = 'DEMO_SCHEDULED') = 0, 'the booker is not told about their own booking');

\echo '   double booking of a Business Associate: a taken time is never given twice'
-- the second lead, sent and booked at the same time: whoever presents Royal Salon is not given it
select test.login('ase_se');
select se_lead_send_to_appointo(test.ase_lead('ASE Second')) as ase_sent2 \gset
select demo_book(test.ase_lead('ASE Second'), :'ase_svc', 'hi', 'Asia/Kolkata', test.ase_at('11:00'), 'key-ase-second-01') as ase_booked2 \gset
reset role;
select test.check((select d2.assigned_to <> d1.assigned_to from ba_demos d1, ba_demos d2 where d1.idempotency_key = 'key-ase-royal-001' and d2.idempotency_key = 'key-ase-second-01'),
  'the same time goes to the other free Business Associate');
select test.login('ase_se');
reset role;
-- both Business Associates are now busy at 11:00: a third lead at that time gets no slot
insert into customers (name, company, phone, department_id, team_id, owner_id, created_by, lifecycle_stage, lead_status, lead_temperature, lead_source)
values ('ASE Third', 'Third Shop', '+919844400006', test.dept('ase'), test.ase_team(), test.id('ase_se'), test.id('ase_se'), 'LEAD', 'NEW', 'COLD', 'Referral');
select test.login('ase_se');
select se_lead_send_to_appointo(test.ase_lead('ASE Third')) as ase_sent3 \gset
select test.must_fail(format('select demo_book(%L::uuid, %L, ''hi'', ''Asia/Kolkata'', test.ase_at(''11:00''), ''key-ase-third-001'')', test.ase_lead('ASE Third'), :'ase_svc'),
  'when no eligible Business Associate is free the booking is refused', 'taken');
select test.check(jsonb_array_length(demo_slots(test.ase_lead('ASE Third'), :'ase_svc', 'hi', 'Asia/Kolkata', test.ase_day(), test.ase_day()) -> 'slots') > 0, 'and other free times are offered');

\echo '   the Business Associate''s demo dashboard: request source, filter'
select (select d.assigned_to from ba_demos d where d.idempotency_key = 'key-ase-royal-001') as ase_presenter \gset
reset role;
select name as ase_presenter_name from test.users where id = :'ase_presenter' \gset
select test.login(:'ase_presenter_name');
select (select e from jsonb_array_elements(ba_demo_board('ALL', null, 1, 50) -> 'items') e where e ->> 'leadId' = test.ase_lead('ASE Royal')::text) as ase_brow \gset
select test.check((:'ase_brow'::jsonb -> 'request' ->> 'source') = 'SALES_EXECUTIVE' and (:'ase_brow'::jsonb -> 'request' -> 'bookedBy' ->> 'name') = 'ASE ase_se'
                  and (:'ase_brow'::jsonb -> 'request' ->> 'scheduledAt') is not null and (:'ase_brow'::jsonb -> 'request' ->> 'requestedAt') is not null,
  'the board shows the request source, who booked it, and both dates');
select test.check((select bool_and(e -> 'request' ->> 'source' = 'SALES_EXECUTIVE') from jsonb_array_elements(ba_demo_board_by_source('ALL', null, 1, 50, 'SALES_EXECUTIVE') -> 'items') e), 'the board''s source filter');
select test.check((ba_demo_board_by_source('ALL', null, 1, 50, 'TELECALLER') ->> 'total')::int = 0, 'no Telecaller demo with this presenter');
select test.must_fail('select ba_demo_board_by_source(''ALL'', null, 1, 50, ''ROBOT'')', 'an unknown board source is refused', 'Unknown demo request source');

\echo '   the Business Associate reschedules and completes: the Sales Executive is told and sees it'
reset role;
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour', status = 'RESCHEDULED', reschedule_count = reschedule_count + 1, updated_at = now()
 where idempotency_key = 'key-ase-royal-001';
select test.check((select count(*) from notifications where recipient_id = test.id('ase_se') and type = 'DEMO_UPDATED' and entity_type = 'se_lead' and entity_id = test.ase_lead('ASE Royal')) = 1,
  'a reschedule tells the Sales Executive, opening their Appointo on the lead');
update ba_demos set starts_at = now() - interval '2 hours', ends_at = now() - interval '75 minutes', updated_at = now() where idempotency_key = 'key-ase-royal-001';
update ba_demos set status = 'COMPLETED', updated_at = now() + interval '1 second' where idempotency_key = 'key-ase-royal-001';
select test.check((select count(*) from notifications where recipient_id = test.id('ase_se') and type = 'DEMO_COMPLETED' and entity_type = 'se_lead') = 1, 'completion tells the Sales Executive');
select test.check((select private.appointo_status(c) from ba_contacts c where c.lead_id = test.ase_lead('ASE Royal')) = 'DEMO_DONE', 'the lead is Demo Done');
select test.login('ase_se');
select test.check((se_appointo_list('DEMO_DONE', null, 1, 20) ->> 'total')::int = 1, 'the Sales Executive''s Appointo shows it under Demo Done');
select test.check((se_appointo_status(array[test.ase_lead('ASE Royal')]) -> 'items' -> 0 ->> 'appointoStatus') = 'DEMO_DONE', 'and so does My Leads');
select test.check((se_lead_send_to_appointo(test.ase_lead('ASE Royal')) ->> 'alreadySent')::boolean, 'a done demo is not sent again by a stray click');

\echo '   a demo booked by the Business Associate for the Sales Executive''s request tells the Sales Executive'
reset role;
update ba_contacts set assigned_to = test.id('ase_ba1') where lead_id = test.ase_lead('ASE Third');
select test.login('ase_ba1');
select demo_book(test.ase_lead('ASE Third'), :'ase_svc', 'hi', 'Asia/Kolkata', test.ase_at('15:00', 1), 'key-ase-third-ba1') as ase_ba_booked \gset
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('ase_se') and type = 'DEMO_SCHEDULED' and entity_type = 'se_lead' and entity_id = test.ase_lead('ASE Third')) = 1,
  'the Sales Executive who asked hears the demo was scheduled');
select test.check((select c.demo_requested_by from ba_contacts c where c.lead_id = test.ase_lead('ASE Third')) = test.id('ase_se'), 'and stays the requester');

select test.check((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('ba_assigned_leads', 'ba_demo_board')) = 2,
  'one ba_assigned_leads and one ba_demo_board (no ambiguous second version)');
select test.check(not has_function_privilege('authenticated', 'private.ba_assigned_leads_core(text, text, text, boolean, integer, integer, text, text)', 'execute'), 'the cores are not callable');
\echo '--- Appointo Sales Executive: all checks passed'
