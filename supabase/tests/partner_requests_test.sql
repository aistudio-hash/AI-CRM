-- =============================================================================
-- Business partner requests from the careers website (migration 20270608000200): only the server adds one, a double click is one request, HR is told,
-- HR Assistants / HR head / Super Admin work the list, everyone else is refused.
-- Runs after recruiter_workflow_test.sql (same database): reuses rr_rec1 (HR Recruiter), rr_asst (HR Assistant), tm_a (another department).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Partner requests: the website asks, HR calls back, nobody else sees them'
reset role;
\i supabase/migrations/20270608000200_partner_requests.sql
\i supabase/migrations/20270608000200_partner_requests.sql
begin;
create temp table pr (k text primary key, v jsonb) on commit drop;
grant all on pr to authenticated, service_role;

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
insert into pr select 'a', partner_request_submit('{"name":"  Asha   Patil ","mobile":"+91 98765 43210","email":"Asha@Example.com","city":"Pune","who":"AGENCY","way":"REFER"}');
insert into pr select 'again', partner_request_submit('{"name":"Asha P","mobile":"9876543210"}');
insert into pr select 'b', partner_request_submit('{"name":"Ravi 100%","mobile":"9123456780"}');
select test.check((select (v ->> 'created')::boolean from pr where k = 'a'), 'the server saves a request');
select test.check((select not (x.v ->> 'created')::boolean and x.v ->> 'id' = y.v ->> 'id' from pr x, pr y where x.k = 'again' and y.k = 'a'), 'the same number asking again before a call is the same request');
select test.must_fail($$select partner_request_submit('{"name":"A","mobile":"9876543211"}')$$, 'a name is needed', 'Enter your name');
select test.must_fail($$select partner_request_submit('{"name":"Asha","mobile":"12345"}')$$, 'a real mobile number is needed', '10-digit');
select test.must_fail($$select partner_request_submit('{"name":"Asha","mobile":"9876543212","who":"HACKER"}')$$, 'an unknown answer is refused');
reset role;
select test.check((select name = 'Asha Patil' and mobile = '9876543210' and email = 'asha@example.com' and status = 'NEW' from partner_requests where id = (select (v ->> 'id')::uuid from pr where k = 'a')),
  'it is stored clean: single spaces, ten digits, lower-case e-mail');
select test.check((select count(*) = 1 from notifications where type = 'PARTNER_REQUEST_NEW' and recipient_id = test.id('rr_asst') and entity_id = (select (v ->> 'id')::uuid from pr where k = 'a')),
  'the HR Assistant is told once (the repeat tells nobody)');
select test.check((select count(*) = 0 from notifications where type = 'PARTNER_REQUEST_NEW' and recipient_id in (test.id('rr_rec1'), test.id('tm_a'))), 'an HR Recruiter and other departments are not told');

\echo '   who may see and change them'
set local role authenticated;
select test.login('rr_asst');
select test.must_fail($$select partner_request_submit('{"name":"Asha","mobile":"9876543213"}')$$, 'a signed-in person cannot use the server''s own entry', 'permission denied');
select test.must_fail('select count(*) from partner_requests', 'the table cannot be read directly', 'permission denied');
select test.check((select (x ->> 'total')::int = 2 and (x #>> '{counts,NEW}')::int = 2 and x #>> '{items,0,mobile}' is not null from (select partner_requests_list() x) y), 'the HR Assistant sees both, with the counts');
select test.check((select (x ->> 'total')::int = 1 and x #>> '{items,0,name}' = 'Asha Patil' from (select partner_requests_list(null, 'pune') x) y), 'the search finds a city');
select test.check((select (x ->> 'total')::int = 1 from (select partner_requests_list(null, '100%') x) y), 'a % in the search is an ordinary character');
select test.check((select x ->> 'status' = 'CALLED' and (x ->> 'changed')::boolean and x ->> 'note' = 'Wants the terms by e-mail' and x ->> 'handledBy' is not null
                     from (select partner_request_update((select (v ->> 'id')::uuid from pr where k = 'a'), 'CALLED', ' Wants the terms by e-mail ') x) y), 'the HR Assistant records the call and a note');
select test.check((select not (partner_request_update((select (v ->> 'id')::uuid from pr where k = 'a'), 'CALLED', 'Wants the terms by e-mail') ->> 'changed')::boolean), 'saving the same status again is not a change (no second e-mail)');
select test.check((select partner_request_update((select (v ->> 'id')::uuid from pr where k = 'a'), 'AGREED') ->> 'note' = 'Wants the terms by e-mail'), 'changing only the status keeps the note');
select test.check((select (x ->> 'total')::int = 1 and (x #>> '{counts,AGREED}')::int = 1 and (x #>> '{counts,NEW}')::int = 1 from (select partner_requests_list('AGREED') x) y), 'the status filter narrows the list, not the counts');
select test.must_fail($$select partner_request_update((select (v ->> 'id')::uuid from pr where k = 'a'), 'PAID')$$, 'an unknown status is refused', 'valid status');
select test.must_fail($$select partner_request_update(gen_random_uuid(), 'CALLED')$$, 'an unknown request is not found', 'NOT_FOUND');
select test.login('rr_rec1');
select test.must_fail('select partner_requests_list()', 'an HR Recruiter is refused', 'FORBIDDEN');
select test.must_fail($$select partner_request_update((select (v ->> 'id')::uuid from pr where k = 'a'), 'CLOSED')$$, 'and cannot change one', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail('select partner_requests_list()', 'another department is refused', 'FORBIDDEN');
reset role;
select test.check((select count(*) = 3 from audit_logs where action = 'PARTNER_REQUEST_UPDATED' and entity_id = (select (v ->> 'id')::uuid from pr where k = 'a')), 'each change is in the audit log');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select test.check((partner_request_submit('{"name":"Asha Patil","mobile":"9876543210"}') ->> 'created')::boolean, 'after the call the same person may ask again');
reset role;
rollback;
