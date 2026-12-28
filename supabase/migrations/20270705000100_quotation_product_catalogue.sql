-- The client's quotation page shows Amuwa's products and lets the client add any priced one (docs/QUOTATION_CART_AND_PROPOSALS.md, "Interactive
-- quotation"). On top of 20270628000300.
-- 1. private.proposal_catalogue: the active, purchasable packages of the price catalogue (public.catalog_packages, never a message recharge) and the
--    active services sold on their own (public.crm_services with public.service_prices). Prices are read, never set. A price of nothing or zero is
--    REQUEST_PRICE. A service already in the quotation, or in the agreed price, is marked included and cannot be added again.
--    The key a client answers with is made from the package AND its price: when a price changes after the page was opened the old key fits nothing,
--    so nobody accepts a figure they did not see ("Reload the page and choose again").
-- 2. proposal_public_view and proposal_get's preview return it without package IDs, codes or the sheet's reference notes.
-- 3. proposal_public_answer accepts those keys next to the recommendations' keys: at most 12 services, one plan each. The rest is unchanged.
-- No table and no price is changed. Safe to run twice; paste it whole into the SQL editor. The code works before it is run (the Product tab then
-- shows the recommended products only). Published links show the catalogue at once, without publishing again.

create or replace function private.proposal_catalogue(p public.quotation_proposals, p_quotation uuid, p_snapshot jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  with quoted as (
    select x.code, x.package_id, regexp_replace(lower(x.name), '[^a-z0-9]+', '', 'g') as whole,
           regexp_replace(lower(regexp_replace(x.name, '\s*(\(|–|-).*$', '')), '[^a-z0-9]+', '', 'g') as stem
      from (select coalesce(c.service_name, i ->> 'name', '') as name, coalesce(c.service_code, i ->> 'serviceCode') as code, i ->> 'packageId' as package_id
              from public.ba_quotations q cross join lateral jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
              left join public.catalog_packages c on c.package_id = i ->> 'packageId'
             where q.id = p_quotation
            union all
            select coalesce(a ->> 'service', ''), a ->> 'serviceCode', a ->> 'packageId'
              from jsonb_array_elements(coalesce(p_snapshot -> 'negotiated' -> 'addons', '[]'::jsonb)) a) x
  ), pk as (
    -- a service billed once or per template carries several IDs on the price sheet: its first one is the one sold
    select distinct on (case when c.service_name ~* '(one[- ]time|per template)' then c.service_name else c.package_id end)
           c.package_id, c.service_code, c.service_name, c.category, c.plan, coalesce(c.plan_label, c.unit_label) as plan_label, nullif(c.price, 0) as price, c.gst_rate,
           c.max_discount_pct, c.sort_order, regexp_replace(lower(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')), '[^a-z0-9]+', '', 'g') as stem,
           c.service_name ~* '(one[- ]time|per template)' as once
      from public.catalog_packages c
     where c.is_active and c.purchasable and c.category <> 'RECHARGE'
     order by case when c.service_name ~* '(one[- ]time|per template)' then c.service_name else c.package_id end, (nullif(c.price, 0) is not null) desc, c.sort_order
  ), sv as (
    -- a service with no package of its own; the Design Studio's order codes and the calling channel are internal
    select s.code, s.name, s.sort_order, nullif(sp.unit_price, 0) as price, coalesce(sp.gst_rate, 18) as gst_rate, sp.max_discount_pct, sp.unit_label,
           regexp_replace(lower(s.name), '[^a-z0-9]+', '', 'g') as stem
      from public.crm_services s left join public.service_prices sp on sp.service_code = s.code and sp.is_active
     where s.is_active and s.code !~ '^DS_' and s.code <> 'CROCODILE_CHANNEL_WEBHOOK'
       and not exists (select 1 from public.research_service_map m where m.research_code = s.code)
       and not exists (select 1 from pk where pk.service_code = s.code or pk.stem like regexp_replace(lower(s.name), '[^a-z0-9]+', '', 'g') || '%')
  ), items as (
    select package_id, service_code, service_name as service, category, case when once then 'ONE_TIME' else plan end as billing, case when once then null else plan_label end as plan,
           price, gst_rate, max_discount_pct, sort_order as n, stem from pk
    union all
    select null, code, name, 'SERVICE', null, unit_label, price, gst_rate, max_discount_pct, 100000 + sort_order, stem from sv
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', 1000 + (hashtext(coalesce(i.package_id, i.service_code) || '|' || coalesce(i.price, 0)::text || '|' || i.gst_rate::text) & 1073741823),
      'packageId', i.package_id, 'serviceCode', i.service_code, 'service', i.service, 'category', i.category, 'billing', i.billing, 'plan', i.plan,
      'price', i.price, 'gstRate', i.gst_rate, 'status', case when i.price is null then 'REQUEST_PRICE' else 'PRICED' end, 'maxPct', case when i.price is not null then i.max_discount_pct end,
      'included', exists (select 1 from quoted where quoted.package_id = i.package_id or quoted.code = i.service_code or quoted.stem = i.stem
                            or (length(i.stem) >= 4 and strpos(quoted.whole, i.stem) > 0)),
      -- the recommendation that offers the same thing: the page then uses the recommendation (its price may be the Business Associate's)
      'offerKey', (select (o ->> 'key')::int from jsonb_array_elements(o.list) o
                    where case when nullif(o ->> 'packageId', '') is not null then o ->> 'packageId' = i.package_id else i.package_id is null and o ->> 'serviceCode' = i.service_code end limit 1)
    ) order by i.n, i.service, i.package_id), '[]'::jsonb)
    from items i
    cross join (select case when p_snapshot is null then coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = p_quotation), '[]'::jsonb)
                            else coalesce((select private.proposal_client_offers(p, v) from public.quotation_proposal_versions v where v.proposal_id = p.id and v.version = p.version), '[]'::jsonb) end as list) o
$$;
revoke all on function private.proposal_catalogue(public.quotation_proposals, uuid, jsonb) from public, anon, authenticated;

-- What the client may see of it: no package ID, code or discount limit, only whether the live offer applies.
create or replace function private.proposal_catalogue_public(p_items jsonb, p_offer jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg((i - 'packageId' - 'serviceCode' - 'maxPct')
           || jsonb_build_object('offerEligible', p_offer is not null and coalesce((i ->> 'maxPct')::numeric >= (p_offer ->> 'pct')::numeric, false)) order by n), '[]'::jsonb)
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality t(i, n)
$$;
revoke all on function private.proposal_catalogue_public(jsonb, jsonb) from public, anon, authenticated;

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
                    || jsonb_build_object('catalogue', private.proposal_catalogue_public(private.proposal_catalogue(p, q.id, null), private.proposal_offer_live(p)))
                  from public.ba_quotations q where q.id = p.quotation_id));
end $$;
revoke all on function public.proposal_get(uuid) from public, anon;
grant execute on function public.proposal_get(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.proposal_public_view(p_token text, p_count boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_offer jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  -- an accepted proposal stays open after its deadline: the client comes back to pay or for the invoice (20270628000300)
  if p.expires_at < now() and not (p.response = 'ACCEPTED' and p.response_version = p.version) then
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
    -- every product Amuwa sells, by the same keys the answer accepts (20270705000100)
    || jsonb_build_object('catalogue', private.proposal_catalogue_public(private.proposal_catalogue(p, v.quotation_id, v.snapshot), v_offer))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $function$
;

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
  if cardinality(v_ids) > 12 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 12).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the offers and prices the client saw in this version; a package or service withdrawn since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'serviceCode', o ->> 'serviceCode', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(private.proposal_client_offers(p, v)
           || case when exists (select 1 from unnest(v_ids) x where x >= 1000) then private.proposal_catalogue(p, v.quotation_id, v.snapshot) else '[]'::jsonb end) o
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null
     and coalesce(o ->> 'status', 'PRICED') = 'PRICED'
     and case when nullif(o ->> 'packageId', '') is not null
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.is_active and c.purchasable)
              else exists (select 1 from public.crm_services s where s.code = o ->> 'serviceCode' and s.is_active) end;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  if (select count(distinct lower(l ->> 'service')) from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: Choose one plan for each service.' using errcode = 'P0001';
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

notify pgrst, 'reload schema';
