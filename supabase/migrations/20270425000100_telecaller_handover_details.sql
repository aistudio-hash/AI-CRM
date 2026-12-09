-- Telecaller → Business Associate: the details the BA's research needs (BA_TELECALLER_INTEGRATION.md Part 2, P2 to P4).
--
-- 1. The Telecaller's lead now returns its city and type of business. `telecaller_lead_save` already stores them (through
--    create_lead / update_lead); only the answer was missing them, so an edited lead showed them empty.
-- 2. `telecaller_lead_handover_details`: once a lead is with a Business Associate (Convert, the automatic hand-over of a linked Telecaller,
--    Demo required or Book demo), its Telecaller can add the client's website, Instagram link and requirements. They go to the BA client
--    (`ba_contacts.profile.website`, `profile.digitalPresence`, `requirements`), which the BA's research reads.
--    What the Business Associate already wrote is never replaced: an empty website is filled, an Instagram link and requirements are added
--    to the text that is there. Sending the same thing again changes nothing (a retried request adds no second copy).
--    The Telecaller still cannot read `ba_contacts`; the answer only says what was saved.
--
-- Safe to run twice; changes no existing data. The code works before this runs (city and type of business are saved but not shown back;
-- adding hand-over details answers that the database needs this update).

-- ---------------------------------------------------------------------------
-- 1. The lead as the Telecaller (and the BA's own Leads page) sees it
-- ---------------------------------------------------------------------------
-- changed: adds city and businessCategory; otherwise as 20261119000100.
create or replace function private.telecaller_lead_json(c public.customers)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'company', c.company, 'phone', c.phone, 'email', c.email, 'address', c.address, 'leadSource', c.lead_source,
    'city', c.city, 'businessCategory', c.business_category,
    'leadTemperature', c.lead_temperature, 'callStatus', c.call_status,
    'followUpDate', (c.next_follow_up_at at time zone 'Asia/Kolkata')::date, 'notes', c.notes, 'createdAt', c.created_at, 'updatedAt', c.updated_at,
    'services', coalesce((select jsonb_agg(s.service_code order by s.service_code) from public.customer_services s where s.customer_id = c.id), '[]'::jsonb),
    'serviceNames', coalesce((select string_agg(cs.name, ', ' order by cs.name) from public.customer_services s join public.crm_services cs on cs.code = s.service_code where s.customer_id = c.id), ''),
    'converted', (select jsonb_build_object('contactId', k.id, 'convertedAt', k.assigned_at, 'businessAssociate', (select p.full_name from public.profiles p where p.id = k.assigned_to))
                    from public.ba_contacts k where k.lead_id = c.id))
$$;
revoke all on function private.telecaller_lead_json(public.customers) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Hand-over details from the Telecaller
-- ---------------------------------------------------------------------------
create or replace function public.telecaller_lead_handover_details(p_lead uuid, p_website text default null, p_instagram text default null, p_requirements text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  l public.customers;
  c public.ba_contacts;
  v_website text := nullif(btrim(coalesce(p_website, '')), '');
  v_instagram text := nullif(btrim(coalesce(p_instagram, '')), '');
  v_req text := nullif(btrim(coalesce(p_requirements, '')), '');
  v_profile jsonb;
  v_presence text;
  v_requirements text;
  v_saved text[] := '{}';
  v_kept text[] := '{}';
begin
  perform private.require_telecaller();
  select * into me from public.profiles where id = private.my_id();
  if v_website is null and v_instagram is null and v_req is null then
    raise exception 'VALIDATION_ERROR: Add the website, the Instagram link or the client''s requirements.' using errcode = 'P0001';
  end if;
  if v_website is not null and (length(v_website) > 2000 or v_website !~* '^https?://[^\s/]+\.[^\s]+$') then
    raise exception 'VALIDATION_ERROR: Enter the website as a full address, for example https://example.com.' using errcode = 'P0001';
  end if;
  -- @name and instagram.com/name become the full link (the API sends it so already)
  if v_instagram ~ '^@?[A-Za-z0-9._]{1,30}$' then v_instagram := 'https://instagram.com/' || ltrim(v_instagram, '@');
  elsif v_instagram ~* '^(www\.)?instagram\.com/' then v_instagram := 'https://' || v_instagram;
  end if;
  if v_instagram is not null and (length(v_instagram) > 500 or v_instagram !~* '^https?://(www\.)?instagram\.com/[^\s]+$') then
    raise exception 'VALIDATION_ERROR: Enter the Instagram link (instagram.com/…) or the @name.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_req, '')) > 5000 then
    raise exception 'VALIDATION_ERROR: The requirements are too long (5,000 characters at most).' using errcode = 'P0001';
  end if;

  -- own lead only, still a lead (another Telecaller's lead, or one with Accounts, is not found)
  select * into l from public.customers where id = p_lead and owner_id = me.id and lifecycle_stage = 'LEAD';
  if l.id is null then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
  select * into c from public.ba_contacts where lead_id = l.id for update;
  if c.id is null then
    raise exception 'VALIDATION_ERROR: Hand this lead over to a Business Associate first (Convert, or Demo required).' using errcode = 'P0001';
  end if;

  v_profile := case when jsonb_typeof(c.profile) = 'object' then c.profile else '{}'::jsonb end;

  if v_website is not null then
    if coalesce(btrim(v_profile ->> 'website'), '') = '' then
      v_profile := v_profile || jsonb_build_object('website', v_website);
      v_saved := v_saved || 'website'::text;
    elsif lower(rtrim(v_profile ->> 'website', '/')) <> lower(rtrim(v_website, '/')) then
      v_kept := v_kept || 'website'::text;   -- the Business Associate already has a different one: theirs stays
    end if;
  end if;

  if v_instagram is not null then
    v_presence := coalesce(btrim(v_profile ->> 'digitalPresence'), '');
    if position(lower(rtrim(v_instagram, '/')) in lower(v_presence)) = 0 then
      v_presence := btrim(concat_ws(E'\n', nullif(v_presence, ''), 'Instagram: ' || v_instagram));
      if length(v_presence) > 2000 then
        v_kept := v_kept || 'instagram'::text;
      else
        v_profile := v_profile || jsonb_build_object('digitalPresence', v_presence);
        v_saved := v_saved || 'instagram'::text;
      end if;
    end if;
  end if;

  v_requirements := c.requirements;
  if v_req is not null and position(v_req in coalesce(v_requirements, '')) = 0 then
    v_requirements := case when coalesce(btrim(v_requirements), '') = '' then v_req
                           else v_requirements || E'\n\n' || format('From %s (Telecaller): ', me.full_name) || v_req end;
    if length(v_requirements) > 5000 then
      raise exception 'VALIDATION_ERROR: The client''s requirements are full (5,000 characters). Put this in a shorter note, or ask the Business Associate.' using errcode = 'P0001';
    end if;
    v_saved := v_saved || 'requirements'::text;
  end if;

  if cardinality(v_saved) > 0 then
    update public.ba_contacts set profile = v_profile, requirements = v_requirements, updated_at = now() where id = c.id;
    perform private.ba_event(c.id, case when 'requirements' = any(v_saved) then 'REQUIREMENTS' else 'NOTE' end,
      format('%s added %s.', me.full_name, array_to_string(array(
        select case x when 'website' then 'the website (' || v_website || ')' when 'instagram' then 'the Instagram link (' || v_instagram || ')' else 'requirements: ' || v_req end
          from unnest(v_saved) x), '; ')));
    perform private.notify(c.assigned_to, 'BA_CONTACT_DETAILS_ADDED', format('Client details from %s', me.full_name),
      format('%s added %s for %s%s. Use them in the business research.', me.full_name,
             array_to_string(array(select case x when 'website' then 'the website' when 'instagram' then 'the Instagram link' else 'requirements' end from unnest(v_saved) x), ', '),
             l.name, coalesce(' (' || l.company || ')', '')),
      'ba_contact', c.id);
    perform private.write_audit('BA_CONTACT_HANDOVER_DETAILS', 'ba_contact', c.id, c.department_id, c.team_id,
      jsonb_build_object('lead', l.id, 'telecaller', me.id, 'saved', to_jsonb(v_saved)));
  end if;

  return jsonb_build_object('contactId', c.id, 'saved', to_jsonb(v_saved), 'kept', to_jsonb(v_kept));
end $$;
revoke all on function public.telecaller_lead_handover_details(uuid, text, text, text) from public, anon;
grant execute on function public.telecaller_lead_handover_details(uuid, text, text, text) to authenticated;
