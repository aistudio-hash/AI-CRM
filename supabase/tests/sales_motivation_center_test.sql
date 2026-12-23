-- =============================================================================
-- Sales Motivation stage 3 (migration 20270609000200): the employee's Notification Center. Synthetic departments only:
--   sc-a: Sales team "Sales One" (tc Telecaller, ba Business Associate, ex Sales Executive, tl Team Lead), a Support team (sup)
-- Covers: eligibility, the points summary (today / week / month / total, reversals), the notices and their filters, mark as read (own motivation notices
-- only), progress against targets, isolation between people, validation, and that nobody can ask for another person's data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 144. Sales Motivation stage 3: the employee Notification Center'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql
\i supabase/migrations/20270609000200_sales_motivation_center.sql
\i supabase/migrations/20270609000200_sales_motivation_center.sql

delete from sales_motivation_points where profile_id in (select id from profiles where email like 'smc.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smc.%@example.com');
delete from notifications where recipient_id in (select id from profiles where email like 'smc.%@example.com');
delete from customers where department_id in (select id from departments where slug like 'sc-%');
delete from telecaller_targets where profile_id in (select id from profiles where email like 'smc.%@example.com');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMCTEST';
delete from auth.users where email like 'smc.%@example.com';
delete from test.users where name like 'sc\_%';
delete from teams where department_id in (select id from departments where slug like 'sc-%');
delete from departments where slug like 'sc-%';
update sales_motivation_settings set enabled = false;
-- (an open target an earlier test made today cannot be ended yesterday: its end date would precede its start; test data, so it is simply removed)
delete from sales_motivation_targets where effective_to is null;
insert into departments (slug, name) values ('sc-a', 'SMC Alpha');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sc-a', 'Sales One', 'SALES'), ('sc-a', 'Support', 'SUPPORT')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.smman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'smc.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SMC ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.smman('sc_tl', 'TEAM_HEAD', 'sc-a', 'Sales One');
select test.service(); select test.smman(n, 'TEAM_MEMBER', 'sc-a', 'Sales One') from unnest(array['sc_tc', 'sc_ba', 'sc_ex']) n;
select test.service(); select test.smman('sc_sup', 'TEAM_MEMBER', 'sc-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('sc_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('sc_ba');

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
-- the same instant as a timestamptz, in whatever time zone the session uses
create or replace function test.smcat(p text) returns timestamptz language sql as $$ select p::timestamptz $$;
-- a fixed clock inside the working day (outside the quiet hours), on today's India date
create or replace function test.smcnoon() returns timestamptz language sql as $$ select ((private.sm_day(now()))::text || ' 12:00+05:30')::timestamptz $$;
create or replace function test.smclead(p_name text, p_owner text) returns uuid language sql as $$
  insert into public.customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
  values (test.id(p_owner), test.team('sc-a', 'Sales One'), test.dept('sc-a'), p_name, '97' || lpad((random() * 99999999)::int::text, 8, '0'), 'LEAD') returning id $$;
grant execute on function test.smclead(text, text) to service_role;

\echo '   1. while the system is off a Sales employee gets "enabled: false" and nothing else'
select set_config('request.jwt.claims', json_build_object('sub', test.id('sc_ba'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((public.sales_motivation_me()->>'enabled') = 'false' and (public.sales_motivation_me()->>'eligible') = 'true' and public.sales_motivation_me()->'points' is null,
  'switched off: eligible, not enabled, no numbers', public.sales_motivation_me());
reset role; select set_config('request.jwt.claims', '', false);

update sales_motivation_settings set enabled = true;

\echo '   2. who is eligible'
set role authenticated;
select test.login('sc_sup');
select test.check((public.sales_motivation_me()->>'eligible') = 'false' and public.sales_motivation_me()->'points' is null and public.sales_motivation_me()->'progress' is null,
  'a Support employee is not eligible: no points, no progress', public.sales_motivation_me());
select test.login('sc_tl');
select test.check((public.sales_motivation_me()->>'eligible') = 'false', 'a Team Lead is not eligible (viewer only)', public.sales_motivation_me());
select test.login('sa');
select test.check((public.sales_motivation_me()->>'eligible') = 'false', 'nor the Managing Director', public.sales_motivation_me());
select test.login('sc_tc');
select test.check((public.sales_motivation_me()->>'role') = 'TELECALLER', 'a Telecaller', public.sales_motivation_me()->>'role');
select test.login('sc_ex');
select test.check((public.sales_motivation_me()->>'role') = 'SALES_EXECUTIVE', 'a Sales Executive', public.sales_motivation_me()->>'role');
reset role; select set_config('request.jwt.claims', '', false);

\echo '   3. points: today, week, month, total, and a reversal'
-- three demos today and one 40 days ago for the Business Associate (the rule gives 5 points each; a demo can be awarded up to 50 times a day)
select private.sm_award(test.id('sc_ba'), 'DEMO_COMPLETED', private.sm_day(now()), 'ba_demo', 'a' || g, 'SC:ba:' || g, 'Demo completed') from generate_series(1, 3) g;
select private.sm_award(test.id('sc_ba'), 'DEMO_COMPLETED', private.sm_day(now()) - 40, 'ba_demo', 'old', 'SC:ba:old', 'Demo completed') ;
set role authenticated; select test.login('sc_ba');
select test.check((public.sales_motivation_me()->'points'->>'today')::int = 15 and (public.sales_motivation_me()->'points'->>'week')::int = 15
                  and (public.sales_motivation_me()->'points'->>'month')::int = 15 and (public.sales_motivation_me()->'points'->>'total')::int = 20,
  'today 15, week 15, month 15, total 20 (the old demo counts only in the total)', public.sales_motivation_me()->'points');
reset role; select set_config('request.jwt.claims', '', false);
select private.sm_reverse('SC:ba:2', 'The demo was cancelled');
set role authenticated; select test.login('sc_ba');
select test.check((public.sales_motivation_me()->'points'->>'today')::int = 10 and (public.sales_motivation_me()->'points'->>'total')::int = 15, 'a reversal lowers the points', public.sales_motivation_me()->'points');
select test.check((public.sales_motivation_points_history()->>'total')::int = 5, 'the history has the four awards and the reversal', public.sales_motivation_points_history()->>'total');
select test.check((public.sales_motivation_points_history(1, 1)->'items'->0->>'reversal') = 'true' and (public.sales_motivation_points_history(1, 1)->'items'->0->>'points')::int = -5
                  and (public.sales_motivation_points_history(1, 1)->'items'->0->>'ruleName') = 'Complete a demo', 'newest first: the reversal, with the rule name', public.sales_motivation_points_history(1, 1)->'items'->0);
select test.check(jsonb_array_length(public.sales_motivation_points_history(2, 2)->'items') = 2 and (public.sales_motivation_points_history(3, 2)->>'page')::int = 3, 'the history is paged', public.sales_motivation_points_history(2, 2));
select test.login('sc_tc');
select test.check((public.sales_motivation_me()->'points'->>'total')::int = 0 and (public.sales_motivation_points_history()->>'total')::int = 0, 'the Telecaller sees none of the Business Associate''s points', public.sales_motivation_me()->'points');
reset role; select set_config('request.jwt.claims', '', false);

\echo '   4. notices: the three kinds, filters, counts, newest first'
select private.sm_emit(test.id('sc_ba'), 'DEMO_DONE', 'ACHIEVEMENT', 'DEMOS_COMPLETED', private.sm_day(now()), 'SCN:1', 'Demo completed', 'Well done', 5, null, test.smcnoon());
select private.sm_emit(test.id('sc_ba'), 'DEMOS_GOAL', 'ACHIEVEMENT', 'DEMOS_COMPLETED', private.sm_day(now()), 'SCN:2', 'Demo goal', 'Five demos', 30, null, test.smcnoon() + interval '1 minute');
select private.sm_emit(test.id('sc_ba'), 'CALL_PCT50', 'TARGET', 'CALLS', private.sm_day(now()), 'SCN:3', 'Halfway', 'Keep going', 0, null, test.smcnoon() + interval '2 minutes');
select private.sm_emit(test.id('sc_ba'), 'NUDGE', 'REMINDER', 'FOLLOW_UPS', private.sm_day(now()), 'SCN:4', 'Follow-ups pending', 'Two follow-ups are pending', 0, null, test.smcnoon() + interval '3 minutes');
select private.sm_emit(test.id('sc_tc'), 'NUDGE', 'REMINDER', 'FOLLOW_UPS', private.sm_day(now()), 'SCN:5', 'Telecaller reminder', 'Pending', 0, null, test.smcnoon());
-- an ordinary notification of the same person must stay out of the motivation lists
insert into notifications (recipient_id, type, title, body) values (test.id('sc_ba'), 'TASK_ASSIGNED', 'An ordinary task notice', 'x');
-- the notice rows are stored with the time of the insert: put them in a known order
update notifications set created_at = case title when 'Demo completed' then now() - interval '4 minutes' when 'Demo goal' then now() - interval '3 minutes'
                                                when 'Halfway' then now() - interval '2 minutes' when 'Follow-ups pending' then now() - interval '1 minute' else created_at end
 where recipient_id = test.id('sc_ba') and type like 'SM\_%';
create temp table smcn as select id, title from notifications where recipient_id = test.id('sc_ba');
grant select on smcn to authenticated;
set role authenticated; select test.login('sc_ba');
select test.check((public.sales_motivation_notices()->>'total')::int = 4, 'all: the four motivation notices (not the task notice, not the Telecaller''s)', public.sales_motivation_notices()->>'total');
select test.check(public.sales_motivation_notices()->'items'->0->>'title' = 'Follow-ups pending' and public.sales_motivation_notices()->'items'->3->>'title' = 'Demo completed',
  'newest first', public.sales_motivation_notices()->'items'->0->>'title');
select test.check((public.sales_motivation_notices('ACHIEVEMENT')->>'total')::int = 2 and (public.sales_motivation_notices('TARGET')->>'total')::int = 1
                  and (public.sales_motivation_notices('REMINDER')->>'total')::int = 1, 'the three filters', 0);
select test.check((public.sales_motivation_notices('achievement')->>'total')::int = 2, 'the filter is not case sensitive', 0);
select test.check((public.sales_motivation_notices('UNREAD')->>'total')::int = 4, 'unread: all four', 0);
select test.check((public.sales_motivation_notices('ALL', 1, 3)->'items'->0->>'points')::int = 0 and jsonb_array_length(public.sales_motivation_notices('ALL', 2, 3)->'items') = 1, 'paging by 3', 0);
select test.check((public.sales_motivation_notices('ACHIEVEMENT')->'items'->0->>'points')::int = 30 and public.sales_motivation_notices('ACHIEVEMENT')->'items'->0->>'kind' = 'DEMOS_GOAL',
  'a notice carries its kind and the points it earned', public.sales_motivation_notices('ACHIEVEMENT')->'items'->0);
select test.check((public.sales_motivation_me()->'unread'->>'all')::int = 4 and (public.sales_motivation_me()->'unread'->>'achievements')::int = 2
                  and (public.sales_motivation_me()->'unread'->>'targets')::int = 1 and (public.sales_motivation_me()->'unread'->>'reminders')::int = 1, 'the unread counts by kind', public.sales_motivation_me()->'unread');

\echo '   5. marking as read: only the person''s own motivation notices'
select test.check(public.sales_motivation_mark_read((public.sales_motivation_notices('TARGET')->'items'->0->>'id')::uuid) = 1, 'one notice is marked read', 0);
select test.check((public.sales_motivation_notices('UNREAD')->>'total')::int = 3 and (public.sales_motivation_me()->'unread'->>'targets')::int = 0, 'and the counts follow', 0);
select test.check(public.sales_motivation_mark_read((public.sales_motivation_notices('TARGET')->'items'->0->>'id')::uuid) = 0, 'marking a read notice again is harmless (0 changed)', 0);
select test.login('sc_tc');
select test.must_fail($$select public.sales_motivation_mark_read((select id from smcn where title = 'Demo goal'))$$, 'another person''s notice cannot be marked read', 'NOT_FOUND');
select test.must_fail($$select public.sales_motivation_mark_read((select id from smcn where title = 'An ordinary task notice'))$$, 'nor an ordinary notification, whoever''s', 'NOT_FOUND');
select test.check(public.sales_motivation_mark_read() = 1, 'the Telecaller marks all of their own (one)', 0);
select test.login('sc_ba');
select test.check((public.sales_motivation_notices('UNREAD')->>'total')::int = 3, 'and the Business Associate''s are untouched', 0);
select test.check(public.sales_motivation_mark_read() = 3, 'mark all read: the three that were unread', 0);
select test.check((select count(*) from public.notifications where title = 'An ordinary task notice' and read_at is null) = 1, 'the ordinary notification stays unread', 0);
reset role;
select test.check((select count(*) from public.notifications where recipient_id = test.id('sc_tc') and type like 'SM\_%' and read_at is not null) = 1, 'and it was the Telecaller''s own notice that was marked', 0);

\echo '   6. progress against targets'
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('SMC', 'CROCODIAL_TOKEN_SMCTEST', true, 'Asia/Kolkata');
create temp table smcc as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMCTEST';
grant select on smcc to authenticated, service_role;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
  select (select id from smcc), 951, 'sc_tc', test.id('sc_tc'), test.dept('sc-a'), 'SALES', 'APPROVED', timestamptz '2026-01-01', timestamptz '2026-01-01';
insert into telecaller_targets (scope_type, profile_id, daily_calls, effective_from) values ('EMPLOYEE', test.id('sc_tc'), 10, date '2026-01-01');
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smcc), 9900 + g, 951, '+91 98100' || lpad(g::text, 5, '0'), 'outgoing', now() - g * interval '1 second', case when g <= 3 then 120 else 0 end, g <= 3 from generate_series(1, 5) g;
insert into crocodial_ext_followups (connection_id, external_id, created_by_ext, phone_number, scheduled_at, done)
  select (select id from smcc), 9800 + g, 951, '+91 98200' || lpad(g::text, 5, '0'), now(), g <= 1 from generate_series(1, 4) g;
set role authenticated; select test.login('sc_tc');
select test.check((select (i->>'current')::numeric = 5 and (i->>'target')::numeric = 10 and (i->>'percent')::numeric = 50 and i->>'period' = 'TODAY'
                     from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'CALLS'), 'calls: 5 of 10 = 50%', public.sales_motivation_me()->'progress');
select test.check((select (i->>'current')::numeric = 3 and i->'target' = 'null'::jsonb and i->'percent' = 'null'::jsonb
                     from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'CONNECTED_CALLS'), 'successful calls: 3, no target, so no percentage', public.sales_motivation_me()->'progress');
select test.check((select (i->>'current')::numeric = 1 and (i->>'target')::numeric = 4 and (i->>'percent')::numeric = 25
                     from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'FOLLOW_UPS'), 'follow-ups: 1 of the 4 planned', public.sales_motivation_me()->'progress');
reset role;
-- a target for successful calls (the Telecaller's call target itself stays in telecaller_targets)
select set_config('request.jwt.claims', json_build_object('sub', test.id('sa'), 'role', 'authenticated')::text, false);
set role authenticated;
select public.sales_motivation_target_set('TELECALLER', 'CONNECTED_CALLS', 6, null);
select public.sales_motivation_target_set('SALES_EXECUTIVE', 'DEMOS_COMPLETED', 4, null);
select public.sales_motivation_target_set('SALES_EXECUTIVE', 'REVENUE', null, 100000);
reset role; select set_config('request.jwt.claims', '', false);
set role authenticated; select test.login('sc_tc');
select test.check((select (i->>'target')::numeric = 6 and (i->>'percent')::numeric = 50 from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'CONNECTED_CALLS'),
  'a target the Managing Director set shows up (3 of 6)', public.sales_motivation_me()->'progress');
reset role; select set_config('request.jwt.claims', '', false);

-- the Sales Executive: two valid demos today and a customer won this month
insert into ba_contacts (lead_id, department_id, assigned_to) select l, test.dept('sc-a'), test.id('sc_ba') from (select test.smclead('SMC lead 1', 'sc_ba') as l) x;
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, authorised_person_attended)
  select c.id, 'SMC demo', now() - interval '10 minutes', now() + interval '50 minutes', 'ONLINE', test.id('sc_ex'), 'COMPLETED', test.id('sc_ex'), true
    from ba_contacts c, generate_series(1, 2) g where c.lead_id = (select id from customers where name = 'SMC lead 1');
update customers set owner_id = test.id('sc_ex') where name = 'SMC lead 1';
update customers set lifecycle_stage = 'CUSTOMER', deal_amount = 25000 where name = 'SMC lead 1';
set role authenticated; select test.login('sc_ex');
select test.check((select (i->>'current')::numeric = 2 and (i->>'target')::numeric = 4 and (i->>'percent')::numeric = 50 from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'DEMOS_COMPLETED'),
  'demos today: 2 of 4', public.sales_motivation_me()->'progress');
select test.check((select (i->>'current')::numeric = 25000 and (i->>'percent')::numeric = 25 and i->>'period' = 'MONTH' from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'REVENUE'),
  'revenue this month: 25,000 of 100,000', public.sales_motivation_me()->'progress');
select test.check((select (i->>'current')::numeric = 1 and i->'target' = 'null'::jsonb from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'CONVERSIONS'),
  'customers won this month: 1, no target set', public.sales_motivation_me()->'progress');
select test.check((public.sales_motivation_me()->'points'->>'total')::int = 40, 'the Sales Executive earned 2 demos (10) and the conversion (30) from the engine', public.sales_motivation_me()->'points');
select test.login('sc_tc');
select test.check((select (i->>'current')::numeric = 0 from jsonb_array_elements(public.sales_motivation_me()->'progress') i where i->>'metric' = 'CONVERSIONS'), 'a Telecaller who is not on that lead sees no win of the Sales Executive''s', public.sales_motivation_me()->'progress');

\echo '   7. validation and who may call'
select test.login('sc_ba');
select test.must_fail($$select public.sales_motivation_notices('EVERYTHING')$$, 'an unknown filter is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_notices('ALL', 0, 10)$$, 'page 0 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_notices('ALL', 1, 500)$$, 'a page of 500 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_points_history(1, 0)$$, 'a history page size of 0 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select * from private.sm_progress(gen_random_uuid())$$, 'the private helpers are not callable by an employee', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);
set role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, false);
select test.must_fail($$select public.sales_motivation_me()$$, 'a token with no person is refused', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_motivation_me()$$, 'nobody signed in cannot read the summary', 'permission denied');
select test.must_fail($$select public.sales_motivation_notices()$$, 'nor the notices', 'permission denied');
select test.must_fail($$select public.sales_motivation_mark_read()$$, 'nor mark any as read', 'permission denied');
reset role;
select test.check((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname like 'sales\_motivation\_%' and p.proname in ('sales_motivation_me', 'sales_motivation_notices', 'sales_motivation_mark_read', 'sales_motivation_points_history')
                      and exists (select 1 from unnest(p.proargnames) a where a ilike '%profile%' or a ilike '%employee%' or a ilike '%user%')) = 0,
  'none of the four functions takes a profile or user id: they can only answer for the signed-in person', 0);

\echo '   8. switching the system off hides the numbers again'
update sales_motivation_settings set enabled = false;
set role authenticated; select test.login('sc_ba');
select test.check((public.sales_motivation_me()->>'enabled') = 'false' and public.sales_motivation_me()->'points' is null, 'off: the summary is empty again', public.sales_motivation_me());
select test.check((public.sales_motivation_notices()->>'total')::int = 4, 'but their own earlier notices can still be read', 0);
reset role; select set_config('request.jwt.claims', '', false);

delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMCTEST';
update sales_motivation_settings set enabled = false;
\echo '--- 144 done'
