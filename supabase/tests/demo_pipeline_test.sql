-- =============================================================================
-- Demo pipeline, phases 1-2 (migration 20270316000100; design docs/superpowers/specs/2026-11-29-global-demo-pipeline-design.md):
-- languages / time zones of people and clients, BA products and capacity, demo lengths and settings; the system matches the Business
-- Associate (skills, language, working hours, leave, holidays, existing demos, Google busy, daily limit, least loaded) and books in the
-- client's time zone, once per key; an existing client keeps their BA; no BA speaks it -> the telecaller interprets.
-- Uses its own department (dmp). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 150. Demo pipeline: matching and booking'
reset role;
\i supabase/migrations/20270316000100_demo_pipeline_booking.sql
\i supabase/migrations/20270316000100_demo_pipeline_booking.sql
-- Appointo V1 (20270422000100) replaced demo_book by a 9-argument version (p_interpreter_confirmed). This suite tests the definitions it
-- loads above, so that newer overload is set aside (a call would be ambiguous); appointo_hybrid_allocation_test.sql loads it again.
drop function if exists public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean);
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dmp', 'DMP Demos') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'dmp' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dm_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dmp') and t.name = 'Sales' $$;
create or replace function test.dm_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DM ' || p_name), p_meta);
  end if;
end $$;
select test.dm_user('dm_ceo', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dmp'), 'provisioned_operations_head', true));
select test.dm_user('dm_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dmp'), 'provisioned_head_division', 'SALES'));
select test.dm_user('dm_tl', jsonb_build_object('provisioned_by', test.id('dm_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dm_team()));
select test.dm_user('dm_tc', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
select test.dm_user('dm_tm', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
select test.dm_user('dm_ba_hi', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
select test.dm_user('dm_ba_en', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
select test.dm_user('dm_ba_en2', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dm%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dm_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dm_ba_hi'), test.id('dm_ba_en'), test.id('dm_ba_en2'));
insert into department_operations_owner (department_id, operations_head_id) values (test.dept('dmp'), test.id('dm_ceo'))
  on conflict (department_id) do update set operations_head_id = excluded.operations_head_id;
-- a clean slate: earlier runs' demos, contacts, leads, settings of these people
set session_replication_role = replica;
delete from ba_demo_events where demo_id in (select d.id from ba_demos d where d.assigned_to in (select id from test.users where name like 'dm_ba%'));
delete from meetings where host_id in (select id from test.users where name like 'dm_ba%');
delete from ba_demos where assigned_to in (select id from test.users where name like 'dm_ba%');
delete from ba_contacts where lead_id in (select id from customers where name like 'DM %');
delete from customers where name like 'DM %';
delete from leave_requests where employee_id in (select id from test.users where name like 'dm_ba%');
delete from ba_capacity where ba_id in (select id from test.users where name like 'dm_ba%');
delete from meeting_availability where host_id in (select id from test.users where name like 'dm_ba%');
set session_replication_role = origin;
-- only these BAs demo the product (other tests' BAs have no skills)
select code as dm_svc from crm_services where is_active order by sort_order limit 1 \gset
delete from ba_product_skills where service_code = :'dm_svc';
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status)
values ('DM Hindi Lead', 'Gupta Sweets', 'gupta@example.com', '+919800000101', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW'),
       ('DM Tamil Lead', 'Murugan Silks', null, '+919800000102', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW'),
       ('DM US Lead', 'Brooklyn Bagels', 'bagels@example.com', '+12125550100', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW'),
       ('DM Other Lead', 'Not Mine', null, '+919800000104', test.dept('dmp'), test.dm_team(), test.id('dm_tm'), 'LEAD', 'NEW');
create or replace function test.dm_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
-- the test day: a working day (Mon-Sat, not a holiday) 2 to 9 days ahead, and a time on it in India
create or replace function test.dm_day() returns date language sql stable as $$
  select d::date from generate_series(current_date + 2, current_date + 9, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d limit 1 $$;
create or replace function test.dm_at(p_hhmm text) returns timestamptz language sql stable as $$
  select (test.dm_day()::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' $$;
create temp table dm (k text primary key, v text);
grant all on dm to authenticated;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   languages, time zones, products, capacity, demo lengths, settings'
select test.login('dm_ba_hi');
select test.check((staff_locale_set(null, '{"languages":[{"code":"hi","level":"NATIVE"},{"code":"en","level":"WORKING"}],"country":"in","timezone":"Asia/Kolkata"}'::jsonb) ->> 'country') = 'IN',
  'a person sets their own languages, country and time zone');
select test.must_fail($$select staff_locale_set(null, '{"languages":[{"code":"hi","level":"SOME"}]}'::jsonb)$$, 'a language needs a known level', 'native, fluent or working');
select test.must_fail($$select staff_locale_set(null, '{"timezone":"Mars/Olympus"}'::jsonb)$$, 'an unknown time zone is refused', 'time zone');
select test.must_fail($$select staff_locale_set(test.id('dm_ba_en'), '{"languages":[]}'::jsonb)$$, 'nor someone else''s languages', 'FORBIDDEN');
select test.login('dm_dh');
select staff_locale_set(test.id('dm_ba_en'), '{"languages":[{"code":"en","level":"FLUENT"}],"timezone":"Asia/Kolkata"}'::jsonb);
select staff_locale_set(test.id('dm_ba_en2'), '{"languages":[{"code":"en","level":"NATIVE"}],"timezone":"Asia/Kolkata"}'::jsonb);
select test.check(staff_locale_get(test.id('dm_ba_en2')) -> 'languages' -> 0 ->> 'code' = 'en', 'the Department Head sets them for the department''s people');
select test.check((ba_demo_profile_set(test.id('dm_ba_hi'), array[:'dm_svc'], 1, 0) -> 'skills') ? :'dm_svc', 'the Department Head sets what a BA demos and their daily limit');
select ba_demo_profile_set(test.id('dm_ba_en'), array[:'dm_svc']);
select ba_demo_profile_set(test.id('dm_ba_en2'), array[:'dm_svc']);
select test.must_fail($$select ba_demo_profile_set(test.id('dm_tc'), array[]::text[])$$, 'only a Business Associate gets products', 'not a Business Associate');
select test.must_fail($$select ba_demo_profile_set(test.id('dm_ba_hi'), array['NOT_A_PRODUCT'])$$, 'an unknown product is refused', 'Unknown product');
select test.check((ba_demo_profiles(0, 10) ->> 'total')::int = 3, 'the Department Head lists the department''s Business Associates');
select test.must_fail(format('select demo_product_setting_save(%L, 30, 15)', :'dm_svc'), 'a Department Head does not set demo lengths', 'FORBIDDEN');
select test.login('dm_tc');
select test.must_fail(format('select ba_demo_profile_set(test.id(''dm_ba_en''), array[%L])', :'dm_svc'), 'a Telecaller cannot set a BA''s products', 'FORBIDDEN');
select test.login('dm_ceo');
select test.check(exists (select 1 from jsonb_array_elements(demo_product_setting_save(:'dm_svc', 45, 15) -> 'products') p where p ->> 'serviceCode' = :'dm_svc' and (p ->> 'durationMinutes')::int = 45),
  'the CEO sets how long the product''s demo takes');
select test.must_fail($$select demo_settings_save('{"headlineMetric":"DEMOS_BOOKED"}'::jsonb)$$, 'only the MD chooses the headline metric', 'Only the MD');
select test.check((demo_settings_save('{"minNoticeMinutes":30,"slotGridMinutes":15,"searchHorizonDays":14}'::jsonb) ->> 'minNoticeMinutes')::int = 30, 'the CEO sets the booking rules');
select test.login('sa');
select test.check((demo_settings_save('{"headlineMetric":"DEMOS_COMPLETED"}'::jsonb) ->> 'headlineMetric') = 'DEMOS_COMPLETED', 'the MD sets the headline metric (default: completed demos)');
select test.must_fail($$select demo_settings_save('{"slotGridMinutes":7}'::jsonb)$$, 'an out-of-range setting is refused', 'out of range');
select test.login('dm_tc');
select test.check((customer_locale_set(test.dm_lead('DM US Lead'), 'EN', 'us', 'America/New_York') ->> 'timezone') = 'America/New_York', 'the telecaller records the client''s language, country and time zone');
select test.must_fail($$select customer_locale_set(test.dm_lead('DM Other Lead'), 'en', 'IN', 'Asia/Kolkata')$$, 'not on someone else''s lead', 'not found');

\echo '   matching: product, language, hours, interpreter, client time'
select test.login('dm_tm');
select test.must_fail(format('select demo_slots(test.dm_lead(''DM Other Lead''), %L, ''hi'', ''Asia/Kolkata'')', :'dm_svc'), 'a Sales member who is not a Telecaller does not book demos', 'FORBIDDEN');
select test.login('dm_tc');
select test.must_fail(format('select demo_slots(test.dm_lead(''DM Other Lead''), %L, ''hi'', ''Asia/Kolkata'')', :'dm_svc'), 'nor a Telecaller for a lead that is not theirs', 'not found');
select test.must_fail(format('select demo_slots(test.dm_lead(''DM Hindi Lead''), %L, ''hi'', ''Nowhere/City'')', :'dm_svc'), 'the client''s time zone must be real', 'time zone');
insert into dm select 'hi_slots', demo_slots(test.dm_lead('DM Hindi Lead'), :'dm_svc', 'hi', 'Asia/Kolkata', test.dm_day(), test.dm_day(), '{}'::jsonb, 30)::text;
select test.check(jsonb_array_length((select v::jsonb from dm where k = 'hi_slots') -> 'slots') > 0, 'free times are offered on the chosen day');
select test.check(not exists (select 1 from jsonb_array_elements((select v::jsonb from dm where k = 'hi_slots') -> 'slots') s where (s ->> 'needsInterpreter')::boolean),
  'a Hindi speaker exists: no interpreter is needed');
select test.check((select min((s ->> 'start')::timestamptz) from jsonb_array_elements((select v::jsonb from dm where k = 'hi_slots') -> 'slots') s) = test.dm_at('10:00')
  and (select bool_and(((s ->> 'start')::timestamptz at time zone 'Asia/Kolkata')::time between time '10:00' and time '17:15') from jsonb_array_elements((select v::jsonb from dm where k = 'hi_slots') -> 'slots') s),
  'times start at 10:00 and end by 18:00 in the BA''s time (a demo of 45 min + 15 buffer)');
select test.check(exists (select 1 from jsonb_array_elements(demo_slots(test.dm_lead('DM Tamil Lead'), :'dm_svc', 'ta', 'Asia/Kolkata', test.dm_day(), test.dm_day()) -> 'slots') s
                   where (s ->> 'needsInterpreter')::boolean), 'nobody speaks Tamil: the slot says the telecaller interprets');
select test.check((select s ->> 'localStart' from jsonb_array_elements(demo_slots(test.dm_lead('DM US Lead'), :'dm_svc', 'en', 'America/New_York', test.dm_day(), test.dm_day() + 1) -> 'slots') s
                    order by (s ->> 'start')::timestamptz limit 1)
                  = to_char((select min(t) from (select (test.dm_day()::text || ' 10:00')::timestamp at time zone 'Asia/Kolkata' t
                                                  union all select (test.dm_day()::text || ' 00:00')::timestamp at time zone 'America/New_York') x
                            where t >= ((test.dm_day()::text || ' 00:00')::timestamp at time zone 'America/New_York')) at time zone 'America/New_York', 'YYYY-MM-DD"T"HH24:MI'),
  'times are shown in the client''s time zone (New York)');
select test.check((demo_slots(test.dm_lead('DM Hindi Lead'), :'dm_svc', 'hi', 'Asia/Kolkata', test.dm_day(), test.dm_day(),
                     jsonb_build_object(test.id('dm_ba_hi')::text, jsonb_build_array(jsonb_build_object('start', test.dm_at('10:00'), 'end', test.dm_at('12:00'))))) -> 'slots' -> 0 ->> 'start')::timestamptz
                  >= test.dm_at('12:00'), 'Google busy times are skipped');

\echo '   booking: once per key, the time held, least loaded, the client keeps their BA'
insert into dm select 'b1', demo_book(test.dm_lead('DM Hindi Lead'), :'dm_svc', 'hi', 'Asia/Kolkata', test.dm_at('11:00'), 'key-dm-hindi-0001')::text;
select test.check((select (v::jsonb -> 'businessAssociate' ->> 'id') = test.id('dm_ba_hi')::text and v::jsonb ->> 'status' = 'SCHEDULED' and v::jsonb -> 'interpreter' = 'null'::jsonb from dm where k = 'b1'),
  'the demo is booked with the Hindi-speaking Business Associate');
select test.check((demo_book(test.dm_lead('DM Hindi Lead'), :'dm_svc', 'hi', 'Asia/Kolkata', test.dm_at('11:00'), 'key-dm-hindi-0001') ->> 'id') = (select v::jsonb ->> 'id' from dm where k = 'b1'),
  'a double tap (same key) books once');
select test.check((select count(*) = 1 from ba_demos d join ba_contacts c on c.id = d.contact_id where c.lead_id = test.dm_lead('DM Hindi Lead')), 'one demo, one contact');
select test.check((select c.assigned_to = test.id('dm_ba_hi') and c.telecaller_id = test.id('dm_tc') from ba_contacts c where c.lead_id = test.dm_lead('DM Hindi Lead')),
  'the lead is handed to the matched BA, with the telecaller');
select test.check((select language = 'hi' and timezone = 'Asia/Kolkata' from customers where id = test.dm_lead('DM Hindi Lead')), 'the client''s language and time zone are kept on the lead');
reset role;
select test.check(exists (select 1 from meetings m where m.source_type = 'ba_demo' and m.source_id = (select (v::jsonb ->> 'id')::uuid from dm where k = 'b1') and m.status = 'SCHEDULED'),
  'the demo is in the BA''s meetings (calendar, reminders, the client''s invitation)');
select test.check(exists (select 1 from ba_demo_events e where e.demo_id = (select (v::jsonb ->> 'id')::uuid from dm where k = 'b1') and e.kind = 'BOOKED'), 'the booking is recorded');
select test.must_fail($$update ba_demo_events set kind = 'ENDED' where demo_id = (select (v::jsonb ->> 'id')::uuid from dm where k = 'b1')$$, 'demo events cannot be changed', 'cannot be changed');
select test.check(exists (select 1 from notifications n where n.recipient_id = test.id('dm_ba_hi') and n.type = 'BA_DEMO_BOOKED'), 'the BA is told');
select test.login('dm_tc');
-- the Hindi BA's day is full (limit 1): no Hindi speaker is free, so the Tamil-style fallback does not apply and Hindi offers nothing that day
select test.check(jsonb_array_length(demo_slots(test.dm_lead('DM US Lead'), :'dm_svc', 'hi', 'Asia/Kolkata', test.dm_day(), test.dm_day()) -> 'slots') = 0,
  'the daily limit is respected (the only Hindi speaker is full that day)');
select test.must_fail(format('select demo_book(test.dm_lead(''DM US Lead''), %L, ''hi'', ''Asia/Kolkata'', test.dm_at(''15:00''), ''key-dm-us-hi-0001'')', :'dm_svc'),
  'booking a time nobody suitable has free is a conflict', 'just taken');
insert into dm select 'b2', demo_book(test.dm_lead('DM Tamil Lead'), :'dm_svc', 'ta', 'Asia/Kolkata', test.dm_at('11:00'), 'key-dm-tamil-0001')::text;
select test.check((select v::jsonb -> 'interpreter' ->> 'id' = test.id('dm_tc')::text and (v::jsonb -> 'businessAssociate' ->> 'id') in (test.id('dm_ba_en')::text, test.id('dm_ba_en2')::text) from dm where k = 'b2'),
  'nobody speaks Tamil: a free BA gives the demo and the telecaller interprets');
insert into dm select 'b3', demo_book(test.dm_lead('DM US Lead'), :'dm_svc', 'en', 'America/New_York', test.dm_at('11:00'), 'key-dm-us-en-0001')::text;
select test.check((select (v::jsonb -> 'businessAssociate' ->> 'id') <> (select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b2') from dm where k = 'b3'),
  'the same time goes to the other English speaker (the first is busy)');
select test.check((select v::jsonb ->> 'clientLocalStart' from dm where k = 'b3') = to_char(test.dm_at('11:00') at time zone 'America/New_York', 'Dy DD Mon YYYY, HH12:MI AM'),
  'the booking shows the client''s local time');
reset role;
select test.check((select m.timezone from meetings m where m.source_type = 'ba_demo' and m.source_id = (select (v::jsonb ->> 'id')::uuid from dm where k = 'b3')) = 'America/New_York',
  'the client''s invitation and reminders are in the client''s time zone');
select test.login('dm_tc');
-- least loaded: both English speakers have one demo this week; give one a second, the next booking goes to the other
reset role;
update ba_demos set starts_at = starts_at where false;
select test.login('dm_tc');
insert into dm select 'b4', demo_book(test.dm_lead('DM Tamil Lead'), :'dm_svc', 'ta', 'Asia/Kolkata', test.dm_at('14:00'), 'key-dm-tamil-0002')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b4') = (select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b2'),
  'a client who already has a BA keeps them');
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status)
  values ('DM Fresh Lead', 'Fresh Co', '+919800000105', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW');
insert into dm select 'b5', demo_book(test.dm_lead('DM Fresh Lead'), :'dm_svc', 'en', 'Asia/Kolkata', test.dm_at('16:00'), 'key-dm-fresh-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b5') = (select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b3'),
  'a new client goes to the least-loaded BA (the one with fewer demos this week)');
-- approved leave: that BA offers nothing that day
reset role;
insert into leave_requests (employee_id, department_id, leave_type, start_date, end_date, reason, status)
  values ((select (v::jsonb -> 'businessAssociate' ->> 'id')::uuid from dm where k = 'b5'), test.dept('dmp'), 'FULL_DAY', test.dm_day(), test.dm_day(), 'Family function', 'APPROVED');
select test.login('dm_tc');
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status)
  values ('DM Leave Lead', 'Leave Co', '+919800000106', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW');
insert into dm select 'b6', demo_book(test.dm_lead('DM Leave Lead'), :'dm_svc', 'en', 'Asia/Kolkata', test.dm_at('17:00'), 'key-dm-leave-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b6') = (select v::jsonb -> 'businessAssociate' ->> 'id' from dm where k = 'b2'),
  'a BA on approved leave is not booked');
select test.must_fail(format('select demo_book(test.dm_lead(''DM Leave Lead''), %L, ''en'', ''Asia/Kolkata'', test.dm_at(''09:00''), ''key-dm-early-0001'')', :'dm_svc'),
  'no booking outside working hours', 'just taken');
select test.must_fail(format('select demo_book(test.dm_lead(''DM Leave Lead''), %L, ''en'', ''Asia/Kolkata'', now() - interval ''1 hour'', ''key-dm-past-00001'')', :'dm_svc'),
  'no booking in the past', 'times offered');
select test.check((demo_bookings_mine(0, 2) ->> 'total')::int = 6 and jsonb_array_length(demo_bookings_mine(0, 2) -> 'items') = 2, 'the telecaller''s bookings, paged');
select test.check((demo_booking_context(test.dm_lead('DM Hindi Lead')) -> 'existingBa' ->> 'id') = test.id('dm_ba_hi')::text
  and jsonb_array_length(demo_booking_context(test.dm_lead('DM Hindi Lead')) -> 'upcoming') = 1, 'the Book demo form knows the client''s BA and upcoming demo');
reset role;
select test.check((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'earnings' and column_name = 'currency') like '''INR''%',
  'earnings carry a currency (rupees by default)');
\echo '=== ALL DEMO PIPELINE TESTS PASSED ==='
