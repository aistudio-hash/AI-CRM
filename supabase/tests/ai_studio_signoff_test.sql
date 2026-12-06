-- =============================================================================
-- AI Studio developer management, Phase 5d (migration 20270414001600): the QA decision, the completion approval, the definition of done
-- (plan §16.4, §16.5, §9.2; D4).
--  - the QA decision: who (a QA reviewer on the task or its approver, never the assignee), when (in Testing), what approval needs (a result,
--    every required case passed or not applicable, every criterion met), more testing (stays), returned (back to development, the code
--    approval no longer applies), the request key;
--  - the completion: the assignee asks at the last stage with the summary, the documentation answer and the limitations; the approver
--    (never the assignee) approves it only under the definition of done, asks for changes or returns it; a newer request supersedes; a
--    request made before the work went back does not count; a type without an approver completes on the request;
--  - the moves: Done is never a plain move of a typed task, Testing is left through QA; every other move as before (the 5a body compared);
--    the progress form does not complete a typed task;
--  - reading (whoever may open the task), the QA reviewers told on Testing, history, audit, notices, privileges.
-- Own people and project; removed at the end. The type rule changed for a check is put back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 5d: QA decision, completion, definition of done'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001600_ai_studio_signoff.sql
\i supabase/migrations/20270414001600_ai_studio_signoff.sql

delete from ai_studio_tasks where title like 'SO %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'SO %');
delete from ai_studio_projects where name like 'SO %';
delete from auth.users where email like 'so.%@example.com';
delete from test.users where name like 'so\_%';
select needs_approval as so_docs_approval from ai_studio_task_type_rules where task_type = 'DOCUMENTATION' \gset

create or replace function test.somk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'so.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SO ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.somk('so_lead', 'TEAM_HEAD'), test.somk('so_lead2', 'TEAM_HEAD'), test.somk('so_mem', 'TEAM_MEMBER'), test.somk('so_qa', 'TEAM_MEMBER'),
       test.somk('so_other', 'TEAM_MEMBER'), test.somk('so_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('so_lead') where id in (test.id('so_mem'), test.id('so_qa'), test.id('so_other'));
insert into ai_studio_projects (name, code, lead_id) values ('SO Project', 'SOP', test.id('so_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'SO Project' and u.name in ('so_lead', 'so_lead2', 'so_mem', 'so_qa', 'so_other');
create or replace function test.soproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'SO Project' $$;
create or replace function test.sotask(p_title text) returns public.ai_studio_tasks language sql security definer as $$ select * from public.ai_studio_tasks where title = p_title $$;
create or replace function test.soid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.sover(p_title text) returns integer language sql security definer as $$ select version from public.ai_studio_tasks where title = p_title $$;
create or replace function test.sostage(p_title text) returns text language sql security definer as $$ select dev_stage from public.ai_studio_tasks where title = p_title $$;
create or replace function test.sonew(p_title text, p_type text, p_criteria jsonb default null) returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.soproj(), 'assigneeId', test.id('so_mem'), 'title', p_title, 'taskType', p_type)
                                || case when p_criteria is null then '{}'::jsonb else jsonb_build_object('acceptanceCriteria', p_criteria) end) ->> 'id')::uuid $$;
create or replace function test.sonext(p_title text) returns text language sql security definer as $$
  select coalesce(string_agg((x ->> 'stage') || case when (x ->> 'back')::boolean then '<' else '' end, ',' order by x ->> 'stage'), '')
    from jsonb_array_elements(private.ai_studio_next_stages(test.sotask(p_title))) x $$;
create or replace function test.sotold(p_who text, p_title text, p_type text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications where recipient_id = test.id(p_who) and entity_id = test.soid(p_title) and type = p_type $$;
create or replace function test.soaudit(p_title text, p_action text) returns integer language sql security definer as $$
  select count(*)::integer from public.audit_logs where entity_id = test.soid(p_title) and action = p_action $$;
create or replace function test.soround(p_title text, p_kind text, p_round integer) returns public.ai_studio_task_reviews language sql security definer as $$
  select * from public.ai_studio_task_reviews where task_id = test.soid(p_title) and kind = p_kind and round = p_round $$;
create or replace function test.socheck(p jsonb, p_key text) returns boolean language sql as $$
  select (x ->> 'ok')::boolean from jsonb_array_elements(p -> 'checks') x where x ->> 'key' = p_key $$;
create or replace function test.sokeys(p jsonb) returns text language sql as $$
  select string_agg(x ->> 'key', ',' order by n) from jsonb_array_elements(p -> 'checks') with ordinality a(x, n) $$;
create or replace function test.socase(p_title text, p_case text) returns uuid language sql security definer as $$
  select id from public.ai_studio_test_cases where task_id = test.soid(p_title) and title = p_case and removed_at is null $$;
create or replace function test.sorun(p_title text, p_case text, p_result text) returns jsonb language sql as $$
  select ai_studio_test_run_record(test.soid(p_title), jsonb_build_object('caseId', test.socase(p_title, p_case), 'result', p_result)
                                   || case when p_result in ('FAILED') then '{"failureDetails": "The error text is missing"}'::jsonb else '{}'::jsonb end) $$;
create or replace function test.soqa(p_title text, p jsonb) returns jsonb language sql as $$ select ai_studio_qa_decide(test.soid(p_title), p) $$;
create or replace function test.soask(p_title text, p jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select ai_studio_completion_request(test.soid(p_title),
    jsonb_build_object('summary', 'The sign-in page and its checks are done.', 'documentationUpdated', true, 'limitations', 'none') || p) $$;
create or replace function test.sodecide(p_title text, p_round integer, p jsonb) returns jsonb language sql as $$
  select ai_studio_completion_decide((test.soround(p_title, 'COMPLETION', p_round)).id, p) $$;

-- 20270414001300's body: every move except into Done and out of Testing (for a type with QA) must answer as before
create or replace function test.so_old_next(t public.ai_studio_tasks) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_path text[]; v_i integer; v_next text;
  v_owner boolean := t.assignee_id = auth.uid();
  v_approver boolean := private.ai_studio_is_approver(t);
  v_needs_approval boolean;
  v_reviewed boolean;
  v_out jsonb := '[]'::jsonb;
begin
  if t.task_type is null or t.dev_stage in ('BACKLOG', 'CANCELLED') then return v_out; end if;
  v_path := private.ai_studio_stage_path(t.task_type);
  select coalesce(r.needs_approval, true) into v_needs_approval from (select 1) one left join public.ai_studio_task_type_rules r on r.task_type = t.task_type;
  if t.dev_stage = 'DONE' then
    if v_approver then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true, 'reopen', true)); end if;
    return v_out;
  end if;
  v_i := array_position(v_path, t.dev_stage);
  if v_i is null then v_i := 3; end if;
  v_next := v_path[v_i + 1];
  if t.dev_stage = 'ASSIGNED' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'PLANNING', 'back', false, 'needsNote', false),
                                               jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'PLANNING' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'IN_DEVELOPMENT' then
    if v_next = 'DONE' then
      if v_approver or (v_owner and not v_needs_approval) then v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false)); end if;
    elsif v_owner and v_next <> 'CODE_REVIEW' then
      v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    end if;
  elsif t.dev_stage = 'CODE_REVIEW' and 'CODE_REVIEW' = any (v_path) then
    if v_approver then
      select exists (select 1 from public.ai_studio_task_reviews r where r.task_id = t.id and r.kind = 'CODE' and r.superseded_at is null and r.decision = 'APPROVED')
        into v_reviewed;
      if v_reviewed then
        v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true));
    elsif v_owner and v_next = 'DONE' and not v_needs_approval
          and exists (select 1 from public.ai_studio_task_reviews r where r.task_id = t.id and r.kind = 'CODE' and r.superseded_at is null and r.decision = 'APPROVED') then
      v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false));
    end if;
  elsif v_approver then
    v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    if t.dev_stage in ('CODE_REVIEW', 'TESTING') then
      v_out := v_out || jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true));
    end if;
  elsif v_owner and v_next = 'DONE' and not v_needs_approval then
    v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false));
  end if;
  return v_out;
end $$;
-- the tasks (of the whole database) whose moves differ from the old body other than by the two changes
create or replace function test.so_changed() returns integer language sql stable security definer as $$
  select count(*)::integer from public.ai_studio_tasks t
   cross join lateral (select private.ai_studio_stage_path(t.task_type) p) x
   where t.task_type is not null
     and private.ai_studio_next_stages(t) is distinct from (
       select coalesce(jsonb_agg(o order by n), '[]'::jsonb) from jsonb_array_elements(test.so_old_next(t)) with ordinality a(o, n)
        where o ->> 'stage' <> 'DONE' and not (t.dev_stage = 'TESTING' and 'TESTING' = any (x.p) and not (o ->> 'back')::boolean)) $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the tasks'
set role authenticated;
select test.login('so_lead');
select test.sonew('SO Feature', 'FEATURE', '["Sign in works", "Errors are shown"]') is not null, test.sonew('SO Research', 'RESEARCH', '["Findings written"]') is not null,
       test.sonew('SO Check', 'TESTING') is not null, test.sonew('SO Docs', 'DOCUMENTATION', '["Linked from the README"]') is not null,
       test.sonew('SO Mixed', 'FEATURE') is not null;
select test.check((ai_studio_task_people_add(test.soid('SO Feature'), test.id('so_qa'), 'QA') ->> 'added')::boolean
              and (ai_studio_task_people_add(test.soid('SO Check'), test.id('so_qa'), 'QA') ->> 'added')::boolean, 'a QA reviewer is put on two tasks');
select test.login('so_mem');
select ai_studio_task_move(test.soid(x), 'IN_DEVELOPMENT') is not null from unnest(array['SO Feature', 'SO Research', 'SO Check', 'SO Docs', 'SO Mixed']) x;

\echo '   reading'
select test.check(test.sokeys(ai_studio_task_signoff(test.soid('SO Feature'))) = 'CODE_REVIEW,TESTS,QA,CRITERIA,DEPLOYED,SUMMARY,DOCUMENTATION,LIMITATIONS',
  'a feature: the whole definition of done');
select test.check(test.sokeys(ai_studio_task_signoff(test.soid('SO Research'))) = 'CRITERIA,SUMMARY,DOCUMENTATION,LIMITATIONS', 'research: only what its type needs');
select test.check(test.sokeys(ai_studio_task_signoff(test.soid('SO Check'))) = 'TESTS,QA,CRITERIA,SUMMARY,DOCUMENTATION,LIMITATIONS', 'a testing task: tests and QA, no review or release');
select test.check((select (x ->> 'ok')::boolean and x ->> 'detail' = 'The task has no acceptance criteria.' from jsonb_array_elements(ai_studio_task_signoff(test.soid('SO Check')) -> 'checks') x
                    where x ->> 'key' = 'CRITERIA'), 'no criteria: nothing to mark');
select test.check((ai_studio_task_signoff(test.soid('SO Feature')) ->> 'lastStage') = 'DEPLOYED' and (ai_studio_task_signoff(test.soid('SO Research')) ->> 'lastStage') = 'IN_DEVELOPMENT',
  'the stage each completes from');
select test.check((ai_studio_task_signoff(test.soid('SO Research')) ->> 'canRequest')::boolean and not (ai_studio_task_signoff(test.soid('SO Feature')) ->> 'canRequest')::boolean,
  'the assignee may ask at the last stage only');
select test.login('so_qa');
select test.check(jsonb_array_length(ai_studio_task_signoff(test.soid('SO Feature')) -> 'qaPeople') = 1, 'the QA reviewer reads it');
select test.login('so_other');
select test.must_fail($$select ai_studio_task_signoff(test.soid('SO Feature'))$$, 'a member not on the task is told it does not exist', 'NOT_FOUND');
select test.login('so_lead2');
select test.must_fail($$select ai_studio_task_signoff(test.soid('SO Feature'))$$, 'another team''s Team Lead too', 'NOT_FOUND');
select test.login('so_sales');
select test.must_fail($$select ai_studio_task_signoff(test.soid('SO Feature'))$$, 'another department is refused', 'FORBIDDEN');

\echo '   the moves'
select test.login('so_mem');
select test.check(test.sonext('SO Research') = '', 'research: the assignee has no plain move to Done');
select test.login('so_lead');
select test.check(test.sonext('SO Research') = '', 'nor its approver (Done is the sign-off)');
select test.must_fail($$select ai_studio_task_move(test.soid('SO Research'), 'DONE', 'Findings recorded')$$, 'a plain move to Done is refused', 'cannot move');
select test.login('so_mem');
select test.must_fail($$select ai_studio_task_update(test.soid('SO Research'), 'COMPLETED', 100, 'I think it is done')$$, 'and the progress form does not complete it',
  'completed through its sign-off');
select test.check(test.sonext('SO Check') = 'TESTING', 'a testing task: the assignee hands it to Testing (no review)');
select ai_studio_task_move(test.soid('SO Check'), 'TESTING');
reset role;
select test.check(test.sotold('so_qa', 'SO Check', 'AI_STUDIO_QA_REQUESTED') = 1, 'the QA reviewer is told it is ready for QA');
set role authenticated;
select test.check(test.sonext('SO Check') = '', 'in Testing the assignee has no move');
select test.login('so_lead');
select test.check(test.sonext('SO Check') = 'IN_DEVELOPMENT<', 'and the approver may only send it back');
select test.must_fail($$select ai_studio_task_move(test.soid('SO Check'), 'DONE')$$, 'testing is not passed by a move', 'cannot move');
select test.login('sa');
select test.check(test.so_changed() = 0, 'the Managing Director: every other move as before');
select test.login('so_lead');
select test.check(test.so_changed() = 0, 'a Team Lead: the same');
select test.login('so_mem');
select test.check(test.so_changed() = 0, 'a Team Member: the same');
select test.login('so_qa');
select test.check(test.so_changed() = 0, 'a QA reviewer: the same');

\echo '   a feature: code review, then QA'
select test.login('so_mem');
select ai_studio_review_submit(test.soid('SO Feature'), '{"summary": "The sign-in page and its checks are done."}');
select test.login('so_lead');
select ai_studio_review_decide((test.soround('SO Feature', 'CODE', 1)).id, 'APPROVED');
select test.check(test.sostage('SO Feature') = 'TESTING', 'the approved review moves it to Testing');
reset role;
select test.check(test.sotold('so_qa', 'SO Feature', 'AI_STUDIO_QA_REQUESTED') = 1 and test.sotold('so_mem', 'SO Feature', 'AI_STUDIO_QA_REQUESTED') = 0,
  'its QA reviewer is told (not the assignee)');
set role authenticated;
select test.login('so_mem');
select test.check(not (ai_studio_task_signoff(test.soid('SO Feature')) ->> 'canDecideQa')::boolean, 'the assignee may not decide QA');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true]}')$$, 'the assignee cannot pass QA on their own work',
  'FORBIDDEN: You cannot pass QA on your own work');
select test.login('so_other');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true]}')$$, 'someone not on the task cannot', 'NOT_FOUND');
select test.login('so_qa');
select test.check((ai_studio_task_signoff(test.soid('SO Feature')) ->> 'canDecideQa')::boolean, 'the QA reviewer may decide');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "PASSED"}')$$, 'a known decision', 'VALIDATION_ERROR: Approve, ask for more testing');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true]}')$$, 'approving needs a recorded result',
  'Record at least one test result');
select test.login('so_mem');
select ai_studio_test_case_add(test.soid('SO Feature'), '{"title": "Sign in"}'), ai_studio_test_case_add(test.soid('SO Feature'), '{"title": "Error messages"}');
select test.sorun('SO Feature', 'Sign in', 'PASSED');
select test.login('so_qa');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true]}')$$, 'every required case must pass',
  '1 of 2 required test cases have not passed');
select test.login('so_mem');
select test.sorun('SO Feature', 'Error messages', 'FAILED');
select test.login('so_qa');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED"}')$$, 'the criteria must be marked', 'Mark each acceptance criterion');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true]}')$$, 'each of them', 'Mark each acceptance criterion');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, "yes"]}')$$, 'as true or false', 'Mark each acceptance criterion');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, false]}')$$, 'every criterion met to approve',
  'Every acceptance criterion must be met');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "CHANGES_REQUESTED"}')$$, 'more testing needs a reason', 'Say what failed');
select test.check((test.soqa('SO Feature', '{"decision": "CHANGES_REQUESTED", "comments": "Test the error messages on a phone"}') ->> 'devStage') = 'TESTING',
  'more testing: it stays in Testing');
reset role;
select test.check(test.sotold('so_mem', 'SO Feature', 'AI_STUDIO_QA_DECIDED') = 1, 'the assignee is told');
set role authenticated;
select test.login('so_qa');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "REJECTED", "comments": "x"}')$$, 'returning needs the failure details', 'Say what failed');
select test.check((test.soqa('SO Feature', '{"decision": "REJECTED", "comments": "The error text is missing on every form", "criteria": [true, false]}') ->> 'devStage') = 'IN_DEVELOPMENT',
  'returned: back to development');
select test.check(not test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'CODE_REVIEW') and not test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'QA'),
  'the code approval and QA no longer count');
reset role;
select test.check((select superseded_at is not null from ai_studio_task_reviews where id = (test.soround('SO Feature', 'CODE', 1)).id),
  'the approved code round is marked as no longer applying');
select test.check((select count(*) from ai_studio_task_reviews where task_id = test.soid('SO Feature') and kind = 'QA') = 2
              and (select criteria from ai_studio_task_reviews where id = (test.soround('SO Feature', 'QA', 2)).id)
                  = '[{"met": true, "text": "Sign in works"}, {"met": false, "text": "Errors are shown"}]'::jsonb,
  'both QA rounds are kept, with the criteria as marked');
select test.check(test.soaudit('SO Feature', 'AI_STUDIO_QA_DECIDED') = 2, 'every QA decision is on the audit trail');
select test.check((select count(*) from ai_studio_task_updates where task_id = test.soid('SO Feature') and kind = 'QA') = 2, 'and in the history');
select test.must_fail($$update ai_studio_task_reviews set decision = 'APPROVED' where id = (test.soround('SO Feature', 'QA', 2)).id$$,
  'a decided QA round cannot change', 'already decided');
set role authenticated;

\echo '   back through review and QA'
select test.login('so_mem');
select ai_studio_review_submit(test.soid('SO Feature'), '{"summary": "The error messages are shown on every form now."}');
select test.login('so_lead');
select ai_studio_review_decide((test.soround('SO Feature', 'CODE', 2)).id, 'APPROVED');
reset role;
select test.check(test.sotold('so_qa', 'SO Feature', 'AI_STUDIO_QA_REQUESTED') = 2, 'QA is told again');
set role authenticated;
select test.login('so_mem');
select test.sorun('SO Feature', 'Error messages', 'PASSED');
select test.login('so_qa');
select test.must_fail(format($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true], "expectedVersion": %s}')$$,
                             test.sover('SO Feature') - 1), 'a stale window is refused', 'CONFLICT: Someone changed');
select test.check((test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true], "clientRequestId": "so-qa-approve-01"}') ->> 'devStage') = 'READY_FOR_RELEASE',
  'approved: on to Ready for release');
select test.check((test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true], "clientRequestId": "so-qa-approve-01"}') ->> 'duplicate')::boolean,
  'the same decision again is recorded once');
select test.must_fail($$select test.soqa('SO Feature', '{"decision": "APPROVED", "criteria": [true, true]}')$$, 'out of Testing there is no QA decision', 'not in testing');
select test.check(test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'QA') and test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'TESTS')
              and test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'CRITERIA') and test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'CODE_REVIEW'),
  'review, tests, QA and criteria are met');

\echo '   release, then the completion'
select test.login('so_mem');
select test.must_fail($$select test.soask('SO Feature')$$, 'not before the last stage', 'last stage .Deployed.');
select test.login('so_lead');
select test.check(test.sonext('SO Feature') = 'DEPLOYED', 'the approver marks it deployed (as before)');
select ai_studio_task_move(test.soid('SO Feature'), 'DEPLOYED');
select test.check(test.sonext('SO Feature') = '', 'deployed: no plain move to Done');
select test.must_fail($$select ai_studio_task_move(test.soid('SO Feature'), 'DONE', 'Released')$$, 'the approver cannot skip the sign-off', 'cannot move');
select test.login('so_qa');
select test.must_fail($$select test.soask('SO Feature')$$, 'only the assignee asks', 'FORBIDDEN: Only the assignee');
select test.login('so_mem');
select test.must_fail($$select test.soask('SO Feature', '{"summary": "Done"}')$$, 'a summary of what was done', 'Say what was done');
select test.must_fail($$select test.soask('SO Feature', '{"documentationUpdated": null}')$$, 'the documentation answered', 'whether the documentation was updated');
select test.must_fail($$select test.soask('SO Feature', '{"documentationUpdated": "yes"}')$$, 'as true or false', 'whether the documentation was updated');
select test.must_fail($$select test.soask('SO Feature', '{"limitations": " "}')$$, 'the limitations named (or "none")', 'Name the known limitations');
select test.check((test.soask('SO Feature', '{"clientRequestId": "so-ask-request-01"}') ->> 'canDecideCompletion') = 'false', 'asked (the assignee cannot decide it)');
select test.check((test.soask('SO Feature', '{"clientRequestId": "so-ask-request-01"}') ->> 'duplicate')::boolean, 'the same request again is made once');
select test.check(test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'SUMMARY') and test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'LIMITATIONS'),
  'the summary and the answers count');
reset role;
select test.check(test.sotold('so_lead', 'SO Feature', 'AI_STUDIO_COMPLETION_REQUESTED') = 1, 'the Team Lead who gave it is told');
set role authenticated;
select test.must_fail($$select test.sodecide('SO Feature', 1, '{"decision": "APPROVED"}')$$, 'the assignee cannot sign off their own work',
  'FORBIDDEN: You cannot sign off your own work');
select test.login('so_qa');
select test.must_fail($$select test.sodecide('SO Feature', 1, '{"decision": "APPROVED"}')$$, 'nor the QA reviewer', 'FORBIDDEN: Only the task''s approver');
select test.login('so_lead2');
select test.must_fail($$select test.sodecide('SO Feature', 1, '{"decision": "APPROVED"}')$$, 'nor another team''s Team Lead', 'NOT_FOUND');
select test.login('so_lead');
select test.check((ai_studio_task_signoff(test.soid('SO Feature')) ->> 'canDecideCompletion')::boolean, 'the approver may decide');
select test.must_fail($$select test.sodecide('SO Feature', 1, '{"decision": "CHANGES_REQUESTED"}')$$, 'asking for changes needs a reason', 'Say what needs to change');
select test.check((test.sodecide('SO Feature', 1, '{"decision": "CHANGES_REQUESTED", "comments": "Name the browsers you tested"}') ->> 'devStage') = 'DEPLOYED',
  'changes asked: it stays');
select test.login('so_mem');
select test.soask('SO Feature', '{"limitations": "Tested on Chrome and Safari only"}');
select test.login('so_lead');
select test.must_fail($$select test.sodecide('SO Feature', 1, '{"decision": "APPROVED"}')$$, 'a decided request is not decided again', 'already decided');
reset role;
select test.check((select superseded_at is not null and decision = 'CHANGES_REQUESTED' from ai_studio_task_reviews where id = (test.soround('SO Feature', 'COMPLETION', 1)).id),
  'the first request is kept, superseded');
set role authenticated;
select test.must_fail(format($$select test.sodecide('SO Feature', 2, '{"decision": "APPROVED", "expectedVersion": %s}')$$,
                             test.sover('SO Feature') - 1), 'a stale window is refused', 'CONFLICT: Someone changed');
select test.check((test.sodecide('SO Feature', 2, '{"decision": "APPROVED", "comments": "Good work"}') ->> 'devStage') = 'DONE', 'signed off: Done');
select test.check((test.sodecide('SO Feature', 2, '{"decision": "APPROVED"}') ->> 'duplicate')::boolean, 'the same approval again is made once');
reset role;
select test.check((select status = 'COMPLETED' and progress = 100 and completed_at is not null and completion_note = 'The sign-in page and its checks are done.'
                     from ai_studio_tasks where id = test.soid('SO Feature')), 'completed: the status, 100%, the date and the summary');
select test.check((select reviewer_id = test.id('so_lead') and decided_at is not null from ai_studio_task_reviews where id = (test.soround('SO Feature', 'COMPLETION', 2)).id),
  'the approver and the time are stored');
select test.check(test.soaudit('SO Feature', 'AI_STUDIO_TASK_COMPLETED') = 1 and test.soaudit('SO Feature', 'AI_STUDIO_COMPLETION_REQUESTED') = 2
              and test.soaudit('SO Feature', 'AI_STUDIO_COMPLETION_DECIDED') = 1, 'on the audit trail');
select test.check(test.sotold('so_mem', 'SO Feature', 'AI_STUDIO_COMPLETION_DECIDED') = 2, 'the assignee is told each time');
select test.check((select (details -> 'checks') is not null from ai_studio_task_updates where task_id = test.soid('SO Feature') and stage_to = 'DONE'),
  'the history keeps the checks that held');
set role authenticated;

\echo '   reopening'
select ai_studio_task_move(test.soid('SO Feature'), 'IN_DEVELOPMENT', 'It breaks on a phone');
select test.check(not test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'CODE_REVIEW') and not test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'QA')
              and not test.socheck(ai_studio_task_signoff(test.soid('SO Feature')), 'SUMMARY'),
  'reopened: the earlier approvals and the request no longer count');

\echo '   research: no QA, the approver marks the criteria'
select test.login('so_mem');
select test.soask('SO Research', '{"summary": "The findings are written in the wiki.", "documentationUpdated": false}');
select test.login('so_lead');
select test.must_fail($$select test.sodecide('SO Research', 1, '{"decision": "APPROVED"}')$$, 'the approver marks the criteria', 'Mark each acceptance criterion');
select test.must_fail($$select test.sodecide('SO Research', 1, '{"decision": "APPROVED", "criteria": [false]}')$$, 'a criterion not met: not done',
  'Not done yet: Acceptance criteria met');
reset role;
select test.check((select decision = 'PENDING' from ai_studio_task_reviews where id = (test.soround('SO Research', 'COMPLETION', 1)).id)
              and test.sostage('SO Research') = 'IN_DEVELOPMENT', 'a refused approval changes nothing');
set role authenticated;
select test.check((test.sodecide('SO Research', 1, '{"decision": "APPROVED", "criteria": [true]}') ->> 'devStage') = 'DONE', 'all met: Done');

\echo '   a testing task: a request made before the work went back does not count'
select test.login('so_mem');
select ai_studio_test_case_add(test.soid('SO Check'), '{"title": "Regression list"}');
select test.sorun('SO Check', 'Regression list', 'PASSED');
select test.login('so_qa');
select test.check((test.soqa('SO Check', '{"decision": "APPROVED"}') ->> 'devStage') = 'TESTING', 'QA approved, Done is next: it waits in Testing');
select test.login('so_mem');
select test.soask('SO Check');
select test.login('so_lead');
select ai_studio_task_move(test.soid('SO Check'), 'IN_DEVELOPMENT', 'The list misses the reports');
select test.login('so_mem');
select ai_studio_task_move(test.soid('SO Check'), 'TESTING');
select test.check(not test.socheck(ai_studio_task_signoff(test.soid('SO Check')), 'QA'), 'the earlier QA approval no longer counts');
select test.login('so_qa');
select test.soqa('SO Check', '{"decision": "APPROVED"}');
select test.login('so_lead');
select test.must_fail($$select test.sodecide('SO Check', 1, '{"decision": "APPROVED"}')$$, 'the old request cannot be approved', 'went back to development after this request');
select test.check(not (ai_studio_task_signoff(test.soid('SO Check')) ->> 'canDecideCompletion')::boolean, 'nor is it offered');
select test.login('so_mem');
select test.soask('SO Check');
select test.login('so_lead');
select test.check((test.sodecide('SO Check', 2, '{"decision": "REJECTED", "comments": "Add the reports to the list"}') ->> 'devStage') = 'IN_DEVELOPMENT',
  'returned by the approver: back to development');

\echo '   a type without an approver: the request completes it'
select test.login('sa');
select ai_studio_type_rule_save('DOCUMENTATION', '{"needsApproval": false}');
select test.login('so_mem');
select test.must_fail($$select ai_studio_task_update(test.soid('SO Docs'), 'COMPLETED', 100, 'Written and linked')$$, 'not with the progress form', 'completed through its sign-off');
select test.must_fail($$select test.soask('SO Docs', '{"summary": "The setup guide is written."}')$$, 'the assignee marks the criteria', 'Mark each acceptance criterion');
select test.must_fail($$select test.soask('SO Docs', '{"summary": "The setup guide is written.", "criteria": [false]}')$$, 'all of them met', 'Not done yet');
select test.check((test.soask('SO Docs', '{"summary": "The setup guide is written.", "criteria": [true]}') ->> 'devStage') = 'DONE', 'done on the request');
reset role;
select test.check((select decision = 'APPROVED' and reviewer_id is null from ai_studio_task_reviews where id = (test.soround('SO Docs', 'COMPLETION', 1)).id)
              and (select status from ai_studio_tasks where id = test.soid('SO Docs')) = 'COMPLETED', 'recorded as needing no approver');
update ai_studio_task_type_rules set needs_approval = :'so_docs_approval'::boolean where task_type = 'DOCUMENTATION';

\echo '   a task without a type'
set role authenticated;
select test.login('so_lead');
select (ai_studio_task_create(jsonb_build_object('projectId', test.soproj(), 'assigneeId', test.id('so_mem'), 'title', 'SO Legacy')) ->> 'id') is not null;
select test.login('so_mem');
select test.must_fail($$select test.soask('SO Legacy')$$, 'has no sign-off', 'without a type');
select test.check((ai_studio_task_update(test.soid('SO Legacy'), 'COMPLETED', 100, 'Done as before') ->> 'status') = 'COMPLETED', 'and completes with the progress form, as before');

\echo '   access'
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_task_signoff(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_qa_decide(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_completion_request(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_completion_decide(uuid, jsonb)', 'execute')
              and has_function_privilege('authenticated', 'public.ai_studio_qa_decide(uuid, jsonb)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_done_checks(public.ai_studio_tasks, public.ai_studio_task_reviews)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_signoff_json(public.ai_studio_tasks)', 'execute'),
  'nothing is callable without signing in; the helpers not at all');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'SO %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'SO %');
delete from ai_studio_projects where name like 'SO %';
delete from auth.users where email like 'so.%@example.com';
delete from test.users where name like 'so\_%';
\echo '=== AI STUDIO PHASE 5D SIGN-OFF TESTS PASSED ==='
