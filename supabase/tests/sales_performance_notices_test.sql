-- =============================================================================
-- Sales performance evaluation stage 7 (migration 20270701000100): 80% and 100% of a monthly target, the personal best, better than the week before.
-- Everything happens in one transaction that is rolled back; the run is called with times of March and April 2026.
--   npt-a: "NPT One" (Team Lead zn_tl; Telecaller zn_tc; Business Associates zn_ba, zn_ba2; Sales Executive zn_ex), Support (zn_sup); npt-b: "NPT Two" (zn_bab)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 157. Sales performance stage 7: motivation notices about the score'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270701000100_sales_performance_notices.sql
\i supabase/migrations/20270701000100_sales_performance_notices.sql
begin;
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
insert into departments (slug, name) values ('npt-a', 'NPT Alpha'), ('npt-b', 'NPT Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('npt-a', 'NPT One', 'SALES'), ('npt-a', 'NPT Support', 'SUPPORT'), ('npt-b', 'NPT Two', 'SALES')) t(s, n, dv) on t.s = d.slug;
create or replace function test.nptman(p_name text, p_role text, p_dept text, p_team text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'npt.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'NPT ' || substr(p_name, 4)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team(p_dept, p_team))) $$;
select test.service(); select test.nptman('zn_tl', 'TEAM_HEAD', 'npt-a', 'NPT One');
select test.service(); select test.nptman(n, 'TEAM_MEMBER', 'npt-a', 'NPT One') from unnest(array['zn_tc', 'zn_ba', 'zn_ba2', 'zn_ex']) n;
select test.service(); select test.nptman('zn_sup', 'TEAM_MEMBER', 'npt-a', 'NPT Support');
select test.service(); select test.nptman('zn_bab', 'TEAM_MEMBER', 'npt-b', 'NPT Two');
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
update profiles set status = 'SUSPENDED' where role = 'TEAM_MEMBER' and email not like 'npt.%@example.com';      -- the people of the other suites are not part of this
update profiles set approved_at = '2025-12-01', created_at = '2025-12-01' where email like 'npt.%@example.com';
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('zn_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id in (test.id('zn_ba'), test.id('zn_ba2'), test.id('zn_bab'));
delete from sales_motivation_targets; delete from sales_motivation_demo_targets; delete from sales_performance_reports; delete from sales_performance_notice_checks;
update sales_motivation_settings set enabled = true, quiet_start = '21:00', quiet_end = '09:00', daily_cap = 20, cooldown_minutes = 0, push_enabled = true, summaries_enabled = true;
insert into sales_motivation_targets (sales_role, metric, department_id, daily_value, weekly_value, monthly_value, effective_from) values
  ('BUSINESS_ASSOCIATE', 'CONVERSIONS', null, null, null, 5, '2026-03-10'),
  ('BUSINESS_ASSOCIATE', 'REVENUE', null, null, null, 1000, '2026-01-01');
create temp table s (n int primary key, id uuid default gen_random_uuid(), p uuid default gen_random_uuid());
insert into s (n) select generate_series(1, 14);
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage, lead_status, created_at, stage_changed_at)
  select id, test.id('zn_ba'), test.team('npt-a', 'NPT One'), (select d.id from departments d where d.slug = 'npt-a'), 'NPT ' || n, '98122100' || lpad(n::text, 2, '0'), 'CUSTOMER', 'CONTACTED', '2026-02-01', '2026-03-02 12:00+05:30' from s;
create or replace function test.nwin(a int, b int, p_who text, p_at timestamptz) returns void language sql as $$
  insert into customer_payments (id, customer_id, payment_type, amount, status, source, recorded_by, recorded_at, verified_at)
    select s.p, s.id, 'PART', 1000, 'VERIFIED', 'SALES', test.id(p_who), p_at, p_at from s where s.n between a and b;
  insert into sales_performance_credits (payment_source, payment_id, kind, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role, closer_department_id, closer_team_id)
    select 'CUSTOMER_PAYMENT', s.p, 'VERIFIED', s.id, 1000, 'SALES', (select t.department_id from profiles t where t.id = test.id(p_who)), private.sm_day(p_at), p_at, test.id(p_who), 'BUSINESS_ASSOCIATE',
           (select t.department_id from profiles t where t.id = test.id(p_who)), (select t.team_id from profiles t where t.id = test.id(p_who)) from s where s.n between a and b $$;
select test.nwin(1, 3, 'zn_ba', '2026-03-03 12:00+05:30');
set session_replication_role = origin;

create or replace function test.nrun(p_at text, p_limit int default 200) returns jsonb language sql as $$ select public.sales_performance_notices_run((p_at || '+05:30')::timestamptz, p_limit) $$;
-- the notices of one person, oldest first
create or replace function test.nn(p_who text) returns text language sql as $$
  select coalesce(string_agg(n.title || ': ' || n.body, ' / ' order by e.occurred_at, e.kind), '-') from notifications n join sales_motivation_events e on e.notification_id = n.id
   where n.recipient_id = test.id(p_who) and e.kind in ('MONTH_TARGET_80', 'MONTH_TARGET_DONE', 'PERSONAL_BEST', 'SCORE_UP') $$;

\echo '   1. the monthly targets'
select test.check((select bool_and(f.figures ? k) from private.sp_figures(array[test.id('zn_ba')], '2026-03-01', '2026-03-31') f
  cross join unnest(array['leadsContacted', 'followUpsDone', 'demosCompleted', 'leadsPitched', 'quotationsSent', 'conversions']) k), 'the six figures it reads exist in the calculation', 0);
select test.check(test.nrun('2026-03-16 08:59') ->> 'skipped' = 'QUIET_HOURS', 'nothing in the quiet hours', test.nrun('2026-03-16 08:59'));
update sales_motivation_settings set enabled = false;
create temp table off as select test.nrun('2026-03-16 10:00') as r;
select test.check((select r ->> 'skipped' = 'DISABLED' from off) and not exists (select 1 from sales_performance_notice_checks), 'nothing while Sales Motivation is off', 0);
update sales_motivation_settings set enabled = true;
select test.check(test.nrun('2026-03-16 10:00') = '{"targets": 0, "scores": 0, "failed": 0}' and test.nn('zn_ba') = '-', '3 of 5 (60%): nothing, although the target only began on the 10th and asks for less in the score', test.nn('zn_ba'));
select test.check((select count(*) = 3 from sales_performance_notice_checks where kind = 'MONTH_TARGETS' and from_day = '2026-03-01')
  and not exists (select 1 from sales_performance_notice_checks where profile_id in (test.id('zn_tl'), test.id('zn_sup'), test.id('zn_tc'), test.id('zn_ex'))),
  'only the people whose role has such a target are looked at: no Team Lead, no Support, no other role', (select count(*) from sales_performance_notice_checks));
set session_replication_role = replica; select test.nwin(4, 4, 'zn_ba', '2026-03-16 10:10+05:30'); set session_replication_role = origin;
select test.check(test.nrun('2026-03-16 10:55') ->> 'targets' = '0' and test.nrun('2026-03-16 11:00') ->> 'targets' = '1', 'the fourth customer is noticed at the next look, an hour later', test.nn('zn_ba'));
select test.check(test.nn('zn_ba') = 'Close to your monthly target: 4 customers won this month, 80% of your target of 5. Almost there!', '80%: with the numbers', test.nn('zn_ba'));
select test.check(test.nrun('2026-03-16 12:01') ->> 'targets' = '0' and test.nn('zn_ba') !~ ' / ', 'told once', test.nn('zn_ba'));
set session_replication_role = replica; select test.nwin(5, 6, 'zn_ba', '2026-03-17 10:00+05:30'); set session_replication_role = origin;
select test.check(test.nrun('2026-03-17 11:00') ->> 'targets' = '1' and test.nn('zn_ba') like '% / Monthly target reached: Congratulations! 6 customers won this month: you reached your target of 5.', '100%: once more', test.nn('zn_ba'));
select test.check(test.nrun('2026-03-18 11:00') ->> 'targets' = '0' and (select count(*) = 2 from sales_motivation_events where profile_id = test.id('zn_ba') and kind like 'MONTH_TARGET%'), 'and then nothing more this month', test.nn('zn_ba'));
select test.check(test.nn('zn_ba') !~* 'revenue' and test.nn('zn_ba2') = '-' and test.nn('zn_bab') = '-', 'revenue keeps its own notice; a colleague is not told', test.nn('zn_ba2'));
select test.check((select bool_and(points = 0) from sales_motivation_events where kind like 'MONTH_TARGET%') and not exists (select 1 from sales_motivation_points where profile_id = test.id('zn_ba')), 'no points', 0);
-- straight to 100%, a department's own number, two at once
insert into sales_motivation_targets (sales_role, metric, department_id, monthly_value, effective_from) select 'BUSINESS_ASSOCIATE', 'CONVERSIONS', id, 2, '2026-01-01' from departments where slug = 'npt-b';
set session_replication_role = replica; select test.nwin(7, 8, 'zn_bab', '2026-03-18 10:00+05:30'); set session_replication_role = origin;
select test.check(test.nrun('2026-03-18 12:05') ->> 'targets' = '1' and test.nn('zn_bab') = 'Monthly target reached: Congratulations! 2 customers won this month: you reached your target of 2.', 'the target of the department counts; past 80% and 100% at once is one notice', test.nn('zn_bab'));
set session_replication_role = replica;
insert into lead_pitch_history (customer_id, created_by, created_at, pitched_at, service_code, package_name, customer_response)
  select id, test.id('zn_ba2'), '2026-03-19 09:30+05:30', '2026-03-19 09:30+05:30', 'AI_CALLING', 'Gold', 'they like it' from s where n between 9 and 13;
set session_replication_role = origin;
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) values ('BUSINESS_ASSOCIATE', 'LEADS_PITCHED', 6, '2026-01-01'), ('BUSINESS_ASSOCIATE', 'LEADS_CONTACTED', 5, '2026-01-01');
select test.check(test.nrun('2026-03-19 10:00') ->> 'targets' = '1' and test.nn('zn_ba2') = 'Monthly target reached: Congratulations! 5 leads contacted this month: you reached your target of 5.', 'two targets at once: the best news first', test.nn('zn_ba2'));
select test.check(test.nrun('2026-03-19 11:00') ->> 'targets' = '1' and test.nn('zn_ba2') like '% / Close to your monthly target: 5 leads pitched this month, 83% of your target of 6. Almost there!', 'the other one at the next look', test.nn('zn_ba2'));
-- a demo target of one's own is a daily one: the role's monthly number no longer applies
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) values ('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 1, '2026-01-01');
set session_replication_role = replica;
insert into ba_contacts (id, lead_id, department_id, team_id, assigned_to, assigned_at) select id, id, (select d.id from departments d where d.slug = 'npt-a'), test.team('npt-a', 'NPT One'), test.id('zn_ba'), '2026-02-01' from s where n in (1, 2);
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, authorised_person_attended) select s.id, 'd', '2026-03-19 12:00+05:30', '2026-03-19 12:30+05:30', 'ONLINE', test.id(w), 'COMPLETED', true
  from s join (values (1, 'zn_ba'), (2, 'zn_ba2')) x(n, w) on x.n = s.n;
insert into sales_motivation_demo_targets (scope_type, profile_id, daily_demos, effective_from) values ('EMPLOYEE', test.id('zn_ba'), 4, '2026-03-01');
set session_replication_role = origin;
select test.check(test.nrun('2026-03-19 13:00') ->> 'targets' = '1' and test.nn('zn_ba2') like '% / Monthly target reached: Congratulations! 1 demo completed this month: you reached your target of 1.' and test.nn('zn_ba') !~ 'demo',
  'the role''s monthly demo target, but not for somebody with a demo target of their own', test.nn('zn_ba'));
-- April starts again
set session_replication_role = replica; select test.nwin(9, 12, 'zn_ba', '2026-04-02 10:00+05:30'); set session_replication_role = origin;
select test.check(test.nrun('2026-04-02 12:00') ->> 'targets' = '1' and test.nn('zn_ba') like '%/ Close to your monthly target: 4 customers won this month, 80% of your target of 5. Almost there!', 'a new month counts from zero', test.nn('zn_ba'));
-- somebody who left, and the limit of one run
update profiles set status = 'SUSPENDED' where id = test.id('zn_ba2');
select test.nrun('2026-04-03 12:00', 1);
select test.check((select count(*) = 1 from sales_performance_notice_checks where checked_at = '2026-04-03 12:00+05:30'), 'a run takes a limited number of people', 0);
select test.nrun('2026-04-03 12:05', 1); select test.nrun('2026-04-03 12:10', 1);
select test.check((select count(*) = 2 and bool_and(profile_id <> test.id('zn_ba2')) from sales_performance_notice_checks where from_day = '2026-04-01' and checked_at >= '2026-04-03 12:00+05:30'), 'the next one goes on; nobody who left', 0);
update profiles set status = 'ACTIVE' where id = test.id('zn_ba2');
-- one person whose notice cannot be made
create or replace function test.nbreak() returns trigger language plpgsql as $$ begin if new.profile_id = test.id('zn_bab') and new.kind like 'MONTH%' then raise exception 'broken on purpose'; end if; return new; end $$;
create trigger nbreak before insert on sales_motivation_events for each row execute function test.nbreak();
set session_replication_role = replica; select test.nwin(13, 14, 'zn_bab', '2026-04-04 10:00+05:30');
insert into ba_quotations (quotation_no, revision, contact_id, status, total, created_by, owner_id, created_at, sent_at, sent_by)
  select 'NPT-' || n, 1, id, 'SENT', 10000, test.id('zn_ba2'), test.id('zn_ba2'), '2026-04-04 10:00+05:30', '2026-04-04 11:00+05:30', test.id('zn_ba2') from s where n in (1, 2);
set session_replication_role = origin;
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) values ('BUSINESS_ASSOCIATE', 'QUOTATIONS', 2, '2026-01-01');
select test.check(test.nrun('2026-04-04 14:00') = '{"targets": 1, "scores": 0, "failed": 1}' and test.nn('zn_ba2') like '%2 quotations sent this month: you reached your target of 2.', 'one person''s failure keeps nobody else''s notice away', test.nn('zn_ba2'));
select test.check((select count(*) = 1 from audit_logs where action = 'SP_ERROR' and entity_id = test.id('zn_bab') and metadata ->> 'job' = 'MONTH_TARGETS') and (select outcome = 'FAILED' from sales_performance_notice_checks where profile_id = test.id('zn_bab') and from_day = '2026-04-01'),
  'it is written to the audit log', 0);
drop trigger nbreak on sales_motivation_events;
select test.check(test.nrun('2026-04-04 16:00') ->> 'targets' = '0' and test.nrun('2026-04-05 15:00') ->> 'targets' = '1', 'and tried again the next day', test.nn('zn_bab'));

\echo '   2. the score: personal best, better than the week before'
create or replace function test.nrep(p_who text, p_kind text, p_from date, p_score numeric, p_rating text default 'GOOD', p_version int default 1, p_role text default 'BUSINESS_ASSOCIATE') returns void language sql as $$
  insert into sales_performance_reports (profile_id, kind, from_day, to_day, version, reason, sales_role, figures, categories, policy, activity_points, activity_max, result_points, result_max, coverage, score, rating)
  values (test.id(p_who), p_kind, p_from, case p_kind when 'WEEK' then p_from + 6 else (p_from + interval '1 month')::date - 1 end, p_version, case when p_version > 1 then 'corrected' end, p_role, '{}', '[]', '{}', 0, 50, 0, 50, 100, p_score, p_rating) $$;
delete from sales_motivation_targets; delete from sales_motivation_events; delete from notifications where type like 'SM_%'; delete from sales_performance_notice_checks;
-- weeks from Monday 6 April; the run is on Monday 11 May for the week of 4 May
select test.nrep('zn_ba', 'WEEK', d, v) from (values ('2026-04-13'::date, 60), ('2026-04-20', 72.04), ('2026-04-27', 55), ('2026-05-04', 72.06)) x(d, v);      -- best by 0.1
select test.nrep('zn_ba2', 'WEEK', d, v) from (values ('2026-04-13'::date, 90), ('2026-04-20', 50), ('2026-04-27', 61.5), ('2026-05-04', 62.5)) x(d, v);       -- 1 point up, not the best
select test.nrep('zn_bab', 'WEEK', d, v) from (values ('2026-04-27'::date, 61.5), ('2026-05-04', 62.4)) x(d, v);                                                    -- less than 1 point up
select test.nrep('zn_ex', 'WEEK', d, v, 'GOOD', 1, 'SALES_EXECUTIVE') from (values ('2026-04-27'::date, 80), ('2026-05-04', 41)) x(d, v);                                                        -- worse
select test.nrep('zn_tc', 'WEEK', '2026-04-27', 20, 'NOT_ENOUGH_DATA', 1, 'TELECALLER'); select test.nrep('zn_tc', 'WEEK', '2026-05-04', 70, 'GOOD', 1, 'TELECALLER');               -- nothing to compare with
select test.nrun('2026-05-11 10:59');
select test.check(not exists (select 1 from sales_performance_notice_checks), 'not before 11:00: the summary and the morning message come first', 0);
update sales_motivation_settings set summaries_enabled = false;
select test.check(test.nrun('2026-05-11 11:00') ->> 'scores' = '0', 'not while the summaries are switched off', 0);
update sales_motivation_settings set summaries_enabled = true;
select test.check(test.nrun('2026-05-11 11:00') = '{"targets": 0, "scores": 2, "failed": 0}', 'two people have something to be proud of', (select jsonb_agg(title || body) from notifications where type like 'SM_%'));
select test.check(test.nn('zn_ba') = 'Your best week so far: Your performance score last week was 72.1, the highest of your 4 weeks. Congratulations!', 'the personal best, one notice and not two', test.nn('zn_ba'));
select test.check(test.nn('zn_ba2') = 'Better than the week before: Your performance score last week was 62.5, up from 61.5 the week before. Keep it up!', 'better than the week before', test.nn('zn_ba2'));
select test.check(test.nn('zn_bab') = '-' and test.nn('zn_ex') = '-' and test.nn('zn_tc') = '-', 'nothing for less than a point, for a lower score (never mentioned), or without a rated week before', test.nn('zn_ex'));
select test.check((select count(*) = 5 and count(*) filter (where outcome = 'NOTICE') = 2 from sales_performance_notice_checks where kind = 'WEEK_SCORE') and test.nrun('2026-05-11 11:05') ->> 'scores' = '0' and test.nrun('2026-05-12 11:00') ->> 'scores' = '0',
  'once', (select count(*) from sales_performance_notice_checks));
select test.check((select bool_and(e.category = 'ACHIEVEMENT' and e.metric = 'SCORE' and e.points = 0) from sales_motivation_events e) and (select bool_and(n.data ->> 'category' = 'ACHIEVEMENT') from notifications n where n.type in ('SM_PERSONAL_BEST', 'SM_SCORE_UP')), 'shown among the achievements, without points', 0);
-- too late; and in time on Wednesday
select test.nrep('zn_bab', 'WEEK', '2026-05-11', 90); 
select test.check(test.nrun('2026-05-21 12:00') ->> 'scores' = '0' and test.nn('zn_bab') = '-', 'four days later it is old news', test.nn('zn_bab'));
select test.check(test.nrun('2026-05-20 12:00') ->> 'scores' = '1' and test.nn('zn_bab') like 'Better than the week before: % was 90, up from 62.4 %', 'three days later it is still told: with three weeks nothing is called a best', test.nn('zn_bab'));
-- a corrected week counts as corrected; another role is another score
update sales_performance_reports set superseded_at = now() where profile_id = test.id('zn_ba2') and from_day = '2026-04-13'; select test.nrep('zn_ba2', 'WEEK', '2026-04-13', 40, 'NEEDS_IMPROVEMENT', 2);
select test.nrep('zn_ba2', 'WEEK', '2026-05-11', 70);
select test.nrep('zn_ba', 'WEEK', '2026-05-11', 95, 'OUTSTANDING', 1, 'SALES_EXECUTIVE');
select test.check(test.nrun('2026-05-18 12:00') ->> 'scores' = '1' and test.nn('zn_ba2') like '% / Your best week so far: Your performance score last week was 70, the highest of your 5 weeks. Congratulations!', 'compared with the corrected report', test.nn('zn_ba2'));
select test.check(test.nn('zn_ba') !~ '95', 'and never with the score of another role', test.nn('zn_ba'));
-- months: the 1st of June 2026 is a Monday
select test.nrep('zn_ba', 'MONTH', d, v) from (values ('2026-03-01'::date, 60), ('2026-04-01', 66), ('2026-05-01', 71)) x(d, v);
select test.nrep('zn_ba2', 'MONTH', d, v) from (values ('2026-04-01'::date, 60), ('2026-05-01', 80)) x(d, v);
select test.nrep('zn_ex', 'MONTH', d, v, 'GOOD', 1, 'SALES_EXECUTIVE') from (values ('2026-03-01'::date, 60), ('2026-04-01', 60), ('2026-05-01', 60)) x(d, v);
select test.check(test.nrun('2026-06-01 11:30') ->> 'scores' = '1' and test.nn('zn_ba') like '% / Your best month so far: Your performance score in May 2026 was 71, the highest of your 3 months. Congratulations!', 'the best month', test.nn('zn_ba'));
select test.check(test.nn('zn_ba2') !~ 'month so far' and test.nn('zn_ex') = '-', 'not with one earlier month, and not for the same score again', test.nn('zn_ba2'));

\echo '   3. the rules of every motivation notice'
update sales_motivation_settings set daily_cap = 1;
select test.nrep('zn_ex', 'WEEK', '2026-06-01', 50, 'GOOD', 1, 'SALES_EXECUTIVE'); select test.nrep('zn_ex', 'WEEK', '2026-06-08', 60, 'GOOD', 1, 'SALES_EXECUTIVE');
insert into sales_motivation_events (profile_id, kind, category, metric, day, dedupe_key) values (test.id('zn_ex'), 'DAILY_REMINDER', 'REMINDER', 'DAILY', '2026-06-15', 'npt-cap');
select test.check(test.nrun('2026-06-15 11:00') ->> 'scores' = '0' and test.nn('zn_ex') = '-', 'nothing above the daily limit', test.nn('zn_ex'));
select test.check(not exists (select 1 from sales_motivation_events where status = 'SUPPRESSED') and not exists (select 1 from sales_performance_notice_checks where profile_id = test.id('zn_ex') and from_day = '2026-06-08'), 'and the notice is not used up', 0);
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) values ('SALES_EXECUTIVE', 'LEADS_PITCHED', 1, '2026-01-01');
set session_replication_role = replica;
insert into lead_pitch_history (customer_id, created_by, created_at, pitched_at, service_code, package_name, customer_response)
  select id, test.id('zn_ex'), '2026-06-12 10:00+05:30', '2026-06-12 10:00+05:30', 'AI_CALLING', 'Gold', 'they like it' from s where n = 1;
set session_replication_role = origin;
select test.check(test.nrun('2026-06-16 11:00') = '{"targets": 0, "scores": 1, "failed": 0}' and test.nn('zn_ex') like 'Better than the week before: % was 60, up from 50 %', 'it comes the next day, and takes that day''s place', test.nn('zn_ex'));
select test.check(test.nrun('2026-06-17 11:00') ->> 'targets' = '1' and test.nn('zn_ex') like '% / Monthly target reached: Congratulations! 1 lead pitched this month: you reached your target of 1.', 'the monthly target waits its turn as well', test.nn('zn_ex'));
select test.check((select relrowsecurity from pg_class where oid = 'public.sales_performance_notice_checks'::regclass) and not has_table_privilege('authenticated', 'public.sales_performance_notice_checks', 'select'), 'nobody reads the table of checks', 0);
select test.login('zn_ba'); set role authenticated;
select test.must_fail($$select public.sales_performance_notices_run()$$, 'an employee cannot start the run', 'permission denied');
select test.must_fail($$select private.sp_score_notice(gen_random_uuid())$$, 'nor read another person''s score through it', 'permission denied');
reset role; select test.login('sa'); set role authenticated;
select test.must_fail($$select public.sales_performance_notices_run()$$, 'nor the Managing Director', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);
rollback;
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SALES PERFORMANCE NOTICE TESTS PASSED ==='
