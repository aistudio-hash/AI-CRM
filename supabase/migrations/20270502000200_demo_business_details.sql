-- =============================================================================
-- Appointo booking form: the business details Business Research needs (December 2026).
--
-- Why: the Telecaller's and the Sales Executive's demo form asked for the appointment only. The Business Associate then found the client without
-- its category, city or website, and the research (which runs once per client and is paid) started from what was there. The form now collects
-- the few details the existing research reads, prefilled from the lead, and the Business Associate sees them.
--
-- What (nothing else changes; the research, its n8n workflow, its cost controls, the allocation and the Meet / WhatsApp chain are untouched):
--   1. private.profile_instagram(profile)      the Instagram link inside a client's "digital presence" text (null when there is none).
--   2. public.demo_booking_context(p_lead)     (latest body: 20270316000100) gets one more key, `business`: what the lead already has, so the form
--                                              asks only for what is missing. Never the Business Associate's requirements or notes.
--   3. public.demo_business_details_save       saves what the booker typed. Only EMPTY fields are filled; a value already there is kept and reported
--                                              ("kept"), the website a Business Associate already has stays, requirements and Instagram are added to
--                                              the text there (never twice). The lead and its contact are never created here (booking does that:
--                                              before it, only the lead's own fields are saved). The business category and city are required: they
--                                              are what the research looks the business up by. Who may call it: whoever may book a demo for the lead
--                                              (private.demo_require_booker: Telecaller, Sales Executive, Super Admin, the client's Business Associate).
--   4. private.ba_lead_row(contact)            (20270327000100) gets city, address, website and instagram, for the Business Associate's View Lead.
--   5. private.ba_contact_json(contact)        (20270403000600) gets city, businessCategory and instagram: the lead's own values, the ones the research
--                                              reads, for the research workspace (public.ba_contact_get adds this to the presenter's read-only view too).
--
-- Safe to run twice; adds no table or column and deletes nothing. The screens work before it is run (the form then asks for nothing new).
-- =============================================================================

create or replace function private.profile_instagram(p_profile jsonb)
returns text language sql immutable set search_path = '' as $$
  select substring(p_profile ->> 'digitalPresence' from 'https?://(?:www\.)?instagram\.com/[A-Za-z0-9._/-]+')
$$;
revoke all on function private.profile_instagram(jsonb) from public, anon, authenticated;

-- 2. the form's prefill (adds `business`; everything else as 20270316000100)
create or replace function public.demo_booking_context(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  l public.customers;
  c public.ba_contacts;
begin
  perform private.demo_require_booker(p_lead);
  select * into l from public.customers where id = p_lead;
  select * into c from public.ba_contacts where lead_id = l.id;
  return jsonb_build_object('lead', jsonb_build_object('id', l.id, 'name', l.name, 'company', l.company, 'phone', l.phone, 'language', l.language, 'country', l.country, 'timezone', l.timezone),
    'business', jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'category', nullif(btrim(l.business_category), ''),
      'city', nullif(btrim(l.city), ''), 'address', nullif(btrim(l.address), ''), 'email', nullif(btrim(l.email), ''),
      'website', nullif(btrim(c.profile ->> 'website'), ''), 'instagram', private.profile_instagram(c.profile), 'hasContact', c.id is not null),
    'services', coalesce((select jsonb_agg(s.service_code) from public.customer_services s where s.customer_id = l.id), '[]'::jsonb),
    'products', (public.demo_config() -> 'products'),
    'existingBa', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.ba_contacts k join public.profiles p on p.id = k.assigned_to where k.lead_id = l.id),
    'upcoming', coalesce((select jsonb_agg(private.demo_row(d) order by d.starts_at) from public.ba_demos d join public.ba_contacts k on k.id = d.contact_id
                           where k.lead_id = l.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now()), '[]'::jsonb));
end $$;
revoke all on function public.demo_booking_context(uuid) from public, anon;
grant execute on function public.demo_booking_context(uuid) to authenticated;

-- 3. saving the details
create or replace function public.demo_business_details_save(p_lead uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  l public.customers;
  c public.ba_contacts;
  v_company text;
  v_category text;
  v_city text;
  v_address text;
  v_website text;
  v_instagram text;
  v_req text;
  v_saved text[] := '{}';
  v_kept text[] := '{}';
  v_profile jsonb;
  v_presence text;
  v_requirements text;
begin
  perform private.demo_require_booker(p_lead);
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION_ERROR: Nothing to save.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = private.my_id();
  v_company := nullif(btrim(coalesce(p ->> 'company', '')), '');
  v_category := nullif(btrim(coalesce(p ->> 'category', '')), '');
  v_city := nullif(btrim(coalesce(p ->> 'city', '')), '');
  v_address := nullif(btrim(coalesce(p ->> 'address', '')), '');
  v_website := nullif(btrim(coalesce(p ->> 'website', '')), '');
  v_instagram := nullif(btrim(coalesce(p ->> 'instagram', '')), '');
  v_req := nullif(btrim(coalesce(p ->> 'requirements', '')), '');
  if length(coalesce(v_company, '')) > 200 or length(coalesce(v_category, '')) > 120 or length(coalesce(v_city, '')) > 120 or length(coalesce(v_address, '')) > 500 then
    raise exception 'VALIDATION_ERROR: A business detail is too long.' using errcode = 'P0001';
  end if;
  -- "example.com" is a website; anything that is not an address is refused
  if v_website is not null and v_website !~* '^https?://' then v_website := 'https://' || v_website; end if;
  if v_website is not null and (length(v_website) > 2000 or v_website !~* '^https?://[^\s/]+\.[^\s]+$') then
    raise exception 'VALIDATION_ERROR: Enter the website as an address, for example example.com.' using errcode = 'P0001';
  end if;
  if v_instagram ~ '^@?[A-Za-z0-9._]{1,30}$' then v_instagram := 'https://instagram.com/' || ltrim(v_instagram, '@');
  elsif v_instagram ~* '^(www\.)?instagram\.com/' then v_instagram := 'https://' || v_instagram;
  end if;
  if v_instagram is not null and (length(v_instagram) > 500 or v_instagram !~* '^https?://(www\.)?instagram\.com/[^\s]+$') then
    raise exception 'VALIDATION_ERROR: Enter the Instagram handle (@name) or link (instagram.com/…).' using errcode = 'P0001';
  end if;
  if length(coalesce(v_req, '')) > 5000 then
    raise exception 'VALIDATION_ERROR: The requirements are too long (5,000 characters at most).' using errcode = 'P0001';
  end if;

  select * into l from public.customers where id = p_lead for update;

  -- the lead's own fields: only an EMPTY one is filled; a different value already there is kept
  if v_company is not null then
    if coalesce(btrim(l.company), '') = '' then l.company := v_company; v_saved := v_saved || 'company'::text;
    elsif lower(btrim(l.company)) <> lower(v_company) then v_kept := v_kept || 'company'::text; end if;
  end if;
  if v_category is not null then
    if coalesce(btrim(l.business_category), '') = '' then l.business_category := v_category; v_saved := v_saved || 'category'::text;
    elsif lower(btrim(l.business_category)) <> lower(v_category) then v_kept := v_kept || 'category'::text; end if;
  end if;
  if v_city is not null then
    if coalesce(btrim(l.city), '') = '' then l.city := v_city; v_saved := v_saved || 'city'::text;
    elsif lower(btrim(l.city)) <> lower(v_city) then v_kept := v_kept || 'city'::text; end if;
  end if;
  if v_address is not null then
    if coalesce(btrim(l.address), '') = '' then l.address := v_address; v_saved := v_saved || 'address'::text;
    elsif lower(btrim(l.address)) <> lower(v_address) then v_kept := v_kept || 'address'::text; end if;
  end if;
  -- what the research looks the business up by
  if coalesce(btrim(l.business_category), '') = '' then
    raise exception 'VALIDATION_ERROR: Choose the business category.' using errcode = 'P0001';
  end if;
  if coalesce(btrim(l.city), '') = '' then
    raise exception 'VALIDATION_ERROR: Enter the city.' using errcode = 'P0001';
  end if;
  if cardinality(v_saved) > 0 then
    update public.customers set company = l.company, business_category = l.business_category, city = l.city, address = l.address, updated_at = now() where id = l.id;
  end if;

  -- the Business Associate's client record, when there is one (booking makes it): what the Business Associate wrote is never replaced
  select * into c from public.ba_contacts where lead_id = l.id for update;
  if c.id is not null then
    v_profile := case when jsonb_typeof(c.profile) = 'object' then c.profile else '{}'::jsonb end;
    if v_website is not null then
      if coalesce(btrim(v_profile ->> 'website'), '') = '' then
        v_profile := v_profile || jsonb_build_object('website', v_website);
        v_saved := v_saved || 'website'::text;
      elsif lower(rtrim(v_profile ->> 'website', '/')) <> lower(rtrim(v_website, '/')) then
        v_kept := v_kept || 'website'::text;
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
                             else v_requirements || E'\n\n' || format('From %s (booking form): ', me.full_name) || v_req end;
      if length(v_requirements) > 5000 then
        raise exception 'VALIDATION_ERROR: The client''s requirements are full (5,000 characters). Put this in a shorter note, or ask the Business Associate.' using errcode = 'P0001';
      end if;
      v_saved := v_saved || 'requirements'::text;
    end if;
    if v_saved && array['website', 'instagram', 'requirements'] then
      update public.ba_contacts set profile = v_profile, requirements = v_requirements, updated_at = now() where id = c.id;
      perform private.ba_event(c.id, case when 'requirements' = any (v_saved) then 'REQUIREMENTS' else 'NOTE' end,
        format('%s added business details from the demo booking form (%s).', me.full_name, array_to_string(v_saved, ', ')));
      if c.assigned_to is distinct from me.id then
        perform private.notify(c.assigned_to, 'BA_CONTACT_DETAILS_ADDED', format('Business details from %s', me.full_name),
          format('%s added business details for %s%s. They are on the client and used by the business research.', me.full_name, l.name, coalesce(' (' || l.company || ')', '')),
          'ba_contact', c.id);
      end if;
    end if;
  end if;

  if cardinality(v_saved) > 0 then
    perform private.write_audit('DEMO_BUSINESS_DETAILS_SAVED', 'customer', l.id, l.department_id, l.team_id, jsonb_build_object('saved', to_jsonb(v_saved), 'by', me.id));
  end if;
  return jsonb_build_object('saved', to_jsonb(v_saved), 'kept', to_jsonb(v_kept), 'contact', c.id is not null);
end $$;
revoke all on function public.demo_business_details_save(uuid, jsonb) from public, anon;
grant execute on function public.demo_business_details_save(uuid, jsonb) to authenticated;

-- 4. the Business Associate's lead (latest body: 20270327000100) with city, address, website and Instagram
create or replace function private.ba_lead_row(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', l.id, 'clientName', l.name, 'businessName', l.company, 'phone', l.phone, 'email', l.email,
    'location', nullif(concat_ws(', ', nullif(btrim(l.address), ''), nullif(btrim(l.city), '')), ''), 'businessCategory', l.business_category,
    'city', nullif(btrim(l.city), ''), 'address', nullif(btrim(l.address), ''),
    'website', nullif(btrim(c.profile ->> 'website'), ''), 'instagram', private.profile_instagram(c.profile),
    'requirements', c.requirements, 'callRemarks', l.notes, 'handoverNote', c.handover_note,
    'interestedServices', coalesce((select jsonb_agg(cs.name order by cs.name) from public.customer_services s join public.crm_services cs on cs.code = s.service_code where s.customer_id = l.id), '[]'::jsonb),
    'leadTemperature', l.lead_temperature, 'callStatus', l.call_status, 'stage', c.stage,
    'demoRequired', c.demo_status is not null, 'demoStatus', c.demo_status, 'demoStatusChangedAt', c.demo_status_changed_at,
    'demo', private.ba_rep_demo_json(c.id),
    'followUpDate', coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date),
    'sourceTelecaller', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.telecaller_id),
    'assignedBa', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.assigned_to),
    'assignedAt', c.assigned_at,
    'lastUpdated', greatest(l.updated_at, c.updated_at, (select max(d.updated_at) from public.ba_demos d where d.contact_id = c.id)))
  from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.ba_lead_row(public.ba_contacts) from public, anon, authenticated;

-- 5. the Business Associate's client (latest body: 20270403000600) with the lead's own city and category (what the research reads) and Instagram link
create or replace function private.ba_contact_json(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', c.lead_id, 'name', l.name, 'company', l.company, 'phone', l.phone, 'email', l.email, 'leadSource', l.lead_source,
    'telecaller', (select p.full_name from public.profiles p where p.id = c.telecaller_id), 'telecallerId', c.telecaller_id,
    'assignedAt', c.assigned_at, 'businessAssociate', (select p.full_name from public.profiles p where p.id = c.assigned_to), 'assignedTo', c.assigned_to,
    'stage', c.stage, 'stageChangedAt', c.stage_changed_at, 'nextFollowUp', c.next_follow_up,
    'leadTemperature', l.lead_temperature,
    'category', coalesce(nullif(btrim(c.profile ->> 'industry'), ''), nullif(btrim(l.business_category), '')),
    'location', coalesce(nullif(btrim(c.profile ->> 'location'), ''), l.address, nullif(btrim(l.city), '')),
    'city', nullif(btrim(l.city), ''), 'businessCategory', nullif(btrim(l.business_category), ''), 'instagram', private.profile_instagram(c.profile),
    'lastContactedAt', c.last_contacted_at,
    'researchedAt', private.ba_researched_at(c.id),
    'converted', l.lifecycle_stage is distinct from 'LEAD',
    'quotation', (select jsonb_build_object('id', q.id, 'number', q.quotation_no, 'revision', q.revision, 'status', q.status, 'total', q.total)
                    from public.ba_quotations q where q.contact_id = c.id order by q.created_at desc, q.id limit 1),
    'nextDemo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status)
                   from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now() order by d.starts_at limit 1),
    'lastDemo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status)
                   from public.ba_demos d where d.contact_id = c.id order by d.starts_at desc limit 1),
    'scope', (select jsonb_build_object('id', s.id, 'version', s.version, 'status', s.status)
                from public.ba_scope_docs s where s.contact_id = c.id order by s.version desc limit 1))
    from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.ba_contact_json(public.ba_contacts) from public, anon, authenticated;

notify pgrst, 'reload schema';
