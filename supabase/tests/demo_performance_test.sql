-- =============================================================================
-- Demo pipeline, phase 4 (migration 20270318000100): telecaller and BA performance by the MD's headline metric, peer groups by language
-- and country, "not evaluated" when there is nothing to count, demo -> sale, PRELIMINARY / FINAL weeks, who sees whom; the language gap
-- report. Runs after demo_pipeline_test.sql and demo_runtime_test.sql (their people dm_* and this week's demos). Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 152. Demo pipeline: performance and the language gap'
reset role;
\i supabase/migrations/20270318000100_demo_pipeline_performance.sql
\i supabase/migrations/20270318000100_demo_pipeline_performance.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.dm_user('dm_tc2', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
select test.dm_user('dm_tc3', jsonb_build_object('provisioned_by', test.id('dm_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dm_team()));
update profiles set status = 'ACTIVE', sales_sub_role = 'TELECALLER' where id in (test.id('dm_tc2'), test.id('dm_tc3'));
insert into staff_locale (profile_id, languages, country) values
  (test.id('dm_tc'), '[{"code":"hi","level":"NATIVE"}]', 'IN'), (test.id('dm_tc3'), '[{"code":"hi","level":"FLUENT"}]', 'IN'), (test.id('dm_tc2'), '[{"code":"ta","level":"NATIVE"}]', 'IN')
  on conflict (profile_id) do update set languages = excluded.languages, country = excluded.country;
create temp table pf (k text primary key, v text);
grant all on pf to authenticated;
-- 'last' is the week before last: demo_runtime_test.sql books demos for the same people at now() ± 90 minutes, so in the first hour of an
-- India week some of them fall in the previous week and would change its counts. Two weeks back none can; it is still a past, FINAL week.
insert into pf values ('last', (date_trunc('week', (now() at time zone 'Asia/Kolkata')::date)::date - 14)::text),
                      ('this', date_trunc('week', (now() at time zone 'Asia/Kolkata')::date)::date::text);
-- last week: the Hindi telecaller booked 3 (2 completed with the authorised person, 1 client no-show); the second Hindi telecaller 1 completed
set session_replication_role = replica;
delete from demo_language_requests where lead_id is null or lead_id in (select id from customers where name like 'DM %') or not exists (select 1 from customers c where c.id = lead_id);
delete from ba_demos where title like 'PF %';
delete from ba_contacts where lead_id in (select id from customers where name like 'DM PF %');
delete from customers where name like 'DM PF %';
set session_replication_role = origin;
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, language, country)
values ('DM PF Lead', 'PF Co', '+919800000301', test.dept('dmp'), test.dm_team(), test.id('dm_tc'), 'LEAD', 'NEW', 'hi', 'IN'),
       ('DM PF Waiting', 'Waiting Co', '+919800000302', test.dept('dmp'), test.dm_team(), test.id('dm_tc2'), 'LEAD', 'NEW', 'ml', 'IN');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to)
  select id, department_id, team_id, owner_id, test.id('dm_ba_hi') from customers where name = 'DM PF Lead';
create or replace function test.pf_demo(p_title text, p_by text, p_day_offset integer, p_status text, p_auth boolean, p_no_show text, p_started boolean) returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, created_by, booked_by, booked_via, status, authorised_person_attended, no_show, started_at, ended_at, created_at)
  select c.id, p_title, s, s + interval '45 minutes', 'ONLINE', 'Google Meet', test.id('dm_ba_hi'), test.id(p_by), test.id(p_by), 'PIPELINE', p_status, p_auth, p_no_show,
         case when p_started then s end, case when p_started then s + interval '40 minutes' end, s - interval '2 days'
    from public.ba_contacts c join public.customers l on l.id = c.lead_id
    cross join lateral (select (((select v from pf where k = 'last')::date + p_day_offset)::text || ' 11:00')::timestamp at time zone 'Asia/Kolkata' as s) t
   where l.name = 'DM PF Lead' returning id $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
set session_replication_role = replica;   -- history: the incentive and calendar triggers are not what this test is about
select test.pf_demo('PF one', 'dm_tc', 1, 'COMPLETED', true, null, true);
select test.pf_demo('PF two', 'dm_tc', 2, 'COMPLETED', true, null, true);
select test.pf_demo('PF three', 'dm_tc', 3, 'CANCELLED', false, 'CLIENT', false);
select test.pf_demo('PF four', 'dm_tc3', 2, 'COMPLETED', true, null, true);
set session_replication_role = origin;
-- created inside last week too (they were booked last week)
update ba_demos set created_at = starts_at - interval '1 hour' where title like 'PF %';

\echo '   telecallers: headline, peer groups, not evaluated, demo -> sale, weeks'
select test.login('dm_dh');
insert into pf select 'tc', demo_performance('TELECALLER', (select v::date from pf where k = 'last'), test.dept('dmp'), 0, 50)::text;
create or replace function test.pf_row(p_key text, p_name text) returns jsonb language sql stable as $$
  select e from jsonb_array_elements((select v::jsonb from pf where k = p_key) -> 'rows') e where e ->> 'profileId' = test.id(p_name)::text $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.check((select v::jsonb ->> 'status' from pf where k = 'tc') = 'FINAL' and (select v::jsonb ->> 'headlineMetric' from pf where k = 'tc') = 'DEMOS_COMPLETED', 'a past week is FINAL; the headline is completed demos');
select test.check((test.pf_row('tc', 'dm_tc') ->> 'completed')::int = 2 and (test.pf_row('tc', 'dm_tc') ->> 'booked')::int = 3 and (test.pf_row('tc', 'dm_tc') ->> 'headline')::numeric = 2,
  'completed with the authorised person present: 2 of 3 booked');
select test.check((test.pf_row('tc', 'dm_tc') ->> 'showRate')::numeric = 66.7, 'show rate: 2 held of 3 due (a client no-show counts against it)');
select test.check(test.pf_row('tc', 'dm_tc') ->> 'peerGroup' = 'HI · IN' and (test.pf_row('tc', 'dm_tc') ->> 'peerRank')::int = 1 and (test.pf_row('tc', 'dm_tc3') ->> 'peerRank')::int = 2
  and (test.pf_row('tc', 'dm_tc') ->> 'peerSize')::int = 2, 'ranked within the same language and country');
select test.check(not (test.pf_row('tc', 'dm_tc2') ->> 'evaluated')::boolean and test.pf_row('tc', 'dm_tc2') -> 'peerRank' = 'null'::jsonb and test.pf_row('tc', 'dm_tc2') ->> 'peerGroup' = 'TA · IN',
  'nothing to count: not evaluated, not ranked (never a low performer)');
reset role;
update customers set customer_since = ((select v from pf where k = 'last')::date + 5) where name = 'DM PF Lead';
select test.login('dm_dh');
select test.check((demo_performance('TELECALLER', (select v::date from pf where k = 'last'), test.dept('dmp'), 0, 50) -> 'rows') @> jsonb_build_array(jsonb_build_object('profileId', test.id('dm_tc'), 'sales', 2, 'demoToSale', 100.0)),
  'a sale within 30 days of a completed demo counts as demo -> sale');
select test.check((demo_performance('TELECALLER', null, test.dept('dmp')) ->> 'status') = 'PRELIMINARY', 'this week is PRELIMINARY');
select test.check((demo_performance('TELECALLER', (select v::date from pf where k = 'last'), test.dept('dmp'), 0, 1) -> 'rows' ->> 0) is not null
  and jsonb_array_length(demo_performance('TELECALLER', (select v::date from pf where k = 'last'), test.dept('dmp'), 0, 1) -> 'rows') = 1, 'paged');
select test.login('sa');
select demo_settings_save('{"headlineMetric":"DEMOS_BOOKED","saleWindowDays":2}'::jsonb);
select test.login('dm_dh');
select test.check((select (e ->> 'headline')::numeric = 3 and (e ->> 'sales')::int = 0 from jsonb_array_elements(demo_performance('TELECALLER', (select v::date from pf where k = 'last'), test.dept('dmp'), 0, 50) -> 'rows') e
                    where e ->> 'profileId' = test.id('dm_tc')::text), 'the MD''s headline switch (demos booked) and a shorter sale window change the figures');
select test.login('sa');
select demo_settings_save('{"headlineMetric":"DEMOS_COMPLETED","saleWindowDays":30}'::jsonb);

\echo '   who sees whom'
select test.login('dm_tc');
select test.check((demo_performance('TELECALLER', (select v::date from pf where k = 'last')) ->> 'total')::int = 1, 'a telecaller sees their own figures only');
select test.login('dm_tm');
select test.check((demo_performance('TELECALLER', (select v::date from pf where k = 'last')) ->> 'total')::int = 0, 'a Sales member sees no telecaller');
select test.must_fail($$select demo_performance('EVERYONE')$$, 'only telecallers or Business Associates', 'Choose telecallers');

\echo '   Business Associates: completed, running long, hand-backs'
select test.login('dm_dh');
insert into pf select 'ba', demo_performance('BA', (select v::date from pf where k = 'this'), test.dept('dmp'), 0, 50)::text;
-- demo_runtime_test.sql's demos are at now() ± 90 minutes: right after midnight on a Monday (India) some are in the previous week, so count both
insert into pf select 'ba_prev', demo_performance('BA', (select v::date - 7 from pf where k = 'this'), test.dept('dmp'), 0, 50)::text;
create or replace function test.pf_ba(p_name text, p_field text) returns integer language sql stable as $$
  select coalesce((test.pf_row('ba', p_name) ->> p_field)::int, 0) + coalesce((test.pf_row('ba_prev', p_name) ->> p_field)::int, 0) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.check(test.pf_ba('dm_ba_en', 'runningLong') >= 1, 'a BA''s demos that ran long are counted');
select test.check(test.pf_ba('dm_ba_hi', 'handBacks') >= 1, 'and the demos they handed back');
select test.check(test.pf_ba('dm_ba_hi', 'completed') >= 1, 'and the demos they completed');

\echo '   the language gap report'
select test.login('dm_tc2');
select test.check(demo_language_request_log(test.dm_lead('DM PF Waiting'), (select code from crm_services where is_active order by sort_order limit 1), 'ml'), 'a search in a language nobody speaks is recorded');
select test.check(not demo_language_request_log(test.dm_lead('DM PF Waiting'), (select code from crm_services where is_active order by sort_order limit 1), 'ml'), 'once a day per lead and language');
select test.check(not demo_language_request_log(test.dm_lead('DM PF Waiting'), (select code from crm_services where is_active order by sort_order limit 1), 'hi'), 'a language a BA speaks is not a gap');
select test.login('dm_dh');
select test.must_fail($$select demo_language_gap()$$, 'the gap report is for the MD, the CEO and HR', 'FORBIDDEN');
reset role;
-- a demo this week in Tamil that needed the telecaller to interpret (the client is the PF lead, in India)
insert into pf select 'interp', test.pf_demo('PF interpreted', 'dm_tc', 16, 'SCHEDULED', false, null, false)::text;
update ba_demos set interpreter_id = test.id('dm_tc'), language = 'ta', created_at = now() where id = (select v::uuid from pf where k = 'interp');
select test.login('dm_ceo');
insert into pf select 'gap', demo_language_gap(null, null, 0, 100)::text;
select test.check(exists (select 1 from jsonb_array_elements((select v::jsonb from pf where k = 'gap') -> 'rows') e
                   where e ->> 'language' = 'ml' and e ->> 'country' = 'IN' and (e ->> 'unmetRequests')::int = 1 and (e ->> 'leadsWaiting')::int >= 1 and (e ->> 'baSpeakers')::int = 0),
  'Malayalam in India: a search nobody could serve, a lead waiting, no BA speaks it');
select test.check(exists (select 1 from jsonb_array_elements((select v::jsonb from pf where k = 'gap') -> 'rows') e where e ->> 'language' = 'ta' and e ->> 'country' = 'IN' and (e ->> 'interpretedDemos')::int >= 1),
  'Tamil: the demos that needed the telecaller to interpret');
select test.check((select (e ->> 'need')::int from jsonb_array_elements((select v::jsonb from pf where k = 'gap') -> 'rows') e limit 1)
                  >= (select max((e ->> 'need')::int) from jsonb_array_elements((select v::jsonb from pf where k = 'gap') -> 'rows') e), 'the biggest gap comes first');
select test.must_fail($$select demo_language_gap('2026-01-01', '2027-06-01')$$, 'a period of up to a year', 'up to a year');
reset role;
\echo '=== ALL DEMO PERFORMANCE TESTS PASSED ==='
