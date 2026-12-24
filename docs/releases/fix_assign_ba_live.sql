-- Fix for the live CRM: "Assign Business Associate" says "This feature needs a database update".
-- That dialog's first call is public.demo_booking_context. Run in the Supabase SQL editor of the LIVE project. Back up first.
--
-- STEP 1 (read-only): what is missing. Every row should say true.
select name, ok from (values
  ('public.ba_demos (table)',                to_regclass('public.ba_demos') is not null),
  ('public.ba_contacts (table)',             to_regclass('public.ba_contacts') is not null),
  ('public.customer_services (table)',       to_regclass('public.customer_services') is not null),
  ('public.demo_config()',                   to_regprocedure('public.demo_config()') is not null),
  ('public.demo_booking_context(uuid)',      to_regprocedure('public.demo_booking_context(uuid)') is not null),
  ('private.demo_require_booker',            exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'demo_require_booker')),
  ('private.demo_row',                       exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'demo_row')),
  ('private.profile_instagram(jsonb)',       to_regprocedure('private.profile_instagram(jsonb)') is not null),
  ('public.demo_business_details_save',      exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'demo_business_details_save'))
) v(name, ok);
-- If only private.profile_instagram / demo_business_details_save are false (or all true), STEP 2 fixes it.
-- If a table, demo_config or demo_require_booker is false, STOP and send the result: the older demo migrations are missing and STEP 2 is not enough.

-- STEP 2 (safe to run twice): the helper from 20270502000200 (only this part: the rest of that file would undo newer changes),
-- then 20270502000300 in full (nothing later changes its functions).
create or replace function private.profile_instagram(p_profile jsonb)
returns text language sql immutable set search_path = '' as $$
  select substring(p_profile ->> 'digitalPresence' from 'https?://(?:www\.)?instagram\.com/[A-Za-z0-9._/-]+')
$$;
revoke all on function private.profile_instagram(jsonb) from public, anon, authenticated;

-- =============================================================================
-- Appointo booking form: the business name is its own field (December 2026; follows 20270502000200).
--
-- Why: the form's "Business" was `coalesce(company, name)`, so a lead without a business name showed the CUSTOMER's name as the business.
--
-- What (two functions, nothing else; their other behaviour is as in 20270502000200):
--   * demo_booking_context: business.name is the lead's company only when it is a genuine business name: not empty and not the customer's own
--     name (a name copied into the company field is not one). Otherwise null, and the form's field stays empty.
--   * demo_business_details_save: `company` is the typed business name. It replaces an empty company, the customer's name copied into it, or
--     a name the booker corrected (the booker may book for the lead, as for the other details; every other detail is still fill-only-if-empty).
--     The customer name and the business name stay separate fields. The Business Associate's lead and the research input read `company`.
--
-- Safe to run twice; adds nothing, deletes nothing. The screens work before it is run (the form then shows what it did before).
-- =============================================================================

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
    'business', jsonb_build_object('name', case when nullif(btrim(l.company), '') is not null and lower(btrim(l.company)) <> lower(btrim(l.name)) then btrim(l.company) end, 'category', nullif(btrim(l.business_category), ''),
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
  -- the business name is typed by hand (20270502000300): it replaces an empty one, or the customer's name copied into it, or a name the booker corrected
  if v_company is not null and lower(btrim(coalesce(l.company, ''))) <> lower(v_company) then
    l.company := v_company; v_saved := v_saved || 'company'::text;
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

notify pgrst, 'reload schema';
