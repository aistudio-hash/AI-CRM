-- =============================================================================
-- Crocodial: a Sales or Support division per branch-to-department link
-- (plan docs/superpowers/plans/2026-12-04-crocodial-branch-division-rollout.md, runbook docs/CROCODIAL_INTEGRATION.md "Branch rollout and divisions").
--
-- Until now the integration served a department's SALES only (a check constraint and a literal in every function). A department's Support
-- people live in the same department row, in teams whose division is SUPPORT, so the same three tables can carry both divisions:
--   * the division checks accept 'SALES' and 'SUPPORT' (every existing row is 'SALES' and stays as it is);
--   * a Crocodial branch serves one department PER DIVISION (before: one department), so Wabastar Sales and Wabastar Support can both
--     be linked to the same branch without overwriting each other;
--   * rollout, link and mapping functions accept the division. Support is configured by the Super Admin only; a CEO / connection manager is
--     refused. Nothing is switched on by this migration, and a Support link is created off.
-- croc_mapping_check / create / candidates get a five-argument (three for candidates) form with a REQUIRED p_division. The existing four-argument
-- functions are kept (nothing is dropped, so the application that is live before this runs keeps working) and now call the new ones with 'SALES'.
-- Lead import stays Sales-only (croc_lead_import_set is not touched): no Crocodial lead is imported into a CRM pipeline for Support.
-- Additive and safe to run twice. Nothing here calls Crocodial or changes a profile, role, team, lead or customer.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The division is Sales or Support
-- ---------------------------------------------------------------------------
alter table public.crocodial_rollout drop constraint if exists crocodial_rollout_division_check;
alter table public.crocodial_rollout add constraint crocodial_rollout_division_check check (division in ('SALES', 'SUPPORT'));
alter table public.crocodial_department_links drop constraint if exists crocodial_department_links_division_check;
alter table public.crocodial_department_links add constraint crocodial_department_links_division_check check (division in ('SALES', 'SUPPORT'));
alter table public.crocodial_employee_mappings drop constraint if exists crocodial_employee_mappings_division_check;
alter table public.crocodial_employee_mappings add constraint crocodial_employee_mappings_division_check check (division in ('SALES', 'SUPPORT'));

-- a branch serves one department per division (was: one department)
drop index if exists public.crocodial_department_links_branch_key;
create unique index if not exists crocodial_department_links_branch_division_key
  on public.crocodial_department_links (connection_id, branch_external_id, division) where branch_external_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Rollout: the Super Admin allows a department + division (from 20270115000100; Support names the department itself, not its Support facet)
-- ---------------------------------------------------------------------------
create or replace function public.croc_rollout_set(p_department uuid, p_division text, p_allowed boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_before boolean;
begin
  perform private.croc_require_admin();
  if p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.departments where id = p_department) then
    raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0002';
  end if;
  -- a Support side such as Wabatalk is a department row of its own, but its people are the base department's: roll out the base department's Support
  if p_division = 'SUPPORT' and exists (select 1 from public.departments where id = p_department and facet_of is not null) then
    raise exception 'VALIDATION_ERROR: Choose the department itself (for example D Talk), not its Support side.' using errcode = '22023';
  end if;
  select allowed into v_before from public.crocodial_rollout where department_id = p_department and division = p_division;
  insert into public.crocodial_rollout (department_id, division, allowed, note, updated_by, updated_at)
  values (p_department, p_division, coalesce(p_allowed, false), nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), now())
  on conflict (department_id, division) do update set allowed = excluded.allowed, note = coalesce(excluded.note, public.crocodial_rollout.note),
    updated_by = excluded.updated_by, updated_at = now();
  -- withdrawing the rollout also switches that division's links off (nobody's data is shown or synced for it any more); the other division is untouched
  if not coalesce(p_allowed, false) then
    update public.crocodial_department_links set enabled = false, updated_at = now()
     where department_id = p_department and division = p_division and enabled;
  end if;
  perform private.write_audit('CROCODIAL_ROLLOUT_SET', 'crocodial_rollout', p_department, p_department, null,
    jsonb_build_object('division', p_division, 'before', v_before, 'after', coalesce(p_allowed, false)));
  return public.croc_admin_overview();
end $$;

-- ---------------------------------------------------------------------------
-- 3. Department link: Sales as before; Support by the Super Admin only (the rest exactly as 20270328000100)
-- ---------------------------------------------------------------------------
create or replace function public.croc_department_link_save(p_connection uuid, p_department uuid, p_division text, p_enabled boolean,
  p_stage text default 'PILOT')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.crocodial_department_links;
  v_old public.crocodial_department_links;
  v_before jsonb;
  v_md boolean := coalesce(private.is_super_admin(), false);
begin
  if p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  -- the connection row is locked before the check: two CEOs adding links at the same time are checked one after the other
  perform 1 from public.crocodial_connections where id = p_connection for update;
  if not v_md then
    -- the manager of the connection, for a department they run, Sales only: Support is the Super Admin's to configure
    perform private.croc_require_manager(p_connection);
    if p_division is distinct from 'SALES' then
      raise exception 'VALIDATION_ERROR: Crocodial is available for Sales only. Support is configured by the Super Admin.' using errcode = '22023';
    end if;
    if not private.croc_may_link(p_department) then
      raise exception 'FORBIDDEN: You can manage Crocodial only for departments you run.' using errcode = '42501';
    end if;
  end if;
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  if p_stage not in ('PILOT', 'PRODUCTION') then
    raise exception 'VALIDATION_ERROR: Unknown stage.' using errcode = '22023';
  end if;
  select * into v_old from public.crocodial_department_links x
   where x.connection_id = p_connection and x.department_id = p_department and x.division = p_division for update;
  if v_md then
    if not exists (select 1 from public.crocodial_rollout r where r.department_id = p_department and r.division = p_division and r.allowed) then
      raise exception 'FORBIDDEN: Crocodial is not rolled out to this department and function. Allow it in the rollout first.' using errcode = '42501';
    end if;
  else
    -- the rollout is allowed automatically (never one the MD withdrew)
    perform private.croc_rollout_auto(p_department, p_connection, v_old.id is null or coalesce(p_enabled, false));
    if coalesce(p_enabled, false) and v_old.md_disabled_at is not null then
      raise exception 'CONFLICT: Switched off by the Managing Director. Ask the Managing Director to switch it back on.' using errcode = 'P0001';
    end if;
    -- a department the MD stopped: no new link for it, and no link switched on for it (on any connection)
    if (v_old.id is null or coalesce(p_enabled, false)) and private.croc_md_blocked(p_department) then
      raise exception 'CONFLICT: Switched off by the Managing Director. Ask the Managing Director to switch it back on.' using errcode = 'P0001';
    end if;
  end if;
  -- on an account with several branches, a link with no branch would serve every branch's people
  if coalesce(p_enabled, false) and v_old.branch_external_id is null and private.croc_branch_count(p_connection) > 1 then
    raise exception 'VALIDATION_ERROR: This Crocodial account has % branches. Choose the Crocodial branch this department serves before switching it on.',
      private.croc_branch_count(p_connection) using errcode = '22023';
  end if;
  if v_old.id is not null then
    v_before := to_jsonb(v_old);
  end if;
  insert into public.crocodial_department_links (connection_id, department_id, division, enabled, stage, owner_id)
  values (p_connection, p_department, p_division, coalesce(p_enabled, false), p_stage, auth.uid())
  on conflict (connection_id, department_id, division) do update set enabled = excluded.enabled, stage = excluded.stage, updated_at = now(),
    -- the MD switching a link off is recorded; the MD switching it on clears it
    md_disabled_at = case when v_md and excluded.enabled then null
                          when v_md and not excluded.enabled then coalesce(public.crocodial_department_links.md_disabled_at, now())
                          else public.crocodial_department_links.md_disabled_at end
  returning * into l;
  perform private.write_audit('CROCODIAL_DEPARTMENT_LINK_SAVED', 'crocodial_department_link', l.id, p_department, null,
    jsonb_build_object('connectionId', p_connection, 'division', p_division, 'before', v_before, 'after', to_jsonb(l)));
  return jsonb_build_object('id', l.id, 'connectionId', l.connection_id, 'departmentId', l.department_id, 'division', l.division,
    'enabled', l.enabled, 'stage', l.stage, 'mdDisabledAt', l.md_disabled_at);
end $$;

-- The branch a link serves: a branch serves one department per division (the rest exactly as 20270328000100)
create or replace function public.croc_department_link_branch_set(p_link uuid, p_branch bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.crocodial_department_links;
  v_before bigint;
  v_other text;
begin
  select * into l from public.crocodial_department_links where id = p_link for update;
  if l.id is null then raise exception 'NOT_FOUND: Department link not found.' using errcode = 'P0002'; end if;
  if not coalesce(private.is_super_admin(), false) then
    perform private.croc_require_manager(l.connection_id);
    if l.division is distinct from 'SALES' then
      raise exception 'FORBIDDEN: Only the Super Admin configures Crocodial for Support.' using errcode = '42501';
    end if;
    if not private.croc_may_link(l.department_id) then
      raise exception 'FORBIDDEN: You can manage Crocodial only for departments you run.' using errcode = '42501';
    end if;
  end if;
  if p_branch is not null and not exists (select 1 from public.crocodial_ext_branches b where b.connection_id = l.connection_id and b.external_id = p_branch) then
    raise exception 'NOT_FOUND: That branch is not in this Crocodial account. Test the connection to refresh its branches.' using errcode = 'P0002';
  end if;
  if p_branch is null and l.enabled and private.croc_branch_count(l.connection_id) > 1 then
    raise exception 'VALIDATION_ERROR: This Crocodial account has % branches: a department that is switched on must serve one of them. Switch it off first, or choose a branch.',
      private.croc_branch_count(l.connection_id) using errcode = '22023';
  end if;
  select d.name into v_other from public.crocodial_department_links x join public.departments d on d.id = x.department_id
   where x.connection_id = l.connection_id and x.branch_external_id = p_branch and x.division = l.division and x.id <> l.id;
  if v_other is not null then
    raise exception 'CONFLICT: This branch already serves % %. A branch serves one department per division.', v_other, initcap(lower(l.division)) using errcode = 'P0001';
  end if;
  -- people already mapped from another branch stay mapped (history is never rewritten); the screen lists them so they can be reviewed
  v_before := l.branch_external_id;
  update public.crocodial_department_links set branch_external_id = p_branch, updated_at = now() where id = l.id returning * into l;
  perform private.write_audit('CROCODIAL_DEPARTMENT_LINK_BRANCH_SET', 'crocodial_department_link', l.id, l.department_id, null,
    jsonb_build_object('connectionId', l.connection_id, 'division', l.division, 'before', v_before, 'after', p_branch));
  return jsonb_build_object('id', l.id, 'connectionId', l.connection_id, 'departmentId', l.department_id, 'division', l.division, 'branchExternalId', l.branch_external_id,
    'mappedOutsideBranch', coalesce((select jsonb_agg(jsonb_build_object('mappingId', m.id, 'externalName', m.external_name))
                                       from public.crocodial_employee_mappings m join public.crocodial_ext_employees e
                                         on e.connection_id = m.connection_id and e.external_id = m.external_employee_id
                                      where m.connection_id = l.connection_id and m.department_id = l.department_id and m.division = l.division
                                        and m.status in ('PENDING', 'APPROVED')
                                        and p_branch is not null and not (p_branch = any (coalesce(e.branch_ids, '{}')))), '[]'::jsonb));
end $$;
revoke all on function public.croc_department_link_branch_set(uuid, bigint) from public, anon;
grant execute on function public.croc_department_link_branch_set(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Mapping: the check, the proposal and the candidate list take the division. The division has no default, so a call with the old
--    number of arguments still resolves to the old function (below, now a wrapper) and never to these.
-- ---------------------------------------------------------------------------
create or replace function public.croc_mapping_check(p_connection uuid, p_external_employee bigint, p_profile uuid, p_department uuid, p_division text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_manager(p_connection);
  if p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  -- a CEO is shown only employees of the connection's departments (the MD: anyone, as before)
  if not coalesce(private.is_super_admin(), false)
     and not exists (select 1 from public.profiles p join public.crocodial_department_links l on l.connection_id = p_connection and l.department_id = p.department_id
                      where p.id = p_profile) then
    raise exception 'VALIDATION_ERROR: Choose an employee of this connection''s departments.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'profile', private.croc_profile_check(p_profile, p_department, p_division),
    'division', p_division,
    'externalEmployee', (select jsonb_build_object('externalId', e.external_id, 'name', e.name, 'isActive', e.is_active)
                           from public.crocodial_ext_employees e where e.connection_id = p_connection and e.external_id = p_external_employee),
    'externalAlreadyMapped', exists (select 1 from public.crocodial_employee_mappings m where m.connection_id = p_connection
                                       and m.external_employee_id = p_external_employee and m.status in ('PENDING', 'APPROVED')),
    'profileAlreadyMapped', exists (select 1 from public.crocodial_employee_mappings m where m.connection_id = p_connection
                                      and m.profile_id = p_profile and m.status in ('PENDING', 'APPROVED')),
    'departmentLinked', exists (select 1 from public.crocodial_department_links l where l.connection_id = p_connection
                                  and l.department_id = p_department and l.division = p_division));
end $$;

create or replace function public.croc_mapping_create(p_connection uuid, p_external_employee bigint, p_profile uuid, p_department uuid, p_division text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_check jsonb;
  e public.crocodial_ext_employees;
  m public.crocodial_employee_mappings;
  v_branch bigint;
  v_label text;
begin
  perform private.croc_require_manager(p_connection);
  if p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  v_label := initcap(lower(p_division));
  if p_division <> 'SALES' and not coalesce(private.is_super_admin(), false) then
    raise exception 'FORBIDDEN: Only the Super Admin configures Crocodial for Support.' using errcode = '42501';
  end if;
  select * into e from public.crocodial_ext_employees where connection_id = p_connection and external_id = p_external_employee;
  if e.external_id is null then
    raise exception 'NOT_FOUND: That Crocodial user is not in this account''s employee list. Test the connection to refresh the list.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.crocodial_department_links l where l.connection_id = p_connection and l.department_id = p_department and l.division = p_division) then
    raise exception 'VALIDATION_ERROR: Link this connection to the department''s % first.', v_label using errcode = '22023';
  end if;
  v_check := private.croc_profile_check(p_profile, p_department, p_division);
  if v_check is null then
    raise exception 'NOT_FOUND: CRM employee not found.' using errcode = 'P0002';
  end if;
  -- only an active employee of one of the connection's linked departments
  if not exists (select 1 from public.profiles p join public.crocodial_department_links l on l.connection_id = p_connection and l.department_id = p.department_id
                  where p.id = p_profile and p.status = 'ACTIVE') then
    raise exception 'VALIDATION_ERROR: Choose an employee of this connection''s departments.' using errcode = '22023';
  end if;
  -- the department id and the division decide, never a name: a Support employee is refused for Sales and a Sales employee for Support
  if not (v_check ->> 'eligible')::boolean then
    raise exception 'VALIDATION_ERROR: % is not an active member of this department''s %.', v_check ->> 'name', v_label using errcode = '22023';
  end if;
  -- the division's link serves one Crocodial branch: only that branch's users map into it
  select l.branch_external_id into v_branch from public.crocodial_department_links l
   where l.connection_id = p_connection and l.department_id = p_department and l.division = p_division;
  if v_branch is null and private.croc_branch_count(p_connection) > 1 then
    raise exception 'VALIDATION_ERROR: This Crocodial account has % branches. Choose the Crocodial branch this department serves before mapping people.',
      private.croc_branch_count(p_connection) using errcode = '22023';
  end if;
  if v_branch is not null and not (v_branch = any (coalesce(e.branch_ids, '{}'))) then
    raise exception 'VALIDATION_ERROR: % is not in the Crocodial branch this department is linked to (%). Choose a user of that branch.',
      coalesce(e.name, 'This Crocodial user'), coalesce((select b.name from public.crocodial_ext_branches b where b.connection_id = p_connection and b.external_id = v_branch), v_branch::text)
      using errcode = '22023';
  end if;
  insert into public.crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division,
                                                  role_snapshot, status, proposed_by, branch_external_id)
  values (p_connection, p_external_employee, e.name, p_profile, p_department, p_division,
          jsonb_build_object('role', v_check ->> 'role', 'salesSubRole', v_check ->> 'salesSubRole', 'teamId', v_check ->> 'teamId',
                             'teamName', v_check ->> 'teamName'), 'PENDING', auth.uid(),
          -- the branch: the link's, else the user's only branch (a one-branch account with an unscoped link)
          coalesce(v_branch, case when cardinality(e.branch_ids) = 1 then e.branch_ids[1] end))
  returning * into m;
  perform private.write_audit('CROCODIAL_MAPPING_PROPOSED', 'crocodial_mapping', m.id, p_department, (v_check ->> 'teamId')::uuid,
    jsonb_build_object('connectionId', p_connection, 'externalEmployeeId', p_external_employee, 'externalName', e.name, 'profileId', p_profile,
                       'division', p_division, 'branchExternalId', m.branch_external_id));
  return private.croc_mapping_json(m);
exception when unique_violation then
  raise exception 'CONFLICT: This Crocodial user or this CRM employee already has a mapping on this connection. Revoke it first.' using errcode = 'P0001';
end $$;

-- Who can be chosen when mapping people of a linked department and division: its ACTIVE people that croc_mapping_create accepts
-- (croc_profile_check eligible: in that department, in that division's teams, not the Super Admin). The manager of the connection only.
create or replace function public.croc_mapping_candidates(p_connection uuid, p_department uuid, p_division text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_manager(p_connection);
  if p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.crocodial_department_links l where l.connection_id = p_connection and l.department_id = p_department and l.division = p_division) then
    raise exception 'VALIDATION_ERROR: Link this connection to the department''s % first.', initcap(lower(p_division)) using errcode = '22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'fullName', p.full_name, 'email', p.email, 'role', p.role,
                     'salesSubRole', p.sales_sub_role, 'teamName', t.name) order by p.full_name, p.id)
                     from public.profiles p left join public.teams t on t.id = p.team_id
                    where p.department_id = p_department and p.status = 'ACTIVE'
                      and coalesce((private.croc_profile_check(p.id, p_department, p_division) ->> 'eligible')::boolean, false)), '[]'::jsonb);
end $$;

-- The existing functions: Sales, through the new ones (one rule, one place)
create or replace function public.croc_mapping_check(p_connection uuid, p_external_employee bigint, p_profile uuid, p_department uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.croc_mapping_check(p_connection, p_external_employee, p_profile, p_department, 'SALES')
$$;
create or replace function public.croc_mapping_create(p_connection uuid, p_external_employee bigint, p_profile uuid, p_department uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select public.croc_mapping_create(p_connection, p_external_employee, p_profile, p_department, 'SALES')
$$;
create or replace function public.croc_mapping_candidates(p_connection uuid, p_department uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.croc_mapping_candidates(p_connection, p_department, 'SALES')
$$;

do $$
declare
  f text;
begin
  foreach f in array array['public.croc_rollout_set(uuid, text, boolean, text)', 'public.croc_department_link_save(uuid, uuid, text, boolean, text)',
    'public.croc_mapping_check(uuid, bigint, uuid, uuid, text)', 'public.croc_mapping_create(uuid, bigint, uuid, uuid, text)',
    'public.croc_mapping_candidates(uuid, uuid, text)', 'public.croc_mapping_check(uuid, bigint, uuid, uuid)',
    'public.croc_mapping_create(uuid, bigint, uuid, uuid)', 'public.croc_mapping_candidates(uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
