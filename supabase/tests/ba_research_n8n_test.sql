-- =============================================================================
-- Business Associate research run by n8n (migration 20270415003300): the server starts exactly the job the BA asked for (service role only), the
-- start never hands over the phone number, a job is never started twice, the PC worker never takes a job n8n is running, and the migration is safe to run twice.
-- Runs after the research job suite (uses the contacts "Hot Customer" (BA Beta) and "Second Qualified").
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate: research in n8n'
reset role;
-- the earlier research suites re-run 20270403000400, which restores the older claim; the newest definition is this migration's
\i supabase/migrations/20270415003300_ba_research_n8n.sql
\i supabase/migrations/20270415003400_ba_research_once.sql
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
set role authenticated;

\echo '   access'
select test.login('ba_b');
select test.must_fail($$select ba_research_start(gen_random_uuid(), 'n8n')$$, 'a signed-in user cannot start research as n8n', 'permission denied');

\echo '   starting the job that was asked for'
select (ba_research_request(test.bac('Hot Customer')) ->> 'id')::uuid as n8n_job \gset
reset role;
insert into public.ba_research_jobs (contact_id, requested_by, created_at) values (test.bac('Second Qualified'), test.id('ba_b'), now() - interval '1 hour');   -- an older waiting job of another client
select test.check((select x ->> 'jobId' = :'n8n_job' and x ->> 'business' = 'Hot Co' and not (x ? 'phone') from ba_research_start(:'n8n_job', 'n8n') x),
  'the named job is started (not the oldest waiting one) with the client''s details and no phone number');
select test.check((select status = 'IN_PROGRESS' and worker = 'n8n' and started_at is not null from public.ba_research_jobs where id = :'n8n_job'), 'the job is in progress in n8n');
select test.check(ba_research_start(:'n8n_job', 'n8n') is null, 'a job already started is never started (and paid for) twice');
select test.check((select status from public.ba_research_jobs where contact_id = test.bac('Second Qualified')) = 'QUEUED', 'the other client''s job is untouched');

\echo '   the PC worker stays away from n8n jobs'
delete from public.ba_research_jobs where contact_id = test.bac('Second Qualified');
update public.ba_research_jobs set started_at = now() - interval '30 minutes' where id = :'n8n_job';
select test.check(ba_research_claim('pc-worker') is null, 'the worker never takes over a job n8n is running, even after 30 minutes');

\echo '   the report comes back'
select test.check(ba_research_finish(:'n8n_job', 'COMPLETED', '{"findings": [], "recommendations": [], "toConfirm": [], "sources": []}'::jsonb, null), 'n8n''s report ends the job');
select test.check((select count(*) from public.ba_research_reports where job_id = :'n8n_job') = 1, 'the report is stored');
select test.check(not ba_research_finish(:'n8n_job', 'COMPLETED', '{"findings": []}'::jsonb, null), 'a repeated callback stores nothing twice');

\echo '   paid research runs once per client'
set role authenticated;
select test.login('ba_b');
select (ba_research_request(test.bac('Hot Customer')) ->> 'id')::uuid as again_job \gset
reset role;
select test.must_fail($$select ba_research_start('$$ || :'again_job' || $$', 'n8n')$$, 'a client with an n8n report is never sent to n8n again', 'once per client');
select test.check((select status from public.ba_research_jobs where id = :'again_job') = 'QUEUED', 'the refused job was not started (the server then cancels it)');
update public.ba_research_jobs set status = 'CANCELLED', finished_at = now() where id = :'again_job';
insert into public.ba_research_jobs (contact_id, requested_by, status, worker, started_at, finished_at) values (test.bac('Second Qualified'), test.id('ba_b'), 'COMPLETED', 'pc-worker', now(), now());
insert into public.ba_research_jobs (contact_id, requested_by) values (test.bac('Second Qualified'), test.id('ba_b')) returning id as free_job \gset
select test.check((ba_research_start(:'free_job', 'n8n') ->> 'jobId') = :'free_job', 'a report from the free PC worker does not block the first paid research');
delete from public.ba_research_jobs where contact_id = test.bac('Second Qualified');
delete from public.ba_research_reports;   -- a fresh client again for the cancelled-job check below
delete from public.ba_research_jobs;

\echo '   a cancelled job is not started'
set role authenticated;
select test.login('ba_b');
select (ba_research_request(test.bac('Hot Customer')) ->> 'id')::uuid as cancelled_job \gset
select ba_research_cancel(test.bac('Hot Customer'));
reset role;
select test.check(ba_research_start(:'cancelled_job', 'n8n') is null, 'a job cancelled before n8n was called is not started');

\echo '   the migration is safe to run twice'
select count(*) as before_jobs from public.ba_research_jobs \gset
\i supabase/migrations/20270415003300_ba_research_n8n.sql
\i supabase/migrations/20270415003400_ba_research_once.sql
select test.check((select count(*) from public.ba_research_jobs) = :before_jobs, 'running the migration again changes nothing');
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
