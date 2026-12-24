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
