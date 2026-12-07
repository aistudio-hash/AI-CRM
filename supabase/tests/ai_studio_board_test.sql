-- =============================================================================
-- AI Studio developer management, Phase 4b (migration 20270414001000): the project board.
--  - the columns over the task's stage, with exact counts; Planning in "In development", Ready for release and Deployed in "Release",
--    Done only for 14 days, Cancelled never;
--  - the cards are the tasks the caller may open (the others are counted, never named); a helper on a task reads its card and moves nothing;
--  - each card carries the moves its reader may make now; a move made with ai_studio_task_move shows on the board;
--  - the filters (sprint, no sprint, person, type, priority, blocked, overdue) and the per-column limit;
--  - refusals: another department, a member outside the project, a sprint of another project, malformed filters, no sign-in.
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 4b: the project board'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001000_ai_studio_board.sql
\i supabase/migrations/20270414001000_ai_studio_board.sql

delete from ai_studio_tasks where title like 'KB %';
delete from ai_studio_sprints where project_id in (select id from ai_studio_projects where name like 'KB %');
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'KB %');
delete from ai_studio_projects where name like 'KB %';
delete from auth.users where email like 'kb.%@example.com';
delete from test.users where name like 'kb\_%';

create or replace function test.kbmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'kb.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'KB ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.kbmk('kb_lead', 'TEAM_HEAD'), test.kbmk('kb_lead2', 'TEAM_HEAD'), test.kbmk('kb_mem', 'TEAM_MEMBER'), test.kbmk('kb_dev', 'TEAM_MEMBER'),
       test.kbmk('kb_out', 'TEAM_MEMBER'), test.kbmk('kb_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('kb_lead') where id = test.id('kb_mem');
update profiles set manager_id = test.id('kb_lead2') where id in (test.id('kb_dev'), test.id('kb_out'));
insert into ai_studio_projects (name, code, lead_id) values ('KB Project', 'KBP', test.id('kb_lead')), ('KB Other', 'KBO', test.id('kb_lead2'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'KB Project' and u.name in ('kb_lead', 'kb_lead2', 'kb_mem', 'kb_dev');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'KB Other' and u.name in ('kb_lead', 'kb_lead2', 'kb_mem');
create or replace function test.kbproj(p_name text) returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
create or replace function test.kbtask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.kbsp(p_name text) returns uuid language sql security definer as $$ select id from public.ai_studio_sprints where name = p_name $$;
create or replace function test.kbver(p_title text) returns integer language sql security definer as $$ select version from public.ai_studio_tasks where title = p_title $$;
create or replace function test.kbnew(p_title text, p_who text, p_type text default 'FEATURE', p_priority text default 'MEDIUM', p_project text default 'KB Project')
returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.kbproj(p_project), 'assigneeId', test.id(p_who), 'title', p_title,
                                                   'taskType', p_type, 'priority', p_priority)) ->> 'id')::uuid $$;
-- the board of KB Project for the signed-in person, with filters
create or replace function test.kbboard(p jsonb default '{}'::jsonb) returns jsonb language sql as $$ select ai_studio_board(test.kbproj('KB Project'), p) $$;
create or replace function test.kbcol(b jsonb, p_col text) returns jsonb language sql as $$
  select x from jsonb_array_elements(b -> 'columns') x where x ->> 'key' = p_col $$;
create or replace function test.kbcount(b jsonb, p_col text) returns integer language sql as $$ select (test.kbcol(b, p_col) ->> 'count')::integer $$;
create or replace function test.kbcard(b jsonb, p_title text) returns jsonb language sql as $$
  select y from jsonb_array_elements(b -> 'columns') x, jsonb_array_elements(x -> 'cards') y where y ->> 'title' = p_title $$;
create or replace function test.kbtitles(b jsonb) returns text language sql as $$
  select coalesce(string_agg(y ->> 'title', ',' order by y ->> 'title'), '') from jsonb_array_elements(b -> 'columns') x, jsonb_array_elements(x -> 'cards') y $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
select test.login('kb_lead');
select test.kbnew('KB T1', 'kb_mem'), test.kbnew('KB T2', 'kb_mem', 'BUG_FIX', 'HIGH'), test.kbnew('KB T3', 'kb_mem', 'RESEARCH'),
       test.kbnew('KB T5', 'kb_mem'), test.kbnew('KB Old done', 'kb_mem'), test.kbnew('KB Cancelled', 'kb_mem'), test.kbnew('KB Elsewhere', 'kb_mem', 'FEATURE', 'MEDIUM', 'KB Other');
select test.login('kb_lead2');
select test.kbnew('KB T4', 'kb_dev');

\echo '   columns and cards'
reset role;
-- the stages the board folds: Planning into "In development", Deployed into "Release"; Done 20 days ago is off the board; Cancelled never on it
update ai_studio_tasks set dev_stage = 'PLANNING' where id = test.kbtask('KB T3');
update ai_studio_tasks set dev_stage = 'DEPLOYED' where id = test.kbtask('KB T5');
update ai_studio_tasks set dev_stage = 'DONE' where id = test.kbtask('KB Old done');
update ai_studio_tasks set completed_at = now() - interval '20 days', stage_changed_at = now() - interval '20 days' where id = test.kbtask('KB Old done');
update ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where id = test.kbtask('KB Cancelled');
set role authenticated;
select test.login('sa');
select test.check(jsonb_array_length(test.kbboard() -> 'columns') = 7
              and (select string_agg(x ->> 'key', ',') from jsonb_array_elements(test.kbboard() -> 'columns') x)
                  = 'BACKLOG,ASSIGNED,IN_DEVELOPMENT,CODE_REVIEW,TESTING,RELEASE,DONE', 'seven columns, in the order of the work');
select test.check(test.kbtitles(test.kbboard()) = 'KB T1,KB T2,KB T3,KB T4,KB T5', 'the Managing Director sees every task on the board');
select test.check(test.kbcount(test.kbboard(), 'ASSIGNED') = 3 and test.kbcount(test.kbboard(), 'IN_DEVELOPMENT') = 1 and test.kbcount(test.kbboard(), 'RELEASE') = 1,
  'Planning counts in "In development", Deployed in "Release"');
select test.check(test.kbcount(test.kbboard(), 'DONE') = 0 and test.kbcard(test.kbboard(), 'KB Old done') is null, 'a task done 20 days ago is off the board');
select test.check(test.kbcard(test.kbboard(), 'KB Cancelled') is null and test.kbcard(test.kbboard(), 'KB Elsewhere') is null,
  'a cancelled task and another project''s task are not on it');
select test.check(test.kbcard(test.kbboard(), 'KB T3') ->> 'devStage' = 'PLANNING', 'a card keeps its own stage');
select test.check((test.kbboard() ->> 'hidden')::int = 0, 'nothing is hidden from the Managing Director');

select test.login('kb_mem');
select test.check(test.kbtitles(test.kbboard()) = 'KB T1,KB T2,KB T3,KB T5', 'a Team Member sees their own tasks');
select test.check((test.kbboard() ->> 'hidden')::int = 1, 'another team''s task is counted');
select test.check((select string_agg(x ->> 'name', ',') from jsonb_array_elements(test.kbboard() -> 'people') x) = 'KB Mem',
  'the people offered as a filter are those of the cards the reader opens, never the hidden ones');
select test.check((select string_agg(x ->> 'stage', ',' order by x ->> 'stage') from jsonb_array_elements(test.kbcard(test.kbboard(), 'KB T1') -> 'nextStages') x)
                  = 'IN_DEVELOPMENT,PLANNING', 'the assignee may start an assigned task: Planning or In development');
select test.check((test.kbcard(test.kbboard(), 'KB T1') ->> 'version')::int = test.kbver('KB T1'), 'a card carries the version a move sends');
select test.login('kb_lead');
select test.check(jsonb_array_length(test.kbcard(test.kbboard(), 'KB T1') -> 'nextStages') = 0, 'the Team Lead does not start the assignee''s task');
select test.check(test.kbcard(test.kbboard(), 'KB T4') is null and (test.kbboard() ->> 'hidden')::int = 1,
  'a Team Lead does not open another team''s task, which is counted');

\echo '   a move shows on the board'
select test.login('kb_mem');
select test.check((ai_studio_task_move(test.kbtask('KB T1'), 'IN_DEVELOPMENT', null, test.kbver('KB T1'), 'board-move-kb-t1-0001') ->> 'devStage') = 'IN_DEVELOPMENT',
  'the assignee moves a card with the task''s own move');
select test.check(test.kbcard(test.kbboard(), 'KB T1') ->> 'devStage' = 'IN_DEVELOPMENT' and test.kbcount(test.kbboard(), 'IN_DEVELOPMENT') = 2
              and test.kbcount(test.kbboard(), 'ASSIGNED') = 1, 'the card is in its new column');
select test.check((test.kbcol(test.kbboard(), 'IN_DEVELOPMENT') -> 'cards' -> 0 ->> 'title') = 'KB T1', 'newest change first');
select test.check((select string_agg(x ->> 'stage', ',') from jsonb_array_elements(test.kbcard(test.kbboard(), 'KB T1') -> 'nextStages') x) = 'CODE_REVIEW',
  'a feature in development goes on to code review');
select test.must_fail(format($$select ai_studio_task_move(%L, 'IN_DEVELOPMENT', null, %s, null)$$, test.kbtask('KB T2'), test.kbver('KB T2') - 1),
  'a move from a board loaded before someone else''s change is refused', 'CONFLICT');

\echo '   a helper on a task'
reset role;
insert into ai_studio_task_people (task_id, profile_id, role, added_by) values (test.kbtask('KB T1'), test.id('kb_dev'), 'REVIEWER', test.id('kb_lead'));
set role authenticated;
select test.login('kb_dev');
select test.check(test.kbcard(test.kbboard(), 'KB T1') is not null and jsonb_array_length(test.kbcard(test.kbboard(), 'KB T1') -> 'nextStages') = 0,
  'a reviewer on a task reads its card and moves nothing from the board');

\echo '   filters'
reset role;
insert into ai_studio_sprints (project_id, name, start_date, end_date, created_by) values (test.kbproj('KB Project'), 'KB Sprint', current_date, current_date + 13, test.id('kb_lead'));
insert into ai_studio_sprints (project_id, name, start_date, end_date, created_by) values (test.kbproj('KB Other'), 'KB Other sprint', current_date, current_date + 13, test.id('kb_lead2'));
update ai_studio_tasks set sprint_id = (select id from ai_studio_sprints where name = 'KB Sprint') where id in (test.kbtask('KB T1'), test.kbtask('KB T4'));
update ai_studio_tasks set due_date = current_date - 2 where id = test.kbtask('KB T2');
insert into ai_studio_task_blockers (task_id, category, description, raised_by) values (test.kbtask('KB T3'), 'ACCESS', 'No access to the server', test.id('kb_mem'));
set role authenticated;
select test.login('sa');
select test.check(test.kbtitles(test.kbboard(jsonb_build_object('sprint', test.kbsp('KB Sprint')))) = 'KB T1,KB T4', 'one sprint');
select test.check(test.kbtitles(test.kbboard('{"sprint": "NONE"}')) = 'KB T2,KB T3,KB T5', 'the tasks in no sprint');
select test.check(test.kbtitles(test.kbboard(jsonb_build_object('assignee', test.id('kb_dev')))) = 'KB T4', 'one person');
select test.check(test.kbtitles(test.kbboard('{"type": "BUG_FIX"}')) = 'KB T2' and test.kbtitles(test.kbboard('{"priority": "HIGH"}')) = 'KB T2', 'a type, a priority');
select test.check(test.kbtitles(test.kbboard('{"overdue": true}')) = 'KB T2' and (test.kbcard(test.kbboard(), 'KB T2') ->> 'overdue')::boolean, 'overdue only');
select test.check(test.kbtitles(test.kbboard('{"blocked": true}')) = 'KB T3' and (test.kbcard(test.kbboard(), 'KB T3') ->> 'blocked')::boolean, 'blocked only');
select test.check(test.kbtitles(test.kbboard('{"blocked": true, "type": "FEATURE"}')) = '' and test.kbcount(test.kbboard('{"blocked": true, "type": "FEATURE"}'), 'IN_DEVELOPMENT') = 0,
  'filters together; an empty board');
select test.check((test.kbboard('{"overdue": true}') -> 'filters' ->> 'overdue')::boolean and (test.kbboard() -> 'filters' ->> 'sprint') is null, 'the filters come back as applied');
select test.check(jsonb_array_length(test.kbcol(test.kbboard('{"limits": {"ASSIGNED": 1}}'), 'ASSIGNED') -> 'cards') = 1
              and test.kbcount(test.kbboard('{"limits": {"ASSIGNED": 1}}'), 'ASSIGNED') = 2
              and (test.kbcol(test.kbboard('{"limits": {"ASSIGNED": 1}}'), 'ASSIGNED') ->> 'limit')::int = 1, 'a column shows its limit and counts them all');
select test.check((select string_agg(x ->> 'name', ',') from jsonb_array_elements(test.kbboard() -> 'sprints') x) = 'KB Sprint', 'the sprints of this project to filter by');
select test.must_fail(format($$select test.kbboard(jsonb_build_object('sprint', %L))$$, test.kbsp('KB Other sprint')),
  'a sprint of another project is refused', 'Choose a sprint of this project');
select test.must_fail($$select test.kbboard('{"sprint": "nope"}')$$, 'a malformed sprint is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"assignee": "nope"}')$$, 'a malformed person is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"priority": "NOW"}')$$, 'an unknown priority is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"type": "drop table"}')$$, 'a malformed type is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"limits": {"ASSIGNED": 0}}')$$, 'a column shows at least one card', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"limits": {"ASSIGNED": 501}}')$$, 'and at most 500', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"limits": {"ASSIGNED": 1.5}}')$$, 'a whole number', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('{"limits": {"ARCHIVE": 10}}')$$, 'of a column the board has', 'VALIDATION_ERROR');
select test.must_fail($$select test.kbboard('[]')$$, 'the filters are an object', 'VALIDATION_ERROR');

\echo '   access'
select test.login('kb_out');
select test.must_fail($$select test.kbboard()$$, 'a member who is not on the project gets "not found"', 'NOT_FOUND');
select test.login('kb_sales');
select test.must_fail($$select test.kbboard()$$, 'another department reads no board', 'FORBIDDEN');
select test.login('kb_mem');
select test.must_fail(format($$select ai_studio_board(%L, '{}')$$, gen_random_uuid()), 'an unknown project is "not found"', 'NOT_FOUND');
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_board(uuid, jsonb)', 'execute'), 'nothing is callable without signing in');
select test.check(not has_function_privilege('anon', 'private.ai_studio_board_card(public.ai_studio_tasks)', 'execute'), 'nor the card');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'KB %';
delete from ai_studio_sprints where project_id in (select id from ai_studio_projects where name like 'KB %');
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'KB %');
delete from ai_studio_projects where name like 'KB %';
delete from auth.users where email like 'kb.%@example.com';
delete from test.users where name like 'kb\_%';
\echo '=== AI STUDIO PHASE 4B BOARD TESTS PASSED ==='
