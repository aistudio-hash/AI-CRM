-- =============================================================================
-- AI Studio developer management, Phase 5c (migration 20270414001500): evidence files of a test result (plan §16 "Files").
--  - only the person who recorded a result adds files to it, while the task is open; anyone else, someone who may not open the task and
--    another department are refused; the type, the name and the size are checked; at most 10 files a result; uploads in progress are limited;
--  - an upload is booked (PENDING), then completed (READY, audited) or aborted (FAILED) only by its uploader; a file never READY is not listed
--    nor opened; whoever may open the task lists and opens the files; the list says which results the caller may add to;
--  - the bucket is private; the table is read only through the functions; nothing is callable without signing in.
-- Own people, project and tasks; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 5c: evidence files of a test result'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001500_ai_studio_test_evidence.sql
\i supabase/migrations/20270414001500_ai_studio_test_evidence.sql

delete from ai_studio_tasks where title like 'TE %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TE %');
delete from ai_studio_projects where name like 'TE %';
delete from auth.users where email like 'te.%@example.com';
delete from test.users where name like 'te\_%';

create or replace function test.temk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'te.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TE ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.temk('te_lead', 'TEAM_HEAD'), test.temk('te_mem', 'TEAM_MEMBER'), test.temk('te_qa', 'TEAM_MEMBER'), test.temk('te_other', 'TEAM_MEMBER'),
       test.temk('te_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('te_lead') where id in (test.id('te_mem'), test.id('te_qa'), test.id('te_other'));
insert into ai_studio_projects (name, code, lead_id) values ('TE Project', 'TEP', test.id('te_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'TE Project' and u.name in ('te_lead', 'te_mem', 'te_qa');
create or replace function test.teproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'TE Project' $$;
create or replace function test.teid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.tenew(p_title text) returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.teproj(), 'assigneeId', test.id('te_mem'), 'title', p_title, 'taskType', 'FEATURE')) ->> 'id')::uuid $$;
-- the latest result the person recorded on the task
create or replace function test.terun(p_title text, p_who text) returns uuid language sql security definer as $$
  select id from public.ai_studio_test_runs where task_id = test.teid(p_title) and tester_id = test.id(p_who) order by seq desc limit 1 $$;
create or replace function test.tefile(p_id uuid) returns public.ai_studio_test_evidence_files language sql security definer as $$
  select * from public.ai_studio_test_evidence_files where id = p_id $$;
create or replace function test.teaudit(p_title text) returns integer language sql security definer as $$
  select count(*)::integer from public.audit_logs where entity_id = test.teid(p_title) and action = 'AI_STUDIO_TEST_EVIDENCE_ADDED' $$;
-- book an upload and give back its id
create or replace function test.tebegin(p_run uuid, p_name text default 'login.png', p_mime text default 'image/png', p_size bigint default 2048) returns uuid language sql as $$
  select (ai_studio_evidence_begin_upload(p_run, p_name, p_mime, p_size)).id $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the tasks and their results'
set role authenticated;
select test.login('te_lead');
select test.tenew('TE Feature') is not null, test.tenew('TE Closed') is not null;
select test.check((ai_studio_task_people_add(test.teid('TE Feature'), test.id('te_qa'), 'QA') ->> 'added')::boolean, 'a QA reviewer is put on the task');
select test.login('te_mem');
select (ai_studio_test_run_record(test.teid('TE Feature'), '{"result": "PASSED", "suite": "unit"}') ->> 'runId') is not null,
       (ai_studio_test_run_record(test.teid('TE Closed'), '{"result": "PASSED", "suite": "unit"}') ->> 'runId') is not null;
select test.login('te_qa');
select (ai_studio_test_run_record(test.teid('TE Feature'), '{"result": "FAILED", "failureDetails": "The login button does nothing"}') ->> 'runId') is not null;

\echo '   reading before any file'
select test.login('te_mem');
select test.check(ai_studio_task_evidence(test.teid('TE Feature')) -> 'files' = '[]'::jsonb
              and ai_studio_task_evidence(test.teid('TE Feature')) -> 'canAddTo' = jsonb_build_array(test.terun('TE Feature', 'te_mem')),
  'no file yet; the assignee may add to their own result only');
select test.login('te_qa');
select test.check(ai_studio_task_evidence(test.teid('TE Feature')) -> 'canAddTo' = jsonb_build_array(test.terun('TE Feature', 'te_qa')),
  'the QA reviewer may add to theirs');
select test.login('te_lead');
select test.check(ai_studio_task_evidence(test.teid('TE Feature')) -> 'canAddTo' = '[]'::jsonb, 'the Team Lead recorded nothing and adds to nothing');

\echo '   who may add a file'
select test.login('te_lead');
select test.must_fail(format($$select test.tebegin(%L)$$, test.terun('TE Feature', 'te_mem')), 'the Team Lead does not add to the assignee''s result', 'FORBIDDEN');
select test.login('te_qa');
select test.must_fail(format($$select test.tebegin(%L)$$, test.terun('TE Feature', 'te_mem')), 'the QA reviewer does not add to the assignee''s result', 'FORBIDDEN');
select test.login('te_other');
select test.must_fail(format($$select test.tebegin(%L)$$, test.terun('TE Feature', 'te_mem')), 'someone who may not open the task: not found', 'NOT_FOUND');
select test.must_fail(format($$select ai_studio_task_evidence(%L)$$, test.teid('TE Feature')), 'and reads no file', 'NOT_FOUND');
select test.login('te_sales');
select test.must_fail(format($$select test.tebegin(%L)$$, test.terun('TE Feature', 'te_mem')), 'another department is refused', 'FORBIDDEN');
select test.login('te_mem');
select test.must_fail($$select test.tebegin(gen_random_uuid())$$, 'a result that does not exist', 'NOT_FOUND');

\echo '   what a file may be'
select test.must_fail(format($$select test.tebegin(%L, 'run.exe', 'application/x-msdownload')$$, test.terun('TE Feature', 'te_mem')), 'an executable is refused', 'VALIDATION_ERROR');
select test.must_fail(format($$select test.tebegin(%L, 'run.log', 'text/plain')$$, test.terun('TE Feature', 'te_mem')), 'a text file is not taken', 'VALIDATION_ERROR');
select test.must_fail(format($$select test.tebegin(%L, 'big.png', 'image/png', 5242881)$$, test.terun('TE Feature', 'te_mem')), 'more than 5 MB is refused', 'VALIDATION_ERROR');
select test.must_fail(format($$select test.tebegin(%L, 'empty.png', 'image/png', 0)$$, test.terun('TE Feature', 'te_mem')), 'an empty file is refused', 'VALIDATION_ERROR');
select test.must_fail(format($$select test.tebegin(%L, '   ')$$, test.terun('TE Feature', 'te_mem')), 'a file has a name', 'VALIDATION_ERROR');

\echo '   uploading'
select test.login('te_mem');
select set_config('te.f1', test.tebegin(test.terun('TE Feature', 'te_mem'), 'login (1).png')::text, false);
select test.check((test.tefile(current_setting('te.f1')::uuid)).status = 'PENDING'
              and (test.tefile(current_setting('te.f1')::uuid)).storage_bucket = 'ai-studio-evidence'
              and (test.tefile(current_setting('te.f1')::uuid)).storage_path = format('%s/%s/login _1_.png', test.teid('TE Feature'), current_setting('te.f1'))
              and (test.tefile(current_setting('te.f1')::uuid)).task_id = test.teid('TE Feature'),
  'an upload is booked in the private bucket, under the task, with a clean name');
select test.check(ai_studio_task_evidence(test.teid('TE Feature')) -> 'files' = '[]'::jsonb, 'a file still uploading is not listed');
select test.must_fail(format($$select ai_studio_evidence_download(%L)$$, current_setting('te.f1')), 'nor opened', 'NOT_FOUND');
select test.check((ai_studio_evidence_pending_upload(current_setting('te.f1')::uuid)).id = current_setting('te.f1')::uuid, 'the uploader reads their pending upload');
select test.login('te_qa');
select test.must_fail(format($$select ai_studio_evidence_pending_upload(%L)$$, current_setting('te.f1')), 'nobody else does', 'NOT_FOUND');
select test.must_fail(format($$select ai_studio_evidence_complete_upload(%L, 2048)$$, current_setting('te.f1')), 'nor completes it', 'NOT_FOUND');
select ai_studio_evidence_abort_upload(current_setting('te.f1')::uuid);
select test.check((test.tefile(current_setting('te.f1')::uuid)).status = 'PENDING', 'nor aborts it');
select test.login('te_mem');
select test.must_fail(format($$select ai_studio_evidence_complete_upload(%L, 5242881)$$, current_setting('te.f1')), 'the stored size is checked again', 'VALIDATION_ERROR');
select test.check((ai_studio_evidence_complete_upload(current_setting('te.f1')::uuid, 3000, 'etag-1') ->> 'size')::bigint = 3000
              and (test.tefile(current_setting('te.f1')::uuid)).status = 'READY' and (test.tefile(current_setting('te.f1')::uuid)).storage_etag = 'etag-1'
              and test.teaudit('TE Feature') = 1,
  'completed with the stored size and tag; audited');
select test.must_fail(format($$select ai_studio_evidence_complete_upload(%L, 3000)$$, current_setting('te.f1')), 'a finished upload is not completed twice', 'NOT_FOUND');
select set_config('te.f2', test.tebegin(test.terun('TE Feature', 'te_mem'), 'report.pdf', 'application/pdf', 100)::text, false);
select ai_studio_evidence_abort_upload(current_setting('te.f2')::uuid);
select test.check((test.tefile(current_setting('te.f2')::uuid)).status = 'FAILED', 'the uploader aborts an upload');
select test.must_fail(format($$select ai_studio_evidence_complete_upload(%L, 100)$$, current_setting('te.f2')), 'which can no longer complete', 'NOT_FOUND');

\echo '   reading the files'
select test.login('te_lead');
select test.check(jsonb_array_length(ai_studio_task_evidence(test.teid('TE Feature')) -> 'files') = 1
              and ai_studio_task_evidence(test.teid('TE Feature')) -> 'files' -> 0 ->> 'name' = 'login (1).png'
              and ai_studio_task_evidence(test.teid('TE Feature')) -> 'files' -> 0 ->> 'runId' = test.terun('TE Feature', 'te_mem')::text
              and ai_studio_task_evidence(test.teid('TE Feature')) -> 'files' -> 0 ->> 'uploadedByName' = 'TE Mem',
  'whoever may open the task lists the ready files, with the result and who added each');
select test.check((ai_studio_evidence_download(current_setting('te.f1')::uuid)).storage_path like '%/login _1_.png', 'and opens one');
select test.login('te_other');
select test.must_fail(format($$select ai_studio_evidence_download(%L)$$, current_setting('te.f1')), 'someone who may not open the task does not', 'NOT_FOUND');
select test.login('te_sales');
select test.must_fail(format($$select ai_studio_evidence_download(%L)$$, current_setting('te.f1')), 'nor another department', 'FORBIDDEN');

\echo '   limits'
select test.login('te_qa');
select test.tebegin(test.terun('TE Feature', 'te_qa'), format('shot-%s.png', g)) is not null from generate_series(1, 10) g;
select test.must_fail(format($$select test.tebegin(%L)$$, test.terun('TE Feature', 'te_qa')), 'at most 10 files a result (and 10 uploads in progress)', 'VALIDATION_ERROR');
reset role;
update ai_studio_test_evidence_files set status = 'FAILED' where uploader_id = test.id('te_qa');
set role authenticated;
select test.login('te_qa');
select test.check(test.tebegin(test.terun('TE Feature', 'te_qa')) is not null, 'aborted uploads do not count');

\echo '   a finished task'
reset role;
update ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where title = 'TE Closed';
set role authenticated;
select test.login('te_mem');
select test.must_fail(format($$select test.tebegin(%L)$$, test.terun('TE Closed', 'te_mem')), 'no file is added to a result of a finished task', 'CONFLICT');
select test.check(ai_studio_task_evidence(test.teid('TE Closed')) -> 'canAddTo' = '[]'::jsonb, 'and none is offered');

\echo '   privileges'
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_evidence_begin_upload(uuid, text, text, bigint)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_evidence_pending_upload(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_evidence_complete_upload(uuid, bigint, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_evidence_abort_upload(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_evidence(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_evidence_download(uuid)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_evidence_own_pending(uuid)', 'execute'),
  'nothing is callable without signing in; the helper not at all');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_test_evidence_files', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_test_evidence_files', 'insert')
              and (select relrowsecurity from pg_class where oid = 'public.ai_studio_test_evidence_files'::regclass),
  'the table is read only through the functions; row-level security is on');
select test.check(to_regclass('storage.buckets') is null
               or exists (select 1 from storage.buckets where id = 'ai-studio-evidence' and not public and file_size_limit = 5242880),
  'the bucket is private, 5 MB');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'TE %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TE %');
delete from ai_studio_projects where name like 'TE %';
delete from auth.users where email like 'te.%@example.com';
delete from test.users where name like 'te\_%';
\echo '=== AI STUDIO PHASE 5C TEST EVIDENCE TESTS PASSED ==='
