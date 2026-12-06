-- =============================================================================
-- AI Studio developer management, Phase 1b (migration 20270414000100): the Home page of a Team Member and a Team Lead (ai_studio_home).
--  - the counts and the five-item lists are the caller's own tasks only;
--  - "Next up" follows the stated rule (overdue, due today, priority, in progress, progress, deadline, age) and says why; on-hold work is never next;
--  - the daily report and own-ticket figures;
--  - a Team Lead also sees their own team's waiting work, never another Team Lead's team;
--  - the Managing Director and other departments are refused (they have their own pages).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 1b: Home'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414000100_ai_studio_home.sql
\i supabase/migrations/20270414000100_ai_studio_home.sql

delete from dev_bugs where title like 'AHM %';
delete from ai_studio_tasks where title like 'AHM %';
delete from auth.users where email like 'ahm.%@example.com';
delete from test.users where name like 'ahm\_%';

create or replace function test.ahmmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ahm.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'AHM ' || substr(p_name, 5)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.ahmmk('ahm_lead', 'TEAM_HEAD'), test.ahmmk('ahm_lead2', 'TEAM_HEAD'), test.ahmmk('ahm_mem', 'TEAM_MEMBER'), test.ahmmk('ahm_other', 'TEAM_MEMBER');
update profiles set manager_id = test.id('ahm_lead') where id = test.id('ahm_mem');
update profiles set manager_id = test.id('ahm_lead2') where id = test.id('ahm_other');
select test.create_auth_user('ahm_sales', 'ahm.sales@example.com', jsonb_build_object('full_name', 'AHM Sales'),
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
grant execute on all functions in schema test to anon, authenticated;

-- the member's tasks (India time "today"): one of each kind; the other member's tasks must never be counted for this lead or member
insert into ai_studio_tasks (project_id, title, assigned_by, assignee_id, due_date, status, progress, priority, completed_at)
select (select id from ai_studio_projects where name = 'AI CRM'), t, test.id('ahm_lead'), test.id(who), (now() at time zone 'Asia/Kolkata')::date + d, s, pr, pri,
       case when s = 'COMPLETED' then now() end
  from (values ('AHM overdue low',      'ahm_mem',   -1, 'IN_PROGRESS', 40,  'LOW'),
               ('AHM due today',        'ahm_mem',    0, 'ASSIGNED',    0,   'MEDIUM'),
               ('AHM urgent later',     'ahm_mem',    5, 'ASSIGNED',    0,   'URGENT'),
               ('AHM on hold overdue',  'ahm_mem',   -3, 'ON_HOLD',     20,  'URGENT'),
               ('AHM in progress',      'ahm_mem',    9, 'IN_PROGRESS', 70,  'MEDIUM'),
               ('AHM done',             'ahm_mem',   -2, 'COMPLETED',   100, 'MEDIUM'),
               ('AHM other overdue',    'ahm_other', -4, 'IN_PROGRESS', 10,  'HIGH')) v(t, who, d, s, pr, pri);
update ai_studio_tasks set assigned_by = test.id('ahm_lead2') where title = 'AHM other overdue';

create temp table ahm_j (k text primary key, j jsonb);
grant all on ahm_j to authenticated;

\echo '   a Team Member''s Home'
set role authenticated;
select test.login('ahm_mem');
insert into ahm_j values ('mem', ai_studio_home());
select test.check((select j ->> 'role' = 'MEMBER' and not (j ? 'team') from ahm_j where k = 'mem'), 'the member''s Home has no team section');
select test.check((select j -> 'counts' = jsonb_build_object('dueToday', 1, 'overdue', 2, 'onHold', 1, 'inProgress', 2, 'notStarted', 2, 'completedThisWeek', 1) from ahm_j where k = 'mem'),
  'the counts are the member''s own tasks only (the on-hold task is also overdue)');
select test.check((select j #>> '{nextUp,title}' = 'AHM overdue low' and j #>> '{nextUp,reason}' = 'Overdue by 1 day' from ahm_j where k = 'mem'),
  'next up: an overdue task comes before an urgent one that is not due, and the reason is given');
select test.check((select j #>> '{nextUp,title}' <> 'AHM on hold overdue' from ahm_j where k = 'mem'), 'a task on hold is never next up');
select test.check((select jsonb_array_length(j #> '{lists,overdue}') = 2 and jsonb_array_length(j #> '{lists,dueToday}') = 1 and jsonb_array_length(j #> '{lists,onHold}') = 1
                     from ahm_j where k = 'mem'), 'the lists hold the overdue, due-today and on-hold tasks');
select test.check((select not exists (select 1 from jsonb_array_elements(j #> '{lists,overdue}') x where x ->> 'title' = 'AHM other overdue') from ahm_j where k = 'mem'),
  'another member''s task is not in the lists');
select test.check((select (j #>> '{dailyReport,todayStatus}') is null and (j #>> '{dailyReport,returned}')::int = 0 from ahm_j where k = 'mem'), 'no daily report today yet');
select test.check((select (j #>> '{tickets,open}')::int = 0 from ahm_j where k = 'mem'), 'no open ticket yet');

\echo '   the rule moves on as the work moves'
reset role;
update ai_studio_tasks set status = 'COMPLETED', progress = 100, completed_at = now() where title = 'AHM overdue low';
set role authenticated;
select test.login('ahm_mem');
select test.check((select ai_studio_home() #>> '{nextUp,reason}') = 'Due today', 'with the overdue task done, the task due today is next');
reset role;
update ai_studio_tasks set status = 'COMPLETED', progress = 100, completed_at = now() where title = 'AHM due today';
set role authenticated;
select test.login('ahm_mem');
select test.check((select ai_studio_home() -> 'nextUp' ->> 'title') = 'AHM urgent later', 'then the urgent task (priority before progress)');
select test.check((select ai_studio_home() #>> '{nextUp,reason}') = 'Urgent priority', 'with its reason');
select test.check((select (ai_studio_home() #>> '{counts,completedThisWeek}')::int) = 3, 'completed this week counts the two just finished');

\echo '   own tickets'
select test.check((bug_report(jsonb_build_object('title', 'AHM The board does not scroll', 'description', 'On a phone the task list cannot be scrolled.',
                    'clientRequestId', 'ahm-key-0001', 'category', 'PERFORMANCE', 'priority', 'MEDIUM')) ->> 'status') = 'PENDING', 'the member reports a bug');
select test.check((select (ai_studio_home() #>> '{tickets,open}')::int) = 1, 'the Home counts the member''s open ticket');
reset role;
update dev_bugs set status = 'NEEDS_INFO' where title = 'AHM The board does not scroll';
set role authenticated;
select test.login('ahm_mem');
select test.check((select (ai_studio_home() #>> '{tickets,needsMyAnswer}')::int) = 1, 'and that it waits for their answer');

\echo '   a Team Lead''s Home'
select test.login('ahm_lead');
insert into ahm_j values ('lead', ai_studio_home());
select test.check((select j ->> 'role' = 'LEAD' and (j #>> '{team,members}')::int = 1 from ahm_j where k = 'lead'), 'the Team Lead''s Home has their team (one member)');
select test.check((select (j #>> '{team,overdue}')::int = 1 and (j #>> '{team,onHold}')::int = 1 from ahm_j where k = 'lead'),
  'their team''s overdue and on-hold work (the on-hold task is overdue too), not another team''s');
select test.check((select (j #>> '{counts,overdue}')::int = 0 and j -> 'nextUp' = 'null'::jsonb from ahm_j where k = 'lead'), 'their own counts are their own (none)');
select test.check((select j #>> '{team,lastWeekStatus}' is null and (j #>> '{team,lastWeekStart}')::date < (now() at time zone 'Asia/Kolkata')::date from ahm_j where k = 'lead'),
  'last week''s weekly report: not written');
select test.login('ahm_lead2');
select test.check((select (ai_studio_home() #>> '{team,overdue}')::int) = 1, 'the other Team Lead sees only their own team''s overdue task');

\echo '   refused for everyone else'
select test.login('sa');
select test.must_fail($$select ai_studio_home()$$, 'the Managing Director keeps the department Overview', 'FORBIDDEN');
select test.login('ahm_sales');
select test.must_fail($$select ai_studio_home()$$, 'another department is refused', 'FORBIDDEN');
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_home()', 'execute'), 'not callable without signing in');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from dev_bugs where title like 'AHM %';
delete from ai_studio_tasks where title like 'AHM %';
delete from auth.users where email like 'ahm.%@example.com';
delete from test.users where name like 'ahm\_%';
\echo '=== AI STUDIO PHASE 1B HOME TESTS PASSED ==='
