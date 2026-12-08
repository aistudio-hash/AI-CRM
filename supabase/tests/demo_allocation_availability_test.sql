-- =============================================================================
-- One demo pipeline for the Telecaller, the Sales Executive and the Business Associate (migration 20270419000100,
-- docs/DEMO_ALLOCATION_AND_AVAILABILITY.md): department-only candidates, the ranking and its recorded reason, My Availability (blocks,
-- breaks, date-specific hours, weekly hours) read by the matcher, booked slots protected, no double booking, the Sales Executive's booking
-- of a field lead, the BA's demo board and Crocodial history, duplicate leads by phone, the live touch and the Sales Executive's
-- notifications. Every refusal for somebody outside the scope. Uses its own departments (dal, dal2). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Demo allocation and Business Associate availability'
reset role;
\i supabase/migrations/20270419000100_demo_allocation_and_ba_availability.sql
\i supabase/migrations/20270419000100_demo_allocation_and_ba_availability.sql
-- Appointo V1 (20270422000100) replaced demo_book by a 9-argument version (p_interpreter_confirmed). This suite tests the definitions it
-- loads above, so that newer overload is set aside (a call would be ambiguous); appointo_hybrid_allocation_test.sql loads it again.
drop function if exists public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean);
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dal', 'DAL Demos'), ('dal2', 'DAL Other') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug in ('dal', 'dal2') and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dal_team(p_slug text default 'dal') returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) and t.name = 'Sales' $$;
create or replace function test.dal_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DAL ' || p_name), p_meta);
  end if;
end $$;
select test.dal_user('dal_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dal'), 'provisioned_head_division', 'SALES'));
select test.dal_user('dal_dh2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dal2'), 'provisioned_head_division', 'SALES'));
select test.dal_user('dal_tl', jsonb_build_object('provisioned_by', test.id('dal_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dal_team()));
select test.dal_user('dal_tl2', jsonb_build_object('provisioned_by', test.id('dal_dh2'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dal_team('dal2')));
select test.dal_user('dal_tc', jsonb_build_object('provisioned_by', test.id('dal_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dal_team()));
select test.dal_user('dal_se', jsonb_build_object('provisioned_by', test.id('dal_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dal_team()));
select test.dal_user('dal_se2', jsonb_build_object('provisioned_by', test.id('dal_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dal_team()));
select test.dal_user('dal_ba1', jsonb_build_object('provisioned_by', test.id('dal_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dal_team()));
select test.dal_user('dal_ba2', jsonb_build_object('provisioned_by', test.id('dal_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dal_team()));
select test.dal_user('dal_bax', jsonb_build_object('provisioned_by', test.id('dal_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dal_team('dal2')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dal%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dal_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dal_ba1'), test.id('dal_ba2'), test.id('dal_bax'));

-- a clean slate (earlier runs)
set session_replication_role = replica;
delete from demo_allocations where ba_id in (select id from test.users where name like 'dal_ba%');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d where d.assigned_to in (select id from test.users where name like 'dal_ba%'));
delete from meetings where host_id in (select id from test.users where name like 'dal_ba%');
delete from ba_demos where assigned_to in (select id from test.users where name like 'dal_ba%');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DAL %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DAL %');
delete from field_visit_lead_routes where lead_id in (select id from customers where name like 'DAL %');
delete from customers where name like 'DAL %';
delete from ba_availability_blocks where ba_id in (select id from test.users where name like 'dal_ba%');
delete from meeting_availability where host_id in (select id from test.users where name like 'dal_ba%');
delete from leave_requests where employee_id in (select id from test.users where name like 'dal_ba%');
delete from notifications where recipient_id in (select id from test.users where name like 'dal%');
set session_replication_role = origin;

select code as dal_svc from crm_services where is_active order by sort_order limit 1 \gset
-- only these three BAs demo the product (other suites' BAs keep their skills; they are in other departments)
insert into ba_product_skills (ba_id, service_code, active) values (test.id('dal_ba1'), :'dal_svc', true), (test.id('dal_ba2'), :'dal_svc', true), (test.id('dal_bax'), :'dal_svc', true)
  on conflict (ba_id, service_code) do update set active = true;
insert into staff_locale (profile_id, languages, timezone) values
  (test.id('dal_ba1'), '[{"code":"hi","level":"WORKING"},{"code":"en","level":"FLUENT"}]', 'Asia/Kolkata'),
  (test.id('dal_ba2'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'),
  (test.id('dal_bax'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) values (test.id('dal_ba1'), 6, 0), (test.id('dal_ba2'), 6, 0), (test.id('dal_bax'), 6, 0)
  on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;
update demo_settings set min_notice_minutes = 30, slot_grid_minutes = 15, search_horizon_days = 14 where id;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'dal_svc', 45, 15)
  on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;

insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, business_category, lead_source) values
  ('DAL Lead One', 'Sharma Hardware', '+919811100001', test.dept('dal'), test.dal_team(), test.id('dal_tc'), 'LEAD', 'NEW', 'WARM', 'Hardware', 'Crocodial'),
  ('DAL Lead Two', 'Verma Sweets', '+919811100002', test.dept('dal'), test.dal_team(), test.id('dal_tc'), 'LEAD', 'NEW', 'COLD', 'Sweets', 'Crocodial'),
  ('DAL Lead Three', 'Iyer Stores', '+919811100003', test.dept('dal'), test.dal_team(), test.id('dal_tc'), 'LEAD', 'NEW', 'HOT', 'Grocery', 'Crocodial');
-- a Sales Executive's field lead, waiting for the Department Head, as field_lead_quick_create leaves it (the creator owns it meanwhile)
select test.login('dal_se');
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, business_category, lead_source)
values ('DAL Field Lead', 'Kulkarni Opticals', '+919811100009', test.dept('dal'), test.dal_team(), null, 'LEAD', 'NEW', 'WARM', 'Optician', 'Field visit');
select set_config('request.jwt.claims', '', false);
insert into field_visit_lead_routes (lead_id, department_id, created_by, status)
  select id, test.dept('dal'), test.id('dal_se'), 'PENDING' from customers where name = 'DAL Field Lead' on conflict (lead_id) do nothing;
create or replace function test.dal_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
-- a working day 2 to 9 days ahead (Mon-Sat, no holiday), and the next one
create or replace function test.dal_day(p_n integer default 0) returns date language sql stable as $$
  select d::date from generate_series(current_date + 2, current_date + 12, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset p_n limit 1 $$;
create or replace function test.dal_at(p_hhmm text, p_n integer default 0) returns timestamptz language sql stable as $$
  select (test.dal_day(p_n)::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' $$;
create temp table dal (k text primary key, v text);
grant all on dal to authenticated;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   department-only candidates, ranked by language level, the reason recorded'
select test.login('dal_tc');
select test.check((select jsonb_agg(x order by x) from jsonb_array_elements_text(demo_candidate_ids(test.dal_lead('DAL Lead One'), :'dal_svc', 'hi')) x)
                  = jsonb_build_array(least(test.id('dal_ba1')::text, test.id('dal_ba2')::text), greatest(test.id('dal_ba1')::text, test.id('dal_ba2')::text)),
  'only the Business Associates of the lead''s department are candidates (not the Hindi speaker of another department)');
insert into dal select 'b1', demo_book(test.dal_lead('DAL Lead One'), :'dal_svc', 'hi', 'Asia/Kolkata', test.dal_at('11:00'), 'key-dal-one-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from dal where k = 'b1') = test.id('dal_ba2')::text,
  'both are free: the native Hindi speaker is chosen over the working-level one');
select test.check((demo_allocation_get((select (v::jsonb ->> 'id')::uuid from dal where k = 'b1')) ->> 'reason') ~ 'native' and
                  (demo_allocation_get((select (v::jsonb ->> 'id')::uuid from dal where k = 'b1')) ->> 'reason') ~ 'same department',
  'the Telecaller sees why that Business Associate was chosen');
select test.check(demo_allocation_get((select (v::jsonb ->> 'id')::uuid from dal where k = 'b1')) -> 'candidates' = 'null'::jsonb,
  'the Telecaller does not see the other candidates');
select test.check((demo_book(test.dal_lead('DAL Lead One'), :'dal_svc', 'hi', 'Asia/Kolkata', test.dal_at('11:00'), 'key-dal-one-0001') ->> 'repeated')::boolean,
  'a double submit with the same key books once');
select test.must_fail(format('select demo_book(test.dal_lead(''DAL Lead One''), %L, ''hi'', ''Asia/Kolkata'', test.dal_at(''15:00''), ''key-dal-one-0002'')', :'dal_svc'),
  'a second demo for a lead that already has one coming up is refused', 'already has a demo coming up');
select test.login('dal_dh');
select test.check(jsonb_array_length(demo_allocation_get((select (v::jsonb ->> 'id')::uuid from dal where k = 'b1')) -> 'candidates') = 2,
  'the Department Head sees every candidate considered');
select test.login('dal_dh2');
select test.must_fail($$select demo_allocation_get((select (v::jsonb ->> 'id')::uuid from dal where k = 'b1'))$$, 'another department''s head does not', 'not found');
select test.login('dal_se2');
select test.must_fail($$select demo_allocation_get((select (v::jsonb ->> 'id')::uuid from dal where k = 'b1'))$$, 'nor an unrelated Sales Executive', 'not found');

\echo '   no double booking: the next lead at the same time goes to the other BA, the third is refused'
select test.login('dal_tc');
insert into dal select 'b2', demo_book(test.dal_lead('DAL Lead Two'), :'dal_svc', 'hi', 'Asia/Kolkata', test.dal_at('11:00'), 'key-dal-two-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from dal where k = 'b2') = test.id('dal_ba1')::text, 'the busy BA is excluded: the other one gets it');
select test.must_fail(format('select demo_book(test.dal_lead(''DAL Lead Three''), %L, ''hi'', ''Asia/Kolkata'', test.dal_at(''11:00''), ''key-dal-three-001'')', :'dal_svc'),
  'nobody of the department is free: refused, never booked on a busy BA', 'just taken');
select test.check(not exists (select 1 from jsonb_array_elements(demo_slots(test.dal_lead('DAL Lead Three'), :'dal_svc', 'hi', 'Asia/Kolkata', test.dal_day(), test.dal_day(), '{}'::jsonb, 30) -> 'slots') s
                               where (s ->> 'start')::timestamptz = test.dal_at('11:00')), 'the full time is not offered any more');
reset role;
select test.check((select count(*) from ba_demos d where d.assigned_to in (test.id('dal_ba1'), test.id('dal_ba2')) and d.status = 'SCHEDULED'
                    and tstzrange(d.starts_at, d.ends_at) && tstzrange(test.dal_at('11:00'), test.dal_at('11:45'))) = 2, 'two demos, one per BA, none doubled');
select test.check((select count(*) from demo_allocations a where a.lead_id in (test.dal_lead('DAL Lead One'), test.dal_lead('DAL Lead Two'))) = 2, 'every booking has its allocation record');
select test.must_fail($$update demo_allocations set reason = 'x' where lead_id = test.dal_lead('DAL Lead One')$$, 'the allocation history cannot be changed', 'cannot be changed');

\echo '   My Availability: only the BA edits their own; managers read'
select test.login('dal_tc');
select test.must_fail($$select ba_availability_get(test.dal_day(), test.dal_day() + 6)$$, 'a Telecaller has no availability page', 'FORBIDDEN');
select test.must_fail($$select ba_availability_block_save(null, '{"kind":"BLOCKED","startsAt":"2030-01-01T10:00:00+05:30","endsAt":"2030-01-01T11:00:00+05:30"}'::jsonb)$$,
  'nor edits a Business Associate''s availability', 'FORBIDDEN');
select test.login('dal_dh');
select test.check((ba_availability_get(test.dal_day(), test.dal_day() + 6, test.id('dal_ba1')) ->> 'editable')::boolean = false, 'the Department Head reads a BA''s availability, read only');
select test.login('dal_dh2');
select test.must_fail($$select ba_availability_get(test.dal_day(), test.dal_day() + 6, test.id('dal_ba1'))$$, 'another department''s head does not', 'not found');
select test.login('dal_ba1');
select test.check(jsonb_array_length(ba_availability_get(test.dal_day(), test.dal_day()) -> 'demos') = 1, 'the BA sees their booked demo in the calendar');
select test.must_fail($$select ba_availability_get(test.dal_day(), test.dal_day() + 6, test.id('dal_ba2'))$$, 'but not another BA''s', 'not found');

\echo '   booked slots cannot be blocked; blocks, breaks and date hours change what the matcher offers'
select test.must_fail(format('select ba_availability_block_save(null, jsonb_build_object(''kind'', ''BLOCKED'', ''startsAt'', %L, ''endsAt'', %L))', test.dal_at('10:30'), test.dal_at('12:00')),
  'a block over a booked demo is refused', 'booked demo');
select test.must_fail(format('select ba_availability_block_save(null, jsonb_build_object(''kind'', ''BREAK'', ''recurring'', true, ''weekday'', %s, ''startTime'', ''11:00'', ''endTime'', ''11:30''))',
                             extract(dow from test.dal_day())::int), 'a weekly break over a booked demo is refused', 'booked demo');
insert into dal select 'blk', ba_availability_block_save(null, jsonb_build_object('kind', 'BLOCKED', 'startsAt', test.dal_at('14:00'), 'endsAt', test.dal_at('15:00'), 'note', 'Internal training'))::text;
insert into dal select 'brk', ba_availability_block_save(null, jsonb_build_object('kind', 'BREAK', 'recurring', true, 'weekday', extract(dow from test.dal_day())::int,
                                                         'startTime', '13:00', 'endTime', '13:45', 'note', 'Lunch'))::text;
reset role;
select test.check(not private.demo_ba_free(test.id('dal_ba1'), test.dal_at('14:15'), test.dal_at('15:00')), 'a blocked time is not free');
select test.check(not private.demo_ba_free(test.id('dal_ba1'), test.dal_at('13:15'), test.dal_at('14:00')), 'the weekly lunch break is not free');
select test.check(private.demo_ba_free(test.id('dal_ba1'), test.dal_at('16:00'), test.dal_at('17:00')), 'the rest of the day is still free');
select test.check(not private.demo_ba_free(test.id('dal_ba1'), test.dal_at('19:00', 1), test.dal_at('20:00', 1)), 'the evening is outside the default hours');
select test.login('dal_ba1');
insert into dal select 'ovr', ba_availability_block_save(null, jsonb_build_object('kind', 'AVAILABLE', 'startsAt', test.dal_at('18:00', 1), 'endsAt', test.dal_at('21:00', 1)))::text;
reset role;
select test.check(private.demo_ba_free(test.id('dal_ba1'), test.dal_at('19:00', 1), test.dal_at('20:00', 1)), 'date-specific hours open the evening of that date');
select test.check(not private.demo_ba_free(test.id('dal_ba1'), test.dal_at('11:00', 1), test.dal_at('12:00', 1)), 'and replace the weekly hours of that date');
select test.login('dal_ba1');
select test.must_fail(format('select ba_availability_block_save(null, jsonb_build_object(''kind'', ''AVAILABLE'', ''startsAt'', %L, ''endsAt'', %L))', test.dal_at('20:00', 1), test.dal_at('22:00', 1)),
  'overlapping date hours are refused', 'overlap');
select test.must_fail(format('select ba_availability_block_save(null, jsonb_build_object(''kind'', ''AVAILABLE'', ''startsAt'', %L, ''endsAt'', %L))', test.dal_at('18:00'), test.dal_at('20:00')),
  'date hours that would leave a booked demo outside are refused', 'booked demo');
select test.must_fail($$select ba_availability_weekly_save('[{"weekday":1,"start":"10:00","end":"11:00"},{"weekday":1,"start":"10:30","end":"12:00"}]'::jsonb)$$,
  'overlapping weekly periods are refused', 'overlap');
select test.must_fail(format('select ba_availability_weekly_save(jsonb_build_array(jsonb_build_object(''weekday'', %s, ''start'', ''15:00'', ''end'', ''18:00'')))', extract(dow from test.dal_day())::int),
  'weekly hours that would leave a booked demo outside are refused', 'booked demo');
select test.check(jsonb_array_length(ba_availability_weekly_save((select jsonb_agg(jsonb_build_object('weekday', w, 'start', '10:00', 'end', '19:00')) from generate_series(1, 6) w)) -> 'weekly') = 6,
  'the BA sets their weekly working hours');
reset role;
select test.check(private.demo_ba_free(test.id('dal_ba1'), test.dal_at('18:00', 2), test.dal_at('18:45', 2)), 'longer weekly hours are offered at once');
select test.login('dal_ba2');
select test.must_fail(format('select ba_availability_block_delete(%L)', (select v::jsonb ->> 'id' from dal where k = 'blk')), 'another BA cannot remove someone''s block', 'not found');
select test.login('dal_ba1');
select test.check((ba_availability_block_delete((select (v::jsonb ->> 'id')::uuid from dal where k = 'blk')) ->> 'removed')::boolean, 'the BA removes their own block');
reset role;
select test.check(private.demo_ba_free(test.id('dal_ba1'), test.dal_at('14:15'), test.dal_at('15:00')), 'the removed block is free again');
select test.check(exists (select 1 from audit_logs a where a.action = 'BA_AVAILABILITY_BLOCK_REMOVED' and a.actor_id = test.id('dal_ba1')), 'availability changes are audited');

\echo '   cancelling a demo releases its slot'
select test.login('dal_ba1');
select ba_demo_status((select (v::jsonb ->> 'id')::uuid from dal where k = 'b2'), 'CANCELLED', null, null);
reset role;
select test.check(private.demo_ba_free(test.id('dal_ba1'), test.dal_at('11:00'), test.dal_at('11:45')), 'the cancelled demo''s time is free again');
select test.login('dal_ba1');
select test.check((ba_availability_block_save(null, jsonb_build_object('kind', 'MEETING', 'startsAt', test.dal_at('11:00'), 'endsAt', test.dal_at('11:30'))) ->> 'kind') = 'MEETING',
  'and can now be blocked for a meeting');

\echo '   the Sales Executive books a demo for their field lead and follows it'
select test.login('dal_se2');
select test.must_fail(format('select demo_slots(test.dal_lead(''DAL Field Lead''), %L, ''hi'', ''Asia/Kolkata'')', :'dal_svc'), 'a Sales Executive who did not add the lead cannot book', 'not found');
select test.login('dal_se');
select test.must_fail(format('select demo_slots(test.dal_lead(''DAL Lead Three''), %L, ''hi'', ''Asia/Kolkata'')', :'dal_svc'), 'nor for a Telecaller''s lead', 'not found');
insert into dal select 'bse', demo_book(test.dal_lead('DAL Field Lead'), :'dal_svc', 'hi', 'Asia/Kolkata', test.dal_at('16:00'), 'key-dal-field-001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from dal where k = 'bse') is not null, 'the system picks the Business Associate for the Sales Executive''s demo');
select test.check((lead_demo_status(test.dal_lead('DAL Field Lead')) -> 'demo' ->> 'lifecycle') = 'SCHEDULED', 'the Sales Executive sees the demo and its status');
select test.check((select i -> 'demo' ->> 'status' from jsonb_array_elements(field_lead_my_added('ALL', 1, 50) -> 'items') i where i ->> 'leadId' = test.dal_lead('DAL Field Lead')::text) = 'SCHEDULED',
  'and in Leads I added, with the Business Associate');
reset role;
select test.check((select booked_from from demo_allocations where demo_id = (select (v::jsonb ->> 'id')::uuid from dal where k = 'bse')) = 'SALES_EXECUTIVE', 'the booking is recorded as the Sales Executive''s');
select test.login('hr_head');
select test.must_fail(format('select demo_slots(test.dal_lead(''DAL Field Lead''), %L, ''hi'', ''Asia/Kolkata'')', :'dal_svc'), 'somebody outside Sales cannot book demos', 'FORBIDDEN');

\echo '   the Business Associate''s demo board and the Crocodial history of their clients'
select test.login('dal_ba2');
select test.check((ba_demo_board('ALL') -> 'cards' ->> 'total')::int >= 1 and not exists (select 1 from jsonb_array_elements(ba_demo_board('ALL', null, 1, 50) -> 'items') i
                    where i ->> 'leadId' = test.dal_lead('DAL Lead Two')::text), 'a BA sees their own demos only');
select test.check(exists (select 1 from jsonb_array_elements(ba_demo_board('TELECALLER', null, 1, 50) -> 'items') i where i ->> 'leadId' = test.dal_lead('DAL Lead One')::text
                          and i -> 'origin' ->> 'label' = 'Telecaller – Crocodial' and i -> 'origin' -> 'by' ->> 'name' = 'DAL dal_tc'), 'a Telecaller''s lead is labelled with its source and Telecaller');
select test.check((ba_demo_board('WARM') ->> 'total')::int = (select count(*) from jsonb_array_elements(ba_demo_board('ALL', null, 1, 50) -> 'items') i where i -> 'client' ->> 'temperature' = 'WARM'),
  'the Mediocre filter and the list agree');
select test.check((ba_contact_crocodial((select id from ba_contacts where lead_id = test.dal_lead('DAL Lead One'))) ->> 'linked')::boolean = false, 'a client not linked to Crocodial says so');
select test.check((ba_assigned_calls(current_date - 7, current_date) -> 'totals' ->> 'total')::int = 0, 'the BA''s assigned-client calls read (none here)');
select test.must_fail($$select ba_contact_crocodial((select id from ba_contacts where lead_id = test.dal_lead('DAL Lead Two')))$$, 'not another BA''s client''s history', 'not found');
select test.login('dal_tc');
select test.must_fail($$select ba_demo_board('ALL')$$, 'a Telecaller has no BA demo board', 'FORBIDDEN');
select test.must_fail($$select ba_assigned_calls(current_date - 7, current_date)$$, 'nor the BA''s call history', 'FORBIDDEN');
-- the field lead, on its BA's board
reset role;
select assigned_to::text as dal_field_ba from ba_contacts where lead_id = test.dal_lead('DAL Field Lead') \gset
select test.login(case when :'dal_field_ba' = test.id('dal_ba1')::text then 'dal_ba1' else 'dal_ba2' end);
select test.check(exists (select 1 from jsonb_array_elements(ba_demo_board('FIELD_VISIT', null, 1, 50) -> 'items') i where i ->> 'leadId' = test.dal_lead('DAL Field Lead')::text
                          and i -> 'origin' ->> 'label' = 'Sales Executive – Field Visit' and i -> 'origin' -> 'by' ->> 'name' = 'DAL dal_se'), 'a field lead is labelled with the Sales Executive');

\echo '   a lead status change reaches the BA at once; filters never write'
reset role;
update ba_contacts set updated_at = now() - interval '1 hour' where lead_id = test.dal_lead('DAL Lead One');
select test.login('dal_tc');
select telecaller_lead_save(test.dal_lead('DAL Lead One'), '{"name":"DAL Lead One","company":"Sharma Hardware","phone":"+919811100001"}'::jsonb, array[:'dal_svc'], 'HOT', 'INTERESTED');
reset role;
select test.check((select updated_at > now() - interval '1 minute' from ba_contacts where lead_id = test.dal_lead('DAL Lead One')), 'the BA''s contact row is touched (their pages reload live)');
select test.check(exists (select 1 from ba_contact_events e join ba_contacts c on c.id = e.contact_id where c.lead_id = test.dal_lead('DAL Lead One') and e.note ~ 'Mediocre → Hot'),
  'the client''s timeline records Mediocre → Hot');
select test.check((select count(*) from ba_demos d join ba_contacts c on c.id = d.contact_id where c.lead_id = test.dal_lead('DAL Lead One') and d.status = 'SCHEDULED') = 1,
  'the status change neither duplicates nor cancels the demo');
update ba_contacts set updated_at = now() - interval '1 hour' where lead_id = test.dal_lead('DAL Lead One');
select test.login('dal_tc');
select telecaller_leads_list(null, 'HOT', null, null, 1, 20);
reset role;
select test.check((select updated_at < now() - interval '30 minutes' from ba_contacts where lead_id = test.dal_lead('DAL Lead One')), 'reading with a filter changes nothing');

\echo '   duplicate leads by phone'
select test.login('dal_tc');
select test.check((lead_duplicate_check('098111 00009') ->> 'duplicate')::boolean and not (lead_duplicate_check('098111 00009') ->> 'canOpen')::boolean,
  'the Telecaller is told the number is already a lead they cannot open');
select test.must_fail(format('select telecaller_lead_save(null, %L::jsonb, array[%L], ''WARM'', ''CONTACTED'')', '{"name":"DAL Dup","company":"Kulkarni Opticals","phone":"9811100009"}', :'dal_svc'),
  'a second lead for the same number is refused', 'already a lead');
select test.check((lead_duplicate_check('9811100001') ->> 'canOpen')::boolean, 'their own lead with that number can be opened instead');
select test.check(not (lead_duplicate_check('9000000000') ->> 'duplicate')::boolean, 'a new number is not a duplicate');

\echo '   the Sales Executive hears the outcome'
select test.login(case when :'dal_field_ba' = test.id('dal_ba1')::text then 'dal_ba1' else 'dal_ba2' end);
select ba_demo_status((select (v::jsonb ->> 'id')::uuid from dal where k = 'bse'), 'CANCELLED', null, null);
reset role;
select test.check(exists (select 1 from notifications n where n.recipient_id = test.id('dal_se') and n.type = 'DEMO_CANCELLED'), 'the Sales Executive who booked is told the demo was cancelled');
select test.check(not exists (select 1 from notifications n where n.recipient_id = test.id('dal_tc') and n.type = 'DEMO_CANCELLED'), 'the Telecaller is not told twice');

\echo '=== DEMO ALLOCATION AND AVAILABILITY TESTS PASSED ==='
