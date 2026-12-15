-- =============================================================================
-- Crocodial: unlink one department from a connection (undo a department mapping made by mistake).
--
-- A department link (crocodial_department_links) says "this CRM department and division (Sales / Support) uses this connection, from
-- this Crocodial branch". Nothing references a link by key: people mappings, calls, leads and lead links are tied to the connection and
-- the department, not to the link. So deleting the one link row deletes nothing else. The CRM department, the Crocodial branch, the
-- connection and its token, the rollout, people mappings (and their history), calls, leads and the other links all stay as they are,
-- and the department can be linked again (to the right branch) with the existing "Link" step.
--
-- It is refused unless:
--   * the caller may set the link up in the first place, exactly as croc_department_link_save: the Super Admin for any division; the
--     manager of the connection for Sales, for a department they run, and not for a link the Managing Director switched off (deleting
--     that link would lift the Managing Director's stop);
--   * the link is switched off;
--   * nobody is waiting for approval or approved on the connection for that department and division (reject or revoke them first, so
--     no approved person is left with no link behind their calls).
-- The removal is audited (CROCODIAL_DEPARTMENT_LINK_REMOVED, with the row as it was) before it happens.
-- Adds one function; no table, policy or data change. Safe to run twice.
-- =============================================================================

create or replace function public.croc_department_link_remove(p_link uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.crocodial_department_links;
  v_md boolean := coalesce(private.is_super_admin(), false);
  v_people int;
begin
  select * into l from public.crocodial_department_links where id = p_link;
  if l.id is null then
    raise exception 'NOT_FOUND: Department link not found.' using errcode = 'P0002';
  end if;
  -- the connection is locked first, in the same order as croc_department_link_save, then the link itself
  perform 1 from public.crocodial_connections where id = l.connection_id for update;
  select * into l from public.crocodial_department_links where id = p_link for update;
  if l.id is null then
    raise exception 'NOT_FOUND: Department link not found.' using errcode = 'P0002';
  end if;
  if not v_md then
    perform private.croc_require_manager(l.connection_id);
    if l.division is distinct from 'SALES' then
      raise exception 'FORBIDDEN: Support links are managed by the Super Admin.' using errcode = '42501';
    end if;
    if not private.croc_may_link(l.department_id) then
      raise exception 'FORBIDDEN: You can manage Crocodial only for departments you run.' using errcode = '42501';
    end if;
    if l.md_disabled_at is not null then
      raise exception 'CONFLICT: Switched off by the Managing Director. Ask the Managing Director to remove it.' using errcode = 'P0001';
    end if;
  end if;
  if l.enabled then
    raise exception 'CONFLICT: Switch the link off before unlinking it.' using errcode = 'P0001';
  end if;
  select count(*) into v_people from public.crocodial_employee_mappings m
   where m.connection_id = l.connection_id and m.department_id = l.department_id and m.division = l.division
     and m.status in ('PENDING', 'APPROVED');
  if v_people > 0 then
    raise exception 'CONFLICT: % on this link. Reject or revoke them in People mapping first.',
      case when v_people = 1 then '1 person is waiting or approved' else v_people || ' people are waiting or approved' end
      using errcode = 'P0001';
  end if;
  perform private.write_audit('CROCODIAL_DEPARTMENT_LINK_REMOVED', 'crocodial_department_link', l.id, l.department_id, null,
    jsonb_build_object('connectionId', l.connection_id, 'division', l.division, 'branchExternalId', l.branch_external_id,
      'before', to_jsonb(l)));
  delete from public.crocodial_department_links where id = l.id;
  return public.croc_admin_overview();
end $$;
revoke all on function public.croc_department_link_remove(uuid) from public, anon;
grant execute on function public.croc_department_link_remove(uuid) to authenticated;
