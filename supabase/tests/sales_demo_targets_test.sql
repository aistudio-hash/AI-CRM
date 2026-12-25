-- =============================================================================
-- Sales Motivation stage 7 (migration 20270617000100): demo targets of Business Associates, progress against them, the morning message and the new-target message.
-- Synthetic departments only:
--   dt-a: "Sales One" (Team Lead dt_tl; Telecaller dt_tc; Business Associates dt_ba, dt_ba2; Sales Executive dt_ex), "Sales Two" (Business Associate dt_ba3),
--         a Support team (dt_sup); Department Head dt_dha
--   dt-b: "Sales Beta" (Business Associate dt_bab); Department Head dt_dhb
-- The parts that use the real clock (demos of today, saving a target) run with no quiet hours; the scheduled run takes its clock as an argument, on fixed days.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 147. Sales Motivation stage 7: demo targets, progress, the morning message, the new-target message'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql
\i supabase/migrations/20270609000200_sales_motivation_center.sql
\i supabase/migrations/20270613000100_sales_motivation_admin.sql
\i supabase/migrations/20270614000100_sales_motivation_summaries.sql
\i supabase/migrations/20270617000100_sales_demo_targets.sql
\i supabase/migrations/20270617000100_sales_demo_targets.sql

delete from sales_motivation_schedule_log where profile_id in (select id from profiles where email like 'smq.%@example.com');
delete from sales_motivation_points where profile_id in (select id from profiles where email like 'smq.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smq.%@example.com');
delete from notifications where recipient_id in (select id from profiles where email like 'smq.%@example.com');
delete from ba_demos where title = 'SMT demo';
delete from ba_contacts where assigned_to in (select id from profiles where email like 'smq.%@example.com');
delete from customers where department_id in (select id from departments where slug like 'dt-%');
delete from sales_motivation_demo_targets;
delete from telecaller_targets where profile_id in (select id from profiles where email like 'smq.%@example.com');
delete from leave_requests where employee_id in (select id from profiles where email like 'smq.%@example.com');
delete from auth.users where email like 'smq.%@example.com';
delete from test.users where name like 'dt\_%';
delete from teams where department_id in (select id from departments where slug like 'dt-%');
delete from departments where slug like 'dt-%';
delete from sales_motivation_targets where effective_to is null;
-- (switched off while the people and the facts are made)
update sales_motivation_settings set enabled = false, summaries_enabled = true, push_enabled = true, quiet_start = '00:00', quiet_end = '00:00', reminder_time = '17:30',
  morning_time = '10:00', daily_cap = 4, cooldown_minutes = 60;
insert into departments (slug, name) values ('dt-a', 'SMT Alpha'), ('dt-b', 'SMT Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('dt-a', 'Sales One', 'SALES'), ('dt-a', 'Sales Two', 'SALES'), ('dt-a', 'Support', 'SUPPORT'), ('dt-b', 'Sales Beta', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.smtman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'smq.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SMT ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.smtman('dt_dha', 'DEPARTMENT_HEAD', 'dt-a', null, 'SALES');
select test.service(); select test.smtman('dt_dhb', 'DEPARTMENT_HEAD', 'dt-b', null, 'SALES');
select test.service(); select test.smtman('dt_tl', 'TEAM_HEAD', 'dt-a', 'Sales One');
select test.service(); select test.smtman(n, 'TEAM_MEMBER', 'dt-a', 'Sales One') from unnest(array['dt_tc', 'dt_ba', 'dt_ba2', 'dt_ex']) n;
select test.service(); select test.smtman('dt_ba3', 'TEAM_MEMBER', 'dt-a', 'Sales Two');
select test.service(); select test.smtman('dt_sup', 'TEAM_MEMBER', 'dt-a', 'Support');
select test.service(); select test.smtman('dt_bab', 'TEAM_MEMBER', 'dt-b', 'Sales Beta');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dt_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id in (test.id('dt_ba'), test.id('dt_ba2'), test.id('dt_ba3'), test.id('dt_bab'));

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.smttoday() returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
-- the last notice of a kind a person got
create or replace function test.smtnote(p_who text, p_kind text) returns text language sql as $$
  select n.title || ' | ' || n.body from sales_motivation_events e join notifications n on n.id = e.notification_id
   where e.profile_id = test.id(p_who) and e.kind = p_kind order by e.created_at desc limit 1 $$;
create or replace function test.smtcount(p_who text, p_kind text) returns integer language sql as $$
  select count(*)::int from sales_motivation_events where profile_id = test.id(p_who) and kind = p_kind and status = 'SENT' $$;
create or replace function test.smterrors() returns integer language sql as $$ select count(*)::int from audit_logs where action = 'SM_ERROR' $$;
-- set a target as the signed-in person
create or replace function test.smtset(p_scope text, p_id uuid, p_n numeric, p_from date default test.smttoday(), p_extra jsonb default '{}') returns jsonb language sql as $$
  select public.sales_motivation_demo_target_set(jsonb_build_object('scopeType', p_scope,
    case p_scope when 'DEPARTMENT' then 'departmentId' when 'TEAM' then 'teamId' else 'profileId' end, p_id, 'dailyDemos', p_n, 'effectiveFrom', p_from) || p_extra) $$;
-- the scheduled run sees at most 300 people per call: run it until everybody has been seen
create or replace function test.smtrun(p_now timestamptz) returns integer language plpgsql as $$
declare n int := 0; r jsonb;
begin
  for i in 1..6 loop r := public.sales_motivation_schedule_run(p_now); n := n + (r->>'mornings')::int; end loop;
  return n;
end $$;
create or replace function test.smtmorning(p_who text, p_day date) returns text language sql as $$
  select l.outcome || coalesce(' | ' || e.status || coalesce(':' || e.suppressed_reason, '') || coalesce(' | ' || n.title || ' | ' || n.body, ''), '')
    from sales_motivation_schedule_log l
    left join sales_motivation_events e on e.profile_id = l.profile_id and e.kind = 'MORNING_TARGET' and e.day = p_day
    left join notifications n on n.id = e.notification_id
   where l.profile_id = test.id(p_who) and l.job = 'MORNING_TARGET' and l.period_key = p_day::text $$;
-- the ids of the departments and teams, looked up here: the row-level security hides another department's team from test.team() (the refusals below would then
-- pass for the wrong reason, with no id at all)
create or replace function test.smtx(p text) returns uuid language sql security definer as $$
  select id from (select 'a' as k, d.id from public.departments d where d.slug = 'dt-a' union all select 'b', d.id from public.departments d where d.slug = 'dt-b'
    union all select t.name, t.id from public.teams t join public.departments d on d.id = t.department_id where d.slug like 'dt-%') x where x.k = p $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.check((select count(*) from unnest(array['a', 'b', 'Sales One', 'Sales Two', 'Support', 'Sales Beta']) k where test.smtx(k) is not null) = 6, 'the departments and teams of this test are there', 0);
create temp table smter as select test.smterrors() as n;

create temp table smtl (id uuid);
insert into smtl select gen_random_uuid() from generate_series(1, 1);
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage)
  select id, test.id('dt_ba'), test.team('dt-a', 'Sales One'), test.dept('dt-a'), 'SMT lead', '9600000147', 'LEAD' from smtl;
insert into ba_contacts (lead_id, department_id, assigned_to) select id, test.dept('dt-a'), test.id('dt_ba') from smtl;
-- one valid demo of today (just after India's midnight: "2 hours ago" would be yesterday in the first hours of the day)
create or replace function test.smtdemo(p_ba text, p_days_ago integer default 0) returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, authorised_person_attended)
  select c.id, 'SMT demo', x.s, x.s + interval '1 hour', 'ONLINE', test.id(p_ba), 'COMPLETED', test.id(p_ba), true
    from public.ba_contacts c, (select ((test.smttoday() - p_days_ago)::timestamp at time zone 'Asia/Kolkata') + interval '1 minute' as s) x
   where c.assigned_to = test.id('dt_ba') limit 1
  returning id $$;

-- ---- 1. who may set, see and remove a demo target ----------------------------------------------------------------------------------------------
\echo '   1. who may set, see and remove a target'
set role authenticated; select test.login('dt_ba');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 1)$$, 'a Business Associate cannot set their own target', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_demo_targets_list()$$, 'nor read the list', 'FORBIDDEN');
select test.must_fail($$select * from public.sales_motivation_demo_targets$$, 'nor the table', 'permission denied');
select test.login('dt_tl');
select test.must_fail($$select test.smtset('TEAM', test.smtx('Sales One'), 3)$$, 'a Team Lead cannot set a target, not even for their own team', 'FORBIDDEN');
select test.login('dt_sup');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 3)$$, 'a Support employee cannot', 'FORBIDDEN');
select test.login('dt_dhb');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 3)$$, 'the head of another department cannot, for a person', 'FORBIDDEN');
select test.must_fail($$select test.smtset('TEAM', test.smtx('Sales One'), 3)$$, 'for a team', 'FORBIDDEN');
select test.must_fail($$select test.smtset('DEPARTMENT', test.smtx('a'), 3)$$, 'or for the department', 'FORBIDDEN');
select test.must_fail($$select test.smtset('TEAM', test.smtx('Sales One'), 3, test.smttoday(), jsonb_build_object('departmentId', test.smtx('b')))$$,
  'sending their own department along with another department''s team changes nothing', 'FORBIDDEN');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 3, test.smttoday(), jsonb_build_object('departmentId', test.smtx('b')))$$,
  'nor with another department''s person', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_motivation_demo_targets_list()$$, 'a signed-out caller cannot read', 'permission denied');
select test.must_fail($$select public.sales_motivation_demo_target_set('{}')$$, 'nor set', 'permission denied');
reset role;
select test.check((select count(*) from sales_motivation_demo_targets) = 0, 'and no target was written by any of them', 0);

set role authenticated; select test.login('dt_dha');
create temp table smtr as select test.smtset('DEPARTMENT', test.smtx('a'), 6) as d;
select test.check((select d->>'canManage' from smtr) = 'true' and (select jsonb_array_length(d->'items') from smtr) = 1 and (select d->'items'->0->>'dailyDemos' from smtr) = '6'
  and (select d->'items'->0->>'state' from smtr) = 'CURRENT' and (select d->'items'->0->>'name' from smtr) = 'SMT Alpha', 'the Department Head sets the department''s target', (select d::text from smtr));
select test.check((select string_agg(x->>'name', ',') from smtr, jsonb_array_elements(d->'options'->'people') x) = 'SMT ba,SMT ba2,SMT ba3',
  'and may choose only the Business Associates of the department (no Telecaller, Executive, Support or other department)', (select d->'options' from smtr));
select test.check((select string_agg(x->>'name', ',') from smtr, jsonb_array_elements(d->'options'->'teams') x) = 'Sales One,Sales Two'
  and (select string_agg(x->>'name', ',') from smtr, jsonb_array_elements(d->'options'->'departments') x) = 'SMT Alpha', 'and only its Sales teams', (select d->'options' from smtr));
select test.check(jsonb_array_length(test.smtset('TEAM', test.smtx('Sales One'), 5)->'items') = 2, 'the team''s target', 0);
select test.check(jsonb_array_length(test.smtset('EMPLOYEE', test.id('dt_ba'), 4)->'items') = 3, 'and a person''s', 0);
select test.login('sa');
select test.check((test.smtset('EMPLOYEE', test.id('dt_bab'), 2)->'items') @> '[{"name":"SMT bab","dailyDemos":2}]', 'the Super Admin sets one in any department', 0);
select test.login('dt_tl');
select test.check((select count(*) from jsonb_array_elements(public.sales_motivation_demo_targets_list()->'items') x where x->>'canManage' = 'false' and x->>'name' in ('Sales One', 'SMT Alpha', 'SMT ba')) = 3
  and jsonb_array_length(public.sales_motivation_demo_targets_list()->'items') = 3,
  'the Team Lead reads what applies to their team, and may change none', public.sales_motivation_demo_targets_list()->'items');
select test.check(public.sales_motivation_demo_targets_list()->>'canManage' = 'false' and jsonb_array_length(public.sales_motivation_demo_targets_list()->'options'->'people') = 0,
  'and gets no choices', 0);
select test.login('dt_dhb');
select test.check((select string_agg(x->>'name', ',') from jsonb_array_elements(public.sales_motivation_demo_targets_list()->'items') x) = 'SMT bab', 'the other head sees only their own department', 0);
reset role; select set_config('request.jwt.claims', '', false);
create temp table smtid as select id from sales_motivation_demo_targets where profile_id = test.id('dt_ba');
grant select on smtid to authenticated;
set role authenticated; select test.login('dt_dhb');
select test.must_fail($$select public.sales_motivation_demo_target_end((select id from smtid))$$, 'the other head cannot remove it, and is not told it exists', 'NOT_FOUND');
select test.login('dt_tl');
select test.must_fail($$select public.sales_motivation_demo_target_end((select id from smtid))$$, 'the Team Lead cannot remove it', 'FORBIDDEN');
select test.login('dt_ba');
select test.must_fail($$select public.sales_motivation_demo_target_end((select id from smtid))$$, 'nor the Business Associate', 'NOT_FOUND');

-- ---- 2. validation --------------------------------------------------------------------------------------------------------------------------------
\echo '   2. what is refused'
select test.login('dt_dha');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_tc'), 3)$$, 'a Telecaller has no demo target', 'Choose a Business Associate');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ex'), 3)$$, 'nor a Sales Executive here', 'Choose a Business Associate');
select test.must_fail($$select test.smtset('TEAM', test.smtx('Support'), 3)$$, 'nor a Support team', 'Choose a Sales team');
select test.must_fail(format($$select test.smtset('EMPLOYEE', test.id('dt_ba'), %s)$$, n), 'not ' || n || ' demos', 'whole number') from unnest(array['0', '-1', '101', '2.5']) n;
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 3, test.smttoday() - 1)$$, 'not from yesterday', 'today or a later date');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 3, test.smttoday() + 400)$$, 'not more than a year ahead', 'today or a later date');
select test.must_fail($$select test.smtset('EMPLOYEE', test.id('dt_ba'), 3, test.smttoday(), '{"effectiveFrom":"2027-02-31"}')$$, 'not on a day that does not exist', 'today or a later date');
select test.must_fail($$select public.sales_motivation_demo_target_set('{"scopeType":"DESIGNATION","dailyDemos":3}')$$, 'not for an unknown scope', 'Choose where');
select test.must_fail($$select public.sales_motivation_demo_target_set('{"scopeType":"TEAM","teamId":"x","dailyDemos":3}')$$, 'not for a team that is none', 'FORBIDDEN');
select test.login('sa');
select test.must_fail($$select public.sales_motivation_demo_target_set(jsonb_build_object('scopeType', 'DEPARTMENT', 'dailyDemos', 3, 'effectiveFrom', test.smttoday()))$$,
  'and not without a department', 'Choose the department');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 3. which target applies ----------------------------------------------------------------------------------------------------------------------
\echo '   3. the person''s own target, else the team''s, the department''s, the general one'
insert into sales_motivation_targets (sales_role, metric, daily_value, effective_from) values
  ('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 9, date '2026-01-01'), ('SALES_EXECUTIVE', 'DEMOS_COMPLETED', 7, date '2026-01-01');
create or replace function test.smttarget(p_who text, p_day date default test.smttoday()) returns numeric language sql as $$ select private.sm_demo_target_for(test.id(p_who), private.sm_role_of(test.id(p_who)), p_day) $$;
select test.check(test.smttarget('dt_ba') = 4 and test.smttarget('dt_ba2') = 5 and test.smttarget('dt_ba3') = 6 and test.smttarget('dt_ex') = 7,
  'own 4, team 5, department 6; the Sales Executive keeps the role''s 7', array[test.smttarget('dt_ba'), test.smttarget('dt_ba2'), test.smttarget('dt_ba3'), test.smttarget('dt_ex')]);
select test.check(test.smttarget('dt_ba', test.smttoday() - 1) = 9, 'and the days before keep the general target of then', test.smttarget('dt_ba', test.smttoday() - 1));
select test.check((select (i->>'target')::numeric from jsonb_array_elements(private.sm_progress(test.id('dt_ba'))) i where i->>'metric' = 'DEMOS_COMPLETED') = 4, 'their progress shows their own target', 0);
select test.check(private.sm_range_percent(test.id('dt_ba'), 'BUSINESS_ASSOCIATE', test.smttoday(), test.smttoday(), 2) = 50, 'and the percentages use it', 0);
select test.check(private.sm_reminder_text(test.id('dt_ba'), test.smttoday()) like 'You have completed 0 of 4 demos today.%', 'and the reminder', private.sm_reminder_text(test.id('dt_ba'), test.smttoday()));
-- a change, a planned change and a removal
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba2'), 3); select test.smtset('EMPLOYEE', test.id('dt_ba2'), 8, test.smttoday() + 5);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smttarget('dt_ba2') = 3 and test.smttarget('dt_ba2', test.smttoday() + 4) = 3 and test.smttarget('dt_ba2', test.smttoday() + 5) = 8, 'a planned target starts on its day', 0);
create temp table smtp as select id, effective_from from sales_motivation_demo_targets where profile_id = test.id('dt_ba2');
grant select on smtp to authenticated;
set role authenticated; select test.login('dt_dha');
select public.sales_motivation_demo_target_end((select id from smtp where effective_from > test.smttoday()));
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smttarget('dt_ba2', test.smttoday() + 5) = 3 and (select effective_to is null from sales_motivation_demo_targets where profile_id = test.id('dt_ba2')),
  'cancelling the planned one lets the current one go on', test.smttarget('dt_ba2', test.smttoday() + 5));
set role authenticated; select test.login('dt_dha');
select public.sales_motivation_demo_target_end((select id from smtp where effective_from = test.smttoday()));
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smttarget('dt_ba2') = 5, 'removing the person''s target brings back the team''s', test.smttarget('dt_ba2'));
insert into sales_motivation_demo_targets (scope_type, profile_id, daily_demos, effective_from) values ('EMPLOYEE', test.id('dt_ba2'), 2, test.smttoday() - 10);
truncate smtp; insert into smtp select id, effective_from from sales_motivation_demo_targets where profile_id = test.id('dt_ba2');
set role authenticated; select test.login('dt_dha');
select public.sales_motivation_demo_target_end((select id from smtp));
select test.must_fail($$select public.sales_motivation_demo_target_end((select id from smtp))$$, 'a target that has ended cannot be removed again', 'already ended');
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smttarget('dt_ba2') = 5 and test.smttarget('dt_ba2', test.smttoday() - 1) = 2, 'one that was in force stays in the history', 0);
select test.check((select count(*) from audit_logs where action in ('SM_DEMO_TARGET_SET', 'SM_DEMO_TARGET_ENDED') and entity_type = 'sales_demo_target' and actor_id = test.id('dt_dha')) >= 8, 'every change is in the audit log', 0);

-- ---- 4. nothing while the system is off ------------------------------------------------------------------------------------------------------------
select test.check((select count(*) from sales_motivation_events e join profiles p on p.id = e.profile_id where p.email like 'smq.%') = 0, 'while the system is off, no target sent a message', 0);
update sales_motivation_settings set enabled = true;

-- ---- 5. demo by demo -------------------------------------------------------------------------------------------------------------------------------
\echo '   5. the progress of a Business Associate, demo by demo (target 4)'
select test.smtdemo('dt_ba');
select test.check(test.smtnote('dt_ba', 'DEMO_DONE') = 'Great start | 1 of 4 demos done. Great start, 3 more to go! You earned 5 motivation points!', 'the first', test.smtnote('dt_ba', 'DEMO_DONE'));
select test.smtdemo('dt_ba');
select test.check(test.smtnote('dt_ba', 'DEMO_DONE') = 'Halfway there | 2 of 4 demos done. Halfway there, keep going! You earned 5 motivation points!', 'halfway', test.smtnote('dt_ba', 'DEMO_DONE'));
select test.smtdemo('dt_ba');
select test.check(test.smtnote('dt_ba', 'DEMO_DONE') = 'Almost there | 3 of 4 demos done. Just 1 more to reach today''s target! You earned 5 motivation points!', 'almost there', test.smtnote('dt_ba', 'DEMO_DONE'));
create temp table smtd as select test.smtdemo('dt_ba') as id;
select test.check(test.smtnote('dt_ba', 'DEMO_TARGET_DONE') like 'Daily demo target completed | Excellent work! You completed your daily target of 4 demos.%You earned 5 motivation points!'
  and test.smtcount('dt_ba', 'DEMO_DONE') = 3, 'the target completed, in one notice', test.smtnote('dt_ba', 'DEMO_TARGET_DONE'));
select test.smtdemo('dt_ba');
select test.check(test.smtnote('dt_ba', 'DEMOS_GOAL') = 'Beyond your target | You completed 5 demos today, 1 more than your target. Amazing work! You earned 30 motivation points!',
  'beyond it, with the bonus for 5 demos in the same notice', test.smtnote('dt_ba', 'DEMOS_GOAL'));
select test.check((select sum(points) from sales_motivation_points where profile_id = test.id('dt_ba')) = 50, 'the points are as before: 5 for each demo and 25 for five in a day',
  (select sum(points) from sales_motivation_points where profile_id = test.id('dt_ba')));
select test.check((select sum(points) from sales_motivation_events where profile_id = test.id('dt_ba') and status = 'SENT') = 50, 'and each is announced once', 0);
-- the same demo cancelled and completed again
update ba_demos set status = 'CANCELLED' where id = (select id from smtd);
update ba_demos set status = 'COMPLETED' where id = (select id from smtd);
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('dt_ba')) = 5, 'a demo undone and completed again sends nothing twice', (select count(*) from sales_motivation_events where profile_id = test.id('dt_ba')));
-- a demo of yesterday, entered today: no "today" target text
select test.smtdemo('dt_ba2', 1);
select test.check(test.smtnote('dt_ba2', 'DEMO_DONE') not like '%of%demos done%', 'a demo of an earlier day is not counted against today''s target', test.smtnote('dt_ba2', 'DEMO_DONE'));
-- no points for a demo: the progress is still told
update sales_motivation_rules set active = false where code = 'DEMO_COMPLETED';
select test.smtdemo('dt_ba3');
select test.check(test.smtnote('dt_ba3', 'DEMO_DONE') = 'Great start | 1 of 6 demos done. Great start, 5 more to go!', 'with the demo points switched off the progress is still told, with no points', test.smtnote('dt_ba3', 'DEMO_DONE'));
update sales_motivation_rules set active = true where code = 'DEMO_COMPLETED';
-- a Sales Executive and a Business Associate without any target keep the text of stage 2
select test.smtdemo('dt_ex');
select test.check(test.smtnote('dt_ex', 'DEMO_DONE') like 'Demo completed | You have completed 1 demo today. Complete 4 more demos%', 'a Sales Executive''s notice is unchanged', test.smtnote('dt_ex', 'DEMO_DONE'));
delete from sales_motivation_targets where effective_to is null;
delete from sales_motivation_demo_targets where profile_id = test.id('dt_bab');
select test.smtdemo('dt_bab');
select test.check(test.smtnote('dt_bab', 'DEMO_DONE') like 'Demo completed | You have completed 1 demo today. Complete 4 more demos%', 'and a Business Associate''s without a target', test.smtnote('dt_bab', 'DEMO_DONE'));
select test.check((select string_agg(x.title, ',' order by g.t, g.n) from (values (1, 1), (2, 1), (3, 1), (3, 2), (10, 3), (10, 5), (10, 6), (10, 8), (10, 9), (10, 12)) g(t, n), private.sm_demo_progress_text(g.n, g.t) x)
  = 'Demo completed,Almost there,Great start,Almost there,Demo completed,Halfway there,Demo completed,Almost there,Almost there,Beyond your target', 'the steps for other targets',
  (select string_agg(x.title, ',' order by g.t, g.n) from (values (1, 1), (2, 1), (3, 1), (3, 2), (10, 3), (10, 5), (10, 6), (10, 8), (10, 9), (10, 12)) g(t, n), private.sm_demo_progress_text(g.n, g.t) x));

-- ---- 6. the new-target message ----------------------------------------------------------------------------------------------------------------------
\echo '   6. a target set or changed'
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smq.%');
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba'), 7);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtnote('dt_ba', 'TARGET_SET') = 'New daily target | Your new daily target is 7 demos, starting today. You can do it!', 'a Business Associate is told', test.smtnote('dt_ba', 'TARGET_SET'));
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba'), 7);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtcount('dt_ba', 'TARGET_SET') = 1, 'the same target saved twice is told once', test.smtcount('dt_ba', 'TARGET_SET'));
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba'), 3); select test.smtset('EMPLOYEE', test.id('dt_ba'), 1);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtnote('dt_ba', 'TARGET_SET') like '%is 1 demo, starting today%', 'a correction within the hour is told too: neither the cooldown nor the day''s limit leaves a stale number', test.smtnote('dt_ba', 'TARGET_SET'));
-- a team's target reaches those it applies to, not the one with their own; a department's not those with a team target
set role authenticated; select test.login('dt_dha');
select test.smtset('TEAM', test.smtx('Sales One'), 3);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtnote('dt_ba2', 'TARGET_SET') like '%is 3 demos, starting today%' and test.smtnote('dt_ba', 'TARGET_SET') like '%is 1 demo,%', 'the team''s target is told to the team, not to the one who has their own', 0);
select test.check(test.smtcount('dt_ex', 'TARGET_SET') + test.smtcount('dt_tc', 'TARGET_SET') + test.smtcount('dt_ba3', 'TARGET_SET') + test.smtcount('dt_bab', 'TARGET_SET') = 0,
  'nor to a Sales Executive, a Telecaller, another team or another department', 0);
-- (dt_ba2 had 2 yesterday) back to 2 after being told 3: told. The same after the morning message said another number
set role authenticated; select test.login('dt_dha');
select test.smtset('TEAM', test.smtx('Sales One'), 2);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtnote('dt_ba2', 'TARGET_SET') like '%is 2 demos, starting today%', 'back to yesterday''s number after another was told', test.smtnote('dt_ba2', 'TARGET_SET'));
delete from sales_motivation_events where profile_id = test.id('dt_ba2');
select private.sm_emit(test.id('dt_ba2'), 'MORNING_TARGET', 'TARGET', 'DEMOS_COMPLETED', test.smttoday(), 'MT:' || test.id('dt_ba2') || ':' || test.smttoday() || ':5', 'Your target for today', 'Good morning!');
set role authenticated; select test.login('dt_dha');
select test.smtset('TEAM', test.smtx('Sales One'), 2);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtcount('dt_ba2', 'TARGET_SET') = 1, 'or after the morning message said another', test.smtcount('dt_ba2', 'TARGET_SET'));
set role authenticated; select test.login('dt_dha');
select test.smtset('DEPARTMENT', test.smtx('a'), 5);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtcount('dt_ba3', 'TARGET_SET') = 1, 'the department''s to those with neither', test.smtcount('dt_ba3', 'TARGET_SET'));
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba3'), 4, date '2027-01-05' + greatest(0, test.smttoday() - date '2027-01-05') + 3);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtnote('dt_ba3', 'TARGET_SET') ~ 'is 4 demos, starting [0-9]{1,2} [A-Z][a-z]{2}\. You can do it!$', 'a later start says the date', test.smtnote('dt_ba3', 'TARGET_SET'));
-- the general number of the Managing Director
insert into sales_motivation_targets (sales_role, metric, daily_value, effective_from) values ('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 5, test.smttoday());
select test.check(test.smtnote('dt_bab', 'TARGET_SET') like '%is 5 demos, starting today%' and test.smtnote('dt_ba', 'TARGET_SET') like '%is 1 demo,%', 'the general target only to those with no other', test.smtnote('dt_bab', 'TARGET_SET'));
update sales_motivation_targets set daily_value = 6 where sales_role = 'BUSINESS_ASSOCIATE' and metric = 'DEMOS_COMPLETED' and effective_to is null;
update sales_motivation_targets set daily_value = 5 where sales_role = 'BUSINESS_ASSOCIATE' and metric = 'DEMOS_COMPLETED' and effective_to is null;
select test.check(test.smtnote('dt_bab', 'TARGET_SET') like '%is 5 demos,%' and test.smtcount('dt_bab', 'TARGET_SET') = 3, 'a number changed and changed back is told both times', test.smtcount('dt_bab', 'TARGET_SET'));
-- the Telecaller's call target, through the existing function
set role authenticated; select test.login('dt_dha');
select public.tc_target_set(jsonb_build_object('scopeType', 'EMPLOYEE', 'profileId', test.id('dt_tc'), 'dailyCalls', 80, 'effectiveFrom', test.smttoday()));
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtnote('dt_tc', 'TARGET_SET') = 'New daily target | Your new daily target is 80 calls, starting today. You can do it!', 'a Telecaller is told their call target', test.smtnote('dt_tc', 'TARGET_SET'));
set role authenticated; select test.login('dt_dha');
select public.tc_target_set(jsonb_build_object('scopeType', 'TEAM', 'teamId', test.smtx('Sales One'), 'dailyCalls', 50, 'effectiveFrom', test.smttoday()));
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smtcount('dt_tc', 'TARGET_SET') = 1, 'a team target that does not apply to them is not told', 0);
-- in the quiet hours nothing is sent; and the saving never fails
update sales_motivation_settings set quiet_start = ((now() - interval '1 hour') at time zone 'Asia/Kolkata')::time, quiet_end = ((now() + interval '1 hour') at time zone 'Asia/Kolkata')::time;
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba'), 5);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.smttarget('dt_ba') = 5 and test.smtnote('dt_ba', 'TARGET_SET') like '%is 1 demo,%'
  and (select count(*) from sales_motivation_events where profile_id = test.id('dt_ba') and kind = 'TARGET_SET' and suppressed_reason = 'QUIET_HOURS') = 1, 'saved in the quiet hours: no message, and the target counts', 0);
update sales_motivation_settings set quiet_start = '00:00', quiet_end = '00:00';
select test.check((select count(*) from sales_motivation_events e join profiles p on p.id = e.profile_id where p.email like 'smq.%' and e.kind = 'TARGET_SET' and e.day <> test.smttoday()) = 0, 'each on the day it was set', 0);
select test.check(test.smterrors() = (select n from smter), 'and no step failed', test.smterrors());
-- a failure inside the message never blocks the target
alter table sales_motivation_events rename to sales_motivation_events_x;
set role authenticated; select test.login('dt_dha');
select test.smtset('EMPLOYEE', test.id('dt_ba'), 4);
reset role; select set_config('request.jwt.claims', '', false);
alter table sales_motivation_events_x rename to sales_motivation_events;
select test.check(test.smttarget('dt_ba') = 4 and test.smterrors() > (select n from smter), 'the target is saved even when the message fails, and the failure is recorded', 0);
truncate smter; insert into smter select test.smterrors();

-- ---- 7. the morning message ---------------------------------------------------------------------------------------------------------------------------
\echo '   7. the morning message (Tuesday 26 May 2026 and the days around it)'
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smq.%');
delete from sales_motivation_demo_targets; delete from sales_motivation_targets where effective_to is null;
delete from telecaller_targets where profile_id = test.id('dt_tc') or team_id = test.smtx('Sales One');
update sales_motivation_settings set enabled = false;
insert into telecaller_targets (scope_type, profile_id, daily_calls, effective_from) values ('EMPLOYEE', test.id('dt_tc'), 80, date '2026-01-01');
insert into sales_motivation_demo_targets (scope_type, profile_id, daily_demos, effective_from) values ('EMPLOYEE', test.id('dt_ba'), 4, date '2026-01-01'), ('EMPLOYEE', test.id('dt_ba2'), 1, date '2026-01-01');
insert into sales_motivation_targets (sales_role, metric, daily_value, effective_from) values ('SALES_EXECUTIVE', 'DEMOS_COMPLETED', 3, date '2026-01-01');
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 10:05+05:30')->>'skipped' = 'DISABLED', 'nothing while the system is off', 0);
update sales_motivation_settings set enabled = true, summaries_enabled = false, quiet_start = '21:00', quiet_end = '09:00';
select test.check(public.sales_motivation_schedule_run(timestamptz '2026-05-26 10:05+05:30')->>'skipped' = 'SUMMARIES_OFF', 'nor with the reminder and the summaries off', 0);
update sales_motivation_settings set summaries_enabled = true;
select test.check(test.smtrun(timestamptz '2026-05-26 09:55+05:30') = 0 and test.smtrun(timestamptz '2026-05-26 12:00+05:30') = 0 and test.smtmorning('dt_ba', date '2026-05-26') is null, 'nor before the time or 2 hours after it', 0);
select test.smtrun(timestamptz '2026-05-26 10:05+05:30');
select test.check(test.smtmorning('dt_tc', date '2026-05-26') = 'NOTICE | SENT | Your target for today | Good morning! Today''s target is 80 calls. You can do it!', 'the Telecaller', test.smtmorning('dt_tc', date '2026-05-26'));
select test.check(test.smtmorning('dt_ba', date '2026-05-26') = 'NOTICE | SENT | Your target for today | Good morning! Today''s target is 4 demos. You can do it!', 'the Business Associate', test.smtmorning('dt_ba', date '2026-05-26'));
select test.check(test.smtmorning('dt_ba2', date '2026-05-26') like '%target is 1 demo. You can do it!', 'one demo, not "1 demos"', test.smtmorning('dt_ba2', date '2026-05-26'));
select test.check(test.smtmorning('dt_ba3', date '2026-05-26') = 'NOTHING_DUE', 'no target, no message', test.smtmorning('dt_ba3', date '2026-05-26'));
select test.check(test.smtmorning('dt_ex', date '2026-05-26') is null and test.smtmorning('dt_sup', date '2026-05-26') is null and test.smtmorning('dt_tl', date '2026-05-26') is null,
  'nobody else: no Sales Executive, Support employee or Team Lead', 0);
select test.check(test.smtrun(timestamptz '2026-05-26 10:10+05:30') = 0 and test.smtcount('dt_ba', 'MORNING_TARGET') = 1, 'once a day', 0);
-- leave, a half day, a Sunday, a holiday
insert into leave_requests (employee_id, leave_type, half_day_shift, start_date, end_date, reason, status) values
  (test.id('dt_ba'), 'FULL_DAY', null, date '2026-05-27', date '2026-05-27', 'SMT leave', 'APPROVED'), (test.id('dt_tc'), 'HALF_DAY', 'MORNING', date '2026-05-27', date '2026-05-27', 'SMT leave', 'APPROVED'),
  (test.id('dt_ba2'), 'HALF_DAY', 'AFTERNOON', date '2026-05-27', date '2026-05-27', 'SMT leave', 'APPROVED');
select test.smtrun(timestamptz '2026-05-27 10:05+05:30');
select test.check(test.smtmorning('dt_ba', date '2026-05-27') = 'NOTHING_DUE' and test.smtmorning('dt_tc', date '2026-05-27') = 'NOTHING_DUE' and test.smtmorning('dt_ba2', date '2026-05-27') like 'NOTICE | SENT%',
  'not on approved leave that covers the morning; with only the afternoon off, yes', test.smtmorning('dt_ba2', date '2026-05-27'));
select test.check(test.smtrun(timestamptz '2026-05-31 10:05+05:30') = 0 and test.smtmorning('dt_ba', date '2026-05-31') is null, 'not on a Sunday', 0);
insert into office_holidays (day, name) values (date '2026-05-28', 'SMT holiday') on conflict do nothing;
select test.check(test.smtrun(timestamptz '2026-05-28 10:05+05:30') = 0 and test.smtmorning('dt_ba', date '2026-05-28') is null, 'nor on a holiday', 0);
delete from office_holidays where name = 'SMT holiday';
-- another time; the reminder of the same day is separate
update sales_motivation_settings set morning_time = '09:30';
select test.smtrun(timestamptz '2026-05-29 09:35+05:30');
select test.check(test.smtmorning('dt_ba', date '2026-05-29') like 'NOTICE | SENT%', 'at the time the Managing Director chose', test.smtmorning('dt_ba', date '2026-05-29'));
select public.sales_motivation_schedule_run(timestamptz '2026-05-29 17:35+05:30') from generate_series(1, 6);
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('dt_ba') and kind = 'DAILY_REMINDER' and day = date '2026-05-29' and status = 'SENT') = 1, 'and the evening reminder still comes', 0);
select test.check(test.smterrors() = (select n from smter), 'no step failed', test.smterrors());

-- ---- 8. the setting ------------------------------------------------------------------------------------------------------------------------------------
\echo '   8. the morning time'
set role authenticated; select test.login('sa');
select test.check(public.sales_motivation_settings_get()->>'morningTime' = '09:30', 'the settings show it', 0);
select test.check(public.sales_motivation_settings_set('{"morningTime":"10:15"}')->>'morningTime' = '10:15', 'and change it', 0);
select test.must_fail($$select public.sales_motivation_settings_set('{"morningTime":"08:00"}')$$, 'not inside the quiet hours', 'quiet hours');
select test.must_fail($$select public.sales_motivation_settings_set('{"morningTime":"15:00"}')$$, 'not in the afternoon', 'between 06:00 and 11:30');
select test.must_fail($$select public.sales_motivation_settings_set('{"morningTime":"abc"}')$$, 'not something that is no time', 'VALIDATION_ERROR');
select test.check(public.sales_motivation_settings_set('{"quietEnd":"10:30"}')->>'quietEnd' = '10:30', 'an older screen that does not know the morning time can still change the quiet hours', 0);
select public.sales_motivation_settings_set('{"quietEnd":"09:00"}');
select test.login('dt_dha');
select test.must_fail($$select public.sales_motivation_settings_set('{"morningTime":"10:00"}')$$, 'a Department Head cannot', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 9. nothing is open that should not be ---------------------------------------------------------------------------------------------------------------
\echo '   9. grants'
select test.check((select count(*) from information_schema.table_privileges where table_name = 'sales_motivation_demo_targets' and lower(grantee) in ('anon', 'authenticated', 'public')) = 0
  and (select relrowsecurity from pg_class where oid = 'public.sales_motivation_demo_targets'::regclass), 'the table has row-level security and no grant to any user role', 0);
select test.check((select count(*) from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'private' and f.proname in
    ('sm_demo_target_row', 'sm_demo_target_for', 'sm_demo_target_dept', 'sm_demo_target_visible', 'sm_morning_text', 'sm_announce_target', 'sm_demo_progress_text', 'tg_sm_call_target_set', 'tg_sm_demo_target_set', 'tg_sm_role_target_set')
    and (has_function_privilege('authenticated', f.oid, 'execute') or has_function_privilege('anon', f.oid, 'execute'))) = 0, 'and the private helpers belong to the server', 0);

-- leave the settings as the other tests expect them
delete from sales_motivation_demo_targets; delete from sales_motivation_targets where effective_to is null;
update sales_motivation_settings set enabled = false, quiet_start = '21:00', quiet_end = '09:00', morning_time = '10:00';
\echo '=== SALES DEMO TARGETS TESTS PASSED ==='
