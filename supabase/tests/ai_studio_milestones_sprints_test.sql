-- =============================================================================
-- AI Studio developer management, Phase 4a (migration 20270411001000): milestones and sprints.
--  - the Managing Director, the Department Head and the project's lead plan; another Team Lead, a member, another department cannot;
--  - milestones: limits, the person responsible (told once), waiting for another milestone never in a circle, the loaded version;
--    done only with every task finished or cancelled, otherwise a written reason (an audited override);
--  - sprints: at most 8 weeks, one running per project, closing freezes the numbers and carries the unfinished tasks over;
--  - a task's plan: the planner who may open it, milestones and sprints of the same project only, history and audit;
--  - the plan shows only the tasks the caller may open (the others are counted); a person outside the project gets "not found".
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 4a: milestones and sprints'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270411001000_ai_studio_milestones_sprints.sql
\i supabase/migrations/20270411001000_ai_studio_milestones_sprints.sql

delete from ai_studio_tasks where title like 'MS %';
delete from ai_studio_sprints where project_id in (select id from ai_studio_projects where name like 'MS %');
delete from ai_studio_milestones where project_id in (select id from ai_studio_projects where name like 'MS %');
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'MS %');
delete from ai_studio_projects where name like 'MS %';
delete from auth.users where email like 'ms.%@example.com';
delete from test.users where name like 'ms\_%';

create or replace function test.msmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ms.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'MS ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.msmk('ms_lead', 'TEAM_HEAD'), test.msmk('ms_lead2', 'TEAM_HEAD'), test.msmk('ms_mem', 'TEAM_MEMBER'), test.msmk('ms_dev', 'TEAM_MEMBER'),
       test.msmk('ms_out', 'TEAM_MEMBER'), test.msmk('ms_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('ms_lead') where id = test.id('ms_mem');
update profiles set manager_id = test.id('ms_lead2') where id in (test.id('ms_dev'), test.id('ms_out'));
insert into ai_studio_projects (name, code, lead_id) values ('MS Project', 'MSP', test.id('ms_lead')), ('MS Other', 'MSO', test.id('ms_lead2'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'MS Project' and u.name in ('ms_lead', 'ms_lead2', 'ms_mem', 'ms_dev');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'MS Other' and u.name in ('ms_lead', 'ms_lead2', 'ms_mem');
create or replace function test.msproj(p_name text) returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
create or replace function test.mstask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.msms(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_milestones where title = p_title $$;
create or replace function test.msmsv(p_title text) returns integer language sql security definer as $$ select version from public.ai_studio_milestones where title = p_title $$;
create or replace function test.mssp(p_name text) returns uuid language sql security definer as $$ select id from public.ai_studio_sprints where name = p_name $$;
create or replace function test.msspv(p_name text) returns integer language sql security definer as $$ select version from public.ai_studio_sprints where name = p_name $$;
create or replace function test.msnew(p_title text, p_who text, p_est numeric default null, p_project text default 'MS Project') returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.msproj(p_project), 'assigneeId', test.id(p_who), 'title', p_title,
                                                   'taskType', 'RESEARCH', 'estimateHours', p_est)) ->> 'id')::uuid $$;
create or replace function test.msmilestone(p_plan jsonb, p_title text) returns jsonb language sql as $$
  select x from jsonb_array_elements(p_plan -> 'milestones') x where x ->> 'title' = p_title $$;
create or replace function test.mssprint(p_plan jsonb, p_name text) returns jsonb language sql as $$
  select x from jsonb_array_elements(p_plan -> 'sprints') x where x ->> 'name' = p_name $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
select test.login('ms_lead');
select test.msnew('MS T1', 'ms_mem', 6), test.msnew('MS T2', 'ms_mem', 4), test.msnew('MS T3', 'ms_mem', 2), test.msnew('MS T5', 'ms_mem'),
       test.msnew('MS Elsewhere', 'ms_mem', null, 'MS Other');
select test.login('ms_lead2');
select test.msnew('MS T4', 'ms_dev', 3);

\echo '   milestones'
select test.login('ms_lead');
select test.check((ai_studio_milestone_save(jsonb_build_object('projectId', test.msproj('MS Project'), 'title', 'MS Design done', 'targetDate', current_date - 1,
                   'responsibleId', test.id('ms_mem'), 'criteria', 'Screens approved', 'position', 1)) ->> 'status') = 'OPEN', 'the project''s lead adds a milestone');
select test.check((ai_studio_milestone_save(jsonb_build_object('projectId', test.msproj('MS Project'), 'title', 'MS Build done', 'dependsOnId', test.msms('MS Design done'),
                   'responsibleId', test.id('ms_mem'), 'position', 2)) ->> 'dependsOnTitle') = 'MS Design done', 'and one that waits for it');
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('ms_mem') and type = 'AI_STUDIO_MILESTONE') = 2,
  'the person made responsible is told for each milestone');
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_MILESTONE_CREATED' and entity_id in (test.msms('MS Design done'), test.msms('MS Build done'))) = 2,
  'each milestone is on the audit trail');
set role authenticated;
select test.login('ms_lead');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('id', %L, 'version', %s, 'title', 'MS Design done', 'dependsOnId', %L))$$,
  test.msms('MS Design done'), test.msmsv('MS Design done'), test.msms('MS Build done')), 'waiting for each other is a circle', 'in a circle');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('id', %L, 'version', %s, 'title', 'MS Design done', 'dependsOnId', %L))$$,
  test.msms('MS Design done'), test.msmsv('MS Design done'), test.msms('MS Design done')), 'a milestone never waits for itself', 'in a circle');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('id', %L, 'version', %s, 'title', 'MS Design done'))$$,
  test.msms('MS Design done'), test.msmsv('MS Design done') - 1), 'a change on an older version is refused', 'CONFLICT');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', '  '))$$, test.msproj('MS Project')),
  'a milestone has a title', 'VALIDATION_ERROR');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', 'MS X', 'responsibleId', %L))$$,
  test.msproj('MS Project'), test.id('ms_sales')), 'the person responsible is of AI Studio', 'active person of AI Studio');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', 'MS X', 'targetDate', 'soon'))$$,
  test.msproj('MS Project')), 'the target date is a date', 'VALIDATION_ERROR');
-- the lead of the project "MS Project" is not the lead of "MS Other"
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', 'MS X'))$$, test.msproj('MS Other')),
  'a Team Lead plans only the project they lead', 'FORBIDDEN');
select test.login('ms_lead2');
select test.check((ai_studio_milestone_save(jsonb_build_object('projectId', test.msproj('MS Other'), 'title', 'MS Other milestone')) ->> 'title') = 'MS Other milestone',
  'the other project''s lead plans theirs');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', 'MS X'))$$, test.msproj('MS Project')),
  'another Team Lead on the project cannot plan it', 'FORBIDDEN');
select test.login('ms_lead');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', 'MS X', 'dependsOnId', %L))$$,
  test.msproj('MS Project'), test.msms('MS Other milestone')), 'a milestone waits only for one of its own project', 'same project');
select test.login('ms_mem');
select test.must_fail(format($$select ai_studio_milestone_save(jsonb_build_object('projectId', %L, 'title', 'MS X'))$$, test.msproj('MS Project')),
  'a Team Member cannot plan', 'FORBIDDEN');
select test.login('ms_sales');
select test.must_fail(format($$select ai_studio_plan(%L)$$, test.msproj('MS Project')), 'another department reads no plan', 'FORBIDDEN');
select test.login('ms_out');
select test.must_fail(format($$select ai_studio_plan(%L)$$, test.msproj('MS Project')), 'a member who is not on the project gets "not found"', 'NOT_FOUND');

\echo '   sprints'
select test.login('ms_lead');
select test.check((ai_studio_sprint_save(jsonb_build_object('projectId', test.msproj('MS Project'), 'name', 'MS Sprint 1', 'goal', 'Ship the design',
                   'startDate', current_date, 'endDate', current_date + 13, 'capacityHours', 40)) ->> 'status') = 'PLANNED', 'the lead plans a sprint');
select test.check((ai_studio_sprint_save(jsonb_build_object('projectId', test.msproj('MS Project'), 'name', 'MS Sprint 2',
                   'startDate', current_date + 14, 'endDate', current_date + 27)) ->> 'status') = 'PLANNED', 'and the next one');
select test.must_fail(format($$select ai_studio_sprint_save(jsonb_build_object('projectId', %L, 'name', 'MS X', 'startDate', current_date, 'endDate', current_date - 1))$$,
  test.msproj('MS Project')), 'a sprint ends on or after its start', 'on or after its start');
select test.must_fail(format($$select ai_studio_sprint_save(jsonb_build_object('projectId', %L, 'name', 'MS X', 'startDate', current_date, 'endDate', current_date + 56))$$,
  test.msproj('MS Project')), 'a sprint lasts at most 8 weeks', 'at most 8 weeks');
select test.must_fail(format($$select ai_studio_sprint_save(jsonb_build_object('projectId', %L, 'name', 'MS X', 'startDate', current_date, 'endDate', current_date + 3, 'capacityHours', -1))$$,
  test.msproj('MS Project')), 'the capacity is not negative', 'capacity');
select test.must_fail(format($$select ai_studio_sprint_save(jsonb_build_object('projectId', %L, 'name', 'MS X', 'startDate', current_date))$$,
  test.msproj('MS Project')), 'a sprint has an end date', 'start and an end date');
select test.login('ms_lead2');
select test.must_fail(format($$select ai_studio_sprint_start(%L, %s)$$, test.mssp('MS Sprint 1'), test.msspv('MS Sprint 1')),
  'another Team Lead cannot start the sprint', 'FORBIDDEN');
select test.login('ms_lead');
select test.check((ai_studio_sprint_start(test.mssp('MS Sprint 1'), test.msspv('MS Sprint 1')) ->> 'status') = 'ACTIVE', 'the lead starts the sprint');
select test.must_fail(format($$select ai_studio_sprint_start(%L, %s)$$, test.mssp('MS Sprint 2'), test.msspv('MS Sprint 2')),
  'one running sprint per project', 'Another sprint of this project is running');
select test.must_fail(format($$select ai_studio_sprint_start(%L, %s)$$, test.mssp('MS Sprint 1'), test.msspv('MS Sprint 1')),
  'a running sprint does not start again', 'Only a planned sprint');

\echo '   a task''s plan'
select test.check((ai_studio_task_plan_set(test.mstask('MS T1'), jsonb_build_object('milestoneId', test.msms('MS Design done'), 'sprintId', test.mssp('MS Sprint 1'))) -> 'sprint' ->> 'name') = 'MS Sprint 1',
  'the lead puts a task in a milestone and the sprint');
select ai_studio_task_plan_set(test.mstask('MS T2'), jsonb_build_object('milestoneId', test.msms('MS Design done'), 'sprintId', test.mssp('MS Sprint 1')));
select ai_studio_task_plan_set(test.mstask('MS T3'), jsonb_build_object('sprintId', test.mssp('MS Sprint 1')));
select test.check((ai_studio_task_plan_set(test.mstask('MS T1'), jsonb_build_object('sprintId', test.mssp('MS Sprint 1'))) -> 'milestone' ->> 'title') = 'MS Design done',
  'the same plan again keeps the milestone');
reset role;
select test.check((select count(*) from ai_studio_task_updates where task_id = test.mstask('MS T1') and kind = 'EDITED' and details ? 'sprint' and details ? 'milestone') = 1,
  'the change is in the task''s history once (the same plan again adds nothing)');
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_TASK_PLANNED' and entity_id = test.mstask('MS T1')) = 1, 'and on the audit trail once');
set role authenticated;
select test.login('ms_lead');
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('milestoneId', %L))$$, test.mstask('MS T5'), test.msms('MS Other milestone')),
  'a milestone of another project is refused', 'task''s project');
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('sprintId', 'nope'))$$, test.mstask('MS T5')),
  'a malformed id is refused', 'malformed');
-- MS T4 was given by the other Team Lead to their own member: the project's lead cannot open it
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('sprintId', %L))$$, test.mstask('MS T4'), test.mssp('MS Sprint 1')),
  'the lead cannot plan a task they cannot open', 'NOT_FOUND');
select test.login('ms_lead2');
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('sprintId', %L))$$, test.mstask('MS T4'), test.mssp('MS Sprint 1')),
  'the Team Lead who gave it is not the project''s lead', 'FORBIDDEN');
select test.check((ai_studio_task_plan(test.mstask('MS T4')) ->> 'canPlan') = 'false', 'and their task window offers no plan');
select test.login('sa');
select test.check((ai_studio_task_plan_set(test.mstask('MS T4'), jsonb_build_object('milestoneId', test.msms('MS Design done'), 'sprintId', test.mssp('MS Sprint 1'))) ->> 'canPlan') = 'true',
  'the Managing Director plans any task');
select test.login('ms_mem');
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('sprintId', null))$$, test.mstask('MS T1')),
  'the assignee cannot change the plan', 'FORBIDDEN');
select test.check((ai_studio_task_plan(test.mstask('MS T1')) -> 'milestone' ->> 'title') = 'MS Design done'
                  and (ai_studio_task_plan(test.mstask('MS T1')) ->> 'canPlan') = 'false'
                  and jsonb_array_length(ai_studio_task_plan(test.mstask('MS T1')) -> 'sprints') = 0,
  'the assignee reads where the task is, without the choices');

\echo '   what the plan shows'
select test.check((ai_studio_plan(test.msproj('MS Project')) ->> 'canPlan') = 'false', 'a member reads the plan and cannot change it');
select test.check((test.msmilestone(ai_studio_plan(test.msproj('MS Project')), 'MS Design done') -> 'tasks' ->> 'total')::int = 3
                  and (test.msmilestone(ai_studio_plan(test.msproj('MS Project')), 'MS Design done') -> 'tasks' ->> 'hidden')::int = 1
                  and jsonb_array_length(test.msmilestone(ai_studio_plan(test.msproj('MS Project')), 'MS Design done') -> 'tasks' -> 'items') = 2,
  'the milestone counts three tasks and lists only the two the member may open');
select test.check(not exists (select 1 from jsonb_array_elements(test.msmilestone(ai_studio_plan(test.msproj('MS Project')), 'MS Design done') -> 'tasks' -> 'items') x
                               where x ->> 'title' = 'MS T4'), 'the other team''s task is never named');
select test.check((test.msmilestone(ai_studio_plan(test.msproj('MS Project')), 'MS Design done') ->> 'late') = 'true', 'a milestone past its target date is late');
select test.check(jsonb_array_length(ai_studio_plan(test.msproj('MS Project')) -> 'people') = 0, 'only a planner gets the list of people');
select test.login('ms_lead');
select test.check((ai_studio_plan(test.msproj('MS Project')) ->> 'canPlan') = 'true'
                  and jsonb_array_length(ai_studio_plan(test.msproj('MS Project')) -> 'people') > 0, 'the lead reads the plan with the people to choose from');
select test.check((test.mssprint(ai_studio_plan(test.msproj('MS Project')), 'MS Sprint 1') -> 'tasks' ->> 'estimatedShare')::int = 100
                  and (test.mssprint(ai_studio_plan(test.msproj('MS Project')), 'MS Sprint 1') -> 'tasks' ->> 'estimateHours')::numeric = 15,
  'the sprint adds up the estimates of all its tasks (6 + 4 + 2 + 3 hours)');
select test.check((test.mssprint(ai_studio_plan(test.msproj('MS Project')), 'MS Sprint 1') ->> 'status') = 'ACTIVE'
                  and (ai_studio_plan(test.msproj('MS Project')) -> 'sprints' -> 0 ->> 'name') = 'MS Sprint 1', 'the running sprint comes first');

\echo '   marking a milestone done'
select test.must_fail(format($$select ai_studio_milestone_set_status(%L, 'DONE', %s, null)$$, test.msms('MS Design done'), test.msmsv('MS Design done')),
  'not done while its tasks are open', '3 tasks of this milestone are not finished');
select test.must_fail(format($$select ai_studio_milestone_set_status(%L, 'DONE', %s, 'short')$$, test.msms('MS Design done'), test.msmsv('MS Design done')),
  'a reason is at least 10 characters', 'at least 10 characters');
select test.must_fail(format($$select ai_studio_milestone_set_status(%L, 'FINISHED', %s, null)$$, test.msms('MS Design done'), test.msmsv('MS Design done')),
  'an unknown status is refused', 'Unknown milestone status');
select test.check((ai_studio_milestone_set_status(test.msms('MS Design done'), 'DONE', test.msmsv('MS Design done'), 'The client approved the design in the meeting') ->> 'overrideReason')
                  = 'The client approved the design in the meeting', 'with a reason it is done anyway');
reset role;
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_MILESTONE_DONE_OVERRIDE' and entity_id = test.msms('MS Design done')
                    and (metadata ->> 'openTasks')::int = 3) = 1, 'the override is on the audit trail with the open tasks');
set role authenticated;
select test.login('ms_lead');
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('milestoneId', %L))$$, test.mstask('MS T5'), test.msms('MS Design done')),
  'no task goes into a milestone that is done', 'reopen it first');
select test.check((ai_studio_milestone_set_status(test.msms('MS Design done'), 'OPEN', test.msmsv('MS Design done'), null) ->> 'overrideReason') is null,
  'reopened, the reason is cleared');
-- every task finished: T1 and T2 done, T4 cancelled
reset role;
update ai_studio_tasks set dev_stage = 'DONE', progress = 100 where id in (test.mstask('MS T1'), test.mstask('MS T2'));
update ai_studio_tasks set dev_stage = 'CANCELLED' where id = test.mstask('MS T4');
set role authenticated;
select test.login('ms_lead');
select test.check((ai_studio_milestone_set_status(test.msms('MS Design done'), 'DONE', test.msmsv('MS Design done'), null) ->> 'overrideReason') is null,
  'with every task completed or cancelled it is done without a reason');
reset role;
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_MILESTONE_DONE' and entity_id = test.msms('MS Design done')) = 1, 'and audited as done');
update ai_studio_tasks set dev_stage = 'IN_DEVELOPMENT', progress = 50 where id = test.mstask('MS T2');
set role authenticated;
select test.login('ms_lead');
select test.must_fail(format($$select ai_studio_milestone_set_status(%L, 'DONE', %s, null)$$, test.msms('MS Build done'), test.msmsv('MS Build done') - 1),
  'a status change on an older version is refused', 'CONFLICT');
select ai_studio_milestone_set_status(test.msms('MS Design done'), 'OPEN', test.msmsv('MS Design done'), null);
select test.must_fail(format($$select ai_studio_milestone_set_status(%L, 'DONE', %s, null)$$, test.msms('MS Build done'), test.msmsv('MS Build done')),
  'not done while the milestone it waits for is open', 'waits for is not done');

\echo '   closing a sprint'
-- in the sprint: T1 done (6 h), T2 open (4 h), T3 open (2 h), T4 cancelled (3 h)
reset role;
update ai_studio_tasks set dev_stage = 'IN_DEVELOPMENT', progress = 30 where id = test.mstask('MS T3');
insert into ai_studio_task_blockers (task_id, category, description, raised_by) values (test.mstask('MS T3'), 'ACCESS', 'No access to the server', test.id('ms_mem'));
set role authenticated;
select test.login('ms_lead');
select test.check((test.mssprint(ai_studio_plan(test.msproj('MS Project')), 'MS Sprint 1') -> 'tasks' ->> 'blocked')::int = 1, 'a task with an open blocker is counted as blocked');
select test.login('ms_lead');
select test.must_fail(format($$select ai_studio_sprint_close(%L, %s, %L, null)$$, test.mssp('MS Sprint 1'), test.msspv('MS Sprint 1'), test.mssp('MS Sprint 1')),
  'unfinished tasks move only to a planned sprint', 'planned sprint of the same project');
select test.must_fail(format($$select ai_studio_sprint_close(%L, %s, null, null)$$, test.mssp('MS Sprint 2'), test.msspv('MS Sprint 2')),
  'only a running sprint is closed', 'Only a running sprint');
select test.check((ai_studio_sprint_close(test.mssp('MS Sprint 1'), test.msspv('MS Sprint 1'), test.mssp('MS Sprint 2'), 'Estimates were low') -> 'summary')
                  @> '{"total": 3, "done": 1, "cancelled": 1, "carried": 2, "blocked": 1, "committedHours": 12, "doneHours": 6, "capacityHours": 40}'::jsonb,
  'closing freezes the numbers: 3 tasks, 1 done, 1 cancelled, 2 carried over (1 blocked), 12 of the 40 hours committed, 6 done');
reset role;
select test.check((select count(*) from ai_studio_tasks where sprint_id = test.mssp('MS Sprint 2') and carried_over_from = test.mssp('MS Sprint 1')) = 2,
  'the unfinished tasks are in the next sprint and remember where they came from');
select test.check((select sprint_id from ai_studio_tasks where id = test.mstask('MS T1')) = test.mssp('MS Sprint 1')
                  and (select sprint_id from ai_studio_tasks where id = test.mstask('MS T4')) = test.mssp('MS Sprint 1'),
  'the done and the cancelled tasks stay in the closed sprint');
select test.check((select count(*) from ai_studio_task_updates where task_id = test.mstask('MS T2') and details -> 'sprint' ->> 'carried' = 'true'
                    and details -> 'sprint' ->> 'to' = 'MS Sprint 2') = 1, 'each carried task''s history says so');
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_SPRINT_CLOSED' and entity_id = test.mssp('MS Sprint 1')) = 1, 'the close is audited');
select test.check((select retro_notes from ai_studio_sprints where id = test.mssp('MS Sprint 1')) = 'Estimates were low', 'with its retrospective notes');
set role authenticated;
select test.login('ms_lead');
select test.check((test.mssprint(ai_studio_plan(test.msproj('MS Project')), 'MS Sprint 2') ->> 'carriedIn')::int = 2, 'the next sprint shows two tasks carried in');
select test.must_fail(format($$select ai_studio_task_plan_set(%L, jsonb_build_object('sprintId', %L))$$, test.mstask('MS T5'), test.mssp('MS Sprint 1')),
  'no task goes into a closed sprint', 'That sprint is closed');
select test.check((ai_studio_sprint_save(jsonb_build_object('id', test.mssp('MS Sprint 1'), 'version', test.msspv('MS Sprint 1'), 'name', 'Renamed',
                   'startDate', current_date - 30, 'endDate', current_date - 20, 'retroNotes', 'Estimates were low; fix the template')) ->> 'name') = 'MS Sprint 1',
  'a closed sprint keeps its name and dates; only its notes change');
select test.check((ai_studio_sprint_start(test.mssp('MS Sprint 2'), test.msspv('MS Sprint 2')) ->> 'status') = 'ACTIVE', 'the next sprint starts');
select test.check((ai_studio_sprint_close(test.mssp('MS Sprint 2'), test.msspv('MS Sprint 2'), null, null) -> 'summary' ->> 'carried')::int = 2, 'and closes, its open tasks out of any sprint');
reset role;
select test.check((select count(*) from ai_studio_tasks where id in (test.mstask('MS T2'), test.mstask('MS T3')) and sprint_id is null
                    and carried_over_from = test.mssp('MS Sprint 2')) = 2, 'they are in no sprint, carried over from the second');

\echo '   access'
select test.check(not has_function_privilege('anon', 'public.ai_studio_plan(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_milestone_save(jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_sprint_close(uuid, integer, uuid, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_plan_set(uuid, jsonb)', 'execute'), 'nothing is callable without signing in');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_milestones', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_sprints', 'select'), 'milestones and sprints are read only through their functions');
select test.check((select relrowsecurity from pg_class where oid = 'public.ai_studio_milestones'::regclass)
              and (select relrowsecurity from pg_class where oid = 'public.ai_studio_sprints'::regclass), 'row-level security is on');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'MS %';
delete from ai_studio_sprints where project_id in (select id from ai_studio_projects where name like 'MS %');
delete from ai_studio_milestones where project_id in (select id from ai_studio_projects where name like 'MS %');
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'MS %');
delete from ai_studio_projects where name like 'MS %';
delete from auth.users where email like 'ms.%@example.com';
delete from test.users where name like 'ms\_%';
\echo '=== AI STUDIO PHASE 4A MILESTONES AND SPRINTS TESTS PASSED ==='
