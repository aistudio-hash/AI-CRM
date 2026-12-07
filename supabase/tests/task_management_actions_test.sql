-- =============================================================================
-- Team Tasks: what the person who delegated a task can do with it (migration 20270416000100): comments, feedback, change requests, reopen, a new
-- due date, the activity history and the daily-report approval status. Only the person who gave the task (or one above them) may act; the
-- employee, a peer, another department and the Super Admin may not.
-- Reuses task_hierarchy_test.sql (wkr-a: Support Operations Head wkr_ohp, Support Department Head wkr_dhp, Sales head wkr_dhs, Sales Operations
-- Head wkr_ohs; Support Team Leads tsk_tl1 and tsk_tl2, Sales Team Lead tsk_tls, members tsk_m1 (tsk_tl1's) and tsk_m3 (tsk_tl2's)).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 161. Team Tasks: comment, feedback, request changes, reopen, new due date'
reset role;
\i supabase/migrations/20270416000100_team_task_management.sql
\i supabase/migrations/20270416000100_team_task_management.sql
create temp table tm (k text primary key, v uuid);
grant all on tm to authenticated;

\echo '   1. a chain: Operations Head -> Department Head -> Team Lead -> Team Member, and the member works on it'
set role authenticated;
select test.login('wkr_ohp');
insert into tm select 'A', assign_task_to_department_head(test.id('wkr_dhp'), test.dept('wkr-a'), 'SUPPORT', 'Clear the escalation backlog', 'Every open one', 'HIGH', current_date + 3);
select test.login('wkr_dhp');
insert into tm select 'B', delegate_task_to_team_lead((select v from tm where k = 'A'), test.id('tsk_tl1'), 'Take the WhatsApp ones', current_date + 3);
select test.login('tsk_tl1');
select test.check(delegate_task_to_members((select v from tm where k = 'B'), jsonb_build_array(jsonb_build_object('memberId', test.id('tsk_m1'), 'work', 'Reply to 20 e-mails'))) = 1,
  'the Team Lead gives the member their share');
reset role;
insert into tm select 'C', id from work_tasks where parent_id = (select v from tm where k = 'B') and assignee_id = test.id('tsk_m1');

\echo '   2. who may direct the member''s task (read it through work_task_management)'
set role authenticated;
select test.login('tsk_m1');
select test.check((select (x ->> 'canDirect')::boolean = false and (x ->> 'canComment')::boolean = false and (x ->> 'canReopen')::boolean = false
                     and jsonb_array_length(x -> 'activity') = 0 and jsonb_typeof(x -> 'reports') = 'array'
                     from (select work_task_management((select v from tm where k = 'C')) x) s),
  'the employee reads the activity but may not direct their own task');
select test.login('tsk_tl1');
select test.check((select (x ->> 'canDirect')::boolean and (x ->> 'canComment')::boolean and (x ->> 'canRequestChanges')::boolean and (x ->> 'canChangeDueDate')::boolean
                     and not (x ->> 'canReopen')::boolean from (select work_task_management((select v from tm where k = 'C')) x) s),
  'the Team Lead who gave it may comment, ask for changes and move the date, not reopen (it is not finished)');
select test.login('wkr_dhp');
select test.check((select (x ->> 'canDirect')::boolean from (select work_task_management((select v from tm where k = 'C')) x) s), 'the Department Head above the Team Lead may direct it');
select test.login('wkr_ohp');
select test.check((select (x ->> 'canDirect')::boolean from (select work_task_management((select v from tm where k = 'C')) x) s), 'the Operations Head who delegated the chain may direct it');
select test.check((select (x ->> 'canDirect')::boolean from (select work_task_management((select v from tm where k = 'A')) x) s), 'and the task they gave to the Department Head');
select test.login('wkr_dhs');
select test.must_fail(format($$select work_task_management('%s')$$, (select v from tm where k = 'C')), 'the Sales head of the same department does not read it', 'NOT_FOUND');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', 'Not my task at all')$$, (select v from tm where k = 'C')), 'and cannot comment on it', 'NOT_FOUND|FORBIDDEN');
select test.login('wkr_ohs');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', 'Not my function at all')$$, (select v from tm where k = 'C')), 'the Sales Operations Head cannot comment on a Support chain', 'NOT_FOUND|FORBIDDEN');
select test.login('tsk_tl2');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', 'Not my member at all')$$, (select v from tm where k = 'C')), 'another Team Lead cannot comment on their colleague''s member', 'NOT_FOUND|FORBIDDEN');
select test.must_fail(format($$select work_task_set_due_date('%s', current_date + 20)$$, (select v from tm where k = 'C')), 'nor move its date', 'NOT_FOUND|FORBIDDEN');
select test.login('tsk_tls');
select test.must_fail(format($$select work_task_management('%s')$$, (select v from tm where k = 'C')), 'a Sales Team Lead does not read it', 'NOT_FOUND');
select test.login('sa');
select test.check((select not (x ->> 'canDirect')::boolean from (select work_task_management((select v from tm where k = 'C')) x) s), 'the Super Admin reads it but may not direct it');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', 'Super admin is read only')$$, (select v from tm where k = 'C')), 'and cannot comment', 'FORBIDDEN');
select test.login('tsk_m1');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', 'I comment on my own task')$$, (select v from tm where k = 'C')), 'the employee cannot comment as a manager', 'FORBIDDEN');
select test.must_fail(format($$select work_task_set_due_date('%s', current_date + 30)$$, (select v from tm where k = 'C')), 'nor move their own due date', 'FORBIDDEN');

\echo '   3. comment, feedback and request changes (validated, kept, the employee is told, no duplicates)'
select test.login('tsk_tl1');
select test.must_fail(format($$select work_task_add_note('%s', 'SHOUT', 'Some text here')$$, (select v from tm where k = 'C')), 'an unknown kind is refused', 'VALIDATION_ERROR');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', '  ab ')$$, (select v from tm where k = 'C')), 'a note of under 3 characters is refused', 'at least 3');
select test.must_fail(format($$select work_task_add_note('%s', 'COMMENT', repeat('x', 2001))$$, (select v from tm where k = 'C')), 'a note over 2000 characters is refused', 'under 2000');
select test.check((select (work_task_add_note((select v from tm where k = 'C'), 'FEEDBACK', 'Good first pass, keep the tone friendly')) ->> 'duplicate') = 'false', 'feedback is saved');
select test.check((select (work_task_add_note((select v from tm where k = 'C'), 'FEEDBACK', 'Good first pass, keep the tone friendly')) ->> 'duplicate') = 'true', 'the same note sent again (a double click) is not a second entry');
select work_task_add_note((select v from tm where k = 'C'), 'CHANGES_REQUESTED', 'Please also include the refund cases');
reset role;
select test.check((select count(*) = 2 and bool_and(actor_id = test.id('tsk_tl1')) from work_task_activity where task_id = (select v from tm where k = 'C')), 'two entries, both by the Team Lead');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tsk_m1') and type = 'TASK_FEEDBACK' and entity_id = (select v from tm where k = 'C')), 'the employee is told about the feedback once');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tsk_m1') and type = 'TASK_CHANGES_REQUESTED' and priority = 'urgent'), 'and about the change request, urgently');
select test.check((select count(*) = 2 from audit_logs where entity_id = (select v from tm where k = 'C') and action in ('TASK_FEEDBACK', 'TASK_CHANGES_REQUESTED')), 'both are in the audit log');
set role authenticated;
select test.login('tsk_m1');
select test.check((select jsonb_array_length(x -> 'activity') = 2 and x -> 'activity' -> 1 ->> 'kind' = 'CHANGES_REQUESTED' and x -> 'activity' -> 0 ->> 'actorName' like 'TSK%'
                     from (select work_task_management((select v from tm where k = 'C')) x) s), 'the employee sees the entries in order, with who wrote them');
select test.login('wkr_ohp');
select test.check((select jsonb_array_length(x -> 'activity') = 2 from (select work_task_management((select v from tm where k = 'C')) x) s), 'and so does the Operations Head');

\echo '   4. the employee works and completes it (their history is theirs)'
select test.login('tsk_m1');
select submit_work_update((select v from tm where k = 'C'), 'IN_PROGRESS', 50, 'Replied to ten of the e-mails', 'Ten e-mails left', null, null, null, null);
select submit_work_update((select v from tm where k = 'C'), 'COMPLETED', 100, 'Replied to all twenty e-mails and the refund cases', null, null, null, null, null);
select test.login('tsk_tl1');
select test.must_fail(format($$select work_task_add_note('%s', 'CHANGES_REQUESTED', 'Too late to ask for changes')$$, (select v from tm where k = 'C')), 'a change request on a completed task points to reopening', 'Reopen');
select test.must_fail(format($$select work_task_set_due_date('%s', current_date + 9)$$, (select v from tm where k = 'C')), 'a completed task has no due date to move', 'completed');
select test.check((select (x ->> 'canReopen')::boolean and not (x ->> 'canChangeDueDate')::boolean and not (x ->> 'canRequestChanges')::boolean
                     from (select work_task_management((select v from tm where k = 'C')) x) s), 'the Team Lead may now reopen it');
select test.check((select (work_task_add_note((select v from tm where k = 'C'), 'COMMENT', 'Thank you, well done')) ->> 'duplicate') = 'false', 'a comment is still possible on a completed task');

\echo '   5. reopen'
select test.login('tsk_m1');
select test.must_fail(format($$select work_task_reopen('%s', 'I want to redo my own work')$$, (select v from tm where k = 'C')), 'the employee cannot reopen their own task', 'FORBIDDEN');
select test.login('tsk_tl2');
select test.must_fail(format($$select work_task_reopen('%s', 'Not their member at all')$$, (select v from tm where k = 'C')), 'a peer Team Lead cannot reopen it', 'NOT_FOUND|FORBIDDEN');
select test.login('wkr_dhp');
select test.must_fail(format($$select work_task_reopen('%s', 'no')$$, (select v from tm where k = 'C')), 'a reopening needs a reason', 'at least 5');
select test.must_fail(format($$select work_task_reopen('%s', 'The refund cases are wrong', 100)$$, (select v from tm where k = 'C')), 'a reopened task is below 100%', '0 to 99');
select test.must_fail(format($$select work_task_reopen('%s', 'The refund cases are wrong', -1)$$, (select v from tm where k = 'C')), 'and not negative', '0 to 99');
select test.check((select (work_task_reopen((select v from tm where k = 'C'), 'The refund cases are wrong, please redo them')) ->> 'progress') = '99', 'the Department Head reopens it; progress stays as it was, at most 99');
reset role;
select test.check((select status = 'IN_PROGRESS' and progress = 99 and completed_at is null from work_tasks where id = (select v from tm where k = 'C')), 'the task is In progress again, not completed');
select test.check((select count(*) = 2 and min(progress) = 50 and max(progress) = 100 from work_task_updates where task_id = (select v from tm where k = 'C')), 'the employee''s updates are all still there, none changed');
select test.check((select data ->> 'fromStatus' = 'COMPLETED' and (data ->> 'fromProgress')::int = 100 and (data ->> 'toProgress')::int = 99 and actor_id = test.id('wkr_dhp') and note like 'The refund%'
                     from work_task_activity where task_id = (select v from tm where k = 'C') and kind = 'REOPENED'), 'the reopening is recorded with before and after, who and why');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tsk_m1') and type = 'TASK_REOPENED' and entity_id = (select v from tm where k = 'C')), 'the employee is told, once (the existing task trigger sends it; this function adds no second one)');
select test.check((select count(*) = 1 from audit_logs where entity_id = (select v from tm where k = 'C') and action = 'TASK_REOPENED'), 'and it is audited');
set role authenticated;
select test.login('wkr_dhp');
select test.must_fail(format($$select work_task_reopen('%s', 'It is already open, so no')$$, (select v from tm where k = 'C')), 'an open task cannot be reopened', 'finished');
select test.login('tsk_m1');
select submit_work_update((select v from tm where k = 'C'), 'COMPLETED', 100, 'Redid the refund cases and checked each one again', null, null, null, null, null);
select test.login('tsk_tl1');
select test.check((select (work_task_reopen((select v from tm where k = 'C'), 'One more case is missing', 40)) ->> 'progress') = '40', 'a reopening may set the progress (0 to 99)');

\echo '   6. a new due date'
select test.must_fail(format($$select work_task_set_due_date('%s', current_date - 1)$$, (select v from tm where k = 'C')), 'not a date in the past', 'today or a later');
select test.must_fail(format($$select work_task_set_due_date('%s', null)$$, (select v from tm where k = 'C')), 'a date is needed', 'Choose the new due date');
select test.must_fail(format($$select work_task_set_due_date('%s', %L)$$, (select v from tm where k = 'C'), (select (due_date)::text from work_tasks where id = (select v from tm where k = 'C'))), 'not the date it already has', 'already the due date');
select test.check((select (work_task_set_due_date((select v from tm where k = 'C'), current_date + 12, 'The client moved the meeting')) ->> 'dueDate') = (current_date + 12)::text, 'the Team Lead moves the date');
reset role;
select test.check((select due_date = current_date + 12 from work_tasks where id = (select v from tm where k = 'C')), 'the task has the new date');
select test.check((select data ->> 'to' = (current_date + 12)::text and data ->> 'from' is not null and note = 'The client moved the meeting' from work_task_activity
                    where task_id = (select v from tm where k = 'C') and kind = 'DUE_DATE_CHANGED'), 'the change is recorded: from, to, why');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tsk_m1') and type = 'TASK_DEADLINE_CHANGED' and entity_id = (select v from tm where k = 'C')), 'the employee is told once, by the existing deadline notice');

\echo '   7. the activity can never be changed or read directly'
set role authenticated;
select test.login('tsk_tl1');
select test.must_fail($$update work_task_activity set note = 'rewritten'$$, 'a signed-in user cannot edit the activity', 'permission denied');
select test.must_fail($$delete from work_task_activity$$, 'nor delete it', 'permission denied');
select test.must_fail($$select * from work_task_activity$$, 'nor read the table directly', 'permission denied');
select test.must_fail(format($$insert into work_task_activity (task_id, kind, note) values ('%s', 'COMMENT', 'direct insert')$$, (select v from tm where k = 'C')), 'nor write to it directly', 'permission denied');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', test.id('tsk_tl1'), 'role', 'authenticated')::text, false);
select test.must_fail($$update public.work_task_activity set note = 'rewritten'$$, 'the append-only trigger refuses a change even for a function that forgets to check', 'cannot be changed');
select set_config('request.jwt.claims', '', false);

\echo '   8. the approval status of the task''s daily reports (existing approval step), only for who may read them'
insert into task_daily_reports (task_id, author_id, department_id, team_id, reviewer_id, report_date, work_completed, progress, status, reviewed_by, reviewed_by_name, reviewed_at, review_remarks)
select t.id, test.id('tsk_m1'), t.department_id, t.team_id, test.id('tsk_tl1'), current_date, 'Replied to all of the e-mails today', 60, 'APPROVED', test.id('tsk_tl1'), 'TSK tl1', now(), 'Looks right'
  from work_tasks t where t.id = (select v from tm where k = 'C');
set role authenticated;
select test.login('tsk_tl1');
select test.check((select jsonb_array_length(x -> 'reports') = 1 and x -> 'reports' -> 0 ->> 'status' = 'APPROVED' and x -> 'reports' -> 0 ->> 'reviewRemarks' = 'Looks right'
                     from (select work_task_management((select v from tm where k = 'C')) x) s), 'the Team Lead who approved it sees the report and its status');
select test.login('tsk_m1');
select test.check((select jsonb_array_length(x -> 'reports') = 1 from (select work_task_management((select v from tm where k = 'C')) x) s), 'the author sees their own report');
reset role;
delete from task_daily_reports where task_id = (select v from tm where k = 'C');

\echo '   9. a deleted task takes its activity with it; the Task module''s own functions still work'
set role authenticated;
select test.login('wkr_ohp');
select test.check(jsonb_typeof(operations_tasks()) = 'array', 'the Operations Head''s task list still answers');
select test.check(jsonb_typeof(work_task_details((select v from tm where k = 'C'))) = 'object', 'and so does the task detail');
reset role;
delete from work_tasks where id = (select v from tm where k = 'A');
select test.check((select count(*) = 0 from work_task_activity where task_id = (select v from tm where k = 'C')), 'removing the task removes its activity (a cascade, not a user action)');
\echo '=== TEAM TASK MANAGEMENT TESTS PASSED ==='
