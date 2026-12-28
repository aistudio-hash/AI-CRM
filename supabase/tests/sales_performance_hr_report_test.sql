-- =============================================================================
-- Sales performance evaluation (migration 20270702000100): the weekly and monthly report is sent to HR by itself.
-- Everything happens in one transaction that is rolled back; the run is called with times of March and April 2026.
--   hrp-a: "HRP One" (Team Lead zh_tl; zh_a, zh_b, zh_c, zh_d), its own HR zh_dhr; hrp-b: "HRP Two" (zh_e); hrp-c: its own HR zh_dhrc, nobody in Sales; HR: zh_hr, the Recruiter zh_rec, zh_left (suspended)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 158. Sales performance: the weekly and monthly report for HR'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270702000100_sales_performance_hr_report.sql
\i supabase/migrations/20270702000100_sales_performance_hr_report.sql
begin;
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.hdep(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
insert into departments (slug, name) values ('hrp-a', 'HRP Alpha'), ('hrp-b', 'HRP Beta'), ('hrp-c', 'HRP Gamma');
insert into teams (department_id, name, division) select test.hdep(t.s), t.n, t.dv::team_division
  from (values ('hrp-a', 'HRP One', 'SALES'), ('hrp-b', 'HRP Two', 'SALES'), ('hrp-a', 'HRP HR', 'GENERAL'), ('hrp-c', 'HRP HR', 'GENERAL'), ('hr', 'HRP People', 'GENERAL')) t(s, n, dv);
create or replace function test.hrpman(p_name text, p_role text, p_dept text, p_team text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'hrp.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'HRP ' || substr(p_name, 4)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team(p_dept, p_team))) $$;
select test.service(); select test.hrpman('zh_tl', 'TEAM_HEAD', 'hrp-a', 'HRP One');
select test.service(); select test.hrpman(n, 'TEAM_MEMBER', 'hrp-a', 'HRP One') from unnest(array['zh_a', 'zh_b', 'zh_c', 'zh_d', 'zh_hr', 'zh_rec', 'zh_left', 'zh_dhr', 'zh_dhrc']) n;
select test.service(); select test.hrpman('zh_e', 'TEAM_MEMBER', 'hrp-b', 'HRP Two');
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
update profiles set department_id = test.hdep('hr'), team_id = test.team('hr', 'HRP People'), manager_id = null where id in (test.id('zh_hr'), test.id('zh_rec'), test.id('zh_left'));
update profiles set hr_sub_role = 'HR_RECRUITER' where id = test.id('zh_rec');
update profiles set status = 'SUSPENDED' where id = test.id('zh_left');
update profiles set hr_sub_role = 'HR_DEPARTMENT', team_id = test.team('hrp-a', 'HRP HR'), manager_id = null where id = test.id('zh_dhr');
update profiles set hr_sub_role = 'HR_DEPARTMENT', department_id = test.hdep('hrp-c'), team_id = test.team('hrp-c', 'HRP HR'), manager_id = null where id = test.id('zh_dhrc');
delete from office_holidays where day between '2026-01-01' and '2026-12-31';
update attendance_settings set reminder_days = '{1,2,3,4,5,6}', reminders_paused_on = null;
delete from sales_performance_reports; delete from sales_performance_runs; delete from sales_performance_hr_sends; delete from notifications where type = 'SALES_PERFORMANCE_REPORT';
delete from notification_deliveries where kind = 'HR_REPORT';
insert into push_subscriptions (profile_id, endpoint, p256dh, auth, label, active) values
  (test.id('zh_hr'), 'https://push.example.com/hrp-1', 'p', 'a', 'Phone', true), (test.id('zh_hr'), 'https://push.example.com/hrp-2', 'p', 'a', 'Old phone', false);
set session_replication_role = origin;
create or replace function test.hrep(p_who text, p_dept text, p_kind text, p_from date, p_score numeric, p_rating text, p_version int default 1) returns void language sql as $$
  insert into sales_performance_reports (profile_id, kind, from_day, to_day, version, reason, sales_role, department_id, figures, categories, policy, activity_points, activity_max, result_points, result_max, coverage, score, rating)
  values (test.id(p_who), p_kind, p_from, case p_kind when 'WEEK' then p_from + 6 else (p_from + interval '1 month')::date - 1 end, p_version, case when p_version > 1 then 'corrected' end, 'BUSINESS_ASSOCIATE', test.hdep(p_dept),
    '{}', '[]', '{}', 0, 50, 0, 50, 100, p_score, p_rating) $$;
select test.hrep('zh_a', 'hrp-a', 'WEEK', '2026-03-02', 91.5, 'OUTSTANDING'), test.hrep('zh_b', 'hrp-a', 'WEEK', '2026-03-02', 62, 'GOOD'), test.hrep('zh_c', 'hrp-a', 'WEEK', '2026-03-02', 35, 'REQUIRES_ATTENTION'),
  test.hrep('zh_d', 'hrp-a', 'WEEK', '2026-03-02', null, 'NOT_ENOUGH_DATA'), test.hrep('zh_e', 'hrp-b', 'WEEK', '2026-03-02', 55, 'NEEDS_IMPROVEMENT');
insert into sales_performance_runs (kind, from_day, to_day) values ('WEEK', '2026-03-02', '2026-03-08');
create or replace function test.hrun(p_at text) returns jsonb language sql as $$ select public.sales_performance_hr_report_run((p_at || '+05:30')::timestamptz) $$;
create or replace function test.hn(p_who text) returns text language sql as $$
  select coalesce(string_agg(n.title || ' | ' || n.body, ' / ' order by n.data ->> 'reportKind' desc), '-') from notifications n where n.recipient_id = test.id(p_who) and n.type = 'SALES_PERFORMANCE_REPORT' $$;

\echo '   1. when'
select test.check(test.hrun('2026-03-09 11:00') ->> 'sent' = '0' and test.hn('zh_hr') = '-', 'nothing before every report of the week is stored', test.hn('zh_hr'));
update sales_performance_runs set finished_at = now(), people = 5;
select test.check(test.hrun('2026-03-09 09:59') ->> 'skipped' = 'NOT_NOW' and test.hrun('2026-03-09 20:00') ->> 'skipped' = 'NOT_NOW', 'not before 10:00 and not in the evening', 0);
insert into office_holidays (day, name) values ('2026-03-09', 'HRP holiday');
select test.check(test.hrun('2026-03-09 11:00') ->> 'skipped' = 'NOT_A_WORKING_DAY' and test.hn('zh_hr') = '-', 'not on a holiday', test.hn('zh_hr'));
update sales_motivation_settings set enabled = false;       -- it is not a motivation notice: that switch does not matter
create temp table first as select test.hrun('2026-03-10 10:00') as r;
select test.check((select (r ->> 'sent')::int >= 2 and r ->> 'failed' = '0' from first), 'on the next working day at 10:00', (select r from first));

\echo '   2. who, and what it says'
select test.check(test.hn('zh_hr') = 'Weekly sales performance report: 2 Mar to 8 Mar 2026 | 5 people, average score 60.9 of 100. Ratings: Outstanding 1, Good 1, Needs improvement 1, Requires attention 1. Highest: HRP a (91.5), HRP b (62). '
  || 'Need attention: HRP c (35), HRP e (55). Not enough data for a rating: 1. Open this notice for the whole report.', 'HR gets the report about everybody', test.hn('zh_hr'));
select test.check(test.hn('zh_dhr') like '% | 4 people, average score 62.8 of 100. Ratings: Outstanding 1, Good 1, Requires attention 1. Highest: HRP a (91.5), HRP b (62). Need attention: HRP c (35). %' and test.hn('zh_dhr') !~ 'HRP e',
  'the HR of a department gets their department only', test.hn('zh_dhr'));
select test.check(test.hn('zh_dhrc') = '-', 'a department without Sales people: no empty report', test.hn('zh_dhrc'));
select test.check(not exists (select 1 from notifications n join profiles p on p.id = n.recipient_id left join departments d on d.id = p.department_id where n.type = 'SALES_PERFORMANCE_REPORT'
  and (p.status <> 'ACTIVE' or p.hr_sub_role = 'HR_RECRUITER' or p.is_operations_head or (d.slug is distinct from 'hr' and p.hr_sub_role is distinct from 'HR_DEPARTMENT'))),
  'nobody else: no Recruiter, nobody who left, no employee, Team Lead or Department Head', (select string_agg(recipient_id::text, ' ') from notifications where type = 'SALES_PERFORMANCE_REPORT'));
select test.check((select entity_type = 'sales_performance_report' and data = '{"reportKind": "WEEK", "reportFrom": "2026-03-02"}' from notifications where type = 'SALES_PERFORMANCE_REPORT' and recipient_id = test.id('zh_hr')), 'the notice knows which week to open', 0);
select test.check((select count(*) = 1 and bool_and(title = 'Weekly sales performance report: 2 Mar to 8 Mar 2026' and body = '5 people, average score 60.9 of 100. Tap to open the report.' and url = '/?open=sales-report&kind=WEEK&from=2026-03-02' and device_label = 'Phone')
  from notification_deliveries where kind = 'HR_REPORT' and profile_id = test.id('zh_hr')), 'a push on the active device, without a name of an employee', (select jsonb_agg(to_jsonb(x)) from notification_deliveries x where kind = 'HR_REPORT'));
-- the people a notice names are exactly the ones the screen shows its reader
create or replace function test.hsees(p_who text) returns text language plpgsql as $$ declare r text; begin
  perform test.login(p_who);
  select string_agg(p.full_name, ' ' order by p.full_name) into r from sales_performance_reports q join profiles p on p.id = q.profile_id where q.kind = 'WEEK' and private.perf_visible(q.profile_id, q.department_id);
  perform set_config('request.jwt.claims', '', false); return r; end $$;
select test.check(test.hsees('zh_hr') = 'HRP a HRP b HRP c HRP d HRP e' and test.hsees('zh_dhr') = 'HRP a HRP b HRP c HRP d' and test.hsees('zh_dhrc') is null and test.hsees('zh_rec') is null, 'the same people as on the screen', test.hsees('zh_dhr'));

\echo '   3. once'
select test.check(test.hrun('2026-03-10 10:05') = '{"sent": 0, "failed": 0}' and test.hrun('2026-03-11 10:00') ->> 'sent' = '0', 'five minutes and a day later: nothing more', test.hn('zh_hr'));
update sales_performance_reports set superseded_at = now() where profile_id = test.id('zh_c'); select test.hrep('zh_c', 'hrp-a', 'WEEK', '2026-03-02', 80, 'EXCELLENT', 2);
select test.check(test.hrun('2026-03-11 11:00') ->> 'sent' = '0', 'a correction sends nothing again', test.hn('zh_hr'));
update profiles set status = 'ACTIVE' where id = test.id('zh_left');
select test.check(test.hrun('2026-03-16 11:00') ->> 'sent' = '0', 'a report older than a week is not sent any more, to nobody', test.hn('zh_left'));
select test.check(test.hrun('2026-03-14 11:00') ->> 'sent' = '1' and test.hn('zh_left') like '%5 people, average score 72.1 of 100.%Excellent 1%', 'somebody who joins HR that week gets it, with the corrected score', test.hn('zh_left'));

\echo '   4. the month; a person whose report could not be made; a failure'
insert into sales_performance_runs (kind, from_day, to_day, finished_at, people, failed) values ('MONTH', '2026-03-01', '2026-03-31', now(), 1, array[test.id('zh_e')]);
select test.hrep('zh_a', 'hrp-a', 'MONTH', '2026-03-01', null, 'NOT_ENOUGH_DATA');
create or replace function test.hbreak() returns trigger language plpgsql as $$ begin if new.recipient_id = test.id('zh_dhr') and new.type = 'SALES_PERFORMANCE_REPORT' then raise exception 'broken on purpose'; end if; return new; end $$;
create trigger hbreak before insert on notifications for each row execute function test.hbreak();
create temp table broken as select test.hrun('2026-04-01 10:00') as r;
select test.check((select r ->> 'failed' = '1' and (r ->> 'sent')::int >= 2 from broken) and test.hn('zh_hr') like
  '% / Monthly sales performance report: March 2026 | 1 person, nobody with a rating yet. Reports that could not be made: 1. Open this notice for the whole report.', 'one failure keeps nobody else''s report away; the month', test.hn('zh_hr'));
select test.check((select count(*) = 1 from audit_logs where action = 'SP_ERROR' and entity_id = test.id('zh_dhr') and metadata ->> 'job' = 'HR_REPORT'), 'it is written to the audit log', 0);
drop trigger hbreak on notifications;
select test.check(test.hrun('2026-04-01 10:05') ->> 'sent' = '0' and test.hrun('2026-04-02 10:00') = '{"sent": 1, "failed": 0}' and test.hn('zh_dhr') like '%March 2026 | 1 person, nobody with a rating yet. Open this notice%', 'and sent the next day, without the other department''s failure', test.hn('zh_dhr'));
select test.check(test.hrun('2026-04-03 10:00') = '{"sent": 0, "failed": 0}', 'once', 0);
select test.check(private.sp_name_list(array['A', 'B', 'C'], 2) = 'A, B and 1 more' and private.sp_name_list(array['A'], 2) = 'A' and private.sp_name_list(null, 2) is null, 'a long list of names is cut', private.sp_name_list(array['A', 'B', 'C'], 2));

\echo '   5. who may call it'
select test.check((select relrowsecurity from pg_class where oid = 'public.sales_performance_hr_sends'::regclass) and not has_table_privilege('authenticated', 'public.sales_performance_hr_sends', 'select'), 'nobody reads the list of what was sent', 0);
select test.login('zh_hr'); set role authenticated;
select test.must_fail($$select public.sales_performance_hr_report_run()$$, 'HR cannot start it', 'permission denied');
select test.must_fail($$select * from private.sp_hr_report_text('WEEK', '2026-03-02', null)$$, 'nor read the text of another scope', 'permission denied');
reset role; select test.login('zh_a'); set role authenticated;
select test.must_fail($$select public.sales_performance_hr_report_run()$$, 'nor an employee', 'permission denied');
reset role; select set_config('request.jwt.claims', '', false);
rollback;
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SALES PERFORMANCE HR REPORT TESTS PASSED ==='
