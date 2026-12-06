-- =============================================================================
-- AI Studio developer management, Phase 9b (migration 20270415002700): the project view and the person view of the command centre
-- (plan §24; D8).
--  - the Managing Director reads a project: its people, open tasks by stage, overdue and blocked ones, tasks waiting on others,
--    milestones, releases, and its tickets as numbers only (D8); cancelled tasks counted apart and listed nowhere;
--  - and an AI Studio person: projects, open tasks, the last 30 days in numbers (ticket updates as a count), what waits for them,
--    capacity, approved performance records; someone of another department is "not found";
--  - Team Leads, Team Members and other departments are refused.
-- Own people, projects and records; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 9b: project and person views'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415002700_ai_studio_views.sql
\i supabase/migrations/20270415002700_ai_studio_views.sql

select set_config('ai_studio.task_cancel', 'on', false);
delete from performance_records where subject_id in (select id from profiles where email like 'vw.%@example.com');
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'vw.%@example.com');
delete from ai_studio_tasks where title like 'VW %';
delete from ai_studio_projects where name like 'VW %';
delete from auth.users where email like 'vw.%@example.com';
delete from test.users where name like 'vw\_%';

create or replace function test.vwmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'vw.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'VW ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.vwmk('vw_lead', 'TEAM_HEAD'), test.vwmk('vw_mem', 'TEAM_MEMBER');
update profiles set manager_id = test.id('vw_lead') where id = test.id('vw_mem');
insert into ai_studio_projects (name, code, repository_links) values ('VW Project', 'VWP', '[{"label": "Repository", "url": "https://example.com/repo"}]');
insert into ai_studio_projects (name, code) values ('VW Empty', 'VWE');
create or replace function test.vwproj(p_name text default 'VW Project') returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
insert into ai_studio_project_members (project_id, profile_id) values (test.vwproj(), test.id('vw_lead')), (test.vwproj(), test.id('vw_mem'));
create or replace function test.vwtask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.vwnew(p_title text, p_stage text, p_due date, p_est numeric default null) returns uuid language plpgsql security definer as $$
declare v uuid;
begin
  insert into public.ai_studio_tasks (project_id, title, assignee_id, task_type, dev_stage, priority, due_date, estimate_hours)
  values (test.vwproj(), p_title, test.id('vw_mem'), 'FEATURE', 'ASSIGNED', 'HIGH', p_due, p_est) returning id into v;
  if p_stage = 'CANCELLED' then
    update public.ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where id = v;
  elsif p_stage <> 'ASSIGNED' then
    update public.ai_studio_tasks set dev_stage = p_stage where id = v;
  end if;
  return v;
end $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.vwnew('VW late', 'IN_DEVELOPMENT', private.ai_studio_today() - 4, 10), test.vwnew('VW blocked', 'IN_DEVELOPMENT', null),
       test.vwnew('VW waiting', 'PLANNING', private.ai_studio_today() + 4), test.vwnew('VW review', 'CODE_REVIEW', null),
       test.vwnew('VW done', 'DONE', private.ai_studio_today() - 10), test.vwnew('VW cancelled late', 'CANCELLED', private.ai_studio_today() - 9);
update ai_studio_tasks set completed_at = now() - interval '2 days' where id = test.vwtask('VW done');
insert into ai_studio_task_blockers (task_id, category, description, raised_by, raised_at)
values (test.vwtask('VW blocked'), 'ACCESS', 'No access to the server', test.id('vw_mem'), now() - interval '3 days'),
       (test.vwtask('VW cancelled late'), 'ACCESS', 'No access to the server', test.id('vw_mem'), now() - interval '3 days');
insert into ai_studio_task_links (from_task, to_task, kind) values (test.vwtask('VW waiting'), test.vwtask('VW late'), 'DEPENDS_ON');
insert into ai_studio_task_people (task_id, profile_id, role) values (test.vwtask('VW review'), test.id('vw_lead'), 'REVIEWER');
insert into ai_studio_task_reviews (task_id, kind, round, submitted_at, decision) values (test.vwtask('VW review'), 'CODE', 1, now(), 'PENDING');
insert into ai_studio_task_reviews (task_id, kind, round, submitted_at, decision, reviewer_id, decided_at)
values (test.vwtask('VW done'), 'CODE', 1, now() - interval '5 days', 'APPROVED', test.id('vw_lead'), now() - interval '4 days'),
       (test.vwtask('VW done'), 'QA', 1, now() - interval '3 days', 'APPROVED', test.id('vw_lead'), now() - interval '3 days');
insert into ai_studio_milestones (project_id, title, target_date, status) values (test.vwproj(), 'VW Beta', private.ai_studio_today() - 1, 'OPEN'),
                                                                             (test.vwproj(), 'VW Alpha', private.ai_studio_today() - 20, 'DONE');
insert into ai_studio_releases (project_id, version, environment, status) values (test.vwproj(), 'VW 1.0', 'PRODUCTION', 'PLANNED');
insert into dev_bug_task_links (bug_id, task_id)
select b.id, test.vwtask('VW late') from dev_bugs b where b.status in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO') order by b.created_at limit 1;
insert into ai_studio_daily_reports (author_id, author_name, author_role, report_date, status)
values (test.id('vw_mem'), 'VW Mem', 'MEMBER', private.ai_studio_today() - 2, 'APPROVED'), (test.id('vw_mem'), 'VW Mem', 'MEMBER', private.ai_studio_today() - 3, 'RETURNED_BY_TL');
insert into performance_records (subject_id, subject_role, department_id, team_id, period_start, period_end, metrics, score, status, version, rating)
select p.id, 'TEAM_MEMBER', p.department_id, p.team_id, x.ps, x.ps + 29, '{}'::jsonb, x.score, x.status, 1, 4
  from profiles p, (values (date '2026-10-01', 80.0, 'APPROVED'), (date '2026-11-01', 60.0, 'PENDING')) x(ps, score, status) where p.id = test.id('vw_mem');
-- the open tasks in the order the view lists them (the undated ones by id)
create or replace function test.vworder() returns text language sql security definer as $$
  select string_agg(t.title, ',' order by t.due_date nulls last, t.id) from public.ai_studio_tasks t where t.title in ('VW late', 'VW waiting', 'VW blocked', 'VW review') $$;
create or replace function test.vwlinked() returns integer language sql security definer as $$
  select count(*)::integer from public.dev_bug_task_links where task_id = (select id from public.ai_studio_tasks where title = 'VW late') $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

set role authenticated;
\echo '   the project view'
select test.login('sa');
select test.check(ai_studio_project_view(test.vwproj()) -> 'project' ->> 'code' = 'VWP'
                  and ai_studio_project_view(test.vwproj()) -> 'project' -> 'repositoryLinks' -> 0 ->> 'url' = 'https://example.com/repo'
                  and (select string_agg(x ->> 'name', ',' order by ord) from jsonb_array_elements(ai_studio_project_view(test.vwproj()) -> 'people') with ordinality a (x, ord)) = 'VW Lead,VW Mem',
                  'the project, its links and its people (the Team Lead first)');
select test.check((ai_studio_project_view(test.vwproj()) -> 'tasks') @> '{"open": 4, "completed": 1, "cancelled": 1, "overdue": 1, "blocked": 1, "waitingOnOthers": 1}'
                  and (ai_studio_project_view(test.vwproj()) -> 'tasks' -> 'byStage') = '{"IN_DEVELOPMENT": 2, "PLANNING": 1, "CODE_REVIEW": 1}',
                  'open tasks by stage, overdue, blocked, waiting on another task; cancelled counted apart');
select test.check((select string_agg(x ->> 'title', ',') from jsonb_array_elements(ai_studio_project_view(test.vwproj()) -> 'overdue') x) = 'VW late'
                  and (select string_agg(x ->> 'title' || ':' || (x ->> 'category'), ',') from jsonb_array_elements(ai_studio_project_view(test.vwproj()) -> 'blocked') x) = 'VW blocked:ACCESS',
                  'the overdue and the blocked tasks (not the cancelled one)');
select test.check((select string_agg((x ->> 'title') || ':' || (x ->> 'late'), ',' order by x ->> 'title') from jsonb_array_elements(ai_studio_project_view(test.vwproj()) -> 'milestones') x)
                  = 'VW Alpha:false,VW Beta:true'
                  and ai_studio_project_view(test.vwproj()) -> 'releases' -> 0 ->> 'version' = 'VW 1.0', 'milestones (a late one marked) and releases');
select test.check((select array_agg(k order by k) from jsonb_object_keys(ai_studio_project_view(test.vwproj()) -> 'tickets') k) = array['open', 'urgent']
                  and (ai_studio_project_view(test.vwproj()) -> 'tickets' ->> 'open')::int = test.vwlinked(),
                  'its tickets as numbers only (D8)');
select test.check((ai_studio_project_view(test.vwproj('VW Empty')) -> 'tasks' ->> 'open')::int = 0
                  and ai_studio_project_view(test.vwproj('VW Empty')) -> 'overdue' = '[]' and ai_studio_project_view(test.vwproj('VW Empty')) -> 'milestones' = '[]',
                  'an empty project: zeros and empty lists');
select test.must_fail(format('select ai_studio_project_view(%L)', gen_random_uuid()), 'a project that does not exist', 'NOT_FOUND');

\echo '   the person view'
select test.check(ai_studio_person_view(test.id('vw_mem')) -> 'person' ->> 'lead' = 'VW Lead'
                  and ai_studio_person_view(test.id('vw_mem')) -> 'projects' -> 0 ->> 'name' = 'VW Project', 'who they are, their Team Lead, their projects');
select test.check((ai_studio_person_view(test.id('vw_mem')) -> 'tasks') @> '{"open": 4, "overdue": 1, "blocked": 1}'
                  and (select string_agg(x ->> 'title', ',' order by ord) from jsonb_array_elements(ai_studio_person_view(test.id('vw_mem')) -> 'openTasks') with ordinality a (x, ord))
                      = test.vworder()
                  and (select string_agg(x ->> 'title', ',' order by ord) from jsonb_array_elements(ai_studio_person_view(test.id('vw_mem')) -> 'openTasks') with ordinality a (x, ord)) like 'VW late,VW waiting,%',
                  'their open tasks (not done, not cancelled), the dated ones first');
select test.check((ai_studio_person_view(test.id('vw_mem')) -> 'last30Days') @> '{"completed": 1, "blockersRaised": 2, "dailyReports": {"submitted": 2, "approved": 1, "returned": 1}}'
                  and jsonb_typeof(ai_studio_person_view(test.id('vw_mem')) -> 'last30Days' -> 'ticketUpdates') = 'number',
                  'the last 30 days in numbers (ticket updates as a count, D8)');
select test.check((ai_studio_person_view(test.id('vw_lead')) -> 'last30Days') @> '{"codeReviews": 1, "qaDecisions": 1}'
                  and (ai_studio_person_view(test.id('vw_lead')) -> 'waitingForThem' ->> 'codeReviews')::int = 1,
                  'a Team Lead: the reviews and QA decisions they made, the review waiting for them');
select test.check((ai_studio_person_view(test.id('vw_mem')) -> 'capacity' ->> 'capacityHours') is not null
                  and not (ai_studio_person_view(test.id('vw_mem')) -> 'capacity' ? 'nextDeadlines'), 'their capacity for the next two weeks');
select test.check((select string_agg(x ->> 'score', ',') from jsonb_array_elements(ai_studio_person_view(test.id('vw_mem')) -> 'performance') x) = '80.0',
                  'their approved performance records only');
select test.must_fail(format('select ai_studio_person_view(%L)', test.id('tm_a')), 'someone of another department', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_person_view(%L)', gen_random_uuid()), 'nobody', 'NOT_FOUND');

\echo '   refused to everyone else'
select test.login('vw_lead');
select test.must_fail(format('select ai_studio_project_view(%L)', test.vwproj()), 'a Team Lead, even on the project', 'FORBIDDEN');
select test.must_fail(format('select ai_studio_person_view(%L)', test.id('vw_mem')), 'a Team Lead, even for their member', 'FORBIDDEN');
select test.login('vw_mem');
select test.must_fail(format('select ai_studio_person_view(%L)', test.id('vw_mem')), 'a Team Member, even for themselves', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail(format('select ai_studio_project_view(%L)', test.vwproj()), 'another department', 'FORBIDDEN');

reset role;
select set_config('request.jwt.claims', '', false);
delete from performance_records where subject_id in (select id from profiles where email like 'vw.%@example.com');
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'vw.%@example.com');
delete from ai_studio_tasks where title like 'VW %';
delete from ai_studio_projects where name like 'VW %';
delete from auth.users where email like 'vw.%@example.com';
delete from test.users where name like 'vw\_%';
select set_config('ai_studio.task_cancel', '', false);
drop function test.vwmk(text, text);
drop function test.vwproj(text);
drop function test.vwtask(text);
drop function test.vwnew(text, text, date, numeric);
drop function test.vwlinked();
drop function test.vworder();
