-- =============================================================================
-- AI Studio developer management, Phase 2b (migration 20270412000400): the development stage, the rules per task type, moving a task through
-- its stages, reopening it, and reassigning it.
--  - the stage and the status follow each other both ways (the earlier progress form keeps working for a task without a type);
--  - the assignee moves their task and hands it on; the approver (the Team Lead who gave it, the Department Head, the Managing Director)
--    moves it on from review, testing and release, sends it back with a reason, completes it and reopens it;
--  - a typed task that needs an approver cannot be completed by its assignee; a type whose rule says no approver can;
--  - a repeated request is answered once, a stale screen is told, the history, audit and notifications;
--  - the Managing Director changes a type's rule (audited), nobody else;
--  - reassigning follows the rules of giving a task, with a reason; refusals for another team and other departments.
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 2b: development stages, type rules, move and reassign'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270412000400_ai_studio_dev_stages.sql
\i supabase/migrations/20270412000400_ai_studio_dev_stages.sql

delete from ai_studio_tasks where title like 'DS %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'DS %');
delete from ai_studio_projects where name like 'DS %';
delete from auth.users where email like 'ds.%@example.com';
delete from test.users where name like 'ds\_%';

create or replace function test.dsmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ds.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'DS ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.dsmk('ds_lead', 'TEAM_HEAD'), test.dsmk('ds_lead2', 'TEAM_HEAD'), test.dsmk('ds_mem', 'TEAM_MEMBER'), test.dsmk('ds_mem_b', 'TEAM_MEMBER'),
       test.dsmk('ds_mem2', 'TEAM_MEMBER'), test.dsmk('ds_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('ds_lead') where id in (test.id('ds_mem'), test.id('ds_mem_b'));
update profiles set manager_id = test.id('ds_lead2') where id = test.id('ds_mem2');
insert into ai_studio_projects (name, code) values ('DS Project', 'DSP');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'DS Project' and u.name in ('ds_lead', 'ds_mem', 'ds_mem_b', 'ds_lead2', 'ds_mem2');
create temp table ds (k text primary key, v uuid);
grant all on ds to authenticated;
insert into ds select 'p', id from ai_studio_projects where name = 'DS Project';
-- a task from before this migration, in progress, on the column's default stage: re-running the migration gives it its stage
insert into ai_studio_tasks (project_id, title, assigned_by, assignee_id, status, progress, started_at)
select (select v from ds where k = 'p'), 'DS legacy', test.id('ds_lead'), test.id('ds_mem'), 'ASSIGNED', 0, null;
update ai_studio_tasks set status = 'IN_PROGRESS', dev_stage = 'ASSIGNED', progress = 10 where title = 'DS legacy';
create or replace function test.dsnew(p_title text, p_type text) returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', (select v from ds where k = 'p'), 'assigneeId', test.id('ds_mem'), 'title', p_title,
                                                   'taskType', p_type)) ->> 'id')::uuid $$;
create or replace function test.dstask(p_title text) returns public.ai_studio_tasks language sql security definer as $$ select * from public.ai_studio_tasks where title = p_title $$;
create or replace function test.dsver(p_title text) returns integer language sql security definer as $$ select version from public.ai_studio_tasks where title = p_title $$;
create or replace function test.dsnext(p_title text) returns text language sql as $$
  select coalesce(string_agg(x ->> 'stage', ',' order by x ->> 'stage'), '') from jsonb_array_elements(ai_studio_task_get((select id from test.dstask(p_title))) -> 'nextStages') x $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the existing tasks and the rules'
\i supabase/migrations/20270412000400_ai_studio_dev_stages.sql
select test.check((select dev_stage = 'IN_DEVELOPMENT' and status = 'IN_PROGRESS' from ai_studio_tasks where title = 'DS legacy'), 'a task in progress is in development');
select test.check((select count(*) from ai_studio_task_type_rules) = 12, 'one rule per task type');
set role authenticated;
select test.login('ds_mem');
select test.check((select x -> 'stages' = '["ASSIGNED","PLANNING","IN_DEVELOPMENT","CODE_REVIEW","TESTING","READY_FOR_RELEASE","DEPLOYED","DONE"]'::jsonb
                     from jsonb_array_elements(ai_studio_type_rules()) x where x ->> 'taskType' = 'FEATURE'), 'a feature goes through review, testing and release');
select test.check((select x -> 'stages' = '["ASSIGNED","PLANNING","IN_DEVELOPMENT","DONE"]'::jsonb
                     from jsonb_array_elements(ai_studio_type_rules()) x where x ->> 'taskType' = 'RESEARCH'), 'research needs none of them');
select test.must_fail($$select ai_studio_type_rule_save('RESEARCH', '{"needsReview":true}')$$, 'a Team Member cannot change a rule', 'FORBIDDEN');
select test.login('ds_lead');
select test.must_fail($$select ai_studio_type_rule_save('RESEARCH', '{"needsReview":true}')$$, 'nor a Team Lead', 'FORBIDDEN');

\echo '   a task without a type keeps the earlier way'
select test.login('ds_mem');
select test.check(test.dsnext('DS legacy') = '', 'it offers no stage');
select test.must_fail($$select ai_studio_task_move((select id from test.dstask('DS legacy')), 'CODE_REVIEW')$$, 'moving it is refused', 'Give this task a type first');
select test.check((ai_studio_task_update((select id from test.dstask('DS legacy')), 'COMPLETED', 100, 'All done here') ->> 'status') = 'COMPLETED',
  'its assignee completes it with the progress form, as before');
reset role;
select test.check((select dev_stage = 'DONE' from ai_studio_tasks where title = 'DS legacy'), 'and its stage follows: Done');

\echo '   a feature, step by step'
set role authenticated;
select test.login('ds_lead');
insert into ds select 'F', test.dsnew('DS Feature', 'FEATURE');
select test.check((select dev_stage = 'ASSIGNED' and status = 'ASSIGNED' from test.dstask('DS Feature')), 'a new task starts Assigned');
select test.check(test.dsnext('DS Feature') = '', 'the Team Lead has nothing to move while the assignee has not started');
select test.must_fail($$select ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT')$$, 'and cannot start it for them', 'cannot move');
select test.login('ds_mem');
select test.check(test.dsnext('DS Feature') = 'IN_DEVELOPMENT,PLANNING', 'the assignee may plan it or start developing');
select test.check((ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT', null, test.dsver('DS Feature'), 'ds-move-000001') ->> 'devStage') = 'IN_DEVELOPMENT',
  'the assignee starts it');
select test.check((ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT', null, null, 'ds-move-000001') ->> 'duplicate')::boolean, 'the same request again is answered once');
reset role;
select test.check((select status = 'IN_PROGRESS' and started_at is not null and stage_changed_at is not null from ai_studio_tasks where title = 'DS Feature'), 'its status follows: In progress');
select test.check((select count(*) from ai_studio_task_updates where task_id = (select v from ds where k = 'F') and kind = 'STAGE') = 1, 'one history entry');
set role authenticated;
select test.login('ds_mem');
select test.must_fail(format($$select ai_studio_task_move(%L, 'CODE_REVIEW', null, 1)$$, (select v from ds where k = 'F')), 'a stale screen is told', 'CONFLICT');
select test.must_fail($$select ai_studio_task_update((select v from ds where k = 'F'), 'COMPLETED', 100, 'I think it is done')$$,
  'the assignee cannot complete a feature with the progress form', 'completed by its approver');
select test.check((ai_studio_task_update((select v from ds where k = 'F'), 'ON_HOLD', 30, 'Waiting for the design') ->> 'devStage') = 'IN_DEVELOPMENT', 'on hold keeps the stage');
select test.check(test.dsnext('DS Feature') = 'CODE_REVIEW', 'next: code review');
select test.check((ai_studio_task_move((select v from ds where k = 'F'), 'CODE_REVIEW') ->> 'status') = 'IN_PROGRESS', 'handing it on takes it off hold');
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('ds_lead') and type = 'AI_STUDIO_TASK_STAGE' and entity_id = (select v from ds where k = 'F')) = 1,
  'the Team Lead who gave it is told it waits for review');
set role authenticated;
select test.login('ds_mem');
select test.check(test.dsnext('DS Feature') = '', 'the review is not the assignee''s');
select test.must_fail($$select ai_studio_task_move((select v from ds where k = 'F'), 'TESTING')$$, 'so the assignee cannot pass it', 'cannot move');
select test.login('ds_lead2');
select test.must_fail($$select ai_studio_task_move((select v from ds where k = 'F'), 'TESTING')$$, 'another team''s Team Lead does not see it', 'NOT_FOUND');
select test.login('ds_lead');
select test.check(test.dsnext('DS Feature') = 'IN_DEVELOPMENT,TESTING', 'the approver passes the review or sends it back');
select test.must_fail($$select ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT')$$, 'sending it back needs a reason', 'Say why');
select test.check((ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT', 'The error messages are missing') ->> 'devStage') = 'IN_DEVELOPMENT', 'sent back with a reason');
reset role;
select test.check((select count(*) from notifications where recipient_id = test.id('ds_mem') and type = 'AI_STUDIO_TASK_STAGE' and title like 'Sent back%') = 1, 'the assignee is told why');
set role authenticated;
select test.login('ds_mem');
select ai_studio_task_move((select v from ds where k = 'F'), 'CODE_REVIEW');
select test.login('ds_lead');
select ai_studio_task_move((select v from ds where k = 'F'), 'TESTING');
select test.check(test.dsnext('DS Feature') = 'IN_DEVELOPMENT,READY_FOR_RELEASE', 'testing passes on to release, or goes back');
select ai_studio_task_move((select v from ds where k = 'F'), 'READY_FOR_RELEASE');
select test.check(test.dsnext('DS Feature') = 'DEPLOYED', 'then deployed');
select ai_studio_task_move((select v from ds where k = 'F'), 'DEPLOYED');
select test.check(test.dsnext('DS Feature') = 'DONE', 'then done');
select test.check((ai_studio_task_move((select v from ds where k = 'F'), 'DONE', 'Released and checked') ->> 'status') = 'COMPLETED', 'the approver completes it');
reset role;
select test.check((select progress = 100 and completed_at is not null and completion_note = 'Released and checked' from ai_studio_tasks where title = 'DS Feature'),
  'completed: 100%, the date and the note');
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_TASK_STAGE_CHANGED' and entity_id = (select v from ds where k = 'F')) = 8, 'every move is on the audit trail');

\echo '   reopening'
set role authenticated;
select test.login('ds_mem');
select test.check(test.dsnext('DS Feature') = '', 'the assignee cannot reopen it');
select test.login('ds_lead');
select test.must_fail($$select ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT')$$, 'reopening needs a reason', 'Say why');
select test.check((ai_studio_task_move((select v from ds where k = 'F'), 'IN_DEVELOPMENT', 'It breaks on Safari') ->> 'reopenCount')::int = 1, 'the approver reopens it with a reason');
reset role;
select test.check((select status = 'IN_PROGRESS' and completed_at is null and progress = 99 from ai_studio_tasks where title = 'DS Feature'), 'open again: in progress, not completed');
select test.check((select count(*) from ai_studio_task_updates where task_id = (select v from ds where k = 'F') and kind = 'REOPENED') = 1, 'the history says it was reopened');

\echo '   a type that needs no review, testing or release'
set role authenticated;
select test.login('ds_lead');
insert into ds select 'R', test.dsnew('DS Research', 'RESEARCH');
select test.login('ds_mem');
select ai_studio_task_move((select v from ds where k = 'R'), 'PLANNING');
select ai_studio_task_move((select v from ds where k = 'R'), 'IN_DEVELOPMENT');
select test.check(test.dsnext('DS Research') = '', 'the assignee waits for the approver (research is approved)');
select test.login('ds_lead');
select test.check(test.dsnext('DS Research') = 'DONE', 'the approver completes it straight from development');
select ai_studio_task_move((select v from ds where k = 'R'), 'DONE', 'Findings recorded');
reset role;
select test.check((select status from ai_studio_tasks where title = 'DS Research') = 'COMPLETED', 'done');

\echo '   the Managing Director changes a rule'
set role authenticated;
select test.login('sa');
select test.must_fail($$select ai_studio_type_rule_save('DOCUMENTATION', '{"needsReview":"yes"}')$$, 'a rule is true or false', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_type_rule_save('EPIC', '{"needsReview":true}')$$, 'for a known type', 'NOT_FOUND');
select test.check((ai_studio_type_rule_save('DOCUMENTATION', '{"needsApproval":false}') ->> 'needsApproval')::boolean = false, 'documentation needs no approver now');
reset role;
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_TYPE_RULE_CHANGED' and metadata ->> 'taskType' = 'DOCUMENTATION') >= 1, 'on the audit trail');
set role authenticated;
select test.login('ds_lead');
insert into ds select 'D', test.dsnew('DS Docs', 'DOCUMENTATION');
select test.login('ds_mem');
select ai_studio_task_move((select v from ds where k = 'D'), 'IN_DEVELOPMENT');
select test.check(test.dsnext('DS Docs') = 'DONE', 'so its assignee completes it');
select test.check((ai_studio_task_update((select v from ds where k = 'D'), 'COMPLETED', 100, 'Written and linked') ->> 'devStage') = 'DONE', 'also with the progress form');
select test.login('sa');
select ai_studio_type_rule_save('DOCUMENTATION', '{"needsApproval":true}');

\echo '   reassigning'
select test.login('ds_lead');
insert into ds select 'X', test.dsnew('DS Reassign me', 'BUG_FIX');
select test.must_fail($$select ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_mem_b'), '')$$, 'a reason is needed', 'Say why');
select test.must_fail($$select ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_mem'), 'Same person')$$, 'not to the same person', 'already assigned');
select test.must_fail($$select ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_lead2'), 'To a lead')$$, 'a Team Lead gives tasks to Team Members', 'FORBIDDEN');
select test.must_fail($$select ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_sales'), 'Outside')$$, 'nobody outside AI Studio', 'VALIDATION_ERROR');
select test.must_fail(format($$select ai_studio_task_reassign(%L, %L, 'Stale', 99)$$, (select v from ds where k = 'X'), test.id('ds_mem_b')), 'a stale screen is told', 'CONFLICT');
select test.check((ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_mem_b'), 'Ravi is on leave') ->> 'assigneeId') = test.id('ds_mem_b')::text,
  'the Team Lead reassigns it with a reason');
reset role;
select test.check((select count(*) from ai_studio_task_updates where task_id = (select v from ds where k = 'X') and kind = 'REASSIGNED' and note = 'Ravi is on leave') = 1, 'in the history');
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_TASK_REASSIGNED' and entity_id = (select v from ds where k = 'X')) = 1, 'on the audit trail');
select test.check((select count(*) from notifications where entity_id = (select v from ds where k = 'X')
                     and ((recipient_id = test.id('ds_mem_b') and type = 'AI_STUDIO_TASK_ASSIGNED') or (recipient_id = test.id('ds_mem') and type = 'AI_STUDIO_TASK_REASSIGNED'))) = 2,
  'the new and the earlier assignee are told');
set role authenticated;
select test.login('ds_mem');
select test.must_fail($$select ai_studio_task_get((select v from ds where k = 'X'))$$, 'the earlier assignee no longer sees it', 'NOT_FOUND');
select test.must_fail($$select ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_mem'), 'Give it back')$$, 'a Team Member cannot reassign', 'FORBIDDEN');
select test.login('ds_lead2');
select test.must_fail($$select ai_studio_task_reassign((select v from ds where k = 'X'), test.id('ds_mem2'), 'Mine now')$$, 'another team''s Team Lead cannot', 'NOT_FOUND');
select test.login('ds_sales');
select test.must_fail($$select ai_studio_task_move((select v from ds where k = 'X'), 'IN_DEVELOPMENT')$$, 'another department is refused', 'FORBIDDEN');
select test.must_fail($$select ai_studio_type_rules()$$, 'even reading the rules', 'FORBIDDEN');
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_move(uuid, text, text, integer, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_reassign(uuid, uuid, text, integer)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_type_rule_save(text, jsonb)', 'execute'), 'nothing is callable without signing in');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_task_type_rules', 'select'), 'the rules table is read only through its function');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'DS %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'DS %');
delete from ai_studio_projects where name like 'DS %';
delete from auth.users where email like 'ds.%@example.com';
delete from test.users where name like 'ds\_%';
\echo '=== AI STUDIO PHASE 2B DEV STAGES TESTS PASSED ==='
