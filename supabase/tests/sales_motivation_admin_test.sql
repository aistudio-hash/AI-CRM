-- =============================================================================
-- Sales Motivation stage 4 (migration 20270613000100): the leaderboard and the overview for the Managing Director, Department Heads and Team Leads.
-- Synthetic departments only:
--   sd-a: Sales teams "Sales One" (Team Lead sd_tl; Telecaller sd_tc, Business Associate sd_ba, Sales Executive sd_ex) and "Sales Two" (Team Lead sd_tl2;
--         Telecaller sd_tc2), a Support team (sd_sup); Department Heads sd_dha (Sales function) and sd_dhs (Support function)
--   sd-b: Sales team "Sales Beta" (Telecaller sd_tcb); Department Head sd_dhb (Sales function)
-- Covers: who may call (nobody but the three viewing roles), the scope of each viewer, the numbers (points, calls, demos, customers won, target %), the periods,
-- the department and role filters, the overview, the points history of one employee (scope only), the delivery status, validation and private details.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 145. Sales Motivation stage 4: the leaderboard and the overview'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql
\i supabase/migrations/20270609000200_sales_motivation_center.sql
\i supabase/migrations/20270613000100_sales_motivation_admin.sql
\i supabase/migrations/20270613000100_sales_motivation_admin.sql

delete from sales_motivation_points where profile_id in (select id from profiles where email like 'smd.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smd.%@example.com');
delete from notifications where recipient_id in (select id from profiles where email like 'smd.%@example.com');
delete from ba_demos where title = 'SMD demo';
delete from ba_contacts where assigned_to in (select id from profiles where email like 'smd.%@example.com');
delete from customers where department_id in (select id from departments where slug like 'sd-%');
delete from telecaller_targets where profile_id in (select id from profiles where email like 'smd.%@example.com');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMDTEST';
delete from auth.users where email like 'smd.%@example.com';
delete from test.users where name like 'sd\_%';
delete from teams where department_id in (select id from departments where slug like 'sd-%');
delete from departments where slug like 'sd-%';
update sales_motivation_settings set enabled = true;
-- (test data of other tests: removed, not ended, so no end date precedes a start date)
delete from sales_motivation_targets where effective_to is null;
-- (points that earlier tests of this suite left for their own people, such as the engine test's: ranks are counted over everybody the Managing Director sees)
delete from sales_motivation_points where profile_id not in (select id from profiles where email like 'smd.%@example.com');
insert into departments (slug, name) values ('sd-a', 'SMD Alpha'), ('sd-b', 'SMD Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sd-a', 'Sales One', 'SALES'), ('sd-a', 'Sales Two', 'SALES'), ('sd-a', 'Support', 'SUPPORT'), ('sd-b', 'Sales Beta', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.smdman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'smd.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SMD ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service();
select test.smdman('sd_dha', 'DEPARTMENT_HEAD', 'sd-a', null, 'SALES');
select test.service();
select test.smdman('sd_dhs', 'DEPARTMENT_HEAD', 'sd-a', null, 'SUPPORT');
select test.service();
select test.smdman('sd_dhb', 'DEPARTMENT_HEAD', 'sd-b', null, 'SALES');
select test.service(); select test.smdman('sd_tl', 'TEAM_HEAD', 'sd-a', 'Sales One');
select test.service(); select test.smdman('sd_tl2', 'TEAM_HEAD', 'sd-a', 'Sales Two');
select test.service(); select test.smdman(n, 'TEAM_MEMBER', 'sd-a', 'Sales One') from unnest(array['sd_tc', 'sd_ba', 'sd_ex']) n;
select test.service(); select test.smdman('sd_tc2', 'TEAM_MEMBER', 'sd-a', 'Sales Two');
select test.service(); select test.smdman('sd_sup', 'TEAM_MEMBER', 'sd-a', 'Support');
select test.service(); select test.smdman('sd_tcb', 'TEAM_MEMBER', 'sd-b', 'Sales Beta');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('sd_tc'), test.id('sd_tc2'), test.id('sd_tcb'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('sd_ba');

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
-- a row of the leaderboard by the employee's key (the part of the name after "SMD ")
create or replace function test.smdrow(p_board jsonb, p_name text) returns jsonb language sql as $$
  select i from jsonb_array_elements(p_board->'items') i where i->>'name' = 'SMD ' || substr(p_name, 4) $$;
create or replace function test.smdnames(p_board jsonb) returns text language sql as $$
  select coalesce(string_agg(substr(i->>'name', 5), ',' order by i->>'name'), '') from jsonb_array_elements(p_board->'items') i where i->>'name' like 'SMD %' $$;
create or replace function test.smdcount(p_list jsonb) returns integer language sql as $$
  select count(*)::int from jsonb_array_elements(p_list->'items') i where i->>'name' like 'SMD %' $$;
create or replace function test.smdlead(p_name text, p_owner text, p_dept text, p_team text) returns uuid language sql as $$
  insert into public.customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
  values (test.id(p_owner), test.team(p_dept, p_team), test.dept(p_dept), p_name, '96' || lpad((random() * 99999999)::int::text, 8, '0'), 'LEAD') returning id $$;
-- (today's demos start just after India's midnight, not "2 hours ago": in the first hours after midnight that is still yesterday)
create or replace function test.smddemo(p_contact uuid, p_ba text, p_status text, p_attended boolean, p_no_show text default null, p_start timestamptz default ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' + interval '1 minute')
returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, authorised_person_attended, no_show)
  values (p_contact, 'SMD demo', p_start, p_start + interval '1 hour', 'ONLINE', test.id(p_ba), p_status, test.id(p_ba), p_attended, p_no_show) returning id $$;
-- every page of the delivery list: the full suite's database holds many more notices than one page (a target for a whole role is told to everybody in it)
create or replace function test.smddeliveries(p_status text) returns jsonb language sql as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(i), '[]'::jsonb))
    from generate_series(1, greatest(1, ceil((public.sales_motivation_deliveries(null, null, p_status, 1, 50)->>'total')::numeric / 50)::int)) g,
         jsonb_array_elements(public.sales_motivation_deliveries(null, null, p_status, g, 50)->'items') i $$;
grant execute on function test.smdcount(jsonb), test.smdnames(jsonb), test.smdrow(jsonb, text), test.smddeliveries(text) to authenticated, service_role;
grant execute on function test.smdlead(text, text, text, text), test.smddemo(uuid, text, text, boolean, text, timestamptz) to service_role;

-- ---- the facts ------------------------------------------------------------------------------------------------------------------------------------
-- points (the rules give: daily call target 20, qualified lead 5, demo 5, all follow-ups 10, conversion 30)
select private.sm_award(test.id('sd_tc'), 'DAILY_CALL_TARGET', private.sm_day(now()), 'call_day', 'x', 'SD:tc:d', 'Daily call target');
select private.sm_award(test.id('sd_tc'), 'QUALIFIED_LEAD', private.sm_day(now()), 'ba_contact', 'x', 'SD:tc:q', 'Qualified lead');
-- (the Business Associate's points come from the demos below: the engine's trigger awards each valid demo)
select private.sm_award(test.id('sd_tc2'), 'QUALIFIED_LEAD', private.sm_day(now()), 'ba_contact', 'y', 'SD:tc2:q', 'Qualified lead');
select private.sm_award(test.id('sd_tcb'), 'ALL_FOLLOW_UPS', private.sm_day(now()), 'follow_ups', 'z', 'SD:tcb:f', 'All follow-ups');
select private.sm_award(test.id('sd_tcb'), 'CONVERSION', private.sm_day(now()), 'customer', 'z', 'SD:tcb:c', 'Customer conversion');
-- an award 40 days ago (outside today and this week, inside a custom range)
insert into sales_motivation_points (profile_id, rule_code, day, points, reason, dedupe_key)
  values (test.id('sd_tc2'), 'QUALIFIED_LEAD', private.sm_day(now()) - 40, 5, 'Qualified lead', 'SD:tc2:old');
-- a Support employee cannot be awarded (not eligible)
select test.check(private.sm_award(test.id('sd_sup'), 'QUALIFIED_LEAD', private.sm_day(now()), 'x', 'x', 'SD:sup:q', 'x') is null, 'a Support employee is never awarded', 0);

-- calls: the Telecaller sd_tc made 6 outgoing calls today, 1 incoming, and 1 outgoing 40 days ago; sd_tcb made 4 today
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('SMD', 'CROCODIAL_TOKEN_SMDTEST', true, 'Asia/Kolkata');
create temp table smdcc as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMDTEST';
grant select on smdcc to authenticated, service_role;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
  select (select id from smdcc), v.ext, v.n, test.id(v.n), test.dept(v.d), 'SALES', 'APPROVED', timestamptz '2026-01-01', timestamptz '2026-01-01'
    from (values (971, 'sd_tc', 'sd-a'), (972, 'sd_tcb', 'sd-b')) v(ext, n, d);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smdcc), 7000 + g, 971, '+91 98300' || lpad(g::text, 5, '0'), 'outgoing', now() - g * interval '1 second', 70, true from generate_series(1, 6) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  values ((select id from smdcc), 7100, 971, '+91 9830099999', 'incoming', now() - interval '10 seconds', 30, true),
         ((select id from smdcc), 7101, 971, '+91 9830088888', 'outgoing', now() - interval '40 days', 30, true);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smdcc), 7200 + g, 972, '+91 98400' || lpad(g::text, 5, '0'), 'outgoing', now() - g * interval '1 second', 20, false from generate_series(1, 4) g;
insert into telecaller_targets (scope_type, profile_id, daily_calls, effective_from) values ('EMPLOYEE', test.id('sd_tc'), 12, date '2026-01-01');

-- demos: the Business Associate sd_ba: 2 valid today; a scheduled one, a no-show and one 40 days ago that do not count today
create temp table smdl as select test.smdlead('SMD lead ' || g, 'sd_ba', 'sd-a', 'Sales One') as id from generate_series(1, 2) g;
insert into ba_contacts (lead_id, department_id, assigned_to) select id, test.dept('sd-a'), test.id('sd_ba') from smdl;
select test.smddemo(c.id, 'sd_ba', 'COMPLETED', true) from ba_contacts c where c.lead_id = (select id from smdl order by id limit 1) union all
select test.smddemo(c.id, 'sd_ba', 'COMPLETED', true, null, ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' + interval '2 minutes') from ba_contacts c where c.lead_id = (select id from smdl order by id limit 1) union all
select test.smddemo(c.id, 'sd_ba', 'SCHEDULED', false) from ba_contacts c where c.lead_id = (select id from smdl order by id limit 1) union all
select test.smddemo(c.id, 'sd_ba', 'COMPLETED', true, 'CLIENT') from ba_contacts c where c.lead_id = (select id from smdl order by id limit 1) union all
select test.smddemo(c.id, 'sd_ba', 'COMPLETED', true, null, now() - interval '40 days') from ba_contacts c where c.lead_id = (select id from smdl order by id limit 1);

-- a customer won today by the Sales Executive sd_ex (the engine awards the conversion points)
select test.service();
create temp table smdw as select test.smdlead('SMD won', 'sd_ex', 'sd-a', 'Sales One') as id;
reset role;
select set_config('request.jwt.claims', '', false);
update customers set deal_amount = 25000 where id = (select id from smdw);
update customers set lifecycle_stage = 'CUSTOMER' where id = (select id from smdw);
select test.check((select coalesce(sum(points), 0) from sales_motivation_points where profile_id = test.id('sd_ex')) = 30, 'the conversion gave the Sales Executive 30 points (engine)', 0);

-- a demo target for Business Associates (the Telecaller's call target is the existing telecaller_targets row above)
set role authenticated; select test.login('sa');
select public.sales_motivation_target_set('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 4, null);
reset role; select set_config('request.jwt.claims', '', false);

-- some notices (events) for the delivery status
insert into notifications (recipient_id, type, title, body, data, read_at)
  values (test.id('sd_tc'), 'SM_DAILY_TARGET', 'Daily target', 'Well done', '{"category":"ACHIEVEMENT"}', now()),
         (test.id('sd_tc'), 'SM_CALLS_50', 'Halfway', 'Keep going', '{"category":"TARGET"}', null),
         (test.id('sd_tcb'), 'SM_CONVERSION', 'New customer', 'Congratulations', '{"category":"ACHIEVEMENT"}', null);
insert into sales_motivation_events (profile_id, kind, category, metric, day, points, dedupe_key, status, notification_id)
  select n.recipient_id, substr(n.type, 4), n.data->>'category', null, private.sm_day(now()), 0, 'SD:ev:' || n.title, 'SENT', n.id
    from notifications n where n.recipient_id in (test.id('sd_tc'), test.id('sd_tcb')) and n.type like 'SM\_%';
insert into sales_motivation_events (profile_id, kind, category, metric, day, points, dedupe_key, status, suppressed_reason)
  values (test.id('sd_tc'), 'CALLS_80', 'TARGET', 'CALLS', private.sm_day(now()), 0, 'SD:ev:quiet', 'SUPPRESSED', 'QUIET_HOURS'),
         (test.id('sd_tc2'), 'CALLS_50', 'TARGET', 'CALLS', private.sm_day(now()), 0, 'SD:ev:cap', 'SUPPRESSED', 'DAILY_CAP');

-- what the events table holds now (the engine wrote some of them: demos and the conversion send notices), to compare with what the viewers are told
create temp table smdx as
  select count(*) filter (where d.slug = 'sd-a' and e.category = 'ACHIEVEMENT' and e.status = 'SENT' and e.day = private.sm_day(now())) as ach_a,
         count(*) filter (where d.slug = 'sd-a' and e.status = 'SENT') as sent_a,
         count(*) filter (where d.slug = 'sd-a' and e.status = 'SUPPRESSED') as supp_a,
         count(*) filter (where d.slug = 'sd-a' and e.status = 'SENT' and n.read_at is null) as unread_a,
         count(*) filter (where d.slug = 'sd-b') as all_b,
         count(*) filter (where d.slug = 'sd-b' and e.status = 'SENT') as sent_b,
         count(*) as all_events,
         count(*) filter (where e.status = 'SENT') as sent_all,
         count(*) filter (where e.status = 'SUPPRESSED') as supp_all,
         count(*) filter (where e.status = 'SENT' and n.read_at is null) as unread_all,
         count(*) filter (where e.profile_id in (test.id('sd_tc'), test.id('sd_ba'), test.id('sd_ex'))) as tl_events
    from sales_motivation_events e join profiles p on p.id = e.profile_id join departments d on d.id = p.department_id
    left join notifications n on n.id = e.notification_id
   where p.email like 'smd.%@example.com' and e.day = private.sm_day(now());      -- today (the overview and the 7-day default range of the delivery list)
grant select on smdx to authenticated;

-- ---- 1. who may call ----------------------------------------------------------------------------------------------------------------------------
\echo '   1. only the Managing Director, a Department Head and a Team Lead may call'
set role authenticated;
select test.login('sd_tc');
select test.must_fail($$select public.sales_motivation_leaderboard()$$, 'a Telecaller cannot open the leaderboard', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_overview()$$, 'nor the overview', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_deliveries()$$, 'nor the delivery status', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_tc2'))$$, 'nor another person''s points', 'FORBIDDEN');
select test.login('sd_ba');
select test.must_fail($$select public.sales_motivation_leaderboard('MONTH')$$, 'a Business Associate cannot open it either', 'FORBIDDEN');
select test.login('sd_sup');
select test.must_fail($$select public.sales_motivation_leaderboard()$$, 'a Support employee cannot', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select public.sales_motivation_leaderboard()$$, 'a token with no person is refused', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_motivation_leaderboard()$$, 'a signed-out caller cannot call it', 'permission denied');
reset role;
set role authenticated; select test.login('sd_tl');
select test.must_fail($$select * from private.sm_scope_people()$$, 'the private scope helper is not callable by an employee', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 2. the Managing Director sees every Sales employee -----------------------------------------------------------------------------------------
\echo '   2. the Managing Director: everybody eligible, nobody else'
set role authenticated; select test.login('sa');
select test.check(test.smdcount(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)) = 5,
  'all five eligible employees (not the Team Leads, the Department Heads or the Support employee)', public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)->>'total');
select test.check(public.sales_motivation_leaderboard()->>'scope' = 'COMPANY', 'the scope says company', public.sales_motivation_leaderboard()->>'scope');
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)) !~ '(tl|dha|dhs|dhb|sup)', 'no viewer and no Support employee in the rows', test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)));
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 3. the numbers -------------------------------------------------------------------------------------------------------------------------------
\echo '   3. points, calls, demos, customers won and the target percentage'
set role authenticated; select test.login('sa');
create temp table smdb as select public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50) as b;
grant select on smdb to authenticated;
select test.check((test.smdrow((select b from smdb), 'sd_tc')->>'points')::int = 25, 'Telecaller: 25 points today', test.smdrow((select b from smdb), 'sd_tc'));
select test.check((test.smdrow((select b from smdb), 'sd_tc')->>'calls')::int = 6, 'Telecaller: 6 outgoing calls (not the incoming one, not the one 40 days ago)', test.smdrow((select b from smdb), 'sd_tc'));
select test.check((test.smdrow((select b from smdb), 'sd_tc')->>'targetPercent')::int = 50, 'Telecaller: 6 of the 12 calls target = 50%', test.smdrow((select b from smdb), 'sd_tc'));
select test.check((test.smdrow((select b from smdb), 'sd_ba')->>'demos')::int = 2 and (test.smdrow((select b from smdb), 'sd_ba')->>'points')::int = 10,
  'Business Associate: 2 valid demos (not scheduled, no-show or old), 10 points', test.smdrow((select b from smdb), 'sd_ba'));
select test.check((test.smdrow((select b from smdb), 'sd_ba')->>'targetPercent')::int = 50, 'Business Associate: 2 of the 4 demos target = 50%', test.smdrow((select b from smdb), 'sd_ba'));
select test.check((test.smdrow((select b from smdb), 'sd_ex')->>'conversions')::int = 1 and (test.smdrow((select b from smdb), 'sd_ex')->>'points')::int = 30,
  'Sales Executive: one customer won, 30 points', test.smdrow((select b from smdb), 'sd_ex'));
select test.check(test.smdrow((select b from smdb), 'sd_ex')->'targetPercent' = 'null'::jsonb, 'Sales Executive: no demo target set, so no percentage', test.smdrow((select b from smdb), 'sd_ex'));
select test.check((test.smdrow((select b from smdb), 'sd_tcb')->>'calls')::int = 4 and (test.smdrow((select b from smdb), 'sd_tcb')->>'points')::int = 40, 'the other department''s Telecaller: 4 calls, 40 points', test.smdrow((select b from smdb), 'sd_tcb'));
select test.check(test.smdrow((select b from smdb), 'sd_tcb')->'targetPercent' = 'null'::jsonb, 'a Telecaller with no call target: no percentage', test.smdrow((select b from smdb), 'sd_tcb'));
select test.check((test.smdrow((select b from smdb), 'sd_tc2')->>'points')::int = 5, 'today only: the award of 40 days ago is not counted', test.smdrow((select b from smdb), 'sd_tc2'));
select test.check((select (i->>'rank')::int from jsonb_array_elements((select b from smdb)->'items') i where i->>'name' = 'SMD tcb') = 1, 'ranked by points: the 40-point Telecaller is first', (select b from smdb)->'items'->0);
select test.check((select (i->>'rank')::int from jsonb_array_elements((select b from smdb)->'items') i where i->>'name' = 'SMD tc2') = 5 and (select (i->>'rank')::int from jsonb_array_elements((select b from smdb)->'items') i where i->>'name' = 'SMD ex') = 2,
  'the Sales Executive (30) is second and the lowest (5) fifth: the same points would share a rank', (select b from smdb)->'items');
select test.check(not exists (select 1 from jsonb_array_elements((select b from smdb)->'items') i, jsonb_object_keys(i) k where k in ('email', 'phone', 'salary', 'address', 'mobile')),
  'a row carries no private detail (no e-mail, phone, salary, address)', (select b from smdb)->'items'->0);
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 4. periods -----------------------------------------------------------------------------------------------------------------------------------
\echo '   4. periods and custom ranges'
set role authenticated; select test.login('sa');
select test.check((test.smdrow(public.sales_motivation_leaderboard('CUSTOM', current_date - 60, current_date, null, null, 1, 50), 'sd_tc2')->>'points')::int = 10, 'a custom range of 60 days includes the old award', 0);
select test.check((test.smdrow(public.sales_motivation_leaderboard('CUSTOM', current_date - 60, current_date, null, null, 1, 50), 'sd_tc')->>'calls')::int = 7, 'and the old outgoing call (6 + 1)', 0);
select test.check((test.smdrow(public.sales_motivation_leaderboard('CUSTOM', current_date - 60, current_date, null, null, 1, 50), 'sd_ba')->>'demos')::int = 3, 'and the old demo (2 + 1)', 0);
select test.check((test.smdrow(public.sales_motivation_leaderboard('CUSTOM', current_date - 60, current_date, null, null, 1, 50), 'sd_ba')->>'points')::int = 15, 'and its points (3 demos)', 0);
select test.check((test.smdrow(public.sales_motivation_leaderboard('WEEK'), 'sd_tc')->>'points')::int = 25, 'this week: today''s points are in it', 0);
select test.check((test.smdrow(public.sales_motivation_leaderboard('MONTH'), 'sd_tc')->>'points')::int = 25, 'this month too', 0);
select test.check(public.sales_motivation_leaderboard('week')->>'period' = 'WEEK' and (public.sales_motivation_leaderboard('WEEK')->>'from')::date = date_trunc('week', current_date::timestamp)::date,
  'the week starts on Monday (the period is not case sensitive)', public.sales_motivation_leaderboard('WEEK')->>'from');
select test.check((public.sales_motivation_leaderboard('MONTH')->>'from')::date = date_trunc('month', current_date::timestamp)::date, 'the month starts on the 1st', 0);
select test.check((public.sales_motivation_leaderboard('CUSTOM', current_date - 3, current_date + 30)->>'to')::date = current_date, 'a range into the future ends today', 0);
select test.must_fail($$select public.sales_motivation_leaderboard('CUSTOM', null, null)$$, 'a custom range needs both days', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_leaderboard('CUSTOM', current_date, current_date - 1)$$, 'the last day before the first day is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_leaderboard('CUSTOM', current_date - 200, current_date)$$, 'more than 93 days is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_leaderboard('CUSTOM', current_date + 5, current_date + 9)$$, 'days that have not happened are refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_leaderboard('YEAR')$$, 'an unknown period is refused', 'VALIDATION_ERROR');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 5. filters and paging --------------------------------------------------------------------------------------------------------------------------
\echo '   5. department and role filters, paging'
set role authenticated; select test.login('sa');
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, test.dept('sd-b'), null, 1, 50)) = 'tcb', 'one department: only its employee', test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, test.dept('sd-b'), null, 1, 50)));
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, 'TELECALLER', 1, 50)) = 'tc,tc2,tcb', 'one role: the three Telecallers', test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, 'TELECALLER', 1, 50)));
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, test.dept('sd-a'), 'telecaller', 1, 50)) = 'tc,tc2', 'department and role together (the role is not case sensitive)', 0);
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, 'SALES_EXECUTIVE', 1, 50)) = 'ex', 'the Sales Executive', 0);
select test.check((public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 2)->>'total')::int >= 5 and jsonb_array_length(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 2)->'items') = 2,
  'page size 2: two rows, the total is the whole list', 0);
select test.check(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 2, 2)->'items'->0->>'name' <> public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 2)->'items'->0->>'name', 'page 2 starts with a different row', 0);
select test.must_fail($$select public.sales_motivation_leaderboard('TODAY', null, null, null, 'INFLUENCER')$$, 'a role that is not part of the system is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_leaderboard('TODAY', null, null, null, null, 0, 10)$$, 'page 0 is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 500)$$, 'a page of 500 is refused', 'VALIDATION_ERROR');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 6. each viewer's scope -----------------------------------------------------------------------------------------------------------------------
\echo '   6. the scope of a Department Head and of a Team Lead'
set role authenticated;
select test.login('sd_dha');
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)) = 'ba,ex,tc,tc2', 'the Sales Department Head sees their department only', test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)));
select test.check(public.sales_motivation_leaderboard()->>'scope' = 'DEPARTMENT', 'and the scope says department', 0);
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, test.dept('sd-b'), null, 1, 50)) = '', 'asking for the other department gives nothing, not an error', 0);
select test.login('sd_dhb');
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)) = 'tcb', 'the other Department Head sees only theirs', 0);
select test.login('sd_dhs');
select test.check((public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)->>'total')::int = 0, 'a Support-function Department Head sees no Sales employee', public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)->>'total');
select test.login('sd_tl');
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)) = 'ba,ex,tc', 'a Team Lead sees the members of their own team', test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)));
select test.check(public.sales_motivation_leaderboard()->>'scope' = 'TEAM', 'and the scope says team', 0);
select test.login('sd_tl2');
select test.check(test.smdnames(public.sales_motivation_leaderboard('TODAY', null, null, null, null, 1, 50)) = 'tc2', 'the other Team Lead sees only theirs', 0);
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 7. the overview ------------------------------------------------------------------------------------------------------------------------------
\echo '   7. the overview: totals, departments, top performers, achievements'
set role authenticated; select test.login('sa');
create temp table smdo as select public.sales_motivation_overview('TODAY', null, null, test.dept('sd-a')) as o;
create temp table smdo2 as select public.sales_motivation_overview('TODAY') as o;
grant select on smdo, smdo2 to authenticated;
select test.check(((select o from smdo)->'totals'->>'employees')::int = 4 and ((select o from smdo)->'totals'->>'points')::int = 70, 'one department: 4 employees, 70 points (25 + 10 + 30 + 5)', (select o from smdo)->'totals');
select test.check(((select o from smdo)->'totals'->>'calls')::int = 6 and ((select o from smdo)->'totals'->>'demos')::int = 2 and ((select o from smdo)->'totals'->>'conversions')::int = 1, 'one department: 6 calls, 2 demos, 1 customer won', (select o from smdo)->'totals');
select test.check((select (d->>'points')::int from jsonb_array_elements((select o from smdo2)->'departments') d where d->>'department' = 'SMD Alpha') = 70, 'department-wise: SMD Alpha has 70 points', (select o from smdo2)->'departments');
select test.check((select (d->>'points')::int from jsonb_array_elements((select o from smdo2)->'departments') d where d->>'department' = 'SMD Beta') = 40, 'and SMD Beta 40', (select o from smdo2)->'departments');
select test.check((select o from smdo2)->'topPerformers'->0->>'name' = 'SMD tcb' and (select o from smdo2)->'topPerformers'->0->>'points' = '40', 'the top performer is the 40-point Telecaller', (select o from smdo2)->'topPerformers');
select test.check(jsonb_array_length((select o from smdo2)->'topPerformers') <= 5, 'at most five top performers', 0);
select test.check(((select o from smdo)->'achievements'->>'today')::int = (select ach_a from smdx) and (select ach_a from smdx) >= 1 and ((select o from smdo)->'achievements'->>'month')::int >= (select ach_a from smdx), 'achievements: the sent achievement notices of today (this department)', (select o from smdo)->'achievements');
select test.check(((select o from smdo)->'notices'->>'sent')::int = (select sent_a from smdx) and ((select o from smdo)->'notices'->>'suppressed')::int = (select supp_a from smdx) and ((select o from smdo)->'notices'->>'unread')::int = (select unread_a from smdx),
  'notices: sent, held back and unread are what the events table holds', (select o from smdo)->'notices');
select test.check(jsonb_array_length(public.sales_motivation_overview('MONTH')->'achievementsByDay') >= 1 and jsonb_array_length(public.sales_motivation_overview('MONTH')->'byRole') >= 3, 'by day and by role are listed', 0);
select test.login('sd_tl');
select test.check((public.sales_motivation_overview('TODAY')->'totals'->>'employees')::int = 3 and (public.sales_motivation_overview('TODAY')->'totals'->>'points')::int = 65, 'a Team Lead''s overview covers their three members (65 points)', public.sales_motivation_overview('TODAY')->'totals');
select test.check(jsonb_array_length(public.sales_motivation_overview('TODAY')->'departments') = 1, 'and one department', 0);
select test.login('sd_dhb');
select test.check((public.sales_motivation_overview('TODAY')->'totals'->>'employees')::int = 1 and (public.sales_motivation_overview('TODAY')->'notices'->>'sent')::int = (select sent_b from smdx), 'the other Department Head sees their own employee and notices only', public.sales_motivation_overview('TODAY')->'notices');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 8. one employee's points history -------------------------------------------------------------------------------------------------------------
\echo '   8. an employee''s points history (in scope only)'
set role authenticated;
select test.login('sd_tl');
select test.check((public.sales_motivation_person_points(test.id('sd_tc'))->>'total')::int = 2 and (public.sales_motivation_person_points(test.id('sd_tc'))->>'sum')::int = 25, 'a Team Lead reads a member''s history: 2 rows, 25 points', public.sales_motivation_person_points(test.id('sd_tc')));
select test.check(public.sales_motivation_person_points(test.id('sd_tc'))->>'name' = 'SMD tc' and public.sales_motivation_person_points(test.id('sd_tc'))->'items'->0->>'ruleName' is not null, 'with the name and the rule names', 0);
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_tc2'))$$, 'another team''s employee is not found', 'NOT_FOUND');
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_tcb'))$$, 'nor another department''s', 'NOT_FOUND');
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_sup'))$$, 'nor a Support employee', 'NOT_FOUND');
select test.must_fail($$select public.sales_motivation_person_points(gen_random_uuid())$$, 'nor an unknown id', 'NOT_FOUND');
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_tl'))$$, 'nor the Team Lead''s own profile (not an eligible employee)', 'NOT_FOUND');
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_tc'), 1, 0)$$, 'a page size of 0 is refused', 'VALIDATION_ERROR');
select test.login('sd_dha');
select test.check((public.sales_motivation_person_points(test.id('sd_tc2'))->>'total')::int = 2, 'a Department Head reads any employee of the department', 0);
select test.must_fail($$select public.sales_motivation_person_points(test.id('sd_tcb'))$$, 'but not the other department''s', 'NOT_FOUND');
select test.login('sa');
select test.check((public.sales_motivation_person_points(test.id('sd_tcb'))->>'sum')::int = 40, 'the Managing Director reads anyone', 0);
select test.check(jsonb_array_length(public.sales_motivation_person_points(test.id('sd_tc2'), 1, 1)->'items') = 1 and (public.sales_motivation_person_points(test.id('sd_tc2'), 1, 1)->>'total')::int = 2, 'paging: one row of two', 0);
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 9. the delivery status -----------------------------------------------------------------------------------------------------------------------
\echo '   9. the delivery status of the notices'
set role authenticated; select test.login('sa');
select test.check(test.smdcount(test.smddeliveries('ALL')) = (select all_events from smdx) and (select all_events from smdx) >= 5, 'the default range (the last 7 days): every event', public.sales_motivation_deliveries(null, null, 'ALL', 1, 50)->>'total');
select test.check(test.smdcount(test.smddeliveries('SENT')) = (select sent_all from smdx) and (public.sales_motivation_deliveries(null, null, 'sent')->>'status') = 'SENT', 'sent (not case sensitive)', 0);
select test.check(test.smdcount(test.smddeliveries('SUPPRESSED')) = (select supp_all from smdx) and (select supp_all from smdx) >= 2, 'held back', 0);
select test.check((select count(distinct i->>'reason') from jsonb_array_elements(test.smddeliveries('SUPPRESSED')->'items') i where i->>'name' like 'SMD %' and i->>'reason' in ('QUIET_HOURS', 'DAILY_CAP')) = 2, 'with the reason', 0);
select test.check(test.smdcount(test.smddeliveries('UNREAD')) = (select unread_all from smdx), 'unread (sent and not yet read)', 0);
select test.check(exists (select 1 from jsonb_array_elements(test.smddeliveries('SENT')->'items') i where i->>'readAt' is not null and i->>'title' = 'Daily target' and i->>'name' like 'SMD %'), 'a read notice carries its read time', 0);
select test.login('sd_dhb');
select test.check((public.sales_motivation_deliveries()->>'total')::int = (select all_b from smdx) and (select all_b from smdx) >= 1, 'a Department Head sees only the notices of their own employees', public.sales_motivation_deliveries()->>'total');
select test.login('sd_tl');
select test.check((public.sales_motivation_deliveries()->>'total')::int = (select tl_events from smdx), 'a Team Lead sees the notices of their members', public.sales_motivation_deliveries()->>'total');
select test.check(not exists (select 1 from jsonb_array_elements(public.sales_motivation_deliveries()->'items') i, jsonb_object_keys(i) k where k in ('body', 'email', 'phone')), 'the rows carry no message body and no private detail', 0);
select test.must_fail($$select public.sales_motivation_deliveries(null, null, 'EVERYTHING')$$, 'an unknown status is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_deliveries(current_date - 300, current_date)$$, 'a range over 93 days is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_deliveries(current_date, current_date - 1)$$, 'a reversed range is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_motivation_deliveries(null, null, 'ALL', 1, 100)$$, 'a page of 100 is refused', 'VALIDATION_ERROR');
reset role; select set_config('request.jwt.claims', '', false);

-- ---- 10. nothing is written; the settings stay the Managing Director's ------------------------------------------------------------------------------
\echo '   10. nothing is written and the settings stay the Managing Director''s'
select test.check((select count(*) from sales_motivation_points where profile_id in (select id from profiles where email like 'smd.%@example.com')) = 10, 'the ledger is exactly what the test wrote (10 rows)', 0);
set role authenticated; select test.login('sd_dha');
select test.must_fail($$select public.sales_motivation_settings_get()$$, 'a Department Head cannot read the settings', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_settings_set('{"enabled":false}'::jsonb)$$, 'nor change them', 'FORBIDDEN');
select test.must_fail($$select public.sales_motivation_target_set('TELECALLER', 'CONNECTED_CALLS', 5, null)$$, 'nor set a target', 'FORBIDDEN');
select test.login('sd_tl');
select test.must_fail($$select public.sales_motivation_rule_set('QUALIFIED_LEAD', '{"points":999}'::jsonb)$$, 'a Team Lead cannot change a points rule', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);
-- the system may be off: the viewers still read what happened (their screen says the system is off)
update sales_motivation_settings set enabled = false;
set role authenticated; select test.login('sd_tl');
select test.check((public.sales_motivation_leaderboard()->>'total')::int = 3, 'with the system off the leaderboard still lists the people', 0);
reset role; select set_config('request.jwt.claims', '', false);
update sales_motivation_settings set enabled = false;

-- clean up
delete from sales_motivation_points where profile_id in (select id from profiles where email like 'smd.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'smd.%@example.com');
delete from notifications where recipient_id in (select id from profiles where email like 'smd.%@example.com');
delete from ba_demos where title = 'SMD demo';
delete from ba_contacts where assigned_to in (select id from profiles where email like 'smd.%@example.com');
delete from customers where department_id in (select id from departments where slug like 'sd-%');
delete from telecaller_targets where profile_id in (select id from profiles where email like 'smd.%@example.com');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMDTEST';
delete from sales_motivation_targets where effective_to is null;
\echo '=== SALES MOTIVATION ADMIN TESTS PASSED ==='
