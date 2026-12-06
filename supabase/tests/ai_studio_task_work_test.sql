-- =============================================================================
-- AI Studio developer management, Phase 2c (migration 20270411000500): the people on a task, its checklist, blockers and notes.
--  - the Team Lead who gave the task adds a contributor, a code reviewer and a QA reviewer, under the rules of giving a task; nobody reviews or
--    tests their own task, the QA reviewer is not a contributor (D4); the assignee and other members cannot add people;
--  - a person on a task opens it (by its address too) and finds it under "Tasks I help on"; the task lists are unchanged for them;
--  - the checklist: kept by the assignee and the Team Lead, ticked by the people on the task, nobody else; nothing moves the stage;
--  - blockers: raised and resolved with history, audit and notifications; a repeated raise is one blocker; the task row says blocked;
--  - notes from the people on the task, once per request key; refusals for other teams, other departments and a completed task.
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 2c: people on a task, checklist, blockers, notes'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270411000500_ai_studio_task_work.sql
\i supabase/migrations/20270411000500_ai_studio_task_work.sql

delete from ai_studio_tasks where title like 'TW %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TW %');
delete from ai_studio_projects where name like 'TW %';
delete from auth.users where email like 'tw.%@example.com';
delete from test.users where name like 'tw\_%';

create or replace function test.twmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'tw.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TW ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.twmk('tw_lead', 'TEAM_HEAD'), test.twmk('tw_lead2', 'TEAM_HEAD'), test.twmk('tw_mem', 'TEAM_MEMBER'), test.twmk('tw_dev', 'TEAM_MEMBER'),
       test.twmk('tw_qa', 'TEAM_MEMBER'), test.twmk('tw_other', 'TEAM_MEMBER'), test.twmk('tw_off', 'TEAM_MEMBER'), test.twmk('tw_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('tw_lead') where id in (test.id('tw_mem'), test.id('tw_dev'), test.id('tw_qa'), test.id('tw_off'));
update profiles set manager_id = test.id('tw_lead2') where id = test.id('tw_other');
insert into ai_studio_projects (name, code) values ('TW Project', 'TWP');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'TW Project' and u.name in ('tw_lead', 'tw_mem', 'tw_dev', 'tw_qa', 'tw_other', 'tw_lead2');
create temp table tw (k text primary key, v uuid);
grant all on tw to authenticated;
insert into tw select 'p', id from ai_studio_projects where name = 'TW Project';
create or replace function test.twtask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.twget(p_title text) returns jsonb language sql as $$ select ai_studio_task_get(test.twtask(p_title)) $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
select test.login('tw_lead');
insert into tw select 'T', (ai_studio_task_create(jsonb_build_object('projectId', (select v from tw where k = 'p'), 'assigneeId', test.id('tw_mem'),
                                                                     'title', 'TW Feature', 'taskType', 'FEATURE')) ->> 'id')::uuid;
select test.check((test.twget('TW Feature') -> 'people') = '[]'::jsonb and (test.twget('TW Feature') -> 'checklist') = '[]'::jsonb
                  and (test.twget('TW Feature') ->> 'blocked')::boolean = false and (test.twget('TW Feature') ->> 'canManagePeople')::boolean,
  'a new task has nobody else on it, no checklist, no blocker; its Team Lead manages its people');

\echo '   people on a task'
select test.check((ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_dev'), 'CONTRIBUTOR') ->> 'added')::boolean, 'the Team Lead adds a contributor');
select test.check(not (ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_dev'), 'CONTRIBUTOR') ->> 'added')::boolean, 'adding them again changes nothing');
select test.check((ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_dev'), 'REVIEWER') ->> 'added')::boolean, 'a contributor can also review the code');
select test.check((ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_qa'), 'QA') ->> 'added')::boolean, 'and a QA reviewer');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_mem'), 'REVIEWER')$$, 'the assignee does not review their own task', 'cannot review or test their own');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_dev'), 'QA')$$, 'a contributor is not the QA reviewer (D4)', 'contributor to the task cannot be its QA');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_qa'), 'CONTRIBUTOR')$$, 'nor the other way round', 'QA reviewer of the task cannot also contribute');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_dev'), 'OWNER')$$, 'an unknown role is refused', 'Choose contributor');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_off'), 'CONTRIBUTOR')$$, 'someone not on the project is refused', 'is not on "TW Project"');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_lead2'), 'REVIEWER')$$, 'a Team Lead adds Team Members only', 'A Team Lead adds Team Members');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_sales'), 'CONTRIBUTOR')$$, 'someone of another department is refused', 'active Team Lead or Team Member of AI Studio');
select test.check((ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_other'), 'CONTRIBUTOR') ->> 'added')::boolean,
  'another team''s member on a project the Team Lead is on can be added (as for giving a task)');
select test.check((ai_studio_task_people_remove(test.twtask('TW Feature'), test.id('tw_other'), 'CONTRIBUTOR') ->> 'removed')::boolean, 'and removed');
select test.check(not (ai_studio_task_people_remove(test.twtask('TW Feature'), test.id('tw_other'), 'CONTRIBUTOR') ->> 'removed')::boolean, 'removing them again changes nothing');
select test.check(jsonb_array_length(test.twget('TW Feature') -> 'people') = 3, 'the task window lists the three roles');
reset role;
select test.check((select count(*) from audit_logs where entity_id = (select v from tw where k = 'T') and action = 'AI_STUDIO_TASK_PERSON_ADDED') = 4
                  and (select count(*) from audit_logs where entity_id = (select v from tw where k = 'T') and action = 'AI_STUDIO_TASK_PERSON_REMOVED') = 1,
  'adding and removing people is on the audit trail');
select test.check((select count(*) from notifications where recipient_id = test.id('tw_qa') and type = 'AI_STUDIO_TASK_PEOPLE' and title like 'You are the QA reviewer%') = 1,
  'the QA reviewer is told');
set role authenticated;
select test.login('tw_mem');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_other'), 'CONTRIBUTOR')$$, 'the assignee cannot add people', 'FORBIDDEN: Only the Team Lead who gave this task');
select test.login('tw_lead2');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_other'), 'CONTRIBUTOR')$$, 'another Team Lead cannot see the task', 'NOT_FOUND');
select test.login('tw_sales');
select test.must_fail($$select ai_studio_task_get(test.twtask('TW Feature'))$$, 'another department is refused', 'FORBIDDEN');

\echo '   the people on the task see it'
select test.login('tw_dev');
select test.check(test.twget('TW Feature') -> 'myTaskRoles' = '["CONTRIBUTOR", "REVIEWER"]'::jsonb and (test.twget('TW Feature') ->> 'canWorkOn')::boolean
                  and not (test.twget('TW Feature') ->> 'canUpdate')::boolean and not (test.twget('TW Feature') ->> 'canDelete')::boolean
                  and not (test.twget('TW Feature') ->> 'canManagePeople')::boolean,
  'a contributor opens the task, works on it, and does not update its progress, delete it or manage its people');
select test.check(ai_studio_task_resolve(test.twget('TW Feature') ->> 'taskKey') = test.twtask('TW Feature'), 'and opens it by its ID');
select test.check((select count(*) from jsonb_array_elements(ai_studio_tasks_helping()) x where x ->> 'title' = 'TW Feature' and x -> 'myTaskRoles' ? 'REVIEWER') = 1,
  'it is in their tasks to help on, with their roles');
select test.check(not exists (select 1 from jsonb_array_elements(ai_studio_tasks_page('mine') -> 'items') x where x ->> 'title' = 'TW Feature'),
  'their own task list is unchanged (only tasks assigned to them)');
select test.must_fail($$select ai_studio_task_update(test.twtask('TW Feature'), 'IN_PROGRESS', 20, 'Mine now')$$, 'a contributor does not change the progress', 'NOT_FOUND|FORBIDDEN');
select test.login('tw_other');
select test.must_fail($$select ai_studio_task_get(test.twtask('TW Feature'))$$, 'someone removed from the task no longer opens it', 'NOT_FOUND');
select test.check(ai_studio_tasks_helping() = '[]'::jsonb, 'and has nothing to help on');

\echo '   the checklist'
select test.login('tw_mem');
insert into tw select 'c1', (ai_studio_checklist_add(test.twtask('TW Feature'), '  Write the migration ') ->> 'id')::uuid;
insert into tw select 'c2', (ai_studio_checklist_add(test.twtask('TW Feature'), 'Add the screen') ->> 'id')::uuid;
select test.check((select string_agg(x ->> 'text', '|' order by ord) from jsonb_array_elements(test.twget('TW Feature') -> 'checklist') with ordinality a(x, ord))
                  = 'Write the migration|Add the screen', 'the assignee adds steps, kept in order and trimmed');
select test.must_fail($$select ai_studio_checklist_add(test.twtask('TW Feature'), '   ')$$, 'an empty step is refused', 'Write the step');
select test.must_fail($$select ai_studio_checklist_add(test.twtask('TW Feature'), repeat('x', 301))$$, 'a step of more than 300 characters is refused', 'Write the step');
select test.login('tw_dev');
select test.must_fail($$select ai_studio_checklist_add(test.twtask('TW Feature'), 'Mine')$$, 'a contributor does not add steps', 'FORBIDDEN');
select test.check((ai_studio_checklist_set((select v from tw where k = 'c1'), true) ->> 'doneByName') = 'TW Dev', 'a contributor ticks a step, with their name');
select test.check((ai_studio_checklist_set((select v from tw where k = 'c1'), true) ->> 'doneByName') = 'TW Dev', 'ticking it again keeps who did it');
select test.must_fail($$select ai_studio_checklist_remove((select v from tw where k = 'c2'))$$, 'a contributor does not remove steps', 'FORBIDDEN');
select test.login('tw_lead');
select test.check((ai_studio_checklist_set((select v from tw where k = 'c1'), false) ->> 'doneAt') is null, 'the Team Lead unticks it');
select test.check((ai_studio_checklist_remove((select v from tw where k = 'c2')) ->> 'removed')::boolean, 'and removes a step');
select test.login('tw_lead2');
select test.must_fail($$select ai_studio_checklist_set((select v from tw where k = 'c1'), true)$$, 'another Team Lead cannot tick it', 'NOT_FOUND');
select test.login('tw_mem');
select test.check((ai_studio_checklist_set((select v from tw where k = 'c1'), true) ->> 'done')::boolean, 'the assignee ticks every step');
select test.check((test.twget('TW Feature') ->> 'devStage') = 'ASSIGNED', 'a full checklist moves nothing');

\echo '   blockers'
select test.login('tw_dev');
insert into tw select 'b1', (ai_studio_blocker_raise(test.twtask('TW Feature'),
  jsonb_build_object('category', 'EXTERNAL_API', 'description', 'The payment API returns 500', 'needsFromId', test.id('tw_lead'), 'expectedNextAction', 'Ask the vendor')) ->> 'id')::uuid;
select test.check((ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"EXTERNAL_API","description":"  the payment API returns 500 "}') ->> 'duplicate')::boolean
                  and (ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"EXTERNAL_API","description":"the payment API returns 500"}') ->> 'id')::uuid = (select v from tw where k = 'b1'),
  'raising the same blocker again returns the open one');
select test.must_fail($$select ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"WEATHER","description":"Rain"}')$$, 'an unknown kind is refused', 'Choose what kind');
select test.must_fail($$select ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"OTHER","description":"x"}')$$, 'a blocker is described', 'Describe what blocks');
select test.must_fail(format($$select ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"OTHER","description":"Waiting","needsFromId":"%s"}')$$, test.id('tw_sales')),
  'the person it waits for is in AI Studio', 'must be an active member of AI Studio');
select test.check((test.twget('TW Feature') ->> 'blocked')::boolean and (test.twget('TW Feature') -> 'blockers' -> 0 ->> 'needsFromName') = 'TW Lead',
  'the task is blocked, and says on whom it waits');
select test.login('tw_lead');
select test.check(exists (select 1 from jsonb_array_elements(ai_studio_tasks_page('team') -> 'items') x where x ->> 'title' = 'TW Feature'),
  'the Team Lead''s list still shows the task');
reset role;
select test.check((select count(*) from notifications where type = 'AI_STUDIO_TASK_BLOCKER' and entity_id = (select v from tw where k = 'T')
                     and recipient_id in (test.id('tw_mem'), test.id('tw_lead'))) = 2
                  and not exists (select 1 from notifications where type = 'AI_STUDIO_TASK_BLOCKER' and recipient_id = test.id('tw_dev')),
  'the assignee and the Team Lead are told once each; the person who raised it is not');
select test.check((select count(*) from ai_studio_task_updates where task_id = (select v from tw where k = 'T') and kind = 'BLOCKER') = 1
                  and (select count(*) from audit_logs where entity_id = (select v from tw where k = 'T') and action = 'AI_STUDIO_TASK_BLOCKER_RAISED') = 1,
  'one history entry and one audit row for the blocker');
set role authenticated;
select test.login('tw_qa');
select test.must_fail($$select ai_studio_blocker_resolve((select v from tw where k = 'b1'), 'Fine')$$, 'a QA reviewer who did not raise it cannot resolve it', 'FORBIDDEN');
select test.login('tw_dev');
select test.check(not (ai_studio_blocker_resolve((select v from tw where k = 'b1'), 'The vendor fixed it') ->> 'duplicate')::boolean, 'the person who raised it resolves it');
select test.check((ai_studio_blocker_resolve((select v from tw where k = 'b1'), 'Again') ->> 'duplicate')::boolean, 'resolving it again changes nothing');
select test.check(not (test.twget('TW Feature') ->> 'blocked')::boolean and (test.twget('TW Feature') -> 'blockers' -> 0 ->> 'resolution') = 'The vendor fixed it',
  'the task is no longer blocked; the blocker stays in its history');
select test.check((ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"EXTERNAL_API","description":"The payment API returns 500"}') ->> 'duplicate') = 'false',
  'the same problem coming back is a new blocker');

\echo '   notes'
select test.check(not (ai_studio_task_note(test.twtask('TW Feature'), 'Reviewed the first part', 'tw-note-000001') ->> 'duplicate')::boolean, 'a contributor adds a note');
select test.check((ai_studio_task_note(test.twtask('TW Feature'), 'Reviewed the first part', 'tw-note-000001') ->> 'duplicate')::boolean, 'the same request again is one note');
select test.must_fail($$select ai_studio_task_note(test.twtask('TW Feature'), 'ok')$$, 'a note has at least 3 characters', 'Write the note');
select test.must_fail($$select ai_studio_task_note(test.twtask('TW Feature'), 'Good note', 'bad key')$$, 'a malformed request key is refused', 'request key is malformed');
select test.check((test.twget('TW Feature') -> 'history' -> 0 ->> 'kind') = 'CONTRIBUTION' and (test.twget('TW Feature') -> 'history' -> 0 -> 'details' -> 'roles') ? 'REVIEWER',
  'the note is in the history with the author''s roles');
select test.check((test.twget('TW Feature') ->> 'progress')::int = 0, 'and the progress is the assignee''s');
select test.login('tw_off');
select test.must_fail($$select ai_studio_task_note(test.twtask('TW Feature'), 'Let me in')$$, 'someone not on the task cannot add a note', 'NOT_FOUND');

\echo '   a completed task'
-- completed as Phase 2b does it: the assignee hands it on, the Team Lead who gave it approves each stage
select test.login('tw_mem');
select ai_studio_task_move(test.twtask('TW Feature'), 'IN_DEVELOPMENT');
select ai_studio_task_move(test.twtask('TW Feature'), 'CODE_REVIEW');
select test.login('tw_lead');
select ai_studio_task_move(test.twtask('TW Feature'), 'TESTING');
select ai_studio_task_move(test.twtask('TW Feature'), 'READY_FOR_RELEASE');
select ai_studio_task_move(test.twtask('TW Feature'), 'DEPLOYED');
select ai_studio_task_move(test.twtask('TW Feature'), 'DONE');
select test.check((test.twget('TW Feature') ->> 'status') = 'COMPLETED', 'the task is completed');
set role authenticated;
select test.login('tw_dev');
select test.check(not (test.twget('TW Feature') ->> 'canWorkOn')::boolean, 'nobody works on a completed task');
select test.must_fail($$select ai_studio_checklist_set((select v from tw where k = 'c1'), false)$$, 'its checklist is kept', 'completed task cannot change');
select test.must_fail($$select ai_studio_task_note(test.twtask('TW Feature'), 'Late note')$$, 'no new note', 'completed task cannot change');
select test.must_fail($$select ai_studio_blocker_raise(test.twtask('TW Feature'), '{"category":"OTHER","description":"Too late"}')$$, 'no new blocker', 'completed task cannot change');
select test.check(not (ai_studio_blocker_resolve((select (x ->> 'id')::uuid from jsonb_array_elements(test.twget('TW Feature') -> 'blockers') x where x ->> 'resolvedAt' is null),
                       'Closed with the task') ->> 'duplicate')::boolean, 'an open blocker can still be closed by the person who raised it');
select test.login('tw_lead');
select test.must_fail($$select ai_studio_task_people_add(test.twtask('TW Feature'), test.id('tw_other'), 'CONTRIBUTOR')$$, 'nobody is added to a completed task', 'completed task cannot change');

\echo '   privileges'
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_people_add(uuid, uuid, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_blocker_raise(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_checklist_set(uuid, boolean)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_note(uuid, text, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_tasks_helping()', 'execute'), 'nothing is callable without signing in');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_task_people', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_task_checklist', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_task_blockers', 'select'), 'the tables are read only through their functions');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'TW %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TW %');
delete from ai_studio_projects where name like 'TW %';
delete from auth.users where email like 'tw.%@example.com';
delete from test.users where name like 'tw\_%';
\echo '=== AI STUDIO PHASE 2C TASK WORK TESTS PASSED ==='
