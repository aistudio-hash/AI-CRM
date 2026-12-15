-- =============================================================================
-- Today's demos: the demo's mode and the state of its Google Meet link (migration 20270501000600). The Business Associate's day shows
-- "Google Meet link available", "Meet link pending", a Google error, "connect your Google Calendar" or "In person" from these two values;
-- the link itself already came from demo_day (20270316000100). Own department (dms). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Today''s demos: mode and Meet link state'
reset role;
\i supabase/migrations/20270501000600_demo_day_meet_status.sql
\i supabase/migrations/20270501000600_demo_day_meet_status.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dms', 'DMS Meet') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'dms' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dms_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dms') and t.name = 'Sales' $$;
create or replace function test.dms_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DMS ' || p_name), p_meta);
  end if;
end $$;
select test.dms_user('dms_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dms'), 'provisioned_head_division', 'SALES'));
select test.dms_user('dms_tl', jsonb_build_object('provisioned_by', test.id('dms_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dms_team()));
select test.dms_user('dms_tc', jsonb_build_object('provisioned_by', test.id('dms_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dms_team()));
select test.dms_user('dms_ba', jsonb_build_object('provisioned_by', test.id('dms_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dms_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dms%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dms_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('dms_ba');

-- a re-run starts clean
set session_replication_role = replica;
delete from meetings where host_id in (select id from test.users where name like 'dms%') or created_by in (select id from test.users where name like 'dms%');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'DMS %');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DMS %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DMS %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DMS %');
delete from customers where name like 'DMS %';
delete from google_calendar_connections where profile_id in (select id from test.users where name like 'dms%');
set session_replication_role = origin;

insert into customers (name, company, phone, email, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DMS Online', 'Patil Traders', '+919855500001', 'patil.dms@example.com', test.dept('dms'), test.dms_team(), test.id('dms_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMS Office', 'Shah Textiles', '+919855500002', null, test.dept('dms'), test.dms_team(), test.id('dms_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dms'), test.dms_team(), test.id('dms_tc'), test.id('dms_ba'), test.id('dms_tc') from customers l where l.name like 'DMS %';
create or replace function test.dms_contact(p_name text) returns uuid language sql stable as $$
  select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
create or replace function test.dms_item(p_contact uuid) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(public.demo_day((now() at time zone 'Asia/Kolkata')::date + 3) -> 'items') x where (x ->> 'contactId')::uuid = p_contact $$;
-- A time on the day the test looks at (the Indian date three days from now). The demos used to start at "this UTC hour + 3 days", which falls on the
-- NEXT Indian day when the test runs between about 22:00 and 24:00 in India, so the day did not list it and the test failed in that window only.
create or replace function test.dms_at(p_hour int, p_minute int default 0) returns timestamptz language sql stable as $$
  select (((now() at time zone 'Asia/Kolkata')::date + 3) + make_time(p_hour, p_minute, 0)) at time zone 'Asia/Kolkata' $$;
create or replace function test.dms_meeting(p_demo uuid) returns public.meetings language sql stable as $$
  select m from public.meetings m where m.source_type = 'ba_demo' and m.source_id = p_demo $$;
create temp table dms (k text primary key, id uuid);

\echo '   an online demo whose BA has not connected Google'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dms_contact('DMS Online'), 'Demo', test.dms_at(12), test.dms_at(12, 45),
          'ONLINE', 'Google Meet', test.id('dms_ba'), 'SCHEDULED', test.id('dms_tc'))
  returning id \gset
insert into dms values ('online', :'id');
select test.login('dms_ba');
select test.check((test.dms_item(test.dms_contact('DMS Online')) ->> 'mode') = 'ONLINE', 'the day says the demo is online');
select test.check((test.dms_item(test.dms_contact('DMS Online')) ->> 'meetSync') = 'NOT_CONNECTED', 'no Google connected: the day says so');
select test.check((test.dms_item(test.dms_contact('DMS Online')) ->> 'meetingLink') is null, 'and there is no link');

\echo '   the BA connects Google: the link is being made'
reset role;
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc) values (test.id('dms_ba'), 'dms.ba@example.com', 'v1:x:y:z');
select mtg_connection_saved(test.id('dms_ba'));
select test.login('dms_ba');
select test.check((test.dms_item(test.dms_contact('DMS Online')) ->> 'meetSync') = 'PENDING', 'connected, waiting for Google: pending');

\echo '   Google refuses'
reset role;
select set_config('request.jwt.claims', '', false);
create temp table dms_claim as select x from jsonb_array_elements(mtg_sync_claim(100)) x;
select mtg_sync_result((test.dms_meeting((select id from dms where k = 'online'))).id, (test.dms_meeting((select id from dms where k = 'online'))).version,
  false, null, null, null, 'Google could not create the event: Forbidden');
select test.login('dms_ba');
select test.check((test.dms_item(test.dms_contact('DMS Online')) ->> 'meetSync') = 'FAILED', 'a refused sync is FAILED, not pending');
select test.check(not (test.dms_item(test.dms_contact('DMS Online'))::text like '%Forbidden%'), 'Google''s own message is never sent to the screen');

\echo '   Google makes the link'
reset role;
select mtg_sync_result((test.dms_meeting((select id from dms where k = 'online'))).id, (test.dms_meeting((select id from dms where k = 'online'))).version,
  true, 'ev-dms-1', 'primary', 'https://meet.google.com/aaa-bbbb-ccc');
select test.login('dms_ba');
select test.check((test.dms_item(test.dms_contact('DMS Online')) ->> 'meetSync') = 'SYNCED'
                  and (test.dms_item(test.dms_contact('DMS Online')) ->> 'meetingLink') = 'https://meet.google.com/aaa-bbbb-ccc', 'SYNCED, with the link');

\echo '   an in-person demo'
reset role;
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dms_contact('DMS Office'), 'Demo', test.dms_at(14), test.dms_at(14, 45),
          'IN_PERSON', 'Their office', test.id('dms_ba'), 'SCHEDULED', test.id('dms_tc'));
select test.login('dms_ba');
select test.check((test.dms_item(test.dms_contact('DMS Office')) ->> 'mode') = 'IN_PERSON', 'the day says the demo is in person');

\echo '   the day keeps everything it had'
select test.check((test.dms_item(test.dms_contact('DMS Online')) ? 'canStart') and (test.dms_item(test.dms_contact('DMS Online')) ? 'running')
                  and (test.dms_item(test.dms_contact('DMS Online')) ? 'client'), 'the day''s other fields are unchanged');
reset role;
\echo '--- Today''s demos mode and Meet link state: done'
