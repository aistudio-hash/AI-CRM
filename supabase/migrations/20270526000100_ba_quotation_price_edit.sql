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
