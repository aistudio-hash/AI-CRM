-- =============================================================================
-- The presenting Business Associate hosts the demo's Google Meet (migration 20270621000100): a demo whose event is on someone else's
-- calendar (the Telecaller who booked it) moves to its presenter's calendar once the presenter has Google connected; a presenter without
-- Google keeps the old link; past demos and other meetings never move; Today's demos says whose calendar holds the link. Own department
-- (dmh). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Demo Meet: the presenting Business Associate is the host'
reset role;
\i supabase/migrations/20270430000100_demo_meet_on_ba_calendar.sql
\i supabase/migrations/20270621000100_demo_meet_presenter_host.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dmh', 'DMH Meet host') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'dmh' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dmh_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dmh') and t.name = 'Sales' $$;
create or replace function test.dmh_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DMH ' || p_name), p_meta);
  end if;
end $$;
select test.dmh_user('dmh_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dmh'), 'provisioned_head_division', 'SALES'));
select test.dmh_user('dmh_tl', jsonb_build_object('provisioned_by', test.id('dmh_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dmh_team()));
select test.dmh_user('dmh_tc', jsonb_build_object('provisioned_by', test.id('dmh_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dmh_team()));
select test.dmh_user('dmh_ba1', jsonb_build_object('provisioned_by', test.id('dmh_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dmh_team()));
select test.dmh_user('dmh_ba2', jsonb_build_object('provisioned_by', test.id('dmh_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dmh_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dmh%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dmh_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dmh_ba1'), test.id('dmh_ba2'));

-- a re-run starts clean
set session_replication_role = replica;
delete from meeting_stale_events where owner_id in (select id from test.users where name like 'dmh%');
delete from meetings where host_id in (select id from test.users where name like 'dmh%') or created_by in (select id from test.users where name like 'dmh%');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'DMH %');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DMH %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DMH %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DMH %');
delete from customers where name like 'DMH %';
delete from google_calendar_connections where profile_id in (select id from test.users where name like 'dmh%');
set session_replication_role = origin;

insert into customers (name, company, phone, email, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DMH Legacy', 'Kale Foods', '+919844500001', null, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMH Past', 'More Agencies', '+919844500002', null, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMH Once', 'Pawar Motors', '+919844500003', null, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMH Typed', 'Shah Textiles', '+919844500004', null, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), test.id('dmh_ba1'), test.id('dmh_tc') from customers l where l.name like 'DMH %';
create or replace function test.dmh_contact(p_name text) returns uuid language sql stable as $$
  select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
create or replace function test.dmh_meeting(p_demo uuid) returns public.meetings language sql stable as $$
  select m from public.meetings m where m.source_type = 'ba_demo' and m.source_id = p_demo $$;
create or replace function test.dmh_host(p_demo uuid) returns text language sql stable as $$
  select private.demo_day_row(d) ->> 'meetHost' from public.ba_demos d where d.id = p_demo $$;
create temp table dmh (k text primary key, id uuid);

-- an event on the Telecaller's calendar, as a demo booked before 20270430000100 has it (written without the triggers)
create or replace function test.dmh_on_telecaller(p_demo uuid, p_event text) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update public.meetings set google_event_id = p_event, google_calendar_id = 'primary', google_owner_id = test.id('dmh_tc'),
         meet_link = 'https://meet.google.com/' || p_event, google_sync_status = 'SYNCED'
   where id = (test.dmh_meeting(p_demo)).id;
end $$;

insert into google_calendar_connections (profile_id, google_email, refresh_token_enc) values (test.id('dmh_tc'), 'dmh.tc@example.com', 'v1:x:y:z');

\echo '   a demo whose Meet is on the Telecaller''s calendar, and its BA has not connected Google'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmh_contact('DMH Legacy'), 'Demo', date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 45 minutes',
          'ONLINE', 'Google Meet', test.id('dmh_ba1'), 'SCHEDULED', test.id('dmh_tc'))
  returning id \gset
insert into dmh values ('legacy', :'id');
select test.dmh_on_telecaller((select id from dmh where k = 'legacy'), 'leg-acyy-tcc');
select test.check(test.dmh_host((select id from dmh where k = 'legacy')) = 'OTHER', 'Today''s demos says someone else hosts the Meet');
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = (select id from dmh where k = 'legacy');
select test.check((select m.google_owner_id = test.id('dmh_tc') and m.meet_link = 'https://meet.google.com/leg-acyy-tcc'
                     from test.dmh_meeting((select id from dmh where k = 'legacy')) m),
  'without Google the BA keeps the old link (a link to wait on is better than none)');
select test.check((select count(*) = 0 from meeting_stale_events where event_id = 'leg-acyy-tcc'), 'and nothing is removed from the Telecaller''s calendar');

\echo '   the BA connects Google: the demo moves to the BA''s calendar'
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc) values (test.id('dmh_ba1'), 'dmh.ba1@example.com', 'v1:x:y:z');
select mtg_connection_saved(test.id('dmh_ba1'));
select test.check((select count(*) = 1 from meeting_stale_events where event_id = 'leg-acyy-tcc' and owner_id = test.id('dmh_tc') and done_at is null),
  'the event on the Telecaller''s calendar is queued for removal');
select test.check((select m.google_event_id is null and m.google_owner_id is null and m.meet_link is null and m.google_sync_status = 'PENDING'
                     from test.dmh_meeting((select id from dmh where k = 'legacy')) m),
  'the old link is dropped and the demo waits for the BA''s calendar');
select test.check((select private.mtg_organiser(test.dmh_meeting((select id from dmh where k = 'legacy')))) = test.id('dmh_ba1'), 'the BA is the organiser');
select set_config('request.jwt.claims', '', false);
select test.check((select (x ->> 'googleOwnerId')::uuid = test.id('dmh_ba1') from jsonb_array_elements(mtg_sync_claim(100)) x
                    where (x ->> 'id')::uuid = (test.dmh_meeting((select id from dmh where k = 'legacy'))).id),
  'the worker is told to make the event on the BA''s calendar');
select mtg_sync_done((test.dmh_meeting((select id from dmh where k = 'legacy'))).id, (test.dmh_meeting((select id from dmh where k = 'legacy'))).version,
  true, 'ev-dmh-ba1', 'primary', 'https://meet.google.com/new-baaa-one', p_owner => test.id('dmh_ba1'));
select test.check((select m.google_owner_id = test.id('dmh_ba1') and m.meet_link = 'https://meet.google.com/new-baaa-one' and m.google_sync_status = 'SYNCED'
                     from test.dmh_meeting((select id from dmh where k = 'legacy')) m),
  'the BA''s own event and Meet link are recorded');
select test.check(test.dmh_host((select id from dmh where k = 'legacy')) = 'PRESENTER', 'Today''s demos says the BA hosts the Meet');
update ba_demos set title = 'Demo' where id = (select id from dmh where k = 'legacy');
select test.check((select count(*) = 1 from meeting_stale_events where meeting_id = (test.dmh_meeting((select id from dmh where k = 'legacy'))).id),
  'saving the demo again moves nothing');

\echo '   given to a BA without Google: it leaves the first BA''s calendar (as before)'
update ba_demos set assigned_to = test.id('dmh_ba2') where id = (select id from dmh where k = 'legacy');
select test.check((select count(*) = 1 from meeting_stale_events where event_id = 'ev-dmh-ba1' and owner_id = test.id('dmh_ba1')),
  'the first BA''s event is queued for removal: they must not host the new BA''s demo');
select test.check((select m.meet_link is null and m.google_sync_status = 'NOT_CONNECTED' from test.dmh_meeting((select id from dmh where k = 'legacy')) m),
  'the demo waits for the new BA to connect');
select test.check(test.dmh_host((select id from dmh where k = 'legacy')) is null, 'and Today''s demos shows no link yet');

\echo '   a demo that is over never moves'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmh_contact('DMH Past'), 'Demo', date_trunc('hour', now()) - interval '2 days', date_trunc('hour', now()) - interval '2 days' + interval '45 minutes',
          'ONLINE', 'Google Meet', test.id('dmh_ba1'), 'SCHEDULED', test.id('dmh_tc'))
  returning id \gset
insert into dmh values ('past', :'id');
select test.dmh_on_telecaller((select id from dmh where k = 'past'), 'pas-tttt-tcc');
select mtg_connection_saved(test.id('dmh_ba1'));
update meetings set title = title || ' ' where id = (test.dmh_meeting((select id from dmh where k = 'past'))).id;
select test.check((select m.google_owner_id = test.id('dmh_tc') and m.meet_link = 'https://meet.google.com/pas-tttt-tcc'
                     from test.dmh_meeting((select id from dmh where k = 'past')) m)
                  and (select count(*) = 0 from meeting_stale_events where event_id = 'pas-tttt-tcc'),
  'its record stays on the calendar that held it');

\echo '   other meetings keep their organiser'
do $$
declare m public.meetings; r public.meetings;
begin
  m := test.dmh_meeting((select id from dmh where k = 'legacy'));
  m.source_type := 'manual'; m.google_event_id := 'ev-manual'; m.google_owner_id := test.id('dmh_tc'); m.host_id := test.id('dmh_ba1');
  m.status := 'SCHEDULED'; m.mode := 'GOOGLE_MEET'; m.ends_at := now() + interval '1 day'; m.meet_link := 'https://meet.google.com/man-uall-lnk';
  r := private.mtg_demo_host_moved(m, m);
  perform test.check(r.google_event_id = 'ev-manual' and r.meet_link = 'https://meet.google.com/man-uall-lnk', 'a meeting that is not a demo never moves');
end $$;

\echo '   a link typed in Demo Management stays, and is shown as typed'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, meeting_link, assigned_to, status, created_by)
  values (test.dmh_contact('DMH Typed'), 'Demo', date_trunc('hour', now()) + interval '4 days', date_trunc('hour', now()) + interval '4 days 45 minutes',
          'ONLINE', 'Zoom', 'https://zoom.example.com/j/1', test.id('dmh_ba1'), 'SCHEDULED', test.id('dmh_tc'))
  returning id \gset
insert into dmh values ('typed', :'id');
select test.check(test.dmh_host((select id from dmh where k = 'typed')) = 'TYPED', 'Today''s demos says the link was typed by hand');

\echo '   running the migration moves the demos already on someone else''s calendar, once'
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmh_contact('DMH Once'), 'Demo', date_trunc('hour', now()) + interval '5 days', date_trunc('hour', now()) + interval '5 days 45 minutes',
          'ONLINE', 'Google Meet', test.id('dmh_ba1'), 'SCHEDULED', test.id('dmh_tc'))
  returning id \gset
insert into dmh values ('once', :'id');
select test.dmh_on_telecaller((select id from dmh where k = 'once'), 'onc-eeee-tcc');
\i supabase/migrations/20270621000100_demo_meet_presenter_host.sql
select test.check((select count(*) = 1 from meeting_stale_events where event_id = 'onc-eeee-tcc' and owner_id = test.id('dmh_tc')),
  'the Telecaller''s event is queued for removal');
select test.check((select m.google_owner_id is null and m.meet_link is null and m.google_sync_status = 'PENDING' from test.dmh_meeting((select id from dmh where k = 'once')) m),
  'and the demo goes to its BA''s calendar for a new Meet link');
select count(*) as dmh_stale from meeting_stale_events \gset
\i supabase/migrations/20270621000100_demo_meet_presenter_host.sql
select test.check((select count(*) = :dmh_stale from meeting_stale_events), 'running the migration again adds nothing');

\echo '   the dashboard shows the event''s own link, never an old copy'
insert into customers (name, company, phone, email, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DMH Form', 'Desai Hardware', '+919844500005', null, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DMH Frozen', 'Gokhale Sweets', '+919844500006', null, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dmh'), test.dmh_team(), test.id('dmh_tc'), test.id('dmh_ba1'), test.id('dmh_tc') from customers l where l.name in ('DMH Form', 'DMH Frozen');
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
  values (test.dmh_contact('DMH Form'), 'Demo', date_trunc('hour', now()) + interval '6 days', date_trunc('hour', now()) + interval '6 days 45 minutes',
          'ONLINE', 'Google Meet', test.id('dmh_ba1'), 'SCHEDULED', test.id('dmh_tc'))
  returning id \gset
insert into dmh values ('form', :'id');
select mtg_sync_done((test.dmh_meeting((select id from dmh where k = 'form'))).id, (test.dmh_meeting((select id from dmh where k = 'form'))).version,
  true, 'ev-dmh-form', 'primary', 'https://meet.google.com/frm-gene-rat', p_owner => test.id('dmh_ba1'));
-- the reschedule form sends back the link it showed
update ba_demos set meeting_link = 'https://meet.google.com/frm-gene-rat', starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'
 where id = (select id from dmh where k = 'form');
select test.check((select meeting_link is null from ba_demos where id = (select id from dmh where k = 'form')),
  'a form that sends back the generated link does not store it as typed');
select test.check((select m.mode = 'GOOGLE_MEET' and m.meet_link = 'https://meet.google.com/frm-gene-rat' from test.dmh_meeting((select id from dmh where k = 'form')) m)
                  and test.dmh_host((select id from dmh where k = 'form')) = 'PRESENTER',
  'the demo keeps its Google Meet, hosted by the BA');
update ba_demos set meeting_link = 'https://zoom.example.com/j/9' where id = (select id from dmh where k = 'form');
select test.check((select meeting_link = 'https://zoom.example.com/j/9' from ba_demos where id = (select id from dmh where k = 'form')), 'a link really typed is kept');
update ba_demos set meeting_link = null where id = (select id from dmh where k = 'form');
select test.check((select m.mode = 'GOOGLE_MEET' and m.meet_link is null and m.google_sync_status = 'PENDING' from test.dmh_meeting((select id from dmh where k = 'form')) m),
  'the typed link removed: the Zoom link is not kept as the Meet link, and the event''s Meet link is fetched again');

-- a copy stored before this migration: the meeting became "typed" and the event on the BA's calendar has its own, newer Meet
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, meeting_link, assigned_to, status, created_by)
  values (test.dmh_contact('DMH Frozen'), 'Demo', date_trunc('hour', now()) + interval '7 days', date_trunc('hour', now()) + interval '7 days 45 minutes',
          'ONLINE', 'Google Meet', 'https://meet.google.com/old-froz-enn', test.id('dmh_ba1'), 'SCHEDULED', test.id('dmh_tc'))
  returning id \gset
insert into dmh values ('frozen', :'id');
do $$ begin
  set local session_replication_role = replica;
  update public.ba_demos set meeting_link = 'https://meet.google.com/old-froz-enn' where id = (select id from dmh where k = 'frozen');
  update public.meetings set mode = 'ONLINE_LINK', meet_link = 'https://meet.google.com/old-froz-enn', google_event_id = 'ev-dmh-frozen',
         google_calendar_id = 'primary', google_owner_id = test.id('dmh_ba1'), google_sync_status = 'SYNCED'
   where id = (test.dmh_meeting((select id from dmh where k = 'frozen'))).id;
end $$;
select test.check((select private.demo_row(d) ->> 'meetingLink' = 'https://meet.google.com/old-froz-enn' from ba_demos d where d.id = (select id from dmh where k = 'frozen')),
  'before the repair the dashboard shows the old copy');
\i supabase/migrations/20270621000100_demo_meet_presenter_host.sql
select test.check((select old_link = 'https://meet.google.com/old-froz-enn' from demo_meet_link_repairs where demo_id = (select id from dmh where k = 'frozen'))
                  and (select meeting_link is null from ba_demos where id = (select id from dmh where k = 'frozen')),
  'the migration clears the copy and keeps it in demo_meet_link_repairs');
select test.check((select m.mode = 'GOOGLE_MEET' and m.meet_link is null and m.google_event_id = 'ev-dmh-frozen' and m.google_sync_status = 'PENDING'
                     from test.dmh_meeting((select id from dmh where k = 'frozen')) m),
  'the meeting is a Google Meet again, on the same event of the BA''s calendar, waiting for the event''s own link');
select mtg_sync_done((test.dmh_meeting((select id from dmh where k = 'frozen'))).id, (test.dmh_meeting((select id from dmh where k = 'frozen'))).version,
  true, 'ev-dmh-frozen', 'primary', 'https://meet.google.com/cal-even-tln', p_owner => test.id('dmh_ba1'));
select test.check((select private.demo_row(d) ->> 'meetingLink' = 'https://meet.google.com/cal-even-tln' from ba_demos d where d.id = (select id from dmh where k = 'frozen'))
                  and test.dmh_host((select id from dmh where k = 'frozen')) = 'PRESENTER',
  'the dashboard now shows the Google Calendar event''s link, hosted by the BA');
update ba_demos set meeting_link = 'https://meet.google.com/typ-edag-ain' where id = (select id from dmh where k = 'frozen');
\i supabase/migrations/20270621000100_demo_meet_presenter_host.sql
select test.check((select meeting_link = 'https://meet.google.com/typ-edag-ain' from ba_demos where id = (select id from dmh where k = 'frozen')),
  'running the migration again never clears a link typed after the repair');

\echo '--- Demo Meet: the presenting Business Associate is the host: done'
