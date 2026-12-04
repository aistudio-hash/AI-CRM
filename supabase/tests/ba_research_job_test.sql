-- =============================================================================
-- Business Associate research jobs and reports (migration 20270403000300): who may queue, cancel and read research, one active job per client,
-- the daily limit, the worker's claim / progress / finish steps (service role only), partial results kept, and that the migration is safe to run twice.
-- Runs after the digital profile suite (uses the contacts "Hot Customer" (BA Beta) and "Second Qualified").
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate: research jobs'
reset role;
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
set role authenticated;

\echo '   access'
select test.login('ba_a');
select test.must_fail($$select ba_research_request(test.bac('Hot Customer'))$$, 'a Business Associate cannot start research on another Business Associate''s client', 'not found');
select test.login('tc_a');
select test.must_fail($$select ba_research_request(test.bac('Hot Customer'))$$, 'a Telecaller cannot start research', 'FORBIDDEN');
select test.login('ba_b');
select test.must_fail($$select * from ba_research_jobs$$, 'the jobs cannot be read directly', 'permission denied');
select test.must_fail($$select * from ba_research_reports$$, 'nor the reports', 'permission denied');
select test.must_fail($$select ba_research_claim('worker-1')$$, 'a signed-in user cannot act as the worker', 'permission denied');
select test.must_fail($$select ba_research_finish(gen_random_uuid(), 'COMPLETED', '{}'::jsonb, null)$$, 'nor finish a job', 'permission denied');

\echo '   queueing'
select test.login('ba_b');
select test.check((select x ->> 'status' = 'QUEUED' and x ->> 'contactId' = test.bac('Hot Customer')::text and x ->> 'stage' is null from ba_research_request(test.bac('Hot Customer')) x), 'research is queued for the client');
select test.must_fail($$select ba_research_request(test.bac('Hot Customer'))$$, 'a second request while one is waiting is refused', 'already');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'job' ->> 'status') = 'QUEUED' and (ba_research_status(test.bac('Hot Customer')) -> 'report') = 'null'::jsonb, 'the status shows the job and no report yet');
select test.check((ba_research_status(test.bac('Second Qualified')) -> 'job') = 'null'::jsonb, 'a client never researched has no job');

\echo '   the worker'
reset role;
select test.check((select x ->> 'business' = 'Hot Co' and x ->> 'jobId' is not null and x ->> 'phone' is not null from ba_research_claim('worker-1') x), 'the worker claims the waiting job with the client''s details');
select test.check(ba_research_claim('worker-2') is null, 'nothing else is waiting: a second worker gets nothing');
select test.check((select status = 'IN_PROGRESS' and worker = 'worker-1' and started_at is not null from public.ba_research_jobs), 'the job is in progress');
select id as job_id from public.ba_research_jobs \gset
select test.check(ba_research_progress(:'job_id', 'Analyzing website', '["Identifying business"]'::jsonb) = true, 'progress is recorded and the worker is told to go on');
set role authenticated;
select test.login('ba_b');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'job' ->> 'stage') = 'Analyzing website' and (ba_research_status(test.bac('Hot Customer')) -> 'job' -> 'stagesDone' ->> 0) = 'Identifying business', 'the Business Associate sees the real stage and the completed ones');
select test.must_fail($$select ba_research_request(test.bac('Hot Customer'))$$, 'no second job while one runs', 'already');

\echo '   cancelling'
select test.check((select x ->> 'status' = 'CANCELLED' from ba_research_cancel(test.bac('Hot Customer')) x), 'the Business Associate cancels the running job');
select test.must_fail($$select ba_research_cancel(test.bac('Hot Customer'))$$, 'there is nothing left to cancel', 'No research');
select test.login('ba_a');
select test.must_fail($$select ba_research_cancel(test.bac('Hot Customer'))$$, 'another Business Associate cannot cancel it', 'not found');
reset role;
select test.check(ba_research_progress(:'job_id', 'Checking public listings', '[]'::jsonb) = false, 'the worker is told to stop once it is cancelled');
select test.check((select count(*) from public.ba_research_reports) = 0, 'a cancelled job leaves no report');

\echo '   finishing: partial results are kept'
set role authenticated;
select test.login('ba_b');
select ba_research_request(test.bac('Hot Customer'));
reset role;
select ba_research_claim('worker-1');
select id as job2 from public.ba_research_jobs where status = 'IN_PROGRESS' \gset
select set_config('test.job2', :'job2', false);   -- psql variables are not expanded inside $$ strings
select test.must_fail($$select ba_research_finish(current_setting('test.job2')::uuid, 'RUNNING', '{}'::jsonb, null)$$, 'a job cannot be finished with an unknown status', 'status');
select test.must_fail($$select ba_research_finish(current_setting('test.job2')::uuid, 'COMPLETED', '[]'::jsonb, null)$$, 'a report that is not an object is refused', 'not valid');
select test.must_fail($$select ba_research_finish(current_setting('test.job2')::uuid, 'COMPLETED', jsonb_build_object('x', repeat('a', 210000)), null)$$, 'an oversized report is refused cleanly', 'not valid');
select test.check(ba_research_finish(:'job2', 'PARTIAL', '{"website":{"state":"NO_VERIFIED_RESULT"}}'::jsonb, 'Reviews: access restricted') = true, 'a partly finished job is stored with its report');
set role authenticated;
select test.login('ba_b');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'job' ->> 'status') = 'PARTIAL' and (ba_research_status(test.bac('Hot Customer')) -> 'report' -> 'report' -> 'website' ->> 'state') = 'NO_VERIFIED_RESULT', 'the report and the partial status are read back');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'job' ->> 'error') = 'Reviews: access restricted', 'what could not be done is kept');
-- 20270403000600: the worker's report counts as research done in the Lead Pipeline and on Home
select test.check((select (x -> 'items' -> 0 ->> 'researchedAt') is not null from ba_contacts_list(null, null, 1, 20, 'RESEARCH_DONE') x)
  and not exists (select 1 from jsonb_array_elements(ba_contacts_list(null, null, 1, 50, 'RESEARCH_PENDING') -> 'items') i where i ->> 'id' = test.bac('Hot Customer')::text),
  'a client with a worker report is "research done", not "research pending"');
select test.check(not exists (select 1 from jsonb_array_elements(ba_home() -> 'priority') p where p ->> 'contactId' = test.bac('Hot Customer')::text and p ->> 'kind' = 'NO_RESEARCH'),
  'and Home no longer lists it under "No business research yet"');
reset role;
select test.check(ba_research_finish(:'job2', 'COMPLETED', '{}'::jsonb, null) = false, 'a finished job cannot be finished again');
select test.check(ba_research_finish(:'job_id', 'COMPLETED', '{}'::jsonb, null) = false and (select count(*) from public.ba_research_reports) = 1, 'a cancelled job is never completed afterwards');

\echo '   who reads it'
set role authenticated;
select test.login('dh_wab');
select test.check((ba_research_status(test.bac('Hot Customer')) -> 'job' ->> 'status') = 'PARTIAL', 'the Department Head reads the research');
select test.must_fail($$select ba_research_request(test.bac('Hot Customer'))$$, 'but only the Business Associate starts it', 'FORBIDDEN');
select test.login('ba_a');
select test.must_fail($$select ba_research_status(test.bac('Hot Customer'))$$, 'another Business Associate cannot read it', 'not found');
select test.login('sup_plain');
select test.must_fail($$select ba_research_status(test.bac('Hot Customer'))$$, 'a Support member cannot read it', 'not found');

\echo '   the daily limit and stale jobs'
reset role;
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
insert into public.ba_research_jobs (contact_id, requested_by, status, finished_at)
select test.bac('Hot Customer'), test.id('ba_b'), 'COMPLETED', now() from generate_series(1, 19);
set role authenticated;
select test.login('ba_b');
select test.check((ba_research_request(test.bac('Hot Customer')) ->> 'status') = 'QUEUED', 'the 20th research of the day is allowed');
reset role;
update public.ba_research_jobs set status = 'COMPLETED', finished_at = now() where status = 'QUEUED';
set role authenticated;
select test.login('ba_b');
select test.check((ba_research_request(test.bac('Hot Customer')) ->> 'status') = 'QUEUED', 'there is no daily limit: the 21st research of the day is allowed too (20270403000700)');
reset role;
delete from public.ba_research_jobs;
insert into public.ba_research_jobs (contact_id, requested_by, status, started_at, worker) values (test.bac('Hot Customer'), test.id('ba_b'), 'IN_PROGRESS', now() - interval '30 minutes', 'dead-worker');
select test.check((select x ->> 'business' from ba_research_claim('worker-3') x) = 'Hot Co', 'a job whose worker disappeared for 30 minutes is taken over');

\echo '   the migration is safe to run twice'
select count(*) as before_jobs from public.ba_research_jobs \gset
\i supabase/migrations/20270403000300_ba_research_jobs.sql
\i supabase/migrations/20270403000700_ba_research_no_daily_limit.sql   -- the re-run above restores the older request functions; the newest definition is 0700
select test.check((select count(*) from public.ba_research_jobs) = :before_jobs, 'running the migration again changes nothing');
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
