-- =============================================================================
-- Team Tasks: the Active and Completed lists (migration 20270425000100): work_tasks_completed (who sees which completed task, the search, the
-- filters, the sort and the pages, all in the database), operations_tasks_active, and a reopened task going back to the active work with its
-- completion history kept.
-- Reuses task_hierarchy_test.sql (Support Operations Head wkr_ohp, Support Department Head wkr_dhp, Sales head wkr_dhs, Sales Operations Head
-- wkr_ohs; Support Team Leads tsk_tl1 and tsk_tl2, Sales Team Lead tsk_tls, members tsk_m1 (tsk_tl1's) and tsk_m3 (tsk_tl2's)).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 162. Team Tasks: the Completed list'
reset role;
\i supabase/migrations/20270425000100_team_tasks_completed.sql
\i supabase/migrations/20270425000100_team_tasks_completed.sql
create temp table tc (k text primary key, v uuid);
grant all on tc to authenticated;

\echo '   1. a chain with three levels, and a second task that stays open'
set role authenticated;
select test.login('wkr_ohp');
insert into tc select 'A', assign_task_to_department_head(test.id('wkr_dhp'), test.dept('wkr-a'), 'SUPPORT', 'Completed list: clear the backlog', 'Every open one', 'HIGH', current_date + 3);
insert into tc select 'OPEN', assign_task_to_department_head(test.id('wkr_dhp'), test.dept('wkr-a'), 'SUPPORT', 'Completed list: still open', 'Not done', 'LOW', current_date + 5);
select test.login('wkr_dhp');
insert into tc select 'B', delegate_task_to_team_lead((select v from tc where k = 'A'), test.id('tsk_tl1'), 'Take the WhatsApp ones', current_date + 3);
select test.login('tsk_tl1');
select test.check(delegate_task_to_members((select v from tc where k = 'B'), jsonb_build_array(jsonb_build_object('memberId', test.id('tsk_m1'), 'work', 'Reply to 20 e-mails'))) = 1,
  'the Team Lead gives the member their share');
reset role;
insert into tc select 'C', id from work_tasks where parent_id = (select v from tc where k = 'B') and assignee_id = test.id('tsk_m1');

\echo '   2. open work is not in the Completed list; it stays in the Active one'
set role authenticated;
select test.login('wkr_dhp');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'nothing is completed yet: the list is empty');
select test.login('tsk_m1');
select submit_work_update((select v from tc where k = 'C'), 'IN_PROGRESS', 50, 'Replied to ten of the e-mails', 'Ten e-mails left', null, null, null, null);
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'In progress is not completed');
select test.login('wkr_ohp');
select test.check((select count(*) = 2 from jsonb_array_elements(operations_tasks_active()) n where n ->> 'title' like 'Completed list:%'),
  'the Operations Head''s active list holds both tasks they gave');

\echo '   3. the employee completes: it appears for everyone above, and only for them'
select test.login('tsk_m1');
select submit_work_update((select v from tc where k = 'C'), 'COMPLETED', 100, 'Replied to all twenty e-mails and the refund cases', null, null, null, null, null);
select test.check((work_tasks_completed('{"search":"completed list"}') ->> 'total')::int = 1
                  and (work_tasks_completed('{"search":"completed list"}') #>> '{rows,0,id}')::uuid = (select v from tc where k = 'C'),
  'the employee sees their own completed task (and only that one)');
select test.login('tsk_tl1');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 1, 'the Team Lead who delegated it sees it');
select test.login('wkr_dhp');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 1, 'the Department Head sees it');
select test.login('wkr_ohp');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 1, 'the Operations Head whose chain it is sees it');
select test.check((select r ->> 'assigneeName' is not null and r ->> 'assignedByName' is not null and r ->> 'department' is not null and r ->> 'team' is not null
                     and (r ->> 'progress')::int = 100 and r ->> 'completedAt' is not null and r ->> 'priority' = 'HIGH'
                     and r ->> 'latestRemark' = 'Replied to all twenty e-mails and the refund cases' and (r ->> 'reopenCount')::int = 0
                     and r ->> 'dueDate' is not null and (r ->> 'completedLate')::boolean = false
                     from (select work_tasks_completed('{"search":"Completed list"}') #> '{rows,0}' r) s),
  'a row has the employee, who gave it, the department and team, the final progress, when, the deadline and the last remarks');
select test.login('tsk_tl2');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'another Team Lead does not see it');
select test.login('tsk_m3');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'another team''s member does not see it');
select test.login('wkr_dhs');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'the Sales Department Head does not see it');
select test.login('wkr_ohs');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'the Sales Operations Head does not see a Support chain');
select test.login('tsk_tls');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'a Sales Team Lead does not see it');
select test.login('sa');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 1, 'the Super Admin reads it');

\echo '   4. the Department Head completes their own task: the Operations Head''s active list drops it'
select test.login('wkr_dhp');
select submit_work_update((select v from tc where k = 'A'), 'COMPLETED', 100, 'Every escalation is answered and closed', null, null, null, null, null);
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 2, 'both finished tasks are in the Department Head''s Completed list');
select test.login('wkr_ohp');
select test.check((select count(*) = 1 and bool_and(n ->> 'title' = 'Completed list: still open')
                     from jsonb_array_elements(operations_tasks_active()) n where n ->> 'title' like 'Completed list:%'),
  'the Operations Head''s active list now holds only the open one');
select test.check((select count(*) = 2 from jsonb_array_elements(operations_tasks()) n where n ->> 'title' like 'Completed list:%'),
  'operations_tasks() is unchanged: it still returns both');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 2, 'and the Operations Head''s Completed list has the finished one and its member task');
select test.login('wkr_dhs');
select test.must_fail('select operations_tasks_active()', 'a Department Head cannot open the Operations Head''s list', 'FORBIDDEN');

\echo '   5. an overdue task stays active until it is completed'
reset role;
update work_tasks set due_date = current_date - 2 where id = (select v from tc where k = 'OPEN');
set role authenticated;
select test.login('wkr_ohp');
select test.check((select count(*) = 1 from jsonb_array_elements(operations_tasks_active()) n where n ->> 'title' = 'Completed list: still open' and n ->> 'status' <> 'COMPLETED'),
  'the overdue task is still in the active list');
select test.check((work_tasks_completed('{"search":"still open"}') ->> 'total')::int = 0, 'and not in the Completed list');

\echo '   6. search, filters, sort and pages (all in the database)'
select test.login('wkr_dhp');
select test.check((work_tasks_completed('{"search":"BACKLOG"}') ->> 'total')::int = 2, 'search by title ignores the case (the two finished ones; the one still open is not listed)');
select test.check((work_tasks_completed(jsonb_build_object('search', (select full_name from profiles where id = test.id('tsk_m1')))) ->> 'total')::int >= 1
                  and (work_tasks_completed(jsonb_build_object('search', (select full_name from profiles where id = test.id('tsk_m1')))) #>> '{rows,0,assigneeId}')::uuid = test.id('tsk_m1'),
  'search by the employee''s name');
select test.check((work_tasks_completed('{"search":"zzz no such"}') ->> 'total')::int = 0, 'a search with no match is an empty list, not an error');
select test.check((work_tasks_completed('{"search":"100%_"}') ->> 'total')::int = 0, 'percent and underscore are plain characters in a search');
-- the member's task took the priority of the task above it: give it its own so the filter has two to tell apart
reset role;
update work_tasks set priority = 'LOW' where id = (select v from tc where k = 'C');
set role authenticated;
select test.login('wkr_dhp');
select test.check((work_tasks_completed('{"search":"Completed list","priority":"HIGH"}') ->> 'total')::int = 1
                  and (work_tasks_completed('{"search":"Completed list","priority":"HIGH"}') #>> '{rows,0,id}')::uuid = (select v from tc where k = 'A'), 'filter by priority');
select test.check((work_tasks_completed('{"search":"Completed list","priority":"URGENT"}') ->> 'total')::int = 0, 'a priority with no completed task is empty');
select test.check((work_tasks_completed(jsonb_build_object('search', 'Completed list', 'department', test.dept('wkr-a'))) ->> 'total')::int = 2, 'filter by department');
select test.check((work_tasks_completed(jsonb_build_object('search', 'Completed list', 'department', test.dept('wkr-b'))) ->> 'total')::int = 0, 'another department has none');
select test.check((select jsonb_array_length(x -> 'departments') >= 1 and x -> 'departments' @> jsonb_build_array(jsonb_build_object('id', test.dept('wkr-a'), 'name', (select name from departments where id = test.dept('wkr-a'))))
                     from (select work_tasks_completed('{"search":"zzz no such"}') x) s), 'the department list for the filter is not narrowed by the search');
select test.check((work_tasks_completed(jsonb_build_object('search', 'Completed list', 'from', current_date, 'to', current_date)) ->> 'total')::int = 2, 'filter by completion date: today finds both');
select test.check((work_tasks_completed(jsonb_build_object('search', 'Completed list', 'from', current_date + 1)) ->> 'total')::int = 0, 'from tomorrow finds none');
select test.check((work_tasks_completed(jsonb_build_object('search', 'Completed list', 'to', current_date - 1)) ->> 'total')::int = 0, 'up to yesterday finds none');
-- the completion times are set apart so the order is certain
reset role;
update work_tasks set completed_at = now() - interval '2 days' where id = (select v from tc where k = 'C');
update work_tasks set completed_at = now() - interval '1 day' where id = (select v from tc where k = 'A');
set role authenticated;
select test.login('wkr_dhp');
select test.check((work_tasks_completed('{"search":"Completed list"}') #>> '{rows,0,id}')::uuid = (select v from tc where k = 'A')
                  and (work_tasks_completed('{"search":"Completed list","sort":"LATEST"}') #>> '{rows,1,id}')::uuid = (select v from tc where k = 'C'), 'the latest completed comes first');
select test.check((work_tasks_completed('{"search":"Completed list","sort":"OLDEST"}') #>> '{rows,0,id}')::uuid = (select v from tc where k = 'C'), 'oldest first on request');
select test.check((work_tasks_completed(jsonb_build_object('search', 'Completed list', 'from', current_date - 1, 'to', current_date - 1)) #>> '{rows,0,id}')::uuid = (select v from tc where k = 'A')
                  and (work_tasks_completed(jsonb_build_object('search', 'Completed list', 'from', current_date - 1, 'to', current_date - 1)) ->> 'total')::int = 1, 'a date range finds the task completed on that day');
select test.check((select (x ->> 'total')::int = 2 and (x ->> 'page')::int = 1 and (x ->> 'pageSize')::int = 1 and jsonb_array_length(x -> 'rows') = 1
                     from (select work_tasks_completed('{"search":"Completed list","pageSize":1}') x) s), 'pages: the total is the whole list, a page holds pageSize rows');
select test.check((work_tasks_completed('{"search":"Completed list","pageSize":1,"page":2}') #>> '{rows,0,id}')::uuid = (select v from tc where k = 'C')
                  and (work_tasks_completed('{"search":"Completed list","pageSize":1,"page":2}') #>> '{rows,0,id}') <> (work_tasks_completed('{"search":"Completed list","pageSize":1,"page":1}') #>> '{rows,0,id}'),
  'page 2 is the other task, never the same one twice');
select test.check((select jsonb_array_length(x -> 'rows') = 0 and (x ->> 'total')::int = 2 from (select work_tasks_completed('{"search":"Completed list","pageSize":1,"page":3}') x) s), 'a page past the end is empty');

\echo '   7. bad filters are refused with a clear message'
select test.must_fail($$select work_tasks_completed('{"priority":"SOON"}')$$, 'an unknown priority', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"sort":"RANDOM"}')$$, 'an unknown sort', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"pageSize":0}')$$, 'a page of no tasks', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"pageSize":101}')$$, 'a page of over 100', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"page":0}')$$, 'page 0', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"from":"2027-02-02","to":"2027-01-01"}')$$, 'dates the wrong way round', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"from":"yesterday"}')$$, 'a date that is not a date', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('{"department":"nope"}')$$, 'a department that is not an id', 'VALIDATION_ERROR');
select test.must_fail(format($$select work_tasks_completed(jsonb_build_object('search', %L))$$, repeat('x', 101)), 'a search over 100 characters', 'VALIDATION_ERROR');
select test.must_fail($$select work_tasks_completed('[1,2]')$$, 'filters that are not an object', 'VALIDATION_ERROR');
reset role;
set role anon;
select test.must_fail($$select work_tasks_completed('{}')$$, 'someone not signed in cannot call it', 'permission denied');
reset role;

\echo '   8. a reopened task goes back to the active work; its history stays'
set role authenticated;
select test.login('tsk_tl1');
select test.must_fail(format($$select work_task_reopen('%s', 'I did not give this one')$$, (select v from tc where k = 'A')), 'a Team Lead cannot reopen the task above them', 'NOT_FOUND|FORBIDDEN');
select test.login('tsk_m1');
select test.must_fail(format($$select work_task_reopen('%s', 'I want to redo my own work')$$, (select v from tc where k = 'C')), 'the employee cannot reopen their own task', 'FORBIDDEN');
select test.login('tsk_tl1');
select test.check((work_task_reopen((select v from tc where k = 'C'), 'One of the refund cases is missing', 40) ->> 'status') = 'IN_PROGRESS', 'the Team Lead who gave it reopens it');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'a reopened task leaves the Team Lead''s Completed list');
select test.login('wkr_dhp');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 1
                  and (work_tasks_completed('{"search":"Completed list"}') #>> '{rows,0,id}')::uuid = (select v from tc where k = 'A'), 'and the Department Head''s: only the other finished task is left');
select test.login('tsk_m1');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 0, 'and the employee''s too');
reset role;
select test.check((select status = 'IN_PROGRESS' and progress = 40 and completed_at is null from work_tasks where id = (select v from tc where k = 'C')), 'it is in progress at the new progress, with no completion time');
select test.check((select count(*) = 1 from work_tasks where id = (select v from tc where k = 'C')), 'the same task record: no copy was made');
select test.check((select count(*) = 2 from work_task_updates where task_id = (select v from tc where k = 'C')), 'the employee''s history is untouched');
select test.check((select data ->> 'fromStatus' = 'COMPLETED' and (data ->> 'fromProgress')::int = 100 and data ->> 'fromCompletedAt' is not null
                          and (data ->> 'fromCompletedAt')::timestamptz > now() - interval '3 days' and (data ->> 'fromCompletedAt')::timestamptz < now() - interval '47 hours'
                     from work_task_activity where task_id = (select v from tc where k = 'C') and kind = 'REOPENED'), 'the activity keeps what it was and when it was completed');
set role authenticated;
select test.login('tsk_m1');
select submit_work_update((select v from tc where k = 'C'), 'COMPLETED', 100, 'Added the missing refund case and checked all of them', null, null, null, null, null);
select test.login('wkr_dhp');
select test.check((select (r ->> 'reopenCount')::int = 1 and r ->> 'latestRemark' = 'Added the missing refund case and checked all of them'
                          and (r ->> 'completedAt')::timestamptz > now() - interval '1 hour'
                     from (select work_tasks_completed('{"search":"Completed list","sort":"LATEST"}') #> '{rows,0}' r) s), 'completed again: back in the list once, with the new completion time, the new remarks and the reopening counted');
select test.check((work_tasks_completed('{"search":"Completed list"}') ->> 'total')::int = 2, 'and listed once, never twice');
reset role;
select test.check((select count(*) = 3 from work_task_updates where task_id = (select v from tc where k = 'C')), 'all three of the employee''s updates are kept');

\echo '   9. cleaning up'
delete from work_tasks where id in (select v from tc where k in ('A', 'OPEN'));
select test.check((select count(*) = 0 from work_tasks where title like 'Completed list:%'), 'the test''s tasks are gone');
\echo '=== TEAM TASKS COMPLETED LIST TESTS PASSED ==='
