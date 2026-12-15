-- =============================================================================
-- Reviews and telecaller performance reviews without an HR Head (owner decision, 10 Dec 2026).
--
-- Three automatic steps picked ONE HR person, and only ever the HR Department Head. The company has no HR Head (the HR Assistant does that
-- work since 20270427000100), so no HR reviewer was named on a review, nobody in HR was told a review was decided, and no telecaller
-- performance review meeting was booked. They now use private.hr_default_reviewer(): the HR Department Head if there is one (unchanged),
-- otherwise the longest-serving active HR member who is not an HR Recruiter (an "HR Assistant" designation first), never the employee.
--   private.rv_assign        the HR reviewer named on a confirmation / internship review
--   private.rv_tell          who in HR is told a review was decided
--   private.tc_hr_reviewer   the HR reviewer of a telecaller's weekly performance review (a reviewer set in the policy still wins)
-- Open reviews that started without an HR reviewer get one now (recorded in hr_review_assignments).
-- Safe to run twice. Works with the old code (no API change).
-- =============================================================================

create or replace function private.hr_default_reviewer(p_not uuid default null)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.id from public.profiles p join public.departments d on d.id = p.department_id
      where d.slug = 'hr' and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.id is distinct from p_not
      order by p.created_at limit 1),
    (select p.id from public.profiles p join public.departments d on d.id = p.department_id
      where d.slug = 'hr' and p.status = 'ACTIVE' and p.role in ('TEAM_HEAD', 'TEAM_MEMBER') and not p.is_operations_head
        and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and p.id is distinct from p_not
      order by (p.hr_sub_role = 'HR_ASSISTANT') desc nulls last, p.created_at limit 1))
$$;
revoke all on function private.hr_default_reviewer(uuid) from public, anon, authenticated;

-- private.rv_assign: latest definition from 20270321000100_hr_only_employee_confirmation.sql; the HR reviewer without an HR Head
create or replace function private.rv_assign(p_cycle uuid)
returns public.hr_probation_cycles language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  e public.profiles;
  v_dh uuid;
  v_ceo uuid;
  v_hr uuid;
  v_issue text[] := '{}';
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  select * into e from public.profiles where id = c.profile_id;
  if c.cycle_type = 'INTERNSHIP' and (c.dh_reviewer_id is null or not exists (select 1 from public.profiles p where p.id = c.dh_reviewer_id and p.status = 'ACTIVE')) then
    select h.id into v_dh from public.profiles h
     where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE' and h.id is distinct from c.profile_id
       and c.department_id is not null and private.head_covers(h.id, private.base_department(c.department_id), e.team_id)
     order by (private.base_department(h.department_id) = private.base_department(c.department_id)) desc, h.created_at limit 1;
    if v_dh is not null or c.dh_reviewer_id is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'DH', c.dh_reviewer_id, v_dh, 'Assigned automatically from the department hierarchy.');
    end if;
    c.dh_reviewer_id := v_dh;
  end if;
  if c.cycle_type = 'INTERNSHIP' and (c.ceo_reviewer_id is null or not exists (select 1 from public.profiles p where p.id = c.ceo_reviewer_id and p.status = 'ACTIVE')) then
    -- the CEO accountable for the department and function; else the first CEO whose scope covers them
    v_ceo := case when c.department_id is null then null
                  else coalesce(private.operations_owner_for(c.department_id, private.leave_employee_division(c.profile_id)),
                                (select o.id from public.profiles o
                                  where o.role = 'DEPARTMENT_HEAD' and o.is_operations_head and o.status = 'ACTIVE' and o.id is distinct from c.profile_id
                                    and private.scope_covers(o.id, c.department_id, private.leave_employee_division(c.profile_id))
                                  order by o.created_at limit 1)) end;
    if v_ceo is not distinct from c.profile_id then v_ceo := null; end if;
    if v_ceo is not null or c.ceo_reviewer_id is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'CEO', c.ceo_reviewer_id, v_ceo, 'Assigned automatically from the department hierarchy.');
    end if;
    c.ceo_reviewer_id := v_ceo;
  end if;
  if c.hr_reviewer_id is null then
    v_hr := private.hr_default_reviewer(c.profile_id);
    if v_hr is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'HR', null, v_hr,
              case when (select role from public.profiles where id = v_hr) = 'DEPARTMENT_HEAD' then 'Assigned automatically (HR Department Head).'
                   else 'Assigned automatically (HR, no HR Department Head).' end);
    end if;
    c.hr_reviewer_id := v_hr;
  end if;
  if c.cycle_type = 'INTERNSHIP' and c.dh_reviewer_id is null then v_issue := array_append(v_issue, 'NO_DEPARTMENT_HEAD'); end if;
  if c.cycle_type = 'INTERNSHIP' and c.ceo_reviewer_id is null then v_issue := array_append(v_issue, 'NO_CEO'); end if;
  update public.hr_probation_cycles
     set dh_reviewer_id = c.dh_reviewer_id, ceo_reviewer_id = c.ceo_reviewer_id, hr_reviewer_id = c.hr_reviewer_id,
         config_issue = nullif(array_to_string(v_issue, ','), ''),
         review_started_at = coalesce(review_started_at, now()),
         designation = coalesce(private.hr_designation(c.profile_id, c.hr_record_id), designation),
         employment_type = coalesce((select h.status from public.hr_employees h where h.id = c.hr_record_id), employment_type),
         updated_at = now()
   where id = c.id returning * into c;
  return c;
end $$;
revoke all on function private.rv_assign(uuid) from public, anon, authenticated;

-- private.rv_tell: latest definition from 20270312000100_employee_review_cycles.sql; HR is told without an HR Head
create or replace function private.rv_tell(c public.hr_probation_cycles, p_title text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select distinct x as pid from unnest(array[c.dh_reviewer_id, c.ceo_reviewer_id, c.hr_reviewer_id] || array(
             select p.id from public.profiles p join public.departments d on d.id = p.department_id
              where d.slug = 'hr' and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD') || array[private.hr_default_reviewer(c.profile_id)]) x
            where x is not null and x is distinct from c.profile_id loop
    perform private.notify_once(r.pid, 'EMPLOYEE_REVIEW_DECIDED', p_title, p_body, 'hr_review', c.id, jsonb_build_object('cycleId', c.id));
  end loop;
end $$;
revoke all on function private.rv_tell(public.hr_probation_cycles, text, text) from public, anon, authenticated;

-- private.tc_hr_reviewer: latest definition from 20270312000300_telecaller_performance.sql; the HR reviewer without an HR Head
create or replace function private.tc_hr_reviewer()
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((select p.id from public.telecaller_review_policy pol join public.profiles p on p.id = pol.hr_reviewer_id and p.status = 'ACTIVE' where pol.id),
                  private.hr_default_reviewer(null))
$$;
revoke all on function private.tc_hr_reviewer() from public, anon, authenticated;

-- open reviews that started without an HR reviewer (no HR Head at the time) get one now
do $$
declare
  c record;
  v_hr uuid;
begin
  for c in select * from public.hr_probation_cycles
            where hr_reviewer_id is null and review_started_at is not null and status in ('PENDING', 'ON_HOLD') loop
    v_hr := private.hr_default_reviewer(c.profile_id);
    continue when v_hr is null;
    update public.hr_probation_cycles set hr_reviewer_id = v_hr, updated_at = now() where id = c.id and hr_reviewer_id is null;
    insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
    values (c.id, c.review_round, 'HR', null, v_hr, 'Assigned automatically (HR, no HR Department Head).');
  end loop;
end $$;

notify pgrst, 'reload schema';
