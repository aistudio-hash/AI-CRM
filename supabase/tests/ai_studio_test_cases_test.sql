-- =============================================================================
-- AI Studio developer management, Phase 5b (migration 20270414001400): test cases, test runs and test templates (plan §16.1 to §16.3, D4).
--  - who reads the tests of a task (whoever may open it, the people on it included) and who writes the plan (the assignee, the people who
--    may edit the task, the QA reviewer on it); cases by hand, from a template, from the acceptance criteria, each title once;
--  - a case that was run keeps its words; removing it needs the Team Lead or the QA reviewer and a reason; a removed case stays readable;
--  - who records a result (the people working on the task), what each result needs, the counts as typed, the links, the request key;
--  - the source is decided by the database: "Verified by QA" only for the QA reviewer on the task; never sent by the caller;
--  - a case's result is its latest run; the runs are append-only; failed and blocked results go in the history and tell the assignee;
--  - a finished or cancelled task cannot change; templates (seeded once, kept when edited, kept by the Managing Director); privileges.
-- Own people, project and template; removed at the end. A seeded template renamed for a check is put back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 5b: test cases, runs and templates'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001400_ai_studio_test_cases.sql
\i supabase/migrations/20270414001400_ai_studio_test_cases.sql

delete from ai_studio_tasks where title like 'TC %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TC %');
delete from ai_studio_projects where name like 'TC %';
delete from ai_studio_test_templates where name like 'TC %';
delete from auth.users where email like 'tc.%@example.com';
delete from test.users where name like 'tc\_%';

create or replace function test.tcmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'tc.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'TC ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.tcmk('tc_lead', 'TEAM_HEAD'), test.tcmk('tc_lead2', 'TEAM_HEAD'), test.tcmk('tc_mem', 'TEAM_MEMBER'), test.tcmk('tc_qa', 'TEAM_MEMBER'),
       test.tcmk('tc_helper', 'TEAM_MEMBER'), test.tcmk('tc_dev2', 'TEAM_MEMBER'), test.tcmk('tc_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('tc_lead') where id in (test.id('tc_mem'), test.id('tc_qa'), test.id('tc_helper'), test.id('tc_dev2'));
insert into ai_studio_projects (name, code, lead_id) values ('TC Project', 'TCP', test.id('tc_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'TC Project' and u.name in ('tc_lead', 'tc_lead2', 'tc_mem', 'tc_qa', 'tc_helper', 'tc_dev2');
create or replace function test.tcproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'TC Project' $$;
create or replace function test.tcid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.tcnew(p_title text, p jsonb default '{}'::jsonb) returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.tcproj(), 'assigneeId', test.id('tc_mem'), 'title', p_title, 'taskType', 'FEATURE') || p) ->> 'id')::uuid $$;
create or replace function test.tccase(p_title text, p_case text) returns uuid language sql security definer as $$
  select id from public.ai_studio_test_cases where task_id = test.tcid(p_title) and title = p_case and removed_at is null $$;
create or replace function test.tccases(p_title text) returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_test_cases where task_id = test.tcid(p_title) and removed_at is null $$;
create or replace function test.tcruns(p_title text) returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_test_runs where task_id = test.tcid(p_title) $$;
create or replace function test.tclatest(p_title text) returns public.ai_studio_test_runs language sql security definer as $$
  select * from public.ai_studio_test_runs where task_id = test.tcid(p_title) order by seq desc limit 1 $$;
create or replace function test.tcrun(p_title text, p_case text, p jsonb) returns jsonb language sql as $$
  select ai_studio_test_run_record(test.tcid(p_title), jsonb_build_object('caseId', test.tccase(p_title, p_case)) || p) $$;
create or replace function test.tccaseof(p jsonb, p_case text) returns jsonb language sql as $$
  select x from jsonb_array_elements(p -> 'cases') x where x ->> 'title' = p_case $$;
create or replace function test.tctold(p_who text, p_title text, p_type text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications where recipient_id = test.id(p_who) and entity_id = test.tcid(p_title) and type = p_type $$;
create or replace function test.tcaudit(p_title text, p_action text) returns integer language sql security definer as $$
  select count(*)::integer from public.audit_logs where entity_id = test.tcid(p_title) and action = p_action $$;
create or replace function test.tctemplate(p_name text) returns uuid language sql security definer as $$
  select id from public.ai_studio_test_templates where name = p_name $$;
create or replace function test.tcrow(p_title text, p_case text) returns public.ai_studio_test_cases language sql security definer as $$
  select * from public.ai_studio_test_cases where task_id = test.tcid(p_title) and title = p_case order by created_at desc limit 1 $$;
create or replace function test.tchistory(p_title text, p_like text) returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_task_updates where task_id = test.tcid(p_title) and kind = 'TEST' and note like p_like $$;
create or replace function test.tctemplaterow(p_name text) returns public.ai_studio_test_templates language sql security definer as $$
  select * from public.ai_studio_test_templates where name = p_name $$;
create or replace function test.tctemplateaudit(p_name text) returns integer language sql security definer as $$
  select count(*)::integer from public.audit_logs where entity_id = test.tctemplate(p_name) and action = 'AI_STUDIO_TEST_TEMPLATE_SAVED' $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the templates of the brief'
reset role;
select test.check((select count(*) from ai_studio_test_templates where seed_key is not null) = 5
              and (select jsonb_array_length(items) from ai_studio_test_templates where seed_key = 'FEATURE') = 9
              and (select items -> 0 ->> 'title' from ai_studio_test_templates where seed_key = 'BUG_FIX') = 'Original issue reproduced'
              and (select bool_and((i ->> 'required')::boolean) from ai_studio_test_templates x, jsonb_array_elements(x.items) i where x.seed_key is not null),
  'the five lists are there once, every item required');
set role authenticated;
select test.login('tc_mem');
select test.check(not (ai_studio_test_templates() ->> 'canEdit')::boolean and jsonb_array_length(ai_studio_test_templates() -> 'templates') >= 5,
  'a member reads the templates and cannot edit them');
select test.login('tc_sales');
select test.must_fail($$select ai_studio_test_templates()$$, 'another department does not read them', 'FORBIDDEN');

\echo '   the tasks'
select test.login('tc_lead');
select test.tcnew('TC Feature', jsonb_build_object('acceptanceCriteria', jsonb_build_array('A user signs in with a phone number', 'Login works'))) is not null,
       test.tcnew('TC Plain') is not null, test.tcnew('TC Closed') is not null;
select test.check((ai_studio_task_people_add(test.tcid('TC Feature'), test.id('tc_qa'), 'QA') ->> 'added')::boolean
              and (ai_studio_task_people_add(test.tcid('TC Feature'), test.id('tc_helper'), 'CONTRIBUTOR') ->> 'added')::boolean,
  'a QA reviewer and a contributor are put on the task');

\echo '   reading'
select test.login('tc_mem');
select test.check((ai_studio_task_tests(test.tcid('TC Feature')) ->> 'canPlan')::boolean and (ai_studio_task_tests(test.tcid('TC Feature')) ->> 'canRun')::boolean
              and (ai_studio_task_tests(test.tcid('TC Feature')) -> 'summary' ->> 'total')::integer = 0
              and (ai_studio_task_tests(test.tcid('TC Feature')) -> 'qaPeople' -> 0 ->> 'name') = 'TC Qa'
              and (ai_studio_task_tests(test.tcid('TC Feature')) ->> 'hasCriteria')::boolean,
  'the assignee plans and runs; nothing yet; the QA reviewer is named');
select test.login('tc_qa');
select test.check((ai_studio_task_tests(test.tcid('TC Feature')) ->> 'canPlan')::boolean and (ai_studio_task_tests(test.tcid('TC Feature')) ->> 'iAmQa')::boolean,
  'the QA reviewer plans too');
select test.login('tc_helper');
select test.check(not (ai_studio_task_tests(test.tcid('TC Feature')) ->> 'canPlan')::boolean and (ai_studio_task_tests(test.tcid('TC Feature')) ->> 'canRun')::boolean,
  'a contributor records results and does not write the plan');
select test.login('tc_lead');
select test.check((ai_studio_task_tests(test.tcid('TC Feature')) ->> 'canPlan')::boolean, 'the Team Lead who gave it plans');
select test.login('tc_dev2');
select test.must_fail($$select ai_studio_task_tests(test.tcid('TC Feature'))$$, 'a member not on the task does not read it', 'NOT_FOUND');
select test.login('tc_lead2');
select test.must_fail($$select ai_studio_task_tests(test.tcid('TC Feature'))$$, 'nor another Team Lead', 'NOT_FOUND');
select test.login('tc_sales');
select test.must_fail($$select ai_studio_task_tests(test.tcid('TC Feature'))$$, 'nor another department', 'FORBIDDEN');

\echo '   the plan'
select test.login('tc_mem');
select test.check((ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "Login works", "steps": "Open the page, sign in", "expectedResult": "The home page opens"}') ->> 'duplicate') = 'false',
  'the assignee adds a case');
select test.check((ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "  login WORKS "}') ->> 'duplicate') = 'true' and test.tccases('TC Feature') = 1,
  'the same title again (a double click) adds nothing');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "ab"}')$$, 'a title of at least 3 characters', 'VALIDATION_ERROR: Give the test case a title');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Feature'), jsonb_build_object('title', 'Long steps', 'steps', repeat('x', 2001)))$$,
  'steps of at most 2000 characters', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "Required as text", "required": "yes"}')$$, 'required is true or false', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Feature'), '"Login"')$$, 'a case is an object', 'VALIDATION_ERROR');
select test.check((ai_studio_test_cases_from_criteria(test.tcid('TC Feature')) ->> 'added')::integer = 1
              and (test.tcrow('TC Feature', 'A user signs in with a phone number')).source = 'ACCEPTANCE',
  'the acceptance criteria become cases (the one already there is not added again)');
select test.check((ai_studio_test_cases_from_criteria(test.tcid('TC Feature')) ->> 'added')::integer = 0, 'and again: nothing more');
select test.must_fail($$select ai_studio_test_cases_from_criteria(test.tcid('TC Plain'))$$, 'a task without criteria says so', 'VALIDATION_ERROR: This task has no acceptance criteria');
select test.check((ai_studio_test_cases_from_template(test.tcid('TC Feature'), test.tctemplate('Feature development')) ->> 'added')::integer = 9
              and test.tccases('TC Feature') = 11, 'a template adds its items');
select test.check((ai_studio_test_cases_from_template(test.tcid('TC Feature'), test.tctemplate('Feature development')) ->> 'added')::integer = 0
              and test.tccases('TC Feature') = 11, 'applied twice: each item once');
select test.check((test.tccaseof(ai_studio_task_tests(test.tcid('TC Feature')), 'Permissions tested') ->> 'templateName') = 'Feature development'
              and (test.tccaseof(ai_studio_task_tests(test.tcid('TC Feature')), 'Permissions tested') ->> 'result') = 'NOT_TESTED',
  'a case says where it came from, and is not tested yet');
select test.must_fail($$select ai_studio_test_cases_from_template(test.tcid('TC Feature'), gen_random_uuid())$$, 'an unknown template', 'NOT_FOUND');
select test.check((ai_studio_test_case_update(test.tccase('TC Feature', 'Login works'), '{"steps": "Open the page, sign in with the phone number"}') -> 'cases') is not null
              and (test.tcrow('TC Feature', 'Login works')).steps = 'Open the page, sign in with the phone number',
  'a case not run yet can be changed');
select test.must_fail($$select ai_studio_test_case_update(test.tccase('TC Feature', 'Login works'), '{"title": "Permissions tested"}')$$,
  'not to the title of another case', 'CONFLICT');
select test.must_fail($$select ai_studio_test_case_update(test.tccase('TC Feature', 'Login works'), '{"result": "PASSED"}')$$, 'only its own fields', 'VALIDATION_ERROR');
select test.login('tc_helper');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "My own case"}')$$, 'a contributor does not write the plan', 'FORBIDDEN');
select test.must_fail($$select ai_studio_test_case_update(test.tccase('TC Feature', 'Login works'), '{"steps": "x"}')$$, 'nor changes it', 'FORBIDDEN');
select test.login('tc_qa');
select test.check((ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "Wrong password is refused", "required": false}') ->> 'duplicate') = 'false'
              and not (test.tcrow('TC Feature', 'Wrong password is refused')).required,
  'the QA reviewer adds a case, optional');
select test.login('tc_dev2');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "Outsider case"}')$$, 'a member not on the task cannot', 'NOT_FOUND');

\echo '   recording results'
select test.login('tc_helper');
select test.check((test.tcrun('TC Feature', 'Login works', '{"result": "PASSED", "actualResult": "The home page opened", "environment": "Local", "clientRequestId": "tc-run-000001"}') ->> 'duplicate') = 'false'
              and (test.tclatest('TC Feature')).evidence_source = 'DEVELOPER_SUBMITTED' and (test.tclatest('TC Feature')).tester_id = test.id('tc_helper'),
  'a contributor records a pass: developer-submitted, with who ran it');
select test.check((test.tcrun('TC Feature', 'Login works', '{"result": "PASSED", "clientRequestId": "tc-run-000001"}') ->> 'duplicate') = 'true'
              and test.tcruns('TC Feature') = 1, 'the same request again is recorded once');
select test.must_fail($$select test.tcrun('TC Feature', 'Login works', '{"result": "PASSED", "evidenceSource": "QA_VERIFIED"}')$$,
  'the source is never sent', 'VALIDATION_ERROR: evidenceSource is not part');
select test.must_fail($$select test.tcrun('TC Feature', 'Login works', '{"result": "NOT_TESTED"}')$$, 'not tested is no result to record', 'VALIDATION_ERROR: Choose the result');
select test.login('tc_qa');
select test.must_fail($$select test.tcrun('TC Feature', 'Login works', '{"result": "FAILED"}')$$, 'a failure says what failed', 'VALIDATION_ERROR: Say what failed');
select test.check((test.tccaseof(test.tcrun('TC Feature', 'Login works', '{"result": "FAILED", "failureDetails": "A wrong code also signs in"}'), 'Login works') ->> 'result') = 'FAILED'
              and (test.tclatest('TC Feature')).evidence_source = 'QA_VERIFIED',
  'the QA reviewer''s result is verified by QA, and it is the case''s result now');
select test.check((test.tccaseof(ai_studio_task_tests(test.tcid('TC Feature')), 'Login works') ->> 'runCount')::integer = 2
              and (select count(*) from jsonb_array_elements(ai_studio_task_tests(test.tcid('TC Feature')) -> 'runs') r where r ->> 'caseTitle' = 'Login works') = 2,
  'the earlier pass stays as its retest history');
select test.check(test.tctold('tc_mem', 'TC Feature', 'AI_STUDIO_TEST_FAILED') = 1, 'the assignee is told of the failure');
select test.check(test.tchistory('TC Feature', 'Test "Login works": failed.%') = 1
              and test.tcaudit('TC Feature', 'AI_STUDIO_TEST_RESULT_RECORDED') = 2, 'in the history and the audit log');
select test.must_fail($$select test.tcrun('TC Feature', 'Permissions tested', '{"result": "BLOCKED"}')$$, 'a blocked test says why', 'VALIDATION_ERROR: Say what blocks');
select test.check((test.tccaseof(test.tcrun('TC Feature', 'Permissions tested', '{"result": "BLOCKED", "reason": "No test account for a Team Lead"}'), 'Permissions tested') ->> 'result') = 'BLOCKED'
              and test.tctold('tc_mem', 'TC Feature', 'AI_STUDIO_TEST_BLOCKED') = 1, 'blocked, and the assignee is told');
select test.must_fail($$select test.tcrun('TC Feature', 'Mobile responsiveness tested', '{"result": "NOT_APPLICABLE"}')$$,
  'a required case that does not apply needs a reason', 'VALIDATION_ERROR: Say why a required case');
select test.check((test.tccaseof(test.tcrun('TC Feature', 'Mobile responsiveness tested', '{"result": "NOT_APPLICABLE", "reason": "The page is for desktop only"}'), 'Mobile responsiveness tested') ->> 'result') = 'NOT_APPLICABLE',
  'with its reason it is recorded');
select test.check((test.tccaseof(test.tcrun('TC Feature', 'Wrong password is refused', '{"result": "NOT_APPLICABLE"}'), 'Wrong password is refused') ->> 'result') = 'NOT_APPLICABLE',
  'an optional case needs no reason');
select test.login('tc_mem');
select test.check((test.tcrun('TC Feature', 'Login works', '{"result": "FAILED", "actualResult": "Still signs in with a wrong code"}') ->> 'duplicate') = 'false'
              and test.tctold('tc_mem', 'TC Feature', 'AI_STUDIO_TEST_FAILED') = 1 and (test.tclatest('TC Feature')).evidence_source = 'DEVELOPER_SUBMITTED',
  'the assignee''s own failure tells nobody, and is developer-submitted');
select test.check((ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED", "suite": "npm run test:unit", "command": "npm run test:unit", "testsTotal": 120, "testsPassed": 119, "testsFailed": 1, "outputExcerpt": "\n119 passed, 1 failed\n"}') ->> 'duplicate') = 'false'
              and (test.tclatest('TC Feature')).case_id is null and (test.tclatest('TC Feature')).tests_total = 120 and (test.tclatest('TC Feature')).tests_failed = 1
              and (test.tclatest('TC Feature')).output_excerpt = '119 passed, 1 failed',
  'a run of the whole task from a terminal, with the counts as typed');
select test.check((ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED", "suite": "npm run test:db"}') ->> 'duplicate') = 'false'
              and (test.tclatest('TC Feature')).tests_total is null and (test.tclatest('TC Feature')).tests_passed is null,
  'no counts typed: none stored (never made up)');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED", "testsTotal": 5, "testsPassed": 4, "testsFailed": 3}')$$,
  'the counts add up', 'VALIDATION_ERROR: Passed and failed tests add up');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED", "testsTotal": 1.5}')$$, 'a count is a whole number', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED", "testsTotal": "12"}')$$, 'a count is a number', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "NOT_APPLICABLE", "reason": "nothing to test"}')$$,
  'not applicable is for a case', 'VALIDATION_ERROR: Not applicable is a result of a test case');
select test.must_fail($$select test.tcrun('TC Feature', 'Login works', '{"result": "PASSED", "links": ["javascript:alert(1)"]}')$$, 'a link is http(s)', 'VALIDATION_ERROR');
select test.must_fail($$select test.tcrun('TC Feature', 'Login works', jsonb_build_object('result', 'PASSED', 'links', (select jsonb_agg('https://x.test/' || i) from generate_series(1, 6) i)))$$,
  'at most 5 links', 'VALIDATION_ERROR: At most 5 links');
select test.check((test.tcrun('TC Feature', 'Login works', '{"result": "PASSED", "links": ["https://x.test/shot", "https://x.test/shot"]}') ->> 'duplicate') = 'false'
              and (test.tclatest('TC Feature')).links = '["https://x.test/shot"]'::jsonb, 'a link given twice is kept once');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED", "caseId": "not-an-id"}')$$, 'a malformed case', 'VALIDATION_ERROR');
select test.check((ai_studio_test_case_add(test.tcid('TC Plain'), '{"title": "Plain case"}') ->> 'duplicate') = 'false', 'a case on another task');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), jsonb_build_object('result', 'PASSED', 'caseId', test.tccase('TC Plain', 'Plain case')))$$,
  'a case of another task is not this task''s', 'NOT_FOUND');
select test.login('tc_lead');
select test.check((test.tcrun('TC Feature', 'Error handling verified', '{"result": "IN_PROGRESS"}') ->> 'duplicate') = 'false'
              and (test.tclatest('TC Feature')).evidence_source = 'DEVELOPER_SUBMITTED',
  'the Team Lead records too; only the QA reviewer''s results are verified by QA');
select test.login('tc_dev2');
select test.must_fail($$select test.tcrun('TC Feature', 'Login works', '{"result": "PASSED"}')$$, 'a member not on the task cannot record', 'NOT_FOUND');
select test.login('tc_sales');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), '{"result": "PASSED"}')$$, 'nor another department', 'FORBIDDEN');

\echo '   the summary'
select test.login('tc_mem');
select test.check(ai_studio_task_tests(test.tcid('TC Feature')) -> 'summary'
                  = '{"total": 12, "required": 11, "passed": 1, "failed": 0, "blocked": 1, "notApplicable": 2, "inProgress": 1, "notTested": 7, "requiredOpen": 9}'::jsonb,
  'the counts follow the latest result of each case');

\echo '   a case that was run'
select test.must_fail($$select ai_studio_test_case_update(test.tccase('TC Feature', 'Login works'), '{"steps": "Something else"}')$$,
  'keeps its words', 'CONFLICT: This case was already run');
select test.must_fail($$select ai_studio_test_case_remove(test.tccase('TC Feature', 'Permissions tested'), 'Not needed')$$,
  'the assignee alone does not remove it', 'FORBIDDEN: A case that was run');
select test.check(not (test.tccaseof(ai_studio_task_tests(test.tcid('TC Feature')), 'Permissions tested') ->> 'canRemove')::boolean
              and (test.tccaseof(ai_studio_task_tests(test.tcid('TC Feature')), 'Regression testing completed') ->> 'canRemove')::boolean,
  'the screen offers the assignee only the cases never run');
select test.check((ai_studio_test_case_remove(test.tccase('TC Feature', 'Regression testing completed')) ->> 'duplicate') = 'false' and test.tccases('TC Feature') = 11,
  'a case never run: the assignee removes it');
select test.login('tc_qa');
select test.must_fail($$select ai_studio_test_case_remove(test.tccase('TC Feature', 'Permissions tested'))$$, 'the QA reviewer gives a reason', 'VALIDATION_ERROR: Say why');
select test.check((ai_studio_test_case_remove(test.tccase('TC Feature', 'Permissions tested'), 'Covered by the security task') ->> 'duplicate') = 'false',
  'and removes it');
select test.check((select count(*) from jsonb_array_elements(ai_studio_task_tests(test.tcid('TC Feature')) -> 'removedCases') x
                    where x ->> 'title' = 'Permissions tested' and x ->> 'reason' = 'Covered by the security task' and x ->> 'removedByName' = 'TC Qa') = 1
              and (select count(*) from jsonb_array_elements(ai_studio_task_tests(test.tcid('TC Feature')) -> 'runs') r where r ->> 'caseTitle' = 'Permissions tested') = 1
              and test.tcaudit('TC Feature', 'AI_STUDIO_TEST_CASE_REMOVED') = 2,
  'a removed case and its runs stay readable; audited');
select test.check((ai_studio_test_case_remove((test.tcrow('TC Feature', 'Permissions tested')).id, 'again') ->> 'duplicate') = 'true',
  'removing it again answers once');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Feature'), jsonb_build_object('result', 'PASSED', 'caseId',
                          (test.tcrow('TC Feature', 'Permissions tested')).id))$$,
  'a removed case is not run', 'CONFLICT: This test case was removed');
select test.check((ai_studio_test_case_add(test.tcid('TC Feature'), '{"title": "Permissions tested"}') ->> 'duplicate') = 'false',
  'its title can be used again');

\echo '   the results cannot change'
select test.login('tc_mem');
reset role;
select test.must_fail($$update ai_studio_test_runs set result = 'PASSED' where task_id = test.tcid('TC Feature')$$, 'a result is never changed, even in SQL', 'CONFLICT: The history cannot be changed');
select test.must_fail($$delete from ai_studio_test_runs where task_id = test.tcid('TC Feature')$$, 'nor deleted', 'CONFLICT: The history cannot be changed');
set role authenticated;

\echo '   a finished or cancelled task'
reset role;
update ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where title = 'TC Closed';
set role authenticated;
select test.login('tc_mem');
select test.check(not (ai_studio_task_tests(test.tcid('TC Closed')) ->> 'canPlan')::boolean and not (ai_studio_task_tests(test.tcid('TC Closed')) ->> 'canRun')::boolean
              and not (ai_studio_task_tests(test.tcid('TC Closed')) ->> 'open')::boolean, 'is read only');
select test.must_fail($$select ai_studio_test_case_add(test.tcid('TC Closed'), '{"title": "Too late"}')$$, 'no case is added', 'CONFLICT');
select test.must_fail($$select ai_studio_test_run_record(test.tcid('TC Closed'), '{"result": "PASSED"}')$$, 'no result is recorded', 'CONFLICT');

\echo '   keeping the templates'
select test.login('tc_lead');
select test.must_fail($$select ai_studio_test_template_save(null, '{"name": "TC Mine", "items": ["One check"]}')$$, 'a Team Lead does not keep templates', 'FORBIDDEN');
select test.login('tc_mem');
select test.must_fail($$select ai_studio_test_template_save(null, '{"name": "TC Mine", "items": ["One check"]}')$$, 'nor a member', 'FORBIDDEN');
select test.login('sa');
select test.check((ai_studio_test_templates() ->> 'canEdit')::boolean, 'the Managing Director keeps them');
select test.check((ai_studio_test_template_save(null, '{"name": "TC Mobile checks", "taskTypes": ["FEATURE", "FEATURE", "UI_UX"], "items": ["Works offline", {"title": "Back button", "required": false}, "works OFFLINE"]}')
                   -> 'items') = '[{"title": "Works offline", "required": true}, {"title": "Back button", "required": false}]'::jsonb
              and (test.tctemplaterow('TC Mobile checks')).task_types = array['FEATURE', 'UI_UX'],
  'a new template: each item and type once, required unless said otherwise');
select test.must_fail($$select ai_studio_test_template_save(null, '{"name": "tc mobile CHECKS", "items": ["x y z"]}')$$, 'a name is used once', 'CONFLICT');
select test.must_fail($$select ai_studio_test_template_save(null, '{"name": "TC Other", "items": ["One check"], "taskTypes": ["NOPE"]}')$$, 'a known task type', 'VALIDATION_ERROR: Unknown task type');
select test.must_fail($$select ai_studio_test_template_save(null, '{"name": "TC Other", "items": []}')$$, 'at least one item', 'VALIDATION_ERROR: A template has 1 to 30');
select test.must_fail($$select ai_studio_test_template_save(null, jsonb_build_object('name', 'TC Other', 'items', (select jsonb_agg('Check ' || i) from generate_series(1, 31) i)))$$,
  'at most 30 items', 'VALIDATION_ERROR: A template has 1 to 30');
select test.must_fail($$select ai_studio_test_template_save(null, '{"name": "TC Other"}')$$, 'a new one has items', 'VALIDATION_ERROR: A new template');
select test.must_fail($$select ai_studio_test_template_save(test.tctemplate('TC Mobile checks'), '{"active": false, "expectedVersion": 7}')$$,
  'a stale screen is refused', 'CONFLICT: Someone changed this template');
select test.check((ai_studio_test_template_save(test.tctemplate('TC Mobile checks'), '{"active": false, "expectedVersion": 1}') ->> 'version')::integer = 2,
  'switched off');
select test.check(test.tctemplateaudit('TC Mobile checks') = 2, 'audited');
select test.check((select count(*) from jsonb_array_elements(ai_studio_test_templates() -> 'templates') x where x ->> 'name' = 'TC Mobile checks') = 1,
  'the Managing Director still sees a template switched off');
select test.login('tc_mem');
select test.check((select count(*) from jsonb_array_elements(ai_studio_test_templates() -> 'templates') x where x ->> 'name' = 'TC Mobile checks') = 0,
  'the others do not');
select test.must_fail($$select ai_studio_test_cases_from_template(test.tcid('TC Plain'), test.tctemplate('TC Mobile checks'))$$, 'and cannot apply it', 'NOT_FOUND');
select test.login('sa');
select test.check((ai_studio_test_template_save(test.tctemplate('Bug fix'), '{"name": "Bug fix (edited)"}') ->> 'seeded')::boolean, 'a seeded list is renamed');
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001400_ai_studio_test_cases.sql
select test.check((select count(*) from ai_studio_test_templates where seed_key is not null) = 5
              and exists (select 1 from ai_studio_test_templates where seed_key = 'BUG_FIX' and name = 'Bug fix (edited)'),
  'and running the migration again keeps it and adds nothing');
update ai_studio_test_templates set name = 'Bug fix' where seed_key = 'BUG_FIX';

\echo '   access'
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_tests(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_case_add(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_case_update(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_case_remove(uuid, text)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_cases_from_template(uuid, uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_cases_from_criteria(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_run_record(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_templates()', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_test_template_save(uuid, jsonb)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_tests_json(public.ai_studio_tasks)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_can_plan_tests(public.ai_studio_tasks)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_test_case_insert(public.ai_studio_tasks, text, text, text, boolean, text, uuid)', 'execute'),
  'nothing is callable without signing in; the helpers not at all');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_test_cases', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_test_runs', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_test_templates', 'select')
              and (select bool_and(relrowsecurity) from pg_class where oid in ('public.ai_studio_test_cases'::regclass, 'public.ai_studio_test_runs'::regclass,
                                                                               'public.ai_studio_test_templates'::regclass)),
  'the tables are read only through the functions; row-level security is on');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'TC %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'TC %');
delete from ai_studio_projects where name like 'TC %';
delete from ai_studio_test_templates where name like 'TC %';
delete from auth.users where email like 'tc.%@example.com';
delete from test.users where name like 'tc\_%';
\echo '=== AI STUDIO PHASE 5B TEST CASES TESTS PASSED ==='
