-- =============================================================================
-- Crocodial: people of a UNIFIED Sales-and-Support department (International, Reseller) can be mapped for Sales or for Support.
-- Those departments do Sales and Support together and the CRM refuses a Sales or Support team there ("Its teams are not split"), so their
-- staff sit in a General team. croc_profile_check asked for a team of the requested division, so nobody in International could ever be mapped to
-- an International Sales connection. For a department with unified_sales_support the division is not a property of the team: an active member of
-- the department is eligible for either division. Nothing else changes: other departments still need a team of that division (a Support employee
-- is still refused for Sales and the reverse), the Super Admin still cannot be mapped, the Super Admin still configures Support, and the
-- link, rollout and visibility rules are as they were (a unified department's heads have no division split in private.scopes_of).
-- Additive and safe to run twice; no row is changed. Rollback: re-run croc_profile_check from 20270115000100.
-- =============================================================================
create or replace function private.croc_profile_check(p_profile uuid, p_department uuid, p_division text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'profileId', p.id, 'name', p.full_name, 'status', p.status, 'role', p.role, 'salesSubRole', p.sales_sub_role,
    'departmentId', p.department_id, 'departmentName', d.name, 'teamId', p.team_id, 'teamName', t.name, 'teamDivision', t.division,
    'active', p.status = 'ACTIVE',
    'inDepartment', p.department_id = p_department,
    'inFunction', coalesce(t.division::text = p_division, false)
                  or (coalesce(d.unified_sales_support, false) and p.department_id = p_department)
                  or (p.role = 'DEPARTMENT_HEAD' and exists (select 1 from private.scopes_of(p.id) s
                                                             where s.department_id = p_department and (s.division is null or s.division = p_division))),
    'eligible', p.status = 'ACTIVE' and p.department_id = p_department and p.role <> 'SUPER_ADMIN'
                and (coalesce(t.division::text = p_division, false)
                     or coalesce(d.unified_sales_support, false)
                     or (p.role = 'DEPARTMENT_HEAD' and exists (select 1 from private.scopes_of(p.id) s
                                                                where s.department_id = p_department and (s.division is null or s.division = p_division)))))
    from public.profiles p
    left join public.departments d on d.id = p.department_id
    left join public.teams t on t.id = p.team_id
   where p.id = p_profile
$$;
revoke all on function private.croc_profile_check(uuid, uuid, text) from public, anon, authenticated;
