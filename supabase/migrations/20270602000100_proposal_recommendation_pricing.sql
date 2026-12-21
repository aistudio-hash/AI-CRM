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
