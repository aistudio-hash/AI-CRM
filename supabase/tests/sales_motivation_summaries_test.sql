-- =============================================================================
-- Sales Motivation stage 5 (migration 20270614000100): push for every notice, and the daily reminder, weekly and monthly summaries.
-- Synthetic data only: department ss-a with a Sales team "Sales One" (Telecallers ss_tc and ss_tc2, Business Associate ss_ba, Sales Executive ss_ex, Team Lead
-- ss_tl) and a Support team (ss_sup). Dates are fixed in the past: Tuesday 26 May 2026 (the reminder), Monday 1 June 2026 (the weekly summary of 25 to 31 May and
-- the monthly summary of May: the 1st of the month is a Monday), Monday 8 June 2026 (the daily limit). The run takes its clock as an argument.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 146. Sales Motivation stage 5: push, the daily reminder, the weekly and the monthly summary'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql
\i supabase/migrations/20270609000200_sales_motivation_center.sql
\i supabase/migrations/20270613000100_sales_motivation_admin.sql
\i supabase/migrations/20270614000100_sales_motivation_summaries.sql
\i supabase/migrations/20270614000100_sales_motivation_summaries.sql

delete from notification_deliveries where profile_id in (select id from profiles where email like 'sms.%@example.com');
delete from push_subscriptions where endpoint like 'https://push.example.com/sms-%';
delete from sales_motivation_schedule_log where profile_id in (select id from profiles where email like 'sms.%@example.com');
delete from sales_motivation_points where profile_id in (select id from profiles where email like 'sms.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'sms.%@example.com');
delete from notifications where recipient_id in (select id from profiles where email like 'sms.%@example.com');
delete from lead_pitch_history where customer_id in (select id from customers where department_id in (select id from departments where slug = 'ss-a'));
delete from ba_demos where title = 'SMS demo';
delete from ba_contacts where assigned_to in (select id from profiles where email like 'sms.%@example.com');
delete from customers where department_id in (select id from departments where slug = 'ss-a');
delete from telecaller_targets where profile_id in (select id from profiles where email like 'sms.%@example.com');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMSTEST';
delete from auth.users where email like 'sms.%@example.com';
delete from test.users where name like 'ss\_%';
delete from teams where department_id in (select id from departments where slug = 'ss-a');
delete from departments where slug = 'ss-a';
-- (test data of other tests: removed, not ended, so no end date precedes a start date)
delete from sales_motivation_targets where effective_to is null;
update sales_motivation_settings set enabled = true, summaries_enabled = true, push_enabled = true, quiet_start = '21:00', quiet_end = '09:00', reminder_time = '17:30',
  daily_cap = 10, cooldown_minutes = 0;
insert into departments (slug, name) values ('ss-a', 'SMS Alpha');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('Sales One', 'SALES'), ('Support', 'SUPPORT')) t(n, dv) on d.slug = 'ss-a';

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.smsman(p_name text, p_role text, p_team text)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sms.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SMS ' || substr(p_name, 4)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ss-a', p_team))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.smsman('ss_tl', 'TEAM_HEAD', 'Sales One');
select test.service(); select test.smsman(n, 'TEAM_MEMBER', 'Sales One') from unnest(array['ss_tc', 'ss_tc2', 'ss_ba', 'ss_ex']) n;
select test.service(); select test.smsman('ss_sup', 'TEAM_MEMBER', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('ss_tc'), test.id('ss_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('ss_ba');

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
-- the notice a person got for an event kind on a day of the schedule (title and body), or null
-- The scheduled run works through at most 300 people per call (the Worker calls it again every few minutes), and the database of the full
-- suite holds more than that from earlier tests: run it until everybody has been seen, and add up what it wrote.
create or replace function test.smsrun(p_now timestamptz) returns jsonb language plpgsql as $$
declare r jsonb; t jsonb; n int;
begin
  r := public.sales_motivation_schedule_run(p_now);
  if r ? 'skipped' then return r; end if;
  for n in 1..5 loop
    t := public.sales_motivation_schedule_run(p_now);
    r := jsonb_build_object('reminders', (r->>'reminders')::int + (t->>'reminders')::int, 'weekly', (r->>'weekly')::int + (t->>'weekly')::int,
                            'monthly', (r->>'monthly')::int + (t->>'monthly')::int);
  end loop;
  return r;
end $$;
create or replace function test.smsnote(p_who text, p_kind text, p_day date) returns text language sql as $$
  select n.title || ' | ' || n.body from sales_motivation_events e join notifications n on n.id = e.notification_id
   where e.profile_id = test.id(p_who) and e.kind = p_kind and e.day = p_day $$;
create or replace function test.smsevent(p_who text, p_kind text, p_day date) returns text language sql as $$
  select e.status || coalesce(':' || e.suppressed_reason, '') from sales_motivation_events e where e.profile_id = test.id(p_who) and e.kind = p_kind and e.day = p_day $$;
create or replace function test.smslog(p_who text, p_job text, p_key text) returns text language sql as $$
  select outcome from sales_motivation_schedule_log where profile_id = test.id(p_who) and job = p_job and period_key = p_key $$;
create or replace function test.smsevents(p_kind text) returns integer language sql as $$
  select count(*)::int from sales_motivation_events e join profiles p on p.id = e.profile_id where e.kind = p_kind and p.email like 'sms.%@example.com' $$;
create or replace function test.smslead(p_name text, p_owner text) returns uuid language sql as $$
  insert into public.customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
  values (test.id(p_owner), test.team('ss-a', 'Sales One'), test.dept('ss-a'), p_name, '96' || lpad((random() * 99999999)::int::text, 8, '0'), 'LEAD') returning id $$;
create or replace function test.smsdemo(p_contact uuid, p_ba text, p_start timestamptz) returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, authorised_person_attended)
  values (p_contact, 'SMS demo', p_start, p_start + interval '1 hour', 'ONLINE', test.id(p_ba), 'COMPLETED', test.id(p_ba), true) returning id $$;
grant execute on function test.smsnote(text, text, date), test.smsevent(text, text, date), test.smslog(text, text, text), test.smsevents(text) to authenticated, service_role;
grant execute on function test.smslead(text, text), test.smsdemo(uuid, text, timestamptz) to service_role;

-- ---- the facts (all in May 2026 and the days around it, India time) ---------------------------------------------------------------------------
-- targets: Telecaller ss_tc 10 calls a day, ss_tc2 4; Business Associates 5 demos a day and 100000 of revenue a month; Sales Executives none
insert into telecaller_targets (scope_type, profile_id, daily_calls, effective_from) values
  ('EMPLOYEE', test.id('ss_tc'), 10, date '2026-01-01'), ('EMPLOYEE', test.id('ss_tc2'), 4, date '2026-01-01');
insert into sales_motivation_targets (sales_role, metric, daily_value, monthly_value, effective_from) values
  ('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 5, null, date '2026-01-01'), ('BUSINESS_ASSOCIATE', 'REVENUE', null, 100000, date '2026-01-01');

-- calls: ss_tc 4 on the 26th (a Tuesday), 5 on the 27th, 3 on the 12th; ss_tc2 5 on the 26th
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('SMS', 'CROCODIAL_TOKEN_SMSTEST', true, 'Asia/Kolkata');
create temp table smscc as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMSTEST';
grant select on smscc to authenticated, service_role;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
  select (select id from smscc), v.ext, v.n, test.id(v.n), test.dept('ss-a'), 'SALES', 'APPROVED', timestamptz '2026-01-01', timestamptz '2026-01-01'
    from (values (981, 'ss_tc'), (982, 'ss_tc2')) v(ext, n);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smscc), v.base + g, v.ext, '+91 98300' || lpad((v.base + g)::text, 5, '0'), 'outgoing', v.d + g * interval '1 minute', 70, true
    from (values (9100, 981, timestamptz '2026-05-26 11:00+05:30', 4), (9200, 981, timestamptz '2026-05-27 11:00+05:30', 5),
                 (9300, 981, timestamptz '2026-05-12 11:00+05:30', 3), (9400, 982, timestamptz '2026-05-26 11:00+05:30', 5)) v(base, ext, d, n),
         generate_series(1, v.n) g where g <= v.n;

-- demos of the Business Associate ss_ba: 2 on the 26th, 3 on the 28th, 1 on the 13th (all valid: completed, attended, no no-show)
create temp table smsl as select test.smslead('SMS lead ' || g, 'ss_ba') as id from generate_series(1, 3) g;
insert into ba_contacts (lead_id, department_id, assigned_to) select id, test.dept('ss-a'), test.id('ss_ba') from smsl;
create temp table smsc as select id from ba_contacts where assigned_to = test.id('ss_ba') order by id limit 1;
select test.smsdemo((select id from smsc), 'ss_ba', timestamptz '2026-05-26 10:00+05:30') union all select test.smsdemo((select id from smsc), 'ss_ba', timestamptz '2026-05-26 12:00+05:30')
union all select test.smsdemo((select id from smsc), 'ss_ba', timestamptz '2026-05-28 10:00+05:30') union all select test.smsdemo((select id from smsc), 'ss_ba', timestamptz '2026-05-28 12:00+05:30')
union all select test.smsdemo((select id from smsc), 'ss_ba', timestamptz '2026-05-28 15:00+05:30') union all select test.smsdemo((select id from smsc), 'ss_ba', timestamptz '2026-05-13 10:00+05:30');

-- a customer the Business Associate won on 20 May (50000), and one follow-up planned on the 26th for the Sales Executive ss_ex (not answered)
select test.service();
create temp table smsw as select test.smslead('SMS won', 'ss_ba') as id;
reset role; select set_config('request.jwt.claims', '', false);
update customers set deal_amount = 50000 where id = (select id from smsw);
update customers set lifecycle_stage = 'CUSTOMER' where id = (select id from smsw);
update customers set stage_changed_at = timestamptz '2026-05-20 11:00+05:30' where id = (select id from smsw);
select test.service();
create temp table smsf as select test.smslead('SMS follow-up', 'ss_ex') as id;
reset role; select set_config('request.jwt.claims', '', false);
insert into lead_pitch_history (customer_id, pitched_at, follow_up_at, customer_response, created_at)
  select id, timestamptz '2026-05-24 10:00+05:30', timestamptz '2026-05-26 12:00+05:30', 'first pitch', timestamptz '2026-05-24 10:00+05:30' from smsf;

-- points in the weeks (the engine gave the demos theirs; these two are added by hand): ss_tc 20 on 27 May
insert into sales_motivation_points (profile_id, rule_code, day, points, reason, dedupe_key) values
  (test.id('ss_tc'), 'DAILY_CALL_TARGET', date '2026-05-27', 20, 'Daily call target', 'SMS:tc:27'),
  (test.id('ss_tc2'), 'QUALIFIED_LEAD', date '2026-05-12', 5, 'Qualified lead', 'SMS:tc2:12');

-- two phones for ss_tc (and a third that is switched off); none for the others
insert into push_subscriptions (profile_id, endpoint, p256dh, auth, label, active) values
  (test.id('ss_tc'), 'https://push.example.com/sms-1', 'p', 'a', 'Phone', true),
  (test.id('ss_tc'), 'https://push.example.com/sms-2', 'p', 'a', 'Laptop', true),
  (test.id('ss_tc'), 'https://push.example.com/sms-3', 'p', 'a', 'Old phone', false);

-- ---- 1. nothing happens while it is off, with summaries off, or in the quiet hours ---------------------------------------------------------
\echo '   1. off, summaries off, quiet hours, outside the reminder window'
update sales_motivation_settings set enabled = false;
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 17:45+05:30')->>'skipped' = 'DISABLED', 'the scheduled run does nothing while the system is off',
  public.sales_motivation_schedule_run(timestamptz '2026-05-26 17:45+05:30'));
update sales_motivation_settings set enabled = true, summaries_enabled = false;
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 17:45+05:30')->>'skipped' = 'SUMMARIES_OFF', 'nor with the reminders and summaries switched off', 0);
update sales_motivation_settings set summaries_enabled = true;
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 22:00+05:30')->>'skipped' = 'QUIET_HOURS', 'nor in the quiet hours', 0);
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 16:00+05:30')->>'reminders' = '0', 'nor before the reminder time (17:30)', 0);
update sales_motivation_settings set reminder_time = '12:00';
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 15:30+05:30')->>'reminders' = '0', 'nor more than 3 hours after it', 0);
update sales_motivation_settings set reminder_time = '17:30';
select test.check((select count(*) from sales_motivation_schedule_log l join profiles p on p.id = l.profile_id where p.email like 'sms.%@example.com') = 0
  and test.smsevents('DAILY_REMINDER') = 0, 'and nothing was recorded by any of them', 0);

-- ---- 2. the daily reminder --------------------------------------------------------------------------------------------------------------------
\echo '   2. the daily reminder: what is still open today, nothing when nothing is'
select test.check((test.smsrun(timestamptz '2026-05-26 17:45+05:30')->>'reminders')::int >= 3, 'at 17:45 the reminders are written', 0);
select test.check(test.smsnote('ss_tc', 'DAILY_REMINDER', date '2026-05-26') like 'Your day so far | You are 6 calls away from today''s call target. Reach it to earn 20 motivation points. You can do it!',
  'Telecaller: 4 of 10 calls, 6 to go, and what reaching it earns', test.smsnote('ss_tc', 'DAILY_REMINDER', date '2026-05-26'));
select test.check(test.smsnote('ss_ba', 'DAILY_REMINDER', date '2026-05-26') like '%You have completed 2 of 5 demos today.%', 'Business Associate: 2 of 5 demos',
  test.smsnote('ss_ba', 'DAILY_REMINDER', date '2026-05-26'));
select test.check(test.smsnote('ss_ex', 'DAILY_REMINDER', date '2026-05-26') like '%You have 1 follow-up still pending today.%'
  and test.smsnote('ss_ex', 'DAILY_REMINDER', date '2026-05-26') not like '%demos%', 'Sales Executive: no demo target, one follow-up pending', test.smsnote('ss_ex', 'DAILY_REMINDER', date '2026-05-26'));
select test.check(test.smsevent('ss_tc2', 'DAILY_REMINDER', date '2026-05-26') is null and test.smslog('ss_tc2', 'DAILY_REMINDER', '2026-05-26') = 'NOTHING_DUE',
  'a Telecaller who is on target (5 of 4) gets no reminder', test.smsevent('ss_tc2', 'DAILY_REMINDER', date '2026-05-26'));
select test.check(test.smsevent('ss_sup', 'DAILY_REMINDER', date '2026-05-26') is null and test.smslog('ss_sup', 'DAILY_REMINDER', '2026-05-26') is null
  and test.smsevent('ss_tl', 'DAILY_REMINDER', date '2026-05-26') is null and test.smslog('ss_tl', 'DAILY_REMINDER', '2026-05-26') is null,
  'a Support employee and a Team Lead are never looked at', 0);
select test.check(test.smslog('ss_tc', 'DAILY_REMINDER', '2026-05-26') = 'NOTICE' and test.smsevent('ss_tc', 'DAILY_REMINDER', date '2026-05-26') = 'SENT', 'the log says a notice was written', 0);
select test.check((select category from sales_motivation_events where profile_id = test.id('ss_tc') and kind = 'DAILY_REMINDER') = 'REMINDER'
  and (select type from notifications n join sales_motivation_events e on e.notification_id = n.id where e.profile_id = test.id('ss_tc') and e.kind = 'DAILY_REMINDER') = 'SM_DAILY_REMINDER',
  'it is a Reminder in the Notification Center', 0);
create temp table smsn as select test.smsevents('DAILY_REMINDER') as n, (select count(*) from notifications where recipient_id in (select id from profiles where email like 'sms.%@example.com')) as notes;
select test.check((test.smsrun(timestamptz '2026-05-26 17:50+05:30')->>'reminders')::int = 0, 'a second run writes nothing more', 0);
select test.check(test.smsevents('DAILY_REMINDER') = (select n from smsn) and (select count(*) from notifications where recipient_id in (select id from profiles where email like 'sms.%@example.com')) = (select notes from smsn),
  'no event and no notice twice', 0);

-- ---- 3. the push --------------------------------------------------------------------------------------------------------------------------------
\echo '   3. push: every notice, to the devices that are on, not in the quiet hours, not when push is off'
select test.check((select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id
                    where d.profile_id = test.id('ss_tc') and d.kind = 'SALES_MOTIVATION' and e.kind = 'DAILY_REMINDER') = 2,
  'the reminder is queued for the two phones that are on (not the switched-off one)', 0);
select test.check((select d.title = 'Your day so far' and d.url = '/' and d.status = 'PENDING' and d.body like 'You are 6 calls away%'
                      and d.expires_at between now() + interval '179 minutes' and now() + interval '181 minutes'
                      and d.tag = 'sm-' || e.id
                     from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id
                    where d.profile_id = test.id('ss_tc') and e.kind = 'DAILY_REMINDER' order by d.id limit 1),
  'its title, text and tag, opening the CRM, valid for 3 hours', 0);
select test.check((select count(*) from notification_deliveries where profile_id = test.id('ss_ba') and kind = 'SALES_MOTIVATION') = 0, 'a person with no device gets the notice in the app only', 0);
-- an achievement at 22:00 reaches the bell but not the phone
select private.sm_emit(test.id('ss_tc'), 'TESTQ', 'ACHIEVEMENT', 'TQ', date '2026-05-27', 'SMS:q1', 'Quiet win', 'In the quiet hours', 5, null, timestamptz '2026-05-27 22:00+05:30');
select test.check((select count(*) from notifications where recipient_id = test.id('ss_tc') and type = 'SM_TESTQ') = 1
  and (select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.dedupe_key = 'SMS:q1') = 0,
  'in the quiet hours the notice is in the app and nothing is pushed', 0);
select private.sm_emit(test.id('ss_tc'), 'TESTD', 'ACHIEVEMENT', 'TD', date '2026-05-27', 'SMS:q2', 'Daytime win', 'By day', 5, null, timestamptz '2026-05-27 11:00+05:30');
select test.check((select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.dedupe_key = 'SMS:q2') = 2
  and (select expires_at from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.dedupe_key = 'SMS:q2' limit 1) > now() + interval '23 hours',
  'by day it is pushed to both phones, and an achievement stays valid for 24 hours', 0);
update sales_motivation_settings set push_enabled = false;
select private.sm_emit(test.id('ss_tc'), 'TESTP', 'ACHIEVEMENT', 'TP', date '2026-05-27', 'SMS:q3', 'No push', 'Push is off', 5, null, timestamptz '2026-05-27 11:30+05:30');
select test.check((select count(*) from notifications where recipient_id = test.id('ss_tc') and type = 'SM_TESTP') = 1
  and (select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.dedupe_key = 'SMS:q3') = 0, 'with push switched off the notice is in the app only', 0);
update sales_motivation_settings set push_enabled = true;
select test.check((select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.dedupe_key = 'SMS:q3') = 0, 'and nothing is queued later', 0);
-- a held back notice is not pushed either
update sales_motivation_settings set daily_cap = 1;
select private.sm_emit(test.id('ss_tc'), 'TESTC', 'TARGET', 'TC', date '2026-05-27', 'SMS:q4', 'Over the cap', 'Held back', 0, null, timestamptz '2026-05-27 12:00+05:30');
select test.check((select status || ':' || suppressed_reason from sales_motivation_events where dedupe_key = 'SMS:q4') = 'SUPPRESSED:DAILY_CAP'
  and (select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.dedupe_key = 'SMS:q4') = 0, 'a notice held back by the daily limit is not pushed', 0);
update sales_motivation_settings set daily_cap = 10;
-- the delivery kinds
select test.check((select count(*) from pg_constraint where conname = 'notification_deliveries_kind_check' and pg_get_constraintdef(oid) ~ 'ATTENDANCE_REMINDER.*TEST.*SA_ATTENDANCE.*COMPANY_NOTICE.*MEETING.*SALES_MOTIVATION') = 1,
  'the delivery kinds keep the earlier ones and add SALES_MOTIVATION', 0);
select test.must_fail($$insert into notification_deliveries (kind, profile_id, title, tag, url, expires_at) values ('NOT_A_KIND', test.id('ss_tc'), 't', 'x', '/', now() + interval '1 hour')$$, 'an unknown delivery kind is still refused', 'violates check constraint');

-- ---- 4. the delivery status of the Managing Director ---------------------------------------------------------------------------------------------
\echo '   4. the delivery status carries the push outcome'
update notification_deliveries set status = 'ACCEPTED_BY_PUSH_SERVICE', accepted_at = now()
  where id = (select d.id from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.profile_id = test.id('ss_tc') and e.kind = 'DAILY_REMINDER' order by d.id limit 1);
update notification_deliveries set status = 'FAILED', last_error = 'MAX_ATTEMPTS'
  where id = (select d.id from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.profile_id = test.id('ss_tc') and e.kind = 'DAILY_REMINDER' order by d.id desc limit 1);
set role authenticated; select test.login('sa');
-- every page: in the full suite more than 50 people have a notice of that day, written at the same time, so who is on the first page is up to their ids
create temp table smsd as select jsonb_build_object('items', coalesce(jsonb_agg(i), '[]'::jsonb)) as d
  from generate_series(1, greatest(1, ceil((public.sales_motivation_deliveries(date '2026-05-26', date '2026-05-26', 'ALL', 1, 1)->>'total')::numeric / 50))::int) g,
       lateral jsonb_array_elements(public.sales_motivation_deliveries(date '2026-05-26', date '2026-05-26', 'ALL', g, 50)->'items') i;
grant select on smsd to authenticated;
select test.check((select i->'push' from jsonb_array_elements((select d from smsd)->'items') i where i->>'name' = 'SMS tc' and i->>'kind' = 'DAILY_REMINDER')
                   = '{"devices": 2, "delivered": 1, "waiting": 0, "failed": 1}'::jsonb, 'the reminder reached one phone and failed on the other',
  (select i->'push' from jsonb_array_elements((select d from smsd)->'items') i where i->>'name' = 'SMS tc' and i->>'kind' = 'DAILY_REMINDER'));
select test.check((select i->'push' from jsonb_array_elements((select d from smsd)->'items') i where i->>'name' = 'SMS ba' and i->>'kind' = 'DAILY_REMINDER')
                   = '{"devices": 0, "delivered": 0, "waiting": 0, "failed": 0}'::jsonb, 'a person with no phone: no devices', 0);
select test.check(not exists (select 1 from jsonb_array_elements((select d from smsd)->'items') i, jsonb_object_keys(i) k where k in ('email', 'phone', 'salary', 'endpoint', 'auth', 'p256dh')),
  'and no private detail of a device or a person', 0);
select test.check(public.sales_motivation_deliveries(date '2026-05-26', date '2026-05-26', 'SENT', 1, 5)->>'pageSize' = '5', 'the filters and paging of stage 4 still work', 0);
select test.login('ss_tl');
select test.check(public.sales_motivation_deliveries(date '2026-05-26', date '2026-05-26')->>'total' is not null, 'a Team Lead still reads their own team', 0);
select test.login('ss_tc');
select test.must_fail($$select public.sales_motivation_deliveries()$$, 'a Telecaller still cannot read it', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 5. the weekly and the monthly summary (Monday 1 June 2026) ---------------------------------------------------------------------------
\echo '   5. the weekly summary (25 to 31 May) and the monthly summary (May)'
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-06-01 09:15+05:30')->>'weekly' = '0', 'before 09:30 nothing is sent', 0);
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-30 10:00+05:30')->>'weekly' = '0', 'not on a Saturday', 0);
create temp table smsr as select test.smsrun(timestamptz '2026-06-01 10:00+05:30') as r;
select test.check(((select r from smsr)->>'weekly')::int >= 3 and ((select r from smsr)->>'monthly')::int >= 3, 'on Monday the 1st both are written', (select r from smsr));
-- what the ledger says for the week
create temp table smsp as
  select p.id, p.full_name,
         coalesce((select sum(l.points) from sales_motivation_points l where l.profile_id = p.id and l.day between date '2026-05-25' and date '2026-05-31'), 0) as wk,
         coalesce((select sum(l.points) from sales_motivation_points l where l.profile_id = p.id and l.day between date '2026-05-01' and date '2026-05-31'), 0) as mo
    from profiles p where p.email like 'sms.%@example.com';
select private.sm_range_percent(test.id('ss_tc'), 'TELECALLER', date '2026-05-25', date '2026-05-31', 9) as tcw,
       private.sm_range_percent(test.id('ss_tc'), 'TELECALLER', date '2026-05-01', date '2026-05-31', 12) as tcm,
       private.sm_range_percent(test.id('ss_ba'), 'BUSINESS_ASSOCIATE', date '2026-05-25', date '2026-05-31', 5) as baw,
       private.sm_range_percent(test.id('ss_ba'), 'BUSINESS_ASSOCIATE', date '2026-05-01', date '2026-05-31', 6) as bam \gset
select test.check(test.smsnote('ss_tc', 'WEEKLY_SUMMARY', date '2026-06-01') =
  'Your weekly summary | Last week (25 May to 31 May): you made 9 calls and earned ' || (select wk from smsp where full_name = 'SMS tc') || ' motivation points. That is ' || :tcw
    || '% of your call target. A new week starts today. Let''s make it a great one!',
  'Telecaller weekly: 9 calls (4 + 5), the points of the ledger, the share of the call target', test.smsnote('ss_tc', 'WEEKLY_SUMMARY', date '2026-06-01'));
select test.check(test.smsnote('ss_ba', 'WEEKLY_SUMMARY', date '2026-06-01') =
  'Your weekly summary | Last week (25 May to 31 May): you completed 5 demos and earned ' || (select wk from smsp where full_name = 'SMS ba') || ' motivation points. That is ' || :baw
    || '% of your demo target. A new week starts today. Let''s make it a great one!',
  'Business Associate weekly: 5 demos (2 + 3), and the share of the demo target (35 in the week)', test.smsnote('ss_ba', 'WEEKLY_SUMMARY', date '2026-06-01'));
select test.check(test.smsnote('ss_tc2', 'WEEKLY_SUMMARY', date '2026-06-01') like '%you made 5 calls%', 'Telecaller 2: 5 calls on the 26th', test.smsnote('ss_tc2', 'WEEKLY_SUMMARY', date '2026-06-01'));
select test.check(test.smsevent('ss_ex', 'WEEKLY_SUMMARY', date '2026-06-01') is null and test.smslog('ss_ex', 'WEEKLY_SUMMARY', '2026-05-25') = 'NOTHING_DUE',
  'a person who did nothing in the week gets no summary', 0);
select test.check(test.smsevent('ss_sup', 'WEEKLY_SUMMARY', date '2026-06-01') is null and test.smslog('ss_sup', 'WEEKLY_SUMMARY', '2026-05-25') is null
  and test.smsevent('ss_tl', 'MONTHLY_SUMMARY', date '2026-06-01') is null, 'never to Support or a Team Lead', 0);
select test.check(test.smsnote('ss_tc', 'MONTHLY_SUMMARY', date '2026-06-01') =
  'Your May 2026 summary | In May 2026: you made 12 calls and earned ' || (select mo from smsp where full_name = 'SMS tc') || ' motivation points. That is ' || :tcm
    || '% of your call target. Thank you for your effort. A new month starts today!',
  'Telecaller monthly: 12 calls (4 + 5 + 3)', test.smsnote('ss_tc', 'MONTHLY_SUMMARY', date '2026-06-01'));
select test.check(test.smsnote('ss_ba', 'MONTHLY_SUMMARY', date '2026-06-01') =
  'Your May 2026 summary | In May 2026: you completed 6 demos, won 1 customer and earned ' || (select mo from smsp where full_name = 'SMS ba') || ' motivation points. That is ' || :bam
    || '% of your demo target. Revenue won: 50000 (50% of your monthly target). Thank you for your effort. A new month starts today!',
  'Business Associate monthly: 6 demos, 1 customer, 50000 of 100000 revenue', test.smsnote('ss_ba', 'MONTHLY_SUMMARY', date '2026-06-01'));
select test.check((select category from sales_motivation_events where profile_id = test.id('ss_tc') and kind = 'WEEKLY_SUMMARY') = 'ACHIEVEMENT'
  and (select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.profile_id = test.id('ss_tc') and e.kind in ('WEEKLY_SUMMARY', 'MONTHLY_SUMMARY')) = 4,
  'they are achievements, and each is pushed to the two phones', 0);
create temp table smsn2 as select test.smsevents('WEEKLY_SUMMARY') as w, test.smsevents('MONTHLY_SUMMARY') as m;
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-06-01 10:30+05:30')->>'weekly' = '0'
  and public.sales_motivation_schedule_run(timestamptz '2026-06-01 11:00+05:30')->>'monthly' = '0'
  and test.smsevents('WEEKLY_SUMMARY') = (select w from smsn2) and test.smsevents('MONTHLY_SUMMARY') = (select m from smsn2), 'a repeated or a late run changes nothing', 0);
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-06-02 10:00+05:30')->>'weekly' = '0'
  and public.sales_motivation_schedule_run(timestamptz '2026-06-02 10:00+05:30')->>'monthly' = '0', 'and the next day nothing is due', 0);

-- the same numbers as the leaderboard (the build of the summary and the board must agree)
select test.login('sa');
create temp table smsa as
  select * from private.sm_board_rows(date '2026-05-01', date '2026-05-31', null, null) where full_name like 'SMS %';
create temp table smsb as
  select * from private.sm_summary_rows((select array_agg(id) from smsa), date '2026-05-01', date '2026-05-31');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select count(*) from smsa) = 4 and not exists (
  select 1 from smsa a full join smsb b on b.id = a.id where a.id is null or b.id is null or (a.points, a.calls, a.demos, a.conversions) is distinct from (b.points, b.calls, b.demos, b.wins)),
  'the summary numbers equal the leaderboard numbers for the same people and month', 0);

-- ---- 6. the daily limit also holds back a summary -----------------------------------------------------------------------------------------------
\echo '   6. the daily limit holds a summary back, and says so'
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  values ((select id from smscc), 9500, 981, '+91 9830099500', 'outgoing', timestamptz '2026-06-02 11:00+05:30', 70, true);
update sales_motivation_settings set daily_cap = 1;
insert into sales_motivation_events (profile_id, kind, category, metric, day, points, dedupe_key, status, occurred_at)
  values (test.id('ss_tc'), 'CALLS_50', 'TARGET', 'CALLS', date '2026-06-08', 0, 'SMS:cap', 'SENT', timestamptz '2026-06-08 09:40+05:30');
select test.smsrun(timestamptz '2026-06-08 10:00+05:30');
update sales_motivation_settings set daily_cap = 10;
select test.check(test.smsevent('ss_tc', 'WEEKLY_SUMMARY', date '2026-06-08') = 'SUPPRESSED:DAILY_CAP' and test.smslog('ss_tc', 'WEEKLY_SUMMARY', '2026-06-01') = 'NOTICE'
  and (select count(*) from notification_deliveries d join sales_motivation_events e on d.tag = 'sm-' || e.id where e.profile_id = test.id('ss_tc') and e.day = date '2026-06-08') = 0,
  'the summary is recorded as held back by the daily limit, with no notice and no push', test.smsevent('ss_tc', 'WEEKLY_SUMMARY', date '2026-06-08'));

-- ---- 7. the settings ----------------------------------------------------------------------------------------------------------------------------
\echo '   7. the two new settings'
set role authenticated; select test.login('sa');
select test.check(public.sales_motivation_settings_get()->>'reminderTime' = '17:30' and (public.sales_motivation_settings_get()->>'summariesEnabled')::boolean, 'the Managing Director reads the reminder time and the summaries switch', public.sales_motivation_settings_get());
select public.sales_motivation_settings_set('{"reminderTime":"18:15","summariesEnabled":false}')->>'reminderTime' as rt \gset
select public.sales_motivation_settings_get()->>'reminderTime' = '18:15' and not (public.sales_motivation_settings_get()->>'summariesEnabled')::boolean as both_ok \gset
select test.check(:'rt' = '18:15' and :'both_ok', 'both can be changed', 0);
select public.sales_motivation_settings_set('{"reminderTime":"17:30","summariesEnabled":true}');
select test.must_fail($$select public.sales_motivation_settings_set('{"reminderTime":"22:00"}')$$, 'a reminder time inside the quiet hours is refused', 'inside the quiet hours');
select test.check(public.sales_motivation_settings_get()->>'reminderTime' = '17:30', 'and nothing changed', 0);
select test.must_fail($$select public.sales_motivation_settings_set('{"quietStart":"17:00"}')$$, 'quiet hours that swallow the reminder time are refused too', 'inside the quiet hours');
select test.check(public.sales_motivation_settings_get()->>'quietStart' = '21:00', 'and the quiet hours are unchanged', 0);
select test.must_fail($$select public.sales_motivation_settings_set('{"reminderTime":"25:00"}')$$, 'a time that is not a time is refused', 'not allowed');
select test.must_fail($$select public.sales_motivation_settings_set('{"reminderTimes":"17:00"}')$$, 'an unknown setting is refused', 'Unknown setting');
select test.must_fail($$select public.sales_motivation_settings_set('{"emailEnabled":true}')$$, 'e-mail is still not available', 'not available');
reset role; select set_config('request.jwt.claims', '', false);
set role authenticated; select test.login('ss_tl');
select test.must_fail($$select public.sales_motivation_settings_set('{"reminderTime":"17:00"}')$$, 'a Team Lead cannot change them', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 8. who may run it ----------------------------------------------------------------------------------------------------------------------------
\echo '   8. the runner belongs to the server'
set role authenticated; select test.login('sa');
select test.must_fail($$select public.sales_motivation_schedule_run()$$, 'not even the Managing Director can call the scheduled run', 'permission denied');
select test.must_fail($$select private.sm_summary_rows(array[test.id('ss_tc')], date '2026-05-01', date '2026-05-31')$$, 'nor the private number builder', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_motivation_schedule_run()$$, 'a signed-out caller cannot', 'permission denied');
reset role;
select test.check(has_function_privilege('service_role', 'public.sales_motivation_schedule_run(timestamptz)', 'execute'), 'the service role can', 0);
select test.check((select count(*) from information_schema.table_privileges where table_name = 'sales_motivation_schedule_log' and lower(grantee) in ('anon', 'authenticated', 'public')) = 0,
  'the schedule log has no grant to any user role', 0);

-- ---- 9. nothing was written for the wrong people, nothing was changed that is not ours ---------------------------------------------------------
\echo '   9. nothing about money, nothing for the wrong people'
select test.check((select count(*) from sales_motivation_events e join profiles p on p.id = e.profile_id where p.email like 'sms.%@example.com' and p.id in (test.id('ss_sup'), test.id('ss_tl'))) = 0,
  'no notice, summary or reminder for the Support employee or the Team Lead', 0);
select test.check((select count(*) from notification_deliveries d where d.kind = 'SALES_MOTIVATION' and d.profile_id in (test.id('ss_sup'), test.id('ss_tl'), test.id('ss_ba'), test.id('ss_ex'), test.id('ss_tc2'))) = 0,
  'and no push for anybody without a device', 0);

\echo '=== SALES MOTIVATION SUMMARIES TESTS PASSED ==='
