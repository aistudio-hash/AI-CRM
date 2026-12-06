-- =============================================================================
-- Crocodial Leads page: croc_leads_v2(filters). Crocodial-style filters, status counts, sorting and paging over the whole set, scoped by
-- role. docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md, section 2. Run after 20270417000100. Read-only; safe to run twice.
-- croc_leads (20270116000400) stays as it is for the screens that still call it.
--
-- f (jsonb), every key optional:
--   scope: MINE | TEAM | DEPARTMENT | ALL (default MINE). TEAM: a Team Lead and the people they lead. DEPARTMENT: the departments a
--          Department Head (or a CEO) covers, through private.scopes_of. ALL: the Super Admin. A scope the caller may not use is refused.
--   profile: one person's leads (the caller must be allowed to see that person: private.croc_can_view); overrides scope.
--   department: narrow DEPARTMENT / ALL to one department.
--   search (name, phone digits, company, e-mail, city), status (exact Crocodial status), created: TODAY | YESTERDAY | 7D | 30D | THIS_MONTH |
--   ALL | CUSTOM (with from / to dates, India time), importBatch, product, called: ALL | CALLED | NOT_CALLED, source: ALL | IMPORT | DIRECT,
--   owner (a person id within the scope),
--   sort: name | status | calls | dealValue | lastActivity | created (default lastActivity), dir: asc | desc, page, pageSize (25 | 50 | 100).
-- A lead belongs to the Crocodial user it is assigned to; with the connection's lead_owner_fallback on, a lead with no assignee belongs
-- to its creator. Its CRM person is the live mapping of that user. Phone numbers are masked (last 4 digits).
-- =============================================================================
create or replace function public.croc_leads_v2(f jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_role text := private.my_role();
  v_scope text := upper(coalesce(nullif(f ->> 'scope', ''), 'MINE'));
  v_profile uuid;
  v_dept uuid;
  v_owner uuid;
  v_q text := nullif(btrim(coalesce(f ->> 'search', '')), '');
  v_digits text;
  v_status text := nullif(btrim(coalesce(f ->> 'status', '')), '');
  v_created text := upper(coalesce(nullif(f ->> 'created', ''), 'ALL'));
  v_from date;
  v_to date;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_import text := nullif(btrim(coalesce(f ->> 'importBatch', '')), '');
  v_product text := nullif(btrim(coalesce(f ->> 'product', '')), '');
  v_called text := upper(coalesce(nullif(f ->> 'called', ''), 'ALL'));
  v_source text := upper(coalesce(nullif(f ->> 'source', ''), 'ALL'));
  v_sort text := coalesce(nullif(f ->> 'sort', ''), 'lastActivity');
  v_desc boolean := lower(coalesce(f ->> 'dir', 'desc')) <> 'asc';
  v_size int;
  v_page int;
  v_scopes text[] := array['MINE'];
  v_result jsonb;
  v_owners jsonb;
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  begin
    v_profile := nullif(f ->> 'profile', '')::uuid;
    v_dept := nullif(f ->> 'department', '')::uuid;
    v_owner := nullif(f ->> 'owner', '')::uuid;
    v_from := nullif(f ->> 'from', '')::date;
    v_to := nullif(f ->> 'to', '')::date;
    v_size := coalesce(nullif(f ->> 'pageSize', '')::int, 25);
    v_page := greatest(coalesce(nullif(f ->> 'page', '')::int, 1), 1);
  exception when others then
    raise exception 'VALIDATION_ERROR: A filter has the wrong format.' using errcode = '22023';
  end;
  if v_size not in (25, 50, 100) then
    raise exception 'VALIDATION_ERROR: Show 25, 50 or 100 per page.' using errcode = '22023';
  end if;
  if v_scope not in ('MINE', 'TEAM', 'DEPARTMENT', 'ALL') or v_created not in ('TODAY', 'YESTERDAY', '7D', '30D', 'THIS_MONTH', 'ALL', 'CUSTOM')
     or v_called not in ('ALL', 'CALLED', 'NOT_CALLED') or v_source not in ('ALL', 'IMPORT', 'DIRECT')
     or v_sort not in ('name', 'status', 'calls', 'dealValue', 'lastActivity', 'created') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = '22023';
  end if;
  if (v_q is not null and length(v_q) > 100) or length(coalesce(v_status, '')) > 80 or length(coalesce(v_import, '')) > 80 or length(coalesce(v_product, '')) > 120 then
    raise exception 'VALIDATION_ERROR: A filter is too long.' using errcode = '22023';
  end if;
  if v_created = 'CUSTOM' and (v_from is null or v_to is null or v_to < v_from) then
    raise exception 'VALIDATION_ERROR: Choose a valid date range.' using errcode = '22023';
  end if;
  v_digits := regexp_replace(coalesce(v_q, ''), '\D', '', 'g');
  case v_created
    when 'TODAY' then v_from := v_today; v_to := v_today;
    when 'YESTERDAY' then v_from := v_today - 1; v_to := v_today - 1;
    when '7D' then v_from := v_today - 6; v_to := v_today;
    when '30D' then v_from := v_today - 29; v_to := v_today;
    when 'THIS_MONTH' then v_from := date_trunc('month', v_today)::date; v_to := v_today;
    when 'ALL' then v_from := null; v_to := null;
    else null;
  end case;

  if v_role = 'TEAM_HEAD' then v_scopes := array_append(v_scopes, 'TEAM'); end if;
  if v_role = 'DEPARTMENT_HEAD' and exists (select 1 from private.scopes_of(v_me)) then v_scopes := array_append(v_scopes, 'DEPARTMENT'); end if;
  if v_role = 'SUPER_ADMIN' then v_scopes := v_scopes || array['DEPARTMENT', 'ALL']; end if;
  if v_profile is null and not (v_scope = any (v_scopes)) then
    raise exception 'FORBIDDEN: You cannot see leads at that scope.' using errcode = '42501';
  end if;

  select jsonb_agg(jsonb_build_object('connection_id', m.connection_id, 'external_id', m.external_employee_id, 'profile_id', m.profile_id,
                                       'department_id', m.department_id)) into v_owners
    from public.crocodial_employee_mappings m
   where m.status = 'APPROVED' and private.croc_mapping_live(m)
     and (v_dept is null or m.department_id = v_dept)
     and (v_owner is null or m.profile_id = v_owner)
     and case
           when v_profile is not null then m.profile_id = v_profile and private.croc_can_view(m.profile_id, m.department_id, m.division)
           when v_scope = 'MINE' then m.profile_id = v_me
           when v_scope = 'TEAM' then (m.profile_id = v_me or (private.led_by(v_me, m.profile_id)
                                       and exists (select 1 from public.profiles p, public.profiles me where p.id = m.profile_id and me.id = v_me and p.team_id = me.team_id)))
           when v_scope = 'DEPARTMENT' then v_role = 'SUPER_ADMIN'
                or exists (select 1 from private.scopes_of(v_me) s where s.department_id = m.department_id and (s.division is null or s.division = m.division))
           else v_role = 'SUPER_ADMIN'
         end;

  if v_owners is null then
    if v_profile is not null and v_profile <> v_me and not private.croc_is_admin()
       and not exists (select 1 from public.crocodial_employee_mappings m where m.profile_id = v_profile and m.status = 'APPROVED'
                         and private.croc_can_view(m.profile_id, m.department_id, m.division)) then
      raise exception 'NOT_FOUND: Not found.' using errcode = 'P0002';
    end if;
    return jsonb_build_object('enabled', false, 'reason', 'NOT_ENABLED', 'scopes', to_jsonb(v_scopes), 'scope', v_scope);
  end if;

  with owners as (
    select * from jsonb_to_recordset(v_owners) as o(connection_id uuid, external_id bigint, profile_id uuid, department_id uuid)
  ),
  base as (
    select l.*, o.profile_id as owner_profile, o.department_id as owner_department,
           (l.assigned_to_ext is null) as owner_from_creator,
           (select count(*) from public.crocodial_ext_calls c where c.connection_id = l.connection_id and c.lead_ext = l.external_id and c.missing_since is null) as calls
      from public.crocodial_ext_leads l
      join public.crocodial_connections cn on cn.id = l.connection_id
      join owners o on o.connection_id = l.connection_id
                         and o.external_id = coalesce(l.assigned_to_ext, case when cn.lead_owner_fallback then l.created_by_ext end)
     where l.missing_since is null
  ),
  -- every filter but the status: the status chips count over this
  pre as (
    select * from base b
     where (v_q is null or b.name ilike '%' || v_q || '%' or b.company ilike '%' || v_q || '%' or b.email ilike '%' || v_q || '%'
            or b.city ilike '%' || v_q || '%'
            or (length(v_digits) >= 4 and regexp_replace(coalesce(b.phone_number, ''), '\D', '', 'g') like '%' || v_digits || '%'))
       and (v_from is null or (b.external_created_at at time zone 'Asia/Kolkata')::date >= v_from)
       and (v_to is null or (b.external_created_at at time zone 'Asia/Kolkata')::date <= v_to)
       and (v_import is null or b.import_batch_ext = v_import)
       and (v_product is null or b.products ilike '%' || v_product || '%')
       and (v_called = 'ALL' or (v_called = 'CALLED' and (coalesce(b.called, false) or b.calls > 0))
            or (v_called = 'NOT_CALLED' and not coalesce(b.called, false) and b.calls = 0))
       and (v_source = 'ALL' or (v_source = 'IMPORT' and b.import_batch_ext is not null) or (v_source = 'DIRECT' and b.import_batch_ext is null))
  ),
  hit as (
    select * from pre where v_status is null or lower(coalesce(status, '')) = lower(v_status)
  ),
  ord as (
    select hit.*, row_number() over (order by
        case when not v_desc then case v_sort when 'name' then lower(name) when 'status' then lower(status) end end asc nulls last,
        case when v_desc then case v_sort when 'name' then lower(name) when 'status' then lower(status) end end desc nulls last,
        case when not v_desc then case v_sort when 'calls' then calls::numeric when 'dealValue' then deal_value
                                              when 'lastActivity' then extract(epoch from coalesce(last_interaction_at, external_updated_at, external_created_at))
                                              when 'created' then extract(epoch from external_created_at) end end asc nulls last,
        case when v_desc then case v_sort when 'calls' then calls::numeric when 'dealValue' then deal_value
                                          when 'lastActivity' then extract(epoch from coalesce(last_interaction_at, external_updated_at, external_created_at))
                                          when 'created' then extract(epoch from external_created_at) end end desc nulls last,
        external_id desc) as rn
      from hit
  )
  select jsonb_build_object(
    'enabled', true,
    'scope', case when v_profile is not null then 'PERSON' else v_scope end,
    'scopes', to_jsonb(v_scopes),
    'person', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = v_profile),
    'total', (select count(*) from hit),
    'all', (select count(*) from base),
    'statusCounts', coalesce((select jsonb_agg(jsonb_build_object('status', s.status, 'count', s.n) order by s.n desc, s.status)
                                from (select coalesce(status, '') as status, count(*) as n from pre group by 1) s), '[]'::jsonb),
    'importBatches', coalesce((select jsonb_agg(x order by x) from (select distinct import_batch_ext as x from base where import_batch_ext is not null) q), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(x order by x) from (select distinct btrim(p) as x from base, unnest(string_to_array(products, ',')) p
                                                                 where products is not null and btrim(p) <> '') q), '[]'::jsonb),
    'owners', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                          from public.profiles p where p.id in (select profile_id from owners)), '[]'::jsonb),
    'page', v_page, 'pageSize', v_size, 'sort', v_sort, 'dir', case when v_desc then 'desc' else 'asc' end,
    'lastSyncAt', (select min(s.last_ok_at) from public.crocodial_sync_state s where s.resource = 'leads'
                    and s.connection_id in (select connection_id from owners)),
    'items', coalesce((select jsonb_agg(z order by rn) from (
        select h.rn, jsonb_build_object('id', h.external_id, 'connectionId', h.connection_id, 'name', h.name, 'company', h.company, 'city', h.city,
                 'email', h.email, 'status', h.status, 'source', h.source,
                 'phone', case when length(regexp_replace(coalesce(h.phone_number, ''), '\D', '', 'g')) >= 4
                               then 'XXXXXX' || right(regexp_replace(h.phone_number, '\D', '', 'g'), 4) end,
                 'called', coalesce(h.called, false) or h.calls > 0, 'calls', h.calls, 'remarkCount', h.remark_count, 'latestRemark', h.latest_remark,
                 'products', h.products, 'dealValue', h.deal_value, 'importBatch', h.import_batch_ext,
                 'nextFollowupAt', h.next_followup_at, 'followUpDue', h.next_followup_at < now(),
                 'lastActivityAt', coalesce(h.last_interaction_at, h.external_updated_at), 'createdAt', h.external_created_at,
                 'owner', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = h.owner_profile),
                 'crocodialOwner', coalesce(case when h.owner_from_creator then h.created_by_name else h.assigned_to_name end, ''),
                 'ownerFromCreator', h.owner_from_creator) as z
          from ord h
         where h.rn > (v_page - 1) * v_size and h.rn <= v_page * v_size) q), '[]'::jsonb)
  ) into v_result
    from (select 1) one;
  return v_result;
end $$;
revoke all on function public.croc_leads_v2(jsonb) from public, anon;
grant execute on function public.croc_leads_v2(jsonb) to authenticated, service_role;
