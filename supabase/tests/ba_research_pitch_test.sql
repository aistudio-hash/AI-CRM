-- =============================================================================
-- Business Associate research: the saved sales pitch (migration 20270403000500). Only the Business Associate the client is assigned to saves it, readers of
-- the research read it, a report of another client is refused, newer research never changes a saved pitch, empty or oversized text is refused, and the
-- migration is safe to run twice. Runs after the research retry suite (uses the contact "Hot Customer" (BA Beta)).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate: research pitch'
reset role;
delete from public.ba_research_pitch;
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
insert into public.ba_research_reports (contact_id, report) values (test.bac('Hot Customer'), '{"findings":[],"recommendations":[],"toConfirm":[],"sources":[]}'::jsonb);
select id as rep1 from public.ba_research_reports \gset

\echo '   who may save and read'
set role authenticated;
select test.login('ba_b');
select test.check(ba_research_pitch_get(test.bac('Hot Customer')) is null, 'nothing saved yet reads as no pitch');
select test.check((select x ->> 'body' = 'Opening line' and x ->> 'reportId' = :'rep1' from ba_research_pitch_save(test.bac('Hot Customer'), :'rep1', '  Opening line  ') x), 'the assigned Business Associate saves the pitch (trimmed) with the report it came from');
select test.check((ba_research_pitch_get(test.bac('Hot Customer')) ->> 'body') = 'Opening line', 'the saved pitch is read back');
select test.must_fail($$select ba_research_pitch_save(test.bac('Hot Customer'), null, '   ')$$, 'an empty pitch is refused', 'empty');
select test.must_fail($$select ba_research_pitch_save(test.bac('Hot Customer'), null, repeat('x', 20001))$$, 'an oversized pitch is refused', 'too long');
select test.must_fail($$select ba_research_pitch_save(test.bac('Hot Customer'), gen_random_uuid(), 'x')$$, 'a report that is not this client''s is refused', 'not this client');
select test.login('ba_a');
select test.must_fail($$select ba_research_pitch_save(test.bac('Hot Customer'), null, 'mine now')$$, 'another Business Associate cannot save it', 'not found');
select test.must_fail($$select ba_research_pitch_get(test.bac('Hot Customer'))$$, 'nor read it', 'not found');
select test.login('tc_a');
select test.must_fail($$select ba_research_pitch_save(test.bac('Hot Customer'), null, 'x')$$, 'a Telecaller cannot save it', 'FORBIDDEN');
select test.login('dh_wab');
select test.check((ba_research_pitch_get(test.bac('Hot Customer')) ->> 'body') = 'Opening line', 'the Department Head reads it');
select test.must_fail($$select ba_research_pitch_save(test.bac('Hot Customer'), null, 'x')$$, 'but does not edit it', 'FORBIDDEN');
reset role;
set role anon;
select test.must_fail($$select ba_research_pitch_get(gen_random_uuid())$$, 'an anonymous caller cannot read a pitch', 'permission denied');
set role authenticated;
select test.login('ba_b');
select test.must_fail($$select * from public.ba_research_pitch$$, 'the table is not readable directly', 'permission denied');

\echo '   newer research never changes a saved pitch'
reset role;
insert into public.ba_research_reports (contact_id, report, created_at) values (test.bac('Hot Customer'), '{"findings":[],"recommendations":[],"toConfirm":[],"sources":[]}'::jsonb, now() + interval '1 minute');
set role authenticated;
select test.login('ba_b');
select test.check((select x ->> 'body' = 'Opening line' and x ->> 'reportId' = :'rep1' from ba_research_pitch_get(test.bac('Hot Customer')) x), 'after new research the saved pitch and its report are unchanged');

\echo '   the migration is safe to run twice'
reset role;
\i supabase/migrations/20270403000500_ba_research_pitch.sql
select test.check((select count(*) from public.ba_research_pitch) = 1, 'running the migration again keeps the saved pitch');
delete from public.ba_research_pitch;
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
