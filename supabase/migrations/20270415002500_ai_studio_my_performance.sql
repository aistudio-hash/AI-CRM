-- AI Studio developer management, Phase 8c: My Performance for AI Studio's Team Members (docs/architecture/
-- AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §20 point 5; the owner's decision D12: "AI Studio members see their own approved records,
-- acknowledge or ask for a correction; other departments unchanged").
--
-- Since 20270213000100 nobody reads their own performance record, in every department. This changes that for AI Studio's Team Members only,
-- and only through two functions (no table grant, no row level security change, every other department as before):
--   * public.ai_studio_my_performance(): the caller's own APPROVED performance records (a Team Member of AI Studio), with the score, the
--     figures, the rating and the remarks of the reviewer, and the caller's answer to each. A record still pending or returned is not shown.
--   * public.ai_studio_performance_acknowledge(record, decision, remarks, version): the Team Member acknowledges a record, or asks for a
--     correction with remarks (10 to 2000 characters). The answer is for the version they read: when the reviewer changes the record later
--     (a new version), they are asked again. One answer per version; the same answer again is done once. Written to the record's history
--     (ACKNOWLEDGED / CORRECTION_REQUESTED, which the reviewers' screen shows) and the audit trail; a correction asked for tells the reviewer
--     (REPORT_PERFORMANCE_CORRECTION_ASKED). The reviewer corrects it with the existing functions (update the evaluation, reopen); this phase
--     changes nobody's score, rating or approval.
-- Team Leads keep their current access (the decision names the members); their own records are not shown here.
--
-- Added: table public.ai_studio_performance_answers; the two functions. Changed: the check of performance_record_history.action also allows
-- ACKNOWLEDGED and CORRECTION_REQUESTED (every existing value kept).
-- Safe to run twice: "if not exists", constraint dropped "if exists" and added again, "create or replace". No data is changed or deleted.
-- Rollback: drop the two functions and the table; put the history check back as it was (only while no row uses the two new actions).

create table if not exists public.ai_studio_performance_answers (
  record_id uuid not null references public.performance_records(id) on delete cascade,
  record_version integer not null check (record_version >= 1),
  subject_id uuid not null references public.profiles(id) on delete cascade,
  decision text not null check (decision in ('ACKNOWLEDGED', 'CORRECTION_REQUESTED')),
  remarks text check (remarks is null or length(remarks) <= 2000),
  answered_at timestamptz not null default now(),
  primary key (record_id, record_version)
);
create index if not exists ai_studio_performance_answers_subject on public.ai_studio_performance_answers (subject_id, answered_at desc);
alter table public.ai_studio_performance_answers enable row level security;
revoke all on public.ai_studio_performance_answers from public, anon, authenticated;

alter table public.performance_record_history drop constraint if exists performance_record_history_action_check;
alter table public.performance_record_history add constraint performance_record_history_action_check
  check (action in ('GENERATED', 'REFRESHED', 'APPROVED', 'RETURNED', 'RESUBMITTED', 'UPDATED', 'REOPENED', 'ACKNOWLEDGED', 'CORRECTION_REQUESTED'));

-- the caller's approved records (an AI Studio Team Member; anyone else is refused)
create or replace function public.ai_studio_my_performance()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_dept uuid := private.ai_studio_department();
begin
  if v_role <> 'MEMBER' then
    raise exception 'FORBIDDEN: My Performance is for AI Studio''s Team Members.' using errcode = '42501';
  end if;
  return jsonb_build_object('records', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'version', r.version, 'periodStart', r.period_start, 'periodEnd', r.period_end, 'score', r.score, 'rating', r.rating,
             'remarks', r.review_remarks, 'reviewedByName', r.reviewed_by_name, 'reviewedAt', r.reviewed_at,
             'parts', coalesce(r.metrics -> 'parts', '[]'::jsonb), 'tasks', r.metrics -> 'tasks', 'reports', r.metrics -> 'reports',
             'answer', (select jsonb_build_object('decision', a.decision, 'remarks', a.remarks, 'at', a.answered_at)
                          from public.ai_studio_performance_answers a where a.record_id = r.id and a.record_version = r.version),
             'earlierAnswers', (select count(*) from public.ai_studio_performance_answers a where a.record_id = r.id and a.record_version < r.version))
           order by r.period_start desc, r.id)
      from public.performance_records r
     where r.subject_id = v_me and r.subject_role = 'TEAM_MEMBER' and r.department_id = v_dept and r.status = 'APPROVED'), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_my_performance() from public, anon;
grant execute on function public.ai_studio_my_performance() to authenticated;

create or replace function public.ai_studio_performance_acknowledge(p_record uuid, p_decision text, p_remarks text default null, p_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_decision text := upper(btrim(coalesce(p_decision, '')));
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_name text;
  r public.performance_records;
  a public.ai_studio_performance_answers;
begin
  if v_role <> 'MEMBER' then
    raise exception 'FORBIDDEN: Only the Team Member the record is about answers it.' using errcode = '42501';
  end if;
  if v_decision not in ('ACKNOWLEDGED', 'CORRECTION_REQUESTED') then
    raise exception 'VALIDATION_ERROR: Acknowledge the record or ask for a correction.' using errcode = 'P0001';
  end if;
  if v_decision = 'CORRECTION_REQUESTED' and (v_remarks is null or length(v_remarks) < 10) then
    raise exception 'VALIDATION_ERROR: Say what should be corrected (10 to 2000 characters).' using errcode = 'P0001';
  end if;
  if length(coalesce(v_remarks, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: The remarks can have at most 2000 characters.' using errcode = 'P0001';
  end if;
  select * into r from public.performance_records x where x.id = p_record for update;
  -- someone else's record, another department's or one not approved: "not found" (nobody learns that it exists)
  if r.id is null or r.subject_id is distinct from v_me or r.subject_role <> 'TEAM_MEMBER' or r.department_id is distinct from private.ai_studio_department()
     or r.status <> 'APPROVED' then
    raise exception 'NOT_FOUND: Performance record not found.' using errcode = 'P0001';
  end if;
  if p_version is not null and p_version <> r.version then
    raise exception 'CONFLICT: The record was changed since you read it. Reload it and read it again.' using errcode = 'P0001';
  end if;
  select * into a from public.ai_studio_performance_answers x where x.record_id = r.id and x.record_version = r.version;
  if a.record_id is not null then
    if a.decision = v_decision and a.remarks is not distinct from v_remarks then
      return jsonb_build_object('recordId', r.id, 'version', r.version, 'decision', a.decision, 'remarks', a.remarks, 'at', a.answered_at, 'duplicate', true);
    end if;
    raise exception 'CONFLICT: You already answered this version of the record.' using errcode = 'P0001';
  end if;

  insert into public.ai_studio_performance_answers (record_id, record_version, subject_id, decision, remarks)
  values (r.id, r.version, v_me, v_decision, v_remarks)
  returning * into a;
  select p.full_name into v_name from public.profiles p where p.id = v_me;
  insert into public.performance_record_history (record_id, action, actor_id, actor_name, from_status, to_status, score, remarks, rating)
  values (r.id, v_decision, v_me, v_name, r.status, r.status, r.score, v_remarks, r.rating);
  perform private.write_audit('AI_STUDIO_PERFORMANCE_' || v_decision, 'performance_record', r.id, r.department_id, r.team_id,
    jsonb_build_object('version', r.version, 'remarks', v_remarks));
  if v_decision = 'CORRECTION_REQUESTED' and r.reviewed_by is not null and r.reviewed_by <> v_me then
    perform private.notify(r.reviewed_by, 'REPORT_PERFORMANCE_CORRECTION_ASKED', format('%s asks for a correction', v_name),
      format('Performance record %s to %s: %s', to_char(r.period_start, 'DD Mon YYYY'), to_char(r.period_end, 'DD Mon YYYY'), left(v_remarks, 200)),
      'performance_record', r.id, jsonb_build_object('recordId', r.id));
  end if;
  return jsonb_build_object('recordId', r.id, 'version', r.version, 'decision', a.decision, 'remarks', a.remarks, 'at', a.answered_at, 'duplicate', false);
end $$;
revoke all on function public.ai_studio_performance_acknowledge(uuid, text, text, integer) from public, anon;
grant execute on function public.ai_studio_performance_acknowledge(uuid, text, text, integer) to authenticated;

notify pgrst, 'reload schema';
