-- =============================================================================
-- Sales performance evaluation stage 4 (migration 20270621000100): stored daily, weekly and monthly reports, history, corrections, a sale that moves to Support.
-- Everything happens in one transaction that is rolled back. The recording is made to begin on Thursday 5 March 2026, and the 5-minute run is called with the time of
-- the mornings after it. Facts are written straight into their tables (session_replication_role = replica), except the attribution, which goes through the real function.
--   rps-a: "RPS One" (Team Lead zr_tl; Telecaller zr_tc; Business Associate zr_ba; Sales Executive zr_ex), "RPS Two" (Team Lead zr_tl2; zr_ba2), Support (zr_sup); Head zr_dh
--   rps-b: "RPS Three" (Team Lead zr_tl3; zr_bab); Head zr_dhb; zr_ceo (at home in rps-c) manages both departments
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 155. Sales performance stage 4: stored reports, history, corrections'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270621000100_sales_performance_reports.sql
\i supabase/migrations/20270621000100_sales_performance_reports.sql
begin;
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.rid(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
insert into departments (slug, name) values ('rps-a', 'RPS Alpha'), ('rps-b', 'RPS Beta'), ('rps-c', 'RPS Gamma');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('rps-a', 'RPS One', 'SALES'), ('rps-a', 'RPS Two', 'SALES'), ('rps-a', 'RPS Support', 'SUPPORT'), ('rps-b', 'RPS Three', 'SALES')) t(s, n, dv) on t.s = d.slug;
create or replace function test.rpsman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rps.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RPS ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.rpsman('zr_dh', 'DEPARTMENT_HEAD', 'rps-a', null, 'SALES');
select test.service(); select test.rpsman('zr_dhb', 'DEPARTMENT_HEAD', 'rps-b', null, 'SALES');
select test.service(); select test.rpsman('zr_ceo', 'DEPARTMENT_HEAD', 'rps-c', null, 'SALES');
select test.service(); select test.rpsman('zr_tl', 'TEAM_HEAD', 'rps-a', 'RPS One');
select test.service(); select test.rpsman('zr_tl2', 'TEAM_HEAD', 'rps-a', 'RPS Two');
select test.service(); select test.rpsman('zr_tl3', 'TEAM_HEAD', 'rps-b', 'RPS Three');
select test.service(); select test.rpsman(n, 'TEAM_MEMBER', 'rps-a', 'RPS One') from unnest(array['zr_tc', 'zr_ba', 'zr_ex']) n;
select test.service(); select test.rpsman('zr_ba2', 'TEAM_MEMBER', 'rps-a', 'RPS Two');
select test.service(); select test.rpsman('zr_sup', 'TEAM_MEMBER', 'rps-a', 'RPS Support');
select test.service(); select test.rpsman('zr_bab', 'TEAM_MEMBER', 'rps-b', 'RPS Three');
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
-- the people of the other suites join later: they have no report in March
update profiles set approved_at = '2026-12-01', created_at = '2026-12-01' where email not like 'rps.%@example.com';
update profiles set approved_at = '2025-12-01', created_at = '2025-12-01' where email like 'rps.%@example.com';
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('zr_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id in (test.id('zr_ba'), test.id('zr_ba2'), test.id('zr_bab'));
delete from department_access where profile_id = test.id('zr_ceo');
insert into department_access (profile_id, department_id, division) values (test.id('zr_ceo'), test.rid('rps-a'), 'SALES'), (test.id('zr_ceo'), test.rid('rps-b'), 'SALES');
delete from office_holidays where day between '2026-01-01' and '2026-12-31';
insert into office_holidays (day, name) values ('2026-03-25', 'RPS holiday');
update attendance_settings set reminder_days = '{1,2,3,4,5,6}', reminders_paused_on = null;
delete from sales_performance_policies;
insert into sales_performance_policies (effective_from) values ('2000-01-01');
delete from sales_motivation_targets; delete from sales_motivation_demo_targets; delete from telecaller_targets;
insert into sales_motivation_targets (sales_role, metric, department_id, daily_value, weekly_value, monthly_value, effective_from) values
  ('BUSINESS_ASSOCIATE', 'LEADS_CONTACTED', null, 2, null, null, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'CONVERSIONS', null, null, null, 2, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'REVENUE', null, null, null, 100000, '2026-01-01');
delete from sales_performance_reports; delete from sales_performance_runs;
insert into sales_performance_runs (kind, from_day, to_day, finished_at) values ('START', '2026-03-05', '2026-03-05', now());

create temp table s (k text primary key, id uuid default gen_random_uuid(), p uuid default gen_random_uuid()); grant all on s to authenticated;
insert into s (k) values ('S1'), ('S2'), ('S3');
create or replace function test.rc(k text) returns uuid language sql as $$ select id from s where s.k = rc.k $$;
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage, lead_status, created_at, stage_changed_at)
  select s.id, test.id('zr_ba'), test.team('rps-a', 'RPS One'), test.rid('rps-a'), 'RPS ' || k, '981220000' || right(k, 1), 'CUSTOMER', 'CONTACTED', '2026-02-01', '2026-03-10 12:00+05:30' from s;
-- a verified payment and its credit, as the real steps leave them
create or replace function test.rsale(k text, p_amount numeric, p_at timestamptz, p_who text, p_team text) returns void language plpgsql as $$ begin
  insert into customer_payments (id, customer_id, payment_type, amount, status, source, recorded_by, recorded_at, verified_at) select s.p, s.id, 'PART', p_amount, 'VERIFIED', 'SALES', test.id(p_who), p_at, p_at from s where s.k = rsale.k;
  insert into revenue_attributions (order_key, customer_id, division, department_id, source) select 'SALE:' || s.id, s.id, 'SALES', private.revenue_department(test.rid('rps-a'), 'SALES'), 'ACQUISITION' from s where s.k = rsale.k;
  insert into sales_performance_credits (payment_source, payment_id, kind, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role, closer_department_id, closer_team_id)
    select 'CUSTOMER_PAYMENT', s.p, 'VERIFIED', s.id, p_amount, 'SALES', private.revenue_department(test.rid('rps-a'), 'SALES'), private.sm_day(p_at), p_at, test.id(p_who), 'BUSINESS_ASSOCIATE', test.rid('rps-a'), test.team('rps-a', p_team) from s where s.k = rsale.k;
end $$;
select test.rsale('S1', 50000, '2026-03-10 12:00+05:30', 'zr_ba', 'RPS One');
select test.rsale('S3', 60000, '2026-03-12 12:00+05:30', 'zr_ba2', 'RPS Two');
set session_replication_role = origin;

create or replace function test.run(p_at text, p_limit int default 200) returns jsonb language sql as $$ select public.sales_performance_reports_run((p_at || '+05:30')::timestamptz, p_limit, 300) $$;
create or replace function test.rr(p_who text, p_kind text default 'MONTH', p_from date default '2026-03-01') returns sales_performance_reports language sql security definer as $$
  select r.* from public.sales_performance_reports r where r.profile_id = test.id(p_who) and r.kind = p_kind and r.from_day = p_from and r.superseded_at is null $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   1. when a report is stored'
select test.check(test.run('2026-03-05 23:00') - 'skipped' = '{"stored": 0, "periods": 0, "failed": 0, "more": false}', 'the day the recording begins is not over yet', test.run('2026-03-05 23:00'));
select test.check(test.run('2026-03-06 05:59') ->> 'skipped' = 'TOO_EARLY' and not exists (select 1 from sales_performance_reports), 'nothing before 6:00 in the morning', 0);
select test.check(test.run('2026-03-06 06:00') = '{"stored": 5, "periods": 1, "failed": 0, "more": false}', 'at 6:00 the day before is stored for the five who are scored', (select count(*) from sales_performance_reports));
select test.check((select count(*) = 5 and bool_and(kind = 'DAY' and from_day = '2026-03-05' and version = 1) from sales_performance_reports)
  and not exists (select 1 from sales_performance_reports where profile_id in (test.id('zr_tl'), test.id('zr_dh'), test.id('zr_sup'))), 'not for a Team Lead, a Department Head or Support', 0);
select test.check(test.run('2026-03-06 06:05') ->> 'stored' = '0', 'five minutes later there is nothing left to do', test.run('2026-03-06 06:10'));
select test.check(test.run('2026-03-07 06:00', 2) = '{"stored": 2, "periods": 0, "failed": 0, "more": true}', 'a run takes a limited number of people', 0);
select test.check((select finished_at is null from sales_performance_runs where kind = 'DAY' and from_day = '2026-03-06'), 'and the day is not done yet', 0);
select test.check(test.run('2026-03-07 06:05', 2) ->> 'stored' = '2' and test.run('2026-03-07 06:10', 2) = '{"stored": 1, "periods": 1, "failed": 0, "more": false}', 'the next runs take the rest, nobody twice',
  (select count(*) from sales_performance_reports where from_day = '2026-03-06'));
-- Monday 9 March: Saturday, no Sunday, and the week
select test.check(test.run('2026-03-09 06:00') = '{"stored": 10, "periods": 2, "failed": 0, "more": false}', 'on Monday Saturday and the week are stored', (select jsonb_agg(to_jsonb(r)) from sales_performance_runs r));
select test.check((select skipped and people = 0 from sales_performance_runs where kind = 'DAY' and from_day = '2026-03-08') and (select (from_day, to_day)::text from sales_performance_runs where kind = 'WEEK') = '(2026-03-02,2026-03-08)',
  'a Sunday has no daily report, a week runs from Monday to Sunday', 0);
-- the system was down until 1 April: everything is caught up
create temp table caught as select test.run('2026-04-01 09:00') as r from generate_series(1, 3);
select test.check((select (max(r::text) filter (where r ->> 'more' = 'false')) is not null and bool_and(r ->> 'failed' = '0') from caught), 'after a stop everything that is over is caught up', (select jsonb_agg(r) from caught));
select test.check((select string_agg(kind || ' ' || n, ', ' order by kind) from (select kind, count(*) as n from sales_performance_runs where kind <> 'START' and finished_at is not null and not skipped group by kind) x) = 'DAY 22, MONTH 1, WEEK 4',
  '22 working days (no Sunday, no holiday), 4 weeks, 1 month', (select jsonb_agg(kind || from_day) from sales_performance_runs));
select test.check((select count(*) from sales_performance_reports) = 27 * 5 and (select bool_and(people = 5) from sales_performance_runs where kind <> 'START' and not skipped), 'five people each', (select count(*) from sales_performance_reports));

\echo '   2. what is stored'
-- lead contact 0 of 50 (25 working days x 2), 1 sale of 2 = 12.5, 50,000 of 100,000 = 12.5: 25 of the 65 points that apply
select test.check((select (score, coverage, rating, sales_role, department_name, team_name)::text from test.rr('zr_ba')) = '(38.46,65,REQUIRES_ATTENTION,BUSINESS_ASSOCIATE,"RPS Alpha","RPS One")'
  or (select round(score, 2) = 38.46 and coverage = 65 and rating = 'REQUIRES_ATTENTION' and department_name = 'RPS Alpha' and team_name = 'RPS One' and sales_role = 'BUSINESS_ASSOCIATE' from test.rr('zr_ba')),
  'March of the Business Associate: 25 of 65 points, 38.46', (select (score, coverage, rating, sales_role, department_name, team_name)::text from test.rr('zr_ba')));
select test.check((select count(*) from sales_performance_reports r cross join lateral private.sp_evaluate(array[r.profile_id], r.kind, r.from_day, r.to_day) e
  where (r.figures, r.categories, r.score, r.rating, r.coverage, r.activity_points, r.result_points) is distinct from (e.figures, e.categories, e.score, e.rating, e.coverage, e.activity_points, e.result_points)
    and r.kind <> 'DAY') = 0, 'every stored week and month is what the calculation says', 0);
select test.check((select r.policy #>> '{weights,revenue}' = '25.00' or (r.policy #>> '{weights,revenue}')::numeric = 25 from test.rr('zr_ba') r) and (select not r.policy ? 'setBy' from test.rr('zr_ba') r), 'with the weights and limits it was made with', (select policy from test.rr('zr_ba')));
create temp table kept as select id, to_jsonb(r) as j from sales_performance_reports r;

\echo '   3. reading a stored period'
create or replace function test.g(p_who text default null, p_kind text default 'MONTH', p_day date default '2026-03-15') returns jsonb language sql as $$ select public.sales_performance_get(test.id(p_who), p_kind, p_day) $$;
create or replace function test.n(p jsonb) returns text language sql as $$ select coalesce(string_agg(replace(i #>> '{employee,name}', 'RPS ', ''), ' ' order by i #>> '{employee,name}'), '-') from jsonb_array_elements(p -> 'items') x(i) $$;
create or replace function test.l(p_extra text default '') returns jsonb language plpgsql as $$ declare r jsonb; begin
  execute 'select public.sales_performance_list(p_kind => ''MONTH'', p_day => ''2026-03-15'', p_page_size => 100' || p_extra || ')' into r; return r; end $$;
create or replace function test.hist(p_who text default null, p_kind text default 'MONTH', p_page int default 1, p_size int default 12) returns jsonb language sql as $$ select public.sales_performance_history(test.id(p_who), p_kind, p_page, p_size) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
-- what the person did is changed behind the report's back: a second sale of 30,000 that was entered late
set session_replication_role = replica;
select test.rsale('S2', 30000, '2026-03-20 12:00+05:30', 'zr_ba', 'RPS One');
set session_replication_role = origin;
set role authenticated; select test.login('zr_ba');
select test.check(round((test.g() ->> 'score')::numeric, 2) = 38.46 and test.g() #>> '{report,version}' = '1' and test.g() #>> '{report,correction}' is null and (test.g() ->> 'evaluated')::boolean
  and (test.g() #>> '{figures,verifiedRevenue}')::numeric = 50000, 'a month that is over is answered as it was stored', test.g());
select test.check(test.g() ? 'previous' and test.g() #>> '{previous,from}' = '2026-02-01' and test.g(null, 'DAY', '2026-03-10') #>> '{report,version}' = '1' and test.g(null, 'WEEK', '2026-03-10') #>> '{report,version}' = '1', 'also a day and a week, with the period before', 0);
select test.check(test.g(null, 'MONTH', '2026-04-10') -> 'report' = 'null'::jsonb and round((test.g(null, 'MONTH', '2026-04-10') #>> '{previous,score}')::numeric, 2) = 38.46, 'April is not stored: calculated, and compared with the stored March', test.g(null, 'MONTH', '2026-04-10') -> 'previous');
select test.check((public.sales_performance_get(null, 'CUSTOM', null, '2026-03-01', '2026-03-31') #>> '{figures,verifiedRevenue}')::numeric = 80000, 'a range of one''s own choice is always calculated', 0);
select test.must_fail($$select test.g('zr_ex')$$, 'a colleague''s report', 'NOT_FOUND');
select test.check(test.n(test.l()) = 'ba' and (test.l() ->> 'stored')::boolean, 'in the list only themselves', test.l());
select test.login('zr_tl'); select test.check(test.n(test.l()) = 'ba ex tc' and round((select (i ->> 'score')::numeric from jsonb_array_elements(test.l() -> 'items') i where i #>> '{employee,name}' = 'RPS ba'), 2) = 38.46, 'a Team Lead: the stored reports of their team', test.n(test.l()));
select test.must_fail($$select test.g('zr_ba2')$$, 'not of the other team', 'NOT_FOUND');
select test.login('zr_dh'); select test.check(test.n(test.l()) = 'ba ba2 ex tc' and (test.l() #>> '{totals,people}')::int = 4, 'a Department Head: the department', test.n(test.l()));
select test.check(test.n(test.l(format(', p_team => %L', test.team('rps-a', 'RPS Two')))) = 'ba2' and test.n(test.l(', p_role => ''TELECALLER''')) = 'tc' and (test.l(', p_page => 1, p_sort => ''NAME''') #>> '{items,0,report,version}') = '1', 'by team and by role', 0);
select test.must_fail($$select test.g('zr_bab')$$, 'not of another department', 'NOT_FOUND');
select test.login('zr_ceo'); select test.check(test.n(test.l()) = 'ba ba2 bab ex tc', 'a CEO: the departments they manage', test.n(test.l()));
select test.login('hr_head'); select test.check(test.n(test.l()) = 'ba ba2 bab ex tc', 'HR: everybody', test.n(test.l()));
select test.login('acc_m'); select test.check(test.n(test.l()) = '-', 'Accounts: nobody', test.n(test.l()));
select test.login('zr_sup'); select test.check(test.n(test.l()) = '-', 'Support: nobody', test.n(test.l()));
select test.must_fail($$select test.hist('zr_ba')$$, 'nor a history', 'NOT_FOUND');
reset role; select set_config('request.jwt.claims', '', false);

\echo '   4. later changes do not touch it'
savepoint a;
set session_replication_role = replica;
update sales_performance_policies set effective_to = '2026-04-30';
insert into sales_performance_policies (w_lead_contact, w_follow_ups, w_demos, w_pitches, w_conversions, w_revenue, effective_from) values (0, 0, 0, 0, 50, 50, '2026-05-01');
update sales_motivation_targets set monthly_value = 5 where metric = 'CONVERSIONS';
update departments set name = 'RPS Alpha renamed' where slug = 'rps-a';
update profiles set department_id = test.rid('rps-b'), team_id = test.team('rps-b', 'RPS Three'), manager_id = test.id('zr_tl3'), sales_sub_role = null where id = test.id('zr_ba');      -- moved, and another role
update profiles set status = 'SUSPENDED' where id = test.id('zr_ex');                                                                                    -- left
set session_replication_role = origin;
select test.check(not exists (select 1 from kept k join sales_performance_reports r on r.id = k.id where to_jsonb(r) <> k.j), 'new weights, targets, names, a transfer and a leaver change no stored report', 0);
select test.check(test.run('2026-04-02 06:00') ->> 'stored' = '4' and (test.rr('zr_ba', 'DAY', '2026-04-01')).department_id = test.rid('rps-b'), 'the first day after the move is stored in the new department', 0);
set role authenticated; select test.login('zr_dh');
select test.check((test.hist('zr_ba', 'DAY') ->> 'total')::int = 22 and test.hist('zr_ba', 'DAY') #>> '{items,0,from}' = '2026-03-31', 'the old department''s history ends with the move', test.hist('zr_ba', 'DAY') ->> 'total');
select test.check(test.n(test.l()) = 'ba ba2 ex tc' and (select i #>> '{employee,departmentName}' = 'RPS Alpha' and i #>> '{employee,salesRole}' = 'BUSINESS_ASSOCIATE' from jsonb_array_elements(test.l() -> 'items') i where i #>> '{employee,name}' = 'RPS ba'),
  'the old department keeps the report of somebody who moved or left, with the role and names of that time', test.l());
select test.check(test.g('zr_ba') #>> '{employee,teamName}' = 'RPS One' and (test.hist('zr_ba') ->> 'total')::int = 1, 'and can open it, and the history of that time', test.hist('zr_ba'));
select test.must_fail($$select test.g('zr_ba', 'MONTH', '2026-04-10')$$, 'but nothing from after the move', 'NOT_FOUND');
select test.login('zr_dhb'); select test.check(test.n(test.l()) = 'bab' and test.g('zr_ba') #>> '{report,version}' = '1' and (test.hist('zr_ba') ->> 'total')::int = 1, 'the new department does not get the old result in its list, but can read the person''s history', test.n(test.l()));
select test.login('zr_tl3'); select test.check(test.n(test.l()) = 'ba bab', 'the new Team Lead sees the earlier reports of their people', test.n(test.l()));
select test.login('zr_tl'); select test.check(test.n(test.l()) = 'ex tc', 'the old one no longer, but still the reports of somebody who has left', test.n(test.l()));
select test.login('sa');
select test.must_fail($$select public.sales_performance_report_correct((test.rr('zr_ba')).id, 'Late payment')$$, 'a correction of somebody who has another role, department or team now', 'CONFLICT: This person has changed');
select test.must_fail($$select public.sales_performance_report_correct((test.rr('zr_ex')).id, 'Late payment')$$, 'or who has left', 'CONFLICT: This person has changed');
reset role; select set_config('request.jwt.claims', '', false);
rollback to savepoint a;

\echo '   5. corrections'
create or replace function test.corr(p_who text, p_reason text, p_preview boolean default false) returns jsonb language sql as $$ select public.sales_performance_report_correct((test.rr(p_who)).id, p_reason, p_preview) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
set role authenticated;
select test.login('zr_ba'); select test.must_fail($$select test.corr('zr_ba', 'I deserve more')$$, 'the employee', 'FORBIDDEN');
select test.login('zr_tl'); select test.must_fail($$select test.corr('zr_ba', 'please correct')$$, 'the Team Lead', 'FORBIDDEN');
select test.login('zr_dh'); select test.must_fail($$select test.corr('zr_ba', 'please correct')$$, 'the Department Head', 'FORBIDDEN');
select test.login('zr_ceo'); select test.must_fail($$select test.corr('zr_ba', 'please correct', true)$$, 'the CEO, not even to look', 'FORBIDDEN');
select test.login('hr_head'); select test.must_fail($$select test.corr('zr_ba', 'please correct')$$, 'HR', 'FORBIDDEN');
select test.login('sa');
-- 2 sales of 2 = 25, 80,000 of 100,000 = 20: 45 of 65
select test.check((test.corr('zr_ba', null, true) ->> 'changed')::boolean and round((test.corr('zr_ba', null, true) #>> '{before,score}')::numeric, 2) = 38.46 and round((test.corr('zr_ba', null, true) #>> '{after,score}')::numeric, 2) = 69.23,
  'the Managing Director sees first what it would become', test.corr('zr_ba', null, true));
select test.check((test.rr('zr_ba')).version = 1, 'which writes nothing', 0);
select test.must_fail($$select test.corr('zr_ba', '  ok ')$$, 'without a real reason', 'VALIDATION_ERROR: Say why');
select test.must_fail($$select test.corr('zr_ba2', 'Just to be sure')$$, 'when nothing is different', 'CONFLICT: Calculated again');
select test.must_fail($$select public.sales_performance_report_correct(gen_random_uuid(), 'Late payment')$$, 'an unknown report', 'NOT_FOUND');
create temp table c as select test.corr('zr_ba', 'Sale S2 was entered late') as j;
select test.check((select round((j ->> 'score')::numeric, 2) = 69.23 and j ->> 'rating' = 'GOOD' and j #>> '{report,version}' = '2' and j #>> '{report,correction,reason}' = 'Sale S2 was entered late' and jsonb_array_length(j -> 'versions') = 2 from c),
  'a correction is a new version with the reason', (select j from c));
select test.must_fail($$select test.corr('zr_ba', 'Once more')$$, 'the same correction again', 'CONFLICT: Calculated again');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select to_jsonb(r) - 'superseded_at' = k.j - 'superseded_at' and r.superseded_at is not null from sales_performance_reports r join kept k on k.id = r.id where r.profile_id = test.id('zr_ba') and r.kind = 'MONTH' and r.version = 1), 'the old version stays as it was', 0);
select test.check((select count(*) = 1 and bool_and(actor_id = test.id('sa') and metadata ->> 'reason' = 'Sale S2 was entered late' and round((metadata #>> '{before,score}')::numeric, 2) = 38.46) from audit_logs where action = 'SP_REPORT_CORRECTED' and metadata ->> 'employee' = test.id('zr_ba')::text),
  'the audit log says who, why, before and after', (select jsonb_agg(metadata) from audit_logs where action = 'SP_REPORT_CORRECTED'));
set role authenticated; select test.login('zr_ba');
select test.check(test.g() #>> '{report,version}' = '2' and round((test.g() ->> 'score')::numeric, 2) = 69.23 and round((test.g(null, 'MONTH', '2026-04-10') #>> '{previous,score}')::numeric, 2) = 69.23, 'the employee sees the newest version', test.g());
select test.check((select j #>> '{report,current}' = 'false' and round((j ->> 'score')::numeric, 2) = 38.46 from (select public.sales_performance_report_get((x ->> 'id')::uuid) as j from c, jsonb_array_elements(c.j -> 'versions') x where x ->> 'version' = '1') o), 'and can still open the old one', 0);
select test.must_fail($$select public.sales_performance_report_get((test.rr('zr_ba2')).id)$$, 'not a colleague''s by its number', 'NOT_FOUND');
select test.login('sa');
select test.must_fail($$select public.sales_performance_report_correct((x ->> 'id')::uuid, 'The old one') from c, jsonb_array_elements(c.j -> 'versions') x where x ->> 'version' = '1'$$, 'correcting an old version', 'CONFLICT: This report has already been corrected');
select test.login('zr_dh'); select test.check((select i #>> '{report,version}' = '2' and i #>> '{report,correctedAt}' is not null from jsonb_array_elements(test.l() -> 'items') i where i #>> '{employee,name}' = 'RPS ba') and (test.l() ->> 'total')::int = 4, 'the list has the newest version, once', test.l());
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.run('2026-04-01 10:00') ->> 'stored' = '0', 'and the run does not make a third', 0);

\echo '   6. history'
set role authenticated; select test.login('zr_ba');
select test.check((test.hist(null, 'DAY') ->> 'total')::int = 22 and jsonb_array_length(test.hist(null, 'DAY') -> 'items') = 12 and test.hist(null, 'DAY') #>> '{items,0,from}' = '2026-03-31' and jsonb_array_length(test.hist(null, 'DAY', 2) -> 'items') = 10, 'the stored days, the newest first, page by page', test.hist(null, 'DAY') ->> 'total');
select test.check((test.hist() ->> 'total')::int = 1 and test.hist() #>> '{items,0,version}' = '2' and (test.hist() #>> '{items,0,verifiedRevenue}')::numeric = 80000 and (test.hist(null, 'WEEK') ->> 'total')::int = 4, 'a corrected month is one line', test.hist());
select test.must_fail($$select test.hist('zr_ex')$$, 'a colleague''s history', 'NOT_FOUND'); select test.must_fail($$select public.sales_performance_history(gen_random_uuid())$$, 'nor whether somebody exists', 'NOT_FOUND: You cannot see');
select test.must_fail($$select test.hist(null, 'YEAR')$$, 'an unknown kind', 'VALIDATION_ERROR');
select test.login('zr_tl'); select test.check((test.hist('zr_ba') ->> 'total')::int = 1, 'a Team Lead: of their people', 0); select test.must_fail($$select test.hist('zr_ba2')$$, 'not of the other team', 'NOT_FOUND');
reset role; select set_config('request.jwt.claims', '', false);

\echo '   7. a sale that moves to Support'
set role authenticated; select test.login('sa');
select test.check((public.set_order_attribution('SALE:' || test.rc('S1'), 'SUPPORT', null, 'It was a Support customer') ->> 'division') = 'SUPPORT', 'the Super Admin moves the sale of 50,000', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select division = 'SUPPORT' and amount = 50000 and closer_id = test.id('zr_ba') and day = '2026-03-10' from sales_performance_credits where customer_id = test.rc('S1')), 'its credit moves at once, with the same people, amount and day',
  (select to_jsonb(x) from sales_performance_credits x where customer_id = test.rc('S1')));
select test.check((select bool_and(division = 'SALES') from sales_performance_credits where customer_id in (test.rc('S2'), test.rc('S3'))), 'no other sale moves', 0);
select test.check(round((test.rr('zr_ba')).score, 2) = 69.23, 'the stored report stays', 0);
set role authenticated; select test.login('sa');
-- 1 sale of 2 = 12.5, 30,000 = 7.5: 20 of 65
select test.check(round((test.corr('zr_ba', 'Sale S1 belongs to Support') ->> 'score')::numeric, 2) = 30.77 and (test.rr('zr_ba')).version = 3, 'until the Managing Director corrects it', (test.rr('zr_ba')).score);
select test.check((public.set_order_attribution('SALE:' || test.rc('S1'), 'SALES', null, 'No, it was a sale') ->> 'division') = 'SALES', 'and back', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select division = 'SALES' from sales_performance_credits where customer_id = test.rc('S1')), 'the credit follows', 0);
select test.must_fail($$update sales_performance_credits set division = 'SUPPORT' where customer_id = test.rc('S1')$$, 'a credit cannot be moved by itself', 'never edited');
select test.must_fail($$update sales_performance_credits set amount = 1 where customer_id = test.rc('S1')$$, 'nor its amount be changed', 'never edited');

\echo '   8. nobody edits a report'
select test.must_fail($$update sales_performance_reports set score = 100 where version = 1$$, 'a score', 'never edited');
select test.must_fail($$update sales_performance_reports set figures = '{}' where version = 1$$, 'the figures', 'never edited');
select test.must_fail($$update sales_performance_reports set superseded_at = null where superseded_at is not null$$, 'an old version back into force', 'never edited');
set role authenticated; select test.login('sa');
select test.must_fail($$select 1 from public.sales_performance_reports$$, 'the table is not open, not even to the Managing Director', 'permission denied');
select test.must_fail($$select 1 from public.sales_performance_runs$$, 'nor the log of the runs', 'permission denied');
select test.must_fail($$select public.sales_performance_reports_run()$$, 'and only the server stores reports', 'permission denied');
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.sales_performance_history()$$, 'a signed-out caller: history', 'permission denied');
select test.must_fail($$select public.sales_performance_report_get(gen_random_uuid())$$, 'a report', 'permission denied');
select test.must_fail($$select public.sales_performance_report_correct(gen_random_uuid(), 'reason')$$, 'a correction', 'permission denied');
reset role;
select test.check((select string_agg(f.proname, ', ') from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'private' and (f.proname like 'sp\_%' or f.proname like 'tg\_sp\_%')
    and (has_function_privilege('authenticated', f.oid, 'execute') or has_function_privilege('anon', f.oid, 'execute'))) is null, 'the private functions belong to the server', 0);

\echo '   9. one person''s data does not stop the others'
create or replace function test.rfirst() returns uuid language sql security definer as $$ select id from public.profiles where full_name in ('RPS tc', 'RPS ba', 'RPS ex', 'RPS ba2', 'RPS bab') order by id limit 1 $$;
create or replace function test.rbreak() returns trigger language plpgsql as $$ begin if new.profile_id = test.rfirst() then raise exception 'broken data'; end if; return new; end $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
create trigger rbreak before insert on sales_performance_reports for each row execute function test.rbreak();
-- two at a time, the broken one first: it is noted once and not tried again and again
select test.check(test.run('2026-04-02 06:00', 2) = '{"stored": 1, "periods": 0, "failed": 1, "more": true}', 'the other one of the two is stored', (select to_jsonb(r) from sales_performance_runs r where kind = 'DAY' and from_day = '2026-04-01'));
select test.check(test.run('2026-04-02 06:05', 2) = '{"stored": 2, "periods": 0, "failed": 0, "more": true}' and test.run('2026-04-02 06:10', 2) = '{"stored": 1, "periods": 1, "failed": 0, "more": false}', 'then the rest', (select to_jsonb(r) from sales_performance_runs r where kind = 'DAY' and from_day = '2026-04-01'));
select test.check((select failed = array[test.rfirst()] and finished_at is not null and people = 4 from sales_performance_runs where kind = 'DAY' and from_day = '2026-04-01')
  and (select count(*) = 1 from audit_logs where action = 'SP_ERROR' and entity_id = test.rfirst() and metadata ->> 'job' = 'REPORT' and metadata ->> 'error' = 'broken data'), 'the failure is on record once, and the day is done', 0);
drop trigger rbreak on sales_performance_reports;
set role authenticated; select test.login('sa');
select test.check((select g -> 'report' = 'null'::jsonb and (g ->> 'evaluated')::boolean from (select public.sales_performance_get(test.rfirst(), 'DAY', '2026-04-01') as g) x), 'that person''s day is calculated when it is read', 0);
select test.check((select (l ->> 'stored')::boolean and (l ->> 'failed')::int = 1 from (select public.sales_performance_list('DAY', '2026-04-01') as l) x), 'and the list says that one report is missing', 0);
reset role; select set_config('request.jwt.claims', '', false);
rollback;
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SALES PERFORMANCE REPORT TESTS PASSED ==='
