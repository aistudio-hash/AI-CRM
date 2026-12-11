-- =============================================================================
-- Demo Meet link on the presenter's calendar (migration 20270429000100): a demo booked by a Telecaller goes on the presenting Business
-- Associate's Google Calendar; a demo given to another BA leaves the old calendar quietly (stale event) and goes to the new one; a link
-- typed by hand stays; other meetings keep the creator as organiser. Own department (dmo). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Demo Meet link on the Business Associate''s calendar'
reset role;
\i supabase/migrations/20270429000100_demo_meet_on_ba_calendar.sql
\i supabase/migrations/20270429000100_demo_meet_on_ba_calendar.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dmo', 'DMO Meet') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'dmo' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dmo_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dmo') and t.name = 'Sales' $$;
create or replace function test.dmo_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DMO ' || p_name), p_meta);
  end if;
end $$;
select test.dmo_user('dmo_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dmo'), 'provisioned_head_division', 'SALES'));
select test.dmo_user('dmo_tl', jsonb_build_object('provisioned_by', test.id('dmo_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dmo_team()));
select test.dmo_user('dmo_tc', jsonb_build_object('provisioned_by', test.id('dmo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dmo_team()));
select test.dmo_user('dmo_ba1', jsonb_build_object('provisioned_by', test.id('dmo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dmo_team()));
select test.dmo_user('dmo_ba2', jsonb_build_object('provisioned_by', test.id('dmo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dmo_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dmo%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dmo_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dmo_ba1'), test.id('dmo_ba2'));

-- a re-run starts clean
set session_replication_role = replica;
delete from meeting_stale_events where owner_id in (select id from test.users where name like 'dmo%');
delete from meetings where host_id in (select id from test.users where name like 'dmo%') or created_by in (select id from test.users where name like 'dmo%');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'DMO %');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DMO %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DMO %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DMO %');
delete from customers where name like 'DMO %';
delete from google_calendar_connections where profile_id in (select id from test.users where name like 'dmo%');
set session_replication_role = origin;

insert into customers (name, company, phone, email, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DMO Lead', 'Patil Traders', '+919844400001', 'patil.traders@example.com', test.dept('dmo'), test.dmo_team(), test.id('dmo_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMO Typed', 'Shah Textiles', '+919844400002', null, test.dept('dmo'), test.dmo_team(), test.id('dmo_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMO Legacy', 'Kale Foods', '+919844400003', 'kale.foods@example.com', test.dept('dmo'), test.dmo_team(), test.id('dmo_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMO Race', 'Joshi Steel', '+919844400004', null, test.dept('dmo'), test.dmo_team(), test.id('dmo_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dmo'), test.dmo_team(), test.id('dmo_tc'), test.id('dmo_ba1'), test.id('dmo_tc') from customers l where l.name like 'DMO %';
create or replace function test.dmo_contact(p_name text) returns uuid language sql stable as $$
  select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
create or replace function test.dmo_meeting(p_demo uuid) returns public.meetings language sql stable as $$
  select m from public.meetings m where m.source_type = 'ba_demo' and m.source_id = p_demo $$;
create temp table dmo (k text primary key, id uuid);

\echo '   only the Telecaller (the booker) has connected Google'
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc) values (test.id('dmo_tc'), 'dmo.tc@example.com', 'v1:x:y:z');
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmo_contact('DMO Lead'), 'Demo', date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 45 minutes',
          'ONLINE', 'Google Meet', test.id('dmo_ba1'), 'SCHEDULED', test.id('dmo_tc'))
  returning id \gset
insert into dmo values ('demo', :'id');
select test.check((select private.mtg_organiser(test.dmo_meeting((select id from dmo where k = 'demo')))) = test.id('dmo_ba1'),
  'a demo booked by the Telecaller is organised by the presenting Business Associate');
select test.check((select (test.dmo_meeting((select id from dmo where k = 'demo'))).google_sync_status = 'NOT_CONNECTED'),
  'the BA has not connected Google: nothing goes to the Telecaller''s calendar');

\echo '   the BA connects Google'
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc) values (test.id('dmo_ba1'), 'dmo.ba1@example.com', 'v1:x:y:z');
select mtg_connection_saved(test.id('dmo_ba1'));
select test.check((select (test.dmo_meeting((select id from dmo where k = 'demo'))).google_sync_status = 'PENDING'),
  'the demo waits for the BA''s calendar once the BA connects');
select set_config('request.jwt.claims', '', false);
create temp table dmo_claim as select x from jsonb_array_elements(mtg_sync_claim(100)) x;
select test.check((select (x ->> 'googleOwnerId')::uuid = test.id('dmo_ba1') and x ->> 'organizerEmail' = (select email from profiles where id = test.id('dmo_ba1'))
                     from dmo_claim where (x ->> 'id')::uuid = (test.dmo_meeting((select id from dmo where k = 'demo'))).id),
  'the worker is told to use the BA''s calendar');
select mtg_sync_result((test.dmo_meeting((select id from dmo where k = 'demo'))).id, (test.dmo_meeting((select id from dmo where k = 'demo'))).version,
  true, 'ev-dmo-1', 'primary', 'https://meet.google.com/aaa-bbbb-ccc');
select test.check((select m.google_owner_id = test.id('dmo_ba1') and m.meet_link = 'https://meet.google.com/aaa-bbbb-ccc' and m.google_sync_status = 'SYNCED'
                     from test.dmo_meeting((select id from dmo where k = 'demo')) m),
  'the event is on the BA''s calendar with its Meet link');

\echo '   the demo is given to another Business Associate'
update ba_demos set assigned_to = test.id('dmo_ba2') where id = (select id from dmo where k = 'demo');
select test.check((select count(*) = 1 from meeting_stale_events where owner_id = test.id('dmo_ba1') and calendar_id = 'primary' and event_id = 'ev-dmo-1' and done_at is null),
  'the old event is queued for removal from the first BA''s calendar');
select test.check((select m.host_id = test.id('dmo_ba2') and m.google_event_id is null and m.google_calendar_id is null and m.google_owner_id is null
                          and m.meet_link is null and m.google_sync_status = 'NOT_CONNECTED'
                     from test.dmo_meeting((select id from dmo where k = 'demo')) m),
  'the meeting forgets the old event and link and waits for the new BA (not connected yet)');
select test.check((select private.mtg_organiser(test.dmo_meeting((select id from dmo where k = 'demo')))) = test.id('dmo_ba2'),
  'the new BA is the organiser');
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc) values (test.id('dmo_ba2'), 'dmo.ba2@example.com', 'v1:x:y:z');
select mtg_connection_saved(test.id('dmo_ba2'));
select test.check((select (test.dmo_meeting((select id from dmo where k = 'demo'))).google_sync_status = 'PENDING'),
  'and goes to the new BA''s calendar once they connect');

\echo '   the worker removes the old event'
select test.check((select count(*) >= 1 from jsonb_array_elements(mtg_stale_claim(50)) x where x ->> 'eventId' = 'ev-dmo-1' and (x ->> 'ownerId')::uuid = test.id('dmo_ba1')),
  'the stale event is handed to the worker');
select mtg_stale_done((select id from meeting_stale_events where event_id = 'ev-dmo-1'), false, 'Google said no');
select test.check((select done_at is null and attempts = 1 and error = 'Google said no' from meeting_stale_events where event_id = 'ev-dmo-1'),
  'a failed removal is tried again');
select mtg_stale_done((select id from meeting_stale_events where event_id = 'ev-dmo-1'), true);
select test.check((select done_at is not null and error is null from meeting_stale_events where event_id = 'ev-dmo-1'), 'a removal done is closed');
select test.check((select count(*) = 0 from jsonb_array_elements(mtg_stale_claim(50)) x where x ->> 'eventId' = 'ev-dmo-1'), 'and never handed out again');

\echo '   a link typed by hand stays when the presenter changes'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, meeting_link, assigned_to, status, created_by)
  values (test.dmo_contact('DMO Typed'), 'Demo', date_trunc('hour', now()) + interval '4 days', date_trunc('hour', now()) + interval '4 days 45 minutes',
          'ONLINE', 'Zoom', 'https://zoom.example.com/j/1', test.id('dmo_ba1'), 'SCHEDULED', test.id('dmo_tc'))
  returning id \gset
insert into dmo values ('typed', :'id');
select mtg_sync_result((test.dmo_meeting((select id from dmo where k = 'typed'))).id, (test.dmo_meeting((select id from dmo where k = 'typed'))).version, true, 'ev-dmo-2', 'primary');
update ba_demos set assigned_to = test.id('dmo_ba2') where id = (select id from dmo where k = 'typed');
select test.check((select m.meet_link = 'https://zoom.example.com/j/1' and m.google_event_id is null from test.dmo_meeting((select id from dmo where k = 'typed')) m),
  'the typed link is kept; only the event moves');

\echo '   other meetings are unchanged: the creator organises'
do $$
declare m public.meetings;
begin
  m := test.dmo_meeting((select id from dmo where k = 'demo'));
  m.source_type := 'manual'; m.google_owner_id := null; m.created_by := test.id('dmo_tc'); m.host_id := test.id('dmo_ba1');
  perform test.check(private.mtg_organiser(m) = test.id('dmo_tc'), 'a meeting that is not a demo is still organised by its creator');
  m.source_type := 'ba_demo';
  perform test.check(private.mtg_organiser(m) = test.id('dmo_ba1'), 'the same meeting as a demo is organised by its host');
end $$;

\echo '   the client gets the CRM''s own e-mail (no Google invitation), only with an e-mail address'
create or replace function test.dmo_mails(p_demo uuid, p_kind text) returns bigint language sql stable as $$
  select count(*) from public.meeting_mail_outbox o where o.meeting_id = (test.dmo_meeting(p_demo)).id and o.kind = p_kind $$;
select test.check(test.dmo_mails((select id from dmo where k = 'demo'), 'CONFIRMED') = 1
                  and (select to_email from meeting_mail_outbox where meeting_id = (test.dmo_meeting((select id from dmo where k = 'demo'))).id and kind = 'CONFIRMED') = 'patil.traders@example.com',
  'the booked demo queues one confirmation e-mail, to the client');
select test.check((select count(*) = 0 from meeting_mail_outbox where meeting_id = (test.dmo_meeting((select id from dmo where k = 'demo'))).id and to_profile_id is not null),
  'no meeting e-mail to the Telecaller or the BA (they have their notifications)');
select test.check(test.dmo_mails((select id from dmo where k = 'demo'), 'HOST_CHANGED') = 1, 'the change of Business Associate queues one e-mail to the client');
select test.check((select count(*) = 0 from meeting_mail_outbox where meeting_id = (test.dmo_meeting((select id from dmo where k = 'typed'))).id),
  'a client without an e-mail address gets none, and the demo is saved');
update ba_demos set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = (select id from dmo where k = 'demo');
select test.check(test.dmo_mails((select id from dmo where k = 'demo'), 'RESCHEDULED') = 1, 'a new time queues one e-mail with the new time');
update ba_demos set title = 'Demo' where id = (select id from dmo where k = 'demo');
select test.check(test.dmo_mails((select id from dmo where k = 'demo'), 'RESCHEDULED') = 1 and test.dmo_mails((select id from dmo where k = 'demo'), 'CONFIRMED') = 1,
  'saving the demo again sends nothing more');
update ba_demos set status = 'CANCELLED' where id = (select id from dmo where k = 'demo');
select test.check(test.dmo_mails((select id from dmo where k = 'demo'), 'CANCELLED') = 1, 'a cancelled demo queues one cancellation e-mail');

\echo '   a failed removal waits before it is tried again'
insert into meeting_stale_events (owner_id, calendar_id, event_id) values (test.id('dmo_ba1'), 'primary', 'ev-dmo-backoff');
select test.check((select count(*) = 1 from jsonb_array_elements(mtg_stale_claim(50)) x where x ->> 'eventId' = 'ev-dmo-backoff'), 'a new stale event is handed out');
select mtg_stale_done((select id from meeting_stale_events where event_id = 'ev-dmo-backoff'), false, 'Google is down');
select test.check((select count(*) = 0 from jsonb_array_elements(mtg_stale_claim(50)) x where x ->> 'eventId' = 'ev-dmo-backoff'),
  'after a failure it is not handed out again at the next run');
update meeting_stale_events set last_tried_at = now() - interval '6 minutes' where event_id = 'ev-dmo-backoff';
select test.check((select count(*) = 1 from jsonb_array_elements(mtg_stale_claim(50)) x where x ->> 'eventId' = 'ev-dmo-backoff'), 'but is, five minutes later');

\echo '   the presenter changes while the event is being made on the old calendar'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmo_contact('DMO Race'), 'Demo', date_trunc('hour', now()) + interval '5 days', date_trunc('hour', now()) + interval '5 days 45 minutes',
          'ONLINE', 'Google Meet', test.id('dmo_ba1'), 'SCHEDULED', test.id('dmo_tc'))
  returning id \gset
insert into dmo values ('race', :'id');
select (test.dmo_meeting((select id from dmo where k = 'race'))).version as race_version \gset
update ba_demos set assigned_to = test.id('dmo_ba2') where id = (select id from dmo where k = 'race');
select mtg_sync_result((test.dmo_meeting((select id from dmo where k = 'race'))).id, :race_version, true, 'ev-dmo-race', 'primary',
  'https://meet.google.com/old-race-lnk', p_owner => test.id('dmo_ba1'));
select test.check((select count(*) = 1 from meeting_stale_events where event_id = 'ev-dmo-race' and owner_id = test.id('dmo_ba1') and done_at is null),
  'the event made on the old presenter''s calendar is queued for removal');
select test.check((select m.google_event_id is null and m.google_owner_id is null and m.meet_link is null and m.google_sync_status = 'PENDING'
                     from test.dmo_meeting((select id from dmo where k = 'race')) m),
  'its link is not kept, and the demo goes to the new presenter''s calendar');
select mtg_sync_result((test.dmo_meeting((select id from dmo where k = 'race'))).id, (test.dmo_meeting((select id from dmo where k = 'race'))).version,
  true, 'ev-dmo-race-2', 'primary', 'https://meet.google.com/new-race-lnk', p_owner => test.id('dmo_ba2'));
select test.check((select m.google_event_id = 'ev-dmo-race-2' and m.google_owner_id = test.id('dmo_ba2') and m.meet_link = 'https://meet.google.com/new-race-lnk'
                     from test.dmo_meeting((select id from dmo where k = 'race')) m),
  'the new presenter''s event and link are recorded');

\echo '   a demo booked before the migration stays on the booker''s calendar, and Google keeps telling its client'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmo_contact('DMO Legacy'), 'Demo', date_trunc('hour', now()) + interval '6 days', date_trunc('hour', now()) + interval '6 days 45 minutes',
          'ONLINE', 'Google Meet', test.id('dmo_ba1'), 'SCHEDULED', test.id('dmo_tc'))
  returning id \gset
insert into dmo values ('legacy', :'id');
update meetings set google_event_id = 'ev-dmo-legacy', google_calendar_id = 'primary', google_owner_id = test.id('dmo_tc'),
       meet_link = 'https://meet.google.com/leg-acyy-lnk'
 where id = (test.dmo_meeting((select id from dmo where k = 'legacy'))).id;
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = (select id from dmo where k = 'legacy');
select test.check((select m.google_owner_id = test.id('dmo_tc') and m.google_event_id = 'ev-dmo-legacy' and m.meet_link = 'https://meet.google.com/leg-acyy-lnk'
                     from test.dmo_meeting((select id from dmo where k = 'legacy')) m),
  'its new time is changed on the same event, with the same link');
select test.check(test.dmo_mails((select id from dmo where k = 'legacy'), 'RESCHEDULED') = 0, 'and no second e-mail from the CRM (Google tells the client)');
update ba_demos set assigned_to = test.id('dmo_ba2') where id = (select id from dmo where k = 'legacy');
select test.check((select count(*) = 1 from meeting_stale_events where event_id = 'ev-dmo-legacy' and owner_id = test.id('dmo_tc')),
  'given to another BA, it leaves the booker''s calendar');
select test.check(test.dmo_mails((select id from dmo where k = 'legacy'), 'HOST_CHANGED') = 1, 'and the CRM tells the client, with the new link');

\echo '   the migration again changes nothing'
select count(*) as dmo_stale from meeting_stale_events \gset
\i supabase/migrations/20270429000100_demo_meet_on_ba_calendar.sql
select test.check((select count(*) = :dmo_stale from meeting_stale_events), 'running the migration again adds nothing');

\echo '--- Demo Meet link on the Business Associate''s calendar: done'
