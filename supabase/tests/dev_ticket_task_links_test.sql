-- =============================================================================
-- Developer tickets and the AI Studio tasks that do the work (Phase 3b, migration 20270412000800, docs/BUG_SHARED_TRACKING.md).
--  - a developer links a ticket to a task they may open (by its ID), or creates the task from the ticket (AI Studio's own rules of giving
--    a task); a task they may not open is "not found"; a duplicate, closed or rejected ticket takes no work;
--  - the reporter reads "Work scheduled" / "done" only, never the task; the team reads each task (its title only if they may open it);
--  - when the last linked task is completed, the ticket's developers are asked to resolve it, once; the ticket is never resolved for them;
--  - a task's tickets are listed to developers only (the Managing Director reads none, D8).
-- The migration is applied again here (older tests re-apply their own migrations), and applying it twice is proved safe.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Developer tickets and their tasks (Phase 3b)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270412000800_dev_ticket_task_links.sql
\i supabase/migrations/20270412000800_dev_ticket_task_links.sql
-- own people, projects, tasks and tickets (removed first, so the file can be run again on the same database)
delete from dev_bugs where title like 'TK %';
delete from ai_studio_tasks where title like 'TK %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TK %');
delete from ai_studio_projects where name like 'TK %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'tk.%@example.com');
delete from auth.users where email like 'tk.%@example.com';
delete from test.users where name like 'tk\_%';

create or replace function test.tkmk(p_name text, p_role text, p_team text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'tk.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TK ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
-- the lead of the Developers team gives AI Studio tasks; one developer is in AI Studio, the other is not; a reporter in Sales
select test.tkmk('tk_lead', 'TEAM_HEAD', 'ai-studio'), test.tkmk('tk_dev', 'TEAM_MEMBER', 'ai-studio'), test.tkmk('tk_far', 'TEAM_MEMBER', 'sales'),
       test.tkmk('tk_rep', 'TEAM_MEMBER', 'sales'), test.tkmk('tk_mem', 'TEAM_MEMBER', 'ai-studio');
update profiles set manager_id = test.id('tk_lead') where id in (test.id('tk_dev'), test.id('tk_mem'));
insert into dev_team_members (profile_id, is_lead) values (test.id('tk_lead'), true), (test.id('tk_dev'), false), (test.id('tk_far'), false)
  on conflict (profile_id) do update set is_lead = excluded.is_lead;
insert into ai_studio_projects (name, code) values ('TK App', 'TKA');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'TK App' and u.name in ('tk_lead', 'tk_dev', 'tk_mem');
create or replace function test.tkbug(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.dev_bugs where title = p_title $$;
create or replace function test.tktask(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.tkkey(p_title text) returns text language sql stable security definer set search_path = '' as $$
  select task_key from public.ai_studio_tasks where title = p_title $$;
create or replace function test.tkproj(p_name text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.ai_studio_projects where name = p_name $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
select test.login('tk_rep');
select bug_report(jsonb_build_object('title', 'TK Invoice total is wrong', 'description', 'The invoice total ignores the discount line.', 'clientRequestId', 'tk-key-0001', 'priority', 'HIGH'));
select bug_report(jsonb_build_object('title', 'TK Same total problem', 'description', 'The discount is not taken off the total.', 'clientRequestId', 'tk-key-0002'));
select test.login('tk_lead');
select ai_studio_task_create(jsonb_build_object('projectId', test.tkproj('TK App'), 'assigneeId', test.id('tk_dev'), 'title', 'TK Fix the discount', 'taskType', 'RESEARCH'));
select ai_studio_task_create(jsonb_build_object('projectId', test.tkproj('TK App'), 'assigneeId', test.id('tk_mem'), 'title', 'TK Private work', 'taskType', 'RESEARCH'));

\echo '   linking a task'
select test.login('tk_dev');
select test.check((select (v ->> 'changed')::boolean and v ->> 'work' = 'SCHEDULED' and jsonb_array_length(v -> 'tasks') = 1
                          and v -> 'tasks' -> 0 ->> 'taskKey' = test.tkkey('TK Fix the discount') and v -> 'tasks' -> 0 ->> 'title' = 'TK Fix the discount'
                          and (v -> 'tasks' -> 0 ->> 'canOpen')::boolean and (v -> 'tasks' -> 0 ->> 'canUnlink')::boolean and v -> 'tasks' -> 0 ->> 'linkedByName' = 'TK Dev'
                     from (select bug_link_task(test.tkbug('TK Invoice total is wrong'), lower(test.tkkey('TK Fix the discount')), 'The total is computed before the discount') as v) x),
  'a developer links the ticket to their task by its ID (any letter case): work scheduled');
select test.check((select (v ->> 'changed')::boolean = false and jsonb_array_length(v -> 'tasks') = 1
                     from (select bug_link_task(test.tkbug('TK Invoice total is wrong'), test.tkkey('TK Fix the discount'), null) as v) x), 'the same link again is one link');
select test.must_fail($$select bug_link_task(test.tkbug('TK Invoice total is wrong'), test.tkkey('TK Private work'), null)$$,
  'a task the developer may not open is not found', 'not found');
select test.must_fail($$select bug_link_task(test.tkbug('TK Invoice total is wrong'), 'NOPE-1', null)$$, 'an unknown task ID is not found', 'not found');
select test.must_fail($$select bug_link_task(test.tkbug('TK Invoice total is wrong'), test.tkkey('TK Fix the discount'), repeat('n', 501))$$, 'a note of at most 500 characters', 'at most 500');
select test.check(not (bug_dev_detail(test.tkbug('TK Invoice total is wrong')) ->> 'canCreateTask')::boolean, 'a Team Member is not offered "Create a task"');
select test.must_fail($$select bug_create_task(test.tkbug('TK Invoice total is wrong'), jsonb_build_object('projectId', test.tkproj('TK App'), 'assigneeId', test.id('tk_dev'), 'title', 'TK Not allowed'))$$,
  'and cannot give an AI Studio task', 'FORBIDDEN');
select test.login('tk_far');
select test.must_fail($$select bug_link_task(test.tkbug('TK Invoice total is wrong'), test.tkkey('TK Fix the discount'), null)$$,
  'a developer outside AI Studio cannot open the task, so cannot link it', 'not found');
select test.check((select v -> 'tasks' -> 0 ->> 'title' is null and v -> 'tasks' -> 0 ->> 'assigneeName' is null and not (v -> 'tasks' -> 0 ->> 'canOpen')::boolean
                          and v -> 'tasks' -> 0 ->> 'taskKey' = test.tkkey('TK Fix the discount') and v -> 'tasks' -> 0 ->> 'devStage' is not null
                     from (select bug_dev_detail(test.tkbug('TK Invoice total is wrong')) as v) x),
  'and reads only its ID and stage, not its title or person');
select test.must_fail($$select bug_unlink_task(test.tkbug('TK Invoice total is wrong'), test.tktask('TK Fix the discount'))$$,
  'nor removes a link somebody else made', 'Only the person who linked the task');

\echo '   creating the task from the ticket'
select test.login('tk_lead');
select test.check((select (v ->> 'canCreateTask')::boolean from (select bug_dev_detail(test.tkbug('TK Invoice total is wrong')) as v) x), 'the lead (an AI Studio Team Lead) is offered "Create a task"');
select test.check((select v -> 'createdTask' ->> 'title' = 'TK Check the other invoice totals' and v -> 'createdTask' ->> 'assigneeName' = 'TK Mem'
                          and jsonb_array_length(v -> 'tasks') = 2 and (v ->> 'duplicate')::boolean = false
                     from (select bug_create_task(test.tkbug('TK Invoice total is wrong'),
                                  jsonb_build_object('projectId', test.tkproj('TK App'), 'assigneeId', test.id('tk_mem'), 'title', 'TK Check the other invoice totals',
                                                     'taskType', 'RESEARCH', 'clientRequestId', 'tk-task-0001')) as v) x),
  'the lead creates a task from the ticket; it is linked');
select test.check((select (v ->> 'duplicate')::boolean and jsonb_array_length(v -> 'tasks') = 2
                     from (select bug_create_task(test.tkbug('TK Invoice total is wrong'),
                                  jsonb_build_object('projectId', test.tkproj('TK App'), 'assigneeId', test.id('tk_mem'), 'title', 'TK Check the other invoice totals',
                                                     'taskType', 'RESEARCH', 'clientRequestId', 'tk-task-0001')) as v) x),
  'a repeated request (a double click) makes no second task and no second link');
reset role;
select test.check((select count(*) = 1 from ai_studio_tasks where title = 'TK Check the other invoice totals'), 'one task');
select test.check((select count(*) = 2 from dev_bug_task_links where bug_id = test.tkbug('TK Invoice total is wrong')), 'two links');
select test.check((select count(*) = 2 and bool_and(visibility = 'DEV') from dev_bug_events where bug_id = test.tkbug('TK Invoice total is wrong') and kind = 'TASK_LINKED'),
  'each link is an internal history entry');
select test.check((select count(*) = 2 from audit_logs where action = 'DEV_BUG_TASK_LINKED' and entity_id = test.tkbug('TK Invoice total is wrong')), 'and audited');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tk_rep') and type = 'DEV_BUG_STATUS' and entity_id = test.tkbug('TK Invoice total is wrong')
                    and title like 'Work on your issue % is scheduled'), 'the reporter is told once that work is scheduled');
select test.check((select title not like '%' || (select reference from dev_bugs where title = 'TK Invoice total is wrong') || '%' from ai_studio_tasks where title = 'TK Check the other invoice totals'),
  'the database copies nothing of the ticket into the task (the task is what the developer wrote)');

\echo '   what the reporter reads'
set role authenticated;
select test.login('tk_rep');
select test.check((select v ->> 'work' = 'SCHEDULED' and v ->> 'tasks' is null and v ->> 'canLinkTask' is null and v ->> 'canCreateTask' is null
                          and not exists (select 1 from jsonb_array_elements(v -> 'history') h where h ->> 'kind' like 'TASK%')
                     from (select bug_my_detail(test.tkbug('TK Invoice total is wrong')) as v) x),
  'the reporter reads "work scheduled", no task, no internal history');
select test.check((select x ->> 'work' = 'SCHEDULED' from jsonb_array_elements(bug_my_list()) x where x ->> 'title' = 'TK Invoice total is wrong'), 'in their list too');
select test.must_fail($$select bug_link_task(test.tkbug('TK Invoice total is wrong'), 'TKA-1', null)$$, 'the reporter cannot link tasks', 'Developers team only');
select test.must_fail($$select ai_studio_task_tickets(test.tktask('TK Fix the discount'))$$, 'nor open a task''s tickets', 'FORBIDDEN');

\echo '   a task''s tickets: developers only'
select test.login('tk_dev');
select test.check((select jsonb_array_length(v) = 1 and v -> 0 ->> 'title' = 'TK Invoice total is wrong' and v -> 0 ->> 'priority' = 'HIGH'
                     from (select ai_studio_task_tickets(test.tktask('TK Fix the discount')) as v) x), 'a developer reads the tickets of a task they may open');
select test.login('tk_mem');
select test.check(ai_studio_task_tickets(test.tktask('TK Check the other invoice totals')) is null, 'an AI Studio member who is not a developer reads none (null)');
select test.login('sa');
select test.check(ai_studio_task_tickets(test.tktask('TK Fix the discount')) is null, 'nor the Managing Director, who opens every task (D8)');
select test.must_fail($$select bug_link_task(test.tkbug('TK Invoice total is wrong'), test.tkkey('TK Fix the discount'), null)$$, 'who cannot link either', 'Developers team only');
select test.login('tk_far');
select test.must_fail($$select ai_studio_task_tickets(test.tktask('TK Fix the discount'))$$, 'a developer outside AI Studio opens no task', 'FORBIDDEN');

\echo '   no work on a duplicate, a closed or a rejected ticket'
select test.login('tk_lead');
select bug_mark_duplicate(test.tkbug('TK Same total problem'), (select reference from dev_bugs where title = 'TK Invoice total is wrong'), null, null);
select test.must_fail($$select bug_link_task(test.tkbug('TK Same total problem'), test.tkkey('TK Fix the discount'), null)$$,
  'a duplicate takes no work (the original does)', 'link the work to the original ticket');
select test.check(not (bug_dev_detail(test.tkbug('TK Same total problem')) ->> 'canLinkTask')::boolean, 'and offers no link');

\echo '   the last linked task is completed'
select test.login('tk_dev');
select ai_studio_task_move(test.tktask('TK Fix the discount'), 'IN_DEVELOPMENT');
select test.login('tk_lead');
select ai_studio_task_move(test.tktask('TK Fix the discount'), 'DONE');
reset role;
select test.check((select count(*) = 0 from notifications where type = 'DEV_BUG_TASKS_DONE' and entity_id = test.tkbug('TK Invoice total is wrong')),
  'one of two tasks done: nobody is asked yet');
set role authenticated;
select test.login('tk_mem');
select ai_studio_task_move(test.tktask('TK Check the other invoice totals'), 'IN_DEVELOPMENT');
select test.login('tk_lead');
select ai_studio_task_move(test.tktask('TK Check the other invoice totals'), 'DONE');
reset role;
select test.check((select count(*) = 1 from notifications where type = 'DEV_BUG_TASKS_DONE' and entity_id = test.tkbug('TK Invoice total is wrong') and recipient_id = test.id('tk_dev')),
  'the last task done: the developer who linked a task is asked to resolve the ticket');
select test.check(not exists (select 1 from notifications where type = 'DEV_BUG_TASKS_DONE' and entity_id = test.tkbug('TK Invoice total is wrong') and recipient_id = test.id('tk_lead')),
  'not the lead who completed it (nobody is told about their own action)');
select test.check(not exists (select 1 from notifications where type = 'DEV_BUG_TASKS_DONE' and recipient_id in (test.id('tk_rep'), test.id('tk_mem'), test.id('sa'))),
  'never the reporter, a non-developer or the Managing Director');
select test.check((select status = 'PENDING' from dev_bugs where title = 'TK Invoice total is wrong'), 'the ticket is not resolved automatically');
select test.check((select count(*) = 1 from dev_bug_events where bug_id = test.tkbug('TK Invoice total is wrong') and kind = 'TASKS_DONE' and visibility = 'DEV'), 'an internal history entry says so');
set role authenticated;
select test.login('tk_rep');
select test.check((bug_my_detail(test.tkbug('TK Invoice total is wrong')) ->> 'work') = 'DONE', 'the reporter reads that the fix is done');
-- reopened and completed again: asked again only once the earlier notice is read (notify_once)
select test.login('tk_lead');
select ai_studio_task_move(test.tktask('TK Fix the discount'), 'IN_DEVELOPMENT', 'One more case');
select test.check((bug_dev_detail(test.tkbug('TK Invoice total is wrong')) ->> 'work') = 'SCHEDULED', 'a task back in development: work scheduled again');
select ai_studio_task_move(test.tktask('TK Fix the discount'), 'DONE');
reset role;
select test.check((select count(*) = 1 from notifications where type = 'DEV_BUG_TASKS_DONE' and entity_id = test.tkbug('TK Invoice total is wrong') and recipient_id = test.id('tk_dev')),
  'an unread notice is not repeated');

\echo '   removing a link'
set role authenticated;
select test.login('tk_dev');
select test.check((select (v ->> 'changed')::boolean and jsonb_array_length(v -> 'tasks') = 1
                     from (select bug_unlink_task(test.tkbug('TK Invoice total is wrong'), test.tktask('TK Fix the discount')) as v) x), 'the developer removes the link they made');
select test.check((select (v ->> 'changed')::boolean = false from (select bug_unlink_task(test.tkbug('TK Invoice total is wrong'), test.tktask('TK Fix the discount')) as v) x),
  'removing it again changes nothing');
select test.login('tk_lead');
select test.check((select (v ->> 'changed')::boolean and v ->> 'work' = 'NONE' from (select bug_unlink_task(test.tkbug('TK Invoice total is wrong'), test.tktask('TK Check the other invoice totals')) as v) x),
  'the lead removes any link; no work left');
reset role;
select test.check((select count(*) = 2 from audit_logs where action = 'DEV_BUG_TASK_UNLINKED' and entity_id = test.tkbug('TK Invoice total is wrong')), 'each removal is audited');
select test.check((select count(*) = 2 from ai_studio_tasks where title in ('TK Fix the discount', 'TK Check the other invoice totals')), 'the tasks themselves stay');

\echo '   the table'
select test.check(not has_table_privilege('authenticated', 'public.dev_bug_task_links', 'select') and not has_table_privilege('authenticated', 'public.dev_bug_task_links', 'insert'),
  'the links are read and written only through their functions');
select test.check(not has_function_privilege('anon', 'public.bug_link_task(uuid, text, text)', 'execute') and not has_function_privilege('anon', 'public.ai_studio_task_tickets(uuid)', 'execute')
                  and not has_function_privilege('authenticated', 'private.tg_ai_studio_tickets_done()', 'execute'), 'nothing is callable without signing in');
select test.must_fail($$insert into dev_bug_task_links (bug_id, task_id) values (test.tkbug('TK Invoice total is wrong'), gen_random_uuid())$$,
  'a link to a task that does not exist is refused by the table', 'foreign key');
\echo '=== DEV TICKET TASK LINKS TESTS PASSED ==='
