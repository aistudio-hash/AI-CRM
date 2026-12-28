-- Appointo slots (20270627000100, docs/APPOINTO_SLOTS.md): hours without a fixed 10-6 or a fixed Sunday off, a demo held early gives its booked
-- time back, a Google event deleted by its organiser frees the slot (and nothing else does), meetings on the day they took place, and the repair of
-- what was left behind. Every refusal too. Uses its own department (slt). Synthetic data; safe to run again.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo slots'
reset role;
\i supabase/migrations/20270627000100_appointo_slots.sql
\i supabase/migrations/20270627000100_appointo_slots.sql
\i supabase/migrations/20270628000100_demo_held_length.sql
\i supabase/migrations/20270628000100_demo_held_length.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('slt', 'SLT Demos') on conflict (slug) do nothing;
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'slt' and not exists (select 1 from teams t where t.department_id = d.id);
create or replace function test.slt_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'SLT ' || p_name), p_meta);
  end if;
end $$;
select test.slt_user('slt_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('slt'), 'provisioned_head_division', 'SALES'));
select test.slt_user('slt_tl', jsonb_build_object('provisioned_by', test.id('slt_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', (select id from teams where department_id = test.dept('slt'))));
select test.slt_user(n, jsonb_build_object('provisioned_by', test.id('slt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('slt'))))
  from unnest(array['slt_tc', 'slt_ba1', 'slt_ba2']) n;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'slt%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('slt_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('slt_ba1'), test.id('slt_ba2'));

set session_replication_role = replica;
create temp table sd as select d.id from ba_demos d where d.assigned_to in (test.id('slt_ba1'), test.id('slt_ba2'));
delete from transcript_summaries where demo_id in (select id from sd); delete from meet_session_captions where session_id in (select id from meet_sessions where demo_id in (select id from sd));
delete from meet_session_events where session_id in (select id from meet_sessions where demo_id in (select id from sd)); delete from meet_sessions where demo_id in (select id from sd);
delete from demo_allocations where demo_id in (select id from sd); delete from demo_meeting_notes where demo_id in (select id from sd); delete from ba_demo_events where demo_id in (select id from sd);
delete from meeting_events where meeting_id in (select id from meetings where source_id in (select id from sd)); delete from meetings where source_id in (select id from sd); delete from ba_demos where id in (select id from sd);
delete from ba_contact_events where contact_id in (select id from ba_contacts where lead_id in (select id from customers where name like 'SLT %')); delete from ba_contacts where lead_id in (select id from customers where name like 'SLT %');
delete from customers where name like 'SLT %'; delete from ba_availability_blocks where ba_id in (test.id('slt_ba1'), test.id('slt_ba2')); delete from meeting_availability where host_id in (test.id('slt_ba1'), test.id('slt_ba2'));
delete from google_calendar_connections where profile_id in (test.id('slt_ba1'), test.id('slt_ba2')); delete from demo_calendar_checks;
delete from notifications where recipient_id in (select id from test.users where name like 'slt%');
set session_replication_role = origin;

select code as svc from crm_services where is_active order by sort_order limit 1 \gset
insert into ba_product_skills (ba_id, service_code, active) values (test.id('slt_ba1'), :'svc', true), (test.id('slt_ba2'), :'svc', true) on conflict (ba_id, service_code) do update set active = true;
insert into staff_locale (profile_id, languages, timezone) values (test.id('slt_ba1'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'), (test.id('slt_ba2'), '[{"code":"hi","level":"WORKING"}]', 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) values (test.id('slt_ba1'), 6, 0), (test.id('slt_ba2'), 6, 0) on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'svc', 45, 15) on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;
create temp table slt_was as select min_notice_minutes, slot_grid_minutes, search_horizon_days from demo_settings;
update demo_settings set min_notice_minutes = 0, slot_grid_minutes = 15, search_horizon_days = 14, default_start = '08:00', default_end = '22:00', default_weekdays = '{1,2,3,4,5,6}' where id;
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, business_category, lead_source)
select 'SLT Lead ' || n, 'SLT Shop ' || n, '+9198222000' || lpad(n::text, 2, '0'), test.dept('slt'), (select id from teams where department_id = test.dept('slt')), test.id('slt_tc'), 'LEAD', 'NEW', 'WARM', 'Hardware', 'Crocodial' from generate_series(1, 15) n;
create or replace function test.slt_lead(n int) returns uuid language sql stable as $$ select id from public.customers where name = 'SLT Lead ' || n $$;
-- the n-th next day that is (or is not) a Sunday and no holiday, 2 days ahead at least
create or replace function test.slt_day(p_sunday boolean, n int default 0) returns date language sql stable as $$
  select d::date from generate_series((now() at time zone 'Asia/Kolkata')::date + 2, (now() at time zone 'Asia/Kolkata')::date + 13, interval '1 day') d
   where (extract(dow from d) = 0) = p_sunday and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset n limit 1 $$;
create or replace function test.slt_at(p_day date, p_time text) returns timestamptz language sql stable as $$ select (p_day::text || ' ' || p_time)::timestamp at time zone 'Asia/Kolkata' $$;
create or replace function test.slt_book(n int, p_at timestamptz, p_key text) returns jsonb language sql as $$
  select public.demo_book(test.slt_lead(n), (select code from public.crm_services where is_active order by sort_order limit 1), 'hi', 'Asia/Kolkata', p_at, 'slt-key-' || p_key || '-' || n, '{}'::jsonb, null, false) $$;
create or replace function test.slt_demo(n int) returns public.ba_demos language sql stable security definer as $$
  select d from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.lead_id = test.slt_lead(n) order by d.created_at desc limit 1 $$;
create or replace function test.slt_free(p_ba text, p_at timestamptz) returns boolean language sql stable security definer as $$ select private.demo_ba_free(test.id(p_ba), p_at, p_at + interval '1 hour') $$;
create or replace function test.slt_meeting(n int) returns public.meetings language sql stable security definer as $$ select m from public.meetings m where m.source_id = (test.slt_demo(n)).id $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
create temp table t (k text primary key, v text); grant all on t to authenticated;

\echo '   hours: the company default, then their own; before 10, after 6, Sunday, night'
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '08:00')) and test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '20:30')), 'nothing set: before 10 and after 6 are open (the company default, a setting)');
select test.check(not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '07:00')) and not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '21:30')), 'and it ends where the default ends');
select test.check(not test.slt_free('slt_ba1', test.slt_at(test.slt_day(true), '12:00')), 'nobody is available on a Sunday without having said so');
select test.login('slt_tc');
select test.must_fail(format('select test.slt_book(1, %L, ''sun0'')', test.slt_at(test.slt_day(true), '12:00')), 'nobody opened Sunday: no booking', 'just taken');
select test.login('slt_ba1');
select test.check(ba_availability_get(current_date, current_date) -> 'defaults' = '{"start":"08:00","end":"22:00","weekdays":[1,2,3,4,5,6]}'::jsonb and (ba_availability_get(current_date, current_date) ->> 'defaultHours')::boolean, 'the page says which default applies');
select ba_availability_weekly_save('[{"weekday":0,"start":"11:00","end":"13:00"},{"weekday":0,"start":"16:00","end":"24:00"},{"weekday":1,"start":"00:00","end":"24:00"},{"weekday":2,"start":"06:00","end":"24:00"},{"weekday":3,"start":"06:00","end":"12:00"},{"weekday":3,"start":"12:00","end":"24:00"},{"weekday":4,"start":"06:00","end":"24:00"},{"weekday":5,"start":"06:00","end":"24:00"},{"weekday":6,"start":"06:00","end":"24:00"}]'::jsonb);
select test.must_fail($$select ba_availability_weekly_save('[]'::jsonb)$$, 'an empty week would quietly mean the default hours: refused', 'at least one day');
reset role;
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(true), '12:00')) and test.slt_free('slt_ba1', test.slt_at(test.slt_day(true), '16:00')) and not test.slt_free('slt_ba1', test.slt_at(test.slt_day(true), '12:30')), 'two ranges on Sunday, nothing between them');
select test.check(not test.slt_free('slt_ba2', test.slt_at(test.slt_day(true), '12:00')), 'only for the one who opened it');
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(true), '23:30')), 'past midnight, when both days are open (Sunday until 24:00, Monday from 0:00)');
select test.check(not test.slt_free('slt_ba1', test.slt_at((select d::date from generate_series(current_date + 2, current_date + 9, interval '1 day') d where extract(dow from d) = 2 order by d limit 1), '23:30')), 'not when the next day opens later');
select test.check(private.demo_ba_free(test.id('slt_ba1'), test.slt_at(w, '11:30'), test.slt_at(w, '12:30')), 'two ranges that touch are one')
  from (select d::date as w from generate_series(current_date + 2, current_date + 9, interval '1 day') d where extract(dow from d) = 3 order by d limit 1) x where not exists (select 1 from office_holidays h where h.day = x.w);
select test.login('slt_tc');
insert into t select 'sun', test.slt_book(1, test.slt_at(test.slt_day(true), '12:00'), 'sun')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from t where k = 'sun') = test.id('slt_ba1')::text, 'a Sunday demo goes to the Business Associate who opened Sunday');
select test.check((test.slt_book(2, test.slt_at(test.slt_day(false), '07:00'), 'early') -> 'businessAssociate' ->> 'id') = test.id('slt_ba1')::text, 'a demo at 7 in the morning, with the one who is open then');
select test.check((test.slt_book(3, test.slt_at(test.slt_day(false), '21:00'), 'late') ->> 'status') = 'SCHEDULED', 'and one at 9 in the evening');
select test.check(jsonb_array_length(demo_slots(test.slt_lead(4), :'svc', 'hi', 'Asia/Kolkata', test.slt_day(false), test.slt_day(false), '{}'::jsonb, 96) -> 'slots') > 30, 'a whole day of times can be offered');
create or replace function pg_temp.nextq() returns timestamptz language sql as $$ select to_timestamp(ceil(extract(epoch from now()) / 900) * 900) $$;
select test.check(not test.slt_free('slt_ba1', pg_temp.nextq()) or (select min((s ->> 'start')::timestamptz) from jsonb_array_elements(demo_slots(test.slt_lead(4), :'svc', 'hi', 'Asia/Kolkata', null, null, '{}'::jsonb, 5) -> 'slots') s) = pg_temp.nextq(), 'when someone is free now, the next quarter of an hour is offered');
select test.must_fail(format('select test.slt_book(4, %L, ''past'')', now() - interval '20 minutes'), 'a time that has passed is refused', 'times offered');
select test.check((demo_book_for_ba(test.slt_lead(5), :'svc', 'hi', 'Asia/Kolkata', test.slt_at(test.slt_day(false, 1), '15:00'), 'slt-key-chosen', test.id('slt_ba2')) -> 'businessAssociate' ->> 'id') = test.id('slt_ba1')::text,
  'a Business Associate chosen by a Telecaller is not used: the allocation decides');

\echo '   date hours, extra hours, blocks; the booking screens follow at once'
select test.login('slt_ba2');
select ba_availability_block_save(null, jsonb_build_object('kind', 'EXTRA', 'startsAt', test.slt_at(test.slt_day(false), '22:00'), 'endsAt', test.slt_at(test.slt_day(false), '23:30')));
insert into t select 'blk', ba_availability_block_save(null, jsonb_build_object('kind', 'BLOCKED', 'startsAt', test.slt_at(test.slt_day(false), '09:00'), 'endsAt', test.slt_at(test.slt_day(false), '10:00'))) ->> 'id';
select test.must_fail($$select ba_availability_block_save(null, '{"kind":"EXTRA","recurring":true,"weekday":1,"startTime":"20:00","endTime":"21:00"}'::jsonb)$$, 'extra hours are for a date', 'working hours');
reset role;
select test.check(test.slt_free('slt_ba2', test.slt_at(test.slt_day(false), '22:15')) and test.slt_free('slt_ba2', test.slt_at(test.slt_day(false), '21:30')) and test.slt_free('slt_ba2', test.slt_at(test.slt_day(false), '11:00')),
  'extra hours come on top of the usual ones and join them');
select test.check(not test.slt_free('slt_ba2', test.slt_at(test.slt_day(false), '09:15')), 'a blocked time is not offered');
select test.login('slt_ba2');
select ba_availability_block_delete((select v::uuid from t where k = 'blk'));
reset role;
select test.check(test.slt_free('slt_ba2', test.slt_at(test.slt_day(false), '09:15')), 'released, it is offered again');

\echo '   held early with Start and End: the booked time is free, the history stays'
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc, connected_at) values (test.id('slt_ba1'), 'ba1@example.com', 'v1:x:y:z', now() - interval '9 days'), (test.id('slt_ba2'), 'ba2@example.com', 'v1:x:y:z', now() - interval '9 days');
create or replace function test.slt_synced(n int, p_event text) returns void language sql security definer as $$
  update public.meetings set google_event_id = p_event, google_calendar_id = 'primary', google_owner_id = host_id, google_sync_status = 'SYNCED', google_synced_at = now(), meet_link = 'https://meet.google.com/' || p_event where source_id = (test.slt_demo(n)).id $$;
grant execute on function test.slt_synced(int, text) to authenticated;
select test.slt_synced(5, 'aaa-aaaa-aaa'); select test.slt_synced(1, 'bbb-bbbb-bbb'); select test.slt_synced(2, 'ccc-cccc-ccc'); select test.slt_synced(3, 'ddd-dddd-ddd');
select test.check(not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 1), '15:00')), 'the booked time is taken');
select test.login('slt_ba1');
select demo_start((test.slt_demo(5)).id);
reset role;
select test.check(not private.demo_ba_free(test.id('slt_ba1'), now() + interval '5 minutes', now() + interval '20 minutes'), 'while it is being held, this moment is taken');
select test.check(not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 1), '15:00')), 'and the booked time too: started is not finished');
select test.login('slt_ba1');
select demo_end((test.slt_demo(5)).id, true, true, 'Went well');
reset role;
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 1), '15:00')), 'completed two days early: the booked time is free');
select test.check((test.slt_demo(5)).starts_at = test.slt_at(test.slt_day(false, 1), '15:00') and ((test.slt_demo(5)).held_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date and (test.slt_demo(5)).status = 'COMPLETED',
  'the booked date and the actual date are both kept, and it stays completed');
select test.check((test.slt_meeting(5)).starts_at <= now() and (test.slt_meeting(5)).status = 'COMPLETED' and (test.slt_meeting(5)).google_sync_status = 'PENDING' and (test.slt_meeting(5)).google_event_id = 'aaa-aaaa-aaa', 'its calendar entry moves to today and waits for Google');
select test.check(not exists (select 1 from meeting_events e where e.meeting_id = (test.slt_meeting(5)).id and e.kind = 'RESCHEDULED'), 'which is not a reschedule');
select mtg_enqueue_reminders();
select test.check(not exists (select 1 from meeting_reminders r where r.meeting_id = (test.slt_meeting(5)).id), 'no reminder for it');
select test.login('slt_ba1');
select test.check(not exists (select 1 from jsonb_array_elements(demo_day() -> 'upcoming') x where x ->> 'id' = (test.slt_demo(5)).id::text) and (select count(*) from jsonb_array_elements(demo_day() -> 'items') x where x ->> 'id' = (test.slt_demo(5)).id::text) = 1, 'on today''s list once, not in the upcoming ones');
select test.check((demo_day(test.slt_day(false, 1)) -> 'items')::text !~ (test.slt_demo(5)).id::text, 'nor on the booked day');
select test.login('slt_tc');
select test.check((test.slt_book(6, test.slt_at(test.slt_day(false, 1), '15:00'), 'again') ->> 'status') = 'SCHEDULED', 'another client takes the freed time');
select test.must_fail(format('select test.slt_book(7, %L, ''dbl'')', test.slt_at(test.slt_day(false), '07:00')), 'a time that is taken is not booked twice', 'just taken');

\echo '   held early by the Meeting Assistant''s record, whatever became of the transcript'
select test.slt_book(8, test.slt_at(test.slt_day(false, 2), '10:00'), 'riddhi');
reset role;
select test.slt_synced(8, 'eee-eeee-eee');
insert into meet_sessions (demo_id, ba_id, meeting_id, google_event_id, meeting_code, client_name, scheduled_start, scheduled_end, meeting_status, joined_at, client_joined_at, last_seen_at, consent_at)
select d.id, d.assigned_to, (test.slt_meeting(8)).id, 'eee-eeee-eee', 'eee-eeee-eee', 'SLT Lead 8', d.starts_at, d.ends_at, 'IN_PROGRESS', now() - interval '7 minutes', now() - interval '2 minutes', now(), now() from test.slt_demo(8) d;
create temp table ses as select id from meet_sessions where demo_id = (test.slt_demo(8)).id;
create or replace function pg_temp.fin(p jsonb) returns jsonb language sql as $$ select public.meet_sessions_finish((select id from ses), jsonb_build_object('joinedAt', now() - interval '7 minutes', 'endedAt', now(), 'connectedSeconds', 420, 'waitingSeconds', 300,
  'interactionSeconds', 120, 'presenceKnown', true, 'clientJoinedAt', now() - interval '2 minutes', 'lastSeenAt', now()) || p) $$;
select pg_temp.fin('{"final":false}');
select test.check((test.slt_demo(8)).status = 'SCHEDULED', 'the transcription alone stopping completes nothing');
select pg_temp.fin('{"final":true,"clientJoinedAt":null,"transcript":null}');
select test.check((test.slt_demo(8)).status = 'SCHEDULED', 'nor does a meeting nobody else came to');
update meet_sessions set finalised_at = null, ended_at = null, client_joined_at = now() - interval '2 minutes' where id = (select id from ses);
select pg_temp.fin('{"final":true,"transcript":"[10:40] SLT Lead 8: hello","error":"The summary could not be written."}');
select test.check((test.slt_demo(8)).status = 'COMPLETED' and (test.slt_demo(8)).held_at between now() - interval '8 minutes' and now() - interval '6 minutes' and (select summary_status = 'FAILED' and transcript_status = 'SYNCHRONISED' and connected_seconds = 420 and waiting_seconds = 300 and interaction_seconds = 120 from meet_sessions where id = (select id from ses)),
  'the meeting is over and its summary failed: completed all the same, with the measured times');
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 2), '10:00')) and test.slt_free('slt_ba2', test.slt_at(test.slt_day(false, 2), '10:00')), 'the booked time is free');
select test.check((select count(*) from notifications where type = 'BA_DEMO_HELD_EARLY' and entity_id = (test.slt_demo(8)).id) = 1, 'the Business Associate is told once');
select pg_temp.fin('{"final":true,"transcript":"[10:40] SLT Lead 8: hello again","generated":{"summary":"Asked for a price.","engineVersion":"t","details":{}}}');
select test.check((select summary_status = 'GENERATED' and summary_id is not null from meet_sessions where id = (select id from ses)) and (select count(*) from ba_demo_events where demo_id = (test.slt_demo(8)).id and kind = 'COMPLETED') = 1, 'the summary written later is kept, and nothing is completed twice');
create temp table keep as select (select to_jsonb(s) - 'updated_at' from meet_sessions s where s.id = (select id from ses)) as s, (select to_jsonb(x) - 'updated_at' from transcript_summaries x where x.demo_id = (test.slt_demo(8)).id) as x;

\echo '   the day it took place, everywhere, once'
select test.login('slt_ba1');
create or replace function pg_temp.d() returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
select test.check((select count(*) from jsonb_array_elements(meet_activity_list(jsonb_build_object('from', pg_temp.d(), 'to', pg_temp.d())) -> 'items') i where i ->> 'demoId' = (test.slt_demo(8)).id::text and (i ->> 'scheduledStart')::timestamptz = test.slt_at(test.slt_day(false, 2), '10:00') and (i ->> 'seconds')::int = 420) = 1,
  'Meeting activity: today, with the booked date and the measured length');
select test.check(meet_activity_list(jsonb_build_object('from', test.slt_day(false, 2), 'to', test.slt_day(false, 2)))::text !~ (test.slt_demo(8)).id::text, 'not on the booked date');
select test.check((meet_activity_list(jsonb_build_object('from', pg_temp.d(), 'to', pg_temp.d() + 13)) ->> 'total')::int = (select count(distinct i ->> 'demoId') from jsonb_array_elements(meet_activity_list(jsonb_build_object('from', pg_temp.d(), 'to', pg_temp.d() + 13, 'pageSize', 50)) -> 'items') i), 'over a long period each meeting is there once');
select test.check((ba_demo_report(pg_temp.d(), pg_temp.d()) -> 'summary' ->> 'demosConducted')::int = 2 and (ba_demo_report(test.slt_day(false, 1), test.slt_day(false, 2)) -> 'summary' ->> 'demosConducted')::int = 0, 'the daily report counts both early demos today and none on the booked days');
select test.check((ba_demo_board('TODAY') ->> 'total')::int = 2 and (ba_demo_board('UPCOMING') -> 'items')::text !~ (test.slt_demo(8)).id::text and (ba_demo_board('COMPLETED') -> 'items')::text ~ (test.slt_demo(8)).id::text, 'the Demos page: today and completed, not upcoming');
select test.check((ba_demos_list(now() - interval '1 day', now() + interval '1 minute', 'COMPLETED') -> 0 ->> 'heldAt') is not null, 'the schedule carries the actual time');
select test.login('slt_tc');
select test.check((telecaller_appointo_list(p_from => pg_temp.d(), p_to => pg_temp.d()) -> 'items')::text ~ (test.slt_demo(8)).id::text, 'the Telecaller''s appointments of today');
reset role;
select test.check((private.perf_employee(test.id('slt_ba1'), 'BUSINESS_ASSOCIATE', pg_temp.d(), pg_temp.d()) ->> 'demosGiven')::int = 2 and (private.perf_employee(test.id('slt_ba1'), 'BUSINESS_ASSOCIATE', pg_temp.d() + 1, pg_temp.d() + 13) ->> 'demosGiven')::int = 0, 'the performance report: today only');
update ba_capacity set max_demos_per_day = 1 where ba_id = test.id('slt_ba1');
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 2), '10:00')), 'a demo held early does not use up the booked day''s limit');
update ba_capacity set max_demos_per_day = 6 where ba_id = test.id('slt_ba1');

\echo '   how long it really took'
select test.check((test.slt_demo(8)).held_seconds = 420 and (test.slt_demo(8)).held_until = (select ended_at from meet_sessions where id = (select id from ses)), 'the measured seven minutes');
-- like a demo whose End Demo was pressed hours after the meeting
update ba_demos set started_at = held_at - interval '1 minute', ended_at = held_at + interval '148 minutes' where id = (test.slt_demo(8)).id;
select test.check((select held_seconds from private.ba_demo_live(array[test.id('slt_ba1')], pg_temp.d(), pg_temp.d()) where demo_id = (test.slt_demo(8)).id) = 420 and (private.demo_notes_row(test.slt_demo(8)) ->> 'durationSeconds')::int = 420
  and (private.ba_demo_summary(test.id('slt_ba1'), pg_temp.d(), pg_temp.d()) ->> 'durationSeconds')::int = 420, 'End Demo pressed hours later: the daily report, the notes and the summary still count seven minutes');
select test.check((test.slt_meeting(8)).ends_at < (test.slt_meeting(8)).starts_at + interval '20 minutes' and (test.slt_demo(8)).ended_at > (test.slt_demo(8)).held_until + interval '2 hours', 'and the calendar entry is not hours long; the tapped time is kept');
select test.check((test.slt_demo(5)).held_seconds is null and (test.slt_demo(5)).held_at is not null, 'nobody measured it: no length is made up');
insert into demo_meeting_notes (demo_id) values ((test.slt_demo(5)).id) on conflict do nothing;
update demo_meeting_notes set actual_start = now() - interval '30 minutes', actual_end = now() - interval '10 minutes', duration_seconds = 1200 where demo_id = (test.slt_demo(5)).id;
select test.check((test.slt_demo(5)).held_seconds = 1200, 'Google''s record, when it comes later, is used');

\echo '   deleted in Google Calendar'
create temp table due as select demo_calendar_due(10) as v;
select test.check((select jsonb_array_length(e -> 'events') from due, jsonb_array_elements(v) e where e ->> 'profileId' = test.id('slt_ba1')::text) = 3, 'the calendar is compared for the demos still to come, not for the completed ones');
select test.check(demo_calendar_due(10) = '[]'::jsonb and demo_calendar_due(10, array[test.id('slt_ba1')], 60) = '[]'::jsonb, 'not twice within minutes');
create or replace function pg_temp.del(n int, ev text, proof text default 'CANCELLED', who text default 'slt_ba1') returns text language sql as $$ select public.demo_event_deleted((test.slt_meeting(n)).id, ev, test.id(who), proof) $$;
select test.check(pg_temp.del(2, 'zzz') = 'STALE' and pg_temp.del(2, 'ccc-cccc-ccc', 'CANCELLED', 'slt_ba2') = 'STALE' and (test.slt_demo(2)).status = 'SCHEDULED', 'another event, or somebody who is not the organiser: nothing happens');
select test.must_fail($$select demo_event_deleted((test.slt_meeting(2)).id, 'ccc-cccc-ccc', test.id('slt_ba1'), 'TIMEOUT')$$, 'an answer that proves nothing is refused', 'how Google answered');
update google_calendar_connections set connected_at = now() + interval '1 second' where profile_id = test.id('slt_ba1');
select test.check(pg_temp.del(2, 'ccc-cccc-ccc', 'MISSING') = 'UNCONFIRMED' and (test.slt_demo(2)).status = 'SCHEDULED', 'unknown to a Google account connected since: not a deletion');
update google_calendar_connections set connected_at = now() - interval '9 days', status = 'NEEDS_RECONNECT' where profile_id = test.id('slt_ba1');
select test.check(pg_temp.del(2, 'ccc-cccc-ccc', 'MISSING') = 'UNCONFIRMED', 'nor while the account is disconnected');
update google_calendar_connections set status = 'CONNECTED' where profile_id = test.id('slt_ba1');
select demo_calendar_checked(test.id('slt_ba1'), 'Google could not be reached');
select test.check((test.slt_demo(2)).status = 'SCHEDULED' and (select error from demo_calendar_checks where profile_id = test.id('slt_ba1')) = 'Google could not be reached', 'a failed comparison is written down and changes no demo');
select test.check(pg_temp.del(2, 'ccc-cccc-ccc') = 'RELEASED', 'deleted by the organiser');
select test.check((test.slt_demo(2)).status = 'CANCELLED' and test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '07:00')), 'the demo is cancelled and the time is free');
select test.check((test.slt_meeting(2)).status = 'CANCELLED' and (test.slt_meeting(2)).google_event_id is null and (select data ->> 'by' from ba_demo_events where demo_id = (test.slt_demo(2)).id and kind = 'CANCELLED') = 'GOOGLE_CALENDAR'
  and (select count(*) from notifications where type = 'BA_DEMO_CALENDAR_DELETED' and entity_id = (test.slt_demo(2)).id) = 1, 'the history says why, and the Business Associate is told');
select test.check(pg_temp.del(2, 'ccc-cccc-ccc') = 'STALE', 'reported again: nothing more');
select test.check(pg_temp.del(8, 'eee-eeee-eee') = 'KEPT', 'a completed demo is kept');
select test.check((test.slt_demo(8)).status = 'COMPLETED', 'deleted after the demo was completed: it stays completed');
select test.check((select s from keep) = (select to_jsonb(s) - 'updated_at' from meet_sessions s where s.id = (select id from ses)) and (select x from keep) = (select to_jsonb(x) - 'updated_at' from transcript_summaries x where x.demo_id = (test.slt_demo(8)).id), 'and its meeting record, transcript and summary are unchanged to the letter');
select test.login('slt_tc');
select test.check((test.slt_book(7, test.slt_at(test.slt_day(false), '07:00'), 'freed') ->> 'status') = 'SCHEDULED', 'the freed time is booked by someone else');
reset role;
select test.login('slt_ba1');
select ba_demo_save((test.slt_demo(3)).id, null, jsonb_build_object('startsAt', test.slt_at(test.slt_day(false), '19:00'), 'endsAt', test.slt_at(test.slt_day(false), '19:45')));
reset role;
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '21:00')) and not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '19:00')), 'moved: the old time is free, the new one taken');
select test.check(pg_temp.del(3, 'ddd-dddd-ddd') = 'RECREATE', 'deleted in Google before the CRM''s new time reached it: the demo stays, and its new time gets a new event');
select test.check((test.slt_demo(3)).status = 'RESCHEDULED', 'it is still booked');
select test.check(jsonb_array_length(demo_calendar_strays(test.id('slt_ba1'), jsonb_build_array(jsonb_build_object('meetingId', 'not-a-uuid', 'eventId', 'x'), jsonb_build_object('meetingId', gen_random_uuid(), 'eventId', 'x')))) = 0, 'an event that is not one of our demos is never touched');
update meetings set google_sync_status = 'SYNCED' where source_id = (test.slt_demo(1)).id;
set session_replication_role = replica; update meetings set updated_at = now() - interval '10 minutes' where source_id = (test.slt_demo(1)).id; set session_replication_role = origin;
select test.check(demo_calendar_strays(test.id('slt_ba1'), jsonb_build_array(jsonb_build_object('meetingId', (test.slt_meeting(1)).id, 'eventId', 'bbb-bbbb-bbb'), jsonb_build_object('meetingId', (test.slt_meeting(1)).id, 'eventId', 'copy'))) = jsonb_build_array(jsonb_build_object('meetingId', (test.slt_meeting(1)).id, 'eventId', 'copy')), 'a second copy is found, the demo''s own event is not');

\echo '   given to somebody else, and cancelled in the CRM'
update meetings set google_event_id = 'bbb-bbbb-bbb', google_owner_id = host_id, google_calendar_id = 'primary', google_sync_status = 'SYNCED' where source_id = (test.slt_demo(1)).id;
update ba_demos set assigned_to = test.id('slt_ba2') where id = (test.slt_demo(1)).id;
select test.check(test.slt_free('slt_ba1', (test.slt_demo(1)).starts_at) and exists (select 1 from meeting_stale_events where event_id = 'bbb-bbbb-bbb' and owner_id = test.id('slt_ba1')), 'given to another: the first one is free, and the event leaves their calendar');
select test.slt_synced(7, 'fff-ffff-fff');
select test.login('slt_ba1');
select ba_demo_status((test.slt_demo(7)).id, 'CANCELLED', null, null);
reset role;
select test.check(test.slt_free('slt_ba1', test.slt_at(test.slt_day(false), '07:00')) and (test.slt_meeting(7)).google_sync_status = 'PENDING' and (test.slt_meeting(7)).google_event_id = 'fff-ffff-fff', 'cancelled in the CRM: free at once, and its event waits to be removed');

\echo '   what was left behind: found, corrected once, nothing else touched'
select test.login('slt_tc');
select test.slt_book(9, test.slt_at(test.slt_day(false, 3), '10:00'), 'old1'); select test.slt_book(10, test.slt_at(test.slt_day(false, 3), '12:00'), 'old2'); select test.slt_book(11, test.slt_at(test.slt_day(false, 3), '14:00'), 'old3');
reset role;
select test.slt_synced(9, 'ggg-gggg-ggg'); select test.slt_synced(10, 'hhh-hhhh-hhh');
insert into meet_sessions (demo_id, ba_id, meeting_id, meeting_code, client_name, scheduled_start, scheduled_end, meeting_status, joined_at, client_joined_at, ended_at, finalised_at, connected_seconds, transcript_status, summary_status)
select d.id, d.assigned_to, (test.slt_meeting(9)).id, 'ggg-gggg-ggg', 'SLT Lead 9', d.starts_at, d.ends_at, 'COMPLETED', now() - interval '2 hours', now() - interval '115 minutes', now() - interval '113 minutes', now() - interval '110 minutes', 420, 'PARTIAL', 'PENDING' from test.slt_demo(9) d;
set session_replication_role = replica;
update ba_demos set status = 'COMPLETED', started_at = now() - interval '1 hour', ended_at = now() - interval '50 minutes', held_at = now() - interval '1 hour' where id = (test.slt_demo(10)).id;
update ba_demos set status = 'CANCELLED' where id = (test.slt_demo(11)).id;
set session_replication_role = origin;
select test.check(not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 3), '10:00')) and not test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 3), '12:00')), 'as they were left: the times are taken');
create temp table rec as select * from demo_reservations_reconcile(false, 'SLT Shop');
select test.check((select array_agg(problem order by client) from rec) = array['COMPLETED_EARLY_STILL_IN_CALENDAR', 'CANCELLED_STILL_OCCUPIED', 'HELD_EARLY_STILL_BOOKED'], 'the three are listed')
  from (select 1) z;
select test.check((test.slt_demo(9)).status = 'SCHEDULED', 'listing changes nothing');
create temp table others as select md5(string_agg(d::text, '|' order by d.id)) as h from ba_demos d where d.id not in ((test.slt_demo(9)).id, (test.slt_demo(10)).id, (test.slt_demo(11)).id);
select count(*) from demo_reservations_reconcile(true, 'SLT Shop');
select test.check((test.slt_demo(9)).status = 'COMPLETED' and test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 3), '10:00')) and test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 3), '12:00')) and test.slt_free('slt_ba1', test.slt_at(test.slt_day(false, 3), '14:00'))
  and test.slt_free('slt_ba2', test.slt_at(test.slt_day(false, 3), '14:00')), 'corrected: all three times are free');
select test.check((select transcript_status = 'PARTIAL' and summary_status = 'PENDING' and connected_seconds = 420 from meet_sessions where demo_id = (test.slt_demo(9)).id), 'the partial transcript and the waiting summary are as they were');
select test.check((select count(*) from demo_reservations_reconcile(true, 'SLT Shop')) = 0, 'a second run finds nothing');
select test.check((select h from others) = (select md5(string_agg(d::text, '|' order by d.id)) from ba_demos d where d.id not in ((test.slt_demo(9)).id, (test.slt_demo(10)).id, (test.slt_demo(11)).id)), 'no other demo was changed');

\echo '   refused'
select test.login('slt_ba1');
set role authenticated;
select test.must_fail($$select demo_event_deleted(gen_random_uuid(), 'x', gen_random_uuid(), 'CANCELLED')$$, 'the browser cannot say an event was deleted', 'permission denied');
select test.must_fail($$select * from demo_reservations_reconcile(true)$$, 'nor run the repair', 'permission denied');
select test.must_fail($$select * from demo_calendar_checks$$, 'nor read the calendar checks', 'permission denied');
select test.must_fail($$select demo_settings_save('{"defaultHours":{"start":"00:00","end":"24:00"}}'::jsonb)$$, 'nor change the company''s default hours', 'Only the CEO or the MD');
reset role;
select test.login('sa');
select test.must_fail($$select demo_settings_save('{"defaultHours":{"start":"20:00","end":"10:00"}}'::jsonb)$$, 'the default ends after it starts', 'out of range');
select test.check(demo_settings_save('{"defaultHours":{"start":"07:00","end":"23:00","weekdays":[1,2,3,4,5,6,0]}}'::jsonb) -> 'defaultHours' = '{"start":"07:00","end":"23:00","weekdays":[0,1,2,3,4,5,6]}'::jsonb, 'the MD changes them, also to include Sunday');
select set_config('request.jwt.claims', '', false);
update demo_settings set min_notice_minutes = w.min_notice_minutes, slot_grid_minutes = w.slot_grid_minutes, search_horizon_days = w.search_horizon_days, default_start = '08:00', default_end = '22:00', default_weekdays = '{1,2,3,4,5,6}' from slt_was w where id;
update ba_product_skills set active = false where ba_id in (test.id('slt_ba1'), test.id('slt_ba2'));
delete from google_calendar_connections where profile_id in (test.id('slt_ba1'), test.id('slt_ba2')); delete from demo_calendar_checks;
\echo '=== APPOINTO SLOTS TESTS PASSED ==='
