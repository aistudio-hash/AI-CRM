-- =============================================================================
-- AI Studio developer management, Phase 7b (migration 20270415002000): the daily report includes the work the person recorded on other
-- people's tasks that day (plan §19; D1: the approval chain is unchanged).
--  - the form offers a task of someone else only when the person recorded work on it that day and may still open it, marked "Helping";
--  - the preview shows the person's own entries only; a helped task is never the person's completion, in progress or on hold;
--  - a submitted report keeps each task's role, whatever happens to the task later; its list row counts own completions only;
--  - a task of someone else without work of the day cannot be chosen.
-- Own people and project; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 7b: work on other people''s tasks in the daily report'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415001900_ai_studio_report_activity.sql
\i supabase/migrations/20270415002000_ai_studio_report_helping.sql
\i supabase/migrations/20270415002000_ai_studio_report_helping.sql
-- 20270506000100: a Team Lead's own report goes straight to HR (earlier suites restore older copies of the report trigger)
\i supabase/migrations/20270506000100_ai_studio_reports_direct_to_hr.sql

delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'rh.%@example.com');
delete from ai_studio_tasks where title like 'RH %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RH %');
delete from ai_studio_projects where name like 'RH %';
delete from auth.users where email like 'rh.%@example.com';
delete from test.users where name like 'rh\_%';

create or replace function test.rhmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rh.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RH ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.rhmk('rh_lead', 'TEAM_HEAD'), test.rhmk('rh_mem', 'TEAM_MEMBER'), test.rhmk('rh_mem2', 'TEAM_MEMBER');
update profiles set manager_id = test.id('rh_lead') where id in (test.id('rh_mem'), test.id('rh_mem2'));
insert into ai_studio_projects (name, code, lead_id) values ('RH Project', 'RHP', test.id('rh_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'RH Project' and u.name in ('rh_lead', 'rh_mem', 'rh_mem2');

-- the report day: four days ago, Indian time (the entries are written straight into the history so their times are exact)
create or replace function test.rhday() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date - 4 $$;
create or replace function test.rhat(p_time text, p_day integer default 0) returns timestamptz language sql stable as $$
  select ((test.rhday() + p_day) + p_time::time) at time zone 'Asia/Kolkata' $$;
create or replace function test.rhid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.rhentry(p_title text, p_who text, p_kind text, p_time text, p_note text, p_status text default 'IN_PROGRESS',
  p_from text default null, p_to text default null, p_day integer default 0) returns uuid language sql security definer as $$
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, created_at)
  values (test.rhid(p_title), test.id(p_who), 'RH', p_kind, p_status, 40, p_note, p_from, p_to, test.rhat(p_time, p_day)) returning id $$;
create or replace function test.rhoption(p_title text) returns jsonb language sql as $$
  select x from jsonb_array_elements(ai_studio_daily_report_options(test.rhday()) -> 'tasks') x where x ->> 'title' = p_title $$;
create or replace function test.rhpreview(p_titles text[]) returns jsonb language sql as $$
  select ai_studio_daily_report_preview(test.rhday(), array(select test.rhid(x) from unnest(p_titles) x)) $$;
create or replace function test.rhwork(p jsonb, p_title text) returns jsonb language sql as $$
  select w from jsonb_array_elements(p -> 'work') w where w ->> 'title' = p_title $$;
create or replace function test.rhsave(p_titles text[]) returns jsonb language sql as $$
  select ai_studio_daily_report_save(null, test.rhday(), array(select test.rhid(x) from unnest(p_titles) x),
    'Reviewed and tested the search page and finished my own sign in work', 'The search page', null, null, 'Nothing else', true, null, null) $$;
create or replace function test.rhreport(p_who text) returns uuid language sql security definer as $$
  select id from public.ai_studio_daily_reports where author_id = test.id(p_who) and report_date = test.rhday() $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, created_at)
select p.id, t.title, 'FEATURE', 'IN_DEVELOPMENT', 'MEDIUM', test.id('rh_lead'), test.id(t.who), 'IN_PROGRESS', 40, test.rhat('09:00', -3)
  from ai_studio_projects p, (values ('RH Sign in', 'rh_mem'), ('RH Search', 'rh_mem2'), ('RH Export', 'rh_mem2'), ('RH Billing', 'rh_mem2')) t(title, who)
 where p.name = 'RH Project';
-- the member helps on "RH Search" (a contributor and its QA reviewer) and was on "RH Billing" only until now
insert into ai_studio_task_people (task_id, profile_id, role)
values (test.rhid('RH Search'), test.id('rh_mem'), 'CONTRIBUTOR'), (test.rhid('RH Search'), test.id('rh_mem'), 'QA');

select test.rhentry('RH Sign in', 'rh_mem', 'PROGRESS', '10:00', 'The form is done.');
select test.rhentry('RH Search', 'rh_mem2', 'PROGRESS', '10:30', 'Search results are paged.');           -- the assignee's own entry
select test.rhentry('RH Search', 'rh_mem', 'CONTRIBUTION', '11:00', 'Wrote the ranking query.');
select test.rhentry('RH Search', 'rh_mem', 'TEST', '12:00', 'Passed: an empty search shows a hint.');
select test.rhentry('RH Search', 'rh_mem', 'EDITED', '12:30', null);                                       -- not work
select test.rhentry('RH Export', 'rh_mem', 'EDITED', '13:00', null);                                       -- only a change: not offered
select test.rhentry('RH Billing', 'rh_mem', 'CONTRIBUTION', '14:00', 'Checked the GST rounding.');         -- no longer on the task
select test.rhentry('RH Search', 'rh_mem', 'CONTRIBUTION', '15:00', 'The day before.', 'IN_PROGRESS', null, null, -1);
-- the lead approves the completion of "RH Search" that day (a move to Done by someone else)
select test.rhentry('RH Search', 'rh_lead', 'STAGE', '17:00', 'Approved.', 'COMPLETED', 'TESTING', 'DONE');

\echo '   the form'
select test.login('rh_mem');
select test.check((test.rhoption('RH Sign in') ->> 'helping')::boolean = false, 'the person''s own task is not marked helping');
select test.check((test.rhoption('RH Search') ->> 'helping')::boolean and test.rhoption('RH Search') ->> 'assigneeName' = 'RH Mem2'
                  and (test.rhoption('RH Search') ->> 'updatesOnDate')::integer = 2,
  'someone else''s task with work of the day is offered, marked helping, with whose it is and the two entries of work');
select test.check(test.rhoption('RH Export') is null, 'a task of someone else with only a change of the task is not offered');
select test.check(test.rhoption('RH Billing') is null, 'a task the person may no longer open is not offered, even with an entry');
select test.check((select x ->> 'title' from jsonb_array_elements(ai_studio_daily_report_options(test.rhday()) -> 'tasks') with ordinality a(x, o) order by o limit 1) = 'RH Sign in',
  'own tasks first');
select test.check((select count(*) from jsonb_array_elements(ai_studio_daily_report_options(test.rhday() - 1) -> 'tasks') x where x ->> 'title' = 'RH Search') = 1,
  'the day before offers it for that day, with that day''s entry');

\echo '   the preview'
select test.check((select string_agg(e ->> 'kind', ',' order by e ->> 'at') from jsonb_array_elements(test.rhwork(test.rhpreview(array['RH Sign in', 'RH Search']), 'RH Search') -> 'entries') e)
                  = 'CONTRIBUTION,TEST', 'only the person''s own entries of the day: not the assignee''s, not the change, not the day before');
select test.check((test.rhwork(test.rhpreview(array['RH Sign in', 'RH Search']), 'RH Search') ->> 'helping')::boolean
                  and test.rhwork(test.rhpreview(array['RH Sign in', 'RH Search']), 'RH Search') ->> 'assigneeName' = 'RH Mem2'
                  and not (test.rhwork(test.rhpreview(array['RH Sign in', 'RH Search']), 'RH Sign in') ->> 'helping')::boolean,
  'each task says whether it is helping, and whose it is');
select test.check(test.rhpreview(array['RH Sign in', 'RH Search']) -> 'summary' @> '{"tasks": 2, "helping": 1, "inProgress": 1, "updates": 3}'::jsonb,
  'the summary: two tasks, one helped on, the own one in progress, three entries');
select test.must_fail($$select test.rhpreview(array['RH Export'])$$, 'a task of someone else without work of the day cannot be chosen', 'VALIDATION_ERROR: Choose tasks');
select test.must_fail($$select test.rhpreview(array['RH Billing'])$$, 'nor one the person may no longer open', 'VALIDATION_ERROR: Choose tasks');

\echo '   the lead''s approval of someone else''s task is not the lead''s completion'
select test.login('rh_lead');
select test.check((test.rhoption('RH Search') ->> 'helping')::boolean, 'the lead is offered the task they approved, as helping');
select test.check(test.rhwork(test.rhpreview(array['RH Search']), 'RH Search') ->> 'completedAt' is null
                  and test.rhpreview(array['RH Search']) -> 'summary' @> '{"completed": 0, "helping": 1, "inProgress": 0, "onHold": 0, "withoutUpdate": 0}'::jsonb,
  'it is not counted as completed by the lead');
select test.check((test.rhsave(array['RH Search']) ->> 'status') = 'APPROVED', 'the lead submits it, straight to HR with no Department Head approval (20270506000100)');
reset role;
select test.check((select role from ai_studio_report_tasks where report_id = test.rhreport('rh_lead')) = 'HELPING', 'the report keeps the task as helped on');
select test.login('rh_lead');
select test.check((ai_studio_report_get(test.rhreport('rh_lead')) -> 'counts' ->> 'completed')::integer = 0
                  and (ai_studio_report_get(test.rhreport('rh_lead')) -> 'counts' ->> 'tasks')::integer = 1,
  'its counts show no completion of the lead''s');

\echo '   the submission'
select test.login('rh_mem');
select test.check((test.rhsave(array['RH Sign in', 'RH Search']) ->> 'status') = 'PENDING_TL_APPROVAL', 'submitted to the Team Lead, as before');
reset role;
select test.check((select string_agg(t.title || '=' || rt.role, ',' order by t.title) from ai_studio_report_tasks rt join ai_studio_tasks t on t.id = rt.task_id
                    where rt.report_id = test.rhreport('rh_mem')) = 'RH Search=HELPING,RH Sign in=OWN', 'each task''s role is stored');
select test.check((select count(*) from ai_studio_report_task_updates where report_id = test.rhreport('rh_mem')) = 3, 'it references the person''s three entries');
-- the task is later given to the member: the submitted report still shows it as helped on
update ai_studio_tasks set assignee_id = test.id('rh_mem') where id = test.rhid('RH Search');
select test.login('rh_lead');
select test.check((test.rhwork(ai_studio_report_get(test.rhreport('rh_mem')), 'RH Search') ->> 'helping')::boolean
                  and ai_studio_report_get(test.rhreport('rh_mem')) -> 'summary' @> '{"helping": 1}'::jsonb,
  'the Team Lead reads it as submitted: still helping, after the task was reassigned');
-- the row keeps what 20270302000100 added (HR's AI Studio Performance and the Team Lead's approval time read them); 20270506000100: HR has it from submission
select test.check(ai_studio_report_get(test.rhreport('rh_mem')) ?& array['sentToHrAt', 'tlReviewedAt']
                  and ai_studio_report_get(test.rhreport('rh_mem')) ->> 'sentToHrAt' is not null, 'the report still says when it reached HR (on submission)');
reset role;
update ai_studio_tasks set assignee_id = test.id('rh_mem2') where id = test.rhid('RH Search');

\echo '   an older report: own tasks'
select test.check((select count(*) from ai_studio_report_tasks rt join ai_studio_daily_reports r on r.id = rt.report_id
                    where r.author_id not in (test.id('rh_mem'), test.id('rh_lead')) and rt.role <> 'OWN') = 0, 'every other report''s tasks are its own');

\echo '   access'
select test.check(not has_function_privilege('anon', 'private.ai_studio_helped_tasks(uuid, date)', 'execute'), 'not for visitors');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'rh.%@example.com');
delete from ai_studio_tasks where title like 'RH %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RH %');
delete from ai_studio_projects where name like 'RH %';
delete from auth.users where email like 'rh.%@example.com';
delete from test.users where name like 'rh\_%';
\echo '=== AI STUDIO PHASE 7B REPORT HELPING TESTS PASSED ==='
