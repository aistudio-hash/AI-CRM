-- =============================================================================
-- Demos from Crocodial: a lead a Telecaller marks "Demo scheduled" in Crocodial reaches their Team Lead's "Demos to assign" list; the
-- Team Lead assigns a Business Associate and a time, which creates the CRM demo (ba_demos). Completing it with the authorised person
-- attending pays the existing DEMO_COMPLETED split to the Business Associate and to the request's Telecaller (the Telecaller the lead was
-- assigned to in Crocodial when it was marked; the Team Lead may change it with a reason). Nothing is written to Crocodial: the Telecaller
-- is reminded to update the status there, and the request shows "Crocodial not updated yet" until a sync sees it. Pay never waits for it.
-- docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md, section 3. Run after 20270325000200. Additive; safe to run twice.
--
-- * crocodial_demo_statuses: which Crocodial status means DEMO_SCHEDULED / DEMO_DONE, per connection (Super Admin / managing CEO).
-- * crocodial_demo_requests: one per lead while OPEN or ASSIGNED; closed as COMPLETED / CANCELLED (from the demo) or DISMISSED (Team Lead).
--   A lead re-enters the queue only after a sync saw it leave "Demo scheduled" once its last request closed (so a cancelled demo whose
--   Crocodial status was never changed does not come straight back).
-- * croc_demo_scan(connection): run by the sync after the leads; also opens the backlog (leads already in "Demo scheduled") once.
-- * Who sees a request: the Telecaller (theirs), the Team Lead it is routed to and the Telecaller's direct Team Lead, the Business
--   Associate of its demo and their Team Lead, the Department Heads / CEO covering the department, the Super Admin.
-- * Who assigns or dismisses: the Team Lead it is routed to, the Telecaller's direct Team Lead, a Department Head covering the
--   department, the Super Admin.
--
-- Rollback: re-run private.ba_demos_incentives of 20270119000100, then
--   drop trigger if exists ba_demos_croc_request on public.ba_demos; drop table if exists public.crocodial_demo_requests, public.crocodial_demo_statuses;
--   and drop the croc_demo_* functions below. ba_demos rows created from requests stay (booked_via 'CROCODIAL').
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
create table if not exists public.crocodial_demo_statuses (
  connection_id uuid not null references public.crocodial_connections (id) on delete cascade,
  external_status text not null check (external_status = lower(btrim(external_status)) and length(external_status) between 1 and 80),
  role text not null check (role in ('DEMO_SCHEDULED', 'DEMO_DONE')),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (connection_id, external_status)
);
alter table public.crocodial_demo_statuses enable row level security;
revoke all on public.crocodial_demo_statuses from public, anon, authenticated;

create table if not exists public.crocodial_demo_requests (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.crocodial_connections (id) on delete cascade,
  lead_ext bigint not null,
  department_id uuid references public.departments (id) on delete set null,
  telecaller_ext bigint,
  telecaller_id uuid references public.profiles (id) on delete set null,       -- from Crocodial when first seen
  credited_telecaller_id uuid references public.profiles (id) on delete set null, -- who gets the Telecaller share (telecaller_id unless changed)
  override_reason text check (override_reason is null or length(override_reason) <= 300),
  override_by uuid references public.profiles (id) on delete set null,
  route_to uuid references public.profiles (id) on delete set null,             -- the Telecaller's direct Team Lead, else the Sales Department Head
  crocodial_status text,
  latest_remark text check (latest_remark is null or length(latest_remark) <= 2000),
  seen_at timestamptz not null default now(),
  backlog boolean not null default false,
  status text not null default 'OPEN' check (status in ('OPEN', 'ASSIGNED', 'COMPLETED', 'CANCELLED', 'DISMISSED')),
  customer_id uuid references public.customers (id) on delete set null,
  ba_demo_id uuid references public.ba_demos (id) on delete set null,
  assigned_by uuid references public.profiles (id) on delete set null,
  assigned_at timestamptz,
  closed_at timestamptz,
  close_reason text check (close_reason is null or length(close_reason) <= 300),
  crocodial_updated_at timestamptz,        -- a sync saw Crocodial updated after the request closed
  reminder_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists crocodial_demo_requests_one_active on public.crocodial_demo_requests (connection_id, lead_ext) where status in ('OPEN', 'ASSIGNED');
create unique index if not exists crocodial_demo_requests_demo on public.crocodial_demo_requests (ba_demo_id) where ba_demo_id is not null;
create index if not exists crocodial_demo_requests_lead on public.crocodial_demo_requests (connection_id, lead_ext, created_at desc);
create index if not exists crocodial_demo_requests_route on public.crocodial_demo_requests (route_to, status);
create index if not exists crocodial_demo_requests_dept on public.crocodial_demo_requests (department_id, status);
alter table public.crocodial_demo_requests enable row level security;
revoke all on public.crocodial_demo_requests from public, anon, authenticated;

-- demos created from a request
alter table public.ba_demos drop constraint if exists ba_demos_booked_via_check;
alter table public.ba_demos add constraint ba_demos_booked_via_check check (booked_via is null or booked_via in ('PIPELINE', 'BA', 'CROCODIAL'));

-- ---------------------------------------------------------------------------
-- 2. Which Crocodial status is which demo step (per connection)
-- ---------------------------------------------------------------------------
create or replace function public.croc_demo_status_set(p_connection uuid, p_status text, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_key text := lower(btrim(coalesce(p_status, '')));
  v_role text := nullif(upper(btrim(coalesce(p_role, ''))), '');
begin
  perform private.croc_require_manager(p_connection);
  if length(v_key) not between 1 and 80 then
    raise exception 'VALIDATION_ERROR: Choose a Crocodial status.' using errcode = '22023';
  end if;
  if v_role is not null and v_role not in ('DEMO_SCHEDULED', 'DEMO_DONE') then
    raise exception 'VALIDATION_ERROR: Choose "Demo scheduled" or "Demo done".' using errcode = '22023';
  end if;
  if v_role is null then
    delete from public.crocodial_demo_statuses where connection_id = p_connection and external_status = v_key;
  else
    insert into public.crocodial_demo_statuses (connection_id, external_status, role, updated_by, updated_at)
    values (p_connection, v_key, v_role, auth.uid(), now())
    on conflict (connection_id, external_status) do update set role = excluded.role, updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform private.write_audit('CROCODIAL_DEMO_STATUS_SET', 'crocodial_connection', p_connection, null, null,
    jsonb_build_object('status', v_key, 'role', v_role));
  return public.croc_demo_statuses(p_connection);
end $$;
revoke all on function public.croc_demo_status_set(uuid, text, text) from public, anon;
grant execute on function public.croc_demo_status_set(uuid, text, text) to authenticated;

-- the mapped demo statuses and every status seen on the account's leads (with counts), for the settings screen
create or replace function public.croc_demo_statuses(p_connection uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_manager(p_connection);
  return jsonb_build_object(
    'connectionId', p_connection,
    'mapped', coalesce((select jsonb_agg(jsonb_build_object('status', s.external_status, 'role', s.role) order by s.role, s.external_status)
                          from public.crocodial_demo_statuses s where s.connection_id = p_connection), '[]'::jsonb),
    'seen', coalesce((select jsonb_agg(jsonb_build_object('status', x.st, 'count', x.n) order by x.n desc)
                        from (select lower(btrim(l.status)) as st, count(*) as n from public.crocodial_ext_leads l
                               where l.connection_id = p_connection and l.missing_since is null and nullif(btrim(l.status), '') is not null
                               group by 1) x), '[]'::jsonb));
end $$;
revoke all on function public.croc_demo_statuses(uuid) from public, anon;
grant execute on function public.croc_demo_statuses(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The scan: open requests, keep them fresh, see Crocodial updated after a request closed
-- ---------------------------------------------------------------------------
create or replace function private.croc_demo_route(p_telecaller uuid, p_department uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(private.direct_lead_of(p_telecaller), case when p_department is not null then private.incentive_sales_head(p_department) end)
$$;
revoke all on function private.croc_demo_route(uuid, uuid) from public, anon, authenticated;

create or replace function public.croc_demo_scan(p_connection uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_fallback boolean;
  v_first boolean;
  v_opened integer := 0;
  v_cleared integer := 0;
  v_single_dept uuid;
  r record;
begin
  if not exists (select 1 from public.crocodial_demo_statuses s where s.connection_id = p_connection and s.role = 'DEMO_SCHEDULED') then
    return jsonb_build_object('opened', 0, 'cleared', 0, 'configured', false);
  end if;
  select c.lead_owner_fallback into v_fallback from public.crocodial_connections c where c.id = p_connection and c.enabled;
  if v_fallback is null then
    return jsonb_build_object('opened', 0, 'cleared', 0, 'configured', true, 'enabled', false);
  end if;
  -- the one Sales department of the connection, for a lead whose Telecaller is not mapped (several departments: none)
  select case when count(*) = 1 then min(l.department_id::text)::uuid end into v_single_dept
    from public.crocodial_department_links l where l.connection_id = p_connection and l.division = 'SALES' and l.enabled;
  v_first := not exists (select 1 from public.crocodial_demo_requests q where q.connection_id = p_connection);

  -- closed requests: Crocodial was updated (Demo done after a completed demo; out of "Demo scheduled" after a cancelled / dismissed one)
  update public.crocodial_demo_requests q set crocodial_updated_at = now(), updated_at = now()
    from public.crocodial_ext_leads l
   where q.connection_id = p_connection and l.connection_id = q.connection_id and l.external_id = q.lead_ext
     and q.status in ('COMPLETED', 'CANCELLED', 'DISMISSED') and q.crocodial_updated_at is null and l.missing_since is null
     and case when q.status = 'COMPLETED'
              then exists (select 1 from public.crocodial_demo_statuses s where s.connection_id = q.connection_id and s.role = 'DEMO_DONE'
                                                                          and s.external_status = lower(btrim(coalesce(l.status, ''))))
              else not exists (select 1 from public.crocodial_demo_statuses s where s.connection_id = q.connection_id and s.role = 'DEMO_SCHEDULED'
                                                                               and s.external_status = lower(btrim(coalesce(l.status, '')))) end;
  get diagnostics v_cleared = row_count;

  -- open requests: the latest remark and status
  update public.crocodial_demo_requests q set latest_remark = l.latest_remark, crocodial_status = l.status, updated_at = now()
    from public.crocodial_ext_leads l
   where q.connection_id = p_connection and l.connection_id = q.connection_id and l.external_id = q.lead_ext and q.status in ('OPEN', 'ASSIGNED')
     and (q.latest_remark, q.crocodial_status) is distinct from (l.latest_remark, l.status);

  -- new requests: leads in "Demo scheduled" with no active request, and either never requested or cleared since the last one closed
  for r in
    select l.external_id, l.status, l.latest_remark, coalesce(l.assigned_to_ext, case when v_fallback then l.created_by_ext end) as owner_ext
      from public.crocodial_ext_leads l
     where l.connection_id = p_connection and l.missing_since is null
       and exists (select 1 from public.crocodial_demo_statuses s where s.connection_id = p_connection and s.role = 'DEMO_SCHEDULED'
                                                                  and s.external_status = lower(btrim(coalesce(l.status, ''))))
       and not exists (select 1 from public.crocodial_demo_requests q where q.connection_id = p_connection and q.lead_ext = l.external_id
                                                                     and q.status in ('OPEN', 'ASSIGNED'))
       and coalesce((select q.crocodial_updated_at is not null from public.crocodial_demo_requests q
                       where q.connection_id = p_connection and q.lead_ext = l.external_id order by q.created_at desc limit 1), true)
  loop
    declare
      v_tc uuid := private.croc_person_at(p_connection, r.owner_ext, now());
      v_dept uuid;
    begin
      select m.department_id into v_dept from public.crocodial_employee_mappings m
       where m.connection_id = p_connection and m.external_employee_id = r.owner_ext and m.profile_id = v_tc and m.status = 'APPROVED'
       order by m.effective_from desc limit 1;
      v_dept := coalesce(v_dept, v_single_dept);
      insert into public.crocodial_demo_requests (connection_id, lead_ext, department_id, telecaller_ext, telecaller_id, credited_telecaller_id,
                                                  route_to, crocodial_status, latest_remark, backlog)
      values (p_connection, r.external_id, v_dept, r.owner_ext, v_tc, v_tc, private.croc_demo_route(v_tc, v_dept), r.status, r.latest_remark, v_first)
      on conflict do nothing;
      if found then v_opened := v_opened + 1; end if;
    end;
  end loop;

  -- one notice per Team Lead for what this scan opened
  if v_opened > 0 then
    insert into public.notifications (recipient_id, type, title, body, entity_type, data, priority)
    select q.route_to, 'CROCODIAL_DEMO_REQUESTS', 'Demos to assign',
           case when count(*) = 1 then '1 lead was marked "Demo scheduled" in Crocodial. Assign a Business Associate.'
                else count(*) || ' leads were marked "Demo scheduled" in Crocodial. Assign Business Associates.' end,
           'crocodial_demo_request', jsonb_build_object('count', count(*)), 'normal'
      from public.crocodial_demo_requests q
     where q.connection_id = p_connection and q.status = 'OPEN' and q.route_to is not null and q.created_at = now()   -- opened in this transaction
     group by q.route_to;
  end if;
  return jsonb_build_object('opened', v_opened, 'cleared', v_cleared, 'configured', true, 'enabled', true, 'backlog', v_first and v_opened > 0);
end $$;
revoke all on function public.croc_demo_scan(uuid) from public, anon, authenticated;
grant execute on function public.croc_demo_scan(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Who sees and who acts
-- ---------------------------------------------------------------------------
create or replace function private.croc_demo_can_act(q public.crocodial_demo_requests)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
       private.my_role() = 'SUPER_ADMIN'
    or q.route_to = auth.uid()
    or (private.my_role() = 'TEAM_HEAD' and private.direct_lead_of(coalesce(q.credited_telecaller_id, q.telecaller_id)) = auth.uid())
    or (private.my_role() = 'DEPARTMENT_HEAD' and q.department_id is not null
        and exists (select 1 from private.scopes_of(auth.uid()) s where s.department_id = q.department_id and (s.division is null or s.division = 'SALES'))))
$$;
revoke all on function private.croc_demo_can_act(public.crocodial_demo_requests) from public, anon, authenticated;

create or replace function private.croc_demo_can_see(q public.crocodial_demo_requests)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.croc_demo_can_act(q)
      or auth.uid() in (q.telecaller_id, q.credited_telecaller_id)
      or exists (select 1 from public.ba_demos d where d.id = q.ba_demo_id
                  and (d.assigned_to = auth.uid() or (private.my_role() = 'TEAM_HEAD' and private.direct_lead_of(d.assigned_to) = auth.uid())))
      or (private.my_role() = 'TEAM_HEAD' and private.direct_lead_of(q.telecaller_id) = auth.uid())
$$;
revoke all on function private.croc_demo_can_see(public.crocodial_demo_requests) from public, anon, authenticated;

create or replace function private.croc_demo_json(q public.crocodial_demo_requests)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', q.id, 'connectionId', q.connection_id, 'leadId', q.lead_ext, 'status', q.status, 'seenAt', q.seen_at, 'backlog', q.backlog,
    'lead', (select jsonb_build_object('name', l.name, 'company', l.company, 'city', l.city, 'email', l.email, 'products', l.products,
                                       'phone', case when length(regexp_replace(coalesce(l.phone_number, ''), '\D', '', 'g')) >= 4
                                                     then 'XXXXXX' || right(regexp_replace(l.phone_number, '\D', '', 'g'), 4) end,
                                       'crocodialStatus', l.status)
               from public.crocodial_ext_leads l where l.connection_id = q.connection_id and l.external_id = q.lead_ext),
    'latestRemark', q.latest_remark,
    'department', (select jsonb_build_object('id', d.id, 'name', d.name) from public.departments d where d.id = q.department_id),
    'telecaller', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = q.telecaller_id),
    'telecallerCrocodialId', q.telecaller_ext,
    'creditedTelecaller', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = q.credited_telecaller_id),
    'overrideReason', q.override_reason,
    'routedTo', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = q.route_to),
    'demo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status, 'mode', d.mode,
                                       'location', d.location, 'authorisedPersonAttended', d.authorised_person_attended,
                                       'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to))
               from public.ba_demos d where d.id = q.ba_demo_id),
    'customerId', q.customer_id,
    'assignedAt', q.assigned_at, 'closedAt', q.closed_at, 'closeReason', q.close_reason,
    'crocodialNotUpdated', q.status in ('COMPLETED', 'CANCELLED') and q.crocodial_updated_at is null,
    'crocodialUpdatedAt', q.crocodial_updated_at,
    'canAct', private.croc_demo_can_act(q))
$$;
revoke all on function private.croc_demo_json(public.crocodial_demo_requests) from public, anon, authenticated;

-- The list: tab OPEN | ASSIGNED | CLOSED | NOT_UPDATED | ALL, optional department; paged (newest first; open ones oldest first)
create or replace function public.croc_demo_requests(f jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tab text := upper(coalesce(nullif(f ->> 'tab', ''), 'OPEN'));
  v_dept uuid;
  v_page int;
  v_size int;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  begin
    v_dept := nullif(f ->> 'department', '')::uuid;
    v_page := greatest(coalesce(nullif(f ->> 'page', '')::int, 1), 1);
    v_size := least(greatest(coalesce(nullif(f ->> 'pageSize', '')::int, 25), 1), 100);
  exception when others then
    raise exception 'VALIDATION_ERROR: A filter has the wrong format.' using errcode = '22023';
  end;
  if v_tab not in ('OPEN', 'ASSIGNED', 'CLOSED', 'NOT_UPDATED', 'ALL') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = '22023';
  end if;
  return (
    with mine as (
      select q.* from public.crocodial_demo_requests q
       where (v_dept is null or q.department_id = v_dept) and private.croc_demo_can_see(q)
    ),
    hit as (
      select * from mine
       where case v_tab when 'OPEN' then status = 'OPEN' when 'ASSIGNED' then status = 'ASSIGNED'
                        when 'CLOSED' then status in ('COMPLETED', 'CANCELLED', 'DISMISSED')
                        when 'NOT_UPDATED' then status in ('COMPLETED', 'CANCELLED') and crocodial_updated_at is null
                        else true end
    ),
    ord as (
      select hit.*, row_number() over (order by case when v_tab = 'OPEN' then extract(epoch from seen_at) else -extract(epoch from coalesce(assigned_at, seen_at)) end, id) as rn
        from hit
    )
    select jsonb_build_object(
      'counts', jsonb_build_object('open', count(*) filter (where status = 'OPEN'), 'assigned', count(*) filter (where status = 'ASSIGNED'),
                                   'closed', count(*) filter (where status in ('COMPLETED', 'CANCELLED', 'DISMISSED')),
                                   'notUpdated', count(*) filter (where status in ('COMPLETED', 'CANCELLED') and crocodial_updated_at is null),
                                   'all', count(*)),
      'total', (select count(*) from hit), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(private.croc_demo_json(r) order by o.rn)
                           from ord o join public.crocodial_demo_requests r on r.id = o.id
                          where o.rn > (v_page - 1) * v_size and o.rn <= v_page * v_size), '[]'::jsonb))
      from mine
  );
end $$;
revoke all on function public.croc_demo_requests(jsonb) from public, anon;
grant execute on function public.croc_demo_requests(jsonb) to authenticated;

-- The Business Associates and Telecallers to choose from for a request (active, Sales of the request's department)
create or replace function public.croc_demo_request_options(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q public.crocodial_demo_requests;
begin
  select * into q from public.crocodial_demo_requests where id = p_id;
  if q.id is null or not private.croc_demo_can_act(q) then
    raise exception 'NOT_FOUND: Request not found.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'businessAssociates', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'teamName', t.name) order by p.full_name)
                                      from public.profiles p left join public.teams t on t.id = p.team_id
                                     where p.department_id = q.department_id and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and private.ba_eligible(p.id)), '[]'::jsonb),
    'telecallers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                               from public.profiles p
                              where p.department_id = q.department_id and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'TELECALLER'), '[]'::jsonb),
    'services', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.name) from public.crm_services s where s.is_active), '[]'::jsonb));
end $$;
revoke all on function public.croc_demo_request_options(uuid) from public, anon;
grant execute on function public.croc_demo_request_options(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Assign: the CRM client (linked, one phone match in the department, or created), the contact, the demo
-- ---------------------------------------------------------------------------
create or replace function public.croc_demo_request_assign(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.crocodial_demo_requests;
  l public.crocodial_ext_leads;
  c public.ba_contacts;
  d public.ba_demos;
  cu public.customers;
  ba public.profiles;
  v_ba uuid;
  v_tc uuid;
  v_start timestamptz;
  v_minutes integer;
  v_mode text := upper(coalesce(nullif(p ->> 'mode', ''), 'ONLINE'));
  v_location text := nullif(btrim(coalesce(p ->> 'location', '')), '');
  v_link text := nullif(btrim(coalesce(p ->> 'meetingLink', '')), '');
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_service text := nullif(btrim(coalesce(p ->> 'service', '')), '');
  v_reason text := nullif(btrim(coalesce(p ->> 'overrideReason', '')), '');
  v_customer uuid;
  v_cands uuid[];
  v_tag uuid;
  v_created boolean := false;
begin
  select * into q from public.crocodial_demo_requests where id = p_id for update;
  if q.id is null or not private.croc_demo_can_act(q) then
    raise exception 'NOT_FOUND: Request not found.' using errcode = 'P0002';
  end if;
  if q.status <> 'OPEN' then
    raise exception 'CONFLICT: This request was already handled.' using errcode = 'P0001';
  end if;
  begin
    v_ba := nullif(p ->> 'businessAssociate', '')::uuid;
    v_tc := coalesce(nullif(p ->> 'telecaller', '')::uuid, q.credited_telecaller_id);
    v_start := nullif(p ->> 'startsAt', '')::timestamptz;
    v_minutes := coalesce(nullif(p ->> 'durationMinutes', '')::int, 45);
  exception when others then
    raise exception 'VALIDATION_ERROR: A field has the wrong format.' using errcode = '22023';
  end;
  if v_ba is null then raise exception 'VALIDATION_ERROR: Choose a Business Associate.' using errcode = '22023'; end if;
  if v_start is null or v_start < now() - interval '5 minutes' then raise exception 'VALIDATION_ERROR: Choose a date and time in the future.' using errcode = '22023'; end if;
  if v_start > now() + interval '180 days' then raise exception 'VALIDATION_ERROR: Choose a date within 6 months.' using errcode = '22023'; end if;
  if v_minutes not between 15 and 240 then raise exception 'VALIDATION_ERROR: A demo lasts 15 minutes to 4 hours.' using errcode = '22023'; end if;
  if v_mode not in ('ONLINE', 'IN_PERSON') then raise exception 'VALIDATION_ERROR: Choose online or in person.' using errcode = '22023'; end if;
  if length(coalesce(v_location, '')) > 300 or length(coalesce(v_note, '')) > 1000 then
    raise exception 'VALIDATION_ERROR: The location or note is too long.' using errcode = '22023';
  end if;
  if v_link is not null and (v_link !~* '^https?://[^\s]+$' or length(v_link) > 500) then
    raise exception 'VALIDATION_ERROR: Enter a valid meeting link.' using errcode = '22023';
  end if;
  if v_service is not null and not exists (select 1 from public.crm_services s where s.code = v_service and s.is_active) then
    raise exception 'VALIDATION_ERROR: Choose a product.' using errcode = '22023';
  end if;
  select * into ba from public.profiles where id = v_ba;
  if ba.id is null or not private.ba_eligible(ba.id) or ba.sales_sub_role is distinct from 'BUSINESS_ASSOCIATE' or ba.department_id is distinct from q.department_id then
    raise exception 'VALIDATION_ERROR: Choose an active Business Associate of this department.' using errcode = '22023';
  end if;
  if v_tc is null then
    raise exception 'VALIDATION_ERROR: The Telecaller of this lead is not linked to a CRM person. Choose the Telecaller to credit.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles t where t.id = v_tc and t.status = 'ACTIVE' and t.department_id is not distinct from q.department_id) then
    raise exception 'VALIDATION_ERROR: Choose an active Telecaller of this department.' using errcode = '22023';
  end if;
  if v_tc is distinct from q.telecaller_id and (v_reason is null or length(v_reason) < 5) then
    raise exception 'VALIDATION_ERROR: Say why another Telecaller gets the credit.' using errcode = '22023';
  end if;
  if length(coalesce(v_reason, '')) > 300 then raise exception 'VALIDATION_ERROR: Keep the reason under 300 characters.' using errcode = '22023'; end if;

  select * into l from public.crocodial_ext_leads where connection_id = q.connection_id and external_id = q.lead_ext;
  if l.external_id is null then raise exception 'NOT_FOUND: The Crocodial lead is no longer there.' using errcode = 'P0002'; end if;

  -- the CRM client: the lead already linked, else one record of this department with the same phone, else a new lead (owned by the Telecaller)
  select k.customer_id into v_customer from public.crocodial_crm_lead_links k
   where k.connection_id = q.connection_id and k.external_lead_id = q.lead_ext and k.customer_id is not null;
  if v_customer is null and private.croc_phone_key(l.phone_number) is not null then
    select coalesce(array_agg(x.id), '{}') into v_cands
      from (select cu2.id from public.customers cu2
             where cu2.department_id = q.department_id and private.croc_phone_key(cu2.phone) = private.croc_phone_key(l.phone_number) limit 2) x;
    if cardinality(v_cands) = 1 then v_customer := v_cands[1]; end if;
  end if;
  if v_customer is null then
    perform set_config('app.suppress_lead_automations', 'on', true);
    v_tag := coalesce(private.lead_tag_seed('INTERESTED'), private.lead_tag_seed('NEW'));
    insert into public.customers (owner_id, lifecycle_stage, lead_tag_id, lead_status, name, company, phone, email, lead_source, call_status)
    values (v_tc, 'LEAD', v_tag, (select t.stage from public.lead_tags t where t.id = v_tag),
            left(coalesce(nullif(btrim(l.name), ''), nullif(btrim(l.company), ''), l.phone_number, 'Crocodial lead ' || l.external_id), 200),
            l.company, l.phone_number, l.email, 'Crocodial', 'INTERESTED')
    returning id into v_customer;
    insert into public.customer_activities (customer_id, actor_id, type, note)
    values (v_customer, auth.uid(), 'CROCODIAL_IMPORTED', 'Created from Crocodial lead ' || l.external_id || ' for a demo. No welcome message was sent.');
    perform set_config('app.suppress_lead_automations', '', true);
    v_created := true;
  end if;
  -- the Crocodial lead is linked to that client (a lead the import already linked keeps its link)
  insert into public.crocodial_crm_lead_links as k (connection_id, external_lead_id, customer_id, status, import_source, department_id,
                                                    external_owner_ext, external_owner_profile, applied_owner_id, external_status, last_external_update,
                                                    last_reconciled_at, last_applied_at)
  values (q.connection_id, q.lead_ext, v_customer, 'LINKED', case when v_created then 'CREATED' else 'MATCHED' end, q.department_id, q.telecaller_ext,
          q.telecaller_id, case when v_created then v_tc end, l.status, l.external_updated_at, now(), case when v_created then clock_timestamp() end)
  on conflict (connection_id, external_lead_id) do update set customer_id = excluded.customer_id, status = 'LINKED', import_source = excluded.import_source,
    applied_owner_id = coalesce(excluded.applied_owner_id, k.applied_owner_id), reason = null, updated_at = now()
    where k.customer_id is null;
  select * into cu from public.customers where id = v_customer;

  -- the client's contact with the Business Associate (one per client)
  select * into c from public.ba_contacts where lead_id = v_customer for update;
  if c.id is null then
    insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note)
    values (v_customer, ba.department_id, ba.team_id, v_tc, ba.id, auth.uid(), coalesce(v_note, left(q.latest_remark, 1000)))
    returning * into c;
    perform private.ba_event(c.id, 'ASSIGNED', format('Demo from Crocodial assigned by %s to %s.', (select full_name from public.profiles where id = auth.uid()), ba.full_name));
  elsif c.assigned_to <> ba.id then
    raise exception 'CONFLICT: This client is already with %. Choose them, or reassign the client first.', (select full_name from public.profiles where id = c.assigned_to)
      using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || ba.id::text));
  insert into public.ba_demos (contact_id, title, description, starts_at, ends_at, mode, location, meeting_link, assigned_to, created_by,
                               service_code, booked_by, booked_via, idempotency_key)
  values (c.id, left('Demo: ' || coalesce(nullif(btrim(cu.company), ''), cu.name), 200), coalesce(v_note, q.latest_remark), v_start,
          v_start + make_interval(mins => v_minutes), v_mode, coalesce(v_location, case when v_mode = 'ONLINE' then 'Online' end), v_link, ba.id, auth.uid(),
          v_service, auth.uid(), 'CROCODIAL', 'croc:' || q.id)
  returning * into d;
  perform private.ba_event(c.id, 'DEMO', format('Demo scheduled for %s (from Crocodial).', to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
  perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  update public.crocodial_demo_requests
     set status = 'ASSIGNED', customer_id = v_customer, ba_demo_id = d.id, assigned_by = auth.uid(), assigned_at = now(),
         credited_telecaller_id = v_tc,
         override_reason = case when v_tc is distinct from q.telecaller_id then v_reason end,
         override_by = case when v_tc is distinct from q.telecaller_id then auth.uid() end,
         updated_at = now()
   where id = q.id returning * into q;
  perform private.notify(ba.id, 'BA_DEMO_BOOKED', 'New demo assigned',
    format('%s at %s (from Crocodial).', coalesce(nullif(btrim(cu.company), ''), cu.name), to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM')),
    'ba_demo', d.id);
  perform private.notify(v_tc, 'CROCODIAL_DEMO_ASSIGNED', 'Your demo is booked',
    format('%s: %s will give the demo on %s.', coalesce(nullif(btrim(cu.company), ''), cu.name), ba.full_name, to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM')),
    'crocodial_demo_request', q.id);
  perform private.write_audit('CROCODIAL_DEMO_ASSIGNED', 'crocodial_demo_request', q.id, q.department_id, ba.team_id,
    jsonb_build_object('demo', d.id, 'ba', ba.id, 'customer', v_customer, 'customerCreated', v_created, 'telecaller', q.telecaller_id,
                       'creditedTelecaller', v_tc, 'overrideReason', q.override_reason, 'leadExt', q.lead_ext));
  return private.croc_demo_json(q);
end $$;
revoke all on function public.croc_demo_request_assign(uuid, jsonb) from public, anon;
grant execute on function public.croc_demo_request_assign(uuid, jsonb) to authenticated;

create or replace function public.croc_demo_request_dismiss(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.crocodial_demo_requests;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into q from public.crocodial_demo_requests where id = p_id for update;
  if q.id is null or not private.croc_demo_can_act(q) then
    raise exception 'NOT_FOUND: Request not found.' using errcode = 'P0002';
  end if;
  if q.status <> 'OPEN' then
    raise exception 'CONFLICT: Only an open request can be dismissed.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 5 or length(v_reason) > 300 then
    raise exception 'VALIDATION_ERROR: Say why (5 to 300 characters).' using errcode = '22023';
  end if;
  update public.crocodial_demo_requests set status = 'DISMISSED', closed_at = now(), close_reason = v_reason, updated_at = now()
   where id = q.id returning * into q;
  perform private.notify(coalesce(q.credited_telecaller_id, q.telecaller_id), 'CROCODIAL_DEMO_DISMISSED', 'Demo request dismissed',
    format('The demo request for %s was dismissed: %s. Update its status in Crocodial.',
           coalesce((select coalesce(nullif(btrim(l.company), ''), l.name) from public.crocodial_ext_leads l where l.connection_id = q.connection_id and l.external_id = q.lead_ext), 'the lead'),
           v_reason), 'crocodial_demo_request', q.id);
  perform private.write_audit('CROCODIAL_DEMO_DISMISSED', 'crocodial_demo_request', q.id, q.department_id, null, jsonb_build_object('reason', v_reason, 'leadExt', q.lead_ext));
  return private.croc_demo_json(q);
end $$;
revoke all on function public.croc_demo_request_dismiss(uuid, text) from public, anon;
grant execute on function public.croc_demo_request_dismiss(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The demo's outcome closes the request and reminds the Telecaller to update Crocodial
-- ---------------------------------------------------------------------------
create or replace function private.tg_ba_demos_croc_request()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  q public.crocodial_demo_requests;
  v_lead text;
begin
  if new.status not in ('COMPLETED', 'CANCELLED') or new.status is not distinct from old.status then
    return new;
  end if;
  select * into q from public.crocodial_demo_requests where ba_demo_id = new.id for update;
  if q.id is null or q.status <> 'ASSIGNED' then
    return new;
  end if;
  update public.crocodial_demo_requests set status = new.status, closed_at = now(), reminder_sent_at = now(), updated_at = now(),
         close_reason = case when new.status = 'CANCELLED' then 'The demo was cancelled.' else null end
   where id = q.id;
  select coalesce(nullif(btrim(l.name), ''), nullif(btrim(l.company), ''), 'the lead') into v_lead
    from public.crocodial_ext_leads l where l.connection_id = q.connection_id and l.external_id = q.lead_ext;
  insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, data, priority)
  select x, 'CROCODIAL_UPDATE_REMINDER', 'Update Crocodial',
         case when new.status = 'COMPLETED' then format('Mark %s as "Demo Done" in Crocodial. (Your incentive does not wait for this.)', coalesce(v_lead, 'the lead'))
              else format('The demo for %s was cancelled. Update its status in Crocodial.', coalesce(v_lead, 'the lead')) end,
         'crocodial_demo_request', q.id, jsonb_build_object('leadExt', q.lead_ext, 'outcome', new.status), 'normal'
    from (select distinct unnest(array[q.credited_telecaller_id, q.telecaller_id]) as x) r where x is not null;
  return new;
end $$;
revoke all on function private.tg_ba_demos_croc_request() from public, anon, authenticated;
drop trigger if exists ba_demos_croc_request on public.ba_demos;
create trigger ba_demos_croc_request after update of status on public.ba_demos for each row execute function private.tg_ba_demos_croc_request();

-- The demo incentive: the Telecaller share goes to the request's credited Telecaller (choice A) when the demo came from Crocodial; otherwise
-- to the contact's Telecaller exactly as before (20270119000100).
create or replace function private.ba_demos_incentives()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_ref text := 'DEMO:' || new.id;
  v_done boolean := new.status = 'COMPLETED' and new.authorised_person_attended;
  v_was boolean := tg_op = 'UPDATE' and old.status = 'COMPLETED' and old.authorised_person_attended;
  bc public.ba_contacts;
  v_tc uuid;
begin
  begin
    if v_done and not v_was then
      select * into bc from public.ba_contacts where id = new.contact_id;
      select q.credited_telecaller_id into v_tc from public.crocodial_demo_requests q where q.ba_demo_id = new.id;
      perform private.earn_event('DEMO_COMPLETED', v_ref, array[new.assigned_to, coalesce(v_tc, bc.telecaller_id)], bc.lead_id);
    elsif v_was and not v_done then
      perform private.reverse_event(v_ref);
    end if;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('INCENTIVE_ERROR', 'ba_demo', new.id, jsonb_build_object('error', left(sqlerrm, 300)));
  end;
  return new;
end $$;
revoke all on function private.ba_demos_incentives() from public, anon, authenticated;
