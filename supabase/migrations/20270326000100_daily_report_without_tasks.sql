-- =============================================================================
-- Daily reports: submitted with or without assigned tasks, by every eligible employee, always to someone who can approve them.
--
-- WHY SUBMIT FAILED. A Team Member's daily report (work_report_submit) was refused with "You are not assigned to a Team Lead yet" whenever
-- private.direct_lead_of found no single Team Lead: a team with two or more Team Leads where nobody chose the member's lead, and a team with
-- no Team Lead at all. Those employees could never submit, with or without tasks.
-- Now (agreed routing):
--   * a direct Team Lead (manager_id, or the team's only lead): unchanged;
--   * no direct lead, the team has Team Leads: every Team Lead of the team may decide; the first decision counts and that lead becomes the
--     report's Team Lead (as when a lead decides today);
--   * no Team Lead in the team: the Department Head(s) covering the team decide it at the Team Lead step, and that decision is final
--     (recorded as both the Team Lead and the Department Head decision).
--   * only when nobody at all can approve is the submission refused, with what to do.
-- TASKS ARE OPTIONAL. Nothing here requires a task: Work Completed (10 to 150 words) is the only required field (private.report_word_limits).
-- A report without tasks now shows its Work Completed in the lists instead of "0 of 0 assigned tasks completed".
-- PERFORMANCE. Team Member daily reports (with or without tasks) now count in Performance Management next to the task reports: reports
-- submitted / approved (once the Team Lead approved) / returned / pending, reporting consistency (a day with a daily report counts as a
-- reporting day), and for the Team Lead the reports they reviewed.
-- TASK CARDS. work_reports_my_tasks and ai_studio_daily_report_options add who assigned the task, the customer / deadline / assigned date
-- and whether it can be updated from the Daily Report; the update itself is the task's existing function (submit_work_update,
-- ai_studio_task_update): no second task record.
--
-- Additive and safe to run twice; no temporary tables; nothing is deleted. Run after 20270325000100.
-- AI Studio's own reports (ai_studio_daily_reports) already went to the Department Head when a member has no Team Lead: unchanged.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who decides a Team Member's report at the Team Lead step
-- ---------------------------------------------------------------------------
-- the people a member's daily report goes to now (for the form, the submission and its notifications)
create or replace function private.member_report_deciders(p_member uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  with m as (select p.id, p.team_id, p.department_id, private.direct_lead_of(p.id) as lead
               from public.profiles p where p.id = p_member and p.role = 'TEAM_MEMBER'),
       leads as (select l.id from m join public.profiles l on l.team_id = m.team_id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' where m.lead is null)
  select m.lead from m where m.lead is not null
  union
  select l.id from leads l
  union
  select h.id from m join public.profiles h on h.role = 'DEPARTMENT_HEAD' and h.status = 'ACTIVE'
   where m.lead is null and not exists (select 1 from leads)
     and private.head_covers(h.id, private.base_department(m.department_id), m.team_id)
$$;
revoke all on function private.member_report_deciders(uuid) from public, anon, authenticated;

-- may this person decide this Team Member report at the Team Lead step?
create or replace function private.report_tl_decider(r public.work_reports, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(r.kind = 'MEMBER' and p_profile is not null and r.author_id is distinct from p_profile and (
           private.report_lead_of(r) = p_profile
        or (private.report_lead_of(r) is null and exists (
              select 1 from public.profiles l where l.id = p_profile and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and l.team_id = r.team_id))
        or (private.report_lead_of(r) is null
            and not exists (select 1 from public.profiles l where l.team_id = r.team_id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE')
            and private.head_covers(p_profile, r.department_id, r.team_id))), false)
$$;
revoke all on function private.report_tl_decider(public.work_reports, uuid) from public, anon, authenticated;

-- (copy of 20261230000200, changed where marked 20270326000100)
create or replace function private.is_report_reviewer(r public.work_reports)
returns boolean language sql stable security definer set search_path = '' as $$
  select r.author_id is distinct from auth.uid()
     and case when r.kind = 'MEMBER' then
           private.report_tl_decider(r, auth.uid())   -- (20270326000100) was: private.report_lead_of(r) = auth.uid()
           or (r.tl_status = 'APPROVED' and private.head_covers(auth.uid(), r.department_id, r.team_id))
         else
           private.report_level() = 'SUPER_ADMIN'
           or exists (select 1 from private.report_reviewers_of(r) x where x = auth.uid())
         end
$$;

-- (copy of 20261223000100, changed where marked 20270326000100)
create or replace function private.report_review_stage(r public.work_reports)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when r.author_id is not distinct from auth.uid() then null
    when r.kind = 'MEMBER' then
      case
        -- (20270326000100) a Department Head deciding a report of a team without a Team Lead decides both steps: their stage is shown as theirs
        when r.status in ('SUBMITTED', 'UNDER_REVIEW') and private.report_tl_decider(r, auth.uid())
             then case when private.report_level() = 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' else 'TEAM_LEAD' end
        when r.status = 'PENDING_DEPARTMENT_HEAD' and r.tl_status = 'APPROVED'
             and private.head_covers(auth.uid(), r.department_id, r.team_id) then 'DEPARTMENT_HEAD'
      end
    when r.status in ('SUBMITTED', 'UNDER_REVIEW') and private.is_report_reviewer(r) then 'REVIEWER'
  end
$$;

-- (copy of 20261230000200, changed where marked 20270326000100): live updates reach everyone who may decide
create or replace function private.report_audience(r public.work_reports)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select r.author_id where r.author_id is not null
  union
  select private.report_lead_of(r) where r.kind = 'MEMBER' and private.report_lead_of(r) is not null
  union
  select x from private.member_report_deciders(r.author_id) x where r.kind = 'MEMBER' and private.report_lead_of(r) is null   -- (20270326000100)
  union
  select p.id from public.profiles p where r.kind in ('MEMBER', 'TEAM_LEAD') and p.role = 'DEPARTMENT_HEAD' and private.head_covers(p.id, r.department_id, r.team_id)
  union
  select x from private.report_oh_ids(r) x
$$;

-- ---------------------------------------------------------------------------
-- 2. Submitting, the inboxes, deciding
-- ---------------------------------------------------------------------------
-- (copy of 20270312000100, changed where marked 20270326000100)
create or replace function public.work_report_submit(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.work_reports;
  v_from text;
  v_action text;
  v_reviewer uuid;
  v_n int := 0;
  v_lead uuid;
  v_lead_name text;
  v_content jsonb;
  v_deciders uuid[] := '{}';
begin
  if private.report_kind_of(private.report_level()) is null then
    raise exception 'FORBIDDEN: Reports are written by team members, team leads and department heads.' using errcode = '42501';
  end if;
  select * into r from public.work_reports where id = p_id and author_id = auth.uid() for update;
  if r.id is null then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  if r.status not in ('DRAFT', 'REVISION_REQUIRED') then
    raise exception 'CONFLICT: This report was already submitted.' using errcode = 'P0001';
  end if;
  -- the task records are checked again now: a task reopened since the draft was saved cannot be sent as completed
  v_content := private.clean_task_report(r.content, r.content);
  -- (20270312000100) every daily report has the same rule: Work Completed 10 to 150 words, Work Pending (150 since 20270319000100), Additional Note at most 50
  -- (it replaces "choose your assigned tasks or write a short remark")
  perform private.report_word_limits(v_content ->> 'workCompleted', v_content ->> 'pendingWork', v_content ->> 'remarks');
  if private.report_date_taken(r.author_id, r.report_date, r.id) then
    raise exception 'CONFLICT: You already have a report for this date.' using errcode = 'P0001';
  end if;
  -- the reviewer must exist now, so a report is never submitted into the void
  -- a Team Member's report goes to THEIR Team Lead (one person: the one shown, notified and allowed to decide)
  if r.kind = 'MEMBER' then
    v_lead := private.direct_lead_of(r.author_id);
    -- (20270326000100) no direct lead (a team with two or more Team Leads and none chosen, or none at all): the report is not refused any more;
    -- it goes to every Team Lead of the team (the first to decide approves), or with none to the Department Head(s), who decide it at this step
    v_deciders := array(select private.member_report_deciders(r.author_id));
    v_n := cardinality(v_deciders);
  else
    select count(*) into v_n from private.report_reviewers_of(r);
  end if;
  if v_n = 0 then
    raise exception 'CONFLICT: %', case r.kind
      when 'MEMBER' then 'Your team has no Team Lead and no Department Head to approve reports yet. Ask HR or the Super Admin to set one, then submit again.'
      when 'TEAM_LEAD' then 'No Department Head is set for your department yet. Ask the Super Admin or HR.'
      else 'No active Operations Head is assigned to your department and function yet. Ask the Super Admin to assign one under Operations Heads.' end using errcode = 'P0001';
  end if;
  if r.kind = 'MEMBER' then
    select p.full_name into v_lead_name from public.profiles p where p.id = v_lead;
  end if;
  v_from := r.status;
  v_action := case when v_from = 'REVISION_REQUIRED' then 'RESUBMITTED' else 'SUBMITTED' end;
  -- a (re)submission starts the approval again: the stages are cleared (the earlier decisions and contents stay in the history)
  update public.work_reports
     set status = 'SUBMITTED', submitted_at = now(), updated_at = now(), content = v_content,
         revision = case when v_from = 'REVISION_REQUIRED' then revision + 1 else revision end,
         reviewed_by = null, reviewed_by_name = null, reviewed_at = null, review_comment = null,
         team_lead_id = case when kind = 'MEMBER' then v_lead else team_lead_id end,
         team_lead_name = case when kind = 'MEMBER' then v_lead_name else team_lead_name end,
         tl_status = case when kind = 'MEMBER' then 'PENDING' end, tl_reviewer_id = null, tl_reviewer_name = null, tl_reviewed_at = null, tl_comment = null,
         -- a Team Lead's own report has no Team Lead stage: it waits for the Department Head
         dh_status = case when kind = 'TEAM_LEAD' then 'PENDING' end, dh_reviewer_id = null, dh_reviewer_name = null, dh_reviewed_at = null, dh_comment = null,
         decision_stage = null
   where id = p_id returning * into r;
  perform private.report_event_stage(r.id, v_action, v_from, 'SUBMITTED', null, r.revision, null);
  update public.work_report_events set content = v_content
   where id = (select max(e.id) from public.work_report_events e where e.report_id = r.id);
  for v_reviewer in
    select q.x from (select unnest(v_deciders) as x where r.kind = 'MEMBER'
                     union all select y from private.report_reviewers_of(r) y where r.kind <> 'MEMBER') q loop
    perform private.notify(v_reviewer, case when v_action = 'RESUBMITTED' then 'REPORT_RESUBMITTED' else 'REPORT_SUBMITTED' end,
      format('%s: %s', case when v_action = 'RESUBMITTED' then 'Report resubmitted' else 'New report to review' end, r.author_name),
      format('"%s" (%s) is waiting for your review.', r.title, to_char(r.report_date, 'DD Mon YYYY')),
      'work_report', r.id);
  end loop;
  perform private.write_audit('WORK_REPORT_' || v_action, 'work_report', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'revision', r.revision));
  return private.report_json(r, true);
end $$;

-- (copy of 20270319000100, changed where marked 20270326000100)
create or replace function public.work_reports_context()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_level text := private.report_level();
  v_kind text := private.report_kind_of(private.report_level());
  me public.profiles;
  v_pending int := 0;
  v_member_pending int := 0;
  v_revision int := 0;
  v_weekly int := 0;
  v_to jsonb := '[]'::jsonb;
begin
  if v_level is null then
    raise exception 'FORBIDDEN: Reports are not available for this account.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  if v_kind is not null then
    select count(*) into v_revision from public.work_reports x where x.author_id = me.id and x.status = 'REVISION_REQUIRED';
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb) into v_to
      from public.profiles p
     -- (20270319000100) a Team Member's report goes to their own Team Lead only (private.direct_lead_of, as work_report_submit routes it): the form
     -- named every Team Lead of the team, and said nothing when a team with two leads had none set for the member, whose Submit was then refused
     -- (20270326000100) without a direct lead: the Team Leads of the team (the first to decide approves), or with none the Department Head(s)
     where (v_kind = 'MEMBER' and p.id in (select private.member_report_deciders(me.id)))
        or p.id in (select private.report_reviewer_ids(v_kind, private.base_department(me.department_id), me.team_id) where v_kind not in ('DEPARTMENT_HEAD', 'MEMBER'))
        or p.id in (select private.head_report_reviewer_ids(a.department_id, a.head_division) from private.assigner_department(null) a where v_kind = 'DEPARTMENT_HEAD');
  end if;
  if v_level = 'TEAM_LEAD' then
    select count(*) into v_pending from public.work_reports x where x.kind = 'MEMBER' and x.team_id = me.team_id and x.status in ('SUBMITTED', 'UNDER_REVIEW');
  elsif v_level = 'DEPARTMENT_HEAD' then
    select count(*) into v_pending from public.work_reports x where x.kind = 'TEAM_LEAD' and x.department_id = private.base_department(me.department_id)
       and x.status in ('SUBMITTED', 'UNDER_REVIEW') and private.head_covers(me.id, x.department_id, x.team_id);
    select count(*) into v_member_pending from public.work_reports x where x.kind = 'MEMBER' and x.department_id = private.base_department(me.department_id)
       and ((x.status = 'PENDING_DEPARTMENT_HEAD' and x.tl_status = 'APPROVED' and private.head_covers(me.id, x.department_id, x.team_id))
            -- (20270326000100) a team without a Team Lead: the Department Head decides at the Team Lead step
            or (x.status in ('SUBMITTED', 'UNDER_REVIEW') and private.report_tl_decider(x, me.id)));
    -- a weekly report the Operations Head sent back
    select count(*) into v_weekly from public.work_report_packages k where k.status = 'REVISION_REQUIRED' and me.id in (select private.weekly_scope_heads(k.department_id, k.division));
  elsif v_level in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    select count(*) into v_pending from public.work_reports x where x.kind = 'DEPARTMENT_HEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')
       and (v_level = 'SUPER_ADMIN' or me.id in (select private.report_oh_ids(x)));
    select count(*) into v_weekly from public.work_report_packages k where k.status = 'PENDING_OPERATIONS_HEAD'
       and (v_level = 'SUPER_ADMIN' or me.id in (select private.weekly_reviewer_ids(k.department_id, k.division)));
  end if;
  return jsonb_build_object('level', v_level, 'canWrite', v_kind is not null, 'reportsTo', v_to,
    -- (20270326000100) how a Team Member's report is routed: their Team Lead, any Team Lead of the team, or the Department Head
    'memberRoute', case when v_kind = 'MEMBER' then case when private.direct_lead_of(me.id) is not null then 'TEAM_LEAD'
                        when exists (select 1 from public.profiles l where l.team_id = me.team_id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE') then 'TEAM_LEADS'
                        when jsonb_array_length(v_to) > 0 then 'DEPARTMENT_HEAD' end end,
    'pendingReview', v_pending + v_member_pending, 'pendingLeadReports', v_pending, 'pendingMemberApprovals', v_member_pending,
    'weeklyPending', v_weekly, 'needsRevision', v_revision, 'badge', v_pending + v_member_pending + v_revision + v_weekly,
    'team', (select t.name from public.teams t where t.id = me.team_id), 'name', me.full_name);
end $$;

-- (copy of 20261223000100, changed where marked 20270326000100)
create or replace function public.work_reports_inbox(p_status text default null, p_from date default null, p_to date default null, p_author uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_level text := private.report_level();
  v_team uuid := private.my_team_id();
  v_dept uuid := (select private.base_department(p.department_id) from public.profiles p where p.id = auth.uid());
  v_items jsonb;
  v_counts jsonb;
begin
  if v_level not in ('TEAM_LEAD', 'DEPARTMENT_HEAD', 'OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only people who review reports can open this list.' using errcode = '42501';
  end if;
  with inbox as (
    select r.* from public.work_reports r
     where r.status <> 'DRAFT'
       and (p_from is null or r.period_end >= p_from) and (p_to is null or r.period_start <= p_to)
       and (p_author is null or r.author_id = p_author)
       and (   (v_level = 'TEAM_LEAD' and r.kind = 'MEMBER' and private.report_tl_decider(r, auth.uid()))  -- (20270326000100)
            or (v_level = 'DEPARTMENT_HEAD' and r.kind = 'TEAM_LEAD' and r.department_id = v_dept and private.head_covers(auth.uid(), r.department_id, r.team_id))
            or (v_level = 'OPERATIONS_HEAD' and r.kind = 'DEPARTMENT_HEAD' and r.department_id in (select private.report_scope_departments()))
            or (v_level = 'SUPER_ADMIN' and r.kind <> 'MEMBER'))
  )
  select
    (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (select i.status, count(*) n from inbox i group by i.status) s),
    (select coalesce(jsonb_agg(private.report_json(x) order by (x.status in ('SUBMITTED', 'UNDER_REVIEW')) desc, x.submitted_at desc), '[]'::jsonb)
       from (select i.* from inbox i
              where p_status is null or i.status = p_status or (p_status = 'PENDING' and i.status in ('SUBMITTED', 'UNDER_REVIEW'))
              order by i.submitted_at desc limit 300) x)
    into v_counts, v_items;
  return jsonb_build_object('items', v_items, 'counts', v_counts);
end $$;

-- (copy of 20261217000100, changed where marked 20270326000100)
create or replace function public.work_reports_member_approvals(p_status text default null, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid;
  v_items jsonb;
  v_counts jsonb;
begin
  if private.report_level() <> 'DEPARTMENT_HEAD' then
    raise exception 'FORBIDDEN: Only a Department Head approves Team Member reports at this stage.' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUIRED', 'ALL') then
    raise exception 'VALIDATION_ERROR: Choose a valid status.' using errcode = 'P0001';
  end if;
  select private.base_department(p.department_id) into v_dept from public.profiles p where p.id = auth.uid();
  with scope as (
    select r.* from public.work_reports r
     where r.kind = 'MEMBER' and r.status <> 'DRAFT' and r.department_id = v_dept
       -- (20270326000100) also the reports of a team without a Team Lead, which the Department Head decides at the Team Lead step
       and (r.tl_status = 'APPROVED' or (r.status in ('SUBMITTED', 'UNDER_REVIEW') and private.report_tl_decider(r, auth.uid())))
       and private.head_covers(auth.uid(), r.department_id, r.team_id)
       and (p_from is null or r.period_end >= p_from) and (p_to is null or r.period_start <= p_to)
  )
  select
    (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (select i.status, count(*) n from scope i group by i.status) s),
    (select coalesce(jsonb_agg(private.report_json(x, true) order by (x.status in ('PENDING_DEPARTMENT_HEAD', 'SUBMITTED', 'UNDER_REVIEW')) desc, x.tl_reviewed_at desc nulls last, x.id), '[]'::jsonb)
       from (select i.* from scope i
              where p_status is null or p_status = 'ALL' or i.status = p_status or (p_status = 'PENDING' and i.status in ('PENDING_DEPARTMENT_HEAD', 'SUBMITTED', 'UNDER_REVIEW'))
              order by i.tl_reviewed_at desc nulls last limit 300) x)
    into v_counts, v_items;
  return jsonb_build_object('items', v_items, 'counts', v_counts);
end $$;

-- (copy of 20261221000100, changed where marked 20270326000100)
create or replace function public.work_report_review(p_id uuid, p_decision text, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.work_reports;
  me public.profiles;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_from text;
  v_status text;
  v_action text;
  v_stage text;
  v_to uuid;
  v_acting boolean := false;
begin
  if p_decision not in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Choose approve, reject or request a revision.' using errcode = 'P0001';
  end if;
  if p_decision <> 'APPROVED' and (v_comment is null or length(v_comment) < 3) then
    raise exception 'VALIDATION_ERROR: Write a comment so the author knows what to do.' using errcode = 'P0001';
  end if;
  select * into r from public.work_reports where id = p_id for update;
  if r.id is null or not private.can_view_report(r) or not private.is_report_reviewer(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  -- the stage is decided by the report's own state and the caller's place in the chain, never by the request
  v_stage := private.report_review_stage(r);
  if v_stage is null then
    raise exception 'CONFLICT: This report is not waiting for a decision.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = auth.uid();
  v_from := r.status;
  v_status := case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then 'PENDING_DEPARTMENT_HEAD' else p_decision end;
  -- (20270326000100) a Team Member report of a team without a Team Lead: the Department Head decides it while it is still at the Team Lead step,
  -- and that decision covers both steps (recorded as the Team Lead and the Department Head decision, by the same person)
  v_acting := r.kind = 'MEMBER' and v_stage = 'DEPARTMENT_HEAD' and r.status in ('SUBMITTED', 'UNDER_REVIEW');
  v_action := case p_decision when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' else 'REVISION_REQUESTED' end;

  if v_stage = 'TEAM_LEAD' then
    update public.work_reports
       set status = v_status, tl_status = p_decision, tl_reviewer_id = me.id, tl_reviewer_name = me.full_name, tl_reviewed_at = now(), tl_comment = left(v_comment, 2000),
           dh_status = case when p_decision = 'APPROVED' then 'PENDING' end, decision_stage = 'TEAM_LEAD',
           -- (20270326000100) the Team Lead who decided becomes the report's Team Lead (also when any Team Lead of a team without a direct lead decides)
           team_lead_id = me.id, team_lead_name = me.full_name,
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  elsif v_acting then
    update public.work_reports
       set status = v_status, tl_status = p_decision, tl_reviewer_id = me.id, tl_reviewer_name = me.full_name, tl_reviewed_at = now(), tl_comment = left(v_comment, 2000),
           dh_status = case when p_decision = 'APPROVED' then 'APPROVED' end, dh_reviewer_id = case when p_decision = 'APPROVED' then me.id end,
           dh_reviewer_name = case when p_decision = 'APPROVED' then me.full_name end, dh_reviewed_at = case when p_decision = 'APPROVED' then now() end,
           dh_comment = case when p_decision = 'APPROVED' then left(v_comment, 2000) end,
           decision_stage = 'DEPARTMENT_HEAD',
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  elsif v_stage = 'DEPARTMENT_HEAD' then
    update public.work_reports
       set status = v_status, dh_status = p_decision, dh_reviewer_id = me.id, dh_reviewer_name = me.full_name, dh_reviewed_at = now(), dh_comment = left(v_comment, 2000),
           decision_stage = 'DEPARTMENT_HEAD',
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  elsif r.kind = 'TEAM_LEAD' then
    -- the Department Head's own approval of a Team Lead's individual report
    update public.work_reports
       set status = v_status, dh_status = p_decision, dh_reviewer_id = me.id, dh_reviewer_name = me.full_name, dh_reviewed_at = now(), dh_comment = left(v_comment, 2000),
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  else
    update public.work_reports
       set status = v_status, reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  end if;
  perform private.report_event_stage(r.id, v_action, v_from, v_status, left(v_comment, 2000), r.revision, case when v_stage in ('TEAM_LEAD', 'DEPARTMENT_HEAD') then v_stage end);

  -- the author
  perform private.notify(r.author_id,
    case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then 'REPORT_TL_APPROVED'
         else case p_decision when 'APPROVED' then 'REPORT_APPROVED' when 'REJECTED' then 'REPORT_REJECTED' else 'REPORT_REVISION_REQUIRED' end end,
    case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then 'Approved by your Team Lead'
         when v_stage = 'DEPARTMENT_HEAD' and p_decision = 'APPROVED' then 'Report fully approved'
         else case p_decision when 'APPROVED' then 'Report approved' when 'REJECTED' then 'Report rejected' else 'Revision requested on your report' end end,
    case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED'
           then format('"%s" was approved by %s and is now waiting for the Department Head.', r.title, me.full_name)
         else format('"%s" was %s by %s.%s', r.title, case p_decision when 'APPROVED' then 'approved' when 'REJECTED' then 'rejected' else 'sent back for a revision' end,
                     me.full_name, coalesce(' ' || left(v_comment, 300), '')) end,
    'work_report', r.id);
  -- stage 1 approved: the Department Head(s) of the department now have it to approve
  if v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then
    for v_to in select p.id from public.profiles p where p.role = 'DEPARTMENT_HEAD' and private.head_covers(p.id, r.department_id, r.team_id) loop
      perform private.notify(v_to, 'REPORT_PENDING_DEPARTMENT_HEAD', format('Team member report to approve: %s', r.author_name),
        format('"%s" was approved by Team Lead %s and is waiting for your approval.', r.title, me.full_name), 'work_report', r.id);
    end loop;
  end if;
  -- stage 2 decided: the Team Lead is told too
  if v_stage = 'DEPARTMENT_HEAD' and not v_acting and r.team_lead_id is not null then
    perform private.notify(r.team_lead_id,
      case p_decision when 'APPROVED' then 'REPORT_APPROVED' when 'REJECTED' then 'REPORT_REJECTED' else 'REPORT_REVISION_REQUIRED' end,
      case p_decision when 'APPROVED' then 'Team member report fully approved' when 'REJECTED' then 'Team member report rejected' else 'Team member report sent back' end,
      format('"%s" by %s was %s by %s.%s', r.title, r.author_name, case p_decision when 'APPROVED' then 'fully approved' when 'REJECTED' then 'rejected' else 'sent back for a revision' end,
             me.full_name, coalesce(' ' || left(v_comment, 300), '')),
      'work_report', r.id);
  end if;
  perform private.write_audit('WORK_REPORT_' || v_action, 'work_report', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'revision', r.revision, 'stage', v_stage, 'comment', left(v_comment, 300)));
  return private.report_json(r, true);
end $$;

-- (copy of 20261221000100, changed where marked 20270326000100)
create or replace function private.report_json(r public.work_reports, p_content boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'kind', r.kind, 'authorId', r.author_id, 'author', r.author_name, 'designation', r.author_designation,
    'departmentId', r.department_id, 'department', (select d.name from public.departments d where d.id = r.department_id),
    'teamId', r.team_id, 'team', (select t.name from public.teams t where t.id = r.team_id),
    'title', r.title, 'reportDate', r.report_date, 'periodType', r.period_type, 'periodStart', r.period_start, 'periodEnd', r.period_end,
    'status', r.status, 'revision', r.revision, 'submittedAt', r.submitted_at,
    'reviewedBy', r.reviewed_by_name, 'reviewedAt', r.reviewed_at, 'reviewComment', r.review_comment,
    'createdAt', r.created_at, 'updatedAt', r.updated_at,
    'assignedCount', case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then jsonb_array_length(r.content -> 'assignedTasks') else 0 end,
    'completedCount', case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then jsonb_array_length(r.content -> 'completedTasks') else 0 end,
    'remarks', left(coalesce(r.content ->> 'remarks', ''), 500),
    'excerpt', case
      -- (20270326000100) a report without tasks shows its Work Completed, not "0 of 0 assigned tasks completed"
      when jsonb_typeof(r.content -> 'assignedTasks') = 'array' and jsonb_array_length(r.content -> 'assignedTasks') > 0
        then format('%s of %s assigned tasks completed', case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then jsonb_array_length(r.content -> 'completedTasks') else 0 end,
                    jsonb_array_length(r.content -> 'assignedTasks'))
      else left(coalesce(r.content ->> 'workCompleted', r.content ->> 'departmentOverview', ''), 180) end,
    'teamLead', r.team_lead_name,
    'tlStatus', r.tl_status, 'tlReviewer', r.tl_reviewer_name, 'tlReviewedAt', r.tl_reviewed_at, 'tlComment', r.tl_comment,
    'dhStatus', r.dh_status, 'dhReviewer', r.dh_reviewer_name, 'dhReviewedAt', r.dh_reviewed_at, 'dhComment', r.dh_comment,
    'decisionStage', r.decision_stage)
    || case when p_content then jsonb_build_object('content', r.content) else '{}'::jsonb end
$$;

-- ---------------------------------------------------------------------------
-- 3. The task cards of the Daily Report (the tasks stay where they are; the update is the task's own function)
-- ---------------------------------------------------------------------------
-- (copy of 20261221000100, changed where marked 20270326000100)
create or replace function public.work_reports_my_tasks()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if private.report_kind_of(private.report_level()) is null then
    raise exception 'FORBIDDEN: Task lists for reports are for team members, team leads and department heads.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'priority', t.priority, 'dueDate', t.due_date,
                                        'progress', t.progress, 'completedAt', t.completed_at, 'assignedAt', t.created_at,
                                        -- (20270326000100) shown on the Daily Report's task cards; the update itself is submit_work_update (the task's own record)
                                        'assignedBy', (select b.full_name from public.profiles b where b.id = t.assigned_by),
                                        'customer', (select c.name from public.customers c where c.id = t.customer_id),
                                        'lastUpdateNote', t.last_update_note, 'lastUpdateAt', t.last_update_at,
                                        'canUpdate', t.status <> 'COMPLETED')
                     order by (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
      from (select * from public.work_tasks w
             where w.assignee_id = auth.uid() and (w.status <> 'COMPLETED' or w.completed_at >= now() - interval '60 days')
             order by w.created_at desc limit 200) t), '[]'::jsonb);
end $$;

-- (copy of 20270219000100, changed where marked 20270326000100)
create or replace function public.ai_studio_daily_report_options(p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform private.ai_studio_require(array['LEAD', 'MEMBER']);
  perform private.ai_studio_check_date(p_date);
  return jsonb_build_object(
    'date', p_date,
    'existingReportId', (select r.id from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = p_date and r.project_id is null),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'projectId', t.project_id, 'projectName', pr.name, 'status', t.status, 'progress', t.progress,
        'crossTeam', private.ai_studio_cross_team(t.assigned_by, v_me), 'assignedByName', b.full_name,
        -- (20270326000100) for the Daily Report's task cards and its Update Progress form (ai_studio_task_update, the task's own record)
        'dueDate', t.due_date, 'assignedAt', t.created_at, 'canUpdate', t.assignee_id = v_me and t.status <> 'COMPLETED',
        'updatesOnDate', (select count(*) from public.ai_studio_task_updates u where u.task_id = t.id and u.kind = 'PROGRESS' and u.author_id = v_me
                             and (u.created_at at time zone 'Asia/Kolkata')::date = p_date))
        order by pr.name, (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
      from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id left join public.profiles b on b.id = t.assigned_by
      where private.ai_studio_eligible_task(t, v_me, p_date)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Performance Management: daily reports count, with or without tasks
-- ---------------------------------------------------------------------------
-- (copy of 20270214000100, changed where marked 20270326000100)
create or replace function private.perf2_member_tasks(p_member uuid, p_start date, p_end date, p_today date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz constant text := 'Asia/Kolkata';
  k record;
  g record;
  v_expected integer;
  v_approved_days integer;
  v_parts jsonb;
  v_consistency numeric;
  v_approval numeric;
  v_progress numeric;
begin
  select count(*)::int as total,
         count(*) filter (where t.status = 'COMPLETED')::int as completed,
         count(*) filter (where t.status <> 'COMPLETED' and not (t.due_date is not null and t.due_date < p_today))::int as pending,
         count(*) filter (where t.status <> 'COMPLETED' and t.due_date is not null and t.due_date < p_today)::int as overdue,
         count(*) filter (where t.status = 'COMPLETED' and t.completed_at is not null and t.due_date is not null and (t.completed_at at time zone v_tz)::date <= t.due_date)::int as on_time,
         count(*) filter (where t.status = 'COMPLETED' and t.completed_at is not null and t.due_date is not null and (t.completed_at at time zone v_tz)::date > t.due_date)::int as late,
         avg(case when t.status = 'COMPLETED' then 100
                  else coalesce((select r.progress from public.task_daily_reports r where r.task_id = t.id and r.status = 'APPROVED' and r.report_date <= p_end
                                  order by r.report_date desc, r.submitted_at desc limit 1), 0) end) as avg_progress
    into k
    from public.work_tasks t
   where t.assignee_id = p_member and coalesce(t.due_date, (t.created_at at time zone v_tz)::date) between p_start and p_end;

  -- (20270326000100) the daily reports count too, with or without tasks: the task reports and the daily work reports (Team Member, daily),
  -- a daily report being approved once its Team Lead approved it (the same step as a task report's approval)
  select count(*)::int as submitted, count(*) filter (where x.state = 'APPROVED')::int as approved,
         count(*) filter (where x.state = 'RETURNED')::int as returned, count(*) filter (where x.state = 'PENDING')::int as pending,
         count(distinct x.report_date) filter (where x.state = 'APPROVED')::int as approved_days
    into g from (
      select r.report_date, r.status as state from public.task_daily_reports r where r.author_id = p_member and r.report_date between p_start and p_end
      union all
      select w.report_date, case when w.tl_status = 'APPROVED' or w.status = 'APPROVED' then 'APPROVED'
                                 when w.status in ('REVISION_REQUIRED', 'REJECTED') then 'RETURNED' else 'PENDING' end
        from public.work_reports w where w.author_id = p_member and w.kind = 'MEMBER' and w.period_type = 'DAILY' and w.status <> 'DRAFT'
         and w.report_date between p_start and p_end) x;

  -- the working days (not Sunday, not after today) on which the person had a task open
  select count(*)::int into v_expected
    from generate_series(p_start::timestamp, least(p_end, p_today)::timestamp, interval '1 day') d(day)
   where extract(dow from d.day) <> 0 and (exists (
     select 1 from public.work_tasks t where t.assignee_id = p_member and (t.created_at at time zone v_tz)::date <= d.day::date
        and (t.status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED') or (t.status = 'COMPLETED' and (t.completed_at at time zone v_tz)::date >= d.day::date)))
     -- (20270326000100) or a day the person sent a daily report for (work without a task is reporting too)
     or exists (select 1 from public.work_reports w where w.author_id = p_member and w.kind = 'MEMBER' and w.period_type = 'DAILY'
                 and w.status <> 'DRAFT' and w.report_date = d.day::date));
  v_approved_days := g.approved_days;
  v_consistency := case when v_expected > 0 then least(100, private.perf2_pct(v_approved_days, v_expected)) end;
  v_approval := private.perf2_pct(g.approved, g.approved + g.returned);
  v_progress := case when k.total > 0 then round(k.avg_progress, 1) end;

  v_parts := jsonb_build_array(
    jsonb_build_object('key', 'completion', 'label', 'Task completion', 'weight', 35, 'value', private.perf2_pct(k.completed, k.total)),
    jsonb_build_object('key', 'progress', 'label', 'Progress (approved reports)', 'weight', 15, 'value', v_progress),
    jsonb_build_object('key', 'onTime', 'label', 'On-time completion', 'weight', 20, 'value', private.perf2_pct(k.on_time, k.on_time + k.late)),
    jsonb_build_object('key', 'reportApproval', 'label', 'Reports approved', 'weight', 15, 'value', v_approval),
    jsonb_build_object('key', 'consistency', 'label', 'Reporting consistency', 'weight', 15, 'value', v_consistency));
  return jsonb_build_object(
    'tasks', jsonb_build_object('total', k.total, 'completed', k.completed, 'pending', k.pending, 'overdue', k.overdue, 'onTime', k.on_time, 'late', k.late),
    'completionPct', private.perf2_pct(k.completed, k.total), 'onTimePct', private.perf2_pct(k.on_time, k.on_time + k.late), 'progressPct', v_progress,
    'reports', jsonb_build_object('submitted', g.submitted, 'approved', g.approved, 'returned', g.returned, 'pending', g.pending,
        'approvalPct', v_approval, 'expectedDays', v_expected, 'approvedDays', v_approved_days, 'consistencyPct', v_consistency),
    'parts', v_parts, 'score', private.perf2_score(v_parts));
end $$;

-- (copy of 20270214000100, changed where marked 20270326000100)
create or replace function private.perf2_lead_tasks(p_lead uuid, p_start date, p_end date, p_today date, p_members jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz constant text := 'Asia/Kolkata';
  own record;
  mg record;
  rv record;
  tm record;
  v_parts jsonb;
begin
  select count(*)::int as total, count(*) filter (where t.status = 'COMPLETED')::int as completed,
         count(*) filter (where t.status <> 'COMPLETED' and t.due_date is not null and t.due_date < p_today)::int as overdue,
         count(*) filter (where t.handling = 'SELF' or exists (select 1 from public.work_tasks c where c.parent_id = t.id))::int as handled,
         count(*) filter (where exists (select 1 from public.work_tasks c where c.parent_id = t.id))::int as delegated
    into own from public.work_tasks t
   where t.assignee_id = p_lead and coalesce(t.due_date, (t.created_at at time zone v_tz)::date) between p_start and p_end;

  select count(*)::int as assigned into mg from public.work_tasks t join public.profiles m on m.id = t.assignee_id and m.role = 'TEAM_MEMBER'
   where t.assigned_by = p_lead and (t.created_at at time zone v_tz)::date between p_start and p_end;

  -- the team's reports (reviews of the members the lead leads)
  select count(*)::int as submitted, count(*) filter (where r.status = 'APPROVED')::int as approved, count(*) filter (where r.status = 'RETURNED')::int as returned,
         count(*) filter (where r.status = 'PENDING')::int as pending,
         count(*) filter (where r.status = 'PENDING' and r.submitted_at < now() - interval '1 day')::int as waiting,
         round(avg(extract(epoch from r.reviewed_at - r.submitted_at) / 3600) filter (where r.reviewed_at is not null)::numeric, 1) as avg_hours
    into rv from (
      select r.status, r.submitted_at, r.reviewed_at from public.task_daily_reports r
       where r.report_date between p_start and p_end and private.direct_lead_of(r.author_id) = p_lead
      union all
      -- (20270326000100) the Team Member daily reports this lead decided or must decide (with or without tasks)
      select case when w.tl_status = 'APPROVED' then 'APPROVED' when w.tl_status in ('REJECTED', 'REVISION_REQUIRED') then 'RETURNED' else 'PENDING' end,
             w.submitted_at, w.tl_reviewed_at
        from public.work_reports w
       where w.kind = 'MEMBER' and w.period_type = 'DAILY' and w.status <> 'DRAFT' and w.report_date between p_start and p_end
         and (w.tl_reviewer_id = p_lead or (w.tl_reviewed_at is null and w.status in ('SUBMITTED', 'UNDER_REVIEW') and private.report_lead_of(w) = p_lead))) r;

  select coalesce(sum((m ->> 'total')::int), 0)::int as total, coalesce(sum((m ->> 'completed')::int), 0)::int as completed,
         coalesce(sum((m ->> 'pending')::int), 0)::int as pending, coalesce(sum((m ->> 'overdue')::int), 0)::int as overdue,
         coalesce(sum((m ->> 'onTime')::int), 0)::int as on_time, coalesce(sum((m ->> 'late')::int), 0)::int as late,
         count(*)::int as members, round(avg((m ->> 'progress')::numeric) filter (where m ->> 'progress' is not null), 1) as progress
    into tm from (select (x -> 'tasks') || jsonb_build_object('progress', x -> 'progressPct') as m from jsonb_array_elements(p_members) x) q;

  v_parts := jsonb_build_array(
    jsonb_build_object('key', 'ownCompletion', 'label', 'Own task completion', 'weight', 20, 'value', private.perf2_pct(own.completed, own.total)),
    jsonb_build_object('key', 'teamCompletion', 'label', 'Team task completion', 'weight', 25, 'value', private.perf2_pct(tm.completed, tm.total)),
    jsonb_build_object('key', 'teamOnTime', 'label', 'Team on-time completion', 'weight', 15, 'value', private.perf2_pct(tm.on_time, tm.on_time + tm.late)),
    jsonb_build_object('key', 'reviews', 'label', 'Reports reviewed', 'weight', 25, 'value', private.perf2_pct(rv.approved + rv.returned, rv.approved + rv.returned + rv.waiting)),
    jsonb_build_object('key', 'delegation', 'label', 'Work handed down', 'weight', 15, 'value', private.perf2_pct(own.handled, own.total)));
  return jsonb_build_object(
    'own', jsonb_build_object('total', own.total, 'completed', own.completed, 'overdue', own.overdue, 'completionPct', private.perf2_pct(own.completed, own.total)),
    'team', jsonb_build_object('members', tm.members, 'total', tm.total, 'completed', tm.completed, 'pending', tm.pending, 'overdue', tm.overdue,
        'onTime', tm.on_time, 'late', tm.late, 'completionPct', private.perf2_pct(tm.completed, tm.total),
        'onTimePct', private.perf2_pct(tm.on_time, tm.on_time + tm.late), 'progressPct', tm.progress),
    'reports', jsonb_build_object('submitted', rv.submitted, 'approved', rv.approved, 'returned', rv.returned, 'pending', rv.pending, 'waitingOverOneDay', rv.waiting,
        'reviewedPct', private.perf2_pct(rv.approved + rv.returned, rv.submitted), 'avgReviewHours', rv.avg_hours),
    'management', jsonb_build_object('tasksAssignedToTeam', mg.assigned, 'tasksReceived', own.total, 'handedDown', own.delegated, 'handledOrDelegated', own.handled,
        'delegationPct', private.perf2_pct(own.handled, own.total)),
    'parts', v_parts, 'score', private.perf2_score(v_parts));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Grants (unchanged where the functions already existed)
-- ---------------------------------------------------------------------------
revoke all on function private.is_report_reviewer(public.work_reports) from public, anon, authenticated;
revoke all on function private.report_review_stage(public.work_reports) from public, anon, authenticated;
revoke all on function private.report_audience(public.work_reports) from public, anon, authenticated;
revoke all on function private.report_json(public.work_reports, boolean) from public, anon, authenticated;
revoke all on function private.perf2_member_tasks(uuid, date, date, date) from public, anon, authenticated;
revoke all on function private.perf2_lead_tasks(uuid, date, date, date, jsonb) from public, anon, authenticated;
do $$
declare
  f text;
begin
  foreach f in array array['public.work_report_submit(uuid)', 'public.work_reports_context()', 'public.work_reports_inbox(text, date, date, uuid)',
    'public.work_reports_member_approvals(text, date, date)', 'public.work_report_review(uuid, text, text)', 'public.work_reports_my_tasks()',
    'public.ai_studio_daily_report_options(date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
