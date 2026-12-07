-- =============================================================================
-- AI Studio developer management, Phase 10a (migration 20270415002800): the session handover on a task (plan §25).
--  - the assignee (or a contributor on the task) leaves a handover: a HANDOVER entry of the history with its structured fields;
--  - a summary and the next step are required; unknown fields, too long text and links that are not http(s) are refused;
--  - the same request key again is done once; the assignee is told when someone else leaves one;
--  - it counts as work of the day for the daily report;
--  - someone not on the task, a completed or a cancelled task, another department: refused.
-- Own people and tasks; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 10a: session handover'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415002800_ai_studio_handover.sql
\i supabase/migrations/20270415002800_ai_studio_handover.sql

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_tasks where title like 'HO %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'HO %');
delete from ai_studio_projects where name like 'HO %';
delete from auth.users where email like 'ho.%@example.com';
delete from test.users where name like 'ho\_%';
select set_config('ai_studio.task_cancel', '', false);

create or replace function test.homk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ho.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'HO ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.homk('ho_lead', 'TEAM_HEAD'), test.homk('ho_mem', 'TEAM_MEMBER'), test.homk('ho_help', 'TEAM_MEMBER'), test.homk('ho_out', 'TEAM_MEMBER');
update profiles set manager_id = test.id('ho_lead') where id in (test.id('ho_mem'), test.id('ho_help'), test.id('ho_out'));
insert into ai_studio_projects (name, code) values ('HO Project', 'HOP');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'HO Project' and u.name in ('ho_lead', 'ho_mem', 'ho_help', 'ho_out');
create or replace function test.hotask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.hoproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'HO Project' $$;
create or replace function test.hoentries(p_task uuid) returns jsonb language sql security definer as $$
  select coalesce(jsonb_agg(jsonb_build_object('author', u.author_name, 'note', u.note, 'details', u.details) order by u.seq), '[]'::jsonb)
    from public.ai_studio_task_updates u where u.task_id = p_task and u.kind = 'HANDOVER' $$;
create or replace function test.hotold(p_who text, p_task uuid) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications where recipient_id = test.id(p_who) and entity_id = p_task and title like 'Handover on %' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

set role authenticated;
select test.login('ho_lead');
select ai_studio_task_create(jsonb_build_object('projectId', test.hoproj(), 'assigneeId', test.id('ho_mem'), 'title', x, 'taskType', 'FEATURE'))
  from unnest(array['HO Main', 'HO Done', 'HO Cancelled']) x;
select ai_studio_task_people_add(test.hotask('HO Main'), test.id('ho_help'), 'CONTRIBUTOR');

\echo '   the assignee leaves a handover'
select test.login('ho_mem');
select test.check(not (ai_studio_task_handover(test.hotask('HO Main'), jsonb_build_object(
          'agent', ' Claude Code ', 'plan', 'Add the export button, then the CSV writer.', 'summary', '  The export button is in place; the CSV writer is half done.  ',
          'done', 'Button and route', 'pending', 'CSV escaping', 'files', 'src/export.ts', 'decisions', 'CSV, not Excel', 'tests', 'npm run typecheck: passed',
          'blockers', '', 'nextStep', 'Finish the escaping of commas and quotes.', 'links', jsonb_build_array('https://example.com/pr/12')), 'ho-req-00001') ->> 'duplicate')::boolean,
                  'a handover with every field');
select test.check(test.hoentries(test.hotask('HO Main')) -> 0 ->> 'note' = 'The export button is in place; the CSV writer is half done.'
                  and test.hoentries(test.hotask('HO Main')) -> 0 -> 'details' ->> 'agent' = 'Claude Code'
                  and test.hoentries(test.hotask('HO Main')) -> 0 -> 'details' -> 'links' = '["https://example.com/pr/12"]'
                  and not (test.hoentries(test.hotask('HO Main')) -> 0 -> 'details' ? 'blockers'),
                  'stored as a HANDOVER entry: trimmed, the summary as its note, an empty field left out');
select test.check((ai_studio_task_handover(test.hotask('HO Main'), '{"summary": "anything at all here", "nextStep": "go"}', 'ho-req-00001') ->> 'duplicate')::boolean
                  and jsonb_array_length(test.hoentries(test.hotask('HO Main'))) = 1, 'the same request key again: done once');
select test.check(exists (select 1 from jsonb_array_elements(ai_studio_task_get(test.hotask('HO Main')) -> 'history') h
                           where h ->> 'kind' = 'HANDOVER' and h -> 'details' ->> 'nextStep' = 'Finish the escaping of commas and quotes.'),
                  'in the task''s history with its fields');
select test.check((select (x ->> 'updatesOnDate')::int from jsonb_array_elements(ai_studio_daily_report_options(private.ai_studio_today()) -> 'tasks') x
                    where x ->> 'title' = 'HO Main') >= 1, 'it counts as work of the day for the daily report');

\echo '   what is checked'
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"nextStep": "Finish it."}'), 'a summary is required', 'Write a summary');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "short"}'), 'ten characters at least', 'Write a summary');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day."}'), 'the next step is required', 'next step');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day.", "nextStep": "Go on.", "reasoning": "x"}'),
                      'no field it does not know (no private reasoning transcript)', 'does not know');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), jsonb_build_object('summary', repeat('x', 2001), 'nextStep', 'Go on.')),
                      'a summary of at most 2000 characters', 'too long');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), jsonb_build_object('summary', 'A real summary of the day.', 'nextStep', 'Go on.', 'agent', repeat('a', 101))),
                      'an agent name of at most 100 characters', 'too long');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day.", "nextStep": "Go on.", "links": ["javascript:alert(1)"]}'),
                      'a link is http or https', 'http');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day.", "nextStep": "Go on.", "tests": 5}'),
                      'text fields are text', 'as text');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'),
                      jsonb_build_object('summary', 'A real summary of the day.', 'nextStep', 'Go on.', 'links', (select jsonb_agg('https://example.com/' || g) from generate_series(1, 11) g))),
                      'at most 10 links', 'at most 10 links');
select test.must_fail(format('select ai_studio_task_handover(%L, %L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day.", "nextStep": "Go on."}', 'bad key!'),
                      'a malformed request key', 'request key');

\echo '   a contributor leaves one: the assignee is told'
select test.login('ho_help');
select ai_studio_task_handover(test.hotask('HO Main'), '{"summary": "Reviewed the CSV writer with Mem.", "nextStep": "Mem fixes the quotes."}');
select test.check(jsonb_array_length(test.hoentries(test.hotask('HO Main'))) = 2 and test.hotold('ho_mem', test.hotask('HO Main')) = 1,
                  'a contributor''s handover; the assignee is told (not for their own)');

\echo '   refused'
select test.login('ho_out');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day.", "nextStep": "Go on."}'),
                      'someone not on the task', 'NOT_FOUND');
reset role;
update ai_studio_tasks set dev_stage = 'DONE' where id = test.hotask('HO Done');
update ai_studio_tasks set status = 'CANCELLED', dev_stage = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Not needed any more' where id = test.hotask('HO Cancelled');
set role authenticated;
select test.login('ho_mem');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Done'), '{"summary": "A real summary of the day.", "nextStep": "Go on."}'),
                      'a completed task', 'CONFLICT');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Cancelled'), '{"summary": "A real summary of the day.", "nextStep": "Go on."}'),
                      'a cancelled task', 'cancelled');
select test.login('tm_a');
select test.must_fail(format('select ai_studio_task_handover(%L, %L)', test.hotask('HO Main'), '{"summary": "A real summary of the day.", "nextStep": "Go on."}'),
                      'another department', 'FORBIDDEN');

reset role;
select set_config('request.jwt.claims', '', false);
select set_config('ai_studio.task_cancel', 'on', false);
delete from notifications where entity_id in (select id from ai_studio_tasks where title like 'HO %');
delete from ai_studio_tasks where title like 'HO %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'HO %');
delete from ai_studio_projects where name like 'HO %';
delete from auth.users where email like 'ho.%@example.com';
delete from test.users where name like 'ho\_%';
select set_config('ai_studio.task_cancel', '', false);
drop function test.homk(text, text);
drop function test.hotask(text);
drop function test.hoproj();
drop function test.hoentries(uuid);
drop function test.hotold(text, uuid);
