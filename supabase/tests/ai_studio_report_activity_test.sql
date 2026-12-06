-- =============================================================================
-- AI Studio developer management, Phase 7a (migration 20270415001900): the daily report shows every kind of work the person recorded on
-- their tasks that day (plan §19; D1: the approval chain is unchanged).
--  - the form's options count the entries of every kind of work; changes to the task (edited, reassigned) and other people's entries are
--    not the person's work;
--  - the preview lists them in order, each with its kind and stages; the summary counts them by kind;
--  - the submitted report references exactly those entries and keeps them (a later entry does not join it);
--  - an entry recorded after the preview makes the submission ask for a fresh look (the same list is compared);
--  - an older report keeps the entries it referenced.
-- Own people and project; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 7a: the daily report shows every kind of work'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415001900_ai_studio_report_activity.sql
\i supabase/migrations/20270415001900_ai_studio_report_activity.sql

delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'ra.%@example.com');
delete from ai_studio_tasks where title like 'RA %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RA %');
delete from ai_studio_projects where name like 'RA %';
delete from auth.users where email like 'ra.%@example.com';
delete from test.users where name like 'ra\_%';

create or replace function test.ramk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ra.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RA ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.ramk('ra_lead', 'TEAM_HEAD'), test.ramk('ra_mem', 'TEAM_MEMBER'), test.ramk('ra_mem2', 'TEAM_MEMBER');
update profiles set manager_id = test.id('ra_lead') where id in (test.id('ra_mem'), test.id('ra_mem2'));
insert into ai_studio_projects (name, code, lead_id) values ('RA Project', 'RAP', test.id('ra_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'RA Project' and u.name in ('ra_lead', 'ra_mem', 'ra_mem2');

-- the report day: five days ago, Indian time (the entries are written straight into the history so their times are exact)
create or replace function test.raday() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date - 5 $$;
create or replace function test.raat(p_time text, p_day integer default 0) returns timestamptz language sql stable as $$
  select ((test.raday() + p_day) + p_time::time) at time zone 'Asia/Kolkata' $$;
create or replace function test.raid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.raentry(p_title text, p_who text, p_kind text, p_time text, p_note text, p_from text default null, p_to text default null,
  p_day integer default 0) returns uuid language sql security definer as $$
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, created_at)
  values (test.raid(p_title), test.id(p_who), 'RA', p_kind, 'IN_PROGRESS', 40, p_note, p_from, p_to, test.raat(p_time, p_day)) returning id $$;
create or replace function test.rakinds(p jsonb) returns text language sql as $$
  select string_agg(e ->> 'kind', ',' order by e ->> 'at') from jsonb_array_elements(p -> 'work') w, jsonb_array_elements(w -> 'entries') e $$;
create or replace function test.raoption(p_title text) returns jsonb language sql as $$
  select x from jsonb_array_elements(ai_studio_daily_report_options(test.raday()) -> 'tasks') x where x ->> 'title' = p_title $$;
create or replace function test.rasave(p_tasks uuid[], p_expected uuid[], p_submit boolean default true) returns jsonb language sql as $$
  select ai_studio_daily_report_save(null, test.raday(), p_tasks, 'Built the sign-in page, sent it for review and wrote its tests', 'The search page',
    null, null, 'Nothing else', p_submit, p_expected, null) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, created_at)
select p.raproj, t.title, 'FEATURE', 'CODE_REVIEW', 'MEDIUM', test.id('ra_lead'), test.id(t.who), 'IN_PROGRESS', 40, test.raat('09:00', -3)
  from (select id as raproj from ai_studio_projects where name = 'RA Project') p(raproj),
       (values ('RA Sign in', 'ra_mem'), ('RA Search', 'ra_mem2')) t(title, who);

-- the member's day on "RA Sign in": progress, a move, a code review submission, a test result, a blocker, a handover; and what is not
-- their work: an edit of the task, the lead's QA decision, an entry of the day before
select test.raentry('RA Sign in', 'ra_mem', 'PROGRESS', '10:00', 'The form and its checks are done.');
select test.raentry('RA Sign in', 'ra_mem', 'STAGE', '11:00', null, 'PLANNING', 'IN_DEVELOPMENT');
select test.raentry('RA Sign in', 'ra_mem', 'REVIEW', '12:00', 'Submitted for code review (round 1).', 'IN_DEVELOPMENT', 'CODE_REVIEW');
select test.raentry('RA Sign in', 'ra_mem', 'TEST', '13:00', 'Passed: sign in with a wrong password shows the error.');
select test.raentry('RA Sign in', 'ra_mem', 'BLOCKER', '14:00', 'Waiting for the API key of the SMS provider.');
select test.raentry('RA Sign in', 'ra_mem', 'HANDOVER', '15:00', 'Handed the SMS part to the team lead.');
select test.raentry('RA Sign in', 'ra_mem', 'EDITED', '16:00', null);
select test.raentry('RA Sign in', 'ra_lead', 'QA', '17:00', 'QA approved.', 'TESTING', 'READY_FOR_RELEASE');
select test.raentry('RA Sign in', 'ra_mem', 'PROGRESS', '18:00', 'The day before.', null, null, -1);
select test.raentry('RA Search', 'ra_mem2', 'STAGE', '10:00', null, 'ASSIGNED', 'IN_DEVELOPMENT');

\echo '   the form'
select test.login('ra_mem');
select test.check((test.raoption('RA Sign in') ->> 'updatesOnDate')::integer = 6, 'the six entries of work of the day are counted');
select test.check(test.raoption('RA Search') is null, 'a task of someone else is not offered');

\echo '   the preview'
select test.check(test.rakinds(ai_studio_daily_report_preview(test.raday(), array[test.raid('RA Sign in')])) = 'PROGRESS,STAGE,REVIEW,TEST,BLOCKER,HANDOVER',
  'every kind of work, in order; not the edit, nor the lead''s decision, nor the day before');
select test.check((select e ->> 'stageFrom' = 'IN_DEVELOPMENT' and e ->> 'stageTo' = 'CODE_REVIEW' and e ->> 'note' = 'Submitted for code review (round 1).'
                     from jsonb_array_elements(ai_studio_daily_report_preview(test.raday(), array[test.raid('RA Sign in')]) -> 'work' -> 0 -> 'entries') e
                    where e ->> 'kind' = 'REVIEW'), 'each entry has its kind, stages and note');
select test.check(ai_studio_daily_report_preview(test.raday(), array[test.raid('RA Sign in')]) -> 'summary' -> 'byKind'
                  = '{"PROGRESS": 1, "STAGE": 1, "REVIEW": 1, "TEST": 1, "BLOCKER": 1, "HANDOVER": 1}'::jsonb
              and (ai_studio_daily_report_preview(test.raday(), array[test.raid('RA Sign in')]) -> 'summary' ->> 'updates')::integer = 6,
  'the summary counts them, by kind');
select test.check(jsonb_array_length(ai_studio_daily_report_preview(test.raday(), array[test.raid('RA Sign in')]) -> 'updateIds') = 6, 'the six entries are the ones submitted');

\echo '   the submission'
create or replace function test.raexpected() returns uuid[] language sql as $$
  select array(select (x #>> '{}')::uuid from jsonb_array_elements(ai_studio_daily_report_preview(test.raday(), array[test.raid('RA Sign in')]) -> 'updateIds') x) $$;
grant execute on function test.raexpected() to authenticated;
create temp table ra_expected as select test.raexpected() as ids;
grant select on ra_expected to authenticated;
reset role;
select test.raentry('RA Sign in', 'ra_mem', 'STAGE', '19:00', null, 'CODE_REVIEW', 'IN_DEVELOPMENT');
select test.login('ra_mem');
select test.must_fail($$select test.rasave(array[test.raid('RA Sign in')], (select ids from ra_expected))$$,
  'an entry recorded after the preview: look again before submitting', 'CONFLICT: Your tasks were updated');
select test.check((test.rasave(array[test.raid('RA Sign in')], test.raexpected()) ->> 'status') = 'PENDING_TL_APPROVAL', 'submitted to the Team Lead, as before');
reset role;
select test.check((select count(*) from ai_studio_report_task_updates ru join ai_studio_daily_reports r on r.id = ru.report_id
                    where r.author_id = test.id('ra_mem') and r.report_date = test.raday()) = 7, 'the report references the seven entries of the day');
select test.raentry('RA Sign in', 'ra_mem', 'REVIEW', '20:00', 'Submitted for code review (round 2).', 'IN_DEVELOPMENT', 'CODE_REVIEW');
select test.login('ra_lead');
select test.check(test.rakinds(ai_studio_report_get((select id from ai_studio_daily_reports where author_id = test.id('ra_mem') and report_date = test.raday())))
                  = 'PROGRESS,STAGE,REVIEW,TEST,BLOCKER,HANDOVER,STAGE', 'the Team Lead reads what was submitted; a later entry does not join it');

\echo '   an older report keeps what it referenced'
reset role;
insert into ai_studio_daily_reports (author_id, author_name, author_role, report_date, work_completed, status, submitted_at)
values (test.id('ra_mem'), 'RA Mem', 'MEMBER', test.raday() - 1, 'Finished the first part of the sign in form and its checks today', 'PENDING_TL_APPROVAL', now());
insert into ai_studio_report_tasks (report_id, task_id) select r.id, test.raid('RA Sign in') from ai_studio_daily_reports r where r.author_id = test.id('ra_mem') and r.report_date = test.raday() - 1;
insert into ai_studio_report_task_updates (report_id, task_id, update_id)
select r.id, u.task_id, u.id from ai_studio_daily_reports r, ai_studio_task_updates u
 where r.author_id = test.id('ra_mem') and r.report_date = test.raday() - 1 and u.task_id = test.raid('RA Sign in') and u.note = 'The day before.';
select test.login('ra_lead');
select test.check(test.rakinds(ai_studio_report_get((select id from ai_studio_daily_reports where author_id = test.id('ra_mem') and report_date = test.raday() - 1)))
                  = 'PROGRESS', 'it shows its progress entry, as before');

\echo '   access'
reset role;
select test.check(not has_function_privilege('anon', 'private.ai_studio_report_entry_kinds()', 'execute'), 'not for visitors');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'ra.%@example.com');
delete from ai_studio_tasks where title like 'RA %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RA %');
delete from ai_studio_projects where name like 'RA %';
delete from auth.users where email like 'ra.%@example.com';
delete from test.users where name like 'ra\_%';
\echo '=== AI STUDIO PHASE 7A REPORT ACTIVITY TESTS PASSED ==='
