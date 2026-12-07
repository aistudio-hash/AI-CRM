-- =============================================================================
-- AI Studio developer management, Phase 6b (migration 20270415001800): what a Production release does to its tasks, and "Release verified"
-- in the definition of done (plan §17, D5).
--  - a Production release recorded as deployed marks its tasks waiting in Ready for release as Deployed (history with the release, audit,
--    the assignee told); a failure, an attempt, another environment move nothing; a task already deployed is left as it is;
--  - a rollback sends back only the tasks this release marked deployed, never one another deployed Production release still holds, never a
--    completed task;
--  - "Release verified" for a type that needs a release (none for a type that does not), with what it waits for;
--  - the approver's plain move to Deployed is unchanged; the helpers are not callable.
-- Own people and project; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 6b: release effects'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415001800_ai_studio_release_effects.sql
\i supabase/migrations/20270415001800_ai_studio_release_effects.sql

delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'RX %');
delete from ai_studio_tasks where title like 'RX %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RX %');
delete from ai_studio_projects where name like 'RX %';
delete from auth.users where email like 'rx.%@example.com';
delete from test.users where name like 'rx\_%';

create or replace function test.rxmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rx.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RX ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.rxmk('rx_lead', 'TEAM_HEAD'), test.rxmk('rx_mem', 'TEAM_MEMBER');
update profiles set manager_id = test.id('rx_lead') where id = test.id('rx_mem');
insert into ai_studio_projects (name, code, lead_id) values ('RX Project', 'RXP', test.id('rx_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'RX Project' and u.name in ('rx_lead', 'rx_mem');

create or replace function test.rxproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'RX Project' $$;
create or replace function test.rxid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.rxstage(p_title text) returns text language sql security definer as $$ select dev_stage from public.ai_studio_tasks where title = p_title $$;
create or replace function test.rxat(p_title text, p_stage text) returns void language sql security definer as $$
  update public.ai_studio_tasks set dev_stage = p_stage where title = p_title $$;
create or replace function test.rxrid(p_version text) returns uuid language sql security definer as $$
  select id from public.ai_studio_releases where version = p_version and project_id = test.rxproj() $$;
-- the stage lines a release wrote on a task
create or replace function test.rxlines(p_title text, p_version text, p_to text) returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_task_updates
   where task_id = test.rxid(p_title) and kind = 'STAGE' and stage_to = p_to and details ->> 'releaseId' = test.rxrid(p_version)::text $$;
create or replace function test.rxtold(p_title text, p_prefix text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications
   where recipient_id = test.id('rx_mem') and entity_id = test.rxid(p_title) and type = 'AI_STUDIO_TASK_STAGE' and title like p_prefix || '%' $$;
create or replace function test.rxaudit(p_title text) returns integer language sql security definer as $$
  select count(*)::integer from public.audit_logs where entity_id = test.rxid(p_title) and action = 'AI_STUDIO_TASK_STAGE_CHANGED' and metadata ? 'releaseId' $$;
-- a release of the given tasks, approved (one statement each, so every step sees the one before)
create or replace function test.rxplan(p_version text, p_env text, p_tasks text[]) returns void language plpgsql as $$
declare v_id uuid; v_t text;
begin
  v_id := (ai_studio_release_save(jsonb_build_object('projectId', test.rxproj(), 'version', p_version, 'environment', p_env)) ->> 'id')::uuid;
  foreach v_t in array p_tasks loop perform ai_studio_release_item_add(v_id, test.rxid(v_t)); end loop;
  perform ai_studio_release_record(v_id, '{"event": "APPROVED"}');
end $$;
create or replace function test.rxrec(p_version text, p_event text, p jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select ai_studio_release_record(test.rxrid(p_version), jsonb_build_object('event', p_event) || p) $$;
-- the definition-of-done line of a task, as its assignee reads it
create or replace function test.rxcheck(p_title text, p_key text) returns jsonb language sql as $$
  select x from jsonb_array_elements(ai_studio_task_signoff(test.rxid(p_title)) -> 'checks') x where x ->> 'key' = p_key $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.login('rx_lead');
select (ai_studio_task_create(jsonb_build_object('projectId', test.rxproj(), 'assigneeId', test.id('rx_mem'), 'title', t.title, 'taskType', t.ty)) ->> 'id') is not null
  from (values ('RX Feature A', 'FEATURE'), ('RX Feature B', 'FEATURE'), ('RX Already', 'FEATURE'), ('RX Plain', 'FEATURE'), ('RX Kept', 'FEATURE'),
               ('RX Finished', 'FEATURE'), ('RX Research', 'RESEARCH')) t(title, ty);
reset role;
select set_config('request.jwt.claims', '', false);
select test.rxat('RX Feature A', 'READY_FOR_RELEASE'), test.rxat('RX Feature B', 'READY_FOR_RELEASE'), test.rxat('RX Already', 'DEPLOYED'),
       test.rxat('RX Plain', 'READY_FOR_RELEASE'), test.rxat('RX Kept', 'READY_FOR_RELEASE'), test.rxat('RX Finished', 'READY_FOR_RELEASE'),
       test.rxat('RX Research', 'IN_DEVELOPMENT');

\echo '   the definition of done before any release'
select test.login('rx_mem');
select test.check((test.rxcheck('RX Feature A', 'VERIFIED') ->> 'ok')::boolean is false
              and test.rxcheck('RX Feature A', 'VERIFIED') ->> 'detail' = 'No Production release with this task is deployed yet.'
              and test.rxcheck('RX Feature A', 'VERIFIED') ->> 'label' = 'Release verified',
  'a feature needs a verified release, and says so');
select test.check(test.rxcheck('RX Research', 'VERIFIED') is null and test.rxcheck('RX Research', 'DEPLOYED') is null, 'research needs no release');

\echo '   another environment moves nothing'
select test.login('rx_lead');
select test.rxplan('rx-staging-1', 'STAGING', array['RX Feature A']);
select test.rxrec('rx-staging-1', 'ATTEMPTED');
select test.check((test.rxrec('rx-staging-1', 'SUCCEEDED') -> 'items' -> 0 ->> 'devStage') = 'READY_FOR_RELEASE', 'a Staging release deployed: the task waits');
select test.rxrec('rx-staging-1', 'VERIFIED');
select test.login('rx_mem');
select test.check((test.rxcheck('RX Feature A', 'VERIFIED') ->> 'ok')::boolean is false, 'and a verified Staging release does not count');

\echo '   a Production release'
select test.login('rx_lead');
select test.rxplan('rx-prod-1', 'PRODUCTION', array['RX Feature A', 'RX Feature B', 'RX Already', 'RX Finished']);
select test.rxrec('rx-prod-1', 'ATTEMPTED');
select test.check(test.rxstage('RX Feature A') = 'READY_FOR_RELEASE', 'a deployment started moves nothing');
select test.rxrec('rx-prod-1', 'FAILED', '{"note": "The build broke"}');
select test.check(test.rxstage('RX Feature A') = 'READY_FOR_RELEASE', 'a failure moves nothing');
select test.rxrec('rx-prod-1', 'ATTEMPTED');
select test.check((select string_agg(x ->> 'devStage', ',' order by x ->> 'title')
                     from jsonb_array_elements(test.rxrec('rx-prod-1', 'SUCCEEDED', '{"clientRequestId": "rx-deployed-01"}') -> 'items') x)
                  = 'DEPLOYED,DEPLOYED,DEPLOYED,DEPLOYED',
  'deployed: its tasks are Deployed, in the answer too');
select test.check((test.rxrec('rx-prod-1', 'SUCCEEDED', '{"clientRequestId": "rx-deployed-01"}') ->> 'duplicate')::boolean, 'the same request again');
select test.check(test.rxlines('RX Feature A', 'rx-prod-1', 'DEPLOYED') = 1 and test.rxlines('RX Feature B', 'rx-prod-1', 'DEPLOYED') = 1,
  'one stage line each, naming the release');
select test.check(test.rxlines('RX Already', 'rx-prod-1', 'DEPLOYED') = 0, 'a task already deployed is left as it is');
select test.check((select author_id = test.id('rx_lead') and stage_from = 'READY_FOR_RELEASE' and note = 'Deployed with release rx-prod-1 (Production).'
                     from ai_studio_task_updates where task_id = test.rxid('RX Feature A') and details ->> 'releaseId' = test.rxrid('rx-prod-1')::text),
  'by whoever recorded it, from Ready for release, with the release in the note');
select test.check((select status = 'IN_PROGRESS' and stage_changed_at is not null and version > 1 from ai_studio_tasks where id = test.rxid('RX Feature A')),
  'the status follows the stage and the version moves on');
select test.check(test.rxtold('RX Feature A', 'Deployed:') = 1 and test.rxtold('RX Already', 'Deployed:') = 0, 'the assignee is told once, for the tasks that moved');
select test.check(test.rxaudit('RX Feature A') = 1, 'on the audit trail');

\echo '   verified'
select test.login('rx_mem');
select test.check((test.rxcheck('RX Feature A', 'DEPLOYED') ->> 'ok')::boolean and (test.rxcheck('RX Feature A', 'VERIFIED') ->> 'ok')::boolean is false
              and test.rxcheck('RX Feature A', 'VERIFIED') ->> 'detail' = 'Release rx-prod-1 waits for its verification.',
  'deployed, waiting for the verification');
select test.login('rx_lead');
select test.rxrec('rx-prod-1', 'VERIFIED');
select test.login('rx_mem');
select test.check((test.rxcheck('RX Feature A', 'VERIFIED') ->> 'ok')::boolean and test.rxcheck('RX Feature A', 'VERIFIED') ->> 'detail' = 'Verified in release rx-prod-1.',
  'verified: the check holds');
-- the work goes back to development and returns: the earlier verification no longer counts
reset role;
insert into ai_studio_task_updates (task_id, author_id, kind, status, progress, stage_from, stage_to)
select id, test.id('rx_lead'), 'STAGE', status, progress, 'DEPLOYED', 'IN_DEVELOPMENT' from ai_studio_tasks where title = 'RX Feature B';
select test.login('rx_mem');
select test.check((test.rxcheck('RX Feature B', 'VERIFIED') ->> 'ok')::boolean is false
              and test.rxcheck('RX Feature B', 'VERIFIED') ->> 'detail' = 'Release rx-prod-1 was verified before the work went back to development.',
  'a verification before the work went back does not count');

\echo '   rolled back'
reset role;
select test.rxat('RX Finished', 'DONE');
select test.login('rx_lead');
select test.rxrec('rx-prod-1', 'ROLLED_BACK', '{"note": "Sign in failed for some users"}');
select test.check(test.rxstage('RX Feature A') = 'READY_FOR_RELEASE' and test.rxstage('RX Feature B') = 'READY_FOR_RELEASE',
  'the tasks it marked deployed go back to Ready for release');
select test.check(test.rxstage('RX Already') = 'DEPLOYED', 'a task it did not mark deployed stays');
select test.check(test.rxstage('RX Finished') = 'DONE', 'a completed task is not reopened');
select test.check(test.rxlines('RX Feature A', 'rx-prod-1', 'READY_FOR_RELEASE') = 1
              and (select note from ai_studio_task_updates where task_id = test.rxid('RX Feature A') and stage_to = 'READY_FOR_RELEASE'
                     and details ->> 'releaseId' = test.rxrid('rx-prod-1')::text) = 'Release rx-prod-1 (Production) was rolled back: Sign in failed for some users',
  'in the history, with what happened');
select test.check(test.rxtold('RX Feature A', 'Rolled back:') = 1 and test.rxaudit('RX Feature A') = 2, 'the assignee is told; audited');
select test.login('rx_mem');
select test.check((test.rxcheck('RX Feature A', 'VERIFIED') ->> 'ok')::boolean is false, 'a rolled back release no longer counts');

\echo '   a rollback never takes a task another deployed release holds'
select test.login('rx_lead');
select test.rxplan('rx-prod-2', 'PRODUCTION', array['RX Kept']);
select test.rxrec('rx-prod-2', 'ATTEMPTED');
select test.rxrec('rx-prod-2', 'SUCCEEDED');
select test.check(test.rxstage('RX Kept') = 'DEPLOYED', 'deployed by the second release');
select test.rxplan('rx-prod-3', 'PRODUCTION', array['RX Kept']);
select test.rxrec('rx-prod-3', 'ATTEMPTED');
select test.rxrec('rx-prod-3', 'SUCCEEDED');
select test.rxrec('rx-prod-2', 'ROLLED_BACK', '{"note": "Superseded by the third release"}');
select test.check(test.rxstage('RX Kept') = 'DEPLOYED', 'the third release still holds it: it stays deployed');
select test.rxrec('rx-prod-3', 'ROLLED_BACK', '{"note": "Rolled back as well"}');
select test.check(test.rxstage('RX Kept') = 'DEPLOYED', 'nor does the third release take back what it did not mark deployed');
select test.login('rx_mem');
select test.check((test.rxcheck('RX Kept', 'VERIFIED') ->> 'ok')::boolean is false, 'and nothing verifies it');

\echo '   a Staging rollback moves nothing; the plain move is as before'
select test.login('rx_lead');
select test.rxplan('rx-staging-2', 'STAGING', array['RX Plain']);
select test.rxrec('rx-staging-2', 'ATTEMPTED');
select test.rxrec('rx-staging-2', 'SUCCEEDED');
select test.rxrec('rx-staging-2', 'ROLLED_BACK', '{"note": "Not needed on staging"}');
select test.check(test.rxstage('RX Plain') = 'READY_FOR_RELEASE', 'a Staging release moves nothing either way');
select test.check(ai_studio_task_move(test.rxid('RX Plain'), 'DEPLOYED') ->> 'devStage' = 'DEPLOYED', 'the approver still marks a task deployed by hand');
select test.login('rx_mem');
select test.check((test.rxcheck('RX Plain', 'DEPLOYED') ->> 'ok')::boolean and (test.rxcheck('RX Plain', 'VERIFIED') ->> 'ok')::boolean is false,
  'but it is not verified without a Production release');

\echo '   access'
reset role;
select test.check(not has_function_privilege('authenticated', 'private.ai_studio_task_release(uuid, timestamptz)', 'execute')
              and not has_function_privilege('authenticated', 'private.tg_ai_studio_release_effects()', 'execute')
              and not has_function_privilege('anon', 'private.ai_studio_done_checks(public.ai_studio_tasks, public.ai_studio_task_reviews)', 'execute'),
  'the helpers are not callable');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'RX %');
delete from ai_studio_tasks where title like 'RX %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RX %');
delete from ai_studio_projects where name like 'RX %';
delete from auth.users where email like 'rx.%@example.com';
delete from test.users where name like 'rx\_%';
\echo '=== AI STUDIO PHASE 6B RELEASE EFFECTS TESTS PASSED ==='
