-- =============================================================================
-- Sales pipeline, Phase 2: service packages, what the lead is interested in, and the pitch history.
--
--   service_packages       the packages of a service (catalogue extension; the Managing Director manages it; no price is invented here)
--   lead_service_interests one row per (lead, service the lead has): what was quoted/pitched before the sale - package, the price told to the
--                          customer, billing frequency, quantity, remarks. It is information for Sales; no invoice, quotation, deal amount or
--                          payment reads it.
--   lead_pitch_history     append only: each pitch - when, which service, what the customer said, interest level, follow-up, next action,
--                          quotation and demo status. A correction is a new entry.
--
-- The status shown for a service is DERIVED, so no other workflow is changed:
--   INTERESTED / QUOTED  stored here, set by Sales while the lead is a LEAD or POTENTIAL;
--   PURCHASED            once the lead has passed Accounts (lifecycle ONBOARDING or CUSTOMER);
--   ACTIVATED            once Support confirmed the activation (customer_services.activation_confirmed_at).
-- customer_services stays the list the onboarding checklists and subscriptions read; this change never writes it.
--
-- Everything is read and written through the functions below, as the signed-in person: the customer must be one the caller may work on
-- (private.can_access_customer), anyone else gets NOT_FOUND. The tables have RLS on and no direct grants to users.
-- Additive and safe to run twice; the code works before it is run (the section shows "database update needed").
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.service_packages (
  id uuid primary key default gen_random_uuid(),
  service_code text not null references public.crm_services (code) on delete restrict,
  name text not null check (length(btrim(name)) between 2 and 120),
  description text check (description is null or length(description) <= 1000),
  default_price numeric(12, 0) check (default_price is null or default_price >= 0),
  billing_frequency text check (billing_frequency is null or billing_frequency in ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists service_packages_service_name_key on public.service_packages (service_code, lower(btrim(name)));

create table if not exists public.lead_service_interests (
  customer_id uuid not null references public.customers (id) on delete cascade,
  service_code text not null references public.crm_services (code) on delete restrict,
  status text not null default 'INTERESTED' check (status in ('INTERESTED', 'QUOTED')),
  package_id uuid references public.service_packages (id) on delete set null,
  package_name text check (package_name is null or length(btrim(package_name)) between 1 and 120),
  price numeric(12, 0) check (price is null or price >= 0),
  billing_frequency text check (billing_frequency is null or billing_frequency in ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY')),
  quantity integer check (quantity is null or quantity between 1 and 100000),
  remarks text check (remarks is null or length(remarks) <= 2000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (customer_id, service_code)
);
create index if not exists lead_service_interests_service_idx on public.lead_service_interests (service_code, customer_id);

create table if not exists public.lead_pitch_history (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  pitched_at timestamptz not null default now(),
  service_code text references public.crm_services (code) on delete restrict,
  package_name text check (package_name is null or length(btrim(package_name)) between 1 and 120),
  customer_response text check (customer_response is null or length(customer_response) <= 2000),
  interest_level text check (interest_level is null or interest_level in ('COLD', 'WARM', 'HOT')),
  follow_up_at timestamptz,
  next_action text check (next_action is null or length(next_action) <= 500),
  quotation_status text not null default 'NOT_SENT' check (quotation_status in ('NOT_SENT', 'SENT', 'NEGOTIATING', 'ACCEPTED', 'REJECTED')),
  demo_status text not null default 'NOT_REQUIRED' check (demo_status in ('NOT_REQUIRED', 'TO_BE_SCHEDULED', 'SCHEDULED', 'DONE', 'CANCELLED')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (customer_response is not null or next_action is not null)
);
create index if not exists lead_pitch_history_customer_idx on public.lead_pitch_history (customer_id, pitched_at desc, created_at desc);

-- No direct access: the functions below are the only way in or out.
alter table public.service_packages enable row level security;
alter table public.lead_service_interests enable row level security;
alter table public.lead_pitch_history enable row level security;
revoke all on public.service_packages, public.lead_service_interests, public.lead_pitch_history from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Packages
-- ---------------------------------------------------------------------------
create or replace function public.service_packages_list(p_include_inactive boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.my_id()) is null then
    raise exception 'FORBIDDEN: Sign in to continue.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'serviceCode', p.service_code, 'serviceName', s.name, 'name', p.name, 'description', p.description,
      'defaultPrice', p.default_price, 'billingFrequency', p.billing_frequency, 'isActive', p.is_active, 'sortOrder', p.sort_order)
      order by s.sort_order, p.sort_order, lower(p.name))
    from public.service_packages p
    join public.crm_services s on s.code = p.service_code
    where p.is_active or (coalesce(p_include_inactive, false) and coalesce(private.is_super_admin(), false))
  ), '[]'::jsonb);
end $$;
revoke all on function public.service_packages_list(boolean) from public, anon;
grant execute on function public.service_packages_list(boolean) to authenticated;

-- Managing Director only. p_id null creates; keys that are present are changed (a null clears an optional one).
create or replace function public.service_package_save(p_id uuid, p_fields jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_old public.service_packages;
  v_service text;
  v_name text;
  v_price numeric;
  v_freq text;
  v_id uuid;
begin
  if not coalesce(private.is_super_admin(), false) then
    raise exception 'FORBIDDEN: Only the Managing Director manages service packages.' using errcode = '42501';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'VALIDATION_ERROR: Send the package details.' using errcode = 'P0001';
  end if;
  if p_id is not null then
    select * into v_old from public.service_packages where id = p_id for update;
    if v_old.id is null then
      raise exception 'NOT_FOUND: Package not found.' using errcode = 'P0001';
    end if;
  end if;
  v_service := coalesce(nullif(p_fields ->> 'serviceCode', ''), v_old.service_code);
  if v_service is null or not exists (select 1 from public.crm_services s where s.code = v_service and s.is_active) then
    raise exception 'VALIDATION_ERROR: Choose the service this package belongs to.' using errcode = 'P0001';
  end if;
  v_name := case when p_fields ? 'name' then btrim(coalesce(p_fields ->> 'name', '')) else v_old.name end;
  if v_name is null or length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'VALIDATION_ERROR: Give the package a name of 2 to 120 characters.' using errcode = 'P0001';
  end if;
  begin
    v_price := case when p_fields ? 'defaultPrice' then (p_fields ->> 'defaultPrice')::numeric else v_old.default_price end;
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter the price in whole rupees.' using errcode = 'P0001';
  end;
  if v_price is not null and (v_price < 0 or v_price <> trunc(v_price) or v_price > 9999999999) then
    raise exception 'VALIDATION_ERROR: Enter the price in whole rupees.' using errcode = 'P0001';
  end if;
  v_freq := case when p_fields ? 'billingFrequency' then nullif(p_fields ->> 'billingFrequency', '') else v_old.billing_frequency end;
  if v_freq is not null and v_freq not in ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') then
    raise exception 'VALIDATION_ERROR: Choose a billing frequency from the list.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.service_packages x
              where x.service_code = v_service and lower(btrim(x.name)) = lower(v_name) and x.id is distinct from p_id) then
    raise exception 'CONFLICT: This service already has a package with that name.' using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.service_packages (service_code, name, description, default_price, billing_frequency, is_active, sort_order, created_by)
    values (v_service, v_name, nullif(btrim(p_fields ->> 'description'), ''), v_price, v_freq,
            coalesce((p_fields ->> 'isActive')::boolean, true), coalesce((p_fields ->> 'sortOrder')::integer, 0), (select private.my_id()))
    returning id into v_id;
  else
    update public.service_packages set
      service_code = v_service, name = v_name,
      description = case when p_fields ? 'description' then nullif(btrim(p_fields ->> 'description'), '') else description end,
      default_price = v_price, billing_frequency = v_freq,
      is_active = case when p_fields ? 'isActive' then coalesce((p_fields ->> 'isActive')::boolean, is_active) else is_active end,
      sort_order = case when p_fields ? 'sortOrder' then coalesce((p_fields ->> 'sortOrder')::integer, sort_order) else sort_order end,
      updated_at = now()
    where id = p_id;
    v_id := p_id;
  end if;
  perform private.write_audit('SERVICE_PACKAGE_SAVED', 'service_package', v_id, null, null,
    jsonb_build_object('service', v_service, 'name', v_name, 'created', p_id is null));
  return v_id;
end $$;
revoke all on function public.service_package_save(uuid, jsonb) from public, anon;
grant execute on function public.service_package_save(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. What the lead is interested in
-- ---------------------------------------------------------------------------
-- One entry for every service the lead has (customer_services), with the Sales details when there are some.
create or replace function public.lead_interests(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_stage text;
begin
  if not private.can_access_customer(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select c.lifecycle_stage into v_stage from public.customers c where c.id = p_customer;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'serviceCode', cs.service_code,
      'serviceName', s.name,
      'category', s.category,
      'status', case when cs.activation_confirmed_at is not null then 'ACTIVATED'
                     when v_stage in ('ONBOARDING', 'CUSTOMER') then 'PURCHASED'
                     else coalesce(i.status, 'INTERESTED') end,
      'statusFrom', case when cs.activation_confirmed_at is not null then 'SUPPORT'
                         when v_stage in ('ONBOARDING', 'CUSTOMER') then 'ACCOUNTS'
                         when i.customer_id is not null then 'SALES' else 'LEAD_FORM' end,
      'packageId', i.package_id,
      'packageName', i.package_name,
      'price', i.price,
      'billingFrequency', i.billing_frequency,
      'quantity', i.quantity,
      'remarks', i.remarks,
      'updatedAt', i.updated_at,
      'updatedBy', case when u.id is null then null else jsonb_build_object('id', u.id, 'fullName', u.full_name) end)
      order by s.sort_order)
    from public.customer_services cs
    join public.crm_services s on s.code = cs.service_code
    left join public.lead_service_interests i on i.customer_id = cs.customer_id and i.service_code = cs.service_code
    left join public.profiles u on u.id = i.updated_by
    where cs.customer_id = p_customer
  ), '[]'::jsonb);
end $$;
revoke all on function public.lead_interests(uuid) from public, anon;
grant execute on function public.lead_interests(uuid) to authenticated;

-- Keys that are present are changed (null clears an optional one); absent keys stay. Only for a lead or a potential customer.
create or replace function public.lead_interest_save(p_customer uuid, p_service text, p_fields jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.customers := private.lock_accessible_customer(p_customer);
  o public.lead_service_interests;
  v_pkg public.service_packages;
  v_status text;
  v_package_id uuid;
  v_package_name text;
  v_price numeric;
  v_freq text;
  v_qty integer;
  v_remarks text;
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'VALIDATION_ERROR: Send the details to save.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage not in ('LEAD', 'POTENTIAL') then
    raise exception 'CONFLICT: The status of a service follows Accounts and Support once the lead has been converted.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.customer_services cs where cs.customer_id = p_customer and cs.service_code = p_service) then
    raise exception 'VALIDATION_ERROR: This service is not on the lead. Add it to the lead first.' using errcode = 'P0001';
  end if;
  select * into o from public.lead_service_interests where customer_id = p_customer and service_code = p_service;

  v_status := case when p_fields ? 'status' then p_fields ->> 'status' else coalesce(o.status, 'INTERESTED') end;
  if v_status is null or v_status not in ('INTERESTED', 'QUOTED') then
    raise exception 'VALIDATION_ERROR: Choose Interested or Quoted. Purchased and Activated follow Accounts and Support.' using errcode = 'P0001';
  end if;

  v_package_id := case when p_fields ? 'packageId' then nullif(p_fields ->> 'packageId', '')::uuid else o.package_id end;
  v_package_name := case when p_fields ? 'packageName' then nullif(btrim(p_fields ->> 'packageName'), '') else o.package_name end;
  if p_fields ? 'packageId' and v_package_id is not null then
    select * into v_pkg from public.service_packages where id = v_package_id;
    if v_pkg.id is null or not v_pkg.is_active or v_pkg.service_code <> p_service then
      raise exception 'VALIDATION_ERROR: Choose a package of this service.' using errcode = 'P0001';
    end if;
    v_package_name := v_pkg.name; -- the catalogue name is the one kept
  elsif p_fields ? 'packageId' and v_package_id is null and not (p_fields ? 'packageName') then
    v_package_name := null; -- the package was cleared
  end if;
  if v_package_name is not null and length(v_package_name) > 120 then
    raise exception 'VALIDATION_ERROR: Keep the package name under 120 characters.' using errcode = 'P0001';
  end if;

  begin
    v_price := case when p_fields ? 'price' then (p_fields ->> 'price')::numeric else o.price end;
    v_qty := case when p_fields ? 'quantity' then (p_fields ->> 'quantity')::integer else o.quantity end;
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter the price in whole rupees and the quantity as a whole number.' using errcode = 'P0001';
  end;
  -- a chosen package fills the price once, when the person left it empty
  if v_price is null and v_pkg.id is not null and not (p_fields ? 'price') then v_price := v_pkg.default_price; end if;
  if v_price is not null and (v_price < 0 or v_price <> trunc(v_price) or v_price > 9999999999) then
    raise exception 'VALIDATION_ERROR: Enter the price in whole rupees.' using errcode = 'P0001';
  end if;
  if v_qty is not null and (v_qty < 1 or v_qty > 100000) then
    raise exception 'VALIDATION_ERROR: The quantity must be between 1 and 100000.' using errcode = 'P0001';
  end if;
  v_freq := case when p_fields ? 'billingFrequency' then nullif(p_fields ->> 'billingFrequency', '')
                 when o.customer_id is null and v_pkg.id is not null then v_pkg.billing_frequency
                 else o.billing_frequency end;
  if v_freq is not null and v_freq not in ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') then
    raise exception 'VALIDATION_ERROR: Choose a billing frequency from the list.' using errcode = 'P0001';
  end if;
  v_remarks := case when p_fields ? 'remarks' then nullif(btrim(p_fields ->> 'remarks'), '') else o.remarks end;
  if v_remarks is not null and length(v_remarks) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the remarks under 2000 characters.' using errcode = 'P0001';
  end if;

  insert into public.lead_service_interests as t (customer_id, service_code, status, package_id, package_name, price, billing_frequency,
                                                  quantity, remarks, created_by, updated_by)
  values (p_customer, p_service, v_status, v_package_id, v_package_name, v_price, v_freq, v_qty, v_remarks,
          (select private.my_id()), (select private.my_id()))
  on conflict (customer_id, service_code) do update set
    status = excluded.status, package_id = excluded.package_id, package_name = excluded.package_name, price = excluded.price,
    billing_frequency = excluded.billing_frequency, quantity = excluded.quantity, remarks = excluded.remarks,
    updated_by = excluded.updated_by, updated_at = now();

  perform private.log_customer_activity(p_customer, 'INTEREST_SAVED',
    format('%s: %s%s', (select s.name from public.crm_services s where s.code = p_service),
           case v_status when 'QUOTED' then 'quoted' else 'interested' end,
           case when v_package_name is null then '' else ' · ' || v_package_name end));
  perform private.write_audit('INTEREST_SAVED', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('service', p_service, 'status', v_status, 'package', v_package_name, 'price', v_price));
end $$;
revoke all on function public.lead_interest_save(uuid, text, jsonb) from public, anon;
grant execute on function public.lead_interest_save(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Pitch history (append only)
-- ---------------------------------------------------------------------------
create or replace function public.lead_pitches(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_access_customer(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.pitched_at desc, x.created_at desc)
    from (
      select h.pitched_at, h.created_at, jsonb_build_object(
        'id', h.id, 'pitchedAt', h.pitched_at, 'serviceCode', h.service_code, 'serviceName', s.name, 'packageName', h.package_name,
        'customerResponse', h.customer_response, 'interestLevel', h.interest_level, 'followUpAt', h.follow_up_at,
        'nextAction', h.next_action, 'quotationStatus', h.quotation_status, 'demoStatus', h.demo_status,
        'author', case when a.id is null then null else jsonb_build_object('id', a.id, 'fullName', a.full_name) end) as j
      from public.lead_pitch_history h
      left join public.crm_services s on s.code = h.service_code
      left join public.profiles a on a.id = h.created_by
      where h.customer_id = p_customer
      order by h.pitched_at desc, h.created_at desc
      limit 200
    ) x
  ), '[]'::jsonb);
end $$;
revoke all on function public.lead_pitches(uuid) from public, anon;
grant execute on function public.lead_pitches(uuid) to authenticated;

create or replace function public.lead_pitch_add(p_customer uuid, p_fields jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v public.customers := private.lock_accessible_customer(p_customer);
  v_at timestamptz;
  v_service text;
  v_package text;
  v_response text;
  v_level text;
  v_follow timestamptz;
  v_next text;
  v_quote text;
  v_demo text;
  v_id uuid;
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'VALIDATION_ERROR: Send the pitch details.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage not in ('LEAD', 'POTENTIAL') then
    raise exception 'CONFLICT: Pitches are recorded while the lead is a lead or a potential customer.' using errcode = 'P0001';
  end if;
  v_response := nullif(btrim(coalesce(p_fields ->> 'customerResponse', '')), '');
  v_next := nullif(btrim(coalesce(p_fields ->> 'nextAction', '')), '');
  if v_response is null and v_next is null then
    raise exception 'VALIDATION_ERROR: Write what the customer said or what happens next.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_response, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the customer''s response under 2000 characters.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_next, '')) > 500 then
    raise exception 'VALIDATION_ERROR: Keep the next action under 500 characters.' using errcode = 'P0001';
  end if;
  begin
    v_at := coalesce(nullif(p_fields ->> 'pitchedAt', '')::timestamptz, now());
    v_follow := nullif(p_fields ->> 'followUpAt', '')::timestamptz;
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter valid dates.' using errcode = 'P0001';
  end;
  if v_at > now() + interval '5 minutes' then
    raise exception 'VALIDATION_ERROR: The pitch date cannot be in the future.' using errcode = 'P0001';
  end if;
  if v_at < now() - interval '365 days' then
    raise exception 'VALIDATION_ERROR: The pitch date cannot be more than a year ago.' using errcode = 'P0001';
  end if;
  if v_follow is not null and (v_follow < now() - interval '5 minutes' or v_follow > now() + interval '366 days') then
    raise exception 'VALIDATION_ERROR: Choose a follow-up date from now to a year ahead.' using errcode = 'P0001';
  end if;
  v_service := nullif(p_fields ->> 'serviceCode', '');
  if v_service is not null and not exists (select 1 from public.crm_services s where s.code = v_service and s.is_active) then
    raise exception 'VALIDATION_ERROR: Choose a service from the list.' using errcode = 'P0001';
  end if;
  v_package := nullif(btrim(coalesce(p_fields ->> 'packageName', '')), '');
  if length(coalesce(v_package, '')) > 120 then
    raise exception 'VALIDATION_ERROR: Keep the package name under 120 characters.' using errcode = 'P0001';
  end if;
  v_level := nullif(p_fields ->> 'interestLevel', '');
  if v_level is not null and v_level not in ('COLD', 'WARM', 'HOT') then
    raise exception 'VALIDATION_ERROR: Choose Cold, Warm or Hot.' using errcode = 'P0001';
  end if;
  v_quote := coalesce(nullif(p_fields ->> 'quotationStatus', ''), 'NOT_SENT');
  if v_quote not in ('NOT_SENT', 'SENT', 'NEGOTIATING', 'ACCEPTED', 'REJECTED') then
    raise exception 'VALIDATION_ERROR: Choose a quotation status from the list.' using errcode = 'P0001';
  end if;
  v_demo := coalesce(nullif(p_fields ->> 'demoStatus', ''), 'NOT_REQUIRED');
  if v_demo not in ('NOT_REQUIRED', 'TO_BE_SCHEDULED', 'SCHEDULED', 'DONE', 'CANCELLED') then
    raise exception 'VALIDATION_ERROR: Choose a demo status from the list.' using errcode = 'P0001';
  end if;

  insert into public.lead_pitch_history (customer_id, pitched_at, service_code, package_name, customer_response, interest_level,
                                         follow_up_at, next_action, quotation_status, demo_status, created_by)
  values (p_customer, v_at, v_service, v_package, v_response, v_level, v_follow, v_next, v_quote, v_demo, (select private.my_id()))
  returning id into v_id;

  -- the lead keeps one follow-up date (the one the dashboards and reminders read): a pitch with a follow-up sets it
  if v_follow is not null then
    update public.customers set next_follow_up_at = v_follow where id = p_customer;
  end if;
  perform private.log_customer_activity(p_customer, 'PITCH_RECORDED',
    left(coalesce(v_response, v_next), 200));
  perform private.write_audit('PITCH_RECORDED', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('pitch_id', v_id, 'service', v_service, 'interest', v_level, 'quotation', v_quote, 'demo', v_demo));
  return v_id;
end $$;
revoke all on function public.lead_pitch_add(uuid, jsonb) from public, anon;
grant execute on function public.lead_pitch_add(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
