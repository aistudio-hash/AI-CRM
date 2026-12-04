-- =============================================================================
-- Crocodial: one Crocodial user is mapped through one connection only (docs/CROCODIAL_INTEGRATION.md, "Several Admin accounts").
-- Several Admin accounts serve overlapping CRM departments (Dtalk under two Admins; Whatsbox and Wabastore for Sales and for Support). Each
-- connection stores what its token reads under its own connection id, and a lead or call counts for a CRM person only through an approved
-- mapping on that connection. If two connections read the SAME Crocodial user (two tokens of one account, which the Account overview reports as
-- an overlap) and both mapped it, its leads and calls would be counted twice. Crocodial ids are not reused between accounts (checked on the live
-- data: no user, branch or lead id is shared by two accounts), so the same user id in two connections' directories is the same user.
-- This migration refuses the second mapping with a clear message. It changes no existing row and no sync; mappings made before it stay as they are.
-- Additive and safe to run twice. Rollback: re-run croc_mapping_check / croc_mapping_create from 20270330000100; drop the helper below.
-- =============================================================================

-- another connection that already has a live (proposed or approved) mapping for this Crocodial user id AND reads that same user id
create or replace function private.croc_user_mapped_elsewhere(p_connection uuid, p_external_employee bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crocodial_employee_mappings m
                   join public.crocodial_ext_employees e on e.connection_id = m.connection_id and e.external_id = m.external_employee_id
                  where m.connection_id <> p_connection and m.external_employee_id = p_external_employee
                    and m.status in ('PENDING', 'APPROVED') and e.missing_since is null)
     and exists (select 1 from public.crocodial_ext_employees e2 where e2.connection_id = p_connection and e2.external_id = p_external_employee)
$$;
revoke all on function private.croc_user_mapped_elsewhere(uuid, bigint) from public, anon, authenticated;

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
    -- the same Crocodial user id mapped through ANOTHER connection that also reads it: two tokens of one account (ids are not reused between accounts)
    'externalMappedElsewhere', private.croc_user_mapped_elsewhere(p_connection, p_external_employee),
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
  -- one Crocodial user counts once: two connections reading the same user (two tokens of one account) are never both mapped to it.
  -- The lock serialises two proposals for the same user made at the same moment through different connections.
  perform pg_advisory_xact_lock(hashtextextended('croc-user-' || p_external_employee::text, 0));
  if private.croc_user_mapped_elsewhere(p_connection, p_external_employee) then
    raise exception 'CONFLICT: This Crocodial user is already mapped through another connection that reads the same account. Mapping it again would count its leads and calls twice. Revoke that mapping first, or use one connection for this account.' using errcode = 'P0001';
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

revoke all on function public.croc_mapping_check(uuid, bigint, uuid, uuid, text) from public, anon;
grant execute on function public.croc_mapping_check(uuid, bigint, uuid, uuid, text) to authenticated;
revoke all on function public.croc_mapping_create(uuid, bigint, uuid, uuid, text) from public, anon;
grant execute on function public.croc_mapping_create(uuid, bigint, uuid, uuid, text) to authenticated;
