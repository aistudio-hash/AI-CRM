-- =============================================================================
-- AI Studio developer management, Phase 8a (migration 20270415002300): cancelled tasks (plan §9.1, §9.2; D14).
--  - who cancels (the person who gave the task, the assignee's Team Lead, the Department Head, the Managing Director; never the assignee,
--    another Team Lead or a member) and restores; a reason; not a completed task, one with open subtasks or one in an undeployed release;
--  - what it does: the status and stage, the history line, the audit entry, who is told (the assignee, the giver, the dependants);
--  - a cancelled task cannot change, whichever function tries (task, history, checklist, people, links, subtasks);
--  - it is left out of the lists, the counts, the workload and AI Studio's performance; a daily report may still name it on an earlier date;
--  - restoring brings back the stage it had (on hold again if it was);
--  - the same request again is done once; privileges.
-- Own people, project and tasks; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 8a: cancelled tasks'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415002300_ai_studio_cancelled_tasks.sql
\i supabase/migrations/20270415002300_ai_studio_cancelled_tasks.sql

delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'CX %');
delete from ai_studio_tasks where title like 'CX %' and parent_task_id is not null;
delete from ai_studio_tasks where title like 'CX %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'CX %');
delete from ai_studio_projects where name like 'CX %';
delete from auth.users where email like 'cx.%@example.com';
delete from test.users where name like 'cx\_%';

create or replace function test.cxmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'cx.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'CX ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.cxmk('cx_lead', 'TEAM_HEAD'), test.cxmk('cx_mem', 'TEAM_MEMBER'), test.cxmk('cx_lead2', 'TEAM_HEAD'), test.cxmk('cx_mem2', 'TEAM_MEMBER');
update profiles set manager_id = test.id('cx_lead') where id = test.id('cx_mem');
update profiles set manager_id = test.id('cx_lead2') where id = test.id('cx_mem2');
insert into ai_studio_projects (name, code, lead_id) values ('CX Project', 'CXP', test.id('cx_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'CX Project' and u.name in ('cx_lead', 'cx_mem', 'cx_lead2', 'cx_mem2');

create or replace function test.cxproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'CX Project' $$;
create or replace function test.cxid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.cxt(p_title text) returns public.ai_studio_tasks language sql security definer as $$ select * from public.ai_studio_tasks where title = p_title $$;
create or replace function test.cxtold(p_title text, p_who text, p_type text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications n where n.recipient_id = test.id(p_who) and n.type = p_type and n.entity_id = test.cxid(p_title) $$;
create or replace function test.cxtold_any(p_who text, p_type text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications n where n.recipient_id = test.id(p_who) and n.type = p_type $$;
create or replace function test.cxcancel(p_title text, p_reason text default 'Not needed any more', p_req text default null) returns jsonb language sql as $$
  select ai_studio_task_cancel(test.cxid(p_title), p_reason, null, p_req) $$;
create or replace function test.cxmine(p_status text default null) returns text language sql as $$
  select coalesce(string_agg(x ->> 'title', ',' order by x ->> 'title'), '')
    from jsonb_array_elements(ai_studio_tasks_page('mine', test.cxproj(), p_status, null, 1, 50, null) -> 'items') x $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- the member's tasks: a typed one in development, one on hold (untyped), one completed, a parent with a subtask, one waiting on another,
-- one ready for release; the second member's task (another Team Lead's team)
insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, due_date, created_at, completed_at)
select test.cxproj(), t.title, t.typ, t.stage, 'HIGH', test.id(t.giver), test.id(t.who), t.status, t.progress, current_date - 2, now() - interval '5 days', t.done
  from (values ('CX Login', 'FEATURE', 'IN_DEVELOPMENT', 'IN_PROGRESS', 40, 'cx_mem', 'cx_lead', null::timestamptz),
               ('CX Paused', null, 'IN_DEVELOPMENT', 'ON_HOLD', 20, 'cx_mem', 'cx_lead', null::timestamptz),
               ('CX Done', 'FEATURE', 'DONE', 'COMPLETED', 100, 'cx_mem', 'cx_lead', now() - interval '1 day'),
               ('CX Parent', 'FEATURE', 'ASSIGNED', 'ASSIGNED', 0, 'cx_mem', 'cx_lead', null::timestamptz),
               ('CX Waits', 'FEATURE', 'ASSIGNED', 'ASSIGNED', 0, 'cx_mem', 'cx_lead', null::timestamptz),
               ('CX Release', 'FEATURE', 'READY_FOR_RELEASE', 'IN_PROGRESS', 90, 'cx_mem', 'cx_lead', null::timestamptz),
               ('CX Other', 'FEATURE', 'ASSIGNED', 'ASSIGNED', 0, 'cx_mem2', 'cx_lead2', null::timestamptz))
       t(title, typ, stage, status, progress, who, giver, done);
insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, parent_task_id)
values (test.cxproj(), 'CX Child', 'FEATURE', 'ASSIGNED', 'MEDIUM', test.id('cx_lead'), test.id('cx_mem'), 'ASSIGNED', 0, test.cxid('CX Parent'));
-- "CX Waits" waits for "CX Login"
insert into ai_studio_task_links (from_task, to_task, kind, created_by) values (test.cxid('CX Waits'), test.cxid('CX Login'), 'DEPENDS_ON', test.id('cx_lead'));

\echo '   who may cancel'
select test.login('cx_mem');
select test.must_fail($$select test.cxcancel('CX Login')$$, 'the assignee cannot cancel their own task', 'FORBIDDEN');
select test.login('cx_lead2');
select test.must_fail($$select test.cxcancel('CX Login')$$, 'another Team Lead cannot', 'NOT_FOUND');
select test.login('cx_lead');
select test.must_fail($$select test.cxcancel('CX Login', '  ')$$, 'a reason is required', 'VALIDATION_ERROR: Say why');
select test.must_fail($$select test.cxcancel('CX Done')$$, 'a completed task is not cancelled', 'CONFLICT: A completed task is not cancelled');
select test.must_fail($$select test.cxcancel('CX Parent')$$, 'nor a task with an open subtask', 'CONFLICT: This task has 1 open subtask');
select test.must_fail($$select ai_studio_task_cancel(test.cxid('CX Login'), 'Not needed', 999)$$, 'nor from an older version', 'CONFLICT: Someone changed this task');

\echo '   cancelling'
select test.check((test.cxcancel('CX Login', 'The client dropped this screen', 'cx-cancel-0001') ->> 'status') = 'CANCELLED', 'the giver cancels it with a reason');
reset role;
select test.check((test.cxt('CX Login')).dev_stage = 'CANCELLED' and (test.cxt('CX Login')).cancel_reason = 'The client dropped this screen'
                  and (test.cxt('CX Login')).cancelled_by = test.id('cx_lead') and (test.cxt('CX Login')).cancelled_at is not null,
  'the stage, the reason, who and when are kept');
select test.check((select count(*) from ai_studio_task_updates u where u.task_id = test.cxid('CX Login') and u.kind = 'CANCELLED'
                     and u.stage_from = 'IN_DEVELOPMENT' and u.stage_to = 'CANCELLED' and u.note = 'The client dropped this screen'
                     and u.details ->> 'fromStatus' = 'IN_PROGRESS') = 1, 'one history line: from which stage and status, with the reason');
select test.check((select count(*) from audit_logs a where a.action = 'AI_STUDIO_TASK_CANCELLED' and a.entity_id = test.cxid('CX Login')) = 1, 'it is audited');
select test.check(test.cxtold('CX Login', 'cx_mem', 'AI_STUDIO_TASK_CANCELLED') = 1 and test.cxtold('CX Login', 'cx_lead', 'AI_STUDIO_TASK_CANCELLED') = 0,
  'the assignee is told; not the person who cancelled it');
select test.login('cx_lead');
select test.check((test.cxcancel('CX Login', 'The client dropped this screen', 'cx-cancel-0001') ->> 'duplicate')::boolean, 'the same request again is done once');
select test.must_fail($$select test.cxcancel('CX Login')$$, 'a cancelled task is not cancelled again', 'CONFLICT: This task is already cancelled');
reset role;
select test.check((select count(*) from ai_studio_task_updates u where u.task_id = test.cxid('CX Login') and u.kind = 'CANCELLED') = 1, 'still one history line');

\echo '   nothing changes on a cancelled task'
select test.login('cx_mem');
select test.must_fail($$select ai_studio_task_update(test.cxid('CX Login'), 'IN_PROGRESS', 50, 'More work', null)$$, 'no progress', 'CONFLICT: This task was cancelled');
select test.must_fail($$select ai_studio_task_note(test.cxid('CX Login'), 'A note', null)$$, 'no note', 'CONFLICT: This task was cancelled|FORBIDDEN');
select test.must_fail($$select ai_studio_checklist_add(test.cxid('CX Login'), 'One more step')$$, 'no checklist item', 'CONFLICT: This task was cancelled|FORBIDDEN');
select test.must_fail($$select ai_studio_task_move(test.cxid('CX Login'), 'CODE_REVIEW', null, null, null)$$, 'no stage move', 'VALIDATION_ERROR');
select test.login('cx_lead');
select test.must_fail($$select ai_studio_task_edit(test.cxid('CX Login'), 'CX Login again', null, 'LOW', null)$$, 'the giver does not edit it', 'CONFLICT|FORBIDDEN');
select test.must_fail($$select ai_studio_task_people_add(test.cxid('CX Login'), test.id('cx_lead'), 'REVIEWER')$$, 'nor adds people', 'CONFLICT|FORBIDDEN');
select test.must_fail($$select ai_studio_subtask_create(test.cxid('CX Login'), '{"title": "CX Sub", "assigneeId": null}'::jsonb)$$, 'nor a subtask', 'CONFLICT|FORBIDDEN');
reset role;
select test.must_fail($$update ai_studio_tasks set progress = 70 where title = 'CX Login'$$, 'not even a direct change', 'CONFLICT: This task was cancelled');
select test.must_fail($$insert into ai_studio_task_links (from_task, to_task, kind, created_by) values (test.cxid('CX Other'), test.cxid('CX Login'), 'RELATES_TO', test.id('cx_lead'))$$,
  'nothing new is linked to it', 'CONFLICT: This task was cancelled');
select test.check((select count(*) from (select 1 from ai_studio_tasks where title = 'CX Login' and progress = 40) x) = 1, 'it is kept as it was');

\echo '   left out of the lists and counts'
select test.login('cx_mem');
select test.check(test.cxmine() not like '%CX Login%' and test.cxmine() like '%CX Paused%', 'the member''s list leaves it out');
select test.check(test.cxmine('CANCELLED') = 'CX Login', 'the Cancelled filter shows it');
select test.check(test.cxmine('OVERDUE') not like '%CX Login%' and test.cxmine('OPEN') not like '%CX Login%', 'it is neither open nor overdue');
select test.check(((ai_studio_task_get(test.cxid('CX Waits')) -> 'links' ->> 'waitingOpen')::integer) = 0, 'a task that waited for it waits no more');
select test.check(test.cxtold('CX Waits', 'cx_mem', 'AI_STUDIO_TASK_CANCELLED') = 0, 'its assignee, already told as the assignee of the cancelled task, is not told twice');
reset role;
select test.check((private.ai_studio_workload(test.id('cx_mem')) ->> 'active')::integer = 5, 'the workload counts the five open tasks, not the cancelled one');
select test.login('cx_lead');
select test.check((select (p ->> 'openTasks')::integer from jsonb_array_elements(to_jsonb(ai_studio_people())) p where p ->> 'id' = test.id('cx_mem')::text) = 5,
  'the people page counts five open tasks');
select test.check((select (x -> 'tasks' ->> 'total')::integer from jsonb_array_elements(ai_studio_projects_list()) x where x ->> 'id' = test.cxproj()::text) = 6,
  'the project counts the six tasks the Team Lead sees, not the cancelled one (seven without the other team''s)');
select test.login('cx_mem');
select test.check((ai_studio_home() -> 'counts' ->> 'overdue')::integer = (select count(*) from ai_studio_tasks t where t.assignee_id = test.id('cx_mem') and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < private.ai_studio_today()),
  'home: the overdue count leaves it out');
select test.login('cx_lead');
select test.check((select count(*) from jsonb_array_elements(performance_member_work(test.id('cx_mem'), current_date - 30, current_date + 30) -> 'tasks') x where x ->> 'title' = 'CX Login') = 0
                  and jsonb_array_length(performance_member_work(test.id('cx_mem'), current_date - 30, current_date + 30) -> 'tasks') = 6,
  'AI Studio''s performance leaves it out (D14)');
reset role;
select test.check((private.perf2_member_ai(test.id('cx_mem'), current_date - 30, current_date + 30, current_date) -> 'tasks' ->> 'total')::integer = 6,
  'and so does the score: six tasks, not seven');

\echo '   a daily report'
select test.login('cx_mem');
select test.check(exists (select 1 from jsonb_array_elements(ai_studio_daily_report_options(private.ai_studio_today()) -> 'tasks') x where x ->> 'title' = 'CX Login'),
  'the day it was cancelled, the report may still name it');
reset role;
update ai_studio_tasks set cancelled_at = now() - interval '2 days' where title = 'CX Login';   -- as if cancelled two days ago
select test.login('cx_mem');
select test.check(not exists (select 1 from jsonb_array_elements(ai_studio_daily_report_options(private.ai_studio_today()) -> 'tasks') x where x ->> 'title' = 'CX Login')
                  and exists (select 1 from jsonb_array_elements(ai_studio_daily_report_options(private.ai_studio_today() - 3) -> 'tasks') x where x ->> 'title' = 'CX Login'),
  'a later day not; an earlier day still');
reset role;
update ai_studio_tasks set cancelled_at = now() where title = 'CX Login';
select test.login('cx_mem');

\echo '   the task window'
select test.check((ai_studio_task_get(test.cxid('CX Login')) ->> 'canUpdate')::boolean = false and (ai_studio_task_get(test.cxid('CX Login')) ->> 'canRestore')::boolean = false
                  and ai_studio_task_get(test.cxid('CX Login')) -> 'cancelled' ->> 'reason' = 'The client dropped this screen',
  'the assignee reads why, and is offered nothing');
select test.login('cx_lead');
select test.check((ai_studio_task_get(test.cxid('CX Login')) ->> 'canRestore')::boolean and not (ai_studio_task_get(test.cxid('CX Login')) ->> 'canEdit')::boolean
                  and ai_studio_task_get(test.cxid('CX Login')) -> 'nextStages' = '[]'::jsonb and ai_studio_task_get(test.cxid('CX Login')) -> 'cancelled' ->> 'byName' = 'CX Lead',
  'the giver is offered only restoring');
select test.check((ai_studio_task_get(test.cxid('CX Paused')) ->> 'canCancel')::boolean and not (ai_studio_task_get(test.cxid('CX Done')) ->> 'canCancel')::boolean,
  'an open task offers cancelling; a completed one not');

\echo '   a release and the Managing Director'
reset role;
insert into ai_studio_releases (project_id, version, environment, status, created_by) values (test.cxproj(), 'CX 1.0', 'PRODUCTION', 'PLANNED', test.id('cx_lead'));
insert into ai_studio_release_items (release_id, task_id, added_by)
select r.id, test.cxid('CX Release'), test.id('cx_lead') from ai_studio_releases r where r.version = 'CX 1.0';
select test.login('cx_lead');
select test.must_fail($$select test.cxcancel('CX Release')$$, 'a task in a release that is not deployed is not cancelled', 'CONFLICT: This task is in release CX 1.0');
select test.login('sa');
select test.check((test.cxcancel('CX Paused', 'Merged into the login work') ->> 'status') = 'CANCELLED', 'the Managing Director cancels another task');
reset role;
select test.check(test.cxtold('CX Paused', 'cx_lead', 'AI_STUDIO_TASK_CANCELLED') = 1 and test.cxtold('CX Paused', 'cx_mem', 'AI_STUDIO_TASK_CANCELLED') = 1,
  'the assignee and the person who gave it are told');

\echo '   restoring'
select test.login('cx_mem');
select test.must_fail($$select ai_studio_task_restore(test.cxid('CX Login'), null, null)$$, 'the assignee cannot restore it', 'FORBIDDEN');
select test.login('cx_lead');
select test.must_fail($$select ai_studio_task_restore(test.cxid('CX Other'), null, null)$$, 'a task of another team is not found', 'NOT_FOUND');
select test.must_fail($$select ai_studio_task_restore(test.cxid('CX Done'), null, null)$$, 'a task that is not cancelled is not restored', 'CONFLICT: This task is not cancelled');
select test.check((ai_studio_task_restore(test.cxid('CX Login'), 'The client wants it after all', null) ->> 'status') = 'IN_PROGRESS', 'the giver restores it');
reset role;
select test.check((test.cxt('CX Login')).dev_stage = 'IN_DEVELOPMENT' and (test.cxt('CX Login')).cancelled_at is null and (test.cxt('CX Login')).cancel_reason is null,
  'to the stage it had, the cancellation cleared');
select test.check((select count(*) from ai_studio_task_updates u where u.task_id = test.cxid('CX Login') and u.kind = 'CANCELLED') = 2
                  and (select u.details ->> 'action' from ai_studio_task_updates u where u.task_id = test.cxid('CX Login') order by u.seq desc limit 1) = 'RESTORED',
  'the history keeps both');
select test.check(test.cxtold('CX Login', 'cx_mem', 'AI_STUDIO_TASK_RESTORED') = 1, 'the assignee is told');
select test.login('sa');
select test.check((ai_studio_task_restore(test.cxid('CX Paused'), null, null) ->> 'status') = 'ON_HOLD', 'a task that was on hold is on hold again');
select test.login('cx_mem');
select test.check((ai_studio_task_update(test.cxid('CX Login'), 'IN_PROGRESS', 60, 'Back on it', null) ->> 'progress')::integer = 60, 'and it can be worked on again');

\echo '   a backlog item and a subtask'
reset role;
insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress)
values (test.cxproj(), 'CX Idea', 'FEATURE', 'BACKLOG', 'LOW', test.id('cx_lead'), null, 'ASSIGNED', 0);
select test.login('cx_lead');
select test.check((test.cxcancel('CX Idea', 'Out of scope') ->> 'status') = 'CANCELLED', 'a backlog item without an assignee is cancelled');
select test.check((ai_studio_task_restore(test.cxid('CX Idea'), null, null) ->> 'status') = 'ASSIGNED', 'and restored to the backlog');
reset role;
select test.check((test.cxt('CX Idea')).dev_stage = 'BACKLOG', 'its stage is Backlog again');
select test.login('cx_lead');
select test.check((test.cxcancel('CX Child', 'Not needed') ->> 'status') = 'CANCELLED', 'the subtask is cancelled');
select test.check((test.cxcancel('CX Parent', 'Not needed') ->> 'status') = 'CANCELLED', 'then its parent may be');

\echo '   the progress form still does not complete a typed task (the sign-off of 20270414001600 is kept)'
reset role;
-- a type whose rule needs no approver is the case 20270414000300's body let through; the rule is put back below
update ai_studio_task_type_rules set needs_approval = false where task_type = 'DOCUMENTATION';
insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress)
values (test.cxproj(), 'CX Notes', 'DOCUMENTATION', 'IN_DEVELOPMENT', 'LOW', test.id('cx_lead'), test.id('cx_mem'), 'IN_PROGRESS', 50);
select test.login('cx_mem');
select test.must_fail($$select ai_studio_task_update(test.cxid('CX Notes'), 'COMPLETED', 100, 'Written')$$,
                      'a type without an approver is not completed from the progress form either', 'completed through its sign-off');
reset role;
update ai_studio_task_type_rules set needs_approval = true where task_type = 'DOCUMENTATION';
select test.check((test.cxt('CX Notes')).status = 'IN_PROGRESS', 'the task is unchanged');

\echo '   access'
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_cancel(uuid, text, integer, text)', 'execute')
                  and not has_function_privilege('anon', 'public.ai_studio_task_restore(uuid, text, integer)', 'execute'), 'not for visitors');
select test.check(has_function_privilege('authenticated', 'public.ai_studio_task_cancel(uuid, text, integer, text)', 'execute'), 'for signed-in people (the function decides)');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'CX %');
delete from ai_studio_tasks where title like 'CX %' and parent_task_id is not null;
delete from ai_studio_tasks where title like 'CX %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'CX %');
delete from ai_studio_projects where name like 'CX %';
delete from auth.users where email like 'cx.%@example.com';
delete from test.users where name like 'cx\_%';
select set_config('ai_studio.task_cancel', '', false);
\echo '=== AI STUDIO PHASE 8A CANCELLED TASKS TESTS PASSED ==='
