-- =============================================================================
-- AI Studio developer management, Phase 7c (migration 20270415002100): the daily report includes the person's ticket work of the day
-- (plan §19; D1: the approval chain is unchanged; D8: the Managing Director reads counts only).
--  - the person's own ticket progress updates of the day join the report: not other people's, not comments, not another day;
--  - a reader on the Developers team reads the reference, the status and the person's note; any other reader only the counts;
--  - nothing else of a ticket is given (no title, no reporter, no internal identifier);
--  - the submission references exactly the updates shown, and an update recorded after the preview makes it ask for a fresh look;
--  - a report of ticket work only may be submitted; an earlier report shows none.
-- Own people and tickets; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 7c: ticket work in the daily report'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415002000_ai_studio_report_helping.sql
\i supabase/migrations/20270415002100_ai_studio_report_tickets.sql
\i supabase/migrations/20270415002100_ai_studio_report_tickets.sql

delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'rt.%@example.com');
delete from dev_bugs where title like 'RT %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'rt.%@example.com');
delete from auth.users where email like 'rt.%@example.com';
delete from test.users where name like 'rt\_%';

create or replace function test.rtmk(p_name text, p_role text, p_team text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rt.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RT ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
-- the Team Lead is not on the Developers team; the two members are; the reporter is in Sales
select test.rtmk('rt_lead', 'TEAM_HEAD', 'ai-studio'), test.rtmk('rt_dev', 'TEAM_MEMBER', 'ai-studio'), test.rtmk('rt_dev2', 'TEAM_MEMBER', 'ai-studio'),
       test.rtmk('rt_rep', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('rt_lead') where id in (test.id('rt_dev'), test.id('rt_dev2'));
insert into dev_team_members (profile_id, is_lead) values (test.id('rt_dev'), false), (test.id('rt_dev2'), false)
  on conflict (profile_id) do update set is_lead = excluded.is_lead;

create or replace function test.rtday() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date - 3 $$;
create or replace function test.rtat(p_time text, p_day integer default 0) returns timestamptz language sql stable as $$
  select ((test.rtday() + p_day) + p_time::time) at time zone 'Asia/Kolkata' $$;
create or replace function test.rtbug(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.dev_bugs where title = p_title $$;
create or replace function test.rtref(p_title text) returns text language sql stable security definer set search_path = '' as $$
  select reference from public.dev_bugs where title = p_title $$;
create or replace function test.rtevent(p_title text, p_who text, p_kind text, p_time text, p_note text, p_from text default null, p_to text default null,
  p_day integer default 0) returns bigint language sql security definer as $$
  insert into public.dev_bug_events (bug_id, actor_id, kind, visibility, note, data, created_at)
  values (test.rtbug(p_title), test.id(p_who), p_kind, 'DEV', p_note,
          jsonb_build_object('statusFrom', p_from, 'statusTo', coalesce(p_to, p_from), 'progressFrom', 10, 'progressTo', 50), test.rtat(p_time, p_day)) returning id $$;
create or replace function test.rtreport() returns uuid language sql security definer as $$
  select id from public.ai_studio_daily_reports where author_id = test.id('rt_dev') and report_date = test.rtday() $$;
create or replace function test.rtsave(p_expected uuid[]) returns jsonb language sql as $$
  select ai_studio_daily_report_save(null, test.rtday(), '{}'::uuid[], 'Fixed the invoice total and checked the discount line on two tickets today',
    'The export ticket', null, null, 'Nothing else', true, p_expected, null) $$;
create or replace function test.rtexpected() returns uuid[] language sql as $$
  select array(select (x #>> '{}')::uuid from jsonb_array_elements(ai_studio_daily_report_preview(test.rtday(), '{}'::uuid[]) -> 'updateIds') x) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.login('rt_rep');
select bug_report(jsonb_build_object('title', 'RT Invoice total is wrong', 'description', 'The invoice total ignores the discount line.', 'clientRequestId', 'rt-key-0001'));
select bug_report(jsonb_build_object('title', 'RT Export misses rows', 'description', 'The export leaves out the last page of rows.', 'clientRequestId', 'rt-key-0002'));
reset role;
select test.rtevent('RT Invoice total is wrong', 'rt_dev', 'PROGRESS', '10:00', 'Found the rounding step that drops the discount.', 'PENDING', 'IN_PROGRESS');
select test.rtevent('RT Invoice total is wrong', 'rt_dev', 'PROGRESS', '12:00', 'Fixed the total and added a test.', 'IN_PROGRESS', 'TESTING');
select test.rtevent('RT Export misses rows', 'rt_dev', 'PROGRESS', '14:00', 'Reproduced with 101 rows.', 'PENDING', 'IN_PROGRESS');
select test.rtevent('RT Export misses rows', 'rt_dev2', 'PROGRESS', '15:00', 'Someone else''s work.', 'IN_PROGRESS');        -- not the person's
select test.rtevent('RT Invoice total is wrong', 'rt_dev', 'COMMENT', '16:00', 'An internal comment.');                      -- not a progress update
select test.rtevent('RT Invoice total is wrong', 'rt_dev', 'PROGRESS', '11:00', 'The day before.', 'PENDING', 'PENDING', -1); -- another day

\echo '   the form'
select test.login('rt_dev');
select test.check((ai_studio_daily_report_options(test.rtday()) ->> 'ticketUpdatesOnDate')::integer = 3, 'the person''s three ticket updates of the day are counted');
select test.check((ai_studio_daily_report_options(test.rtday() - 1) ->> 'ticketUpdatesOnDate')::integer = 1, 'the day before has its own');
select test.check(ai_studio_daily_report_preview(test.rtday(), '{}'::uuid[]) -> 'tickets' @> '{"updates": 3, "tickets": 2, "visible": true}'::jsonb,
  'the preview has them, without any task picked: three updates on two tickets, readable by the developer');
select test.check((select string_agg(x ->> 'reference' || ':' || (x ->> 'statusTo') || ':' || (x ->> 'note'), ' | ' order by o)
                     from jsonb_array_elements(ai_studio_daily_report_preview(test.rtday(), '{}'::uuid[]) -> 'tickets' -> 'entries') with ordinality a(x, o))
                  = test.rtref('RT Invoice total is wrong') || ':IN_PROGRESS:Found the rounding step that drops the discount. | '
                    || test.rtref('RT Invoice total is wrong') || ':TESTING:Fixed the total and added a test. | '
                    || test.rtref('RT Export misses rows') || ':IN_PROGRESS:Reproduced with 101 rows.',
  'each with its reference, the status it moved to and the person''s own note, in order; not another person''s, not a comment, not the day before');
select test.check(not exists (select 1 from jsonb_array_elements(ai_studio_daily_report_preview(test.rtday(), '{}'::uuid[]) -> 'tickets' -> 'entries') x
                               where x ? 'bugId' or x ? 'title' or x::text like '%RT Invoice total%' or x::text like '%RT Rep%'),
  'nothing else of the ticket: no title, no reporter, no internal identifier');
select test.check(jsonb_array_length(ai_studio_daily_report_preview(test.rtday(), '{}'::uuid[]) -> 'updateIds') = 3, 'their identifiers are what the submission compares');

\echo '   the submission'
create temp table rt_expected as select test.rtexpected() as ids;
grant select on rt_expected to authenticated;
reset role;
select test.rtevent('RT Export misses rows', 'rt_dev', 'PROGRESS', '18:00', 'Fixed the paging.', 'IN_PROGRESS', 'TESTING');
select test.login('rt_dev');
select test.must_fail($$select test.rtsave((select ids from rt_expected))$$, 'an update recorded after the preview: look again before submitting', 'CONFLICT: Your tasks were updated');
select test.check((test.rtsave(test.rtexpected()) ->> 'status') = 'PENDING_TL_APPROVAL', 'a report of ticket work only is submitted to the Team Lead, as before');
reset role;
select test.check((select count(*) from ai_studio_report_ticket_events where report_id = test.rtreport()) = 4, 'it references the four updates of the day');
select test.rtevent('RT Export misses rows', 'rt_dev', 'PROGRESS', '20:00', 'Later the same day.', 'TESTING');

\echo '   who reads what'
select test.login('rt_dev');
select test.check(ai_studio_report_get(test.rtreport()) -> 'tickets' @> '{"updates": 4, "tickets": 2, "visible": true}'::jsonb
                  and jsonb_array_length(ai_studio_report_get(test.rtreport()) -> 'tickets' -> 'entries') = 4,
  'the author reads the four updates submitted; a later one does not join it');
select test.login('rt_lead');
select test.check(ai_studio_report_get(test.rtreport()) -> 'tickets' = '{"updates": 4, "tickets": 2, "visible": false, "entries": []}'::jsonb,
  'the Team Lead, not on the Developers team, reads only the counts');
select test.check(ai_studio_report_get(test.rtreport())::text not like '%' || test.rtref('RT Invoice total is wrong') || '%'
                  and ai_studio_report_get(test.rtreport())::text not like '%rounding step%', 'no reference and no note anywhere in what the Team Lead reads');
select test.login('sa');
select test.check(coalesce((ai_studio_report_get(test.rtreport()) -> 'tickets' ->> 'visible')::boolean, false) = false
                  and ai_studio_report_get(test.rtreport())::text not like '%' || test.rtref('RT Export misses rows') || '%',
  'the Managing Director reads counts only (D8)');

\echo '   an older report'
reset role;
insert into ai_studio_daily_reports (author_id, author_name, author_role, report_date, work_completed, status, submitted_at)
values (test.id('rt_dev'), 'RT Dev', 'MEMBER', test.rtday() - 1, 'Finished the first part of the invoice fix and its checks today', 'PENDING_TL_APPROVAL', now());
select test.login('rt_dev');
select test.check(ai_studio_report_get((select id from ai_studio_daily_reports where author_id = test.id('rt_dev') and report_date = test.rtday() - 1)) -> 'tickets'
                  @> '{"updates": 0, "tickets": 0}'::jsonb, 'a report submitted without them shows none (nothing is added afterwards)');

\echo '   access'
reset role;
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_report_ticket_events', 'select')
                  and not has_table_privilege('anon', 'public.ai_studio_report_ticket_events', 'select'), 'the references are read only through the functions');
select test.check(not has_function_privilege('anon', 'private.ai_studio_report_ticket_events(uuid, uuid, date, boolean, timestamptz)', 'execute')
                  and not has_function_privilege('anon', 'private.ai_studio_report_tickets_view(jsonb)', 'execute'), 'not for visitors');
select test.check((select count(*) from dev_bug_events where uid is null) = 0, 'every ticket update has its identifier');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_daily_reports where author_id in (select id from profiles where email like 'rt.%@example.com');
delete from dev_bugs where title like 'RT %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'rt.%@example.com');
delete from auth.users where email like 'rt.%@example.com';
delete from test.users where name like 'rt\_%';
\echo '=== AI STUDIO PHASE 7C REPORT TICKETS TESTS PASSED ==='
