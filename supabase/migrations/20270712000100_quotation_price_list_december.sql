-- =============================================================================
-- The December 2026 price list (docs/QUOTATION_CART_AND_PROPOSALS.md, "The December 2026 price list"). On top of 20270705000100.
--
-- Sources: "Amuwa Price Plans" (customer list), "Amuwa Product Guide Book & Price Plans" (20 pages) and "Amuwa Pricing Plans - Sales and Support".
-- Decided by the owner's team on 30 Dec 2026: AIQR Enterprise is Rs 25,000 a year; 18 % GST is added on top; a "from" price or a range is a
-- price the salesperson sets (the client asks for it); the message recharge rates stay as they are. No price is invented: what the list leaves
-- open stays without a price. Associate (wholesale) prices are NOT stored: a client or a salesperson never sees them here.
--
-- 1. public.catalog_packages, the one price source of the quotation builder, the client's page, its cart, the payment and the invoice:
--    two categories (PRODUCT, MARKETING) and six columns: price_from / price_to, features, includes_services, price_list, retired_at.
-- 2. 14 packages added, the others priced from the list. 35 duplicate plans (one service listed under three durations the list does not have)
--    are retired: not deleted, not offered for new quotations. Quotations, published versions, payments and invoices keep their own prices.
--    A price changed by hand after this ran is not overwritten by running it again.
-- 3. private.ba_quote_calc: a "from" package is sold at the price typed, never below the start, by every role that quotes; a retired plan says so.
-- 4. private.proposal_candidates / proposal_catalogue: the new products per industry; nothing a quoted package already includes; the client's
--    Product tab shows the price list only (a service that is not on it is still recommended from the research, at the Business Associate's price).
-- 5. public.proposal_public_answer: an extra of a published version keeps its price although its plan was retired since.
-- Safe to run twice; paste it whole into the SQL editor. The code works before it is run, and this works with the old code.
-- =============================================================================

alter table public.catalog_packages add column if not exists price_from numeric(14, 2) check (price_from is null or price_from > 0);
alter table public.catalog_packages add column if not exists price_to numeric(14, 2) check (price_to is null or price_to > 0);
alter table public.catalog_packages add column if not exists features jsonb not null default '[]'::jsonb check (jsonb_typeof(features) = 'array');
alter table public.catalog_packages add column if not exists includes_services jsonb not null default '[]'::jsonb check (jsonb_typeof(includes_services) = 'array');
alter table public.catalog_packages add column if not exists price_list text;
alter table public.catalog_packages add column if not exists retired_at timestamptz;
alter table public.catalog_packages drop constraint if exists catalog_packages_category_check;
alter table public.catalog_packages add constraint catalog_packages_category_check check (category in ('PRODUCT', 'MARKETING', 'AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'));

insert into public.catalog_packages as k (package_id, category, service_name, service_code, plan, plan_label, unit_label, price, price_from, price_to, sort_order, features,
    includes_services, description, policy_note, gst_rate, purchasable, is_active, price_list, price_confirmed_at, imported_at, updated_at)
select v.package_id, v.category, v.service_name, (select s.code from public.crm_services s where s.code = v.service_code), v.plan, v.plan_label, v.unit_label,
       v.price::numeric, v.price_from::numeric, v.price_to::numeric, v.sort_order, v.features::jsonb, v.includes_services::jsonb, v.description, v.policy_note, 18, true, true,
       '2026-12', case when v.price::numeric is not null then now() end, now(), now()
from (values
    ('AIQR-BASIC', 'PRODUCT', 'AIQR', 'AI_QR', 'ANNUAL', 'Basic (yearly)', null, 5000, null, null, 1, '["Up to 15 days free trial", "Coupon codes and Spin the Wheel", "Up to 100 customers", "5,000 WhatsApp messages", "Links to Instagram, website and WhatsApp"]', '[]', 'One QR at the counter saves every customer to your own database and sends WhatsApp messages.', 'Not in Basic: WebTara, Appointo, loyalty points.'),
    ('AIQR-STARTUP', 'PRODUCT', 'AIQR', 'AI_QR', 'ANNUAL', 'Startup (yearly)', null, 10000, null, null, 2, '["Up to 15 days free trial", "Coupon codes and Spin the Wheel", "Unlimited scans", "Meta-verified WhatsApp", "5,000 WhatsApp messages", "Client dashboard", "15 links", "Customer support and training"]', '[]', 'For a growing business that wants a verified WhatsApp and a customer dashboard.', 'To confirm: whether Startup includes loyalty points. The verified badge is always subject to Metas approval.'),
    ('AIQR-ENTERPRISE', 'PRODUCT', 'AIQR', 'AI_QR', 'ANNUAL', 'Enterprise combo (yearly)', null, 25000, null, null, 3, '["AIQR and the WebTara website together", "Unlimited scans", "10,000 WhatsApp messages", "Meta-verified WhatsApp", "Client dashboard and 15 links", "Domain and hosting", "24x7 AI sales agent", "Appointment booking", "SEO, AEO and GEO friendly website", "Customer support and training", "Up to 15 days free trial"]', '["WebTara", "Appointo"]', 'AIQR and WebTara together: everything in Startup plus your AI website.', 'Rs 25,000 confirmed on 30 Dec 2026 (some copies of the price list say Rs 15,000). CrocoDial is extra. To confirm: loyalty points.'),
    ('WEBTARA-ADDON', 'PRODUCT', 'WebTara', 'AI_WEBSITE', 'QUANTITY', 'Add-on', null, 10000, null, null, 4, '["AI-built website from your business details", "24x7 AI sales agent on your site", "SEO, AEO and GEO friendly", "Helps you get found on Google and Maps"]', '[]', 'An AI-built website with a 24x7 AI sales agent.', 'To confirm: whether Rs 10,000 is yearly. Never promise a Google ranking.'),
    ('APPOINTO-ADDON', 'PRODUCT', 'Appointo', 'APPOINTO', 'QUANTITY', 'Add-on', null, 10000, null, null, 5, '["Appointment booking, online and at your counter", "Tracks incoming call enquiries", "Sends appointment schedules automatically", "Works with the CrocoDial dialer"]', '[]', 'Call and appointment management for service businesses.', 'To confirm: whether Rs 10,000 is yearly.'),
    ('CROCODIAL-SETUP', 'PRODUCT', 'CrocoDial', 'CROCODILE_CHANNEL_WEBHOOK', 'ONE_TIME', 'Setup (one-time)', null, 3000, null, null, 6, '["Call dialer for your business number", "Every business call recorded and tracked", "Pairs with Appointo and AIQR Enterprise"]', '[]', 'A call dialer for your business number, so no enquiry is missed.', null),
    ('AICRM-CUSTOM', 'PRODUCT', 'AI CRM', 'AI_CRM', 'QUANTITY', 'Custom', null, null, 10000, null, 7, '["A module built around how you work", "Employees, accounts and billing", "Service records in one place", "Training for you and your staff"]', '[]', 'A custom CRM built around your business.', 'Custom price for each business, from Rs 10,000.'),
    ('AI-VIDEO', 'MARKETING', 'AI Video', null, 'QUANTITY', 'Per video', 'per video', 2000, null, null, 20, '["AI video of up to 1 minute", "Your offer with 3D effects"]', '[]', 'A short AI video of your offer for WhatsApp, Reels and ads.', null),
    ('SOCIAL-STARTUP', 'MARKETING', 'Social Media Handling', 'SOCIAL_MEDIA_MANAGEMENT', 'MONTHLY', 'Startup (monthly)', null, 10000, null, null, 21, '["10 AI videos every month", "Everyday Facebook and Instagram posting"]', '[]', 'Everyday posting on Facebook and Instagram, with AI videos.', 'The guide lists it as Monthly and also asks to confirm that the price is per month.'),
    ('SOCIAL-ADVANCE', 'MARKETING', 'Social Media Handling', 'SOCIAL_MEDIA_MANAGEMENT', 'MONTHLY', 'Advance (monthly)', null, 25000, null, null, 22, '["15 AI videos every month", "Everyday Facebook and Instagram posting", "WebTara website included"]', '["WebTara"]', 'Everyday posting, more AI videos and the WebTara website.', 'The guide lists it as Monthly and also asks to confirm that the price is per month.'),
    ('META-AWARENESS', 'MARKETING', 'Meta Ads Campaign', 'META_ADS_MANAGEMENT', 'QUANTITY', 'Awareness', 'per campaign', 10000, null, null, 23, '["Awareness campaign in your local area", "Up to 10,000 reach", "1-minute AI video free"]', '[]', 'Be seen by people near your business.', 'The guide lists setup Rs 3,000 and ad budget Rs 2,000. To confirm: included in the price or charged on top.'),
    ('META-LEADS', 'MARKETING', 'Meta Ads Campaign', 'META_ADS_MANAGEMENT', 'QUANTITY', 'Leads', 'per campaign', 25000, null, null, 24, '["Leads campaign: up to 100 leads (depends on your product and service)", "2 AI videos and creatives"]', '[]', 'Collect enquiries from Facebook and Instagram.', 'The guide lists setup and management Rs 5,000 and ad budget Rs 10,000. To confirm: included or on top. Never promise a number of leads.'),
    ('META-SALES', 'MARKETING', 'Meta Ads Campaign', 'META_ADS_MANAGEMENT', 'QUANTITY', 'Sales', 'per campaign', 50000, null, null, 25, '["Sales campaign: up to 100 sales (depends on your product and service)", "2 AI videos and creatives", "Landing and sales page free"]', '[]', 'Bring orders, with a landing and sales page.', 'The guide lists setup and management Rs 15,000 and ad budget Rs 20,000. To confirm: included or on top. Never promise a number of sales.'),
    ('IG-ADDON', 'ADDON', 'Instagram add-on', null, 'QUANTITY', 'Add-on', null, 1000, null, null, 110, '[]', '[]', null, 'From the Support price list.'),
    ('WP-CB-A01', 'AUTOMATION', 'WhatsApp Chatbot', null, 'QUANTITY', 'Custom', null, null, 5000, 25000, 0, '[]', '[]', 'Answers common customer questions on WhatsApp, day and night.', 'Rs 5,000 to Rs 25,000; the upper end is for chatbots with more than 10 pages.'),
    ('WP-AI-B01', 'AUTOMATION', 'WhatsApp AI Chatbot', null, 'QUANTITY', 'Custom', null, null, 25000, 35000, 3, '[]', '[]', 'An AI assistant that answers customers on WhatsApp in its own words.', 'Rs 25,000 to Rs 35,000.'),
    ('AI-CL-C01', 'AUTOMATION', 'AI Calling Package (recharges, panel & set-up)', null, 'QUANTITY', 'Package', null, 25000, null, null, 6, '["Recharges, panel and set-up together"]', '[]', 'AI calls your leads with a script you approve.', 'To confirm: the period. The sheets note: 15,000 credits, minimum purchase 1,000 credits.'),
    ('AU-SL-E01', 'AUTOMATION', 'Sales Automation', null, 'QUANTITY', 'Custom', null, null, null, null, 12, '[]', '[]', null, 'No price on the price list yet. The list calls it Sell Automation.'),
    ('AU-GR-F01', 'AUTOMATION', 'Gold Rate Automation', null, 'QUANTITY', 'Custom', null, null, null, null, 15, '[]', '[]', null, 'No price on the price list yet.'),
    ('AU-BS-G01', 'AUTOMATION', 'Bishi Automation', null, 'QUANTITY', 'Custom', null, null, null, null, 18, '[]', '[]', null, 'No price on the price list yet.'),
    ('AU-AC-H01', 'AUTOMATION', 'AI Calling Automation', null, 'QUANTITY', 'Custom', null, null, null, null, 21, '[]', '[]', null, 'No price on the price list yet.'),
    ('AU-LC-I01', 'AUTOMATION', 'Lead Calling Automation', null, 'QUANTITY', 'Custom', null, null, null, null, 24, '[]', '[]', null, 'No price on the price list yet.'),
    ('AU-BK-J01', 'AUTOMATION', 'Booking Automation', null, 'QUANTITY', 'Custom', null, null, null, null, 27, '[]', '[]', null, 'No price on the price list yet.'),
    ('WP-API-A01', 'CHANNEL', 'WhatsApp API Panel', null, 'MONTHLY', 'Monthly', null, 2000, null, null, 30, '["WhatsApp API registration included"]', '["WhatsApp API Registration (one-time)"]', null, 'Messages are charged on top.'),
    ('WP-API-A02', 'CHANNEL', 'WhatsApp API Panel', null, 'SEMI_ANNUAL', 'Semi-Annual', null, 8000, null, null, 31, '["WhatsApp API registration included"]', '["WhatsApp API Registration (one-time)"]', null, 'The column says 6 months, the sheets notes say quarterly: kept as 6 months. Messages are charged on top.'),
    ('WP-API-A03', 'CHANNEL', 'WhatsApp API Panel', null, 'ANNUAL', 'Annual (Yearly)', null, 12000, null, null, 32, '["WhatsApp API registration included"]', '["WhatsApp API Registration (one-time)"]', null, 'Messages are charged on top.'),
    ('RCS-PN-B01', 'CHANNEL', 'RCS Messaging Panel', null, 'MONTHLY', 'Monthly', null, 2000, null, null, 33, '[]', '[]', null, 'RCS message: Rs 0.35, charged on top.'),
    ('RCS-PN-B02', 'CHANNEL', 'RCS Messaging Panel', null, 'SEMI_ANNUAL', 'Semi-Annual', null, 8000, null, null, 34, '[]', '[]', null, 'The column says 6 months, the sheets notes say quarterly: kept as 6 months. RCS message: Rs 0.35, charged on top.'),
    ('RCS-PN-B03', 'CHANNEL', 'RCS Messaging Panel', null, 'ANNUAL', 'Annual (Yearly)', null, 12000, null, null, 35, '[]', '[]', null, 'RCS message: Rs 0.35, charged on top.'),
    ('IG-PN-C01', 'CHANNEL', 'Instagram Panel (with WhatsApp API)', null, 'MONTHLY', 'Monthly', null, 2000, null, null, 36, '[]', '[]', null, null),
    ('IG-PN-C02', 'CHANNEL', 'Instagram Panel (with WhatsApp API)', null, 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, 37, '[]', '[]', null, 'Not given on the price list.'),
    ('IG-PN-C03', 'CHANNEL', 'Instagram Panel (with WhatsApp API)', null, 'ANNUAL', 'Annual (Yearly)', null, 5000, null, null, 38, '[]', '[]', null, 'To confirm: Rs 5,000 a year is less than three months at Rs 2,000.'),
    ('SMS-PN-D01', 'CHANNEL', 'Text Message (SMS) Panel', null, 'MONTHLY', 'Monthly', null, null, null, null, 39, '[]', '[]', null, 'Not given on the price list.'),
    ('SMS-PN-D02', 'CHANNEL', 'Text Message (SMS) Panel', null, 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, 40, '[]', '[]', null, 'Not given on the price list.'),
    ('SMS-PN-D03', 'CHANNEL', 'Text Message (SMS) Panel', null, 'ANNUAL', 'Annual (Yearly)', null, 12000, null, null, 41, '[]', '[]', null, 'SMS: Rs 0.15 standard (Rs 0.08 to Rs 0.20), charged on top.'),
    ('WP-REG-E01', 'CHANNEL', 'WhatsApp API Registration (one-time)', null, 'ONE_TIME', 'One-time', null, 3000, null, null, 42, '[]', '[]', null, 'Paid once. Included in the WhatsApp API Panel: do not charge both.'),
    ('BT-VR-A01', 'ADDON', 'Blue Tick (verified badge) – one-time', null, 'ONE_TIME', 'One-time', null, 35000, null, null, 87, '[]', '[]', null, 'Never promise the badge: Meta decides.'),
    ('TP-PT-B01', 'ADDON', 'Template Approval – per template', null, 'PER_TEMPLATE', 'Per template', 'per template', 1000, null, null, 90, '[]', '[]', null, null),
    ('TP-SV-C01', 'ADDON', 'Template Approval – service plan', null, 'MONTHLY', 'Monthly', null, null, 10000, 15000, 93, '[]', '[]', null, 'Rs 10,000 to Rs 15,000 a month.'),
    ('TP-SV-C02', 'ADDON', 'Template Approval – service plan', null, 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, 94, '[]', '[]', null, 'Not given on the price list.'),
    ('TP-SV-C03', 'ADDON', 'Template Approval – service plan', null, 'ANNUAL', 'Annual (Yearly)', null, 25000, null, null, 95, '[]', '[]', null, null),
    ('IN-SH-D01', 'ADDON', 'Shopify Integration', null, 'QUANTITY', 'Integration', null, 15000, null, null, 96, '[]', '[]', null, 'Depends on the customers requirement.'),
    ('IN-TL-E01', 'ADDON', 'Tally Integration', null, 'QUANTITY', 'Integration', null, 15000, null, null, 99, '[]', '[]', null, null),
    ('IN-CR-F01', 'ADDON', 'CRM Integration', null, 'QUANTITY', 'Integration', null, null, null, null, 102, '[]', '[]', null, 'No price on the price list yet.'),
    ('IN-PP-G01', 'ADDON', 'Petpooja Integration', null, 'QUANTITY', 'Integration', null, null, null, null, 105, '[]', '[]', null, 'No price on the price list yet.')
) as v(package_id, category, service_name, service_code, plan, plan_label, unit_label, price, price_from, price_to, sort_order, features, includes_services, description, policy_note)
on conflict (package_id) do update set
  category = excluded.category, service_name = excluded.service_name, service_code = coalesce(excluded.service_code, k.service_code), plan = excluded.plan,
  plan_label = excluded.plan_label, unit_label = excluded.unit_label, price = excluded.price, price_from = excluded.price_from, price_to = excluded.price_to,
  sort_order = excluded.sort_order, features = excluded.features, includes_services = excluded.includes_services, description = excluded.description,
  policy_note = excluded.policy_note, gst_rate = 18, purchasable = true, is_active = true, retired_at = null, price_list = excluded.price_list,
  price_confirmed_at = excluded.price_confirmed_at, price_confirmed_by = null, updated_at = now()
where k.price_list is distinct from excluded.price_list;

-- the duplicate plans: old plan -> the package that is sold now
update public.catalog_packages k
   set is_active = false, retired_at = now(), price_list = '2026-12', updated_at = now(), policy_note = 'Replaced by ' || v.now_sold || ' (price list of December 2026).'
  from (values
    ('WP-CB-A02', 'WP-CB-A01'), ('WP-CB-A03', 'WP-CB-A01'), ('WP-AI-B02', 'WP-AI-B01'), ('WP-AI-B03', 'WP-AI-B01'), ('AI-CL-C02', 'AI-CL-C01'),
    ('AI-CL-C03', 'AI-CL-C01'), ('AU-SL-E02', 'AU-SL-E01'), ('AU-SL-E03', 'AU-SL-E01'), ('AU-GR-F02', 'AU-GR-F01'), ('AU-GR-F03', 'AU-GR-F01'),
    ('AU-BS-G02', 'AU-BS-G01'), ('AU-BS-G03', 'AU-BS-G01'), ('AU-AC-H02', 'AU-AC-H01'), ('AU-AC-H03', 'AU-AC-H01'), ('AU-LC-I02', 'AU-LC-I01'),
    ('AU-LC-I03', 'AU-LC-I01'), ('AU-BK-J02', 'AU-BK-J01'), ('AU-BK-J03', 'AU-BK-J01'), ('WP-REG-E02', 'WP-REG-E01'), ('WP-REG-E03', 'WP-REG-E01'),
    ('BT-VR-A02', 'BT-VR-A01'), ('BT-VR-A03', 'BT-VR-A01'), ('TP-PT-B02', 'TP-PT-B01'), ('TP-PT-B03', 'TP-PT-B01'), ('IN-SH-D02', 'IN-SH-D01'),
    ('IN-SH-D03', 'IN-SH-D01'), ('IN-TL-E02', 'IN-TL-E01'), ('IN-TL-E03', 'IN-TL-E01'), ('IN-CR-F02', 'IN-CR-F01'), ('IN-CR-F03', 'IN-CR-F01'),
    ('IN-PP-G02', 'IN-PP-G01'), ('IN-PP-G03', 'IN-PP-G01'), ('AI-QR-D01', 'AIQR-BASIC'), ('AI-QR-D02', 'AIQR-BASIC'), ('AI-QR-D03', 'AIQR-BASIC')
  ) as v(package_id, now_sold)
 where k.package_id = v.package_id and k.price_list is distinct from '2026-12';

-- which package a research recommendation is sold as
insert into public.research_service_map (research_code, catalog_service, note)
select v.code, v.service, 'Price list of December 2026: ' || v.note
  from (values
    ('AI_CALLING', 'AI Calling Package (recharges, panel & set-up)', 'the list sells AI Calling as one package.'),
    ('BLUE_TICK', 'Blue Tick (verified badge) – one-time', 'the same service.'),
    ('RCS_REGISTRATION', 'RCS Messaging Panel', 'registration and platform are the panel.'),
    ('AI_CHARACTER_VIDEO', 'AI Video', 'the list has one AI video product.'),
    ('AI_VIDEO_ADS', 'AI Video', 'the list has one AI video product.')
  ) as v(code, service, note)
 where exists (select 1 from public.crm_services s where s.code = v.code)
on conflict (research_code) do nothing;

CREATE OR REPLACE FUNCTION private.catalog_json(k catalog_packages)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('packageId', k.package_id, 'category', k.category, 'serviceName', k.service_name, 'serviceCode', k.service_code,
    'plan', k.plan, 'planLabel', k.plan_label, 'unitLabel', k.unit_label, 'description', k.description, 'price', k.price, 'priceFrom', k.price_from, 'priceTo', k.price_to, 'features', k.features, 'gstRate', k.gst_rate,
    'maxDiscountPct', k.max_discount_pct, 'rechargeTier', k.recharge_tier, 'messageType', k.message_type, 'ratePerMessage', k.rate_per_message,
    'purchasable', k.purchasable, 'policyNote', k.policy_note, 'isActive', k.is_active, 'priceConfirmed', k.price is not null,
    'priceConfirmedAt', k.price_confirmed_at)
$function$;
revoke all on function private.catalog_json(public.catalog_packages) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.ba_quote_calc(p_items jsonb, p_gst boolean, p_edit boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_open boolean;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service to the quotation.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'VALIDATION_ERROR: A quotation can have at most 30 lines.' using errcode = 'P0001'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_n := v_n + 1;
    v_pkg := null; v_std := null; v_up := 0; v_open := false;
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
      if k.package_id is null then
        select service_name into v_name from public.catalog_packages where package_id = it ->> 'packageId';
        if v_name is not null then raise exception 'VALIDATION_ERROR: Line %: this plan of % is no longer in the price list. Remove it and add the current one.', v_n, v_name using errcode = 'P0001'; end if;
        raise exception 'VALIDATION_ERROR: Line %: this package is not in the catalogue.', v_n using errcode = 'P0001';
      end if;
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
          if v_price < k.price_from then
            raise exception 'VALIDATION_ERROR: Line %: % starts at Rs %. Enter that or more.', v_n, k.service_name, k.price_from using errcode = 'P0001';
          end if;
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
      elsif k.price is null and k.price_from is not null and v_price is not null then
        -- "from Rs X" on the price list: the salesperson sets the final price, never below the starting price
        if v_price < k.price_from then
          raise exception 'VALIDATION_ERROR: Line %: % starts at Rs %. Enter that or more.', v_n, k.service_name, k.price_from using errcode = 'P0001';
        end if;
        if v_price > 1000000000 then raise exception 'VALIDATION_ERROR: Line %: the selling price is too high.', v_n using errcode = 'P0001'; end if;
        if v_disc > 0 then raise exception 'VALIDATION_ERROR: Line %: a discount needs a standard price.', v_n using errcode = 'P0001'; end if;
        v_open := true;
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
        'pricePending', k.price is null and not p_edit and not v_open, 'standardPrice', v_std, 'uplift', v_up, 'rechargeTier', k.recharge_tier, 'messageType', k.message_type, 'ratePerMessage', k.rate_per_message,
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
end $function$;
revoke all on function private.ba_quote_calc(jsonb, boolean, boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.proposal_candidates(p quotation_proposals, q ba_quotations)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    union all
    -- what a quoted package already includes (AIQR Enterprise includes WebTara and appointment booking) is not offered again
    select lower(s.name), inc.service_code, lower(s.name)
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      join public.catalog_packages c on c.package_id = i ->> 'packageId'
      cross join lateral jsonb_array_elements_text(c.includes_services) s(name)
      left join lateral (select x.service_code from public.catalog_packages x where x.service_name = s.name and x.is_active order by x.sort_order limit 1) inc on true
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
           case when pk.package_id is not null then pk.price else sp.unit_price end as std, pk.price_from as low,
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
    -- the products of the December 2026 price list, for the industries its product guide names
    ('^appointo', 'trade', 'salon|spa|beauty|parlou?r|makeup|clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic|pharma|gym|fitness|yoga|car wash|detailing|garage|service cent|automobile|automotive|car service|bike|consultant|lawyer|advocate|chartered|astrolog|vet|pet ', 'Turns calls and enquiries into booked appointments, online and at your counter.', 0),
    ('^webtara', 'trade', 'clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic|pharma|salon|spa|beauty|parlou?r|makeup|real ?estate|property|properties|builder|developer|realt|school|coaching|education|tuition|class|college|academy|institute|training|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom|kirana|mobile', 'An AI-built website with a 24x7 AI sales agent, so people nearby can find you.', 1),
    ('^social media handling', 'trade', 'restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|jewel|gold|diamond|ornament|silver|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom|kirana|mobile|school|coaching|education|tuition|class|college|academy|institute|training', 'Everyday Facebook and Instagram posts and AI videos keep your business in front of customers.', 2),
    ('^ai crm', 'trade', 'distribut|wholesal|manufactur|workshop|tiffin|catering|repair|car wash|detailing|garage|service cent|automobile|automotive|car service|bike|bhishi|bishi', 'Orders, staff, bills and service records in one place, built around how you work.', 0),
    ('^meta ads campaign', 'trade', 'real ?estate|property|properties|builder|developer|realt|clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic|pharma|school|coaching|education|tuition|class|college|academy|institute|training|gym|fitness|yoga|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom|kirana|mobile|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering', 'Facebook and Instagram campaigns that show your offer to people in your area.', 3),
    ('^ai video', 'trade', 'restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|jewel|gold|diamond|ornament|silver|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom|kirana|mobile|clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic|pharma|real ?estate|property|properties|builder|developer|realt|school|coaching|education|tuition|class|college|academy|institute|training|gym|fitness|yoga', 'A short AI video of your offer for WhatsApp, Reels and ads.', 4),
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio|clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic', 'Customers book appointments on WhatsApp and get reminders.', 5),
    -- the default growth opportunities by industry (no research needed; only active catalogue products the quotation does not have)
    ('^aiqr', 'trade', 'clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic|pharma|gym|fitness|yoga|school|coaching|education|tuition|class|college|academy|institute|training|jewel|gold|diamond|ornament|silver|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|salon|spa|beauty|parlou?r|makeup|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'One QR for your counter and bills: customers see your offers, pay, save your number and find your store.', 0),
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
       -- the registration is part of the WhatsApp API Panel
       and not (lower(c.service_name) ~ '^whatsapp api registration' and exists (select 1 from quoted where quoted.name ~ 'whatsapp api'))
       and not exists (select 1 from research where lower(research.service) = lower(c.service_name))
     order by ru.pattern, ru.rank, (c.price is not null) desc, c.sort_order, c.price
  ), cand as (
    select n, ref, source, challenge, benefit, service, service_code, package_id, plan, description, product, std, low, gst_rate from research
    union all
    select 100 + row_number() over (order by c.rank, c.sort_order), c.package_id, 'CATALOGUE', '', c.reason, c.service_name, c.service_code, c.package_id,
           coalesce(c.plan_label, c.unit_label), left(c.description, 300), 'PACKAGE', c.price, c.price_from, coalesce(c.gst_rate, 18)
      from catalogue c
  ), priced as (
    select cand.*, coalesce((s ->> 'include')::boolean, true) as include, s ->> 'mode' as mode,
           case when jsonb_typeof(s -> 'price') = 'number' then (s ->> 'price')::numeric end as ap
      from cand left join lateral (select p.recommendation_prices -> cand.ref as s) x on true
  ), eff as (
    select priced.*,
           case when product = 'NONE' or mode = 'REQUEST' then null
                when std is not null then greatest(std, coalesce(ap, std))
                else greatest(ap, case when ap is not null then low end) end as price   -- never below a "from" price
      from priced
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'ref', ref, 'source', source, 'challenge', challenge, 'benefit', benefit, 'service', service, 'serviceCode', service_code, 'packageId', package_id,
      'plan', plan, 'description', description, 'product', product, 'standardPrice', std, 'priceFrom', low, 'gstRate', gst_rate,
      'include', include, 'requestPrice', mode = 'REQUEST', 'associatePrice', ap, 'price', price,
      'status', case when product = 'NONE' then 'NO_PRODUCT' when price is not null then 'PRICED' else 'REQUEST_PRICE' end,
      'priceSource', case when price is null then null when std is not null and price = std then 'STANDARD' else 'ASSOCIATE' end) order by n), '[]'::jsonb)
    from (select * from eff order by n limit 10) e
$function$;
revoke all on function private.proposal_candidates(public.quotation_proposals, public.ba_quotations) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.proposal_catalogue(p quotation_proposals, p_quotation uuid, p_snapshot jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with quoted as (
    select x.code, x.package_id, regexp_replace(lower(x.name), '[^a-z0-9]+', '', 'g') as whole,
           regexp_replace(lower(regexp_replace(x.name, '\s*(\(|–|-).*$', '')), '[^a-z0-9]+', '', 'g') as stem
      from (select coalesce(c.service_name, i ->> 'name', '') as name, coalesce(c.service_code, i ->> 'serviceCode') as code, i ->> 'packageId' as package_id
              from public.ba_quotations q cross join lateral jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
              left join public.catalog_packages c on c.package_id = i ->> 'packageId'
             where q.id = p_quotation
            union all
            select coalesce(a ->> 'service', ''), a ->> 'serviceCode', a ->> 'packageId'
              from jsonb_array_elements(coalesce(p_snapshot -> 'negotiated' -> 'addons', '[]'::jsonb)) a
            union all
            -- what a quoted package already includes (AIQR Enterprise includes WebTara)
            select s.name, null, null
              from public.ba_quotations q cross join lateral jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
              join public.catalog_packages c on c.package_id = i ->> 'packageId'
              cross join lateral jsonb_array_elements_text(c.includes_services) s(name)
             where q.id = p_quotation) x
  ), pk as (
    -- a service billed once or per template carries several IDs on the price sheet: its first one is the one sold
    select distinct on (case when c.service_name ~* '(one[- ]time|per template)' then c.service_name else c.package_id end)
           c.package_id, c.service_code, c.service_name, c.category, c.plan, coalesce(c.plan_label, c.unit_label) as plan_label, nullif(c.price, 0) as price, c.gst_rate,
           c.max_discount_pct, c.sort_order, c.price_from, c.features, regexp_replace(lower(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')), '[^a-z0-9]+', '', 'g') as stem,
           c.service_name ~* '(one[- ]time|per template)' as once
      from public.catalog_packages c
     where c.is_active and c.purchasable and c.category <> 'RECHARGE'
     order by case when c.service_name ~* '(one[- ]time|per template)' then c.service_name else c.package_id end, (nullif(c.price, 0) is not null) desc, c.sort_order
  ), items as (
    select package_id, service_code, service_name as service, category, case when once then 'ONE_TIME' else plan end as billing, case when once then null else plan_label end as plan,
           price, gst_rate, max_discount_pct,
           array_position(array['PRODUCT', 'MARKETING', 'AUTOMATION', 'CHANNEL', 'ADDON'], category) * 1000 + sort_order as n, stem, price_from, features from pk
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', 1000 + (hashtext(coalesce(i.package_id, i.service_code) || '|' || coalesce(i.price, 0)::text || '|' || i.gst_rate::text) & 1073741823),
      'packageId', i.package_id, 'serviceCode', i.service_code, 'service', i.service, 'category', i.category, 'billing', i.billing, 'plan', i.plan,
      'price', i.price, 'priceFrom', case when i.price is null then i.price_from end, 'features', i.features, 'gstRate', i.gst_rate, 'status', case when i.price is null then 'REQUEST_PRICE' else 'PRICED' end, 'maxPct', case when i.price is not null then i.max_discount_pct end,
      'included', exists (select 1 from quoted where quoted.package_id = i.package_id or quoted.code = i.service_code or quoted.stem = i.stem
                            or (length(i.stem) >= 4 and strpos(quoted.whole, i.stem) > 0)),
      -- the recommendation that offers the same thing: the page then uses the recommendation (its price may be the Business Associate's)
      'offerKey', (select (o ->> 'key')::int from jsonb_array_elements(o.list) o
                    where case when nullif(o ->> 'packageId', '') is not null then o ->> 'packageId' = i.package_id else i.package_id is null and o ->> 'serviceCode' = i.service_code end limit 1)
    ) order by i.n, i.service, i.package_id), '[]'::jsonb)
    from items i
    cross join (select case when p_snapshot is null then coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = p_quotation), '[]'::jsonb)
                            else coalesce((select private.proposal_client_offers(p, v) from public.quotation_proposal_versions v where v.proposal_id = p.id and v.version = p.version), '[]'::jsonb) end as list) o
$function$;
revoke all on function private.proposal_catalogue(public.quotation_proposals, uuid, jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_addons integer[] DEFAULT NULL::integer[], p_expected numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.purchasable
                             -- a plan a newer price list replaced keeps the price of the version the client was sent
                             and (c.is_active or (c.retired_at is not null and (o ->> 'key')::int < 1000)))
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
end $function$;

notify pgrst, 'reload schema';
