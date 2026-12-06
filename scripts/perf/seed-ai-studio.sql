-- Load test data for AI Studio's developer management (plan §27): 30 people of AI Studio (4 Team Leads, 26 members), 20 projects of 8
-- people each, 50,000 tasks (about 30 people x 50 tasks a month for almost three years) with 10 history rows each (500,000), 2,000
-- knowledge base links and 5,000 learnings. Most tasks are done; the open ones are spread over the stages, as a working department's are.
-- Use a FRESH scratch database (every migration in date order, then supabase/tests/rls_test.sql): a database the SQL suite has run on can
-- hold older bodies of some functions, re-applied by the tests (ENGINEERING_LEARNINGS.md L-30), and its timings are not the code's.
-- Run AFTER supabase/tests/rls_test.sql (it uses the test schema's people helpers) on a scratch database only; see
-- docs/architecture/PERFORMANCE_BASELINE.md §3.7. Usage: psql -d <scratch db> -f scripts/perf/seed-ai-studio.sql (it removes its own earlier
-- rows first). The measurements are scripts/perf/measure-ai-studio.sql.
\set ON_ERROR_STOP 1
\set QUIET 1
reset role;
select set_config('request.jwt.claims', '', false);

-- earlier rows of this script
set session_replication_role = replica;
delete from public.ai_studio_learnings where title like 'Load %';
delete from public.ai_studio_kb_links where title like 'Load %';
delete from public.ai_studio_task_updates where task_id in (select t.id from public.ai_studio_tasks t join public.ai_studio_projects p on p.id = t.project_id where p.name like 'Load %');
delete from public.ai_studio_tasks where project_id in (select id from public.ai_studio_projects where name like 'Load %');
delete from public.ai_studio_project_members where project_id in (select id from public.ai_studio_projects where name like 'Load %');
delete from public.ai_studio_projects where name like 'Load %';
set session_replication_role = origin;
delete from auth.users where email like 'ld.%@example.com';
delete from test.users where name like 'ld\_%';

-- the people: through the normal sign-up provisioning, so their profiles, teams and managers are real
create or replace function test.ldmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ld.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'Load ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select count(test.ldmk('ld_lead' || l, 'TEAM_HEAD')) leads from generate_series(1, 4) l;
select count(test.ldmk('ld_mem' || lpad(m::text, 2, '0'), 'TEAM_MEMBER')) members from generate_series(1, 26) m;
update public.profiles p set manager_id = test.id('ld_lead' || (1 + (substr(u.name, 7)::int - 1) % 4))
  from test.users u where u.id = p.id and u.name like 'ld\_mem%';

set session_replication_role = replica;   -- no triggers below: keys, history and notices are written here as the functions would
insert into public.ai_studio_projects (name, code, status, created_by, lead_id, next_task_number)
select 'Load project ' || n, 'LD' || chr(64 + n), case when n <= 16 then 'ACTIVE' else 'COMPLETED' end, test.id('sa'), test.id('ld_lead' || (1 + (n - 1) % 4)), 2500
  from generate_series(1, 20) n;
-- each project: its lead and 7 members (every member is on five or six projects)
with p as (select id, row_number() over (order by name) n from public.ai_studio_projects where name like 'Load %'),
     m as (select id, row_number() over (order by name) - 1 k from test.users where name like 'ld\_mem%')
insert into public.ai_studio_project_members (project_id, profile_id)
select p.id, m.id from p join m on (m.k - p.n * 7 + 26 * 10) % 26 < 7
union
select p.id, pr.lead_id from p join public.ai_studio_projects pr on pr.id = p.id;

-- 50,000 tasks, 2,500 a project, assigned to its members; dates over the last 1,000 days
with p as (select pr.id, pr.code, pr.lead_id, row_number() over (order by pr.name) n from public.ai_studio_projects pr where pr.name like 'Load %'),
     mem as (select project_id, profile_id, row_number() over (partition by project_id order by profile_id) - 1 k, count(*) over (partition by project_id) c
               from public.ai_studio_project_members where project_id in (select id from p)),
     t as (select p.id project_id, p.code, p.lead_id, i,
                  -- 85% done, 3% cancelled, the rest open over the stages
                  case when i % 100 < 85 then 'DONE' when i % 100 < 88 then 'CANCELLED'
                       else (array['BACKLOG', 'ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DEPLOYED', 'IN_DEVELOPMENT', 'TESTING', 'ASSIGNED'])[1 + i % 12] end stage,
                  now() - ((2500 - i) * interval '9 hours 36 minutes') created
             from p, generate_series(1, 2500) i)
insert into public.ai_studio_tasks (project_id, title, priority, assigned_by, assignee_id, due_date, status, progress, started_at, completed_at,
                                    created_at, updated_at, task_key, task_number, task_type, complexity, estimate_hours, dev_stage, stage_changed_at,
                                    last_update_at, cancelled_at, cancelled_by, cancel_reason)
select t.project_id, 'Load task ' || t.code || ' ' || t.i || ' ' || (array['login', 'invoice', 'export', 'search', 'report', 'webhook', 'upload', 'payment'])[1 + t.i % 8],
       (array['LOW', 'MEDIUM', 'MEDIUM', 'HIGH', 'URGENT'])[1 + t.i % 5], t.lead_id,
       case when t.stage = 'BACKLOG' then null else (select m.profile_id from mem m where m.project_id = t.project_id and m.k = t.i % m.c) end,
       (t.created + interval '7 days')::date,
       case t.stage when 'DONE' then 'COMPLETED' when 'CANCELLED' then 'CANCELLED' when 'BACKLOG' then 'ASSIGNED' when 'ASSIGNED' then 'ASSIGNED'
                    else case when t.i % 37 = 0 then 'ON_HOLD' else 'IN_PROGRESS' end end,
       case t.stage when 'DONE' then 100 when 'CANCELLED' then 0 else (t.i * 7) % 90 end,
       case when t.stage not in ('BACKLOG', 'ASSIGNED') then t.created + interval '1 day' end,
       case when t.stage = 'DONE' then t.created + interval '5 days' end,
       t.created, t.created + interval '5 days', t.code || '-' || lpad(t.i::text, 4, '0'), t.i,
       (array['FEATURE', 'BUG_FIX', 'IMPROVEMENT', 'UI_UX', 'TESTING', 'DOCUMENTATION'])[1 + t.i % 6],
       (array['SMALL', 'MEDIUM', 'LARGE', 'COMPLEX'])[1 + t.i % 4], 2 + t.i % 14, t.stage, t.created + interval '2 days', t.created + interval '3 days',
       case when t.stage = 'CANCELLED' then t.created + interval '4 days' end, case when t.stage = 'CANCELLED' then t.lead_id end,
       case when t.stage = 'CANCELLED' then 'Load: no longer needed' end
  from t;

-- 10 history rows a task (500,000)
insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, created_at, stage_from, stage_to)
select t.id, case when s = 1 then t.assigned_by else coalesce(t.assignee_id, t.assigned_by) end, 'Load',
       (array['ASSIGNED', 'STAGE', 'PROGRESS', 'PROGRESS', 'STAGE', 'REVIEW', 'PROGRESS', 'TEST', 'STAGE', 'PROGRESS'])[s],
       case when s = 1 then 'ASSIGNED' when s = 10 and t.status = 'COMPLETED' then 'COMPLETED' else 'IN_PROGRESS' end,
       least(100, s * 10), case when s % 3 = 0 then 'Load note ' || s end, t.created_at + s * interval '10 hours',
       case when s in (2, 5, 9) then 'ASSIGNED' end, case when s in (2, 5, 9) then 'IN_DEVELOPMENT' end
  from public.ai_studio_tasks t cross join generate_series(1, 10) s
 where t.project_id in (select id from public.ai_studio_projects where name like 'Load %')
 order by t.created_at, s;

-- the knowledge base: 2,000 links (a quarter of them on a project) and 5,000 learnings on done tasks
insert into public.ai_studio_kb_links (title, category, project_id, repo_path, description, created_by)
select 'Load guide ' || n || ' ' || (array['database', 'deploy', 'testing', 'security', 'release'])[1 + n % 5],
       (array['GUIDES', 'RUNBOOKS', 'DATABASE', 'TESTING', 'SECURITY'])[1 + n % 5],
       case when n % 4 = 0 then (select id from public.ai_studio_projects where name = 'Load project ' || (1 + n % 20)) end,
       'docs/load/guide-' || n || '.md', 'Load: how the team does ' || (array['database', 'deploy', 'testing', 'security', 'release'])[1 + n % 5] || ' work',
       test.id('ld_mem' || lpad((1 + n % 26)::text, 2, '0'))
  from generate_series(1, 2000) n;
insert into public.ai_studio_learnings (title, project_id, task_id, problem, solution, lessons, created_by, created_at)
select 'Load learning ' || t.task_key, t.project_id, t.id, 'Load: the ' || split_part(t.title, ' ', 5) || ' step failed under load.',
       'Load: a request key and a retry with back-off.', 'Load: measure before and after.', t.assignee_id, t.completed_at
  from public.ai_studio_tasks t
 where t.project_id in (select id from public.ai_studio_projects where name like 'Load %') and t.status = 'COMPLETED' and t.task_number % 8 = 0
 limit 5000;
set session_replication_role = origin;
analyze public.ai_studio_tasks, public.ai_studio_task_updates, public.ai_studio_projects, public.ai_studio_project_members,
        public.ai_studio_kb_links, public.ai_studio_learnings;
drop function test.ldmk(text, text);
select (select count(*) from public.ai_studio_tasks) tasks, (select count(*) from public.ai_studio_task_updates) history,
       (select count(*) from public.ai_studio_kb_links) links, (select count(*) from public.ai_studio_learnings) learnings;
