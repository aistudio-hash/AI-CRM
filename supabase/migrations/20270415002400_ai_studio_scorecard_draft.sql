-- AI Studio developer management, Phase 8b: the draft scorecard policy and its side-by-side preview (docs/architecture/
-- AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §20; the owner's decision D7: "Stored as a draft; the current score keeps running until the Managing
-- Director activates it").
--
-- Nothing about the current performance changes: performance_records, their score and their approval are as before. This adds:
--   * public.ai_studio_scorecard_policies: the scorecard policy in versions. Version 1 is the brief's weights as a DRAFT (Delivery 25,
--     Implementation quality 25, Testing and reliability 20, Ownership 10, Team contribution 10, Documentation and reporting 10).
--     Only the Managing Director changes the draft (weights that add up to 100, the target of team contribution, a note); every change is
--     audited. There is no approval in this phase: switching the scores over is a later step for the owner.
--   * public.ai_studio_scorecard_preview(from, to, lead): for each AI Studio Team Member in the reader's scope, the current automatic score
--     next to the score the draft would give, each category with its evidence. Categories without data are left out and the weights
--     re-balanced, never counted as zero. Readers: a Team Lead (the members they lead), the Department Head and the Managing Director.
--     Team Members do not read it (their approved records are D12, Phase 8c). Nothing is stored.
--
-- The categories, from what is already recorded (a period of at most 93 days, Indian dates):
--   Delivery:          the tasks completed in the period with a deadline: the share completed on or before it.
--   Quality:           the tasks whose code review was approved in the period: the share approved in the first round; and the tasks
--                      completed in the period: the share never reopened. The mean of those that have data.
--   Testing:           the tasks whose QA was approved in the period: the share approved in the first round.
--   Ownership:         the review rounds of the person's tasks that asked for changes in the period: the share followed by a new round.
--   Team contribution: the reviews and QA decisions made in the period on other people's tasks, and the other people's tasks the person
--                      recorded work on; against the policy's target per 30 days (default 8), at most 100.
--   Documentation:     the daily reports: the share approved and the reporting consistency (the current score's own figures).
-- Cancelled tasks are left out everywhere. No activity tracking, commit counts or lines of code.
--
-- Safe to run twice: "if not exists", "on conflict do nothing", "create or replace". No data is changed or deleted.
-- Rollback: drop the three public functions, private.ai_studio_scorecard_member and the table.

create table if not exists public.ai_studio_scorecard_policies (
  id uuid primary key default gen_random_uuid(),
  version integer not null unique check (version >= 1),
  status text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'RETIRED')),
  weights jsonb not null,
  rubric jsonb not null default '{}'::jsonb,
  note text check (note is null or length(note) <= 2000),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  effective_from date
);
create unique index if not exists ai_studio_scorecard_one_draft on public.ai_studio_scorecard_policies ((true)) where status = 'DRAFT';
create unique index if not exists ai_studio_scorecard_one_approved on public.ai_studio_scorecard_policies ((true)) where status = 'APPROVED';
alter table public.ai_studio_scorecard_policies enable row level security;
revoke all on public.ai_studio_scorecard_policies from public, anon, authenticated;

insert into public.ai_studio_scorecard_policies (version, status, weights, rubric, note)
values (1, 'DRAFT',
        '{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}'::jsonb,
        '{"teamTargetPer30Days": 8}'::jsonb,
        'The brief''s weights, stored as a draft (D7). The current automatic score keeps running.')
on conflict (version) do nothing;

-- the categories in order, with their labels and what each counts (the screen shows these)
create or replace function private.ai_studio_scorecard_categories()
returns jsonb language sql immutable set search_path = '' as $$
  select '[
    {"key": "delivery", "label": "Delivery", "counts": "Tasks completed on or before their deadline"},
    {"key": "quality", "label": "Implementation quality", "counts": "Code review approved in the first round; tasks never reopened"},
    {"key": "testing", "label": "Testing and reliability", "counts": "QA approved in the first round"},
    {"key": "ownership", "label": "Ownership", "counts": "Review feedback followed up with a new round"},
    {"key": "team", "label": "Team contribution", "counts": "Reviews, QA and work on other people''s tasks"},
    {"key": "documentation", "label": "Documentation and reporting", "counts": "Daily reports approved; reporting consistency"}
  ]'::jsonb
$$;
revoke all on function private.ai_studio_scorecard_categories() from public, anon, authenticated;

create or replace function private.ai_studio_scorecard_policy_json(p public.ai_studio_scorecard_policies)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'version', p.version, 'status', p.status, 'weights', p.weights, 'rubric', p.rubric, 'note', p.note,
           'revision', p.revision, 'updatedAt', p.updated_at, 'updatedByName', (select x.full_name from public.profiles x where x.id = coalesce(p.updated_by, p.created_by)),
           'approvedAt', p.approved_at, 'effectiveFrom', p.effective_from)
$$;
revoke all on function private.ai_studio_scorecard_policy_json(public.ai_studio_scorecard_policies) from public, anon, authenticated;

-- The policies, newest first, with the categories. A Team Lead, the Department Head and the Managing Director read them; only the Managing
-- Director may change the draft (canEdit).
create or replace function public.ai_studio_scorecard_policies()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
begin
  return jsonb_build_object(
    'categories', private.ai_studio_scorecard_categories(),
    'canEdit', v_role = 'ADMIN',
    'policies', coalesce((select jsonb_agg(private.ai_studio_scorecard_policy_json(p) order by p.version desc) from public.ai_studio_scorecard_policies p), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_scorecard_policies() from public, anon;
grant execute on function public.ai_studio_scorecard_policies() to authenticated;

-- The Managing Director changes the draft: the six weights (whole numbers 0 to 100 that add up to 100), the team target and a note.
create or replace function public.ai_studio_scorecard_policy_save(p_weights jsonb, p_team_target integer, p_note text, p_expected_revision integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_keys text[] := array['delivery', 'quality', 'testing', 'ownership', 'team', 'documentation'];
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  p public.ai_studio_scorecard_policies;
  k text;
  v_sum integer := 0;
  v_weights jsonb := '{}'::jsonb;
begin
  if v_role <> 'ADMIN' then
    raise exception 'FORBIDDEN: Only the Managing Director changes the scorecard policy.' using errcode = '42501';
  end if;
  if p_weights is null or jsonb_typeof(p_weights) <> 'object' or (select count(*) from jsonb_object_keys(p_weights)) <> 6 then
    raise exception 'VALIDATION_ERROR: Give a weight for each of the six categories.' using errcode = 'P0001';
  end if;
  foreach k in array v_keys loop
    if jsonb_typeof(p_weights -> k) is distinct from 'number' then
      raise exception 'VALIDATION_ERROR: Give a weight for each of the six categories.' using errcode = 'P0001';
    end if;
    if (p_weights ->> k)::numeric <> floor((p_weights ->> k)::numeric) or (p_weights ->> k)::numeric < 0 or (p_weights ->> k)::numeric > 100 then
      raise exception 'VALIDATION_ERROR: Each weight is a whole number from 0 to 100.' using errcode = 'P0001';
    end if;
    v_sum := v_sum + (p_weights ->> k)::integer;
    v_weights := v_weights || jsonb_build_object(k, (p_weights ->> k)::integer);
  end loop;
  if v_sum <> 100 then
    raise exception 'VALIDATION_ERROR: The weights must add up to 100 (now %).', v_sum using errcode = 'P0001';
  end if;
  if p_team_target is null or p_team_target < 1 or p_team_target > 100 then
    raise exception 'VALIDATION_ERROR: The team contribution target is 1 to 100 per 30 days.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: The note can have at most 2000 characters.' using errcode = 'P0001';
  end if;

  select * into p from public.ai_studio_scorecard_policies x where x.status = 'DRAFT' for update;
  if p.id is null then raise exception 'NOT_FOUND: There is no draft policy.' using errcode = 'P0001'; end if;
  if p_expected_revision is not null and p_expected_revision <> p.revision then
    raise exception 'CONFLICT: Someone changed the draft in the meantime. Reload it and try again.' using errcode = 'P0001';
  end if;
  update public.ai_studio_scorecard_policies x
     set weights = v_weights, rubric = x.rubric || jsonb_build_object('teamTargetPer30Days', p_team_target), note = v_note,
         revision = x.revision + 1, updated_by = auth.uid(), updated_at = now()
   where x.id = p.id
  returning * into p;
  perform private.write_audit('AI_STUDIO_SCORECARD_DRAFT_SAVED', 'ai_studio_scorecard_policy', p.id, private.ai_studio_department(), null,
    jsonb_build_object('version', p.version, 'weights', p.weights, 'teamTargetPer30Days', p_team_target));
  return private.ai_studio_scorecard_policy_json(p);
end $$;
revoke all on function public.ai_studio_scorecard_policy_save(jsonb, integer, text, integer) from public, anon;
grant execute on function public.ai_studio_scorecard_policy_save(jsonb, integer, text, integer) to authenticated;

-- One member's draft categories for a period (the caller checks who may read). Values are 0 to 100, or null when there is no data.
create or replace function private.ai_studio_scorecard_member(p_member uuid, p_from date, p_to date, p_team_target integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  d record; q record; o record; s record; f record; m record;
  v_current jsonb := private.perf2_member_ai(p_member, p_from, p_to, private.ai_studio_today());
  v_team_target numeric := greatest(1, round(p_team_target * (p_to - p_from + 1) / 30.0, 1));
  v_doc numeric;
begin
  -- delivery: the tasks completed in the period with a deadline
  select count(*) filter (where (t.completed_at at time zone 'Asia/Kolkata')::date <= t.due_date)::int as on_time, count(*)::int as n
    into d from public.ai_studio_tasks t
   where t.assignee_id = p_member and t.status = 'COMPLETED' and t.due_date is not null and t.completed_at >= v_start and t.completed_at < v_end;
  -- quality: code review approved in the period (first round?), tasks completed in the period (never reopened?)
  select count(*) filter (where r.round = 1)::int as first, count(*)::int as n
    into q from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
   where t.assignee_id = p_member and t.status <> 'CANCELLED' and r.kind = 'CODE' and r.decision = 'APPROVED' and r.decided_at >= v_start and r.decided_at < v_end;
  select count(*) filter (where t.reopen_count = 0)::int as clean, count(*)::int as n
    into o from public.ai_studio_tasks t
   where t.assignee_id = p_member and t.status = 'COMPLETED' and t.completed_at >= v_start and t.completed_at < v_end;
  -- testing: QA approved in the period in the first round
  select count(*) filter (where r.round = 1)::int as first, count(*)::int as n
    into s from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
   where t.assignee_id = p_member and t.status <> 'CANCELLED' and r.kind = 'QA' and r.decision = 'APPROVED' and r.decided_at >= v_start and r.decided_at < v_end;
  -- ownership: the rounds that asked for changes in the period, followed by a new round of the same kind
  select count(*) filter (where exists (select 1 from public.ai_studio_task_reviews n where n.task_id = r.task_id and n.kind = r.kind and n.round > r.round))::int as followed,
         count(*)::int as n
    into f from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
   where t.assignee_id = p_member and t.status <> 'CANCELLED' and r.kind in ('CODE', 'QA') and r.decision = 'CHANGES_REQUESTED'
     and r.decided_at >= v_start and r.decided_at < v_end;
  -- team contribution: reviews and QA decided for others; other people's tasks worked on
  select (select count(*) from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
           where r.reviewer_id = p_member and t.assignee_id is distinct from p_member and r.kind in ('CODE', 'QA') and r.decision <> 'PENDING'
             and r.decided_at >= v_start and r.decided_at < v_end)::int as reviews,
         (select count(distinct u.task_id) from public.ai_studio_task_updates u join public.ai_studio_tasks t on t.id = u.task_id
           where u.author_id = p_member and t.assignee_id is distinct from p_member and t.status <> 'CANCELLED'
             and u.kind = any (private.ai_studio_report_entry_kinds()) and u.created_at >= v_start and u.created_at < v_end)::int as helped
    into m;
  v_doc := case when v_current -> 'reports' ->> 'approvalPct' is null and v_current -> 'reports' ->> 'consistencyPct' is null then null
                else round((coalesce((v_current -> 'reports' ->> 'approvalPct')::numeric, 0) + coalesce((v_current -> 'reports' ->> 'consistencyPct')::numeric, 0))
                           / ((v_current -> 'reports' ->> 'approvalPct' is not null)::int + (v_current -> 'reports' ->> 'consistencyPct' is not null)::int), 1) end;
  return jsonb_build_object(
    'currentScore', v_current -> 'score',
    'values', jsonb_build_object(
      'delivery', private.perf2_pct(d.on_time, d.n),
      'quality', case when q.n + o.n = 0 then null
                      else round((coalesce(private.perf2_pct(q.first, q.n), 0) + coalesce(private.perf2_pct(o.clean, o.n), 0)) / ((q.n > 0)::int + (o.n > 0)::int), 1) end,
      'testing', private.perf2_pct(s.first, s.n),
      'ownership', private.perf2_pct(f.followed, f.n),
      'team', case when m.reviews + m.helped = 0 then null else least(100, round(100.0 * (m.reviews + m.helped) / v_team_target, 1)) end,
      'documentation', v_doc),
    'evidence', jsonb_build_object(
      'delivery', jsonb_build_object('onTime', d.on_time, 'completedWithDeadline', d.n),
      'quality', jsonb_build_object('firstRoundApprovals', q.first, 'codeApprovals', q.n, 'neverReopened', o.clean, 'completed', o.n),
      'testing', jsonb_build_object('firstRoundQa', s.first, 'qaApprovals', s.n),
      'ownership', jsonb_build_object('followedUp', f.followed, 'changesRequested', f.n),
      'team', jsonb_build_object('reviews', m.reviews, 'helpedTasks', m.helped, 'target', v_team_target),
      'documentation', jsonb_build_object('approvalPct', v_current -> 'reports' -> 'approvalPct', 'consistencyPct', v_current -> 'reports' -> 'consistencyPct',
                                          'approved', v_current -> 'reports' -> 'approved', 'submitted', v_current -> 'reports' -> 'submitted')));
end $$;
revoke all on function private.ai_studio_scorecard_member(uuid, date, date, integer) from public, anon, authenticated;

-- The side-by-side preview: the members in the reader's scope (a Team Lead: the members they lead; the Department Head and the Managing
-- Director: every member, or one Team Lead's members with p_lead). The draft policy's weights (or the policy given by version).
create or replace function public.ai_studio_scorecard_preview(p_from date, p_to date, p_lead uuid default null, p_version integer default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_dept uuid := private.ai_studio_department();
  p public.ai_studio_scorecard_policies;
  v_rows jsonb;
begin
  if v_role = 'MEMBER' then
    raise exception 'FORBIDDEN: The draft scorecard is for the Team Leads, the Department Head and the Managing Director.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null then raise exception 'VALIDATION_ERROR: Choose the period.' using errcode = 'P0001'; end if;
  if p_from > p_to then raise exception 'VALIDATION_ERROR: The period must start on or before its end.' using errcode = 'P0001'; end if;
  if p_to > private.ai_studio_today() then raise exception 'VALIDATION_ERROR: The period cannot end in the future.' using errcode = 'P0001'; end if;
  if p_to - p_from > 92 then raise exception 'VALIDATION_ERROR: A preview covers at most 93 days.' using errcode = 'P0001'; end if;
  if v_role = 'LEAD' and p_lead is not null and p_lead <> v_me then
    raise exception 'NOT_FOUND: Team not found.' using errcode = 'P0001';
  end if;
  if p_lead is not null and not exists (select 1 from public.profiles x where x.id = p_lead and x.department_id = v_dept and x.role = 'TEAM_HEAD') then
    raise exception 'NOT_FOUND: Team not found.' using errcode = 'P0001';
  end if;
  select * into p from public.ai_studio_scorecard_policies x
   where (p_version is null and x.status = 'DRAFT') or x.version = p_version
   order by x.version desc limit 1;
  if p.id is null then raise exception 'NOT_FOUND: Policy not found.' using errcode = 'P0001'; end if;

  with people as (
    select x.id, x.full_name, private.direct_lead_of(x.id) as lead_id
      from public.profiles x
     where x.department_id = v_dept and x.role = 'TEAM_MEMBER' and x.status = 'ACTIVE'
  ), scoped as (
    select pe.*, private.ai_studio_scorecard_member(pe.id, p_from, p_to, coalesce((p.rubric ->> 'teamTargetPer30Days')::integer, 8)) as card
      from people pe
     where (v_role = 'LEAD' and pe.lead_id = v_me) or (v_role in ('ADMIN', 'HEAD') and (p_lead is null or pe.lead_id = p_lead))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'profileId', s.id, 'name', s.full_name, 'leadName', (select l.full_name from public.profiles l where l.id = s.lead_id),
           'currentScore', s.card -> 'currentScore',
           'draftScore', private.perf2_score((select jsonb_agg(jsonb_build_object('key', c ->> 'key', 'weight', (p.weights ->> (c ->> 'key'))::numeric,
                                                                                  'value', s.card -> 'values' -> (c ->> 'key')))
                                                from jsonb_array_elements(private.ai_studio_scorecard_categories()) c)),
           'values', s.card -> 'values', 'evidence', s.card -> 'evidence') order by s.full_name), '[]'::jsonb)
    into v_rows from scoped s;

  return jsonb_build_object('from', p_from, 'to', p_to, 'policy', private.ai_studio_scorecard_policy_json(p),
                            'categories', private.ai_studio_scorecard_categories(), 'people', v_rows);
end $$;
revoke all on function public.ai_studio_scorecard_preview(date, date, uuid, integer) from public, anon;
grant execute on function public.ai_studio_scorecard_preview(date, date, uuid, integer) to authenticated;

notify pgrst, 'reload schema';
