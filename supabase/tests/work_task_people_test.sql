-- =============================================================================
-- Task screens show real names, not "Unknown" (migration 20270509000200): public.work_task_people().
-- Reuses weekly_report_routing_test.sql (wkr-a: Sales head wkr_dhs, Support head wkr_dhp; wkr-b: one head of both functions wkr_dhb; Operations Heads
-- wkr_ohs (Sales) and wkr_ohp (Support)) and task_hierarchy_test.sql (Team Leads tsk_tl1, tsk_tl2, Team Members tsk_m1, tsk_m3 in wkr-a).
-- The problem it fixes: an Operations Head reads the task they gave a Department Head of ANOTHER department but not that head's profile (and the head
-- not the Operations Head's), so the name lookup found nobody. Row-level security on profiles must stay exactly as it was.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 135. Task screens: the people on the tasks a person may read'
reset role;
\i supabase/migrations/20270509000200_work_task_people.sql
\i supabase/migrations/20270509000200_work_task_people.sql
\i supabase/migrations/20270516000100_work_task_people_without_private_usage.sql
\i supabase/migrations/20270516000100_work_task_people_without_private_usage.sql
select set_config('request.jwt.claims', '', false);
delete from work_tasks where department_id in (select id from departments where slug like 'wkr-%');
create temp table wp (k text primary key, v uuid);
grant all on wp to authenticated;

-- fixtures: the Sales Operations Head gives a task to the head of wkr-b (another department than the head's own); the Support Operations Head to the
-- Support head of wkr-a, who passes it to a Team Lead
set role authenticated;
select test.login('wkr_ohs');
insert into wp select 'B', assign_task_to_department_head(test.id('wkr_dhb'), test.dept('wkr-b'), 'SALES', 'Sales review of Whatsbox', null, 'HIGH', null);
select test.login('wkr_ohp');
insert into wp select 'A', assign_task_to_department_head(test.id('wkr_dhp'), test.dept('wkr-a'), 'SUPPORT', 'Support review', null, 'HIGH', null);
select test.login('wkr_dhp');
insert into wp select 'L', delegate_task_to_team_lead((select v from wp where k = 'A'), test.id('tsk_tl1'), 'Take the WhatsApp escalations', null);
reset role;
-- a person who only wrote an update on the head's task (neither its assignee nor its assigner)
insert into work_task_updates (task_id, author_id, status, progress, note)
  values ((select v from wp where k = 'A'), test.id('tsk_m3'), 'IN_PROGRESS', 10, 'Started');

\echo '   1. the premise: the profile of that head is not readable by the Operations Head (and not widened by this migration)'
set role authenticated;
select test.login('wkr_ohs');
select test.check((select count(*) = 1 from work_tasks where id = (select v from wp where k = 'B')), 'the Sales Operations Head reads the task they gave');
select test.check((select count(*) = 0 from profiles where id = test.id('wkr_dhb')), 'row-level security on profiles is unchanged: the other department''s head is still not listed');
select test.check((select count(*) = 0 from profiles where id = test.id('tsk_tl1')), 'nor a Team Lead of a department they do not work in');

\echo '   2. the Operations Head is given the name, role, department and job title of the head on their task, and nothing else'
select test.check((select count(*) = 1 from work_task_people() x
                    where x.id = test.id('wkr_dhb') and x.full_name = 'WKR dhb' and x.role = 'DEPARTMENT_HEAD' and x.department_id = test.dept('wkr-b')),
  'the head of the other department is named, with role and department');
select test.check(pg_get_function_result('public.work_task_people'::regproc) !~* '(email|phone|address|password|document)'
    and pg_get_function_result('public.work_task_people'::regproc) ~ 'full_name',
  'only the columns the screens use: no e-mail, phone, address or document');
select test.check((select count(*) = 0 from work_task_people() x where x.id in (test.id('wkr_dhp'), test.id('tsk_tl1'), test.id('tsk_m1'))),
  'nobody who is not on a task of theirs: the Support head and the Team Lead of another operation are not listed');
select test.check((select count(*) = 0 from profiles where id = test.id('wkr_dhb')), 'and the profile itself is still hidden (the directory is a separate list)');

\echo '   3. the Department Head is given the Operations Head who gave the task'
select test.login('wkr_dhb');
select test.check((select count(*) = 1 from work_task_people() x where x.id = test.id('wkr_ohs') and x.full_name = 'WKR ohs'), 'the head reads "Assigned by <Operations Head>" with a real name');
select test.check((select count(*) = 1 from work_task_people() x where x.id = test.id('wkr_dhb')), 'and their own name');

\echo '   4. everybody down the chain: assignee, assigner and the author of an update'
select test.login('wkr_ohp');
select test.check((select count(*) = 3 from work_task_people() x where x.id in (test.id('wkr_dhp'), test.id('tsk_tl1'), test.id('tsk_m3'))),
  'Operations Head: the head, the Team Lead the task went to, and the person who wrote an update are all named');
select test.login('wkr_dhp');
select test.check((select count(*) = 4 from work_task_people() x where x.id in (test.id('wkr_ohp'), test.id('wkr_dhp'), test.id('tsk_tl1'), test.id('tsk_m3'))),
  'Department Head: the Operations Head, themselves, the Team Lead and the update author');
select test.login('tsk_tl1');
select test.check((select count(*) >= 2 from work_task_people() x where x.id in (test.id('wkr_dhp'), test.id('tsk_tl1'))), 'Team Lead: the head who gave the task and themselves');

\echo '   5. never more than the tasks the person may read'
select test.login('wkr_dhs');
select test.check((select count(*) = 0 from work_task_people() x where x.id in (test.id('wkr_dhb'), test.id('wkr_ohs'), test.id('wkr_ohp'), test.id('tsk_tl1'))),
  'the Sales head of wkr-a reads none of these tasks and is told nothing about their people');
select test.login('tsk_m1');
select test.check((select count(*) = 0 from work_task_people() x where x.id in (test.id('wkr_dhb'), test.id('wkr_ohs'), test.id('wkr_ohp'), test.id('wkr_dhp'))),
  'a Team Member with no task is told nothing about anybody on other people''s tasks');
select test.login('wkr_dhn');
select test.check((select count(*) = 0 from work_task_people()), 'a head of an unrelated department: nobody');
select test.check((select count(*) = 0 from private.work_task_people(array[(select v from wp where k = 'B'), (select v from wp where k = 'A')])),
  'the helper re-checks every task: asked directly with task ids the person cannot read, it returns nothing');
select test.check((select count(*) = 0 from private.work_task_people(null)) and (select count(*) = 0 from private.work_task_people('{}')), 'null and empty lists are harmless');

\echo '   5b. a person who changed department after getting the task stays named for the head who gave it'
reset role;
update profiles set department_id = test.dept('wkr-b'), team_id = test.team('wkr-b', 'Support') where id = test.id('tsk_tl1');
set role authenticated;
select test.login('wkr_dhp');
select test.check((select count(*) = 0 from profiles where id = test.id('tsk_tl1')), 'premise: the moved Team Lead is no longer in the head''s own department list');
select test.check((select count(*) = 1 from work_tasks where id = (select v from wp where k = 'L')), 'premise: the task they were given is still readable');
select test.check((select count(*) = 1 from work_task_people() x where x.id = test.id('tsk_tl1') and x.department_id = test.dept('wkr-b')), 'the moved person is named, with where they are now');
reset role;
update profiles set department_id = test.dept('wkr-a'), team_id = test.team('wkr-a', 'Support') where id = test.id('tsk_tl1');

\echo '   5c. the live database: the signed-in role has no USAGE on schema private (the 403 "permission denied for schema private")'
reset role;
revoke usage on schema private from authenticated;
set role authenticated;
select test.login('wkr_ohs');
select test.check((select count(*) >= 1 from work_task_people() x where x.id = test.id('wkr_dhb')), 'without USAGE on private: the Operations Head still gets the head''s name');
select test.login('wkr_dhb');
select test.check((select count(*) >= 1 from work_task_people() x where x.id = test.id('wkr_ohs')), 'without USAGE on private: the head still gets the Operations Head''s name');
select test.login('wkr_dhs');
select test.check((select count(*) = 0 from work_task_people() x where x.id = test.id('wkr_dhb')), 'without USAGE on private: an unrelated head still learns nobody new');
select test.check((select count(*) = 0 from work_task_people_for(array[gen_random_uuid(), (select v from wp where k = 'B')]) x where x.id = test.id('wkr_dhb')), 'without USAGE on private: asking for a task they cannot read through the new door gives nothing');
select test.must_fail($$select * from private.work_task_people(array[gen_random_uuid()])$$, 'the private helper itself stays out of reach', 'permission denied');
reset role;
grant usage on schema private to authenticated;

\echo '   6. signed out'
reset role;
set role anon;
select test.must_fail($$select * from public.work_task_people()$$, 'signed out: refused', 'permission denied');
reset role;

delete from work_tasks where id in (select v from wp);
\echo '=== WORK TASK PEOPLE TESTS PASSED ==='
