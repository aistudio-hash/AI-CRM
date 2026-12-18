-- =============================================================================
-- AI Studio leave: after the Team Lead, the Super Admin (AI Studio's Department Head) and HR decide at the same time.
-- AI Studio only: no other department's leave chain changes. Run after 20270508000100 (or any time after 20261231000200).
-- Additive and safe to run twice; no temporary tables; no leave record is changed, re-decided or deleted.
--
-- New AI Studio requests (workflow_version 3):
--     Team Member   Team Lead -> [ Super Admin as Department Head  +  HR ]   (the two steps wait together, in any order)
--     Team Lead                  [ Super Admin as Department Head  +  HR ]   (no Team Lead step, so nobody approves their own leave)
--   * One request row, one status PENDING_DH_HR while both wait; the Super Admin's and HR's decisions are kept apart (dh_* and hr_* columns).
--   * Final approval (APPROVED) only when both have approved; either one rejecting ends the request (REJECTED_BY_<that step>).
--   * HR (every active HR staff member, as before: Payal, Simran, ...) and the Super Admin are notified together when the Team Lead approves,
--     and neither waits for the other. A second decision on the same step is refused ("already decided"): no duplicate HR approval.
--   * The paid-leave ledger debits on the status becoming APPROVED, once (unique per request): no duplicate balance deduction.
--   * Requests already waiting (PENDING_DEPARTMENT_HEAD / PENDING_HR) finish the way they started; every other department is unchanged.
-- Also: public.ai_studio_leave_list() for the Super Admin's Leave Management page in the AI Studio workspace.
-- =============================================================================

-- 1. status
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'leave_requests_status_v3_check') then
    alter table public.leave_requests drop constraint leave_requests_status_v3_check;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'leave_requests_status_v4_check') then
    alter table public.leave_requests add constraint leave_requests_status_v4_check check (status in (
      'PENDING_TEAM_LEAD', 'PENDING_DEPARTMENT_HEAD', 'PENDING_OPERATIONS_HEAD', 'PENDING_HR', 'PENDING_SUPER_ADMIN', 'PENDING_DH_HR', 'APPROVED', 'REVISION_REQUIRED',
      'REJECTED_BY_TEAM_LEAD', 'REJECTED_BY_DEPARTMENT_HEAD', 'REJECTED_BY_OPERATIONS_HEAD', 'REJECTED_BY_HR', 'REJECTED_BY_SUPER_ADMIN'));
  end if;
end $$;

-- 2. helpers
create or replace function private.leave_is_ai_studio(p_department uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_department is not null and p_department = private.ai_studio_department()
$$;
revoke all on function private.leave_is_ai_studio(uuid) from public, anon, authenticated;

-- the status a request takes when it reaches a step: the Department Head step of an AI Studio request waits together with HR
create or replace function private.leave_status_for(r public.leave_requests, p_stage text)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_stage = 'DEPARTMENT_HEAD' and r.workflow_version >= 3 and private.leave_is_ai_studio(r.department_id) then 'PENDING_DH_HR'
              else 'PENDING_' || p_stage end
$$;
revoke all on function private.leave_status_for(public.leave_requests, text) from public, anon, authenticated;

create or replace function private.leave_stage_label(p_stage text)
returns text language sql immutable set search_path = '' as $$
  select case p_stage when 'TEAM_LEAD' then 'Team Lead' when 'DEPARTMENT_HEAD' then 'Department Head' when 'OPERATIONS_HEAD' then 'Operations Head'
                      when 'HR' then 'HR' when 'SUPER_ADMIN' then 'Super Admin' when 'DH_HR' then 'Super Admin and HR' else p_stage end
$$;
revoke all on function private.leave_stage_label(text) from public, anon, authenticated;

-- 3. the chain: AI Studio has no Department Head account, the Super Admin is the Department Head, and no Operations Head step
create or replace function private.leave_stages_v3(p_employee uuid, p_department uuid)
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare
  e public.profiles;
  v_dept uuid;
  v_ops text[];
begin
  select * into e from public.profiles where id = p_employee;
  if e.id is null then
    return array['HR'];
  end if;
  v_dept := coalesce(p_department, e.department_id);
  v_ops := case when private.leave_has_operations_head(e.id, v_dept) then array['OPERATIONS_HEAD'] else array[]::text[] end;
  if e.role = 'SUPER_ADMIN' then
    return array['HR'];
  elsif exists (select 1 from public.departments d where d.id = e.department_id and d.slug = 'hr') then
    return array['SUPER_ADMIN'];                                         -- HR's own leave
  elsif private.leave_is_ai_studio(v_dept) and e.role = 'TEAM_HEAD' then
    return array['DEPARTMENT_HEAD', 'HR'];                               -- (20270508000200) straight to the Super Admin and HR
  elsif private.leave_is_ai_studio(v_dept) and e.role = 'TEAM_MEMBER' and not e.is_meta_verifier then
    return array['TEAM_LEAD', 'DEPARTMENT_HEAD', 'HR'];
  elsif e.role = 'DEPARTMENT_HEAD' and e.is_operations_head then
    return array['HR'];
  elsif e.role = 'DEPARTMENT_HEAD' then
    return v_ops || array['HR'];
  elsif e.role = 'TEAM_HEAD' or (e.role = 'TEAM_MEMBER' and e.is_meta_verifier) then
    return array['DEPARTMENT_HEAD'] || v_ops || array['HR'];
  elsif e.role = 'TEAM_MEMBER' then
    return array['TEAM_LEAD', 'DEPARTMENT_HEAD'] || v_ops || array['HR'];
  end if;
  return array['HR'];
end $$;
revoke all on function private.leave_stages_v3(uuid, uuid) from public, anon, authenticated;

-- the chain of a given request (the waiting pseudo-step DH_HR is the two real steps, not a step of its own)
create or replace function private.leave_chain(r public.leave_requests)
returns text[] language sql stable security definer set search_path = '' as $$
  select case
    when r.workflow_version < 2 then array['DEPARTMENT_HEAD', 'HR']
    when r.workflow_version = 2 then private.leave_stages_for(r.employee_id)
    else (select array_agg(s order by private.leave_stage_rank(s))
            from (select unnest(private.leave_stages_v3(r.employee_id, r.department_id)) as s
                  union
                  select private.leave_stage_of(r.status) where private.leave_stage_of(r.status) is not null and private.leave_stage_of(r.status) <> 'DH_HR') x) end
$$;
revoke all on function private.leave_chain(public.leave_requests) from public, anon, authenticated;

-- 4. who decides: as 20261228000200, plus the Super Admin as AI Studio's Department Head, and DH_HR = the two steps still undecided
create or replace function private.leave_stage_approvers(r public.leave_requests, p_stage text)
returns table (approver_id uuid, exception boolean) language plpgsql stable security definer set search_path = '' as $$
declare
  e public.profiles;
  v_ids uuid[];
begin
  if p_stage = 'DH_HR' then
    return query select a.approver_id, a.exception from private.leave_stage_approvers(r, 'DEPARTMENT_HEAD') a where r.dh_decided_at is null
                 union
                 select a.approver_id, a.exception from private.leave_stage_approvers(r, 'HR') a where r.hr_decided_at is null;
    return;
  end if;
  select * into e from public.profiles where id = r.employee_id;
  if p_stage = 'TEAM_LEAD' then
    v_ids := array(select l.id from public.profiles l where l.id = private.direct_lead_of(e.id) and l.status = 'ACTIVE' and l.id <> e.id);
  elsif p_stage = 'DEPARTMENT_HEAD' and private.leave_is_ai_studio(coalesce(r.department_id, e.department_id)) then
    -- AI Studio's Department Head is the Super Admin (not an exception, no other account)
    v_ids := array(select s.id from public.profiles s where s.role = 'SUPER_ADMIN' and s.status = 'ACTIVE' and s.id <> e.id order by s.created_at);
  elsif p_stage = 'DEPARTMENT_HEAD' then
    v_ids := array(select h.id from public.profiles h
                    where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE' and h.id <> e.id
                      and private.head_covers(h.id, private.base_department(coalesce(r.department_id, e.department_id)), e.team_id)
                    order by (private.base_department(h.department_id) = private.base_department(coalesce(r.department_id, e.department_id))) desc, h.created_at);
  elsif p_stage = 'OPERATIONS_HEAD' then
    if not (e.role = 'DEPARTMENT_HEAD' and e.is_operations_head) then
      v_ids := array(select o from (select private.leave_operations_head(e.id, coalesce(r.department_id, e.department_id)) as o) x where o is not null);
    end if;
  elsif p_stage = 'HR' then
    v_ids := array(select p.id from public.profiles p join public.departments d on d.id = p.department_id
                    where d.slug = 'hr' and p.status = 'ACTIVE' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and p.id <> e.id
                      and p.id is distinct from r.tl_decided_by and p.id is distinct from r.dh_decided_by and p.id is distinct from r.oh_decided_by
                    order by p.created_at);
  elsif p_stage = 'SUPER_ADMIN' then
    v_ids := array(select s.id from public.profiles s where s.role = 'SUPER_ADMIN' and s.status = 'ACTIVE' and s.id <> e.id order by s.created_at);
  end if;
  if coalesce(cardinality(v_ids), 0) > 0 then
    return query select x, false from unnest(v_ids) x;
    return;
  end if;
  -- the defined exception: the Super Admin decides a step nobody else can (never the employee themselves)
  return query select s.id, true from public.profiles s
                where s.role = 'SUPER_ADMIN' and s.status = 'ACTIVE' and s.id <> e.id
                  and s.id is distinct from r.tl_decided_by and s.id is distinct from r.dh_decided_by and s.id is distinct from r.oh_decided_by
                order by s.created_at;
end $$;
revoke all on function private.leave_stage_approvers(public.leave_requests, text) from public, anon, authenticated;

-- 5. on screen: the status of each step (for the Super Admin's page and the cards); everything else in leave_row as it is now
create or replace function private.leave_stage_status(r public.leave_requests)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(s.stage,
    case when not (s.stage = any (private.leave_chain(r))) then 'NOT_REQUIRED'
         when s.at is not null then case when r.status = 'REJECTED_BY_' || s.stage then 'REJECTED' else 'APPROVED' end
         when r.status = 'APPROVED' or r.status like 'REJECTED\_BY\_%' then 'NOT_DECIDED'
         when r.status = 'PENDING_' || s.stage or (r.status = 'PENDING_DH_HR' and s.stage in ('DEPARTMENT_HEAD', 'HR')) then 'PENDING'
         else 'WAITING' end)
  from (values ('TEAM_LEAD', r.tl_decided_at), ('DEPARTMENT_HEAD', r.dh_decided_at), ('HR', r.hr_decided_at)) as s (stage, at)
$$;
revoke all on function private.leave_stage_status(public.leave_requests) from public, anon, authenticated;

do $$
declare
  v_src text;
begin
  select pg_get_functiondef('private.leave_row(public.leave_requests)'::regprocedure) into v_src;
  if position('''stageStatus''' in v_src) = 0 then
    v_src := replace(v_src, '''revisionNote'', r.revision_note,', '''revisionNote'', r.revision_note, ''stageStatus'', private.leave_stage_status(r),');
    if position('''stageStatus''' in v_src) = 0 then
      raise exception 'leave_row has changed shape; add stageStatus by hand';
    end if;
    execute v_src;
  end if;
end $$;

-- 6. tell the people who decide: both steps of DH_HR at once (the label names the step)
create or replace function private.leave_notify_stage(r public.leave_requests)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_stage text := private.leave_stage_of(r.status);
  a record;
  v_name text := (select full_name from public.profiles where id = r.employee_id);
begin
  if v_stage is null then
    return;
  end if;
  for a in select * from private.leave_stage_approvers(r, v_stage) loop
    perform private.notify_once(a.approver_id, 'LEAVE_AWAITING_' || v_stage, 'Leave request awaiting your approval',
      format('%s requested %s leave (%s%s). Your step: %s%s.', v_name, case when r.leave_type = 'HALF_DAY' then 'half-day' else 'full-day' end,
             to_char(r.start_date, 'DD Mon YYYY'), case when r.end_date <> r.start_date then ' to ' || to_char(r.end_date, 'DD Mon YYYY') else '' end,
             private.leave_stage_label(v_stage), case when a.exception then ' (nobody else can decide it)' else '' end),
      'leave_request', r.id, format('LEAVE_%s:%s:%s:%s', v_stage, r.id, a.approver_id, r.updated_at), jsonb_build_object('employeeId', r.employee_id), 'urgent');
  end loop;
end $$;
revoke all on function private.leave_notify_stage(public.leave_requests) from public, anon, authenticated;

-- 7. submitting: as 20261228000200, the first step's status through leave_status_for
create or replace function public.submit_leave_request(
  p_leave_type text, p_start date, p_end date, p_half_day_shift text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  v_end date := coalesce(p_end, p_start);
  v_reason text := btrim(coalesce(p_reason, ''));
  r public.leave_requests;
  a uuid;
  v_first text;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  if p_leave_type is null or p_leave_type not in ('FULL_DAY', 'HALF_DAY') or p_start is null then
    raise exception 'VALIDATION_ERROR: Choose the leave type and the date.' using errcode = 'P0001';
  end if;
  if p_leave_type = 'HALF_DAY' and (p_half_day_shift is null or p_half_day_shift not in ('MORNING', 'AFTERNOON')) then
    raise exception 'VALIDATION_ERROR: Choose the morning or the afternoon for a half day.' using errcode = 'P0001';
  end if;
  if p_leave_type = 'HALF_DAY' then v_end := p_start; end if;
  if v_end < p_start then
    raise exception 'VALIDATION_ERROR: The end date cannot be before the start date.' using errcode = 'P0001';
  end if;
  if v_end - p_start > 90 then
    raise exception 'VALIDATION_ERROR: A leave request can cover at most 90 days.' using errcode = 'P0001';
  end if;
  if length(v_reason) < 3 then
    raise exception 'VALIDATION_ERROR: Enter the reason for the leave.' using errcode = 'P0001';
  end if;
  if length(v_reason) > 1000 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 1000 characters.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.leave_requests x where x.employee_id = me.id
              and x.status in ('PENDING_TEAM_LEAD', 'PENDING_DEPARTMENT_HEAD', 'PENDING_OPERATIONS_HEAD', 'PENDING_HR', 'PENDING_SUPER_ADMIN', 'PENDING_DH_HR', 'APPROVED', 'REVISION_REQUIRED')
              and x.start_date <= v_end and x.end_date >= p_start) then
    raise exception 'CONFLICT: You already have a leave request for these dates.' using errcode = 'P0001';
  end if;

  if coalesce((select workflow from public.leave_settings where id), 'TWO_STEP') = 'TWO_STEP' then
    -- the previous two-step flow, exactly as before
    if not exists (select 1 from private.leave_stage1_ids(me.id)) then
      raise exception 'CONFLICT: There is no Department Head to review your leave yet. Contact HR.' using errcode = 'P0001';
    end if;
    insert into public.leave_requests (employee_id, department_id, leave_type, start_date, end_date, half_day_shift, reason)
    values (me.id, me.department_id, p_leave_type, p_start, v_end, case when p_leave_type = 'HALF_DAY' then p_half_day_shift end, v_reason)
    returning * into r;
    for a in select * from private.leave_stage1_ids(me.id) loop
      perform private.notify_once(a, 'LEAVE_AWAITING_DEPARTMENT_HEAD', 'Leave request awaiting your approval',
        format('%s requested %s leave (%s%s).', me.full_name, case when r.leave_type = 'HALF_DAY' then 'half-day' else 'full-day' end,
               to_char(r.start_date, 'DD Mon YYYY'), case when r.end_date <> r.start_date then ' to ' || to_char(r.end_date, 'DD Mon YYYY') else '' end),
        'leave_request', r.id, 'LEAVE_DH:' || r.id || ':' || a, jsonb_build_object('employeeId', me.id), 'urgent');
    end loop;
    perform private.write_audit('LEAVE_SUBMITTED', 'leave_request', r.id, me.department_id, null, jsonb_build_object('start', r.start_date, 'end', r.end_date));
    return private.leave_row(r);
  end if;

  v_first := (private.leave_stages_v3(me.id, me.department_id))[1];
  insert into public.leave_requests (employee_id, department_id, leave_type, start_date, end_date, half_day_shift, reason, status, workflow_version)
  values (me.id, me.department_id, p_leave_type, p_start, v_end, case when p_leave_type = 'HALF_DAY' then p_half_day_shift end, v_reason,
          'PENDING_' || v_first, 3)
  returning * into r;
  -- (20270508000200) an AI Studio Team Lead's request waits for the Super Admin and HR together
  if private.leave_status_for(r, v_first) <> r.status then
    update public.leave_requests set status = private.leave_status_for(r, v_first) where id = r.id returning * into r;
  end if;
  if not exists (select 1 from private.leave_stage_approvers(r, private.leave_stage_of(r.status))) then
    raise exception 'CONFLICT: Nobody can review your leave yet. Contact HR.' using errcode = 'P0001';
  end if;
  insert into public.leave_request_events (request_id, stage, decision, actor_id) values (r.id, 'SUBMITTED', 'SUBMITTED', me.id);
  perform private.leave_notify_stage(r);
  perform private.write_audit('LEAVE_SUBMITTED', 'leave_request', r.id, me.department_id, null,
    jsonb_build_object('start', r.start_date, 'end', r.end_date, 'workflow', 'MULTI_LEVEL', 'first_stage', v_first, 'chain', to_jsonb(private.leave_chain(r))));
  return private.leave_row(r);
end $$;
revoke all on function public.submit_leave_request(text, date, date, text, text) from public, anon;
grant execute on function public.submit_leave_request(text, date, date, text, text) to authenticated;

-- 8. deciding one step. For PENDING_DH_HR the caller decides the step that is theirs (Super Admin: Department Head; HR: HR); the request
--    becomes APPROVED only when both approved, and any rejection ends it. The row is locked, so two people cannot both decide one step.
create or replace function public.decide_leave(p_id uuid, p_decision text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.leave_requests;
  me uuid := auth.uid();
  v_decision text := upper(btrim(coalesce(p_decision, '')));
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_stage text;
  v_next text;
  v_status text;
  v_old_status text;
  v_exception boolean;
  v_label text;
  v_decided boolean;
  v_parallel boolean := false;
  v_other_done boolean;
begin
  if me is null or not exists (select 1 from public.profiles p where p.id = me and p.status = 'ACTIVE') then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  if v_decision not in ('APPROVE', 'REJECT', 'REVISE') then
    raise exception 'VALIDATION_ERROR: Choose approve, reject or send back for changes.' using errcode = 'P0001';
  end if;
  select * into r from public.leave_requests where id = p_id for update;     -- one decision at a time: a second click waits, then sees the new status
  if r.id is null then
    raise exception 'NOT_FOUND: Leave request not found.' using errcode = 'P0001';
  end if;
  if r.employee_id = me then
    raise exception 'FORBIDDEN: You cannot decide your own leave.' using errcode = '42501';
  end if;
  if r.workflow_version < 2 then
    raise exception 'CONFLICT: This request follows the earlier Department Head and HR approval.' using errcode = 'P0001';
  end if;
  v_old_status := r.status;
  v_stage := private.leave_stage_of(r.status);
  if v_stage is null then
    raise exception 'CONFLICT: This request has already been decided.' using errcode = 'P0001';
  end if;
  if v_stage = 'DH_HR' then
    v_parallel := true;
    if r.dh_decided_at is null and exists (select 1 from private.leave_stage_approvers(r, 'DEPARTMENT_HEAD') a where a.approver_id = me) then
      v_stage := 'DEPARTMENT_HEAD';
    elsif r.hr_decided_at is null and exists (select 1 from private.leave_stage_approvers(r, 'HR') a where a.approver_id = me) then
      v_stage := 'HR';
    elsif (r.dh_decided_at is not null and exists (select 1 from private.leave_stage_approvers(r, 'DEPARTMENT_HEAD') a where a.approver_id = me))
       or (r.hr_decided_at is not null and exists (select 1 from private.leave_stage_approvers(r, 'HR') a where a.approver_id = me)) then
      raise exception 'CONFLICT: This step was already decided.' using errcode = 'P0001';
    else
      raise exception 'NOT_FOUND: Leave request not found.' using errcode = 'P0001';
    end if;
  end if;
  select a.exception into v_exception from private.leave_stage_approvers(r, v_stage) a where a.approver_id = me;
  if not found then
    raise exception 'NOT_FOUND: Leave request not found.' using errcode = 'P0001';      -- not yours to decide (or not at this step)
  end if;
  if v_decision in ('REJECT', 'REVISE') and (v_note is null or length(v_note) < 3) then
    raise exception 'VALIDATION_ERROR: Give a reason.' using errcode = 'P0001';
  end if;
  if length(v_note) > 1000 then
    raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001';
  end if;
  v_label := private.leave_stage_label(v_stage);

  if v_decision = 'APPROVE' then
    if v_parallel then
      v_other_done := case when v_stage = 'DEPARTMENT_HEAD' then r.hr_decided_at is not null else r.dh_decided_at is not null end;
      v_status := case when v_other_done then 'APPROVED' else 'PENDING_DH_HR' end;
    else
      v_next := private.leave_next_for(r, v_stage);
      v_status := case when v_next is null then 'APPROVED' else private.leave_status_for(r, v_next) end;
    end if;
  elsif v_decision = 'REJECT' then
    v_status := 'REJECTED_BY_' || v_stage;
  else
    v_status := 'REVISION_REQUIRED';
  end if;
  v_decided := v_decision <> 'REVISE';
  update public.leave_requests set
    status = v_status, updated_at = now(),
    revision_note = case when v_decision = 'REVISE' then v_note else revision_note end,
    tl_decided_by = case when v_decided and v_stage = 'TEAM_LEAD' then me else tl_decided_by end,
    tl_decided_at = case when v_decided and v_stage = 'TEAM_LEAD' then now() else tl_decided_at end,
    tl_note = case when v_decided and v_stage = 'TEAM_LEAD' then v_note else tl_note end,
    dh_decided_by = case when v_decided and v_stage = 'DEPARTMENT_HEAD' then me else dh_decided_by end,
    dh_decided_at = case when v_decided and v_stage = 'DEPARTMENT_HEAD' then now() else dh_decided_at end,
    dh_note = case when v_decided and v_stage = 'DEPARTMENT_HEAD' then v_note else dh_note end,
    oh_decided_by = case when v_decided and v_stage = 'OPERATIONS_HEAD' then me else oh_decided_by end,
    oh_decided_at = case when v_decided and v_stage = 'OPERATIONS_HEAD' then now() else oh_decided_at end,
    oh_note = case when v_decided and v_stage = 'OPERATIONS_HEAD' then v_note else oh_note end,
    hr_decided_by = case when v_decided and v_stage = 'HR' then me else hr_decided_by end,
    hr_decided_at = case when v_decided and v_stage = 'HR' then now() else hr_decided_at end,
    hr_note = case when v_decided and v_stage = 'HR' then v_note else hr_note end,
    sa_decided_by = case when v_decided and v_stage = 'SUPER_ADMIN' then me else sa_decided_by end,
    sa_decided_at = case when v_decided and v_stage = 'SUPER_ADMIN' then now() else sa_decided_at end,
    sa_note = case when v_decided and v_stage = 'SUPER_ADMIN' then v_note else sa_note end
   where id = r.id returning * into r;

  insert into public.leave_request_events (request_id, stage, decision, actor_id, on_behalf, note)
  values (r.id, v_stage, case v_decision when 'APPROVE' then 'APPROVED' when 'REJECT' then 'REJECTED' else 'REVISION_REQUESTED' end,
          me, case when v_exception then 'SUPER_ADMIN_EXCEPTION' end, v_note);
  perform private.write_audit('LEAVE_' || v_stage || '_DECISION', 'leave_request', r.id, r.department_id, null,
    jsonb_build_object('decision', v_decision, 'exception', v_exception, 'status', r.status));

  perform private.notify_once(r.employee_id,
    case when r.status = 'APPROVED' then 'LEAVE_APPROVED' when v_decision = 'REJECT' then 'LEAVE_REJECTED' when v_decision = 'REVISE' then 'LEAVE_REVISION_REQUIRED'
         else 'LEAVE_STAGE_APPROVED' end,
    case when r.status = 'APPROVED' then 'Your leave is approved'
         when v_decision = 'REJECT' then format('Leave rejected by the %s', v_label)
         when v_decision = 'REVISE' then format('The %s asks you to change your leave request', v_label)
         else format('Leave approved by the %s', v_label) end,
    case when r.status = 'APPROVED' then format('The %s gave the final approval.', v_label)
         when v_decision = 'APPROVE' and r.status = 'PENDING_DH_HR' then format('It still waits for the %s.', case when v_stage = 'HR' then 'Super Admin' else 'HR' end)
         when v_decision = 'APPROVE' then format('It now waits for the %s.', private.leave_stage_label(private.leave_stage_of(r.status)))
         else coalesce(v_note, '') end,
    'leave_request', r.id, format('LEAVE_EMP_%s:%s:%s', v_stage, r.id, v_decision), '{}'::jsonb);
  -- tell the next step; the other half of a parallel pair was told when the request reached it
  if v_decision = 'APPROVE' and r.status <> 'APPROVED' and r.status is distinct from v_old_status then
    perform private.leave_notify_stage(r);
  end if;
  return private.leave_row(r);
end $$;
revoke all on function public.decide_leave(uuid, text, text) from public, anon;
grant execute on function public.decide_leave(uuid, text, text) to authenticated;

-- 9. the employee changes a request that was sent back: it starts its chain again
create or replace function public.resubmit_leave_request(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.leave_requests;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_first text;
begin
  select * into r from public.leave_requests where id = p_id for update;
  if r.id is null or r.employee_id is distinct from auth.uid() then
    raise exception 'NOT_FOUND: Leave request not found.' using errcode = 'P0001';
  end if;
  if r.status <> 'REVISION_REQUIRED' then
    raise exception 'CONFLICT: Only a request that was sent back can be changed.' using errcode = 'P0001';
  end if;
  if length(v_reason) < 3 or length(v_reason) > 1000 then
    raise exception 'VALIDATION_ERROR: Enter the reason for the leave (3 to 1000 characters).' using errcode = 'P0001';
  end if;
  v_first := private.leave_next_for(r, null);
  update public.leave_requests set reason = v_reason, status = private.leave_status_for(r, v_first), revision_note = null,
         tl_decided_by = null, tl_decided_at = null, tl_note = null, dh_decided_by = null, dh_decided_at = null, dh_note = null,
         oh_decided_by = null, oh_decided_at = null, oh_note = null, hr_decided_by = null, hr_decided_at = null, hr_note = null,
         sa_decided_by = null, sa_decided_at = null, sa_note = null, updated_at = now()
   where id = r.id returning * into r;
  insert into public.leave_request_events (request_id, stage, decision, actor_id) values (r.id, 'RESUBMITTED', 'SUBMITTED', auth.uid());
  perform private.leave_notify_stage(r);
  perform private.write_audit('LEAVE_RESUBMITTED', 'leave_request', r.id, r.department_id, null, '{}'::jsonb);
  return private.leave_row(r);
end $$;
revoke all on function public.resubmit_leave_request(uuid, text) from public, anon;
grant execute on function public.resubmit_leave_request(uuid, text) to authenticated;

-- 10. the Super Admin's Leave Management page: every AI Studio leave request (history included), with the status of each step.
--     Filters: employee name, a date range (requests that overlap it) and the leave status. canDecide = the Super Admin can decide a waiting step now.
create or replace function public.ai_studio_leave_list(p_search text default null, p_from date default null, p_to date default null,
  p_status text default null, p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
begin
  perform private.require_super_admin();
  if v_status is not null and v_status not in ('PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Unknown leave status.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(private.leave_row(x.r) || jsonb_build_object(
             'designation', coalesce(nullif(x.position, ''), nullif(x.hr_designation, '')),
             'canDecide', private.leave_stage_of((x.r).status) is not null and (x.r).workflow_version >= 2
                          and exists (select 1 from private.leave_stage_approvers(x.r, private.leave_stage_of((x.r).status)) a where a.approver_id = auth.uid())) order by x.created_at desc)
      from (select r, p.position, (select h.designation from public.hr_employees h where h.profile_id = p.id limit 1) as hr_designation, r.created_at
              from public.leave_requests r join public.profiles p on p.id = r.employee_id
             where private.leave_is_ai_studio(coalesce(r.department_id, p.department_id))
               and (v_search is null or p.full_name ilike '%' || v_search || '%')
               and (p_from is null or r.end_date >= p_from) and (p_to is null or r.start_date <= p_to)
               and (v_status is null or case v_status when 'PENDING' then r.status like 'PENDING\_%' when 'APPROVED' then r.status = 'APPROVED'
                                                       when 'REJECTED' then r.status like 'REJECTED\_BY\_%' else r.status = 'REVISION_REQUIRED' end)
             order by r.created_at desc
             limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_leave_list(text, date, date, text, integer, integer) from public, anon;
grant execute on function public.ai_studio_leave_list(text, date, date, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
