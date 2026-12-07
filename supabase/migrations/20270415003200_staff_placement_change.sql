-- =============================================================================
-- Change a person's role, team and Team Lead (Managing Director and CEO).
--
-- Until now the Managing Director could only PROMOTE (Make Team Lead / Make Department Head, through assign_user), only a Department Head
-- could put a Team Member under a Team Lead (assign_member_to_team_lead, Employee Directory), and nobody could demote a Team Lead or move a
-- person to another team from the members list. This adds one checked function for all of that:
--
--   public.staff_change_placement(profile, role, department, team, lead, successor, sales role, note)
--
-- Who may call it:
--   * the Managing Director (SUPER_ADMIN): anyone except the Managing Director account and a CEO (Make / Remove CEO stays separate);
--   * a CEO (a Department Head with is_operations_head): only people placed in a department the CEO oversees (private.scopes_of), and only
--     into such a department. A CEO may also make someone Department Head there. A CEO never changes their own account or another CEO.
--
-- What it does, in one transaction:
--   * role DEPARTMENT_HEAD / TEAM_HEAD / TEAM_MEMBER, the team (none for a Department Head), the Team Lead a Team Member reports to,
--     and the Sales role (only for a Team Member of a Sales team; cleared otherwise);
--   * a Team Lead who stops leading that team hands their Team Members to a successor Team Lead of the same team (required when the team has
--     another active Team Lead); with no other Team Lead the members wait for one ("Awaiting a Team Lead" in the Employee Directory);
--   * pending daily reports follow the member to their new Team Lead (private.move_pending_reports_to_lead, as assign_member_to_team_lead does);
--   * customers the person owns follow them to the new team (as assign_user does); a Department Head owns no customers (same rule as assign_user);
--   * team history (team_assignments), the audit log, and notifications to the person and to the new Team Lead(s).
--     The person's open dashboard reloads their profile when the ROLE_CHANGED / TEAM_ASSIGNED notification arrives.
--
-- Additive and safe to run twice. No table or column changes.
-- =============================================================================

-- Does this actor (Managing Director or CEO) cover a department (and team side)?
create or replace function private.placement_scope_covers(p_actor uuid, p_department uuid, p_division text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_department is null then false
    when exists (select 1 from public.profiles a where a.id = p_actor and a.status = 'ACTIVE' and a.role = 'SUPER_ADMIN') then true
    else exists (select 1 from public.profiles a where a.id = p_actor and a.status = 'ACTIVE' and a.role = 'DEPARTMENT_HEAD' and a.is_operations_head)
         and exists (select 1 from private.scopes_of(p_actor) s
                      where s.department_id = private.base_department(p_department)
                        and (s.division is null or p_division is null or p_division = 'GENERAL' or s.division = p_division))
  end
$$;
revoke all on function private.placement_scope_covers(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.staff_change_placement(
  p_profile uuid, p_role text, p_department uuid default null, p_team uuid default null, p_lead uuid default null,
  p_successor uuid default null, p_sales_sub_role text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  t public.profiles;
  v_old_team public.teams;
  nt public.teams;
  l public.profiles;
  s public.profiles;
  v_role public.app_role;
  v_dept uuid;
  v_team uuid;
  v_manager uuid;
  v_sales text := nullif(upper(btrim(coalesce(p_sales_sub_role, ''))), '');
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 500);
  v_old_lead uuid;
  v_new_lead uuid;
  v_leaves_team boolean;
  v_orphans integer := 0;
  v_moved_reports integer := 0;
  m record;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or not (me.role = 'SUPER_ADMIN' or (me.role = 'DEPARTMENT_HEAD' and me.is_operations_head)) then
    raise exception 'FORBIDDEN: Only the Managing Director or a CEO can change a person''s role or team.' using errcode = '42501';
  end if;

  select * into t from public.profiles where id = p_profile for update;
  select * into v_old_team from public.teams where id = t.team_id;
  -- a CEO acts in every department they oversee, not only the one open in their session
  if t.id is null or not (private.can_view_profile(t.id, t.role, t.department_id, t.team_id)
                          or private.placement_scope_covers(me.id, t.department_id, v_old_team.division::text)) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  if t.id = me.id then
    raise exception 'FORBIDDEN: You cannot change your own role or team.' using errcode = '42501';
  end if;
  if t.role = 'SUPER_ADMIN' then
    raise exception 'FORBIDDEN: The Managing Director account cannot be changed here.' using errcode = '42501';
  end if;
  if t.is_operations_head then
    raise exception 'CONFLICT: % is a CEO. The Managing Director removes the CEO role first.', t.full_name using errcode = 'P0001';
  end if;
  if t.status <> 'ACTIVE' then
    raise exception 'CONFLICT: Only an active person can be moved. Restore their access first.' using errcode = 'P0001';
  end if;
  if not private.placement_scope_covers(me.id, t.department_id, v_old_team.division::text) then
    raise exception 'FORBIDDEN: % works in a department you do not oversee.', t.full_name using errcode = '42501';
  end if;

  if p_role is null or upper(p_role) not in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose Department Head, Team Lead or Team Member.' using errcode = 'P0001';
  end if;
  v_role := upper(p_role)::public.app_role;

  -- the new placement
  if v_role = 'DEPARTMENT_HEAD' then
    if p_team is not null then
      raise exception 'VALIDATION_ERROR: A Department Head belongs to no team: leave the team empty.' using errcode = 'P0001';
    end if;
    v_dept := coalesce(p_department, t.department_id);
    if not exists (select 1 from public.departments d where d.id = v_dept) then
      raise exception 'VALIDATION_ERROR: Choose the department.' using errcode = 'P0001';
    end if;
    if not private.placement_scope_covers(me.id, v_dept, null) then
      raise exception 'FORBIDDEN: You can only place people in a department you oversee.' using errcode = '42501';
    end if;
    if exists (select 1 from public.customers c where c.owner_id = t.id) then
      raise exception 'CONFLICT: Reassign %''s customers before making them a Department Head.', t.full_name using errcode = 'P0001';
    end if;
    v_team := null;
  else
    if p_team is null then
      raise exception 'VALIDATION_ERROR: Choose the team.' using errcode = 'P0001';
    end if;
    select * into nt from public.teams where id = p_team;
    if nt.id is null or nt.is_pool then
      raise exception 'VALIDATION_ERROR: Choose a team of the department.' using errcode = 'P0001';
    end if;
    if p_department is not null and private.base_department(p_department) is distinct from private.base_department(nt.department_id) then
      raise exception 'VALIDATION_ERROR: That team is in another department.' using errcode = 'P0001';
    end if;
    if not private.placement_scope_covers(me.id, nt.department_id, nt.division::text) then
      raise exception 'FORBIDDEN: You can only place people in a department you oversee.' using errcode = '42501';
    end if;
    v_dept := nt.department_id;
    v_team := nt.id;
  end if;

  -- the Team Lead a Team Member reports to
  if p_lead is not null then
    if v_role <> 'TEAM_MEMBER' then
      raise exception 'VALIDATION_ERROR: Only a Team Member reports to a Team Lead.' using errcode = 'P0001';
    end if;
    select * into l from public.profiles where id = p_lead;
    if l.id is null or l.id = t.id or l.role <> 'TEAM_HEAD' or l.status <> 'ACTIVE' or l.team_id is distinct from v_team then
      raise exception 'VALIDATION_ERROR: Choose an active Team Lead of the chosen team.' using errcode = 'P0001';
    end if;
  end if;

  -- the Sales role: only for a Team Member of a Sales team
  if v_sales is not null then
    if v_sales not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'INFLUENCER', 'VISIT_SALES', 'BUSINESS_PARTNER') then
      raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate, Influencer, Visit Sales or Business Partner.' using errcode = 'P0001';
    end if;
    if v_role <> 'TEAM_MEMBER' or nt.division is distinct from 'SALES' then
      raise exception 'VALIDATION_ERROR: A Sales role can only be given to a Team Member of a Sales team.' using errcode = 'P0001';
    end if;
  end if;

  -- a Team Lead who stops leading their team: who their Team Members report to now
  v_leaves_team := t.role = 'TEAM_HEAD' and (v_role <> 'TEAM_HEAD' or v_team is distinct from t.team_id);
  if v_leaves_team then
    select count(*) into v_orphans from public.profiles x where x.role = 'TEAM_MEMBER' and x.manager_id = t.id;
    if p_successor is not null then
      select * into s from public.profiles where id = p_successor;
      if s.id is null or s.id = t.id or s.role <> 'TEAM_HEAD' or s.status <> 'ACTIVE' or s.team_id is distinct from t.team_id then
        raise exception 'VALIDATION_ERROR: Choose another active Team Lead of % for the Team Members.', coalesce(v_old_team.name, 'the team') using errcode = 'P0001';
      end if;
    elsif v_orphans > 0 and exists (select 1 from public.profiles x where x.role = 'TEAM_HEAD' and x.status = 'ACTIVE'
                                       and x.team_id = t.team_id and x.id <> t.id) then
      raise exception 'VALIDATION_ERROR: Choose the Team Lead that %''s % Team Member(s) report to now.', t.full_name, v_orphans using errcode = 'P0001';
    end if;
  elsif p_successor is not null then
    raise exception 'VALIDATION_ERROR: A successor Team Lead is only needed when a Team Lead leaves their team.' using errcode = 'P0001';
  end if;

  v_old_lead := private.direct_lead_of(t.id);
  -- the manager to store: the chosen Team Lead; with none chosen, keep the current one inside the same team (the guard trigger
  -- gives a member who changes team the team's only Team Lead, or none when the team has several)
  v_manager := case when v_role <> 'TEAM_MEMBER' then null
                    when p_lead is not null then p_lead
                    when t.role = 'TEAM_MEMBER' and t.team_id is not distinct from v_team then t.manager_id
                    else null end;

  if v_role = t.role and v_dept is not distinct from t.department_id and v_team is not distinct from t.team_id
     and v_manager is not distinct from t.manager_id
     and (case when v_role = 'TEAM_MEMBER' and nt.division = 'SALES' then v_sales else null end) is not distinct from t.sales_sub_role then
    raise exception 'CONFLICT: Nothing to change: % already has this role, team and Team Lead.', t.full_name using errcode = 'P0001';
  end if;

  -- 1. the leaving Team Lead's members move to the successor (or wait for a Team Lead)
  if v_leaves_team and v_orphans > 0 then
    for m in select x.id, x.status from public.profiles x where x.role = 'TEAM_MEMBER' and x.manager_id = t.id for update loop
      update public.profiles set manager_id = s.id where id = m.id;   -- s.id is null without a successor
      if s.id is not null then
        v_moved_reports := v_moved_reports + private.move_pending_reports_to_lead(m.id, s.id,
          format('%s no longer leads this team; the report moved to %s.', t.full_name, s.full_name));
        insert into public.team_assignments (profile_id, from_team_id, to_team_id, lead_id, department_id, kind, note, assigned_by)
        values (m.id, t.team_id, t.team_id, s.id, private.base_department(t.department_id), 'REASSIGNMENT', v_note, me.id);
      end if;
    end loop;
    if s.id is not null then
      perform private.notify(s.id, 'TEAM_MEMBER_ASSIGNED', format('%s Team Member(s) now report to you', v_orphans),
        format('%s no longer leads the team; their Team Members were moved to you.', t.full_name), 'team', t.team_id);
    end if;
  end if;

  -- 2. the person
  update public.profiles
     set role = v_role, department_id = v_dept, team_id = v_team, manager_id = v_manager,
         sales_sub_role = case when v_role = 'TEAM_MEMBER' and nt.division = 'SALES' then v_sales else null end,
         head_division = case when v_role = 'DEPARTMENT_HEAD' then head_division else null end
   where id = t.id;

  -- customers they own follow them to the new team (as assign_user does)
  if v_team is not null then
    update public.customers set team_id = v_team, department_id = v_dept where owner_id = t.id and team_id is distinct from v_team;
  end if;

  -- 3. a Team Member: pending reports follow them, team history, the new Team Lead is told
  if v_role = 'TEAM_MEMBER' then
    v_new_lead := private.direct_lead_of(t.id);
    if v_new_lead is not null and v_new_lead is distinct from v_old_lead then
      v_moved_reports := v_moved_reports + private.move_pending_reports_to_lead(t.id, v_new_lead,
        'The Team Member''s Team Lead changed; the report moved with them.');
      perform private.notify(v_new_lead, 'TEAM_MEMBER_ASSIGNED', format('%s joined your team', t.full_name),
        'The Managing Director or CEO put this Team Member under you.', 'profile', t.id);
    end if;
    if v_team is distinct from t.team_id or v_new_lead is distinct from v_old_lead then
      insert into public.team_assignments (profile_id, from_team_id, to_team_id, lead_id, department_id, kind, note, assigned_by)
      values (t.id, t.team_id, v_team, v_new_lead, private.base_department(v_dept),
              case when t.role = 'TEAM_MEMBER' then 'REASSIGNMENT' else 'PLACEMENT' end, v_note, me.id);
    end if;
  end if;

  perform private.write_audit('STAFF_PLACEMENT_CHANGED', 'profile', t.id, v_dept, v_team, jsonb_build_object(
    'from', jsonb_build_object('role', t.role, 'department', t.department_id, 'team', t.team_id, 'lead', v_old_lead, 'salesSubRole', t.sales_sub_role),
    'to', jsonb_build_object('role', v_role, 'department', v_dept, 'team', v_team, 'lead', v_new_lead,
                             'salesSubRole', case when v_role = 'TEAM_MEMBER' and nt.division = 'SALES' then v_sales else null end),
    'successor', s.id, 'membersMoved', case when v_leaves_team then v_orphans else 0 end, 'pendingReportsMoved', v_moved_reports, 'note', v_note));

  -- a change of role is already announced by the profiles trigger (ROLE_CHANGED); a change of team, Team Lead or Sales role is announced here,
  -- so the person's open dashboard reloads in both cases
  if v_role = t.role then
    perform private.notify(t.id, 'ROLE_CHANGED', 'Your team or role details changed',
      format('You are now in %s%s.', coalesce((select x.name from public.teams x where x.id = v_team), 'your department'),
             coalesce(' under ' || (select x.full_name from public.profiles x where x.id = v_new_lead), '')), 'profile', t.id);
  end if;

  select * into t from public.profiles where id = t.id;
  return jsonb_build_object('id', t.id, 'role', t.role, 'departmentId', t.department_id, 'teamId', t.team_id,
    'managerId', private.direct_lead_of(t.id), 'salesSubRole', t.sales_sub_role, 'defaultDashboard', t.default_dashboard,
    'membersMoved', case when v_leaves_team then v_orphans else 0 end, 'pendingReportsMoved', v_moved_reports);
end $$;
revoke all on function public.staff_change_placement(uuid, text, uuid, uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.staff_change_placement(uuid, text, uuid, uuid, uuid, uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
