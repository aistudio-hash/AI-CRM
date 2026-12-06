-- =============================================================================
-- AI Studio developer management, Phase 5a (migration 20270414001300): manual code review in rounds (plan §15, D4).
--  - who submits (the assignee, for a type that needs review, from development), what a submission must hold, the request key;
--  - who reads the rounds (whoever may open the task, the people on it included) and who decides (a reviewer on the task or its approver,
--    never the assignee nor the submitter);
--  - a decision moves the task (approved: on; changes requested or rejected: back to development, with comments), once;
--  - a new round supersedes the earlier ones; a decided round cannot change; a superseded round cannot be decided;
--  - the moves: no plain move into or out of code review; the approver keeps "send back"; every other stage answers as before (the old
--    body compared over every task); a type that no longer needs review keeps its old moves;
--  - history, audit, notices, privileges.
-- Own people and project; removed at the end. The two type rules changed for a check are put back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 5a: code review'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414001300_ai_studio_code_review.sql
\i supabase/migrations/20270414001300_ai_studio_code_review.sql

delete from ai_studio_tasks where title like 'CQ %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'CQ %');
delete from ai_studio_projects where name like 'CQ %';
delete from auth.users where email like 'cq.%@example.com';
delete from test.users where name like 'cq\_%';

create or replace function test.cqmk(p_name text, p_role text, p_team text default 'ai-studio') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'cq.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'CQ ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.cqmk('cq_lead', 'TEAM_HEAD'), test.cqmk('cq_lead2', 'TEAM_HEAD'), test.cqmk('cq_mem', 'TEAM_MEMBER'), test.cqmk('cq_rev', 'TEAM_MEMBER'),
       test.cqmk('cq_dev2', 'TEAM_MEMBER'), test.cqmk('cq_sales', 'TEAM_MEMBER', 'sales');
update profiles set manager_id = test.id('cq_lead') where id in (test.id('cq_mem'), test.id('cq_rev'), test.id('cq_dev2'));
insert into ai_studio_projects (name, code, lead_id) values ('CQ Project', 'CQP', test.id('cq_lead'));
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'CQ Project' and u.name in ('cq_lead', 'cq_lead2', 'cq_mem', 'cq_rev', 'cq_dev2');
create or replace function test.cqproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'CQ Project' $$;
create or replace function test.cqtask(p_title text) returns public.ai_studio_tasks language sql security definer as $$ select * from public.ai_studio_tasks where title = p_title $$;
create or replace function test.cqid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.cqver(p_title text) returns integer language sql security definer as $$ select version from public.ai_studio_tasks where title = p_title $$;
create or replace function test.cqstage(p_title text) returns text language sql security definer as $$ select dev_stage from public.ai_studio_tasks where title = p_title $$;
create or replace function test.cqnew(p_title text, p_type text default 'FEATURE') returns uuid language sql as $$
  select (ai_studio_task_create(jsonb_build_object('projectId', test.cqproj(), 'assigneeId', test.id('cq_mem'), 'title', p_title, 'taskType', p_type)) ->> 'id')::uuid $$;
create or replace function test.cqsubmit(p_title text, p jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select ai_studio_review_submit(test.cqid(p_title), jsonb_build_object('summary', 'The login form and its checks are done.') || p) $$;
-- the latest round of a task, and its id
create or replace function test.cqround(p_title text) returns public.ai_studio_task_reviews language sql security definer as $$
  select * from public.ai_studio_task_reviews where task_id = test.cqid(p_title) and kind = 'CODE' order by round desc limit 1 $$;
create or replace function test.cqrid(p_title text, p_round integer) returns uuid language sql security definer as $$
  select id from public.ai_studio_task_reviews where task_id = test.cqid(p_title) and kind = 'CODE' and round = p_round $$;
create or replace function test.cqnext(p_title text) returns text language sql security definer as $$
  select coalesce(string_agg((x ->> 'stage') || case when (x ->> 'back')::boolean then '<' else '' end, ',' order by x ->> 'stage'), '')
    from jsonb_array_elements(private.ai_studio_next_stages(test.cqtask(p_title))) x $$;
create or replace function test.cqtold(p_who text, p_title text, p_type text) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications where recipient_id = test.id(p_who) and entity_id = test.cqid(p_title) and type = p_type $$;

-- 20270414000300's body: every stage other than In development before review and Code review must answer as before
create or replace function test.cq_old_next(t public.ai_studio_tasks) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_path text[]; v_i integer; v_next text;
  v_owner boolean := t.assignee_id = auth.uid();
  v_approver boolean := private.ai_studio_is_approver(t);
  v_needs_approval boolean;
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
    elsif v_owner then
      v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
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
-- how many tasks outside the review's two places would get other moves, for the signed-in caller
create or replace function test.cq_changed() returns integer language sql security definer as $$
  select count(*)::integer from public.ai_studio_tasks t
   cross join lateral (select private.ai_studio_stage_path(t.task_type) p) x
   where t.task_type is not null
     and not (t.dev_stage = 'CODE_REVIEW' and 'CODE_REVIEW' = any (x.p))
     and not (t.dev_stage = 'IN_DEVELOPMENT' and x.p[coalesce(array_position(x.p, t.dev_stage), 3) + 1] = 'CODE_REVIEW')
     and private.ai_studio_next_stages(t) is distinct from test.cq_old_next(t) $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the tasks'
set role authenticated;
select test.login('cq_lead');
select test.cqnew('CQ Feature') is not null, test.cqnew('CQ Second') is not null, test.cqnew('CQ Research', 'RESEARCH') is not null,
       test.cqnew('CQ Docs', 'DOCUMENTATION') is not null, test.cqnew('CQ Old', 'FEATURE') is not null, test.cqnew('CQ Ruled', 'MAINTENANCE') is not null;
select test.check((ai_studio_task_people_add(test.cqid('CQ Feature'), test.id('cq_rev'), 'REVIEWER') ->> 'added')::boolean, 'a reviewer is put on the task');
select test.login('cq_mem');
select ai_studio_task_move(test.cqid(x), 'IN_DEVELOPMENT') is not null from unnest(array['CQ Feature', 'CQ Second', 'CQ Research', 'CQ Docs', 'CQ Old', 'CQ Ruled']) x;
reset role;
-- a task already in code review before this migration: no round
update ai_studio_tasks set dev_stage = 'CODE_REVIEW' where title = 'CQ Old';
set role authenticated;

\echo '   the moves'
select test.login('cq_mem');
select test.check(test.cqnext('CQ Feature') = '', 'in development, the assignee has no plain move into code review');
select test.check(test.cqnext('CQ Research') = '', 'a type without review: as before (its approver completes it)');
select test.login('cq_lead');
select test.check(test.cqnext('CQ Research') = 'DONE', 'and its approver completes it');
select test.check(test.cqnext('CQ Old') = 'IN_DEVELOPMENT<', 'in code review without an approved round, the approver may only send it back');
select test.must_fail($$select ai_studio_task_move(test.cqid('CQ Old'), 'TESTING')$$, 'the approver cannot move it on without a review', 'cannot move');
select test.login('cq_mem');
select test.must_fail($$select ai_studio_task_move(test.cqid('CQ Feature'), 'CODE_REVIEW')$$, 'nor the assignee into code review without submitting', 'cannot move');
-- every other stage: the moves of 20270414000300, for each kind of person
select test.login('sa');
select test.check(test.cq_changed() = 0, 'the Managing Director: every other stage, the same moves');
select test.login('cq_lead');
select test.check(test.cq_changed() = 0, 'a Team Lead: the same moves');
select test.login('cq_mem');
select test.check(test.cq_changed() = 0, 'a Team Member: the same moves');
select test.login('cq_lead2');
select test.check(test.cq_changed() = 0, 'another Team Lead: the same moves');

\echo '   submitting'
select test.login('cq_mem');
select test.check((ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'canSubmit')::boolean
              and (ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'needsReview')::boolean
              and jsonb_array_length(ai_studio_task_reviews(test.cqid('CQ Feature')) -> 'rounds') = 0
              and ai_studio_task_reviews(test.cqid('CQ Feature')) -> 'reviewers' -> 0 ->> 'name' = 'CQ Rev', 'the assignee may submit; nothing submitted yet; the reviewer is named');
select test.check(not (ai_studio_task_reviews(test.cqid('CQ Research')) ->> 'needsReview')::boolean
              and not (ai_studio_task_reviews(test.cqid('CQ Research')) ->> 'canSubmit')::boolean, 'a type without review offers none');
select test.must_fail($$select test.cqsubmit('CQ Research')$$, 'a type without review takes no round', 'VALIDATION_ERROR: .*no code review');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"summary": "done"}')$$, 'a summary of at least 10 characters', 'VALIDATION_ERROR: Say what was done');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"repositoryUrl": "javascript:alert(1)"}')$$, 'a repository link is http(s)', 'VALIDATION_ERROR');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"prUrls": ["ftp://example.com/1"]}')$$, 'a pull request link is http(s)', 'VALIDATION_ERROR');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"prUrls": ["https://example.com/<script>"]}')$$, 'a link carries no markup', 'VALIDATION_ERROR');
select test.must_fail($$select test.cqsubmit('CQ Feature', jsonb_build_object('prUrls', (select jsonb_agg('https://example.com/pr/' || g) from generate_series(1, 11) g)))$$,
  'at most 10 pull request links', 'VALIDATION_ERROR: At most 10');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"prUrls": "https://example.com/1"}')$$, 'the links are a list', 'VALIDATION_ERROR: Send the pull request links as a list');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"commitRef": "a b"}')$$, 'a commit is a hash or a tag', 'VALIDATION_ERROR');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"branch": "my branch"}')$$, 'a branch has no spaces', 'VALIDATION_ERROR');
select test.must_fail($$select test.cqsubmit('CQ Feature', '{"clientRequestId": "x"}')$$, 'a request key of the right shape', 'VALIDATION_ERROR');
select test.must_fail($$select test.cqsubmit('CQ Feature', jsonb_build_object('expectedVersion', test.cqver('CQ Feature') + 1))$$, 'from a stale screen', 'CONFLICT');
select test.must_fail($$select ai_studio_review_submit(test.cqid('CQ Feature'), '[]')$$, 'an object', 'VALIDATION_ERROR');
select test.login('cq_lead');
select test.must_fail($$select test.cqsubmit('CQ Feature')$$, 'only the assignee submits', 'FORBIDDEN');
select test.login('cq_rev');
select test.must_fail($$select test.cqsubmit('CQ Feature')$$, 'not the reviewer either', 'FORBIDDEN');
select test.login('cq_dev2');
select test.must_fail($$select test.cqsubmit('CQ Feature')$$, 'someone who may not open the task gets "not found"', 'NOT_FOUND');
select test.login('cq_sales');
select test.must_fail($$select test.cqsubmit('CQ Feature')$$, 'another department is refused', 'FORBIDDEN');
select test.login('cq_mem');
select test.check(not (test.cqsubmit('CQ Feature', jsonb_build_object('repositoryUrl', 'https://github.com/example/crm', 'branch', 'feature/login', 'commitRef', 'a1b2c3d',
         'prUrls', jsonb_build_array('https://github.com/example/crm/pull/7', 'https://github.com/example/crm/pull/7 '), 'filesSummary', 'src/login.tsx',
         'decisions', 'Zod on both sides', 'limitations', 'none', 'clientRequestId', 'cq-request-0001', 'expectedVersion', test.cqver('CQ Feature'))) ->> 'duplicate')::boolean,
  'the assignee submits round 1');
select test.check((test.cqsubmit('CQ Feature', '{"clientRequestId": "cq-request-0001"}') ->> 'duplicate')::boolean, 'the same request again returns it');
reset role;
select test.check((select count(*) from ai_studio_task_reviews where task_id = test.cqid('CQ Feature')) = 1, 'one round for two clicks');
select test.check((test.cqround('CQ Feature')).round = 1 and (test.cqround('CQ Feature')).decision = 'PENDING' and (test.cqround('CQ Feature')).pr_urls = '["https://github.com/example/crm/pull/7"]'
              and (test.cqround('CQ Feature')).evidence_source = 'MANUAL' and (test.cqround('CQ Feature')).submitted_by = test.id('cq_mem'),
  'round 1 is pending, the same link once, typed by hand');
select test.check(test.cqstage('CQ Feature') = 'CODE_REVIEW' and (test.cqtask('CQ Feature')).status = 'IN_PROGRESS', 'the task is in code review');
select test.check((select count(*) from ai_studio_task_updates where task_id = test.cqid('CQ Feature') and kind = 'REVIEW' and stage_to = 'CODE_REVIEW') = 1
              and (select count(*) from audit_logs where action = 'AI_STUDIO_REVIEW_SUBMITTED' and entity_id = test.cqid('CQ Feature')) = 1, 'in the history and the audit log');
select test.check(test.cqtold('cq_rev', 'CQ Feature', 'AI_STUDIO_REVIEW_REQUESTED') = 1 and test.cqtold('cq_lead', 'CQ Feature', 'AI_STUDIO_REVIEW_REQUESTED') = 0,
  'the reviewer on the task is told (the Team Lead is not, there is a reviewer)');
set role authenticated;

\echo '   reading'
select test.login('cq_rev');
select test.check((ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'canDecide')::boolean
              and ai_studio_task_reviews(test.cqid('CQ Feature')) -> 'rounds' -> 0 ->> 'submittedByName' = 'CQ Mem', 'the reviewer reads the round and may decide');
select test.login('cq_mem');
select test.check(not (ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'canDecide')::boolean
              and (ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'canSubmit')::boolean, 'the assignee may not decide (and may submit a revision)');
select test.login('cq_lead');
select test.check((ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'canDecide')::boolean, 'the approver may decide too');
select test.login('cq_dev2');
select test.must_fail($$select ai_studio_task_reviews(test.cqid('CQ Feature'))$$, 'a member not on the task does not read it', 'NOT_FOUND');
select test.login('cq_lead2');
select test.must_fail($$select ai_studio_task_reviews(test.cqid('CQ Feature'))$$, 'nor another Team Lead', 'NOT_FOUND');
select test.login('cq_sales');
select test.must_fail($$select ai_studio_task_reviews(test.cqid('CQ Feature'))$$, 'nor another department', 'FORBIDDEN');

\echo '   deciding'
select test.login('cq_mem');
select test.must_fail($$select ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'APPROVED')$$, 'nobody reviews their own work', 'FORBIDDEN: You cannot review your own work');
select test.login('cq_dev2');
select test.must_fail($$select ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'APPROVED')$$, 'a member not on the task: not found', 'NOT_FOUND');
select test.must_fail($$select ai_studio_review_decide(gen_random_uuid(), 'APPROVED')$$, 'an unknown round: not found', 'NOT_FOUND');
select test.login('cq_rev');
select test.must_fail($$select ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'MAYBE')$$, 'a decision from the list', 'VALIDATION_ERROR');
select test.must_fail($$select ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'CHANGES_REQUESTED', ' ')$$, 'changes need comments', 'VALIDATION_ERROR: Say what needs to change');
select test.must_fail(format($$select ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'APPROVED', null, %s)$$, test.cqver('CQ Feature') + 1), 'from a stale screen', 'CONFLICT');
select test.check(ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'CHANGES_REQUESTED', 'Check the empty password case', test.cqver('CQ Feature')) -> 'rounds' -> 0 ->> 'decision'
  = 'CHANGES_REQUESTED', 'the reviewer requests changes');
select test.check((ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'CHANGES_REQUESTED', 'Check the empty password case') ->> 'duplicate')::boolean, 'the same decision again is answered once');
select test.must_fail($$select ai_studio_review_decide(test.cqrid('CQ Feature', 1), 'APPROVED')$$, 'a decided round is not decided again', 'CONFLICT: This round was already decided');
reset role;
select test.check(test.cqstage('CQ Feature') = 'IN_DEVELOPMENT', 'changes requested: back to development');
select test.check(test.cqtold('cq_mem', 'CQ Feature', 'AI_STUDIO_REVIEW_DECIDED') = 1
              and (select count(*) from audit_logs where action = 'AI_STUDIO_REVIEW_DECIDED' and entity_id = test.cqid('CQ Feature') and metadata ->> 'decision' = 'CHANGES_REQUESTED') = 1
              and (select count(*) from ai_studio_task_updates where task_id = test.cqid('CQ Feature') and kind = 'REVIEW' and stage_to = 'IN_DEVELOPMENT' and note like '%empty password%') = 1,
  'the assignee is told; audited; in the history with the comments');
select test.must_fail($$update ai_studio_task_reviews set decision = 'APPROVED' where id = test.cqrid('CQ Feature', 1)$$, 'a decided round cannot change, even in SQL', 'CONFLICT');
select test.must_fail($$update ai_studio_task_reviews set summary = 'something else entirely' where id = test.cqrid('CQ Feature', 1)$$, 'nor what was submitted', 'CONFLICT');

\echo '   rounds'
set role authenticated;
select test.login('cq_mem');
select test.check(test.cqsubmit('CQ Feature', '{"summary": "The empty password case is handled now."}') -> 'rounds' -> 0 ->> 'round' = '2', 'the assignee submits round 2');
select test.check(test.cqsubmit('CQ Feature', '{"summary": "And the tests for it, before anyone looked."}') -> 'rounds' -> 0 ->> 'round' = '3', 'and a revision before anyone decided: round 3');
reset role;
select test.check((select string_agg(round || ':' || (superseded_at is null)::text, ',' order by round) from ai_studio_task_reviews where task_id = test.cqid('CQ Feature')) = '1:false,2:false,3:true',
  'only the latest round counts; the earlier ones stay');
select test.check(test.cqtold('cq_rev', 'CQ Feature', 'AI_STUDIO_REVIEW_REQUESTED') = 3, 'the reviewer is told of each round');
set role authenticated;
select test.login('cq_rev');
select test.must_fail($$select ai_studio_review_decide(test.cqrid('CQ Feature', 2), 'APPROVED')$$, 'a superseded round is not decided', 'CONFLICT: A newer round');
select test.login('cq_lead');
select test.check(test.cqnext('CQ Feature') = 'IN_DEVELOPMENT<', 'while round 3 waits, the approver may only send it back');
select test.check(ai_studio_review_decide(test.cqrid('CQ Feature', 3), 'APPROVED') -> 'rounds' -> 0 ->> 'reviewerName' = 'CQ Lead', 'the approver approves round 3');
select test.check(test.cqstage('CQ Feature') = 'TESTING', 'approved: on to testing');
select test.login('cq_mem');
select test.check(not (ai_studio_task_reviews(test.cqid('CQ Feature')) ->> 'canSubmit')::boolean, 'nothing more to submit once it is in testing');
select test.must_fail($$select test.cqsubmit('CQ Feature')$$, 'and a submission is refused', 'VALIDATION_ERROR: Submit the work for review while it is in development');

\echo '   sending back, an older task, the next stage Done, a changed rule'
select test.login('cq_mem');
select test.cqsubmit('CQ Second') is not null;
select test.login('cq_lead');
select test.check((ai_studio_task_move(test.cqid('CQ Second'), 'IN_DEVELOPMENT', 'Wrong branch, start from staging') ->> 'devStage') = 'IN_DEVELOPMENT', 'the approver sends work in review back');
select test.login('cq_mem');
select test.check((ai_studio_task_reviews(test.cqid('CQ Old')) ->> 'canSubmit')::boolean, 'a task in review from before: the assignee submits its first round there');
select test.check(test.cqsubmit('CQ Old') -> 'rounds' -> 0 ->> 'round' = '1', 'and does');
select test.login('cq_lead');
select test.check(ai_studio_review_decide(test.cqrid('CQ Old', 1), 'REJECTED', 'Not the approach we agreed') -> 'rounds' -> 0 ->> 'decision' = 'REJECTED'
              and test.cqstage('CQ Old') = 'IN_DEVELOPMENT', 'rejected: back to development');
-- a type whose next stage after review is Done: the approval leaves it waiting for the approver
reset role;
select needs_review as cq_docs_review from ai_studio_task_type_rules where task_type = 'DOCUMENTATION' \gset
update ai_studio_task_type_rules set needs_review = true where task_type = 'DOCUMENTATION';
set role authenticated;
select test.login('cq_mem');
select test.cqsubmit('CQ Docs') is not null;
select test.login('cq_lead');
select test.check(ai_studio_review_decide(test.cqrid('CQ Docs', 1), 'APPROVED') is not null and test.cqstage('CQ Docs') = 'CODE_REVIEW', 'approved with Done next: it waits for the approver');
select test.check(test.cqnext('CQ Docs') = 'DONE,IN_DEVELOPMENT<', 'who may now complete it (or send it back)');
select test.check((ai_studio_task_move(test.cqid('CQ Docs'), 'DONE') ->> 'status') = 'COMPLETED', 'and completes it');
reset role;
update ai_studio_task_type_rules set needs_review = :'cq_docs_review'::boolean where task_type = 'DOCUMENTATION';
-- a type that no longer needs review (its rule changed while a task was in review): the approver's old move on
select needs_review as cq_maint_review from ai_studio_task_type_rules where task_type = 'MAINTENANCE' \gset
set role authenticated;
select test.login('cq_mem');
select test.cqsubmit('CQ Ruled') is not null;
reset role;
update ai_studio_task_type_rules set needs_review = false where task_type = 'MAINTENANCE';
set role authenticated;
select test.login('cq_lead');
select test.check(test.cqnext('CQ Ruled') = 'IN_DEVELOPMENT<,READY_FOR_RELEASE', 'a type that no longer needs review: moved on (or sent back) as before');
select test.login('cq_mem');
select test.check(not (ai_studio_task_reviews(test.cqid('CQ Ruled')) ->> 'needsReview')::boolean, 'and no review is asked');
reset role;
update ai_studio_task_type_rules set needs_review = :'cq_maint_review'::boolean where task_type = 'MAINTENANCE';

\echo '   the board'
set role authenticated;
select test.login('cq_mem');
select test.check((select x -> 'nextStages' from jsonb_array_elements(ai_studio_board(test.cqproj()) -> 'columns') c, jsonb_array_elements(c -> 'cards') x
                    where x ->> 'title' = 'CQ Second') = '[]'::jsonb, 'the board card of work in development offers no move into review');

\echo '   access'
reset role;
select test.check(not has_function_privilege('anon', 'public.ai_studio_review_submit(uuid, jsonb)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_review_decide(uuid, text, text, integer)', 'execute')
              and not has_function_privilege('anon', 'public.ai_studio_task_reviews(uuid)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_code_reviewer(public.ai_studio_tasks, uuid)', 'execute')
              and not has_function_privilege('authenticated', 'private.ai_studio_reviews_json(public.ai_studio_tasks)', 'execute'),
  'nothing is callable without signing in; the helpers not at all');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_task_reviews', 'select')
              and (select relrowsecurity from pg_class where oid = 'public.ai_studio_task_reviews'::regclass), 'the table is read only through the functions; row-level security is on');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from ai_studio_tasks where title like 'CQ %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'CQ %');
delete from ai_studio_projects where name like 'CQ %';
delete from auth.users where email like 'cq.%@example.com';
delete from test.users where name like 'cq\_%';
\echo '=== AI STUDIO PHASE 5A CODE REVIEW TESTS PASSED ==='
