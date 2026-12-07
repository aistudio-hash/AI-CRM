-- AI Studio developer management, Phase 6b: what a Production release does to its tasks, and "verified" in the definition of done
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §17: "Recording 'deployed' moves the release's tasks to DEPLOYED; 'verified'
-- allows DONE"; owner's decision D5).
--
-- Needs 20270415001700 (the release records) and 20270414001600 (the definition of done).
--
-- * A Production release recorded as deployed marks its tasks that wait in Ready for release as Deployed (one stage line each in the task's
--   history, the release named; the assignee is told). Releases to Development, Testing or Staging move no task: Deployed is the stage
--   before Done, and Done means it is live.
-- * A Production release rolled back sends back to Ready for release the tasks it marked Deployed, unless another Production release that
--   holds the task is still deployed or verified. A completed task is not reopened by a rollback (its approver reopens it, as before).
-- * The definition of done of a type that needs a release gains "Release verified": a Production release holding the task was verified since
--   the work last went (back) into development.
-- * Unchanged: the approver's plain move from Ready for release to Deployed (20270414000300), the release records and who writes them
--   (20270415001700), every other check of the definition of done (20270414001600).
--
-- Safe to run twice: create or replace, drop trigger if exists. Nothing is deleted or rewritten.
--
-- Rollback (only if this phase must be withdrawn; the release records and task moves stay as recorded):
--   drop trigger if exists ai_studio_release_events_effects on public.ai_studio_release_events;
--   drop function if exists private.tg_ai_studio_release_effects();
--   then run section 3 of 20270414001600 again (private.ai_studio_done_checks without "Release verified").

-- ---------------------------------------------------------------------------
-- 1. The effect of a release event on its tasks (after the event is written; the release row already carries its new status)
-- ---------------------------------------------------------------------------
create or replace function private.tg_ai_studio_release_effects()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_studio_releases;
  t public.ai_studio_tasks;
  v_actor uuid := coalesce(auth.uid(), new.actor_id);
  v_name text;
  v_note text;
  v_from text;
  v_to text;
begin
  if new.kind not in ('SUCCEEDED', 'ROLLED_BACK') then return null; end if;
  select * into r from public.ai_studio_releases where id = new.release_id;
  if r.id is null or r.environment <> 'PRODUCTION' then return null; end if;
  select full_name into v_name from public.profiles where id = v_actor;
  if new.kind = 'SUCCEEDED' then
    v_from := 'READY_FOR_RELEASE';
    v_to := 'DEPLOYED';
    v_note := format('Deployed with release %s (Production).', r.version);
  else
    v_from := 'DEPLOYED';
    v_to := 'READY_FOR_RELEASE';
    v_note := left(format('Release %s (Production) was rolled back: %s', r.version, coalesce(new.note, '')), 2000);
  end if;
  -- the release's tasks, at most 100 (20270415001700), locked in one order so two releases never wait on each other
  for t in
    select x.* from public.ai_studio_tasks x
     where x.id in (select i.task_id from public.ai_studio_release_items i where i.release_id = r.id and i.removed_at is null)
       and x.dev_stage = v_from
       and x.task_type is not null
     order by x.id
       for update
  loop
    if new.kind = 'ROLLED_BACK' then
      -- only what this release marked deployed, and only while no other Production release holding the task stands deployed
      continue when not exists (select 1 from public.ai_studio_task_updates u
                                 where u.task_id = t.id and u.stage_to = 'DEPLOYED' and u.details ->> 'releaseId' = r.id::text);
      continue when exists (select 1 from public.ai_studio_release_items i
                              join public.ai_studio_releases o on o.id = i.release_id
                             where i.task_id = t.id and i.removed_at is null and o.id <> r.id
                               and o.environment = 'PRODUCTION' and o.status in ('DEPLOYED', 'VERIFIED'));
    end if;
    update public.ai_studio_tasks set dev_stage = v_to, last_update_note = v_note, last_update_at = now() where id = t.id returning * into t;
    insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
    values (t.id, v_actor, v_name, 'STAGE', t.status, t.progress, v_note, v_from, v_to,
            jsonb_build_object('from', v_from, 'to', v_to, 'releaseId', r.id, 'release', r.version, 'event', new.kind));
    perform private.write_audit('AI_STUDIO_TASK_STAGE_CHANGED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
      jsonb_build_object('from', v_from, 'to', v_to, 'releaseId', r.id, 'event', new.kind));
    if t.assignee_id is not null and t.assignee_id is distinct from v_actor then
      perform private.notify(t.assignee_id, 'AI_STUDIO_TASK_STAGE',
        case new.kind when 'SUCCEEDED' then format('Deployed: %s', t.title) else format('Rolled back: %s', t.title) end,
        v_note, 'ai_studio_task', t.id);
    end if;
  end loop;
  return null;
end $$;
revoke all on function private.tg_ai_studio_release_effects() from public, anon, authenticated;

drop trigger if exists ai_studio_release_events_effects on public.ai_studio_release_events;
create trigger ai_studio_release_events_effects after insert on public.ai_studio_release_events
  for each row when (new.kind in ('SUCCEEDED', 'ROLLED_BACK')) execute function private.tg_ai_studio_release_effects();

-- ---------------------------------------------------------------------------
-- 2. The verification of a task: the Production release holding it that counts (verified since the work, else the latest deployed)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_task_release(p_task uuid, p_since timestamptz)
returns table (version text, status text, verified_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.version, r.status, r.verified_at
    from public.ai_studio_release_items i
    join public.ai_studio_releases r on r.id = i.release_id
   where i.task_id = p_task and i.removed_at is null and r.environment = 'PRODUCTION' and r.status in ('DEPLOYED', 'VERIFIED')
   order by (r.status = 'VERIFIED' and r.verified_at > p_since) desc, r.status = 'VERIFIED' desc, r.deployed_at desc nulls last
   limit 1
$$;
revoke all on function private.ai_studio_task_release(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The definition of done (20270414001600), with "Release verified" after "Deployed" for a type that needs a release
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
  v_rel record;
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
    -- 20270415001800: a Production release holding the task, verified since the work last went into development
    select * into v_rel from private.ai_studio_task_release(t.id, v_since);
    v_out := v_out || jsonb_build_array(jsonb_build_object('key', 'VERIFIED', 'label', 'Release verified',
      'ok', coalesce(v_rel.status = 'VERIFIED' and v_rel.verified_at > v_since, false),
      'detail', case when v_rel.status is null then 'No Production release with this task is deployed yet.'
                     when v_rel.status = 'VERIFIED' and v_rel.verified_at > v_since then format('Verified in release %s.', v_rel.version)
                     when v_rel.status = 'VERIFIED' then format('Release %s was verified before the work went back to development.', v_rel.version)
                     else format('Release %s waits for its verification.', v_rel.version) end));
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

notify pgrst, 'reload schema';
