-- =============================================================================
-- Demo pipeline, phase 3 (migration 20270317000100): Start / End, client and BA no-shows, hand back, the 5-minute run (running long ->
-- prompt, hand over, re-match to a free BA at the same time, or tell the client it starts late), suggested demo lengths.
-- Runs after demo_pipeline_test.sql (its people dm_*). The BAs are put in a time zone where it is now the middle of the day, so the
-- test does not depend on when it runs. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 151. Demo pipeline: during the demo'
reset role;
\i supabase/migrations/20270317000100_demo_pipeline_runtime.sql
\i supabase/migrations/20270317000100_demo_pipeline_runtime.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

-- a time zone where it is now between 10:00 and 13:00, every day 06:00-23:00 working hours, room for 10 demos a day
create temp table rt (k text primary key, v text);
grant all on rt to authenticated;
insert into rt select 'tz', (select name from pg_timezone_names where name ~ '^(Etc/GMT|Asia/|Europe/|America/|Pacific/|Africa/)' and name !~ 'posix|right'
                              and extract(hour from now() at time zone name) between 10 and 12 order by name limit 1);
set session_replication_role = replica;
delete from ba_demo_events where demo_id in (select d.id from ba_demos d where d.assigned_to in (select id from test.users where name like 'dm_ba%'));
delete from meetings where host_id in (select id from test.users where name like 'dm_ba%');
delete from ba_demos where assigned_to in (select id from test.users where name like 'dm_ba%');
delete from leave_requests where employee_id in (select id from test.users where name like 'dm_ba%');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name = 'DM Runtime Lead');
delete from ba_contacts where lead_id in (select id from customers where name = 'DM Runtime Lead');
delete from customers where name = 'DM Runtime Lead';
delete from office_holidays where day = (now() at time zone (select v from rt where k = 'tz'))::date;
set session_replication_role = origin;
update staff_locale set timezone = (select v from rt where k = 'tz') where profile_id in (select id from test.users where name like 'dm_ba%');
delete from meeting_availability where host_id in (select id from test.users where name like 'dm_ba%');
insert into meeting_availability (host_id, weekday, start_time, end_time)
  select u.id, w, time '06:00', time '23:00' from test.users u cross join generate_series(0, 6) w where u.name like 'dm_ba%';
insert into ba_capacity (ba_id, max_demos_per_day) select id, 10 from test.users where name like 'dm_ba%'
  on conflict (ba_id) do update set max_demos_per_day = 10, min_gap_minutes = 0;
select code as rt_svc from crm_services where is_active order by sort_order limit 1 \gset
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'rt_svc', 30, 0)
  on conflict (service_code) do update set duration_minutes = 30, buffer_minutes = 0;
update demo_settings set overrun_warning_minutes = 10 where id;
-- a client with an e-mail, through a contact of the Hindi BA
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status)
  values ('DM Runtime Lead', 'Runtime Co', 'runtime.client@example.com', '+919800000201', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to)
  select id, department_id, team_id, owner_id, test.id('dm_ba_hi') from customers where name = 'DM Runtime Lead';
create or replace function test.rt_demo(p_ba text, p_from_min integer, p_len integer, p_lang text, p_started_ago integer default null) returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, created_by, service_code, language, client_timezone, booked_by, booked_via, started_at)
  select c.id, 'RT demo ' || p_ba || ' ' || p_from_min, now() + make_interval(mins => p_from_min), now() + make_interval(mins => p_from_min + p_len), 'ONLINE', 'Google Meet',
         test.id(p_ba), test.id('dm_tc'), (select code from public.crm_services where is_active order by sort_order limit 1), p_lang, 'Asia/Kolkata', test.id('dm_tc'), 'PIPELINE',
         case when p_started_ago is not null then now() - make_interval(mins => p_started_ago) end
    from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'DM Runtime Lead'
  returning id $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   running long: the prompt, "I will make it", "hand over" -> re-matched'
insert into rt select 'a', test.rt_demo('dm_ba_en', -40, 35, 'en', 40);      -- running, planned to end 5 minutes ago
insert into rt select 'b', test.rt_demo('dm_ba_en', 8, 30, 'en');            -- the English BA's next demo, in 8 minutes
select test.check((select (private.demo_pipeline_tick() ->> 'prompted')::int) = 1, 'a demo running close to the BA''s next one: the BA is asked');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dm_ba_en') and type = 'BA_DEMO_RUNNING_LONG'), 'the BA gets "Running long?"');
select test.check(exists (select 1 from ba_demo_events where demo_id = (select v::uuid from rt where k = 'a') and kind = 'RUNNING_LONG'), 'and it is recorded');
select test.check((select (private.demo_pipeline_tick() ->> 'prompted')::int) = 0, 'asked once');
select test.login('dm_ba_en2');
select test.must_fail($$select demo_overrun_answer((select v::uuid from rt where k = 'a'), 'WILL_MAKE_IT')$$, 'only the demo''s BA answers', 'not found');
select test.login('dm_ba_en');
select test.check((demo_overrun_answer((select v::uuid from rt where k = 'a'), 'WILL_MAKE_IT') ->> 'overrunAnswer') = 'WILL_MAKE_IT', '"I''ll make it" keeps the next demo');
reset role;
update ba_demos set starts_at = now() + interval '3 minutes', ends_at = now() + interval '33 minutes' where id = (select v::uuid from rt where k = 'b');
insert into rt select 'tick_b', private.demo_pipeline_tick()::text;
select test.check((select (v::jsonb ->> 'rematched')::int from rt where k = 'tick_b') = 0 and (select assigned_to from ba_demos where id = (select v::uuid from rt where k = 'b')) = test.id('dm_ba_en'),
  'after "I''ll make it" nothing moves, even close to the start');
select test.login('dm_ba_en');
select test.check((demo_overrun_answer((select v::uuid from rt where k = 'a'), 'HAND_OVER') ->> 'nextHandedTo') is not null, '"Hand over" moves the next demo now');
reset role;
select test.check((select assigned_to <> test.id('dm_ba_en') and handed_back_from = test.id('dm_ba_en') and rematch_count = 1 from ba_demos where id = (select v::uuid from rt where k = 'b')),
  'the next demo goes to another free English speaker, at the same time');
select test.check(exists (select 1 from ba_demo_events where demo_id = (select v::uuid from rt where k = 'b') and kind = 'REMATCHED'), 'the re-match is recorded');
select test.check(exists (select 1 from meeting_mail_outbox o join meetings m on m.id = o.meeting_id where m.source_type = 'ba_demo' and m.source_id = (select v::uuid from rt where k = 'b')
                           and o.kind = 'HOST_CHANGED' and o.to_email = 'runtime.client@example.com'), 'the client is told the new BA''s name (same time, same link)');
select test.check((select host_id from meetings where source_type = 'ba_demo' and source_id = (select v::uuid from rt where k = 'b')) <> test.id('dm_ba_en'), 'the meeting moves to the new BA''s calendar');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dm_tc') and type = 'BA_DEMO_REASSIGNED'), 'the telecaller who booked it is told');

\echo '   no answer and nobody free: the client is told it starts late, once'
-- the re-matched demo above went to whichever English BA was less loaded (a tie in a fresh database): close it so it is nobody's "next demo" below
update ba_demos set status = 'CANCELLED' where id = (select v::uuid from rt where k = 'b');
insert into rt select 'c', test.rt_demo('dm_ba_en2', -50, 45, 'hi', 50);     -- running long
insert into rt select 'd', test.rt_demo('dm_ba_en2', 4, 30, 'hi');           -- next demo in 4 minutes, in Hindi
insert into rt select 'hi_busy', test.rt_demo('dm_ba_hi', 0, 40, 'hi');      -- the only Hindi speaker is busy then
insert into rt select 'tick_d', private.demo_pipeline_tick()::text;
select test.check((select (v::jsonb ->> 'lateNotices')::int from rt where k = 'tick_d') = 1, 'no answer 5 minutes before and nobody free: a late notice');
select test.check((select late_notice_sent_at is not null and assigned_to = test.id('dm_ba_en2') from ba_demos where id = (select v::uuid from rt where k = 'd')), 'the demo stays with its BA');
select test.check(exists (select 1 from meeting_mail_outbox o join meetings m on m.id = o.meeting_id where m.source_id = (select v::uuid from rt where k = 'd') and o.kind = 'RUNNING_LATE'),
  'the client gets "starts a little late" (with their private link to reschedule)');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dm_tc') and type = 'BA_DEMO_RUNNING_LATE'), 'the telecaller is told');
insert into rt select 'tick_d2', private.demo_pipeline_tick()::text;
select test.check((select (v::jsonb ->> 'lateNotices')::int from rt where k = 'tick_d2') = 0
  and (select count(*) = 1 from meeting_mail_outbox o join meetings m on m.id = o.meeting_id where m.source_id = (select v::uuid from rt where k = 'd') and o.kind = 'RUNNING_LATE'), 'told once');

\echo '   Start, End, no-shows'
insert into rt select 'e', test.rt_demo('dm_ba_hi', -20, 30, 'hi');          -- 20 minutes past its start, not started
insert into rt select 'tick_e', private.demo_pipeline_tick()::text;
select test.check((select (v::jsonb ->> 'baNoShows')::int from rt where k = 'tick_e') >= 1 and (select no_show from ba_demos where id = (select v::uuid from rt where k = 'e')) = 'BA',
  'not started 15 minutes after the start: a BA no-show');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dm_ba_hi') and type = 'BA_DEMO_NO_SHOW'), 'the BA is told');
insert into rt select 'f', test.rt_demo('dm_ba_hi', 90, 30, 'hi');
select test.login('dm_ba_hi');
select test.must_fail($$select demo_start((select v::uuid from rt where k = 'f'))$$, 'a demo cannot be started more than 15 minutes early', '15 minutes early');
select test.must_fail($$select demo_end((select v::uuid from rt where k = 'e'), true, true, 'x')$$, 'nor ended before it started', 'Start the demo first');
select test.check((demo_start((select v::uuid from rt where k = 'e')) ->> 'running')::boolean, 'the BA starts the demo');
select test.check((select no_show is null and started_at is not null from ba_demos where id = (select v::uuid from rt where k = 'e')), 'starting late clears the BA no-show');
select test.check((demo_end((select v::uuid from rt where k = 'e'), true, true, 'Client liked the WhatsApp catalogue') ->> 'status') = 'COMPLETED', 'the BA ends it as completed');
select test.check((select authorised_person_attended and ended_at is not null from ba_demos where id = (select v::uuid from rt where k = 'e')), 'with the authorised person present (the incentive rule)');
select test.must_fail($$select demo_end((select v::uuid from rt where k = 'e'), true, true, null)$$, 'ended once', 'ended already');
select test.must_fail($$select demo_client_no_show((select v::uuid from rt where k = 'f'))$$, 'a client is not absent before the start', 'only once the demo has started');
insert into rt select 'g', test.rt_demo('dm_ba_hi', -3, 30, 'hi');
select test.check((demo_client_no_show((select v::uuid from rt where k = 'g')) ->> 'noShow') = 'CLIENT', 'the BA marks the client absent');
select test.check((select status from ba_demos where id = (select v::uuid from rt where k = 'g')) = 'CANCELLED', 'the demo is closed (counted in the show rate)');
select test.login('dm_ba_en');
select test.must_fail($$select demo_start((select v::uuid from rt where k = 'f'))$$, 'another BA cannot touch it', 'not found');

\echo '   hand back before the start'
select test.login('dm_ba_hi');
select test.must_fail($$select demo_hand_back((select v::uuid from rt where k = 'f'), 'Doctor''s appointment')$$, 'nobody else speaks Hindi: handing back is refused, with why', 'No other Business Associate');
reset role;
update ba_demos set language = 'en' where id = (select v::uuid from rt where k = 'f');
select test.login('dm_ba_hi');
select test.check((demo_hand_back((select v::uuid from rt where k = 'f'), 'Doctor''s appointment') -> 'businessAssociate' ->> 'id') <> test.id('dm_ba_hi')::text, 'an English demo goes to a free English speaker');
select test.check(exists (select 1 from ba_demo_events where demo_id = (select v::uuid from rt where k = 'f') and kind = 'HANDED_BACK' and data ->> 'reason' = 'Doctor''s appointment'), 'with the reason recorded');
select test.check(jsonb_array_length(demo_day() -> 'items') >= 2, 'the BA''s day lists their demos');

\echo '   suggested demo lengths, the run is the server''s'
reset role;
update ba_demos set status = 'COMPLETED', started_at = starts_at, ended_at = starts_at + make_interval(mins => m)
  from (values ('c', 30), ('a', 40), ('e', 40), ('hi_busy', 50)) v(k, m) where id = (select v::uuid from rt where rt.k = v.k);
select test.login('dm_ceo');
select test.check((select (p -> 'actual' ->> 'medianMinutes')::int = 40 and (p -> 'actual' ->> 'demos')::int >= 3 from jsonb_array_elements(demo_config() -> 'products') p where p ->> 'serviceCode' = :'rt_svc'),
  'the real demo lengths are suggested (median of the last 90 days)');
reset role;
select test.check(not has_function_privilege('authenticated', 'public.demo_pipeline_tick_run()', 'execute') and has_function_privilege('service_role', 'public.demo_pipeline_tick_run()', 'execute'),
  'only the server (service key) runs the 5-minute check');
\echo '=== ALL DEMO RUNTIME TESTS PASSED ==='
