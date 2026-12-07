-- =============================================================================
-- AI Studio developer management, Phase 4c (migration 20270414001100): workload and capacity.
--  - who sees whom: a member themselves, a Team Lead their team, the Managing Director everyone of AI Studio;
--  - the counts of open work (by stage, overdue, blocked, on hold), never completed or cancelled tasks;
--  - remaining effort = estimate × (1 − progress) of the tasks due in the window; tasks without an estimate counted, never guessed;
--  - capacity = working days from today to the end of the window, minus approved leave (a half day counts half), × the hours of a day;
--  - the load judged only with 70% of the tasks estimated (over / may be over / fine / not enough estimates);
--  - the deadlines listed are tasks the reader may open; the hours of a day are the Managing Director's, audited; refusals.
-- Own people and projects; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 4c: workload and capacity'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001100_ai_studio_workload.sql
\i supabase/migrations/20270414001100_ai_studio_workload.sql

delete from ai_studio_tasks where title like 'WL %';
delete from leave_requests where employee_id in (select id from test.users where name like 'wl\_%');
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'WL %');
delete from ai_studio_projects where name like 'WL %';
delete from auth.users where email like 'wl.%@example.com';
delete from test.users where name like 'wl\_%';
update ai_studio_workload_settings set hours_per_day = 7 where id;

create or replace function test.wlmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'wl.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'WL ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.wlmk('wl_lead', 'TEAM_HEAD'), test.wlmk('wl_lead2', 'TEAM_HEAD'), test.wlmk('wl_mem', 'TEAM_MEMBER'), test.wlmk('wl_mem2', 'TEAM_MEMBER'),
       test.wlmk('wl_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('wl_lead') where id = test.id('wl_mem');
update profiles set manager_id = test.id('wl_lead2') where id = test.id('wl_mem2');
insert into ai_studio_projects (name, code) values ('WL Project', 'WLP');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'WL Project' and u.name in ('wl_lead', 'wl_lead2', 'wl_mem', 'wl_mem2');
create or replace function test.wlproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'WL Project' $$;
create or replace function test.wltask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.wlnew(p_title text, p_who text, p_due date, p_est numeric default null) returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.wlproj(), 'assigneeId', test.id(p_who), 'title', p_title, 'taskType', 'FEATURE',
                                                   'dueDate', p_due, 'estimateHours', p_est)) ->> 'id')::uuid $$;
create or replace function test.wlcap(p jsonb default '{}'::jsonb) returns jsonb language sql as $$ select ai_studio_capacity(p) $$;
create or replace function test.wlperson(c jsonb, p_who text) returns jsonb language sql as $$
  select x from jsonb_array_elements(c -> 'people') x where (x ->> 'id')::uuid = test.id(p_who) $$;
create or replace function test.wlnames(c jsonb) returns text language sql as $$
  select coalesce(string_agg(x ->> 'name', ',' order by x ->> 'name'), '') from jsonb_array_elements(c -> 'people') x where x ->> 'name' like 'WL %' $$;
-- the working days from today to today + n, as the function counts them
create or replace function test.wldays(n integer) returns integer language sql security definer as $$
  select count(*)::integer from generate_series(private.ai_studio_today(), private.ai_studio_today() + n, interval '1 day') g where private.office_working_day(g::date) $$;
create or replace function test.wlnextwork() returns date language sql security definer as $$
  select min(g::date) from generate_series(private.ai_studio_today() + 1, private.ai_studio_today() + 10, interval '1 day') g where private.office_working_day(g::date) $$;
-- every task listed is one the caller may open (read as the caller: auth.uid() is theirs)
create or replace function test.wlallvisible(j jsonb) returns boolean language sql security definer as $$
  select coalesce(bool_and(private.ai_studio_can_see_task(t)), true) from jsonb_array_elements(j) x join public.ai_studio_tasks t on t.id = (x ->> 'id')::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
select test.login('wl_lead');
select test.wlnew('WL T1', 'wl_mem', current_date + 3, 10), test.wlnew('WL T2', 'wl_mem', current_date + 5, 4), test.wlnew('WL T3', 'wl_mem', current_date + 6),
       test.wlnew('WL Later', 'wl_mem', current_date + 40, 20), test.wlnew('WL Undated', 'wl_mem', null, 2), test.wlnew('WL Done', 'wl_mem', current_date + 2, 8),
       test.wlnew('WL Cancelled', 'wl_mem', current_date + 2, 8), test.wlnew('WL Late', 'wl_mem', current_date + 1),
       test.wlnew('WL Other lead''s', 'wl_mem', current_date + 1, 3);
select test.login('wl_lead2');
select test.wlnew('WL Mem2', 'wl_mem2', current_date + 1, 3);
reset role;
update ai_studio_tasks set due_date = current_date - 2 where id = test.wltask('WL Late');  -- a deadline missed (a new one cannot be in the past)
update ai_studio_tasks set assigned_by = test.id('wl_lead2') where id = test.wltask('WL Other lead''s');  -- given by another Team Lead
update ai_studio_tasks set progress = 50, dev_stage = 'IN_DEVELOPMENT' where id = test.wltask('WL T1');
update ai_studio_tasks set dev_stage = 'DONE' where id = test.wltask('WL Done');
update ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where id = test.wltask('WL Cancelled');
insert into ai_studio_task_blockers (task_id, category, description, raised_by) values (test.wltask('WL T2'), 'ACCESS', 'No access to the server', test.id('wl_mem'));

\echo '   who sees whom'
set role authenticated;
select test.login('wl_mem');
select test.check(test.wlnames(test.wlcap()) = 'WL Mem' and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'self')::boolean, 'a Team Member sees themselves');
select test.login('wl_lead');
select test.check(test.wlnames(test.wlcap()) = 'WL Lead,WL Mem', 'a Team Lead sees themselves and their team''s members');
select test.check(test.wlperson(test.wlcap(), 'wl_mem') ->> 'team' = 'WL Lead''s team', 'with the member''s team');
select test.check(not (test.wlcap() ->> 'canEditSettings')::boolean, 'a Team Lead does not change the hours of a day');
select test.login('wl_lead2');
select test.check(test.wlnames(test.wlcap()) = 'WL Lead2,WL Mem2', 'another Team Lead sees their own team only');
select test.login('sa');
select test.check(test.wlnames(test.wlcap()) = 'WL Lead,WL Lead2,WL Mem,WL Mem2' and (test.wlcap() ->> 'canEditSettings')::boolean,
  'the Managing Director sees every Team Lead and Team Member of AI Studio');
select test.login('wl_sales');
select test.must_fail($$select test.wlcap()$$, 'another department reads no workload', 'FORBIDDEN');

\echo '   open work'
select test.login('wl_lead');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'open')::int = 7, 'open work: completed and cancelled tasks are left out (also tasks another Team Lead gave)');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'overdue')::int = 1 and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'blocked')::int = 1
              and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'undated')::int = 1, 'overdue, blocked and without a due date are counted');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') -> 'stages' ->> 'ASSIGNED')::int = 6 and (test.wlperson(test.wlcap(), 'wl_mem') -> 'stages' ->> 'IN_DEVELOPMENT')::int = 1,
  'by stage');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'remainingHours')::numeric = 5 + 4 + 20 + 2 + 3, 'the remaining estimate of all open work: estimate × (1 − progress)');
select test.check(test.wlallvisible(test.wlperson(test.wlcap(), 'wl_mem') -> 'nextDeadlines')
              and jsonb_array_length(test.wlperson(test.wlcap(), 'wl_mem') -> 'nextDeadlines') between 1 and 3, 'at most three deadlines, only tasks the reader may open');
select test.check(test.wlperson(test.wlcap(), 'wl_mem') -> 'nextDeadlines' -> 0 ->> 'title' = 'WL Late'
              and (test.wlperson(test.wlcap(), 'wl_mem') -> 'nextDeadlines' -> 0 ->> 'overdue')::boolean, 'the most urgent first');

\echo '   effort and capacity'
-- due by the end of the window (14 days): Late, Other lead's, T1, T2, T3: 3 of 5 estimated (60%)
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'dueInWindow')::int = 5 and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'unestimated')::int = 2
              and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'effortHours')::numeric = 12, 'the effort due in the window, the tasks without an estimate counted');
select test.check(test.wlperson(test.wlcap(), 'wl_mem') ->> 'load' = 'UNKNOWN' and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'estimatedShare')::int = 60,
  'with 60% estimated the load is not judged');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'workingDays')::int = test.wldays(13)
              and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'capacityHours')::numeric = test.wldays(13) * 7, 'capacity: the working days from today × 7 hours');
select test.check((test.wlperson(test.wlcap(jsonb_build_object('from', current_date - 20, 'to', current_date - 10)), 'wl_mem') ->> 'capacityHours')::numeric = 0,
  'a window in the past has no capacity left');
reset role;
update ai_studio_tasks set estimate_hours = 2 where id = test.wltask('WL T3');
insert into leave_requests (employee_id, leave_type, start_date, end_date, reason, status)
values (test.id('wl_mem'), 'FULL_DAY', test.wlnextwork(), test.wlnextwork(), 'WL family event', 'APPROVED');
insert into leave_requests (employee_id, leave_type, start_date, end_date, reason, status)
values (test.id('wl_mem'), 'FULL_DAY', test.wlnextwork() + 1, test.wlnextwork() + 1, 'WL not decided yet', 'PENDING_HR');
set role authenticated;
select test.login('wl_lead');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'leaveDays')::numeric = 1
              and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'capacityHours')::numeric = (test.wldays(13) - 1) * 7, 'approved leave comes off the capacity; a request not yet approved does not');
select test.check(test.wlperson(test.wlcap(), 'wl_mem') ->> 'load' = 'OK' and (test.wlperson(test.wlcap(), 'wl_mem') ->> 'effortHours')::numeric = 14,
  'with 80% estimated: 14 hours fit');
reset role;
update leave_requests set leave_type = 'HALF_DAY', half_day_shift = 'MORNING' where reason = 'WL family event';
update ai_studio_tasks set estimate_hours = 500 where id = test.wltask('WL T2');
set role authenticated;
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'leaveDays')::numeric = 0.5, 'a half day of leave counts half');
select test.check(test.wlperson(test.wlcap(), 'wl_mem') ->> 'load' = 'OVER', 'more estimated work than capacity is "over"');
-- 4 of the 5 due estimated, together 0.9 of the capacity; the fifth (WL Late) at their average would take it past the capacity
reset role;
create or replace function test.wlcapacity() returns numeric language sql as $$ select (test.wlperson(test.wlcap(), 'wl_mem') ->> 'capacityHours')::numeric $$;
grant execute on function test.wlcapacity() to authenticated;
set role authenticated;
select test.login('wl_lead');
select test.wlcapacity() as wlc \gset
reset role;
update ai_studio_tasks set estimate_hours = round(:wlc * 0.225, 1), progress = 0
 where id in (test.wltask('WL T1'), test.wltask('WL T2'), test.wltask('WL T3'), test.wltask('WL Other lead''s'));
set role authenticated;
select test.login('wl_lead');
select test.check(test.wlperson(test.wlcap(), 'wl_mem') ->> 'load' = 'MAYBE_OVER', 'the unestimated task at the average estimate would pass the capacity: "may be over"');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'effortHighHours')::numeric > (test.wlperson(test.wlcap(), 'wl_mem') ->> 'effortHours')::numeric,
  'the effort is shown as a range');
select test.check(test.wlperson(test.wlcap(), 'wl_lead') ->> 'load' = 'NONE', 'nothing due: nothing to judge');

\echo '   the window'
select test.check((test.wlcap(jsonb_build_object('from', current_date, 'to', current_date + 62)) ->> 'to')::date = current_date + 62, 'a window of 9 weeks');
select test.must_fail(format($$select test.wlcap(jsonb_build_object('from', %L, 'to', %L))$$, current_date, current_date + 63), 'not longer', 'at most 9 weeks');
select test.must_fail(format($$select test.wlcap(jsonb_build_object('from', %L, 'to', %L))$$, current_date, current_date - 1), 'it ends on or after its start', 'VALIDATION_ERROR');
select test.must_fail($$select test.wlcap('{"from": "soon"}')$$, 'a date is a date', 'VALIDATION_ERROR');
select test.must_fail($$select test.wlcap('[]')$$, 'the window is an object', 'VALIDATION_ERROR');

\echo '   the hours of a working day'
select test.must_fail($$select ai_studio_workload_settings_save(8)$$, 'a Team Lead does not change them', 'FORBIDDEN');
select test.login('sa');
select test.must_fail($$select ai_studio_workload_settings_save(0.5)$$, 'at least one hour', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_workload_settings_save(12.5)$$, 'at most twelve', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_workload_settings_save(7.25)$$, 'in half hours', 'VALIDATION_ERROR');
reset role;
select count(*) as wlaudit from audit_logs where action = 'AI_STUDIO_WORKLOAD_SETTINGS_CHANGED' \gset
set role authenticated;
select test.login('sa');
select test.check((ai_studio_workload_settings_save(7.5) ->> 'hoursPerDay')::numeric = 7.5, 'the Managing Director sets the hours of a working day');
select test.check((test.wlcap() ->> 'hoursPerDay')::numeric = 7.5, 'and they are read back');
select test.check((test.wlperson(test.wlcap(), 'wl_mem') ->> 'capacityHours')::numeric = round((test.wldays(13) - 0.5) * 7.5, 1), 'the capacity follows (to a tenth of an hour)');
select ai_studio_workload_settings_save(7.5);
reset role;
select test.check((select count(*) from audit_logs where action = 'AI_STUDIO_WORKLOAD_SETTINGS_CHANGED') = :wlaudit + 1
              and (select metadata from audit_logs where action = 'AI_STUDIO_WORKLOAD_SETTINGS_CHANGED' order by created_at desc limit 1)
                  = '{"before": {"hoursPerDay": 7.0}, "after": {"hoursPerDay": 7.5}}'::jsonb,
  'the change is audited with before and after; saving the same value again is not');

\echo '   access'
select test.check(not has_function_privilege('anon', 'public.ai_studio_capacity(jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_workload_settings_save(numeric)', 'execute'), 'nothing is callable without signing in');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_workload_settings', 'select')
              and (select relrowsecurity from pg_class where oid = 'public.ai_studio_workload_settings'::regclass), 'the setting is read only through the functions; RLS is on');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
update ai_studio_workload_settings set hours_per_day = 7 where id;
delete from ai_studio_tasks where title like 'WL %';
delete from leave_requests where employee_id in (select id from test.users where name like 'wl\_%');
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'WL %');
delete from ai_studio_projects where name like 'WL %';
delete from auth.users where email like 'wl.%@example.com';
delete from test.users where name like 'wl\_%';
\echo '=== AI STUDIO PHASE 4C WORKLOAD TESTS PASSED ==='
