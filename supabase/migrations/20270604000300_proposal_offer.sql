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
