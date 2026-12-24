-- =============================================================================
-- Sales Motivation stage 2 (migration 20270609000100): the engine. Synthetic departments only:
--   se-a: Sales team "Sales One" (tc Telecaller, ba Business Associate, ex Sales Executive), a Support team (sup)
-- Covers: nothing happens while the system is off, valid and invalid demos, reversal and re-award, the demos-in-a-day bonus, qualified leads,
-- conversions (Sales only), call milestones from Crocodial calls, the follow-up check for both sources, monthly revenue notices,
-- replays of the scheduled run, people outside the Sales roles, and who may call the runner.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 143. Sales Motivation stage 2: the engine'
reset role;
select set_config('request.jwt.claims', '', false);
create temp table smstart as select clock_timestamp() as t;   -- the audit log cannot be cleaned: count only what this run wrote
grant select on smstart to authenticated;
\i supabase/migrations/20270608000100_sales_motivation_foundation.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql
\i supabase/migrations/20270609000100_sales_motivation_engine.sql

delete from sales_motivation_points where profile_id in (select id from profiles where email like 'sme.%@example.com');
delete from sales_motivation_events where profile_id in (select id from profiles where email like 'sme.%@example.com');
delete from customers where department_id in (select id from departments where slug like 'se-%');
delete from telecaller_targets where profile_id in (select id from profiles where email like 'sme.%@example.com');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMETEST';
delete from auth.users where email like 'sme.%@example.com';
delete from test.users where name like 'se\_%';
delete from teams where department_id in (select id from departments where slug like 'se-%');
delete from departments where slug like 'se-%';
update sales_motivation_settings set enabled = false;
-- (an open target made today cannot be ended yesterday: its end date would precede its start; test data, so it is simply removed)
delete from sales_motivation_targets where effective_to is null and metric = 'REVENUE';
insert into departments (slug, name) values ('se-a', 'SME Alpha');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('se-a', 'Sales One', 'SALES'), ('se-a', 'Support', 'SUPPORT')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.smman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sme.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SME ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.smman(n, 'TEAM_MEMBER', 'se-a', 'Sales One') from unnest(array['se_tc', 'se_ba', 'se_ex']) n;
select test.service(); select test.smman('se_sup', 'TEAM_MEMBER', 'se-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('se_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('se_ba');

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
create or replace function test.sm_points(p uuid) returns integer language sql as $$ select coalesce(sum(points), 0)::int from public.sales_motivation_points where profile_id = p $$;
create or replace function test.sm_ev(p_key text) returns integer language sql as $$ select count(*)::int from public.sales_motivation_events where dedupe_key = p_key $$;
create or replace function test.sm_audit_errors() returns integer language sql as $$
  select count(*)::int from public.audit_logs where action = 'SM_ERROR' and created_at >= (select t from smstart) $$;
create or replace function test.smlead(p_name text, p_owner text, p_stage text default 'LEAD') returns uuid language sql as $$
  insert into public.customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
  values (test.id(p_owner), test.team('se-a', 'Sales One'), test.dept('se-a'), p_name, '98' || lpad((random() * 99999999)::int::text, 8, '0'), p_stage)
  returning id $$;
create or replace function test.smdemo(p_contact uuid, p_ba text, p_status text, p_attended boolean, p_no_show text default null, p_start timestamptz default now() - interval '2 hours')
returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, authorised_person_attended, no_show)
  values (p_contact, 'SME demo', p_start, p_start + interval '1 hour', 'ONLINE', test.id(p_ba), p_status, test.id(p_ba), p_attended, p_no_show)
  returning id $$;
grant execute on function test.smlead(text, text, text), test.smdemo(uuid, text, text, boolean, text, timestamptz) to service_role;

-- the leads, and the hand-over records (the Telecaller on a Business Associate's contact)
create temp table sml as
  select (array_agg(l.id order by l.n))[1] as l1, (array_agg(l.id order by l.n))[2] as l2, (array_agg(l.id order by l.n))[3] as l3,
         (array_agg(l.id order by l.n))[4] as l4, (array_agg(l.id order by l.n))[5] as l5
    from (select g as n, test.smlead('SME lead ' || g, 'se_ba') as id from generate_series(1, 5) g) l;
grant select on sml to authenticated, service_role;

\echo '   1. while the system is off nothing is written'
select test.check((select not enabled from sales_motivation_settings), 'the system is off', 0);
insert into ba_contacts (lead_id, department_id, assigned_to, telecaller_id)
  select l1, test.dept('se-a'), test.id('se_ba'), test.id('se_tc') from sml;
select test.smdemo(c.id, 'se_ba', 'COMPLETED', true) from ba_contacts c where c.lead_id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 0 and test.sm_points(test.id('se_tc')) = 0, 'no points while switched off (a demo and a hand-over happened)', test.sm_points(test.id('se_ba')));
select test.check((select count(*) from sales_motivation_events where profile_id in (test.id('se_ba'), test.id('se_tc'))) = 0, 'no notice rows while switched off', 0);
select test.service();
select test.check(public.sales_motivation_run()->>'skipped' = 'DISABLED', 'the scheduled run does nothing while off', public.sales_motivation_run());
reset role; select set_config('request.jwt.claims', '', false);
delete from ba_demos where title = 'SME demo';
delete from ba_contacts where lead_id in (select l1 from sml);

update sales_motivation_settings set enabled = true;

\echo '   2. a hand-over to a Business Associate is a qualified lead for the Telecaller'
insert into ba_contacts (lead_id, department_id, assigned_to, telecaller_id)
  select l1, test.dept('se-a'), test.id('se_ba'), test.id('se_tc') from sml;
select test.check(test.sm_points(test.id('se_tc')) = 5, 'the Telecaller earns 5 points for the qualified lead', test.sm_points(test.id('se_tc')));
select test.check((select count(*) from sales_motivation_events e join ba_contacts c on e.dedupe_key = 'QLN:' || c.id where c.lead_id = (select l1 from sml)) = 1, 'and one notice row', 0);
insert into ba_contacts (lead_id, department_id, assigned_to) select l2, test.dept('se-a'), test.id('se_ba') from sml;
select test.check(test.sm_points(test.id('se_tc')) = 5, 'a hand-over with no Telecaller earns nobody anything', test.sm_points(test.id('se_tc')));
insert into ba_contacts (lead_id, department_id, assigned_to, telecaller_id) select l3, test.dept('se-a'), test.id('se_ba'), test.id('se_sup') from sml;
select test.check(test.sm_points(test.id('se_sup')) = 0, 'a Support employee on a hand-over earns nothing (not an eligible role)', test.sm_points(test.id('se_sup')));

\echo '   3. demos: only a completed demo that was attended and was not a no-show earns points'
select test.smdemo(c.id, 'se_ba', 'SCHEDULED', false) from ba_contacts c where c.lead_id = (select l1 from sml);
select test.smdemo(c.id, 'se_ba', 'CANCELLED', false) from ba_contacts c where c.lead_id = (select l1 from sml);
select test.smdemo(c.id, 'se_ba', 'COMPLETED', false) from ba_contacts c where c.lead_id = (select l1 from sml);
select test.smdemo(c.id, 'se_ba', 'COMPLETED', true, 'CLIENT') from ba_contacts c where c.lead_id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 0, 'scheduled, cancelled, unattended and no-show demos earn nothing', test.sm_points(test.id('se_ba')));
create temp table smd as select test.smdemo(c.id, 'se_ba', 'COMPLETED', true) as id from ba_contacts c where c.lead_id = (select l1 from sml);
grant select on smd to authenticated, service_role;
select test.check(test.sm_points(test.id('se_ba')) = 5, 'a valid demo earns 5 points', test.sm_points(test.id('se_ba')));
select test.check((select test.sm_ev('DD:' || id) from smd) = 1, 'with one notice row', 0);
update ba_demos set title = 'SME demo edited' where id = (select id from smd);
update ba_demos set status = 'COMPLETED' where id = (select id from smd);
select test.check(test.sm_points(test.id('se_ba')) = 5, 'saving the demo again awards nothing more', test.sm_points(test.id('se_ba')));
update ba_demos set authorised_person_attended = false where id = (select id from smd);
select test.check(test.sm_points(test.id('se_ba')) = 0, 'the points are taken back when the demo stops being valid', test.sm_points(test.id('se_ba')));
select test.check((select count(*) from sales_motivation_points where profile_id = test.id('se_ba') and points < 0 and reverses_id is not null) = 1, 'as a reversal row, not a deletion', 0);
update ba_demos set authorised_person_attended = true where id = (select id from smd);
select test.check(test.sm_points(test.id('se_ba')) = 5, 'when it becomes valid again the points come back once', test.sm_points(test.id('se_ba')));
update ba_demos set no_show = 'CLIENT' where id = (select id from smd);
select test.check(test.sm_points(test.id('se_ba')) = 0, 'marking it a no-show takes them back', test.sm_points(test.id('se_ba')));
update ba_demos set no_show = null where id = (select id from smd);
select test.check(test.sm_points(test.id('se_ba')) = 5, 'and clearing the no-show gives them back', test.sm_points(test.id('se_ba')));

\echo '   4. five valid demos in a day add the bonus; one fewer takes it back'
select test.smdemo(c.id, 'se_ba', 'COMPLETED', true) from ba_contacts c, generate_series(1, 3) g where c.lead_id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 20, 'four valid demos: 4 x 5 points, no bonus yet', test.sm_points(test.id('se_ba')));
create temp table smd5 as select test.smdemo(c.id, 'se_ba', 'COMPLETED', true) as id from ba_contacts c where c.lead_id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 50, 'the fifth demo earns 5 + the 25 point bonus', test.sm_points(test.id('se_ba')));
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('se_ba') and kind = 'DEMOS_GOAL') = 1, 'one goal notice', 0);
update ba_demos set status = 'CANCELLED' where id = (select id from smd5);
select test.check(test.sm_points(test.id('se_ba')) = 20, 'cancelling the fifth takes back its points and the bonus', test.sm_points(test.id('se_ba')));
-- a demo of a Support employee or of nobody eligible earns nothing
select test.smdemo(c.id, 'se_sup', 'COMPLETED', true) from ba_contacts c where c.lead_id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_sup')) = 0, 'a Support employee earns nothing for a demo', test.sm_points(test.id('se_sup')));

\echo '   5. conversions: a lead Sales acquired that becomes a customer, once, for the owner and the Telecaller'
update customers set lifecycle_stage = 'CUSTOMER', deal_amount = 60000 where id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 50 and test.sm_points(test.id('se_tc')) = 35, 'the owner (Business Associate) and the Telecaller each earn 30', test.sm_points(test.id('se_tc')));
update customers set lifecycle_stage = 'ONBOARDING' where id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 50 and test.sm_points(test.id('se_tc')) = 35, 'moving on to the next stage earns nothing more', test.sm_points(test.id('se_tc')));
-- the acquisition division is fixed when the lead is created, from the team of the person who works it (a Support employee here), and a later change
-- of owner never changes it: a lead Support acquired stays Support's, whoever works it afterwards
create temp table smsup as
  with x as (insert into customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
             values (test.id('se_sup'), test.team('se-a', 'Support'), test.dept('se-a'), 'SME support lead', '9800000099', 'LEAD') returning id)
  select id from x;
update customers set owner_id = test.id('se_ba') where id = (select id from smsup);
select test.check((select acquisition_division from customers where id = (select id from smsup)) = 'SUPPORT', 'the lead is Support-acquired', 0);
update customers set lifecycle_stage = 'CUSTOMER' where id = (select id from smsup);
select test.check(test.sm_points(test.id('se_ba')) = 50, 'a lead Support acquired earns Sales nothing', test.sm_points(test.id('se_ba')));
update customers set owner_id = test.id('se_ex') where id = (select l4 from sml);
update customers set lifecycle_stage = 'CUSTOMER', deal_amount = 40000 where id = (select l4 from sml);
select test.check(test.sm_points(test.id('se_ex')) = 30, 'a Sales Executive earns the conversion points', test.sm_points(test.id('se_ex')));

\echo '   6. monthly revenue notices need a REVENUE target'
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('se_ex') and kind like 'MONTH_REVENUE%') = 0, 'no target, no revenue notice', 0);
select set_config('request.jwt.claims', json_build_object('sub', test.id('sa'), 'role', 'authenticated')::text, false);
set role authenticated;
select public.sales_motivation_target_set('SALES_EXECUTIVE', 'REVENUE', null, 100000);
reset role; select set_config('request.jwt.claims', '', false);
update customers set owner_id = test.id('se_ex') where id = (select l5 from sml);
update customers set lifecycle_stage = 'CUSTOMER', deal_amount = 20000 where id = (select l5 from sml);
select test.check((select count(*) from sales_motivation_events where profile_id = test.id('se_ex') and kind = 'MONTH_REVENUE_50') = 1, '60% of the month target: one halfway notice', 0);

\echo '   7. Telecaller calls: milestones from Crocodial, never from an unmapped or incoming call'
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('SME', 'CROCODIAL_TOKEN_SMETEST', true, 'Asia/Kolkata');
create temp table smc as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMETEST';
grant select on smc to authenticated, service_role;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
  select (select id from smc), 901, 'se_tc', test.id('se_tc'), test.dept('se-a'), 'SALES', 'APPROVED', timestamptz '2026-01-01', timestamptz '2026-01-01';
select test.service();
reset role; select set_config('request.jwt.claims', '', false);
insert into telecaller_targets (scope_type, profile_id, daily_calls, effective_from) values ('EMPLOYEE', test.id('se_tc'), 10, date '2026-01-01');
-- 5 calls today (connected, 2 minutes), plus ones that must not count
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smc), 9100 + g, 901, '+91 98000' || lpad(g::text, 5, '0'), 'outgoing', now() - g * interval '1 second', 120, true from generate_series(1, 5) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smc), 9200 + g, 901, '+91 97000' || lpad(g::text, 5, '0'), 'incoming', now() - g * interval '1 second', 120, true from generate_series(1, 20) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smc), 9300 + g, 777, '+91 96000' || lpad(g::text, 5, '0'), 'outgoing', now() - g * interval '1 second', 120, true from generate_series(1, 20) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected, missing_since)
  select (select id from smc), 9400 + g, 901, '+91 95000' || lpad(g::text, 5, '0'), 'outgoing', now() - g * interval '1 second', 120, true, now() from generate_series(1, 20) g;
select test.service();
select test.check((select outgoing from private.sm_calls(test.id('se_tc'), private.sm_day(now()))) = 5, 'five outgoing calls count (incoming, unmapped and withdrawn calls do not)', (select outgoing from private.sm_calls(test.id('se_tc'), private.sm_day(now()))));
select public.sales_motivation_run();
reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_ev('CP50:' || test.id('se_tc') || ':' || private.sm_day(now())) = 1 and test.sm_ev('CP80:' || test.id('se_tc') || ':' || private.sm_day(now())) = 0, 'half the target: the "great start" notice only', 0);
select test.check(test.sm_points(test.id('se_tc')) = 35, 'no call points yet', test.sm_points(test.id('se_tc')));
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smc), 9500 + g, 901, '+91 94000' || lpad(g::text, 5, '0'), 'outgoing', now() - (g + 10) * interval '1 second', 0, false from generate_series(1, 3) g;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_ev('CP80:' || test.id('se_tc') || ':' || private.sm_day(now())) = 1, 'eight calls (not connected ones count as calls): the 80% notice', 0);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smc), 9600 + g, 901, '+91 93000' || lpad(g::text, 5, '0'), 'outgoing', now() - (g + 20) * interval '1 second', 90, true from generate_series(1, 2) g;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_points(test.id('se_tc')) = 55, 'ten calls: the daily target earns 20 points', test.sm_points(test.id('se_tc')));
select test.check(test.sm_ev('CTD:' || test.id('se_tc') || ':' || private.sm_day(now())) = 1, 'and one target-done notice', 0);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
  select (select id from smc), 9700 + g, 901, '+91 92000' || lpad(g::text, 5, '0'), 'outgoing', now() - (g + 30) * interval '1 second', 70, true from generate_series(1, 5) g;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_points(test.id('se_tc')) = 60, 'five calls beyond the target earn the extra-calls points once', test.sm_points(test.id('se_tc')));
select test.service(); select public.sales_motivation_run(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_points(test.id('se_tc')) = 60, 'running the scheduled job again and again changes nothing', test.sm_points(test.id('se_tc')));
select test.service();
select test.check((select successful from private.sm_calls(test.id('se_tc'), private.sm_day(now()))) = 12, 'successful calls are connected ones of at least the configured length', (select successful from private.sm_calls(test.id('se_tc'), private.sm_day(now()))));
reset role; select set_config('request.jwt.claims', '', false);
-- a Telecaller with no call target gets no progress notice
update telecaller_targets set effective_to = date '2026-01-02' where profile_id = test.id('se_tc');
select test.check((select count(*) from private.sm_calls(test.id('se_tc'), date '2026-01-03')) = 1, 'a day with no calls reads as zero', 0);

\echo '   8. follow-ups: all of the day is done (Telecaller: Crocodial; Business Associate: pitch entries with a real note)'
insert into crocodial_ext_followups (connection_id, external_id, created_by_ext, phone_number, scheduled_at, done)
  select (select id from smc), 8000 + g, 901, '+91 91000' || lpad(g::text, 5, '0'), now(), g <= 2 from generate_series(1, 3) g;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_ev('AFU:' || test.id('se_tc') || ':' || private.sm_day(now())) = 0 and test.sm_points(test.id('se_tc')) = 60, 'two of three done: nothing yet', test.sm_points(test.id('se_tc')));
update crocodial_ext_followups set done = true where external_id = 8003;
select test.service(); select public.sales_motivation_run(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_points(test.id('se_tc')) = 70, 'all done: 10 points, once', test.sm_points(test.id('se_tc')));
-- a Business Associate: two follow-ups planned today on open leads
create temp table smf as select test.smlead('SME follow-up lead ' || g, 'se_ba') as id, g from generate_series(1, 2) g;
grant select on smf to authenticated, service_role;
insert into lead_pitch_history (customer_id, pitched_at, follow_up_at, customer_response, created_at)
  select id, now() - interval '3 days', now(), 'first pitch', now() - interval '3 days' from smf;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_ev('AFU:' || test.id('se_ba') || ':' || private.sm_day(now())) = 0, 'planned and not answered: nothing', 0);
insert into lead_pitch_history (customer_id, customer_response, created_at) select id, 'Called, sending quotation tomorrow', now() from smf where g = 1;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_ev('AFU:' || test.id('se_ba') || ':' || private.sm_day(now())) = 0, 'one of two answered: nothing', 0);
insert into lead_pitch_history (customer_id, customer_response, created_at) select id, 'ok', now() from smf where g = 2;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_ev('AFU:' || test.id('se_ba') || ':' || private.sm_day(now())) = 0, 'an answer of two letters is not a real note', 0);
insert into lead_pitch_history (customer_id, customer_response, created_at) select id, 'Client asked to call after the weekend', now() from smf where g = 2;
select test.service(); select public.sales_motivation_run(); reset role; select set_config('request.jwt.claims', '', false);
select test.check(test.sm_points(test.id('se_ba')) = 60, 'both answered with real notes: 10 points', test.sm_points(test.id('se_ba')));

\echo '   9. people outside the Sales roles, and who may run the engine'
select test.check(test.sm_points(test.id('se_sup')) = 0 and (select count(*) from sales_motivation_events where profile_id = test.id('se_sup')) = 0, 'the Support employee has no points and no notices', 0);
select test.check(test.sm_audit_errors() = 0, 'no engine error was written to the audit log', test.sm_audit_errors());
select set_config('request.jwt.claims', json_build_object('sub', test.id('sa'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select public.sales_motivation_run()$$, 'a signed-in Super Admin cannot call the runner (only the server can)', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_motivation_run()$$, 'nobody signed in cannot', 'permission denied');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', test.id('sa'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select * from private.sm_calls(gen_random_uuid(), current_date)$$, 'the fact functions are not callable by an API caller', 'permission denied');
select test.must_fail($$select public.sales_motivation_run()$$, 'nor the runner, again, as an ordinary signed-in person', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);

\echo '  10. switching the system off stops everything again'
update sales_motivation_settings set enabled = false;
select test.smdemo(c.id, 'se_ba', 'COMPLETED', true) from ba_contacts c where c.lead_id = (select l1 from sml);
select test.check(test.sm_points(test.id('se_ba')) = 60, 'a new valid demo earns nothing once switched off', test.sm_points(test.id('se_ba')));
select test.service();
select test.check(public.sales_motivation_run()->>'skipped' = 'DISABLED', 'the run does nothing', 0);
reset role; select set_config('request.jwt.claims', '', false);

delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SMETEST';
update sales_motivation_settings set enabled = false;
\echo '--- 143 done'
