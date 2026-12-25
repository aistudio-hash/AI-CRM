-- =============================================================================
-- AI Studio: the simple daily report and HR's Daily Report Reviews (migration 20270620000100).
--  - the options carry each task's deadline; the report and the progress of its tasks are saved together or not at all;
--  - a development task (one with a type) reaches 100% without its sign-off being skipped; a plain task is completed;
--  - the deadline and progress of the submission stay when the task changes afterwards;
--  - HR's reviews: who adds them, who reads them, that a retry adds nothing; HR's tasks: who gives them, to whom, once per key;
--  - refusals: another member's task, another HR employee, a Team Lead, another department; privileges.
-- Own people, project and tasks; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio: simple daily report, HR reviews'
reset role;
select set_config('request.jwt.claims', '', false);
-- earlier suites run older copies of the report functions again
\i supabase/migrations/20270506000100_ai_studio_reports_direct_to_hr.sql
\i supabase/migrations/20270620000100_ai_studio_simple_reports.sql
\i supabase/migrations/20270620000100_ai_studio_simple_reports.sql

create or replace function test.srclean() returns void language plpgsql as $$
begin
  delete from ai_studio_daily_reports where author_id in (select id from test.users where name like 'sr\_%');
  delete from ai_studio_hr_viewers where profile_id in (select id from test.users where name like 'sr\_%');
  delete from ai_studio_tasks where title like 'SR %';
  delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name = 'SR Project');
  delete from ai_studio_projects where name in ('SR Project', 'HR Tasks');
  delete from auth.users where email like 'sr.%@example.com';
  delete from test.users where name like 'sr\_%';
end $$;
select test.srclean();

create or replace function test.srmk(p_name text, p_role text, p_team uuid) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sr.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SR ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', p_team)) $$;
select test.srmk('sr_lead', 'TEAM_HEAD', test.team('ai-studio', 'AI Studio Team')), test.srmk('sr_mem', 'TEAM_MEMBER', test.team('ai-studio', 'AI Studio Team')),
       test.srmk('sr_mem2', 'TEAM_MEMBER', test.team('ai-studio', 'AI Studio Team')),
       test.srmk('sr_hr', 'TEAM_MEMBER', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)),
       test.srmk('sr_hr2', 'TEAM_MEMBER', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1));
update profiles set manager_id = test.id('sr_lead') where id in (test.id('sr_mem'), test.id('sr_mem2'));
insert into ai_studio_projects (name) values ('SR Project');
create or replace function test.srtask(p_title text) returns public.ai_studio_tasks language sql security definer as $$ select * from public.ai_studio_tasks where title = p_title $$;
create or replace function test.srtid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.srrep(p_who text) returns uuid language sql security definer as $$
  select id from public.ai_studio_daily_reports where author_id = test.id(p_who) and report_date = private.ai_studio_today() $$;
create or replace function test.srnotes(p_who text, p_type text) returns bigint language sql security definer as $$ select count(*) from public.notifications where recipient_id = test.id(p_who) and type = p_type $$;
create or replace function test.srsubmit(p_id uuid, p_titles text[], p_progress jsonb) returns jsonb language sql as $$
  select ai_studio_daily_report_submit(p_id, (now() at time zone 'Asia/Kolkata')::date, (select array_agg(test.srtid(x)) from unnest(p_titles) x),
    'Finished the login page and fixed the two layout problems that were reported today', 'The tests', null, null, null, null,
    (select coalesce(jsonb_agg(jsonb_build_object('taskId', test.srtid(k), 'progress', v::int)), '[]'::jsonb) from jsonb_each_text(p_progress) e(k, v))) $$;
create or replace function test.srrow(j jsonb, p_title text) returns jsonb language sql immutable as $$ select t from jsonb_array_elements(j) t where t ->> 'title' = p_title $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into ai_studio_tasks (project_id, title, task_type, dev_stage, assigned_by, assignee_id, status, progress, due_date, created_at)
select (select id from ai_studio_projects where name = 'SR Project'), x.t, x.ty, 'IN_DEVELOPMENT', test.id('sr_lead'), test.id(x.who), 'IN_PROGRESS', x.pr, private.ai_studio_today() + x.due, now() - interval '5 days'
  from (values ('SR Plain', null, 'sr_mem', 20, 3), ('SR Typed', 'FEATURE', 'sr_mem', 50, -1), ('SR Open', null, 'sr_mem', 10, null::int), ('SR Same', null, 'sr_mem', 30, 0),
               ('SR Other', null, 'sr_mem2', 10, 1)) x(t, ty, who, pr, due);

\echo '   the form: each task with its own deadline'
set role authenticated;
select test.login('sr_mem');
create temp table sr_opt as select ai_studio_daily_report_options((now() at time zone 'Asia/Kolkata')::date) as j;
select test.check((select (j ->> 'progressInForm')::boolean and jsonb_array_length(j -> 'tasks') = 4 from sr_opt), 'the form has the four open tasks and asks their progress');
select test.check((select (test.srrow(j -> 'tasks', 'SR Plain') ->> 'dueDate')::date = (test.srtask('SR Plain')).due_date and test.srrow(j -> 'tasks', 'SR Open') -> 'dueDate' = 'null'::jsonb
  and test.srrow(j -> 'tasks', 'SR Plain') ->> 'assignedAt' is not null from sr_opt), 'with the deadline and the assignment date of the task itself');

\echo '   submitting: refusals change nothing'
select test.must_fail($$select test.srsubmit(null, array['SR Plain', 'SR Other'], '{"SR Plain": 60, "SR Other": 90}')$$, 'another member''s task', 'not found');
select test.must_fail($$select test.srsubmit(null, array['SR Plain'], '{"SR Plain": 60, "SR Open": 90}')$$, 'the progress of a task that was not selected', 'selected tasks only');
select test.must_fail($$select test.srsubmit(null, array['SR Plain'], '{"SR Plain": 101}')$$, 'more than 100%', 'between 0 and 100');
select test.must_fail($$select ai_studio_daily_report_submit(null, (now() at time zone 'Asia/Kolkata')::date, array[test.srtid('SR Plain')], 'Too short', null, null, null, null, null,
  jsonb_build_array(jsonb_build_object('taskId', test.srtid('SR Plain'), 'progress', 60)))$$, 'a Work Completed under 10 words', 'at least 10 words');
select test.check((test.srtask('SR Plain')).progress = 20 and test.srrep('sr_mem') is null, 'nothing was saved: no report, and the progress is as before');
select test.login('hr_head');
select test.must_fail($$select test.srsubmit(null, array['SR Plain'], '{}')$$, 'somebody outside AI Studio', 'FORBIDDEN');

\echo '   submitting: the report and the progress together'
select test.login('sr_mem');
create temp table sr_out as select test.srsubmit(null, array['SR Plain', 'SR Typed', 'SR Open', 'SR Same'], '{"SR Plain": 100, "SR Typed": 100, "SR Open": 45, "SR Same": 30}') as j;
select test.check((select j ->> 'status' = 'PENDING_TL_APPROVAL' from sr_out), 'the report is submitted');
select test.check((test.srtask('SR Plain')).status = 'COMPLETED' and (test.srtask('SR Plain')).completion_note like 'Finished the login page%', 'a plain task at 100% is completed, with the work completed as its note');
select test.check((test.srtask('SR Typed')).progress = 100 and (test.srtask('SR Typed')).status = 'IN_PROGRESS' and (test.srtask('SR Typed')).dev_stage = 'IN_DEVELOPMENT',
  'a development task shows 100% and keeps its stage: its sign-off is neither asked for nor skipped');
select test.check((test.srtask('SR Open')).progress = 45, 'the others have the new percentage');
reset role;
select test.check((select count(*) from ai_studio_task_updates where task_id = test.srtid('SR Same')) = 0 and (select count(*) from ai_studio_task_updates where task_id = test.srtid('SR Typed')) = 1,
  'the history has one entry per changed task and none for an unchanged one');
select test.check((select hr_sent_at is not null from ai_studio_daily_reports where id = test.srrep('sr_mem')), 'the report is with HR at once');
select test.check(test.srnotes('sr_lead', 'AI_STUDIO_REPORT_SUBMITTED') = 1, 'and the Team Lead is told');
set role authenticated;
select test.login('sa');
select test.check((ai_studio_report_get(test.srrep('sr_mem')) ->> 'workCompleted') like 'Finished the login page%', 'the Super Admin (the Department Head) opens it');
select test.login('sr_mem');
select test.must_fail($$select test.srsubmit(null, array['SR Open'], '{"SR Open": 99}')$$, 'a second report of the day (a double click)', 'already have a daily report');
select test.check((test.srtask('SR Open')).progress = 45, 'and its progress is not applied either');

\echo '   the submission''s figures stay'
reset role;
update ai_studio_tasks set due_date = due_date + 30, progress = 80 where title in ('SR Typed', 'SR Open') and due_date is not null;
update ai_studio_tasks set due_date = private.ai_studio_today() + 9, progress = 80 where title = 'SR Open';
set role authenticated;
select test.login('sr_mem');
create temp table sr_det as select ai_studio_report_get(test.srrep('sr_mem')) -> 'reportTasks' as j;
select test.check((select (test.srrow(j, 'SR Typed') ->> 'dueDate')::date = (now() at time zone 'Asia/Kolkata')::date - 1 and (test.srrow(j, 'SR Typed') ->> 'progress')::int = 100
  and test.srrow(j, 'SR Open') -> 'dueDate' = 'null'::jsonb and (test.srrow(j, 'SR Open') ->> 'progress')::int = 45 from sr_det), 'the report keeps the deadline and progress it was submitted with');
select ai_studio_report_edit_resubmit(test.srrep('sr_mem'), 'Finished the login page and also fixed the three layout problems that were reported today', 'The tests', null);
select test.check((select ai_studio_report_get(test.srrep('sr_mem')) -> 'reportTasks' = j from sr_det), 'also after the text of the report is corrected');

\echo '   HR''s reviews and tasks: who may'
select test.login('sr_hr');
select test.must_fail($$select ai_studio_hr_report_reviews()$$, 'an HR employee nobody named reads nothing', 'FORBIDDEN');
select test.must_fail($$select ai_studio_report_review_add(test.srrep('sr_mem'), 'Good work', 'sr-review-0')$$, 'adds no review', 'FORBIDDEN');
select test.must_fail($$select ai_studio_hr_assign(jsonb_build_object('assigneeId', test.id('sr_mem'), 'title', 'SR No', 'dueDate', '2099-01-01', 'clientRequestId', 'sr-assign-0'))$$, 'and gives no task', 'FORBIDDEN');
select test.login('sr_lead');
select test.must_fail($$select ai_studio_report_review_add(test.srrep('sr_mem'), 'Good work', 'sr-review-0')$$, 'nor does a Team Lead', 'FORBIDDEN');
select test.must_fail($$select ai_studio_hr_assign('{}')$$, 'through HR''s function', 'FORBIDDEN');
select test.login('sr_mem');
select test.must_fail($$select ai_studio_report_review_add(test.srrep('sr_mem'), 'Good work', 'sr-review-0')$$, 'nor the author', 'FORBIDDEN');
select test.login('sa');
select ai_studio_hr_viewer_set(test.id('sr_hr'), true);

\echo '   a review'
select test.login('sr_hr');
select test.must_fail($$select ai_studio_report_review_add(test.srrep('sr_mem'), '  ', 'sr-review-1')$$, 'an empty review', 'Write the review');
select test.must_fail($$select ai_studio_report_review_add(gen_random_uuid(), 'Good work', 'sr-review-1')$$, 'an unknown report', 'not found');
select ai_studio_report_review_add(test.srrep('sr_mem'), 'Good work, please add the test results', 'sr-review-1');
select test.check(jsonb_array_length(ai_studio_report_review_add(test.srrep('sr_mem'), 'Good work, please add the test results', 'sr-review-1')) = 1, 'a second click adds nothing');
select test.check(jsonb_array_length(ai_studio_report_review_add(test.srrep('sr_mem'), 'Thank you', 'sr-review-2')) = 2, 'a second review joins the first');
create temp table sr_page as select ai_studio_hr_report_reviews((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) as j;
select test.check((select count(*) = 2 and bool_and(v ->> 'reviewerName' = 'SR Hr' and v ->> 'createdAt' is not null) from sr_page, jsonb_array_elements(j -> 'reviews') v where v ->> 'reportId' = test.srrep('sr_mem')::text),
  'HR''s page has the reviews with the reviewer and the time');
select test.check((select j -> 'submittedAt' ->> test.srrep('sr_mem')::text is not null and exists (select 1 from jsonb_array_elements(j -> 'memberReports') r
    where r ->> 'id' = test.srrep('sr_mem')::text and test.srrow(r -> 'tasks', 'SR Plain') ->> 'completed' = 'true' and test.srrow(r -> 'tasks', 'SR Plain') ->> 'dueDate' is not null
      and test.srrow(r -> 'tasks', 'SR Plain') ->> 'assignedAt' is not null) from sr_page), 'the submission time, and every task with its deadline and assignment date');
select test.login('sr_mem');
select test.check(jsonb_array_length(ai_studio_report_get(test.srrep('sr_mem')) -> 'hrReviews') = 2 and test.srnotes('sr_mem', 'AI_STUDIO_REPORT_HR_REVIEW') = 2, 'the employee is told, and reads the reviews on the report');
select test.login('sr_lead');
select test.check(ai_studio_report_get(test.srrep('sr_mem')) -> 'hrReviews' = 'null'::jsonb, 'the Team Lead reads the report without them');
select test.login('sr_mem2');
select test.must_fail($$select ai_studio_report_get(test.srrep('sr_mem'))$$, 'another member reads neither', 'not found');

\echo '   a task from HR'
select test.login('sr_hr');
create or replace function pg_temp.a(p_who text, p_title text, p_due text, p_key text) returns jsonb language sql as $$
  select ai_studio_hr_assign(jsonb_build_object('assigneeId', test.id(p_who), 'title', p_title, 'description', 'As agreed', 'dueDate', p_due, 'clientRequestId', p_key)) $$;
select test.must_fail($$select pg_temp.a('hr_head', 'SR Task', '2099-01-01', 'sr-assign-1')$$, 'somebody outside AI Studio', 'AI Studio');
select test.must_fail($$select pg_temp.a('sr_mem2', '', '2099-01-01', 'sr-assign-1')$$, 'no title', 'title');
select test.must_fail($$select pg_temp.a('sr_mem2', 'SR Task', '2020-01-01', 'sr-assign-1')$$, 'a deadline in the past', 'in the past');
select test.must_fail($$select pg_temp.a('sr_mem2', 'SR Task', '', 'sr-assign-1')$$, 'no deadline', 'deadline');
select pg_temp.a('sr_mem2', 'SR Task', '2099-01-01', 'sr-assign-1');
select test.check((pg_temp.a('sr_mem2', 'SR Task', '2099-01-01', 'sr-assign-1') ->> 'duplicate')::boolean, 'a second click returns the same task');
select test.check((test.srtask('SR Task')).assigned_by = test.id('sr_hr') and (test.srtask('SR Task')).due_date = '2099-01-01', 'one task, from HR, with its deadline');
select pg_temp.a('sr_lead', 'SR Lead task', '2099-01-01', 'sr-assign-2');
select test.login('sr_mem2');
select test.check(test.srrow(ai_studio_daily_report_options((now() at time zone 'Asia/Kolkata')::date) -> 'tasks', 'SR Task') ->> 'dueDate' = '2099-01-01'
  and test.srnotes('sr_mem2', 'AI_STUDIO_TASK_ASSIGNED') = 1, 'the employee is told, and finds it in the daily report form');
select test.srsubmit(null, array['SR Task'], '{"SR Task": 25}');
select test.check((test.srtask('SR Task')).progress = 25, 'and reports its progress');

\echo '   privileges'
reset role;
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_report_reviews', 'select') and not has_table_privilege('authenticated', 'public.ai_studio_report_reviews', 'insert')
  and (select relrowsecurity from pg_class where oid = 'public.ai_studio_report_reviews'::regclass), 'the reviews table is closed to the browser');
select test.check(not has_function_privilege('anon', 'public.ai_studio_hr_report_reviews(date, date)', 'execute') and not has_function_privilege('anon', 'public.ai_studio_hr_assign(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.ai_studio_report_review_add(uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'private.ai_studio_report_reviews_json(uuid)', 'execute'), 'and the functions to a visitor');
drop table sr_opt, sr_out, sr_det, sr_page;
select test.srclean();
drop function test.srclean();
\echo '=== AI STUDIO SIMPLE REPORT CHECKS PASSED ==='
