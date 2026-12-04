-- =============================================================================
-- Crocodial filters by Admin account, branch and division (Ashwini Rajput / Digitree Infotech request).
-- The Crocodial calls and the Leads list could be filtered by CRM department, team, person, tag, status and dates, but not by WHICH Crocodial
-- Admin account (connection), which Crocodial branch or which division (Sales / Support) the work came from. With several Admin accounts reading
-- different branches of the same department (Aarti: Whatsbox Sales, Ashwini: Whatsbox Support) that is needed. Additive, safe to run twice,
-- no table, policy or data change. Run after 20270401000100_crocodial_unified_departments.sql.
--
--   1. public.croc_filter_options(): the Admin account / branch / department / division combinations of the people the caller may see
--      (private.croc_can_view, the rule every Crocodial screen uses), with the number of mapped people. The filter's options; the dependent
--      dropdowns are built from these real rows only. Nothing is listed for a caller who may see no Crocodial people.
--   2. public.croc_calls_search: three new optional filter keys connectionId, branchId, division (the mapping's own connection, branch and
--      division, filtered before the page is cut). Everything else is unchanged.
--   3. Computed columns of customers for the Leads list: crocodial_connection (the Admin account that carries the lead) and crocodial_branch
--      (the branch of the Crocodial user who owns it, through the verified employee mapping). Answered only for a customer the caller can read.
-- =============================================================================

create or replace function private.lead_croc_ref(p_customer uuid, p_what text)
returns text language sql stable security definer set search_path = '' as $$
  select case p_what
           when 'connection' then l.connection_id::text
           else (select m.branch_external_id::text from public.crocodial_employee_mappings m
                  where m.connection_id = l.connection_id and m.external_employee_id = l.external_owner_ext
                    and m.status = 'APPROVED' and m.ended_at is null order by m.effective_from desc nulls last limit 1)
         end
    from public.crocodial_crm_lead_links l
   where l.customer_id = p_customer
   order by l.updated_at desc limit 1
$$;
revoke all on function private.lead_croc_ref(uuid, text) from public, anon;
grant execute on function private.lead_croc_ref(uuid, text) to authenticated, service_role;

create or replace function public.crocodial_connection(c public.customers)
returns uuid language sql stable set search_path = '' as $$
  select private.lead_croc_ref(c.id, 'connection')::uuid where exists (select 1 from public.customers x where x.id = c.id)
$$;
create or replace function public.crocodial_branch(c public.customers)
returns bigint language sql stable set search_path = '' as $$
  select private.lead_croc_ref(c.id, 'branch')::bigint where exists (select 1 from public.customers x where x.id = c.id)
$$;
revoke all on function public.crocodial_connection(public.customers), public.crocodial_branch(public.customers) from public, anon;
grant execute on function public.crocodial_connection(public.customers), public.crocodial_branch(public.customers) to authenticated, service_role;

create or replace function public.croc_filter_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'connectionId', x.connection_id, 'connection', x.connection_name,
             'branchId', x.branch_external_id, 'branch', x.branch_name,
             'departmentId', x.department_id, 'department', x.department_name,
             'division', x.division, 'people', x.people)
           order by x.connection_name, x.branch_name nulls last, x.department_name, x.division)
      from (select m.connection_id, c.name as connection_name, m.branch_external_id, b.name as branch_name,
                   m.department_id, d.name as department_name, m.division, count(distinct m.profile_id) as people
              from public.crocodial_employee_mappings m
              join public.crocodial_connections c on c.id = m.connection_id
              join public.departments d on d.id = m.department_id
              left join public.crocodial_ext_branches b on b.connection_id = m.connection_id and b.external_id = m.branch_external_id
             where m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
               and private.croc_can_view(m.profile_id, m.department_id, m.division)
             group by m.connection_id, c.name, m.branch_external_id, b.name, m.department_id, d.name, m.division) x), '[]'::jsonb);
end $$;
revoke all on function public.croc_filter_options() from public, anon;
grant execute on function public.croc_filter_options() to authenticated;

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
