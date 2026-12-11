-- =============================================================================
-- Crocodial: the Super Admin removes a connection (an Admin account) to set it up again.
--
-- Removing a connection deletes everything stored under it (every table that references crocodial_connections does so with
-- `on delete cascade`): its department links, branches, Crocodial users, people mappings, synced calls / leads / remarks / follow-ups,
-- lead links, status mappings, sync state, Demo Ready settings and, where present, its "Lead edited" events link. CRM customers, people,
-- departments and the rollout are NOT touched.
--
-- So that nothing the CRM has already counted or created is lost, it is refused unless:
--   * the caller is the Super Admin;
--   * the connection is switched off;
--   * the name typed to confirm is the connection's name;
--   * no person was ever approved on it (a mapping approved, even if revoked later, means its calls counted for someone; a request that was
--     never approved does not block it);
--   * no Crocodial lead is linked to a CRM customer through it.
-- The removal is audited (CROCODIAL_CONNECTION_REMOVED, with the name and what was removed) before it happens.
-- Adds one function; no table, policy or data change. Safe to run twice.
-- =============================================================================

create or replace function public.croc_connection_remove(p_connection uuid, p_confirm_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.crocodial_connections;
  v_people int;
  v_leads int;
begin
  perform private.croc_require_admin();
  select * into c from public.crocodial_connections where id = p_connection for update;
  if c.id is null then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  if lower(btrim(coalesce(p_confirm_name, ''))) is distinct from lower(btrim(c.name)) then
    raise exception 'VALIDATION_ERROR: Type the connection''s name (%) to remove it.', c.name using errcode = '22023';
  end if;
  if c.enabled then
    raise exception 'CONFLICT: Switch the connection off before removing it.' using errcode = 'P0001';
  end if;
  select count(*) into v_people from public.crocodial_employee_mappings m
   where m.connection_id = c.id and m.status in ('APPROVED', 'REVOKED') and m.approved_at is not null;
  if v_people > 0 then
    raise exception 'CONFLICT: % approved on this connection, so their calls already count. It cannot be removed; switch it off instead.',
      case when v_people = 1 then '1 person was' else v_people || ' people were' end using errcode = 'P0001';
  end if;
  select count(*) into v_leads from public.crocodial_crm_lead_links k where k.connection_id = c.id;
  if v_leads > 0 then
    raise exception 'CONFLICT: % linked to CRM leads through this connection. It cannot be removed; switch it off instead.',
      case when v_leads = 1 then '1 Crocodial lead is' else v_leads || ' Crocodial leads are' end using errcode = 'P0001';
  end if;
  perform private.write_audit('CROCODIAL_CONNECTION_REMOVED', 'crocodial_connection', c.id, null, null,
    jsonb_build_object('name', c.name, 'externalAccountLabel', c.external_account_label,
      'departmentLinks', (select count(*) from public.crocodial_department_links l where l.connection_id = c.id),
      'mappings', (select count(*) from public.crocodial_employee_mappings m where m.connection_id = c.id),
      'branches', (select count(*) from public.crocodial_ext_branches b where b.connection_id = c.id),
      'crocodialUsers', (select count(*) from public.crocodial_ext_employees e where e.connection_id = c.id),
      'calls', (select count(*) from public.crocodial_ext_calls x where x.connection_id = c.id),
      'leads', (select count(*) from public.crocodial_ext_leads x where x.connection_id = c.id)));
  delete from public.crocodial_connections where id = c.id;
  return public.croc_admin_overview();
end $$;
revoke all on function public.croc_connection_remove(uuid, text) from public, anon;
grant execute on function public.croc_connection_remove(uuid, text) to authenticated;
