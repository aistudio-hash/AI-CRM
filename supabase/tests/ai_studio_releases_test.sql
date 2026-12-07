-- =============================================================================
-- AI Studio developer management, Phase 6a (migration 20270415001700): release records (plan §17, D5).
--  - who reads (whoever sees the project; the tasks named only to a reader who may open them, the others counted), who creates and changes
--    (the Managing Director, the Department Head, the project's lead), who records (they and the person responsible), who approves (the
--    project's lead or the Managing Director; never another Team Lead, a member, the person responsible on their own);
--  - the version unique in the project, the environment, the limits, the request key, the loaded version;
--  - the tasks: same project, a released type, ready for release or deployed, one open release of an environment at a time, removed rows kept;
--    an approved release that changes goes back to Planned;
--  - the stages: approved → deploying → deployed → verified, failed and tried again, rolled back; a note for a failure and a rollback;
--  - the history is append-only; who is told; audit; privileges. What a release does to its tasks is Phase 6b's (ai_studio_release_effects_test.sql).
-- Own people and project; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 6a: release records'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415001700_ai_studio_releases.sql
\i supabase/migrations/20270415001700_ai_studio_releases.sql

delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'RL %');
delete from ai_studio_tasks where title like 'RL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RL %');
delete from ai_studio_projects where name like 'RL %';
delete from auth.users where email like 'rl.%@example.com';
delete from test.users where name like 'rl\_%';

create or replace function test.rlmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rl.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RL ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.rlmk('rl_lead', 'TEAM_HEAD'), test.rlmk('rl_lead2', 'TEAM_HEAD'), test.rlmk('rl_mem', 'TEAM_MEMBER'), test.rlmk('rl_resp', 'TEAM_MEMBER'),
       test.rlmk('rl_out', 'TEAM_MEMBER'), test.rlmk('rl_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('rl_lead') where id in (test.id('rl_mem'), test.id('rl_resp'), test.id('rl_out'));
insert into ai_studio_projects (name, code, lead_id) values ('RL Project', 'RLP', test.id('rl_lead')), ('RL Other', 'RLO', test.id('rl_lead2'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'RL Project' and u.name in ('rl_lead', 'rl_lead2', 'rl_mem', 'rl_resp');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'RL Other' and u.name in ('rl_lead2', 'rl_mem');

create or replace function test.rlproj(p_name text default 'RL Project') returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = p_name $$;
create or replace function test.rlid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.rlstage(p_title text) returns text language sql security definer as $$ select dev_stage from public.ai_studio_tasks where title = p_title $$;
-- a task straight at a stage (the stages are tested in their own phases)
create or replace function test.rlat(p_title text, p_stage text) returns void language sql security definer as $$
  update public.ai_studio_tasks set dev_stage = p_stage where title = p_title $$;
create or replace function test.rlrel(p_version text) returns public.ai_studio_releases language sql security definer as $$
  select * from public.ai_studio_releases where version = p_version and project_id in (select id from public.ai_studio_projects where name like 'RL %') $$;
create or replace function test.rlrid(p_version text) returns uuid language sql security definer as $$ select (test.rlrel(p_version)).id $$;
create or replace function test.rlver(p_version text) returns integer language sql security definer as $$ select (test.rlrel(p_version)).row_version $$;
create or replace function test.rlevents(p_version text, p_kind text) returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_release_events where release_id = test.rlrid(p_version) and kind = p_kind $$;
create or replace function test.rltold(p_who text, p_version text, p_type text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications where recipient_id = test.id(p_who) and entity_id = test.rlrid(p_version) and type = p_type $$;
create or replace function test.rlaudit(p_version text, p_action text) returns integer language sql security definer as $$
  select count(*)::integer from public.audit_logs where entity_id = test.rlrid(p_version) and action = p_action $$;
create or replace function test.rlsave(p jsonb) returns jsonb language sql as $$
  select ai_studio_release_save(jsonb_build_object('projectId', test.rlproj(), 'environment', 'PRODUCTION') || p) $$;
create or replace function test.rlrec(p_version text, p_event text, p jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select ai_studio_release_record(test.rlrid(p_version), jsonb_build_object('event', p_event) || p) $$;
create or replace function test.rlfind(p jsonb, p_version text) returns jsonb language sql as $$
  select x from jsonb_array_elements(p -> 'releases') x where x ->> 'version' = p_version $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- the tasks: two features and a research task, made by the lead and given to the member
select test.login('rl_lead');
select (ai_studio_task_create(jsonb_build_object('projectId', test.rlproj(), 'assigneeId', test.id('rl_mem'), 'title', t.title, 'taskType', t.ty)) ->> 'id') is not null
  from (values ('RL Feature A', 'FEATURE'), ('RL Feature B', 'FEATURE'), ('RL Fix', 'BUG_FIX'), ('RL Research', 'RESEARCH'), ('RL Early', 'FEATURE')) t(title, ty);
select (ai_studio_task_create(jsonb_build_object('projectId', test.rlproj('RL Other'), 'assigneeId', test.id('rl_mem'), 'title', 'RL Elsewhere', 'taskType', 'FEATURE')) ->> 'id') is not null;
reset role;
select set_config('request.jwt.claims', '', false);
select test.rlat('RL Feature A', 'READY_FOR_RELEASE'), test.rlat('RL Feature B', 'READY_FOR_RELEASE'), test.rlat('RL Fix', 'DEPLOYED'),
       test.rlat('RL Research', 'IN_DEVELOPMENT'), test.rlat('RL Early', 'IN_DEVELOPMENT'), test.rlat('RL Elsewhere', 'READY_FOR_RELEASE');

\echo '   creating a release'
select test.login('rl_lead');
select test.check((test.rlsave(('{"version": "1.0.0", "notes": "First release", "responsibleId": "' || test.id('rl_resp') || '", "clientRequestId": "rl-create-0001"}')::jsonb) ->> 'duplicate') = 'false',
  'the project''s lead creates a release');
select test.check((test.rlsave(('{"version": "1.0.0", "responsibleId": "' || test.id('rl_resp') || '", "clientRequestId": "rl-create-0001"}')::jsonb) ->> 'duplicate') = 'true'
              and (select count(*) from ai_studio_releases where project_id = test.rlproj()) = 1,
  'the same request again makes no second release');
select test.must_fail($$select test.rlsave('{"version": "1.0.0"}')$$, 'the version is unique in the project', 'CONFLICT');
select test.must_fail($$select test.rlsave('{"version": "1.0.0 "}')$$, 'whatever its spaces and letter case', 'CONFLICT');
select test.must_fail($$select test.rlsave('{"version": ""}')$$, 'a version is needed', 'VALIDATION_ERROR');
select test.must_fail($$select test.rlsave('{"version": "2.0", "environment": "MARS"}')$$, 'a known environment', 'VALIDATION_ERROR');
select test.must_fail($$select test.rlsave('{"version": "2.0", "plannedDate": "soon"}')$$, 'a planned date is a date', 'VALIDATION_ERROR');
select test.must_fail($$select test.rlsave(('{"version": "2.0", "responsibleId": "' || test.id('rl_out') || '"}')::jsonb)$$, 'the person responsible works on the project', 'VALIDATION_ERROR');
select test.must_fail($$select test.rlsave(('{"version": "2.0", "responsibleId": "' || test.id('rl_sales') || '"}')::jsonb)$$, 'never someone of another department', 'VALIDATION_ERROR');
select test.check(test.rltold('rl_resp', '1.0.0', 'AI_STUDIO_RELEASE_RESPONSIBLE') = 1, 'the person responsible is told once');
select test.check(test.rlaudit('1.0.0', 'AI_STUDIO_RELEASE_CREATED') = 1 and test.rlevents('1.0.0', 'CREATED') = 1, 'audited, and in its history');
select test.check((test.rlsave('{"version": "0.9-test", "environment": "TESTING"}') -> 'responsible' ->> 'id')::uuid = test.id('rl_lead'),
  'without a person responsible, the creator is');

select test.login('rl_lead2');
select test.must_fail($$select test.rlsave('{"version": "3.0"}')$$, 'another Team Lead on the project does not create its releases', 'FORBIDDEN');
select test.login('rl_resp');
select test.must_fail($$select test.rlsave('{"version": "3.0"}')$$, 'nor a member', 'FORBIDDEN');
select test.must_fail($$select ai_studio_release_save(jsonb_build_object('id', test.rlrid('1.0.0'), 'version', '1.0.1', 'environment', 'PRODUCTION'))$$,
  'the person responsible does not change its details', 'FORBIDDEN');
select test.login('rl_sales');
select test.must_fail($$select test.rlsave('{"version": "3.0"}')$$, 'another department is refused', 'FORBIDDEN');
select test.must_fail($$select ai_studio_releases(test.rlproj())$$, 'and reads nothing', 'FORBIDDEN');
select test.login('rl_out');
select test.must_fail($$select ai_studio_releases(test.rlproj())$$, 'someone not on the project does not see its releases', 'NOT_FOUND');

\echo '   reading'
select test.login('rl_mem');
select test.check(test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'status' = 'PLANNED'
              and not (ai_studio_releases(test.rlproj()) ->> 'canCreate')::boolean
              and not (test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'canRecord')::boolean,
  'a member on the project reads the releases, and may not record them');
select test.check((select string_agg(x ->> 'title', ',' order by x ->> 'title') from jsonb_array_elements(ai_studio_releases(test.rlproj()) -> 'candidates') x)
                = 'RL Feature A,RL Feature B,RL Fix',
  'the tasks that could go in: released types, ready for release or deployed (not research, not in development)');
select test.login('rl_resp');
select test.check((test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'canRecord')::boolean
              and (test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'canChangeItems')::boolean
              and not (test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'canEdit')::boolean
              and not (test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'canApprove')::boolean,
  'the person responsible records it and changes its tasks; never its details, never the approval');
select test.check(jsonb_array_length(ai_studio_releases(test.rlproj()) -> 'candidates') = 0,
  'they are offered only the tasks they may open (none here)');

\echo '   the tasks of a release'
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Feature A'))$$,
  'the person responsible adds only a task they may open', 'NOT_FOUND');
select test.login('rl_lead');
select test.check(jsonb_array_length(ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Feature A')) -> 'items') = 1, 'the lead adds a task ready for release');
select test.check((ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Feature A')) ->> 'duplicate')::boolean
              and (select count(*) from ai_studio_release_items where release_id = test.rlrid('1.0.0')) = 1, 'adding it again adds nothing');
select test.check(jsonb_array_length(ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Fix'), test.rlver('1.0.0')) -> 'items') = 2,
  'and one already deployed (a deployment recorded before releases existed)');
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Feature B'), 1)$$, 'a stale screen is refused', 'CONFLICT');
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Early'))$$, 'a task still in development is refused', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Research'))$$, 'a type that is not released is refused', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Elsewhere'))$$, 'a task of another project is refused', 'VALIDATION_ERROR');
select test.check(jsonb_array_length(ai_studio_release_item_add(test.rlrid('0.9-test'), test.rlid('RL Feature A')) -> 'items') = 1,
  'a task may be in an open release of another environment');
select test.check(test.rlsave('{"version": "1.0.1"}') ->> 'status' = 'PLANNED', 'a second production release');
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.1'), test.rlid('RL Feature A'))$$,
  'but in one open release of the same environment at a time', 'CONFLICT');
select test.check(jsonb_array_length(ai_studio_release_item_remove(test.rlrid('0.9-test'), test.rlid('RL Feature A')) -> 'items') = 0, 'the lead removes a task');
select test.check((select removed_at is not null and removed_by = test.id('rl_lead') from ai_studio_release_items
                    where release_id = test.rlrid('0.9-test') and task_id = test.rlid('RL Feature A')),
  'its row is kept, with who removed it');
select test.must_fail($$select ai_studio_release_item_remove(test.rlrid('0.9-test'), test.rlid('RL Feature A'))$$, 'a task not in it is not found', 'NOT_FOUND');
select test.check(test.rlevents('1.0.0', 'ITEM_ADDED') = 2 and test.rlevents('0.9-test', 'ITEM_REMOVED') = 1, 'each change is in the history');

\echo '   the person responsible, and the hidden tasks'
select test.login('rl_resp');
select test.check(jsonb_array_length(test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') -> 'items') = 0
              and (test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') ->> 'hiddenItems')::integer = 2,
  'the tasks a reader may not open are counted, never named');
select test.check((select count(*) from jsonb_array_elements(test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') -> 'events') e
                    where e ->> 'kind' = 'ITEM_ADDED' and e ->> 'taskKey' is null) = 2,
  'nor named in the history');
select test.login('rl_mem');
select test.check((select string_agg(x ->> 'title', ',' order by x ->> 'title') from jsonb_array_elements(test.rlfind(ai_studio_releases(test.rlproj()), '1.0.0') -> 'items') x)
                = 'RL Feature A,RL Fix', 'the assignee reads their tasks in it');

\echo '   approval (D5)'
select test.login('rl_resp');
select test.must_fail($$select test.rlrec('1.0.0', 'APPROVED')$$, 'the person responsible does not approve', 'FORBIDDEN');
select test.must_fail($$select test.rlrec('1.0.0', 'ATTEMPTED')$$, 'nor deploys before the approval', 'CONFLICT');
select test.login('rl_lead2');
select test.must_fail($$select test.rlrec('1.0.0', 'APPROVED')$$, 'another Team Lead does not approve', 'FORBIDDEN');
select test.login('rl_mem');
select test.must_fail($$select test.rlrec('1.0.0', 'APPROVED')$$, 'nor a member', 'FORBIDDEN');
select test.login('rl_lead');
select test.must_fail($$select test.rlrec('1.0.1', 'APPROVED')$$, 'a release with no task is not approved', 'VALIDATION_ERROR');
select test.must_fail($$select test.rlrec('1.0.0', 'LAUNCHED')$$, 'an unknown event is refused', 'VALIDATION_ERROR');
select test.check(test.rlrec('1.0.0', 'APPROVED', jsonb_build_object('expectedVersion', test.rlver('1.0.0'))) ->> 'status' = 'APPROVED'
              and (test.rlrel('1.0.0')).approved_by = test.id('rl_lead'),
  'the project''s lead approves it, and is kept as the approver');
select test.check(test.rltold('rl_resp', '1.0.0', 'AI_STUDIO_RELEASE_APPROVED') = 1, 'the person responsible is told');
select test.must_fail($$select test.rlrec('1.0.0', 'APPROVED')$$, 'an approved release is not approved again', 'CONFLICT');
-- a change after the approval: back to Planned
select test.check(ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Feature B')) ->> 'status' = 'PLANNED'
              and (test.rlrel('1.0.0')).approved_by is null and test.rlevents('1.0.0', 'APPROVAL_WITHDRAWN') = 1,
  'a task added after the approval sends it back to Planned');
select test.check(test.rlrec('1.0.0', 'APPROVED') ->> 'status' = 'APPROVED', 'approved again');
select test.check(ai_studio_release_save(jsonb_build_object('id', test.rlrid('1.0.0'), 'version', '1.0.0', 'environment', 'PRODUCTION',
                    'notes', 'First release, with the fix', 'responsibleId', test.id('rl_resp'))) ->> 'status' = 'PLANNED',
  'a change of its details after the approval does too');
select test.must_fail($$select ai_studio_release_save(jsonb_build_object('id', test.rlrid('1.0.0'), 'version', '1.0.0', 'environment', 'PRODUCTION', 'expectedVersion', 1))$$,
  'a change from a stale screen is refused', 'CONFLICT');
select test.must_fail($$select ai_studio_release_save(jsonb_build_object('id', test.rlrid('1.0.0'), 'version', '1.0.1', 'environment', 'PRODUCTION'))$$,
  'renaming it to another release''s version is refused', 'CONFLICT');
reset role;
select set_config('request.jwt.claims', '', false);
select test.login('sa');
select test.check(test.rlrec('1.0.0', 'APPROVED') ->> 'status' = 'APPROVED' and (test.rlrel('1.0.0')).approved_by = test.id('sa'),
  'the Managing Director approves too');

\echo '   deploying, failing, verifying, rolling back'
select test.login('rl_resp');
select test.must_fail($$select test.rlrec('1.0.0', 'SUCCEEDED')$$, 'success before the attempt is refused', 'CONFLICT');
select test.check(test.rlrec('1.0.0', 'ATTEMPTED', '{"clientRequestId": "rl-attempt-0001"}') ->> 'status' = 'DEPLOYING', 'the person responsible records the attempt');
select test.check((test.rlrec('1.0.0', 'ATTEMPTED', '{"clientRequestId": "rl-attempt-0001"}') ->> 'duplicate')::boolean
              and test.rlevents('1.0.0', 'ATTEMPTED') = 1, 'the same request again records nothing more');
select test.must_fail($$select test.rlrec('1.0.0', 'FAILED')$$, 'a failure says what happened', 'VALIDATION_ERROR');
select test.check(test.rlrec('1.0.0', 'FAILED', '{"note": "The build did not start"}') ->> 'status' = 'FAILED', 'a failure is recorded');
select test.check(test.rltold('rl_lead', '1.0.0', 'AI_STUDIO_RELEASE_PROBLEM') = 1, 'the project''s lead is told');
select test.must_fail($$select ai_studio_release_item_add(test.rlrid('1.0.0'), test.rlid('RL Feature B'))$$, 'no task changes after the attempt', 'CONFLICT');
select test.check(test.rlrec('1.0.0', 'ATTEMPTED') ->> 'status' = 'DEPLOYING', 'and tried again');
select test.must_fail($$select test.rlrec('1.0.0', 'SUCCEEDED', '{"deployedAt": "2001-01-01T10:00:00Z"}')$$, 'a deployment time long ago is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.rlrec('1.0.0', 'VERIFIED')$$, 'verified only once deployed', 'CONFLICT');
select test.check(test.rlrec('1.0.0', 'SUCCEEDED', jsonb_build_object('deployedAt', (now() - interval '1 hour')::text)) ->> 'status' = 'DEPLOYED'
              and (test.rlrel('1.0.0')).deployed_by = test.id('rl_resp')
              and (test.rlrel('1.0.0')).deployed_at between now() - interval '61 minutes' and now() - interval '59 minutes',
  'deployed, with who recorded it and when it was deployed');
select test.check(test.rlstage('RL Fix') = 'DEPLOYED',
  'a task already deployed stays (what a release does to its tasks: ai_studio_release_effects_test.sql, 20270415001800)');
select test.check(test.rlrec('1.0.0', 'VERIFICATION_PENDING', '{"note": "Waiting for the morning check"}') ->> 'status' = 'DEPLOYED', 'verification pending is a note');
select test.check(test.rlrec('1.0.0', 'VERIFIED') ->> 'status' = 'VERIFIED' and (test.rlrel('1.0.0')).verified_by = test.id('rl_resp'), 'verified, and by whom');
select test.must_fail($$select test.rlrec('1.0.0', 'ROLLED_BACK')$$, 'a rollback says why', 'VALIDATION_ERROR');
select test.check(test.rlrec('1.0.0', 'ROLLED_BACK', '{"note": "Logins failed after the release", "rollbackReference": "deploy 41 restored"}') ->> 'status' = 'ROLLED_BACK'
              and (test.rlrel('1.0.0')).rollback_reference = 'deploy 41 restored', 'rolled back, with the reference');
select test.must_fail($$select test.rlrec('1.0.0', 'ATTEMPTED')$$, 'a rolled back release is finished', 'CONFLICT');
select test.login('rl_lead');
select test.check(jsonb_array_length(ai_studio_release_item_add(test.rlrid('1.0.1'), test.rlid('RL Feature A')) -> 'items') = 1,
  'its tasks may go in a new release of the same environment');
select test.check(test.rlaudit('1.0.0', 'AI_STUDIO_RELEASE_RECORDED') = 10, 'every step is audited');

\echo '   the history stays as it was written'
create or replace function test.rltouch(p_op text) returns void language plpgsql security definer as $$
begin
  if p_op = 'update' then update public.ai_studio_release_events set note = 'changed' where release_id = test.rlrid('1.0.0');
  else delete from public.ai_studio_release_events where release_id = test.rlrid('1.0.0'); end if;
end $$;
grant execute on function test.rltouch(text) to authenticated;
select test.login('rl_lead');
select test.must_fail($$select test.rltouch('update')$$, 'a history line is never changed, even by a definer function', 'CONFLICT');
select test.must_fail($$select test.rltouch('delete')$$, 'nor deleted', 'CONFLICT');

\echo '   privileges'
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_releases', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_release_items', 'select')
              and not has_table_privilege('authenticated', 'public.ai_studio_release_events', 'select')
              and not has_table_privilege('anon', 'public.ai_studio_releases', 'select'),
  'the tables are not read directly');
select test.check(not has_function_privilege('anon', 'public.ai_studio_releases(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_release_record(uuid, jsonb)', 'execute')
              and has_function_privilege('authenticated', 'public.ai_studio_release_save(jsonb)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_release_json(public.ai_studio_releases)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_release_can_approve(uuid)', 'execute'),
  'nothing is callable without signing in; the helpers not at all');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_releases where project_id in (select id from ai_studio_projects where name like 'RL %');
delete from ai_studio_tasks where title like 'RL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'RL %');
delete from ai_studio_projects where name like 'RL %';
delete from auth.users where email like 'rl.%@example.com';
delete from test.users where name like 'rl\_%';
\echo '=== AI STUDIO PHASE 6A RELEASE TESTS PASSED ==='
