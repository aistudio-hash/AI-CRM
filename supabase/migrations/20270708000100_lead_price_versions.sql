-- =============================================================================
-- Price versions of a lead (docs/LEAD_PRICE_VERSIONS.md): the price worked out for the lead's packages, one row per version (append-only; a new version
-- supersedes the current one and records the previous total and the reason: that is the revision history). EVERY number is computed in the database by the
-- same price engine the quotations use (private.ba_quote_calc): the package's catalogue price, its GST, its maximum discount. The browser sends only package,
-- quantity, discount % and whether GST applies. A version is an internal working price: it is never shown to the customer, and any discount marks it
-- "needs approval" - the CEO's approval is on the quotation (docs/QUOTATIONS.md), which is the only way a price reaches the customer.
-- (Product pitches already exist: 20270528000100_sales_service_interest_pitch.sql.)
-- ADDITIVE: one table and two functions; nothing existing is changed. Safe to run twice.
-- =============================================================================

create table if not exists public.lead_price_versions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  version integer not null check (version >= 1),
  status text not null default 'CURRENT' check (status in ('CURRENT', 'SUPERSEDED')),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  gst_applicable boolean not null default false,
  lines jsonb not null,
  subtotal numeric(16, 2) not null,
  discount_total numeric(16, 2) not null,
  taxable_total numeric(16, 2) not null,
  tax_total numeric(16, 2) not null,
  total numeric(16, 2) not null,
  needs_approval boolean not null default false,
  previous_total numeric(16, 2),
  reason text check (reason is null or length(reason) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (customer_id, version)
);
create unique index if not exists lead_price_versions_one_current on public.lead_price_versions (customer_id) where status = 'CURRENT';
alter table public.lead_price_versions enable row level security;
revoke all on table public.lead_price_versions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Price a lead's packages. p_save = false only works out the numbers (the preview); true saves a new version.
-- ---------------------------------------------------------------------------
create or replace function public.lead_price_version_add(p_lead uuid, p jsonb, p_save boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers := private.lock_accessible_customer(p_lead);
  it jsonb;
  v_items jsonb := '[]'::jsonb;
  v_gst boolean;
  v_reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  v_calc jsonb;
  v_prev public.lead_price_versions;
  v_version integer;
  v_approval boolean;
  v_id uuid;
begin
  if not private.can_read_service_prices() then
    raise exception 'FORBIDDEN: You cannot open the price list.' using errcode = '42501';
  end if;
  if c.lifecycle_stage not in ('LEAD', 'POTENTIAL') then
    raise exception 'CONFLICT: Prices are worked out for leads. This customer is past that stage.' using errcode = 'P0001';
  end if;
  if c.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') = 0 then
    raise exception 'VALIDATION_ERROR: Add at least one package.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p -> 'items') > 30 then
    raise exception 'VALIDATION_ERROR: A price can have at most 30 packages.' using errcode = 'P0001';
  end if;
  begin
    v_gst := coalesce(nullif(p ->> 'gstApplicable', '')::boolean, false);
  exception when others then
    raise exception 'VALIDATION_ERROR: Say whether GST applies.' using errcode = 'P0001';
  end;
  -- only the package, the quantity, the discount and a note are taken from the browser: the price and the GST rate are the catalogue's
  for it in select * from jsonb_array_elements(p -> 'items') loop
    if nullif(btrim(coalesce(it ->> 'packageId', '')), '') is null then
      raise exception 'VALIDATION_ERROR: Choose a package for every line.' using errcode = 'P0001';
    end if;
    v_items := v_items || jsonb_build_object('packageId', btrim(it ->> 'packageId'), 'quantity', it -> 'quantity',
                                              'discountPct', coalesce(it -> 'discountPct', '0'::jsonb), 'description', it -> 'description');
  end loop;
  v_calc := private.ba_quote_calc(v_items, v_gst);
  if exists (select 1 from jsonb_array_elements(v_calc -> 'flags') f where f ->> 'kind' = 'PRICE_PENDING') then
    raise exception 'VALIDATION_ERROR: One of these packages has no confirmed price yet. Ask the Super Admin or the Sales Department Head to confirm it.' using errcode = 'P0001';
  end if;
  v_approval := (v_calc ->> 'discountTotal')::numeric > 0;
  if not p_save then
    return v_calc || jsonb_build_object('needsApproval', v_approval);
  end if;

  select * into v_prev from public.lead_price_versions where customer_id = p_lead and status = 'CURRENT';
  if v_prev.id is not null and (v_reason is null or length(v_reason) < 3) then
    raise exception 'VALIDATION_ERROR: Write why the price changed.' using errcode = 'P0001';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: Keep the reason within 500 characters.' using errcode = 'P0001';
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.lead_price_versions where customer_id = p_lead;
  if v_version > 50 then
    raise exception 'CONFLICT: This lead already has 50 price versions.' using errcode = 'P0001';
  end if;
  update public.lead_price_versions set status = 'SUPERSEDED' where customer_id = p_lead and status = 'CURRENT';
  insert into public.lead_price_versions (customer_id, version, items, gst_applicable, lines, subtotal, discount_total, taxable_total, tax_total, total,
                                          needs_approval, previous_total, reason, created_by)
  values (p_lead, v_version, v_items, v_gst, v_calc -> 'lines', (v_calc ->> 'subtotal')::numeric, (v_calc ->> 'discountTotal')::numeric,
          (v_calc ->> 'taxableTotal')::numeric, (v_calc ->> 'taxTotal')::numeric, (v_calc ->> 'total')::numeric, v_approval, v_prev.total, v_reason, private.my_id())
  returning id into v_id;
  perform private.log_customer_activity(p_lead, 'PRICE_VERSION',
    format('Version %s: total Rs %s%s%s', v_version, v_calc ->> 'total',
           case when v_approval then format(' (discount Rs %s: needs approval on the quotation)', v_calc ->> 'discountTotal') else '' end,
           case when v_prev.id is not null then format(' (was Rs %s)', v_prev.total) else '' end));
  perform private.write_audit('LEAD_PRICE_VERSION_ADDED', 'customer', p_lead, c.department_id, c.team_id,
    jsonb_build_object('version', v_version, 'total', (v_calc ->> 'total')::numeric, 'discount', (v_calc ->> 'discountTotal')::numeric,
                       'previous_total', v_prev.total, 'reason', v_reason));
  return jsonb_build_object('id', v_id, 'version', v_version) || v_calc || jsonb_build_object('needsApproval', v_approval, 'previousTotal', v_prev.total);
end $$;
revoke all on function public.lead_price_version_add(uuid, jsonb, boolean) from public, anon;
grant execute on function public.lead_price_version_add(uuid, jsonb, boolean) to authenticated;

-- The price versions of a lead (newest first). Only for a customer the caller may see, and only for people who may open the price list.
create or replace function public.lead_price_versions_get(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
begin
  if not private.can_view_customer(p_lead) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  if not private.can_read_service_prices() then
    return jsonb_build_object('canView', false, 'canEdit', false, 'items', '[]'::jsonb);
  end if;
  select * into c from public.customers where id = p_lead;
  return jsonb_build_object(
    'canView', true,
    'canEdit', c.lifecycle_stage in ('LEAD', 'POTENTIAL') and c.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' and private.can_access_customer(p_lead),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'status', v.status, 'gstApplicable', v.gst_applicable, 'lines', v.lines,
                                                           'subtotal', v.subtotal, 'discountTotal', v.discount_total, 'taxableTotal', v.taxable_total,
                                                           'taxTotal', v.tax_total, 'total', v.total, 'needsApproval', v.needs_approval,
                                                           'previousTotal', v.previous_total, 'reason', v.reason, 'by', p.full_name, 'at', v.created_at)
                                         order by v.version desc)
                         from public.lead_price_versions v left join public.profiles p on p.id = v.created_by
                        where v.customer_id = p_lead), '[]'::jsonb));
end $$;
revoke all on function public.lead_price_versions_get(uuid) from public, anon;
grant execute on function public.lead_price_versions_get(uuid) to authenticated;

notify pgrst, 'reload schema';
