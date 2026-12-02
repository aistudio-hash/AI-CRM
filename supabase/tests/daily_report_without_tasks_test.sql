-- =============================================================================
-- Daily reports with or without assigned tasks (migration 20270326000100).
--  * A Team Member submits with no task, with one, with several, without updating any; the report reaches their Team Lead (notification),
--    who approves; the Department Head approves; it counts in Performance Management.
--  * Update Progress from the Daily Report is the task's own work update: the assignee only; the task shows it everywhere.
--  * A member with no direct Team Lead is no longer refused: a team with several Team Leads -> any of them (the first decides); a team with
--    none -> the Department Head, whose decision is final. Nobody else can see or decide it.
--  * Revision and resubmission, double submission, someone else's report or task.
--  * AI Studio: a report without tasks goes to the Team Lead; the Team Lead's approval sends it to HR.
-- Reuses tm_c (Whatsbox Sales, Team Lead th_wbx), tds_m0 (tds-a Support: two Team Leads tds_lA / tds_lB, none chosen), tds_lX (a Team Lead of
-- another team), ms_mb (ms-b: no Team Lead; Department Head ms_dhb), dh_wab (another department's head), tm_a (another member),
-- ai_tm1a / ai_tl1 (AI Studio member and Team Lead). Own reports on the weekdays of test.drt_day; own tasks 'DRT %'.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Daily reports with or without tasks (20270326000100)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270326000100_daily_report_without_tasks.sql
\i supabase/migrations/20270326000100_daily_report_without_tasks.sql

create or replace function test.drt_login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', test.id(p_name), 'role', 'authenticated')::text, false) $$;
-- the dates used here: Monday (45) to Friday (41) of one week 49 to 55 days back, so never a Sunday (not a reporting day) and within the 60-day window
create or replace function test.drt_day(p_back int) returns date language sql stable as $$
  select (date_trunc('week', private.office_today() - 49)::date + (45 - p_back)) $$;
create or replace function test.drt_report(p_title text) returns public.work_reports language sql stable security definer set search_path = '' as $$
  select * from public.work_reports where title = p_title order by created_at desc limit 1 $$;
create or replace function test.drt_new(p_title text, p_day int, p_content jsonb) returns jsonb language sql as $$
  select work_report_save(null, p_title, test.drt_day(p_day), 'DAILY', test.drt_day(p_day), test.drt_day(p_day), p_content) $$;
create or replace function test.drt_notified(p_user text, p_report uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.notifications n where n.recipient_id = test.id(p_user) and n.entity_id = p_report and n.type in ('REPORT_SUBMITTED', 'REPORT_RESUBMITTED') $$;
create or replace function test.drt_in_inbox(p_report uuid) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(work_reports_inbox() -> 'items') x where (x ->> 'id')::uuid = p_report) $$;
create or replace function test.drt_in_approvals(p_report uuid) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(work_reports_member_approvals('PENDING') -> 'items') x where (x ->> 'id')::uuid = p_report) $$;
create or replace function test.drt_task(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.work_tasks where title = p_title order by created_at desc limit 1 $$;
-- the text every report here sends: Work Completed must be 10 to 150 words
create or replace function test.drt_wc() returns text language sql immutable as $$
  select 'Prepared the price list for the new branch and answered every customer call that came in today' $$;
create or replace function test.drt_other_task() returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.work_tasks where assignee_id is distinct from test.id('tm_c') order by created_at limit 1 $$;
create or replace function test.drt_ai_status(p_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select status || '|' || coalesce(lead_id::text, '') from public.ai_studio_daily_reports where id = p_id $$;
grant execute on all functions in schema test to anon, authenticated;

-- a clean slate for the people and dates used here
delete from work_reports where author_id in (test.id('tm_c'), test.id('tds_m0'), test.id('ms_mb')) and report_date between test.drt_day(45) and test.drt_day(41);
delete from ai_studio_daily_reports where author_id = test.id('ai_tm1a') and report_date = test.drt_day(43);
delete from work_tasks where title like 'DRT %';
create temp table drt (k text primary key, id uuid);
grant all on drt to authenticated;

-- ---------------------------------------------------------------------------
\echo '   1. no assigned task: submitted, routed to the Team Lead, approved, counted'
set role authenticated;
select test.drt_login('tm_c');
select test.check(jsonb_array_length(work_reports_my_tasks()) = 0, 'tm_c has no assigned task');
select test.check(work_reports_context() ->> 'memberRoute' = 'TEAM_LEAD' and work_reports_context() -> 'reportsTo' -> 0 ->> 'id' = test.id('th_wbx')::text,
  'the form names the Team Lead the report goes to');
insert into drt select 'none', (test.drt_new('DRT no tasks', 45, jsonb_build_object('workCompleted', test.drt_wc(), 'assignedTasks', '[]'::jsonb)) ->> 'id')::uuid;
select test.check((work_report_submit((select id from drt where k = 'none')) ->> 'status') = 'SUBMITTED', 'a report without any task is submitted');
select test.check((select r ->> 'excerpt' like 'Prepared the price list%' from (select work_report_get((select id from drt where k = 'none')) r) s),
  'My Reports shows its Work Completed (not "0 of 0 assigned tasks")');
select test.must_fail($$select work_report_submit((select id from drt where k = 'none'))$$, 'a second Submit is refused, no duplicate', 'already submitted');
select test.must_fail($$select test.drt_new('DRT no tasks again', 45, jsonb_build_object('workCompleted', test.drt_wc()))$$, 'nor a second report for the same date', 'already');
reset role;
select test.check((select tl_status = 'PENDING' and team_lead_id = test.id('th_wbx') from work_reports where id = (select id from drt where k = 'none')),
  'it waits for the Team Lead (Pending Approval)');
select test.check(test.drt_notified('th_wbx', (select id from drt where k = 'none')) = 1, 'the Team Lead gets an in-app notification');
select test.check((select count(*) = 1 from work_reports where author_id = test.id('tm_c') and report_date = test.drt_day(45)), 'one report record');
set role authenticated;
select test.drt_login('tm_a');
select test.must_fail($$select work_report_get((select id from drt where k = 'none'))$$, 'another member cannot open it', 'NOT_FOUND');
select test.must_fail($$select work_report_review((select id from drt where k = 'none'), 'APPROVED', null)$$, 'nor approve it', 'NOT_FOUND');
select test.drt_login('tm_c');
select test.must_fail($$select work_report_review((select id from drt where k = 'none'), 'APPROVED', null)$$, 'the author cannot approve their own', 'NOT_FOUND');
select test.drt_login('th_wbx');
select test.check(test.drt_in_inbox((select id from drt where k = 'none')), 'the Team Lead has it in Team Member Reports');
select test.check((work_report_review((select id from drt where k = 'none'), 'APPROVED', null) ->> 'status') = 'PENDING_DEPARTMENT_HEAD', 'the Team Lead approves: it goes to the Department Head');
reset role;
select test.check((select private.perf2_member_tasks(test.id('tm_c'), test.drt_day(45), test.drt_day(41), private.office_today()) -> 'reports' ->> 'approved')::int >= 1
              and (select private.perf2_member_tasks(test.id('tm_c'), test.drt_day(45), test.drt_day(41), private.office_today()) -> 'reports' ->> 'expectedDays')::int >= 1,
  'Performance Management counts it (approved report, a reporting day) although there was no task');
select test.check((select private.perf2_lead_tasks(test.id('th_wbx'), test.drt_day(45), test.drt_day(41), private.office_today(), '[]'::jsonb) -> 'reports' ->> 'approved')::int >= 1,
  'and counts it as reviewed for the Team Lead');

-- ---------------------------------------------------------------------------
\echo '   2. one and several tasks, Update Progress from the Daily Report, submitting without updating'
set role authenticated;
select test.drt_login('th_wbx');
select assign_team_task('DRT Call the renewal list', 'Call every customer due for renewal', 'MEDIUM', (private.office_today() + 5)::date, null, array[test.id('tm_c')]);
select test.drt_login('tm_c');
select test.check((select x ->> 'assignedBy' is not null and (x ->> 'canUpdate')::boolean and x ->> 'status' = 'ASSIGNED'
                     from jsonb_array_elements(work_reports_my_tasks()) x where x ->> 'title' = 'DRT Call the renewal list'),
  'the task card has who assigned it, its status and Update Progress');
insert into drt select 'one', (test.drt_new('DRT one task', 44, jsonb_build_object('workCompleted', test.drt_wc(), 'assignedTasks', jsonb_build_array(test.drt_task('DRT Call the renewal list')))) ->> 'id')::uuid;
select test.check((work_report_submit((select id from drt where k = 'one')) ->> 'status') = 'SUBMITTED', 'one task, not updated: the report is submitted all the same');
-- Update Progress (the API calls submit_work_update): the task's own record and history
select test.check((submit_work_update(test.drt_task('DRT Call the renewal list'), 'IN_PROGRESS', 60, 'Called sixty customers due for renewal', 'Forty more', null, 'Continue tomorrow') ->> 'progress')::int = 60,
  'Update Progress saves 60% In Progress on the task');
reset role;
select test.check((select status = 'IN_PROGRESS' and progress = 60 from work_tasks where id = test.drt_task('DRT Call the renewal list'))
              and (select count(*) = 1 from work_task_updates where task_id = test.drt_task('DRT Call the renewal list')),
  'the task record shows it (the same record every dashboard reads), with one history entry');
set role authenticated;
select test.drt_login('th_wbx');
select test.check((select (x ->> 'progress')::int = 60 from jsonb_array_elements(work_task_details(test.drt_task('DRT Call the renewal list')) -> 'updates') x limit 1),
  'the Team Lead sees the new progress in the task');
select assign_team_task('DRT Send the quotation', 'Send the quotation to Sharma Traders', 'HIGH', null, null, array[test.id('tm_c')]);
select test.drt_login('tm_a');
select test.must_fail($$select submit_work_update(test.drt_task('DRT Send the quotation'), 'IN_PROGRESS', 10, 'Started it today on my side', null, null, null)$$,
  'another member cannot update someone else''s task', 'assigned to you');
select test.drt_login('tm_c');
select submit_work_update(test.drt_task('DRT Send the quotation'), 'COMPLETED', 100, 'Sent the quotation and confirmed it was received', null, null, null);
insert into drt select 'several', (test.drt_new('DRT several tasks', 43, jsonb_build_object('workCompleted', test.drt_wc(),
  'assignedTasks', jsonb_build_array(test.drt_task('DRT Call the renewal list'), test.drt_task('DRT Send the quotation')),
  'completedTasks', jsonb_build_array(test.drt_task('DRT Send the quotation')))) ->> 'id')::uuid;
select test.check((select r ->> 'status' = 'SUBMITTED' and (r ->> 'assignedCount')::int = 2 and (r ->> 'completedCount')::int = 1
                     from (select work_report_submit((select id from drt where k = 'several')) r) s), 'several tasks, one completed from the Daily Report: submitted');
select test.must_fail($$select test.drt_new('DRT not finished', 42, jsonb_build_object('workCompleted', test.drt_wc(), 'assignedTasks', jsonb_build_array(test.drt_task('DRT Call the renewal list')),
  'completedTasks', jsonb_build_array(test.drt_task('DRT Call the renewal list'))))$$, 'a task still in progress cannot be reported as completed', 'not marked completed');
select test.must_fail($$select test.drt_new('DRT not mine', 42, jsonb_build_object('workCompleted', test.drt_wc(), 'assignedTasks', jsonb_build_array(test.drt_other_task())))$$,
  'nor can a report name a task that is not the author''s', 'assigned to you');

-- ---------------------------------------------------------------------------
\echo '   3. sent back, edited, resubmitted'
select test.drt_login('th_wbx');
select test.check((work_report_review((select id from drt where k = 'one'), 'REVISION_REQUIRED', 'Add which customers you called') ->> 'status') = 'REVISION_REQUIRED', 'the Team Lead asks for a revision');
select test.drt_login('tm_c');
select test.check((select r ->> 'tlComment' = 'Add which customers you called' from (select work_report_get((select id from drt where k = 'one')) r) s), 'the member reads the Team Lead''s remark');
select work_report_save((select id from drt where k = 'one'), 'DRT one task', test.drt_day(44), 'DAILY', test.drt_day(44), test.drt_day(44),
  jsonb_build_object('workCompleted', 'Called Sharma Traders, Patel Stores and nine other renewal customers on the list today', 'assignedTasks', jsonb_build_array(test.drt_task('DRT Call the renewal list'))));
select test.check((select r ->> 'status' = 'SUBMITTED' and (r ->> 'revision')::int = 2 from (select work_report_submit((select id from drt where k = 'one')) r) s), 'resubmitted as revision 2');
reset role;
select test.check(test.drt_notified('th_wbx', (select id from drt where k = 'one')) = 2 and (select count(*) = 1 from work_reports where author_id = test.id('tm_c') and report_date = test.drt_day(44)),
  'the Team Lead is told again; still one report record, its history kept');

-- ---------------------------------------------------------------------------
\echo '   4. a team with two Team Leads and none chosen: any of them, the first decides'
set role authenticated;
select test.drt_login('tds_m0');
select test.check(work_reports_context() ->> 'memberRoute' = 'TEAM_LEADS' and jsonb_array_length(work_reports_context() -> 'reportsTo') = 2, 'the form names both Team Leads');
insert into drt select 'multi', (test.drt_new('DRT two leads', 45, jsonb_build_object('workCompleted', test.drt_wc())) ->> 'id')::uuid;
select test.check((work_report_submit((select id from drt where k = 'multi')) ->> 'status') = 'SUBMITTED', 'submitted (it used to be refused: "not assigned to a Team Lead")');
reset role;
select test.check(test.drt_notified('tds_lA', (select id from drt where k = 'multi')) = 1 and test.drt_notified('tds_lB', (select id from drt where k = 'multi')) = 1, 'both Team Leads are notified');
set role authenticated;
select test.drt_login('tds_lX');
select test.check(not test.drt_in_inbox((select id from drt where k = 'multi')), 'a Team Lead of another team does not have it');
select test.must_fail($$select work_report_review((select id from drt where k = 'multi'), 'APPROVED', null)$$, 'nor can approve it', 'NOT_FOUND');
select test.drt_login('tds_lB');
select test.check(test.drt_in_inbox((select id from drt where k = 'multi')), 'each of the team''s Team Leads has it');
select test.check((select r ->> 'status' = 'PENDING_DEPARTMENT_HEAD' and r ->> 'teamLead' is not null from (select work_report_review((select id from drt where k = 'multi'), 'APPROVED', null) r) s),
  'one approves; they become its Team Lead and it goes to the Department Head');
select test.drt_login('tds_lA');
select test.must_fail($$select work_report_review((select id from drt where k = 'multi'), 'REJECTED', 'Too short')$$, 'the other can no longer decide it (it is now the deciding lead''s report)', 'NOT_FOUND');

-- ---------------------------------------------------------------------------
\echo '   5. a team without a Team Lead: the Department Head decides, and that is final'
select test.drt_login('ms_mb');
select test.check(work_reports_context() ->> 'memberRoute' = 'DEPARTMENT_HEAD', 'the form says the Department Head approves it');
insert into drt select 'nolead', (test.drt_new('DRT no lead', 45, jsonb_build_object('workCompleted', test.drt_wc())) ->> 'id')::uuid;
select test.check((work_report_submit((select id from drt where k = 'nolead')) ->> 'status') = 'SUBMITTED', 'submitted although the team has no Team Lead');
insert into drt select 'nolead2', (test.drt_new('DRT no lead 2', 44, jsonb_build_object('workCompleted', test.drt_wc())) ->> 'id')::uuid;
select work_report_submit((select id from drt where k = 'nolead2'));
reset role;
select test.check(test.drt_notified('ms_dhb', (select id from drt where k = 'nolead')) = 1, 'the Department Head is notified');
set role authenticated;
select test.drt_login('dh_wab');
select test.must_fail($$select work_report_review((select id from drt where k = 'nolead'), 'APPROVED', null)$$, 'another department''s head cannot decide it', 'NOT_FOUND');
select test.drt_login('ms_dhb');
select test.check(test.drt_in_approvals((select id from drt where k = 'nolead')) and (work_reports_context() ->> 'pendingMemberApprovals')::int >= 2,
  'it is in the Department Head''s Pending Approvals, with the count');
select test.check((select r ->> 'reviewStage' = 'DEPARTMENT_HEAD' and (r ->> 'canReview')::boolean from (select work_report_get((select id from drt where k = 'nolead')) r) s), 'the head''s decision buttons');
select test.check((select r ->> 'status' = 'APPROVED' and r ->> 'tlStatus' = 'APPROVED' and r ->> 'dhStatus' = 'APPROVED'
                     from (select work_report_review((select id from drt where k = 'nolead'), 'APPROVED', null) r) s), 'the head''s approval is final (both steps)');
select test.check((select r ->> 'status' = 'REJECTED' and r ->> 'dhStatus' is null from (select work_report_review((select id from drt where k = 'nolead2'), 'REJECTED', 'This is not a daily report') r) s),
  'the head can reject one too');
reset role;

-- ---------------------------------------------------------------------------
\echo '   6. AI Studio: no task -> Team Lead -> HR'
set role authenticated;
select test.drt_login('ai_tm1a');
select test.check((select bool_and(x ? 'dueDate' and x ? 'canUpdate') from jsonb_array_elements(ai_studio_daily_report_options(test.drt_day(43)) -> 'tasks') x) is not false,
  'AI Studio task cards carry the deadline and Update Progress');
insert into drt select 'ai', (ai_studio_daily_report_save(null, test.drt_day(43), '{}'::uuid[], test.drt_wc(), null, null, null, null, true) ->> 'id')::uuid;
select test.check(test.drt_ai_status((select id from drt where k = 'ai')) = 'PENDING_TL_APPROVAL|' || test.id('ai_tl1'), 'an AI Studio report without tasks goes to the Team Lead');
select test.drt_login('ai_tl1');
select test.check((ai_studio_report_review((select id from drt where k = 'ai'), 'APPROVE') ->> 'status') = 'APPROVED', 'the Team Lead approves');
reset role;
-- the HR record is written at the end of the transaction (a deferred trigger): run it now
set constraints all immediate;
select test.check((select count(*) = 1 from ai_studio_report_hr_sends where report_id = (select id from drt where k = 'ai')), 'and it is sent to HR (AI Studio Performance), once');

\echo '   tidy up'
update work_tasks set status = 'COMPLETED', progress = 100, completed_at = coalesce(completed_at, now()) where title like 'DRT %';
