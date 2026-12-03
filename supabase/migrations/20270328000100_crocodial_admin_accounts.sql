-- =============================================================================
-- Crocodial Admin accounts (plan docs/superpowers/plans/2026-12-03-crocodial-admin-accounts.md, runbook docs/CROCODIAL_INTEGRATION.md
-- "Admin accounts"). One connection = one Crocodial Admin account = one API token; its branches, users, leads and calls are read as a whole
-- and each branch is mapped to a CRM department separately. The connection architecture already works that way; this migration adds:
--   1. The token setting names: the server settings were renamed (MPILLAR -> RESHMA, DTALK -> DIVYA, WABASTAR -> AARTI). The connections that
--      still name an old setting are pointed at the new one, keeping their ids, mappings, links, status mappings, leads, calls and history.
--   2. A guard on identity: a token that reads a DIFFERENT account than the one the connection was set up for (no user and no branch in
--      common with what is stored) is refused instead of silently attaching the old records to it.
--   3. A guard on isolation: on an account with several branches, a department link must choose its branch before it can be switched on
--      or have anyone mapped to it (a link with no branch means "every branch", which is only safe on a one-branch account).
--   4. public.croc_account_overview(): the Super Admin's view of an account: its branches, users, mapping and sync state, counts and overlaps.
-- Additive and safe to run twice. Nothing is deleted; no profile, role, team, lead or customer is changed.
-- Rollback: re-run croc_store_directory (20270115000100), croc_department_link_save (20270307000100), croc_department_link_branch_set and
-- croc_mapping_create (20270321000100); drop function public.croc_account_overview(uuid), private.croc_account_json(uuid),
-- private.croc_branch_count(uuid); and set credential_ref back to the old names if the old server settings are restored.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The renamed server settings (only a connection that names the OLD setting, and only when the new name is free)
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  c public.crocodial_connections;
begin
  for r in select * from (values ('CROCODIAL_TOKEN_MPILLAR', 'CROCODIAL_TOKEN_RESHMA'),
                                 ('CROCODIAL_TOKEN_DTALK', 'CROCODIAL_TOKEN_DIVYA'),
                                 ('CROCODIAL_TOKEN_WABASTAR', 'CROCODIAL_TOKEN_AARTI')) v(old_ref, new_ref) loop
    -- a connection already on the new name (or the name taken by another connection) is left as it is
    if exists (select 1 from public.crocodial_connections x where x.credential_ref = r.new_ref) then continue; end if;
    update public.crocodial_connections set credential_ref = r.new_ref, health = 'UNKNOWN', updated_at = now()
     where credential_ref = r.old_ref returning * into c;
    if c.id is not null then
      perform private.write_audit('CROCODIAL_CONNECTION_CREDENTIAL_RENAMED', 'crocodial_connection', c.id, null, null,
        jsonb_build_object('before', r.old_ref, 'after', r.new_ref, 'note', 'server setting renamed; connection, mappings and data kept'));
      c := null;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- how many branches the account reports now (a branch Crocodial stopped returning is not counted)
create or replace function private.croc_branch_count(p_connection uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.crocodial_ext_branches b where b.connection_id = p_connection and b.missing_since is null
$$;
revoke all on function private.croc_branch_count(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Identity: the directory read from the token must be the account the connection was set up for (the rest as 20270115000100)
--    The first read of a connection (nothing stored) is always accepted. Afterwards at least one user or one branch id must be the same:
--    Crocodial ids are not reused between accounts, so none in common means another account. It is refused with a message, nothing is stored.
-- ---------------------------------------------------------------------------
create or replace function public.croc_store_directory(p_connection uuid, p_employees jsonb, p_branches jsonb, p_timezone text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
  v_e integer;
  v_b integer;
  v_known boolean;
  v_same boolean;
begin
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  select exists (select 1 from public.crocodial_ext_employees where connection_id = p_connection and missing_since is null)
      or exists (select 1 from public.crocodial_ext_branches where connection_id = p_connection and missing_since is null) into v_known;
  if v_known then
    select exists (select 1 from public.crocodial_ext_employees e, jsonb_array_elements(coalesce(p_employees, '[]'::jsonb)) x
                    where e.connection_id = p_connection and e.missing_since is null and (x ->> 'id') ~ '^[0-9]{1,18}$' and e.external_id = (x ->> 'id')::bigint)
        or exists (select 1 from public.crocodial_ext_branches b, jsonb_array_elements(coalesce(p_branches, '[]'::jsonb)) x
                    where b.connection_id = p_connection and b.missing_since is null and (x ->> 'id') ~ '^[0-9]{1,18}$' and b.external_id = (x ->> 'id')::bigint)
      into v_same;
    if not v_same then
      raise exception 'CONFLICT: This token reads a different Crocodial account than the one this connection was set up for (no user or branch in common). Nothing was changed. Add it as a new connection instead.' using errcode = 'P0001';
    end if;
  end if;
  insert into public.crocodial_ext_employees (connection_id, external_id, name, is_active, branch_ids, external_updated_at, last_seen_at, missing_since)
  select p_connection, (x ->> 'id')::bigint, left(btrim(coalesce(x ->> 'name', '')), 200), (x ->> 'isActive')::boolean,
         coalesce((select array_agg(b::bigint) from jsonb_array_elements_text(coalesce(x -> 'branchIds', '[]'::jsonb)) b), '{}'),
         nullif(x ->> 'updatedAt', '')::timestamptz, v_now, null
    from jsonb_array_elements(coalesce(p_employees, '[]'::jsonb)) x
   where (x ->> 'id') ~ '^[0-9]{1,18}$'
  on conflict (connection_id, external_id) do update set name = excluded.name, is_active = excluded.is_active, branch_ids = excluded.branch_ids,
    external_updated_at = excluded.external_updated_at, last_seen_at = v_now, missing_since = null;
  get diagnostics v_e = row_count;
  insert into public.crocodial_ext_branches (connection_id, external_id, name, status, last_seen_at, missing_since)
  select p_connection, (x ->> 'id')::bigint, left(btrim(coalesce(x ->> 'name', '')), 200), left(x ->> 'status', 40), v_now, null
    from jsonb_array_elements(coalesce(p_branches, '[]'::jsonb)) x
   where (x ->> 'id') ~ '^[0-9]{1,18}$'
  on conflict (connection_id, external_id) do update set name = excluded.name, status = excluded.status, last_seen_at = v_now, missing_since = null;
  get diagnostics v_b = row_count;
  -- a complete list was read: who is no longer in it is marked missing (never deleted; mappings stay as they are)
  update public.crocodial_ext_employees set missing_since = coalesce(missing_since, v_now)
   where connection_id = p_connection and last_seen_at < v_now;
  update public.crocodial_ext_branches set missing_since = coalesce(missing_since, v_now)
   where connection_id = p_connection and last_seen_at < v_now;
  update public.crocodial_connections set timezone = coalesce(nullif(left(p_timezone, 64), ''), timezone) where id = p_connection;
  return jsonb_build_object('employees', v_e, 'branches', v_b);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Isolation on an account with several branches
-- ---------------------------------------------------------------------------
-- A link is switched on only with its branch chosen when the account has several (the rest exactly as 20270307000100)
create or replace function public.croc_department_link_save(p_connection uuid, p_department uuid, p_division text, p_enabled boolean,
  p_stage text default 'PILOT')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.crocodial_department_links;
  v_old public.crocodial_department_links;
  v_before jsonb;
  v_md boolean := coalesce(private.is_super_admin(), false);
begin
  -- the connection row is locked before the check: two CEOs adding links at the same time are checked one after the other
  perform 1 from public.crocodial_connections where id = p_connection for update;
  if not v_md then
    -- the manager of the connection, for a department they run, Sales only
    perform private.croc_require_manager(p_connection);
    if p_division is distinct from 'SALES' then
      raise exception 'VALIDATION_ERROR: Crocodial is available for Sales only.' using errcode = '22023';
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
  -- 20270328000100 (after the Sales-only, rollout and MD checks): on an account with several branches, a link with no branch would serve every branch's people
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

-- The branch a link serves can be cleared ("every branch") only on a one-branch account while it is on (the rest exactly as 20270321000100)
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
  if p_branch is null and l.enabled and private.croc_branch_count(l.connection_id) > 1 then
    raise exception 'VALIDATION_ERROR: This Crocodial account has % branches: a department that is switched on must serve one of them. Switch it off first, or choose a branch.',
      private.croc_branch_count(l.connection_id) using errcode = '22023';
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

-- A mapping needs the department's link to serve a branch when the account has several (the rest exactly as 20270321000100)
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
  -- 20270328000100: on an account with several branches, the branch is chosen first, so no other branch's people can be mapped into the department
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
  values (p_connection, p_external_employee, e.name, p_profile, p_department, 'SALES',
          jsonb_build_object('role', v_check ->> 'role', 'salesSubRole', v_check ->> 'salesSubRole', 'teamId', v_check ->> 'teamId',
                             'teamName', v_check ->> 'teamName'), 'PENDING', auth.uid(),
          -- the branch: the link's, else the user's only branch (a one-branch account with an unscoped link)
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
-- 5. The Admin account as the Super Admin sees it: one object per connection (p_connection null: every connection the caller manages)
--    Counts only, from what the sync stored. Branch counts count a user in each of their branches. Calls and leads of a Crocodial user who
--    is not in the account's user list (for example the account owner's own login) are counted apart, "unattributed".
--    Crocodial's Outbound API fields this integration reads carry no manager, branch head or role, so none is shown (managersAvailable false).
-- ---------------------------------------------------------------------------
create or replace function private.croc_account_json(p_connection uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.crocodial_connections;
  v_last timestamptz;
  v_out jsonb;
begin
  select * into c from public.crocodial_connections where id = p_connection;
  if c.id is null then return null; end if;
  select min(s.last_ok_at) into v_last from public.crocodial_sync_state s where s.connection_id = p_connection;
  with emp as (
    select e.external_id, e.name, e.is_active, e.branch_ids, e.missing_since from public.crocodial_ext_employees e where e.connection_id = p_connection),
  calls as (
    select x.called_by_ext, count(*) n, max(x.call_at) last_at from public.crocodial_ext_calls x
     where x.connection_id = p_connection and x.missing_since is null group by x.called_by_ext),
  leads as (
    select x.assigned_to_ext, count(*) n from public.crocodial_ext_leads x
     where x.connection_id = p_connection and x.missing_since is null group by x.assigned_to_ext),
  maps as (
    select distinct on (m.external_employee_id) m.external_employee_id, m.status, p.full_name, d.name dept
      from public.crocodial_employee_mappings m join public.profiles p on p.id = m.profile_id join public.departments d on d.id = m.department_id
     where m.connection_id = p_connection and m.status in ('PENDING', 'APPROVED')
     order by m.external_employee_id, m.created_at desc),
  br as (
    select b.external_id, b.name, b.status, b.missing_since from public.crocodial_ext_branches b where b.connection_id = p_connection),
  links as (
    select l.branch_external_id, l.enabled, l.lead_import, d.id dept_id, d.name dept_name, l.division
      from public.crocodial_department_links l join public.departments d on d.id = l.department_id where l.connection_id = p_connection),
  branch_rows as (
    select b.external_id, b.name, b.status, b.missing_since,
           (select count(*) from emp e where e.missing_since is null and b.external_id = any (e.branch_ids)) as emps,
           (select coalesce(sum(cl.n), 0) from emp e join calls cl on cl.called_by_ext = e.external_id where b.external_id = any (e.branch_ids)) as calls_n,
           (select coalesce(sum(ld.n), 0) from emp e join leads ld on ld.assigned_to_ext = e.external_id where b.external_id = any (e.branch_ids)) as leads_n,
           -- the link that serves this branch: its own, else a link with no branch (every branch)
           (select to_jsonb(k) from (select l.dept_id as "departmentId", l.dept_name as "departmentName", l.division, l.enabled, l.lead_import as "leadImport",
                                            (l.branch_external_id is null) as "viaEveryBranch"
                                       from links l where l.branch_external_id = b.external_id or l.branch_external_id is null
                                      order by (l.branch_external_id is null) limit 1) k) as link
      from br b)
  select jsonb_build_object(
    'connectionId', c.id, 'name', c.name, 'accountLabel', c.external_account_label, 'health', c.health, 'enabled', c.enabled,
    'lastError', c.last_error, 'lastSuccessAt', c.last_success_at, 'lastSyncAt', v_last, 'timezone', c.timezone,
    'managersAvailable', false,
    'counts', jsonb_build_object(
      'branches', (select count(*) from br where missing_since is null),
      'mappedBranches', (select count(*) from branch_rows r where r.missing_since is null and r.link is not null),
      'unmappedBranches', (select count(*) from branch_rows r where r.missing_since is null and r.link is null),
      'employees', (select count(*) from emp where missing_since is null),
      'mappedEmployees', (select count(*) from emp e join maps m on m.external_employee_id = e.external_id where e.missing_since is null),
      'unmappedEmployees', (select count(*) from emp e where e.missing_since is null and not exists (select 1 from maps m where m.external_employee_id = e.external_id)),
      'leads', (select coalesce(sum(n), 0) from leads),
      'calls', (select coalesce(sum(n), 0) from calls),
      'unattributedLeads', (select coalesce(sum(ld.n), 0) from leads ld where not exists (select 1 from emp e where e.external_id = ld.assigned_to_ext)),
      'unattributedCalls', (select coalesce(sum(cl.n), 0) from calls cl where not exists (select 1 from emp e where e.external_id = cl.called_by_ext))),
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', r.external_id, 'name', r.name, 'status', r.status, 'missing', r.missing_since is not null,
                  'employees', r.emps, 'leads', r.leads_n, 'calls', r.calls_n, 'link', r.link) order by r.name) from branch_rows r), '[]'::jsonb),
    'employees', coalesce((select jsonb_agg(jsonb_build_object('id', e.external_id, 'name', e.name, 'isActive', e.is_active, 'missing', e.missing_since is not null,
                  'branchIds', e.branch_ids,
                  'branchNames', coalesce((select jsonb_agg(b.name order by b.name) from br b where b.external_id = any (e.branch_ids)), '[]'::jsonb),
                  'calls', coalesce(cl.n, 0), 'leads', coalesce(ld.n, 0), 'lastCallAt', cl.last_at,
                  'mappingStatus', m.status, 'mappedTo', m.full_name, 'mappedDepartment', m.dept) order by e.name)
                  from emp e left join calls cl on cl.called_by_ext = e.external_id left join leads ld on ld.assigned_to_ext = e.external_id
                  left join maps m on m.external_employee_id = e.external_id), '[]'::jsonb),
    'syncErrors', coalesce((select jsonb_agg(jsonb_build_object('resource', s.resource, 'error', left(s.last_error, 200), 'at', s.last_run_at))
                              from public.crocodial_sync_state s where s.connection_id = p_connection and s.last_error is not null), '[]'::jsonb),
    -- another connection that reads the same users or branches: two tokens of one Crocodial account (ids are not reused between accounts)
    'overlaps', coalesce((select jsonb_agg(jsonb_build_object('connectionId', o.id, 'name', o.name,
                  'sharedEmployees', (select count(*) from public.crocodial_ext_employees a join public.crocodial_ext_employees b
                                         on b.connection_id = o.id and b.external_id = a.external_id where a.connection_id = p_connection),
                  'sharedBranches', (select count(*) from public.crocodial_ext_branches a join public.crocodial_ext_branches b
                                        on b.connection_id = o.id and b.external_id = a.external_id where a.connection_id = p_connection)))
                  from public.crocodial_connections o
                 where o.id <> p_connection
                   and (exists (select 1 from public.crocodial_ext_employees a join public.crocodial_ext_employees b on b.connection_id = o.id and b.external_id = a.external_id
                                 where a.connection_id = p_connection)
                        or exists (select 1 from public.crocodial_ext_branches a join public.crocodial_ext_branches b on b.connection_id = o.id and b.external_id = a.external_id
                                    where a.connection_id = p_connection))), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;
revoke all on function private.croc_account_json(uuid) from public, anon, authenticated;

create or replace function public.croc_account_overview(p_connection uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_md boolean := coalesce(private.is_super_admin(), false);
begin
  if not v_md and not private.croc_is_ceo() then
    raise exception 'FORBIDDEN: You can manage Crocodial only for departments you run.' using errcode = '42501';
  end if;
  if p_connection is not null and not v_md and not private.croc_can_manage(p_connection) then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  -- the MD: every connection; a CEO: the ones they manage
  return jsonb_build_object('accounts', coalesce((select jsonb_agg(private.croc_account_json(c.id) order by c.created_at)
                                                    from public.crocodial_connections c
                                                   where (p_connection is null or c.id = p_connection) and (v_md or private.croc_can_manage(c.id))), '[]'::jsonb));
end $$;
revoke all on function public.croc_account_overview(uuid) from public, anon;
grant execute on function public.croc_account_overview(uuid) to authenticated;

