-- =============================================================================
-- Business Associate research: retry of failed checks (migration 20270403000400). Only the Business Associate the client is assigned to may ask for it,
-- only when a saved report exists, it shares the one-active-job rule and the daily limit with a normal run, the worker is told it is a retry and is handed the
-- saved report, a normal run is handed nothing, and the migration is safe to run twice.
-- Runs after the research jobs suite (uses the contact "Hot Customer" (BA Beta)).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate: research retry'
reset role;
-- The research jobs suite re-runs its own migration (to prove it is safe twice), which puts the older function definitions back; in production the newer
-- migration runs after it, so run it here too before testing.
\i supabase/migrations/20270403000400_ba_research_retry.sql
\i supabase/migrations/20270403000700_ba_research_no_daily_limit.sql   -- the re-run above restores the older request functions; the newest definition is 0700
delete from public.ba_research_reports;
delete from public.ba_research_jobs;

\echo '   access and preconditions'
set role authenticated;
select test.login('ba_a');
select test.must_fail($$select ba_research_retry(test.bac('Hot Customer'))$$, 'a Business Associate cannot retry research on another Business Associate''s client', 'not found');
select test.login('tc_a');
select test.must_fail($$select ba_research_retry(test.bac('Hot Customer'))$$, 'a Telecaller cannot retry research', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail($$select ba_research_retry(test.bac('Hot Customer'))$$, 'a Department Head reads research but does not start it', 'FORBIDDEN');
select test.login('ba_b');
select test.must_fail($$select ba_research_retry(test.bac('Hot Customer'))$$, 'with nothing researched yet there is nothing to retry', 'no saved research');

\echo '   a retry job'
reset role;
insert into public.ba_research_jobs (contact_id, requested_by, status, finished_at) values (test.bac('Hot Customer'), test.id('ba_b'), 'PARTIAL', now());
insert into public.ba_research_reports (contact_id, job_id, report)
select test.bac('Hot Customer'), id, '{"findings":[{"key":"website","state":"UNABLE_TO_VERIFY"}],"recommendations":[],"toConfirm":["website"],"sources":[]}'::jsonb from public.ba_research_jobs;
set role authenticated;
select test.login('ba_b');
select test.check((select x ->> 'status' = 'QUEUED' and (x ->> 'retry')::boolean from ba_research_retry(test.bac('Hot Customer')) x), 'the Business Associate queues a retry, marked as a retry');
select test.must_fail($$select ba_research_retry(test.bac('Hot Customer'))$$, 'a second retry while one is waiting is refused', 'already');
select test.must_fail($$select ba_research_request(test.bac('Hot Customer'))$$, 'so is a full run while the retry waits', 'already');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'job' ->> 'retry')::boolean and (ba_research_status(test.bac('Hot Customer')) -> 'report' -> 'report' -> 'findings' -> 0 ->> 'state') = 'UNABLE_TO_VERIFY', 'the status shows the retry job and the saved report stays');

\echo '   the worker is handed the saved report'
reset role;
select test.check((select (x ->> 'retry')::boolean and x -> 'previous' -> 'findings' -> 0 ->> 'key' = 'website' and x ->> 'business' = 'Hot Co' from ba_research_claim('worker-1') x), 'the claim says it is a retry and carries the latest saved report');
select id as rjob from public.ba_research_jobs where status = 'IN_PROGRESS' \gset
select test.check(ba_research_finish(:'rjob', 'PARTIAL', '{"findings":[{"key":"website","state":"VERIFIED_PRESENT"}],"recommendations":[],"toConfirm":[],"sources":[]}'::jsonb, null) = true, 'the retry stores a new report');
set role authenticated;
select test.login('ba_b');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'report' -> 'report' -> 'findings' -> 0 ->> 'state') = 'VERIFIED_PRESENT', 'the newest report is the one read back');
reset role;
select test.check((select count(*) from public.ba_research_reports) = 2, 'the earlier report is kept');

\echo '   a normal run is handed nothing from before'
set role authenticated;
select test.login('ba_b');
select ba_research_request(test.bac('Hot Customer'));
reset role;
select test.check((select not (x ->> 'retry')::boolean and x -> 'previous' = 'null'::jsonb from ba_research_claim('worker-1') x), 'a normal run is not a retry and carries no earlier report');

\echo '   cancelling and the daily limit'
set role authenticated;
select test.login('ba_b');
select test.check((select x ->> 'status' = 'CANCELLED' from ba_research_cancel(test.bac('Hot Customer')) x), 'a running job is cancelled the same way');
reset role;
delete from public.ba_research_jobs where status = 'CANCELLED';
insert into public.ba_research_jobs (contact_id, requested_by, status, finished_at)
select test.bac('Hot Customer'), test.id('ba_b'), 'COMPLETED', now() from generate_series(1, 20);
set role authenticated;
select test.login('ba_b');
select test.check((ba_research_retry(test.bac('Hot Customer')) ->> 'status') = 'QUEUED', 'there is no daily limit: a retry after 20 runs today is allowed (20270403000700)');
reset role;
update public.ba_research_jobs set status = 'COMPLETED', finished_at = now() where status = 'QUEUED';
reset role;
set role anon;
select test.must_fail($$select ba_research_retry(gen_random_uuid())$$, 'an anonymous caller cannot retry', 'permission denied');

\echo '   the migration is safe to run twice'
reset role;
select count(*) as before_jobs from public.ba_research_jobs \gset
\i supabase/migrations/20270403000400_ba_research_retry.sql
\i supabase/migrations/20270403000700_ba_research_no_daily_limit.sql   -- the re-run above restores the older request functions; the newest definition is 0700
select test.check((select count(*) from public.ba_research_jobs) = :before_jobs, 'running the migration again changes nothing');
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
