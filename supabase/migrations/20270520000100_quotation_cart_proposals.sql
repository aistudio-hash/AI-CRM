-- =============================================================================
-- Inventory quotation cart, personalised web proposals and the proposal WhatsApp message (December 2026).
-- docs/QUOTATION_CART_AND_PROPOSALS.md
--
-- What (nothing existing is removed; existing quotations, approvals, PDFs and the Accounts payment flow are unchanged):
--   1. public.catalog_packages             the package catalogue (source: Pricing Plan Amuwa.xlsx, imported by the Super Admin / Sales
--                                          Department Head). Four categories; the workbook's package IDs are the keys. A package without a
--                                          confirmed price has price NULL ("needs authorised pricing confirmation"); the recharge floor rows are
--                                          kept as non-purchasable policy rows. No rate below Rs 0.16 a message is accepted.
--   2. catalog_packages_list / catalog_import / catalog_package_set_price.
--   3. private.ba_quote_calc               (latest body: 20261119000100) also takes a cart line `{ packageId, quantity, discountPct }`: the
--                                          service, price, GST and plan come from the catalogue, never from the browser. A line whose package
--                                          has no confirmed price keeps the typed price and is flagged PRICE_PENDING (a draft may be saved).
--   4. trigger ba_quotations_price_pending  a quotation with a PRICE_PENDING line can never become final (so never published).
--   5. public.quotation_proposals (+ _versions, _responses)  one web proposal per quotation number: a secret link that stays the same across
--                                          revisions, the Business Associate's approved research insights, the theme, each published snapshot,
--                                          views and the client's answers. Publishing needs a final, approved quotation and approved insights.
--   6. proposal_* functions                the owner's (prepare, approve insights, publish, list, get, WhatsApp request) and the server's
--                                          (public view / respond, WhatsApp claim / finish / status: service role only).
--
-- Safe to run twice. The code works before it is run (the screens say the catalogue / proposals are not set up).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The catalogue
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_packages (
  package_id text primary key check (package_id ~ '^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$'),
  category text not null check (category in ('AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON')),
  service_name text not null check (length(btrim(service_name)) between 1 and 200),
  service_code text check (service_code is null or service_code ~ '^[A-Z][A-Z0-9_]{1,59}$'),
  plan text not null check (plan in ('MONTHLY', 'SEMI_ANNUAL', 'ANNUAL', 'ONE_TIME', 'PER_TEMPLATE', 'QUANTITY', 'RECHARGE')),
  plan_label text check (plan_label is null or length(plan_label) <= 120),
  unit_label text check (unit_label is null or length(unit_label) <= 60),
  description text check (description is null or length(description) <= 1000),
  -- NULL: no confirmed price; a quotation line for it is PRICE_PENDING until the price is confirmed
  price numeric(14, 2) check (price is null or (price >= 0 and price <= 1000000000)),
  gst_rate numeric(5, 2) not null default 18 check (gst_rate between 0 and 100),
  -- NULL: no package limit (any discount still needs the CEO's approval of the quotation)
  max_discount_pct numeric(5, 2) check (max_discount_pct is null or max_discount_pct between 0 and 100),
  recharge_tier text check (recharge_tier is null or length(recharge_tier) <= 80),
  message_type text check (message_type is null or length(message_type) <= 80),
  rate_per_message numeric(10, 4) check (rate_per_message is null or rate_per_message >= 0.16),
  purchasable boolean not null default true,
  policy_note text check (policy_note is null or length(policy_note) <= 500),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  price_confirmed_by uuid references public.profiles (id) on delete set null,
  price_confirmed_at timestamptz,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists catalog_packages_category_idx on public.catalog_packages (category, sort_order);
alter table public.catalog_packages enable row level security;
revoke all on public.catalog_packages from public, anon, authenticated;

create or replace function private.can_manage_catalog()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_role() = 'SUPER_ADMIN' or (private.my_role() = 'DEPARTMENT_HEAD' and private.in_sales_section())
$$;
revoke all on function private.can_manage_catalog() from public, anon, authenticated;

create or replace function private.catalog_json(k public.catalog_packages)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('packageId', k.package_id, 'category', k.category, 'serviceName', k.service_name, 'serviceCode', k.service_code,
    'plan', k.plan, 'planLabel', k.plan_label, 'unitLabel', k.unit_label, 'description', k.description, 'price', k.price, 'gstRate', k.gst_rate,
    'maxDiscountPct', k.max_discount_pct, 'rechargeTier', k.recharge_tier, 'messageType', k.message_type, 'ratePerMessage', k.rate_per_message,
    'purchasable', k.purchasable, 'policyNote', k.policy_note, 'isActive', k.is_active, 'priceConfirmed', k.price is not null,
    'priceConfirmedAt', k.price_confirmed_at)
$$;
revoke all on function private.catalog_json(public.catalog_packages) from public, anon, authenticated;

-- Everyone who makes quotations (the price-list rule: never a Telecaller); the managers also see inactive rows.
create or replace function public.catalog_packages_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.can_read_service_prices() or private.can_manage_catalog()) then
    raise exception 'FORBIDDEN: You cannot open the price list.' using errcode = '42501';
  end if;
  return jsonb_build_object('canManage', private.can_manage_catalog(),
    'items', coalesce((select jsonb_agg(private.catalog_json(k) order by k.category, k.sort_order, k.service_name, k.package_id)
                         from public.catalog_packages k where k.is_active or private.can_manage_catalog()), '[]'::jsonb));
end $$;
revoke all on function public.catalog_packages_list() from public, anon;
grant execute on function public.catalog_packages_list() to authenticated;

-- The workbook import (rows already parsed and checked by the API). Upsert by package ID; nothing is deleted. A price in the workbook is the
-- authoritative price (confirmed by the importer); a blank price leaves the package unpriced (or keeps a price confirmed earlier).
create or replace function public.catalog_import(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_new integer := 0;
  v_upd integer := 0;
  v_ins boolean;
begin
  if not private.can_manage_catalog() then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can import the price catalogue.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 1000 then
    raise exception 'VALIDATION_ERROR: The workbook has no package rows.' using errcode = 'P0001';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.catalog_packages as k (package_id, category, service_name, service_code, plan, plan_label, unit_label, description, price, gst_rate,
        max_discount_pct, recharge_tier, message_type, rate_per_message, purchasable, policy_note, sort_order, is_active, price_confirmed_by, price_confirmed_at,
        imported_at, updated_at)
    values (btrim(r ->> 'packageId'), r ->> 'category', btrim(r ->> 'serviceName'), nullif(r ->> 'serviceCode', ''), r ->> 'plan', nullif(btrim(r ->> 'planLabel'), ''),
        nullif(btrim(r ->> 'unitLabel'), ''), nullif(btrim(r ->> 'description'), ''), nullif(r ->> 'price', '')::numeric, coalesce(nullif(r ->> 'gstRate', '')::numeric, 18),
        nullif(r ->> 'maxDiscountPct', '')::numeric, nullif(btrim(r ->> 'rechargeTier'), ''), nullif(btrim(r ->> 'messageType'), ''),
        nullif(r ->> 'ratePerMessage', '')::numeric, coalesce((r ->> 'purchasable')::boolean, true), nullif(btrim(r ->> 'policyNote'), ''),
        coalesce(nullif(r ->> 'sortOrder', '')::int, 0), true,
        case when nullif(r ->> 'price', '') is not null then private.my_id() end, case when nullif(r ->> 'price', '') is not null then now() end, now(), now())
    on conflict (package_id) do update set
      category = excluded.category, service_name = excluded.service_name, service_code = coalesce(excluded.service_code, k.service_code), plan = excluded.plan,
      plan_label = excluded.plan_label, unit_label = excluded.unit_label, description = coalesce(excluded.description, k.description),
      price = coalesce(excluded.price, k.price), gst_rate = excluded.gst_rate, max_discount_pct = coalesce(excluded.max_discount_pct, k.max_discount_pct),
      recharge_tier = excluded.recharge_tier, message_type = excluded.message_type, rate_per_message = excluded.rate_per_message,
      purchasable = excluded.purchasable, policy_note = excluded.policy_note, sort_order = excluded.sort_order, is_active = true,
      price_confirmed_by = case when excluded.price is not null and excluded.price is distinct from k.price then excluded.price_confirmed_by else k.price_confirmed_by end,
      price_confirmed_at = case when excluded.price is not null and excluded.price is distinct from k.price then excluded.price_confirmed_at else k.price_confirmed_at end,
      imported_at = now(), updated_at = now()
    returning (xmax = 0) into v_ins;
    if v_ins then v_new := v_new + 1; else v_upd := v_upd + 1; end if;
  end loop;
  perform private.write_audit('CATALOG_IMPORTED', 'catalog_packages', null, private.my_department_id(), null,
    jsonb_build_object('rows', jsonb_array_length(p_rows), 'added', v_new, 'updated', v_upd));
  return jsonb_build_object('added', v_new, 'updated', v_upd, 'total', (select count(*) from public.catalog_packages));
end $$;
revoke all on function public.catalog_import(jsonb) from public, anon;
grant execute on function public.catalog_import(jsonb) to authenticated;

-- Authorised pricing confirmation of one package (or its withdrawal: p_price null), its GST and discount limit, and whether it is offered.
create or replace function public.catalog_package_set_price(p_package text, p_price numeric, p_gst numeric, p_max_discount numeric, p_active boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k public.catalog_packages;
begin
  if not private.can_manage_catalog() then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can confirm catalogue prices.' using errcode = '42501';
  end if;
  select * into k from public.catalog_packages where package_id = p_package for update;
  if k.package_id is null then raise exception 'NOT_FOUND: Package not found.' using errcode = 'P0001'; end if;
  if p_price is not null and not k.purchasable then
    raise exception 'VALIDATION_ERROR: % is a pricing policy, not a package: it cannot be given a price.', k.package_id using errcode = 'P0001';
  end if;
  if p_price is not null and (p_price < 0 or p_price > 1000000000) then raise exception 'VALIDATION_ERROR: Enter the price.' using errcode = 'P0001'; end if;
  if p_gst is null or p_gst < 0 or p_gst > 100 then raise exception 'VALIDATION_ERROR: Enter the GST rate (0 to 100).' using errcode = 'P0001'; end if;
  if p_max_discount is not null and (p_max_discount < 0 or p_max_discount > 100) then raise exception 'VALIDATION_ERROR: The discount limit must be 0 to 100 %%.' using errcode = 'P0001'; end if;
  update public.catalog_packages set price = round(p_price, 2), gst_rate = round(p_gst, 2), max_discount_pct = round(p_max_discount, 2), is_active = coalesce(p_active, true),
         price_confirmed_by = case when p_price is distinct from price then private.my_id() else price_confirmed_by end,
         price_confirmed_at = case when p_price is distinct from price then now() else price_confirmed_at end, updated_at = now()
   where package_id = k.package_id returning * into k;
  perform private.write_audit('CATALOG_PRICE_CONFIRMED', 'catalog_packages', null, private.my_department_id(), null,
    jsonb_build_object('package', k.package_id, 'price', k.price, 'gstRate', k.gst_rate, 'maxDiscountPct', k.max_discount_pct, 'active', k.is_active));
  return private.catalog_json(k);
end $$;
revoke all on function public.catalog_package_set_price(text, numeric, numeric, numeric, boolean) from public, anon;
grant execute on function public.catalog_package_set_price(text, numeric, numeric, numeric, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The quotation arithmetic: catalogue lines (latest body 20261119000100, unchanged for service lines)
-- ---------------------------------------------------------------------------
create or replace function private.ba_quote_calc(p_items jsonb, p_gst boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  it jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_flags jsonb := '[]'::jsonb;
  v_code text;
  v_qty numeric;
  v_price numeric;
  v_disc numeric;
  v_rate numeric;
  v_gross bigint;
  v_discp bigint;
  v_base bigint;
  v_gst bigint;
  v_sub bigint := 0; v_dsum bigint := 0; v_tax bigint := 0; v_taxable bigint := 0;
  sp public.service_prices;
  k public.catalog_packages;
  v_name text;
  v_unit text;
  v_pkg jsonb;
  v_n integer := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service to the quotation.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'VALIDATION_ERROR: A quotation can have at most 30 lines.' using errcode = 'P0001'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_n := v_n + 1;
    v_pkg := null;
    begin
      v_qty := (it ->> 'quantity')::numeric; v_price := nullif(it ->> 'unitPrice', '')::numeric;
      v_disc := coalesce(nullif(it ->> 'discountPct', '')::numeric, 0); v_rate := coalesce(nullif(it ->> 'gstRate', '')::numeric, 0);
    exception when others then raise exception 'VALIDATION_ERROR: Line %: the quantity, price, discount and GST rate must be numbers.', v_n using errcode = 'P0001';
    end;
    if v_qty is null or v_qty <= 0 or v_qty > 100000 then raise exception 'VALIDATION_ERROR: Line %: enter a quantity above 0.', v_n using errcode = 'P0001'; end if;
    if v_disc < 0 or v_disc > 100 then raise exception 'VALIDATION_ERROR: Line %: the discount must be between 0 and 100 %%.', v_n using errcode = 'P0001'; end if;
    if length(coalesce(it ->> 'description', '')) > 1500 then raise exception 'VALIDATION_ERROR: Line %: the description is too long.', v_n using errcode = 'P0001'; end if;

    if nullif(it ->> 'packageId', '') is not null then
      -- a catalogue line: everything but the quantity, the discount and the description is the catalogue's
      select * into k from public.catalog_packages where package_id = it ->> 'packageId' and is_active;
      if k.package_id is null then raise exception 'VALIDATION_ERROR: Line %: this package is not in the catalogue.', v_n using errcode = 'P0001'; end if;
      if not k.purchasable then
        raise exception 'VALIDATION_ERROR: Line %: % is a pricing policy (%), not a package that can be sold.', v_n, k.package_id, coalesce(k.policy_note, 'minimum rate') using errcode = 'P0001';
      end if;
      if k.plan = 'RECHARGE' and (k.rate_per_message is null or k.rate_per_message < 0.16) then
        raise exception 'VALIDATION_ERROR: Line %: the recharge rate cannot be below Rs 0.16 a message.', v_n using errcode = 'P0001';
      end if;
      v_code := coalesce(k.service_code, 'PKG_' || left(regexp_replace(upper(k.package_id), '[^A-Z0-9]+', '_', 'g'), 55));
      v_name := k.service_name;
      v_unit := coalesce(k.unit_label, k.plan_label, initcap(replace(lower(k.plan), '_', '-')));
      v_rate := k.gst_rate;
      if k.price is null then
        -- no confirmed price: the typed price is kept as a proposal and the line can never be finalised (trigger below)
        if v_price is null or v_price < 0 or v_price > 1000000000 then v_price := 0; end if;
        if v_disc > 0 then raise exception 'VALIDATION_ERROR: Line %: a discount needs a confirmed package price.', v_n using errcode = 'P0001'; end if;
        v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'packageId', k.package_id, 'kind', 'PRICE_PENDING',
          'message', format('%s (%s) has no confirmed price: an authorised price is needed before the quotation can be finalised.', v_name, k.package_id));
      else
        v_price := k.price;
        if k.max_discount_pct is not null and v_disc > k.max_discount_pct then
          raise exception 'FORBIDDEN: Line %: the discount is above the % %% allowed for package %.', v_n, k.max_discount_pct, k.package_id using errcode = '42501';
        end if;
      end if;
      v_pkg := jsonb_build_object('packageId', k.package_id, 'category', k.category, 'plan', k.plan, 'planLabel', k.plan_label,
        'pricePending', k.price is null, 'rechargeTier', k.recharge_tier, 'messageType', k.message_type, 'ratePerMessage', k.rate_per_message,
        'messages', case when k.plan = 'RECHARGE' and k.rate_per_message > 0 and k.price is not null then floor(k.price / k.rate_per_message) * v_qty end);
    else
      v_code := it ->> 'serviceCode';
      select name into v_name from public.crm_services where code = v_code and is_active;
      if v_name is null then raise exception 'VALIDATION_ERROR: Line %: choose a service from the catalogue.', v_n using errcode = 'P0001'; end if;
      if v_price is null or v_price < 0 or v_price > 1000000000 then raise exception 'VALIDATION_ERROR: Line %: enter the unit price.', v_n using errcode = 'P0001'; end if;
      if v_rate < 0 or v_rate > 100 then raise exception 'VALIDATION_ERROR: Line %: the GST rate must be between 0 and 100.', v_n using errcode = 'P0001'; end if;
      select * into sp from public.service_prices where service_code = v_code and is_active;
      v_unit := coalesce(sp.unit_label, 'one time');
      if sp.service_code is null then
        v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'kind', 'NOT_IN_PRICE_LIST', 'message', format('%s has no approved price: the price was typed in.', v_name));
        if v_disc > 0 then raise exception 'VALIDATION_ERROR: Line %: a discount needs an approved price list entry that allows it.', v_n using errcode = 'P0001'; end if;
      else
        if v_price <> sp.unit_price then
          v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'kind', 'PRICE_DIFFERS', 'message', format('%s: the price differs from the approved price (%s).', v_name, sp.unit_price));
        end if;
        if v_disc > sp.max_discount_pct then
          raise exception 'FORBIDDEN: Line %: the discount is above the % %% the Department Head allows for %.', v_n, sp.max_discount_pct, v_name using errcode = '42501';
        end if;
        if p_gst and v_rate <> sp.gst_rate then
          v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'kind', 'GST_DIFFERS', 'message', format('%s: the GST rate differs from the approved rate (%s %%).', v_name, sp.gst_rate));
        end if;
      end if;
    end if;
    v_gross := round(v_qty * v_price * 100)::bigint;
    v_discp := round(v_gross * v_disc / 100)::bigint;
    v_base := v_gross - v_discp;
    v_gst := case when p_gst then round(v_base * v_rate / 100)::bigint else 0 end;
    v_sub := v_sub + v_gross; v_dsum := v_dsum + v_discp; v_taxable := v_taxable + v_base; v_tax := v_tax + v_gst;
    v_lines := v_lines || (jsonb_build_object('position', v_n, 'serviceCode', v_code, 'name', v_name, 'description', nullif(btrim(coalesce(it ->> 'description', '')), ''),
      'unitLabel', v_unit, 'quantity', v_qty, 'unitPrice', v_price, 'discountPct', v_disc, 'gstRate', case when p_gst then v_rate else 0 end,
      'amount', round(v_gross / 100.0, 2), 'discount', round(v_discp / 100.0, 2), 'taxable', round(v_base / 100.0, 2), 'gst', round(v_gst / 100.0, 2), 'total', round((v_base + v_gst) / 100.0, 2))
      || coalesce(v_pkg, '{}'::jsonb));
  end loop;
  return jsonb_build_object('lines', v_lines, 'flags', v_flags, 'subtotal', round(v_sub / 100.0, 2), 'discountTotal', round(v_dsum / 100.0, 2),
    'taxableTotal', round(v_taxable / 100.0, 2), 'taxTotal', round(v_tax / 100.0, 2), 'total', round((v_taxable + v_tax) / 100.0, 2));
end $$;
revoke all on function private.ba_quote_calc(jsonb, boolean) from public, anon, authenticated;

-- 4. A quotation with an unconfirmed package price is never finalised (and so never published or sent).
create or replace function private.tg_quotation_price_pending()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if ((new.status = 'FINAL' and (tg_op = 'INSERT' or old.status = 'DRAFT'))
      or (new.status = 'DRAFT' and new.claim_by is not null and (tg_op = 'INSERT' or new.claim_at is distinct from old.claim_at)))
     and exists (select 1 from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) i where coalesce((i ->> 'pricePending')::boolean, false)) then
    raise exception 'VALIDATION_ERROR: Some packages have no confirmed price. Ask the Super Admin or the Sales Department Head to confirm them, then save the quotation again.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_quotation_price_pending() from public, anon, authenticated;
drop trigger if exists ba_quotations_price_pending on public.ba_quotations;
create trigger ba_quotations_price_pending before insert or update on public.ba_quotations
  for each row execute function private.tg_quotation_price_pending();

-- ---------------------------------------------------------------------------
-- 5. Proposals
-- ---------------------------------------------------------------------------
create table if not exists public.quotation_proposals (
  id uuid primary key default gen_random_uuid(),
  quotation_no text not null unique,
  -- the revision the proposal is prepared from (the latest one the owner opened); the published one is in the versions
  quotation_id uuid not null references public.ba_quotations (id) on delete cascade,
  customer_id uuid references public.customers (id) on delete cascade,
  contact_id uuid references public.ba_contacts (id) on delete set null,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  department_id uuid references public.departments (id) on delete set null,
  team_id uuid references public.teams (id) on delete set null,
  -- the secret part of the public link (24 random bytes, url-safe); the same for every revision
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  insights jsonb not null default '{}'::jsonb check (jsonb_typeof(insights) = 'object' and pg_column_size(insights) <= 20000),
  insights_approved_at timestamptz,
  insights_approved_by uuid references public.profiles (id) on delete set null,
  theme jsonb check (theme is null or (jsonb_typeof(theme) = 'object' and pg_column_size(theme) <= 4000)),
  theme_source text check (theme_source is null or theme_source in ('AI', 'PRESET')),
  version integer not null default 0 check (version >= 0),
  published_quotation_id uuid references public.ba_quotations (id) on delete set null,
  first_published_at timestamptz,
  published_at timestamptz,
  expires_at timestamptz,
  sent_at timestamptz,
  view_count integer not null default 0,
  last_viewed_at timestamptz,
  response text not null default 'NONE' check (response in ('NONE', 'ACCEPTED', 'CHANGES_REQUESTED')),
  response_version integer,
  response_quotation_id uuid references public.ba_quotations (id) on delete set null,
  response_note text check (response_note is null or length(response_note) <= 2000),
  response_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quotation_proposals_owner_idx on public.quotation_proposals (owner_id, updated_at desc);
create index if not exists quotation_proposals_quotation_idx on public.quotation_proposals (quotation_id);
alter table public.quotation_proposals enable row level security;
revoke all on public.quotation_proposals from public, anon, authenticated;

create table if not exists public.quotation_proposal_versions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.quotation_proposals (id) on delete cascade,
  version integer not null check (version >= 1),
  quotation_id uuid not null references public.ba_quotations (id) on delete cascade,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  expires_at timestamptz not null,
  published_by uuid references public.profiles (id) on delete set null,
  published_at timestamptz not null default now(),
  unique (proposal_id, version)
);
alter table public.quotation_proposal_versions enable row level security;
revoke all on public.quotation_proposal_versions from public, anon, authenticated;

create table if not exists public.quotation_proposal_responses (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.quotation_proposals (id) on delete cascade,
  version integer not null,
  quotation_id uuid not null references public.ba_quotations (id) on delete cascade,
  kind text not null check (kind in ('ACCEPTED', 'CHANGES_REQUESTED')),
  name text check (name is null or length(name) <= 120),
  note text check (note is null or length(note) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists quotation_proposal_responses_idx on public.quotation_proposal_responses (proposal_id, created_at desc);
alter table public.quotation_proposal_responses enable row level security;
revoke all on public.quotation_proposal_responses from public, anon, authenticated;

create table if not exists public.proposal_whatsapp_dispatches (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.quotation_proposals (id) on delete cascade,
  version integer not null,
  dedupe_key text not null unique check (length(dedupe_key) <= 300),
  status text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'DRY_RUN', 'ACCEPTED', 'DELIVERED', 'READ', 'RETRY', 'FAILED', 'SKIPPED')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  recipient_masked text check (length(recipient_masked) <= 40),
  provider_ref text check (length(provider_ref) <= 200),
  response_code integer,
  detail text check (length(detail) <= 500),
  requested_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists proposal_whatsapp_proposal_idx on public.proposal_whatsapp_dispatches (proposal_id, created_at desc);
create index if not exists proposal_whatsapp_due_idx on public.proposal_whatsapp_dispatches (status, next_attempt_at) where status in ('PENDING', 'RETRY', 'PROCESSING');
create index if not exists proposal_whatsapp_ref_idx on public.proposal_whatsapp_dispatches (provider_ref) where provider_ref is not null;
alter table public.proposal_whatsapp_dispatches enable row level security;
revoke all on public.proposal_whatsapp_dispatches from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Proposal helpers
-- ---------------------------------------------------------------------------
-- The client's number (WhatsApp, else mobile), ten digits, the CRM's Indian-number rule.
create or replace function private.proposal_number(p public.quotation_proposals)
returns text language sql stable security definer set search_path = '' as $$
  select private.lead_wa_number(p.customer_id)
$$;
revoke all on function private.proposal_number(public.quotation_proposals) from public, anon, authenticated;

-- What the tracking screens show: the lifecycle (draft / published), the delivery and the client's answer stay separate; `state` is the one
-- word the list shows (Expired > Accepted > Changes requested > Viewed > Sent > Published > Draft).
create or replace function private.proposal_json(p public.quotation_proposals)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'quotationNo', p.quotation_no, 'quotationId', p.quotation_id, 'publishedQuotationId', p.published_quotation_id,
    'customerId', p.customer_id, 'contactId', p.contact_id, 'token', p.token, 'version', p.version,
    'insights', p.insights, 'insightsApproved', p.insights_approved_at is not null, 'insightsApprovedAt', p.insights_approved_at,
    'theme', p.theme, 'themeSource', p.theme_source,
    'lifecycle', case when p.version = 0 then 'DRAFT' else 'PUBLISHED' end,
    'publishedAt', p.published_at, 'firstPublishedAt', p.first_published_at, 'expiresAt', p.expires_at, 'expired', p.expires_at is not null and p.expires_at < now(),
    'sentAt', p.sent_at, 'viewCount', p.view_count, 'lastViewedAt', p.last_viewed_at,
    'response', p.response, 'responseVersion', p.response_version, 'responseNote', p.response_note, 'responseAt', p.response_at,
    'state', case when p.version = 0 then 'DRAFT'
                  when p.expires_at < now() and p.response <> 'ACCEPTED' then 'EXPIRED'
                  when p.response = 'ACCEPTED' then 'ACCEPTED'
                  when p.response = 'CHANGES_REQUESTED' then 'CHANGES_REQUESTED'
                  when p.view_count > 0 then 'VIEWED'
                  when p.sent_at is not null then 'SENT'
                  else 'PUBLISHED' end,
    'client', (select jsonb_build_object('name', l.name, 'company', l.company, 'city', l.city, 'businessCategory', l.business_category) from public.customers l where l.id = p.customer_id),
    'total', (select q.total from public.ba_quotations q where q.id = coalesce(p.published_quotation_id, p.quotation_id)),
    'whatsapp', (select jsonb_build_object('status', w.status, 'detail', w.detail, 'attempts', w.attempts, 'recipient', w.recipient_masked, 'version', w.version, 'updatedAt', w.updated_at)
                   from public.proposal_whatsapp_dispatches w where w.proposal_id = p.id order by w.created_at desc limit 1),
    'isMine', p.owner_id = private.my_id(),
    'updatedAt', p.updated_at)
$$;
revoke all on function private.proposal_json(public.quotation_proposals) from public, anon, authenticated;

-- Whoever sees the quotation sees its proposal (read only); only the quotation's owner prepares, publishes and sends it.
create or replace function private.proposal_visible(p public.quotation_proposals)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ba_quotations q where q.id = p.quotation_id and private.quotation_visible(q))
$$;
revoke all on function private.proposal_visible(public.quotation_proposals) from public, anon, authenticated;

create or replace function private.proposal_mine(p_id uuid)
returns public.quotation_proposals language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
begin
  select * into p from public.quotation_proposals where id = p_id for update;
  if p.id is null or not private.proposal_visible(p) then raise exception 'NOT_FOUND: Proposal not found.' using errcode = 'P0001'; end if;
  if p.owner_id is distinct from private.my_id() then
    raise exception 'FORBIDDEN: Only the Business Associate who prepared this quotation can change, publish or send its proposal.' using errcode = '42501';
  end if;
  return p;
end $$;
revoke all on function private.proposal_mine(uuid) from public, anon, authenticated;

-- Insights: { overview, strengths[], opportunities[], competitors[] }, short plain sentences the Business Associate approved.
create or replace function private.proposal_check_insights(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v_out jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: The insights are not valid.' using errcode = 'P0001'; end if;
  if p ? 'overview' and jsonb_typeof(p -> 'overview') = 'string' then
    if length(p ->> 'overview') > 600 then raise exception 'VALIDATION_ERROR: The overview is too long (600 characters at most).' using errcode = 'P0001'; end if;
    v_out := v_out || jsonb_build_object('overview', btrim(p ->> 'overview'));
  end if;
  foreach k in array array['strengths', 'opportunities', 'competitors'] loop
    if p ? k then
      if jsonb_typeof(p -> k) <> 'array' or jsonb_array_length(p -> k) > 6
         or exists (select 1 from jsonb_array_elements(p -> k) e where jsonb_typeof(e) <> 'string' or length(e #>> '{}') > 300) then
        raise exception 'VALIDATION_ERROR: Each insight list holds at most 6 points of up to 300 characters.' using errcode = 'P0001';
      end if;
      v_out := v_out || jsonb_build_object(k, coalesce((select jsonb_agg(btrim(e #>> '{}')) from jsonb_array_elements(p -> k) e where btrim(e #>> '{}') <> ''), '[]'::jsonb));
    end if;
  end loop;
  return v_out;
end $$;
revoke all on function private.proposal_check_insights(jsonb) from public, anon, authenticated;

-- Theme tokens (already validated by the API, checked again for shape): colours are #rrggbb only.
create or replace function private.proposal_check_theme(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  k text;
begin
  if p is null then return null; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: The theme is not valid.' using errcode = 'P0001'; end if;
  foreach k in array array['primary', 'accent', 'background', 'surface', 'text', 'muted'] loop
    if coalesce(p ->> k, '') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'VALIDATION_ERROR: The theme colours are not valid.' using errcode = 'P0001'; end if;
  end loop;
  if coalesce(p ->> 'font', 'sans') not in ('sans', 'serif') or length(coalesce(p ->> 'preset', '')) > 40 or length(coalesce(p ->> 'mood', '')) > 120 then
    raise exception 'VALIDATION_ERROR: The theme is not valid.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('preset', p ->> 'preset', 'primary', p ->> 'primary', 'accent', p ->> 'accent', 'background', p ->> 'background',
    'surface', p ->> 'surface', 'text', p ->> 'text', 'muted', p ->> 'muted', 'font', coalesce(p ->> 'font', 'sans'), 'mood', p ->> 'mood');
end $$;
revoke all on function private.proposal_check_theme(jsonb) from public, anon, authenticated;

-- What the client sees: approved facts only. Never internal notes, call history, price-list or approval details, flags or other clients.
create or replace function private.proposal_snapshot(p public.quotation_proposals, q public.ba_quotations, p_version integer, p_expires timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', p_version, 'quotationNo', q.quotation_no, 'revision', q.revision,
    'business', (select jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'contactName', split_part(btrim(coalesce(l.name, '')), ' ', 1),
                   'category', nullif(btrim(l.business_category), ''), 'city', nullif(btrim(l.city), ''))
                   from public.customers l where l.id = q.customer_id),
    'theme', p.theme,
    'insights', p.insights,
    'solutions', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'category', i ->> 'category',
                   'benefit', coalesce(nullif(q.content -> 'serviceDescriptions' ->> (i ->> 'serviceCode'), ''), nullif(i ->> 'description', ''))) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
    'investment', jsonb_build_object(
      'lines', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'packageId', i ->> 'packageId', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'quantity', (i ->> 'quantity')::numeric, 'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric,
                   'discount', (i ->> 'discount')::numeric, 'gst', (i ->> 'gst')::numeric, 'total', (i ->> 'total')::numeric,
                   'messageType', i ->> 'messageType', 'ratePerMessage', (i ->> 'ratePerMessage')::numeric, 'messages', (i ->> 'messages')::numeric) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
      'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxTotal', q.tax_total, 'total', q.total, 'gstApplicable', q.gst_applicable),
    'validUntil', q.valid_until, 'expiresAt', p_expires, 'paymentTerms', q.payment_terms, 'timeline', q.timeline,
    'associate', (select jsonb_build_object('name', b.full_name, 'phone', private.mobile10(b.phone), 'email', b.email) from public.profiles b where b.id = p.owner_id))
$$;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. The owner's functions
-- ---------------------------------------------------------------------------
-- Create or update the proposal of a quotation (its owner only): the draft insights and theme. Any change to the insights withdraws their approval.
create or replace function public.proposal_prepare(p_quotation uuid, p_insights jsonb default null, p_theme jsonb default null, p_theme_source text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  p public.quotation_proposals;
  v_ins jsonb := case when p_insights is null then null else private.proposal_check_insights(p_insights) end;
  v_theme jsonb := private.proposal_check_theme(p_theme);
begin
  q := private.quotation_mine(p_quotation);
  if q.customer_id is null then raise exception 'VALIDATION_ERROR: The quotation has no client.' using errcode = 'P0001'; end if;
  if p_theme_source is not null and p_theme_source not in ('AI', 'PRESET') then raise exception 'VALIDATION_ERROR: Unknown theme source.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where quotation_no = q.quotation_no for update;
  if p.id is null then
    insert into public.quotation_proposals (quotation_no, quotation_id, customer_id, contact_id, owner_id, department_id, team_id, token, insights, theme, theme_source)
    values (q.quotation_no, q.id, q.customer_id, q.contact_id, q.owner_id, q.department_id, q.team_id,
            rtrim(translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), '='), coalesce(v_ins, '{}'::jsonb), v_theme, case when v_theme is not null then coalesce(p_theme_source, 'PRESET') end)
    on conflict (quotation_no) do nothing
    returning * into p;
    if p.id is null then select * into p from public.quotation_proposals where quotation_no = q.quotation_no for update; end if;
  end if;
  if p.owner_id is distinct from private.my_id() then
    raise exception 'FORBIDDEN: Only the Business Associate who prepared this quotation can prepare its proposal.' using errcode = '42501';
  end if;
  update public.quotation_proposals set
    -- the newest revision of the number is the one being prepared
    quotation_id = case when q.revision >= coalesce((select x.revision from public.ba_quotations x where x.id = quotation_id), 0) then q.id else quotation_id end,
    insights = coalesce(v_ins, insights),
    insights_approved_at = case when v_ins is not null and v_ins is distinct from insights then null else insights_approved_at end,
    insights_approved_by = case when v_ins is not null and v_ins is distinct from insights then null else insights_approved_by end,
    theme = coalesce(v_theme, theme), theme_source = case when v_theme is not null then coalesce(p_theme_source, 'PRESET') else theme_source end,
    updated_at = now()
  where id = p.id returning * into p;
  return private.proposal_json(p);
end $$;
revoke all on function public.proposal_prepare(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.proposal_prepare(uuid, jsonb, jsonb, text) to authenticated;

create or replace function public.proposal_approve_insights(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
begin
  if coalesce(jsonb_array_length(p.insights -> 'strengths'), 0) + coalesce(jsonb_array_length(p.insights -> 'opportunities'), 0) = 0 and coalesce(p.insights ->> 'overview', '') = '' then
    raise exception 'VALIDATION_ERROR: Add at least one insight (or an overview) before approving.' using errcode = 'P0001';
  end if;
  update public.quotation_proposals set insights_approved_at = now(), insights_approved_by = private.my_id(), updated_at = now() where id = p.id returning * into p;
  return private.proposal_json(p);
end $$;
revoke all on function public.proposal_approve_insights(uuid) from public, anon;
grant execute on function public.proposal_approve_insights(uuid) to authenticated;

-- Approve and publish: the latest revision must be final (so its discount was approved and every package price confirmed), still valid, and the
-- insights approved. Each publish is a new version with the same link; the client's earlier answer is kept in the history and cleared.
create or replace function public.proposal_publish(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  q public.ba_quotations;
  v_exp timestamptz;
  v_ver integer;
begin
  select * into q from public.ba_quotations where id = p.quotation_id for update;
  if q.status = 'DRAFT' then
    raise exception 'VALIDATION_ERROR: Finalise the quotation first (its discount approved and every package price confirmed).' using errcode = 'P0001';
  end if;
  if q.status not in ('FINAL', 'SENT') then raise exception 'CONFLICT: This quotation is % and cannot be published.', lower(q.status) using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(q.items) i where coalesce((i ->> 'pricePending')::boolean, false)) then
    raise exception 'VALIDATION_ERROR: Some packages have no confirmed price.' using errcode = 'P0001';
  end if;
  if q.valid_until is null or q.valid_until < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'VALIDATION_ERROR: This quotation''s validity has passed. Create a revision with a new validity period.' using errcode = 'P0001';
  end if;
  if p.insights_approved_at is null then raise exception 'VALIDATION_ERROR: Review and approve the business insights first.' using errcode = 'P0001'; end if;
  if p.theme is null then raise exception 'VALIDATION_ERROR: Choose the proposal theme first.' using errcode = 'P0001'; end if;
  -- valid to the end of the quotation's last valid day (India time)
  v_exp := ((q.valid_until + 1)::timestamp at time zone 'Asia/Kolkata');
  v_ver := p.version + 1;
  insert into public.quotation_proposal_versions (proposal_id, version, quotation_id, snapshot, expires_at, published_by)
  values (p.id, v_ver, q.id, private.proposal_snapshot(p, q, v_ver, v_exp), v_exp, private.my_id());
  update public.quotation_proposals set version = v_ver, published_quotation_id = q.id, published_at = now(), first_published_at = coalesce(first_published_at, now()),
         expires_at = v_exp, response = 'NONE', response_version = null, response_quotation_id = null, response_note = null, response_at = null, updated_at = now()
   where id = p.id returning * into p;
  -- the quotation is now with the client (the web link is its delivery)
  if q.status = 'FINAL' then
    update public.ba_quotations set status = 'SENT', sent_at = now(), sent_by = private.my_id(), sent_channels = array['WEB'], sent_to = 'web proposal', updated_at = now() where id = q.id;
  end if;
  perform private.write_audit('PROPOSAL_PUBLISHED', 'ba_quotation', q.id, q.department_id, q.team_id, jsonb_build_object('proposal', p.id, 'version', v_ver, 'number', q.quotation_no, 'revision', q.revision));
  return private.proposal_json(p);
end $$;
revoke all on function public.proposal_publish(uuid) from public, anon;
grant execute on function public.proposal_publish(uuid) to authenticated;

create or replace function public.proposal_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
begin
  select * into p from public.quotation_proposals where id = p_id;
  if p.id is null or not private.proposal_visible(p) then raise exception 'NOT_FOUND: Proposal not found.' using errcode = 'P0001'; end if;
  return private.proposal_json(p) || jsonb_build_object(
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'quotationId', v.quotation_id, 'revision', (v.snapshot ->> 'revision')::int,
                    'total', (v.snapshot -> 'investment' ->> 'total')::numeric, 'publishedAt', v.published_at, 'expiresAt', v.expires_at) order by v.version desc)
                    from public.quotation_proposal_versions v where v.proposal_id = p.id), '[]'::jsonb),
    'responses', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'version', r.version, 'name', r.name, 'note', r.note, 'at', r.created_at) order by r.created_at desc)
                    from public.quotation_proposal_responses r where r.proposal_id = p.id), '[]'::jsonb),
    'snapshot', (select v.snapshot from public.quotation_proposal_versions v where v.proposal_id = p.id and v.version = p.version),
    -- what publishing now would show the client (the Business Associate's "Preview" before "Approve and publish")
    'preview', (select private.proposal_snapshot(p, q, p.version + 1, coalesce(((q.valid_until + 1)::timestamp at time zone 'Asia/Kolkata'), now()))
                  from public.ba_quotations q where q.id = p.quotation_id));
end $$;
revoke all on function public.proposal_get(uuid) from public, anon;
grant execute on function public.proposal_get(uuid) to authenticated;

-- The proposal of a quotation number, or null (the editor asks this).
create or replace function public.proposal_for_quotation(p_quotation uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  v_id uuid;
begin
  select * into q from public.ba_quotations where id = p_quotation;
  if q.id is null or not private.quotation_visible(q) then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  select id into v_id from public.quotation_proposals where quotation_no = q.quotation_no;
  return case when v_id is null then null else public.proposal_get(v_id) end;
end $$;
revoke all on function public.proposal_for_quotation(uuid) from public, anon;
grant execute on function public.proposal_for_quotation(uuid) to authenticated;

-- Proposal tracking (the caller's own, or what their quotation visibility allows), newest first, paged.
create or replace function public.proposal_list(p_filter jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v jsonb;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  with vis as (
    select p.* from public.quotation_proposals p
     where (case when coalesce((f ->> 'mine')::boolean, true) then p.owner_id = private.my_id() else private.proposal_visible(p) end))
  select jsonb_build_object('total', (select count(*) from vis),
    'items', coalesce((select jsonb_agg(private.proposal_json(x) order by x.updated_at desc)
                         from (select * from vis order by updated_at desc offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) x), '[]'::jsonb))
    into v;
  return v;
end $$;
revoke all on function public.proposal_list(jsonb, integer, integer) from public, anon;
grant execute on function public.proposal_list(jsonb, integer, integer) to authenticated;

-- "Send via WhatsApp": one message per proposal version and number. A second click returns the same message; a failed or skipped one is
-- queued again only with p_resend.
create or replace function public.proposal_whatsapp_request(p_id uuid, p_resend boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  v_num text := private.proposal_number(p);
  w public.proposal_whatsapp_dispatches;
  v_key text;
begin
  if p.version = 0 then raise exception 'VALIDATION_ERROR: Publish the proposal first.' using errcode = 'P0001'; end if;
  if p.expires_at < now() then raise exception 'VALIDATION_ERROR: This proposal has expired. Revise and publish it again.' using errcode = 'P0001'; end if;
  if v_num is null then raise exception 'VALIDATION_ERROR: The client has no valid WhatsApp or mobile number on the CRM record.' using errcode = 'P0001'; end if;
  v_key := 'PROPWA|' || p.id || '|' || p.version || '|' || v_num;
  insert into public.proposal_whatsapp_dispatches (proposal_id, version, dedupe_key, recipient_masked, requested_by)
  values (p.id, p.version, v_key, left(v_num, 2) || 'XXXXXX' || right(v_num, 2), private.my_id())
  on conflict (dedupe_key) do nothing returning * into w;
  if w.id is null then
    select * into w from public.proposal_whatsapp_dispatches where dedupe_key = v_key for update;
    if coalesce(p_resend, false) and w.status in ('FAILED', 'SKIPPED', 'DRY_RUN') then
      update public.proposal_whatsapp_dispatches set status = 'PENDING', attempts = 0, next_attempt_at = now(), detail = null, failed_at = null, requested_by = private.my_id(), updated_at = now()
       where id = w.id returning * into w;
    end if;
  end if;
  return jsonb_build_object('id', w.id, 'status', w.status, 'detail', w.detail, 'recipient', w.recipient_masked, 'version', w.version, 'attempts', w.attempts);
end $$;
revoke all on function public.proposal_whatsapp_request(uuid, boolean) from public, anon;
grant execute on function public.proposal_whatsapp_request(uuid, boolean) to authenticated;

-- "Copy link" counts as sent when nothing else marked it (the owner shared the link themselves).
create or replace function public.proposal_mark_shared(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
begin
  if p.version = 0 then raise exception 'VALIDATION_ERROR: Publish the proposal first.' using errcode = 'P0001'; end if;
  update public.quotation_proposals set sent_at = coalesce(sent_at, now()), updated_at = now() where id = p.id returning * into p;
  return private.proposal_json(p);
end $$;
revoke all on function public.proposal_mark_shared(uuid) from public, anon;
grant execute on function public.proposal_mark_shared(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The public link (the API calls these with the service role after its rate limit; never open to anon)
-- ---------------------------------------------------------------------------
create or replace function public.proposal_public_view(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  if p.expires_at < now() then
    -- only the name and the Business Associate, so the client knows whom to ask for a new one
    return jsonb_build_object('expired', true, 'expiresAt', p.expires_at, 'business', v.snapshot -> 'business', 'theme', v.snapshot -> 'theme', 'associate', v.snapshot -> 'associate');
  end if;
  if coalesce(p_count, true) then
    update public.quotation_proposals set view_count = view_count + 1, last_viewed_at = now() where id = p.id;
  end if;
  return v.snapshot || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

-- The client's answer to the version they are looking at. Acceptance is tied to that exact published revision; it is not a payment.
create or replace function public.proposal_public_respond(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  q public.ba_quotations;
  v_client text;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_kind not in ('ACCEPTED', 'CHANGES_REQUESTED') then raise exception 'VALIDATION_ERROR: Unknown answer.' using errcode = 'P0001'; end if;
  if p_kind = 'CHANGES_REQUESTED' and length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'VALIDATION_ERROR: Tell us what you would like changed.' using errcode = 'P0001';
  end if;
  select * into p from public.quotation_proposals where token = p_token for update;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p.expires_at < now() then raise exception 'CONFLICT: This proposal has expired. Please contact your Business Associate for an updated one.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  if p.response = 'ACCEPTED' and p.response_version = p.version then
    raise exception 'CONFLICT: You have already accepted this proposal.' using errcode = 'P0001';
  end if;
  select * into q from public.ba_quotations where id = p.published_quotation_id for update;
  insert into public.quotation_proposal_responses (proposal_id, version, quotation_id, kind, name, note)
  values (p.id, p.version, q.id, p_kind, nullif(left(btrim(coalesce(p_name, '')), 120), ''), nullif(left(btrim(coalesce(p_note, '')), 2000), ''));
  update public.quotation_proposals set response = p_kind, response_version = p.version, response_quotation_id = q.id,
         response_note = nullif(left(btrim(coalesce(p_note, '')), 2000), ''), response_at = now(), updated_at = now()
   where id = p.id returning * into p;
  if p_kind = 'ACCEPTED' and q.status = 'SENT' then
    -- the quotation's own outcome (the Accounts payment process is separate and unchanged)
    update public.ba_quotations set status = 'ACCEPTED', outcome_at = now(), outcome_by = null,
           outcome_note = left('Accepted by the client on the web proposal (version ' || p.version || ')' || coalesce(': ' || nullif(btrim(p_note), ''), '.'), 2000), updated_at = now()
     where id = q.id;
  end if;
  select coalesce(nullif(btrim(l.company), ''), l.name) into v_client from public.customers l where l.id = p.customer_id;
  perform private.notify_once(p.owner_id, case when p_kind = 'ACCEPTED' then 'PROPOSAL_ACCEPTED' else 'PROPOSAL_CHANGES_REQUESTED' end,
    left(coalesce(v_client, 'A client') || case when p_kind = 'ACCEPTED' then ' accepted the proposal' else ' asked for changes to the proposal' end, 200),
    left(case when p_kind = 'ACCEPTED' then q.quotation_no || ' revision ' || q.revision || ' was accepted. Acceptance is not a payment: the usual Accounts process applies.'
              else coalesce(nullif(btrim(p_note), ''), 'Open the proposal to see the request.') end, 1000),
    'ba_quotation', q.id, jsonb_build_object('proposalId', p.id, 'quotationId', q.id, 'version', p.version), case when p_kind = 'ACCEPTED' then 'normal' else 'urgent' end);
  perform private.write_audit(case when p_kind = 'ACCEPTED' then 'PROPOSAL_ACCEPTED' else 'PROPOSAL_CHANGES_REQUESTED' end, 'ba_quotation', q.id, q.department_id, q.team_id,
    jsonb_build_object('proposal', p.id, 'version', p.version, 'revision', q.revision));
  return jsonb_build_object('response', p.response, 'version', p.version, 'respondedAt', p.response_at);
end $$;
revoke all on function public.proposal_public_respond(text, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.proposal_public_respond(text, integer, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. The proposal WhatsApp message (server only), as the demo message: claim, finish, delivery report
-- ---------------------------------------------------------------------------
create or replace function public.proposal_whatsapp_claim(p_limit integer default 5, p_mode text default 'dry_run', p_lease_seconds integer default 300)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.proposal_whatsapp_dispatches;
  p public.quotation_proposals;
  v_ids uuid[] := '{}';
  v_why text;
begin
  if p_mode not in ('dry_run', 'live') then raise exception 'VALIDATION_ERROR: Unknown mode.' using errcode = 'P0001'; end if;
  -- a live attempt whose result was never recorded is not repeated (it may have been sent)
  update public.proposal_whatsapp_dispatches
     set status = case when p_mode = 'live' then 'FAILED' else 'PENDING' end,
         detail = case when p_mode = 'live' then 'The result of the last attempt was not recorded. It was not repeated so the client is not sent it twice; use Send again.' else detail end,
         failed_at = case when p_mode = 'live' then now() else failed_at end, locked_until = null, updated_at = now()
   where status = 'PROCESSING' and locked_until < now();
  for x in
    select * from public.proposal_whatsapp_dispatches w
     where w.status in ('PENDING', 'RETRY') and w.next_attempt_at <= now()
     order by w.next_attempt_at, w.created_at
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    select * into p from public.quotation_proposals where id = x.proposal_id;
    v_why := case
      when p.version <> x.version then 'A newer version was published; send that one.'
      when p.expires_at < now() then 'The proposal has expired.'
      when private.proposal_number(p) is null then 'The client has no valid WhatsApp or mobile number.' end;
    if v_why is not null then
      update public.proposal_whatsapp_dispatches set status = 'SKIPPED', detail = v_why, locked_until = null, updated_at = now() where id = x.id;
      continue;
    end if;
    update public.proposal_whatsapp_dispatches set status = 'PROCESSING', attempts = x.attempts + 1,
           locked_until = now() + make_interval(secs => greatest(30, coalesce(p_lease_seconds, 300))), updated_at = now()
     where id = x.id;
    v_ids := v_ids || x.id;
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', w.id, 'attempts', w.attempts, 'proposalId', pp.id, 'version', w.version, 'token', pp.token,
             'customerName', l.name, 'businessName', coalesce(nullif(btrim(l.company), ''), l.name), 'to', '+91' || private.proposal_number(pp),
             'total', q.total, 'quotationNo', q.quotation_no, 'revision', q.revision, 'expiresAt', pp.expires_at,
             'associateName', b.full_name, 'associatePhone', private.mobile10(b.phone)) order by w.created_at)
      from public.proposal_whatsapp_dispatches w
      join public.quotation_proposals pp on pp.id = w.proposal_id
      join public.customers l on l.id = pp.customer_id
      left join public.ba_quotations q on q.id = pp.published_quotation_id
      left join public.profiles b on b.id = pp.owner_id
     where w.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.proposal_whatsapp_claim(integer, text, integer) from public, anon, authenticated;
grant execute on function public.proposal_whatsapp_claim(integer, text, integer) to service_role;

create or replace function public.proposal_whatsapp_finish(p_dispatch uuid, p_outcome text, p_detail text default null, p_response_code integer default null, p_ref text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.proposal_whatsapp_dispatches;
  p public.quotation_proposals;
  v_status text;
begin
  if p_outcome not in ('DRY_RUN', 'ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED') then raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001'; end if;
  select * into x from public.proposal_whatsapp_dispatches where id = p_dispatch for update;
  if x.id is null then raise exception 'NOT_FOUND: Dispatch not found.' using errcode = 'P0001'; end if;
  if x.status <> 'PROCESSING' then raise exception 'CONFLICT: This dispatch is not being processed.' using errcode = 'P0001'; end if;
  v_status := case when p_outcome = 'RETRY' and x.attempts >= 3 then 'FAILED' else p_outcome end;
  update public.proposal_whatsapp_dispatches
     set status = v_status, locked_until = null, response_code = p_response_code, updated_at = now(),
         detail = case when v_status = 'ACCEPTED' then null else left(p_detail, 500) end,
         provider_ref = case when v_status = 'ACCEPTED' then left(p_ref, 200) else provider_ref end,
         accepted_at = case when v_status = 'ACCEPTED' then now() else accepted_at end,
         failed_at = case when v_status = 'FAILED' then now() else failed_at end,
         next_attempt_at = case when v_status = 'RETRY' then now() + (array[10, 30])[greatest(1, least(x.attempts, 2))] * interval '1 minute' else next_attempt_at end
   where id = x.id returning * into x;
  select * into p from public.quotation_proposals where id = x.proposal_id;
  if v_status = 'ACCEPTED' then
    update public.quotation_proposals set sent_at = coalesce(sent_at, now()), updated_at = now() where id = p.id;
  end if;
  if v_status in ('ACCEPTED', 'FAILED') then
    perform private.write_audit('PROPOSAL_WHATSAPP_' || v_status, 'quotation_proposal', p.id, p.department_id, p.team_id,
      jsonb_build_object('version', x.version, 'attempts', x.attempts, 'detail', left(p_detail, 200)));
  end if;
  if v_status = 'FAILED' then
    perform private.notify_once(p.owner_id, 'PROPOSAL_WHATSAPP_FAILED', 'The proposal WhatsApp message failed',
      left(rtrim(coalesce(p_detail, 'The message could not be sent'), '. ') || '. Copy the link and share it yourself, or use Send again.', 1000),
      'quotation_proposal', p.id, jsonb_build_object('proposalId', p.id), 'urgent');
  end if;
  return jsonb_build_object('status', v_status, 'attempts', x.attempts);
end $$;
revoke all on function public.proposal_whatsapp_finish(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.proposal_whatsapp_finish(uuid, text, text, integer, text) to service_role;

create or replace function public.proposal_whatsapp_status_update(p_ref text, p_status text, p_detail text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.proposal_whatsapp_dispatches;
  v_status text := upper(coalesce(p_status, ''));
  v_ref text := left(btrim(coalesce(p_ref, '')), 200);
  v_rank jsonb := '{"ACCEPTED":1,"DELIVERED":2,"READ":3}';
  v_id uuid;
begin
  if v_status not in ('DELIVERED', 'READ', 'FAILED') then raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001'; end if;
  if v_ref = '' then return jsonb_build_object('matched', false); end if;
  if v_ref ~* '^proposal-whatsapp:[0-9a-f-]{36}$' then v_id := substr(v_ref, 19)::uuid; end if;
  select * into x from public.proposal_whatsapp_dispatches where provider_ref = v_ref or id = v_id order by created_at desc limit 1 for update;
  if x.id is null then return jsonb_build_object('matched', false); end if;
  if v_status = 'FAILED' then
    if x.status in ('DELIVERED', 'READ') then return jsonb_build_object('matched', true, 'status', x.status, 'ignored', true); end if;
    update public.proposal_whatsapp_dispatches set status = 'FAILED', failed_at = now(), detail = left(coalesce(p_detail, 'The message could not be delivered.'), 500), updated_at = now() where id = x.id;
    return jsonb_build_object('matched', true, 'status', 'FAILED');
  end if;
  if x.status not in ('ACCEPTED', 'DELIVERED', 'READ') or coalesce((v_rank ->> x.status)::int, 0) >= (v_rank ->> v_status)::int then
    return jsonb_build_object('matched', true, 'status', x.status, 'ignored', true);
  end if;
  update public.proposal_whatsapp_dispatches set status = v_status, delivered_at = coalesce(delivered_at, now()), detail = null, updated_at = now() where id = x.id;
  return jsonb_build_object('matched', true, 'status', v_status);
end $$;
revoke all on function public.proposal_whatsapp_status_update(text, text, text) from public, anon, authenticated;
grant execute on function public.proposal_whatsapp_status_update(text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 10. The lead's pincode (Appointo business details): its own column, filled by the booking form only when empty (as city and address),
--     and shown to the Business Associate with the address. Kept apart from demo_business_details_save so that large function is unchanged.
-- ---------------------------------------------------------------------------
alter table public.customers add column if not exists pincode text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'customers_pincode_format') then
    alter table public.customers add constraint customers_pincode_format check (pincode is null or pincode ~ '^[1-9][0-9]{5}$') not valid;
  end if;
end $$;

-- Read (p_pincode null) or fill the lead's pincode; the caller must be allowed to book a demo for the lead. Returns the stored pincode.
create or replace function public.demo_business_pincode(p_lead uuid, p_pincode text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v text := nullif(regexp_replace(coalesce(p_pincode, ''), '\s', '', 'g'), '');
  cur text;
begin
  perform private.demo_require_booker(p_lead);
  if v is not null and v !~ '^[1-9][0-9]{5}$' then raise exception 'VALIDATION_ERROR: Enter the 6-digit pincode.' using errcode = 'P0001'; end if;
  select pincode into cur from public.customers where id = p_lead for update;
  if v is not null and cur is null then
    update public.customers set pincode = v, updated_at = now() where id = p_lead;
    cur := v;
  end if;
  return cur;
end $$;
revoke all on function public.demo_business_pincode(uuid, text) from public, anon;
grant execute on function public.demo_business_pincode(uuid, text) to authenticated;

-- the Business Associate's lead (latest body: 20270502000200) with the pincode, also in the location line. Only where 20270502000200 has
-- been run (it creates private.profile_instagram); otherwise skipped, and running this file again after it adds the pincode.
do $do$ begin
  if to_regprocedure('private.profile_instagram(jsonb)') is null then
    raise notice 'Skipped the pincode in the Business Associate''s lead: run 20270502000200_demo_business_details.sql first, then this file again.';
    return;
  end if;
  execute $sql$
create or replace function private.ba_lead_row(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $f$
  select jsonb_build_object(
    'id', c.id, 'leadId', l.id, 'clientName', l.name, 'businessName', l.company, 'phone', l.phone, 'email', l.email,
    'location', nullif(concat_ws(', ', nullif(btrim(l.address), ''), nullif(btrim(l.city), ''), l.pincode), ''), 'businessCategory', l.business_category,
    'city', nullif(btrim(l.city), ''), 'address', nullif(btrim(l.address), ''), 'pincode', l.pincode,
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
$f$;
  $sql$;
  execute 'revoke all on function private.ba_lead_row(public.ba_contacts) from public, anon, authenticated';
end $do$;

notify pgrst, 'reload schema';
