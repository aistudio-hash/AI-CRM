-- =============================================================================
-- Sales performance evaluation stage 2 (migration 20270619000100): figures, targets, score, rating, periods, permissions, totals.
-- Everything happens in one transaction that is rolled back, in the fixed month March 2026 (26 working days, Monday to Saturday), so every expected number below is
-- worked out by hand. The facts are written straight into their tables (session_replication_role = replica: no trigger), because the past cannot be made with the real
-- functions; that the payment credit itself follows the real Accounts steps is what sales_performance_foundation_test.sql proves.
--   sps-a: "SPS One" (Team Lead zs_tl; Telecaller zs_tc; Business Associates zs_ba, zs_ba2; Sales Executive zs_ex), "SPS Two" (Team Lead zs_tl2; zs_ba4), Support (zs_sup); Head zs_dh
--   sps-b: "SPS Three" (Business Associate zs_bab); zs_ceo manages both departments
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 154. Sales performance stage 2: figures, targets, score, permissions'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270619000100_sales_performance_score.sql
begin;
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.spid(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
insert into departments (slug, name) values ('sps-a', 'SPS Alpha'), ('sps-b', 'SPS Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sps-a', 'SPS One', 'SALES'), ('sps-a', 'SPS Two', 'SALES'), ('sps-a', 'SPS Support', 'SUPPORT'), ('sps-b', 'SPS Three', 'SALES')) t(s, n, dv) on t.s = d.slug;
create or replace function test.spsman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sps.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SPS ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.spsman('zs_dh', 'DEPARTMENT_HEAD', 'sps-a', null, 'SALES');
select test.service(); select test.spsman('zs_ceo', 'DEPARTMENT_HEAD', 'sps-b', null, 'SALES');
select test.service(); select test.spsman('zs_tl', 'TEAM_HEAD', 'sps-a', 'SPS One');
select test.service(); select test.spsman('zs_tl2', 'TEAM_HEAD', 'sps-a', 'SPS Two');
select test.service(); select test.spsman(n, 'TEAM_MEMBER', 'sps-a', 'SPS One') from unnest(array['zs_tc', 'zs_ba', 'zs_ba2', 'zs_ex']) n;
select test.service(); select test.spsman('zs_ba4', 'TEAM_MEMBER', 'sps-a', 'SPS Two');
select test.service(); select test.spsman('zs_sup', 'TEAM_MEMBER', 'sps-a', 'SPS Support');
select test.service(); select test.spsman('zs_bab', 'TEAM_MEMBER', 'sps-b', 'SPS Three');
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('zs_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id in (test.id('zs_ba'), test.id('zs_ba2'), test.id('zs_ba4'), test.id('zs_bab'));
update profiles set approved_at = '2025-12-01', created_at = '2025-12-01' where id in (select id from profiles where email like 'sps.%@example.com');
delete from department_access where profile_id = test.id('zs_ceo');
insert into department_access (profile_id, department_id, division) values (test.id('zs_ceo'), test.spid('sps-a'), 'SALES'), (test.id('zs_ceo'), test.spid('sps-b'), 'SALES');
delete from office_holidays where day between '2026-01-01' and '2026-12-31';
update attendance_settings set reminder_days = '{1,2,3,4,5,6}', reminders_paused_on = null;
delete from sales_performance_policies;
insert into sales_performance_policies (effective_from) values ('2000-01-01');
delete from sales_motivation_targets;
delete from sales_motivation_demo_targets;
delete from telecaller_targets where profile_id is null;
insert into sales_motivation_targets (sales_role, metric, department_id, daily_value, weekly_value, monthly_value, effective_from) values
  ('BUSINESS_ASSOCIATE', 'LEADS_CONTACTED', null, 2, null, null, '2026-01-01'),        -- March: 26 x 2 = 52
  ('BUSINESS_ASSOCIATE', 'FOLLOW_UPS', null, null, 6, null, '2026-01-01'),             -- 26 (one a working day), but never more than were due
  ('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', null, null, null, 10, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'LEADS_PITCHED', null, null, null, 4, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'QUOTATIONS', null, null, null, 4, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'CONVERSIONS', null, null, null, 2, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'REVENUE', null, null, null, 100000, '2026-01-01'),
  ('BUSINESS_ASSOCIATE', 'REVENUE', test.spid('sps-b'), null, null, 500000, '2026-01-01'),
  ('SALES_EXECUTIVE', 'REVENUE', null, null, null, 40000, '2026-01-01'),
  ('TELECALLER', 'CONVERSIONS', null, null, null, 5, '2026-01-01');
insert into telecaller_targets (scope_type, team_id, department_id, daily_calls, effective_from) values ('TEAM', test.team('sps-a', 'SPS One'), test.spid('sps-a'), 1, '2026-01-01');  -- 26 calls

create temp table s (k text primary key, id uuid default gen_random_uuid(), c uuid default gen_random_uuid()); grant all on s to authenticated;
insert into s (k) values ('L1'), ('L2'), ('L3'), ('L4'), ('L5'), ('L6'), ('L7'), ('L8'), ('L9');
create or replace function test.sl(p text) returns uuid language sql as $$ select id from s where k = p $$;
create or replace function test.sc(p text) returns uuid language sql as $$ select c from s where k = p $$;
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage, lead_status, created_at, stage_changed_at, deal_amount)
  select s.id, test.id('zs_ba'), test.team('sps-a', 'SPS One'), test.spid('sps-a'), 'SPS ' || k, case k when 'L4' then '+91 98111 00003' else '981110000' || right(k, 1) end,
         case k when 'L8' then 'LOST' when 'L7' then 'CUSTOMER' when 'L5' then 'ONBOARDING' else 'LEAD' end, case k when 'L1' then 'INTERESTED' else 'CONTACTED' end,
         '2026-02-01', case k when 'L8' then timestamptz '2026-03-15 12:00+05:30' else '2026-03-31 12:00+05:30' end, case k when 'L7' then 90000 when 'L5' then 30000 when 'L6' then 20000 end from s;
insert into ba_contacts (id, lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_at)
  select c, id, test.spid('sps-a'), test.team('sps-a', 'SPS One'), case when k in ('L6', 'L7') then test.id('zs_tc') end, test.id('zs_ba'), '2026-02-01' from s;

-- ---- 1. what zs_ba did in March -----------------------------------------------------------------------------------------------------------------------------
insert into ba_contact_events (contact_id, kind, note, actor_id, created_at) values
  (test.sc('L1'), 'CONTACT', 'x', test.id('zs_ba'), '2026-03-02 10:00+05:30'), (test.sc('L1'), 'CONTACT', 'x', test.id('zs_ba'), '2026-03-03 10:00+05:30'),   -- one lead twice
  (test.sc('L3'), 'CONTACT', 'x', test.id('zs_ba'), '2026-03-30 10:00+05:30'), (test.sc('L4'), 'CONTACT', 'x', test.id('zs_ba'), '2026-03-31 23:59:59+05:30'),  -- one phone number, two leads
  (test.sc('L9'), 'CONTACT', 'x', test.id('zs_ba'), '2026-02-28 23:59:59+05:30'), (test.sc('L9'), 'CONTACT', 'x', test.id('zs_ba'), '2026-04-01 00:00+05:30'),  -- just outside
  (test.sc('L9'), 'NOTE', 'x', test.id('zs_ba'), '2026-03-05 10:00+05:30'), (test.sc('L9'), 'CONTACT', 'x', test.id('zs_ba2'), '2026-03-05 10:00+05:30');      -- no contact; somebody else's
insert into lead_conversations (customer_id, note, source, created_by, created_at) values (test.sl('L2'), 'talked', 'MANUAL', test.id('zs_ba'), '2026-03-04 10:00+05:30');
insert into lead_pitch_history (customer_id, created_by, created_at, pitched_at, service_code, package_name, customer_response, next_action, follow_up_at) values
  (test.sl('L5'), test.id('zs_ba'), '2026-03-05 10:00+05:30', '2026-03-05 10:00+05:30', 'AI_CALLING', 'Gold', null, 'call', '2026-03-10 11:00+05:30'),
  (test.sl('L5'), test.id('zs_ba'), '2026-03-10 10:00+05:30', '2026-03-10 10:00+05:30', 'AI_CALLING', 'Gold', 'they like the price', null, null),               -- done on time
  (test.sl('L6'), test.id('zs_ba'), '2026-03-06 10:00+05:30', '2026-03-06 10:00+05:30', 'AI_WEBSITE', null, null, 'call', '2026-03-12 11:00+05:30'),
  (test.sl('L6'), test.id('zs_ba'), '2026-03-14 10:00+05:30', '2026-03-14 10:00+05:30', 'AI_CALLING', null, 'wants a demo first', 'call', '2026-03-20 11:00+05:30'),   -- the first late, the next never
  (test.sl('L8'), test.id('zs_ba'), '2026-03-11 10:00+05:30', '2026-03-11 10:00+05:30', null, null, null, 'call', '2026-03-18 11:00+05:30'),                     -- lost on the 15th: nothing to follow up
  (test.sl('L9'), test.id('zs_ba'), '2026-04-02 10:00+05:30', '2026-03-05 10:00+05:30', 'AI_CALLING', null, 'typed in later', null, null);                      -- dated back by hand: April
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, authorised_person_attended, no_show) values
  (test.sc('L7'), 'd', '2026-03-09 11:00+05:30', '2026-03-09 12:00+05:30', 'ONLINE', test.id('zs_ba'), 'COMPLETED', true, null),
  (test.sc('L6'), 'd', '2026-03-16 11:00+05:30', '2026-03-16 12:00+05:30', 'ONLINE', test.id('zs_ba'), 'COMPLETED', false, null),       -- nobody who decides was there
  (test.sc('L6'), 'd', '2026-03-17 11:00+05:30', '2026-03-17 12:00+05:30', 'ONLINE', test.id('zs_ba'), 'COMPLETED', true, 'CLIENT'),   -- the client did not come
  (test.sc('L1'), 'd', '2026-03-18 11:00+05:30', '2026-03-18 12:00+05:30', 'ONLINE', test.id('zs_ba'), 'CANCELLED', false, null),
  (test.sc('L1'), 'd', '2026-03-19 11:00+05:30', '2026-03-19 12:00+05:30', 'ONLINE', test.id('zs_ba'), 'SCHEDULED', false, null);       -- never closed
insert into ba_quotations (quotation_no, revision, contact_id, status, total, created_by, owner_id, created_at, sent_at, sent_by, outcome_at) values
  ('SPS-1', 1, test.sc('L7'), 'SENT', 10000, test.id('zs_ba'), test.id('zs_ba'), '2026-03-05 10:00+05:30', '2026-03-05 11:00+05:30', test.id('zs_ba'), null),
  ('SPS-1', 2, test.sc('L7'), 'ACCEPTED', 12000, test.id('zs_ba'), test.id('zs_ba'), '2026-03-08 10:00+05:30', '2026-03-08 11:00+05:30', test.id('zs_ba2'), '2026-03-20 11:00+05:30'),
  ('SPS-2', 1, test.sc('L6'), 'DRAFT', 77777, test.id('zs_ba'), test.id('zs_ba'), '2026-03-06 10:00+05:30', null, null, null),
  ('SPS-3', 1, test.sc('L6'), 'SENT', 5000, test.id('zs_ba'), test.id('zs_ba'), '2026-02-20 10:00+05:30', '2026-02-20 11:00+05:30', test.id('zs_ba'), null),
  ('SPS-3', 2, test.sc('L6'), 'SENT', 6000, test.id('zs_ba'), test.id('zs_ba'), '2026-03-07 10:00+05:30', '2026-03-07 11:00+05:30', test.id('zs_ba'), null);
create or replace function test.spay(p_lead text, p_kind text, p_amount numeric, p_at timestamptz, p_closer text, p_tele text default null, p_division text default 'SALES', p_payment uuid default gen_random_uuid())
returns uuid language sql as $$
  insert into public.sales_performance_credits (payment_source, payment_id, kind, customer_id, amount, division, day, occurred_at, closer_id, closer_role, closer_department_id, closer_team_id,
      telecaller_id, telecaller_department_id, telecaller_team_id)
  select 'CUSTOMER_PAYMENT', p_payment, p_kind, test.sl(p_lead), p_amount, p_division, private.sm_day(p_at), p_at, c.id, private.sm_role_of(c.id), c.department_id, c.team_id, t.id, t.department_id, t.team_id
    from public.profiles c left join public.profiles t on t.id = test.id(p_tele) where c.id = test.id(p_closer) returning payment_id $$;
select test.spay('L7', 'VERIFIED', 40000, '2026-03-30 23:50+05:30', 'zs_ba', 'zs_tc');
select test.spay('L7', 'VERIFIED', 10000, '2026-03-31 10:00+05:30', 'zs_ba', 'zs_tc');
select test.spay('L5', 'VERIFIED', 30000, '2026-03-10 10:00+05:30', 'zs_ba', null, 'SALES', '5b5b5b5b-0000-4000-8000-000000000001');
select test.spay('L5', 'REVERSED', -30000, '2026-04-02 10:00+05:30', 'zs_ba', null, 'SALES', '5b5b5b5b-0000-4000-8000-000000000001');
select test.spay('L6', 'VERIFIED', 20000, '2026-03-05 10:00+05:30', 'zs_ba2', 'zs_tc');
select test.spay('L9', 'VERIFIED', 99999, '2026-03-05 10:00+05:30', 'zs_ba', null, 'SUPPORT');
insert into lead_owner_history (customer_id, owner_id, assigned_at) select test.sl(k), test.id('zs_ba'), '2026-03-03 10:00+05:30' from unnest(array['L1', 'L9']) k;
insert into lead_stage_history (customer_id, from_stage, to_stage, changed_at) values (test.sl('L8'), 'CONTACTED', 'LOST', '2026-03-15 12:00+05:30');
insert into payment_requests (customer_id, status, agreed_amount, requested_by, requested_at) values
  (test.sl('L7'), 'CONFIRMED', 90000, test.id('zs_ba'), '2026-03-29 10:00+05:30'), (test.sl('L1'), 'PENDING', 15000, test.id('zs_ba'), '2026-03-29 10:00+05:30'),
  (test.sl('L2'), 'RETURNED', 70000, test.id('zs_ba'), '2026-03-29 10:00+05:30');
set session_replication_role = origin;

create or replace function test.sf(p_who text, p_key text, p_from date default '2026-03-01', p_to date default '2026-03-31') returns numeric language sql as $$
  select (f.figures ->> p_key)::numeric from private.sp_figures(array[test.id(p_who)], p_from, p_to) f $$;
create or replace function test.sfs(p_who text, p_keys text[], p_from date default '2026-03-01', p_to date default '2026-03-31') returns text language sql as $$
  select string_agg(coalesce((f.figures ->> k)::numeric::text, '-'), ' ' order by n) from private.sp_figures(array[test.id(p_who)], p_from, p_to) f, unnest(p_keys) with ordinality u(k, n) $$;

\echo '   1. figures of one person'
select test.check(test.sfs('zs_ba', array['leadsContacted', 'conversations']) = '7 4',
  'leads contacted: each lead once, one phone number once, not the day before or after, not a note, not another person''s, not what was dated back', test.sfs('zs_ba', array['leadsContacted', 'conversations']));
select test.check(test.sfs('zs_ba', array['leadsAssigned', 'leadsPendingContact', 'contactRate']) = '2 1 50.0', 'leads assigned and those still waiting for a first contact', test.sfs('zs_ba', array['leadsAssigned', 'leadsPendingContact', 'contactRate']));
select test.check(test.sfs('zs_ba', array['leadsInterested', 'leadsNotInterested', 'leadsLost']) = '3 1 1', 'interested, not interested and lost', test.sfs('zs_ba', array['leadsInterested', 'leadsNotInterested', 'leadsLost']));
select test.check(test.sfs('zs_ba', array['followUpsDue', 'followUpsDone', 'followUpsOnTime', 'followUpsOverdue', 'followUpRate']) = '3 2 1 1 66.7',
  'follow-ups: three due, one done on time, one late, one never; none for a lead lost before', test.sfs('zs_ba', array['followUpsDue', 'followUpsDone', 'followUpsOnTime', 'followUpsOverdue', 'followUpRate']));
select test.check(test.sfs('zs_ba', array['demosScheduled', 'demosCompleted', 'demosCancelled', 'demosMissed', 'demoConversionRate']) = '4 1 1 2 100.0',
  'demos: only a completed one with somebody who decides counts; cancelled and missed apart', test.sfs('zs_ba', array['demosScheduled', 'demosCompleted', 'demosCancelled', 'demosMissed', 'demoConversionRate']));
select test.check(test.sfs('zs_ba', array['leadsPitched', 'productsPitched', 'packagesProposed']) = '3 3 1', 'pitches: leads, products and packages, each once', test.sfs('zs_ba', array['leadsPitched', 'productsPitched', 'packagesProposed']));
select test.check(test.sfs('zs_ba', array['quotationsCreated', 'quotationsSent', 'quotationsAccepted', 'quotationValue']) = '2 1 1 12000.00',
  'quotations: a draft is not sent, a revision is no second one and brings its value, one first sent in February is not March''s', test.sfs('zs_ba', array['quotationsCreated', 'quotationsSent', 'quotationsAccepted', 'quotationValue']));
select test.check(test.sfs('zs_ba', array['conversions', 'conversionsReversed', 'verifiedRevenue', 'amountReversed']) = '2 0 80000.00 0', 'sales: two payments of one customer are one conversion; Support money is not Sales',
  test.sfs('zs_ba', array['conversions', 'conversionsReversed', 'verifiedRevenue', 'amountReversed']));
select test.check(test.sfs('zs_ba', array['approvedSalesValue', 'verifiedSalesValue', 'awaitingVerification']) = '105000.00 120000.00 1', 'approved, verified and collected are three different amounts; a returned sale is none of them',
  test.sfs('zs_ba', array['approvedSalesValue', 'verifiedSalesValue', 'awaitingVerification']));
select test.check(test.sfs('zs_ba', array['leadsHandled', 'conversionRate']) = '8 25.0', 'the conversion rate is a share of the leads handled', test.sfs('zs_ba', array['leadsHandled', 'conversionRate']));
select test.check(test.sfs('zs_ba', array['conversions', 'conversionsReversed', 'verifiedRevenue', 'amountCollected', 'amountReversed'], '2026-04-01', '2026-04-30') = '-1 1 -30000.00 0 30000.00',
  'the payment of March reversed in April: March keeps it, April loses the sale and the money', test.sfs('zs_ba', array['conversions', 'conversionsReversed', 'verifiedRevenue', 'amountCollected', 'amountReversed'], '2026-04-01', '2026-04-30'));
select test.check(test.sf('zs_ba', 'verifiedRevenue', '2026-03-30', '2026-03-30') = 40000 and test.sf('zs_ba', 'verifiedRevenue', '2026-03-31', '2026-03-31') = 10000, 'ten to midnight is still the 30th in India', 0);
select test.check(test.sfs('zs_tc', array['conversions', 'verifiedRevenue', 'demosCompleted', 'demosScheduled']) = '2 70000.00 1 3', 'the Telecaller has the sales and the demos of the leads they handed over, in full',
  test.sfs('zs_tc', array['conversions', 'verifiedRevenue', 'demosCompleted', 'demosScheduled']));
select test.check(test.sfs('zs_tc', array['callsMade', 'callsConnected', 'talkSeconds']) = '- - -', 'without Crocodial the calls are unknown, not zero', test.sfs('zs_tc', array['callsMade', 'callsConnected', 'talkSeconds']));
select test.check((select count(*) from private.sp_figures(array[test.id('zs_ba'), test.id('zs_ba'), test.id('zs_ba2')], '2026-03-01', '2026-03-31')) = 2, 'a person asked for twice comes back once', 0);
select test.check((select bool_and(v::text ~ '^(0|0\.00|null)$') from private.sp_figures(array[test.id('zs_ba4')], '2026-03-01', '2026-03-31') f, jsonb_each(f.figures) e(k, v)), 'a person who did nothing has zeros and unknowns', 0);

-- a sale reversed and paid again; two closers on one customer
savepoint a;
set session_replication_role = replica;
select test.spay('L2', 'VERIFIED', 1000, '2026-05-04 10:00+05:30', 'zs_ba', null, 'SALES', '5b5b5b5b-0000-4000-8000-000000000002');
select test.spay('L2', 'VERIFIED', 2000, '2026-05-05 10:00+05:30', 'zs_ba2', null, 'SALES', '5b5b5b5b-0000-4000-8000-000000000003');
select test.spay('L2', 'REVERSED', -1000, '2026-05-06 10:00+05:30', 'zs_ba', null, 'SALES', '5b5b5b5b-0000-4000-8000-000000000002');
set session_replication_role = origin;
select test.check(test.sf('zs_ba', 'conversions', '2026-05-01', '2026-05-31') = 1 and test.sf('zs_ba2', 'conversions', '2026-05-01', '2026-05-31') = 0, 'while one payment stands the sale stands, for the one who closed it', 0);
set session_replication_role = replica;
select test.spay('L2', 'REVERSED', -2000, '2026-05-07 10:00+05:30', 'zs_ba2', null, 'SALES', '5b5b5b5b-0000-4000-8000-000000000003');
set session_replication_role = origin;
select test.check(test.sf('zs_ba', 'conversions', '2026-05-01', '2026-05-31') = 0 and test.sf('zs_ba2', 'conversions', '2026-05-01', '2026-05-31') = 0, 'when none stands it is gone, for the one who had it', test.sf('zs_ba2', 'conversions', '2026-05-01', '2026-05-31'));
set session_replication_role = replica;
select test.spay('L2', 'VERIFIED', 3000, '2026-05-08 10:00+05:30', 'zs_ba');
set session_replication_role = origin;
select test.check(test.sfs('zs_ba', array['conversions', 'conversionsReversed'], '2026-05-01', '2026-05-31') = '1 1', 'paid again: one sale', test.sfs('zs_ba', array['conversions', 'conversionsReversed'], '2026-05-01', '2026-05-31'));
rollback to savepoint a;

-- follow-ups move with the lead
savepoint a;
set session_replication_role = replica;
insert into lead_pitch_history (customer_id, created_by, created_at, next_action, follow_up_at) values
  (test.sl('L2'), test.id('zs_ba'), '2026-05-04 10:00+05:30', 'call', '2026-05-12 11:00+05:30'), (test.sl('L2'), test.id('zs_ba'), '2026-05-04 10:00+05:30', 'call', '2026-05-06 11:00+05:30'),
  (test.sl('L3'), test.id('zs_tl'), '2026-05-04 10:00+05:30', 'call', '2026-05-12 11:00+05:30');
delete from ba_contacts where lead_id = test.sl('L4');
update customers set owner_id = test.id('zs_ba2') where id = test.sl('L4');
insert into lead_pitch_history (customer_id, created_by, created_at, next_action, follow_up_at) values (test.sl('L4'), test.id('zs_tl'), '2026-05-04 10:00+05:30', 'call', '2026-05-12 11:00+05:30');
insert into lead_owner_history (customer_id, owner_id, previous_owner_id, assigned_at) values (test.sl('L2'), test.id('zs_ex'), test.id('zs_ba'), '2026-05-08 10:00+05:30');
set session_replication_role = origin;
select test.check(test.sf('zs_ba', 'followUpsDue', '2026-05-01', '2026-05-31') = 2 and test.sf('zs_ex', 'followUpsDue', '2026-05-01', '2026-05-31') = 1,
  'a follow-up belongs to whoever has the lead on that day; one planned by the Team Lead to the person who has the lead', test.sf('zs_ba', 'followUpsDue', '2026-05-01', '2026-05-31'));
select test.check(test.sf('zs_ba2', 'followUpsDue', '2026-05-01', '2026-05-31') = 1, 'also when only the lead itself says who has it', test.sf('zs_ba2', 'followUpsDue', '2026-05-01', '2026-05-31'));
rollback to savepoint a;

\echo '   2. calls from Crocodial'
savepoint a;
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('SPS', 'CROCODIAL_TOKEN_SPSTEST', true, 'Asia/Kolkata');
create temp table sx as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_SPSTEST';
insert into crocodial_rollout (department_id, division, allowed) values (test.spid('sps-a'), 'SALES', true) on conflict do nothing;
insert into crocodial_department_links (connection_id, department_id, division, enabled) select id, test.spid('sps-a'), 'SALES', true from sx;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
  select id, 900001, 'SPS TC', test.id('zs_tc'), test.spid('sps-a'), 'SALES', 'APPROVED', '2026-01-01', '2026-01-01' from sx;
insert into crocodial_sync_state (connection_id, resource, last_ok_at) select id, r, now() from sx, unnest(array['leads', 'call-logs', 'followups', 'remarks']) r on conflict (connection_id, resource) do update set last_ok_at = now();
set session_replication_role = replica;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status) select id, 2, test.sl('L2'), 'LINKED' from sx;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, call_type, call_at, duration_seconds, connected, missing_since)
  select sx.id, v.* from sx, (values
    (1::bigint, 900001::bigint, 1::bigint, '+919811100001', 'outgoing', timestamptz '2026-03-02 10:00+05:30', 90, true, null::timestamptz),
    (2, 900001, 1, '9811100001', 'outgoing', '2026-03-03 10:00+05:30', 20, true, null),       -- the same lead again
    (3, 900001, 2, '1234567890', 'outgoing', '2026-03-03 11:00+05:30', 20, true, null),       -- linked to L2, dialled on another number
    (4, 900001, 3, '9811100077', 'outgoing', '2026-03-03 12:00+05:30', 0, false, null),       -- not answered
    (5, 900001, null, '9811100088', 'outgoing', '2026-03-03 13:00+05:30', 300, true, null),   -- no lead: a call, but nobody contacted
    (6, 900001, 4, '9811100099', 'incoming', '2026-03-03 14:00+05:30', 300, true, null),
    (7, 900001, 5, '9811100066', 'outgoing', '2026-03-03 15:00+05:30', 90, true, now())) v;   -- deleted in Crocodial
insert into lead_conversations (customer_id, note, source, created_by, created_at) values (test.sl('L2'), 'talked', 'MANUAL', test.id('zs_tc'), '2026-03-04 10:00+05:30');
insert into crocodial_ext_followups (connection_id, external_id, created_by_ext, scheduled_at, done, completed_at) select sx.id, v.* from sx, (values
    (1::bigint, 900001::bigint, timestamptz '2026-03-03 10:00+05:30', true, timestamptz '2026-03-03 18:00+05:30'), (2, 900001, '2026-03-03 10:00+05:30', true, '2026-03-05 18:00+05:30'),
    (3, 900001, '2026-03-04 10:00+05:30', false, null)) v;
set session_replication_role = origin;
select test.check(test.sfs('zs_tc', array['callsMade', 'callsConnected', 'talkSeconds', 'leadsContacted', 'conversations']) = '5 4 430 2 2',
  'calls made and answered; leads contacted counts a lead once, in Crocodial and the CRM together', test.sfs('zs_tc', array['callsMade', 'callsConnected', 'talkSeconds', 'leadsContacted', 'conversations']));
select test.check(test.sfs('zs_tc', array['followUpsDue', 'followUpsDone', 'followUpsOnTime', 'followUpsOverdue']) = '3 2 1 1', 'and the follow-ups planned in Crocodial', test.sfs('zs_tc', array['followUpsDue', 'followUpsDone', 'followUpsOnTime', 'followUpsOverdue']));
create or replace function test.scat(p_who text, p_key text, p_kind text default 'MONTH', p_from date default '2026-03-01', p_to date default '2026-03-31') returns jsonb language sql as $$
  select c from private.sp_evaluate(array[test.id(p_who)], p_kind, p_from, p_to) e, jsonb_array_elements(e.categories) c where c ->> 'key' = p_key $$;
-- 5 of 26 calls x 15
select test.check((test.scat('zs_tc', 'LEAD_CONTACT') #>> '{items,0,metric}') = 'CALLS' and round((test.scat('zs_tc', 'LEAD_CONTACT') ->> 'points')::numeric, 2) = 2.88, 'a Telecaller who has only a call target is measured by calls', test.scat('zs_tc', 'LEAD_CONTACT'));
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) values ('TELECALLER', 'LEADS_CONTACTED', 4, '2026-01-01');
select test.check((test.scat('zs_tc', 'LEAD_CONTACT') ->> 'points')::numeric = 7.5, 'with a lead target, by the leads they reached (2 of 4)', test.scat('zs_tc', 'LEAD_CONTACT'));
rollback to savepoint a;
create or replace function test.scat(p_who text, p_key text, p_kind text default 'MONTH', p_from date default '2026-03-01', p_to date default '2026-03-31') returns jsonb language sql as $$
  select c from private.sp_evaluate(array[test.id(p_who)], p_kind, p_from, p_to) e, jsonb_array_elements(e.categories) c where c ->> 'key' = p_key $$;
select test.check(test.scat('zs_tc', 'LEAD_CONTACT') ->> 'reason' = 'SOURCE_UNAVAILABLE' and not (test.scat('zs_tc', 'LEAD_CONTACT') ->> 'applicable')::boolean, 'when their calls cannot be read the category does not apply', test.scat('zs_tc', 'LEAD_CONTACT'));

\echo '   3. targets'
create or replace function test.st(p_who text, p_metric text, p_from date, p_to date, p_prefer text, p_cut date default null) returns numeric language sql as $$
  select t.target from private.sp_targets(array[test.id(p_who)], p_from, p_to, coalesce(p_cut, p_to), p_prefer) t where t.metric = p_metric $$;
select test.check(test.st('zs_ba', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH') = 52 and test.st('zs_ba', 'REVENUE', '2026-03-01', '2026-03-31', 'MONTH') = 100000
  and test.st('zs_ba', 'REVENUE', '2026-02-01', '2026-02-28', 'MONTH') = 100000, 'a month asks for exactly the monthly number, or the daily one on every working day', test.st('zs_ba', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH'));
select test.check(test.st('zs_ba', 'FOLLOW_UPS', '2026-03-02', '2026-03-08', 'WEEK') = 6 and test.st('zs_ba', 'FOLLOW_UPS', '2026-03-03', '2026-03-03', 'DAY') = 1 and test.st('zs_ba', 'LEADS_CONTACTED', '2026-03-08', '2026-03-08', 'DAY') = 0,
  'a week asks for the weekly number, a day for its share, a Sunday for nothing', 0);
select test.check(test.st('zs_bab', 'REVENUE', '2026-03-01', '2026-03-31', 'MONTH') = 500000 and test.st('zs_ex', 'REVENUE', '2026-03-01', '2026-03-31', 'MONTH') = 40000 and test.st('zs_ex', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH') is null,
  'the department''s own number wins, and no role gets another role''s target', 0);
select test.check(not exists (select 1 from unnest(array['zs_ba', 'zs_bab', 'zs_ex', 'zs_tc']) w, unnest(array['LEADS_CONTACTED', 'FOLLOW_UPS', 'DEMOS_COMPLETED', 'CONVERSIONS', 'REVENUE']) m
    where test.st(w, m, '2026-03-03', '2026-03-03', 'DAY') is distinct from
      round(coalesce(private.sp_target(test.id(w), private.sm_role_of(test.id(w)), m, '2026-03-03', 'DAY'), private.sp_target(test.id(w), private.sm_role_of(test.id(w)), m, '2026-03-03', 'WEEK') / 6,
                     private.sp_target(test.id(w), private.sm_role_of(test.id(w)), m, '2026-03-03', 'MONTH') / 26), 2)), 'the same numbers as private.sp_target, which the motivation messages use', 0);
savepoint a;
insert into sales_motivation_demo_targets (scope_type, profile_id, daily_demos, effective_from) values ('EMPLOYEE', test.id('zs_ba'), 1, '2026-01-01');
select test.check(test.st('zs_ba', 'DEMOS_COMPLETED', '2026-03-01', '2026-03-31', 'MONTH') = 26 and test.st('zs_ba2', 'DEMOS_COMPLETED', '2026-03-01', '2026-03-31', 'MONTH') = 10, 'a Business Associate''s own demo target wins over the role''s', test.st('zs_ba', 'DEMOS_COMPLETED', '2026-03-01', '2026-03-31', 'MONTH'));
set session_replication_role = replica;
insert into leave_requests (employee_id, leave_type, start_date, end_date, half_day_shift, reason, status) values
  (test.id('zs_ba'), 'FULL_DAY', '2026-03-07', '2026-03-09', null, 'leave', 'APPROVED'),          -- Saturday, Sunday, Monday: two working days
  (test.id('zs_ba'), 'HALF_DAY', '2026-03-11', '2026-03-11', 'MORNING', 'leave', 'APPROVED'), (test.id('zs_ba'), 'FULL_DAY', '2026-03-12', '2026-03-12', null, 'leave', 'PENDING_TEAM_LEAD');
insert into office_holidays (day, name) values ('2026-03-25', 'SPS holiday');
update profiles set approved_at = '2026-03-16 09:00+05:30' where id = test.id('zs_ba2');
set session_replication_role = origin;
select test.check(test.st('zs_ba', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH') = 45 and test.st('zs_ba', 'REVENUE', '2026-03-01', '2026-03-31', 'MONTH') = 90000,
  'a holiday and approved leave (two days and a half) lower the target; leave that is not approved does not', test.st('zs_ba', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH'));
select test.check(test.st('zs_ba2', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH') = 26, 'who joined on the 16th has the target of the days since', test.st('zs_ba2', 'LEADS_CONTACTED', '2026-03-01', '2026-03-31', 'MONTH'));
rollback to savepoint a;
select test.check(test.st('zs_ba', 'REVENUE', '2026-03-01', '2026-03-31', 'MONTH', '2026-03-14') = 46153.85, 'up to the 14th: twelve of the 26 working days', test.st('zs_ba', 'REVENUE', '2026-03-01', '2026-03-31', 'MONTH', '2026-03-14'));

\echo '   4. the score'
create temp table e as select * from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31');
-- lead contact 7/52 x 15 = 2.0192; follow-ups 2/3 x 10 = 6.6667; demos 1/10 x 15 = 1.5; pitches 3/4 x 5 + quotations 1/4 x 5 = 5; conversions 2/2 x 25; revenue 80,000/100,000 x 25 = 20
select test.check((select string_agg((c ->> 'key') || ' ' || round((c ->> 'points')::numeric, 2), ', ' order by n) from e, jsonb_array_elements(e.categories) with ordinality x(c, n))
  = 'LEAD_CONTACT 2.02, FOLLOW_UPS 6.67, DEMOS 1.50, PITCHES 5.00, CONVERSIONS 25.00, REVENUE 20.00', 'every category: what was reached, never more than the target, times its weight', (select e.categories from e));
select test.check((select (e.activity_points, e.activity_max, e.result_points, e.result_max, e.coverage, e.score, e.rating)::text from e) = '(15.19,50.00,45.00,50.00,100.00,60.19,GOOD)', 'together 60.19 of 100: Good', (select e.score from e));
select test.check((test.scat('zs_ba', 'FOLLOW_UPS') #>> '{items,0,target}')::numeric = 3, 'never more follow-ups are asked for than were due', test.scat('zs_ba', 'FOLLOW_UPS'));
-- the Sales Executive has a revenue target only: 25 points apply
select test.check((select (x.coverage, x.score, x.rating)::text from private.sp_evaluate(array[test.id('zs_ex')], 'MONTH', '2026-03-01', '2026-03-31') x) = '(25.00,0.00,NOT_ENOUGH_DATA)',
  'fewer than 50 applicable points: a number, but no rating', (select (x.coverage, x.score, x.rating)::text from private.sp_evaluate(array[test.id('zs_ex')], 'MONTH', '2026-03-01', '2026-03-31') x));
select test.check(test.scat('zs_ex', 'DEMOS') ->> 'reason' = 'NO_TARGET' and test.scat('zs_ex', 'DEMOS') ->> 'points' is null and test.scat('zs_ex', 'FOLLOW_UPS') ->> 'reason' = 'NOTHING_DUE', 'no target and nothing due: does not apply, neither full points nor zero', test.scat('zs_ex', 'DEMOS'));
savepoint a;
delete from sales_motivation_targets where metric in ('LEADS_CONTACTED', 'QUOTATIONS');
-- 85 points apply: 6.6667 + 1.5 + pitches 3/4 x 10 = 7.5 + 45 = 60.6667 of 85
select test.check((select (x.activity_points, x.activity_max, x.coverage, x.score)::text from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31') x) = '(15.67,35.00,85.00,71.37)',
  'what does not apply is left out and the rest is scaled to 100; one target of two takes the whole weight', (select (x.activity_points, x.activity_max, x.coverage, x.score)::text from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31') x));
delete from sales_motivation_targets;
select test.check((select x.score is null and x.rating = 'NOT_ENOUGH_DATA' from private.sp_evaluate(array[test.id('zs_ba4')], 'MONTH', '2026-03-01', '2026-03-31') x), 'no target at all: no score', 0);
rollback to savepoint a;
select test.check((select (x.result_points, x.score >= 0)::text from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-04-01', '2026-04-30') x) = '(0.00,t)', 'a month with more taken back than sold is zero points, not less', 0);
-- the policy of that time
savepoint a;
update sales_performance_policies set effective_to = '2026-03-31';
insert into sales_performance_policies (w_lead_contact, w_follow_ups, w_demos, w_pitches, w_conversions, w_revenue, r_outstanding, r_excellent, r_good, effective_from) values (0, 0, 0, 0, 50, 50, 99, 95, 92, '2026-04-01');
select test.check((select x.score from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31') x) = 60.19, 'new weights do not change an earlier month', 0);
update sales_performance_policies set effective_to = '2026-02-28' where effective_from = '2000-01-01';
update sales_performance_policies set effective_from = '2026-03-01' where effective_from = '2026-04-01';
select test.check((select (x.score, x.rating, x.activity_max)::text from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31') x) = '(90.00,NEEDS_IMPROVEMENT,0)' and test.scat('zs_ba', 'DEMOS') ->> 'reason' = 'NO_WEIGHT',
  'the weights and limits in force then decide (90 of 100, below the new limits)', (select (x.score, x.rating, x.activity_max)::text from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31') x));
rollback to savepoint a;
select test.check((select string_agg(private.sp_rating(private.sp_policy('2026-03-31'), v, 100), ' ' order by v desc) from unnest(array[90, 89.999, 75, 60, 40, 39.99]) v) = 'OUTSTANDING EXCELLENT EXCELLENT GOOD NEEDS_IMPROVEMENT REQUIRES_ATTENTION',
  'the unrounded score decides at the limits', 0);

\echo '   5. days and weeks'
-- Monday 30 March: 1 lead of 2; month to date (25 of 26 working days): 2 sales of 1.92, 70,000 of 96,153.85
select test.check((test.scat('zs_ba', 'LEAD_CONTACT', 'DAY', '2026-03-30', '2026-03-30') #>> '{items,0,basis}') = 'PERIOD' and (test.scat('zs_ba', 'LEAD_CONTACT', 'DAY', '2026-03-30', '2026-03-30') ->> 'points')::numeric = 7.5,
  'a daily report measures what has a daily target by that day', test.scat('zs_ba', 'LEAD_CONTACT', 'DAY', '2026-03-30', '2026-03-30'));
select test.check((test.scat('zs_ba', 'REVENUE', 'DAY', '2026-03-30', '2026-03-30') #>> '{items,0,basis}') = 'MONTH_TO_DATE' and (test.scat('zs_ba', 'REVENUE', 'DAY', '2026-03-30', '2026-03-30') #>> '{items,0,actual}')::numeric = 70000
  and (test.scat('zs_ba', 'REVENUE', 'DAY', '2026-03-30', '2026-03-30') #>> '{items,0,target}')::numeric = 96153.85 and (test.scat('zs_ba', 'REVENUE', 'DAY', '2026-03-30', '2026-03-30') #>> '{items,0,fullTarget}')::numeric = 100000,
  'and what has a monthly one by the month so far', test.scat('zs_ba', 'REVENUE', 'DAY', '2026-03-30', '2026-03-30'));
select test.check(test.sf('zs_ba', 'verifiedRevenue', '2026-03-30', '2026-03-30') = 40000, 'next to the day''s own figures', 0);
select test.check((select e.coverage = 75 and not (c ->> 'applicable')::boolean and c ->> 'reason' = 'DAY_OFF' from private.sp_evaluate(array[test.id('zs_ba')], 'DAY', '2026-03-29', '2026-03-29') e, jsonb_array_elements(e.categories) c where c ->> 'key' = 'LEAD_CONTACT'),
  'a Sunday asks for no contacts', test.scat('zs_ba', 'LEAD_CONTACT', 'DAY', '2026-03-29', '2026-03-29'));
savepoint a;
set session_replication_role = replica;
insert into leave_requests (employee_id, leave_type, start_date, end_date, reason, status) values (test.id('zs_ba'), 'FULL_DAY', '2026-03-30', '2026-03-30', 'leave', 'APPROVED');
set session_replication_role = origin;
select test.check(test.scat('zs_ba', 'LEAD_CONTACT', 'DAY', '2026-03-30', '2026-03-30') ->> 'reason' = 'DAY_OFF', 'nor does a day of leave', test.scat('zs_ba', 'LEAD_CONTACT', 'DAY', '2026-03-30', '2026-03-30'));
rollback to savepoint a;
select test.check((select sum(test.sf('zs_ba', 'verifiedRevenue', d::date, least(d::date + 6, date '2026-03-31'))) from generate_series('2026-02-23'::date, '2026-03-30', interval '7 days') d) = 80000, 'the weeks add up to the month', 0);
select test.check((select (o_from, o_to, o_prev_from, o_prev_to)::text from private.sp_period('WEEK', '2026-03-08', null, null)) = '(2026-03-02,2026-03-08,2026-02-23,2026-03-01)'
  and (select (o_from, o_to, o_prev_from, o_prev_to)::text from private.sp_period('MONTH', '2026-03-31', null, null)) = '(2026-03-01,2026-03-31,2026-02-01,2026-02-28)'
  and (select (o_from, o_prev_from, o_prev_to)::text from private.sp_period('DAY', '2026-03-30', null, null)) = '(2026-03-30,2026-03-28,2026-03-28)'
  and (select (o_prev_from, o_prev_to)::text from private.sp_period('CUSTOM', null, '2026-03-11', '2026-03-20')) = '(2026-03-01,2026-03-10)', 'Monday to Sunday, whole months, the working day before, and as many days before', 0);

\echo '   6. one person'
create or replace function test.sg(p_who text default null, p_kind text default 'MONTH', p_day date default '2026-03-15') returns jsonb language sql as $$ select public.sales_performance_get(test.id(p_who), p_kind, p_day) $$;
grant execute on all functions in schema test to anon, authenticated; grant select on all tables in schema test to authenticated;
set role authenticated; select test.login('zs_ba');
select test.check((test.sg() ->> 'score')::numeric = 60.19 and test.sg() #>> '{employee,name}' = 'SPS ba' and test.sg() #>> '{activity,of}' = '50.00' and (test.sg() #>> '{period,complete}')::boolean, 'an employee reads their own report', test.sg());
select test.check(test.sg() #>> '{previous,from}' = '2026-02-01' and (public.sales_performance_get(null, 'MONTH', '2026-04-10') #>> '{change,points}')::numeric < 0, 'with the period before and the difference', test.sg() -> 'previous');
select test.must_fail($$select test.sg('zs_ba2')$$, 'but not a colleague''s', 'NOT_FOUND');
select test.must_fail($$select test.sg('zs_tl')$$, 'nor their Team Lead''s', 'NOT_FOUND');
select test.must_fail($$select public.sales_performance_get(gen_random_uuid())$$, 'and cannot find out who exists', 'NOT_FOUND: You cannot see');
select test.must_fail($$select public.sales_performance_get(null, 'YEAR')$$, 'an unknown period', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_performance_get(null, 'CUSTOM', null, '2026-01-01', '2026-06-01')$$, 'more than 93 days', 'at most 93');
select test.must_fail($$select public.sales_performance_get(null, 'CUSTOM', null, '2026-03-05', '2026-03-01')$$, 'the end before the start', 'after the end');
select test.must_fail($$select public.sales_performance_get(null, 'CUSTOM')$$, 'no dates', 'start and an end');
select test.must_fail($$select public.sales_performance_get(null, 'DAY', (now() + interval '3 days')::date)$$, 'a day that has not come', 'not started');
select test.must_fail($$select * from private.sp_evaluate(array[test.id('zs_ba')], 'MONTH', '2026-03-01', '2026-03-31')$$, 'the calculation itself is not open', 'permission denied');
select test.login('zs_sup'); select test.check(test.sg() ->> 'evaluated' = 'false', 'a Support employee is not evaluated', test.sg());
reset role; select set_config('request.jwt.claims', '', false);
set role anon; select test.must_fail($$select public.sales_performance_get()$$, 'a signed-out caller', 'permission denied'); select test.must_fail($$select public.sales_performance_list()$$, 'sees no list either', 'permission denied');
reset role;

\echo '   7. who sees whom, and totals that count a sale once'
create or replace function test.sn(p jsonb) returns text language sql as $$ select coalesce(string_agg(replace(i #>> '{employee,name}', 'SPS ', ''), ' ' order by n), '-') from jsonb_array_elements(p -> 'items') with ordinality x(i, n) where i #>> '{employee,name}' like 'SPS %' $$;
create or replace function test.sm(p_extra text default '') returns jsonb language plpgsql as $$ declare r jsonb; begin
  execute 'select public.sales_performance_list(p_kind => ''MONTH'', p_day => ''2026-03-15'', p_page_size => 100' || p_extra || ')' into r; return r; end $$;
create or replace function test.so(p jsonb) returns text language sql as $$ select concat_ws(' ', p ->> 'conversions', trim_scale((p ->> 'verifiedRevenue')::numeric)) $$;
create or replace function test.sp2(p_extra text) returns jsonb language sql as $$ select test.sm(format(', p_department => %L', test.spid('sps-a')) || p_extra) $$;
create or replace function test.spg(p int) returns jsonb language sql as $$ select public.sales_performance_list('MONTH', '2026-03-15', null, null, test.spid('sps-a'), null, null, 'NAME', p, 2) $$;
grant execute on all functions in schema test to anon, authenticated;
set role authenticated;
select test.login('zs_ba'); select test.check(test.sn(test.sm()) = 'ba' and (test.sm() ->> 'total')::int = 1, 'an employee finds only themselves in the list', test.sn(test.sm()));
select test.login('zs_tl');
select test.check(test.sn(test.sm(', p_sort => ''NAME''')) = 'ba ba2 ex tc', 'a Team Lead their own team', test.sn(test.sm(', p_sort => ''NAME''')));
select test.check(test.so(test.sm() -> 'totals') = '3 100000', 'the team sold three times for 100,000, although closer and Telecaller together have more', test.sm() -> 'totals');
select test.check((test.sg('zs_ba') ->> 'score')::numeric = 60.19, 'and opens a member''s report', 0);
select test.must_fail($$select test.sg('zs_ba4')$$, 'but not of another team', 'NOT_FOUND');
select test.check(test.sn(test.sm(format(', p_team => %L', test.team('sps-a', 'SPS Two')))) = '-' and test.so(test.sm(format(', p_team => %L', test.team('sps-a', 'SPS Two'))) -> 'totals') = '0 0', 'asking for the other team gives nothing', 0);
select test.login('zs_tl2'); select test.check(test.sn(test.sm()) = 'ba4' and test.so(test.sm() -> 'totals') = '0 0', 'the other Team Lead the other team', test.sm() -> 'totals');
select test.login('zs_dh');
select test.check(test.sn(test.sm(', p_sort => ''NAME''')) = 'ba ba2 ba4 ex tc' and test.so(test.sm() -> 'totals') = '3 100000', 'a Department Head the department, each sale once', test.sn(test.sm(', p_sort => ''NAME''')));
select test.check((select string_agg((t ->> 'teamName') || ' ' || test.so(t), ', ' order by t ->> 'teamName') from jsonb_array_elements(test.sm() -> 'teams') t) = 'SPS One 3 100000, SPS Two 0 0', 'and its teams side by side', test.sm() -> 'teams');
select test.must_fail($$select test.sg('zs_bab')$$, 'not another department', 'NOT_FOUND');
select test.check((test.sm(format(', p_department => %L', test.spid('sps-b'))) ->> 'total')::int = 0 and test.so(test.sm(format(', p_department => %L', test.spid('sps-b'))) -> 'totals') = '0 0', 'asking for another department gives nothing', 0);
select test.login('zs_ceo'); select test.check(test.sn(test.sm(', p_sort => ''NAME''')) = 'ba ba2 ba4 bab ex tc', 'a CEO the departments they manage', test.sn(test.sm(', p_sort => ''NAME''')));
select test.login('hr_head'); select test.check(test.sn(test.sm(format(', p_department => %L', test.spid('sps-a')))) <> '-', 'HR everybody, to read', 0);
select test.login('acc_m'); select test.check((test.sm() ->> 'total')::int = 0 and test.so(test.sm() -> 'totals') = '0 0', 'Accounts nobody', test.sm() -> 'totals');
select test.login('zs_sup'); select test.check((test.sm() ->> 'total')::int = 0 and test.so(test.sm() -> 'totals') = '0 0', 'Support nobody', 0);
select test.login('sa');
select test.check(test.sn(test.sm(format(', p_department => %L, p_sort => ''NAME''', test.spid('sps-a')))) = 'ba ba2 ba4 ex tc' and test.sn(test.sm(format(', p_department => %L', test.spid('sps-b')))) = 'bab', 'the Managing Director every department', 0);
select test.check(test.so(test.sm(format(', p_department => %L, p_role => ''TELECALLER''', test.spid('sps-a'))) -> 'totals') = '2 70000' and test.sn(test.sm(format(', p_department => %L, p_role => ''TELECALLER''', test.spid('sps-a')))) = 'tc',
  'one role: its people and their sales', test.sm(format(', p_department => %L, p_role => ''TELECALLER''', test.spid('sps-a'))) -> 'totals');
select test.check(split_part(test.sn(test.sp2(', p_sort => ''REVENUE''')), ' ', 1) = 'ba' and split_part(test.sn(test.sp2(', p_sort => ''SCORE''')), ' ', 1) = 'ba', 'sorted by revenue and by score; without a rating comes last', test.sn(test.sp2(', p_sort => ''SCORE''')));
select test.check((test.sp2('') #>> '{totals,people}')::int = 5 and (select sum(v::int) from jsonb_each_text(test.sp2('') #> '{totals,ratings}') x(k, v)) = 5, 'the totals say how many people and which ratings', test.sp2('') -> 'totals');
select test.check(test.sn(test.spg(1)) = 'ba ba2' and test.sn(test.spg(2)) = 'ba4 ex' and test.sn(test.spg(3)) = 'tc' and test.sn(test.spg(4)) = '-' and (test.spg(3) ->> 'total')::int = 5 and test.so(test.spg(3) -> 'totals') = '3 100000',
  'page by page, with the totals of the whole list', test.spg(2));
select test.must_fail($$select public.sales_performance_list(p_role => 'MANAGER')$$, 'an unknown role', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_performance_list(p_sort => 'x; drop')$$, 'an unknown order', 'VALIDATION_ERROR');
reset role; select set_config('request.jwt.claims', '', false);
savepoint a;
set session_replication_role = replica;
update profiles set sales_sub_role = 'INFLUENCER' where id = test.id('zs_ex');
set session_replication_role = origin;
set role authenticated; select test.login('zs_tl'); select test.check(test.sn(test.sm(', p_sort => ''NAME''')) = 'ba ba2 tc', 'an Influencer is not evaluated, so not in the list', test.sn(test.sm()));
reset role; select set_config('request.jwt.claims', '', false);
rollback to savepoint a;
-- a transfer: the sale stays with the department and the team where it was made
set session_replication_role = replica;
update profiles set department_id = test.spid('sps-b'), team_id = test.team('sps-b', 'SPS Three') where id = test.id('zs_ba2');
set session_replication_role = origin;
set role authenticated; select test.login('zs_dh');
select test.check(test.sn(test.sm(', p_sort => ''NAME''')) = 'ba ba4 ex tc' and test.so(test.sm() -> 'totals') = '3 100000', 'somebody who moved away takes no sale out of the department''s total', test.sm() -> 'totals');
select test.login('zs_ceo');
select test.check(test.so(test.sm(format(', p_department => %L', test.spid('sps-b'))) -> 'totals') = '0 0' and test.so(test.sm() -> 'totals') = '3 100000', 'nor brings one along, and both departments together count it once', test.sm() -> 'totals');
reset role; select set_config('request.jwt.claims', '', false);

\echo '   8. an open period, and grants'
select test.check((select x.target <= x.full_target from private.sp_targets(array[test.id('zs_ba')], date_trunc('month', private.sm_day(now()))::date, (date_trunc('month', private.sm_day(now())) + interval '1 month' - interval '1 day')::date, private.sm_day(now()), 'MONTH') x where x.metric = 'REVENUE'),
  'this month asks up to today, and shows the whole month''s target beside it', 0);
select test.check((select string_agg(f.proname, ', ') from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'private' and f.proname like 'sp\_%'
    and (has_function_privilege('authenticated', f.oid, 'execute') or has_function_privilege('anon', f.oid, 'execute'))) is null, 'the private functions belong to the server', 0);
select test.check((select bool_and(f.provolatile = 's') from pg_proc f where f.proname in ('sales_performance_get', 'sales_performance_list')), 'and reading a report changes nothing', 0);
rollback;
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SALES PERFORMANCE SCORE TESTS PASSED ==='
