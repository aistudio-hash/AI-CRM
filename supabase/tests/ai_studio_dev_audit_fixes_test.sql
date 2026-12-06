-- =============================================================================
-- AI Studio developer management, Phase 1a (migration 20270411000100): the fixes for the Phase 0 audit findings
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §3).
--  - AS-01 / AS-02: the reporter's list has no developer names, and accepts the Testing filter;
--  - AS-03: an internal comment is audited and bumps the version (a status change made on the older screen is then refused);
--  - AS-04: the quick status change refuses an out-of-date version and still works without one;
--  - AS-05: the old bug_submit is not callable by a signed-in user;
--  - AS-13 (D15): the Managing Director decides AI Studio Team Leads' records and those of members without a Team Lead; not in other
--    departments, not their own; a Team Lead still decides their own members.
-- The migration is applied twice here (older tests re-apply their own migrations, which puts older definitions back).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 1a: audit fixes'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270411000100_ai_studio_dev_audit_fixes.sql
\i supabase/migrations/20270411000100_ai_studio_dev_audit_fixes.sql

delete from dev_bugs where title like 'ADF %';
delete from ai_studio_daily_reports where author_id in (select id from test.users where name like 'adf\_%');
delete from ai_studio_tasks where title like 'ADF %';
delete from performance_records where subject_id in (select id from test.users where name like 'adf\_%');
delete from auth.users where email like 'adf.%@example.com';
delete from test.users where name like 'adf\_%';

-- two developers and a reporter (Sales), and AI Studio people: a Team Lead with a member, and a member without a Team Lead
select test.create_auth_user(u, e, jsonb_build_object('full_name', n),
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
  from (values ('adf_d1', 'adf.dev1@example.com', 'ADF Dev One'), ('adf_d2', 'adf.dev2@example.com', 'ADF Dev Two'),
               ('adf_rep', 'adf.reporter@example.com', 'ADF Reporter')) v(u, e, n);
insert into public.dev_team_members (profile_id, is_lead) values (test.id('adf_d1'), false), (test.id('adf_d2'), false)
  on conflict (profile_id) do nothing;
create or replace function test.adfmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'adf.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'ADF ' || substr(p_name, 5)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.adfmk('adf_lead', 'TEAM_HEAD'), test.adfmk('adf_mem', 'TEAM_MEMBER'), test.adfmk('adf_solo', 'TEAM_MEMBER');
update profiles set manager_id = test.id('adf_lead') where id = test.id('adf_mem');
update profiles set manager_id = null where id = test.id('adf_solo');
create or replace function test.adfbug(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.dev_bugs where title = p_title $$;
create or replace function test.adfver(p_title text) returns integer language sql stable security definer set search_path = '' as $$
  select version from public.dev_bugs where title = p_title $$;
create or replace function test.adfperson(p_overview jsonb, p_person uuid) returns jsonb language sql immutable as $$
  select jsonb_path_query_first(p_overview, '$.** ? (@.id == $id)', jsonb_build_object('id', p_person::text)) $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   AS-01 / AS-02: the reporter''s list'
set role authenticated;
select test.login('adf_rep');
select test.check((bug_report(jsonb_build_object('title', 'ADF Export is slow', 'description', 'The customers export takes a minute to start.',
                    'clientRequestId', 'adf-key-0001', 'category', 'PERFORMANCE', 'priority', 'MEDIUM')) ->> 'status') = 'PENDING', 'the reporter reports a bug');
select test.login('adf_d1');
select test.check((bug_dev_add_update(test.adfbug('ADF Export is slow'), 'Measured the export: the query has no index', 'TESTING', 70, null,
                    test.adfver('ADF Export is slow'), 'adf-up-0001') ->> 'status') = 'TESTING', 'a developer works on it: Testing, 70%');
select test.check((select (x -> 'contributors') is not null from jsonb_array_elements(bug_dev_list(p_limit => 100) -> 'items') x where x ->> 'title' = 'ADF Export is slow'),
  'the developers'' list still names the contributors');
select test.login('adf_rep');
select test.check((select not (x ? 'contributors') and not (x ? 'lastUpdateBy') and x ->> 'status' = 'TESTING' and (x ->> 'progress')::int = 70
                     from jsonb_array_elements(bug_my_list()) x where x ->> 'title' = 'ADF Export is slow'),
  'AS-01: the reporter''s list shows status and progress but no developer names');
select test.check((select count(*) = 1 from jsonb_array_elements(bug_my_list('TESTING')) x where x ->> 'title' = 'ADF Export is slow'),
  'AS-02: the reporter can filter by Testing');
select test.must_fail($$select bug_my_list('SOMETIMES')$$, 'an unknown filter is still refused', 'Unknown status');

\echo '   AS-03: an internal comment is audited and bumps the version'
select test.login('adf_d2');
create temp table adf_v (k text primary key, v integer);
grant all on adf_v to authenticated;
insert into adf_v values ('before', test.adfver('ADF Export is slow'));
select test.check((bug_dev_comment(test.adfbug('ADF Export is slow'), 'Check the index on created_at too') ->> 'version')::int = (select v from adf_v where k = 'before') + 1,
  'a comment bumps the version');
reset role;
select test.check((select count(*) = 1 from audit_logs where action = 'DEV_BUG_COMMENTED' and entity_id = test.adfbug('ADF Export is slow') and actor_id = test.id('adf_d2')),
  'the comment is audited, with who made it');
select test.check((select not (metadata ? 'note') from audit_logs where action = 'DEV_BUG_COMMENTED' and entity_id = test.adfbug('ADF Export is slow')),
  'the audit entry does not copy the internal text');
set role authenticated;

\echo '   AS-04: the quick status change checks the version'
select test.login('adf_d1');
select test.must_fail(format($$select bug_dev_set_status(%L, 'IN_PROGRESS', null, %s)$$, test.adfbug('ADF Export is slow'), (select v from adf_v where k = 'before')),
  'a status change from a screen loaded before the comment is refused', 'CONFLICT');
select test.check((bug_dev_set_status(test.adfbug('ADF Export is slow'), 'IN_PROGRESS', null, test.adfver('ADF Export is slow')) ->> 'status') = 'IN_PROGRESS',
  'with the current version it is saved');
select test.check((bug_dev_set_status(test.adfbug('ADF Export is slow'), 'TESTING') ->> 'status') = 'TESTING',
  'without a version (older screens) it works as before');
select test.login('adf_rep');
select test.must_fail(format($$select bug_dev_set_status(%L, 'CLOSED')$$, test.adfbug('ADF Export is slow')), 'the reporter cannot change the status', 'FORBIDDEN');
select test.login('sa');
select test.must_fail(format($$select bug_dev_set_status(%L, 'CLOSED')$$, test.adfbug('ADF Export is slow')), 'nor can the Super Admin (unchanged)', 'FORBIDDEN');

\echo '   AS-05: the old bug form function is closed'
reset role;
select test.check(not has_function_privilege('authenticated', 'public.bug_submit(text, text, text, uuid[], text)', 'execute'),
  'bug_submit cannot be called by a signed-in user');
select test.check(has_function_privilege('authenticated', 'public.bug_report(jsonb)', 'execute'), 'bug_report (the form) still can');

\echo '   AS-13: the Managing Director decides AI Studio Team Leads and members without a Team Lead'
select test.check(private.direct_lead_of(test.id('adf_mem')) = test.id('adf_lead') and private.direct_lead_of(test.id('adf_solo')) is null,
  'a member with a Team Lead and one without');
-- some work in the period, so that each person has a performance record (a record is made only for someone with figures)
insert into ai_studio_tasks (project_id, title, assigned_by, assignee_id, due_date, status, progress)
select (select id from ai_studio_projects where name = 'AI CRM'), t, a, p, (now() at time zone 'Asia/Kolkata')::date - 1, 'IN_PROGRESS', 50
  from (values ('ADF lead task', test.id('sa'), test.id('adf_lead')), ('ADF member task', test.id('adf_lead'), test.id('adf_mem')),
               ('ADF solo task', test.id('sa'), test.id('adf_solo'))) v(t, a, p);
set role authenticated;
select test.login('sa');
create temp table adf_j (k text primary key, j jsonb);
grant all on adf_j to authenticated;
insert into adf_j select 'sa', performance_overview((now() at time zone 'Asia/Kolkata')::date - 30, (now() at time zone 'Asia/Kolkata')::date, private.ai_studio_department());
select test.check((select (test.adfperson(j, test.id('adf_lead')) #>> '{record,canDecide}')::boolean from adf_j where k = 'sa'),
  'the Managing Director may decide the AI Studio Team Lead''s record');
select test.check((select (test.adfperson(j, test.id('adf_solo')) #>> '{record,canDecide}')::boolean from adf_j where k = 'sa'),
  'and the record of a member without a Team Lead');
select test.check((select not coalesce((test.adfperson(j, test.id('adf_mem')) #>> '{record,canDecide}')::boolean, false) from adf_j where k = 'sa'),
  'but not a member who has a Team Lead (the Team Lead decides)');
select test.check((select performance_record_review((test.adfperson(j, test.id('adf_lead')) #>> '{record,id}')::uuid, 'APPROVE', 'Steady delivery this month.',
                     null, 4) ->> 'status' = 'APPROVED' from adf_j where k = 'sa'),
  'the Managing Director approves the Team Lead''s record with a rating');
reset role;
select test.check((select status = 'APPROVED' and reviewed_by = test.id('sa') from performance_records r
                     where subject_id = test.id('adf_lead') and period_end = (now() at time zone 'Asia/Kolkata')::date),
  'stored as approved by the Managing Director');
select test.check(exists (select 1 from performance_record_history h join performance_records r on r.id = h.record_id
                           where r.subject_id = test.id('adf_lead') and h.action = 'APPROVED'), 'and kept in the record''s history');
set role authenticated;
select test.login('adf_lead');
select test.check((select (test.adfperson(j, test.id('adf_mem')) #>> '{record,canDecide}')::boolean
                     from (select performance_overview((now() at time zone 'Asia/Kolkata')::date - 30, (now() at time zone 'Asia/Kolkata')::date) as j) x),
  'the Team Lead still decides their own member');
-- the rule itself, read as the signed-in person (private functions are not callable by the app roles)
reset role;
select test.check(not private.perf2_can_decide(test.id('adf_lead'), 'TEAM_HEAD', private.ai_studio_department(), test.team('ai-studio', 'AI Studio Team')),
  'a Team Lead never decides their own record');
select test.login('adf_mem');
select test.check(not private.perf2_can_decide(test.id('adf_solo'), 'TEAM_MEMBER', private.ai_studio_department(), test.team('ai-studio', 'AI Studio Team')),
  'a Team Member decides nobody''s record');
select test.login('sa');
select test.check(not private.perf2_can_decide(test.id('adf_d1'), 'TEAM_HEAD', test.dept('wabastore'), test.team('wabastore', 'Sales')),
  'outside AI Studio nothing changes: the Super Admin does not decide another department''s Team Lead');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from dev_bugs where title like 'ADF %';
delete from ai_studio_tasks where title like 'ADF %';
delete from performance_records where subject_id in (select id from test.users where name like 'adf\_%');
delete from auth.users where email like 'adf.%@example.com';
delete from test.users where name like 'adf\_%';
\echo '=== AI STUDIO PHASE 1A AUDIT FIXES TESTS PASSED ==='
