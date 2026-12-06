-- =============================================================================
-- AI Studio developer management, Phase 4d (migration 20270414001200): the backlog without an assignee (D13).
--  - every assigned task keeps the answer it had from the helpers that decide who sees, changes and approves it (old and new bodies compared);
--  - who adds to the backlog (the Managing Director, the Department Head, a Team Lead on the project or its lead), with a request key;
--  - who sees an item nobody has (not a Team Member, not a Team Lead elsewhere), on the board and in the lists;
--  - an item nobody has cannot leave Backlog unassigned, nor can a task be left without an assignee;
--  - assigning it: the rules, history, audit and notices of a new task; a second assignment and a stale screen are conflicts;
--  - every reader of tasks still answers with an item nobody has (the home pages, lists, deadlines, workload, search, performance).
-- Own people and project; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 4d: the backlog without an assignee'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001200_ai_studio_backlog.sql
\i supabase/migrations/20270414001200_ai_studio_backlog.sql

delete from ai_studio_tasks where title like 'BL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'BL %');
delete from ai_studio_projects where name like 'BL %';
delete from auth.users where email like 'bl.%@example.com';
delete from test.users where name like 'bl\_%';

create or replace function test.blmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'bl.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'BL ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.blmk('bl_lead', 'TEAM_HEAD'), test.blmk('bl_lead2', 'TEAM_HEAD'), test.blmk('bl_lead3', 'TEAM_HEAD'), test.blmk('bl_owner', 'TEAM_HEAD'),
       test.blmk('bl_mem', 'TEAM_MEMBER'), test.blmk('bl_mem3', 'TEAM_MEMBER'), test.blmk('bl_out', 'TEAM_MEMBER'), test.blmk('bl_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('bl_lead') where id = test.id('bl_mem');
update profiles set manager_id = test.id('bl_lead3') where id = test.id('bl_mem3');
update profiles set manager_id = test.id('bl_lead') where id = test.id('bl_out');
insert into ai_studio_projects (name, code, lead_id) values ('BL Project', 'BLP', test.id('bl_owner')), ('BL Paused', 'BLQ', null);
update ai_studio_projects set status = 'ON_HOLD' where name = 'BL Paused';
-- on the project: two Team Leads and their members (bl_out is bl_lead's member, not on it); bl_owner is its lead without being a member; bl_lead2 is elsewhere
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'BL Project' and u.name in ('bl_lead', 'bl_lead3', 'bl_mem', 'bl_mem3');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'BL Paused' and u.name in ('bl_lead', 'bl_mem');
create or replace function test.blproj(p_name text default 'BL Project') returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
create or replace function test.bltask(p_title text) returns public.ai_studio_tasks language sql security definer as $$ select * from public.ai_studio_tasks where title = p_title $$;
create or replace function test.blid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.bladd(p_title text, p jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select ai_studio_backlog_add(jsonb_build_object('projectId', test.blproj(), 'title', p_title) || p) $$;
create or replace function test.blboard(p jsonb default '{}'::jsonb) returns jsonb language sql as $$ select ai_studio_board(test.blproj(), p) $$;
create or replace function test.blbacklog(p jsonb default '{}'::jsonb) returns text language sql as $$
  select coalesce(string_agg(x ->> 'title', ',' order by x ->> 'title'), '') from jsonb_array_elements(test.blboard(p) -> 'columns') c, jsonb_array_elements(c -> 'cards') x
   where c ->> 'key' = 'BACKLOG' and x ->> 'title' like 'BL %' $$;
create or replace function test.blcard(p_title text) returns jsonb language sql as $$
  select x from jsonb_array_elements(test.blboard() -> 'columns') c, jsonb_array_elements(c -> 'cards') x where x ->> 'title' = p_title $$;
create or replace function test.blsees(p_title text) returns boolean language sql security definer as $$ select private.ai_studio_can_see_task(test.bltask(p_title)) $$;
create or replace function test.bledits(p_title text) returns boolean language sql security definer as $$ select private.ai_studio_can_edit_task(test.bltask(p_title)) $$;
create or replace function test.blver(p_title text) returns integer language sql security definer as $$ select version from public.ai_studio_tasks where title = p_title $$;

-- the helpers' bodies before this migration (20270105000100, 20270221000100, 20270414000300): for a task with an assignee the answers must not change
create or replace function test.bl_old_see(t public.ai_studio_tasks) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id = auth.uid() or t.assigned_by = auth.uid() or private.direct_lead_of(t.assignee_id) = auth.uid()
    when 'MEMBER' then t.assignee_id = auth.uid()
    else false
  end, false) $$;
create or replace function test.bl_old_edit(t public.ai_studio_tasks) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(t.status <> 'COMPLETED' and case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id <> auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid()))
    else false end, false) $$;
create or replace function test.bl_old_approver(t public.ai_studio_tasks) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id <> auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid()))
    else false end, false) $$;
-- how many assigned tasks would get another answer, for the signed-in caller
create or replace function test.bl_changed() returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_tasks t
   where t.assignee_id is not null
     and (private.ai_studio_can_see_task(t) is distinct from test.bl_old_see(t)
          or private.ai_studio_can_edit_task(t) is distinct from test.bl_old_edit(t)
          or private.ai_studio_is_approver(t) is distinct from test.bl_old_approver(t)) $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   tasks with an assignee: the same answers as before'
reset role;
-- a few assigned tasks of the project's own (the other tests' tasks are in the database too)
set role authenticated;
select test.login('bl_lead');
select (ai_studio_task_create(jsonb_build_object('projectId', test.blproj(), 'assigneeId', test.id('bl_mem'), 'title', 'BL Given', 'taskType', 'FEATURE')) ->> 'id') is not null;
select test.login('bl_lead3');
select (ai_studio_task_create(jsonb_build_object('projectId', test.blproj(), 'assigneeId', test.id('bl_mem'), 'title', 'BL Cross', 'taskType', 'FEATURE')) ->> 'id') is not null;
reset role;
select test.check((select count(*) from ai_studio_tasks where assignee_id is not null) >= 2, 'there are assigned tasks to compare');
set role authenticated;
select test.login('sa');
select test.check(test.bl_changed() = 0, 'the Managing Director: every assigned task, the same answers');
select test.login('bl_lead');
select test.check(test.bl_changed() = 0, 'a Team Lead: the same answers');
select test.login('bl_lead3');
select test.check(test.bl_changed() = 0, 'a Team Lead who gave a cross-team task: the same answers');
select test.login('bl_mem');
select test.check(test.bl_changed() = 0, 'a Team Member: the same answers');
select test.login('bl_sales');
select test.check(test.bl_changed() = 0, 'another department: the same answers (none)');

\echo '   adding to the backlog'
select test.login('bl_lead');
select test.check((test.bladd('BL Idea', '{"taskType": "FEATURE", "priority": "HIGH", "estimateHours": 6, "clientRequestId": "bl-request-0001"}') ->> 'duplicate')::boolean = false,
  'a Team Lead on the project adds to its backlog');
select test.check((test.bladd('BL Idea', '{"taskType": "FEATURE", "priority": "HIGH", "estimateHours": 6, "clientRequestId": "bl-request-0001"}') ->> 'duplicate')::boolean
             , 'the same request again returns the same item');
reset role;
select test.check((select count(*) from ai_studio_tasks where title = 'BL Idea') = 1, 'one item for two clicks');
select test.check((select assignee_id is null and dev_stage = 'BACKLOG' and status = 'ASSIGNED' and estimate_hours = 6 and task_type = 'FEATURE' and owner_lead_id = test.id('bl_lead')
                     from ai_studio_tasks where title = 'BL Idea'), 'in Backlog, nobody has it, with its fields');
select test.check((select count(*) from notifications where entity_id = test.blid('BL Idea')) = 0, 'nobody is told: nobody has it yet');
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_BACKLOG_ITEM_ADDED' and entity_id = test.blid('BL Idea')) = 1
              and (select count(*) from ai_studio_task_updates where task_id = test.blid('BL Idea') and note like 'Added to the backlog%') = 1, 'audited, and in its history');
set role authenticated;
select test.login('sa');
select test.check(test.bladd('BL By the MD') ->> 'assigneeId' is null, 'the Managing Director adds');
select test.login('bl_owner');
select test.check(test.bladd('BL By the project lead', '{"dueDate": "2099-01-31"}') ->> 'dueDate' = '2099-01-31', 'the project''s lead adds, without being a member');
select test.login('bl_lead2');
select test.must_fail($$select test.bladd('BL Elsewhere')$$, 'a Team Lead of another project does not', 'NOT_FOUND');
select test.login('bl_mem');
select test.must_fail($$select test.bladd('BL By a member')$$, 'a Team Member does not', 'FORBIDDEN');
select test.login('bl_sales');
select test.must_fail($$select test.bladd('BL By sales')$$, 'another department does not', 'FORBIDDEN');
select test.login('bl_lead');
select test.must_fail($$select ai_studio_backlog_add(jsonb_build_object('projectId', test.blproj('BL Paused'), 'title', 'BL Paused item'))$$, 'not to a project on hold', 'not active');
select test.must_fail($$select test.bladd('')$$, 'a title is needed', 'VALIDATION_ERROR');
select test.must_fail($$select test.bladd('BL Past', '{"dueDate": "2001-01-01"}')$$, 'no deadline in the past', 'VALIDATION_ERROR');
select test.must_fail($$select test.bladd('BL Odd type', '{"taskType": "PARTY"}')$$, 'a task type from the list', 'VALIDATION_ERROR');
select test.must_fail($$select test.bladd('BL Odd key', '{"clientRequestId": "x"}')$$, 'a request key of the right shape', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_backlog_add('[]')$$, 'an object', 'VALIDATION_ERROR');

\echo '   who sees an item nobody has'
select test.login('bl_lead');
select test.check(test.blbacklog() = 'BL By the MD,BL By the project lead,BL Idea', 'a Team Lead on the project sees the backlog on the board');
select test.check((test.blcard('BL Idea') ->> 'canAssign')::boolean and jsonb_array_length(test.blcard('BL Idea') -> 'nextStages') = 0
              and test.blcard('BL Idea') ->> 'assigneeName' is null, 'an item nobody has: no moves, it is assigned');
select test.check((test.blboard() ->> 'canAddBacklog')::boolean and (test.blboard() ->> 'unassigned')::int = 3, 'they may add to it; how many nobody has');
select test.check(test.blbacklog('{"assignee": "NONE"}') = 'BL By the MD,BL By the project lead,BL Idea'
              and not exists (select 1 from jsonb_array_elements(test.blboard('{"assignee": "NONE"}') -> 'columns') c where c ->> 'key' <> 'BACKLOG' and (c ->> 'count')::int > 0),
  'the person filter "not assigned"');
select test.check((test.bledits('BL By the MD')), 'and change an item the Managing Director added');
select test.login('bl_lead3');
select test.check(test.blsees('BL Idea') and test.bledits('BL Idea'), 'another Team Lead on the project too (the backlog is the project''s)');
select test.login('bl_owner');
select test.check(test.blsees('BL Idea') and (test.blboard() ->> 'canAddBacklog')::boolean, 'the project''s lead');
select test.login('sa');
select test.check(test.blsees('BL Idea') and (test.blboard() ->> 'canAddBacklog')::boolean, 'the Managing Director');
select test.login('bl_mem');
select test.check(not test.blsees('BL Idea') and test.blbacklog() = '' and not (test.blboard() ->> 'canAddBacklog')::boolean
              and (test.blboard() ->> 'hidden')::int >= 3, 'a Team Member does not see them (counted as tasks they cannot open)');
select test.must_fail(format($$select ai_studio_task_get(%L)$$, test.blid('BL Idea')), 'nor open one', 'NOT_FOUND');
select test.login('bl_lead2');
select test.check(not test.blsees('BL Idea'), 'a Team Lead of another project does not');
select test.must_fail($$select test.blboard()$$, 'nor reads the board', 'NOT_FOUND');

\echo '   the task window and the lists'
select test.login('bl_lead3');
select test.check(ai_studio_task_get(test.blid('BL Idea')) ->> 'assigneeId' is null and (ai_studio_task_get(test.blid('BL Idea')) ->> 'canReassign')::boolean
              and ai_studio_task_get(test.blid('BL Idea')) ->> 'devStage' = 'BACKLOG', 'the task window opens it, with nobody, and may give it');
select test.check((select count(*) from jsonb_array_elements(ai_studio_tasks_page('team', test.blproj(), null, null, 1, 100, null) -> 'items') x where x ->> 'title' = 'BL Idea'
                     and x ->> 'assigneeId' is null) = 1, 'the team''s list shows it, as nobody''s');
select test.check((select count(*) from jsonb_array_elements(ai_studio_tasks_page('mine', null, null, null, 1, 100, null) -> 'items') x where x ->> 'title' like 'BL %') = 0,
  'nobody''s own list');
select test.check(ai_studio_task_edit(test.blid('BL Idea'), 'BL Idea', 'Now with words', 'URGENT', current_date + 30) ->> 'priority' = 'URGENT', 'it can be changed (nobody is told)');
reset role;
select test.check((select count(*) from notifications where entity_id = test.blid('BL Idea')) = 0, 'nobody was told of the new deadline or priority');
set role authenticated;
select test.must_fail(format($$select ai_studio_task_move(%L, 'IN_DEVELOPMENT', null, null, 'bl-move-000000001')$$, test.blid('BL Idea')), 'it does not move without an assignee', 'cannot move from Backlog');
select test.must_fail(format($$select ai_studio_task_reassign(%L, %L, 'Taking it over')$$, test.blid('BL Idea'), test.id('bl_mem3')), 'it is given, not reassigned', 'Give it from the backlog');
reset role;
select test.must_fail(format($$update ai_studio_tasks set dev_stage = 'ASSIGNED' where id = %L$$, test.blid('BL Idea')), 'not even by a script', 'Assign the task before it leaves the backlog');
select test.must_fail(format($$update ai_studio_tasks set assignee_id = null where id = %L$$, test.blid('BL Given')), 'and a task is never left without an assignee', 'cannot be left without an assignee');
select test.must_fail(format($$insert into ai_studio_tasks (project_id, title, assigned_by, dev_stage) values (%L, 'BL Raw', %L, 'ASSIGNED')$$, test.blproj(), test.id('bl_lead')),
  'the table refuses a task outside Backlog without one', 'ai_studio_tasks_assignee_backlog');

\echo '   every reader answers with an item nobody has'
set role authenticated;
-- one check per reader: an error names the one that does not cope
reset role;
create or replace function test.blreads(p_who text, p_sql text[]) returns void language plpgsql as $$
declare q text; v jsonb;
begin
  perform test.login(p_who);
  foreach q in array p_sql loop
    execute 'select to_jsonb((' || q || '))' into v;
    perform test.check(v is not null, format('%s: %s answers', p_who, q));
  end loop;
end $$;
create or replace function test.bldept() returns uuid language sql security definer as $$ select private.ai_studio_department() $$;
grant execute on function test.blreads(text, text[]), test.bldept() to authenticated;
set role authenticated;
select test.blreads('sa', array['ai_studio_overview()', 'ai_studio_deadlines()', 'ai_studio_people()', 'ai_studio_projects_list()',
  format('ai_studio_plan(%L)', test.blproj()), 'ai_studio_capacity()', $q$ai_studio_tasks_list('team', null, null, null, 1, 50)$q$,
  $q$ai_studio_tasks_page('team', null, null, null, 1, 50, null)$q$, 'ai_studio_hr_performance(current_date - 30, current_date)',
  format('performance_overview(current_date - 30, current_date, %L)', test.bldept()), $q$global_search('BL Idea', 10)$q$]);
select test.blreads('bl_lead', array['ai_studio_home()', 'ai_studio_overview()', 'ai_studio_deadlines()', 'ai_studio_people()', 'ai_studio_projects_list()',
  'ai_studio_capacity()', 'ai_studio_report_context()', $q$ai_studio_tasks_page('team', null, null, null, 1, 50, null)$q$,
  $q$ai_studio_tasks_list('team', null, null, null, 1, 50)$q$, $q$global_search('BL Idea', 10)$q$]);
select test.blreads('bl_mem', array['ai_studio_home()', 'ai_studio_deadlines()', 'ai_studio_report_context()', $q$ai_studio_tasks_page('mine', null, null, null, 1, 50, null)$q$]);
select test.login('bl_lead');
select test.check(not exists (select 1 from jsonb_array_elements(ai_studio_capacity() -> 'people') p where (p ->> 'id') is null), 'the workload counts nobody''s items as nobody''s');

\echo '   assigning from the backlog'
select test.login('bl_mem');
select test.must_fail(format($$select ai_studio_backlog_assign(%L, %L)$$, test.blid('BL Idea'), test.id('bl_mem')), 'a Team Member does not take one', 'FORBIDDEN');
select test.login('bl_lead');
select test.must_fail(format($$select ai_studio_backlog_assign(%L, %L)$$, test.blid('BL Idea'), test.id('bl_lead3')), 'a Team Lead gives Team Members', 'FORBIDDEN');
select test.must_fail(format($$select ai_studio_backlog_assign(%L, %L)$$, test.blid('BL Idea'), test.id('bl_out')), 'somebody on the project', 'Add them to the project first');
select test.must_fail(format($$select ai_studio_backlog_assign(%L, %L)$$, test.blid('BL Idea'), test.id('bl_sales')), 'somebody of AI Studio', 'VALIDATION_ERROR');
select test.must_fail(format($$select ai_studio_backlog_assign(%L, %L, %s)$$, test.blid('BL Idea'), test.id('bl_mem'), test.blver('BL Idea') - 1), 'from a stale screen', 'CONFLICT');
select test.check(ai_studio_backlog_assign(test.blid('BL Idea'), test.id('bl_mem'), test.blver('BL Idea')) ->> 'assigneeId' = test.id('bl_mem')::text, 'a Team Lead gives it to their member');
reset role;
select test.check((select dev_stage = 'ASSIGNED' and status = 'ASSIGNED' and assignment_type = 'STANDARD' and assignee_lead_id = test.id('bl_lead') from ai_studio_tasks where title = 'BL Idea'),
  'it is Assigned, a task of their team');
select test.check((select count(*) from ai_studio_task_updates where task_id = test.blid('BL Idea') and kind = 'ASSIGNED' and stage_from = 'BACKLOG' and stage_to = 'ASSIGNED') = 1
              and (select count(*) from audit_logs where action = 'AI_STUDIO_TASK_ASSIGNED' and entity_id = test.blid('BL Idea') and metadata ->> 'fromBacklog' = 'true') = 1,
  'in its history and the audit');
select test.check((select count(*) from notifications where entity_id = test.blid('BL Idea') and recipient_id = test.id('bl_mem') and type = 'AI_STUDIO_TASK_ASSIGNED') = 1,
  'the member is told, as of a new task');
set role authenticated;
select test.login('bl_lead');
select test.must_fail(format($$select ai_studio_backlog_assign(%L, %L)$$, test.blid('BL Idea'), test.id('bl_mem')), 'a second time is a conflict', 'CONFLICT');
select test.login('bl_mem');
select test.check(test.blsees('BL Idea') and jsonb_array_length(ai_studio_task_get(test.blid('BL Idea')) -> 'nextStages') > 0, 'the member now sees it and moves it');
-- another Team Lead on the project gives one to their own member; the Managing Director gives one to anybody on it
select test.login('bl_lead3');
select test.check(ai_studio_backlog_assign(test.blid('BL By the project lead'), test.id('bl_mem3')) ->> 'assignmentType' = 'STANDARD', 'another Team Lead on the project, to their member');
select test.check(ai_studio_backlog_assign(test.blid('BL By the MD'), test.id('bl_mem')) ->> 'assignmentType' = 'CROSS_TEAM', 'or, as a cross-team task, to another team''s member');
reset role;
select test.check((select count(*) from notifications where entity_id = test.blid('BL By the MD') and recipient_id = test.id('bl_lead') and type = 'AI_STUDIO_CROSS_TEAM_ASSIGNMENT') = 1,
  'whose Team Lead is told, as of a cross-team task');
select test.check((select count(*) from ai_studio_tasks where title like 'BL %' and assignee_id is null) = 0, 'nothing is left without an assignee');

\echo '   access'
select test.check(not has_function_privilege('anon', 'public.ai_studio_backlog_add(jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_backlog_assign(uuid, uuid, integer)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_backlog_lead(uuid)', 'execute'), 'nothing is callable without signing in; the helper not at all');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'BL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'BL %');
delete from ai_studio_projects where name like 'BL %';
delete from auth.users where email like 'bl.%@example.com';
delete from test.users where name like 'bl\_%';
\echo '=== AI STUDIO PHASE 4D BACKLOG TESTS PASSED ==='
