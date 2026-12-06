-- =============================================================================
-- AI Studio developer management, Phase 5d: the QA decision, the completion approval and the definition of done
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §16.4, §16.5, §9.2; owner's decision D4). Needs 5a, 5b (20270414001300, 20270414001400).
--
--  * QA decision (ai_studio_qa_decide): while the task is in Testing, a QA reviewer on the task (ai_studio_task_people, role QA) or the task's
--    approver, never its assignee, records a QA round (ai_studio_task_reviews, kind QA): Approved (every required test case's latest result is
--    Passed or Not applicable, at least one result was recorded, every acceptance criterion is marked met), More testing (stays in Testing) or
--    Returned to development (failure details; the current code review approval no longer applies, §15.3). Approved moves the task to its next
--    stage (Ready for release) or, when that is Done, it waits there for the completion.
--  * Completion (ai_studio_completion_request / ai_studio_completion_decide): at the task's last stage before Done, its assignee asks for the
--    sign-off with the implementation summary, whether the documentation was updated and the known limitations ("none" is an answer). The
--    approver (the Team Lead who gave it, the assignee's Team Lead, the Department Head, an administrator; never the assignee nor the person
--    who asked) approves it only when the definition of done holds, and the task is Done; or asks for changes (it stays) or returns it to
--    development. A type that needs no approver: the assignee's request completes it, under the same definition of done.
--  * The definition of done (private.ai_studio_done_checks), for the type's rules: the latest code review round approved since the work last
--    went back to development; every required test case passed or not applicable; QA approved since then; deployed (Phase 6 adds "verified"
--    with the release records); acceptance criteria all marked met (by QA, or by the approver for a type without QA); the summary, the
--    documentation answer and the limitations given. A refusal lists what is missing.
--  * The moves (private.ai_studio_next_stages, from 20270414001300): Done is no longer a plain move of a typed task (it is the completion),
--    and Testing is left through the QA decision (the approver keeps "send back to development"). The progress form no longer completes a
--    typed task (private.tg_ai_studio_task_stage). A task without a type is unchanged.
--  * When a task enters Testing its QA reviewers are told (a trigger, so every way in tells them).
-- Columns added to ai_studio_task_reviews; functions added; private.ai_studio_next_stages, private.tg_ai_studio_task_stage and
-- private.tg_ai_studio_review_locked redefined. No data is changed or deleted. The code works before this runs (the task window shows no
-- sign-off section, the moves are as before) and with the old code after it (Done is then not offered in the old window: deploy the code
-- first). Safe to run twice.
--
-- Rollback: drop the functions below; run private.ai_studio_next_stages and private.tg_ai_studio_review_locked from 20270414001300 and
--   private.tg_ai_studio_task_stage from 20270414000300 again; drop trigger ai_studio_tasks_testing_notice. The columns can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. What a QA or completion round holds besides a code round
-- ---------------------------------------------------------------------------
-- the acceptance criteria as marked by the decider: [{ text, met }] (the texts of that moment: a criterion edited later counts as not marked)
alter table public.ai_studio_task_reviews add column if not exists criteria jsonb;
-- the completion request's answer to "was the documentation updated?"
alter table public.ai_studio_task_reviews add column if not exists documentation_updated boolean;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.ai_studio_task_reviews'::regclass and conname = 'ai_studio_task_reviews_criteria_check') then
    alter table public.ai_studio_task_reviews add constraint ai_studio_task_reviews_criteria_check
      check (criteria is null or (jsonb_typeof(criteria) = 'array' and jsonb_array_length(criteria) <= 20));
  end if;
end $$;

-- 20270414001300 with the two new columns: what was asked never changes (the documentation answer), a decision (with its criteria) is made once
create or replace function private.tg_ai_studio_review_locked()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.task_id, new.kind, new.round, new.submitted_by, new.submitted_at, new.repository_url, new.branch, new.pr_urls, new.commit_ref, new.summary,
      new.files_summary, new.decisions, new.limitations, new.evidence_source, new.client_request_id, new.documentation_updated)
     is distinct from
     (old.task_id, old.kind, old.round, old.submitted_by, old.submitted_at, old.repository_url, old.branch, old.pr_urls, old.commit_ref, old.summary,
      old.files_summary, old.decisions, old.limitations, old.evidence_source, old.client_request_id, old.documentation_updated) then
    raise exception 'CONFLICT: A submitted review cannot be changed. Submit a new round.' using errcode = 'P0001';
  end if;
  if old.decision <> 'PENDING' and (new.decision, new.comments, new.reviewer_id, new.decided_at, new.criteria)
                                 is distinct from (old.decision, old.comments, old.reviewer_id, old.decided_at, old.criteria) then
    raise exception 'CONFLICT: This round was already decided.' using errcode = 'P0001';
  end if;
  if old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at then
    raise exception 'CONFLICT: A newer round was already submitted.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_review_locked() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- since when the work counts: the last time the task went (back) into development. An approval given before that is about older work.
create or replace function private.ai_studio_work_since(p_task uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select coalesce(max(u.created_at), '-infinity'::timestamptz)
    from public.ai_studio_task_updates u where u.task_id = p_task and u.stage_to = 'IN_DEVELOPMENT'
$$;
revoke all on function private.ai_studio_work_since(uuid) from public, anon, authenticated;

-- the task's acceptance criteria, as texts (stored as [{ text }] since 20270414000200; a plain string is read too)
create or replace function private.ai_studio_criteria(t public.ai_studio_tasks)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(v order by n), array[]::text[])
    from jsonb_array_elements(case when jsonb_typeof(t.acceptance_criteria) = 'array' then t.acceptance_criteria else '[]'::jsonb end) with ordinality a(x, n)
   cross join lateral (select nullif(btrim(case jsonb_typeof(x) when 'string' then x #>> '{}' when 'object' then x ->> 'text' end), '') v) y
   where v is not null
$$;
revoke all on function private.ai_studio_criteria(public.ai_studio_tasks) from public, anon, authenticated;

-- the marks sent ([true, false, ...], one per criterion, in order) as stored: [{ text, met }]
create or replace function private.ai_studio_criteria_marks(t public.ai_studio_tasks, p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_texts text[] := private.ai_studio_criteria(t);
  v_out jsonb := '[]'::jsonb;
  i integer;
begin
  if coalesce(array_length(v_texts, 1), 0) = 0 then return '[]'::jsonb; end if;
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> array_length(v_texts, 1) then
    raise exception 'VALIDATION_ERROR: Mark each acceptance criterion as met or not met.' using errcode = 'P0001';
  end if;
  for i in 1 .. array_length(v_texts, 1) loop
    if jsonb_typeof(p -> (i - 1)) <> 'boolean' then
      raise exception 'VALIDATION_ERROR: Mark each acceptance criterion as met or not met.' using errcode = 'P0001';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('text', v_texts[i], 'met', (p ->> (i - 1))::boolean));
  end loop;
  return v_out;
end $$;
revoke all on function private.ai_studio_criteria_marks(public.ai_studio_tasks, jsonb) from public, anon, authenticated;

-- every current criterion is in the marks, marked met
create or replace function private.ai_studio_criteria_met(t public.ai_studio_tasks, p_marks jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select not exists (
    select 1 from unnest(private.ai_studio_criteria(t)) c(text)
     where not coalesce(p_marks, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('text', c.text, 'met', true)))
$$;
revoke all on function private.ai_studio_criteria_met(public.ai_studio_tasks, jsonb) from public, anon, authenticated;

-- who records the QA decision: a QA reviewer on the task or its approver, never its assignee
create or replace function private.ai_studio_qa_decider(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD', 'LEAD', 'MEMBER')
     and auth.uid() is distinct from t.assignee_id
     and (private.ai_studio_is_approver(t)
          or exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid() and p.role = 'QA')), false)
$$;
revoke all on function private.ai_studio_qa_decider(public.ai_studio_tasks) from public, anon, authenticated;

-- who approves the completion: the task's approver, never its assignee nor the person who asked for it
create or replace function private.ai_studio_completion_approver(t public.ai_studio_tasks, p_submitter uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD', 'LEAD')
     and auth.uid() is distinct from t.assignee_id and auth.uid() is distinct from p_submitter
     and private.ai_studio_is_approver(t), false)
$$;
revoke all on function private.ai_studio_completion_approver(public.ai_studio_tasks, uuid) from public, anon, authenticated;

-- the stage a typed task completes from (the one before Done on its path)
create or replace function private.ai_studio_last_stage(p_type text)
returns text language sql stable security definer set search_path = '' as $$
  select p[array_length(p, 1) - 1] from (select private.ai_studio_stage_path(p_type) p) x
$$;
revoke all on function private.ai_studio_last_stage(text) from public, anon, authenticated;

-- the required test cases: how many, and how many passed or are not applicable (their latest result)
create or replace function private.ai_studio_required_tests(p_task uuid)
returns table (required integer, settled integer, results integer)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where c.id is not null and c.required)::integer,
         count(*) filter (where c.id is not null and c.required and l.result in ('PASSED', 'NOT_APPLICABLE'))::integer,
         (select count(*) from public.ai_studio_test_runs r where r.task_id = p_task and r.result <> 'IN_PROGRESS')::integer
    from public.ai_studio_test_cases c
    left join lateral (select r.result from public.ai_studio_test_runs r where r.case_id = c.id order by r.seq desc limit 1) l on true
   where c.task_id = p_task and c.removed_at is null
$$;
revoke all on function private.ai_studio_required_tests(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The definition of done: [{ key, label, ok, detail }] for the task's type, against a completion round (null: none asked for yet)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_done_checks(t public.ai_studio_tasks, c public.ai_studio_task_reviews)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  x public.ai_studio_task_type_rules;
  v_since timestamptz := private.ai_studio_work_since(t.id);
  v_code public.ai_studio_task_reviews;
  v_qa public.ai_studio_task_reviews;
  v_req integer;
  v_settled integer;
  v_results integer;
  v_n integer := coalesce(array_length(private.ai_studio_criteria(t), 1), 0);
  v_marks jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  select * into x from public.ai_studio_task_type_rules where task_type = t.task_type;
  if coalesce(x.needs_review, false) then
    select * into v_code from public.ai_studio_task_reviews r where r.task_id = t.id and r.kind = 'CODE' order by r.round desc limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object('key', 'CODE_REVIEW', 'label', 'Code review approved',
      'ok', v_code.id is not null and v_code.decision = 'APPROVED' and v_code.superseded_at is null and v_code.decided_at > v_since,
      'detail', case when v_code.id is null then 'Nothing was submitted for code review.'
                     when v_code.decision = 'APPROVED' and v_code.superseded_at is null and v_code.decided_at > v_since then format('Round %s approved.', v_code.round)
                     when v_code.decision = 'APPROVED' then format('The approval of round %s no longer applies (the work went back to development).', v_code.round)
                     when v_code.decision = 'PENDING' then format('Round %s waits for review.', v_code.round)
                     else format('Round %s was not approved.', v_code.round) end));
  end if;
  if coalesce(x.needs_qa, false) then
    select r.required, r.settled, r.results into v_req, v_settled, v_results from private.ai_studio_required_tests(t.id) r;
    v_out := v_out || jsonb_build_array(jsonb_build_object('key', 'TESTS', 'label', 'Required tests passed',
      'ok', v_results > 0 and v_settled = v_req,
      'detail', case when v_results = 0 then 'No test result was recorded.'
                     when v_req = 0 then 'No required test case; results were recorded.'
                     else format('%s of %s required test cases passed or not applicable.', v_settled, v_req) end));
    select * into v_qa from public.ai_studio_task_reviews r where r.task_id = t.id and r.kind = 'QA' order by r.round desc limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object('key', 'QA', 'label', 'QA approved',
      'ok', v_qa.id is not null and v_qa.decision = 'APPROVED' and v_qa.superseded_at is null and v_qa.decided_at > v_since,
      'detail', case when v_qa.id is null then 'No QA decision yet.'
                     when v_qa.decision = 'APPROVED' and v_qa.superseded_at is null and v_qa.decided_at > v_since then format('Approved by %s.', (select full_name from public.profiles where id = v_qa.reviewer_id))
                     when v_qa.decision = 'APPROVED' then 'The QA approval no longer applies (the work went back to development).'
                     when v_qa.decision = 'CHANGES_REQUESTED' then 'QA asked for more testing.'
                     else 'QA returned it to development.' end));
    v_marks := case when v_qa.decision = 'APPROVED' and v_qa.superseded_at is null and v_qa.decided_at > v_since then v_qa.criteria end;
  else
    v_marks := c.criteria;
  end if;
  v_out := v_out || jsonb_build_array(jsonb_build_object('key', 'CRITERIA', 'label', 'Acceptance criteria met',
    'ok', v_n = 0 or (v_marks is not null and private.ai_studio_criteria_met(t, v_marks)),
    'detail', case when v_n = 0 then 'The task has no acceptance criteria.'
                   when v_marks is null then case when coalesce(x.needs_qa, false) then 'Marked by QA when it approves.' else 'Marked by the approver when completing.' end
                   when private.ai_studio_criteria_met(t, v_marks) then format('All %s met.', v_n)
                   else format('%s of %s marked met.', (select count(*) from unnest(private.ai_studio_criteria(t)) cr(text)
                                                         where v_marks @> jsonb_build_array(jsonb_build_object('text', cr.text, 'met', true))), v_n) end));
  if coalesce(x.needs_release, false) then
    v_out := v_out || jsonb_build_array(jsonb_build_object('key', 'DEPLOYED', 'label', 'Deployed',
      'ok', t.dev_stage = 'DEPLOYED',
      'detail', case when t.dev_stage = 'DEPLOYED' then 'Marked deployed.' else 'Not marked deployed yet.' end));
  end if;
  v_out := v_out || jsonb_build_array(
    jsonb_build_object('key', 'SUMMARY', 'label', 'Implementation summary', 'ok', c.id is not null and length(coalesce(c.summary, '')) >= 10,
                       'detail', case when c.id is null then 'Given when the assignee asks for completion.' else 'Given.' end),
    jsonb_build_object('key', 'DOCUMENTATION', 'label', 'Documentation answered', 'ok', c.id is not null and c.documentation_updated is not null,
                       'detail', case when c.documentation_updated then 'Updated.' when not c.documentation_updated then 'Not needed or not updated (stated).'
                                      else 'Given when the assignee asks for completion.' end),
    jsonb_build_object('key', 'LIMITATIONS', 'label', 'Known limitations answered', 'ok', c.id is not null and length(coalesce(c.limitations, '')) >= 2,
                       'detail', case when c.id is null then 'Given when the assignee asks for completion.' else 'Given.' end));
  return v_out;
end $$;
revoke all on function private.ai_studio_done_checks(public.ai_studio_tasks, public.ai_studio_task_reviews) from public, anon, authenticated;

-- what is still missing, as one sentence (null: nothing)
create or replace function private.ai_studio_done_missing(p_checks jsonb)
returns text language sql immutable set search_path = '' as $$
  select string_agg((x ->> 'label') || ' (' || (x ->> 'detail') || ')', '; ' order by n)
    from jsonb_array_elements(p_checks) with ordinality a(x, n) where not (x ->> 'ok')::boolean
$$;
revoke all on function private.ai_studio_done_missing(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The sign-off section of the task window, for the caller (who may open the task: checked by the callers)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_signoff_json(t public.ai_studio_tasks)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  x public.ai_studio_task_type_rules;
  v_me uuid := auth.uid();
  v_last text;
  v_open boolean := private.ai_studio_task_open(t);
  c public.ai_studio_task_reviews;
  v_req integer;
  v_settled integer;
  v_results integer;
begin
  select * into x from public.ai_studio_task_type_rules where task_type = t.task_type;
  v_last := private.ai_studio_last_stage(t.task_type);
  -- the current completion request, unless the work went back to development after it (then it is about older work)
  select * into c from public.ai_studio_task_reviews r
   where r.task_id = t.id and r.kind = 'COMPLETION' and r.superseded_at is null and r.submitted_at > private.ai_studio_work_since(t.id)
   order by r.round desc limit 1;
  select r.required, r.settled, r.results into v_req, v_settled, v_results from private.ai_studio_required_tests(t.id) r;
  return jsonb_build_object(
    'taskId', t.id, 'version', t.version, 'devStage', t.dev_stage, 'lastStage', v_last, 'open', v_open,
    'needsReview', coalesce(x.needs_review, false), 'needsQa', coalesce(x.needs_qa, false), 'needsRelease', coalesce(x.needs_release, false),
    'needsApproval', coalesce(x.needs_approval, true),
    'criteria', to_jsonb(private.ai_studio_criteria(t)),
    'tests', jsonb_build_object('required', v_req, 'settled', v_settled, 'results', v_results),
    'qaPeople', coalesce((select jsonb_agg(jsonb_build_object('id', p.profile_id, 'name', pf.full_name) order by pf.full_name)
                            from public.ai_studio_task_people p join public.profiles pf on pf.id = p.profile_id
                           where p.task_id = t.id and p.role = 'QA'), '[]'::jsonb),
    'canDecideQa', v_open and coalesce(x.needs_qa, false) and t.dev_stage = 'TESTING' and private.ai_studio_qa_decider(t),
    'canRequest', v_open and t.task_type is not null and t.assignee_id = v_me and t.dev_stage = v_last,
    'canDecideCompletion', v_open and c.id is not null and c.decision = 'PENDING' and t.dev_stage = v_last
                           and private.ai_studio_completion_approver(t, c.submitted_by),
    'codeSummary', (select r.summary from public.ai_studio_task_reviews r where r.task_id = t.id and r.kind = 'CODE' order by r.round desc limit 1),
    'checks', private.ai_studio_done_checks(t, c),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'kind', v.kind, 'round', v.round, 'current', v.superseded_at is null,
        'submittedById', v.submitted_by, 'submittedByName', s.full_name, 'submittedAt', v.submitted_at,
        'summary', v.summary, 'documentationUpdated', v.documentation_updated, 'limitations', v.limitations,
        'criteria', coalesce(v.criteria, '[]'::jsonb),
        'decision', v.decision, 'reviewerId', v.reviewer_id, 'reviewerName', d.full_name, 'comments', v.comments, 'decidedAt', v.decided_at,
        'supersededAt', v.superseded_at) order by v.submitted_at desc, v.round desc)
        from public.ai_studio_task_reviews v
        left join public.profiles s on s.id = v.submitted_by
        left join public.profiles d on d.id = v.reviewer_id
       where v.task_id = t.id and v.kind in ('QA', 'COMPLETION')), '[]'::jsonb));
end $$;
revoke all on function private.ai_studio_signoff_json(public.ai_studio_tasks) from public, anon, authenticated;

create or replace function public.ai_studio_task_signoff(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return private.ai_studio_signoff_json(t);
end $$;

-- ---------------------------------------------------------------------------
-- 5. The QA decision
-- ---------------------------------------------------------------------------
-- p: { decision: APPROVED | CHANGES_REQUESTED (more testing) | REJECTED (returned to development), comments, criteria: [boolean], expectedVersion,
--      clientRequestId }
create or replace function public.ai_studio_qa_decide(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  r public.ai_studio_task_reviews;
  v_decision text;
  v_comments text;
  v_req text;
  v_ver integer;
  v_marks jsonb;
  v_required integer;
  v_settled integer;
  v_results integer;
  v_path text[];
  v_next text;
  v_to text;
  v_from text;
  v_round integer;
  v_name text;
  v_note text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the decision as an object.' using errcode = 'P0001'; end if;
  v_decision := p ->> 'decision';
  if v_decision is null or v_decision not in ('APPROVED', 'CHANGES_REQUESTED', 'REJECTED') then
    raise exception 'VALIDATION_ERROR: Approve, ask for more testing or return it to development.' using errcode = 'P0001';
  end if;
  v_comments := nullif(btrim(coalesce(p ->> 'comments', '')), '');
  if v_comments is not null and length(v_comments) > 4000 then raise exception 'VALIDATION_ERROR: The remarks can have at most 4000 characters.' using errcode = 'P0001'; end if;
  v_req := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if p ? 'expectedVersion' and jsonb_typeof(p -> 'expectedVersion') <> 'null' then
    if jsonb_typeof(p -> 'expectedVersion') <> 'number' then raise exception 'VALIDATION_ERROR: The version is a number.' using errcode = 'P0001'; end if;
    v_ver := (p ->> 'expectedVersion')::integer;
  end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  -- the same request again (a double click, a retry after a lost answer): it was decided once
  if v_req is not null and exists (select 1 from public.ai_studio_task_reviews x where x.task_id = t.id and x.submitted_by = v_me and x.client_request_id = v_req) then
    return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', true);
  end if;
  if not private.ai_studio_qa_decider(t) then
    if v_me = t.assignee_id then raise exception 'FORBIDDEN: You cannot pass QA on your own work.' using errcode = '42501'; end if;
    raise exception 'FORBIDDEN: Only a QA reviewer on the task or its approver records the QA decision.' using errcode = '42501';
  end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if t.task_type is null or not exists (select 1 from public.ai_studio_task_type_rules x where x.task_type = t.task_type and x.needs_qa) then
    raise exception 'VALIDATION_ERROR: This task''s type has no QA.' using errcode = 'P0001';
  end if;
  if t.dev_stage <> 'TESTING' then raise exception 'CONFLICT: The task is not in testing. Load the latest version.' using errcode = 'P0001'; end if;
  if v_ver is not null and v_ver <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  if v_decision <> 'APPROVED' and (v_comments is null or length(v_comments) < 3) then
    raise exception 'VALIDATION_ERROR: Say what failed or what is still to test (at least 3 characters).' using errcode = 'P0001';
  end if;
  if v_decision = 'APPROVED' then
    v_marks := private.ai_studio_criteria_marks(t, p -> 'criteria');
    if not private.ai_studio_criteria_met(t, v_marks) then
      raise exception 'VALIDATION_ERROR: Every acceptance criterion must be met to approve. Ask for more testing or return it to development instead.' using errcode = 'P0001';
    end if;
    select x.required, x.settled, x.results into v_required, v_settled, v_results from private.ai_studio_required_tests(t.id) x;
    if v_results = 0 then raise exception 'VALIDATION_ERROR: Record at least one test result before approving.' using errcode = 'P0001'; end if;
    if v_settled < v_required then
      raise exception 'VALIDATION_ERROR: % of % required test cases have not passed. Each needs a Passed or Not applicable result.', v_required - v_settled, v_required
        using errcode = 'P0001';
    end if;
  elsif p ? 'criteria' and jsonb_typeof(p -> 'criteria') = 'array' then
    v_marks := private.ai_studio_criteria_marks(t, p -> 'criteria');
  end if;

  update public.ai_studio_task_reviews set superseded_at = now() where task_id = t.id and kind = 'QA' and superseded_at is null;
  select coalesce(max(round), 0) + 1 into v_round from public.ai_studio_task_reviews where task_id = t.id and kind = 'QA';
  insert into public.ai_studio_task_reviews (task_id, kind, round, submitted_by, client_request_id, reviewer_id, decision, comments, decided_at, criteria)
  values (t.id, 'QA', v_round, v_me, v_req, v_me, v_decision, v_comments, now(), v_marks)
  returning * into r;
  v_path := private.ai_studio_stage_path(t.task_type);
  v_next := v_path[array_position(v_path, 'TESTING') + 1];
  v_from := t.dev_stage;
  v_to := case v_decision when 'APPROVED' then case when v_next is null or v_next = 'DONE' then 'TESTING' else v_next end
                          when 'REJECTED' then 'IN_DEVELOPMENT' else 'TESTING' end;
  if v_decision = 'REJECTED' then
    -- QA failed: the code review approval was about the work that failed (§15.3)
    update public.ai_studio_task_reviews set superseded_at = now() where task_id = t.id and kind = 'CODE' and superseded_at is null and decision = 'APPROVED';
  end if;
  v_note := case v_decision when 'APPROVED' then format('QA approved (round %s).', v_round)
                            when 'CHANGES_REQUESTED' then format('QA asked for more testing (round %s).', v_round)
                            else format('QA returned it to development (round %s).', v_round) end || coalesce(' ' || v_comments, '');
  update public.ai_studio_tasks set dev_stage = v_to, last_update_note = left(v_note, 2000), last_update_at = now() where id = t.id returning * into t;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
  values (t.id, v_me, v_name, 'QA', t.status, t.progress, left(v_note, 2000), v_from, case when v_to <> v_from then v_to end,
          jsonb_build_object('reviewId', r.id, 'kind', 'QA', 'round', v_round, 'decision', v_decision));
  perform private.write_audit('AI_STUDIO_QA_DECIDED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('reviewId', r.id, 'round', v_round, 'decision', v_decision, 'from', v_from, 'to', v_to,
                       'criteria', coalesce(jsonb_array_length(v_marks), 0)));
  if t.assignee_id is not null and t.assignee_id is distinct from v_me then
    perform private.notify(t.assignee_id, 'AI_STUDIO_QA_DECIDED',
      case v_decision when 'APPROVED' then format('QA approved: %s', t.title)
                      when 'CHANGES_REQUESTED' then format('More testing needed: %s', t.title)
                      else format('Returned by QA: %s', t.title) end,
      coalesce(v_comments, format('%s approved it in QA.', v_name)), 'ai_studio_task', t.id);
  end if;
  return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', false);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Asking for the completion (the assignee)
-- ---------------------------------------------------------------------------
-- p: { summary, documentationUpdated: boolean, limitations, criteria: [boolean] (only a type with no QA and no approver), expectedVersion,
--      clientRequestId }
create or replace function public.ai_studio_completion_request(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  r public.ai_studio_task_reviews;
  x public.ai_studio_task_type_rules;
  v_req text;
  v_ver integer;
  v_summary text;
  v_limits text;
  v_docs boolean;
  v_marks jsonb;
  v_round integer;
  v_checks jsonb;
  v_missing text;
  v_name text;
  v_lead uuid;
  v_from text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the request as an object.' using errcode = 'P0001'; end if;
  v_req := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if p ? 'expectedVersion' and jsonb_typeof(p -> 'expectedVersion') <> 'null' then
    if jsonb_typeof(p -> 'expectedVersion') <> 'number' then raise exception 'VALIDATION_ERROR: The version is a number.' using errcode = 'P0001'; end if;
    v_ver := (p ->> 'expectedVersion')::integer;
  end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if v_req is not null and exists (select 1 from public.ai_studio_task_reviews y where y.task_id = t.id and y.submitted_by = v_me and y.client_request_id = v_req) then
    return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', true);
  end if;
  if t.assignee_id is distinct from v_me then raise exception 'FORBIDDEN: Only the assignee asks for the completion.' using errcode = '42501'; end if;
  if t.task_type is null then
    raise exception 'VALIDATION_ERROR: A task without a type is completed with Update progress, as before.' using errcode = 'P0001';
  end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if t.dev_stage <> private.ai_studio_last_stage(t.task_type) then
    raise exception 'VALIDATION_ERROR: Ask for the completion at the task''s last stage (%).', initcap(replace(lower(private.ai_studio_last_stage(t.task_type)), '_', ' '))
      using errcode = 'P0001';
  end if;
  if v_ver is not null and v_ver <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  v_summary := nullif(btrim(coalesce(p ->> 'summary', '')), '');
  if v_summary is null or length(v_summary) < 10 then raise exception 'VALIDATION_ERROR: Say what was done (at least 10 characters).' using errcode = 'P0001'; end if;
  if length(v_summary) > 4000 then raise exception 'VALIDATION_ERROR: The summary can have at most 4000 characters.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p -> 'documentationUpdated') is distinct from 'boolean' then
    raise exception 'VALIDATION_ERROR: Say whether the documentation was updated.' using errcode = 'P0001';
  end if;
  v_docs := (p ->> 'documentationUpdated')::boolean;
  v_limits := nullif(btrim(coalesce(p ->> 'limitations', '')), '');
  if v_limits is null or length(v_limits) < 2 then
    raise exception 'VALIDATION_ERROR: Name the known limitations, or write "none".' using errcode = 'P0001';
  end if;
  if length(v_limits) > 4000 then raise exception 'VALIDATION_ERROR: The limitations can have at most 4000 characters.' using errcode = 'P0001'; end if;
  select * into x from public.ai_studio_task_type_rules where task_type = t.task_type;
  -- a type with no QA and no approver: the assignee marks the criteria (nobody else signs it off)
  if not coalesce(x.needs_approval, true) and not coalesce(x.needs_qa, false) then
    v_marks := private.ai_studio_criteria_marks(t, p -> 'criteria');
  end if;

  update public.ai_studio_task_reviews set superseded_at = now() where task_id = t.id and kind = 'COMPLETION' and superseded_at is null;
  select coalesce(max(y.round), 0) + 1 into v_round from public.ai_studio_task_reviews y where y.task_id = t.id and y.kind = 'COMPLETION';
  insert into public.ai_studio_task_reviews (task_id, kind, round, submitted_by, summary, limitations, documentation_updated, client_request_id)
  values (t.id, 'COMPLETION', v_round, v_me, v_summary, v_limits, v_docs, v_req)
  returning * into r;
  select full_name into v_name from public.profiles where id = v_me;
  v_from := t.dev_stage;

  if not coalesce(x.needs_approval, true) then
    -- no approver for this type: the request completes it, under the same definition of done
    update public.ai_studio_task_reviews set criteria = v_marks where id = r.id returning * into r;
    v_checks := private.ai_studio_done_checks(t, r);
    v_missing := private.ai_studio_done_missing(v_checks);
    if v_missing is not null then raise exception 'VALIDATION_ERROR: Not done yet: %.', v_missing using errcode = 'P0001'; end if;
    update public.ai_studio_task_reviews set decision = 'APPROVED', decided_at = now(), comments = 'No approval needed for this type.' where id = r.id returning * into r;
    update public.ai_studio_tasks
       set dev_stage = 'DONE', progress = 100, completed_at = now(), completion_note = left(v_summary, 2000),
           last_update_note = 'Completed.', last_update_at = now()
     where id = t.id returning * into t;
    insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
    values (t.id, v_me, v_name, 'STAGE', t.status, t.progress, 'Completed (this type needs no approver).', v_from, 'DONE',
            jsonb_build_object('reviewId', r.id, 'kind', 'COMPLETION', 'round', v_round, 'checks', v_checks));
    perform private.write_audit('AI_STUDIO_TASK_COMPLETED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
      jsonb_build_object('reviewId', r.id, 'round', v_round, 'approvedBy', null, 'from', v_from));
    perform private.notify(t.assigned_by, 'AI_STUDIO_TASK_STAGE', format('Done: %s', t.title), format('%s completed it.', v_name), 'ai_studio_task', t.id);
    return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', false);
  end if;

  update public.ai_studio_tasks set last_update_note = 'Asked for the completion.', last_update_at = now() where id = t.id returning * into t;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_name, 'REVIEW', t.status, t.progress, format('Asked for the completion (request %s).', v_round),
          jsonb_build_object('reviewId', r.id, 'kind', 'COMPLETION', 'round', v_round, 'submitted', true));
  perform private.write_audit('AI_STUDIO_COMPLETION_REQUESTED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('reviewId', r.id, 'round', v_round, 'documentationUpdated', v_docs));
  -- whoever may approve it hears: the person who gave it and the assignee's Team Lead
  if t.assigned_by is distinct from v_me then
    perform private.notify(t.assigned_by, 'AI_STUDIO_COMPLETION_REQUESTED', format('Ready to complete: %s', t.title),
      format('%s asks you to sign it off.', v_name), 'ai_studio_task', t.id);
  end if;
  v_lead := private.direct_lead_of(t.assignee_id);
  if v_lead is not null and v_lead is distinct from t.assigned_by and v_lead is distinct from v_me then
    perform private.notify(v_lead, 'AI_STUDIO_COMPLETION_REQUESTED', format('Ready to complete: %s', t.title),
      format('%s asks you to sign it off.', v_name), 'ai_studio_task', t.id);
  end if;
  return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', false);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Deciding the completion (the approver)
-- ---------------------------------------------------------------------------
-- p: { decision: APPROVED | CHANGES_REQUESTED (stays: fix the request) | REJECTED (back to development), comments, criteria: [boolean] (a type
--      without QA), expectedVersion }
create or replace function public.ai_studio_completion_decide(p_review uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_task uuid;
  t public.ai_studio_tasks;
  r public.ai_studio_task_reviews;
  x public.ai_studio_task_type_rules;
  v_decision text;
  v_comments text;
  v_ver integer;
  v_marks jsonb;
  v_checks jsonb;
  v_missing text;
  v_from text;
  v_to text;
  v_name text;
  v_note text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the decision as an object.' using errcode = 'P0001'; end if;
  v_decision := p ->> 'decision';
  if v_decision is null or v_decision not in ('APPROVED', 'CHANGES_REQUESTED', 'REJECTED') then
    raise exception 'VALIDATION_ERROR: Approve, ask for changes or return it to development.' using errcode = 'P0001';
  end if;
  v_comments := nullif(btrim(coalesce(p ->> 'comments', '')), '');
  if v_comments is not null and length(v_comments) > 4000 then raise exception 'VALIDATION_ERROR: The comments can have at most 4000 characters.' using errcode = 'P0001'; end if;
  if p ? 'expectedVersion' and jsonb_typeof(p -> 'expectedVersion') <> 'null' then
    if jsonb_typeof(p -> 'expectedVersion') <> 'number' then raise exception 'VALIDATION_ERROR: The version is a number.' using errcode = 'P0001'; end if;
    v_ver := (p ->> 'expectedVersion')::integer;
  end if;
  select task_id into v_task from public.ai_studio_task_reviews where id = p_review and kind = 'COMPLETION';
  if v_task is null then raise exception 'NOT_FOUND: Completion request not found.' using errcode = 'P0001'; end if;
  -- the task first, then the round (the order every writer uses)
  select * into t from public.ai_studio_tasks where id = v_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Completion request not found.' using errcode = 'P0001'; end if;
  select * into r from public.ai_studio_task_reviews where id = p_review for update;
  if r.decision <> 'PENDING' then
    if r.reviewer_id = v_me and r.decision = v_decision then return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', true); end if;
    raise exception 'CONFLICT: This request was already decided.' using errcode = 'P0001';
  end if;
  if not private.ai_studio_completion_approver(t, r.submitted_by) then
    if v_me = t.assignee_id or v_me = r.submitted_by then raise exception 'FORBIDDEN: You cannot sign off your own work.' using errcode = '42501'; end if;
    raise exception 'FORBIDDEN: Only the task''s approver (the Team Lead who gave it, the assignee''s Team Lead or the Department Head) completes it.' using errcode = '42501';
  end if;
  if r.superseded_at is not null then raise exception 'CONFLICT: A newer request was made. Decide that one.' using errcode = 'P0001'; end if;
  if not private.ai_studio_task_open(t) or t.dev_stage <> private.ai_studio_last_stage(t.task_type) then
    raise exception 'CONFLICT: The task is no longer at its last stage. Load the latest version.' using errcode = 'P0001';
  end if;
  if r.submitted_at <= private.ai_studio_work_since(t.id) then
    raise exception 'CONFLICT: The work went back to development after this request. The assignee asks again when it is ready.' using errcode = 'P0001';
  end if;
  if v_ver is not null and v_ver <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  if v_decision <> 'APPROVED' and (v_comments is null or length(v_comments) < 3) then
    raise exception 'VALIDATION_ERROR: Say what needs to change (at least 3 characters).' using errcode = 'P0001';
  end if;
  select * into x from public.ai_studio_task_type_rules where task_type = t.task_type;
  if not coalesce(x.needs_qa, false) and (v_decision = 'APPROVED' or (p ? 'criteria' and jsonb_typeof(p -> 'criteria') = 'array')) then
    -- no QA for this type: the approver marks the criteria
    v_marks := private.ai_studio_criteria_marks(t, p -> 'criteria');
  end if;

  update public.ai_studio_task_reviews set decision = v_decision, comments = v_comments, reviewer_id = v_me, decided_at = now(), criteria = v_marks
   where id = r.id returning * into r;
  v_from := t.dev_stage;
  select full_name into v_name from public.profiles where id = v_me;
  if v_decision = 'APPROVED' then
    v_checks := private.ai_studio_done_checks(t, r);
    v_missing := private.ai_studio_done_missing(v_checks);
    if v_missing is not null then raise exception 'VALIDATION_ERROR: Not done yet: %.', v_missing using errcode = 'P0001'; end if;
    v_to := 'DONE';
    v_note := 'Completed: signed off by ' || coalesce(v_name, 'the approver') || '.' || coalesce(' ' || v_comments, '');
    update public.ai_studio_tasks
       set dev_stage = 'DONE', progress = 100, completed_at = now(), completion_note = left(r.summary, 2000),
           last_update_note = left(v_note, 2000), last_update_at = now()
     where id = t.id returning * into t;
  else
    v_to := case v_decision when 'REJECTED' then 'IN_DEVELOPMENT' else v_from end;
    v_note := case v_decision when 'REJECTED' then 'Completion refused: back to development.' else 'Completion: changes asked for.' end || ' ' || v_comments;
    update public.ai_studio_tasks set dev_stage = v_to, last_update_note = left(v_note, 2000), last_update_at = now() where id = t.id returning * into t;
  end if;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
  values (t.id, v_me, v_name, case when v_to <> v_from then 'STAGE' else 'REVIEW' end, t.status, t.progress, left(v_note, 2000),
          case when v_to <> v_from then v_from end, case when v_to <> v_from then v_to end,
          jsonb_build_object('reviewId', r.id, 'kind', 'COMPLETION', 'round', r.round, 'decision', v_decision, 'checks', v_checks));
  perform private.write_audit(case when v_decision = 'APPROVED' then 'AI_STUDIO_TASK_COMPLETED' else 'AI_STUDIO_COMPLETION_DECIDED' end,
    'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('reviewId', r.id, 'round', r.round, 'decision', v_decision, 'approvedBy', case when v_decision = 'APPROVED' then v_me end,
                       'from', v_from, 'to', v_to));
  if t.assignee_id is not null and t.assignee_id is distinct from v_me then
    perform private.notify(t.assignee_id, 'AI_STUDIO_COMPLETION_DECIDED',
      case v_decision when 'APPROVED' then format('Done: %s', t.title)
                      when 'CHANGES_REQUESTED' then format('Changes asked before completion: %s', t.title)
                      else format('Back to development: %s', t.title) end,
      coalesce(v_comments, format('%s signed it off.', v_name)), 'ai_studio_task', t.id);
  end if;
  return private.ai_studio_signoff_json(t) || jsonb_build_object('duplicate', false);
end $$;

-- ---------------------------------------------------------------------------
-- 8. The moves (20270414001300): Done is the completion; Testing is left through the QA decision
-- ---------------------------------------------------------------------------
-- Changed from 20270414001300 only where the next stage is Done (no plain move: the sign-off section) and in Testing when the type needs QA
-- (the approver keeps "send back to development"). Reopening a Done task, and every other stage, answer as before.
create or replace function private.ai_studio_next_stages(t public.ai_studio_tasks)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_path text[];
  v_i integer;
  v_next text;
  v_owner boolean := t.assignee_id = auth.uid();
  v_approver boolean := private.ai_studio_is_approver(t);
  v_out jsonb := '[]'::jsonb;
begin
  if t.task_type is null or t.dev_stage in ('BACKLOG', 'CANCELLED') then return v_out; end if;
  v_path := private.ai_studio_stage_path(t.task_type);
  if t.dev_stage = 'DONE' then
    if v_approver then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true, 'reopen', true)); end if;
    return v_out;
  end if;
  v_i := array_position(v_path, t.dev_stage);
  if v_i is null then v_i := 3; end if;   -- a stage the type no longer needs (its rule changed): carry on from development
  v_next := v_path[v_i + 1];
  if t.dev_stage = 'ASSIGNED' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'PLANNING', 'back', false, 'needsNote', false),
                                               jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'PLANNING' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'IN_DEVELOPMENT' then
    -- the assignee hands it on; code review is reached by submitting the work (20270414001300), Done by the completion (20270414001600)
    if v_owner and v_next not in ('CODE_REVIEW', 'DONE') then
      v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    end if;
  elsif t.dev_stage = 'CODE_REVIEW' and 'CODE_REVIEW' = any (v_path) then
    -- the review decides; the approver may still send the work back
    if v_approver then
      if v_next <> 'DONE' and exists (select 1 from public.ai_studio_task_reviews r where r.task_id = t.id and r.kind = 'CODE' and r.superseded_at is null and r.decision = 'APPROVED') then
        v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true));
    end if;
  elsif t.dev_stage = 'TESTING' and 'TESTING' = any (v_path) then
    -- the QA decision moves it on (20270414001600); the approver may still send the work back
    if v_approver then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true)); end if;
  elsif v_approver then
    -- release (and review or testing where the type no longer needs them): the approver moves it on, or sends it back with a reason
    if v_next <> 'DONE' then v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false)); end if;
    if t.dev_stage in ('CODE_REVIEW', 'TESTING') then
      v_out := v_out || jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true));
    end if;
  end if;
  return v_out;
end $$;
revoke all on function private.ai_studio_next_stages(public.ai_studio_tasks) from public, anon, authenticated;

-- 20270414000300, the progress form: a typed task is never completed with it now (the sign-off checks the definition of done)
create or replace function private.tg_ai_studio_task_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.dev_stage is distinct from old.dev_stage then
    -- a stage move (ai_studio_task_move): the status follows; working on it again takes it off hold
    new.stage_changed_at := now();
    new.status := case when new.dev_stage in ('BACKLOG', 'ASSIGNED') then 'ASSIGNED'
                       when new.dev_stage = 'DONE' then 'COMPLETED'
                       when new.dev_stage = 'CANCELLED' then new.status
                       else 'IN_PROGRESS' end;
  elsif new.status is distinct from old.status then
    -- the earlier progress form (ai_studio_task_update): a typed task is completed through its sign-off (20270414001600)
    if new.status = 'COMPLETED' and new.task_type is not null then
      raise exception 'VALIDATION_ERROR: This task is completed through its sign-off: at its last stage, open it and ask for the completion.'
        using errcode = 'P0001';
    end if;
    new.dev_stage := case when new.status = 'COMPLETED' then 'DONE'
                          when new.status = 'ASSIGNED' then case when old.dev_stage in ('BACKLOG', 'ASSIGNED') then old.dev_stage else 'ASSIGNED' end
                          when old.dev_stage in ('BACKLOG', 'ASSIGNED', 'DONE') then 'IN_DEVELOPMENT'
                          else old.dev_stage end;
    if new.dev_stage is distinct from old.dev_stage then new.stage_changed_at := now(); end if;
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_task_stage() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. The QA reviewers hear when a task reaches Testing (by a review, a move or anything else)
-- ---------------------------------------------------------------------------
create or replace function private.tg_ai_studio_testing_notice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_who uuid;
begin
  if new.dev_stage = 'TESTING' and old.dev_stage is distinct from 'TESTING' then
    for v_who in select p.profile_id from public.ai_studio_task_people p
                  where p.task_id = new.id and p.role = 'QA' and p.profile_id is distinct from new.assignee_id and p.profile_id is distinct from auth.uid() loop
      perform private.notify(v_who, 'AI_STUDIO_QA_REQUESTED', format('Ready for QA: %s', new.title),
        'The task is in testing and waits for your QA decision.', 'ai_studio_task', new.id);
    end loop;
  end if;
  return null;
end $$;
revoke all on function private.tg_ai_studio_testing_notice() from public, anon, authenticated;
drop trigger if exists ai_studio_tasks_testing_notice on public.ai_studio_tasks;
create trigger ai_studio_tasks_testing_notice after update of dev_stage on public.ai_studio_tasks
  for each row when (new.dev_stage = 'TESTING' and old.dev_stage is distinct from new.dev_stage)
  execute function private.tg_ai_studio_testing_notice();

do $$
declare
  f text;
begin
  foreach f in array array['public.ai_studio_task_signoff(uuid)', 'public.ai_studio_qa_decide(uuid, jsonb)',
    'public.ai_studio_completion_request(uuid, jsonb)', 'public.ai_studio_completion_decide(uuid, jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
