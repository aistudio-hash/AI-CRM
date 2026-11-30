-- =============================================================================
-- Tag-based filtering and sorting of Leads and Calls (plan docs/superpowers/plans/2026-11-30-lead-call-tag-filters.md).
-- Reuses the lead tag system (lead_tags, customers.lead_tag_id; a tag's stage is its "Counts as") and the Crocodial status mapping
-- (crocodial_crm_lead_links.external_status); no second tagging system, nothing copied.
--
--   * Leads: computed columns on customers that the existing list (read AS THE CALLER, so the customers RLS decides every row) can filter
--     and sort by: the lead's original Crocodial status, its last Crocodial call, its tag's configured order and name, its owner's name.
--     The two Crocodial ones answer only for a customer the caller can see (checked as the caller).
--   * The Crocodial statuses present in the caller's own leads (for the filter's options).
--   * Calls: croc_calls_search, the Crocodial calls of the people the caller may see (private.croc_can_view, the rule every Crocodial screen
--     uses), with the linked lead's CURRENT tag (labelled "Lead tag", never presented as the call's outcome), the call's own outcome
--     (type, connected), the lead's Crocodial status, and "unlinked" for a call with no verified CRM lead (never matched by name or phone).
-- Additive and safe to run twice. No table, policy or existing function changes.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Index: a lead's calls (last call activity, the calls of a lead)
-- ---------------------------------------------------------------------------
create index if not exists crocodial_ext_calls_lead on public.crocodial_ext_calls (connection_id, lead_ext, call_at desc) where lead_ext is not null;

-- ---------------------------------------------------------------------------
-- 2. Helpers (owner rights; called only by the guarded columns below)
-- ---------------------------------------------------------------------------
create or replace function private.lead_croc_status(p_customer uuid)
returns text language sql stable security definer set search_path = '' as $$
  select l.external_status from public.crocodial_crm_lead_links l
   where l.customer_id = p_customer and l.external_status is not null
   order by l.updated_at desc limit 1
$$;
create or replace function private.lead_last_call_at(p_customer uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select max(x.call_at) from public.crocodial_crm_lead_links l
    join public.crocodial_ext_calls x on x.connection_id = l.connection_id and x.lead_ext = l.external_lead_id and x.missing_since is null
   where l.customer_id = p_customer
$$;
create or replace function private.lead_tag_meta(p_tag uuid, p_what text)
returns text language sql stable security definer set search_path = '' as $$
  select case p_what when 'order' then lpad((t.sort_order + 1000000)::text, 9, '0') || lower(t.label) else lower(t.label) end
    from public.lead_tags t where t.id = p_tag
$$;
create or replace function private.profile_name_of(p_profile uuid)
returns text language sql stable security definer set search_path = '' as $$
  select lower(p.full_name) from public.profiles p where p.id = p_profile
$$;
revoke all on function private.lead_croc_status(uuid), private.lead_last_call_at(uuid), private.lead_tag_meta(uuid, text), private.profile_name_of(uuid) from public, anon;
grant execute on function private.lead_croc_status(uuid), private.lead_last_call_at(uuid), private.lead_tag_meta(uuid, text), private.profile_name_of(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Computed columns of customers (PostgREST: filter / order by them like columns). They run as the caller; the Crocodial ones answer only
--    for a customer the caller can read (the customers RLS, checked here again), so they cannot be used to look at someone else's lead.
-- ---------------------------------------------------------------------------
create or replace function public.crocodial_status(c public.customers)
returns text language sql stable set search_path = '' as $$
  select private.lead_croc_status(c.id) where exists (select 1 from public.customers x where x.id = c.id)
$$;
create or replace function public.last_call_at(c public.customers)
returns timestamptz language sql stable set search_path = '' as $$
  select private.lead_last_call_at(c.id) where exists (select 1 from public.customers x where x.id = c.id)
$$;
-- the tag's configured order (then its name): the order the Tag Management screen lists them in
create or replace function public.lead_tag_order(c public.customers)
returns text language sql stable set search_path = '' as $$
  select private.lead_tag_meta(c.lead_tag_id, 'order')
$$;
create or replace function public.lead_tag_name(c public.customers)
returns text language sql stable set search_path = '' as $$
  select private.lead_tag_meta(c.lead_tag_id, 'name')
$$;
create or replace function public.owner_name(c public.customers)
returns text language sql stable set search_path = '' as $$
  select private.profile_name_of(c.owner_id) where exists (select 1 from public.customers x where x.id = c.id)
$$;
revoke all on function public.crocodial_status(public.customers), public.last_call_at(public.customers), public.lead_tag_order(public.customers),
  public.lead_tag_name(public.customers), public.owner_name(public.customers) from public, anon;
grant execute on function public.crocodial_status(public.customers), public.last_call_at(public.customers), public.lead_tag_order(public.customers),
  public.lead_tag_name(public.customers), public.owner_name(public.customers) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. The original Crocodial statuses of the caller's own leads (the filter's options), with how many leads carry each. Runs as the caller.
-- ---------------------------------------------------------------------------
create or replace function public.lead_crocodial_statuses()
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('status', s, 'leads', n) order by s), '[]'::jsonb)
    from (select public.crocodial_status(c) as s, count(*) as n from public.customers c where c.lifecycle_stage = 'LEAD' group by 1) x
   where s is not null
$$;
revoke all on function public.lead_crocodial_statuses() from public, anon;
grant execute on function public.lead_crocodial_statuses() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Calls: the Crocodial calls of the people the caller may see, filtered, sorted and paged in the database.
--    p_filter: from, to (dates, India), personIds[], departmentId, tagIds[], stages[] (Counts as), crocStatuses[], linked (LINKED | UNLINKED),
--    callTypes[] (incoming, outgoing, missed, ...), connected (YES | NO | UNKNOWN), minSeconds, maxSeconds.
--    p_sort: newest (default) | oldest | longest | shortest | person | tagOrder | tagName.
-- ---------------------------------------------------------------------------
create or replace function public.croc_calls_search(p_filter jsonb default '{}'::jsonb, p_sort text default 'newest', p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_from timestamptz := coalesce((f ->> 'from')::date, (now() at time zone 'Asia/Kolkata')::date - 29)::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (coalesce((f ->> 'to')::date, (now() at time zone 'Asia/Kolkata')::date) + 1)::timestamp at time zone 'Asia/Kolkata';
  v_people uuid[] := case when jsonb_typeof(f -> 'personIds') = 'array' then array(select jsonb_array_elements_text(f -> 'personIds')::uuid) end;
  v_tags uuid[] := case when jsonb_typeof(f -> 'tagIds') = 'array' then array(select jsonb_array_elements_text(f -> 'tagIds')::uuid) end;
  v_stages text[] := case when jsonb_typeof(f -> 'stages') = 'array' then array(select jsonb_array_elements_text(f -> 'stages')) end;
  v_statuses text[] := case when jsonb_typeof(f -> 'crocStatuses') = 'array' then array(select lower(jsonb_array_elements_text(f -> 'crocStatuses'))) end;
  v_types text[] := case when jsonb_typeof(f -> 'callTypes') = 'array' then array(select jsonb_array_elements_text(f -> 'callTypes')) end;
  v_total integer;
  v_items jsonb;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  if v_to - v_from > interval '370 days' or v_to <= v_from then raise exception 'VALIDATION_ERROR: Choose a period of up to a year.' using errcode = '22023'; end if;
  if p_sort not in ('newest', 'oldest', 'longest', 'shortest', 'person', 'tagOrder', 'tagName') then
    raise exception 'VALIDATION_ERROR: Unknown sort.' using errcode = '22023';
  end if;
  with people as (
    -- every mapping (current or ended) of a person the caller may see: the same rule as every Crocodial screen
    select m.profile_id, m.connection_id, m.external_employee_id, m.effective_from, m.ended_at, p.full_name, m.department_id
      from public.crocodial_employee_mappings m join public.profiles p on p.id = m.profile_id
     where m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
       and (v_people is null or m.profile_id = any (v_people))
       and (f ->> 'departmentId' is null or m.department_id::text = f ->> 'departmentId')
       and private.croc_can_view(m.profile_id, m.department_id, m.division)),
  calls as (
    select x.connection_id, x.external_id, x.call_at, x.call_type, x.connected, x.duration_seconds, x.contact_name, x.phone_number, x.lead_ext,
           pe.profile_id, pe.full_name,
           lk.customer_id, coalesce(lk.external_status, el.status) as croc_status,
           cu.lead_tag_id, t.label as tag_label, t.colour as tag_colour, t.stage as tag_stage, t.retired_at is not null as tag_retired, t.sort_order as tag_sort,
           cu.name as customer_name
      from people pe
      join public.crocodial_ext_calls x on x.connection_id = pe.connection_id and x.called_by_ext = pe.external_employee_id
       and x.missing_since is null and x.call_at >= greatest(pe.effective_from, v_from) and x.call_at < least(coalesce(pe.ended_at, 'infinity'::timestamptz), v_to)
      left join public.crocodial_ext_leads el on el.connection_id = x.connection_id and el.external_id = x.lead_ext
      -- a verified link only (connection + Crocodial lead id); a call without one is "unlinked", never guessed from a name or number
      left join public.crocodial_crm_lead_links lk on lk.connection_id = x.connection_id and lk.external_lead_id = x.lead_ext and lk.customer_id is not null
      left join public.customers cu on cu.id = lk.customer_id
      left join public.lead_tags t on t.id = cu.lead_tag_id),
  matched as (
    select * from calls c
     where (v_tags is null or c.lead_tag_id = any (v_tags))
       and (v_stages is null or c.tag_stage = any (v_stages))
       and (v_statuses is null or c.croc_status = any (v_statuses))
       and (f ->> 'linked' is null or (f ->> 'linked' = 'LINKED') = (c.customer_id is not null))
       and (v_types is null or c.call_type = any (v_types))
       and (f ->> 'connected' is null or (f ->> 'connected' = 'YES' and c.connected) or (f ->> 'connected' = 'NO' and c.connected = false)
            or (f ->> 'connected' = 'UNKNOWN' and c.connected is null))
       and (f ->> 'minSeconds' is null or coalesce(c.duration_seconds, 0) >= (f ->> 'minSeconds')::int)
       and (f ->> 'maxSeconds' is null or coalesce(c.duration_seconds, 0) <= (f ->> 'maxSeconds')::int))
  select (select count(*) from matched),
         coalesce((select jsonb_agg(jsonb_build_object(
             'id', m.connection_id || ':' || m.external_id, 'callAt', m.call_at, 'callType', m.call_type, 'connected', m.connected, 'durationSeconds', m.duration_seconds,
             'contactName', m.contact_name, 'phone', private.croc_mask(m.phone_number),
             'person', jsonb_build_object('id', m.profile_id, 'name', m.full_name),
             'linked', m.customer_id is not null,
             -- the lead's name and id only for a lead the caller may open
             'lead', case when m.customer_id is not null and private.can_access_customer(m.customer_id) then jsonb_build_object('id', m.customer_id, 'name', m.customer_name) end,
             'leadTag', case when m.lead_tag_id is not null then jsonb_build_object('id', m.lead_tag_id, 'label', m.tag_label, 'colour', m.tag_colour, 'stage', m.tag_stage, 'retired', m.tag_retired) end,
             'crocodialStatus', m.croc_status)
             order by
               case when p_sort = 'oldest' then m.call_at end asc,
               case when p_sort = 'longest' then coalesce(m.duration_seconds, 0) end desc,
               case when p_sort = 'shortest' then coalesce(m.duration_seconds, 0) end asc,
               case when p_sort = 'person' then lower(m.full_name) end asc,
               case when p_sort = 'tagOrder' then m.tag_sort end asc nulls last,
               case when p_sort in ('tagOrder', 'tagName') then lower(m.tag_label) end asc nulls last,
               m.call_at desc, m.external_id desc)
           from (select * from matched mm
                  order by
                    case when p_sort = 'oldest' then mm.call_at end asc,
                    case when p_sort = 'longest' then coalesce(mm.duration_seconds, 0) end desc,
                    case when p_sort = 'shortest' then coalesce(mm.duration_seconds, 0) end asc,
                    case when p_sort = 'person' then lower(mm.full_name) end asc,
                    case when p_sort = 'tagOrder' then mm.tag_sort end asc nulls last,
                    case when p_sort in ('tagOrder', 'tagName') then lower(mm.tag_label) end asc nulls last,
                    mm.call_at desc, mm.external_id desc
                 offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) m), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'from', (v_from at time zone 'Asia/Kolkata')::date, 'to', ((v_to at time zone 'Asia/Kolkata')::date - 1), 'items', v_items);
end $$;
revoke all on function public.croc_calls_search(jsonb, text, integer, integer) from public, anon;
grant execute on function public.croc_calls_search(jsonb, text, integer, integer) to authenticated;
