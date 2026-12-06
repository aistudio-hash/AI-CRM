-- =============================================================================
-- Daily Report Submit fix (migration 20270319000100): a draft left for a date no longer blocks Submit, one report per person and day,
-- Work Pending up to 150 words, the Additional Note limited in words only, and the form names the Team Lead the report really goes to.
-- Runs after daily_report_form_test; uses th_wab (Wabastore Sales Team Lead). Creates its own Sales member (sfx_m) and its own two-lead team.
-- Report dates used: 5 to 7 days back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Daily Report Submit fix: drafts continue, one report a day, Work Pending 150 words, the real Team Lead'
reset role;
select set_config('request.jwt.claims', '', false);
-- earlier suites run older copies of these functions again: this migration is applied last, twice (it must be safe to run twice)
\i supabase/migrations/20270319000100_daily_report_submit_fix.sql
\i supabase/migrations/20270319000100_daily_report_submit_fix.sql

create or replace function test.sw(n integer) returns text language sql immutable as $$ select string_agg('word' || g, '  ' || chr(10) || ' ') from generate_series(1, n) g $$;
create or replace function test.sday(n integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date - n $$;
create table if not exists sfx (k text primary key, v uuid);
grant all on sfx to authenticated;
create or replace function test.sfx(p text) returns uuid language sql stable security definer set search_path = '' as $$ select v from public.sfx where k = p $$;
create or replace function test.login_sfx(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', test.sfx(p), 'role', 'authenticated')::text, false) $$;
create or replace function test.wr(p_date date, p_content jsonb) returns jsonb language sql as $$
  select work_report_save(null, 'Daily report', p_date, 'DAILY', p_date, p_date, p_content) $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the word limits'
select private.report_word_limits(test.sw(150), test.sw(150), test.sw(50));
select test.check(true, 'Work Completed 150, Work Pending 150 and an Additional Note of 50 words are accepted (line breaks and double spaces count once)');
select test.must_fail($$select private.report_word_limits(test.sw(10), test.sw(151), null)$$, 'Work Pending with 151 words is refused', 'Work Pending can have at most 150 words .now 151');
select test.must_fail($$select private.report_word_limits(test.sw(151), null, null)$$, 'Work Completed with 151 words is still refused', 'Work Completed can have at most 150 words');
select test.must_fail($$select private.report_word_limits(test.sw(10), null, test.sw(51))$$, 'an Additional Note with 51 words is still refused', 'Additional Note can have at most 50 words');

\echo '   a draft for the date is continued, never duplicated'
select test.create_auth_user('sfx_m', 'sfx.m@amuwa.com', '{"full_name":"SFX Member"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
insert into sfx values ('m', test.id('sfx_m')) on conflict (k) do update set v = excluded.v;
insert into sfx select 'lead', private.direct_lead_of(test.id('sfx_m')) on conflict (k) do update set v = excluded.v;
select test.check(test.sfx('lead') is not null, 'fixtures: the member has a Team Lead');
set role authenticated;
select test.login_sfx('m');
select test.check((select jsonb_array_length(c -> 'reportsTo') = 1 and c #>> '{reportsTo,0,id}' = test.sfx('lead')::text from (select work_reports_context() c) x),
  'the form names the member''s own Team Lead');
-- Submit saves the draft first; here the submission is "refused" (the page was closed): the draft stays
insert into sfx select 'd1', (test.wr(test.sday(5), jsonb_build_object('workCompleted', 'Called four customers')) ->> 'id')::uuid
  on conflict (k) do update set v = excluded.v;
-- the form is opened again and the report is saved as a NEW one: it continues the draft
select test.check((test.wr(test.sday(5), jsonb_build_object('workCompleted', test.sw(12), 'pendingWork', test.sw(150))) ->> 'id')::uuid = test.sfx('d1'),
  'a new report for a date with the member''s draft continues that draft (the same report)');
reset role;
select test.check((select count(*) = 1 and bool_and(content ->> 'workCompleted' = test.sw(12)) from public.work_reports where author_id = test.sfx('m') and report_date = test.sday(5)),
  'one report for that date, holding what was typed last');
set role authenticated;
select test.login_sfx('m');
select test.check((work_report_submit(test.sfx('d1')) ->> 'status') = 'SUBMITTED', 'and Submit works');
reset role;
select test.check((select team_lead_id = test.sfx('lead') and tl_status = 'PENDING' from public.work_reports where id = test.sfx('d1')),
  'the report waits for the member''s own Team Lead (Pending Team Lead Approval)');
set role authenticated;
select test.login_sfx('m');
select test.must_fail($$select test.wr(test.sday(5), jsonb_build_object('workCompleted', test.sw(12)))$$,
  'a new report for a submitted date: a clear message, no second report', 'already submitted your report for .* waiting for approval');
select test.must_fail($$select work_report_save(test.sfx('d1'), 'Daily report', test.sday(5), 'DAILY', test.sday(5), test.sday(5), jsonb_build_object('workCompleted', test.sw(13)))$$,
  'a submitted report cannot be edited by its author', 'already submitted and cannot be edited');
select test.must_fail($$select work_report_review(test.sfx('d1'), 'APPROVED', null)$$, 'the member cannot approve their own report');
-- Work Pending and the Additional Note on save
select test.must_fail($$select test.wr(test.sday(6), jsonb_build_object('workCompleted', test.sw(12), 'pendingWork', test.sw(151)))$$,
  'Work Pending with 151 words is refused on save', 'Work Pending can have at most 150 words');
insert into sfx select 'd2', (test.wr(test.sday(6), jsonb_build_object('workCompleted', test.sw(12),
  'remarks', (select string_agg('implementation', ' ') from generate_series(1, 50)))) ->> 'id')::uuid on conflict (k) do update set v = excluded.v;
select test.check(test.sfx('d2') is not null, 'an Additional Note of 50 long words (749 characters) is accepted: the note is limited in words only');
select test.must_fail($$select test.wr(test.sday(6), jsonb_build_object('workCompleted', test.sw(12), 'remarks', test.sw(51)))$$,
  'an Additional Note with 51 words is refused on save', 'Additional Note can have at most 50 words');
reset role;

\echo '   the Team Lead decides; a returned report is corrected, not duplicated'
set role authenticated;
select test.login_uuid(test.sfx('lead'));
select test.check((work_report_review(test.sfx('d1'), 'REVISION_REQUIRED', 'Name the customers') ->> 'status') = 'REVISION_REQUIRED', 'the Team Lead returns it for correction');
select test.login_sfx('m');
select test.must_fail($$select test.wr(test.sday(5), jsonb_build_object('workCompleted', test.sw(12)))$$,
  'a new report for a returned date points to the returned report', 'sent back for revision');
select work_report_save(test.sfx('d1'), 'Daily report', test.sday(5), 'DAILY', test.sday(5), test.sday(5), jsonb_build_object('workCompleted', test.sw(14)));
select test.check((work_report_submit(test.sfx('d1')) ->> 'status') = 'SUBMITTED', 'the member corrects it and resubmits it');
select test.login_uuid(test.sfx('lead'));
select test.check((work_report_review(test.sfx('d1'), 'APPROVED', null) ->> 'status') = 'PENDING_DEPARTMENT_HEAD', 'the Team Lead approves it: it goes on to the Department Head');
reset role;
select test.check((select tl_status = 'APPROVED' and tl_reviewer_id = test.sfx('lead') and tl_reviewed_at is not null from public.work_reports where id = test.sfx('d1')),
  'the approval is recorded with who and when');

\echo '   a team with two Team Leads: the form names the lead the report goes to'
insert into public.teams (department_id, name) values (test.dept('wabastore'), 'SFX Two Leads') on conflict do nothing;
insert into sfx select 'team', test.team('wabastore', 'SFX Two Leads') on conflict (k) do update set v = excluded.v;
select test.create_auth_user('sfx_l1', 'sfx.l1@amuwa.com', '{"full_name":"SFX Lead One"}', '{}');
select test.create_auth_user('sfx_l2', 'sfx.l2@amuwa.com', '{"full_name":"SFX Lead Two"}', '{}');
select test.create_auth_user('sfx_m2', 'sfx.m2@amuwa.com', '{"full_name":"SFX Member Two"}', '{}');
-- the two leads first, then the member: in one UPDATE the order of the rows decided the result (a trigger gives a member joining a team
-- its SOLE Team Lead, so the member got a lead whenever its row came after exactly one of the two), and the check below failed at random
update public.profiles set department_id = test.dept('wabastore'), team_id = test.sfx('team'), status = 'ACTIVE', role = 'TEAM_HEAD', manager_id = null
 where id in (test.id('sfx_l1'), test.id('sfx_l2'));
update public.profiles set department_id = test.dept('wabastore'), team_id = test.sfx('team'), status = 'ACTIVE', role = 'TEAM_MEMBER', manager_id = null
 where id = test.id('sfx_m2');
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', test.id('sfx_m2'), 'role', 'authenticated')::text, false);
select test.check((select jsonb_array_length(work_reports_context() -> 'reportsTo') = 0),
  'no Team Lead is set for the member of a two-lead team: the form says so (it named both leads before)');
insert into sfx select 'd3', (test.wr(test.sday(7), jsonb_build_object('workCompleted', test.sw(12))) ->> 'id')::uuid on conflict (k) do update set v = excluded.v;
select test.must_fail($$select work_report_submit(test.sfx('d3'))$$, 'and the submission is refused with a clear message', 'not assigned to a Team Lead yet');
reset role;
select test.check((select status = 'DRAFT' and team_lead_id is null from public.work_reports where id = test.sfx('d3')), 'nothing was submitted (the draft stays the member''s own)');
update public.profiles set manager_id = test.id('sfx_l1') where id = test.id('sfx_m2');
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', test.id('sfx_m2'), 'role', 'authenticated')::text, false);
select test.check((select work_reports_context() #>> '{reportsTo,0,id}' = test.id('sfx_l1')::text and jsonb_array_length(work_reports_context() -> 'reportsTo') = 1),
  'once a Team Lead is assigned, the form names that lead only');
select test.check((work_report_submit(test.sfx('d3')) ->> 'status') = 'SUBMITTED', 'and Submit works');
reset role;
select test.check((select team_lead_id = test.id('sfx_l1') from public.work_reports where id = test.sfx('d3')), 'the report goes to the assigned Team Lead, not the other one');
set role authenticated;
select test.login('th_wab');
select test.must_fail($$select work_report_review(test.sfx('d3'), 'APPROVED', null)$$, 'another team''s Team Lead cannot approve it');
reset role;

update public.profiles set status = 'SUSPENDED' where id in (test.id('sfx_l1'), test.id('sfx_l2'), test.id('sfx_m2'));
select set_config('request.jwt.claims', '', false);
\echo '=== DAILY REPORT SUBMIT FIX TESTS PASSED ==='
