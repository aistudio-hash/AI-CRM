-- =============================================================================
-- AI Studio leave: the Team Lead, then the Super Admin (Department Head) and HR together (migration 20270508000200).
-- Own people (alp_*): a Team Lead, two members, two HR staff, a Sales member. Removed at the start of the next run.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio leave: the Super Admin and HR decide together'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270508000200_ai_studio_leave_parallel.sql
\i supabase/migrations/20270508000200_ai_studio_leave_parallel.sql
update public.leave_settings set workflow = 'MULTI_LEVEL';
delete from leave_requests where employee_id in (select id from profiles where email like 'alp.%@example.com');
delete from notifications where type in ('LEAVE_AWAITING_DH_HR', 'LEAVE_APPROVED', 'LEAVE_STAGE_APPROVED', 'LEAVE_REJECTED') and recipient_id = test.id('sa');
delete from auth.users where email like 'alp.%@example.com';
delete from test.users where name like 'alp\_%';

create or replace function test.alpmk(p_name text, p_role text, p_dept text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'alp.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'ALP ' || initcap(substr(p_name, 5))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_dept = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
grant execute on all functions in schema test to anon, authenticated;
select test.alpmk('alp_tl', 'TEAM_HEAD', 'ai-studio'), test.alpmk('alp_m', 'TEAM_MEMBER', 'ai-studio'), test.alpmk('alp_m2', 'TEAM_MEMBER', 'ai-studio'),
       test.alpmk('alp_hr1', 'TEAM_MEMBER', 'ai-studio'), test.alpmk('alp_hr2', 'TEAM_MEMBER', 'ai-studio'), test.alpmk('alp_rep', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('alp_tl') where id in (test.id('alp_m'), test.id('alp_m2'));
-- two people of the HR department (provisioning HR staff needs more set-up than this test is about)
update profiles set department_id = test.dept('hr'), team_id = (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)
 where id in (test.id('alp_hr1'), test.id('alp_hr2'));

create temp table alp (k text primary key, v uuid);
grant all on alp to authenticated;
-- The test's leave days run from offset 300 to 304. Leave days do not count Sundays, so a request that lands on a Sunday counts 0 days and the
-- "days = 1" check failed whenever today + 303 was a Sunday. The offsets now start on the first Monday on or after today + 300 (Monday to Friday).
create or replace function pg_temp.leave_day(p_day int) returns date language sql stable as $$
  select current_date + 300 + ((8 - extract(isodow from current_date + 300)::int) % 7) + (p_day - 300)
$$;
create or replace function pg_temp.ask(p_who text, p_key text, p_day int) returns void language plpgsql as $$
begin
  perform test.login(p_who);
  insert into alp select p_key, (submit_leave_request('FULL_DAY', pg_temp.leave_day(p_day), pg_temp.leave_day(p_day), null, 'Family function') ->> 'id')::uuid;
end $$;
create or replace function pg_temp.st(p_key text) returns text language sql as $$ select status from leave_requests where id = (select v from alp where k = p_key) $$;
create or replace function pg_temp.ss(p_key text, p_stage text) returns text language sql as $$
  select private.leave_stage_status(r) ->> p_stage from leave_requests r where r.id = (select v from alp where k = p_key) $$;
create or replace function pg_temp.notes(p_who text) returns bigint language sql as $$
  select count(*) from notifications where recipient_id = test.id(p_who) and type = 'LEAVE_AWAITING_DH_HR' $$;
create or replace function pg_temp.waits(p_key text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(leave_requests_to_review() -> 'awaiting') e where (e ->> 'id')::uuid = (select v from alp where k = p_key)) $$;

\echo '   a Team Member: Team Lead first'
set role authenticated;
select pg_temp.ask('alp_m', 'a', 300);
reset role;
select test.check(pg_temp.st('a') = 'PENDING_TEAM_LEAD'
                  and (select array_to_string(private.leave_chain(r), ' > ') from leave_requests r where r.id = (select v from alp where k = 'a')) = 'TEAM_LEAD > DEPARTMENT_HEAD > HR',
  'the chain is Team Lead > Department Head (the Super Admin) > HR, no Operations Head step');
set role authenticated;
select test.login('sa');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'the Super Admin does not decide before the Team Lead', 'NOT_FOUND');
select test.login('alp_hr1');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'HR does not decide before the Team Lead', 'NOT_FOUND');
select test.check(not pg_temp.waits('a'), 'and it is not in HR''s list yet');
select test.login('alp_m');
select test.must_fail($$select submit_leave_request('FULL_DAY', pg_temp.leave_day(300), pg_temp.leave_day(300), null, 'Again')$$, 'no duplicate request for the same day', 'already have a leave request');

\echo '   the Team Lead approves: the Super Admin and both HR get it at once'
select test.login('alp_tl');
select decide_leave((select v from alp where k = 'a'), 'APPROVE', null);
reset role;
select test.check(pg_temp.st('a') = 'PENDING_DH_HR' and pg_temp.ss('a', 'TEAM_LEAD') = 'APPROVED' and pg_temp.ss('a', 'DEPARTMENT_HEAD') = 'PENDING' and pg_temp.ss('a', 'HR') = 'PENDING',
  'one request, waiting for the Department Head and HR together');
select test.check(pg_temp.notes('sa') = 1 and pg_temp.notes('alp_hr1') = 1 and pg_temp.notes('alp_hr2') = 1 and pg_temp.notes('alp_rep') = 0 and pg_temp.notes('alp_tl') = 0,
  'told once: the Super Admin, HR 1 and HR 2 (nobody else)');
set role authenticated;
select test.login('alp_hr2');
select test.check(pg_temp.waits('a'), 'HR 2 sees it to decide');
select test.login('sa');
select test.check(pg_temp.waits('a'), 'and so does the Super Admin');
select test.login('alp_rep');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'somebody else (Sales) cannot decide it', 'NOT_FOUND');
select test.login('alp_tl');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'the Team Lead has no second go', 'NOT_FOUND');

\echo '   HR first, without waiting for the Super Admin'
select test.login('alp_hr1');
select decide_leave((select v from alp where k = 'a'), 'APPROVE', 'ok');
reset role;
select test.check(pg_temp.st('a') = 'PENDING_DH_HR' and pg_temp.ss('a', 'HR') = 'APPROVED' and pg_temp.ss('a', 'DEPARTMENT_HEAD') = 'PENDING', 'HR approved; the Super Admin''s step is still open, the leave is not final');
select test.check((select count(*) = 0 from paid_leave_ledger where leave_request_id = (select v from alp where k = 'a')), 'nothing is deducted yet');
set role authenticated;
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'HR 1 cannot approve twice', 'already decided');
select test.login('alp_hr2');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'nor can HR 2: one HR approval', 'already decided');
select test.check(not pg_temp.waits('a'), 'it leaves HR''s list');
select test.login('sa');
select test.check(pg_temp.waits('a'), 'but waits for the Super Admin');
select decide_leave((select v from alp where k = 'a'), 'APPROVE', null);
reset role;
select test.check(pg_temp.st('a') = 'APPROVED' and (select hr_decided_by = test.id('alp_hr1') and dh_decided_by = test.id('sa') and tl_decided_by = test.id('alp_tl') from leave_requests where id = (select v from alp where k = 'a')),
  'both approved: final approval, each decision kept apart');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('alp_m') and type = 'LEAVE_APPROVED' and data::text = '{}')
                  or (select count(*) >= 1 from notifications where recipient_id = test.id('alp_m') and type = 'LEAVE_APPROVED'), 'the employee is told it is approved');
set role authenticated;
select test.login('sa');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'a')), 'a final request cannot be decided again', 'already been decided');

\echo '   the Super Admin first, then HR'
select pg_temp.ask('alp_m', 'b', 301);
select test.login('alp_tl');
select decide_leave((select v from alp where k = 'b'), 'APPROVE', null);
select test.login('sa');
select decide_leave((select v from alp where k = 'b'), 'APPROVE', null);
reset role;
select test.check(pg_temp.st('b') = 'PENDING_DH_HR' and pg_temp.ss('b', 'DEPARTMENT_HEAD') = 'APPROVED' and pg_temp.ss('b', 'HR') = 'PENDING', 'the Super Admin approved first: HR is still open');
set role authenticated;
select test.login('alp_hr2');
select decide_leave((select v from alp where k = 'b'), 'APPROVE', null);
reset role;
select test.check(pg_temp.st('b') = 'APPROVED', 'then HR: final');

\echo '   a rejection ends it'
set role authenticated;
select pg_temp.ask('alp_m2', 'c', 302);
select test.login('alp_tl');
select decide_leave((select v from alp where k = 'c'), 'APPROVE', null);
select test.login('alp_hr1');
select test.must_fail(format('select decide_leave(%L, ''REJECT'', null)', (select v from alp where k = 'c')), 'a rejection needs a reason', 'reason');
select decide_leave((select v from alp where k = 'c'), 'REJECT', 'Too many people away that day');
reset role;
select test.check(pg_temp.st('c') = 'REJECTED_BY_HR' and pg_temp.ss('c', 'DEPARTMENT_HEAD') = 'NOT_DECIDED', 'rejected by HR: final, the Super Admin''s step is not decided');
set role authenticated;
select test.login('sa');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'c')), 'the Super Admin cannot approve a rejected request', 'already been decided');

\echo '   a Team Lead: straight to the Super Admin and HR, no self-approval'
select pg_temp.ask('alp_tl', 'd', 303);
reset role;
select test.check(pg_temp.st('d') = 'PENDING_DH_HR'
                  and (select array_to_string(private.leave_chain(r), ' > ') from leave_requests r where r.id = (select v from alp where k = 'd')) = 'DEPARTMENT_HEAD > HR'
                  and pg_temp.ss('d', 'TEAM_LEAD') = 'NOT_REQUIRED',
  'a Team Lead''s leave waits for the Super Admin and HR together (no Team Lead step)');
select test.check(pg_temp.notes('sa') >= 2 and pg_temp.notes('alp_hr1') >= 2 and pg_temp.notes('alp_tl') = 0, 'both told, not the Team Lead');
set role authenticated;
select test.login('alp_tl');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'd')), 'nobody approves their own leave', 'FORBIDDEN');
select test.login('alp_m');
select test.must_fail(format('select decide_leave(%L, ''APPROVE'', null)', (select v from alp where k = 'd')), 'nor a member of their team', 'NOT_FOUND');
select test.login('sa');
select decide_leave((select v from alp where k = 'd'), 'APPROVE', null);
select test.login('alp_hr2');
select decide_leave((select v from alp where k = 'd'), 'APPROVE', null);
reset role;
select test.check(pg_temp.st('d') = 'APPROVED', 'both approved: final');

\echo '   the Super Admin''s Leave Management list'
set role authenticated;
select test.login('sa');
select test.check((select jsonb_array_length(x -> 'items') = 4 from (select ai_studio_leave_list(p_search => 'ALP') x) y), 'all four AI Studio requests (and no Sales request)');
select test.check((select jsonb_array_length(x -> 'items') = 3 from (select ai_studio_leave_list(p_status => 'APPROVED', p_search => 'ALP') x) y), 'filter: approved');
select test.check((select jsonb_array_length(x -> 'items') = 1 from (select ai_studio_leave_list(p_status => 'REJECTED', p_search => 'ALP') x) y), 'filter: rejected');
select test.check((select jsonb_array_length(x -> 'items') = 3 from (select ai_studio_leave_list(p_search => 'ALP M') x) y), 'filter: employee name (the three requests of ALP M and ALP M2)');
select test.check((select jsonb_array_length(x -> 'items') = 1 from (select ai_studio_leave_list(p_from => pg_temp.leave_day(303), p_to => pg_temp.leave_day(303), p_search => 'ALP') x) y), 'filter: date range');
select test.check((select e -> 'stageStatus' ->> 'HR' = 'APPROVED' and e ->> 'leaveType' = 'FULL_DAY' and (e ->> 'days')::numeric = 1 and e ->> 'reason' = 'Family function'
                         from (select (ai_studio_leave_list(p_search => 'ALP Tl') -> 'items' -> 0) e) y), 'the row carries the three step statuses, type, days and reason');
select pg_temp.ask('alp_rep', 'e', 304);
select test.login('sa');
select test.check((select jsonb_array_length(x -> 'items') = 4 from (select ai_studio_leave_list(p_search => 'ALP') x) y), 'a Sales request does not appear');
select test.login('alp_hr1');
select test.must_fail($$select ai_studio_leave_list()$$, 'only the Super Admin opens that page', 'FORBIDDEN');
select test.login('alp_m');
select test.must_fail($$select ai_studio_leave_list()$$, 'a Team Member neither', 'FORBIDDEN');
reset role;
select test.check(private.leave_status_for(r, 'DEPARTMENT_HEAD') = 'PENDING_DEPARTMENT_HEAD' and not private.leave_is_ai_studio(r.department_id),
  'another department keeps its chain (Sales: Department Head step on its own)') from leave_requests r where r.id = (select v from alp where k = 'e');

delete from leave_requests where employee_id in (select id from profiles where email like 'alp.%@example.com');
\echo '=== AI STUDIO LEAVE PARALLEL APPROVAL TESTS PASSED ==='
