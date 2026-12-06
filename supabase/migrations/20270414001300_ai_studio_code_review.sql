-- =============================================================================
-- AI Studio: manual code review in rounds (Phase 5a of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §15; owner's decision D4)
--
--  * ai_studio_task_reviews: one row per round and kind (CODE now; QA, COMPLETION and RELEASE_CHECK are the kinds of phases 5c and 6, the
--    table is made once). What the assignee submits (summary, repository, branch, pull request links, commit, the files, the decisions, the
--    limitations) is typed by them and never checked against GitHub: nothing here calls GitHub. The screen says "entered by …, not verified".
--  * Submitting (ai_studio_review_submit): the assignee, for a task whose type needs code review (ai_studio_task_type_rules), from In
--    development or Code review. A new round supersedes the earlier ones (they stay readable); from In development the task moves to Code
--    review. A request key against double clicks. The reviewers on the task are told; with none, the person who gave the task and the
--    assignee's Team Lead (as the move told them before).
--  * Deciding (ai_studio_review_decide): a reviewer on the task (20270414000400) or the task's approver (who may decide its stages today),
--    never the assignee nor the person who submitted the round. Approved: the task goes on to its next stage (Testing, Ready for release),
--    or, when the next stage is Done, waits for its approver to complete it. Changes requested or Rejected: back to development, with
--    comments. A decided round cannot change (a trigger); a round that is not the latest cannot be decided.
--  * The moves (private.ai_studio_next_stages): the plain move into Code review and out of it to the next stage are replaced by the review.
--    The approver keeps "send back to development" from Code review. A task whose type no longer needs review (its rule changed) keeps the
--    moves it had. Every other stage answers as before.
--  * Reading (ai_studio_task_reviews): whoever may open the task (the people on it included): the rounds, newest first, and whether the
--    reader may submit or decide.
-- New table and functions; private.ai_studio_next_stages is redefined. No data is changed or deleted. The code works before this runs (the
-- task window shows no review section, the moves are as before) and the migration with the old code (a task in development then has no
-- "Code review" button in the old window; the old board refuses the drop: the new code is deployed first). Safe to run twice.
--
-- Rollback: drop function if exists public.ai_studio_review_submit(uuid, jsonb), public.ai_studio_review_decide(uuid, text, text, integer),
--   public.ai_studio_task_reviews(uuid), private.ai_studio_reviews_json(public.ai_studio_tasks), private.ai_studio_code_reviewer(public.ai_studio_tasks, uuid),
--   private.ai_studio_review_url_ok(text); then run private.ai_studio_next_stages from 20270414000300 again. The table can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The rounds (RLS on, no grants: read and written only through the functions below)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_task_reviews (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  kind text not null check (kind in ('CODE', 'QA', 'COMPLETION', 'RELEASE_CHECK')),
  round integer not null check (round >= 1),
  submitted_by uuid references public.profiles (id) on delete set null,
  submitted_at timestamptz not null default now(),
  repository_url text check (repository_url is null or length(repository_url) <= 500),
  branch text check (branch is null or length(branch) <= 200),
  pr_urls jsonb not null default '[]'::jsonb check (jsonb_typeof(pr_urls) = 'array'),
  commit_ref text check (commit_ref is null or length(commit_ref) <= 100),
  summary text check (summary is null or length(summary) <= 4000),
  files_summary text check (files_summary is null or length(files_summary) <= 4000),
  decisions text check (decisions is null or length(decisions) <= 4000),
  limitations text check (limitations is null or length(limitations) <= 4000),
  evidence_source text not null default 'MANUAL' check (evidence_source = 'MANUAL'),
  client_request_id text check (client_request_id is null or client_request_id ~ '^[A-Za-z0-9_-]{8,80}$'),
  reviewer_id uuid references public.profiles (id) on delete set null,
  decision text not null default 'PENDING' check (decision in ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED')),
  comments text check (comments is null or length(comments) <= 4000),
  decided_at timestamptz,
  superseded_at timestamptz,
  unique (task_id, kind, round)
);
create index if not exists ai_studio_task_reviews_task_idx on public.ai_studio_task_reviews (task_id, kind, round desc);
create unique index if not exists ai_studio_task_reviews_request_idx on public.ai_studio_task_reviews (task_id, submitted_by, client_request_id)
  where client_request_id is not null;
alter table public.ai_studio_task_reviews enable row level security;
revoke all on public.ai_studio_task_reviews from public, anon, authenticated;

-- what was submitted never changes; a decision is made once; a round is superseded once
create or replace function private.tg_ai_studio_review_locked()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.task_id, new.kind, new.round, new.submitted_by, new.submitted_at, new.repository_url, new.branch, new.pr_urls, new.commit_ref, new.summary,
      new.files_summary, new.decisions, new.limitations, new.evidence_source, new.client_request_id)
     is distinct from
     (old.task_id, old.kind, old.round, old.submitted_by, old.submitted_at, old.repository_url, old.branch, old.pr_urls, old.commit_ref, old.summary,
      old.files_summary, old.decisions, old.limitations, old.evidence_source, old.client_request_id) then
    raise exception 'CONFLICT: A submitted review cannot be changed. Submit a new round.' using errcode = 'P0001';
  end if;
  if old.decision <> 'PENDING' and (new.decision, new.comments, new.reviewer_id, new.decided_at) is distinct from (old.decision, old.comments, old.reviewer_id, old.decided_at) then
    raise exception 'CONFLICT: This round was already decided.' using errcode = 'P0001';
  end if;
  if old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at then
    raise exception 'CONFLICT: A newer round was already submitted.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_review_locked() from public, anon, authenticated;
drop trigger if exists ai_studio_task_reviews_locked on public.ai_studio_task_reviews;
create trigger ai_studio_task_reviews_locked before update on public.ai_studio_task_reviews
  for each row execute function private.tg_ai_studio_review_locked();

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- a link as typed: http(s), no spaces or markup, at most 500 characters (never fetched)
create or replace function private.ai_studio_review_url_ok(p text)
returns boolean language sql immutable set search_path = '' as $$
  select p is not null and length(p) <= 500 and p ~* '^https?://[^\s<>"'']+$'
$$;
revoke all on function private.ai_studio_review_url_ok(text) from public, anon, authenticated;

-- who decides a code round: a reviewer on the task or its approver, never the assignee nor the person who submitted it
create or replace function private.ai_studio_code_reviewer(t public.ai_studio_tasks, p_submitter uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD', 'LEAD', 'MEMBER')
     and auth.uid() is distinct from t.assignee_id
     and auth.uid() is distinct from p_submitter
     and (private.ai_studio_is_approver(t)
          or exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid() and p.role = 'REVIEWER')), false)
$$;
revoke all on function private.ai_studio_code_reviewer(public.ai_studio_tasks, uuid) from public, anon, authenticated;

-- the review section of the task window, for the caller (the caller may open the task: checked by the callers)
create or replace function private.ai_studio_reviews_json(t public.ai_studio_tasks)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_needs boolean;
  r public.ai_studio_task_reviews;
begin
  select coalesce(x.needs_review, false) and 'CODE_REVIEW' = any (private.ai_studio_stage_path(t.task_type)) into v_needs
    from (select 1) one left join public.ai_studio_task_type_rules x on x.task_type = t.task_type;
  v_needs := coalesce(v_needs, false) and t.task_type is not null;
  select * into r from public.ai_studio_task_reviews where task_id = t.id and kind = 'CODE' and superseded_at is null order by round desc limit 1;
  return jsonb_build_object(
    'taskId', t.id, 'version', t.version, 'devStage', t.dev_stage, 'needsReview', v_needs,
    'canSubmit', v_needs and t.assignee_id = v_me and t.dev_stage in ('IN_DEVELOPMENT', 'CODE_REVIEW'),
    'canDecide', r.id is not null and r.decision = 'PENDING' and t.dev_stage = 'CODE_REVIEW' and private.ai_studio_code_reviewer(t, r.submitted_by),
    'reviewers', coalesce((select jsonb_agg(jsonb_build_object('id', p.profile_id, 'name', pf.full_name) order by pf.full_name)
                             from public.ai_studio_task_people p join public.profiles pf on pf.id = p.profile_id
                            where p.task_id = t.id and p.role = 'REVIEWER'), '[]'::jsonb),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'kind', v.kind, 'round', v.round, 'current', v.superseded_at is null,
        'submittedById', v.submitted_by, 'submittedByName', s.full_name, 'submittedAt', v.submitted_at,
        'repositoryUrl', v.repository_url, 'branch', v.branch, 'prUrls', v.pr_urls, 'commitRef', v.commit_ref,
        'summary', v.summary, 'filesSummary', v.files_summary, 'decisions', v.decisions, 'limitations', v.limitations,
        'evidenceSource', v.evidence_source,
        'decision', v.decision, 'reviewerId', v.reviewer_id, 'reviewerName', d.full_name, 'comments', v.comments, 'decidedAt', v.decided_at,
        'supersededAt', v.superseded_at) order by v.round desc)
        from public.ai_studio_task_reviews v
        left join public.profiles s on s.id = v.submitted_by
        left join public.profiles d on d.id = v.reviewer_id
       where v.task_id = t.id and v.kind = 'CODE'), '[]'::jsonb));
end $$;
revoke all on function private.ai_studio_reviews_json(public.ai_studio_tasks) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Reading the rounds
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_reviews(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return private.ai_studio_reviews_json(t);
end $$;
revoke all on function public.ai_studio_task_reviews(uuid) from public, anon;
grant execute on function public.ai_studio_task_reviews(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Submitting a round (the assignee)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_review_submit(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_req text;
  v_ver integer;
  t public.ai_studio_tasks;
  r public.ai_studio_task_reviews;
  v_needs boolean;
  v_summary text;
  v_repo text;
  v_branch text;
  v_commit text;
  v_files text;
  v_decisions text;
  v_limits text;
  v_prs jsonb := '[]'::jsonb;
  v_x jsonb;
  v_round integer;
  v_from text;
  v_name text;
  v_lead uuid;
  v_told integer := 0;
  v_who uuid;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the review as an object.' using errcode = 'P0001'; end if;
  v_req := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if p ? 'expectedVersion' and jsonb_typeof(p -> 'expectedVersion') <> 'null' then
    if jsonb_typeof(p -> 'expectedVersion') <> 'number' then raise exception 'VALIDATION_ERROR: The version is a number.' using errcode = 'P0001'; end if;
    v_ver := (p ->> 'expectedVersion')::integer;
  end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  -- the same request again (a double click, a retry after a lost answer): the round was submitted once
  if v_req is not null and exists (select 1 from public.ai_studio_task_reviews x where x.task_id = t.id and x.submitted_by = v_me and x.client_request_id = v_req) then
    return private.ai_studio_reviews_json(t) || jsonb_build_object('duplicate', true);
  end if;
  if t.assignee_id is distinct from v_me then
    raise exception 'FORBIDDEN: Only the assignee submits the work for code review.' using errcode = '42501';
  end if;
  select coalesce(x.needs_review, false) into v_needs from (select 1) one left join public.ai_studio_task_type_rules x on x.task_type = t.task_type;
  if t.task_type is null or not coalesce(v_needs, false) then
    raise exception 'VALIDATION_ERROR: This task''s type has no code review.' using errcode = 'P0001';
  end if;
  if t.dev_stage not in ('IN_DEVELOPMENT', 'CODE_REVIEW') then
    raise exception 'VALIDATION_ERROR: Submit the work for review while it is in development.' using errcode = 'P0001';
  end if;
  if v_ver is not null and v_ver <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  v_summary := nullif(btrim(coalesce(p ->> 'summary', '')), '');
  if v_summary is null or length(v_summary) < 10 then raise exception 'VALIDATION_ERROR: Say what was done (at least 10 characters).' using errcode = 'P0001'; end if;
  if length(v_summary) > 4000 then raise exception 'VALIDATION_ERROR: The summary can have at most 4000 characters.' using errcode = 'P0001'; end if;
  v_repo := nullif(btrim(coalesce(p ->> 'repositoryUrl', '')), '');
  if v_repo is not null and not private.ai_studio_review_url_ok(v_repo) then
    raise exception 'VALIDATION_ERROR: The repository link must start with http:// or https://.' using errcode = 'P0001';
  end if;
  v_branch := nullif(btrim(coalesce(p ->> 'branch', '')), '');
  if v_branch is not null and (length(v_branch) > 200 or v_branch ~ '\s') then raise exception 'VALIDATION_ERROR: The branch name has no spaces (at most 200 characters).' using errcode = 'P0001'; end if;
  v_commit := nullif(btrim(coalesce(p ->> 'commitRef', '')), '');
  if v_commit is not null and v_commit !~ '^[A-Za-z0-9._/-]{4,100}$' then raise exception 'VALIDATION_ERROR: The commit is its hash or tag (4 to 100 letters, digits, . _ / -).' using errcode = 'P0001'; end if;
  v_files := nullif(btrim(coalesce(p ->> 'filesSummary', '')), '');
  v_decisions := nullif(btrim(coalesce(p ->> 'decisions', '')), '');
  v_limits := nullif(btrim(coalesce(p ->> 'limitations', '')), '');
  if greatest(length(v_files), length(v_decisions), length(v_limits)) > 4000 then
    raise exception 'VALIDATION_ERROR: A field can have at most 4000 characters.' using errcode = 'P0001';
  end if;
  if p ? 'prUrls' and jsonb_typeof(p -> 'prUrls') <> 'null' then
    if jsonb_typeof(p -> 'prUrls') <> 'array' then raise exception 'VALIDATION_ERROR: Send the pull request links as a list.' using errcode = 'P0001'; end if;
    if jsonb_array_length(p -> 'prUrls') > 10 then raise exception 'VALIDATION_ERROR: At most 10 pull request links.' using errcode = 'P0001'; end if;
    for v_x in select x from jsonb_array_elements(p -> 'prUrls') x loop
      if jsonb_typeof(v_x) <> 'string' or not private.ai_studio_review_url_ok(btrim(v_x #>> '{}')) then
        raise exception 'VALIDATION_ERROR: A pull request link must start with http:// or https://.' using errcode = 'P0001';
      end if;
      if not v_prs @> jsonb_build_array(btrim(v_x #>> '{}')) then v_prs := v_prs || jsonb_build_array(btrim(v_x #>> '{}')); end if;
    end loop;
  end if;

  -- the earlier rounds stay readable, and no longer count
  update public.ai_studio_task_reviews set superseded_at = now() where task_id = t.id and kind = 'CODE' and superseded_at is null;
  select coalesce(max(round), 0) + 1 into v_round from public.ai_studio_task_reviews where task_id = t.id and kind = 'CODE';
  insert into public.ai_studio_task_reviews (task_id, kind, round, submitted_by, repository_url, branch, pr_urls, commit_ref, summary, files_summary,
                                             decisions, limitations, client_request_id)
  values (t.id, 'CODE', v_round, v_me, v_repo, v_branch, v_prs, v_commit, v_summary, v_files, v_decisions, v_limits, v_req)
  returning * into r;

  v_from := t.dev_stage;
  update public.ai_studio_tasks
     set dev_stage = 'CODE_REVIEW', started_at = coalesce(started_at, now()),
         last_update_note = format('Submitted for code review (round %s).', v_round), last_update_at = now()
   where id = t.id returning * into t;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
  values (t.id, v_me, v_name, 'REVIEW', t.status, t.progress, format('Submitted for code review (round %s).', v_round), v_from, 'CODE_REVIEW',
          jsonb_build_object('reviewId', r.id, 'kind', 'CODE', 'round', v_round, 'submitted', true));
  perform private.write_audit('AI_STUDIO_REVIEW_SUBMITTED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('reviewId', r.id, 'kind', 'CODE', 'round', v_round, 'from', v_from, 'pullRequestLinks', jsonb_array_length(v_prs)));

  -- the reviewers on the task are told; with none, whoever decides the stages today (the person who gave it, the assignee's Team Lead)
  for v_who in select p2.profile_id from public.ai_studio_task_people p2 where p2.task_id = t.id and p2.role = 'REVIEWER' and p2.profile_id <> v_me loop
    perform private.notify(v_who, 'AI_STUDIO_REVIEW_REQUESTED', format('Code review: %s', t.title),
      format('%s submitted round %s for your review.', v_name, v_round), 'ai_studio_task', t.id);
    v_told := v_told + 1;
  end loop;
  if v_told = 0 then
    if t.assigned_by is distinct from v_me then
      perform private.notify(t.assigned_by, 'AI_STUDIO_REVIEW_REQUESTED', format('Code review: %s', t.title),
        format('%s submitted round %s for review.', v_name, v_round), 'ai_studio_task', t.id);
    end if;
    v_lead := private.direct_lead_of(t.assignee_id);
    if v_lead is not null and v_lead is distinct from t.assigned_by and v_lead is distinct from v_me then
      perform private.notify(v_lead, 'AI_STUDIO_REVIEW_REQUESTED', format('Code review: %s', t.title),
        format('%s submitted round %s for review.', v_name, v_round), 'ai_studio_task', t.id);
    end if;
  end if;
  return private.ai_studio_reviews_json(t) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_review_submit(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_review_submit(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Deciding a round (a reviewer on the task, or its approver)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_review_decide(p_review uuid, p_decision text, p_comments text default null, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_comments text := nullif(btrim(coalesce(p_comments, '')), '');
  v_task uuid;
  t public.ai_studio_tasks;
  r public.ai_studio_task_reviews;
  v_path text[];
  v_next text;
  v_to text;
  v_from text;
  v_name text;
  v_note text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p_decision is null or p_decision not in ('APPROVED', 'CHANGES_REQUESTED', 'REJECTED') then
    raise exception 'VALIDATION_ERROR: Approve, request changes or reject.' using errcode = 'P0001';
  end if;
  if v_comments is not null and length(v_comments) > 4000 then raise exception 'VALIDATION_ERROR: The comments can have at most 4000 characters.' using errcode = 'P0001'; end if;
  select task_id into v_task from public.ai_studio_task_reviews where id = p_review;
  if v_task is null then raise exception 'NOT_FOUND: Review not found.' using errcode = 'P0001'; end if;
  -- the task first, then the round: the same order as a submission, so two people never wait on each other
  select * into t from public.ai_studio_tasks where id = v_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Review not found.' using errcode = 'P0001'; end if;
  select * into r from public.ai_studio_task_reviews where id = p_review for update;
  if r.kind <> 'CODE' then raise exception 'VALIDATION_ERROR: Only a code review is decided here.' using errcode = 'P0001'; end if;
  if r.decision <> 'PENDING' then
    -- the same decision again by the same person (a double click, a retry after a lost answer): it was made once
    if r.reviewer_id = v_me and r.decision = p_decision then return private.ai_studio_reviews_json(t) || jsonb_build_object('duplicate', true); end if;
    raise exception 'CONFLICT: This round was already decided.' using errcode = 'P0001';
  end if;
  if not private.ai_studio_code_reviewer(t, r.submitted_by) then
    if v_me = t.assignee_id or v_me = r.submitted_by then
      raise exception 'FORBIDDEN: You cannot review your own work.' using errcode = '42501';
    end if;
    raise exception 'FORBIDDEN: Only a reviewer on the task or its approver decides the review.' using errcode = '42501';
  end if;
  if r.superseded_at is not null then raise exception 'CONFLICT: A newer round was submitted. Review that one.' using errcode = 'P0001'; end if;
  if t.dev_stage <> 'CODE_REVIEW' then
    raise exception 'CONFLICT: The task is no longer in code review. Load the latest version.' using errcode = 'P0001';
  end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  if p_decision <> 'APPROVED' and (v_comments is null or length(v_comments) < 3) then
    raise exception 'VALIDATION_ERROR: Say what needs to change (at least 3 characters).' using errcode = 'P0001';
  end if;

  update public.ai_studio_task_reviews set decision = p_decision, comments = v_comments, reviewer_id = v_me, decided_at = now() where id = r.id returning * into r;
  v_path := private.ai_studio_stage_path(t.task_type);
  v_next := v_path[array_position(v_path, 'CODE_REVIEW') + 1];
  v_from := t.dev_stage;
  -- approved: on to the next stage; when that is Done, the approver completes it (the move). Otherwise back to development.
  v_to := case when p_decision <> 'APPROVED' then 'IN_DEVELOPMENT' when v_next is null or v_next = 'DONE' then 'CODE_REVIEW' else v_next end;
  v_note := case p_decision
    when 'APPROVED' then format('Code review round %s approved.', r.round)
    when 'CHANGES_REQUESTED' then format('Code review round %s: changes requested.', r.round)
    else format('Code review round %s rejected.', r.round) end || coalesce(' ' || v_comments, '');
  update public.ai_studio_tasks
     set dev_stage = v_to, last_update_note = left(v_note, 2000), last_update_at = now()
   where id = t.id returning * into t;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
  values (t.id, v_me, v_name, 'REVIEW', t.status, t.progress, left(v_note, 2000), v_from, v_to,
          jsonb_build_object('reviewId', r.id, 'kind', 'CODE', 'round', r.round, 'decision', p_decision));
  perform private.write_audit('AI_STUDIO_REVIEW_DECIDED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('reviewId', r.id, 'kind', 'CODE', 'round', r.round, 'decision', p_decision, 'from', v_from, 'to', v_to));
  if t.assignee_id is distinct from v_me then
    perform private.notify(t.assignee_id, 'AI_STUDIO_REVIEW_DECIDED',
      case p_decision when 'APPROVED' then format('Code review approved: %s', t.title)
                      when 'CHANGES_REQUESTED' then format('Changes requested: %s', t.title)
                      else format('Code review rejected: %s', t.title) end,
      coalesce(v_comments, format('%s reviewed round %s.', v_name, r.round)), 'ai_studio_task', t.id);
  end if;
  return private.ai_studio_reviews_json(t) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_review_decide(uuid, text, text, integer) from public, anon;
grant execute on function public.ai_studio_review_decide(uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The moves (20270414000300): into and out of Code review through the review
-- ---------------------------------------------------------------------------
-- where the caller may move this task now: [{ stage, back, needsNote }]. Nothing for a task without a type (the earlier progress form).
-- Changed from 20270414000300 only where the type needs code review: In development no longer offers "Code review" (the work is submitted
-- with ai_studio_review_submit), and Code review offers the approver "send back" and, once the latest round is approved and the task waits
-- there (its next stage is Done), the next stage.
create or replace function private.ai_studio_next_stages(t public.ai_studio_tasks)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_path text[];
  v_i integer;
  v_next text;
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
  if v_i is null then v_i := 3; end if;   -- a stage the type no longer needs (its rule changed): carry on from development
  v_next := v_path[v_i + 1];
  if t.dev_stage = 'ASSIGNED' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'PLANNING', 'back', false, 'needsNote', false),
                                               jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'PLANNING' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'IN_DEVELOPMENT' then
    -- the assignee hands it on; when the next stage is Done, the approver completes it (or the assignee, for a type that needs no approver);
    -- (20270414001300) code review is reached by submitting the work, not by a move
    if v_next = 'DONE' then
      if v_approver or (v_owner and not v_needs_approval) then v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false)); end if;
    elsif v_owner and v_next <> 'CODE_REVIEW' then
      v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    end if;
  elsif t.dev_stage = 'CODE_REVIEW' and 'CODE_REVIEW' = any (v_path) then
    -- (20270414001300) the review decides; the approver may still send the work back, and moves it on once its latest round is approved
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
    -- testing, release (and review where the type no longer needs it): the approver moves it on, or sends it back to development with a reason
    v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    if t.dev_stage in ('CODE_REVIEW', 'TESTING') then
      v_out := v_out || jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true));
    end if;
  elsif v_owner and v_next = 'DONE' and not v_needs_approval then
    v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false));
  end if;
  return v_out;
end $$;
revoke all on function private.ai_studio_next_stages(public.ai_studio_tasks) from public, anon, authenticated;
