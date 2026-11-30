-- =============================================================================
-- Crocodial branches (DTalk Sales): a department link serves one Crocodial branch of the account, and a mapping records its branch
-- (plan docs/superpowers/plans/2026-11-30-crocodial-dtalk-sales.md, runbook docs/CROCODIAL_INTEGRATION.md "DTalk Sales").
--
-- One Crocodial account can hold several branches (M Pillar's, DTalk's). A link with a branch accepts only that branch's Crocodial users,
-- so a DTalk user can never be mapped into M Pillar Sales or the other way round; a branch serves one department per connection.
-- An empty branch (every existing link) means every branch: today's behaviour, M Pillar unchanged.
-- Additive and safe to run twice. Nothing here calls Crocodial or changes a profile, role, team, lead or customer.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.crocodial_department_links add column if not exists branch_external_id bigint;
create unique index if not exists crocodial_department_links_branch_key
  on public.crocodial_department_links (connection_id, branch_external_id) where branch_external_id is not null;
alter table public.crocodial_employee_mappings add column if not exists branch_external_id bigint;

-- ---------------------------------------------------------------------------
-- 2. Choose the branch a department link serves (the MD, or the connection's manager for a department they run)
-- ---------------------------------------------------------------------------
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
    if not private.croc_may_link(l.department_id) then
      raise exception 'FORBIDDEN: You can manage Crocodial only for departments you run.' using errcode = '42501';
    end if;
  end if;
  if p_branch is not null and not exists (select 1 from public.crocodial_ext_branches b where b.connection_id = l.connection_id and b.external_id = p_branch) then
    raise exception 'NOT_FOUND: That branch is not in this Crocodial account. Test the connection to refresh its branches.' using errcode = 'P0002';
  end if;
  select d.name into v_other from public.crocodial_department_links x join public.departments d on d.id = x.department_id
   where x.connection_id = l.connection_id and x.branch_external_id = p_branch and x.id <> l.id;
  if v_other is not null then
    raise exception 'CONFLICT: This branch already serves %. A branch serves one department.', v_other using errcode = 'P0001';
  end if;
  -- people already mapped from another branch stay mapped (history is never rewritten); the screen lists them so they can be reviewed
  v_before := l.branch_external_id;
  update public.crocodial_department_links set branch_external_id = p_branch, updated_at = now() where id = l.id returning * into l;
  perform private.write_audit('CROCODIAL_DEPARTMENT_LINK_BRANCH_SET', 'crocodial_department_link', l.id, l.department_id, null,
    jsonb_build_object('connectionId', l.connection_id, 'before', v_before, 'after', p_branch));
  return jsonb_build_object('id', l.id, 'connectionId', l.connection_id, 'departmentId', l.department_id, 'branchExternalId', l.branch_external_id,
    'mappedOutsideBranch', coalesce((select jsonb_agg(jsonb_build_object('mappingId', m.id, 'externalName', m.external_name))
                                       from public.crocodial_employee_mappings m join public.crocodial_ext_employees e
                                         on e.connection_id = m.connection_id and e.external_id = m.external_employee_id
                                      where m.connection_id = l.connection_id and m.department_id = l.department_id and m.status in ('PENDING', 'APPROVED')
                                        and p_branch is not null and not (p_branch = any (coalesce(e.branch_ids, '{}')))), '[]'::jsonb));
end $$;
revoke all on function public.croc_department_link_branch_set(uuid, bigint) from public, anon;
grant execute on function public.croc_department_link_branch_set(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. A mapping only from the link's branch, and recorded with its branch (the rest exactly as 20270307000100)
-- ---------------------------------------------------------------------------
create or replace function public.croc_mapping_create(p_connection uuid, p_external_employee bigint, p_profile uuid, p_department uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_check jsonb;
  e public.crocodial_ext_employees;
  m public.crocodial_employee_mappings;
  v_branch bigint;
begin
  perform private.croc_require_manager(p_connection);
  select * into e from public.crocodial_ext_employees where connection_id = p_connection and external_id = p_external_employee;
  if e.external_id is null then
    raise exception 'NOT_FOUND: That Crocodial user is not in this account''s employee list. Test the connection to refresh the list.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.crocodial_department_links l where l.connection_id = p_connection and l.department_id = p_department and l.division = 'SALES') then
    raise exception 'VALIDATION_ERROR: Link this connection to the department''s Sales first.' using errcode = '22023';
  end if;
  v_check := private.croc_profile_check(p_profile, p_department, 'SALES');
  if v_check is null then
    raise exception 'NOT_FOUND: CRM employee not found.' using errcode = 'P0002';
  end if;
  -- only an active employee of one of the connection's linked departments
  if not exists (select 1 from public.profiles p join public.crocodial_department_links l on l.connection_id = p_connection and l.department_id = p.department_id
                  where p.id = p_profile and p.status = 'ACTIVE') then
    raise exception 'VALIDATION_ERROR: Choose an employee of this connection''s departments.' using errcode = '22023';
  end if;
  if not (v_check ->> 'eligible')::boolean then
    raise exception 'VALIDATION_ERROR: % is not an active member of this department''s Sales.', v_check ->> 'name' using errcode = '22023';
  end if;
  -- the department's link serves one Crocodial branch: only that branch's users map into it (20270321000100)
  select l.branch_external_id into v_branch from public.crocodial_department_links l
   where l.connection_id = p_connection and l.department_id = p_department and l.division = 'SALES';
  if v_branch is not null and not (v_branch = any (coalesce(e.branch_ids, '{}'))) then
    raise exception 'VALIDATION_ERROR: % is not in the Crocodial branch this department is linked to (%). Choose a user of that branch.',
      coalesce(e.name, 'This Crocodial user'), coalesce((select b.name from public.crocodial_ext_branches b where b.connection_id = p_connection and b.external_id = v_branch), v_branch::text)
      using errcode = '22023';
  end if;
  insert into public.crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division,
                                                  role_snapshot, status, proposed_by, branch_external_id)
  values (p_connection, p_external_employee, e.name, p_profile, p_department, 'SALES',
          jsonb_build_object('role', v_check ->> 'role', 'salesSubRole', v_check ->> 'salesSubRole', 'teamId', v_check ->> 'teamId',
                             'teamName', v_check ->> 'teamName'), 'PENDING', auth.uid(),
          -- the branch: the link's, else the user's only branch (several branches and an unscoped link: none recorded)
          coalesce(v_branch, case when cardinality(e.branch_ids) = 1 then e.branch_ids[1] end))
  returning * into m;
  perform private.write_audit('CROCODIAL_MAPPING_PROPOSED', 'crocodial_mapping', m.id, p_department, (v_check ->> 'teamId')::uuid,
    jsonb_build_object('connectionId', p_connection, 'externalEmployeeId', p_external_employee, 'externalName', e.name, 'profileId', p_profile,
                       'branchExternalId', m.branch_external_id));
  return private.croc_mapping_json(m);
exception when unique_violation then
  raise exception 'CONFLICT: This Crocodial user or this CRM employee already has a mapping on this connection. Revoke it first.' using errcode = 'P0001';
end $$;

-- ---------------------------------------------------------------------------
-- 4. The mapping as the screens read it: its branch and the last complete read (the rest exactly as 20270115000100)
-- ---------------------------------------------------------------------------
create or replace function private.croc_mapping_json(m public.crocodial_employee_mappings)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'connectionId', m.connection_id, 'externalEmployeeId', m.external_employee_id, 'externalName', m.external_name,
    'profileId', m.profile_id, 'profileName', p.full_name, 'departmentId', m.department_id, 'departmentName', d.name, 'division', m.division,
    'roleSnapshot', m.role_snapshot, 'status', m.status, 'approvedByName', a.full_name, 'approvedAt', m.approved_at,
    'effectiveFrom', m.effective_from, 'endedAt', m.ended_at, 'endReason', m.end_reason, 'createdAt', m.created_at,
    'live', private.croc_mapping_live(m),
    -- 20270321000100: the Crocodial branch, and the last successful read of the connection (the oldest of its lists)
    'branchExternalId', m.branch_external_id,
    'branchName', (select b.name from public.crocodial_ext_branches b where b.connection_id = m.connection_id and b.external_id = m.branch_external_id),
    'lastSyncAt', (select min(s.last_ok_at) from public.crocodial_sync_state s where s.connection_id = m.connection_id))
    from public.profiles p
    left join public.departments d on d.id = m.department_id
    left join public.profiles a on a.id = m.approved_by
   where p.id = m.profile_id
$$;

-- ---------------------------------------------------------------------------
-- 5. The admin overview lists each link's branch (the rest exactly as 20270307000100)
-- ---------------------------------------------------------------------------
create or replace function public.croc_admin_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_md boolean := coalesce(private.is_super_admin(), false);
  v_conns uuid[];
begin
  if not v_md and not private.croc_is_ceo() then
    raise exception 'FORBIDDEN: You can manage Crocodial only for departments you run.' using errcode = '42501';
  end if;
  -- the MD: every connection; a CEO: the ones they manage
  select coalesce(array_agg(c.id), '{}') into v_conns from public.crocodial_connections c where v_md or private.croc_can_manage(c.id);
  return jsonb_build_object(
    'rollout', case when v_md then coalesce((select jsonb_agg(jsonb_build_object('departmentId', r.department_id, 'departmentName', d.name, 'departmentSlug', d.slug,
                  'division', r.division, 'allowed', r.allowed, 'note', r.note, 'updatedAt', r.updated_at) order by d.name)
                from public.crocodial_rollout r join public.departments d on d.id = r.department_id), '[]'::jsonb) else '[]'::jsonb end,
    -- the departments a connection may be linked to: for a CEO, the ones they run
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'slug', d.slug) order by d.name)
                from public.departments d where coalesce(d.facet_division, 'SALES') = 'SALES' and (v_md or private.croc_may_link(d.id))), '[]'::jsonb),
    'connections', coalesce((select jsonb_agg(private.croc_connection_json(c) || jsonb_build_object('managedBy', private.croc_managed_by(c.id)) order by c.created_at)
                from public.crocodial_connections c where c.id = any (v_conns)), '[]'::jsonb),
    'departmentLinks', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'connectionId', l.connection_id, 'departmentId', l.department_id,
                  'departmentName', d.name, 'division', l.division, 'enabled', l.enabled, 'stage', l.stage, 'updatedAt', l.updated_at,
                  'mdDisabledAt', l.md_disabled_at, 'branchExternalId', l.branch_external_id,
                  'branchName', (select b.name from public.crocodial_ext_branches b where b.connection_id = l.connection_id and b.external_id = l.branch_external_id)) order by d.name)
                from public.crocodial_department_links l join public.departments d on d.id = l.department_id where l.connection_id = any (v_conns)), '[]'::jsonb),
    'mappings', coalesce((select jsonb_agg(private.croc_mapping_json(m) order by m.created_at desc) from public.crocodial_employee_mappings m
                where m.connection_id = any (v_conns)), '[]'::jsonb),
    'externalEmployees', coalesce((select jsonb_agg(jsonb_build_object('connectionId', e.connection_id, 'externalId', e.external_id, 'name', e.name,
                  'isActive', e.is_active, 'branchIds', e.branch_ids, 'lastSeenAt', e.last_seen_at, 'missingSince', e.missing_since,
                  'mappingStatus', (select m.status from public.crocodial_employee_mappings m
                                     where m.connection_id = e.connection_id and m.external_employee_id = e.external_id and m.status in ('PENDING', 'APPROVED') limit 1))
                  order by e.name) from public.crocodial_ext_employees e where e.connection_id = any (v_conns)), '[]'::jsonb),
    'externalBranches', coalesce((select jsonb_agg(jsonb_build_object('connectionId', b.connection_id, 'externalId', b.external_id, 'name', b.name,
                  'status', b.status, 'missingSince', b.missing_since) order by b.name) from public.crocodial_ext_branches b where b.connection_id = any (v_conns)), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(x order by (x ->> 'at') desc) from (
                select jsonb_build_object('at', a.created_at, 'action', a.action, 'actorName', p.full_name, 'entityId', a.entity_id, 'metadata', a.metadata) as x
                  from public.audit_logs a left join public.profiles p on p.id = a.actor_id
                 where a.entity_type like 'crocodial%'
                   and (v_md
                        or (a.entity_type = 'crocodial_connection' and a.entity_id = any (v_conns))
                        or (a.entity_type = 'crocodial_department_link'
                            and a.entity_id in (select l.id from public.crocodial_department_links l where l.connection_id = any (v_conns)))
                        or (a.entity_type = 'crocodial_mapping'
                            and a.entity_id in (select m.id from public.crocodial_employee_mappings m where m.connection_id = any (v_conns)))
                        or (a.entity_type = 'crocodial_lead_link'
                            and a.entity_id in (select k.id from public.crocodial_crm_lead_links k where k.connection_id = any (v_conns))))
                 order by a.created_at desc limit 50) s), '[]'::jsonb)
  );
end $$;
