-- Sales Automation API: a read-only, key-authenticated feed of Sales leads, their owners, teams, departments and CEOs for an EXTERNAL application.
-- (docs/SALES_AUTOMATION_API.md, server/salesAutomation/*)
--
-- ADDITIVE ONLY. Three new tables and new functions. No existing table, column, policy, trigger or function is changed, and nothing is deleted.
-- Safe to run twice. Paste it as one script in the Supabase SQL editor. No temporary tables.
--
-- HOW IT IS SECURED (the database is the boundary, as everywhere else in this CRM):
--   * An integration is a row of sales_automation_integrations: a name, the SHA-256 hash of its secret key (the key itself is never stored and is shown
--     once, when a Managing Director creates it), a status, an optional expiry, a rate limit and a short LIST OF DEPARTMENTS. No department, no data:
--     there is no "all departments" setting. Whether the person-level e-mail address is shared is a per-integration switch, off by default.
--   * The tables are closed (row-level security on, no policy, no grant). Everything goes through functions.
--   * The READ functions (public.sales_automation_*) are SECURITY DEFINER with search_path '' and may be executed ONLY by the server (service_role):
--     revoked from public, anon and authenticated. Each one takes the key's hash and re-checks it on every call (known, ACTIVE, not expired), then derives
--     the departments from the database. Nothing about scope comes from the caller except OPTIONAL filters, and a filter can only narrow: a department
--     outside the integration's list is refused (FORBIDDEN), a lead outside it is "not found".
--   * Only leads OWNED BY A SALES TEAM (teams.division = 'SALES') of those departments are visible. Support ownership and Support departments are never
--     returned as lead ownership, and nothing here writes to customers, so revenue attribution (acquisition_*) is read, never changed.
--   * The MANAGEMENT functions (create / rotate / change / list) are callable by the Managing Director (Super Admin) only, as the signed-in person.
--   * Every call is written to sales_automation_audit (who, which endpoint, which filter NAMES, how many rows; never the key, never filter values).
--
-- WHAT IS RETURNED comes from the real tables: public.customers (a "lead" is a customer row at any lifecycle stage), profiles, teams, departments,
-- employee_personal_details (designation), department_function_owner / operations_head_departments (the CEO of a department's Sales side, through the
-- existing private.transfer_ceo_for), private.transfer_head_for (the Sales Department Head), private.direct_lead_of (a member's Team Lead),
-- tc_followups, crocodial_ext_followups / crocodial_ext_calls (through crocodial_crm_lead_links), meetings, ba_demos (through ba_contacts), email_messages,
-- lead_whatsapp_dispatches, lead_conversations, customer_activities, and audit_logs for the ownership history and for deleted leads. Missing data is
-- null or an empty list: nothing is invented.

-- =====================================================================================================================================
-- 1. Tables (closed: RLS on, no policy, no grant to anyone but the owner)
-- =====================================================================================================================================
create table if not exists public.sales_automation_integrations (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null check (length(btrim(name)) between 1 and 120),
  key_hash              text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint              text not null check (length(key_hint) = 4),
  status                text not null default 'ACTIVE' check (status in ('ACTIVE', 'DISABLED')),
  rate_limit_per_minute integer not null default 120 check (rate_limit_per_minute between 1 and 1200),
  share_employee_email  boolean not null default false,
  expires_at            timestamptz,
  created_by            uuid references public.profiles (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  key_rotated_at        timestamptz,
  last_used_at          timestamptz
);
create table if not exists public.sales_automation_integration_departments (
  integration_id uuid not null references public.sales_automation_integrations (id) on delete cascade,
  department_id  uuid not null references public.departments (id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (integration_id, department_id)
);
create index if not exists sales_automation_integration_departments_dept_idx on public.sales_automation_integration_departments (department_id);
create table if not exists public.sales_automation_audit (
  id             bigint generated always as identity primary key,
  integration_id uuid references public.sales_automation_integrations (id) on delete cascade,
  actor_id       uuid references public.profiles (id) on delete set null,
  action         text not null,
  endpoint       text,
  rows_returned  integer,
  detail         jsonb not null default '{}'::jsonb,
  request_id     text,
  ip             text,
  created_at     timestamptz not null default now()
);
create index if not exists sales_automation_audit_integration_idx on public.sales_automation_audit (integration_id, created_at desc);
create index if not exists sales_automation_audit_created_idx on public.sales_automation_audit (created_at desc);

alter table public.sales_automation_integrations enable row level security;
alter table public.sales_automation_integration_departments enable row level security;
alter table public.sales_automation_audit enable row level security;
revoke all on table public.sales_automation_integrations, public.sales_automation_integration_departments, public.sales_automation_audit from public, anon, authenticated;

-- The incremental feed orders by (updated_at, id): the trigger private.tg_customers_before_write sets updated_at := now() on every write, on the
-- database's clock. This index is what makes the keyset page cheap on a large table.
create index if not exists customers_updated_at_id_idx on public.customers (updated_at, id);

-- =====================================================================================================================================
-- 2. Private helpers (schema private is not exposed through the Data API)
-- =====================================================================================================================================
-- the business label of a person, from the stored role and flags (docs/engineering/BUSINESS_RULES.md §1)
create or replace function private.sa_role_label(p_role public.app_role, p_ops boolean, p_sub text)
returns text language sql immutable set search_path = '' as $$
  select case when p_role = 'SUPER_ADMIN' then 'MANAGING_DIRECTOR'
              when p_role = 'DEPARTMENT_HEAD' and p_ops then 'CEO'
              when p_role = 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD'
              when p_role = 'TEAM_HEAD' then 'TEAM_LEAD'
              when p_sub = 'TELECALLER' then 'TELECALLER'
              when p_sub = 'BUSINESS_ASSOCIATE' then 'BUSINESS_ASSOCIATE'
              else 'SALES_EXECUTIVE' end
$$;

-- the integration for a key hash: known, ACTIVE and not expired, else nothing
create or replace function private.sa_integration(p_key_hash text)
returns public.sales_automation_integrations language sql stable security definer set search_path = '' as $$
  select i.* from public.sales_automation_integrations i
   where i.key_hash = p_key_hash and i.status = 'ACTIVE' and (i.expires_at is null or i.expires_at > now())
$$;

create or replace function private.sa_require(p_key_hash text)
returns public.sales_automation_integrations language plpgsql stable security definer set search_path = '' as $$
declare v public.sales_automation_integrations;
begin
  v := private.sa_integration(coalesce(p_key_hash, ''));
  if v.id is null then raise exception 'UNAUTHENTICATED: The integration key is not valid.' using errcode = '28000'; end if;
  return v;
end $$;

-- the departments an integration may read: its list, limited to departments that still have a Sales team
create or replace function private.sa_scope(p_integration uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.department_id order by x.department_id), '{}'::uuid[])
    from public.sales_automation_integration_departments x
   where x.integration_id = p_integration
     and exists (select 1 from public.teams t where t.department_id = x.department_id and t.division = 'SALES')
$$;

create or replace function private.sa_log(p_integration uuid, p_action text, p_endpoint text, p_rows integer, p_filters jsonb, p_meta jsonb)
returns void language sql volatile security definer set search_path = '' as $$
  insert into public.sales_automation_audit (integration_id, action, endpoint, rows_returned, detail, request_id, ip)
  values (p_integration, p_action, left(p_endpoint, 80), p_rows,
          jsonb_build_object('filters', coalesce((select jsonb_agg(k order by k) from jsonb_object_keys(coalesce(p_filters, '{}'::jsonb)) k), '[]'::jsonb)),
          left(p_meta ->> 'request_id', 80), left(p_meta ->> 'ip', 64))
$$;

-- a member's Team Lead (a Team Lead is their own lead); a head with no team has none
create or replace function private.sa_team_lead(p_id uuid, p_role public.app_role)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when p_role = 'TEAM_HEAD' then p_id when p_role = 'TEAM_MEMBER' then private.direct_lead_of(p_id) end
$$;

-- ---- the WHERE fragment (after the scope) for the lead filters. Every value is validated, then written with %L (quoted literal), never concatenated raw.
create or replace function private.sa_lead_filter(p_scope uuid[], p_f jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_depts uuid[] := p_scope;
  v_w text := '';
  v_txt text;
  v_id uuid;
  v_ts timestamptz;
  v_owners uuid[];
  v_digits text;
begin
  v_txt := nullif(btrim(p_f ->> 'department_id'), '');
  if v_txt is not null then
    v_id := v_txt::uuid;
    if not (v_id = any (p_scope)) then
      raise exception 'FORBIDDEN: This integration is not allowed to read that department.' using errcode = '42501';
    end if;
    v_depts := array[v_id];
  end if;
  v_txt := nullif(btrim(p_f ->> 'department_name'), '');
  if v_txt is not null then
    v_depts := coalesce((select array_agg(d.id) from public.departments d where d.id = any (v_depts) and lower(d.name) = lower(v_txt)), '{}'::uuid[]);
  end if;
  v_txt := nullif(btrim(p_f ->> 'ceo_id'), '');
  if v_txt is not null then
    v_id := v_txt::uuid;
    v_depts := coalesce((select array_agg(d) from unnest(v_depts) d where private.transfer_ceo_for(d, 'SALES') = v_id), '{}'::uuid[]);
  end if;
  v_w := format(' and c.department_id = any (%L::uuid[])', v_depts);

  v_txt := nullif(btrim(p_f ->> 'employee_id'), '');
  if v_txt is not null then v_w := v_w || format(' and c.owner_id = %L::uuid', v_txt::uuid); end if;
  v_txt := nullif(btrim(p_f ->> 'team_id'), '');
  if v_txt is not null then v_w := v_w || format(' and c.team_id = %L::uuid', v_txt::uuid); end if;
  v_txt := nullif(btrim(p_f ->> 'team_lead_id'), '');
  if v_txt is not null then
    v_id := v_txt::uuid;
    -- the Team Lead's own leads and those of the members whose direct lead they are
    select coalesce(array_agg(x.id), '{}'::uuid[]) into v_owners from (
      select l.id from public.profiles l where l.id = v_id and l.role = 'TEAM_HEAD'
      union
      select m.id from public.profiles m where m.role = 'TEAM_MEMBER' and m.team_id = (select l.team_id from public.profiles l where l.id = v_id)
         and private.direct_lead_of(m.id) = v_id) x;
    v_w := v_w || format(' and c.owner_id = any (%L::uuid[])', v_owners);
  end if;

  v_txt := nullif(btrim(p_f ->> 'lead_status'), '');
  if v_txt is not null then
    if v_txt not in ('NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY') then raise exception 'VALIDATION_ERROR: lead_status must be NEW, CONTACTED, INTERESTED or READY_TO_BUY.'; end if;
    v_w := v_w || format(' and c.lead_status = %L', v_txt);
  end if;
  v_txt := nullif(btrim(p_f ->> 'lifecycle_stage'), '');
  if v_txt is not null then
    if v_txt not in ('LEAD', 'POTENTIAL', 'ONBOARDING', 'CUSTOMER', 'LOST') then raise exception 'VALIDATION_ERROR: lifecycle_stage must be LEAD, POTENTIAL, ONBOARDING, CUSTOMER or LOST.'; end if;
    v_w := v_w || format(' and c.lifecycle_stage = %L', v_txt);
  end if;
  v_txt := nullif(btrim(p_f ->> 'lead_source'), '');
  if v_txt is not null then v_w := v_w || format(' and lower(c.lead_source) = lower(%L)', left(v_txt, 60)); end if;

  v_txt := nullif(btrim(p_f ->> 'created_from'), '');
  if v_txt is not null then v_ts := v_txt::timestamptz; v_w := v_w || format(' and c.created_at >= %L::timestamptz', v_ts); end if;
  v_txt := nullif(btrim(p_f ->> 'created_to'), '');
  if v_txt is not null then v_ts := v_txt::timestamptz; v_w := v_w || format(' and c.created_at <= %L::timestamptz', v_ts); end if;
  v_txt := nullif(btrim(p_f ->> 'updated_since'), '');
  if v_txt is not null then v_ts := v_txt::timestamptz; v_w := v_w || format(' and c.updated_at >= %L::timestamptz', v_ts); end if;
  v_txt := nullif(btrim(p_f ->> 'follow_up_from'), '');
  if v_txt is not null then v_ts := v_txt::timestamptz; v_w := v_w || format(' and c.next_follow_up_at >= %L::timestamptz', v_ts); end if;
  v_txt := nullif(btrim(p_f ->> 'follow_up_to'), '');
  if v_txt is not null then v_ts := v_txt::timestamptz; v_w := v_w || format(' and c.next_follow_up_at <= %L::timestamptz', v_ts); end if;

  v_txt := nullif(btrim(p_f ->> 'search'), '');
  if v_txt is not null then
    v_txt := left(v_txt, 100);
    v_digits := regexp_replace(v_txt, '\D', '', 'g');
    v_w := v_w || format(' and (c.search_text like %L', '%' || replace(replace(replace(lower(v_txt), '\', '\\'), '%', '\%'), '_', '\_') || '%');
    if length(v_digits) >= 4 then v_w := v_w || format(' or private.search_digits(c.phone) like %L', '%' || v_digits || '%'); end if;
    v_w := v_w || ')';
  end if;
  return v_w;
end $$;

-- =====================================================================================================================================
-- 3. The lead builder: ids in, JSON out, in the order of the ids. One set-based query for the whole page: no query per lead.
-- =====================================================================================================================================
create or replace function private.sa_build_leads(p_int public.sales_automation_integrations, p_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  with ids as (select i.id, i.n from unnest(p_ids) with ordinality as i(id, n)),
  c as (select c.*, ids.n from public.customers c join ids on ids.id = c.id),
  dept as (
    -- the Sales Department Head and the Sales CEO of each department on the page: one resolution per department, not per lead
    select d.id, d.name, private.transfer_head_for(d.id, 'SALES') as head_id, private.transfer_ceo_for(d.id, 'SALES') as ceo_id
      from public.departments d where d.id in (select c.department_id from c)),
  own as (
    select p.id, p.full_name, p.email, p.role, p.is_operations_head, p.sales_sub_role, p.status,
           coalesce(nullif(btrim(e.designation), ''), nullif(btrim(p."position"), '')) as designation,
           private.sa_team_lead(p.id, p.role) as lead_id
      from public.profiles p left join public.employee_personal_details e on e.profile_id = p.id
     where p.id in (select c.owner_id from c)),
  people as (
    select p.id, p.full_name from public.profiles p
     where p.id in (select head_id from dept union select ceo_id from dept union select lead_id from own union select acquired_by from c)),
  team as (select t.id, t.name from public.teams t where t.id in (select c.team_id from c)),
  acq_dept as (select d.id, d.name from public.departments d where d.id in (select acquisition_department_id from c))
  select coalesce(jsonb_agg(x.obj order by x.n), '[]'::jsonb) from (
    select c.n, jsonb_build_object(
      'lead_id', c.id,
      'lead_code', c.customer_code,
      'lead_name', c.name,
      'company_name', c.company,
      'email', c.email,
      'phone', c.phone,
      'alternate_phone', nullif(c.whatsapp, c.phone),
      'location', c.city,
      'city', c.city,
      'country', c.country,
      'address', c.address,
      'lead_source', c.lead_source,
      'lead_category', c.business_category,
      'channel', c.channel,
      'service_interest', c.service_interest,
      'lead_status', c.lead_status,
      'lifecycle_stage', c.lifecycle_stage,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'ownership', jsonb_build_object(
        'employee_id', o.id,
        'employee_name', o.full_name,
        'employee_email', case when p_int.share_employee_email then o.email end,
        'employee_designation', o.designation,
        'employee_role', private.sa_role_label(o.role, o.is_operations_head, o.sales_sub_role),
        'employee_status', o.status,
        'team_id', c.team_id,
        'team_name', tm.name,
        'team_lead_id', o.lead_id,
        'team_lead_name', tl.full_name,
        'department_id', c.department_id,
        'department_name', d.name,
        'department_head_id', d.head_id,
        'department_head_name', dh.full_name,
        'ceo_id', d.ceo_id,
        'ceo_name', ceo.full_name),
      'acquisition', jsonb_build_object(
        'acquired_by_id', c.acquired_by,
        'acquired_by_name', aq.full_name,
        'department_id', c.acquisition_department_id,
        'department_name', ad.name,
        'division', c.acquisition_division),
      'follow_up', jsonb_build_object(
        'next_follow_up_at', c.next_follow_up_at,
        'last_follow_up_at', greatest(tc.last_done, cf.last_done),
        'status', case when c.next_follow_up_at is not null then (case when c.next_follow_up_at < now() then 'OVERDUE' else 'SCHEDULED' end)
                       when coalesce(tc.n, 0) + coalesce(cf.n, 0) > 0 and greatest(tc.last_done, cf.last_done) is not null then 'COMPLETED'
                       else 'NONE' end,
        'remarks', cf.last_note,
        'last_outcome', tc.last_outcome,
        'count', coalesce(tc.n, 0) + coalesce(cf.n, 0),
        'next_action', na.obj,
        'priority', c.lead_temperature,
        'call_status', c.call_status),
      'activity_summary', jsonb_build_object(
        'calls_made', coalesce(cl.n, 0),
        'calls_connected', coalesce(cl.connected, 0),
        'meetings_scheduled', coalesce(mt.scheduled, 0),
        'demonstrations_scheduled', coalesce(dm.scheduled, 0),
        'demonstrations_completed', coalesce(dm.completed, 0),
        'emails_sent', coalesce(em.n, 0),
        'whatsapp_messages_sent', coalesce(wa.n, 0),
        'notes', coalesce(nt.n, 0),
        'last_note', nt.last_note,
        'last_note_at', nt.last_at,
        'last_activity_at', greatest(cl.last_at, mt.last_at, dm.last_at, em.last_at, wa.last_at, nt.last_at, ca.last_at, cf.last_touch, tc.last_touch)),
      'deleted', false) as obj
    from c
    join dept d on d.id = c.department_id
    left join own o on o.id = c.owner_id
    left join team tm on tm.id = c.team_id
    left join people tl on tl.id = o.lead_id
    left join people dh on dh.id = d.head_id
    left join people ceo on ceo.id = d.ceo_id
    left join people aq on aq.id = c.acquired_by
    left join acq_dept ad on ad.id = c.acquisition_department_id
    left join lateral (select count(*)::int as n, max(f.completed_at) filter (where f.status = 'DONE') as last_done,
                              (array_agg(f.last_outcome order by f.created_at desc))[1] as last_outcome, max(f.updated_at) as last_touch
                         from public.tc_followups f where f.customer_id = c.id) tc on true
    left join lateral (select count(*)::int as n, max(f.completed_at) filter (where f.done) as last_done,
                              (array_agg(nullif(btrim(f.note), '') order by coalesce(f.external_updated_at, f.first_seen_at) desc) filter (where nullif(btrim(f.note), '') is not null))[1] as last_note,
                              max(coalesce(f.external_updated_at, f.first_seen_at)) as last_touch
                         from public.crocodial_crm_lead_links l
                         join public.crocodial_ext_followups f on f.connection_id = l.connection_id and f.lead_ext = l.external_lead_id and f.missing_since is null
                        where l.customer_id = c.id) cf on true
    left join lateral (select count(*)::int as n, count(*) filter (where k.connected)::int as connected, max(k.call_at) as last_at
                         from public.crocodial_crm_lead_links l
                         join public.crocodial_ext_calls k on k.connection_id = l.connection_id and k.lead_ext = l.external_lead_id and k.missing_since is null
                        where l.customer_id = c.id) cl on true
    left join lateral (select count(*) filter (where m.kind in ('APPOINTMENT', 'MEETING', 'CLIENT_MEETING') and m.status in ('SCHEDULED', 'COMPLETED'))::int as scheduled,
                              max(m.starts_at) filter (where m.status in ('SCHEDULED', 'COMPLETED')) as last_at
                         from public.meetings m where m.customer_id = c.id) mt on true
    left join lateral (select count(*) filter (where b.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED'))::int as scheduled,
                              count(*) filter (where b.status = 'COMPLETED')::int as completed,
                              max(b.starts_at) filter (where b.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED')) as last_at
                         from public.ba_contacts bc join public.ba_demos b on b.contact_id = bc.id where bc.lead_id = c.id) dm on true
    left join lateral (select count(*) filter (where e.status in ('ACCEPTED', 'DELIVERY_CONFIRMED'))::int as n, max(e.created_at) as last_at
                         from public.email_messages e where e.customer_id = c.id) em on true
    left join lateral (select count(*) filter (where w.status in ('ACCEPTED', 'DELIVERED', 'READ'))::int as n, max(w.created_at) as last_at
                         from public.lead_whatsapp_dispatches w where w.customer_id = c.id) wa on true
    left join lateral (select count(*)::int as n, max(v.occurred_at) as last_at,
                              (array_agg(v.note order by v.occurred_at desc, v.created_at desc))[1] as last_note
                         from public.lead_conversations v where v.customer_id = c.id) nt on true
    left join lateral (select max(a.occurred_at) as last_at from public.customer_activities a where a.customer_id = c.id) ca on true
    left join lateral (
      -- the next scheduled thing: the lead's follow-up date, a Crocodial follow-up, an upcoming meeting or demonstration (earliest wins)
      select jsonb_build_object('type', q.type, 'at', q.at, 'note', q.note) as obj from (
        select 'FOLLOW_UP'::text as type, c.next_follow_up_at as at, null::text as note where c.next_follow_up_at is not null
        union all select 'FOLLOW_UP', f.scheduled_at, nullif(btrim(f.note), '')
          from public.crocodial_crm_lead_links l join public.crocodial_ext_followups f on f.connection_id = l.connection_id and f.lead_ext = l.external_lead_id
         where l.customer_id = c.id and not f.done and f.missing_since is null and f.scheduled_at >= now()
        union all select case when m.kind = 'DEMO' then 'DEMONSTRATION' else 'MEETING' end, m.starts_at, m.title
          from public.meetings m where m.customer_id = c.id and m.status = 'SCHEDULED' and m.starts_at >= now()
        union all select 'DEMONSTRATION', b.starts_at, b.title
          from public.ba_contacts bc join public.ba_demos b on b.contact_id = bc.id
         where bc.lead_id = c.id and b.status in ('SCHEDULED', 'RESCHEDULED') and b.starts_at >= now()
      ) q order by q.at limit 1) na on true
  ) x
$$;

-- =====================================================================================================================================
-- 4. Public read functions: the server only (service_role)
-- =====================================================================================================================================
-- 4.1 sign-in check, used before the rate limit: null when the key is unknown / disabled / expired. Marks last_used_at at most once a minute.
create or replace function public.sales_automation_authenticate(p_key_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v public.sales_automation_integrations;
begin
  v := private.sa_integration(coalesce(p_key_hash, ''));
  if v.id is null then return null; end if;
  if v.last_used_at is null or v.last_used_at < now() - interval '1 minute' then
    update public.sales_automation_integrations set last_used_at = now() where id = v.id;
  end if;
  return jsonb_build_object('id', v.id, 'name', v.name, 'rate_limit_per_minute', v.rate_limit_per_minute, 'departments', to_jsonb(private.sa_scope(v.id)));
end $$;

-- 4.2 leads, oldest first by creation (created_at never changes, so a page does not shift when a lead is edited), with a total
create or replace function public.sales_automation_leads(p_key_hash text, p_filters jsonb default '{}'::jsonb, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_where text;
  v_page integer;
  v_limit integer;
  v_total bigint;
  v_ids uuid[];
  v_items jsonb;
begin
  v := private.sa_require(p_key_hash);
  v_scope := private.sa_scope(v.id);
  v_page := greatest(coalesce((p_filters ->> 'page')::integer, 1), 1);
  v_limit := least(greatest(coalesce((p_filters ->> 'limit')::integer, 50), 1), 100);
  v_where := private.sa_lead_filter(v_scope, p_filters);
  execute 'select count(*) from public.customers c join public.teams t on t.id = c.team_id and t.division = ''SALES'' where true' || v_where into v_total;
  execute format('select coalesce(array_agg(x.id order by x.created_at, x.id), ''{}''::uuid[]) from (select c.id, c.created_at from public.customers c '
                 'join public.teams t on t.id = c.team_id and t.division = ''SALES'' where true %s order by c.created_at, c.id offset %s limit %s) x',
                 v_where, (v_page - 1) * v_limit, v_limit) into v_ids;
  v_items := private.sa_build_leads(v, v_ids);
  perform private.sa_log(v.id, 'READ', 'leads', jsonb_array_length(v_items), p_filters, p_meta);
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'limit', v_limit, 'has_more', (v_page::bigint * v_limit) < v_total);
end $$;

-- 4.3 one lead, with the latest activities, its follow-ups and the ownership history. A lead outside the scope is "not found".
create or replace function private.sa_activities(p_lead uuid, p_kind text, p_limit integer, p_offset integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  with a as (
    select 'note:' || v.id::text as activity_id, 'NOTE'::text as kind, v.occurred_at as at, v.created_by as actor, v.source as subtype, v.note as note,
           jsonb_build_object('edited_at', v.edited_at) as detail
      from public.lead_conversations v where v.customer_id = p_lead
    union all
    select 'crm:' || x.id::text, 'CRM_EVENT', x.occurred_at, x.actor_id, x.type, x.note, '{}'::jsonb
      from public.customer_activities x where x.customer_id = p_lead
    union all
    select 'call:' || k.connection_id::text || ':' || k.external_id::text, 'CALL', k.call_at, private.croc_person_at(k.connection_id, k.called_by_ext, k.call_at), k.call_type, null::text,
           jsonb_build_object('duration_seconds', k.duration_seconds, 'connected', k.connected)
      from public.crocodial_crm_lead_links l join public.crocodial_ext_calls k on k.connection_id = l.connection_id and k.lead_ext = l.external_lead_id and k.missing_since is null
     where l.customer_id = p_lead
    union all
    select 'meeting:' || m.id::text, case when m.kind = 'DEMO' then 'DEMONSTRATION' else 'MEETING' end, m.starts_at, m.host_id, m.status, m.title,
           jsonb_build_object('kind', m.kind, 'mode', m.mode, 'ends_at', m.ends_at)
      from public.meetings m where m.customer_id = p_lead and m.kind in ('APPOINTMENT', 'DEMO', 'MEETING', 'CLIENT_MEETING')
    union all
    select 'demo:' || b.id::text, 'DEMONSTRATION', b.starts_at, b.assigned_to, b.status, b.title,
           jsonb_build_object('mode', b.mode, 'ends_at', b.ends_at, 'attended', b.authorised_person_attended)
      from public.ba_contacts bc join public.ba_demos b on b.contact_id = bc.id where bc.lead_id = p_lead
    union all
    select 'email:' || e.id::text, 'EMAIL', coalesce(e.accepted_at, e.submitted_at, e.created_at), e.profile_id, e.status, e.template,
           jsonb_build_object('category', e.category)
      from public.email_messages e where e.customer_id = p_lead
    union all
    select 'whatsapp:' || w.id::text, 'WHATSAPP', coalesce(w.delivered_at, w.accepted_at, w.created_at), w.requested_by, w.status, null::text, '{}'::jsonb
      from public.lead_whatsapp_dispatches w where w.customer_id = p_lead and w.status <> 'DRY_RUN'
    union all
    select 'followup:' || f.id::text, 'FOLLOW_UP', coalesce(f.completed_at, f.due_at, f.created_at), coalesce(f.completed_by, f.assigned_to), f.status, f.reason,
           jsonb_build_object('due_at', f.due_at, 'completed_at', f.completed_at, 'outcome', f.last_outcome)
      from public.tc_followups f where f.customer_id = p_lead
    union all
    select 'followup:crm:' || f.connection_id::text || ':' || f.external_id::text, 'FOLLOW_UP', coalesce(f.completed_at, f.scheduled_at, f.external_created_at),
           private.croc_person_at(f.connection_id, f.created_by_ext, coalesce(f.external_created_at, f.scheduled_at)), case when f.done then 'DONE' else 'OPEN' end, nullif(btrim(f.note), ''),
           jsonb_build_object('scheduled_at', f.scheduled_at, 'completed_at', f.completed_at)
      from public.crocodial_crm_lead_links l join public.crocodial_ext_followups f on f.connection_id = l.connection_id and f.lead_ext = l.external_lead_id and f.missing_since is null
     where l.customer_id = p_lead
  ), f as (select * from a where p_kind is null or a.kind = p_kind),
  pg as (select * from f order by f.at desc nulls last, f.activity_id desc offset p_offset limit p_limit)
  select jsonb_build_object(
    'total', (select count(*) from f),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'activity_id', pg.activity_id, 'type', pg.kind, 'subtype', pg.subtype, 'occurred_at', pg.at, 'note', pg.note, 'detail', pg.detail,
        'owner', case when pg.actor is null then null else jsonb_build_object('employee_id', pg.actor, 'employee_name', (select p.full_name from public.profiles p where p.id = pg.actor)) end)
        order by pg.at desc nulls last, pg.activity_id desc) from pg), '[]'::jsonb))
$$;

create or replace function public.sales_automation_lead(p_key_hash text, p_lead uuid, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_items jsonb;
  v_lead jsonb;
begin
  v := private.sa_require(p_key_hash);
  v_scope := private.sa_scope(v.id);
  if p_lead is null or not exists (select 1 from public.customers c join public.teams t on t.id = c.team_id and t.division = 'SALES'
                                    where c.id = p_lead and c.department_id = any (v_scope)) then
    raise exception 'NOT_FOUND: Lead not found.';
  end if;
  v_items := private.sa_build_leads(v, array[p_lead]);
  v_lead := v_items -> 0;
  v_lead := v_lead || jsonb_build_object(
    'activities', private.sa_activities(p_lead, null, 50, 0) -> 'items',
    'ownership_history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'at', a.created_at,
               'event', case when a.action = 'CUSTOMER_CREATED' then 'CREATED' else 'REASSIGNED' end,
               'from_employee_id', nullif(a.metadata #>> '{changes,owner_id,from}', ''),
               'employee_id', coalesce(nullif(a.metadata #>> '{changes,owner_id,to}', ''), nullif(a.metadata ->> 'owner_id', '')),
               'employee_name', (select p.full_name from public.profiles p where p.id::text = coalesce(nullif(a.metadata #>> '{changes,owner_id,to}', ''), nullif(a.metadata ->> 'owner_id', ''))),
               'from_department_id', nullif(a.metadata #>> '{changes,department_id,from}', ''),
               'department_id', coalesce(nullif(a.metadata #>> '{changes,department_id,to}', ''), a.department_id::text),
               'changed_by_id', a.actor_id,
               'changed_by_name', (select p.full_name from public.profiles p where p.id = a.actor_id)) order by a.created_at, a.id)
        from public.audit_logs a
       where a.entity_type = 'customer' and a.entity_id = p_lead and a.action in ('CUSTOMER_CREATED', 'CUSTOMER_REASSIGNED')), '[]'::jsonb));
  perform private.sa_log(v.id, 'READ', 'lead', 1, '{}'::jsonb, p_meta);
  return v_lead;
end $$;

create or replace function public.sales_automation_lead_activities(p_key_hash text, p_lead uuid, p_filters jsonb default '{}'::jsonb, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_page integer;
  v_limit integer;
  v_kind text;
  v_out jsonb;
begin
  v := private.sa_require(p_key_hash);
  v_scope := private.sa_scope(v.id);
  if p_lead is null or not exists (select 1 from public.customers c join public.teams t on t.id = c.team_id and t.division = 'SALES'
                                    where c.id = p_lead and c.department_id = any (v_scope)) then
    raise exception 'NOT_FOUND: Lead not found.';
  end if;
  v_page := greatest(coalesce((p_filters ->> 'page')::integer, 1), 1);
  v_limit := least(greatest(coalesce((p_filters ->> 'limit')::integer, 50), 1), 100);
  v_kind := nullif(btrim(p_filters ->> 'type'), '');
  if v_kind is not null and v_kind not in ('NOTE', 'CRM_EVENT', 'CALL', 'MEETING', 'DEMONSTRATION', 'EMAIL', 'WHATSAPP', 'FOLLOW_UP') then
    raise exception 'VALIDATION_ERROR: type must be NOTE, CRM_EVENT, CALL, MEETING, DEMONSTRATION, EMAIL, WHATSAPP or FOLLOW_UP.';
  end if;
  v_out := private.sa_activities(p_lead, v_kind, v_limit, (v_page - 1) * v_limit);
  perform private.sa_log(v.id, 'READ', 'lead_activities', jsonb_array_length(v_out -> 'items'), p_filters, p_meta);
  return v_out || jsonb_build_object('page', v_page, 'limit', v_limit, 'has_more', (v_page::bigint * v_limit) < (v_out ->> 'total')::bigint);
end $$;

-- 4.4 incremental sync. Cursor: (updated_at, id) for leads and (created_at, audit id) for deletions, both strictly increasing. Only rows older than a
-- short settling time are served, so a transaction that started earlier and commits a moment later cannot slip behind the cursor. When a feed is
-- exhausted its cursor moves to the settled horizon (now - 10 s): nothing at or before it can still appear.
create or replace function public.sales_automation_sync(p_key_hash text, p_filters jsonb default '{}'::jsonb, p_cursor jsonb default null, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  c_max constant uuid := 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_del_scope uuid[];
  v_where text;
  v_limit integer;
  v_high timestamptz;
  v_u timestamptz;
  v_i uuid;
  v_du timestamptz;
  v_di bigint;
  v_ids uuid[];
  v_more boolean;
  v_last_u timestamptz;
  v_last_i uuid;
  v_rows jsonb;
  v_del jsonb;
  v_del_more boolean;
  v_del_last_t timestamptz;
  v_del_last_i bigint;
  v_since timestamptz;
  v_txt text;
begin
  v := private.sa_require(p_key_hash);
  v_scope := private.sa_scope(v.id);
  v_limit := least(greatest(coalesce((p_filters ->> 'limit')::integer, 100), 1), 500);
  -- the settling time: 10 seconds. The server never passes settle_seconds; only a test (service role) shortens it. Clamped to 0..60.
  v_high := now() - make_interval(secs => least(greatest(coalesce((p_meta ->> 'settle_seconds')::numeric, 10), 0), 60));
  -- the starting point: the cursor the previous page returned, else updated_since, else the beginning
  if p_cursor is not null then
    v_u := (p_cursor ->> 'u')::timestamptz; v_i := (p_cursor ->> 'i')::uuid;
    v_du := (p_cursor ->> 'du')::timestamptz; v_di := (p_cursor ->> 'di')::bigint;
  else
    v_since := nullif(btrim(p_filters ->> 'updated_since'), '')::timestamptz;
    v_u := coalesce(v_since, '-infinity'::timestamptz); v_i := c_nil;
    v_du := coalesce(v_since, '-infinity'::timestamptz); v_di := 0;
  end if;
  -- updated_since is the starting point here, not a filter of its own
  v_where := private.sa_lead_filter(v_scope, p_filters - 'updated_since');

  -- limit + 1 rows are asked for, to know whether more follow; the extra one is not served
  execute format('select coalesce(array_agg(x.id order by x.updated_at, x.id), ''{}''::uuid[]) from ('
                 'select c.id, c.updated_at from public.customers c join public.teams t on t.id = c.team_id and t.division = ''SALES'' '
                 'where (c.updated_at, c.id) > (%L::timestamptz, %L::uuid) and c.updated_at <= %L::timestamptz %s '
                 'order by c.updated_at, c.id limit %s) x',
                 v_u, v_i, v_high, v_where, v_limit + 1)
    into v_ids;
  v_more := coalesce(array_length(v_ids, 1), 0) > v_limit;
  if v_more then v_ids := v_ids[1:v_limit]; end if;
  if v_more then select x.updated_at, x.id into v_last_u, v_last_i from public.customers x where x.id = v_ids[v_limit]; end if;
  v_rows := private.sa_build_leads(v, v_ids);

  -- leads deleted from the CRM (a hard delete: the audit trail is the only record), inside the scope, as tombstones that carry no lead data.
  -- Only the department filter narrows them; the other filters describe a lead that no longer exists.
  v_del_scope := v_scope;
  v_txt := nullif(btrim(p_filters ->> 'department_id'), '');
  if v_txt is not null then v_del_scope := array[v_txt::uuid]; end if;
  select coalesce(jsonb_agg(jsonb_build_object('lead_id', d.entity_id, 'deleted_at', d.created_at, 'department_id', d.department_id, 'aid', d.id) order by d.created_at, d.id), '[]'::jsonb)
    into v_del
    from (select a.id, a.entity_id, a.created_at, a.department_id from public.audit_logs a
           where a.entity_type = 'customer' and a.action = 'CUSTOMER_DELETED' and a.department_id = any (v_del_scope)
             and not exists (select 1 from public.teams t where t.id = a.team_id and t.division <> 'SALES')
             and (a.created_at, a.id) > (v_du, v_di) and a.created_at <= v_high
           order by a.created_at, a.id limit v_limit + 1) d;
  v_del_more := jsonb_array_length(v_del) > v_limit;
  if v_del_more then
    v_del := (select coalesce(jsonb_agg(e.v order by e.ord), '[]'::jsonb) from jsonb_array_elements(v_del) with ordinality e(v, ord) where e.ord <= v_limit);
  end if;
  if v_del_more then
    v_del_last_t := ((v_del -> (v_limit - 1)) ->> 'deleted_at')::timestamptz;
    v_del_last_i := ((v_del -> (v_limit - 1)) ->> 'aid')::bigint;
  end if;
  v_del := (select coalesce(jsonb_agg(e.v - 'aid' order by e.ord), '[]'::jsonb) from jsonb_array_elements(v_del) with ordinality e(v, ord));

  perform private.sa_log(v.id, 'SYNC', 'leads_sync', jsonb_array_length(v_rows) + jsonb_array_length(v_del), p_filters, p_meta);
  return jsonb_build_object(
    'items', v_rows,
    'deleted', v_del,
    'has_more', v_more or v_del_more,
    'cursor', jsonb_build_object(
      'u', case when v_more then v_last_u else v_high end,
      'i', case when v_more then v_last_i else c_max end,
      'du', case when v_del_more then v_del_last_t else v_high end,
      'di', case when v_del_more then v_del_last_i::text else '9223372036854775807' end), -- text: a JSON number above 2^53 loses digits in JavaScript
    'server_time', now(),
    'settled_until', v_high);
end $$;

-- 4.5 departments: the integration's own list, each with its Sales CEO, Sales Department Head, Sales teams and Team Leads
create or replace function public.sales_automation_departments(p_key_hash text, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_out jsonb;
begin
  v := private.sa_require(p_key_hash);
  v_scope := private.sa_scope(v.id);
  with d as (
    select d.id, d.slug, d.name, d.category, private.transfer_ceo_for(d.id, 'SALES') as ceo_id, private.transfer_head_for(d.id, 'SALES') as head_id
      from public.departments d where d.id = any (v_scope)),
  counts as (
    select c.department_id, c.team_id, count(*) as n
      from public.customers c join public.teams t on t.id = c.team_id and t.division = 'SALES'
     where c.department_id = any (v_scope) group by c.department_id, c.team_id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'department_id', d.id, 'department_name', d.name, 'slug', d.slug, 'category', d.category,
      'ceo_id', d.ceo_id, 'ceo_name', (select p.full_name from public.profiles p where p.id = d.ceo_id),
      'department_head_id', d.head_id, 'department_head_name', (select p.full_name from public.profiles p where p.id = d.head_id),
      'lead_count', coalesce((select sum(ct.n) from counts ct where ct.department_id = d.id), 0),
      'teams', coalesce((select jsonb_agg(jsonb_build_object(
          'team_id', t.id, 'team_name', t.name,
          'team_leads', coalesce((select jsonb_agg(jsonb_build_object('employee_id', l.id, 'employee_name', l.full_name) order by l.full_name)
                                    from public.profiles l where l.team_id = t.id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE'), '[]'::jsonb),
          'members', (select count(*) from public.profiles m where m.team_id = t.id and m.role = 'TEAM_MEMBER' and m.status = 'ACTIVE'),
          'lead_count', coalesce((select ct.n from counts ct where ct.team_id = t.id), 0)) order by t.name)
          from public.teams t where t.department_id = d.id and t.division = 'SALES' and not t.is_pool), '[]'::jsonb)) order by d.name), '[]'::jsonb)
    into v_out from d;
  perform private.sa_log(v.id, 'READ', 'departments', jsonb_array_length(v_out), '{}'::jsonb, p_meta);
  return v_out;
end $$;

-- 4.6 employees of the integration's Sales teams (plus each department's Sales Department Head and CEO), with the e-mail only if the integration shares it
create or replace function public.sales_automation_employees(p_key_hash text, p_filters jsonb default '{}'::jsonb, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_page integer;
  v_limit integer;
  v_dept uuid;
  v_team uuid;
  v_all boolean;
  v_search text;
  v_total bigint;
  v_items jsonb;
begin
  v := private.sa_require(p_key_hash);
  v_scope := private.sa_scope(v.id);
  v_page := greatest(coalesce((p_filters ->> 'page')::integer, 1), 1);
  v_limit := least(greatest(coalesce((p_filters ->> 'limit')::integer, 50), 1), 100);
  v_dept := nullif(btrim(p_filters ->> 'department_id'), '')::uuid;
  v_team := nullif(btrim(p_filters ->> 'team_id'), '')::uuid;
  v_all := coalesce((p_filters ->> 'include_inactive')::boolean, false);
  v_search := nullif(left(btrim(p_filters ->> 'search'), 100), '');
  if v_dept is not null and not (v_dept = any (v_scope)) then
    raise exception 'FORBIDDEN: This integration is not allowed to read that department.' using errcode = '42501';
  end if;
  with people as (
    -- members and Team Leads of the Sales teams of the integration's departments
    select p.id from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES' and not t.is_pool
     where t.department_id = any (v_scope) and p.role in ('TEAM_HEAD', 'TEAM_MEMBER')
    union
    -- the Sales Department Head and the Sales CEO of each of those departments
    select private.transfer_head_for(d, 'SALES') from unnest(v_scope) d
    union
    select private.transfer_ceo_for(d, 'SALES') from unnest(v_scope) d),
  f as (
    select p.*, coalesce(t.department_id, private.base_department(p.department_id)) as dept_id,
           coalesce(nullif(btrim(e.designation), ''), nullif(btrim(p."position"), '')) as designation
      from public.profiles p
      left join public.teams t on t.id = p.team_id
      left join public.employee_personal_details e on e.profile_id = p.id
     where p.id in (select id from people where id is not null)
       and (v_all or p.status = 'ACTIVE')
       and (v_team is null or p.team_id = v_team)
       and (v_dept is null or coalesce(t.department_id, private.base_department(p.department_id)) = v_dept)
       and (v_search is null or lower(p.full_name) like '%' || replace(replace(replace(lower(v_search), '\', '\\'), '%', '\%'), '_', '\_') || '%')),
  pg as (select * from f order by f.full_name, f.id offset (v_page - 1) * v_limit limit v_limit)
  select (select count(*) from f),
         coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', pg.id,
           'employee_name', pg.full_name,
           'employee_email', case when v.share_employee_email then pg.email end,
           'designation', pg.designation,
           'role', private.sa_role_label(pg.role, pg.is_operations_head, pg.sales_sub_role),
           'status', pg.status,
           'team_id', pg.team_id,
           'team_name', (select t.name from public.teams t where t.id = pg.team_id),
           'team_lead_id', private.sa_team_lead(pg.id, pg.role),
           'team_lead_name', (select l.full_name from public.profiles l where l.id = private.sa_team_lead(pg.id, pg.role)),
           'department_id', pg.dept_id,
           'department_name', (select d.name from public.departments d where d.id = pg.dept_id),
           'joined_at', pg.created_at) order by pg.full_name, pg.id), '[]'::jsonb)
    into v_total, v_items from pg;
  perform private.sa_log(v.id, 'READ', 'employees', jsonb_array_length(v_items), p_filters, p_meta);
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'limit', v_limit, 'has_more', (v_page::bigint * v_limit) < v_total);
end $$;

-- =====================================================================================================================================
-- 5. Management: Managing Director only, as the signed-in person
-- =====================================================================================================================================
create or replace function private.sa_require_md()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_super_admin(), false) then raise exception 'FORBIDDEN: Only the Managing Director manages Sales Automation integrations.' using errcode = '42501'; end if;
end $$;

-- departments that may be listed: they must have a Sales team
create or replace function private.sa_check_departments(p_departments uuid[])
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare v uuid[];
begin
  select coalesce(array_agg(distinct d.id), '{}'::uuid[]) into v from public.departments d
   where d.id = any (coalesce(p_departments, '{}'::uuid[])) and exists (select 1 from public.teams t where t.department_id = d.id and t.division = 'SALES');
  if coalesce(array_length(v, 1), 0) = 0 then raise exception 'VALIDATION_ERROR: Choose at least one department that has a Sales team.'; end if;
  if coalesce(array_length(v, 1), 0) <> (select count(distinct x) from unnest(p_departments) x) then
    raise exception 'VALIDATION_ERROR: Every department must exist and have a Sales team.';
  end if;
  return v;
end $$;

create or replace function private.sa_describe(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'name', i.name, 'status', i.status, 'key_hint', i.key_hint, 'rate_limit_per_minute', i.rate_limit_per_minute,
    'share_employee_email', i.share_employee_email, 'expires_at', i.expires_at, 'created_at', i.created_at, 'updated_at', i.updated_at,
    'key_rotated_at', i.key_rotated_at, 'last_used_at', i.last_used_at,
    'departments', coalesce((select jsonb_agg(jsonb_build_object('department_id', d.id, 'department_name', d.name) order by d.name)
                               from public.sales_automation_integration_departments x join public.departments d on d.id = x.department_id
                              where x.integration_id = i.id), '[]'::jsonb))
    from public.sales_automation_integrations i where i.id = p_id
$$;

create or replace function public.sales_automation_integration_create(p_name text, p_key_hash text, p_key_hint text, p_departments uuid[],
                                                                      p_rate_limit integer default 120, p_share_email boolean default false, p_expires_at timestamptz default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid; v_depts uuid[];
begin
  perform private.sa_require_md();
  v_depts := private.sa_check_departments(p_departments);
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'VALIDATION_ERROR: The expiry must be in the future.'; end if;
  insert into public.sales_automation_integrations (name, key_hash, key_hint, rate_limit_per_minute, share_employee_email, expires_at, created_by)
  values (btrim(p_name), p_key_hash, p_key_hint, coalesce(p_rate_limit, 120), coalesce(p_share_email, false), p_expires_at, auth.uid())
  returning id into v_id;
  insert into public.sales_automation_integration_departments (integration_id, department_id) select v_id, unnest(v_depts);
  insert into public.sales_automation_audit (integration_id, actor_id, action, detail)
  values (v_id, auth.uid(), 'INTEGRATION_CREATED', jsonb_build_object('departments', to_jsonb(v_depts), 'share_employee_email', coalesce(p_share_email, false)));
  return private.sa_describe(v_id);
end $$;

create or replace function public.sales_automation_integration_update(p_id uuid, p_name text default null, p_status text default null, p_departments uuid[] default null,
                                                                      p_rate_limit integer default null, p_share_email boolean default null, p_expires_at timestamptz default null,
                                                                      p_clear_expiry boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_depts uuid[];
begin
  perform private.sa_require_md();
  perform 1 from public.sales_automation_integrations where id = p_id for update;
  if not found then raise exception 'NOT_FOUND: Integration not found.'; end if;
  if p_status is not null and p_status not in ('ACTIVE', 'DISABLED') then raise exception 'VALIDATION_ERROR: status must be ACTIVE or DISABLED.'; end if;
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'VALIDATION_ERROR: The expiry must be in the future.'; end if;
  update public.sales_automation_integrations set
    name = coalesce(nullif(btrim(p_name), ''), name),
    status = coalesce(p_status, status),
    rate_limit_per_minute = coalesce(p_rate_limit, rate_limit_per_minute),
    share_employee_email = coalesce(p_share_email, share_employee_email),
    expires_at = case when p_clear_expiry then null else coalesce(p_expires_at, expires_at) end,
    updated_at = now()
   where id = p_id;
  if p_departments is not null then
    v_depts := private.sa_check_departments(p_departments);
    delete from public.sales_automation_integration_departments where integration_id = p_id and not (department_id = any (v_depts));
    insert into public.sales_automation_integration_departments (integration_id, department_id) select p_id, unnest(v_depts) on conflict do nothing;
  end if;
  insert into public.sales_automation_audit (integration_id, actor_id, action, detail)
  values (p_id, auth.uid(), 'INTEGRATION_UPDATED', jsonb_build_object('status', p_status, 'departments', case when p_departments is null then null else to_jsonb(v_depts) end,
                                                                      'share_employee_email', p_share_email));
  return private.sa_describe(p_id);
end $$;

create or replace function public.sales_automation_integration_rotate_key(p_id uuid, p_key_hash text, p_key_hint text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.sa_require_md();
  update public.sales_automation_integrations set key_hash = p_key_hash, key_hint = p_key_hint, key_rotated_at = now(), updated_at = now() where id = p_id;
  if not found then raise exception 'NOT_FOUND: Integration not found.'; end if;
  insert into public.sales_automation_audit (integration_id, actor_id, action) values (p_id, auth.uid(), 'KEY_ROTATED');
  return private.sa_describe(p_id);
end $$;

create or replace function public.sales_automation_integrations_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sa_require_md();
  return coalesce((select jsonb_agg(private.sa_describe(i.id) order by i.created_at) from public.sales_automation_integrations i), '[]'::jsonb);
end $$;

-- the recent requests of one integration (never the key; filter names only)
create or replace function public.sales_automation_integration_audit(p_id uuid, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sa_require_md();
  return coalesce((select jsonb_agg(jsonb_build_object('at', x.created_at, 'action', x.action, 'endpoint', x.endpoint, 'rows', x.rows_returned, 'detail', x.detail,
                                                       'request_id', x.request_id, 'ip', x.ip) order by x.created_at desc)
                     from (select * from public.sales_automation_audit a where a.integration_id = p_id order by a.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end $$;

-- =====================================================================================================================================
-- 6. Privileges
-- =====================================================================================================================================
revoke all on function private.sa_role_label(public.app_role, boolean, text), private.sa_integration(text), private.sa_require(text), private.sa_scope(uuid),
  private.sa_log(uuid, text, text, integer, jsonb, jsonb), private.sa_team_lead(uuid, public.app_role), private.sa_lead_filter(uuid[], jsonb),
  private.sa_build_leads(public.sales_automation_integrations, uuid[]), private.sa_activities(uuid, text, integer, integer), private.sa_require_md(),
  private.sa_check_departments(uuid[]), private.sa_describe(uuid) from public, anon, authenticated;

-- the data functions: the server's service role ONLY
revoke all on function public.sales_automation_authenticate(text), public.sales_automation_leads(text, jsonb, jsonb), public.sales_automation_lead(text, uuid, jsonb),
  public.sales_automation_lead_activities(text, uuid, jsonb, jsonb), public.sales_automation_sync(text, jsonb, jsonb, jsonb), public.sales_automation_departments(text, jsonb),
  public.sales_automation_employees(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sales_automation_authenticate(text), public.sales_automation_leads(text, jsonb, jsonb), public.sales_automation_lead(text, uuid, jsonb),
  public.sales_automation_lead_activities(text, uuid, jsonb, jsonb), public.sales_automation_sync(text, jsonb, jsonb, jsonb), public.sales_automation_departments(text, jsonb),
  public.sales_automation_employees(text, jsonb, jsonb) to service_role;

-- the management functions: signed-in people (the function itself requires the Managing Director)
revoke all on function public.sales_automation_integration_create(text, text, text, uuid[], integer, boolean, timestamptz),
  public.sales_automation_integration_update(uuid, text, text, uuid[], integer, boolean, timestamptz, boolean),
  public.sales_automation_integration_rotate_key(uuid, text, text), public.sales_automation_integrations_list(),
  public.sales_automation_integration_audit(uuid, integer) from public, anon;
grant execute on function public.sales_automation_integration_create(text, text, text, uuid[], integer, boolean, timestamptz),
  public.sales_automation_integration_update(uuid, text, text, uuid[], integer, boolean, timestamptz, boolean),
  public.sales_automation_integration_rotate_key(uuid, text, text), public.sales_automation_integrations_list(),
  public.sales_automation_integration_audit(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
