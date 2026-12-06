-- =============================================================================
-- Architecture optimisation, part 2 (docs/architecture/ARCHITECTURE_AUDIT.md: DB-02): the Crocodial calls list (croc_calls_search) reads the
-- lead, link, customer and tag of the calls it SHOWS, not of every call in the period.
--
-- Before: every call of every visible person in the period (30 days by default, up to a year) was joined to its Crocodial lead, its verified
-- link, the CRM lead and the lead's tag; only then were the calls counted, sorted and one page of 20 taken. With 2,000,000 calls (about
-- 164,000 in 30 days) on a scratch database: 1.1-1.5 s for the default list and 4-5 s for a year, as Super Admin.
--
-- After: when the request does not filter or sort by something that belongs to the lead (tag, stage, Crocodial status, linked / unlinked, the two
-- tag sorts), the calls are read per person through the existing index (connection, Crocodial user, call time), counted and sorted on their
-- own, and the four lookups run for the rows of the page only. A request that does use
-- one of those still takes the previous path, unchanged. Measured figures: docs/architecture/PERFORMANCE_BASELINE.md.
--
-- NOTHING about who may see which call, which calls match, the total or the shape of the answer changes:
-- supabase/tests/crocodial_calls_fast_path_test.sql keeps the previous body as test.old_croc_calls_search and compares the two for every
-- sort and filter combination, for several people. One deliberate addition: calls with the same time AND the same Crocodial id on two
-- different connections are now ordered by connection as the last tie-break (it was undefined, so such a pair could swap between pages).
--
-- Safe to run twice; pasteable in the SQL editor. No data is touched. To go back: re-run the function from 20270402000100.
-- =============================================================================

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
  v_conn uuid := nullif(f ->> 'connectionId', '')::uuid;
  v_branch bigint := nullif(f ->> 'branchId', '')::bigint;
  v_division text := nullif(f ->> 'division', '');
  v_types text[] := case when jsonb_typeof(f -> 'callTypes') = 'array' then array(select jsonb_array_elements_text(f -> 'callTypes')) end;
  -- does the request filter or sort on something that belongs to the LEAD of a call (its tag, the tag's stage, its Crocodial status, whether
  -- it is linked)? Only then must every call of the period be joined to its lead before counting and sorting.
  v_by_lead boolean := v_tags is not null or v_stages is not null or v_statuses is not null or f ->> 'linked' is not null or coalesce(p_sort, '') in ('tagOrder', 'tagName');
  v_total integer;
  v_items jsonb;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  if v_to - v_from > interval '370 days' or v_to <= v_from then raise exception 'VALIDATION_ERROR: Choose a period of up to a year.' using errcode = '22023'; end if;
  if p_sort not in ('newest', 'oldest', 'longest', 'shortest', 'person', 'tagOrder', 'tagName') then
    raise exception 'VALIDATION_ERROR: Unknown sort.' using errcode = '22023';
  end if;
  if v_by_lead then
    with people as (
      -- every mapping (current or ended) of a person the caller may see: the same rule as every Crocodial screen
      select m.profile_id, m.connection_id, m.external_employee_id, m.effective_from, m.ended_at, p.full_name, m.department_id, m.branch_external_id, m.division
        from public.crocodial_employee_mappings m join public.profiles p on p.id = m.profile_id
       where m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
         and (v_people is null or m.profile_id = any (v_people))
         and (f ->> 'departmentId' is null or m.department_id::text = f ->> 'departmentId')
         and (v_conn is null or m.connection_id = v_conn)
         and (v_branch is null or m.branch_external_id = v_branch)
         and (v_division is null or m.division = v_division)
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
                 m.call_at desc, m.external_id desc, m.connection_id)
             from (select * from matched mm
                    order by
                      case when p_sort = 'oldest' then mm.call_at end asc,
                      case when p_sort = 'longest' then coalesce(mm.duration_seconds, 0) end desc,
                      case when p_sort = 'shortest' then coalesce(mm.duration_seconds, 0) end asc,
                      case when p_sort = 'person' then lower(mm.full_name) end asc,
                      case when p_sort = 'tagOrder' then mm.tag_sort end asc nulls last,
                      case when p_sort in ('tagOrder', 'tagName') then lower(mm.tag_label) end asc nulls last,
                      mm.call_at desc, mm.external_id desc, mm.connection_id
                   offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) m), '[]'::jsonb)
      into v_total, v_items;
  else
    with people as (
      -- every mapping (current or ended) of a person the caller may see: the same rule as every Crocodial screen
      select m.profile_id, m.connection_id, m.external_employee_id, m.effective_from, m.ended_at, p.full_name, m.department_id, m.branch_external_id, m.division
        from public.crocodial_employee_mappings m join public.profiles p on p.id = m.profile_id
       where m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
         and (v_people is null or m.profile_id = any (v_people))
         and (f ->> 'departmentId' is null or m.department_id::text = f ->> 'departmentId')
         and (v_conn is null or m.connection_id = v_conn)
         and (v_branch is null or m.branch_external_id = v_branch)
         and (v_division is null or m.division = v_division)
         and private.croc_can_view(m.profile_id, m.department_id, m.division)),
    -- the calls of those people in the period, with the filters that are about the call itself; no lead, link, customer or tag is read here
    base as (
      select x.connection_id, x.external_id, x.call_at, x.call_type, x.connected, x.duration_seconds, x.contact_name, x.phone_number, x.lead_ext,
             pe.profile_id, pe.full_name
        from people pe
        -- per person, through the index (connection, Crocodial user, call time): the work follows the calls of the period, not the size of
        -- the whole call table. OFFSET 0 keeps it that way (without it the planner reads every call ever stored and matches afterwards).
        cross join lateral (
          select c.connection_id, c.external_id, c.call_at, c.call_type, c.connected, c.duration_seconds, c.contact_name, c.phone_number, c.lead_ext
            from public.crocodial_ext_calls c
           where c.connection_id = pe.connection_id and c.called_by_ext = pe.external_employee_id
             and c.missing_since is null and c.call_at >= greatest(pe.effective_from, v_from) and c.call_at < least(coalesce(pe.ended_at, 'infinity'::timestamptz), v_to)
          offset 0) x
       where (v_types is null or x.call_type = any (v_types))
         and (f ->> 'connected' is null or (f ->> 'connected' = 'YES' and x.connected) or (f ->> 'connected' = 'NO' and x.connected = false)
              or (f ->> 'connected' = 'UNKNOWN' and x.connected is null))
         and (f ->> 'minSeconds' is null or coalesce(x.duration_seconds, 0) >= (f ->> 'minSeconds')::int)
         and (f ->> 'maxSeconds' is null or coalesce(x.duration_seconds, 0) <= (f ->> 'maxSeconds')::int)),
    -- the one page that is shown
    page as (
      select * from base b
       order by
         case when p_sort = 'oldest' then b.call_at end asc,
         case when p_sort = 'longest' then coalesce(b.duration_seconds, 0) end desc,
         case when p_sort = 'shortest' then coalesce(b.duration_seconds, 0) end asc,
         case when p_sort = 'person' then lower(b.full_name) end asc,
         b.call_at desc, b.external_id desc, b.connection_id
      offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100))
    select (select count(*) from base),
           coalesce((select jsonb_agg(jsonb_build_object(
               'id', m.connection_id || ':' || m.external_id, 'callAt', m.call_at, 'callType', m.call_type, 'connected', m.connected, 'durationSeconds', m.duration_seconds,
               'contactName', m.contact_name, 'phone', private.croc_mask(m.phone_number),
               'person', jsonb_build_object('id', m.profile_id, 'name', m.full_name),
               'linked', lk.customer_id is not null,
               -- the lead's name and id only for a lead the caller may open
               'lead', case when lk.customer_id is not null and private.can_access_customer(lk.customer_id) then jsonb_build_object('id', lk.customer_id, 'name', cu.name) end,
               'leadTag', case when cu.lead_tag_id is not null then jsonb_build_object('id', cu.lead_tag_id, 'label', t.label, 'colour', t.colour, 'stage', t.stage, 'retired', t.retired_at is not null) end,
               'crocodialStatus', coalesce(lk.external_status, el.status))
               order by
                 case when p_sort = 'oldest' then m.call_at end asc,
                 case when p_sort = 'longest' then coalesce(m.duration_seconds, 0) end desc,
                 case when p_sort = 'shortest' then coalesce(m.duration_seconds, 0) end asc,
                 case when p_sort = 'person' then lower(m.full_name) end asc,
                 m.call_at desc, m.external_id desc, m.connection_id)
             from page m
             -- the lead, its verified link, the CRM lead and its tag: looked up for the rows of the page only
             left join public.crocodial_ext_leads el on el.connection_id = m.connection_id and el.external_id = m.lead_ext
             left join public.crocodial_crm_lead_links lk on lk.connection_id = m.connection_id and lk.external_lead_id = m.lead_ext and lk.customer_id is not null
             left join public.customers cu on cu.id = lk.customer_id
             left join public.lead_tags t on t.id = cu.lead_tag_id), '[]'::jsonb)
      into v_total, v_items;
  end if;
  return jsonb_build_object('total', v_total, 'from', (v_from at time zone 'Asia/Kolkata')::date, 'to', ((v_to at time zone 'Asia/Kolkata')::date - 1), 'items', v_items);
end $$;
revoke all on function public.croc_calls_search(jsonb, text, integer, integer) from public, anon;
grant execute on function public.croc_calls_search(jsonb, text, integer, integer) to authenticated;
