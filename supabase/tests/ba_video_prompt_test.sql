-- =============================================================================
-- Business Associate research: saved "Business Journey Video" prompts (migration 20270418000100). Only the Business Associate the client is
-- assigned to saves; readers of the research read; every save is a new version (newest first); a report of another client, empty or oversized
-- text and bad settings are refused; the migration is safe to run twice. Runs after the research pitch suite (uses "Hot Customer" (BA Beta)).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate: video prompts'
reset role;
delete from public.ba_video_prompts;
delete from public.ba_research_reports;
insert into public.ba_research_reports (contact_id, report) values (test.bac('Hot Customer'), '{"findings":[],"recommendations":[],"toConfirm":[],"sources":[]}'::jsonb);
select id as rep1 from public.ba_research_reports \gset

\echo '   who may save and read'
set role authenticated;
select test.login('ba_b');
select test.check(jsonb_array_length(ba_video_prompt_list(test.bac('Hot Customer'))) = 0, 'nothing saved yet reads as an empty list');
select test.check((select x ->> 'body' = 'Scene 1' and x ->> 'reportId' = :'rep1' and x ->> 'language' = 'hinglish' and x -> 'settings' ->> 'durationSec' = '100'
                   from ba_video_prompt_save(test.bac('Hot Customer'), :'rep1', 'hinglish', '{"durationSec":100}'::jsonb, '  Scene 1  ') x), 'the assigned Business Associate saves a prompt (trimmed) with its report, language and settings');
select ba_video_prompt_save(test.bac('Hot Customer'), :'rep1', 'english', '{}'::jsonb, 'Scene 1, in English');
select test.check(jsonb_array_length(ba_video_prompt_list(test.bac('Hot Customer'))) = 2 and (ba_video_prompt_list(test.bac('Hot Customer')) -> 0 ->> 'language') = 'english', 'every save is kept as a version, newest first');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, 'hinglish', '{}'::jsonb, '   ')$$, 'an empty prompt is refused', 'empty');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, 'hinglish', '{}'::jsonb, repeat('x', 40001))$$, 'an oversized prompt is refused', 'too long');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, '  ', '{}'::jsonb, 'x')$$, 'a missing language is refused', 'language');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, 'hinglish', '[1]'::jsonb, 'x')$$, 'settings that are not an object are refused', 'settings');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), gen_random_uuid(), 'hinglish', '{}'::jsonb, 'x')$$, 'a report that is not this client''s is refused', 'not this client');
select test.login('ba_a');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, 'hinglish', '{}'::jsonb, 'mine now')$$, 'another Business Associate cannot save one', 'not found');
select test.must_fail($$select ba_video_prompt_list(test.bac('Hot Customer'))$$, 'nor read them', 'not found');
select test.login('tc_a');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, 'hinglish', '{}'::jsonb, 'x')$$, 'a Telecaller cannot save one', 'FORBIDDEN');
select test.login('dh_wab');
select test.check(jsonb_array_length(ba_video_prompt_list(test.bac('Hot Customer'))) = 2, 'the Department Head reads them');
select test.must_fail($$select ba_video_prompt_save(test.bac('Hot Customer'), null, 'hinglish', '{}'::jsonb, 'x')$$, 'but does not save one', 'FORBIDDEN');
reset role;
set role anon;
select test.must_fail($$select ba_video_prompt_list(gen_random_uuid())$$, 'an anonymous caller cannot read prompts', 'permission denied');
set role authenticated;
select test.login('ba_b');
select test.must_fail($$select * from public.ba_video_prompts$$, 'the table is not readable directly', 'permission denied');

\echo '   the migration is safe to run twice'
reset role;
\i supabase/migrations/20270418000100_ba_video_prompts.sql
select test.check((select count(*) from public.ba_video_prompts) = 2, 'running the migration again keeps the saved prompts');
delete from public.ba_video_prompts;
delete from public.ba_research_reports;
delete from public.ba_research_jobs;
