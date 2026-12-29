-- =============================================================================
-- Sales performance: Team Leads with a job role (migration 20270706000100). Everything happens in one transaction that is rolled back. March 2026, facts written straight
-- into their tables. The Team Members' numbers are read with the functions as they were (their own migrations) and again with the new ones: they must be equal.
--   tlq-a: "TLQ One" (Team Lead zt_lead, who sells; Business Associate zt_ba; Sales Executive zt_ex), "TLQ Two" (Team Lead zt_lead2, no job role; Telecaller zt_tc),
--          Support (Team Lead zt_sup); Head zt_dh; its own HR zt_dhr     tlq-b: "TLQ Three" (Team Lead zt_leadb); Head zt_dhb
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 159. Sales performance: Team Leads with a job role'
reset role;
select set_config('request.jwt.claims', '', false);
begin;
-- the score as it was before this migration
\i supabase/migrations/20270619000100_sales_performance_score.sql
\i supabase/migrations/20270629000100_sales_performance_reports.sql
\i supabase/migrations/20270630000100_sales_performance_managers.sql
\i supabase/migrations/20270701000100_sales_performance_notices.sql
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.lid(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
insert into departments (slug, name) values ('tlq-a', 'TLQ Alpha'), ('tlq-b', 'TLQ Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('tlq-a', 'TLQ One', 'SALES'), ('tlq-a', 'TLQ Two', 'SALES'), ('tlq-a', 'TLQ Support', 'SUPPORT'), ('tlq-a', 'TLQ HR', 'GENERAL'), ('tlq-b', 'TLQ Three', 'SALES')) t(s, n, dv) on t.s = d.slug;
create or replace function test.tlsman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'tlq.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TLQ ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.tlsman('zt_dh', 'DEPARTMENT_HEAD', 'tlq-a', null, 'SALES');
select test.service(); select test.tlsman('zt_dhb', 'DEPARTMENT_HEAD', 'tlq-b', null, 'SALES');
select test.service(); select test.tlsman('zt_lead', 'TEAM_HEAD', 'tlq-a', 'TLQ One');
select test.service(); select test.tlsman('zt_lead2', 'TEAM_HEAD', 'tlq-a', 'TLQ Two');
select test.service(); select test.tlsman('zt_sup', 'TEAM_HEAD', 'tlq-a', 'TLQ Support');
select test.service(); select test.tlsman('zt_leadb', 'TEAM_HEAD', 'tlq-b', 'TLQ Three');
select test.service(); select test.tlsman(n, 'TEAM_MEMBER', 'tlq-a', 'TLQ One') from unnest(array['zt_ba', 'zt_ex', 'zt_dhr']) n;
select test.service(); select test.tlsman('zt_tc', 'TEAM_MEMBER', 'tlq-a', 'TLQ Two');
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
-- (only these people are scored below: the other suites' people are out of the way until the rollback)
update profiles set status = 'SUSPENDED' where role in ('TEAM_MEMBER', 'TEAM_HEAD') and email not like 'tlq.%@example.com';
update profiles set approved_at = '2025-12-01', created_at = '2025-12-01' where email like 'tlq.%@example.com';
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('zt_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('zt_ba');
update profiles set hr_sub_role = 'HR_DEPARTMENT', team_id = test.team('tlq-a', 'TLQ HR'), manager_id = null where id = test.id('zt_dhr');
delete from sales_performance_policies; insert into sales_performance_policies (effective_from) values ('2000-01-01');
delete from sales_motivation_targets; delete from sales_motivation_demo_targets; delete from telecaller_targets;
delete from sales_performance_reports; delete from sales_performance_runs;
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) select r, m, v, '2026-01-01' from unnest(array['SALES_EXECUTIVE', 'BUSINESS_ASSOCIATE']) r,
  (values ('CONVERSIONS', 2), ('REVENUE', 100000), ('FOLLOW_UPS', 1), ('DEMOS_COMPLETED', 1)) t(m, v);
create temp table s (k text primary key, who text, id uuid default gen_random_uuid(), p uuid default gen_random_uuid());
insert into s (k, who) values ('1', 'zt_lead'), ('2', 'zt_ba'), ('3', 'zt_ba'), ('4', 'zt_lead');
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage, lead_status, created_at, stage_changed_at)
  select s.id, test.id(s.who), test.team('tlq-a', 'TLQ One'), test.lid('tlq-a'), 'TLQ ' || k, '981440000' || k, case when k < '3' then 'CUSTOMER' else 'LEAD' end, 'CONTACTED', '2026-02-01', '2026-03-10 12:00+05:30' from s;
insert into ba_contacts (id, lead_id, department_id, team_id, assigned_to, assigned_at)
  select id, id, test.lid('tlq-a'), test.team('tlq-a', 'TLQ One'), test.id(who), '2026-02-01' from s where k in ('3', '4');
-- one sale each: the Team Lead 50,000 of their own, the Business Associate 100,000
insert into customer_payments (id, customer_id, payment_type, amount, status, source, recorded_by, recorded_at, verified_at)
  select p, id, 'PART', case k when '1' then 50000 else 100000 end, 'VERIFIED', 'SALES', test.id(who), '2026-03-10 12:00+05:30', '2026-03-10 12:00+05:30' from s where k < '3';
insert into sales_performance_credits (payment_source, payment_id, kind, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_department_id, closer_team_id)
  select 'CUSTOMER_PAYMENT', p, 'VERIFIED', id, case k when '1' then 50000 else 100000 end, 'SALES', private.revenue_department(test.lid('tlq-a'), 'SALES'), '2026-03-10', '2026-03-10 12:00+05:30',
         test.id(who), test.lid('tlq-a'), test.team('tlq-a', 'TLQ One') from s where k < '3';
-- the Team Lead plans a follow-up on the Business Associate's lead (3: the Business Associate's to do, never done) and on their own (4: done)
insert into lead_pitch_history (customer_id, created_by, created_at, pitched_at, service_code, customer_response, next_action, follow_up_at)
  select id, test.id('zt_lead'), '2026-03-16 10:00+05:30', '2026-03-16 10:00+05:30', 'AI_CALLING', null, 'call', '2026-03-20 11:00+05:30' from s where k in ('3', '4');
insert into lead_pitch_history (customer_id, created_by, created_at, pitched_at, service_code, customer_response)
  select id, test.id('zt_lead'), '2026-03-20 10:30+05:30', '2026-03-20 10:30+05:30', 'AI_CALLING', 'they want the yearly plan' from s where k = '4';
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, authorised_person_attended)
  select id, 'd', '2026-03-18 12:00+05:30', '2026-03-18 12:30+05:30', 'ONLINE', test.id('zt_lead'), 'COMPLETED', true from s where k = '4';
set session_replication_role = origin;

create or replace function test.tl(p_extra text default '') returns jsonb language plpgsql as $$ declare r jsonb; begin
  execute 'select public.sales_performance_overview(p_kind => ''MONTH'', p_day => ''2026-03-15'', p_page_size => 100' || p_extra || ')' into r; return r; end $$;
create or replace function test.tlnames(p jsonb) returns text language sql as $$ select coalesce(string_agg(replace(i #>> '{employee,name}', 'TLQ ', ''), ' ' order by i #>> '{employee,name}'), '-') from jsonb_array_elements(p -> 'items') i $$;
create or replace function test.tlitem(p jsonb, p_who text) returns jsonb language sql security definer as $$ select i from jsonb_array_elements(p -> 'items') i where i #>> '{employee,id}' = test.id(p_who)::text $$;
create or replace function test.tljob(p_who text, p_job text) returns void language sql security definer as $$ update public.profiles set job_role = p_job where id = test.id(p_who) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   1. before the migration: as reported by the owner, a Team Lead who is a Sales Executive is not there'
select test.tljob('zt_lead', 'SALES_EXECUTIVE');
create temp table was (k text primary key, j jsonb); grant all on was to authenticated;
set role authenticated; select test.login('zt_dh');
insert into was values ('dh', test.tl());
select test.check(test.tlnames((select j from was where k = 'dh')) = 'ba ex tc' and test.tlnames(test.tl(', p_role => ''SALES_EXECUTIVE''')) = 'ex', 'the Team Lead is missing', test.tlnames((select j from was)));
reset role; select set_config('request.jwt.claims', '', false);

\i supabase/migrations/20270706000100_sales_performance_team_leads.sql
\i supabase/migrations/20270706000100_sales_performance_team_leads.sql

\echo '   2. after it'
set role authenticated; select test.login('zt_dh');
select test.check(test.tlnames(test.tl()) = 'ba ex lead tc', 'the Team Lead with a job role is in the list; the one without is not', test.tlnames(test.tl()));
select test.check(test.tlnames(test.tl(', p_role => ''SALES_EXECUTIVE''')) = 'ex lead' and test.tlnames(test.tl(', p_role => ''BUSINESS_ASSOCIATE''')) = 'ba', 'and under the role Sales Executive', test.tlnames(test.tl(', p_role => ''SALES_EXECUTIVE''')));
select test.check(test.tlitem(test.tl(), 'zt_lead') #>> '{employee,salesRole}' = 'SALES_EXECUTIVE' and (test.tlitem(test.tl(), 'zt_lead') ->> 'score')::numeric between 66.6 and 66.7 and test.tlitem(test.tl(), 'zt_lead') ->> 'rating' = 'GOOD',
  'scored with the targets of a Sales Executive: 50 of 75 points', test.tlitem(test.tl(), 'zt_lead') - 'figures');
select test.check((test.tlitem(test.tl(), 'zt_lead') #>> '{figures,conversions}')::int = 1 and (test.tlitem(test.tl(), 'zt_lead') #>> '{figures,verifiedRevenue}')::numeric = 50000
  and (test.tlitem(test.tl(), 'zt_lead') #>> '{figures,demosCompleted}')::int = 1, 'on their own work only: the sale of the Business Associate is not theirs', test.tlitem(test.tl(), 'zt_lead') -> 'figures');
select test.check((test.tlitem(test.tl(), 'zt_lead') #>> '{figures,followUpsDue}')::int = 1 and (test.tlitem(test.tl(), 'zt_ba') #>> '{figures,followUpsDue}')::int = 1 and (test.tlitem(test.tl(), 'zt_ba') #>> '{figures,followUpsDone}')::int = 0,
  'a follow-up they plan for a member stays the member''s', test.tlitem(test.tl(), 'zt_ba') -> 'figures');
select test.check((select bool_and(test.tlitem(test.tl(), w) = test.tlitem((select j from was where k = 'dh'), w) and test.tlitem(test.tl(), w) is not null) from unnest(array['zt_ba', 'zt_ex', 'zt_tc']) w), 'every figure of the Team Members is as it was', 0);
select test.check((select (j #>> '{totals,verifiedRevenue}')::numeric from was where k = 'dh') = 150000 and (test.tl() #>> '{totals,verifiedRevenue}')::numeric = 150000 and (test.tl() #>> '{totals,conversions}')::int = 2,
  'the department''s sales are the same: the Team Lead''s sale was in them already, and counts once', test.tl() -> 'totals');

\echo '   3. who sees it'
select test.login('zt_lead');
select test.check(test.tlnames(test.tl()) = 'ba ex lead' and (test.tl() #>> '{totals,verifiedRevenue}')::numeric = 150000 and (test.tl() #>> '{totals,conversions}')::int = 2, 'the Team Lead: their team and themselves, their own sale once', test.tl() -> 'totals');
select test.check(public.sales_performance_get(p_kind => 'MONTH', p_day => '2026-03-15') ->> 'evaluated' = 'true' and public.sales_performance_get(p_kind => 'MONTH', p_day => '2026-03-15') ->> 'rating' = 'GOOD', 'and their own report', 0);
select test.login('zt_lead2');
select test.check(test.tlnames(test.tl()) = 'tc' and public.sales_performance_get(p_kind => 'MONTH', p_day => '2026-03-15') ->> 'evaluated' = 'false', 'a Team Lead without a job role: as before', test.tlnames(test.tl()));
select test.must_fail(format('select public.sales_performance_get(%L, ''MONTH'', ''2026-03-15'')', test.id('zt_lead')), 'and not the other Team Lead', 'NOT_FOUND');
select test.login('zt_ba');
select test.check(test.tlnames(test.tl()) = 'ba', 'a member still sees only themselves', test.tlnames(test.tl()));
select test.must_fail(format('select public.sales_performance_get(%L, ''MONTH'', ''2026-03-15'')', test.id('zt_lead')), 'not their Team Lead''s score', 'NOT_FOUND');
select test.login('zt_dhb');
select test.check(test.tlnames(test.tl()) = '-', 'the Head of another department: nobody of this one', test.tlnames(test.tl()));
select test.must_fail(format('select public.sales_performance_get(%L, ''MONTH'', ''2026-03-15'')', test.id('zt_lead')), 'and no report', 'NOT_FOUND');
select test.login('zt_dhr'); select test.check(test.tlnames(test.tl()) = 'ba ex lead tc', 'the department''s HR sees them', test.tlnames(test.tl()));
select test.login('sa'); select test.check(test.tlnames(test.tl()) = 'ba ex lead tc', 'the Managing Director too', test.tlnames(test.tl()));
select test.must_fail(format('select private.sp_role_of(%L)', test.id('zt_lead')), 'the new function belongs to the server', 'permission denied');
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.sales_performance_overview()$$, 'a signed-out caller: nothing', 'permission denied');
reset role;

\echo '   4. the other job roles, and who has none'
select test.tljob('zt_lead2', 'TELECALLER'), test.tljob('zt_leadb', 'BUSINESS_ASSOCIATE');
select test.check(private.sp_role_of(test.id('zt_lead2')) = 'TELECALLER' and private.sp_role_of(test.id('zt_leadb')) = 'BUSINESS_ASSOCIATE', 'Telecaller and Business Associate', private.sp_role_of(test.id('zt_lead2')));
set session_replication_role = replica;      -- (the trigger would not let these be saved)
select test.tljob('zt_sup', 'SALES_EXECUTIVE'), test.tljob('zt_dh', 'SALES_EXECUTIVE');
set session_replication_role = origin;
select test.check(private.sp_role_of(test.id('zt_sup')) is null and private.sp_role_of(test.id('zt_dh')) is null, 'never a Support Team Lead or a Department Head', 0);
select test.check((select bool_and(private.sp_role_of(p.id) is not distinct from private.sm_role_of(p.id)) from profiles p where p.role <> 'TEAM_HEAD'), 'everybody else: the role they had', 0);
savepoint left_company;
set session_replication_role = replica; update profiles set status = 'REVOKED' where id = test.id('zt_lead'); set session_replication_role = origin;
select test.check(private.sp_role_of(test.id('zt_lead')) is null, 'not once they have left', 0);
rollback to left_company;
select test.tljob('zt_lead2', null), test.tljob('zt_leadb', null);

\echo '   5. the stored reports'
insert into sales_performance_runs (kind, from_day, to_day) values ('START', '2026-03-31', '2026-03-31');
select test.service();
select test.check((public.sales_performance_reports_run('2026-04-01 07:00+05:30', 200, 300) ->> 'failed')::int = 0, 'the reports of 31 March and of March are stored', 0);
reset role; select set_config('request.jwt.claims', '', false);
select test.check((select string_agg(replace(p.full_name, 'TLQ ', '') || ' ' || r.sales_role, ', ' order by p.full_name) from sales_performance_reports r join profiles p on p.id = r.profile_id where r.kind = 'MONTH')
  = 'ba BUSINESS_ASSOCIATE, ex SALES_EXECUTIVE, lead SALES_EXECUTIVE, tc TELECALLER', 'the Team Lead has one, once', (select count(*) from sales_performance_reports));
set role authenticated; select test.login('zt_dh');
select test.check((test.tl() ->> 'stored')::boolean and test.tlnames(test.tl()) = 'ba ex lead tc' and (test.tlitem(test.tl(), 'zt_lead') ->> 'score')::numeric between 66.6 and 66.7, 'and the stored month shows them', test.tl() ->> 'stored');
select test.login('sa');
select test.check(public.sales_performance_report_correct((test.tlitem(test.tl(), 'zt_lead') #>> '{report,id}')::uuid, null, true) ->> 'changed' = 'false', 'the Managing Director can check it again', 0);
reset role; select set_config('request.jwt.claims', '', false);

\echo '   6. motivation notices and points stay for Team Members'
update sales_motivation_settings set enabled = true, summaries_enabled = true, quiet_start = '22:00', quiet_end = '07:00';
select test.check(private.sm_role_of(test.id('zt_lead')) is null
  and private.sm_emit(test.id('zt_lead'), 'TARGET_REACHED', 'ACHIEVEMENT', 'DEMOS_COMPLETED', '2026-04-01', 'TLQ:1', 't', 'b', 0, null, '2026-04-01 12:00+05:30') is null, 'the Team Lead gets none', 0);
select test.check((public.sales_performance_notices_run('2026-04-01 12:00+05:30') ->> 'failed')::int = 0
  and not exists (select 1 from sales_motivation_events e where e.profile_id = test.id('zt_lead')) and not exists (select 1 from notifications n where n.recipient_id = test.id('zt_lead') and n.type like 'SM\_%'), 'also not about a stored score', 0);

\echo '   7. a change of position'
update profiles set role = 'TEAM_HEAD', manager_id = null, team_id = test.team('tlq-a', 'TLQ Two') where id = test.id('zt_ex');
select test.check(private.sp_role_of(test.id('zt_ex')) = 'SALES_EXECUTIVE', 'a Team Member made Team Lead keeps their job role, and their score', private.sp_role_of(test.id('zt_ex')));
rollback;
-- as the live database will have it
\i supabase/migrations/20270706000100_sales_performance_team_leads.sql
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SALES PERFORMANCE TEAM LEAD TESTS PASSED ==='
