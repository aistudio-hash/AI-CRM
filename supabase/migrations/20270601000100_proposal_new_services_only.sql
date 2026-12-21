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
