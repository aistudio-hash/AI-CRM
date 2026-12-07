-- =============================================================================
-- Team tasks: what the person who gave a task can do (comment, feedback, request changes, reopen, move the deadline) and the fuller task details
-- (migration 20270420000100). Reuses task_hierarchy_test.sql (department wkr-a): Support Operations Head wkr_ohp -> Support Department Head wkr_dhp
-- -> Team Lead tsk_tl1 -> Team Member tsk_m1; Sales Operations Head wkr_ohs; Sales head wkr_dhs; another department's head wkr_dhb. Own tasks (titles "TMA ...").
-- "42501" is the SQLSTATE the API turns into HTTP 403.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 214. Team tasks: the giver comments, asks for changes, reopens and moves the deadline'
reset role;
select set_config('request.jwt.claims', '', false);
create temp table baseline as select (select count(*) from work_tasks) tasks, (select count(*) from work_task_updates) updates, (select count(*) from work_update_requests) requests;
\i supabase/migrations/20270420000100_task_manager_feedback_reopen_deadline.sql
\i supabase/migrations/20270420000100_task_manager_feedback_reopen_deadline.sql
select test.check((select tasks = (select count(*) from work_tasks) and updates = (select count(*) from work_task_updates) and requests = (select count(*) from work_update_requests) from baseline),
  'the migration runs twice and no existing task, update or request is changed or deleted');

delete from work_tasks where title like 'TMA %';
delete from notifications where title like '%TMA %' or body like '%TMA %';
create temp table tma (k text primary key, v uuid);
grant all on tma to authenticated;
create or replace function test.must_fail_state(p_sql text, p_label text, p_state text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_state then raise exception 'TEST FAILED: % (SQLSTATE % instead of %: %)', p_label, sqlstate, p_state, sqlerrm; end if;
    raise notice 'ok - % [%]', p_label, sqlstate;
    return;
  end;
  raise exception 'TEST FAILED: % (statement succeeded)', p_label;
end $$;
create or replace function test.sneaky_notes(p_sql text) returns void language plpgsql security definer set search_path = '' as $$
begin execute p_sql; end $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   1. the chain: Operations Head -> Department Head (T); the Department Head also gives a task straight to the Team Member (D)'
set role authenticated;
select test.login('wkr_ohp');
insert into tma select 'T', assign_task_to_department_head(test.id('wkr_dhp'), test.dept('wkr-a'), 'SUPPORT', 'TMA Review the escalation list', 'Go through every open escalation', 'HIGH', current_date + 5);
select test.login('wkr_dhp');
insert into tma select 'D', assign_task_direct(test.id('tsk_m1'), 'TMA Call the waiting customers', 'Straight to the member', 'MEDIUM', current_date + 4);
select test.login('wkr_dhp');
select test.check((select delegate_task_to_team_lead((select v from tma where k = 'T'), test.id('tsk_tl1'), 'Take the Support half', current_date + 4) is not null), 'the Department Head passes T to a Team Lead (child task C)');
reset role;
insert into tma select 'C', id from work_tasks where parent_id = (select v from tma where k = 'T') and assignee_id = test.id('tsk_tl1');

\echo '   2. the details: management level, start date, who may act'
set role authenticated;
select test.login('wkr_ohp');
select test.check((select x -> 'task' -> 'assignee' ->> 'managementLevel' = 'Department Head' and x -> 'task' -> 'assignedBy' ->> 'managementLevel' = 'CEO'
                          and x -> 'task' ->> 'startedAt' is null and x -> 'task' ->> 'title' = 'TMA Review the escalation list' and x ->> 'canDirect' = 'true' and jsonb_array_length(x -> 'notes') = 0
                     from (select work_task_details((select v from tma where k = 'T')) x) s),
  'the Operations Head opens T: the assignee is a Department Head, the giver the CEO, no start yet, no notes, and they may act on it');
select test.check((select x ->> 'canDirect' = 'false' from (select work_task_details((select v from tma where k = 'C')) x) s),
  'the same person reads the Team Lead''s task below it, but is not its giver: no actions');

\echo '   3. a comment: the assignee is told, once, and it is in the notes and the timeline'
select test.check((select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', 'TMA Please start with the oldest escalations') ->> 'kind' = 'COMMENT'), 'the giver adds a comment');
select test.check((select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', 'TMA Please start with the oldest escalations') ->> 'kind' = 'COMMENT'), 'the same comment sent twice (double click) is accepted');
select test.check((select x -> 'notes' -> 0 ->> 'kind' = 'COMMENT' and jsonb_array_length(x -> 'notes') = 1 and x -> 'notes' -> 0 ->> 'authorName' is not null
                          and (select count(*) = 1 from jsonb_array_elements(x -> 'timeline') e where e ->> 'kind' = 'MANAGER_NOTE' and e -> 'data' ->> 'noteKind' = 'COMMENT')
                     from (select work_task_details((select v from tma where k = 'T')) x) s),
  'but it is kept once, in the notes and in the activity timeline');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('wkr_dhp') and type = 'TASK_FEEDBACK' and entity_id = (select v from tma where k = 'T')), 'the Department Head is notified of the comment, once');
set role authenticated;
select test.login('wkr_ohp');
select test.check((select work_task_add_note((select v from tma where k = 'T'), 'FEEDBACK', 'TMA Good structure so far, keep the same format') ->> 'kind' = 'FEEDBACK'), 'feedback is a second note');
select test.check((select work_task_add_note((select v from tma where k = 'T'), 'CHANGES_REQUESTED', 'TMA Add the customer name to every row') ->> 'kind' = 'CHANGES_REQUESTED'), 'changes can be requested on a task that is not completed');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('wkr_dhp') and type = 'TASK_CHANGES_REQUESTED' and priority = 'urgent'), 'the request for changes is an urgent notification');
set role authenticated;
select test.login('wkr_ohp');
select test.must_fail($$select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', 'ok')$$, 'a note needs at least 5 characters', 'between 5 and 2000');
select test.must_fail($$select work_task_add_note((select v from tma where k = 'T'), 'REOPENED', 'TMA Pretend to reopen it')$$, 'only comment, feedback or changes requested can be sent as a note', 'Choose comment');
select test.must_fail($$select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', repeat('x', 2001))$$, 'and at most 2000', 'between 5 and 2000');

\echo '   4. nobody else may act'
select test.login('wkr_dhp');
select test.check((select x ->> 'canDirect' = 'false' and jsonb_array_length(x -> 'notes') = 3 from (select work_task_details((select v from tma where k = 'T')) x) s),
  'the assignee reads the notes (3) but has no giver actions');
select test.must_fail_state($$select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', 'TMA I comment on my own task')$$, 'the assignee cannot add a note as a manager', '42501');
select test.must_fail_state($$select work_task_set_due((select v from tma where k = 'T'), current_date + 9)$$, 'nor move the deadline', '42501');
select test.must_fail_state($$select work_task_reopen((select v from tma where k = 'T'), 'TMA Reopen my own task please')$$, 'nor reopen', '42501');
select test.login('wkr_ohp');
select test.must_fail_state($$select work_task_add_note((select v from tma where k = 'C'), 'COMMENT', 'TMA I am not the giver of C')$$, 'a manager higher up the chain is not the giver of a task below: no note', '42501');
select test.must_fail_state($$select work_task_set_due((select v from tma where k = 'C'), current_date + 9)$$, 'no deadline change', '42501');
select test.must_fail_state($$select work_task_reopen((select v from tma where k = 'C'), 'TMA I am not the giver of C')$$, 'no reopen', '42501');
select test.login('tsk_tl1');
select test.check((select x ->> 'canDirect' = 'false' from (select work_task_details((select v from tma where k = 'C')) x) s), 'the Team Lead who got C has no giver actions on it');
select test.login('wkr_ohs');
select test.must_fail($$select work_task_details((select v from tma where k = 'T'))$$, 'the Sales Operations Head cannot open T', 'NOT_FOUND');
select test.must_fail($$select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', 'TMA From the wrong function')$$, 'nor comment on it', 'NOT_FOUND');
select test.login('wkr_dhb');
select test.must_fail($$select work_task_set_due((select v from tma where k = 'T'), current_date + 9)$$, 'a Department Head of another department cannot touch it', 'NOT_FOUND');
select test.login('tsk_m1');
select test.must_fail($$select work_task_reopen((select v from tma where k = 'T'), 'TMA A member reopening the CEO task')$$, 'a Team Member cannot', 'NOT_FOUND');
select test.must_fail($$select * from work_task_notes$$, 'the notes table is not readable directly', 'permission denied');

\echo '   5. the deadline'
select test.login('wkr_ohp');
select test.must_fail($$select work_task_set_due((select v from tma where k = 'T'), current_date - 1)$$, 'a deadline in the past is refused', 'from today');
select test.must_fail($$select work_task_set_due((select v from tma where k = 'T'), current_date + 900)$$, 'and one beyond two years', 'two years');
select test.must_fail($$select work_task_set_due((select v from tma where k = 'T'), current_date + 5)$$, 'the same date is not a change', 'already the deadline');
select test.check((select work_task_set_due((select v from tma where k = 'T'), current_date + 8, 'TMA The customer asked for more time') ->> 'dueDate' = (current_date + 8)::text), 'the giver moves the deadline');
select test.check((select x -> 'task' ->> 'dueDate' = (current_date + 8)::text and x -> 'notes' -> 0 ->> 'kind' = 'DEADLINE_CHANGED'
                          and x -> 'notes' -> 0 -> 'data' ->> 'from' = (current_date + 5)::text and x -> 'notes' -> 0 -> 'data' ->> 'to' = (current_date + 8)::text
                     from (select work_task_details((select v from tma where k = 'T')) x) s),
  'the details show the new deadline and the note keeps the old and the new date');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('wkr_dhp') and type = 'TASK_DEADLINE_CHANGED' and entity_id = (select v from tma where k = 'T')), 'the assignee is told (by the existing due-date notification, once)');
select test.check((select count(*) = 1 from audit_logs where action = 'TASK_DEADLINE_CHANGED' and entity_id = (select v from tma where k = 'T')), 'and it is in the audit log');

\echo '   6. the employee works; the history keeps every update; completion; then reopen'
set role authenticated;
select test.login('wkr_dhp');
select test.check((select submit_work_update((select v from tma where k = 'T'), 'IN_PROGRESS', 40, 'TMA Reviewed the first forty escalations', 'The rest of the list', null, 'Review the rest', current_date + 7) ->> 'progress' = '40'), 'the assignee submits 40%');
select test.check((select submit_work_update((select v from tma where k = 'T'), 'COMPLETED', 100, 'TMA Reviewed every escalation and wrote the summary') ->> 'status' = 'COMPLETED'), 'then completes the task');
select test.login('wkr_ohp');
select test.must_fail_state($$select work_task_add_note((select v from tma where k = 'T'), 'CHANGES_REQUESTED', 'TMA Change the summary heading')$$, 'changes cannot be requested on a completed task (reopen it)', 'P0001');
select test.must_fail_state($$select work_task_set_due((select v from tma where k = 'T'), current_date + 12)$$, 'nor the deadline moved', 'P0001');
select test.check((select work_task_add_note((select v from tma where k = 'T'), 'COMMENT', 'TMA Thanks, reading the summary now') ->> 'kind' = 'COMMENT'), 'a comment is still fine on a completed task');
select test.must_fail($$select work_task_reopen((select v from tma where k = 'T'), 'too short')$$, 'a reopen needs a real reason (10 characters)', 'Say what needs');
select test.check((select work_task_reopen((select v from tma where k = 'T'), 'TMA The summary misses the escalations from Friday') ->> 'status' = 'IN_PROGRESS'), 'the giver reopens the completed task');
select test.check((select x -> 'task' ->> 'status' = 'IN_PROGRESS' and (x -> 'task' ->> 'progress')::int = 40 and x -> 'task' ->> 'completedAt' is null
                          and jsonb_array_length(x -> 'updates') = 2 and x -> 'notes' -> 0 ->> 'kind' = 'REOPENED'
                     from (select work_task_details((select v from tma where k = 'T')) x) s),
  'it is In progress again at the 40% last reported before completing, and both earlier updates are still in the history');
select test.must_fail_state($$select work_task_reopen((select v from tma where k = 'T'), 'TMA Reopen it a second time please')$$, 'an open task cannot be reopened again', 'P0001');
select test.login('wkr_dhp');
select test.check((select submit_work_update((select v from tma where k = 'T'), 'IN_PROGRESS', 70, 'TMA Added the Friday escalations to the summary') ->> 'progress' = '70'), 'the assignee can update the reopened task');
select test.check((select jsonb_array_length(x -> 'updates') = 3 and x -> 'task' ->> 'progress' = '70' from (select work_task_details((select v from tma where k = 'T')) x) s), 'the history now has all three updates');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('wkr_dhp') and type = 'TASK_REOPENED' and priority = 'urgent'), 'the reopen is an urgent notification to the assignee');
select test.check((select count(*) = 1 from audit_logs where action = 'TASK_REOPENED' and entity_id = (select v from tma where k = 'T')), 'and it is in the audit log');

\echo '   7. the notes cannot be rewritten; a deleted task takes them with it'
set role authenticated;
select test.must_fail_state($$select test.sneaky_notes('update public.work_task_notes set body = ''changed''')$$, 'a note cannot be edited, even by a function that forgets to check', 'P0001');
select test.must_fail_state($$select test.sneaky_notes('delete from public.work_task_notes')$$, 'nor deleted', 'P0001');
reset role;
select test.check((select count(*) >= 6 from work_task_notes where task_id = (select v from tma where k = 'T')), 'all the notes are still there');
delete from work_tasks where id = (select v from tma where k = 'T');
select test.check((select count(*) = 0 from work_task_notes where task_id = (select v from tma where k = 'T')), 'deleting the task removes its notes with it');

delete from work_tasks where title like 'TMA %';
delete from notifications where title like '%TMA %' or body like '%TMA %';
\echo 'ALL TASK MANAGER ACTION CHECKS PASSED'
