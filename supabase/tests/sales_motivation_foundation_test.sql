-- =============================================================================
-- Sales Motivation stage 1 (migration 20270608000100): the foundation. Synthetic departments only:
--   sm-a: Sales team "Sales One" (tl Team Lead; tc Telecaller, ba Business Associate, ex Sales Executive, bp Business Partner, infl Influencer, vs Visit Sales,
--         sus a suspended Telecaller), a Support team (sup); Department Head dh
--   sm-c: a General team (hr)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 142. Sales Motivation stage 1: foundation'
reset role;
select set_config('request.jwt.claims', '', false);
create temp table smstart as select clock_timestamp() as t;   -- the audit log cannot be cleaned: count only what this run wrote
grant select on smstart to authenticated;
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql

delete from sales_motivation_points where profile_id in (select id from profiles where email like 'smt.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smt.%@example.com');
delete from auth.users where email like 'smt.%@example.com';
delete from test.users where name like 'sm\_%';
delete from teams where department_id in (select id from departments where slug like 'sm-%');
delete from departments where slug like 'sm-%';
insert into departments (slug, name) values ('sm-a', 'SMT Alpha'), ('sm-c', 'SMT People');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sm-a', 'Sales One', 'SALES'), ('sm-a', 'Support', 'SUPPORT'), ('sm-c', 'People', 'GENERAL')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.smman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'smt.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SMT ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.smman('sm_dh', 'DEPARTMENT_HEAD', 'sm-a', null, 'SALES');
select test.service(); select test.smman('sm_tl', 'TEAM_HEAD', 'sm-a', 'Sales One');
select test.service(); select test.smman(n, 'TEAM_MEMBER', 'sm-a', 'Sales One') from unnest(array['sm_tc', 'sm_ba', 'sm_ex', 'sm_bp', 'sm_in', 'sm_vs', 'sm_sus']) n;
select test.service(); select test.smman('sm_sup', 'TEAM_MEMBER', 'sm-a', 'Support');
select test.service(); select test.smman('sm_hr', 'TEAM_MEMBER', 'sm-c', 'People');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('sm_tc'), test.id('sm_sus'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('sm_ba');
update profiles set sales_sub_role = 'BUSINESS_PARTNER' where id = test.id('sm_bp');
update profiles set sales_sub_role = 'INFLUENCER' where id = test.id('sm_in');
update profiles set sales_sub_role = 'VISIT_SALES' where id = test.id('sm_vs');
update profiles set status = 'SUSPENDED', status_reason = 'test' where id = test.id('sm_sus');

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
-- the same instant as a date, in whatever time zone the session uses
create or replace function test.smat(p text) returns timestamptz language sql as $$ select p::timestamptz $$;
create or replace function test.sm_notes(p uuid) returns integer language sql as $$ select count(*)::int from public.notifications where recipient_id = p and type like 'SM\_%' $$;
create or replace function test.sm_points(p uuid) returns integer language sql as $$ select coalesce(sum(points), 0)::int from public.sales_motivation_points where profile_id = p $$;

\echo '   1. what the migration sets up: off by default, the suggested rules, nothing for email'
select test.check((select not enabled and not email_enabled and quiet_start = '21:00' and quiet_end = '09:00' and daily_cap = 4 and cooldown_minutes = 60 and successful_call_seconds = 60
                     from sales_motivation_settings), 'the system starts switched off with the default quiet hours, limit and cooldown', (select enabled from sales_motivation_settings));
select test.check((select jsonb_object_agg(code, points) = '{"DAILY_CALL_TARGET":20,"EXTRA_CALLS_5":5,"DEMO_COMPLETED":5,"DEMOS_5_IN_DAY":25,"ALL_FOLLOW_UPS":10,"QUALIFIED_LEAD":5,"CONVERSION":30}'::jsonb
                     from sales_motivation_rules), 'the seven suggested rules carry the suggested points', (select count(*) from sales_motivation_rules));
select test.check((select count(*) from sales_motivation_settings) = 1, 'there is only one settings row', (select count(*) from sales_motivation_settings));
select test.must_fail($$update sales_motivation_settings set email_enabled = true$$, 'email cannot be switched on in the table either', 'check');
select test.must_fail($$insert into sales_motivation_settings (id) values (false)$$, 'a second settings row is impossible', 'check|violates');

\echo '   2. who is eligible: active Sales Team Members of the four roles, nobody else'
select test.check(private.sm_role_of(test.id('sm_tc')) = 'TELECALLER', 'a Telecaller', private.sm_role_of(test.id('sm_tc')));
select test.check(private.sm_role_of(test.id('sm_ba')) = 'BUSINESS_ASSOCIATE', 'a Business Associate', private.sm_role_of(test.id('sm_ba')));
select test.check(private.sm_role_of(test.id('sm_ex')) = 'SALES_EXECUTIVE', 'a Sales Team Member with no Sales role is a Sales Executive', private.sm_role_of(test.id('sm_ex')));
select test.check(private.sm_role_of(test.id('sm_bp')) = 'BUSINESS_PARTNER', 'a Business Partner', private.sm_role_of(test.id('sm_bp')));
select test.check(private.sm_role_of(test.id('sm_in')) is null and private.sm_role_of(test.id('sm_vs')) is null, 'Influencer and Visit Sales are not part of the system', private.sm_role_of(test.id('sm_in')));
select test.check(private.sm_role_of(test.id('sm_sup')) is null, 'a Support team member is never eligible', private.sm_role_of(test.id('sm_sup')));
select test.check(private.sm_role_of(test.id('sm_hr')) is null, 'an HR / General team member is never eligible', private.sm_role_of(test.id('sm_hr')));
select test.check(private.sm_role_of(test.id('sm_tl')) is null and private.sm_role_of(test.id('sm_dh')) is null, 'a Team Lead and a Department Head are viewers, not recipients', private.sm_role_of(test.id('sm_tl')));
select test.check(private.sm_role_of(test.id('sm_sus')) is null, 'a suspended Telecaller is not eligible', private.sm_role_of(test.id('sm_sus')));
select test.check(private.sm_role_of(test.id('sa')) is null and private.sm_role_of(null) is null, 'the Managing Director and nobody are not eligible', private.sm_role_of(test.id('sa')));

\echo '   3. while the system is off nothing is awarded and nothing is sent'
select test.check(private.sm_award(test.id('sm_tc'), 'DAILY_CALL_TARGET', private.sm_day(now()), 'test', 'x', 'T:off:1') is null, 'no points while off', 0);
select test.check(private.sm_emit(test.id('sm_tc'), 'OFF_TEST', 'TARGET', 'CALLS', private.sm_day(now()), 'E:off:1', 'x', 'y') is null, 'no notice while off', 0);
select test.check((select count(*) from sales_motivation_points) + (select count(*) from sales_motivation_events) + test.sm_notes(test.id('sm_tc')) = 0, 'and nothing was written', 0);

\echo '   4. the settings: the Managing Director only, validated, audited'
set role authenticated;
select test.login('sm_dh');
select test.must_fail($$select public.sales_motivation_settings_get()$$, 'a Department Head cannot read the settings', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_settings_set('{"enabled":true}')$$, 'a Department Head cannot change them', 'FORBIDDEN');
select test.login('sm_tl');
select test.must_fail($$select public.sales_motivation_rules_list()$$, 'a Team Lead cannot read the rules', 'FORBIDDEN');
select test.login('sm_tc');
select test.must_fail($$select public.sales_motivation_settings_set('{"enabled":true}')$$, 'an employee cannot switch the system on', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 5, 60)$$, 'an employee cannot set a target', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_rule_set('CONVERSION', '{"points":1000}')$$, 'an employee cannot raise their own points', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_motivation_settings_get()$$, 'a visitor is refused', 'permission denied');
reset role;
set role authenticated;
select test.login('sa');
select test.check((public.sales_motivation_settings_get() ->> 'enabled') = 'false' and (public.sales_motivation_settings_get() ->> 'dailyCap') = '4', 'the Managing Director reads the settings', public.sales_motivation_settings_get());
select test.must_fail($$select public.sales_motivation_settings_set('{}')$$, 'an empty change is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_settings_set('{"bogus":1}')$$, 'an unknown setting is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_settings_set('{"emailEnabled":true}')$$, 'email cannot be switched on yet', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_settings_set('{"dailyCap":99}')$$, 'a daily limit above 20 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_settings_set('{"quietStart":"25:00"}')$$, 'a time that is not a time is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_settings_set('{"enabled":"maybe"}')$$, 'a switch that is not true or false is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_settings_set('{"successfulCallSeconds":1}')$$, 'a call length under 5 seconds is refused', 'VALIDATION_ERROR');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select not enabled and daily_cap = 4 from sales_motivation_settings), 'a refused change changed nothing', 0);
set role authenticated; select test.login('sa');
select test.check((public.sales_motivation_settings_set('{"enabled":true,"dailyCap":2,"cooldownMinutes":30,"pushEnabled":false,"emailEnabled":false}') ->> 'enabled') = 'true', 'the Managing Director switches it on and sets the limits', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select enabled and daily_cap = 2 and cooldown_minutes = 30 and not push_enabled and updated_by = test.id('sa') from sales_motivation_settings), 'the settings are stored with who changed them', 0);
select test.check((select count(*) from audit_logs where action = 'SM_SETTINGS_UPDATED' and actor_id = test.id('sa') and created_at >= (select t from smstart)) = 1, 'the change is in the audit log', (select count(*) from audit_logs where action = 'SM_SETTINGS_UPDATED'));
update sales_motivation_settings set daily_cap = 20, cooldown_minutes = 0;

\echo '   5. the targets: history, same-day edit, no second Telecaller call target'
set role authenticated; select test.login('sa');
select test.check((public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 5, 60) ->> 'dailyValue')::numeric = 5, 'a daily and a monthly target are set', 0);
select test.check((public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 6, 70) ->> 'monthlyValue')::numeric = 70, 'setting it again the same day edits it (no empty history row)', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select count(*) from sales_motivation_targets where sales_role = 'BUSINESS_ASSOCIATE' and metric = 'DEMOS_COMPLETED') = 1, 'one row so far', 0);
update sales_motivation_targets set effective_from = private.sm_day(now()) - 10 where sales_role = 'BUSINESS_ASSOCIATE' and metric = 'DEMOS_COMPLETED';
set role authenticated; select test.login('sa');
select test.check((public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 8, null) ->> 'dailyValue')::numeric = 8, 'a later change is accepted (monthly may be left empty)', 0);
select test.check(jsonb_array_length(public.sales_motivation_targets_list()) = 1 and jsonb_array_length(public.sales_motivation_targets_list(true)) = 2, 'the list shows the open target; with history it shows both', jsonb_array_length(public.sales_motivation_targets_list(true)));
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select effective_to = private.sm_day(now()) - 1 from sales_motivation_targets where daily_value = 6), 'the old target was closed the day before the new one', 0);
select test.check((select effective_from = private.sm_day(now()) and effective_to is null from sales_motivation_targets where daily_value = 8), 'the new target starts today (India date)', 0);
set role authenticated; select test.login('sa');
select test.must_fail($$select public.sales_motivation_target_set('TELECALLER', 'CALLS', 50, 1000)$$, 'the Telecaller call target is not stored here', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', null, null)$$, 'a target needs a value', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 0, 5)$$, 'a target of zero is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_target_set('CEO', 'DEMOS_COMPLETED', 1, 1)$$, 'an unknown role is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_target_set('SALES_EXECUTIVE', 'LUCK', 1, 1)$$, 'an unknown metric is refused', 'VALIDATION_ERROR');
select test.check((public.sales_motivation_target_set('SALES_EXECUTIVE', 'REVENUE', null, 500000) ->> 'monthlyValue')::numeric = 500000, 'a revenue target', 0);
select public.sales_motivation_target_end('SALES_EXECUTIVE', 'REVENUE');
select test.check(jsonb_array_length(public.sales_motivation_targets_list()) = 1, 'an ended target is no longer open', 0);
select test.must_fail($$select public.sales_motivation_target_end('SALES_EXECUTIVE', 'REVENUE')$$, 'ending it again is refused', 'NOT_FOUND');
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select count(*) from audit_logs where action in ('SM_TARGET_SET', 'SM_TARGET_ENDED') and created_at >= (select t from smstart)) = 5, 'every successful target change is audited, a refused one is not', (select count(*) from audit_logs where action like 'SM_TARGET%'));

\echo '   6. the rules: only the Managing Director changes them; earned points keep their value'
select test.check(private.sm_award(test.id('sm_ba'), 'DEMO_COMPLETED', private.sm_day(now()), 'ba_demo', 'd-old', 'T:rule:old') is not null, 'a demo earns the suggested 5 points', test.sm_points(test.id('sm_ba')));
set role authenticated; select test.login('sa');
select test.check((public.sales_motivation_rule_set('DEMO_COMPLETED', '{"points":7,"maxAwardsPerDay":2}') ->> 'points') = '7', 'the Managing Director changes the points and the daily limit', 0);
select test.must_fail($$select public.sales_motivation_rule_set('DEMO_COMPLETED', '{"points":5000}')$$, 'points above 1000 are refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_rule_set('DEMO_COMPLETED', '{"salesRoles":["CEO"]}')$$, 'a role that is not a Sales role is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_rule_set('DEMO_COMPLETED', '{"salesRoles":[]}')$$, 'a rule needs at least one role', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_rule_set('DEMO_COMPLETED', '{"kind":"CONVERSION"}')$$, 'the kind of a rule cannot be changed', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_rule_set('NOPE', '{"points":1}')$$, 'an unknown rule is refused', 'NOT_FOUND');
select test.check(jsonb_array_length(public.sales_motivation_rules_list()) = 7, 'the rules list shows all seven', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check(private.sm_award(test.id('sm_ba'), 'DEMO_COMPLETED', private.sm_day(now()), 'ba_demo', 'd-new', 'T:rule:new') is not null and test.sm_points(test.id('sm_ba')) = 12, 'a new award uses the new points, the old one keeps 5', test.sm_points(test.id('sm_ba')));

\echo '   7. awarding: validated on the server, never twice, never beyond the limit, reversible once'
select test.check(private.sm_award(test.id('sm_tc'), 'DAILY_CALL_TARGET', private.sm_day(now()), 'calls', 'day', 'T:tc:target') is not null, 'a Telecaller earns the daily call target points', test.sm_points(test.id('sm_tc')));
select test.check(private.sm_award(test.id('sm_tc'), 'DAILY_CALL_TARGET', private.sm_day(now()), 'calls', 'day', 'T:tc:target') is null and test.sm_points(test.id('sm_tc')) = 20, 'the same activity twice earns nothing more', test.sm_points(test.id('sm_tc')));
select test.check(private.sm_award(test.id('sm_ba'), 'DAILY_CALL_TARGET', private.sm_day(now()), 'calls', 'day', 'T:ba:target') is null, 'a rule for another role earns nothing', 0);
select test.check(private.sm_award(test.id('sm_sup'), 'CONVERSION', private.sm_day(now()), 'customer', 'c', 'T:sup:conv') is null
                  and private.sm_award(test.id('sm_hr'), 'CONVERSION', private.sm_day(now()), 'customer', 'c', 'T:hr:conv') is null
                  and private.sm_award(test.id('sm_dh'), 'CONVERSION', private.sm_day(now()), 'customer', 'c', 'T:dh:conv') is null
                  and private.sm_award(test.id('sm_in'), 'CONVERSION', private.sm_day(now()), 'customer', 'c', 'T:in:conv') is null, 'Support, HR, a Department Head and an Influencer earn nothing', 0);
select test.check(private.sm_award(test.id('sm_ex'), 'NO_SUCH_RULE', private.sm_day(now()), 'x', 'x', 'T:ex:none') is null and private.sm_award(test.id('sm_ex'), 'CONVERSION', null, 'x', 'x', 'T:ex:nodate') is null, 'an unknown rule or no date earns nothing', 0);
select test.check(private.sm_award(test.id('sm_ba'), 'DEMO_COMPLETED', private.sm_day(now()), 'ba_demo', 'd1', 'T:lim:1') is null, 'the daily limit of the rule (2 a day, one already used above) holds', test.sm_points(test.id('sm_ba')));
select test.check(private.sm_award(test.id('sm_ba'), 'DEMO_COMPLETED', private.sm_day(now()) - 1, 'ba_demo', 'd1', 'T:lim:1') is not null, 'the limit is per day: yesterday has its own', 0);
update sales_motivation_rules set active = false where code = 'QUALIFIED_LEAD';
select test.check(private.sm_award(test.id('sm_bp'), 'QUALIFIED_LEAD', private.sm_day(now()), 'lead', 'l', 'T:bp:q') is null, 'a rule that is switched off earns nothing', 0);
update sales_motivation_rules set active = true where code = 'QUALIFIED_LEAD';
select test.check(private.sm_award(test.id('sm_bp'), 'QUALIFIED_LEAD', private.sm_day(now()), 'lead', 'l', 'T:bp:q') is not null, 'and earns again when switched on', 0);
select test.check(private.sm_award(test.id('sm_ex'), 'CONVERSION', private.sm_day(now()), 'customer', 'c1', 'T:ex:conv1') is not null and test.sm_points(test.id('sm_ex')) = 30, 'a Sales Executive earns the conversion points', test.sm_points(test.id('sm_ex')));
-- reversal
select test.check(private.sm_reverse('T:ex:conv1', 'payment reversed') is not null and test.sm_points(test.id('sm_ex')) = 0, 'a reversal takes the points back', test.sm_points(test.id('sm_ex')));
select test.check(private.sm_reverse('T:ex:conv1') is null and test.sm_points(test.id('sm_ex')) = 0, 'a reversal happens once', test.sm_points(test.id('sm_ex')));
select test.check(private.sm_award(test.id('sm_ex'), 'CONVERSION', private.sm_day(now()), 'customer', 'c1', 'T:ex:conv1') is null and test.sm_points(test.id('sm_ex')) = 0, 'a reversed activity cannot be awarded again under the same key', test.sm_points(test.id('sm_ex')));
select test.check(private.sm_reverse('T:nothing') is null and private.sm_reverse('REV:T:ex:conv1') is null, 'unknown awards and reversals cannot be reversed', 0);
select test.check(private.sm_award(test.id('sm_ba'), 'DEMO_COMPLETED', private.sm_day(now()), 'ba_demo', 'd9', 'T:lim:9') is null, 'still at the day''s limit before any reversal', 0);
select test.check(private.sm_reverse('T:rule:old') is not null and private.sm_award(test.id('sm_ba'), 'DEMO_COMPLETED', private.sm_day(now()), 'ba_demo', 'd9', 'T:lim:9') is not null, 'a reversed award frees its place under the day''s limit', 0);
select test.must_fail($$update sales_motivation_points set points = 500 where dedupe_key = 'T:tc:target'$$, 'the ledger cannot be edited, even by the database owner', 'never edited');
select test.check((select count(*) from sales_motivation_points where reverses_id is not null and points >= 0) = 0, 'a reversal is always negative', 0);
select test.must_fail($$insert into sales_motivation_points (profile_id, rule_code, day, points, dedupe_key) values (test.id('sm_tc'), 'CONVERSION', current_date, 0, 'T:zero')$$, 'a zero-point row is refused', 'check');
select test.must_fail($$insert into sales_motivation_points (profile_id, rule_code, day, points, dedupe_key, reverses_id) select profile_id, rule_code, day, -1, 'T:twice', id from sales_motivation_points where dedupe_key = 'T:tc:target' union all select profile_id, rule_code, day, -2, 'T:twice2', id from sales_motivation_points where dedupe_key = 'T:tc:target'$$, 'a row cannot be reversed twice', 'unique|duplicate');

\echo '   8. notices: written for the person themselves, once, with the limits'
-- the trap: private.notify drops a notice for the signed-in user. The engine must not.
select test.login('sm_tc');
reset role;
select private.notify(test.id('sm_tc'), 'SM_PROBE', 'probe', 'x', null, null, '{}'::jsonb);
select test.check((select count(*) from notifications where recipient_id = test.id('sm_tc') and type = 'SM_PROBE') = 0, 'private.notify sends nothing when the recipient is the signed-in user (the trap)', 0);
select test.check(private.sm_emit(test.id('sm_tc'), 'TARGET_DONE', 'ACHIEVEMENT', 'CALLS', private.sm_day(now()), 'E:tc:done', 'Daily target completed', 'You earned 20 motivation points.', 20, '/telecaller') is not null,
  'the engine writes the notice even though the person is the signed-in user', 0);
select test.check((select n.type = 'SM_TARGET_DONE' and n.title = 'Daily target completed' and n.read_at is null and n.actor_id is null and n.entity_type = 'sales_motivation'
                          and (n.data ->> 'points') = '20' and n.data ->> 'category' = 'ACHIEVEMENT' and n.data ->> 'link' = '/telecaller'
                     from notifications n where n.recipient_id = test.id('sm_tc') and n.type = 'SM_TARGET_DONE'), 'the notice carries the title, text, points, category and link, unread', 0);
select test.check((select e.status = 'SENT' and e.notification_id = n.id and e.entity_ok from (select e.*, true as entity_ok from sales_motivation_events e where e.dedupe_key = 'E:tc:done') e, notifications n where n.entity_id = e.id), 'the event points to its notice', 0);
select test.check(private.sm_emit(test.id('sm_tc'), 'TARGET_DONE', 'ACHIEVEMENT', 'CALLS', private.sm_day(now()), 'E:tc:done', 'Daily target completed', 'again', 20) is null and test.sm_notes(test.id('sm_tc')) = 1, 'the same event again sends nothing', test.sm_notes(test.id('sm_tc')));
select test.check(private.sm_emit(test.id('sm_sup'), 'TARGET_DONE', 'ACHIEVEMENT', 'CALLS', private.sm_day(now()), 'E:sup:done', 'x', 'y', 5) is null
                  and private.sm_emit(test.id('sm_hr'), 'TARGET_DONE', 'ACHIEVEMENT', 'CALLS', private.sm_day(now()), 'E:hr:done', 'x', 'y', 5) is null
                  and private.sm_emit(test.id('sm_tl'), 'TARGET_DONE', 'ACHIEVEMENT', 'CALLS', private.sm_day(now()), 'E:tl:done', 'x', 'y', 5) is null
                  and test.sm_notes(test.id('sm_sup')) + test.sm_notes(test.id('sm_hr')) + test.sm_notes(test.id('sm_tl')) = 0, 'Support, HR and a Team Lead are never sent a motivation notice', 0);
select test.must_fail($$select private.sm_emit(test.id('sm_tc'), 'X_KIND', 'GOSSIP', 'CALLS', private.sm_day(now()), 'E:bad', 'x', 'y')$$, 'an unknown notice category is refused', 'VALIDATION_ERROR');
reset role; select set_config('request.jwt.claims', '', false);

\echo '   9. limits: the daily cap, the cooldown, the quiet hours (India time, whatever the session zone)'
update sales_motivation_settings set daily_cap = 2, cooldown_minutes = 0;
select test.check(private.sm_emit(test.id('sm_ba'), 'PCT50', 'TARGET', 'DEMOS_COMPLETED', date '2026-12-15', 'C:1', 'Halfway', 'x', 0, null, test.smat('2026-12-15 12:00+05:30')) is not null
              and private.sm_emit(test.id('sm_ba'), 'PCT80', 'TARGET', 'DEMOS_COMPLETED', date '2026-12-15', 'C:2', 'Nearly', 'x', 0, null, test.smat('2026-12-15 13:00+05:30')) is not null, 'the first two notices of the day are sent', 0);
select test.check(private.sm_emit(test.id('sm_ba'), 'PENDING', 'REMINDER', 'FOLLOW_UPS', date '2026-12-15', 'C:3', 'Pending', 'x', 0, null, test.smat('2026-12-15 14:00+05:30')) is null, 'the third one beyond the cap is not sent', 0);
select test.check((select status = 'SUPPRESSED' and suppressed_reason = 'DAILY_CAP' and notification_id is null from sales_motivation_events where dedupe_key = 'C:3'), 'it is recorded as held back by the daily cap, with no notice', 0);
select test.check(private.sm_emit(test.id('sm_ba'), 'POINTS', 'ACHIEVEMENT', 'DEMOS_COMPLETED', date '2026-12-15', 'C:4', 'You earned 5 points', 'x', 5, null, test.smat('2026-12-15 15:00+05:30')) is not null, 'an achievement that earned points is not held back by the cap', 0);
select test.check(private.sm_emit(test.id('sm_ba'), 'PCT50', 'TARGET', 'DEMOS_COMPLETED', date '2026-12-16', 'C:5', 'Halfway', 'x', 0, null, test.smat('2026-12-16 12:00+05:30')) is not null, 'the cap starts again the next day', 0);
update sales_motivation_settings set daily_cap = 20, cooldown_minutes = 30;
select test.check(private.sm_emit(test.id('sm_ex'), 'NUDGE', 'REMINDER', 'CONVERSIONS', date '2026-12-15', 'K:1', 'Nudge', 'x', 0, null, test.smat('2026-12-15 11:00+05:30')) is not null, 'a reminder is sent', 0);
select test.check(private.sm_emit(test.id('sm_ex'), 'NUDGE', 'REMINDER', 'CONVERSIONS', date '2026-12-15', 'K:2', 'Nudge', 'x', 0, null, test.smat('2026-12-15 11:10+05:30')) is null, 'the same reminder 10 minutes later is not sent', 0);
select test.check((select suppressed_reason from sales_motivation_events where dedupe_key = 'K:2') = 'COOLDOWN', 'it waits for the cooldown (recorded as such)', 0);
select test.check(private.sm_emit(test.id('sm_ex'), 'NUDGE', 'REMINDER', 'CONVERSIONS', date '2026-12-15', 'K:3', 'Nudge', 'x', 0, null, test.smat('2026-12-15 11:31+05:30')) is not null, 'and is sent after it', 0);
select test.check(private.sm_emit(test.id('sm_ex'), 'NUDGE', 'REMINDER', 'LEADS', date '2026-12-15', 'K:4', 'Nudge', 'x', 0, null, test.smat('2026-12-15 11:32+05:30')) is not null, 'another metric has its own cooldown', 0);
update sales_motivation_settings set cooldown_minutes = 0;
-- quiet hours 21:00 to 09:00 (spans midnight), in India time
set timezone = 'UTC';
select test.check(private.sm_is_quiet(test.smat('2026-12-15 17:00:00+00')) and not private.sm_is_quiet(test.smat('2026-12-15 15:29:59+00')), 'quiet from 21:00 India (15:30 UTC), tested in a UTC session', 0);
select test.check(private.sm_is_quiet(test.smat('2026-12-15 03:29:59+00')) and not private.sm_is_quiet(test.smat('2026-12-15 03:30:00+00')), 'quiet until 09:00 India (03:30 UTC)', 0);
set timezone = 'Asia/Kolkata';
select test.check(private.sm_is_quiet(test.smat('2026-12-15 22:30+05:30')) and private.sm_is_quiet(test.smat('2026-12-15 00:00+05:30')) and not private.sm_is_quiet(test.smat('2026-12-15 12:00+05:30')), 'the same in an India session', 0);
select test.check(private.sm_emit(test.id('sm_bp'), 'NUDGE', 'REMINDER', 'LEADS', date '2026-12-15', 'Q:1', 'Nudge', 'x', 0, null, test.smat('2026-12-15 22:30+05:30')) is null, 'a reminder in the quiet hours is not sent', 0);
select test.check((select suppressed_reason from sales_motivation_events where dedupe_key = 'Q:1') = 'QUIET_HOURS', 'and is recorded as held back by the quiet hours', 0);
select test.check(private.sm_emit(test.id('sm_bp'), 'TARGET_DONE', 'ACHIEVEMENT', 'LEADS', date '2026-12-15', 'Q:2', 'Well done', 'x', 5, null, test.smat('2026-12-15 22:30+05:30')) is not null, 'an achievement at night still reaches the bell', 0);
select test.check((select (data ->> 'quiet')::boolean from notifications where entity_id = (select id from sales_motivation_events where dedupe_key = 'Q:2')), 'flagged quiet, so stage 5 sends no push at night', 0);
update sales_motivation_settings set quiet_start = '13:00', quiet_end = '14:00';
select test.check(private.sm_is_quiet(test.smat('2026-12-15 13:30+05:30')) and not private.sm_is_quiet(test.smat('2026-12-15 14:00+05:30')) and not private.sm_is_quiet(test.smat('2026-12-15 22:30+05:30')), 'a quiet window inside the day', 0);
update sales_motivation_settings set quiet_start = '10:00', quiet_end = '10:00';
select test.check(not private.sm_is_quiet(test.smat('2026-12-15 10:00+05:30')) and not private.sm_is_quiet(test.smat('2026-12-15 23:00+05:30')), 'equal start and end means no quiet hours', 0);
update sales_motivation_settings set quiet_start = '21:00', quiet_end = '09:00';

\echo '  10. the India day and month, in any session time zone'
set timezone = 'UTC';
select test.check(private.sm_day(test.smat('2026-12-15 18:29:59+00')) = date '2026-12-15' and private.sm_day(test.smat('2026-12-15 18:30:00+00')) = date '2026-12-16', 'the day changes at midnight India time (18:30 UTC)', private.sm_day(test.smat('2026-12-15 18:30:00+00')));
select test.check(private.sm_day(test.smat('2026-12-31 18:30:00+00')) = date '2027-01-01' and date_trunc('month', private.sm_day(test.smat('2026-12-31 18:29:59+00'))) = date '2026-12-01', 'the month changes at midnight India time on the 1st', private.sm_day(test.smat('2026-12-31 18:30:00+00')));
set timezone = 'Asia/Kolkata';
select test.check(private.sm_day(test.smat('2026-12-15 23:59:59+05:30')) = date '2026-12-15' and private.sm_day(test.smat('2026-12-16 00:00:00+05:30')) = date '2026-12-16', 'and in an India session', 0);

\echo '  11. switched off again: nothing new, but a reversal still works'
update sales_motivation_settings set enabled = false;
select test.check(private.sm_award(test.id('sm_tc'), 'EXTRA_CALLS_5', private.sm_day(now()), 'calls', 'day', 'T:off:2') is null and private.sm_emit(test.id('sm_tc'), 'NUDGE', 'REMINDER', 'CALLS', private.sm_day(now()), 'E:off:2', 'x', 'y') is null, 'off: no new points and no new notices', 0);
select test.check(private.sm_reverse('T:tc:target') is not null and test.sm_points(test.id('sm_tc')) = 0, 'off: an earlier award can still be reversed (the ledger stays true)', test.sm_points(test.id('sm_tc')));
update sales_motivation_settings set enabled = true;

\echo '  12. nobody but the server can touch the tables or the writers'
set role authenticated; select test.login('sm_tc');
select test.must_fail($$select * from sales_motivation_points$$, 'an employee cannot read the ledger table', 'permission denied');
select test.must_fail($$insert into sales_motivation_points (profile_id, rule_code, day, points, dedupe_key) values (test.id('sm_tc'), 'CONVERSION', current_date, 30, 'HACK')$$, 'an employee cannot write points', 'permission denied');
select test.must_fail($$select * from sales_motivation_events$$, 'an employee cannot read the events table', 'permission denied');
select test.must_fail($$select * from sales_motivation_settings$$, 'an employee cannot read the settings table', 'permission denied');
select test.must_fail($$update sales_motivation_rules set points = 1000$$, 'an employee cannot edit the rules table', 'permission denied');
select test.must_fail($$select * from sales_motivation_targets$$, 'an employee cannot read the targets table', 'permission denied');
select test.must_fail($$select private.sm_award(test.id('sm_tc'), 'CONVERSION', current_date, 'x', 'x', 'HACK2')$$, 'an employee cannot call the award function', 'permission denied');
select test.must_fail($$select private.sm_emit(test.id('sm_tc'), 'X', 'TARGET', null, current_date, 'HACK3', 'x', 'y')$$, 'an employee cannot call the notice function', 'permission denied');
select test.must_fail($$select private.sm_reverse('T:ex:conv1')$$, 'an employee cannot call the reversal function', 'permission denied');
select test.login('sa');
select test.must_fail($$select * from sales_motivation_points$$, 'not even the Managing Director reads the table directly (only through the functions)', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);

\echo '  13. points stay separate from money'
select test.check(not exists (
  select 1 from pg_constraint c
   where c.contype = 'f' and (c.conrelid::regclass::text like '%sales_motivation%' or c.confrelid::regclass::text like '%sales_motivation%')
     and not (c.conrelid::regclass::text like '%sales_motivation%' and c.confrelid::regclass::text in ('profiles', 'notifications', 'public.profiles', 'public.notifications', 'departments', 'teams', 'public.departments', 'public.teams') or
              c.confrelid::regclass::text like '%sales_motivation%' and c.conrelid::regclass::text like '%sales_motivation%')),
  'the motivation tables are linked only to profiles, departments, teams, notifications and each other (never to incentives, payments or salary)', 0);

-- clean up
delete from sales_motivation_points where profile_id in (select id from profiles where email like 'smt.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smt.%@example.com');
delete from sales_motivation_targets;
update sales_motivation_settings set enabled = false, quiet_start = '21:00', quiet_end = '09:00', daily_cap = 4, cooldown_minutes = 60, push_enabled = true, updated_by = null;
update sales_motivation_rules set points = 5, max_awards_per_day = 50, active = true where code = 'DEMO_COMPLETED';
delete from auth.users where email like 'smt.%@example.com';
delete from test.users where name like 'sm\_%';
delete from teams where department_id in (select id from departments where slug like 'sm-%');
delete from departments where slug like 'sm-%';

\echo '--- 142. OK'
