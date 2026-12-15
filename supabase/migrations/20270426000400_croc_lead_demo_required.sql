-- =============================================================================
-- Crocodial My leads: "Demo required" on a lead (Appointo).
--
-- The Telecaller a Crocodial lead is assigned to marks it Demo required from Crocodial › My leads. The database:
--   1. finds the caller's approved Crocodial mapping in effect now (the same one croc_leads uses) and the lead assigned to them there;
--   2. links it to the CRM lead with the same phone or e-mail in their department, or creates the CRM lead, with the per-lead import the
--      sync already uses (private.croc_reconcile_one, applied). It does so only while the department's "Leads in the CRM pipeline" is
--      Preview or Import: Off means the Super Admin keeps Crocodial leads out of the CRM, and the button says so;
--   3. calls the existing telecaller_lead_demo_required, so the lead goes to Appointo and to the Business Associate exactly as a lead
--      marked Demo required in the CRM does (one Business Associate client per lead; pressing twice changes nothing).
-- Crocodial itself is not written to (read-only connector). Nothing here trusts an id sent by the browser except the Crocodial lead
-- number, which must be a lead assigned to the caller in Crocodial.
--
-- Safe to run twice. Needs 20270327000100 (telecaller_lead_demo_required) and 20270306000100 (croc_reconcile_one).
-- =============================================================================

do $$
begin
  if to_regprocedure('public.telecaller_lead_demo_required(uuid, boolean, text)') is null
     or to_regprocedure('private.croc_reconcile_one(uuid, bigint, boolean)') is null then
    raise exception 'Run the Telecaller / Business Associate sync and the Crocodial lead-link migrations first.';
  end if;
end $$;

create or replace function public.croc_lead_demo_required(p_external_id bigint, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid;
  m public.crocodial_employee_mappings;
  e public.crocodial_ext_leads;
  k public.crocodial_crm_lead_links;
  c public.customers;
  v_mode text;
  v_res text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_row jsonb;
begin
  perform private.require_telecaller();
  v_me := private.my_id();
  if p_external_id is null then
    raise exception 'VALIDATION_ERROR: Choose a Crocodial lead.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 1000 then
    raise exception 'VALIDATION_ERROR: The note is too long (1,000 characters at most).' using errcode = 'P0001';
  end if;

  -- the caller's Crocodial login in effect now, and the lead Crocodial assigns to it (never someone else's lead)
  select x.* into m from public.crocodial_employee_mappings x
   where x.profile_id = v_me and x.status = 'APPROVED' and private.croc_mapping_live(x)
   order by x.approved_at desc limit 1;
  if m.id is null then
    raise exception 'FORBIDDEN: You are not connected to Crocodial.' using errcode = 'P0001';
  end if;
  select * into e from public.crocodial_ext_leads
   where connection_id = m.connection_id and external_id = p_external_id and assigned_to_ext = m.external_employee_id and missing_since is null;
  if e.external_id is null then
    raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001';
  end if;

  select l.lead_import into v_mode from public.crocodial_department_links l
   where l.connection_id = m.connection_id and l.department_id = m.department_id and l.division = m.division and l.enabled;
  if coalesce(v_mode, 'OFF') = 'OFF' then
    raise exception 'VALIDATION_ERROR: Crocodial leads are not brought into the CRM for your department yet. Ask the Super Admin to set "Leads in the CRM pipeline" to Preview or Import.' using errcode = 'P0001';
  end if;

  -- one request per lead at a time (a double tap, two tabs); the sync locks the same link row
  perform pg_advisory_xact_lock(hashtext('croc_lead_demo:' || m.connection_id::text || ':' || p_external_id::text));
  insert into public.crocodial_crm_lead_links (connection_id, external_lead_id, status) values (m.connection_id, p_external_id, 'NOT_ENABLED')
  on conflict (connection_id, external_lead_id) do nothing;
  select * into k from public.crocodial_crm_lead_links where connection_id = m.connection_id and external_lead_id = p_external_id for update;
  if k.status = 'IGNORED' then
    raise exception 'CONFLICT: The Super Admin set this Crocodial lead to be ignored by the CRM.' using errcode = 'P0001';
  end if;

  -- only a lead with no CRM record yet is imported here: applying the sync to a link that already names a CRM lead could move that lead
  -- to the caller (a lead in conflict stays with its owner and is refused below)
  if k.customer_id is null then
    v_res := private.croc_reconcile_one(m.connection_id, p_external_id, true);
    select * into k from public.crocodial_crm_lead_links where id = k.id;
  end if;
  if k.customer_id is null or k.status not in ('LINKED', 'PROTECTED') then
    raise exception '%', case k.status
      when 'AMBIGUOUS' then 'CONFLICT: Several CRM records of your department have this phone number or e-mail. Ask the Super Admin to choose the right one in Crocodial Integration.'
      when 'OWNER_CONFLICT' then 'CONFLICT: A CRM lead with this phone number or e-mail belongs to someone else. Ask your Team Lead to reassign it.'
      when 'OUT_OF_SCOPE' then 'FORBIDDEN: Your Crocodial login is not in this department''s Sales function.'
      when 'UNMAPPED_ASSIGNEE' then 'FORBIDDEN: You are not connected to Crocodial.'
      else 'CONFLICT: This Crocodial lead could not be brought into the CRM. Try again in a minute.' end
      using errcode = 'P0001';
  end if;

  select * into c from public.customers where id = k.customer_id;
  if c.lifecycle_stage::text <> 'LEAD' then
    raise exception 'CONFLICT: This client is already past the lead stage in the CRM.' using errcode = 'P0001';
  end if;
  if c.owner_id is distinct from v_me then
    raise exception 'CONFLICT: This lead belongs to someone else in the CRM. Ask your Team Lead to reassign it.' using errcode = 'P0001';
  end if;

  v_row := public.telecaller_lead_demo_required(c.id, true, coalesce(v_note, 'Marked Demo required from Crocodial (lead ' || p_external_id || ').'));
  return v_row || jsonb_build_object('externalLeadId', p_external_id, 'imported', coalesce(v_res, '') = 'CREATED');
end $$;

revoke all on function public.croc_lead_demo_required(bigint, text) from public, anon;
grant execute on function public.croc_lead_demo_required(bigint, text) to authenticated;
