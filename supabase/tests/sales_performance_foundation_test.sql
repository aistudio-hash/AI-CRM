-- =============================================================================
-- Sales performance evaluation stage 1 (migration 20270618000100): role and department targets, weights and rating limits, payment credit, lead owners.
-- Synthetic departments only:
--   spf-a: "SPF One" (Team Lead sp_tl; Telecaller sp_tc; Business Associates sp_ba, sp_ba2; Sales Executive sp_ex), a Support team (sp_sup); Department Head sp_dh
--   spf-b: "SPF Two" (Business Associate sp_bab)
-- Accounts (acc_m, dh_acc) and the Managing Director (sa) come from rls_test.sql. The sales go through the real functions of Sales and Accounts.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 153. Sales performance stage 1: targets, weights, payment credit, lead owners'
reset role; select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql
\i supabase/migrations/20270609000200_sales_motivation_center.sql
\i supabase/migrations/20270613000100_sales_motivation_admin.sql
\i supabase/migrations/20270614000100_sales_motivation_summaries.sql
\i supabase/migrations/20270617000100_sales_demo_targets.sql
\i supabase/migrations/20270618000100_sales_performance_foundation.sql

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;

-- ---- 0. every payment the earlier suites left: the credit rule is the business ledger's rule --------------------------------------------------------
\echo '   0. the same closer, department and money as the Accounts business ledger'
create temp table spledger as select source, source_id, customer_id, amount, status, division, department_id, employee_id from private.business_ledger()
  where tx_type = 'INITIAL_SALE' and source in ('CUSTOMER_PAYMENT', 'INVOICE_PAYMENT');
select test.check((select count(*) from spledger) > 0, 'there are payments to compare', (select count(*) from spledger));
select test.check(not exists (select 1 from spledger l left join lateral private.sp_payment_facts(l.source, l.source_id) f on true
    where (f.customer_id, f.amount, f.division, f.department_id, f.closer_id) is distinct from (l.customer_id, l.amount, l.division, l.department_id, l.employee_id)),
  'each one has the same customer, amount, division, department and person as in the business ledger', (select count(*) from spledger));
select private.sp_credits_sync();
select test.check((select coalesce(sum(c.amount), 0) from sales_performance_credits c) = (select coalesce(sum(l.amount), 0) from spledger l where l.status = 'COLLECTED'),
  'and the credits add up to exactly the money the ledger calls collected', (select sum(c.amount) from sales_performance_credits c));
select test.check(private.sp_credits_sync() = 0, 'running the repair again adds nothing', 0);

insert into departments (slug, name) values ('spf-a', 'SPF Alpha'), ('spf-b', 'SPF Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('spf-a', 'SPF One', 'SALES'), ('spf-a', 'SPF Support', 'SUPPORT'), ('spf-b', 'SPF Two', 'SALES')) t(s, n, dv) on t.s = d.slug;
create or replace function test.spman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'spf.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SPF ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.spman('sp_dh', 'DEPARTMENT_HEAD', 'spf-a', null, 'SALES');
select test.service(); select test.spman('sp_tl', 'TEAM_HEAD', 'spf-a', 'SPF One');
select test.service(); select test.spman(n, 'TEAM_MEMBER', 'spf-a', 'SPF One') from unnest(array['sp_tc', 'sp_ba', 'sp_ba2', 'sp_ex']) n;
select test.service(); select test.spman('sp_sup', 'TEAM_MEMBER', 'spf-a', 'SPF Support');
select test.service(); select test.spman('sp_bab', 'TEAM_MEMBER', 'spf-b', 'SPF Two');
reset role; select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('sp_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id in (test.id('sp_ba'), test.id('sp_ba2'), test.id('sp_bab'));
create or replace function test.sptoday() returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function test.spid(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
create or replace function test.spset(p_role text, p_metric text, p_dept uuid, p_extra jsonb) returns jsonb language sql as $$
  select public.sales_performance_target_set(jsonb_build_object('salesRole', p_role, 'metric', p_metric, 'departmentId', p_dept) || p_extra) $$;
create or replace function test.sperrors() returns integer language sql security definer as $$ select count(*)::int from public.audit_logs where action in ('SP_ERROR', 'SM_ERROR') $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
delete from sales_motivation_targets where effective_to is null;
delete from sales_motivation_demo_targets;
create temp table sper as select test.sperrors() as n; grant select on sper to authenticated;

-- ---- 1. who may see and change the settings -----------------------------------------------------------------------------------------------------------
\echo '   1. only the Managing Director'
set role authenticated;
do $$
declare w text;
begin
  foreach w in array array['sp_ba', 'sp_tc', 'sp_ex', 'sp_tl', 'sp_dh', 'sp_sup', 'hr_head', 'acc_m'] loop
    perform test.login(w);
    perform test.must_fail('select public.sales_performance_settings_get()', w || ' cannot read the settings', 'FORBIDDEN');
    perform test.must_fail('select public.sales_performance_policy_set(''{"weights":{"demos":16}}'')', w || ' cannot change the weights', 'FORBIDDEN');
    perform test.must_fail('select test.spset(''BUSINESS_ASSOCIATE'', ''REVENUE'', null, ''{"monthly":1}'')', w || ' cannot set a target', 'FORBIDDEN');
    perform test.must_fail('select public.sales_performance_target_end(gen_random_uuid())', w || ' cannot end a target', 'FORBIDDEN');
  end loop;
end $$;
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_performance_settings_get()$$, 'a signed-out caller cannot read', 'permission denied');
select test.must_fail($$select public.sales_performance_policy_set('{}')$$, 'nor change the weights', 'permission denied');
select test.must_fail($$select public.sales_performance_target_set('{}')$$, 'nor a target', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 2. weights and rating limits ----------------------------------------------------------------------------------------------------------------------
\echo '   2. weights and rating limits'
set role authenticated; select test.login('sa');
select test.check(public.sales_performance_settings_get() -> 'policy' -> 'weights' = '{"leadContact":15,"followUps":10,"demos":15,"pitches":10,"conversions":25,"revenue":25}'::jsonb,
  'the weights start as the specification says: activity 50, result 50', public.sales_performance_settings_get() -> 'policy');
select test.check(public.sales_performance_settings_get() -> 'policy' -> 'ratings' = '{"outstanding":90,"excellent":75,"good":60,"needsImprovement":40}'::jsonb
  and (public.sales_performance_settings_get() -> 'policy' ->> 'minCoverage')::numeric = 50, 'and so do the rating limits', 0);
select test.must_fail($$select public.sales_performance_policy_set('{"weights":{"demos":20}}')$$, 'weights that do not add up to 100 are refused', 'add up to 100 .now 105');
select test.must_fail($$select public.sales_performance_policy_set('{"weights":{"demos":-5,"revenue":45}}')$$, 'a weight below zero', 'below zero');
select test.must_fail($$select public.sales_performance_policy_set('{"weights":{"demos":"15"}}')$$, 'a weight that is text', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_performance_policy_set('{"weights":{"demos":null}}')$$, 'or empty', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_performance_policy_set('{"weights":{"attendance":10}}')$$, 'an unknown category', 'does not know');
select test.must_fail($$select public.sales_performance_policy_set('{"score":100}')$$, 'an unknown setting (nobody can send a score)', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_performance_policy_set('{"ratings":{"good":80}}')$$, 'rating limits out of order', 'lower than the one above');
select test.must_fail($$select public.sales_performance_policy_set('{"ratings":{"outstanding":101}}')$$, 'a limit above 100', 'between 0 and 100');
select test.must_fail($$select public.sales_performance_policy_set('{"minCoverage":0}')$$, 'no least coverage', 'between 1 and 100');
select test.must_fail($$select public.sales_performance_policy_set('[]')$$, 'a list', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_performance_policy_set(null)$$, 'nothing at all', 'VALIDATION_ERROR');
select public.sales_performance_policy_set('{"weights":{"demos":15}}');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select count(*) from sales_performance_policies) = 1, 'saving the same numbers makes no history row', (select count(*) from sales_performance_policies));
set role authenticated; select test.login('sa');
select public.sales_performance_policy_set('{"weights":{"demos":20,"leadContact":10},"ratings":{"excellent":80}}');
select public.sales_performance_policy_set('{"weights":{"demos":25,"leadContact":5}}');
select test.check((public.sales_performance_settings_get() -> 'policy' -> 'weights' ->> 'demos')::numeric = 25 and (public.sales_performance_settings_get() -> 'policy' -> 'ratings' ->> 'excellent')::numeric = 80
  and public.sales_performance_settings_get() -> 'policy' ->> 'setBy' is not null, 'a change is in force today, keeps what was not sent, and says who made it', 0);
select test.check(jsonb_array_length(public.sales_performance_settings_get(true) -> 'policyHistory') = 1, 'two changes on one day leave one earlier policy', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((private.sp_policy(test.sptoday() - 1)).w_demos = 15 and (private.sp_policy(test.sptoday())).w_demos = 25 and (private.sp_policy(date '2026-01-01')).r_excellent = 75,
  'yesterday and every earlier day keep the old weights and limits', 0);
select test.check((select count(*) from audit_logs where action = 'SP_POLICY_SET') = 2, 'both changes are in the audit log, with before and after',
  (select count(*) from audit_logs where action = 'SP_POLICY_SET'));

-- ---- 3. targets by role and department -------------------------------------------------------------------------------------------------------------------
\echo '   3. targets'
set role authenticated; select test.login('sa');
select test.must_fail($$select test.spset('MANAGER', 'REVENUE', null, '{"monthly":1}')$$, 'an unknown role', 'Sales role');
select test.must_fail($$select test.spset('SALES_EXECUTIVE', 'SMILES', null, '{"monthly":1}')$$, 'an unknown metric', 'what the target counts');
select test.must_fail($$select test.spset('TELECALLER', 'CALLS', null, '{"daily":80}')$$, 'the Telecaller call target stays in its own place', 'Telecaller targets');
select test.must_fail($$select test.spset('SALES_EXECUTIVE', 'REVENUE', null, '{}')$$, 'no number', 'daily, a weekly or a monthly');
select test.must_fail($$select test.spset('SALES_EXECUTIVE', 'REVENUE', null, '{"monthly":0}')$$, 'zero', 'above zero');
select test.must_fail($$select test.spset('SALES_EXECUTIVE', 'DEMOS_COMPLETED', null, '{"daily":2.5}')$$, 'half a demo', 'whole number');
select test.must_fail($$select test.spset('SALES_EXECUTIVE', 'DEMOS_COMPLETED', null, '{"daily":"3"}')$$, 'text', 'as a number');
select test.must_fail($$select test.spset('SALES_EXECUTIVE', 'DEMOS_COMPLETED', gen_random_uuid(), '{"daily":3}')$$, 'a department that does not exist', 'has a Sales team');
select test.must_fail($$select public.sales_performance_target_set('{"salesRole":"SALES_EXECUTIVE","metric":"REVENUE","monthly":5,"departmentId":"x"}')$$, 'or is no id', 'has a Sales team');
select test.must_fail($$select public.sales_performance_target_set('{"salesRole":"SALES_EXECUTIVE","metric":"REVENUE","monthly":5,"profileId":"x"}')$$, 'an unknown field', 'VALIDATION_ERROR');
select test.spset('BUSINESS_ASSOCIATE', 'REVENUE', null, '{"monthly":100000}');
select test.spset('BUSINESS_ASSOCIATE', 'REVENUE', test.spid('spf-a'), '{"monthly":250000}');
select test.spset('BUSINESS_ASSOCIATE', 'FOLLOW_UPS', null, '{"daily":4,"weekly":20}');
select test.spset('BUSINESS_ASSOCIATE', 'FOLLOW_UPS', test.spid('spf-a'), '{"weekly":30}');
select test.spset('SALES_EXECUTIVE', 'LEADS_CONTACTED', null, '{"daily":25}');
select test.check(jsonb_array_length(public.sales_performance_settings_get() -> 'targets') = 5, 'five targets are listed', public.sales_performance_settings_get() -> 'targets');
select test.check(exists (select 1 from jsonb_array_elements(public.sales_performance_settings_get() -> 'departments') d where d ->> 'name' = 'SPF Alpha'), 'with the departments to choose from', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), 'MONTH') = 250000, 'a department''s number wins over the role''s', 0);
select test.check(private.sp_target(test.id('sp_bab'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), 'MONTH') = 100000, 'another department keeps the role''s number', 0);
select test.check(private.sm_target('BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), true) = 100000, 'and the number for the whole role is never a department''s', private.sm_target('BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), true));
select test.check(private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'FOLLOW_UPS', test.sptoday(), 'WEEK') = 30 and private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'FOLLOW_UPS', test.sptoday(), 'DAY') = 4,
  'period by period: the department set only the week, so the day is the role''s', 0);
select test.check(private.sp_target(test.id('sp_ex'), 'SALES_EXECUTIVE', 'REVENUE', test.sptoday(), 'MONTH') is null and private.sp_target(test.id('sp_tc'), 'TELECALLER', 'LEADS_CONTACTED', test.sptoday(), 'DAY') is null,
  'a Sales Executive gets nothing from a Business Associate''s target, nor a Telecaller from a Sales Executive''s', 0);
select test.check(private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday() - 1, 'MONTH') is null, 'and there was no target yesterday', 0);
-- history
update sales_motivation_targets set effective_from = test.sptoday() - 40 where metric = 'REVENUE';
update sales_motivation_targets set effective_from = test.sptoday() - 50 where metric = 'REVENUE' and department_id is null;
select test.check(private.sm_target('BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), true) = 100000, 'not even when the department''s is newer', 0);
set role authenticated; select test.login('sa');
select test.spset('BUSINESS_ASSOCIATE', 'REVENUE', test.spid('spf-a'), '{"monthly":300000}');
select test.spset('BUSINESS_ASSOCIATE', 'REVENUE', test.spid('spf-a'), '{"monthly":300000}');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select count(*) from sales_motivation_targets where metric = 'REVENUE' and department_id is not null) = 2
  and private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday() - 1, 'MONTH') = 250000
  and private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), 'MONTH') = 300000, 'a change starts today: earlier days keep the old target, and saving it twice adds nothing', 0);
select test.must_fail($$insert into sales_motivation_targets (sales_role, metric, department_id, monthly_value, effective_from) select 'BUSINESS_ASSOCIATE', 'REVENUE', test.spid('spf-a'), 5, current_date$$,
  'a second open target for the same role, metric and department is impossible', 'sales_motivation_targets_open_key');
-- the existing settings screen
set role authenticated; select test.login('sa');
select test.check((select count(*) from jsonb_array_elements(public.sales_motivation_targets_list())) = 2
  and not exists (select 1 from jsonb_array_elements(public.sales_motivation_targets_list()) t where t ? 'departmentId'),
  'the existing Targets screen shows the role''s numbers only (no department, no weekly-only or new metric)', public.sales_motivation_targets_list());
select public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'FOLLOW_UPS', 6, null);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select (daily_value, weekly_value) = (6::numeric, 20::numeric) from sales_motivation_targets where metric = 'FOLLOW_UPS' and department_id is null and effective_to is null),
  'and changing the daily number there keeps the weekly one', 0);
set role authenticated; select test.login('sa');
select public.sales_motivation_target_end('BUSINESS_ASSOCIATE', 'FOLLOW_UPS');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select count(*) from sales_motivation_targets where metric = 'FOLLOW_UPS' and department_id = test.spid('spf-a') and effective_to is null) = 1, 'removing the role''s target there leaves the department''s', 0);
-- ending
create temp table spt as select id, metric from sales_motivation_targets where department_id = test.spid('spf-a') and effective_to is null; grant select on spt to authenticated;
set role authenticated; select test.login('sa');
select public.sales_performance_target_end((select id from spt where metric = 'REVENUE'));
select test.must_fail($$select public.sales_performance_target_end((select id from spt where metric = 'REVENUE'))$$, 'a target that was removed cannot be removed again', 'NOT_FOUND');
reset role; select set_config('request.jwt.claims', '', false);
select test.check(private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday(), 'MONTH') = 100000 and private.sp_target(test.id('sp_ba'), 'BUSINESS_ASSOCIATE', 'REVENUE', test.sptoday() - 1, 'MONTH') = 250000,
  'without the department''s number the role''s applies again, and the past stays', 0);

-- ---- 4. the motivation messages use the same number ----------------------------------------------------------------------------------------------------------
\echo '   4. one number for the messages and the score'
update sales_motivation_settings set enabled = true, quiet_start = '00:00', quiet_end = '00:00', push_enabled = false;
set role authenticated; select test.login('sa');
select test.spset('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', null, '{"daily":3}');
select test.spset('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', test.spid('spf-a'), '{"daily":5}');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select i ->> 'target' from jsonb_array_elements(private.sm_progress(test.id('sp_ba'))) i where i ->> 'metric' = 'DEMOS_COMPLETED')::numeric = 5
  and (select i ->> 'target' from jsonb_array_elements(private.sm_progress(test.id('sp_bab'))) i where i ->> 'metric' = 'DEMOS_COMPLETED')::numeric = 3,
  'today''s progress shows the department''s 5 demos, and 3 in the other department', private.sm_progress(test.id('sp_ba')));
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('sp_ba') and kind = 'TARGET_SET' and status = 'SENT') = 2
  and (select n.body from sales_motivation_events e join notifications n on n.id = e.notification_id where e.profile_id = test.id('sp_ba') and e.kind = 'TARGET_SET' order by e.created_at desc limit 1) like '%5 demos%'
  and (select count(*) from sales_motivation_events where profile_id = test.id('sp_bab') and kind = 'TARGET_SET') = 1, 'a department''s new target is told to that department only',
  (select count(*) from sales_motivation_events where profile_id = test.id('sp_bab') and kind = 'TARGET_SET'));
update sales_motivation_targets set daily_value = 4 where metric = 'DEMOS_COMPLETED' and department_id is null;
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('sp_ba') and kind = 'TARGET_SET') = 2
  and (select count(*) from sales_motivation_events where profile_id = test.id('sp_bab') and kind = 'TARGET_SET') = 2, 'and a new number for the role is not told to a department that has its own', 0);
update sales_motivation_settings set enabled = false, quiet_start = '21:00', quiet_end = '09:00';

-- ---- 5. payment credit ----------------------------------------------------------------------------------------------------------------------------------------
\echo '   5. payment credit'
create temp table spc (k text primary key, id uuid); grant all on spc to authenticated;
set role authenticated; select test.login('sp_ba');
insert into spc select k, public.create_lead(jsonb_build_object('name', 'SPF ' || k, 'company', 'SPF ' || k, 'phone', '98200015' || lpad(n::text, 2, '0'), 'leadSource', 'Walk-in'), array['AI_CALLING'])
  from (values ('A', 1), ('B', 2), ('C', 3), ('D', 4), ('E', 5)) v(k, n);
reset role; select set_config('request.jwt.claims', '', false);
insert into ba_contacts (lead_id, department_id, assigned_to, telecaller_id) select id, test.dept('spf-a'), test.id('sp_ba'), test.id('sp_tc') from spc where k = 'A';
create or replace function test.sprows(p_k text) returns text language sql security definer as $$
  select string_agg(concat_ws(' ', x.kind, trim_scale(x.amount), (select u.name from test.users u where u.id = x.closer_id), x.closer_role, (select u.name from test.users u where u.id = x.telecaller_id), x.origin), ' | ' order by x.id)
    from public.sales_performance_credits x where x.customer_id = (select id from spc where k = p_k) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
set role authenticated; select test.login('sp_ba');
select test.send_accounts((select id from spc where k = 'A'), 60000, null);
select test.login('acc_m');
select accounts_set_order_gst((select id from spc where k = 'A'), 0);
select accounts_record_payment((select id from spc where k = 'A'), 'PART', 20000, 'UPI', 'SPF-A1', null, null, true);
select accounts_record_payment((select id from spc where k = 'A'), 'PART', 8000, 'UPI', 'SPF-A2', null, null, false);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sprows('A') = 'VERIFIED 20000 sp_ba BUSINESS_ASSOCIATE sp_tc LIVE', 'a verified payment is one row with the closer and the Telecaller; one still to be verified is none', test.sprows('A'));
select test.check((select (day, division, closer_department_id, closer_team_id, telecaller_team_id) = (test.sptoday(), 'SALES', test.dept('spf-a'), test.team('spf-a', 'SPF One'), test.team('spf-a', 'SPF One'))
    from sales_performance_credits where customer_id = (select id from spc where k = 'A')), 'with the India day and both people''s department and team', 0);
create temp table sppay as select reference as ref, id from customer_payments where reference like 'SPF-%'; grant select on sppay to authenticated;
set role authenticated; select test.login('acc_m');
select accounts_verify_payment((select id from sppay where ref = 'SPF-A2'), null);
select test.must_fail($$select accounts_verify_payment((select id from sppay where ref = 'SPF-A2'), null)$$, 'a payment cannot be verified twice', 'CONFLICT');
reset role; select set_config('request.jwt.claims', '', false);
update customer_payments set status = 'VERIFIED' where reference = 'SPF-A2';
select test.check(private.sp_credit('CUSTOMER_PAYMENT', (select id from sppay where ref = 'SPF-A2'), 'VERIFIED', now()) = false
  and (select count(*) from sales_performance_credits where customer_id = (select id from spc where k = 'A')) = 2, 'and is credited once, whatever happens to it again', test.sprows('A'));

-- the lead and the people move; the past does not
update ba_contacts set telecaller_id = null where lead_id = (select id from spc where k = 'A');
update customers set owner_id = test.id('sp_ba2') where id = (select id from spc where k = 'A');
update profiles set team_id = test.team('spf-b', 'SPF Two'), department_id = test.dept('spf-b') where id = test.id('sp_ba');
select test.check((select count(*) from sales_performance_credits where closer_id = test.id('sp_ba') and closer_department_id = test.dept('spf-a') and telecaller_id = test.id('sp_tc')) = 2,
  'a new owner, no Telecaller and another department for the closer change nothing that was earned', test.sprows('A'));
set role authenticated; select test.login('dh_acc');
select accounts_reverse_payment((select id from sppay where ref = 'SPF-A1'), 'Cheque bounced');
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sprows('A') = 'VERIFIED 20000 sp_ba BUSINESS_ASSOCIATE sp_tc LIVE | VERIFIED 8000 sp_ba BUSINESS_ASSOCIATE sp_tc LIVE | REVERSED -20000 sp_ba BUSINESS_ASSOCIATE sp_tc LIVE',
  'a reversal is a new negative row for the same two people; the first row stays', test.sprows('A'));
select test.check((select sum(amount) from sales_performance_credits where customer_id = (select id from spc where k = 'A')) = 8000, 'so the sum is the money that is really there, counted once', 0);
select test.check(private.sp_credit('CUSTOMER_PAYMENT', (select id from sppay where ref = 'SPF-A1'), 'REVERSED', now()) = false, 'a payment is taken back once', test.sprows('A'));
update profiles set team_id = test.team('spf-a', 'SPF One'), department_id = test.dept('spf-a') where id = test.id('sp_ba');

-- a payment nobody submitted yet; Accounts recorded it itself
insert into customer_payments (customer_id, payment_type, amount, method, status, source, recorded_by, verified_by, verified_at)
  select id, 'PART', 5000, 'CASH', 'VERIFIED', 'ACCOUNTS', test.id('acc_m'), test.id('acc_m'), now() from spc where k = 'B';
select test.check(test.sprows('B') = 'VERIFIED 5000 LIVE', 'a payment before anybody submitted the sale has no closer, and never the lead''s owner', test.sprows('B'));
set role authenticated; select test.login('sp_ba');
select test.send_accounts((select id from spc where k = 'B'), 9000, null);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sprows('B') = 'VERIFIED 5000 sp_ba BUSINESS_ASSOCIATE LIVE', 'the first request names them, as in the business ledger', test.sprows('B'));
insert into customer_payments (customer_id, payment_type, amount, method, status, source, recorded_by, verified_by, verified_at)
  select id, 'PART', 1000, 'CASH', 'VERIFIED', 'ACCOUNTS', test.id('acc_m'), test.id('acc_m'), now() from spc where k = 'B';
select test.check(test.sprows('B') like '%| VERIFIED 1000 sp_ba BUSINESS_ASSOCIATE LIVE', 'and a later payment that is not tied to a request goes to the same person', test.sprows('B'));

-- never edited
select test.must_fail($$update sales_performance_credits set amount = 99999 where kind = 'VERIFIED'$$, 'the money of a credit cannot be changed', 'never edited');
select test.must_fail($$update sales_performance_credits set closer_id = test.id('sp_ba2') where closer_id = test.id('sp_ba')$$, 'nor the person', 'never edited');
select test.must_fail($$update sales_performance_credits set telecaller_id = test.id('sp_tc') where telecaller_id is null and closer_id = test.id('sp_ba')$$, 'nor a Telecaller added', 'never edited');
select test.must_fail($$update sales_performance_credits set day = day - 40 where closer_id = test.id('sp_ba')$$, 'nor the day', 'never edited');

-- the money of the company comes first
alter table sales_performance_credits add constraint sp_test_broken check (amount <> 777) not valid;
set role authenticated; select test.login('sp_ba');
select test.send_accounts((select id from spc where k = 'C'), 5000, null);
select test.login('acc_m');
select accounts_set_order_gst((select id from spc where k = 'C'), 0);
select accounts_record_payment((select id from spc where k = 'C'), 'PART', 777, 'UPI', 'SPF-C1', null, null, true);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select status = 'VERIFIED' from customer_payments where reference = 'SPF-C1') and test.sprows('C') is null and test.sperrors() = (select n + 1 from sper),
  'when the credit cannot be written, the payment is still verified and the failure is in the audit log', test.sperrors());
alter table sales_performance_credits drop constraint sp_test_broken;
select test.check(private.sp_credits_sync() = 1 and test.sprows('C') = 'VERIFIED 777 sp_ba BUSINESS_ASSOCIATE BACKFILL', 'and the repair fills it in', test.sprows('C'));
update sper set n = n + 1;   -- (the one above, on purpose; an audit record cannot be deleted)

-- a payment verified and reversed before the migration: the reversal gets its own day from the audit log
insert into customer_payments (customer_id, payment_type, amount, method, status, source, recorded_by, verified_by, verified_at, reference, status_reason)
  select id, 'PART', 3000, 'CASH', 'REJECTED', 'ACCOUNTS', test.id('acc_m'), test.id('acc_m'), timestamptz '2026-03-31 23:50+05:30', 'SPF-D1', 'x' from spc where k = 'D';
alter table customer_payments disable trigger sp_payment_credit;
update customer_payments set status = 'REVERSED' where reference = 'SPF-D1';
alter table customer_payments enable trigger sp_payment_credit;
insert into audit_logs (action, entity_type, entity_id, metadata, created_at)
  select 'PAYMENT_REVERSED', 'customer', customer_id, jsonb_build_object('payment_id', id), timestamptz '2026-04-02 00:10+05:30' from customer_payments where reference = 'SPF-D1';
select private.sp_credits_sync();
select test.check((select string_agg(kind || ' ' || day, ', ' order by id) from sales_performance_credits where customer_id = (select id from spc where k = 'D')) = 'VERIFIED 2026-03-31, REVERSED 2026-04-02',
  'verified on 31 March and reversed on 2 April, by the India clock: March keeps the money and April loses it', (select string_agg(kind || ' ' || day, ', ' order by id) from sales_performance_credits where customer_id = (select id from spc where k = 'D')));
select test.check((select count(*) from customer_payments where reference = 'SPF-D1' and status = 'REVERSED') = 1, 'the payment itself is untouched', 0);

-- a payment recorded on the invoice of the agreed services counts; one of an additional invoice does not
create temp table spi (purpose text, inv uuid default gen_random_uuid());
insert into spi (purpose) values ('SERVICES'), ('ADDITIONAL');
insert into member_invoices (id, owner_id, invoice_number, customer_name, kind, amount) select inv, test.id('acc_m'), 'SPF-' || purpose, 'SPF E', 'GENERATED', 1180 from spi;
insert into generated_invoices (invoice_id, request_id, customer_id, purpose, invoice_number, invoice_date, customer_name, business_address, customer_state_code, customer_state, tax_treatment, terms, subtotal,
    total_gst, total_amount, amount_in_words, tax_breakdown, payment_ledger, igst_amount)
  select inv, gen_random_uuid(), (select id from spc where k = 'E'), purpose, 'SPF-' || purpose, test.sptoday(), 'SPF E', 'Pune', '27', 'Maharashtra', 'INTER_STATE', 'x', 1000, 180, 1180, 'x', '[]', 'INVOICE', 180 from spi;
insert into invoice_payments (invoice_id, customer_id, request_id, payment_type, amount, method, paid_on, status)
  select inv, (select id from spc where k = 'E'), gen_random_uuid(), 'FULL', 1180, 'CASH', test.sptoday(), 'VERIFIED' from spi;
select test.check((select count(*) from sales_performance_credits where customer_id = (select id from spc where k = 'E') and payment_source = 'INVOICE_PAYMENT') = 1,
  'a payment on the services invoice is a sale; one on an additional invoice is not', test.sprows('E'));
update invoice_payments set status = 'REVERSED' where customer_id = (select id from spc where k = 'E');
select test.check((select sum(amount) from sales_performance_credits where customer_id = (select id from spc where k = 'E')) = 0, 'and its reversal takes it back', test.sprows('E'));
select test.check((select coalesce(sum(c.amount), 0) from sales_performance_credits c) = (select coalesce(sum(l.amount), 0) from private.business_ledger() l where l.tx_type = 'INITIAL_SALE' and l.status = 'COLLECTED'),
  'after all of this the credits still add up to the business ledger', 0);

-- the two ways of writing a credit agree, row by row (for payments whose lead still has the same Telecaller and people in the same team)
create temp table spsame as select payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, closer_id, closer_role, closer_department_id, closer_team_id, telecaller_id
  from sales_performance_credits where customer_id in (select id from spc where k in ('B', 'E'));
delete from sales_performance_credits where customer_id in (select id from spc where k in ('B', 'E'));
select private.sp_credits_sync();
select test.check((select count(*) from spsame) = 4 and not exists (
    (select * from spsame except select payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, closer_id, closer_role, closer_department_id, closer_team_id, telecaller_id from sales_performance_credits)
    union all (select payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, closer_id, closer_role, closer_department_id, closer_team_id, telecaller_id
                 from sales_performance_credits where customer_id in (select id from spc where k in ('B', 'E')) except select * from spsame)),
  'the repair writes exactly what the payment itself wrote', (select count(*) from spsame));

-- a payment that is removed altogether (Accounts cannot do that; the owner's SQL editor can)
insert into customer_payments (customer_id, payment_type, amount, method, status, source, recorded_by, verified_at, reference)
  select id, 'PART', v.a, 'CASH', 'VERIFIED', 'ACCOUNTS', test.id('acc_m'), now(), v.r from spc, (values (111, 'SPF-X1'), (222, 'SPF-X2')) v(a, r) where k = 'E';
select test.check((select sum(amount) from sales_performance_credits where customer_id = (select id from spc where k = 'E')) = 333, 'two wrong entries are credited', test.sprows('E'));
delete from customer_payments where reference = 'SPF-X1';
select test.check((select sum(amount) from sales_performance_credits where customer_id = (select id from spc where k = 'E')) = 222, 'removing one removes its credit', test.sprows('E'));
set session_replication_role = replica;   -- (no trigger runs)
delete from customer_payments where reference = 'SPF-X2';
set session_replication_role = origin;
select private.sp_credits_sync();
select test.check((select sum(amount) from sales_performance_credits where customer_id = (select id from spc where k = 'E')) = 0, 'and the repair removes a credit whose payment is gone', test.sprows('E'));

-- a deleted employee
delete from auth.users where id = test.id('sp_tc');
select test.check((select count(*) from profiles where id = test.id('sp_tc')) = 0 and (select sum(amount) from sales_performance_credits where customer_id = (select id from spc where k = 'A')) = 8000
  and (select bool_and(telecaller_id is null and closer_id = test.id('sp_ba')) from sales_performance_credits where customer_id = (select id from spc where k = 'A')),
  'an employee with credits can still be deleted: the money and the other person stay', test.sprows('A'));

-- ---- 6. lead owners --------------------------------------------------------------------------------------------------------------------------------------------
\echo '   6. lead owners'
create or replace function test.spown(p_customer uuid) returns text language sql security definer as $$
  select string_agg(concat_ws(' ', coalesce((select u.name from test.users u where u.id = h.owner_id), '-'), h.owner_role, '<', coalesce((select u.name from test.users u where u.id = h.previous_owner_id), '-'), h.origin), ' | '
    order by h.assigned_at, h.id) from public.lead_owner_history h where h.customer_id = p_customer $$;
select test.check(test.spown((select id from spc where k = 'A')) = 'sp_ba BUSINESS_ASSOCIATE < - LIVE | sp_ba2 BUSINESS_ASSOCIATE < sp_ba LIVE', 'a lead keeps who had it first and who has it now',
  test.spown((select id from spc where k = 'A')));
update customers set name = 'SPF B2' where id = (select id from spc where k = 'B');
select test.check(test.spown((select id from spc where k = 'B')) = 'sp_ba BUSINESS_ASSOCIATE < - LIVE', 'another change of the lead is no new assignment', test.spown((select id from spc where k = 'B')));
insert into customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
  select test.id('sp_ex'), test.team('spf-a', 'SPF One'), test.dept('spf-a'), 'SPF bulk ' || n, '97000' || lpad(n::text, 5, '0'), 'LEAD' from generate_series(1, 500) n;
select test.check((select count(*) from lead_owner_history where owner_id = test.id('sp_ex') and owner_role = 'SALES_EXECUTIVE' and origin = 'LIVE') = 500, 'an upload of 500 leads records 500 assignments', 0);
insert into customers (owner_id, team_id, department_id, name, phone, lifecycle_stage) values
  (test.id('sp_sup'), test.team('spf-a', 'SPF Support'), test.dept('spf-a'), 'SPF support', '9700100001', 'LEAD');
select test.check((select count(*) from lead_owner_history where owner_id = test.id('sp_sup')) = 0, 'a lead of a Support team is not a Sales assignment', 0);
-- the backfill: the audit log knows the earlier owners
delete from lead_owner_history where customer_id in (select id from customers where department_id = test.dept('spf-a'));
select private.sp_lead_owners_backfill();
select test.check(test.spown((select id from spc where k = 'A')) = 'sp_ba BUSINESS_ASSOCIATE < - AUDIT | sp_ba2 BUSINESS_ASSOCIATE < sp_ba AUDIT', 'the leads from before the migration get their owners from the audit log',
  test.spown((select id from spc where k = 'A')));
select test.check(test.spown((select id from spc where k = 'B')) = 'sp_ba BUSINESS_ASSOCIATE < - ASSUMED', 'a lead that never moved is marked as assumed', test.spown((select id from spc where k = 'B')));
select test.check((select count(*) from lead_owner_history where owner_id = test.id('sp_sup')) = 0 and private.sp_lead_owners_backfill() = 0, 'Support stays out, and a second run adds nothing', 0);
select test.check(test.sperrors() = (select n from sper), 'no step failed', test.sperrors());

-- ---- 7. nothing is open that should not be ------------------------------------------------------------------------------------------------------------------------
\echo '   7. grants'
select test.check((select count(*) from information_schema.table_privileges where table_name in ('sales_performance_policies', 'sales_performance_credits', 'lead_owner_history') and lower(grantee) in ('anon', 'authenticated', 'public')) = 0
  and (select bool_and(relrowsecurity) from pg_class where oid in ('sales_performance_policies'::regclass, 'sales_performance_credits'::regclass, 'lead_owner_history'::regclass)),
  'the three tables have row-level security and no grant to any user role', 0);
set role authenticated; select test.login('sa');
select test.must_fail($$select * from public.sales_performance_credits$$, 'not even the Managing Director reads the credits directly', 'permission denied');
select test.must_fail($$insert into public.sales_performance_credits (payment_source, payment_id, kind, customer_id, amount, division, day, occurred_at) values ('CUSTOMER_PAYMENT', gen_random_uuid(), 'VERIFIED', gen_random_uuid(), 1, 'SALES', current_date, now())$$,
  'or writes one', 'permission denied');
select test.must_fail($$select * from public.lead_owner_history$$, 'nor the lead owners', 'permission denied');
select test.must_fail($$update public.sales_performance_policies set w_demos = 1$$, 'nor the policy', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select string_agg(f.proname, ', ') from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'private' and (f.proname like 'sp\_%' or f.proname like 'tg\_sp\_%')
    and (has_function_privilege('authenticated', f.oid, 'execute') or has_function_privilege('anon', f.oid, 'execute'))) is null, 'and the private functions belong to the server', 0);
-- (with the schema prefix: "sales_performance" and "lead_owner_history" must not be tied to pay)
select test.check(not exists (select 1 from pg_constraint c where c.contype = 'f' and c.conrelid in ('sales_performance_policies'::regclass, 'sales_performance_credits'::regclass, 'lead_owner_history'::regclass)
    and c.confrelid::regclass::text !~ '^(public\.)?(customers|profiles|departments|teams)$'), 'no link to incentives, the Wallet or salary', 0);

-- leave the settings as the other tests expect them (an issued invoice cannot be deleted, so the two of this test stay)
delete from sales_motivation_targets where effective_to is null or department_id is not null;
delete from sales_performance_policies where effective_to is null;
update sales_performance_policies set effective_to = null;
\echo '=== SALES PERFORMANCE FOUNDATION TESTS PASSED ==='
