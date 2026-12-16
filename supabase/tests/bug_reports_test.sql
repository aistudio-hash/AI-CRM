-- =============================================================================
-- Developers > Bugs: Delete bug and the bug report sent to HR (20270504000100):
--  - the board shows every bug to a developer and nobody else; the counts are the report's counts;
--  - Delete: the Team Lead any bug, a developer only their own, nobody else; the bug leaves the board;
--  - Send to HR (the file is stored by the server; here its record): a developer records it, HR is told, an unchanged repeat is refused, a retry of
--    the same request is not a second report; HR (and only HR and the sender) list and open it, read only; a deleted bug leaves the report intact.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Bugs: delete and the report to HR'
reset role;
select set_config('request.jwt.claims', '', false);
delete from dev_bug_reports;
delete from dev_team_members;
insert into dev_team_members (profile_id, is_lead) values (test.id('tm_a'), true), (test.id('tm_b'), false);
-- the counts below are the whole board's: start from an empty one (earlier files leave their own bugs behind)
delete from dev_bugs;
insert into dev_bugs (reference, reporter_id, reporter_name, title, description, client_request_id, status, priority)
values ('BUG-BR-1', test.id('tm_c'), 'Reporter C', 'BR Login page blank', 'The login page stays blank on a slow connection.', 'br-key-0001', 'PENDING', 'HIGH'),
       ('BUG-BR-2', test.id('tm_b'), 'Developer B', 'BR Export button missing', 'The export button is missing on the reports screen.', 'br-key-0002', 'IN_PROGRESS', 'MEDIUM'),
       ('BUG-BR-3', test.id('tm_c'), 'Reporter C', 'BR Wrong invoice total', 'The total of an invoice with two taxes is wrong by a rupee.', 'br-key-0003', 'RESOLVED', 'LOW');
-- the reports table has no grant for anybody: these read it as the owner
create or replace function test.n_reports() returns integer language sql stable security definer set search_path = '' as $$ select count(*)::int from public.dev_bug_reports $$;
create or replace function test.report_id() returns uuid language sql stable security definer set search_path = '' as $$ select id from public.dev_bug_reports order by sent_at limit 1 $$;
create or replace function test.report_total() returns integer language sql stable security definer set search_path = '' as $$
  select (case when jsonb_array_length(content -> 'items') = total_bugs then total_bugs else -1 end) from public.dev_bug_reports order by sent_at limit 1 $$;
create or replace function test.n_audit(p_action text, p_ref text default null) returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.audit_logs where action = p_action and (p_ref is null or metadata ->> 'reference' like p_ref) $$;
grant execute on all functions in schema test to anon, authenticated;
set role authenticated;

\echo '   the board'
select test.login('tm_c');
select test.must_fail($$select bug_board()$$, 'an employee who is not a developer has no board', 'Developers team only');
select test.must_fail($$select bug_dev_delete(null)$$, 'nor can they delete', 'Developers team only');
select test.login('hr_head');
select test.must_fail($$select bug_board()$$, 'HR has no board', 'Developers team only');
select test.login('tm_b');
select test.check((select (b -> 'counts' ->> 'total')::int = 3 and (b -> 'counts' ->> 'pending')::int = 1 and (b -> 'counts' ->> 'inProgress')::int = 1
                          and (b -> 'counts' ->> 'resolved')::int = 1 and length(b ->> 'dataHash') = 32 from (select bug_board() as b) x), 'a developer sees every bug and the counts');
select test.check((select (x ->> 'canDelete')::boolean from jsonb_array_elements(bug_board() -> 'items') x where x ->> 'title' = 'BR Export button missing'), 'the developer may delete the bug they reported');
select test.check((select not (x ->> 'canDelete')::boolean from jsonb_array_elements(bug_board() -> 'items') x where x ->> 'title' = 'BR Login page blank'), 'but not another person''s');
select test.check((select x ->> 'assignedTo' is null from jsonb_array_elements(bug_board() -> 'items') x where x ->> 'title' = 'BR Login page blank'), 'unassigned until somebody works on it');

\echo '   delete'
select test.must_fail($$select bug_dev_delete((select id from public.dev_bugs where title = 'BR Login page blank'))$$, 'a developer cannot delete a bug somebody else reported', 'FORBIDDEN');
select test.login('tm_a');
select test.check((select (x ->> 'canDelete')::boolean from jsonb_array_elements(bug_board() -> 'items') x where x ->> 'title' = 'BR Login page blank'), 'the Team Lead may delete any bug');

\echo '   send to HR'
select test.login('tm_b');
create temp table br (k text primary key, v jsonb);
grant all on br to authenticated;
insert into br select 'board', bug_board();
insert into br select 'sent', bug_report_submit('11111111-1111-4111-8111-111111111111', (select v ->> 'dataHash' from br where k = 'board'),
  jsonb_build_object('bucket', 'hr-documents', 'path', 'bug-reports/test-1.pdf', 'fileName', 'Bug-Report-test.pdf', 'size', 1234, 'sha256', repeat('a', 64), 'provider', 'SUPABASE'));
select test.check((select (v -> 'report' ->> 'totalBugs')::int = 3 and not (v ->> 'repeated')::boolean and (v ->> 'notified')::int >= 1 from br where k = 'sent'), 'the report is recorded and HR is told');
select test.check(test.n_reports() = 1, 'one report');
select test.check(bug_report_submit('11111111-1111-4111-8111-111111111111', (select v ->> 'dataHash' from br where k = 'board'),
  jsonb_build_object('bucket', 'hr-documents', 'path', 'bug-reports/test-1b.pdf', 'fileName', 'Bug-Report-test.pdf', 'size', 1234, 'sha256', repeat('a', 64))) ->> 'repeated' = 'true'
  and test.n_reports() = 1, 'a retry of the same request is not a second report');
select test.must_fail($$select bug_report_submit('22222222-2222-4222-8222-222222222222', (select v ->> 'dataHash' from br where k = 'board'),
  jsonb_build_object('bucket', 'hr-documents', 'path', 'bug-reports/test-2.pdf', 'fileName', 'x.pdf', 'size', 10, 'sha256', repeat('b', 64)))$$,
  'the same bugs in the same state are not sent twice', 'already sent');
select test.must_fail($$select bug_report_submit('33333333-3333-4333-8333-333333333333', repeat('0', 32),
  jsonb_build_object('bucket', 'hr-documents', 'path', 'bug-reports/test-3.pdf', 'fileName', 'x.pdf', 'size', 10, 'sha256', repeat('b', 64)))$$,
  'a report drawn from other figures is refused', 'changed while');
select test.must_fail($$select bug_report_submit('44444444-4444-4444-8444-444444444444', (select v ->> 'dataHash' from br where k = 'board'),
  jsonb_build_object('bucket', 'other', 'path', 'bug-reports/test-4.pdf', 'fileName', 'x.pdf', 'size', 10, 'sha256', repeat('b', 64)))$$,
  'the file must be in the HR bucket', 'not stored');
select test.login('tm_c');
select test.must_fail($$select bug_report_submit('55555555-5555-4555-8555-555555555555', repeat('0', 32), '{}'::jsonb)$$, 'only a developer sends', 'Developers team only');

\echo '   HR reads, read only'
select test.login('hr_head');
select test.check((bug_report_access() ->> 'read')::boolean and not (bug_report_access() ->> 'send')::boolean, 'HR reads and cannot send');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'sentBy' is not null and (r -> 'items' -> 0 ->> 'totalBugs')::int = 3 from (select bug_reports_list() as r) x), 'HR lists the report with its total');
select test.check((select (bug_report_get(test.report_id(), 'VIEW') -> 'storage' ->> 'path') = 'bug-reports/test-1.pdf'), 'HR opens it');
select test.check(test.n_audit('DEV_BUG_REPORT_VIEW') >= 1, 'and the opening is audited');
select test.check((select (bug_reports_list(p_q => 'nobody-called-this') ->> 'total')::int = 0), 'the search filters');
select test.login('tm_c');
select test.must_fail($$select bug_reports_list()$$, 'an employee cannot list the reports', 'FORBIDDEN');
select test.must_fail($$select bug_report_get(test.report_id())$$, 'nor open one', 'not found');
select test.login('tm_a');
select test.must_fail($$select bug_report_get(test.report_id())$$, 'a developer cannot open a report another developer sent', 'not found');
select test.check((bug_reports_list() ->> 'total')::int = 0, 'and sees only their own history');
select test.login('tm_b');
select test.check((bug_reports_list() ->> 'total')::int = 1, 'the sender sees their own');

\echo '   delete, and the report stays'
select test.check((bug_dev_delete((select id from public.dev_bugs where title = 'BR Export button missing')) ->> 'deleted')::boolean, 'a developer deletes the bug they reported');
select test.check(not exists (select 1 from jsonb_array_elements(bug_board() -> 'items') x where x ->> 'title' = 'BR Export button missing'), 'it leaves the board');
select test.must_fail($$select bug_dev_delete((select id from public.dev_bugs where title = 'BR Login page blank'))$$, 'still not another person''s', 'FORBIDDEN');
select test.login('tm_a');
select test.check((bug_dev_delete((select id from public.dev_bugs where title = 'BR Login page blank')) ->> 'deleted')::boolean, 'the Team Lead deletes any bug');
select test.must_fail($$select bug_dev_delete((select id from public.dev_bugs where title = 'BR Login page blank'))$$, 'a bug already deleted is not found', 'NOT_FOUND');
select test.check(test.n_audit('DEV_BUG_DELETED', 'BUG-BR-%') >= 2, 'each deletion is audited with a copy');
select test.check(test.report_total() = 3, 'the report still holds all three bugs after two were deleted');
select test.login('tm_a');
select test.check((select count(*) = 1 from jsonb_array_elements(bug_board() -> 'items') x where x ->> 'title' like 'BR %'), 'only one active bug is left');
select test.login('hr_head');
select test.must_fail($$delete from dev_bug_reports$$, 'HR cannot change or delete a report (no grant)', 'permission denied');
reset role;
\echo '   bug reports: OK'
