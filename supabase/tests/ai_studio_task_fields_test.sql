-- =============================================================================
-- AI Studio developer management, Phase 2a (migration 20270414000200): project codes, task IDs, task types and the structured fields.
--  - a project's code: format, unique, who may set it, and locked once its tasks have IDs; the existing tasks get IDs in creation order;
--  - a new task gets the next ID of its project (also through the earlier ai_studio_task_assign), and keeps it;
--  - ai_studio_task_create: the new fields are checked again in the database, and a repeated request returns the first task (no duplicate);
--  - ai_studio_task_details_save: who may change the fields, the version check (a stale screen is told), the history and the audit;
--  - ai_studio_task_resolve: an ID opens only a task the caller may see;
--  - refusals for a Team Member, another team's Team Lead and another department.
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 2a: project codes, task IDs and the task fields'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414000200_ai_studio_task_fields.sql
\i supabase/migrations/20270414000200_ai_studio_task_fields.sql

delete from ai_studio_tasks where title like 'TF %';
delete from ai_studio_projects where name like 'TF %';
delete from auth.users where email like 'tf.%@example.com';
delete from test.users where name like 'tf\_%';

create or replace function test.tfmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'tf.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TF ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.tfmk('tf_lead', 'TEAM_HEAD'), test.tfmk('tf_lead2', 'TEAM_HEAD'), test.tfmk('tf_mem', 'TEAM_MEMBER'), test.tfmk('tf_mem2', 'TEAM_MEMBER'),
       test.tfmk('tf_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('tf_lead') where id = test.id('tf_mem');
update profiles set manager_id = test.id('tf_lead2') where id = test.id('tf_mem2');
insert into ai_studio_projects (name) values ('TF Old'), ('TF New');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u
 where p.name in ('TF Old', 'TF New') and u.name in ('tf_lead', 'tf_mem', 'tf_lead2', 'tf_mem2');
create temp table tf (k text primary key, v uuid);
grant all on tf to authenticated;
insert into tf select 'old', id from ai_studio_projects where name = 'TF Old';
insert into tf select 'new', id from ai_studio_projects where name = 'TF New';
-- two tasks made before the project had a code (inserted in this order, a moment apart)
insert into ai_studio_tasks (project_id, title, assigned_by, assignee_id, created_at)
select (select v from tf where k = 'old'), t, test.id('tf_lead'), test.id('tf_mem'), now() - d * interval '1 hour'
  from (values ('TF first', 2), ('TF second', 1)) v(t, d);
grant execute on all functions in schema test to anon, authenticated;

\echo '   the three existing projects'
select test.check((select count(*) = 1 from ai_studio_projects where name = 'AI CRM' and code = 'CRM')
               or not exists (select 1 from ai_studio_projects where name = 'AI CRM'), 'AI CRM has the code CRM');
select test.check((select count(*) from ai_studio_projects where code is not null and name not in ('AI CRM', 'AIQR', 'AI Website')) = 0,
  'no other project is given a code by the migration');
select test.check((select count(*) from ai_studio_tasks where title like 'TF %' and task_key is not null) = 0, 'a project without a code gives no IDs');

\echo '   setting a project''s code'
set role authenticated;
select test.login('tf_lead');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"code":"TFO"}')$$, (select v from tf where k = 'old')), 'a Team Lead cannot set a project code', 'FORBIDDEN');
select test.login('sa');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"code":"t"}')$$, (select v from tf where k = 'old')), 'a code is 2 to 10 capitals or digits', 'VALIDATION_ERROR');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"code":"1AB"}')$$, (select v from tf where k = 'old')), 'and starts with a letter', 'VALIDATION_ERROR');
select test.check((ai_studio_project_details_save((select v from tf where k = 'old'), '{"code":"tfo"}') ->> 'tasksWithIds')::int = 2,
  'the Managing Director sets the code (lower case is made capital) and the existing tasks get IDs');
reset role;
select test.check((select string_agg(task_key, ',' order by created_at) from ai_studio_tasks where project_id = (select v from tf where k = 'old')) = 'TFO-0001,TFO-0002',
  'the existing tasks are numbered in the order they were made');
select test.check((select next_task_number from ai_studio_projects where name = 'TF Old') = 2, 'and the project counts on from there');
set role authenticated;
select test.login('sa');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"code":"TFX"}')$$, (select v from tf where k = 'old')),
  'the code cannot change once its tasks have IDs', 'CONFLICT');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"code":"TFO"}')$$, (select v from tf where k = 'new')), 'two projects cannot share a code', 'CONFLICT');
select test.check((ai_studio_project_details_save((select v from tf where k = 'new'),
                    jsonb_build_object('code', 'TFN', 'businessObjective', 'Ship the new flow', 'leadId', test.id('tf_lead'), 'priority', 'HIGH', 'startDate', '2027-01-04',
                                       'repositoryLinks', jsonb_build_array(jsonb_build_object('label', 'Main', 'url', 'https://example.com/repo')))) ->> 'code') = 'TFN',
  'the other details are saved with the code');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"leadId":"%s"}')$$, (select v from tf where k = 'new'), test.id('tf_mem')),
  'the project lead must be a Team Lead', 'VALIDATION_ERROR');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"repositoryLinks":[{"label":"x","url":"javascript:alert(1)"}]}')$$, (select v from tf where k = 'new')),
  'a repository link must be http(s)', 'VALIDATION_ERROR');
select test.check((select exists (select 1 from jsonb_array_elements(ai_studio_projects_list()) p
                                   where p ->> 'code' = 'TFN' and p #>> '{lead,name}' = 'TF Lead' and p ->> 'priority' = 'HIGH' and (p ->> 'codeLocked')::boolean = false)),
  'the project list shows the code and the details');
reset role;
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_PROJECT_DETAILS_UPDATED' and entity_id in (select v from tf)) = 2, 'both changes are on the audit trail');

\echo '   a new task: its ID, its fields, once'
set role authenticated;
select test.login('tf_lead');
insert into tf select 'T1', (ai_studio_task_create(jsonb_build_object(
  'projectId', (select v from tf where k = 'old'), 'assigneeId', test.id('tf_mem'), 'title', 'TF Build the login page', 'priority', 'URGENT',
  'dueDate', (now() at time zone 'Asia/Kolkata')::date + 5, 'clientRequestId', 'tf-request-0001',
  'taskType', 'FEATURE', 'complexity', 'MEDIUM', 'estimateHours', 6.25, 'businessObjective', 'Let people sign in',
  'acceptanceCriteria', jsonb_build_array('  Sign in works  ', jsonb_build_object('text', 'Errors are shown'), ''),
  'tech', jsonb_build_object('expectedBehaviour', 'A form', 'branch', 'feature/login', 'pullRequestLinks', jsonb_build_array('https://example.com/pr/1')),
  'startDate', (now() at time zone 'Asia/Kolkata')::date, 'attachments', jsonb_build_array('https://example.com/spec'))) ->> 'id')::uuid;
reset role;
select test.check((select attachments = '["https://example.com/spec"]'::jsonb from ai_studio_tasks where id = (select v from tf where k = 'T1')),
  'the links the form sends (attachments) are kept');
select test.check((select task_key = 'TFO-0003' and task_type = 'FEATURE' and complexity = 'MEDIUM' and estimate_hours = 6.3 and start_date is not null
                          and original_due_date = due_date and acceptance_criteria = '[{"text":"Sign in works"},{"text":"Errors are shown"}]'::jsonb
                          and tech = '{"expectedBehaviour":"A form","branch":"feature/login","pullRequestLinks":["https://example.com/pr/1"]}'::jsonb
                     from ai_studio_tasks where id = (select v from tf where k = 'T1')),
  'the task has the next ID of its project and the fields, cleaned (blank criteria dropped, the estimate to one decimal)');
set role authenticated;
select test.login('tf_lead');
select test.check((select (r ->> 'duplicate')::boolean and r ->> 'id' = (select v::text from tf where k = 'T1')
                     from (select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'old'), 'assigneeId', test.id('tf_mem'),
                             'title', 'TF Build the login page', 'clientRequestId', 'tf-request-0001')) r) x),
  'the same request again (a double click, a retry) returns the first task');
reset role;
select test.check((select count(*) from ai_studio_tasks where title = 'TF Build the login page') = 1, 'and no second task is made');
set role authenticated;
select test.login('tf_lead');
select test.check((ai_studio_task_get((select v from tf where k = 'T1')) -> 'acceptanceCriteria') = '[{"text":"Sign in works"},{"text":"Errors are shown"}]'::jsonb,
  'the task window has the acceptance criteria');
select test.check((ai_studio_task_get((select v from tf where k = 'T1')) ->> 'taskKey') = 'TFO-0003', 'and the ID');
-- the earlier form still works and its task gets the next ID too
insert into tf select 'T2', (ai_studio_task_assign((select v from tf where k = 'old'), test.id('tf_mem'), 'TF Old form task', null, 'LOW', null) ->> 'id')::uuid;
select test.check((ai_studio_task_get((select v from tf where k = 'T2')) ->> 'taskKey') = 'TFO-0004', 'the earlier assign form gives the next ID as well');

\echo '   the fields are checked in the database'
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x', 'taskType', 'EPIC'))$$,
  'an unknown task type', 'VALIDATION_ERROR: Choose a task type');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x', 'complexity', 'HUGE'))$$,
  'an unknown complexity', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x', 'estimateHours', 0.2))$$,
  'an estimate below half an hour', 'VALIDATION_ERROR: The estimate');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x', 'estimateHours', 'six'))$$,
  'an estimate that is not a number', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x',
                         'acceptanceCriteria', (select jsonb_agg('c' || g) from generate_series(1, 21) g)))$$, 'more than 20 acceptance criteria', 'VALIDATION_ERROR: Up to 20');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x',
                         'tech', jsonb_build_object('documentationLinks', jsonb_build_array('ftp://x'))))$$, 'a link that is not http(s)', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x',
                         'tech', jsonb_build_object('secretNotes', 'x')))$$, 'an unknown technical section', 'VALIDATION_ERROR: Unknown technical section');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x',
                         'tech', jsonb_build_object('branch', 'main; rm -rf')))$$, 'a branch name with other characters', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x', 'clientRequestId', 'short'))$$,
  'a malformed request key', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_lead2'), 'title', 'TF x'))$$,
  'the earlier rules still hold (a Team Lead gives tasks to Team Members)', 'FORBIDDEN');
reset role;
select test.check((select count(*) from ai_studio_tasks where title = 'TF x') = 0, 'nothing refused was saved');

\echo '   changing the fields'
set role authenticated;
select test.login('tf_lead');
create temp table tf_v as select (ai_studio_task_get((select v from tf where k = 'T1')) ->> 'version')::int as v;
select test.check((ai_studio_task_details_save((select v from tf where k = 'T1'), jsonb_build_object('taskType', 'BUG_FIX', 'complexity', 'LARGE', 'estimateHours', 10,
                    'acceptanceCriteria', jsonb_build_array('Sign in works')), (select v from tf_v)) ->> 'taskType') = 'BUG_FIX', 'the Team Lead who gave it changes the fields');
select test.must_fail(format($$select ai_studio_task_details_save(%L, '{"taskType":"FEATURE"}', %s)$$, (select v from tf where k = 'T1'), (select v from tf_v)),
  'a screen that loaded an older version is told', 'CONFLICT: Someone changed this task');
select test.check((select details -> 'taskType' = '{"from":"FEATURE","to":"BUG_FIX"}'::jsonb and details ->> 'businessObjective' = 'changed' and details ->> 'tech' = 'changed'
                     from ai_studio_task_get((select v from tf where k = 'T1')) g, jsonb_to_recordset(g -> 'history') as h(kind text, details jsonb)
                    where kind = 'EDITED' limit 1),
  'the history says what changed (the long texts only that they changed); the absent ones are cleared');
select test.check((ai_studio_task_get((select v from tf where k = 'T1')) ->> 'version')::int > (select v from tf_v), 'the version moved on');
reset role;
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_TASK_DETAILS_EDITED' and entity_id = (select v from tf where k = 'T1')) = 1, 'and it is on the audit trail');
select test.check((select task_key from ai_studio_tasks where id = (select v from tf where k = 'T1')) = 'TFO-0003', 'the ID never changes');
set role authenticated;
select test.login('tf_mem');
select test.must_fail(format($$select ai_studio_task_details_save(%L, '{"taskType":"FEATURE"}')$$, (select v from tf where k = 'T1')), 'the Team Member cannot change the fields', 'FORBIDDEN');
select test.must_fail($$select ai_studio_task_create(jsonb_build_object('projectId', (select v from tf where k = 'new'), 'assigneeId', test.id('tf_mem'), 'title', 'TF x'))$$,
  'nor create a task', 'FORBIDDEN');
select test.login('tf_lead2');
select test.must_fail(format($$select ai_studio_task_details_save(%L, '{"taskType":"FEATURE"}')$$, (select v from tf where k = 'T1')),
  'another team''s Team Lead cannot change them', 'NOT_FOUND|FORBIDDEN');

\echo '   opening a task by its ID'
select test.login('tf_mem');
select test.check(ai_studio_task_resolve('tfo-0003') = (select v from tf where k = 'T1'), 'the assignee opens the task by its ID (any case)');
select test.check(ai_studio_task_resolve((select v::text from tf where k = 'T1')) = (select v from tf where k = 'T1'), 'or by its uuid');
select test.must_fail($$select ai_studio_task_resolve('TFO-9999')$$, 'an ID that does not exist', 'NOT_FOUND');
select test.must_fail($$select ai_studio_task_resolve('nonsense; select 1')$$, 'nonsense', 'NOT_FOUND');
select test.login('tf_mem2');
select test.must_fail($$select ai_studio_task_resolve('TFO-0003')$$, 'another team''s member gets the same answer as for a missing task', 'NOT_FOUND');
select test.login('tf_sales');
select test.must_fail($$select ai_studio_task_resolve('TFO-0003')$$, 'another department is refused', 'FORBIDDEN');
select test.must_fail(format($$select ai_studio_project_details_save(%L, '{"code":"ZZ"}')$$, (select v from tf where k = 'new')), 'and cannot set a code', 'FORBIDDEN');
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_create(jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_resolve(text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_details_save(uuid, jsonb, integer)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_project_details_save(uuid, jsonb)', 'execute'), 'nothing is callable without signing in');
select test.check(not has_function_privilege('authenticated', 'private.ai_studio_task_fields(jsonb)', 'execute'), 'the private checker is not callable directly');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'TF %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TF %');
delete from ai_studio_projects where name like 'TF %';
delete from auth.users where email like 'tf.%@example.com';
delete from test.users where name like 'tf\_%';
\echo '=== AI STUDIO PHASE 2A TASK FIELDS TESTS PASSED ==='
