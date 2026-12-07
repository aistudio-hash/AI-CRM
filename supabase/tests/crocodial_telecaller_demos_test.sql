-- =============================================================================
-- Crocodial › Demos (CRM) (migration 20270416000100): a Telecaller is credited with the demos of the leads they handed over (the lead's
-- owner when a Telecaller, else the Telecaller recorded on the hand-over); a Business Associate's figures are unchanged (compared with the
-- old body); the team totals count a demo once when its Telecaller and its Business Associate are both listed; who may see it is unchanged.
-- Runs after crocodial_team_test.sql (reuses M Pillar, its Department Head gb_h and its Crocodial rollout). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 141b. Crocodial: a Telecaller''s demos'
reset role;
-- the earlier Crocodial suites re-run their own older migrations (croc_activity of 20270115000300 counts demos inline); put back the
-- definitions a database has today (20270117000200: croc_activity reads private.croc_demo_summary), then this migration, twice
\i supabase/migrations/20270117000200_crocodial_field_alignment.sql
\i supabase/migrations/20270416000100_crocodial_telecaller_demos.sql
\i supabase/migrations/20270416000100_crocodial_telecaller_demos.sql

-- the body before this migration (20270117000200): demos assigned to the person only
create or replace function test.croc_demo_summary_old(p_profile uuid, p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'scheduled', count(*) filter (where d.starts_at >= p_start and d.starts_at < p_end and d.status <> 'CANCELLED'),
    'completed', count(*) filter (where d.starts_at >= p_start and d.starts_at < p_end and d.status = 'COMPLETED'),
    'cancelled', count(*) filter (where d.starts_at >= p_start and d.starts_at < p_end and d.status = 'CANCELLED'),
    'upcoming', count(*) filter (where d.starts_at >= now() and d.status in ('SCHEDULED', 'RESCHEDULED')))
  from public.ba_demos d where d.assigned_to = p_profile
$$;

-- people: two Telecallers, a Business Associate and a Sales member with no special role, in M Pillar Sales
create or replace function test.ctd_user(p_name text, p_full text) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', p_full),
      jsonb_build_object('provisioned_by', test.id('gb_h'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
  end if;
end $$;
select test.ctd_user('ctd_tc', 'CTD Telecaller');
select test.ctd_user('ctd_tc2', 'CTD Telecaller Two');
select test.ctd_user('ctd_ba', 'CTD Associate');
select test.ctd_user('ctd_se', 'CTD Seller');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'ctd%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('ctd_tc'), test.id('ctd_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('ctd_ba');
update profiles set sales_sub_role = null where id = test.id('ctd_se');

-- a clean slate for a rerun
set session_replication_role = replica;
delete from ba_demos where title like 'CTD %';
delete from ba_contacts where lead_id in (select id from customers where name like 'CTD %');
delete from customers where name like 'CTD %';
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CTDTEST';

-- leads and their hand-overs (the triggers are off: only the rows matter here)
insert into customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
select test.id(o), test.team('mpillar', 'Sales'), test.dept('mpillar'), n, ph, 'LEAD'
  from (values ('ctd_tc', 'CTD own lead', '9899000001'),            -- the Telecaller owns it
               ('ctd_ba', 'CTD BA lead via tc', '9899000002'),        -- a Business Associate owns it; the hand-over recorded ctd_tc
               ('ctd_tc2', 'CTD tc2 lead via tc', '9899000003'),      -- another Telecaller owns it; ctd_tc is only on the hand-over: tc2's, not tc's
               ('ctd_ba', 'CTD BA own lead', '9899000004'),           -- a Business Associate's own lead, no Telecaller (the screenshot's case)
               ('ctd_se', 'CTD seller lead via tc', '9899000005')) v(o, n, ph); -- a non-Telecaller owner; the hand-over recorded ctd_tc
insert into ba_contacts (lead_id, department_id, assigned_to, telecaller_id)
select l.id, test.dept('mpillar'), test.id('ctd_ba'), case when t is null then null else test.id(t) end
  from (values ('CTD own lead', null), ('CTD BA lead via tc', 'ctd_tc'), ('CTD tc2 lead via tc', 'ctd_tc'), ('CTD BA own lead', null),
               ('CTD seller lead via tc', 'ctd_tc')) v(n, t)
  join customers l on l.name = v.n;
-- every demo is given by the Business Associate
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by)
select c.id, v.t, v.s, v.s + interval '1 hour', 'ONLINE', test.id('ctd_ba'), v.st, test.id('ctd_ba')
  from (values ('CTD own lead', 'CTD done', now() - interval '2 days', 'COMPLETED'),
               ('CTD own lead', 'CTD moved', now() + interval '1 day', 'RESCHEDULED'),
               ('CTD own lead', 'CTD cancelled', now() - interval '1 day', 'CANCELLED'),
               ('CTD own lead', 'CTD last month', now() - interval '40 days', 'COMPLETED'),
               ('CTD BA lead via tc', 'CTD via hand-over', now() - interval '1 day', 'COMPLETED'),
               ('CTD tc2 lead via tc', 'CTD tc2 next', now() + interval '2 days', 'SCHEDULED'),
               ('CTD BA own lead', 'CTD BA own', now() - interval '3 days', 'COMPLETED'),
               ('CTD seller lead via tc', 'CTD seller next', now() + interval '3 days', 'SCHEDULED')) v(n, t, s, st)
  join customers l on l.name = v.n join ba_contacts c on c.lead_id = l.id;
set session_replication_role = origin;

\echo '   whose demos they are'
create temp table ctd_w as select now() - interval '7 days' as s, now() + interval '7 days' as e;
select test.check((select x = '{"scheduled": 4, "completed": 2, "cancelled": 1, "upcoming": 2}'::jsonb
                     from (select private.croc_demo_summary(test.id('ctd_tc'), s, e) x from ctd_w) q),
  'a Telecaller: the demos of their own leads and of the hand-overs that recorded them (not another Telecaller''s lead), a rescheduled demo once');
select test.check((select test.croc_demo_summary_old(test.id('ctd_tc'), s, e) ->> 'scheduled' = '0' from ctd_w), 'before this migration the same Telecaller read 0');
select test.check((select x = '{"scheduled": 1, "completed": 0, "cancelled": 0, "upcoming": 1}'::jsonb
                     from (select private.croc_demo_summary(test.id('ctd_tc2'), s, e) x from ctd_w) q),
  'the Telecaller who owns a lead gets its demo, not the other Telecaller recorded on the hand-over');
select test.check((select private.croc_demo_summary(test.id('ctd_ba'), s, e) = test.croc_demo_summary_old(test.id('ctd_ba'), s, e)
                          and private.croc_demo_summary(test.id('ctd_ba'), s, e) ->> 'scheduled' = '6' from ctd_w),
  'a Business Associate: exactly as before (the demos they give)');
select test.check((select private.croc_demo_summary(test.id('ctd_se'), s, e) = test.croc_demo_summary_old(test.id('ctd_se'), s, e)
                          and private.croc_demo_summary(test.id('ctd_se'), s, e) ->> 'scheduled' = '0' from ctd_w),
  'a member with no Sales role who owns a lead: nothing new (only Telecallers are credited)');
select test.check((select private.croc_demo_summary(test.id('ctd_tc'), now() - interval '60 days', now() - interval '30 days') ->> 'completed' = '1'),
  'the period still decides (a demo of last month is counted for last month only)');

\echo '   the team totals count a demo once'
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('CTD', 'CROCODIAL_TOKEN_CTDTEST', true, 'Asia/Kolkata');
update crocodial_rollout set allowed = true where department_id = test.dept('mpillar') and division = 'SALES';
insert into crocodial_department_links (connection_id, department_id, division, enabled)
  select id, test.dept('mpillar'), 'SALES', true from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CTDTEST';
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select c.id, v.ext, v.n, test.id(v.n), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '30 days', now() - interval '30 days'
  from crocodial_connections c, (values (90001, 'ctd_tc'), (90002, 'ctd_ba')) v(ext, n) where c.credential_ref = 'CROCODIAL_TOKEN_CTDTEST';
set role authenticated;
select test.login('gb_h');
create temp table ctd_team as
  select croc_team_activity((now() at time zone 'Asia/Kolkata')::date - 6, (now() at time zone 'Asia/Kolkata')::date + 6, test.dept('mpillar')) as x;
reset role;
select test.check((select (select (p -> 'demos' ->> 'scheduled')::int from jsonb_array_elements(x -> 'people') p where p ->> 'name' = 'CTD Telecaller') = 4
                          and (select (p -> 'demos' ->> 'scheduled')::int from jsonb_array_elements(x -> 'people') p where p ->> 'name' = 'CTD Associate') = 6 from ctd_team),
  'each person''s row: the Telecaller 4, the Business Associate 6');
-- the Telecaller's 4 are all among the Business Associate's 6: once each in the totals (6 scheduled, 3 completed), not 10 and 5
select test.check((select (x -> 'totals' ->> 'demosScheduled')::int = 6 and (x -> 'totals' ->> 'demosCompleted')::int = 3 from ctd_team),
  'the team totals count each demo once (6 scheduled, 3 completed; not 10 and 5)');

\echo '   who may see it (unchanged)'
set role authenticated;
select test.login('ctd_tc');
select test.check((select (croc_team_activity() ->> 'connectedEmployees')::int = 0), 'a Telecaller sees nobody else''s activity');
select test.must_fail($$select private.croc_demo_rows(test.id('ctd_ba'))$$, 'the helpers are not callable by a signed-in person', 'permission denied');
select test.must_fail($$select private.croc_demo_summary(test.id('ctd_ba'), now() - interval '7 days', now())$$, 'nor the summary', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select croc_team_activity()$$, 'anonymous callers cannot call it', 'permission denied');
reset role;

-- leave nothing behind for the suites after this one
set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CTDTEST';
delete from ba_demos where title like 'CTD %';
delete from ba_contacts where lead_id in (select id from customers where name like 'CTD %');
delete from customers where name like 'CTD %';
set session_replication_role = origin;
\echo '=== CROCODIAL TELECALLER DEMO TESTS PASSED ==='
