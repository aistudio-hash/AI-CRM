-- =============================================================================
-- AI Studio developer management, Phase 9a (migration 20270415002600): the Managing Director's command centre (plan §24; D8).
--  - the Managing Director reads the department in numbers and the attention lists; tickets as counts only (D8);
--  - every attention count is the size of its list, page by page;
--  - each list holds what its rule says and nothing else (overdue High / Urgent, blocked > 2 working days, reviews and completions
--    waiting > 1 working day, Testing > 1 working day, Production releases waiting for approval, returned reports, over capacity);
--  - cancelled tasks are in none of them;
--  - Team Leads, Team Members and other departments are refused.
-- Own people, projects and records; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 9a: command centre'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415002600_ai_studio_command_centre.sql
\i supabase/migrations/20270415002600_ai_studio_command_centre.sql

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'cc.%@example.com');
delete from ai_studio_tasks where title like 'CC %';
delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'CC %');
delete from ai_studio_projects where name like 'CC %';
delete from auth.users where email like 'cc.%@example.com';
delete from test.users where name like 'cc\_%';
update ai_studio_workload_settings set hours_per_day = 7 where id;

create or replace function test.ccmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'cc.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'CC ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.ccmk('cc_lead', 'TEAM_HEAD'), test.ccmk('cc_mem', 'TEAM_MEMBER'), test.ccmk('cc_busy', 'TEAM_MEMBER');
update profiles set manager_id = test.id('cc_lead') where id in (test.id('cc_mem'), test.id('cc_busy'));
insert into ai_studio_projects (name, code) values ('CC Project', 'CCP');
create or replace function test.ccproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'CC Project' $$;
create or replace function test.cctask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.ccnew(p_title text, p_stage text, p_priority text, p_due date, p_who text default 'cc_mem', p_est numeric default null)
returns uuid language plpgsql security definer as $$
declare v uuid;
begin
  insert into public.ai_studio_tasks (project_id, title, assignee_id, task_type, dev_stage, priority, due_date, estimate_hours)
  values (test.ccproj(), p_title, test.id(p_who), 'FEATURE', 'ASSIGNED', p_priority, p_due, p_est)
  returning id into v;
  -- the stage set by an update, so the task's status follows it as it does in use (Done: Completed)
  if p_stage <> 'CANCELLED' then
    update public.ai_studio_tasks set dev_stage = p_stage where id = v;
  else
    update public.ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where id = v;
  end if;
  return v;
end $$;
create or replace function test.cccut(p_days integer) returns timestamptz language sql security definer as $$ select private.ai_studio_working_cutoff(p_days) $$;
-- a whole list, read page by page (2 at a time), as the caller
create or replace function test.ccall(p_kind text) returns jsonb language plpgsql as $$
declare v_out jsonb := '[]'::jsonb; v_off integer := 0; p jsonb;
begin
  loop
    p := ai_studio_attention(p_kind, v_off, 2);
    v_out := v_out || (p -> 'items');
    exit when p -> 'nextOffset' = 'null'::jsonb or p ->> 'nextOffset' is null;
    v_off := (p ->> 'nextOffset')::integer;
  end loop;
  return v_out;
end $$;
create or replace function test.cccount(c jsonb, p_kind text) returns integer language sql as $$
  select (x ->> 'count')::integer from jsonb_array_elements(c -> 'attention') x where x ->> 'kind' = p_kind $$;
create or replace function test.cctitles(p_kind text) returns text language sql as $$
  select coalesce(string_agg(coalesce(x ->> 'title', x ->> 'version', x ->> 'author', x ->> 'name'), ',' order by ord), '')
    from jsonb_array_elements(test.ccall(p_kind)) with ordinality as a (x, ord)
   where coalesce(x ->> 'title', x ->> 'version', x ->> 'author', x ->> 'name') like 'CC %' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- overdue High / Urgent: two in, a Medium one, a future one, a completed one and a cancelled one out
select test.ccnew('CC overdue urgent', 'IN_DEVELOPMENT', 'URGENT', private.ai_studio_today() - 2),
       test.ccnew('CC overdue high old', 'IN_DEVELOPMENT', 'HIGH', private.ai_studio_today() - 5),
       test.ccnew('CC overdue medium', 'IN_DEVELOPMENT', 'MEDIUM', private.ai_studio_today() - 5),
       test.ccnew('CC high future', 'IN_DEVELOPMENT', 'HIGH', private.ai_studio_today() + 5),
       test.ccnew('CC high done', 'DONE', 'HIGH', private.ai_studio_today() - 5),
       test.ccnew('CC high cancelled', 'CANCELLED', 'HIGH', private.ai_studio_today() - 5);
-- blocked: one blocker older than 2 working days, one newer, one old but resolved, one old on a cancelled task
select test.ccnew('CC blocked long', 'IN_DEVELOPMENT', 'LOW', null), test.ccnew('CC blocked new', 'IN_DEVELOPMENT', 'LOW', null),
       test.ccnew('CC blocked resolved', 'IN_DEVELOPMENT', 'LOW', null), test.ccnew('CC blocked cancelled', 'CANCELLED', 'LOW', null);
insert into ai_studio_task_blockers (task_id, category, description, raised_at, resolved_at)
values (test.cctask('CC blocked long'), 'ACCESS', 'No access to the server', test.cccut(2) - interval '1 hour', null),
       (test.cctask('CC blocked long'), 'DEPENDENCY', 'Waiting for another task', now(), null),
       (test.cctask('CC blocked new'), 'ACCESS', 'No access to the server', test.cccut(2) + interval '1 hour', null),
       (test.cctask('CC blocked resolved'), 'ACCESS', 'No access to the server', now() - interval '20 days', now()),
       (test.cctask('CC blocked cancelled'), 'ACCESS', 'No access to the server', now() - interval '20 days', null);
-- reviews: a code review and a completion request waiting more than a working day; a new code review; a decided one
select test.ccnew('CC review old', 'CODE_REVIEW', 'LOW', null), test.ccnew('CC review new', 'CODE_REVIEW', 'LOW', null),
       test.ccnew('CC review decided', 'IN_DEVELOPMENT', 'LOW', null), test.ccnew('CC completion old', 'IN_DEVELOPMENT', 'LOW', null);
insert into ai_studio_task_reviews (task_id, kind, round, submitted_at, decision)
values (test.cctask('CC review old'), 'CODE', 1, test.cccut(1) - interval '1 hour', 'PENDING'),
       (test.cctask('CC review new'), 'CODE', 1, test.cccut(1) + interval '1 hour', 'PENDING'),
       (test.cctask('CC review decided'), 'CODE', 1, now() - interval '20 days', 'APPROVED'),
       (test.cctask('CC completion old'), 'COMPLETION', 1, now() - interval '20 days', 'PENDING');
-- Testing: one for more than a working day, one just moved
select test.ccnew('CC testing old', 'TESTING', 'LOW', null), test.ccnew('CC testing new', 'TESTING', 'LOW', null);
update ai_studio_tasks set stage_changed_at = test.cccut(1) - interval '1 hour' where id = test.cctask('CC testing old');
update ai_studio_tasks set stage_changed_at = now() where id = test.cctask('CC testing new');
-- releases: a Production one Planned (in), a Staging one Planned and an approved Production one (out)
insert into ai_studio_releases (project_id, version, environment, status)
values (test.ccproj(), 'CC 1.0', 'PRODUCTION', 'PLANNED'), (test.ccproj(), 'CC 0.9', 'STAGING', 'PLANNED'), (test.ccproj(), 'CC 0.8', 'PRODUCTION', 'APPROVED');
-- daily reports: one returned (in), one approved (out)
insert into ai_studio_daily_reports (author_id, author_name, author_role, report_date, status)
values (test.id('cc_mem'), 'CC Mem', 'MEMBER', private.ai_studio_today() - 3, 'RETURNED_BY_TL'),
       (test.id('cc_mem'), 'CC Mem', 'MEMBER', private.ai_studio_today() - 4, 'APPROVED');
-- over capacity: far more estimated hours due in the next two weeks than anyone has
select test.ccnew('CC heavy', 'IN_DEVELOPMENT', 'LOW', private.ai_studio_today() + 3, 'cc_busy', 900);

set role authenticated;
\echo '   the Managing Director reads the command centre'
select test.login('sa');
select test.check(jsonb_typeof(ai_studio_command_centre() -> 'tasks' -> 'byStage') = 'object'
                  and (ai_studio_command_centre() -> 'tasks' ->> 'open')::int >= 14
                  and (ai_studio_command_centre() -> 'projects' ->> 'active')::int >= 1, 'projects and open tasks by stage');
select test.check((select array_agg(k order by k) from jsonb_object_keys(ai_studio_command_centre() -> 'tickets') k)
                  = array['escalated', 'open', 'pastReplyTarget', 'untriaged', 'urgent']
                  and (select bool_and(jsonb_typeof(v) = 'number') from jsonb_each(ai_studio_command_centre() -> 'tickets') e(k, v)),
                  'tickets as five numbers, no title or reference (D8)');
select test.check(jsonb_array_length(ai_studio_command_centre() -> 'week' -> 'trend') = 6
                  and (ai_studio_command_centre() -> 'week' -> 'trend' -> 5 ->> 'weekStart')::date = (ai_studio_command_centre() ->> 'weekStart')::date,
                  'six weeks of completed tasks, this week last');
select test.check((select array_agg(x ->> 'kind' order by ord) from jsonb_array_elements(ai_studio_command_centre() -> 'attention') with ordinality a (x, ord))
                  = array['OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY'],
                  'the seven attention lists, in their order');

\echo '   every count is the size of its list'
select test.check((select bool_and(test.cccount(ai_studio_command_centre(), k) = jsonb_array_length(test.ccall(k))
                                   and test.cccount(ai_studio_command_centre(), k) = (ai_studio_attention(k) ->> 'total')::int)
                     from unnest(array['OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY']) k),
                  'count = list total = the items read page by page, for every list');
select test.check((ai_studio_attention('OVERDUE_HIGH', 0, 1) ->> 'nextOffset')::int = 1 and ai_studio_attention('OVERDUE_HIGH', 0, 50) -> 'nextOffset' = 'null'::jsonb
                    or (ai_studio_attention('OVERDUE_HIGH', 0, 50) ->> 'total')::int > 50, 'pages: the next position, none after the last');

\echo '   each list holds what its rule says'
select test.check(test.cctitles('OVERDUE_HIGH') = 'CC overdue high old,CC overdue urgent', 'overdue High / Urgent: the oldest first; not Medium, future, done or cancelled');
select test.check((select (x ->> 'overdueDays')::int = 5 and x ->> 'assignee' = 'CC Mem' and x ->> 'project' = 'CC Project' and x ->> 'entity' = 'task'
                     from jsonb_array_elements(test.ccall('OVERDUE_HIGH')) x where x ->> 'title' = 'CC overdue high old'),
                  'an overdue task says by how much, whose and which project');
select test.check(test.cctitles('BLOCKED') = 'CC blocked long', 'blocked more than 2 working days (not newer, resolved or on a cancelled task)');
select test.check((select x ->> 'category' = 'ACCESS' and (x ->> 'blockers')::int = 1 from jsonb_array_elements(test.ccall('BLOCKED')) x where x ->> 'title' = 'CC blocked long'),
                  'the oldest blocker''s category; only the old blockers counted');
select test.check(test.cctitles('REVIEW_WAITING') = 'CC completion old,CC review old', 'a code review and a completion approval waiting more than 1 working day');
select test.check(test.cctitles('QA_WAITING') = 'CC testing old', 'in Testing for more than 1 working day');
select test.check(test.cctitles('RELEASE_APPROVAL') = 'CC 1.0', 'Production releases waiting for approval (not Staging, not approved)');
select test.check((select x ->> 'projectId' = test.ccproj()::text and x ->> 'entity' = 'release' from jsonb_array_elements(test.ccall('RELEASE_APPROVAL')) x where x ->> 'version' = 'CC 1.0'),
                  'a release opens its project');
select test.check(test.cctitles('REPORT_RETURNED') = 'CC Mem', 'returned daily reports (not approved ones)');
select test.check(test.cctitles('OVER_CAPACITY') = 'CC Busy', 'a person over capacity (not one without dated work)');
select test.check((select (x ->> 'effortHours')::numeric = 900 and (x ->> 'capacityHours')::numeric < 900 from jsonb_array_elements(test.ccall('OVER_CAPACITY')) x where x ->> 'name' = 'CC Busy'),
                  'with the work and the hours');

\echo '   a resolved blocker and a decided review leave their lists'
reset role;
update ai_studio_task_blockers set resolved_at = now() where task_id = test.cctask('CC blocked long');
update ai_studio_task_reviews set decision = 'APPROVED', decided_at = now() where task_id = test.cctask('CC review old');
set role authenticated;
select test.login('sa');
select test.check(test.cctitles('BLOCKED') = '' and test.cctitles('REVIEW_WAITING') = 'CC completion old', 'gone from the lists');
select test.check(test.cccount(ai_studio_command_centre(), 'BLOCKED') = jsonb_array_length(test.ccall('BLOCKED')), 'and from the counts');

\echo '   wrong asks'
select test.must_fail($$select ai_studio_attention('TICKETS')$$, 'no ticket list (D8)', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_attention('BLOCKED', -1)$$, 'a position below 0', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_attention('BLOCKED', 0, 51)$$, 'more than 50 at a time', 'VALIDATION_ERROR');

\echo '   refused to everyone else'
select test.login('cc_lead');
select test.must_fail('select ai_studio_command_centre()', 'a Team Lead', 'FORBIDDEN');
select test.must_fail($$select ai_studio_attention('BLOCKED')$$, 'a Team Lead''s list', 'FORBIDDEN');
select test.login('cc_mem');
select test.must_fail('select ai_studio_command_centre()', 'a Team Member', 'FORBIDDEN');
select test.must_fail($$select ai_studio_attention('OVERDUE_HIGH')$$, 'a Team Member''s list', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail('select ai_studio_command_centre()', 'another department', 'FORBIDDEN');
select test.must_fail($$select ai_studio_attention('OVERDUE_HIGH')$$, 'another department''s list', 'FORBIDDEN');

reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'cc.%@example.com');
delete from ai_studio_tasks where title like 'CC %';
delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'CC %');
delete from ai_studio_projects where name like 'CC %';
delete from auth.users where email like 'cc.%@example.com';
delete from test.users where name like 'cc\_%';
select set_config('ai_studio.task_cancel', '', false);
drop function test.ccmk(text, text);
drop function test.ccproj();
drop function test.cctask(text);
drop function test.ccnew(text, text, text, date, text, numeric);
drop function test.cccut(integer);
drop function test.ccall(text);
drop function test.cccount(jsonb, text);
drop function test.cctitles(text);
