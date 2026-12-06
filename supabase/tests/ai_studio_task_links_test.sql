-- =============================================================================
-- AI Studio developer management, Phase 2d (migration 20270414000500): dependencies between tasks and subtasks.
--  - the assignee of a waiting task, or the Team Lead who may change both, links two tasks; a link once per pair and kind; never to itself;
--  - a dependency that would go in a circle is refused (directly and through others);
--  - completing a task tells the assignees of the open tasks that wait for it, once;
--  - subtasks: one level deep, in the parent's project, every rule of giving a task, one per request key; moving a task under a parent;
--  - the window shows only the linked tasks and subtasks the caller may open (the others are counted);
--  - refusals for other teams and other departments; history and audit.
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 2d: dependencies and subtasks'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414000500_ai_studio_task_links.sql
\i supabase/migrations/20270414000500_ai_studio_task_links.sql

delete from ai_studio_tasks where title like 'TL %' and parent_task_id is not null;
delete from ai_studio_tasks where title like 'TL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TL %');
delete from ai_studio_projects where name like 'TL %';
delete from auth.users where email like 'tl.%@example.com';
delete from test.users where name like 'tl\_%';

create or replace function test.tlmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'tl.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TL ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.tlmk('tl_lead', 'TEAM_HEAD'), test.tlmk('tl_lead2', 'TEAM_HEAD'), test.tlmk('tl_mem', 'TEAM_MEMBER'), test.tlmk('tl_dev', 'TEAM_MEMBER'),
       test.tlmk('tl_other', 'TEAM_MEMBER'), test.tlmk('tl_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('tl_lead') where id in (test.id('tl_mem'), test.id('tl_dev'));
update profiles set manager_id = test.id('tl_lead2') where id = test.id('tl_other');
insert into ai_studio_projects (name, code) values ('TL Project', 'TLP'), ('TL Second', 'TLS');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name in ('TL Project', 'TL Second') and u.name in ('tl_lead', 'tl_mem', 'tl_dev');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'TL Project' and u.name in ('tl_lead2', 'tl_other');
create or replace function test.tltask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.tlkey(p_title text) returns text language sql security definer as $$ select task_key from public.ai_studio_tasks where title = p_title $$;
create or replace function test.tlget(p_title text) returns jsonb language sql as $$ select ai_studio_task_get(test.tltask(p_title)) $$;
create or replace function test.tllink(p_from text, p_kind text) returns uuid language sql security definer as $$
  select l.id from public.ai_studio_task_links l join public.ai_studio_tasks t on t.id = l.from_task where t.title = p_from and l.kind = p_kind limit 1 $$;
create or replace function test.tlproj(p_name text) returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
create or replace function test.tlnew(p_title text, p_who text, p_project text default 'TL Project') returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.tlproj(p_project), 'assigneeId', test.id(p_who),
                                                   'title', p_title, 'taskType', 'RESEARCH')) ->> 'id')::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
select test.login('tl_lead');
select test.tlnew('TL A', 'tl_mem'), test.tlnew('TL A2', 'tl_mem'), test.tlnew('TL B', 'tl_dev'), test.tlnew('TL C', 'tl_dev'), test.tlnew('TL Other', 'tl_mem', 'TL Second');
select test.login('tl_lead2');
select test.tlnew('TL Hidden', 'tl_other');

\echo '   linking'
select test.login('tl_mem');
select test.check((ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL A2'), 'DEPENDS_ON') ->> 'duplicate') = 'false', 'the assignee says their task waits for another (by its ID)');
select test.check((ai_studio_task_link(test.tltask('TL A'), lower(test.tlkey('TL A2')), 'DEPENDS_ON') ->> 'duplicate') = 'true', 'the same link again is one link');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL A'), 'RELATES_TO')$$, 'never to itself', 'cannot be linked to itself');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL A2'), 'BLOCKS')$$, 'an unknown kind is refused', 'Choose how the tasks are linked');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL B'), 'DEPENDS_ON')$$, 'a task the assignee cannot open is not found', 'NOT_FOUND');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL Hidden'), 'RELATES_TO')$$, 'nor another team''s task', 'NOT_FOUND');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A'), 'TLP-99999', 'RELATES_TO')$$, 'nor a task that does not exist', 'NOT_FOUND');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A2'), test.tlkey('TL A'), 'DEPENDS_ON')$$, 'a dependency back is a circle', 'would go in a circle');
select test.login('tl_dev');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL B'), test.tlkey('TL A'), 'RELATES_TO')$$, 'another member cannot see the first task', 'NOT_FOUND');
select test.login('tl_lead');
select test.check((ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL B'), 'DEPENDS_ON') ->> 'duplicate') = 'false', 'the Team Lead links two tasks they may change');
select test.check((ai_studio_task_link(test.tltask('TL B'), test.tlkey('TL C'), 'DEPENDS_ON') ->> 'duplicate') = 'false', 'and another');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL B'), test.tlkey('TL A'), 'DEPENDS_ON')$$, 'a dependency back is refused for them too', 'would go in a circle');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL C'), test.tlkey('TL A'), 'DEPENDS_ON')$$, 'a longer circle is refused too', 'would go in a circle');
select test.check((ai_studio_task_link(test.tltask('TL C'), test.tlkey('TL A'), 'RELATES_TO') ->> 'duplicate') = 'false', 'a related link is never a circle');
select test.check((test.tlget('TL A') -> 'links' ->> 'waitingOpen')::int = 2
                  and exists (select 1 from jsonb_array_elements(test.tlget('TL B') -> 'links' -> 'items') x where x ->> 'kind' = 'DEPENDS_ON' and x ->> 'direction' = 'IN'),
  'A waits for two tasks, and B shows that A waits for it');
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('tl_dev') and type = 'AI_STUDIO_TASK_DEPENDENCY') = 1,
  'the assignee of the task waited for is told (once)');
select test.check((select count(*) from audit_logs where entity_id = test.tltask('TL A') and action = 'AI_STUDIO_TASK_LINKED') = 2, 'a link is on the audit trail');
set role authenticated;
select test.login('tl_lead2');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL Hidden'), test.tlkey('TL A'), 'RELATES_TO')$$, 'another Team Lead cannot link to a task they cannot open', 'NOT_FOUND');
select test.login('tl_sales');
select test.must_fail($$select ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL B'), 'RELATES_TO')$$, 'another department is refused', 'FORBIDDEN');

\echo '   what the window shows'
reset role;
-- a link to a task the member cannot open: made by the Super Admin
select set_config('request.jwt.claims', '', false);
set role authenticated;
select test.login('sa');
select ai_studio_task_link(test.tltask('TL A'), test.tlkey('TL Hidden'), 'RELATES_TO');
select test.login('tl_mem');
select test.check((test.tlget('TL A') -> 'links' ->> 'hidden')::int = 3
                  and not exists (select 1 from jsonb_array_elements(test.tlget('TL A') -> 'links' -> 'items') x where x -> 'task' ->> 'title' = 'TL Hidden'),
  'the linked tasks the person cannot open (B, C and the other team''s) are counted, never named');

\echo '   completing a task tells who waits for it'
select test.login('tl_dev');
select ai_studio_task_move(test.tltask('TL C'), 'IN_DEVELOPMENT');
select test.login('tl_lead');
select ai_studio_task_move(test.tltask('TL C'), 'DONE');
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('tl_dev') and type = 'AI_STUDIO_TASK_DEPENDENCY_DONE' and entity_id = test.tltask('TL B')) = 1,
  'when C is completed, the assignee of B (which waits for it) is told');
select test.check(not exists (select 1 from notifications where type = 'AI_STUDIO_TASK_DEPENDENCY_DONE' and entity_id = test.tltask('TL A')),
  'the assignee of A, which waits for B (still open), is told nothing');
set role authenticated;
select test.login('tl_lead');
select ai_studio_task_move(test.tltask('TL C'), 'IN_DEVELOPMENT', 'One more check');
select ai_studio_task_move(test.tltask('TL C'), 'DONE');
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('tl_dev') and type = 'AI_STUDIO_TASK_DEPENDENCY_DONE' and entity_id = test.tltask('TL B')) = 1,
  'reopened and completed again: told only once');

\echo '   unlinking'
set role authenticated;
select test.login('tl_dev');
select test.must_fail($$select ai_studio_task_unlink(test.tllink('TL C', 'RELATES_TO'))$$,
  'the assignee of the other task cannot remove a link they did not make', 'FORBIDDEN');
select test.login('tl_mem');
select test.check((ai_studio_task_unlink((select (x ->> 'id')::uuid from jsonb_array_elements(test.tlget('TL A') -> 'links' -> 'items') x
                                           where x ->> 'kind' = 'DEPENDS_ON' and x ->> 'direction' = 'OUT' and x -> 'task' ->> 'title' = 'TL A2')) ->> 'removed')::boolean,
  'the assignee of the waiting task removes a dependency');
select test.check((test.tlget('TL A') -> 'links' ->> 'waitingOpen')::int = 1, 'A waits for one task less');

\echo '   subtasks'
select test.login('tl_lead');
select test.check((ai_studio_subtask_create(test.tltask('TL A'), jsonb_build_object('assigneeId', test.id('tl_dev'), 'title', 'TL A.1', 'clientRequestId', 'tl-sub-000001'))
                   ->> 'parentTaskId')::uuid = test.tltask('TL A'), 'the Team Lead adds a subtask, in the parent''s project');
select test.check((ai_studio_subtask_create(test.tltask('TL A'), jsonb_build_object('assigneeId', test.id('tl_dev'), 'title', 'TL A.1', 'clientRequestId', 'tl-sub-000001'))
                   ->> 'duplicate')::boolean, 'the same request again is the same subtask');
reset role;
select test.check((select count(*) from ai_studio_tasks where title = 'TL A.1') = 1
                  and (select project_id from ai_studio_tasks where title = 'TL A.1') = (select id from ai_studio_projects where name = 'TL Project')
                  and (select task_key like 'TLP-%' from ai_studio_tasks where title = 'TL A.1'),
  'one subtask, with its own ID in the parent''s project');
set role authenticated;
select test.login('tl_lead');
select test.must_fail($$select ai_studio_subtask_create(test.tltask('TL A.1'), jsonb_build_object('assigneeId', test.id('tl_dev'), 'title', 'TL A.1.1'))$$,
  'a subtask has no subtasks', 'cannot have subtasks of its own');
select test.must_fail($$select ai_studio_subtask_create(test.tltask('TL A'), jsonb_build_object('assigneeId', test.id('tl_sales'), 'title', 'TL A.x'))$$,
  'the rules of giving a task hold for a subtask', 'VALIDATION_ERROR|FORBIDDEN');
select test.check((test.tlget('TL A') -> 'subtasks' ->> 'total')::int = 1 and (test.tlget('TL A') -> 'subtasks' -> 'items' -> 0 ->> 'title') = 'TL A.1'
                  and (test.tlget('TL A.1') -> 'parent' ->> 'title') = 'TL A' and not (test.tlget('TL A.1') ->> 'canAddSubtask')::boolean,
  'the parent lists its subtask, the subtask names its parent');
select test.check((ai_studio_task_set_parent(test.tltask('TL B'), test.tltask('TL A')) ->> 'parentTaskId')::uuid = test.tltask('TL A'), 'an existing task is put under a parent');
select test.must_fail($$select ai_studio_task_set_parent(test.tltask('TL A'), test.tltask('TL B'))$$, 'a parent cannot become a subtask', 'cannot have subtasks of its own|has subtasks');
select test.must_fail($$select ai_studio_task_set_parent(test.tltask('TL Other'), test.tltask('TL A'))$$, 'a subtask is in its parent''s project', 'same project');
select test.must_fail($$select ai_studio_task_set_parent(test.tltask('TL A2'), test.tltask('TL A2'))$$, 'nor its own', 'its own subtask');
select test.check((ai_studio_task_set_parent(test.tltask('TL B'), null) ->> 'parentTaskId') is null, 'and taken out again');
select test.login('tl_mem');
select test.must_fail($$select ai_studio_subtask_create(test.tltask('TL A'), jsonb_build_object('assigneeId', test.id('tl_dev'), 'title', 'TL A.2'))$$,
  'a Team Member does not add subtasks', 'FORBIDDEN');
select test.check((test.tlget('TL A') -> 'subtasks' ->> 'hidden')::int = 1 and (test.tlget('TL A') -> 'subtasks' ->> 'total')::int = 1,
  'the assignee of the parent cannot open a subtask given to someone else: it is counted, not named');
select test.login('tl_lead2');
select test.must_fail($$select ai_studio_task_set_parent(test.tltask('TL Hidden'), test.tltask('TL A'))$$, 'another Team Lead cannot put a task under one they cannot open', 'NOT_FOUND');

\echo '   deleting a parent keeps its subtasks'
reset role;
delete from ai_studio_tasks where id = test.tltask('TL A');
select test.check((select parent_task_id is null from ai_studio_tasks where title = 'TL A.1'), 'the subtask stays, without a parent');
select test.check(not exists (select 1 from ai_studio_task_links where from_task = test.tltask('TL C') and kind = 'RELATES_TO'), 'the links of a deleted task go with it');

\echo '   privileges'
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_link(uuid, text, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_subtask_create(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_set_parent(uuid, uuid)', 'execute')
              and not has_function_privilege('authenticated', 'private.tg_ai_studio_dependency_done()', 'execute'), 'nothing is callable without signing in');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_task_links', 'select'), 'the links are read only through their functions');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'TL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TL %');
delete from ai_studio_projects where name like 'TL %';
delete from auth.users where email like 'tl.%@example.com';
delete from test.users where name like 'tl\_%';
\echo '=== AI STUDIO PHASE 2D LINKS AND SUBTASKS TESTS PASSED ==='
