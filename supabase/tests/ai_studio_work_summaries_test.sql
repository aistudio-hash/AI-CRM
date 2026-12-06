-- =============================================================================
-- AI Studio developer management, Phase 7d (migration 20270414002200): work summaries for a period (plan §19; D1 unchanged; D8 counts only).
--  - a person's summary: their reports by state, their work entries by kind, tasks worked on and helped on, tasks completed, ticket updates;
--  - a team's: its Team Lead and the members they lead, with totals; a project's: work on its tasks only, no reports, no tickets;
--  - who may read: the person, their Team Lead, the Department Head, the Managing Director; a team's own Team Lead; a project's Team Leads;
--    anyone else "not found"; a Team Member never reads a team's or a project's;
--  - the period: checked; entries outside it are not counted.
-- Own people, project, tasks and tickets; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 7d: work summaries for a period'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414002200_ai_studio_work_summaries.sql
\i supabase/migrations/20270414002200_ai_studio_work_summaries.sql

delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'ws.%@example.com');
delete from dev_bugs where title like 'WS %';
delete from ai_studio_tasks where title like 'WS %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'WS %');
delete from ai_studio_projects where name like 'WS %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'ws.%@example.com');
delete from auth.users where email like 'ws.%@example.com';
delete from test.users where name like 'ws\_%';

create or replace function test.wsmk(p_name text, p_role text, p_team text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ws.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'WS ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
-- two Team Leads, each with a member; a reporter in Sales
select test.wsmk('ws_lead', 'TEAM_HEAD', 'ai-studio'), test.wsmk('ws_mem', 'TEAM_MEMBER', 'ai-studio'), test.wsmk('ws_lead2', 'TEAM_HEAD', 'ai-studio'),
       test.wsmk('ws_mem2', 'TEAM_MEMBER', 'ai-studio'), test.wsmk('ws_rep', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('ws_lead') where id = test.id('ws_mem');
update profiles set manager_id = test.id('ws_lead2') where id = test.id('ws_mem2');
insert into dev_team_members (profile_id, is_lead) values (test.id('ws_mem'), false) on conflict (profile_id) do nothing;
insert into ai_studio_projects (name, code, lead_id) values ('WS Project', 'WSP', test.id('ws_lead')), ('WS Other', 'WSO', test.id('ws_lead2'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'WS Project' and u.name in ('ws_lead', 'ws_mem');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'WS Other' and u.name in ('ws_lead2', 'ws_mem2');

create or replace function test.wsday(p_back integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date - p_back $$;
create or replace function test.wsat(p_back integer, p_time text default '11:00') returns timestamptz language sql stable as $$
  select (test.wsday(p_back) + p_time::time) at time zone 'Asia/Kolkata' $$;
create or replace function test.wsid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.wsentry(p_title text, p_who text, p_kind text, p_back integer) returns void language sql security definer as $$
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, created_at)
  values (test.wsid(p_title), test.id(p_who), 'WS', p_kind, 'IN_PROGRESS', 40, 'WS work', test.wsat(p_back)) $$;
create or replace function test.wssum(p_scope text, p_id uuid, p_back_from integer, p_back_to integer) returns jsonb language sql as $$
  select ai_studio_work_summary_period(p_scope, p_id, test.wsday(p_back_from), test.wsday(p_back_to)) $$;
create or replace function test.wsrow(p jsonb, p_who text) returns jsonb language sql as $$
  select r from jsonb_array_elements(p -> 'people') r where (r ->> 'profileId')::uuid = test.id(p_who) $$;
create or replace function test.wsproj(p_name text) returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, created_at, completed_at)
select test.wsproj(t.proj), t.title, 'FEATURE', t.stage, 'MEDIUM', test.id(t.giver), test.id(t.who), t.status, t.progress, test.wsat(20), t.done
  from (values ('WS Project', 'WS Sign in', 'ws_mem', 'ws_lead', 'DONE', 'COMPLETED', 100, test.wsat(3)),
               ('WS Project', 'WS Search', 'ws_lead', 'ws_lead', 'IN_DEVELOPMENT', 'IN_PROGRESS', 40, null::timestamptz),
               ('WS Other', 'WS Export', 'ws_mem2', 'ws_lead2', 'DONE', 'COMPLETED', 100, test.wsat(40)),
               ('WS Other', 'WS Billing', 'ws_mem2', 'ws_lead2', 'IN_DEVELOPMENT', 'IN_PROGRESS', 40, null::timestamptz))
       t(proj, title, who, giver, stage, status, progress, done);

-- the member, in the last ten days: progress and a move on their task, a test result on the lead's (helping), work on another project's task
select test.wsentry('WS Sign in', 'ws_mem', 'PROGRESS', 5), test.wsentry('WS Sign in', 'ws_mem', 'STAGE', 4), test.wsentry('WS Search', 'ws_mem', 'TEST', 3),
       test.wsentry('WS Billing', 'ws_mem', 'CONTRIBUTION', 2),
       test.wsentry('WS Sign in', 'ws_mem', 'EDITED', 2),          -- a change to the task: not work
       test.wsentry('WS Sign in', 'ws_mem', 'PROGRESS', 30),       -- outside the period
       test.wsentry('WS Search', 'ws_lead', 'PROGRESS', 1), test.wsentry('WS Export', 'ws_mem2', 'PROGRESS', 2);
-- the member's daily reports: one approved, one returned, one waiting, a draft (not counted), one before the period
insert into ai_studio_daily_reports (author_id, author_name, author_role, report_date, work_completed, status, submitted_at, description_required)
values (test.id('ws_mem'), 'WS Mem', 'MEMBER', test.wsday(5), 'Finished the first part of the sign in form and its checks today', 'APPROVED', now(), false),
       (test.id('ws_mem'), 'WS Mem', 'MEMBER', test.wsday(4), 'Finished the second part of the sign in form and its checks today', 'RETURNED_BY_TL', now(), false),
       (test.id('ws_mem'), 'WS Mem', 'MEMBER', test.wsday(3), 'Tested the search page of the lead and wrote down the results', 'PENDING_TL_APPROVAL', now(), false),
       (test.id('ws_mem'), 'WS Mem', 'MEMBER', test.wsday(2), null, 'DRAFT', null, false),
       (test.id('ws_mem'), 'WS Mem', 'MEMBER', test.wsday(30), 'An older report of the sign in form and its checks from last month', 'APPROVED', now(), false);
-- the member's ticket updates: two on one ticket, one on another, one outside the period
select test.login('ws_rep');
select bug_report(jsonb_build_object('title', 'WS Invoice total is wrong', 'description', 'The invoice total ignores the discount line.', 'clientRequestId', 'ws-key-0001'));
select bug_report(jsonb_build_object('title', 'WS Export misses rows', 'description', 'The export leaves out the last page of rows.', 'clientRequestId', 'ws-key-0002'));
reset role;
insert into dev_bug_events (bug_id, actor_id, kind, visibility, note, created_at)
select b.id, test.id('ws_mem'), 'PROGRESS', 'DEV', 'WS ticket work', test.wsat(x.back)
  from (values ('WS Invoice total is wrong', 3), ('WS Invoice total is wrong', 2), ('WS Export misses rows', 1), ('WS Export misses rows', 30)) x(title, back)
  join dev_bugs b on b.title = x.title;

\echo '   a person'
select test.login('ws_mem');
select test.check(test.wsrow(test.wssum('PERSON', null, 10, 0), 'ws_mem')
                  @> '{"entries": 4, "byKind": {"PROGRESS": 1, "STAGE": 1, "TEST": 1, "CONTRIBUTION": 1}, "tasksWorked": 3, "helpedTasks": 2, "completed": 1}'::jsonb,
  'the member''s own summary: four entries of work by kind (not the change, not the older one), three tasks, two of other people''s, one completed');
select test.check(test.wsrow(test.wssum('PERSON', null, 10, 0), 'ws_mem') -> 'reports'
                  = '{"submitted": 3, "approved": 1, "waiting": 1, "returned": 1, "rejected": 0, "days": 3}'::jsonb, 'their reports by state (a draft is not submitted)');
select test.check(test.wsrow(test.wssum('PERSON', null, 10, 0), 'ws_mem') @> '{"ticketUpdates": 3, "tickets": 2}'::jsonb
                  and test.wssum('PERSON', null, 10, 0)::text not like '%WS Invoice%' and test.wssum('PERSON', null, 10, 0)::text not like '%BUG-%',
  'their ticket updates as counts only: no title, no reference');
select test.check(test.wssum('PERSON', null, 40, 0) -> 'totals' @> '{"entries": 5, "approvedReports": 2, "ticketUpdates": 4}'::jsonb, 'a longer period counts the older work too');
select test.check(test.wssum('PERSON', null, 10, 0) ->> 'title' = 'WS Mem', 'titled with the person''s name');
select test.must_fail($$select test.wssum('PERSON', test.id('ws_mem2'), 10, 0)$$, 'a member cannot read another member''s', 'NOT_FOUND');
select test.must_fail($$select test.wssum('TEAM', test.id('ws_lead'), 10, 0)$$, 'nor a team''s', 'FORBIDDEN');
select test.must_fail($$select test.wssum('PROJECT', test.wsproj('WS Project'), 10, 0)$$, 'nor a project''s', 'FORBIDDEN');

\echo '   the period'
select test.must_fail($$select ai_studio_work_summary_period('PERSON', null, null, test.wsday(0))$$, 'a period is needed', 'VALIDATION_ERROR: Choose the period');
select test.must_fail($$select test.wssum('PERSON', null, 0, 5)$$, 'it starts before it ends', 'VALIDATION_ERROR: The period must start');
select test.must_fail($$select ai_studio_work_summary_period('PERSON', null, test.wsday(0), test.wsday(-1))$$, 'not in the future', 'VALIDATION_ERROR: The period cannot end in the future');
select test.must_fail($$select test.wssum('PERSON', null, 93, 0)$$, 'at most 93 days', 'VALIDATION_ERROR: A summary covers at most 93 days');
select test.check(test.wssum('PERSON', null, 92, 0) is not null, '93 days are allowed');
select test.must_fail($$select test.wssum('WEEK', null, 10, 0)$$, 'a person, a team or a project', 'VALIDATION_ERROR: Choose a person');

\echo '   a team'
select test.login('ws_lead');
select test.check((select string_agg(r ->> 'name', ',' order by o) from jsonb_array_elements(test.wssum('TEAM', null, 10, 0) -> 'people') with ordinality a(r, o)) = 'WS Lead,WS Mem',
  'the Team Lead''s own team: the lead, then the member they lead');
select test.check(test.wssum('TEAM', null, 10, 0) -> 'totals' @> '{"people": 2, "entries": 5, "completed": 1, "approvedReports": 1, "ticketUpdates": 3}'::jsonb
                  and (test.wssum('TEAM', null, 10, 0) -> 'totals' -> 'byKind' ->> 'PROGRESS')::integer = 2,
  'with the totals');
select test.check((test.wsrow(test.wssum('PERSON', test.id('ws_mem'), 10, 0), 'ws_mem') ->> 'entries')::integer = 4, 'the Team Lead reads their member''s summary');
select test.must_fail($$select test.wssum('TEAM', test.id('ws_lead2'), 10, 0)$$, 'not another Team Lead''s team', 'NOT_FOUND');
select test.must_fail($$select test.wssum('PERSON', test.id('ws_mem2'), 10, 0)$$, 'nor a member they do not lead', 'NOT_FOUND');

\echo '   a project'
select test.check(test.wssum('PROJECT', test.wsproj('WS Project'), 10, 0) -> 'totals' @> '{"entries": 4, "completed": 1}'::jsonb
                  and (test.wssum('PROJECT', test.wsproj('WS Project'), 10, 0) -> 'totals' ->> 'approvedReports') is null
                  and (test.wsrow(test.wssum('PROJECT', test.wsproj('WS Project'), 10, 0), 'ws_mem') ->> 'entries')::integer = 3,
  'a project''s: the work on its tasks only (not the member''s work on the other project), no reports, no tickets');
select test.check(test.wsrow(test.wssum('PROJECT', test.wsproj('WS Project'), 10, 0), 'ws_mem') -> 'reports' = 'null'::jsonb
                  and test.wsrow(test.wssum('PROJECT', test.wsproj('WS Project'), 10, 0), 'ws_mem') -> 'ticketUpdates' = 'null'::jsonb, 'reports and tickets belong to people, not projects');
select test.must_fail($$select test.wssum('PROJECT', test.wsproj('WS Other'), 10, 0)$$, 'a project the Team Lead is not on is not found', 'NOT_FOUND');
select test.must_fail($$select test.wssum('PROJECT', gen_random_uuid(), 10, 0)$$, 'an unknown project is not found', 'NOT_FOUND');

\echo '   the Department Head and the Managing Director'
select test.login('sa');
select test.check((test.wsrow(test.wssum('TEAM', test.id('ws_lead2'), 10, 0), 'ws_mem2') ->> 'entries')::integer = 1, 'the Managing Director reads any team');
select test.check((select string_agg(r ->> 'name', ',' order by r ->> 'name') from jsonb_array_elements(test.wssum('PROJECT', test.wsproj('WS Other'), 10, 0) -> 'people') r)
                  = 'WS Lead2,WS Mem,WS Mem2', 'and any project: its people and whoever worked on its tasks');
select test.must_fail($$select test.wssum('TEAM', test.id('ws_mem'), 10, 0)$$, 'a member is not a team', 'NOT_FOUND');
select test.must_fail($$select test.wssum('PERSON', test.id('ws_rep'), 10, 0)$$, 'someone outside AI Studio is not found', 'NOT_FOUND');
select test.login('ws_rep');
select test.must_fail($$select test.wssum('PERSON', null, 10, 0)$$, 'and cannot read summaries', 'FORBIDDEN');

\echo '   access'
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_work_summary_period(text, uuid, date, date)', 'execute')
                  and has_function_privilege('authenticated', 'public.ai_studio_work_summary_period(text, uuid, date, date)', 'execute'), 'signed-in people only');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'ws.%@example.com');
delete from dev_bugs where title like 'WS %';
delete from ai_studio_tasks where title like 'WS %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'WS %');
delete from ai_studio_projects where name like 'WS %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'ws.%@example.com');
delete from auth.users where email like 'ws.%@example.com';
delete from test.users where name like 'ws\_%';
\echo '=== AI STUDIO PHASE 7D WORK SUMMARIES TESTS PASSED ==='
