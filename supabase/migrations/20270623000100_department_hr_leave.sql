-- =============================================================================
-- Leave: a department's own HR (HR (Digitree)) decides the HR step for that department (docs/DEPARTMENT_HR.md, docs/HR_ATTENDANCE_LEAVE.md).
-- Run after 20270508000200 (leave) and 20270223000100 (Department HR). Safe to run twice; no leave record is changed, decided or deleted.
--
-- What changes: a Department HR (profiles.hr_sub_role HR_DEPARTMENT) is one of the people who may decide the HR step of a leave request, only when the
-- employee is a Team Lead or a Team Member of the department the HR person is placed in. Everything that asks "who decides this step" uses this one
-- function: the "To review" list, the decision itself (decide_leave), the notification and the names on the request.
-- What stays: the chain and its order (Team Lead, Department Head, CEO, then HR), the company's HR for every department, nobody decides their own
-- leave, and the leave of a Department Head or a CEO, which the company's HR decides. The HR step is decided once, by whoever decides first.
-- It works with the code that is live now: the Leave button of the department HR dashboard already shows the list.
-- =============================================================================

-- 1. who decides: as 20270508000200, plus the department's own HR at the HR step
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
                    where p.status = 'ACTIVE' and p.id <> e.id
                      and ((d.slug = 'hr' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')
                        -- (20270623000100) the department's own HR, for the Team Leads and Team Members placed in that department today
                        or (p.role = 'TEAM_MEMBER' and p.hr_sub_role = 'HR_DEPARTMENT' and d.slug not in ('hr', 'accounts')
                            and e.role in ('TEAM_HEAD', 'TEAM_MEMBER') and p.department_id = e.department_id))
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

-- 2. the review list: as 20261228000200, a Department HR sees the "To review" tab also when nothing waits
create or replace function public.leave_requests_to_review()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_hr boolean := private.is_hr_staff();
begin
  return jsonb_build_object(
    'awaiting', coalesce((select jsonb_agg(private.leave_row(r) order by r.created_at)
        from public.leave_requests r
       where r.employee_id <> auth.uid()
         and ((r.workflow_version < 2 and r.status = 'PENDING_DEPARTMENT_HEAD' and exists (select 1 from private.leave_stage1_ids(r.employee_id) s where s = auth.uid()))
           or (r.workflow_version < 2 and r.status = 'PENDING_HR' and v_hr and r.dh_decided_by is distinct from auth.uid())
           -- the multi-level chain: the step that waits, and only for the person who decides it now
           or (r.workflow_version >= 2 and private.leave_stage_of(r.status) is not null
               and exists (select 1 from private.leave_stage_approvers(r, private.leave_stage_of(r.status)) a where a.approver_id = auth.uid())))), '[]'::jsonb),
    'decided', coalesce((select jsonb_agg(private.leave_row(r) order by r.updated_at desc)
        from (select * from public.leave_requests x
               where x.employee_id <> auth.uid()
                 and ((x.dh_decided_by = auth.uid()) or (x.hr_decided_by = auth.uid()) or (x.tl_decided_by = auth.uid()) or (x.oh_decided_by = auth.uid())
                      or (x.sa_decided_by = auth.uid())
                      or (v_hr and x.status in ('APPROVED', 'REJECTED_BY_HR', 'REJECTED_BY_DEPARTMENT_HEAD')))
               order by x.updated_at desc limit 40) r), '[]'::jsonb),
    'canReviewAsDepartmentHead', exists (
        select 1 from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE' and p.role in ('DEPARTMENT_HEAD', 'SUPER_ADMIN')),
    'canReviewAsHr', v_hr,
    'canReview', v_hr or private.department_hr_scope() is not null or exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE' and p.role in ('TEAM_HEAD', 'DEPARTMENT_HEAD', 'SUPER_ADMIN')));
end $$;
revoke all on function public.leave_requests_to_review() from public, anon;
grant execute on function public.leave_requests_to_review() to authenticated;

notify pgrst, 'reload schema';
