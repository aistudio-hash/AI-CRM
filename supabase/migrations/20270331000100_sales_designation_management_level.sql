-- =============================================================================
-- Sales department: the employee's DESIGNATION and MANAGEMENT LEVEL are two separate choices (docs/SALES_DESIGNATION_MANAGEMENT_LEVEL.md).
-- Run after 20270330000100_crocodial_branch_division.sql. Additive and safe to run twice; no employee, role, team or permission is removed or changed.
--
--   Designation      Telecaller | Business Associate | Sales Executive | Business Partner        -> profiles.sales_designation (new)
--   Management level Team Member | Team Lead | Department Head                                  -> profiles.role (unchanged: TEAM_MEMBER / TEAM_HEAD / DEPARTMENT_HEAD)
--   (CEO = the Operations Head, a separate management-level role of the existing authorization system: untouched.)
--
--   Eligibility (enforced by a trigger on profiles, so it holds whichever screen, API call or SQL function changes the row):
--     Telecaller                                 Team Member only
--     Business Associate / Sales Executive / Business Partner     Team Member, Team Lead or Department Head
--   Dashboards and permissions come from the MANAGEMENT LEVEL, exactly as before (private.tg_profiles_default_dashboard is not changed): a designation
--   never grants a management permission. The Team-Member-only Sales behaviours (profiles.sales_sub_role: the Telecaller / Business Associate dashboards,
--   lead hand-over, incentives ...) stay Team-Member-only: for a Team Member the trigger keeps sales_sub_role and the designation in step; for a Team Lead
--   or a Department Head sales_sub_role stays empty, as it always was.
--
--   Existing employees: every Sales Team Member gets the designation that matches the Sales role they already have (Telecaller -> Telecaller, Business
--   Associate -> Business Associate, Business Partner -> Business Partner, no Sales role -> Sales Executive, as docs/SALES_ROLES.md already said). Influencer and
--   Visit Sales (not among the four designations) keep working through sales_sub_role and get no designation. Team Leads and Department Heads are NOT guessed:
--   they have no designation until an administrator sets one.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The designation
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists sales_designation text;
alter table public.profiles drop constraint if exists profiles_sales_designation_check;
alter table public.profiles add constraint profiles_sales_designation_check
  check (sales_designation is null or sales_designation in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER'));

-- ---------------------------------------------------------------------------
-- 2. The rule: which management level may a designation have? Returns the problem as text, or null when it is fine.
-- ---------------------------------------------------------------------------
create or replace function private.sales_designation_problem(p_role public.app_role, p_designation text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_designation is null then null
    when p_designation not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER')
      then 'Choose Telecaller, Business Associate, Sales Executive or Business Partner.'
    when p_role = 'TEAM_MEMBER' then null
    when p_designation = 'TELECALLER' then 'A Telecaller can only be a Team Member.'
    when p_role in ('TEAM_HEAD', 'DEPARTMENT_HEAD') then null
    else 'A Sales designation belongs to a Team Member, a Team Lead or a Department Head.'
  end
$$;
revoke all on function private.sales_designation_problem(public.app_role, text) from public, anon, authenticated;

-- designation <-> the Team Member's Sales role (sales_sub_role). A Sales Executive is "no Sales role"; Influencer and Visit Sales have no designation.
create or replace function private.sales_sub_role_of_designation(p_designation text)
returns text language sql immutable set search_path = '' as $$
  select case p_designation when 'SALES_EXECUTIVE' then null else p_designation end
$$;
create or replace function private.sales_designation_of_sub_role(p_sub_role text)
returns text language sql immutable set search_path = '' as $$
  select case when p_sub_role is null then 'SALES_EXECUTIVE'
              when p_sub_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'BUSINESS_PARTNER') then p_sub_role
              else null end
$$;
revoke all on function private.sales_sub_role_of_designation(text) from public, anon, authenticated;
revoke all on function private.sales_designation_of_sub_role(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The trigger: eligibility, and designation <-> sales_sub_role kept in step. It fires BEFORE private.tg_profiles_default_dashboard (trigger
--    names are fired in alphabetical order), so the dashboard is always computed from the final sales_sub_role.
-- ---------------------------------------------------------------------------
create or replace function private.tg_profiles_sales_designation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_division text;
  v_sales boolean;
  v_problem text;
  v_designation_changed boolean;
  v_sub_role_changed boolean;
begin
  -- the Managing Director has no Sales designation; the existing Super Admin protections answer for that role, not this trigger
  if new.role not in ('TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD') then
    new.sales_designation := null;
    return new;
  end if;
  if new.role = 'DEPARTMENT_HEAD' then
    v_sales := coalesce(new.head_division = 'SALES', false);
  else
    select division::text into v_division from public.teams where id = new.team_id;
    v_sales := coalesce(v_division = 'SALES', false);
  end if;

  -- someone who is not in Sales (any more) has no Sales designation
  if not v_sales then
    new.sales_designation := null;
    return new;
  end if;

  v_designation_changed := (tg_op = 'INSERT' and new.sales_designation is not null) or (tg_op = 'UPDATE' and new.sales_designation is distinct from old.sales_designation);
  v_sub_role_changed := (tg_op = 'INSERT' and new.sales_sub_role is not null) or (tg_op = 'UPDATE' and new.sales_sub_role is distinct from old.sales_sub_role);

  -- eligibility is checked on every change of designation, role or team: a Telecaller can never become a Team Lead or a Department Head
  v_problem := private.sales_designation_problem(new.role, new.sales_designation);
  if v_problem is not null then
    raise exception 'VALIDATION_ERROR: %', v_problem using errcode = 'P0001';
  end if;

  if new.role = 'TEAM_MEMBER' then
    if v_sub_role_changed and not v_designation_changed then
      new.sales_designation := private.sales_designation_of_sub_role(new.sales_sub_role);
    elsif new.sales_designation is not null then
      new.sales_sub_role := private.sales_sub_role_of_designation(new.sales_designation);
    elsif new.sales_sub_role is null then
      -- a Sales Team Member with no Sales role IS a Sales Executive (docs/SALES_ROLES.md)
      new.sales_designation := 'SALES_EXECUTIVE';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.tg_profiles_sales_designation() from public, anon, authenticated;
drop trigger if exists profiles_a_sales_designation on public.profiles;
create trigger profiles_a_sales_designation before insert or update of role, team_id, head_division, sales_designation, sales_sub_role on public.profiles
  for each row execute function private.tg_profiles_sales_designation();

-- ---------------------------------------------------------------------------
-- 4. Existing Sales Team Members: the designation that matches the Sales role they already have (nothing else changes)
-- ---------------------------------------------------------------------------
update public.profiles p
   set sales_designation = private.sales_designation_of_sub_role(p.sales_sub_role)
 where p.sales_designation is null
   and p.role = 'TEAM_MEMBER'
   and private.sales_designation_of_sub_role(p.sales_sub_role) is not null
   and exists (select 1 from public.teams t where t.id = p.team_id and t.division = 'SALES');

-- ---------------------------------------------------------------------------
-- 5. The pre-check the server runs BEFORE an account is made, so a wrong combination never leaves anything behind
-- ---------------------------------------------------------------------------
create or replace function public.assert_sales_staff_allowed(
  p_department uuid, p_team uuid, p_role public.app_role, p_designation text, p_head_division text default null, p_manager uuid default null)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_division text;
  v_team_department uuid;
  v_problem text;
  l public.profiles;
begin
  if auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE') then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_designation is not null then
    v_problem := private.sales_designation_problem(p_role, p_designation);
    if v_problem is not null then
      raise exception 'VALIDATION_ERROR: %', v_problem using errcode = 'P0001';
    end if;
    if p_role = 'DEPARTMENT_HEAD' then
      if p_head_division is distinct from 'SALES' then
        raise exception 'VALIDATION_ERROR: A Sales designation belongs to the Sales side of the department.' using errcode = 'P0001';
      end if;
    else
      select division::text, department_id into v_division, v_team_department from public.teams where id = p_team;
      if v_division is distinct from 'SALES' then
        raise exception 'VALIDATION_ERROR: A Sales designation can only be given to a member of a Sales team.' using errcode = 'P0001';
      end if;
    end if;
  end if;
  if p_manager is not null then
    -- only a Team Member is given a reporting manager here: the Team Lead of their team. A Team Lead reports to the Department Head and a
    -- Department Head to the CEO; those lines come from the department, never from a value sent by the screen.
    if p_role is distinct from 'TEAM_MEMBER' then
      raise exception 'VALIDATION_ERROR: A Team Lead reports to the Department Head and a Department Head to the CEO; they are not chosen here.' using errcode = 'P0001';
    end if;
    select * into l from public.profiles where id = p_manager;
    if l.id is null or l.role <> 'TEAM_HEAD' or l.status <> 'ACTIVE' or l.team_id is distinct from p_team then
      raise exception 'VALIDATION_ERROR: A Team Member''s reporting manager must be an active Team Lead of the same team.' using errcode = 'P0001';
    end if;
  end if;
end $$;
revoke all on function public.assert_sales_staff_allowed(uuid, uuid, public.app_role, text, text, uuid) from public, anon;
grant execute on function public.assert_sales_staff_allowed(uuid, uuid, public.app_role, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Change a designation (the level stays). The people who could already give a Sales role may: the Super Admin, the Department Head of the
--    department and the Team Lead of the member's team (a Team Member only). A Team Lead's or a Department Head's designation is for the Super Admin
--    and the Department Head (a Department Head's own only for the Super Admin).
-- ---------------------------------------------------------------------------
create or replace function public.set_sales_designation(p_profile uuid, p_designation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  v_before text;
  v_division text;
begin
  select * into t from public.profiles where id = p_profile for update;
  if t.id is null then raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001'; end if;
  if t.role = 'SUPER_ADMIN' or t.id = auth.uid() then
    raise exception 'FORBIDDEN: You cannot change your own designation or the Managing Director''s.' using errcode = '42501';
  end if;
  -- can_manage_profile: the department and the Team Lead's own-members scope; can_view_profile: the Sales / Support side of a Department Head
  if not (private.my_role() = 'SUPER_ADMIN'
          or (private.my_role() = 'DEPARTMENT_HEAD' and t.role <> 'DEPARTMENT_HEAD' and t.department_id = private.my_department_id() and private.can_manage_profile(t.id)
              and private.can_view_profile(t.id, t.role, t.department_id, t.team_id))
          or (private.my_role() = 'TEAM_HEAD' and t.role = 'TEAM_MEMBER' and t.team_id is not null and private.can_manage_profile(t.id)
              and t.team_id = (select p.team_id from public.profiles p where p.id = private.my_id()))) then
    raise exception 'FORBIDDEN: Only the Super Admin, the Department Head or the Team Lead of the team can change a Sales designation.' using errcode = '42501';
  end if;
  if p_designation is null then
    raise exception 'VALIDATION_ERROR: Choose a designation.' using errcode = 'P0001';
  end if;
  perform public.assert_sales_staff_allowed(t.department_id, t.team_id, t.role, p_designation, t.head_division, null);
  v_before := t.sales_designation;
  update public.profiles set sales_designation = p_designation where id = t.id returning * into t;
  perform private.write_audit('SALES_DESIGNATION_SET', 'profile', t.id, t.department_id, t.team_id,
    jsonb_build_object('from', v_before, 'to', t.sales_designation, 'role', t.role, 'salesSubRole', t.sales_sub_role));
  return jsonb_build_object('id', t.id, 'role', t.role, 'salesDesignation', t.sales_designation, 'salesSubRole', t.sales_sub_role, 'defaultDashboard', t.default_dashboard);
end $$;
revoke all on function public.set_sales_designation(uuid, text) from public, anon;
grant execute on function public.set_sales_designation(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Change the designation AND the management level together (promotion, demotion, correction), in one transaction.
--    Who: the people who may already place that role (private.actor_can_assign_role): the Super Admin any level except Managing Director / CEO, a
--    Department Head Team Leads and Team Members of their own department and side. Never one's own level.
--    Safe: a Team Lead who still has Team Members cannot be moved down until the members have another Team Lead (their reporting line and history stay
--    intact); nothing is deleted; the change is audited with before and after. The dashboard follows the new level (the profile trigger).
-- ---------------------------------------------------------------------------
create or replace function public.sales_profile_set(
  p_profile uuid, p_designation text, p_role public.app_role, p_team_id uuid default null, p_head_division text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  v_before jsonb;
  v_department uuid;
  v_team uuid := p_team_id;
  v_division text := p_head_division;
  v_members integer;
begin
  select * into t from public.profiles where id = p_profile for update;
  if t.id is null or not private.can_view_profile(t.id, t.role, t.department_id, t.team_id) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  if t.role = 'SUPER_ADMIN' or t.id = auth.uid() or coalesce(t.is_operations_head, false) then
    raise exception 'FORBIDDEN: You cannot change your own level, the Managing Director''s or a CEO''s.' using errcode = '42501';
  end if;
  if p_designation is null then
    raise exception 'VALIDATION_ERROR: Choose a designation.' using errcode = 'P0001';
  end if;
  if t.status <> 'ACTIVE' then
    raise exception 'CONFLICT: Only an active employee can be changed.' using errcode = 'P0001';
  end if;

  -- a level that does not change (same role, same team, same side) is only a change of designation
  if p_role = t.role and (p_role = 'DEPARTMENT_HEAD' or p_team_id is not distinct from t.team_id) and (p_role <> 'DEPARTMENT_HEAD' or p_head_division is null or p_head_division is not distinct from t.head_division) then
    return public.set_sales_designation(p_profile, p_designation);
  end if;

  if p_role = 'DEPARTMENT_HEAD' then
    v_department := t.department_id;
    v_team := null;
    v_division := coalesce(p_head_division, 'SALES');
  else
    if p_team_id is null then
      raise exception 'VALIDATION_ERROR: Choose the team.' using errcode = 'P0001';
    end if;
    select department_id into v_department from public.teams where id = p_team_id;
  end if;
  if v_department is null or not private.can_manage_profile(t.id)
     or not private.actor_can_assign_role(auth.uid(), p_role, v_department, v_team) then
    raise exception 'FORBIDDEN: You cannot give this level or team.' using errcode = '42501';
  end if;
  perform public.assert_sales_staff_allowed(v_department, v_team, p_role, p_designation, v_division, null);

  -- the people attached to the old level are never left without their line
  if t.role = 'TEAM_HEAD' and (p_role <> 'TEAM_HEAD' or v_team is distinct from t.team_id) then
    select count(*) into v_members from public.profiles m where m.role = 'TEAM_MEMBER' and m.status = 'ACTIVE' and m.manager_id = t.id;
    if v_members > 0 then
      raise exception 'CONFLICT: This Team Lead still has % Team Member(s). Give them another Team Lead first.', v_members using errcode = 'P0001';
    end if;
  end if;
  if p_role = 'DEPARTMENT_HEAD' and exists (select 1 from public.customers where owner_id = t.id) then
    raise exception 'CONFLICT: Reassign this person''s customers before making them a Department Head.' using errcode = 'P0001';
  end if;

  v_before := jsonb_build_object('role', t.role, 'teamId', t.team_id, 'designation', t.sales_designation, 'headDivision', t.head_division, 'managerId', t.manager_id);
  update public.profiles
     set role = p_role, department_id = v_department, team_id = v_team,
         head_division = case when p_role = 'DEPARTMENT_HEAD' then v_division else null end,
         -- a Team Lead / Department Head reports through the department; a Team Member keeps their Team Lead only while they stay in the same team
         manager_id = case when p_role = 'TEAM_MEMBER' and v_team is not distinct from t.team_id then t.manager_id else null end,
         sales_designation = p_designation
   where id = t.id returning * into t;
  if v_team is not null then
    update public.customers set team_id = v_team, department_id = v_department where owner_id = t.id and team_id <> v_team;
  end if;
  perform private.write_audit('SALES_PROFILE_SET', 'profile', t.id, t.department_id, t.team_id,
    jsonb_build_object('before', v_before, 'after', jsonb_build_object('role', t.role, 'teamId', t.team_id, 'designation', t.sales_designation, 'headDivision', t.head_division, 'managerId', t.manager_id),
                       'defaultDashboard', t.default_dashboard));
  perform private.notify(t.id, 'ROLE_CHANGED', 'Your role was updated', 'Your designation or management level in Sales was changed. Reload the CRM to see your dashboard.', 'profile', t.id);
  return jsonb_build_object('id', t.id, 'role', t.role, 'teamId', t.team_id, 'salesDesignation', t.sales_designation, 'salesSubRole', t.sales_sub_role, 'defaultDashboard', t.default_dashboard, 'managerId', t.manager_id);
end $$;
revoke all on function public.sales_profile_set(uuid, text, public.app_role, uuid, text) from public, anon;
grant execute on function public.sales_profile_set(uuid, text, public.app_role, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The reporting line (read only): Team Member -> Team Lead -> Department Head -> CEO (the Managing Director when no CEO owns the department)
-- ---------------------------------------------------------------------------
create or replace function private.reporting_manager_of(p_profile uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  p public.profiles;
  m public.profiles;
  v_division text;
  v_kind text;
begin
  select * into p from public.profiles where id = p_profile;
  if p.id is null then return null; end if;
  if p.role = 'TEAM_MEMBER' then
    v_kind := 'TEAM_LEAD';
    select * into m from public.profiles l where l.id = p.manager_id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE';
  elsif p.role = 'TEAM_HEAD' then
    v_kind := 'DEPARTMENT_HEAD';
    select division::text into v_division from public.teams where id = p.team_id;
    select * into m from public.profiles h
     where h.role = 'DEPARTMENT_HEAD' and h.status = 'ACTIVE' and h.department_id = p.department_id and not coalesce(h.is_operations_head, false)
       and (h.head_division is null or v_division is null or h.head_division = v_division or v_division = 'GENERAL')
     order by (h.head_division = v_division) desc nulls last, h.created_at limit 1;
  elsif p.role = 'DEPARTMENT_HEAD' and not coalesce(p.is_operations_head, false) then
    v_kind := 'CEO';
    select * into m from public.profiles o
     where o.id = (select w.operations_head_id from public.department_operations_owner w where w.department_id = private.base_department(p.department_id));
    if m.id is null then
      select * into m from public.profiles s where s.role = 'SUPER_ADMIN' and s.status = 'ACTIVE' order by s.created_at limit 1;
      v_kind := 'MANAGING_DIRECTOR';
    end if;
  else
    return null;
  end if;
  if m.id is null then
    return jsonb_build_object('kind', v_kind, 'manager', null);
  end if;
  return jsonb_build_object('kind', v_kind, 'manager', jsonb_build_object('id', m.id, 'name', m.full_name, 'role', m.role, 'salesDesignation', m.sales_designation));
end $$;
revoke all on function private.reporting_manager_of(uuid) from public, anon, authenticated;

create or replace function public.employee_reporting_line(p_profile uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
begin
  select * into t from public.profiles where id = p_profile;
  if t.id is null or not private.can_view_profile(t.id, t.role, t.department_id, t.team_id) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  return coalesce(private.reporting_manager_of(t.id), jsonb_build_object('kind', null, 'manager', null));
end $$;
revoke all on function public.employee_reporting_line(uuid) from public, anon;
grant execute on function public.employee_reporting_line(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Who can be chosen as the reporting manager of a NEW person placed in (role, department, team): the Team Leads of the team for a Team Member; the
--    Department Head of the side for a Team Lead; the CEO who owns the department (else the Managing Director) for a Department Head. For people who
--    may place that role only (the same rule as creating them).
-- ---------------------------------------------------------------------------
create or replace function public.reporting_manager_options(
  p_department uuid, p_team uuid, p_role public.app_role, p_head_division text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_department uuid := p_department;
  v_division text;
begin
  if p_team is not null then
    select department_id, division::text into v_department, v_division from public.teams where id = p_team;
  end if;
  if v_department is null or not private.actor_can_assign_role(auth.uid(), p_role, v_department, case when p_role = 'DEPARTMENT_HEAD' then null else p_team end) then
    raise exception 'FORBIDDEN: You cannot place this role here.' using errcode = '42501';
  end if;
  if p_role = 'TEAM_MEMBER' then
    return jsonb_build_object('kind', 'TEAM_LEAD', 'required', false, 'options', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.full_name, 'salesDesignation', l.sales_designation) order by l.full_name)
        from public.profiles l where l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and l.team_id = p_team), '[]'::jsonb));
  elsif p_role = 'TEAM_HEAD' then
    return jsonb_build_object('kind', 'DEPARTMENT_HEAD', 'required', false, 'options', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.full_name, 'salesDesignation', h.sales_designation) order by h.full_name)
        from public.profiles h where h.role = 'DEPARTMENT_HEAD' and h.status = 'ACTIVE' and h.department_id = v_department and not coalesce(h.is_operations_head, false)
         and (h.head_division is null or v_division is null or h.head_division = v_division or v_division = 'GENERAL')), '[]'::jsonb));
  else
    return jsonb_build_object('kind', 'CEO', 'required', false, 'options', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.full_name, 'salesDesignation', null))
        from public.profiles o where o.id = (select w.operations_head_id from public.department_operations_owner w where w.department_id = private.base_department(v_department))), '[]'::jsonb));
  end if;
end $$;
revoke all on function public.reporting_manager_options(uuid, uuid, public.app_role, text) from public, anon;
grant execute on function public.reporting_manager_options(uuid, uuid, public.app_role, text) to authenticated;

notify pgrst, 'reload schema';
