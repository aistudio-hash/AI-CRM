-- PR #680 (Production release: Quotation and proposals, Appointo, Google Meet notes)
-- The 15 migrations it added to main, in timestamp order. Each is safe to run twice.
-- Run in the Supabase SQL editor of the LIVE project. Back up first.


-- ============================================================
-- supabase/migrations/20270526000100_ba_quotation_price_edit.sql
-- ============================================================
-- BA quotations: the Business Associate may sell above the standard (sheet) price, fills a missing price in the cart, and finalises in one step.
-- Safe to run twice. The code works before this is run (the edited price is then ignored by the old function) and this works with the old code.
-- Never changes public.catalog_packages: a quotation only stores its own selling price.

-- 1. What the BA earned above the standard price (for future sales and incentive reporting); filled from the lines, no rule reads it yet.
alter table public.ba_quotations add column if not exists uplift_total numeric(14, 2) not null default 0;

create or replace function private.tg_quotation_uplift()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.uplift_total := coalesce((select sum(coalesce((i ->> 'uplift')::numeric, 0)) from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) i), 0);
  return new;
end $$;
drop trigger if exists ba_quotations_uplift on public.ba_quotations;
create trigger ba_quotations_uplift before insert or update of items on public.ba_quotations
  for each row execute function private.tg_quotation_uplift();

-- 2. The arithmetic. p_edit = true is the Business Associate's (standard price kept per line, selling price editable at or above it); the two-argument
--    form every other role uses behaves exactly as before.
create or replace function private.ba_quote_calc(p_items jsonb, p_gst boolean, p_edit boolean)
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
  v_std numeric;
  v_up numeric;
  v_upsum numeric := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service to the quotation.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'VALIDATION_ERROR: A quotation can have at most 30 lines.' using errcode = 'P0001'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_n := v_n + 1;
    v_pkg := null; v_std := null; v_up := 0;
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
      if k.plan = 'RECHARGE' and k.rate_per_message is not null and k.rate_per_message < 0.16 then
        raise exception 'VALIDATION_ERROR: Line %: the recharge rate cannot be below Rs 0.16 a message.', v_n using errcode = 'P0001';
      end if;
      v_code := coalesce(k.service_code, 'PKG_' || left(regexp_replace(upper(k.package_id), '[^A-Z0-9]+', '_', 'g'), 55));
      v_name := k.service_name;
      v_unit := coalesce(k.unit_label, k.plan_label, initcap(replace(lower(k.plan), '_', '-')));
      v_rate := k.gst_rate;
      v_std := k.price;
      if p_edit then
        -- Business Associate: the sheet price is the standard price and the starting point; the BA may sell above it without any approval (the extra is
        -- recorded as the uplift, for sales and incentive reporting), never below it (a discount has its own approval). A package with no sheet price is
        -- sold at the price the BA types. The catalogue itself is never changed by a quotation.
        if k.price is null then
          if v_price is null or v_price < 0 or v_price > 1000000000 then raise exception 'VALIDATION_ERROR: Line %: enter the selling price for %.', v_n, k.service_name using errcode = 'P0001'; end if;
          if v_disc > 0 then raise exception 'VALIDATION_ERROR: Line %: a discount needs a standard price.', v_n using errcode = 'P0001'; end if;
        else
          if v_price is null then v_price := k.price; end if;
          if v_price > 1000000000 then raise exception 'VALIDATION_ERROR: Line %: the selling price is too high.', v_n using errcode = 'P0001'; end if;
          if v_price < k.price then
            raise exception 'VALIDATION_ERROR: Line %: the selling price cannot be below the standard price of Rs % (use a discount, which needs approval).', v_n, k.price using errcode = 'P0001';
          end if;
          v_up := round((v_price - k.price) * v_qty, 2);
        end if;
        if k.max_discount_pct is not null and v_disc > k.max_discount_pct then
          raise exception 'FORBIDDEN: Line %: the discount is above the % %% allowed for package %.', v_n, k.max_discount_pct, k.package_id using errcode = '42501';
        end if;
      elsif k.price is null then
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
        'pricePending', k.price is null and not p_edit, 'standardPrice', v_std, 'uplift', v_up, 'rechargeTier', k.recharge_tier, 'messageType', k.message_type, 'ratePerMessage', k.rate_per_message,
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
    v_upsum := v_upsum + v_up;
    v_sub := v_sub + v_gross; v_dsum := v_dsum + v_discp; v_taxable := v_taxable + v_base; v_tax := v_tax + v_gst;
    v_lines := v_lines || (jsonb_build_object('position', v_n, 'serviceCode', v_code, 'name', v_name, 'description', nullif(btrim(coalesce(it ->> 'description', '')), ''),
      'unitLabel', v_unit, 'quantity', v_qty, 'unitPrice', v_price, 'discountPct', v_disc, 'gstRate', case when p_gst then v_rate else 0 end,
      'amount', round(v_gross / 100.0, 2), 'discount', round(v_discp / 100.0, 2), 'taxable', round(v_base / 100.0, 2), 'gst', round(v_gst / 100.0, 2), 'total', round((v_base + v_gst) / 100.0, 2))
      || coalesce(v_pkg, '{}'::jsonb));
  end loop;
  return jsonb_build_object('lines', v_lines, 'flags', v_flags, 'subtotal', round(v_sub / 100.0, 2), 'discountTotal', round(v_dsum / 100.0, 2),
    'upliftTotal', v_upsum, 'taxableTotal', round(v_taxable / 100.0, 2), 'taxTotal', round(v_tax / 100.0, 2), 'total', round((v_taxable + v_tax) / 100.0, 2));
end $$;
revoke all on function private.ba_quote_calc(jsonb, boolean, boolean) from public, anon, authenticated;
create or replace function private.ba_quote_calc(p_items jsonb, p_gst boolean)
returns jsonb language sql stable security definer set search_path = '' as $$ select private.ba_quote_calc(p_items, p_gst, false) $$;
revoke all on function private.ba_quote_calc(jsonb, boolean) from public, anon, authenticated;

-- 3. The BA's save uses the edit mode (latest body 20261119000100; only the calc call changes)
create or replace function public.ba_quotation_save(p_id uuid, p_contact uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  q public.ba_quotations;
  v_calc jsonb;
  v_gst boolean;
  v_content jsonb;
  v_ai boolean;
  v_old_items jsonb;
  v_old_gst boolean;
  v_old_content jsonb;
begin
  if jsonb_typeof(p_data) <> 'object' then raise exception 'VALIDATION_ERROR: The quotation is not valid.' using errcode = 'P0001'; end if;
  if p_id is null then
    c := private.ba_my_contact(p_contact);
  else
    perform private.require_business_associate();
    select * into q from public.ba_quotations where id = p_id;
    if q.id is null then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
    c := private.ba_my_contact(q.contact_id);
    if q.status = 'FINAL' then raise exception 'CONFLICT: A finalised quotation cannot be changed. Create a new revision instead.' using errcode = 'P0001'; end if;
    v_old_items := q.items; v_old_gst := q.gst_applicable; v_old_content := q.content;
  end if;
  v_gst := coalesce((p_data ->> 'gstApplicable')::boolean, v_old_gst, false);
  v_calc := private.ba_quote_calc(coalesce(p_data -> 'items', v_old_items), v_gst, true);
  v_content := coalesce(p_data -> 'content', v_old_content, '{}'::jsonb);
  if jsonb_typeof(v_content) <> 'object' or pg_column_size(v_content) > 100000 then raise exception 'VALIDATION_ERROR: The quotation text is too long.' using errcode = 'P0001'; end if;
  v_ai := coalesce((p_data ->> 'aiGenerated')::boolean, false);
  if p_data ? 'validityDays' and nullif(p_data ->> 'validityDays', '') is not null and ((p_data ->> 'validityDays')::int < 1 or (p_data ->> 'validityDays')::int > 365) then
    raise exception 'VALIDATION_ERROR: The validity period must be between 1 and 365 days.' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.ba_quotations (quotation_no, contact_id, items, gst_applicable, subtotal, discount_total, taxable_total, tax_total, total, validity_days, payment_terms, timeline, notes,
                                      content, price_flags, ai_generated, ai_model, ai_generated_at, created_by)
    values ('QT-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.ba_quotation_seq')::text, 5, '0'), c.id, v_calc -> 'lines', v_gst,
            (v_calc ->> 'subtotal')::numeric, (v_calc ->> 'discountTotal')::numeric, (v_calc ->> 'taxableTotal')::numeric, (v_calc ->> 'taxTotal')::numeric, (v_calc ->> 'total')::numeric,
            nullif(p_data ->> 'validityDays', '')::int, nullif(btrim(p_data ->> 'paymentTerms'), ''), nullif(btrim(p_data ->> 'timeline'), ''), nullif(btrim(p_data ->> 'notes'), ''),
            v_content, v_calc -> 'flags', v_ai, case when v_ai then p_data ->> 'aiModel' end, case when v_ai then now() end, private.my_id())
    returning * into q;
    perform private.ba_event(c.id, 'QUOTATION', format('Quotation %s drafted.', q.quotation_no));
    perform private.write_audit('BA_QUOTATION_CREATED', 'ba_quotation', q.id, c.department_id, c.team_id, jsonb_build_object('contact', c.id, 'number', q.quotation_no));
  else
    update public.ba_quotations set
      items = v_calc -> 'lines', gst_applicable = v_gst, subtotal = (v_calc ->> 'subtotal')::numeric, discount_total = (v_calc ->> 'discountTotal')::numeric,
      taxable_total = (v_calc ->> 'taxableTotal')::numeric, tax_total = (v_calc ->> 'taxTotal')::numeric, total = (v_calc ->> 'total')::numeric, price_flags = v_calc -> 'flags',
      validity_days = case when p_data ? 'validityDays' then nullif(p_data ->> 'validityDays', '')::int else validity_days end,
      payment_terms = case when p_data ? 'paymentTerms' then nullif(btrim(p_data ->> 'paymentTerms'), '') else payment_terms end,
      timeline = case when p_data ? 'timeline' then nullif(btrim(p_data ->> 'timeline'), '') else timeline end,
      notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end,
      content = v_content,
      ai_generated = ai_generated or v_ai, ai_model = case when v_ai then p_data ->> 'aiModel' else ai_model end, ai_generated_at = case when v_ai then now() else ai_generated_at end,
      -- new AI text always needs a fresh review; the Business Associate's own edit does not clear a review by itself
      reviewed_by = case when v_ai then null else reviewed_by end, reviewed_at = case when v_ai then null else reviewed_at end,
      updated_at = now()
    where id = q.id returning * into q;
  end if;
  if coalesce((p_data ->> 'reviewed')::boolean, false) and q.reviewed_at is null then
    update public.ba_quotations set reviewed_by = private.my_id(), reviewed_at = now() where id = q.id returning * into q;
  end if;
  perform private.ba_advance(c.id, 'QUOTATION_PENDING', array['NEW', 'IN_PROGRESS']);
  return private.ba_quotation_full(q);
end $$;
revoke all on function public.ba_quotation_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.ba_quotation_save(uuid, uuid, jsonb) to authenticated;

-- 4. Finalise: no mandatory validity or payment terms (latest body 20261119000100)
create or replace function public.ba_quotation_finalize_begin(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  c public.ba_contacts;
begin
  perform private.require_business_associate();
  select * into q from public.ba_quotations where id = p_id for update;
  if q.id is null then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  c := private.ba_my_contact(q.contact_id);
  if q.status = 'FINAL' then raise exception 'CONFLICT: This quotation is already finalised.' using errcode = 'P0001'; end if;
  if q.ai_generated and q.reviewed_at is null then raise exception 'VALIDATION_ERROR: Review the AI draft first and confirm that you have checked it.' using errcode = 'P0001'; end if;
  if jsonb_array_length(q.items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service.' using errcode = 'P0001'; end if;
  if q.claim_at is not null and q.claim_at > now() - interval '10 minutes' and q.claim_by is distinct from private.my_id() then
    raise exception 'CONFLICT: This quotation is being finalised.' using errcode = 'P0001';
  end if;
  -- no mandatory validity or payment terms: the quotation is valid for 15 days unless the BA set another period
  update public.ba_quotations set claim_by = private.my_id(), claim_at = now(), validity_days = coalesce(validity_days, 15) where id = q.id returning * into q;
  return private.ba_quotation_full(q) || jsonb_build_object('departmentId', c.department_id, 'issuedOn', (now() at time zone 'Asia/Kolkata')::date);
end $$;
revoke all on function public.ba_quotation_finalize_begin(uuid) from public, anon;
grant execute on function public.ba_quotation_finalize_begin(uuid) to authenticated;

-- 5. The proposal: the quotation date for the client page, and publishing approves the drafted insights itself (latest bodies 20270521000100 / 20270520000100)
create or replace function private.proposal_snapshot(p public.quotation_proposals, q public.ba_quotations, p_version integer, p_expires timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', p_version, 'quotationNo', q.quotation_no, 'revision', q.revision,
    'quotationDate', (coalesce(q.finalized_at, now()) at time zone 'Asia/Kolkata')::date,
    'business', (select jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'contactName', split_part(btrim(coalesce(l.name, '')), ' ', 1),
                   'category', nullif(btrim(l.business_category), ''), 'city', nullif(btrim(l.city), ''))
                   from public.customers l where l.id = q.customer_id),
    'theme', p.theme,
    -- only the sections the Business Associate chose to show ("Show in proposal"), never the list of hidden ones
    'insights', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p.insights) e
                  where e.key <> 'hidden' and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? e.key),
    'solutions', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'category', i ->> 'category',
                   'benefit', coalesce(nullif(q.content -> 'serviceDescriptions' ->> (i ->> 'serviceCode'), ''), nullif(i ->> 'description', ''))) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
    'investment', jsonb_build_object(
      -- no package IDs or per-message rates for the client: the sheet's rate column is an internal cost reference
      'lines', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'quantity', (i ->> 'quantity')::numeric, 'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric,
                   'discount', (i ->> 'discount')::numeric, 'gst', (i ->> 'gst')::numeric, 'total', (i ->> 'total')::numeric,
                   'messageType', i ->> 'messageType') order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
      'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxTotal', q.tax_total, 'total', q.total, 'gstApplicable', q.gst_applicable),
    'validUntil', q.valid_until, 'expiresAt', p_expires, 'paymentTerms', q.payment_terms, 'timeline', q.timeline,
    'associate', (select jsonb_build_object('name', b.full_name, 'phone', private.mobile10(b.phone), 'email', b.email) from public.profiles b where b.id = p.owner_id))
$$;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;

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
  -- the BA's Finalise click is the approval of the research insights drafted from the verified research (they can still be edited and re-published)
  if p.insights_approved_at is null then
    update public.quotation_proposals set insights_approved_at = now(), insights_approved_by = private.my_id() where id = p.id returning * into p;
  end if;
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
revoke all on function public.proposal_publish(uuid) from public, anon;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270528000100_proposal_client_addons.sql
-- ============================================================
-- Personalised proposal website: the client may add recommended services and suggest a price (docs/QUOTATION_CART_AND_PROPOSALS.md).
--
-- * Each published version now carries "offers": the problems the saved business research found, each with the Amuwa service the research
--   recommends for it. A service already in the quotation is marked as included; otherwise the service's primary catalogue package (active,
--   purchasable, with an approved price) is offered at that approved price. Nothing is offered when the research or the Business Associate's
--   "Recommended services" section is hidden or missing.
-- * public.proposal_public_answer: the client's answer with the chosen extra packages and, for a negotiation, the price they expect.
--   The packages and prices are checked against the published version (never the browser), one package per service, and the answer then goes
--   through the existing public.proposal_public_respond (same expiry, version, duplicate and notification rules). Acceptance is not a payment.
-- Safe to run twice. Run after 20270526000100.

alter table public.quotation_proposal_responses add column if not exists addons jsonb check (addons is null or jsonb_typeof(addons) = 'array');
alter table public.quotation_proposal_responses add column if not exists addons_total numeric(14, 2);
alter table public.quotation_proposal_responses add column if not exists expected_price numeric(14, 2)
  check (expected_price is null or (expected_price > 0 and expected_price <= 1000000000));

create or replace function private.proposal_offers(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select rep.report from public.ba_research_reports rep where rep.contact_id = p.contact_id order by rep.created_at desc limit 1
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  )
  select coalesce(jsonb_agg(o.j order by o.n), '[]'::jsonb) from (
    select rec.n, jsonb_build_object(
      -- the client chooses by "key"; the package and service codes stay internal (removed by proposal_public_view)
      'key', row_number() over (order by rec.n), 'serviceCode', rec.code, 'challenge', left(rec.challenge, 300), 'benefit', left(rec.benefit, 300),
      'included', exists (select 1 from jsonb_array_elements(q.items) i where i ->> 'serviceCode' = rec.code),
      'service', coalesce(pk.service_name, rec.service), 'packageId', pk.package_id, 'plan', coalesce(pk.plan_label, pk.unit_label),
      'description', left(pk.description, 300), 'price', pk.price, 'gstRate', pk.gst_rate) as j
      from rec
      left join lateral (
        select c.* from public.catalog_packages c
         where c.service_code = rec.code and c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
         order by c.sort_order, c.price limit 1
      ) pk on true
     where not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? 'recommendations'
       -- an offer needs an approved package, unless the service is already in the quotation
       and (pk.package_id is not null or exists (select 1 from jsonb_array_elements(q.items) i where i ->> 'serviceCode' = rec.code))
     order by rec.n limit 6
  ) o
$$;
revoke all on function private.proposal_offers(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

create or replace function private.proposal_snapshot(p public.quotation_proposals, q public.ba_quotations, p_version integer, p_expires timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', p_version, 'quotationNo', q.quotation_no, 'revision', q.revision,
    'quotationDate', (coalesce(q.finalized_at, now()) at time zone 'Asia/Kolkata')::date,
    'business', (select jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'contactName', split_part(btrim(coalesce(l.name, '')), ' ', 1),
                   'category', nullif(btrim(l.business_category), ''), 'city', nullif(btrim(l.city), ''))
                   from public.customers l where l.id = q.customer_id),
    'theme', p.theme,
    -- only the sections the Business Associate chose to show ("Show in proposal"), never the list of hidden ones
    'insights', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p.insights) e
                  where e.key <> 'hidden' and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? e.key),
    'solutions', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'category', i ->> 'category',
                   'benefit', coalesce(nullif(q.content -> 'serviceDescriptions' ->> (i ->> 'serviceCode'), ''), nullif(i ->> 'description', ''))) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
    'investment', jsonb_build_object(
      -- no package IDs or per-message rates for the client: the sheet's rate column is an internal cost reference
      'lines', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'quantity', (i ->> 'quantity')::numeric, 'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric,
                   'discount', (i ->> 'discount')::numeric, 'gst', (i ->> 'gst')::numeric, 'total', (i ->> 'total')::numeric,
                   'messageType', i ->> 'messageType') order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
      'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxTotal', q.tax_total, 'total', q.total, 'gstApplicable', q.gst_applicable),
    'validUntil', q.valid_until, 'expiresAt', p_expires, 'paymentTerms', q.payment_terms, 'timeline', q.timeline,
    'associate', (select jsonb_build_object('name', b.full_name, 'phone', private.mobile10(b.phone), 'email', b.email) from public.profiles b where b.id = p.owner_id),
    -- the research's problems and the matching Amuwa packages the client may add (20270528000100)
    'offers', private.proposal_offers(p, q))
$$;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;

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
  -- the offers' package and service codes are internal: the client answers with each offer's key
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'), '[]'::jsonb) from jsonb_array_elements(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) o))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

create or replace function public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null,
  p_addons integer[] default null, p_expected numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_ids integer[] := coalesce(p_addons, '{}');
  v_lines jsonb;
  v_total numeric(14, 2);
  v_gst boolean;
  v_note text := btrim(coalesce(p_note, ''));
  v_res jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  if cardinality(v_ids) > 6 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 6).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the packages and prices the client saw in this version; a package withdrawn from the catalogue since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) o
    join public.catalog_packages c on c.package_id = o ->> 'packageId' and c.is_active and c.purchasable
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  -- the Business Associate reads the choices in the answer's note and notification as well
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = coalesce(v_lines, '[]'::jsonb), addons_total = v_total, expected_price = p_expected
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  return v_res || jsonb_build_object('addonsTotal', v_total);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270530000100_proposal_catalogue_recommendations.sql
-- ============================================================
-- Proposal website: "Recommended for your business" offers more than the quoted services (docs/QUOTATION_CART_AND_PROPOSALS.md).
--
-- Before this, the offers came only from the research report's recommendations, and when those named the quoted services, the client
-- had nothing to add. Now, after the research offers (unchanged, first), each published version also offers catalogue packages that are
-- not in the quotation and that fit the business:
--   * companions of a quoted WhatsApp service (registration, template approval, verified badge, chatbot);
--   * services for the business's industry (gold rate and bishi for jewellers, Petpooja for restaurants, booking for appointment
--     businesses);
--   * services the saved research or the approved insights name (Shopify, Tally, CRM, Instagram, calling, SMS, RCS, sales follow-up).
-- Each one comes with a short reason. Only active, purchasable packages with a confirmed price are offered, never a recharge, one package
-- per service, at most 8 offers. Nothing new is researched: this reads the saved report only (no n8n run). The client still chooses by
-- key, and public.proposal_public_answer prices the choice from the published version and checks the live catalogue (unchanged).
-- Versions published before this migration keep their offers: publish again to refresh them.
-- Safe to run twice. Run after 20270528000100.

create or replace function private.proposal_offers(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select rep.report from public.ba_research_reports rep where rep.contact_id = p.contact_id order by rep.created_at desc limit 1
  ), ctx as (
    -- what the research and the approved insights talk about, and the business's industry
    select lower(coalesce((select r.report::text from r), '') || ' ' || coalesce(p.insights::text, '')) as said,
           lower(coalesce((select concat_ws(' ', l.business_category, l.company, l.name) from public.customers l where l.id = q.customer_id), '')) as trade
  ), quoted as (
    -- the quotation's services by name (each line's own name, and its catalogue package's service when it has one)
    select lower(btrim(coalesce(c.service_name, i ->> 'name'))) as name, i ->> 'serviceCode' as code
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      left join public.catalog_packages c on c.package_id = i ->> 'packageId'
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  ), research as (
    select rec.n, rec.code, jsonb_build_object(
      'serviceCode', rec.code, 'challenge', left(rec.challenge, 300), 'benefit', left(rec.benefit, 300),
      'included', exists (select 1 from quoted where quoted.code = rec.code),
      'service', coalesce(pk.service_name, rec.service), 'packageId', pk.package_id, 'plan', coalesce(pk.plan_label, pk.unit_label),
      'description', left(pk.description, 300), 'price', pk.price, 'gstRate', pk.gst_rate) as j,
      lower(coalesce(pk.service_name, rec.service, '')) as name
      from rec
      left join lateral (
        select c.* from public.catalog_packages c
         where c.service_code = rec.code and c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
         order by c.sort_order, c.price limit 1
      ) pk on true
     where pk.package_id is not null or exists (select 1 from quoted where quoted.code = rec.code)
     order by rec.n limit 6
  ), rules(pattern, kind, test, reason, rank) as (values
    -- kind: 'quoted' = a quoted service matches test; 'trade' = the industry matches test; 'said' = the research or insights mention test
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio', 'Customers book appointments on WhatsApp and get reminders.', 5),
    ('^shopify integration', 'said', '\mshopify\M', 'Order and delivery updates from your Shopify store, sent automatically.', 7),
    ('^tally integration', 'said', '\mtally\M', 'Sends invoices and payment reminders straight from Tally.', 7),
    ('^crm integration', 'said', '\mcrm\M', 'Connects your messages to the CRM you already use.', 8),
    ('^instagram panel', 'said', '\minstagram\M', 'Answer Instagram messages from the same panel as WhatsApp.', 8),
    ('^lead calling automation', 'said', '\mcall(s|ing)?\M', 'Calls every new lead automatically, so none goes cold.', 9),
    ('^text message \(sms\)', 'said', '\msms\M', 'Reach customers by SMS where WhatsApp is not an option.', 9),
    ('^rcs messaging', 'said', '\mrcs\M', 'Rich, branded messages in the phone''s own messaging app.', 9),
    ('^sales automation', 'said', '\m(follow[- ]?ups?|leads?)\M', 'Follows up every enquiry automatically until it becomes a sale.', 9)
  ), catalogue as (
    -- one package per rule (so per service): the first in the catalogue's order with a confirmed price
    select distinct on (ru.pattern) c.*, ru.reason, ru.rank
      from public.catalog_packages c
      join rules ru on lower(c.service_name) ~ ru.pattern
      cross join ctx
     where c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
       and case ru.kind when 'quoted' then exists (select 1 from quoted where quoted.name ~ ru.test)
                        when 'trade' then ctx.trade ~ ru.test
                        else ctx.said ~ ru.test end
       -- never a service already quoted (its name without the plan, inside a quoted name: "WhatsApp API + Blue Tick" counts as Blue Tick) or already offered from the research
       and not exists (select 1 from quoted where strpos(quoted.name, regexp_replace(lower(c.service_name), '\s*(\(|–|-).*$', '')) > 0)
       -- one chatbot at most
       and not (lower(c.service_name) ~ 'chatbot' and exists (select 1 from quoted where quoted.name ~ 'chatbot'))
       and not exists (select 1 from research where research.name = lower(c.service_name))
     order by ru.pattern, c.sort_order, c.price
  ), extra as (
    select 100 + row_number() over (order by c.rank, c.sort_order) as n, jsonb_build_object(
      'serviceCode', c.service_code, 'challenge', '', 'benefit', c.reason, 'included', false, 'service', c.service_name, 'packageId', c.package_id,
      'plan', coalesce(c.plan_label, c.unit_label), 'description', left(c.description, 300), 'price', c.price, 'gstRate', c.gst_rate) as j
      from catalogue c
  )
  select coalesce(jsonb_agg(o.j || jsonb_build_object('key', o.k) order by o.k), '[]'::jsonb) from (
    -- the client chooses by "key"; the package and service codes stay internal (removed by proposal_public_view)
    select row_number() over (order by a.n) as k, a.j from (select n, j from research union all select n, j from extra) a
     where not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? 'recommendations'
     order by a.n limit 8
  ) o
$$;
revoke all on function private.proposal_offers(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270531000100_proposal_research_link.sql
-- ============================================================
-- Research reaches the proposal (fixes on top of 20270530000100, which is unchanged).
-- Two fixes in the research-to-proposal flow:
--   * A research recommendation names its service by code, while the catalogue's packages often have no code: the offer now also finds
--     its package by service name, so a research challenge gets its priced Amuwa solution (before, only quoted services matched).
--   * A quotation made from a customer (not from a Business Associate contact) left the proposal without a contact, so its saved research
--     was never found ("Your detailed business review is being prepared"). The proposal now takes the customer's contact (one contact per
--     lead), for new proposals and, once, for existing ones.
-- private.proposal_offers is redefined in full below (20270530000100's body plus the two fixes). Publish again to refresh a version.
-- Safe to run twice. Run after 20270530000100.

create or replace function private.proposal_fill_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.contact_id is null and new.customer_id is not null then
    new.contact_id := (select c.id from public.ba_contacts c where c.lead_id = new.customer_id);
  end if;
  return new;
end $$;
revoke all on function private.proposal_fill_contact() from public, anon, authenticated;
drop trigger if exists quotation_proposals_fill_contact on public.quotation_proposals;
create trigger quotation_proposals_fill_contact before insert or update of customer_id, contact_id on public.quotation_proposals
  for each row execute function private.proposal_fill_contact();
-- existing proposals without a contact (fills a missing link only; nothing is changed or removed)
update public.quotation_proposals p set contact_id = c.id from public.ba_contacts c where p.contact_id is null and c.lead_id = p.customer_id;

create or replace function private.proposal_offers(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select rep.report from public.ba_research_reports rep
     where rep.contact_id = coalesce(p.contact_id, (select c.id from public.ba_contacts c where c.lead_id = coalesce(p.customer_id, q.customer_id)))
     order by rep.created_at desc limit 1
  ), ctx as (
    -- what the research and the approved insights talk about, and the business's industry
    select lower(coalesce((select r.report::text from r), '') || ' ' || coalesce(p.insights::text, '')) as said,
           lower(coalesce((select concat_ws(' ', l.business_category, l.company, l.name) from public.customers l where l.id = q.customer_id), '')) as trade
  ), quoted as (
    -- the quotation's services by name (each line's own name, and its catalogue package's service when it has one)
    select lower(btrim(coalesce(c.service_name, i ->> 'name'))) as name, i ->> 'serviceCode' as code
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      left join public.catalog_packages c on c.package_id = i ->> 'packageId'
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  ), research as (
    select rec.n, rec.code, jsonb_build_object(
      'serviceCode', rec.code, 'challenge', left(rec.challenge, 300), 'benefit', left(rec.benefit, 300),
      'included', exists (select 1 from quoted where quoted.code = rec.code or strpos(quoted.name, lower(regexp_replace(coalesce(rec.service, '-'), '\s*(\(|–|-).*$', ''))) > 0),
      'service', coalesce(pk.service_name, rec.service), 'packageId', pk.package_id, 'plan', coalesce(pk.plan_label, pk.unit_label),
      'description', left(pk.description, 300), 'price', pk.price, 'gstRate', pk.gst_rate) as j,
      lower(coalesce(pk.service_name, rec.service, '')) as name
      from rec
      left join lateral (
        select c.* from public.catalog_packages c
         where (c.service_code = rec.code
                or lower(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')) = lower(regexp_replace(coalesce(rec.service, '-'), '\s*(\(|–|-).*$', '')))
           and c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
         order by (c.service_code = rec.code) desc nulls last, c.sort_order, c.price limit 1
      ) pk on true
     where pk.package_id is not null or exists (select 1 from quoted where quoted.code = rec.code
                                                  or strpos(quoted.name, lower(regexp_replace(coalesce(rec.service, '-'), '\s*(\(|–|-).*$', ''))) > 0)
     order by rec.n limit 6
  ), rules(pattern, kind, test, reason, rank) as (values
    -- kind: 'quoted' = a quoted service matches test; 'trade' = the industry matches test; 'said' = the research or insights mention test
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio', 'Customers book appointments on WhatsApp and get reminders.', 5),
    ('^shopify integration', 'said', '\mshopify\M', 'Order and delivery updates from your Shopify store, sent automatically.', 7),
    ('^tally integration', 'said', '\mtally\M', 'Sends invoices and payment reminders straight from Tally.', 7),
    ('^crm integration', 'said', '\mcrm\M', 'Connects your messages to the CRM you already use.', 8),
    ('^instagram panel', 'said', '\minstagram\M', 'Answer Instagram messages from the same panel as WhatsApp.', 8),
    ('^lead calling automation', 'said', '\mcall(s|ing)?\M', 'Calls every new lead automatically, so none goes cold.', 9),
    ('^text message \(sms\)', 'said', '\msms\M', 'Reach customers by SMS where WhatsApp is not an option.', 9),
    ('^rcs messaging', 'said', '\mrcs\M', 'Rich, branded messages in the phone''s own messaging app.', 9),
    ('^sales automation', 'said', '\m(follow[- ]?ups?|leads?)\M', 'Follows up every enquiry automatically until it becomes a sale.', 9)
  ), catalogue as (
    -- one package per rule (so per service): the first in the catalogue's order with a confirmed price
    select distinct on (ru.pattern) c.*, ru.reason, ru.rank
      from public.catalog_packages c
      join rules ru on lower(c.service_name) ~ ru.pattern
      cross join ctx
     where c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
       and case ru.kind when 'quoted' then exists (select 1 from quoted where quoted.name ~ ru.test)
                        when 'trade' then ctx.trade ~ ru.test
                        else ctx.said ~ ru.test end
       -- never a service already quoted (its name without the plan, inside a quoted name: "WhatsApp API + Blue Tick" counts as Blue Tick) or already offered from the research
       and not exists (select 1 from quoted where strpos(quoted.name, regexp_replace(lower(c.service_name), '\s*(\(|–|-).*$', '')) > 0)
       -- one chatbot at most
       and not (lower(c.service_name) ~ 'chatbot' and exists (select 1 from quoted where quoted.name ~ 'chatbot'))
       and not exists (select 1 from research where research.name = lower(c.service_name))
     order by ru.pattern, c.sort_order, c.price
  ), extra as (
    select 100 + row_number() over (order by c.rank, c.sort_order) as n, jsonb_build_object(
      'serviceCode', c.service_code, 'challenge', '', 'benefit', c.reason, 'included', false, 'service', c.service_name, 'packageId', c.package_id,
      'plan', coalesce(c.plan_label, c.unit_label), 'description', left(c.description, 300), 'price', c.price, 'gstRate', c.gst_rate) as j
      from catalogue c
  )
  select coalesce(jsonb_agg(o.j || jsonb_build_object('key', o.k) order by o.k), '[]'::jsonb) from (
    -- the client chooses by "key"; the package and service codes stay internal (removed by proposal_public_view)
    select row_number() over (order by a.n) as k, a.j from (select n, j from research union all select n, j from extra) a
     where not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? 'recommendations'
     order by a.n limit 8
  ) o
$$;
revoke all on function private.proposal_offers(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270601000100_proposal_new_services_only.sql
-- ============================================================
-- Recommendations are NEW services only (on top of 20270531000100, which is unchanged).
-- The complete catalogue, minus every service already in the quotation, matched with the research's problems:
--   * A service is excluded by its service code, or by the service itself (its name without the plan or duration), never only by its package:
--     a quotation with WhatsApp API Panel Monthly is never offered the Semi-Annual or Annual panel.
--   * A research problem whose service is already quoted is no longer returned (before, it came back marked "included"); the quotation's own
--     lines are never a source of recommendations.
-- private.proposal_offers is redefined in full. Publish again to refresh a version. Safe to run twice. Run after 20270531000100.

create or replace function private.proposal_offers(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select rep.report from public.ba_research_reports rep
     where rep.contact_id = coalesce(p.contact_id, (select c.id from public.ba_contacts c where c.lead_id = coalesce(p.customer_id, q.customer_id)))
     order by rep.created_at desc limit 1
  ), ctx as (
    -- what the research and the approved insights talk about, and the business's industry
    select lower(coalesce((select r.report::text from r), '') || ' ' || coalesce(p.insights::text, '')) as said,
           lower(coalesce((select concat_ws(' ', l.business_category, l.company, l.name) from public.customers l where l.id = q.customer_id), '')) as trade
  ), quoted as (
    -- the quotation's services by name (each line's own name, and its catalogue package's service when it has one)
    select lower(btrim(coalesce(c.service_name, i ->> 'name'))) as name, coalesce(c.service_code, i ->> 'serviceCode') as code,
           lower(btrim(regexp_replace(coalesce(c.service_name, i ->> 'name', ''), '\s*(\(|–|-).*$', ''))) as svc
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      left join public.catalog_packages c on c.package_id = i ->> 'packageId'
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  ), research as (
    select rec.n, rec.code, jsonb_build_object(
      'serviceCode', rec.code, 'challenge', left(rec.challenge, 300), 'benefit', left(rec.benefit, 300),
      'included', false,
      'service', coalesce(pk.service_name, rec.service), 'packageId', pk.package_id, 'plan', coalesce(pk.plan_label, pk.unit_label),
      'description', left(pk.description, 300), 'price', pk.price, 'gstRate', pk.gst_rate) as j,
      lower(coalesce(pk.service_name, rec.service, '')) as name
      from rec
      left join lateral (
        select c.* from public.catalog_packages c
         where (c.service_code = rec.code
                or lower(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')) = lower(regexp_replace(coalesce(rec.service, '-'), '\s*(\(|–|-).*$', '')))
           and c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
         order by (c.service_code = rec.code) desc nulls last, c.sort_order, c.price limit 1
      ) pk on true
     where pk.package_id is not null
       and not exists (select 1 from quoted
                        where quoted.code in (rec.code, pk.service_code)
                           or quoted.svc in (lower(btrim(regexp_replace(pk.service_name, '\s*(\(|–|-).*$', ''))), lower(btrim(regexp_replace(coalesce(rec.service, '-'), '\s*(\(|–|-).*$', ''))))
                           or strpos(quoted.name, lower(btrim(regexp_replace(pk.service_name, '\s*(\(|–|-).*$', '')))) > 0)
     order by rec.n limit 6
  ), rules(pattern, kind, test, reason, rank) as (values
    -- kind: 'quoted' = a quoted service matches test; 'trade' = the industry matches test; 'said' = the research or insights mention test
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio', 'Customers book appointments on WhatsApp and get reminders.', 5),
    ('^shopify integration', 'said', '\mshopify\M', 'Order and delivery updates from your Shopify store, sent automatically.', 7),
    ('^tally integration', 'said', '\mtally\M', 'Sends invoices and payment reminders straight from Tally.', 7),
    ('^crm integration', 'said', '\mcrm\M', 'Connects your messages to the CRM you already use.', 8),
    ('^instagram panel', 'said', '\minstagram\M', 'Answer Instagram messages from the same panel as WhatsApp.', 8),
    ('^lead calling automation', 'said', '\mcall(s|ing)?\M', 'Calls every new lead automatically, so none goes cold.', 9),
    ('^text message \(sms\)', 'said', '\msms\M', 'Reach customers by SMS where WhatsApp is not an option.', 9),
    ('^rcs messaging', 'said', '\mrcs\M', 'Rich, branded messages in the phone''s own messaging app.', 9),
    ('^sales automation', 'said', '\m(follow[- ]?ups?|leads?)\M', 'Follows up every enquiry automatically until it becomes a sale.', 9)
  ), catalogue as (
    -- one package per rule (so per service): the first in the catalogue's order with a confirmed price
    select distinct on (ru.pattern) c.*, ru.reason, ru.rank
      from public.catalog_packages c
      join rules ru on lower(c.service_name) ~ ru.pattern
      cross join ctx
     where c.is_active and c.purchasable and c.price is not null and c.category <> 'RECHARGE'
       and case ru.kind when 'quoted' then exists (select 1 from quoted where quoted.name ~ ru.test)
                        when 'trade' then ctx.trade ~ ru.test
                        else ctx.said ~ ru.test end
       -- never a service already quoted (its name without the plan, inside a quoted name: "WhatsApp API + Blue Tick" counts as Blue Tick) or already offered from the research
       and not exists (select 1 from quoted where quoted.code = c.service_code or quoted.svc = lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))
                          or strpos(quoted.name, lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))) > 0)
       -- one chatbot at most
       and not (lower(c.service_name) ~ 'chatbot' and exists (select 1 from quoted where quoted.name ~ 'chatbot'))
       and not exists (select 1 from research where research.name = lower(c.service_name))
     order by ru.pattern, c.sort_order, c.price
  ), extra as (
    select 100 + row_number() over (order by c.rank, c.sort_order) as n, jsonb_build_object(
      'serviceCode', c.service_code, 'challenge', '', 'benefit', c.reason, 'included', false, 'service', c.service_name, 'packageId', c.package_id,
      'plan', coalesce(c.plan_label, c.unit_label), 'description', left(c.description, 300), 'price', c.price, 'gstRate', c.gst_rate) as j
      from catalogue c
  )
  select coalesce(jsonb_agg(o.j || jsonb_build_object('key', o.k) order by o.k), '[]'::jsonb) from (
    -- the client chooses by "key"; the package and service codes stay internal (removed by proposal_public_view)
    select row_number() over (order by a.n) as k, a.j from (select n, j from research union all select n, j from extra) a
     where not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? 'recommendations'
     order by a.n limit 8
  ) o
$$;
revoke all on function private.proposal_offers(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270602000100_proposal_recommendation_pricing.sql
-- ============================================================
-- Research recommendations the Business Associate prices, and research problems that are never hidden for want of a price
-- (docs/QUOTATION_CART_AND_PROPOSALS.md, "Recommended services the Business Associate prices"). On top of 20270601000100, which is unchanged.
--
-- 1. public.research_service_map: which catalogue package service the research's service code (public.crm_services) is sold as. One central
--    list for every Business Associate. Only pairs verified from the code and data are seeded (see the row's note); a research service with no
--    row is sold as itself: crm_services is the quotation's other catalogue (a service line at the BA's typed price, ba_quote_calc).
-- 2. quotation_proposals.recommendation_prices: per recommendation, the Business Associate's choice: show it or not, and its selling price, or
--    "the client must request pricing". Set with public.proposal_set_recommendations (the proposal's owner, a Business Associate only). The same
--    rule as the BA's quotation (20270526000100): any price for a service without a standard price; at or above the standard price where there
--    is one; no Department Head step. The catalogue is never changed. The recommendations are never added to the quotation.
-- 3. private.proposal_offers (redefined in full): every research problem whose service is not already quoted is returned, priced or not:
--    status PRICED (the client can add it), REQUEST_PRICE (the client asks for the price) or NO_PRODUCT (no catalogue product to sell for it).
-- 4. public.proposal_public_answer (redefined in full): the client can add a priced recommendation whether it is a catalogue package or a
--    service; prices still come from the published version only, never the browser.
-- Publish again to refresh a version. Safe to run twice; paste it whole into the SQL editor. Run after 20270601000100.

-- 1. The central research service -> catalogue package service map
create table if not exists public.research_service_map (
  research_code text primary key references public.crm_services (code) on delete cascade,
  catalog_service text not null check (length(catalog_service) between 1 and 200),
  note text not null check (length(note) <= 600),
  created_at timestamptz not null default now()
);
alter table public.research_service_map enable row level security;
revoke all on public.research_service_map from public, anon, authenticated;

insert into public.research_service_map (research_code, catalog_service, note)
select v.code, v.service, v.note
  from (values
    ('WHATSAPP_API', 'WhatsApp API Panel',
     'Verified: crm_services WHATSAPP_API is the WhatsApp Business API channel with its message package (20261120000100); the catalogue sells that channel as the WhatsApp API Panel (CHANNEL), with its message recharges, and names the API a panel ("Instagram Panel (with WhatsApp API)").')
  ) as v(code, service, note)
 where exists (select 1 from public.crm_services s where s.code = v.code)
on conflict (research_code) do nothing;
-- Not mapped on purpose (not the same product, or not one package): APPOINTO (a booking app with its own e-mail account) is not Booking
-- Automation (a WhatsApp automation); AI_CALLING matches two different packages (AI Calling Package, AI Calling Automation); AI_WEBSITE,
-- GBP_MANAGEMENT, SOCIAL_MEDIA_MANAGEMENT and META_ADS_MANAGEMENT have no catalogue package. Each is offered as its own service.

-- 2. The Business Associate's choices
alter table public.quotation_proposals add column if not exists recommendation_prices jsonb not null default '{}'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quotation_proposals_recommendation_prices_check') then
    alter table public.quotation_proposals add constraint quotation_proposals_recommendation_prices_check
      check (jsonb_typeof(recommendation_prices) = 'object' and pg_column_size(recommendation_prices) <= 8000);
  end if;
end $$;

-- 3. Every recommendation the proposal could show, with the BA's choice applied (the BA's list; the client's offers are taken from it)
create or replace function private.proposal_candidates(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select rep.report from public.ba_research_reports rep
     where rep.contact_id = coalesce(p.contact_id, (select c.id from public.ba_contacts c where c.lead_id = coalesce(p.customer_id, q.customer_id)))
     order by rep.created_at desc limit 1
  ), ctx as (
    select lower(coalesce((select r.report::text from r), '') || ' ' || coalesce(p.insights::text, '')) as said,
           lower(coalesce((select concat_ws(' ', l.business_category, l.company, l.name) from public.customers l where l.id = q.customer_id), '')) as trade
  ), quoted as (
    select lower(btrim(coalesce(c.service_name, i ->> 'name'))) as name, coalesce(c.service_code, i ->> 'serviceCode') as code,
           lower(btrim(regexp_replace(coalesce(c.service_name, i ->> 'name', ''), '\s*(\(|–|-).*$', ''))) as svc
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      left join public.catalog_packages c on c.package_id = i ->> 'packageId'
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  ), research as (
    select rec.n, rec.code as ref, 'RESEARCH' as source, left(rec.challenge, 300) as challenge, left(rec.benefit, 300) as benefit,
           coalesce(pk.service_name, sv.name, rec.service) as service, coalesce(pk.service_code, rec.code) as service_code, pk.package_id,
           coalesce(pk.plan_label, pk.unit_label, sp.unit_label) as plan, left(pk.description, 300) as description,
           case when pk.package_id is not null then 'PACKAGE' when sv.code is not null then 'SERVICE' else 'NONE' end as product,
           case when pk.package_id is not null then pk.price else sp.unit_price end as std,
           coalesce(case when pk.package_id is not null then pk.gst_rate else sp.gst_rate end, 18) as gst_rate
      from rec
      left join public.research_service_map m on m.research_code = rec.code
      left join lateral (
        -- the mapped (or same-code) package: the first with a standard price, else the first in the catalogue's order
        select c.* from public.catalog_packages c
         where (c.service_code = rec.code or c.service_name = m.catalog_service) and c.is_active and c.purchasable and c.category <> 'RECHARGE'
         order by (c.price is not null) desc, c.sort_order, c.price limit 1
      ) pk on true
      left join public.crm_services sv on sv.code = rec.code and sv.is_active
      left join public.service_prices sp on sp.service_code = rec.code and sp.is_active and pk.package_id is null
     -- never a service already in the quotation: by code, by the service itself (its name without plan or duration), or inside a quoted name
     where not exists (select 1 from quoted
                        where quoted.code in (rec.code, pk.service_code)
                           or quoted.svc in (lower(btrim(regexp_replace(pk.service_name, '\s*(\(|–|-).*$', ''))), lower(btrim(regexp_replace(coalesce(sv.name, rec.service, '-'), '\s*(\(|–|-).*$', ''))))
                           or strpos(quoted.name, nullif(lower(btrim(regexp_replace(coalesce(pk.service_name, ''), '\s*(\(|–|-).*$', ''))), '')) > 0
                           or strpos(quoted.name, nullif(lower(btrim(regexp_replace(coalesce(sv.name, rec.service, ''), '\s*(\(|–|-).*$', ''))), '')) > 0)
     order by rec.n limit 6
  ), rules(pattern, kind, test, reason, rank) as (values
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio', 'Customers book appointments on WhatsApp and get reminders.', 5),
    ('^shopify integration', 'said', '\mshopify\M', 'Order and delivery updates from your Shopify store, sent automatically.', 7),
    ('^tally integration', 'said', '\mtally\M', 'Sends invoices and payment reminders straight from Tally.', 7),
    ('^crm integration', 'said', '\mcrm\M', 'Connects your messages to the CRM you already use.', 8),
    ('^instagram panel', 'said', '\minstagram\M', 'Answer Instagram messages from the same panel as WhatsApp.', 8),
    ('^lead calling automation', 'said', '\mcall(s|ing)?\M', 'Calls every new lead automatically, so none goes cold.', 9),
    ('^text message \(sms\)', 'said', '\msms\M', 'Reach customers by SMS where WhatsApp is not an option.', 9),
    ('^rcs messaging', 'said', '\mrcs\M', 'Rich, branded messages in the phone''s own messaging app.', 9),
    ('^sales automation', 'said', '\m(follow[- ]?ups?|leads?)\M', 'Follows up every enquiry automatically until it becomes a sale.', 9)
  ), catalogue as (
    -- one package per rule: the first with a standard price, else the first in the catalogue's order (the BA may price it)
    select distinct on (ru.pattern) c.*, ru.reason, ru.rank
      from public.catalog_packages c
      join rules ru on lower(c.service_name) ~ ru.pattern
      cross join ctx
     where c.is_active and c.purchasable and c.category <> 'RECHARGE'
       and case ru.kind when 'quoted' then exists (select 1 from quoted where quoted.name ~ ru.test)
                        when 'trade' then ctx.trade ~ ru.test
                        else ctx.said ~ ru.test end
       and not exists (select 1 from quoted where quoted.code = c.service_code or quoted.svc = lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))
                          or strpos(quoted.name, lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))) > 0)
       and not (lower(c.service_name) ~ 'chatbot' and exists (select 1 from quoted where quoted.name ~ 'chatbot'))
       and not exists (select 1 from research where lower(research.service) = lower(c.service_name))
     order by ru.pattern, (c.price is not null) desc, c.sort_order, c.price
  ), cand as (
    select n, ref, source, challenge, benefit, service, service_code, package_id, plan, description, product, std, gst_rate from research
    union all
    select 100 + row_number() over (order by c.rank, c.sort_order), c.package_id, 'CATALOGUE', '', c.reason, c.service_name, c.service_code, c.package_id,
           coalesce(c.plan_label, c.unit_label), left(c.description, 300), 'PACKAGE', c.price, coalesce(c.gst_rate, 18)
      from catalogue c
  ), priced as (
    select cand.*, coalesce((s ->> 'include')::boolean, true) as include, s ->> 'mode' as mode,
           case when jsonb_typeof(s -> 'price') = 'number' then (s ->> 'price')::numeric end as ap
      from cand left join lateral (select p.recommendation_prices -> cand.ref as s) x on true
  ), eff as (
    select priced.*,
           case when product = 'NONE' or mode = 'REQUEST' then null
                when std is not null then greatest(std, coalesce(ap, std))
                else ap end as price
      from priced
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'ref', ref, 'source', source, 'challenge', challenge, 'benefit', benefit, 'service', service, 'serviceCode', service_code, 'packageId', package_id,
      'plan', plan, 'description', description, 'product', product, 'standardPrice', std, 'gstRate', gst_rate,
      'include', include, 'requestPrice', mode = 'REQUEST', 'associatePrice', ap, 'price', price,
      'status', case when product = 'NONE' then 'NO_PRODUCT' when price is not null then 'PRICED' else 'REQUEST_PRICE' end,
      'priceSource', case when price is null then null when std is not null and price = std then 'STANDARD' else 'ASSOCIATE' end) order by n), '[]'::jsonb)
    from (select * from eff order by n limit 10) e
$$;
revoke all on function private.proposal_candidates(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

-- The client's offers: the recommendations the Business Associate shows, priced or not (a problem is never hidden for want of a price)
create or replace function private.proposal_offers(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      -- the client chooses by "key"; the package and service codes stay internal (removed by proposal_public_view)
      'key', o.k, 'challenge', c ->> 'challenge', 'benefit', c ->> 'benefit', 'included', false, 'service', c ->> 'service', 'serviceCode', c ->> 'serviceCode',
      'packageId', c ->> 'packageId', 'plan', c ->> 'plan', 'description', c ->> 'description', 'price', (c ->> 'price')::numeric, 'gstRate', (c ->> 'gstRate')::numeric,
      'status', c ->> 'status') order by o.k), '[]'::jsonb)
    from (select c, row_number() over (order by n) as k
            from jsonb_array_elements(private.proposal_candidates(p, q)) with ordinality t(c, n)
           where coalesce((c ->> 'include')::boolean, true) and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? 'recommendations'
           order by n limit 8) o
$$;
revoke all on function private.proposal_offers(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

-- The Business Associate's list (anyone who may see the proposal may read it; only its owner changes it)
create or replace function public.proposal_recommendations(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  q public.ba_quotations;
begin
  select * into p from public.quotation_proposals where id = p_id;
  if p.id is null or not private.proposal_visible(p) then raise exception 'NOT_FOUND: Proposal not found.' using errcode = 'P0001'; end if;
  select * into q from public.ba_quotations where id = p.quotation_id;
  return private.proposal_candidates(p, q);
end $$;
revoke all on function public.proposal_recommendations(uuid) from public, anon;
grant execute on function public.proposal_recommendations(uuid) to authenticated;

-- p_items: [{ ref, include, requestPrice, price }] for the recommendations on the BA's list; replaces the earlier choices. Shown after the next Publish.
create or replace function public.proposal_set_recommendations(p_id uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  q public.ba_quotations;
  v_cand jsonb;
  it jsonb;
  c jsonb;
  v_price numeric;
  v_out jsonb := '{}'::jsonb;
begin
  perform private.require_business_associate();
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 20 then raise exception 'VALIDATION_ERROR: The recommendations are not valid.' using errcode = 'P0001'; end if;
  select * into q from public.ba_quotations where id = p.quotation_id;
  v_cand := private.proposal_candidates(p, q);
  for it in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(it) <> 'object' or coalesce(it ->> 'ref', '') !~ '^[A-Za-z0-9][A-Za-z0-9._/ -]{0,79}$' then
      raise exception 'VALIDATION_ERROR: The recommendations are not valid.' using errcode = 'P0001';
    end if;
    c := null;
    select x into c from jsonb_array_elements(v_cand) x where x ->> 'ref' = it ->> 'ref';
    if c is null then raise exception 'CONFLICT: A recommendation is no longer suggested for this quotation. Reload and try again.' using errcode = 'P0001'; end if;
    v_price := null;
    if it ? 'price' and jsonb_typeof(it -> 'price') <> 'null' then
      if jsonb_typeof(it -> 'price') <> 'number' then raise exception 'VALIDATION_ERROR: Enter the selling price of % in rupees.', c ->> 'service' using errcode = 'P0001'; end if;
      v_price := (it ->> 'price')::numeric;
      if c ->> 'product' = 'NONE' then raise exception 'VALIDATION_ERROR: % has no catalogue product to price.', c ->> 'service' using errcode = 'P0001'; end if;
      if v_price <= 0 or v_price > 1000000000 then raise exception 'VALIDATION_ERROR: Enter the selling price of % in rupees.', c ->> 'service' using errcode = 'P0001'; end if;
      if (c ->> 'standardPrice') is not null and v_price < (c ->> 'standardPrice')::numeric then
        raise exception 'VALIDATION_ERROR: The selling price of % cannot be below its standard price of Rs %.', c ->> 'service', c ->> 'standardPrice' using errcode = 'P0001';
      end if;
    end if;
    v_out := v_out || jsonb_build_object(it ->> 'ref', jsonb_build_object('include', coalesce((it ->> 'include')::boolean, true),
      'mode', case when coalesce((it ->> 'requestPrice')::boolean, false) then 'REQUEST' else 'PRICE' end, 'price', v_price));
  end loop;
  perform private.write_audit('PROPOSAL_RECOMMENDATIONS_PRICED', 'ba_quotation', q.id, q.department_id, q.team_id,
    jsonb_build_object('proposal', p.id, 'before', p.recommendation_prices, 'after', v_out));
  update public.quotation_proposals set recommendation_prices = v_out, updated_at = now() where id = p.id returning * into p;
  return private.proposal_candidates(p, q);
end $$;
revoke all on function public.proposal_set_recommendations(uuid, jsonb) from public, anon;
grant execute on function public.proposal_set_recommendations(uuid, jsonb) to authenticated;

-- 4. The client's answer (latest body 20270528000100): a priced offer can be a catalogue package or a service
create or replace function public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null,
  p_addons integer[] default null, p_expected numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_ids integer[] := coalesce(p_addons, '{}');
  v_lines jsonb;
  v_total numeric(14, 2);
  v_gst boolean;
  v_note text := btrim(coalesce(p_note, ''));
  v_res jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  if cardinality(v_ids) > 6 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 6).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the offers and prices the client saw in this version; a package or service withdrawn since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'serviceCode', o ->> 'serviceCode', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) o
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null
     and coalesce(o ->> 'status', 'PRICED') = 'PRICED'
     and case when nullif(o ->> 'packageId', '') is not null
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.is_active and c.purchasable)
              else exists (select 1 from public.crm_services s where s.code = o ->> 'serviceCode' and s.is_active) end;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = coalesce(v_lines, '[]'::jsonb), addons_total = v_total, expected_price = p_expected
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  return v_res || jsonb_build_object('addonsTotal', v_total);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270604000100_proposal_industry_recommendations.sql
-- ============================================================
-- Default product recommendations by industry (docs/QUOTATION_CART_AND_PROPOSALS.md, "Default recommendations by industry"). On top of
-- 20270602000100, which is unchanged. private.proposal_candidates is redefined in full: its body plus
--   * industry defaults, used with or without research: Jewellery -> AIQR, Gold Rate Automation, WhatsApp Chatbot; Restaurant/bakery ->
--     AIQR, Petpooja Integration, WhatsApp Chatbot; Salon -> Booking Automation, AIQR, Sales Automation; Healthcare -> Booking Automation,
--     Lead Calling Automation; Retail -> Sales Automation, AIQR, WhatsApp Chatbot. They come from the catalogue (source CATALOGUE, no
--     research problem: the client page labels them growth opportunities) and need no new research run;
--   * a quoted line written without spaces or punctuation (AI QR) still excludes its package (AIQR).
-- No price is invented: a package without a standard price is shown as Request Price until the Business Associate sets a selling price.
-- Publish again to refresh a published version. Safe to run twice; paste it whole into the SQL editor. Run after 20270602000100.

create or replace function private.proposal_candidates(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select rep.report from public.ba_research_reports rep
     where rep.contact_id = coalesce(p.contact_id, (select c.id from public.ba_contacts c where c.lead_id = coalesce(p.customer_id, q.customer_id)))
     order by rep.created_at desc limit 1
  ), ctx as (
    select lower(coalesce((select r.report::text from r), '') || ' ' || coalesce(p.insights::text, '')) as said,
           lower(coalesce((select concat_ws(' ', l.business_category, l.company, l.name) from public.customers l where l.id = q.customer_id), '')) as trade
  ), quoted as (
    select lower(btrim(coalesce(c.service_name, i ->> 'name'))) as name, coalesce(c.service_code, i ->> 'serviceCode') as code,
           lower(btrim(regexp_replace(coalesce(c.service_name, i ->> 'name', ''), '\s*(\(|–|-).*$', ''))) as svc
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      left join public.catalog_packages c on c.package_id = i ->> 'packageId'
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  ), research as (
    select rec.n, rec.code as ref, 'RESEARCH' as source, left(rec.challenge, 300) as challenge, left(rec.benefit, 300) as benefit,
           coalesce(pk.service_name, sv.name, rec.service) as service, coalesce(pk.service_code, rec.code) as service_code, pk.package_id,
           coalesce(pk.plan_label, pk.unit_label, sp.unit_label) as plan, left(pk.description, 300) as description,
           case when pk.package_id is not null then 'PACKAGE' when sv.code is not null then 'SERVICE' else 'NONE' end as product,
           case when pk.package_id is not null then pk.price else sp.unit_price end as std,
           coalesce(case when pk.package_id is not null then pk.gst_rate else sp.gst_rate end, 18) as gst_rate
      from rec
      left join public.research_service_map m on m.research_code = rec.code
      left join lateral (
        -- the mapped (or same-code) package: the first with a standard price, else the first in the catalogue's order
        select c.* from public.catalog_packages c
         where (c.service_code = rec.code or c.service_name = m.catalog_service) and c.is_active and c.purchasable and c.category <> 'RECHARGE'
         order by (c.price is not null) desc, c.sort_order, c.price limit 1
      ) pk on true
      left join public.crm_services sv on sv.code = rec.code and sv.is_active
      left join public.service_prices sp on sp.service_code = rec.code and sp.is_active and pk.package_id is null
     -- never a service already in the quotation: by code, by the service itself (its name without plan or duration), or inside a quoted name
     where not exists (select 1 from quoted
                        where quoted.code in (rec.code, pk.service_code)
                           or quoted.svc in (lower(btrim(regexp_replace(pk.service_name, '\s*(\(|–|-).*$', ''))), lower(btrim(regexp_replace(coalesce(sv.name, rec.service, '-'), '\s*(\(|–|-).*$', ''))))
                           or strpos(quoted.name, nullif(lower(btrim(regexp_replace(coalesce(pk.service_name, ''), '\s*(\(|–|-).*$', ''))), '')) > 0
                           or strpos(quoted.name, nullif(lower(btrim(regexp_replace(coalesce(sv.name, rec.service, ''), '\s*(\(|–|-).*$', ''))), '')) > 0)
     order by rec.n limit 6
  ), rules(pattern, kind, test, reason, rank) as (values
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio|clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic', 'Customers book appointments on WhatsApp and get reminders.', 5),
    -- the default growth opportunities by industry (no research needed; only active catalogue products the quotation does not have)
    ('^aiqr', 'trade', 'jewel|gold|diamond|ornament|silver|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|salon|spa|beauty|parlou?r|makeup|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'One QR for your counter and bills: customers see your offers, pay, save your number and find your store.', 0),
    ('^whatsapp chatbot', 'trade', 'jewel|gold|diamond|ornament|silver|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'Answers customer questions about products, prices and orders on WhatsApp, day and night.', 0),
    ('^sales automation', 'trade', 'salon|spa|beauty|parlou?r|makeup|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'Follows up every enquiry and past customer automatically, so more of them buy again.', 0),
    ('^lead calling automation', 'trade', 'clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic', 'Calls every new patient enquiry automatically, so none goes unanswered.', 0),
    ('^shopify integration', 'said', '\mshopify\M', 'Order and delivery updates from your Shopify store, sent automatically.', 7),
    ('^tally integration', 'said', '\mtally\M', 'Sends invoices and payment reminders straight from Tally.', 7),
    ('^crm integration', 'said', '\mcrm\M', 'Connects your messages to the CRM you already use.', 8),
    ('^instagram panel', 'said', '\minstagram\M', 'Answer Instagram messages from the same panel as WhatsApp.', 8),
    ('^lead calling automation', 'said', '\mcall(s|ing)?\M', 'Calls every new lead automatically, so none goes cold.', 9),
    ('^text message \(sms\)', 'said', '\msms\M', 'Reach customers by SMS where WhatsApp is not an option.', 9),
    ('^rcs messaging', 'said', '\mrcs\M', 'Rich, branded messages in the phone''s own messaging app.', 9),
    ('^sales automation', 'said', '\m(follow[- ]?ups?|leads?)\M', 'Follows up every enquiry automatically until it becomes a sale.', 9)
  ), catalogue as (
    -- one package per rule: the first with a standard price, else the first in the catalogue's order (the BA may price it)
    select distinct on (ru.pattern) c.*, ru.reason, ru.rank
      from public.catalog_packages c
      join rules ru on lower(c.service_name) ~ ru.pattern
      cross join ctx
     where c.is_active and c.purchasable and c.category <> 'RECHARGE'
       and case ru.kind when 'quoted' then exists (select 1 from quoted where quoted.name ~ ru.test)
                        when 'trade' then ctx.trade ~ ru.test
                        else ctx.said ~ ru.test end
       and not exists (select 1 from quoted where quoted.code = c.service_code or quoted.svc = lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))
                          or strpos(quoted.name, lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))) > 0
                          or strpos(regexp_replace(quoted.name, '[^a-z0-9]', '', 'g'), regexp_replace(lower(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')), '[^a-z0-9]', '', 'g')) > 0)
       and not (lower(c.service_name) ~ 'chatbot' and exists (select 1 from quoted where quoted.name ~ 'chatbot'))
       and not exists (select 1 from research where lower(research.service) = lower(c.service_name))
     order by ru.pattern, ru.rank, (c.price is not null) desc, c.sort_order, c.price
  ), cand as (
    select n, ref, source, challenge, benefit, service, service_code, package_id, plan, description, product, std, gst_rate from research
    union all
    select 100 + row_number() over (order by c.rank, c.sort_order), c.package_id, 'CATALOGUE', '', c.reason, c.service_name, c.service_code, c.package_id,
           coalesce(c.plan_label, c.unit_label), left(c.description, 300), 'PACKAGE', c.price, coalesce(c.gst_rate, 18)
      from catalogue c
  ), priced as (
    select cand.*, coalesce((s ->> 'include')::boolean, true) as include, s ->> 'mode' as mode,
           case when jsonb_typeof(s -> 'price') = 'number' then (s ->> 'price')::numeric end as ap
      from cand left join lateral (select p.recommendation_prices -> cand.ref as s) x on true
  ), eff as (
    select priced.*,
           case when product = 'NONE' or mode = 'REQUEST' then null
                when std is not null then greatest(std, coalesce(ap, std))
                else ap end as price
      from priced
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'ref', ref, 'source', source, 'challenge', challenge, 'benefit', benefit, 'service', service, 'serviceCode', service_code, 'packageId', package_id,
      'plan', plan, 'description', description, 'product', product, 'standardPrice', std, 'gstRate', gst_rate,
      'include', include, 'requestPrice', mode = 'REQUEST', 'associatePrice', ap, 'price', price,
      'status', case when product = 'NONE' then 'NO_PRODUCT' when price is not null then 'PRICED' else 'REQUEST_PRICE' end,
      'priceSource', case when price is null then null when std is not null and price = std then 'STANDARD' else 'ASSOCIATE' end) order by n), '[]'::jsonb)
    from (select * from eff order by n limit 10) e
$$;
revoke all on function private.proposal_candidates(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270604000200_proposal_live_offers.sql
-- ============================================================
-- The client's recommendations without a re-publish (docs/QUOTATION_CART_AND_PROPOSALS.md, "Default recommendations by industry").
-- A version published with no offers (published before the research arrived, or before 20270604000100's industry defaults) showed an empty
-- "Business problems. Our solutions." until the Business Associate published again. Now such a version reads the live recommendations
-- (private.proposal_offers on the proposal's quotation; prices from the catalogue and the BA's saved selling prices, never the browser).
-- A version published with offers keeps exactly what was published. The page and the answer read the same list, so a client adds what they saw.
-- proposal_public_view (latest 20270528000100) and proposal_public_answer (latest 20270602000100) are redefined in full with that one change.
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000100.

create or replace function private.proposal_client_offers(p public.quotation_proposals, v public.quotation_proposal_versions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when jsonb_array_length(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) > 0 then v.snapshot -> 'offers'
              else coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = p.quotation_id), '[]'::jsonb) end
$$;
revoke all on function private.proposal_client_offers(public.quotation_proposals, public.quotation_proposal_versions) from public, anon, authenticated;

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
  -- the offers' package and service codes are internal: the client answers with each offer's key
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'), '[]'::jsonb) from jsonb_array_elements(private.proposal_client_offers(p, v)) o))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

create or replace function public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null,
  p_addons integer[] default null, p_expected numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_ids integer[] := coalesce(p_addons, '{}');
  v_lines jsonb;
  v_total numeric(14, 2);
  v_gst boolean;
  v_note text := btrim(coalesce(p_note, ''));
  v_res jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  if cardinality(v_ids) > 6 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 6).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the offers and prices the client saw in this version; a package or service withdrawn since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'serviceCode', o ->> 'serviceCode', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(private.proposal_client_offers(p, v)) o
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null
     and coalesce(o ->> 'status', 'PRICED') = 'PRICED'
     and case when nullif(o ->> 'packageId', '') is not null
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.is_active and c.purchasable)
              else exists (select 1 from public.crm_services s where s.code = o ->> 'serviceCode' and s.is_active) end;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = coalesce(v_lines, '[]'::jsonb), addons_total = v_total, expected_price = p_expected
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  return v_res || jsonb_build_object('addonsTotal', v_total);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270604000300_proposal_offer.sql
-- ============================================================
-- The client's offer and at most 4 recommendations (docs/QUOTATION_CART_AND_PROPOSALS.md, "Offer popup"). On top of 20270604000200.
-- 1. quotation_proposals.offer_pct / offer_until: the Business Associate's offer (public.proposal_set_offer, the proposal's owner only). It follows
--    the existing discount rules (20270526000100, private.ba_quote_calc): a line takes the offer only when it has a standard price, an approved discount
--    limit (catalogue package or Department Head price list) at or above the offer, and no discount of its own (never two discounts on one line).
--    An offer no line can take is refused. The deadline is enforced here: after it the page shows no offer and the answer applies none.
-- 2. The client page reads the live offer (no re-publish), with each eligible line and recommendation; the answer computes the discount, the GST on
--    the reduced amount and the payable total itself and stores them on the response (offer_pct, offer_discount, payable_total). The browser sends no amount.
-- 3. At most 4 recommendations on the client page (research problems first, then the industry defaults).
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000200. The code works before it is run (no offer is then shown).

alter table public.quotation_proposals add column if not exists offer_pct numeric(5, 2);
alter table public.quotation_proposals add column if not exists offer_until timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quotation_proposals_offer_check') then
    alter table public.quotation_proposals add constraint quotation_proposals_offer_check
      check ((offer_pct is null and offer_until is null) or (offer_pct > 0 and offer_pct <= 100 and offer_until is not null));
  end if;
end $$;
alter table public.quotation_proposal_responses add column if not exists offer_pct numeric(5, 2);
alter table public.quotation_proposal_responses add column if not exists offer_discount numeric(14, 2) not null default 0;
alter table public.quotation_proposal_responses add column if not exists payable_total numeric(14, 2);

-- The approved discount limit of one line or recommendation; null = it cannot take an offer (no standard price, no limit, or a discount of its own)
create or replace function private.proposal_item_cap(p_package text, p_service text, p_line_disc numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when coalesce(p_line_disc, 0) > 0 then null
              when nullif(p_package, '') is not null then
                (select k.max_discount_pct from public.catalog_packages k where k.package_id = p_package and k.price is not null and k.is_active)
              else (select sp.max_discount_pct from public.service_prices sp where sp.service_code = p_service and sp.is_active) end
$$;
revoke all on function private.proposal_item_cap(text, text, numeric) from public, anon, authenticated;

-- The offer while it lasts
create or replace function private.proposal_offer_live(p public.quotation_proposals)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p.offer_pct is not null and p.offer_until > now() then jsonb_build_object('pct', p.offer_pct, 'until', p.offer_until) end
$$;
revoke all on function private.proposal_offer_live(public.quotation_proposals) from public, anon, authenticated;

-- What the Business Associate sees: the offer and how many lines can take it at a given percentage
create or replace function private.proposal_offer_info(p public.quotation_proposals, p_pct numeric)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('pct', p.offer_pct, 'until', p.offer_until, 'active', p.offer_pct is not null and p.offer_until > now(),
    'expiresAt', p.expires_at,
    'eligibleLines', (select count(*) from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = p.quotation_id
                        and coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= coalesce(p_pct, p.offer_pct, 0.01), false)),
    'lines', (select jsonb_array_length(q.items) from public.ba_quotations q where q.id = p.quotation_id),
    'maxPct', (select max(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric))
                 from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = p.quotation_id))
$$;
revoke all on function private.proposal_offer_info(public.quotation_proposals, numeric) from public, anon, authenticated;

create or replace function public.proposal_offer(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
begin
  select * into p from public.quotation_proposals where id = p_id;
  if p.id is null or not private.proposal_visible(p) then raise exception 'NOT_FOUND: Proposal not found.' using errcode = 'P0001'; end if;
  return private.proposal_offer_info(p, null);
end $$;
revoke all on function public.proposal_offer(uuid) from public, anon;
grant execute on function public.proposal_offer(uuid) to authenticated;

-- p_pct null or 0 removes the offer. Shown on the client's link at once (no re-publish).
create or replace function public.proposal_set_offer(p_id uuid, p_pct numeric, p_until timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  v_info jsonb;
begin
  perform private.require_business_associate();
  perform 1 from public.quotation_proposals where id = p.id for update;
  if coalesce(p_pct, 0) = 0 then
    update public.quotation_proposals set offer_pct = null, offer_until = null, updated_at = now() where id = p.id returning * into p;
  else
    if p_pct < 0 or p_pct > 100 or p_pct <> round(p_pct, 2) then raise exception 'VALIDATION_ERROR: Enter the offer as a percentage between 0 and 100.' using errcode = 'P0001'; end if;
    if p_until is null or p_until <= now() then raise exception 'VALIDATION_ERROR: Choose an offer deadline in the future.' using errcode = 'P0001'; end if;
    if p.expires_at is not null and p_until > p.expires_at then
      raise exception 'VALIDATION_ERROR: The offer cannot last beyond the proposal''s validity (%).', to_char(p.expires_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'P0001';
    end if;
    v_info := private.proposal_offer_info(p, p_pct);
    if (v_info ->> 'eligibleLines')::int = 0 then
      raise exception 'FORBIDDEN: No service in this quotation has an approved discount limit of % %% or more (highest allowed: % %%). A larger discount needs its approval first.',
        to_char(p_pct, 'FM990.##'), coalesce(to_char((v_info ->> 'maxPct')::numeric, 'FM990.##'), '0') using errcode = '42501';
    end if;
    update public.quotation_proposals set offer_pct = p_pct, offer_until = p_until, updated_at = now() where id = p.id returning * into p;
  end if;
  perform private.write_audit('PROPOSAL_OFFER_SET', 'ba_quotation', p.quotation_id, p.department_id, p.team_id,
    jsonb_build_object('proposal', p.id, 'pct', p.offer_pct, 'until', p.offer_until));
  return private.proposal_offer_info(p, null);
end $$;
revoke all on function public.proposal_set_offer(uuid, numeric, timestamptz) from public, anon;
grant execute on function public.proposal_set_offer(uuid, numeric, timestamptz) to authenticated;

-- At most 4 recommendations on the client page (an older version published with more shows its first 4)
create or replace function private.proposal_client_offers(p public.quotation_proposals, v public.quotation_proposal_versions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(o order by (o ->> 'key')::int) from jsonb_array_elements(
           case when jsonb_array_length(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) > 0 then v.snapshot -> 'offers'
                else coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = p.quotation_id), '[]'::jsonb) end) o
          where (o ->> 'key')::int <= 4), '[]'::jsonb)
$$;
revoke all on function private.proposal_client_offers(public.quotation_proposals, public.quotation_proposal_versions) from public, anon, authenticated;

create or replace function private.proposal_offers(p public.quotation_proposals, q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      -- the client chooses by "key"; the package and service codes stay internal (removed by proposal_public_view)
      'key', o.k, 'challenge', c ->> 'challenge', 'benefit', c ->> 'benefit', 'included', false, 'service', c ->> 'service', 'serviceCode', c ->> 'serviceCode',
      'packageId', c ->> 'packageId', 'plan', c ->> 'plan', 'description', c ->> 'description', 'price', (c ->> 'price')::numeric, 'gstRate', (c ->> 'gstRate')::numeric,
      'status', c ->> 'status') order by o.k), '[]'::jsonb)
    from (select c, row_number() over (order by n) as k
            from jsonb_array_elements(private.proposal_candidates(p, q)) with ordinality t(c, n)
           where coalesce((c ->> 'include')::boolean, true) and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? 'recommendations'
           order by n limit 4) o
$$;
revoke all on function private.proposal_offers(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

create or replace function public.proposal_public_view(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_offer jsonb;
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
  -- the offers' package and service codes are internal: the client answers with each offer's key
  v_offer := private.proposal_offer_live(p);
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'
             || jsonb_build_object('offerEligible', v_offer is not null and coalesce(private.proposal_item_cap(o ->> 'packageId', o ->> 'serviceCode', 0) >= (v_offer ->> 'pct')::numeric, false))), '[]'::jsonb)
             from jsonb_array_elements(private.proposal_client_offers(p, v)) o))
    -- the Business Associate's offer while it lasts (null after its deadline), and which quotation lines it applies to, in the page's order
    || jsonb_build_object('offer', case when v_offer is not null then v_offer || jsonb_build_object('lines', (select coalesce(jsonb_agg(
             coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= (v_offer ->> 'pct')::numeric, false) order by (i ->> 'position')::int), '[]'::jsonb)
             from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = v.quotation_id)) end)
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

create or replace function public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null,
  p_addons integer[] default null, p_expected numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_ids integer[] := coalesce(p_addons, '{}');
  v_lines jsonb;
  v_total numeric(14, 2);
  v_gst boolean;
  v_note text := btrim(coalesce(p_note, ''));
  v_res jsonb;
  v_offer jsonb := null;
  v_pct numeric;
  v_disc numeric(14, 2) := 0;
  v_payable numeric(14, 2);
  v_saving numeric(14, 2) := 0;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  if cardinality(v_ids) > 6 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 6).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the offers and prices the client saw in this version; a package or service withdrawn since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'serviceCode', o ->> 'serviceCode', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(private.proposal_client_offers(p, v)) o
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null
     and coalesce(o ->> 'status', 'PRICED') = 'PRICED'
     and case when nullif(o ->> 'packageId', '') is not null
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.is_active and c.purchasable)
              else exists (select 1 from public.crm_services s where s.code = o ->> 'serviceCode' and s.is_active) end;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  -- the offer, while it lasts, on every eligible line (a standard price, an approved discount limit at or above the offer, no discount of its own);
  -- GST is charged on the reduced amount. The browser sends no amount.
  v_offer := private.proposal_offer_live(p);
  v_pct := (v_offer ->> 'pct')::numeric;
  -- per eligible line: the discount on its amount before GST, and the GST on the reduced amount (its GST reduced in the same proportion)
  select coalesce(sum(round(x.base * v_pct / 100, 2)), 0), coalesce(sum(round(x.base * v_pct / 100, 2) + x.gst - round(x.gst * (100 - v_pct) / 100, 2)), 0)
    into v_disc, v_saving
    from (select (i ->> 'taxable')::numeric as base, coalesce((i ->> 'gst')::numeric, 0) as gst
            from public.ba_quotations q, jsonb_array_elements(q.items) i
           where q.id = v.quotation_id and v_pct is not null
             and coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= v_pct, false)
          union all
          select (l ->> 'price')::numeric, coalesce((l ->> 'gst')::numeric, 0)
            from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l
           where v_pct is not null and coalesce(private.proposal_item_cap(l ->> 'packageId', l ->> 'serviceCode', 0) >= v_pct, false)) x;
  v_payable := (select q.total from public.ba_quotations q where q.id = v.quotation_id) + v_total - v_saving;
  if v_disc > 0 then
    v_note := btrim(v_note || E'\n' || 'Offer: ' || to_char(v_pct, 'FM990.##') || ' % until ' || to_char((v_offer ->> 'until')::timestamptz at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI')
      || ', saving Rs ' || to_char(v_disc, 'FM999999999990.00') || ' before GST. Payable: Rs ' || to_char(v_payable, 'FM999999999990.00') || '.');
  end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = coalesce(v_lines, '[]'::jsonb), addons_total = v_total, expected_price = p_expected,
         offer_pct = case when v_disc > 0 then v_pct end, offer_discount = v_disc, payable_total = v_payable
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  return v_res || jsonb_build_object('addonsTotal', v_total, 'offerDiscount', v_disc, 'payableTotal', v_payable);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270604000400_proposal_auto_offer.sql
-- ============================================================
-- The automatic offer on every proposal (docs/QUOTATION_CART_AND_PROPOSALS.md, "Automatic offer"). On top of 20270604000300. The owner's rule:
-- every product takes the offer, a random 5 to 10 %, valid for 3 days.
-- 1. On the client's first visit to the link the server sets an offer of a random whole 5-10 %, until 23:59 (India time) of the third day after,
--    never beyond the proposal's validity. Once per proposal: it is not renewed after its deadline, and never set after the Business Associate
--    chose an offer or removed it (offer_decided). The Business Associate can still change or remove it.
-- 2. Every product can take an offer up to 10 % without a separate limit (a line with a discount of its own still takes none, so two discounts never
--    stack). An explicit approved limit still applies: a package or service with a limit below the offer is not discounted.
-- 3. The server still computes the amounts and enforces the deadline (unchanged from 20270604000300).
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000300.

alter table public.quotation_proposals add column if not exists offer_decided boolean not null default false;

-- The discount limit for one line or recommendation in an offer: its approved limit, or 10 % when none is set; null when it has its own discount
create or replace function private.proposal_item_cap(p_package text, p_service text, p_line_disc numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when coalesce(p_line_disc, 0) > 0 then null
              else coalesce(nullif(case when nullif(p_package, '') is not null
                     then (select k.max_discount_pct from public.catalog_packages k where k.package_id = p_package and k.is_active)
                     else (select sp.max_discount_pct from public.service_prices sp where sp.service_code = p_service and sp.is_active) end, 0), 10) end
$$;
revoke all on function private.proposal_item_cap(text, text, numeric) from public, anon, authenticated;

-- Starts the automatic offer once; returns the proposal as it is now
create or replace function private.proposal_auto_offer(p public.quotation_proposals)
returns public.quotation_proposals language plpgsql security definer set search_path = '' as $$
declare
  r public.quotation_proposals;
begin
  if p.offer_decided or p.offer_pct is not null or p.version = 0 or (p.expires_at is not null and p.expires_at <= now()) then return p; end if;
  update public.quotation_proposals
     set offer_pct = 5 + floor(random() * 6),
         offer_until = least(coalesce(expires_at, 'infinity'::timestamptz),
                             (((now() at time zone 'Asia/Kolkata')::date + 4)::timestamp at time zone 'Asia/Kolkata') - interval '1 minute'),
         offer_decided = true
   where id = p.id and not offer_decided and offer_pct is null
  returning * into r;
  if found then return r; end if;
  return p;
end $$;
revoke all on function private.proposal_auto_offer(public.quotation_proposals) from public, anon, authenticated;

create or replace function public.proposal_set_offer(p_id uuid, p_pct numeric, p_until timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  v_info jsonb;
begin
  perform private.require_business_associate();
  perform 1 from public.quotation_proposals where id = p.id for update;
  if coalesce(p_pct, 0) = 0 then
    update public.quotation_proposals set offer_pct = null, offer_until = null, offer_decided = true, updated_at = now() where id = p.id returning * into p;
  else
    if p_pct < 0 or p_pct > 100 or p_pct <> round(p_pct, 2) then raise exception 'VALIDATION_ERROR: Enter the offer as a percentage between 0 and 100.' using errcode = 'P0001'; end if;
    if p_until is null or p_until <= now() then raise exception 'VALIDATION_ERROR: Choose an offer deadline in the future.' using errcode = 'P0001'; end if;
    if p.expires_at is not null and p_until > p.expires_at then
      raise exception 'VALIDATION_ERROR: The offer cannot last beyond the proposal''s validity (%).', to_char(p.expires_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'P0001';
    end if;
    v_info := private.proposal_offer_info(p, p_pct);
    if (v_info ->> 'eligibleLines')::int = 0 then
      raise exception 'FORBIDDEN: No service in this quotation has an approved discount limit of % %% or more (highest allowed: % %%). A larger discount needs its approval first.',
        to_char(p_pct, 'FM990.##'), coalesce(to_char((v_info ->> 'maxPct')::numeric, 'FM990.##'), '0') using errcode = '42501';
    end if;
    update public.quotation_proposals set offer_pct = p_pct, offer_until = p_until, offer_decided = true, updated_at = now() where id = p.id returning * into p;
  end if;
  perform private.write_audit('PROPOSAL_OFFER_SET', 'ba_quotation', p.quotation_id, p.department_id, p.team_id,
    jsonb_build_object('proposal', p.id, 'pct', p.offer_pct, 'until', p.offer_until));
  return private.proposal_offer_info(p, null);
end $$;
revoke all on function public.proposal_set_offer(uuid, numeric, timestamptz) from public, anon;
grant execute on function public.proposal_set_offer(uuid, numeric, timestamptz) to authenticated;

create or replace function public.proposal_public_view(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_offer jsonb;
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
  -- the offers' package and service codes are internal: the client answers with each offer's key
  -- the client's first visit starts the automatic offer (once per proposal; never after the Business Associate decided)
  if coalesce(p_count, true) then p := private.proposal_auto_offer(p); end if;
  v_offer := private.proposal_offer_live(p);
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'
             || jsonb_build_object('offerEligible', v_offer is not null and coalesce(private.proposal_item_cap(o ->> 'packageId', o ->> 'serviceCode', 0) >= (v_offer ->> 'pct')::numeric, false))), '[]'::jsonb)
             from jsonb_array_elements(private.proposal_client_offers(p, v)) o))
    -- the Business Associate's offer while it lasts (null after its deadline), and which quotation lines it applies to, in the page's order
    || jsonb_build_object('offer', case when v_offer is not null then v_offer || jsonb_build_object('lines', (select coalesce(jsonb_agg(
             coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= (v_offer ->> 'pct')::numeric, false) order by (i ->> 'position')::int), '[]'::jsonb)
             from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = v.quotation_id)) end)
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270607000100_demo_client_reschedule.sql
-- ============================================================
-- =============================================================================
-- The client moves their own demo from the private link in the WhatsApp confirmation (docs/DEMO_WHATSAPP.md, "Reschedule link").
-- Depends on 20270423000100 (private.demo_ba_free) and 20270430000200 (demo WhatsApp).
--
-- Three functions for the API server only (service role). The server opens them after it verified the link's signature, which names one demo:
--   demo_public_get         what the client may see of their own demo (null: no such demo)
--   demo_public_slots       the free times of the demo's own Business Associate on one day, or on the first day that has any
--   demo_public_reschedule  moves THAT demo: the same row, so no second appointment; the time is checked again inside the Business Associate's
--                           locks, as a booking is. The existing triggers do the rest: meeting and Google Calendar, the Telecaller's and the
--                           booker's notices, the client's e-mail and the new WhatsApp message.
-- No table or existing function is changed. Safe to run twice.
-- =============================================================================

-- Why the client cannot move this demo online now, or null when they can.
create or replace function private.demo_public_block(d public.ba_demos)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when d.status = 'CANCELLED' then 'This demo was cancelled. Please contact us to book another one.'
    when d.status not in ('SCHEDULED', 'RESCHEDULED') then 'This demo is already finished.'
    when d.started_at is not null or d.starts_at <= now() then 'This demo has already started. Please contact us to arrange another time.'
    when d.mode <> 'ONLINE' then 'This demo takes place in person. Please contact us to change the time.'
    when not exists (select 1 from public.profiles p where p.id = d.assigned_to and p.status = 'ACTIVE') then 'Please contact us to change the time of this demo.'
  end
$$;
revoke all on function private.demo_public_block(public.ba_demos) from public, anon, authenticated;

create or replace function private.demo_public_tz(d public.ba_demos)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(d.client_timezone, ''), (select m.timezone from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1), 'Asia/Kolkata')
$$;
revoke all on function private.demo_public_tz(public.ba_demos) from public, anon, authenticated;

create or replace function private.demo_public_buffer(d public.ba_demos)
returns interval language sql stable security definer set search_path = '' as $$
  select make_interval(mins => case when d.service_code is null then 0
    else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end)
$$;
revoke all on function private.demo_public_buffer(public.ba_demos) from public, anon, authenticated;

create or replace function public.demo_public_get(p_demo uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'clientName', l.name, 'company', l.company, 'service', (select s.name from public.crm_services s where s.code = d.service_code),
           'baId', d.assigned_to, 'baName', b.full_name, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'timezone', private.demo_public_tz(d),
           'status', d.status, 'meetLink', case when d.status in ('SCHEDULED', 'RESCHEDULED') then private.demo_wa_link(d) end,
           'blockedReason', private.demo_public_block(d),
           'lastDay', ((now() + make_interval(days => s.search_horizon_days)) at time zone private.demo_public_tz(d))::date)
    from public.ba_demos d
    join public.ba_contacts c on c.id = d.contact_id
    join public.customers l on l.id = c.lead_id
    left join public.profiles b on b.id = d.assigned_to
    cross join public.demo_settings s
   where d.id = p_demo and s.id
$$;
revoke all on function public.demo_public_get(uuid) from public, anon, authenticated;
grant execute on function public.demo_public_get(uuid) to service_role;

-- p_day is a date in the client's time zone. p_busy: the Business Associate's Google Calendar, [{start, end}], read by the server.
create or replace function public.demo_public_slots(p_demo uuid, p_day date default null, p_busy jsonb default '[]'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.demo_settings;
  d public.ba_demos;
  v_tz text;
  v_why text;
  v_grid integer;
  v_until timestamptz;
  v_t timestamptz;
  v_day date := p_day;
  v_out jsonb := '[]'::jsonb;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then raise exception 'NOT_FOUND: This link is not valid.' using errcode = 'P0001'; end if;
  v_why := private.demo_public_block(d);
  if v_why is not null then raise exception 'CONFLICT: %', v_why using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  v_tz := private.demo_public_tz(d);
  v_grid := s.slot_grid_minutes * 60;
  v_t := greatest(now() + make_interval(mins => s.min_notice_minutes), case when p_day is not null then p_day::timestamp at time zone v_tz end);
  v_until := least(now() + make_interval(days => s.search_horizon_days), case when p_day is not null then (p_day + 1)::timestamp at time zone v_tz end);
  v_t := to_timestamp(ceil(extract(epoch from v_t) / v_grid) * v_grid);
  while v_t < v_until loop
    -- without a day: stop at the end of the first day that has a free time
    exit when p_day is null and v_day is not null and (v_t at time zone v_tz)::date <> v_day;
    if v_t <> d.starts_at
       and private.demo_ba_free(d.assigned_to, v_t, v_t + (d.ends_at - d.starts_at) + private.demo_public_buffer(d), p_busy, d.id) then
      v_out := v_out || to_jsonb(v_t);
      v_day := (v_t at time zone v_tz)::date;
    end if;
    v_t := v_t + make_interval(secs => v_grid);
  end loop;
  return jsonb_build_object('day', v_day, 'slots', v_out);
end $$;
revoke all on function public.demo_public_slots(uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.demo_public_slots(uuid, date, jsonb) to service_role;

create or replace function public.demo_public_reschedule(p_demo uuid, p_start timestamptz, p_busy jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.demo_settings;
  d public.ba_demos;
  c public.ba_contacts;
  v_old timestamptz;
  v_ba uuid;
  v_why text;
  v_name text;
begin
  -- the presenter's locks before the row, in the order a booking takes them
  select assigned_to into v_ba from public.ba_demos where id = p_demo;
  if v_ba is null then raise exception 'NOT_FOUND: This link is not valid.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_ba::text));
  perform private.mtg_lock_host(v_ba);
  select * into d from public.ba_demos where id = p_demo for update;
  if d.assigned_to is distinct from v_ba then
    raise exception 'CONFLICT: Your demo was just changed. Open the link again.' using errcode = 'P0001';
  end if;
  v_why := private.demo_public_block(d);
  if v_why is not null then raise exception 'CONFLICT: %', v_why using errcode = 'P0001'; end if;
  -- a double click or a repeated request: the demo already has this time
  if p_start = d.starts_at then return public.demo_public_get(d.id); end if;
  select * into s from public.demo_settings where id;
  if p_start is null or p_start < now() + make_interval(mins => greatest(s.min_notice_minutes - 5, 0))
     or p_start > now() + make_interval(days => s.search_horizon_days)
     or mod(extract(epoch from p_start)::numeric, s.slot_grid_minutes * 60) <> 0 then
    raise exception 'VALIDATION_ERROR: Choose one of the times offered.' using errcode = 'P0001';
  end if;
  if not private.demo_ba_free(v_ba, p_start, p_start + (d.ends_at - d.starts_at) + private.demo_public_buffer(d), p_busy, d.id) then
    raise exception 'CONFLICT: That time was just taken. Choose another time.' using errcode = 'P0001';
  end if;
  v_old := d.starts_at;
  update public.ba_demos set starts_at = p_start, ends_at = p_start + (d.ends_at - d.starts_at), status = 'RESCHEDULED',
         reschedule_count = reschedule_count + 1, updated_at = now()
   where id = d.id returning * into d;
  select * into c from public.ba_contacts where id = d.contact_id;
  select coalesce(l.company, l.name) into v_name from public.customers l where l.id = c.lead_id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'RESCHEDULED', null, jsonb_build_object('from', v_old, 'to', d.starts_at, 'by', 'CLIENT'));
  perform private.ba_event(c.id, 'DEMO', format('The client moved the demo "%s" from %s to %s.', d.title,
    to_char(v_old at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
  perform private.notify(v_ba, 'BA_DEMO_RESCHEDULED', 'The client moved a demo',
    format('%s: now at %s.', v_name, to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM')), 'ba_demo', d.id);
  perform private.write_audit('DEMO_RESCHEDULED_BY_CLIENT', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('from', v_old, 'to', d.starts_at));
  return public.demo_public_get(d.id);
end $$;
revoke all on function public.demo_public_reschedule(uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.demo_public_reschedule(uuid, timestamptz, jsonb) to service_role;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270607000200_quotation_negotiations.sql
-- ============================================================
-- Negotiations between the client and the Business Associate (docs/QUOTATION_CART_AND_PROPOSALS.md, "Negotiations").
-- 0. Repair: a negotiation with a price or an added service failed ("Something went wrong") on a database where 20270528000100 was never run:
--    its columns were missing. They are added here again (nothing happens where they exist), with that file's proposal_snapshot (unchanged).
-- 1. One conversation per proposal: public.quotation_negotiations (its status and the client's latest request) and
--    public.quotation_negotiation_messages (every request, message, counteroffer, decision and revision; never changed or deleted).
-- 2. The client's answer (proposal_public_answer) saves the request here in the same transaction; the same request sent twice is saved once.
-- 3. The Business Associate accepts, sends a counteroffer, declines or writes (negotiation_respond). An accepted or counter price publishes a new
--    version on the same link with the agreed total; the quotation itself is not changed and every version stays. Pricing permissions are the
--    existing ones: never below what each line's approved discount limit allows (private.proposal_item_cap); a lower price goes through a
--    revision of the quotation and its usual approval. The agreed price replaces the percentage offer (never both).
-- 4. A revision published on the link (Edit quotation) is recorded in the conversation as the answer.
-- 5. The client is told by the proposal WhatsApp message (same queue, retries and staging guard) for a counteroffer, an acceptance and a refusal.
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000400. The code works before it is run (no Negotiations yet).

alter table public.quotation_proposal_responses add column if not exists addons jsonb;
alter table public.quotation_proposal_responses add column if not exists addons_total numeric(14, 2);
alter table public.quotation_proposal_responses add column if not exists expected_price numeric(14, 2);
alter table public.quotation_proposal_responses add column if not exists offer_pct numeric(5, 2);
alter table public.quotation_proposal_responses add column if not exists offer_discount numeric(14, 2) not null default 0;
alter table public.quotation_proposal_responses add column if not exists payable_total numeric(14, 2);

create or replace function private.proposal_snapshot(p public.quotation_proposals, q public.ba_quotations, p_version integer, p_expires timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', p_version, 'quotationNo', q.quotation_no, 'revision', q.revision,
    'quotationDate', (coalesce(q.finalized_at, now()) at time zone 'Asia/Kolkata')::date,
    'business', (select jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'contactName', split_part(btrim(coalesce(l.name, '')), ' ', 1),
                   'category', nullif(btrim(l.business_category), ''), 'city', nullif(btrim(l.city), ''))
                   from public.customers l where l.id = q.customer_id),
    'theme', p.theme,
    -- only the sections the Business Associate chose to show ("Show in proposal"), never the list of hidden ones
    'insights', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p.insights) e
                  where e.key <> 'hidden' and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? e.key),
    'solutions', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'category', i ->> 'category',
                   'benefit', coalesce(nullif(q.content -> 'serviceDescriptions' ->> (i ->> 'serviceCode'), ''), nullif(i ->> 'description', ''))) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
    'investment', jsonb_build_object(
      -- no package IDs or per-message rates for the client: the sheet's rate column is an internal cost reference
      'lines', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'quantity', (i ->> 'quantity')::numeric, 'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric,
                   'discount', (i ->> 'discount')::numeric, 'gst', (i ->> 'gst')::numeric, 'total', (i ->> 'total')::numeric,
                   'messageType', i ->> 'messageType') order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
      'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxTotal', q.tax_total, 'total', q.total, 'gstApplicable', q.gst_applicable),
    'validUntil', q.valid_until, 'expiresAt', p_expires, 'paymentTerms', q.payment_terms, 'timeline', q.timeline,
    'associate', (select jsonb_build_object('name', b.full_name, 'phone', private.mobile10(b.phone), 'email', b.email) from public.profiles b where b.id = p.owner_id),
    -- the research's problems and the matching Amuwa packages the client may add (20270528000100)
    'offers', private.proposal_offers(p, q))
$$;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;

create table if not exists public.quotation_negotiations (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null unique references public.quotation_proposals (id) on delete cascade,
  quotation_no text not null,
  status text not null default 'NEW_REQUEST' check (status in ('NEW_REQUEST', 'UNDER_REVIEW', 'COUNTER_SENT', 'ACCEPTED', 'DECLINED')),
  -- the client's latest request: the total they expect (GST included), their words and the services they added to the quotation
  expected_amount numeric(14, 2) check (expected_amount is null or (expected_amount > 0 and expected_amount <= 1000000000)),
  client_message text check (client_message is null or length(client_message) <= 2000),
  client_name text check (client_name is null or length(client_name) <= 120),
  addons jsonb not null default '[]'::jsonb check (jsonb_typeof(addons) = 'array'),
  requested_version integer not null,
  requested_at timestamptz not null default now(),
  -- the price on the table: the counteroffer, or what was agreed
  agreed_amount numeric(14, 2),
  -- the client accepted the proposal (the negotiation is over)
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quotation_negotiations_open_idx on public.quotation_negotiations (status, updated_at desc);
alter table public.quotation_negotiations enable row level security;
revoke all on public.quotation_negotiations from public, anon, authenticated;

create table if not exists public.quotation_negotiation_messages (
  seq bigint generated always as identity primary key,
  negotiation_id uuid not null references public.quotation_negotiations (id) on delete cascade,
  side text not null check (side in ('CLIENT', 'ASSOCIATE')),
  kind text not null check (kind in ('REQUEST', 'MESSAGE', 'COUNTER', 'ACCEPT', 'DECLINE', 'REVISION', 'CLIENT_ACCEPT')),
  amount numeric(14, 2),
  body text check (body is null or length(body) <= 2000),
  version integer not null,
  author_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists quotation_negotiation_messages_idx on public.quotation_negotiation_messages (negotiation_id, seq);
alter table public.quotation_negotiation_messages enable row level security;
revoke all on public.quotation_negotiation_messages from public, anon, authenticated;

-- what a WhatsApp message is about (null: the proposal link itself, as before)
alter table public.proposal_whatsapp_dispatches add column if not exists event text;
alter table public.proposal_whatsapp_dispatches add column if not exists amount numeric(14, 2);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.negotiation_say(p_id uuid, p_side text, p_kind text, p_amount numeric, p_body text, p_version integer, p_author uuid)
returns bigint language sql security definer set search_path = '' as $$
  insert into public.quotation_negotiation_messages (negotiation_id, side, kind, amount, body, version, author_id)
  values (p_id, p_side, p_kind, p_amount, nullif(left(btrim(coalesce(p_body, '')), 2000), ''), p_version, p_author) returning seq
$$;
revoke all on function private.negotiation_say(uuid, text, text, numeric, text, integer, uuid) from public, anon, authenticated;

-- What a quotation and the added services save at p_pct on every line whose limit allows it, or (p_pct null) with every line at its own limit.
create or replace function private.proposal_saving(p_quotation uuid, p_addons jsonb, p_pct numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(round(x.base * x.pct / 100, 2) + x.gst - round(x.gst * (100 - x.pct) / 100, 2)), 0)
    from (select l.base, l.gst, case when p_pct is null then coalesce(l.cap, 0) when coalesce(l.cap, 0) >= p_pct then p_pct else 0 end as pct
            from (select (i ->> 'taxable')::numeric as base, coalesce((i ->> 'gst')::numeric, 0) as gst,
                         private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) as cap
                    from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = p_quotation
                  union all
                  select (a ->> 'price')::numeric, coalesce((a ->> 'gst')::numeric, 0), private.proposal_item_cap(a ->> 'packageId', a ->> 'serviceCode', 0)
                    from jsonb_array_elements(coalesce(p_addons, '[]'::jsonb)) a) l) x
$$;
revoke all on function private.proposal_saving(uuid, jsonb, numeric) from public, anon, authenticated;

-- The figures of a negotiation: the quotation with the services the client added, what the client can pay today (offer or agreed price), and the
-- lowest total the approved discount limits allow.
create or replace function private.negotiation_figures(n public.quotation_negotiations, p public.quotation_proposals)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.quotation_proposal_versions;
  q public.ba_quotations;
  v_gross numeric;
  v_offer jsonb := private.proposal_offer_live(p);
  v_neg numeric;
begin
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  select * into q from public.ba_quotations where id = v.quotation_id;
  v_gross := q.total + (select coalesce(sum((a ->> 'price')::numeric + (a ->> 'gst')::numeric), 0) from jsonb_array_elements(n.addons) a);
  v_neg := (v.snapshot -> 'negotiated' ->> 'total')::numeric;
  return jsonb_build_object('quotationTotal', q.total, 'quoted', v_gross, 'lowest', v_gross - private.proposal_saving(q.id, n.addons, null),
    'offerPct', (v_offer ->> 'pct')::numeric, 'offerUntil', v_offer ->> 'until', 'negotiated', v_neg,
    'payable', coalesce(v_neg, v_gross - case when v_offer is null then 0 else private.proposal_saving(q.id, n.addons, (v_offer ->> 'pct')::numeric) end));
end $$;
revoke all on function private.negotiation_figures(public.quotation_negotiations, public.quotation_proposals) from public, anon, authenticated;

create or replace function private.negotiation_messages(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('seq', m.seq, 'side', m.side, 'kind', m.kind, 'amount', m.amount, 'body', m.body, 'version', m.version, 'at', m.created_at,
           'author', (select b.full_name from public.profiles b where b.id = m.author_id)) order by m.seq), '[]'::jsonb)
    from (select * from public.quotation_negotiation_messages where negotiation_id = p_id order by seq desc limit 100) m
$$;
revoke all on function private.negotiation_messages(uuid) from public, anon, authenticated;

-- What the client's page shows of the conversation (null when there is none)
create or replace function private.negotiation_public(p_proposal uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', n.status, 'closed', n.closed_at is not null, 'expectedAmount', n.expected_amount, 'agreedAmount', n.agreed_amount,
           'messages', private.negotiation_messages(n.id))
    from public.quotation_negotiations n where n.proposal_id = p_proposal
$$;
revoke all on function private.negotiation_public(uuid) from public, anon, authenticated;

-- One row of the Business Associate's list
create or replace function private.negotiation_json(n public.quotation_negotiations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', n.id, 'proposalId', p.id, 'quotationId', p.published_quotation_id, 'quotationNo', n.quotation_no, 'version', p.version, 'token', p.token,
           'status', n.status, 'closed', n.closed_at is not null, 'expired', p.expires_at < now(), 'expiresAt', p.expires_at,
           'expectedAmount', n.expected_amount, 'agreedAmount', n.agreed_amount, 'message', n.client_message,
           'addons', (select coalesce(jsonb_agg(jsonb_build_object('service', a ->> 'service', 'plan', a ->> 'plan', 'price', (a ->> 'price')::numeric, 'gst', (a ->> 'gst')::numeric)), '[]'::jsonb) from jsonb_array_elements(n.addons) a),
           'client', (select jsonb_build_object('name', l.name, 'company', l.company, 'phone', private.lead_wa_number(l.id)) from public.customers l where l.id = p.customer_id),
           'requestedAt', n.requested_at, 'updatedAt', n.updated_at, 'isMine', p.owner_id = private.my_id(),
           'lastSeq', (select max(m.seq) from public.quotation_negotiation_messages m where m.negotiation_id = n.id))
         || private.negotiation_figures(n, p)
    from public.quotation_proposals p where p.id = n.proposal_id
$$;
revoke all on function private.negotiation_json(public.quotation_negotiations) from public, anon, authenticated;

-- Queues the client's WhatsApp message for an answer (one per answer); nothing without a valid number
create or replace function private.negotiation_whatsapp(p public.quotation_proposals, p_event text, p_amount numeric, p_seq bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_num text := private.proposal_number(p);
begin
  if v_num is null then return; end if;
  insert into public.proposal_whatsapp_dispatches (proposal_id, version, dedupe_key, recipient_masked, requested_by, event, amount)
  values (p.id, p.version, 'PROPNEG|' || p.id || '|' || p_seq, left(v_num, 2) || 'XXXXXX' || right(v_num, 2), private.my_id(), p_event, p_amount)
  on conflict (dedupe_key) do nothing;
end $$;
revoke all on function private.negotiation_whatsapp(public.quotation_proposals, text, numeric, bigint) from public, anon, authenticated;

-- The percentage offer does not apply on top of an agreed price
create or replace function private.proposal_offer_live(p public.quotation_proposals)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p.offer_pct is not null and p.offer_until > now()
               and not exists (select 1 from public.quotation_proposal_versions v where v.proposal_id = p.id and v.version = p.version and v.snapshot ? 'negotiated')
              then jsonb_build_object('pct', p.offer_pct, 'until', p.offer_until) end
$$;
revoke all on function private.proposal_offer_live(public.quotation_proposals) from public, anon, authenticated;

-- The client's recommendations (body of 20270604000300), without the services an agreed price already includes
create or replace function private.proposal_client_offers(p public.quotation_proposals, v public.quotation_proposal_versions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(o order by (o ->> 'key')::int) from jsonb_array_elements(
           case when jsonb_array_length(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) > 0 then v.snapshot -> 'offers'
                else coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = v.quotation_id), '[]'::jsonb) end) o
          where (o ->> 'key')::int <= 4
            and not exists (select 1 from jsonb_array_elements(coalesce(v.snapshot -> 'negotiated' -> 'addons', '[]'::jsonb)) a where a ->> 'service' = o ->> 'service')), '[]'::jsonb)
$$;
revoke all on function private.proposal_client_offers(public.quotation_proposals, public.quotation_proposal_versions) from public, anon, authenticated;

-- A new version of a proposal: the same quotation published again keeps the price agreed with the client; a revision of the quotation is the
-- Business Associate's answer to an open negotiation.
create or replace function private.tg_proposal_version_negotiation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o public.quotation_proposal_versions;
  n public.quotation_negotiations;
  v_total numeric;
begin
  if new.snapshot ? 'negotiated' then return new; end if;
  select * into o from public.quotation_proposal_versions where proposal_id = new.proposal_id order by version desc limit 1;
  if o.id is null then return new; end if;
  if o.quotation_id = new.quotation_id then
    if o.snapshot ? 'negotiated' then new.snapshot := new.snapshot || jsonb_build_object('negotiated', o.snapshot -> 'negotiated'); end if;
    return new;
  end if;
  select * into n from public.quotation_negotiations where proposal_id = new.proposal_id and closed_at is null for update;
  if n.id is not null then
    select total into v_total from public.ba_quotations where id = new.quotation_id;
    update public.quotation_negotiations set status = 'COUNTER_SENT', agreed_amount = v_total, addons = '[]'::jsonb, updated_at = now() where id = n.id;
    perform private.negotiation_say(n.id, 'ASSOCIATE', 'REVISION', v_total, 'The quotation was revised.', new.version, private.my_id());
  end if;
  return new;
end $$;
drop trigger if exists quotation_proposal_versions_negotiation on public.quotation_proposal_versions;
create trigger quotation_proposal_versions_negotiation before insert on public.quotation_proposal_versions
  for each row execute function private.tg_proposal_version_negotiation();

-- ---------------------------------------------------------------------------
-- The Business Associate's side
-- ---------------------------------------------------------------------------
create or replace function public.negotiation_list(p_mine boolean default true, p_status text default null, p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  with vis as (
    select n.* from public.quotation_negotiations n join public.quotation_proposals p on p.id = n.proposal_id
     where (p_status is null or n.status = p_status)
       and (p.owner_id = private.my_id() or (not coalesce(p_mine, true) and private.proposal_visible(p))))
  select jsonb_build_object('total', (select count(*) from vis),
    -- waiting for the caller's own answer: the tab's badge
    'pending', (select count(*) from public.quotation_negotiations n join public.quotation_proposals p on p.id = n.proposal_id
                 where p.owner_id = private.my_id() and n.status in ('NEW_REQUEST', 'UNDER_REVIEW')),
    'items', coalesce((select jsonb_agg(private.negotiation_json(x) order by x.status in ('NEW_REQUEST', 'UNDER_REVIEW') desc, x.updated_at desc)
                         from (select * from vis order by status in ('NEW_REQUEST', 'UNDER_REVIEW') desc, updated_at desc
                                offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) x), '[]'::jsonb)) into v;
  return v;
end $$;
revoke all on function public.negotiation_list(boolean, text, integer, integer) from public, anon;
grant execute on function public.negotiation_list(boolean, text, integer, integer) to authenticated;

create or replace function private.negotiation_full(n public.quotation_negotiations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.negotiation_json(n) || jsonb_build_object('messages', private.negotiation_messages(n.id),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'), 'quantity', (i ->> 'quantity')::numeric,
                'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric, 'total', (i ->> 'total')::numeric) order by (i ->> 'position')::int), '[]'::jsonb)
                from public.quotation_proposals p join public.ba_quotations q on q.id = p.published_quotation_id, jsonb_array_elements(q.items) i where p.id = n.proposal_id),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'revision', (v.snapshot ->> 'revision')::int,
                   'total', coalesce((v.snapshot -> 'negotiated' ->> 'total')::numeric, (v.snapshot -> 'investment' ->> 'total')::numeric), 'agreed', v.snapshot ? 'negotiated', 'publishedAt', v.published_at)
                   order by v.version desc), '[]'::jsonb) from public.quotation_proposal_versions v where v.proposal_id = n.proposal_id),
    'whatsapp', (select jsonb_build_object('status', w.status, 'detail', w.detail, 'recipient', w.recipient_masked, 'updatedAt', w.updated_at)
                   from public.proposal_whatsapp_dispatches w where w.proposal_id = n.proposal_id and w.event is not null order by w.created_at desc limit 1))
$$;
revoke all on function private.negotiation_full(public.quotation_negotiations) from public, anon, authenticated;

create or replace function public.negotiation_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.quotation_negotiations;
  p public.quotation_proposals;
begin
  select * into n from public.quotation_negotiations where id = p_id;
  select * into p from public.quotation_proposals where id = n.proposal_id;
  if p.id is null or not private.proposal_visible(p) then raise exception 'NOT_FOUND: Negotiation not found.' using errcode = 'P0001'; end if;
  return private.negotiation_full(n);
end $$;
revoke all on function public.negotiation_get(uuid) from public, anon;
grant execute on function public.negotiation_get(uuid) to authenticated;

-- The owner opened a new request: it is under review. Anyone else's reading changes nothing.
create or replace function public.negotiation_review(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.negotiation_get(p_id);
  update public.quotation_negotiations n set status = 'UNDER_REVIEW', updated_at = now()
   where n.id = p_id and n.status = 'NEW_REQUEST' and exists (select 1 from public.quotation_proposals p where p.id = n.proposal_id and p.owner_id = private.my_id());
  return public.negotiation_get(p_id);
end $$;
revoke all on function public.negotiation_review(uuid) from public, anon;
grant execute on function public.negotiation_review(uuid) to authenticated;

-- p_seen: the last message the Business Associate saw. A second click, or an answer to something the client has since changed, is refused.
create or replace function public.negotiation_respond(p_id uuid, p_action text, p_amount numeric, p_message text, p_seen bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  n public.quotation_negotiations;
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  q public.ba_quotations;
  f jsonb;
  v_text text := nullif(btrim(coalesce(p_message, '')), '');
  v_amount numeric;
  v_quoted numeric;
  v_lowest numeric;
  v_taxable numeric;
  v_seq bigint;
begin
  select * into n from public.quotation_negotiations where id = p_id;
  if n.id is null then raise exception 'NOT_FOUND: Negotiation not found.' using errcode = 'P0001'; end if;
  -- the proposal's owner only; locks the proposal, as the client's answer does
  p := private.proposal_mine(n.proposal_id);
  select * into n from public.quotation_negotiations where id = p_id for update;
  if p_action not in ('ACCEPT', 'COUNTER', 'DECLINE', 'MESSAGE') then raise exception 'VALIDATION_ERROR: Unknown answer.' using errcode = 'P0001'; end if;
  if length(coalesce(v_text, '')) > 2000 then raise exception 'VALIDATION_ERROR: The message is too long.' using errcode = 'P0001'; end if;
  if p_seen is distinct from (select max(m.seq) from public.quotation_negotiation_messages m where m.negotiation_id = n.id) then
    raise exception 'CONFLICT: This negotiation has a newer message. Look at it before you answer.' using errcode = 'P0001';
  end if;
  if n.closed_at is not null then raise exception 'CONFLICT: The client has already accepted this proposal.' using errcode = 'P0001'; end if;
  if p_action in ('DECLINE', 'MESSAGE') and length(coalesce(v_text, '')) < 3 then
    raise exception 'VALIDATION_ERROR: %', case when p_action = 'DECLINE' then 'Give the client a reason.' else 'Write a message.' end using errcode = 'P0001';
  end if;
  if p_action in ('ACCEPT', 'DECLINE') and n.status not in ('NEW_REQUEST', 'UNDER_REVIEW') then
    raise exception 'CONFLICT: This request has been answered already.' using errcode = 'P0001';
  end if;
  if p_action <> 'MESSAGE' and p.expires_at < now() then
    raise exception 'VALIDATION_ERROR: This proposal has expired. Use Edit quotation to publish a revision with a new validity.' using errcode = 'P0001';
  end if;

  if p_action in ('ACCEPT', 'COUNTER') then
    f := private.negotiation_figures(n, p);
    v_quoted := (f ->> 'quoted')::numeric; v_lowest := (f ->> 'lowest')::numeric;
    if p_action = 'ACCEPT' then
      if n.expected_amount is null then raise exception 'VALIDATION_ERROR: The client named no price. Send a counteroffer instead.' using errcode = 'P0001'; end if;
      v_amount := least(n.expected_amount, v_quoted);
    else
      v_amount := p_amount;
      if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2) then raise exception 'VALIDATION_ERROR: Enter the revised total in rupees.' using errcode = 'P0001'; end if;
      if v_amount > v_quoted then raise exception 'VALIDATION_ERROR: The revised total cannot be above the quotation total of Rs %.', to_char(v_quoted, 'FM999999999990.00') using errcode = 'P0001'; end if;
      if f ->> 'offerPct' is not null and v_amount > (f ->> 'payable')::numeric then
        raise exception 'VALIDATION_ERROR: With the current % %% offer the client already pays Rs %. Enter a lower total.', to_char((f ->> 'offerPct')::numeric, 'FM990.##'), to_char((f ->> 'payable')::numeric, 'FM999999999990.00') using errcode = 'P0001';
      end if;
    end if;
    if v_amount < v_lowest then
      raise exception 'FORBIDDEN: The approved discount limits allow no less than Rs % for this quotation. Send a counteroffer at or above it, or use Edit quotation: a larger discount goes through its usual approval.',
        to_char(v_lowest, 'FM999999999990.00') using errcode = '42501';
    end if;
    select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
    select * into q from public.ba_quotations where id = v.quotation_id;
    if q.status in ('ACCEPTED', 'REJECTED', 'EXPIRED') then raise exception 'CONFLICT: This quotation is %. Use Edit quotation to make a revision.', lower(q.status) using errcode = 'P0001'; end if;
    -- the agreed total keeps the quotation's share of GST
    v_taxable := round(v_amount * (q.taxable_total + (select coalesce(sum((a ->> 'price')::numeric), 0) from jsonb_array_elements(n.addons) a)) / nullif(v_quoted, 0), 2);
    insert into public.quotation_proposal_versions (proposal_id, version, quotation_id, snapshot, expires_at, published_by)
    values (p.id, p.version + 1, v.quotation_id, (v.snapshot - 'negotiated') || jsonb_build_object('version', p.version + 1, 'negotiated',
              jsonb_build_object('total', v_amount, 'was', v_quoted, 'saving', v_quoted - v_amount, 'taxable', v_taxable, 'tax', v_amount - v_taxable,
                'kind', p_action, 'addons', n.addons)), v.expires_at, private.my_id());
    update public.quotation_proposals set version = version + 1, published_at = now(), response = 'NONE', response_version = null, response_quotation_id = null,
           response_note = null, response_at = null, updated_at = now() where id = p.id returning * into p;
  end if;

  v_seq := private.negotiation_say(n.id, 'ASSOCIATE', p_action, v_amount, v_text, p.version, private.my_id());
  update public.quotation_negotiations set updated_at = now(), agreed_amount = coalesce(v_amount, agreed_amount),
         status = case p_action when 'ACCEPT' then 'ACCEPTED' when 'COUNTER' then 'COUNTER_SENT' when 'DECLINE' then 'DECLINED' else status end
   where id = n.id returning * into n;
  if p_action <> 'MESSAGE' then
    perform private.negotiation_whatsapp(p, p_action, v_amount, v_seq);
    perform private.write_audit('NEGOTIATION_' || p_action, 'ba_quotation', p.published_quotation_id, p.department_id, p.team_id,
      jsonb_build_object('negotiation', n.id, 'number', n.quotation_no, 'expected', n.expected_amount, 'quoted', v_quoted, 'amount', v_amount, 'version', p.version));
  end if;
  return private.negotiation_full(n);
end $$;
revoke all on function public.negotiation_respond(uuid, text, numeric, text, bigint) from public, anon;
grant execute on function public.negotiation_respond(uuid, text, numeric, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- The client's side (server only, through the public page's API)
-- ---------------------------------------------------------------------------
-- A message inside a negotiation the client has started
create or replace function public.proposal_public_message(p_token text, p_message text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  n public.quotation_negotiations;
  l public.quotation_negotiation_messages;
  v_text text := btrim(coalesce(p_message, ''));
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token for update;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if length(v_text) < 2 or length(v_text) > 2000 then raise exception 'VALIDATION_ERROR: Write a message of up to 2000 characters.' using errcode = 'P0001'; end if;
  select * into n from public.quotation_negotiations where proposal_id = p.id for update;
  if n.id is null or n.closed_at is not null then raise exception 'CONFLICT: There is no open negotiation on this proposal.' using errcode = 'P0001'; end if;
  select * into l from public.quotation_negotiation_messages where negotiation_id = n.id order by seq desc limit 1;
  -- a double click is one message
  if not (l.side = 'CLIENT' and l.kind = 'MESSAGE' and l.body = v_text and l.created_at > now() - interval '2 minutes') then
    perform private.negotiation_say(n.id, 'CLIENT', 'MESSAGE', null, v_text, p.version, null);
    update public.quotation_negotiations set updated_at = now() where id = n.id;
    perform private.notify_once(p.owner_id, 'NEGOTIATION_MESSAGE',
      left(coalesce((select coalesce(nullif(btrim(c.company), ''), c.name) from public.customers c where c.id = p.customer_id), 'A client') || ' wrote about quotation ' || n.quotation_no, 200),
      left(v_text, 1000), 'ba_quotation', p.published_quotation_id, jsonb_build_object('proposalId', p.id, 'negotiationId', n.id), 'urgent');
  end if;
  return private.negotiation_public(p.id);
end $$;
revoke all on function public.proposal_public_message(text, text) from public, anon, authenticated;
grant execute on function public.proposal_public_message(text, text) to service_role;

-- The client's answer (body of 20270604000300 with the negotiation)
create or replace function public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null,
  p_addons integer[] default null, p_expected numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_ids integer[] := coalesce(p_addons, '{}');
  v_lines jsonb;
  v_total numeric(14, 2);
  v_gst boolean;
  v_note text := btrim(coalesce(p_note, ''));
  v_res jsonb;
  v_offer jsonb := null;
  v_pct numeric;
  v_disc numeric(14, 2) := 0;
  v_payable numeric(14, 2);
  v_saving numeric(14, 2) := 0;
  v_neg jsonb;
  v_all jsonb;
  v_asked text := nullif(left(btrim(coalesce(p_note, '')), 2000), '');
  n public.quotation_negotiations;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  -- one answer at a time for a proposal, so a double click cannot be saved twice
  select * into p from public.quotation_proposals where token = p_token for update;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  v_neg := v.snapshot -> 'negotiated';
  select * into n from public.quotation_negotiations where proposal_id = p.id for update;
  if cardinality(v_ids) > 6 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 6).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the offers and prices the client saw in this version; a package or service withdrawn since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'serviceCode', o ->> 'serviceCode', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(private.proposal_client_offers(p, v)) o
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null
     and coalesce(o ->> 'status', 'PRICED') = 'PRICED'
     and case when nullif(o ->> 'packageId', '') is not null
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.is_active and c.purchasable)
              else exists (select 1 from public.crm_services s where s.code = o ->> 'serviceCode' and s.is_active) end;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  -- with an agreed price, the services already in it come first
  v_all := coalesce(v_neg -> 'addons', '[]'::jsonb) || coalesce(v_lines, '[]'::jsonb);
  if p_kind = 'CHANGES_REQUESTED' and p.response = 'CHANGES_REQUESTED' and p.response_version = p.version and n.status in ('NEW_REQUEST', 'UNDER_REVIEW')
     and n.requested_version = p.version and n.expected_amount is not distinct from p_expected and n.client_message is not distinct from v_asked and n.addons = v_all then
    -- the same request sent again: it is saved already
    return jsonb_build_object('response', p.response, 'version', p.version, 'respondedAt', p.response_at, 'duplicate', true, 'negotiation', private.negotiation_public(p.id));
  end if;
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  -- the offer, while it lasts, on every eligible line (a standard price, an approved discount limit at or above the offer, no discount of its own);
  -- GST is charged on the reduced amount. The browser sends no amount.
  v_offer := private.proposal_offer_live(p);
  v_pct := (v_offer ->> 'pct')::numeric;
  -- per eligible line: the discount on its amount before GST, and the GST on the reduced amount (its GST reduced in the same proportion)
  select coalesce(sum(round(x.base * v_pct / 100, 2)), 0), coalesce(sum(round(x.base * v_pct / 100, 2) + x.gst - round(x.gst * (100 - v_pct) / 100, 2)), 0)
    into v_disc, v_saving
    from (select (i ->> 'taxable')::numeric as base, coalesce((i ->> 'gst')::numeric, 0) as gst
            from public.ba_quotations q, jsonb_array_elements(q.items) i
           where q.id = v.quotation_id and v_pct is not null
             and coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= v_pct, false)
          union all
          select (l ->> 'price')::numeric, coalesce((l ->> 'gst')::numeric, 0)
            from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l
           where v_pct is not null and coalesce(private.proposal_item_cap(l ->> 'packageId', l ->> 'serviceCode', 0) >= v_pct, false)) x;
  v_payable := (select q.total from public.ba_quotations q where q.id = v.quotation_id) + v_total - v_saving;
  if v_neg is not null then
    -- the agreed price replaces the percentage offer (never both); a service added on top is at its own price
    v_payable := (v_neg ->> 'total')::numeric + v_total;
    if p_kind = 'ACCEPTED' then
      v_note := btrim(v_note || E'\n' || 'Agreed price: Rs ' || to_char((v_neg ->> 'total')::numeric, 'FM999999999990.00') || ' (before the negotiation Rs '
        || to_char((v_neg ->> 'was')::numeric, 'FM999999999990.00') || '). Payable: Rs ' || to_char(v_payable, 'FM999999999990.00') || '.');
    end if;
  end if;
  if v_disc > 0 then
    v_note := btrim(v_note || E'\n' || 'Offer: ' || to_char(v_pct, 'FM990.##') || ' % until ' || to_char((v_offer ->> 'until')::timestamptz at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI')
      || ', saving Rs ' || to_char(v_disc, 'FM999999999990.00') || ' before GST. Payable: Rs ' || to_char(v_payable, 'FM999999999990.00') || '.');
  end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = v_all,
         addons_total = (select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) from jsonb_array_elements(v_all) l), expected_price = p_expected,
         offer_pct = case when v_disc > 0 then v_pct end, offer_discount = v_disc, payable_total = v_payable
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  -- the conversation (one per proposal): a request opens or re-opens it, an acceptance closes it
  if p_kind = 'CHANGES_REQUESTED' then
    insert into public.quotation_negotiations (proposal_id, quotation_no, status, expected_amount, client_message, client_name, addons, requested_version, requested_at)
    values (p.id, p.quotation_no, 'NEW_REQUEST', p_expected, v_asked, nullif(left(btrim(coalesce(p_name, '')), 120), ''), v_all, p.version, now())
    on conflict (proposal_id) do update set status = 'NEW_REQUEST', expected_amount = excluded.expected_amount, client_message = excluded.client_message,
      client_name = coalesce(excluded.client_name, public.quotation_negotiations.client_name), addons = excluded.addons, requested_version = excluded.requested_version,
      requested_at = now(), closed_at = null, updated_at = now()
    returning * into n;
    perform private.negotiation_say(n.id, 'CLIENT', 'REQUEST', p_expected, v_asked, p.version, null);
  elsif n.id is not null then
    update public.quotation_negotiations set status = 'ACCEPTED', agreed_amount = v_payable, closed_at = now(), updated_at = now() where id = n.id;
    perform private.negotiation_say(n.id, 'CLIENT', 'CLIENT_ACCEPT', v_payable, nullif(btrim(coalesce(p_note, '')), ''), p.version, null);
  end if;
  return v_res || jsonb_build_object('negotiation', private.negotiation_public(p.id)) || jsonb_build_object('addonsTotal', v_total, 'offerDiscount', v_disc, 'payableTotal', v_payable);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

create or replace function public.proposal_public_view(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_offer jsonb;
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
  -- the offers' package and service codes are internal: the client answers with each offer's key
  -- the client's first visit starts the automatic offer (once per proposal; never after the Business Associate decided)
  if coalesce(p_count, true) then p := private.proposal_auto_offer(p); end if;
  v_offer := private.proposal_offer_live(p);
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'
             || jsonb_build_object('offerEligible', v_offer is not null and coalesce(private.proposal_item_cap(o ->> 'packageId', o ->> 'serviceCode', 0) >= (v_offer ->> 'pct')::numeric, false))), '[]'::jsonb)
             from jsonb_array_elements(private.proposal_client_offers(p, v)) o))
    -- the Business Associate's offer while it lasts (null after its deadline), and which quotation lines it applies to, in the page's order
    || jsonb_build_object('offer', case when v_offer is not null then v_offer || jsonb_build_object('lines', (select coalesce(jsonb_agg(
             coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= (v_offer ->> 'pct')::numeric, false) order by (i ->> 'position')::int), '[]'::jsonb)
             from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = v.quotation_id)) end)
    -- the agreed price of this version (a counteroffer or an accepted request, 20270607000200) without its internal codes, and the conversation
    || jsonb_build_object('negotiated', case when v.snapshot ? 'negotiated' then (v.snapshot -> 'negotiated') || jsonb_build_object('addons',
         (select coalesce(jsonb_agg(a - 'packageId' - 'serviceCode'), '[]'::jsonb) from jsonb_array_elements(v.snapshot -> 'negotiated' -> 'addons') a)) end,
         'negotiation', private.negotiation_public(p.id))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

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
             'event', w.event, 'amount', w.amount, 'associateName', b.full_name, 'associatePhone', private.mobile10(b.phone)) order by w.created_at)
      from public.proposal_whatsapp_dispatches w
      join public.quotation_proposals pp on pp.id = w.proposal_id
      join public.customers l on l.id = pp.customer_id
      left join public.ba_quotations q on q.id = pp.published_quotation_id
      left join public.profiles b on b.id = pp.owner_id
     where w.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.proposal_whatsapp_claim(integer, text, integer) from public, anon, authenticated;
grant execute on function public.proposal_whatsapp_claim(integer, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Requests saved before this migration and still waiting for an answer open their conversation
-- ---------------------------------------------------------------------------
with fresh as (
  insert into public.quotation_negotiations (proposal_id, quotation_no, status, expected_amount, client_message, client_name, addons, requested_version, requested_at, created_at, updated_at)
  select p.id, p.quotation_no, 'NEW_REQUEST', r.expected_price, r.note, r.name, coalesce(r.addons, '[]'::jsonb), r.version, r.created_at, r.created_at, r.created_at
    from public.quotation_proposals p
    join lateral (select x.* from public.quotation_proposal_responses x where x.proposal_id = p.id and x.kind = 'CHANGES_REQUESTED' order by x.created_at desc limit 1) r on true
   where p.response = 'CHANGES_REQUESTED'
  on conflict (proposal_id) do nothing returning id, proposal_id)
insert into public.quotation_negotiation_messages (negotiation_id, side, kind, amount, body, version, created_at)
select f.id, 'CLIENT', 'REQUEST', r.expected_price, r.note, r.version, r.created_at
  from fresh f join public.quotation_proposal_responses r on r.proposal_id = f.proposal_id and r.kind = 'CHANGES_REQUESTED' order by r.created_at;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270608000100_demo_meeting_notes.sql
-- ============================================================
-- =============================================================================
-- Demo meeting notes: Google Meet's Gemini notes ("smart notes") of a Business Associate demo, kept in the CRM (docs/DEMO_MEETING_NOTES.md).
--
-- Why: the Business Associate rewrote every demo by hand in the daily report. The notes Gemini writes in their own Google account are fetched by
-- the Worker (server/meetings/smartNotes.ts, service role) and stored here; the daily report, the client's history and HR's Employee
-- Performance read them from here.
--
-- What:
--  * one table, public.demo_meeting_notes, ONE row per demo (unique demo_id): a repeated sync updates the same row, so nothing is ever listed or
--    reported twice. Reports read this table; no copy is made of it. A new table because public.meetings is shared by every kind of meeting and
--    is read by many screens, and notes are confidential to the demo's own people;
--  * the original notes (original_text, extracted) are written by the sync only; what the Business Associate changes is kept apart in `edited`;
--  * the actual start and end come from Google's conference record. The demo's own status is NOT changed here: completing a demo is the Business
--    Associate's decision and pays incentives (ba_demos_incentives);
--  * nothing of Appointo's allocation, booking or Meet link creation is changed;
--  * perf_options also names each employee's team, for the team-wise PDF.
--
-- Who: the presenter and whoever may already read the client (private.ba_can_read) open a demo's notes; only the presenter or the client's
-- Business Associate edits them or asks for a new sync. A submitted daily report shows the summaries to the people who may read that report; HR
-- and management see them in Employee Performance under its own rule (private.perf_visible). Never the client, never a public proposal page.
--
-- Run it after 20270607000200 (Negotiations): it stops with a message, changing nothing, when that one was not run.
-- Safe to run twice. Adds one table, one index and functions; replaces perf_options (two added keys). Deletes nothing.
-- Way back: the code works without it; `drop table public.demo_meeting_notes` loses only the stored copies (the Google documents stay).
-- =============================================================================

do $$ begin
  if to_regclass('public.quotation_negotiations') is null then
    raise exception 'Run 20270607000200_quotation_negotiations.sql first, then this file again.';
  end if;
end $$;

create table if not exists public.demo_meeting_notes (
  id uuid primary key default gen_random_uuid(),
  demo_id uuid not null unique references public.ba_demos (id) on delete cascade,
  lead_id uuid references public.customers (id) on delete cascade,
  ba_id uuid references public.profiles (id) on delete set null,
  google_owner_id uuid references public.profiles (id) on delete set null,
  google_event_id text check (length(google_event_id) <= 1024),
  meeting_code text check (length(meeting_code) <= 128),
  conference_record_id text check (length(conference_record_id) <= 200),
  smart_note_id text check (length(smart_note_id) <= 300),
  document_id text check (length(document_id) <= 200),
  document_url text check (document_url is null or (document_url ~ '^https://docs\.google\.com/' and length(document_url) <= 500)),
  -- every notes document when the call was left and joined again: [{ conferenceRecordId, smartNoteId, documentId, url }]
  documents jsonb not null default '[]'::jsonb check (jsonb_typeof(documents) = 'array'),
  original_text text check (length(original_text) <= 200000),
  extracted jsonb check (extracted is null or jsonb_typeof(extracted) = 'object'),
  edited jsonb check (edited is null or jsonb_typeof(edited) = 'object'),
  edited_by uuid references public.profiles (id) on delete set null,
  edited_at timestamptz,
  actual_start timestamptz,
  actual_end timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  sync_status text not null default 'SCHEDULED' check (sync_status in
    ('SCHEDULED', 'IN_PROGRESS', 'AWAITING_NOTES', 'SYNCED', 'NOTES_UNAVAILABLE', 'PERMISSION_REQUIRED', 'SYNC_FAILED')),
  sync_error text check (length(sync_error) <= 500),
  sync_attempts integer not null default 0,
  next_check_at timestamptz,
  last_sync_at timestamptz,
  requested_at timestamptz,
  -- switching automatic note-taking on for the meeting: ON, FAILED, or null (not done yet)
  auto_notes text check (auto_notes in ('ON', 'FAILED')),
  auto_notes_error text check (length(auto_notes_error) <= 500),
  auto_notes_attempts integer not null default 0,
  auto_notes_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists demo_meeting_notes_due_idx on public.demo_meeting_notes (next_check_at) where next_check_at is not null;
create index if not exists demo_meeting_notes_lead_idx on public.demo_meeting_notes (lead_id);
create index if not exists meetings_ba_demo_start_idx on public.meetings (starts_at) where source_type = 'ba_demo';
alter table public.demo_meeting_notes enable row level security;
revoke all on public.demo_meeting_notes from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- what a person's Google connection allows: READY, NEEDS_PERMISSION (connected before the notes permissions existed, or one was unticked), NOT_CONNECTED
create or replace function private.demo_notes_google(p_profile uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select case when g.status <> 'CONNECTED' then 'NOT_CONNECTED'
      when coalesce(g.scopes, '') like '%/auth/meetings.space.readonly%' and g.scopes like '%/auth/documents.readonly%'
       and g.scopes like '%/auth/meetings.space.settings%' then 'READY' else 'NEEDS_PERMISSION' end
    from public.google_calendar_connections g where g.profile_id = p_profile), 'NOT_CONNECTED')
$$;
revoke all on function private.demo_notes_google(uuid) from public, anon, authenticated;

-- the notes people read: the Business Associate's version of a field when they changed it, else what was taken from the original
create or replace function private.demo_notes_text(n public.demo_meeting_notes, p_key text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(case when n.edited ? p_key then n.edited ->> p_key else n.extracted ->> p_key end), '')
$$;
revoke all on function private.demo_notes_text(public.demo_meeting_notes, text) from public, anon, authenticated;

-- the client's latest quotation: Quotations decides it, never the notes
create or replace function private.demo_notes_quotation(p_contact uuid, p_lead uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('quotationNo', q.quotation_no, 'status', q.status, 'sentAt', q.sent_at)
    from public.ba_quotations q where q.contact_id = p_contact or q.customer_id = p_lead
   order by q.created_at desc limit 1
$$;
revoke all on function private.demo_notes_quotation(uuid, uuid) from public, anon, authenticated;

-- one demo with its notes. Used for the rows of one page / one report, never in a where
create or replace function private.demo_notes_row(d public.ba_demos)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.demo_meeting_notes;
  c public.ba_contacts;
  l public.customers;
  v_link text;
  v_status text;
  v_note text;
begin
  select * into n from public.demo_meeting_notes x where x.demo_id = d.id;
  select * into c from public.ba_contacts x where x.id = d.contact_id;
  select * into l from public.customers x where x.id = c.lead_id;
  if n.id is not null and d.mode <> 'IN_PERSON' then
    v_status := n.sync_status;
    v_note := n.sync_error;
  elsif d.starts_at > now() then
    v_status := 'SCHEDULED';
  elsif d.mode = 'IN_PERSON' then
    v_status := 'NOTES_UNAVAILABLE';
    v_note := 'In-person demo: Google Meet took no notes. Add them yourself.';
  else
    select m.meet_link into v_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id;
    if v_link ~* '^https://meet\.google\.com/' and d.starts_at > now() - interval '7 days' then
      v_status := 'SCHEDULED';
      v_note := 'Not checked with Google yet.';
    else
      v_status := 'NOTES_UNAVAILABLE';
      v_note := case when v_link ~* '^https://meet\.google\.com/' then 'This demo is older than the automatic notes. You can still add notes yourself.'
                     else 'This demo had no Google Meet link. Add the notes yourself.' end;
    end if;
  end if;
  return jsonb_build_object(
    'demoId', d.id, 'contactId', c.id, 'leadId', c.lead_id, 'clientName', l.name, 'businessName', l.company,
    'service', (select s.name from public.crm_services s where s.code = d.service_code),
    'scheduledStart', d.starts_at, 'scheduledEnd', d.ends_at, 'mode', d.mode, 'demoStatus', d.status,
    'actualStart', n.actual_start, 'actualEnd', n.actual_end, 'durationSeconds', n.duration_seconds,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'summary', private.demo_notes_text(n, 'summary'), 'requirements', private.demo_notes_text(n, 'requirements'),
    'discussion', private.demo_notes_text(n, 'discussion'), 'actionItems', private.demo_notes_text(n, 'actionItems'),
    'followUp', private.demo_notes_text(n, 'followUp'),
    'nextFollowUp', c.next_follow_up, 'quotation', private.demo_notes_quotation(c.id, c.lead_id),
    'source', case when n.original_text is not null then 'GEMINI' when n.edited is not null then 'MANUAL' end,
    'edited', n.edited is not null, 'documentUrl', n.document_url,
    'syncStatus', v_status, 'syncNote', v_note, 'lastSyncAt', n.last_sync_at, 'nextCheckAt', n.next_check_at, 'autoNotes', n.auto_notes);
end $$;
revoke all on function private.demo_notes_row(public.ba_demos) from public, anon, authenticated;

-- may the caller change this demo's notes: its presenter, or the Business Associate the client belongs to
create or replace function private.demo_notes_own(d public.ba_demos)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_id() is not null and (d.assigned_to = private.my_id()
      or exists (select 1 from public.ba_contacts c where c.id = d.contact_id and c.assigned_to = private.my_id()))
$$;
revoke all on function private.demo_notes_own(public.ba_demos) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The Worker (service role only)
-- ---------------------------------------------------------------------------
-- The work that is due: meetings to switch automatic notes on for (CONFIGURE) and meetings to look up (SYNC). Also creates / refreshes the rows
-- of recent and coming online demos. p_demo: only that demo ("Sync again").
create or replace function public.demo_notes_claim(p_limit integer default 6, p_demo uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 6), 25));
  v jsonb;
begin
  insert into public.demo_meeting_notes as n (demo_id, lead_id, ba_id, google_owner_id, google_event_id, meeting_code, next_check_at)
  select d.id, c.lead_id, d.assigned_to, coalesce(m.google_owner_id, m.host_id), m.google_event_id,
         lower(substring(m.meet_link from '(?i)^https://meet\.google\.com/([a-z]+-[a-z]+-[a-z]+)')), greatest(d.starts_at, now())
    from public.meetings m
    join public.ba_demos d on d.id = m.source_id
    join public.ba_contacts c on c.id = d.contact_id
   where m.source_type = 'ba_demo' and d.mode = 'ONLINE' and d.status <> 'CANCELLED'
     and m.meet_link ~* '^https://meet\.google\.com/[a-z]+-[a-z]+-[a-z]+'
     and case when p_demo is null then m.starts_at > now() - interval '7 days' and m.starts_at < now() + interval '14 days'
              else d.id = p_demo and m.starts_at > now() - interval '29 days' end
  on conflict (demo_id) do update set
      ba_id = excluded.ba_id, google_owner_id = excluded.google_owner_id, google_event_id = excluded.google_event_id, meeting_code = excluded.meeting_code,
      -- another link (another Business Associate, or a new event): automatic notes are switched on again there
      auto_notes = case when n.meeting_code is distinct from excluded.meeting_code then null else n.auto_notes end,
      auto_notes_attempts = case when n.meeting_code is distinct from excluded.meeting_code then 0 else n.auto_notes_attempts end,
      auto_notes_after = case when n.meeting_code is distinct from excluded.meeting_code then now() else n.auto_notes_after end,
      sync_status = 'SCHEDULED', sync_error = null, sync_attempts = 0, next_check_at = excluded.next_check_at, updated_at = now()
   where n.original_text is null
     and (n.meeting_code is distinct from excluded.meeting_code or n.google_owner_id is distinct from excluded.google_owner_id
          -- moved to a later time after it was already looked up
          or (excluded.next_check_at > now() and n.actual_start is null and n.next_check_at is distinct from excluded.next_check_at));

  -- the organiser has not allowed the CRM to read notes: said on the row, and claimed as soon as they do (next_check_at stays due)
  update public.demo_meeting_notes n set sync_status = 'PERMISSION_REQUIRED', updated_at = now(),
         sync_error = 'Allow the CRM to read your Google Meet notes, then they are fetched automatically.'
   where n.next_check_at <= now() and n.original_text is null and n.sync_status <> 'PERMISSION_REQUIRED'
     and private.demo_notes_google(n.google_owner_id) <> 'READY';

  with due as (
    select n.id, 'SYNC' as kind, n.next_check_at as at
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
     where n.next_check_at <= now() and n.meeting_code is not null and d.status <> 'CANCELLED' and (p_demo is null or n.demo_id = p_demo)
       and d.starts_at > now() - interval '29 days' and private.demo_notes_google(n.google_owner_id) = 'READY'
    union all
    select n.id, 'CONFIGURE', d.starts_at - interval '14 days'
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
     where p_demo is null and n.auto_notes is distinct from 'ON' and n.auto_notes_attempts < 5 and n.auto_notes_after <= now()
       and n.meeting_code is not null and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now()
       and private.demo_notes_google(n.google_owner_id) = 'READY'
  ), picked as (
    select n.id, x.kind from public.demo_meeting_notes n join (select * from due order by at limit v_limit) x on x.id = n.id
       for update of n skip locked
  ), u as (
    -- a lease: a run that stops half-way is tried again after ten minutes
    update public.demo_meeting_notes n
       set next_check_at = case when p.kind = 'SYNC' then now() + interval '10 minutes' else n.next_check_at end,
           auto_notes_after = case when p.kind = 'CONFIGURE' then now() + interval '10 minutes' else n.auto_notes_after end
      from picked p where n.id = p.id
    returning n.id, p.kind, n.demo_id, n.google_owner_id, n.meeting_code
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'demoId', u.demo_id, 'ownerId', u.google_owner_id, 'meetingCode', u.meeting_code,
           'startsAt', d.starts_at, 'endsAt', d.ends_at)), '[]'::jsonb)
    into v from u join public.ba_demos d on d.id = u.demo_id;
  return v;
end $$;
revoke all on function public.demo_notes_claim(integer, uuid) from public, anon, authenticated;
grant execute on function public.demo_notes_claim(integer, uuid) to service_role;

-- automatic note-taking was switched on for the meeting (or refused)
create or replace function public.demo_notes_configured(p_id uuid, p_code text, p_ok boolean, p_error text default null, p_final boolean default false)
returns void language sql security definer set search_path = '' as $$
  update public.demo_meeting_notes
     set auto_notes = case when p_ok then 'ON' else 'FAILED' end, auto_notes_error = case when p_ok then null else left(p_error, 500) end,
         auto_notes_attempts = case when p_ok then 0 when p_final then 5 else auto_notes_attempts + 1 end,
         auto_notes_after = now() + make_interval(mins => 5 * (2 ^ least(auto_notes_attempts, 6))::integer), updated_at = now()
   where id = p_id and meeting_code = p_code
$$;
revoke all on function public.demo_notes_configured(uuid, text, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.demo_notes_configured(uuid, text, boolean, text, boolean) to service_role;

-- What the Worker found. p.outcome: NOT_STARTED, IN_PROGRESS, AWAITING, SYNCED, UNAVAILABLE, PERMISSION, ERROR (p.retry). A result for a meeting
-- code the demo no longer has is dropped. Retries are bounded: five minutes apart for the first hour, then half an hour, until a day after the meeting.
create or replace function public.demo_notes_result(p_id uuid, p_code text, p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  n public.demo_meeting_notes;
  d public.ba_demos;
  v_out text := p ->> 'outcome';
  v_status text;
  v_error text := left(p ->> 'error', 500);
  v_next timestamptz;
  v_since timestamptz;
  v_first boolean;
begin
  select * into n from public.demo_meeting_notes where id = p_id for update;
  if n.id is null or n.meeting_code is distinct from p_code then return 'DROPPED'; end if;
  select * into d from public.ba_demos where id = n.demo_id;
  if v_out not in ('NOT_STARTED', 'IN_PROGRESS', 'AWAITING', 'SYNCED', 'UNAVAILABLE', 'PERMISSION', 'ERROR') or v_out is null then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;

  if v_out = 'SYNCED' then
    v_first := n.original_text is null;
    update public.demo_meeting_notes set
      conference_record_id = p ->> 'conferenceRecordId', smart_note_id = p ->> 'smartNoteId', document_id = p ->> 'documentId',
      document_url = p ->> 'documentUrl', documents = coalesce(p -> 'documents', '[]'::jsonb),
      original_text = left(p ->> 'text', 200000), extracted = p -> 'extracted',
      actual_start = (p ->> 'actualStart')::timestamptz, actual_end = (p ->> 'actualEnd')::timestamptz, duration_seconds = (p ->> 'durationSeconds')::integer,
      sync_status = 'SYNCED', sync_error = null, sync_attempts = 0, next_check_at = null, last_sync_at = now(), updated_at = now()
     where id = p_id returning * into n;
    -- the client's history, once: a later "Sync again" adds no second entry
    if v_first then
      insert into public.ba_contact_events (contact_id, kind, note, actor_id)
      values (d.contact_id, 'NOTE', left('Demo meeting notes (Google Meet, ' || to_char(n.actual_start at time zone 'Asia/Kolkata', 'DD Mon YYYY') || '): '
        || coalesce(private.demo_notes_text(n, 'summary'), 'open Appointo, Meeting notes, to read them.'), 1900), null);
    end if;
    return 'SYNCED';
  end if;

  -- notes already stored are never lost to a later failed or empty look-up
  if n.original_text is not null then
    update public.demo_meeting_notes set sync_status = 'SYNCED', next_check_at = null, updated_at = now(),
           sync_error = left('The notes shown are the ones fetched earlier. ' || coalesce(v_error, 'Google had no newer version.'), 500) where id = p_id;
    return 'SYNCED';
  end if;

  v_since := coalesce((p ->> 'actualEnd')::timestamptz, d.ends_at);
  v_next := now() + case when now() < v_since + interval '1 hour' then interval '5 minutes' else interval '30 minutes' end;
  if v_out = 'IN_PROGRESS' then
    v_status := 'IN_PROGRESS';
    v_next := now() + interval '5 minutes';
  elsif v_out = 'NOT_STARTED' then
    v_status := 'SCHEDULED';
    if now() > v_since + interval '1 day' then
      v_status := 'NOTES_UNAVAILABLE'; v_next := null;
      v_error := 'Google shows no meeting on this link: the demo was not held on its Google Meet link.';
    elsif now() > d.ends_at then
      v_error := 'The scheduled time has passed, but Google shows no meeting on this link yet.';
    end if;
  elsif v_out = 'AWAITING' then
    v_status := 'AWAITING_NOTES';
    if now() > v_since + interval '1 day' then
      v_status := 'NOTES_UNAVAILABLE'; v_next := null;
      v_error := 'The meeting took place, but Gemini made no notes for it.';
    end if;
  elsif v_out = 'UNAVAILABLE' then
    v_status := 'NOTES_UNAVAILABLE'; v_next := null;
  elsif v_out = 'PERMISSION' then
    v_status := 'PERMISSION_REQUIRED';
    v_next := case when n.sync_attempts < 8 then now() + interval '1 hour' end;
  else
    v_status := 'SYNC_FAILED';
    v_next := case when coalesce((p ->> 'retry')::boolean, false) and n.sync_attempts < 8
                   then now() + make_interval(mins => least(240, 5 * (2 ^ n.sync_attempts)::integer)) end;
  end if;
  update public.demo_meeting_notes set sync_status = v_status, sync_error = v_error, next_check_at = v_next, last_sync_at = now(), updated_at = now(),
         sync_attempts = case when v_out in ('PERMISSION', 'ERROR') then sync_attempts + 1 else 0 end,
         conference_record_id = coalesce(p ->> 'conferenceRecordId', conference_record_id),
         actual_start = coalesce((p ->> 'actualStart')::timestamptz, actual_start),
         actual_end = case when v_out = 'IN_PROGRESS' then null else coalesce((p ->> 'actualEnd')::timestamptz, actual_end) end,
         duration_seconds = case when v_out = 'IN_PROGRESS' then null else coalesce((p ->> 'durationSeconds')::integer, duration_seconds) end
   where id = p_id;
  return v_status;
end $$;
revoke all on function public.demo_notes_result(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.demo_notes_result(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- The Business Associate: Appointo > Meeting notes
-- ---------------------------------------------------------------------------
create or replace function public.demo_notes_list(p_status text default null, p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 50));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform private.require_business_associate();
  if v_q is not null then v_q := '%' || replace(replace(replace(left(v_q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  return (
    with mine as (
      select d.id, d.starts_at from public.ba_demos d
        join public.ba_contacts c on c.id = d.contact_id
        join public.customers l on l.id = c.lead_id
        left join public.demo_meeting_notes n on n.demo_id = d.id
       where (d.assigned_to = me or c.assigned_to = me) and d.status <> 'CANCELLED'
         and (v_q is null or l.name ilike v_q or l.company ilike v_q)
         -- a demo without a row: coming, or never on Google Meet
         and (p_status is null or coalesce(n.sync_status, case when d.starts_at > now() then 'SCHEDULED' else 'NOTES_UNAVAILABLE' end) = p_status)),
    page as (select m.id, row_number() over (order by m.starts_at > now(), m.starts_at desc, m.id) as rn from mine m)
    select jsonb_build_object('total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size, 'google', private.demo_notes_google(me),
      'items', coalesce((select jsonb_agg(private.demo_notes_row(d) order by p.rn) from page p join public.ba_demos d on d.id = p.id
                          where p.rn > (v_page - 1) * v_size and p.rn <= v_page * v_size), '[]'::jsonb)));
end $$;
revoke all on function public.demo_notes_list(text, text, integer, integer) from public, anon;
grant execute on function public.demo_notes_list(text, text, integer, integer) to authenticated;

create or replace function public.demo_notes_get(p_demo uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d public.ba_demos;
  n public.demo_meeting_notes;
begin
  select * into d from public.ba_demos where id = p_demo;
  if private.my_id() is null or d.id is null or not (private.demo_notes_own(d)
     or exists (select 1 from public.ba_contacts c where c.id = d.contact_id and private.ba_can_read(c.assigned_to, c.department_id, c.team_id))) then
    raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002';
  end if;
  select * into n from public.demo_meeting_notes where demo_id = d.id;
  return private.demo_notes_row(d) || jsonb_build_object('canEdit', private.demo_notes_own(d), 'originalText', n.original_text, 'original', n.extracted,
    'documents', coalesce(n.documents, '[]'::jsonb), 'editedAt', n.edited_at, 'editedBy', (select p.full_name from public.profiles p where p.id = n.edited_by));
end $$;
revoke all on function public.demo_notes_get(uuid) from public, anon;
grant execute on function public.demo_notes_get(uuid) to authenticated;

-- the Business Associate's own version (or manual notes when Gemini made none); null = back to the original. The original is never touched.
create or replace function public.demo_notes_save(p_demo uuid, p_content jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  n public.demo_meeting_notes;
  v jsonb;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null or not private.demo_notes_own(d) then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002'; end if;
  if d.status = 'CANCELLED' then raise exception 'CONFLICT: This demo was cancelled.' using errcode = 'P0001'; end if;
  if d.starts_at > now() then raise exception 'VALIDATION_ERROR: Notes can be added once the demo has started.' using errcode = 'P0001'; end if;
  insert into public.demo_meeting_notes (demo_id, lead_id, ba_id, sync_status)
  select d.id, c.lead_id, d.assigned_to, 'NOTES_UNAVAILABLE' from public.ba_contacts c where c.id = d.contact_id
  on conflict (demo_id) do nothing;
  select * into n from public.demo_meeting_notes where demo_id = d.id for update;
  if p_content is not null then
    select jsonb_object_agg(k, btrim(p_content ->> k)) into v
      from unnest(array['summary', 'requirements', 'discussion', 'actionItems', 'followUp']) k where p_content ->> k is not null;
    if exists (select 1 from jsonb_each_text(coalesce(v, '{}'::jsonb)) x where length(x.value) > 8000) then
      raise exception 'VALIDATION_ERROR: Write at most 8,000 characters in each part.' using errcode = 'P0001';
    end if;
    if n.original_text is null and coalesce(v ->> 'summary', '') = '' then
      raise exception 'VALIDATION_ERROR: Write the meeting summary.' using errcode = 'P0001';
    end if;
  end if;
  update public.demo_meeting_notes set edited = v, edited_by = private.my_id(), edited_at = now(), updated_at = now() where id = n.id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (private.my_id(), case when p_content is null then 'DEMO_NOTES_RESTORED' else 'DEMO_NOTES_EDITED' end, 'ba_demo', d.id,
          jsonb_build_object('manual', n.original_text is null));
  return public.demo_notes_get(d.id);
end $$;
revoke all on function public.demo_notes_save(uuid, jsonb) from public, anon;
grant execute on function public.demo_notes_save(uuid, jsonb) to authenticated;

-- "Sync again": makes the demo due now; the API then runs the sync for it. At most once in 30 seconds.
create or replace function public.demo_notes_request_sync(p_demo uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  n public.demo_meeting_notes;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null or not private.demo_notes_own(d) then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002'; end if;
  if d.status = 'CANCELLED' then raise exception 'CONFLICT: This demo was cancelled.' using errcode = 'P0001'; end if;
  if d.mode = 'IN_PERSON' then raise exception 'VALIDATION_ERROR: An in-person demo has no Google Meet notes. Add them yourself.' using errcode = 'P0001'; end if;
  if d.starts_at > now() then raise exception 'VALIDATION_ERROR: The demo has not started yet.' using errcode = 'P0001'; end if;
  if d.starts_at < now() - interval '29 days' then
    raise exception 'VALIDATION_ERROR: Google keeps a meeting''s record for 30 days. Add the notes yourself.' using errcode = 'P0001';
  end if;
  select * into n from public.demo_meeting_notes where demo_id = d.id for update;
  if n.requested_at > now() - interval '30 seconds' then
    raise exception 'CONFLICT: A sync was just started. Try again in half a minute.' using errcode = 'P0001';
  end if;
  update public.demo_meeting_notes set next_check_at = now(), sync_attempts = 0, requested_at = now() where id = n.id;
  return true;
end $$;
revoke all on function public.demo_notes_request_sync(uuid) from public, anon;
grant execute on function public.demo_notes_request_sync(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The daily report
-- ---------------------------------------------------------------------------
-- The caller's own day, from the records: the form writes it out within the report's word limits (shared/baDailyReport.ts) for them to review.
-- null for anybody who is not a Business Associate.
create or replace function public.demo_notes_daily_draft(p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_day date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
  v_start timestamptz := v_day::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (v_day + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if me is null or not coalesce(private.is_business_associate(), false) then return null; end if;
  return (
    with q as (
      -- the newest revision of each quotation number that is mine
      select distinct on (x.quotation_no) x.quotation_no, x.contact_id, x.customer_id, x.sent_at, x.created_at, x.status,
             min(x.created_at) over (partition by x.quotation_no) as first_at
        from public.ba_quotations x where coalesce(x.owner_id, x.created_by) = me order by x.quotation_no, x.revision desc),
    qn as (select q.*, coalesce(l.company, l.name) as client from q
             left join public.ba_contacts c on c.id = q.contact_id left join public.customers l on l.id = coalesce(q.customer_id, c.lead_id))
    select jsonb_build_object('date', v_day,
      'demos', coalesce((select jsonb_agg(private.demo_notes_row(d) order by d.starts_at) from public.ba_demos d
                          where d.assigned_to = me and d.status = 'COMPLETED' and d.starts_at >= v_start and d.starts_at < v_end), '[]'::jsonb),
      -- Google shows the meeting took place, but its outcome is not recorded: the Business Associate decides it, nothing is assumed
      'outcomeToRecord', coalesce((select jsonb_agg(coalesce(l.company, l.name) order by d.starts_at) from public.ba_demos d
                          join public.demo_meeting_notes n on n.demo_id = d.id join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                          where d.assigned_to = me and d.status in ('SCHEDULED', 'RESCHEDULED') and n.actual_end is not null
                            and d.starts_at >= v_start and d.starts_at < v_end), '[]'::jsonb),
      'quotationsPrepared', coalesce((select jsonb_agg(client order by first_at) from qn where first_at >= v_start and first_at < v_end), '[]'::jsonb),
      'quotationsSent', coalesce((select jsonb_agg(client order by sent_at) from qn where sent_at >= v_start and sent_at < v_end), '[]'::jsonb),
      'followUpsDone', coalesce((select jsonb_agg(distinct coalesce(l.company, l.name)) from public.ba_contact_events e
                          join public.ba_contacts c on c.id = e.contact_id join public.customers l on l.id = c.lead_id
                          where e.actor_id = me and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end), '[]'::jsonb),
      'quotationsToPrepare', coalesce((select jsonb_agg(distinct coalesce(l.company, l.name)) from public.ba_demos d
                          join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                          where d.assigned_to = me and d.status = 'COMPLETED' and d.starts_at >= v_end - interval '30 days' and d.starts_at < v_end
                            and not exists (select 1 from public.ba_quotations x where x.contact_id = c.id or x.customer_id = c.lead_id)), '[]'::jsonb),
      'quotationsToSend', coalesce((select jsonb_agg(client order by created_at) from qn
                          where sent_at is null and status in ('DRAFT', 'FINAL') and created_at >= v_end - interval '30 days'), '[]'::jsonb),
      'followUps', coalesce((select jsonb_agg(jsonb_build_object('client', coalesce(l.company, l.name), 'date', c.next_follow_up) order by c.next_follow_up)
                          from public.ba_contacts c join public.customers l on l.id = c.lead_id
                          where c.assigned_to = me and c.next_follow_up > v_day and c.next_follow_up <= v_day + 7), '[]'::jsonb),
      -- a conversation the client opened that is neither agreed nor declined (20270607000200)
      'negotiations', coalesce((select jsonb_agg(coalesce(l.company, l.name) order by g.requested_at desc) from public.quotation_negotiations g
                          join public.quotation_proposals p on p.id = g.proposal_id
                          left join public.ba_contacts c on c.id = p.contact_id left join public.customers l on l.id = coalesce(p.customer_id, c.lead_id)
                          where p.owner_id = me and g.closed_at is null and g.status in ('NEW_REQUEST', 'UNDER_REVIEW', 'COUNTER_SENT')), '[]'::jsonb)));
end $$;
revoke all on function public.demo_notes_daily_draft(date) from public, anon;
grant execute on function public.demo_notes_daily_draft(date) to authenticated;

-- the demo summaries beside a submitted daily report: for exactly the people who may read that report
create or replace function public.demo_notes_for_report(p_report uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.work_reports;
begin
  select * into r from public.work_reports where id = p_report;
  if r.id is null or (r.status = 'DRAFT' and r.author_id is distinct from auth.uid()) or not private.can_view_report(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(private.demo_notes_row(d) - 'documentUrl' order by d.starts_at) from public.ba_demos d
    left join public.demo_meeting_notes n on n.demo_id = d.id
   where d.assigned_to = r.author_id and d.status <> 'CANCELLED' and (d.status = 'COMPLETED' or n.actual_end is not null or n.edited is not null)
     and d.starts_at >= r.period_start::timestamp at time zone 'Asia/Kolkata' and d.starts_at < (r.period_end + 1)::timestamp at time zone 'Asia/Kolkata'), '[]'::jsonb);
end $$;
revoke all on function public.demo_notes_for_report(uuid) from public, anon;
grant execute on function public.demo_notes_for_report(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- HR > Employee Performance: the demo meetings of the Business Associates the caller may see (private.perf_roster), at most 300
-- ---------------------------------------------------------------------------
create or replace function public.perf_demo_meetings(p_from date default null, p_to date default null, p_department uuid default null, p_designation text default null, p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w record;
  v_people uuid[];
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);
  select coalesce(array_agg(r.profile_id), '{}') into v_people from private.perf_roster(p_department, p_designation, p_profile) r where r.designation = 'BUSINESS_ASSOCIATE';
  return (
    with x as (select d.id, d.starts_at, count(*) over () as n from public.ba_demos d left join public.demo_meeting_notes m on m.demo_id = d.id
                where d.assigned_to = any (v_people) and d.starts_at >= w.o_start and d.starts_at < w.o_end and d.status <> 'CANCELLED'
                  and (d.status = 'COMPLETED' or m.actual_end is not null or m.edited is not null)
                order by d.starts_at desc, d.id limit 300)
    select jsonb_build_object('total', coalesce(max(x.n), 0),
      'items', coalesce(jsonb_agg(private.demo_notes_row(d) - 'documentUrl' - 'discussion' order by d.starts_at desc, d.id), '[]'::jsonb))
      from x join public.ba_demos d on d.id = x.id);
end $$;
revoke all on function public.perf_demo_meetings(date, date, uuid, text, uuid) from public, anon;
grant execute on function public.perf_demo_meetings(date, date, uuid, text, uuid) to authenticated;

-- as 20270507000100, and each employee's team (for the team-wise PDF)
create or replace function public.perf_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  return (
    with r as (select x.*, p.team_id from private.perf_roster(null, null, null) x join public.profiles p on p.id = x.profile_id)
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name) order by department_name)
                                 from (select distinct department_id, department_name from r) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'departmentId', department_id, 'designation', designation,
                                                                 'teamId', team_id, 'teamName', team_name) order by full_name) from r), '[]'::jsonb))
  );
end $$;
revoke all on function public.perf_options() from public, anon;
grant execute on function public.perf_options() to authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270610000100_perf_options_teams.sql
-- ============================================================
-- HR > Employee Performance: the employee list (perf_options_all, 20270526000100) also names each person's team, so the team-wise PDF of the demo
-- meeting notes release (20270608000100, which added it to the older perf_options) is offered. Two added keys; who is listed does not change.
-- Run after 20270526000100_employee_performance_any_role.sql. Safe to run twice. The code works before it is run (no team-wise button).
do $$ begin
  if to_regprocedure('private.perf_people(uuid, uuid)') is null then
    raise exception 'Run 20270526000100_employee_performance_any_role.sql first, then this file again.';
  end if;
end $$;

create or replace function public.perf_options_all()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  return (
    with r as (select x.*, p.team_id from private.perf_people(null, null) x join public.profiles p on p.id = x.profile_id)
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name) order by department_name)
                                 from (select distinct department_id, department_name from r where department_id is not null) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'departmentId', department_id,
                                                                 'departmentName', department_name, 'designation', designation, 'teamId', team_id, 'teamName', team_name) order by full_name) from r), '[]'::jsonb))
  );
end $$;
revoke all on function public.perf_options_all() from public, anon;
grant execute on function public.perf_options_all() to authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- supabase/migrations/20270610000200_proposal_offer_existing_links.sql
-- ============================================================
-- Proposal links that clients already have get no automatic discount. 20270604000400 starts a 5-10 % offer on a client's first visit; on the live
-- database that would also discount every quotation shared before that feature existed. Those are marked as decided: no automatic offer. The
-- Business Associate can still give one of them an offer (proposal_set_offer). No price, status, version or offer already set is changed.
-- Run right after 20270604000400, before clients open their links. The date only keeps a much later second run from touching newer proposals.
update public.quotation_proposals set offer_decided = true
 where not offer_decided and offer_pct is null and version > 0 and first_published_at < timestamptz '2026-12-27 00:00:00+05:30';

