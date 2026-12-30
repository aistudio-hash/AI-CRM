-- =============================================================================
-- The December 2026 price list (20270712000100). Runs after quotation_payments_test.sql (the people and leads of standard_quotations_test.sql).
-- The prices as the PDFs write them, the retired duplicate plans, old quotations unchanged, "from" prices for every quoting role, what the client sees
-- and is recommended. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 153. The December 2026 price list'
reset role;
select set_config('request.jwt.claims', '', false);
-- the catalogue as it was before
delete from catalog_packages where price_list = '2026-12';
delete from research_service_map where note like 'Price list of December 2026%';
\i supabase/migrations/20270522000100_standard_price_catalogue_seed.sql
set session_replication_role = replica;
delete from quotation_proposals where customer_id in (select id from customers where name like 'PL %');
delete from ba_quotations where customer_id in (select id from customers where name like 'PL %');
delete from customers where name like 'PL %';
set session_replication_role = origin;
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, business_category, city)
values ('PL Clinic', 'Smile Dental', 'pl1@example.com', '+919811111201', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW', 'Dental clinic', 'Pune'),
       ('PL Old', 'Old Jewellers', 'pl2@example.com', '+919811111202', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW', 'Jewellery', 'Pune');
drop table if exists pl;
create temp table pl (k text primary key, v text);
grant all on pl to authenticated, service_role;
create or replace function test.pl(p_k text) returns uuid language sql stable as $$ select v::uuid from pl where k = p_k $$;
create or replace function test.pltok() returns text language sql stable as $$ select v from pl where k = 'tok' $$;
create or replace function test.plq(p_k text) returns ba_quotations language sql stable security definer as $$ select q.* from ba_quotations q where q.id = (select v::uuid from pl where k = p_k) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

set role authenticated;
select test.login('sq_ba');
insert into pl select 'old', quotation_save(null, test.sq_lead('PL Old'), jsonb_build_object('gstApplicable', true, 'validityDays', 15, 'paymentTerms', 'Advance',
  'items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1), jsonb_build_object('packageId', 'AI-QR-D03', 'quantity', 1, 'unitPrice', 7000)))) ->> 'id';
reset role;
insert into pl select 'before', md5(items::text || total::text) from ba_quotations where id = test.pl('old');

\i supabase/migrations/20270712000100_quotation_price_list_december.sql
update catalog_packages set price = 2222 where package_id = 'AI-VIDEO';
\i supabase/migrations/20270712000100_quotation_price_list_december.sql
select test.check((select price = 2222 from catalog_packages where package_id = 'AI-VIDEO'), 'running it again does not overwrite a price changed by hand since');
update catalog_packages set price = 2000 where package_id = 'AI-VIDEO';

\echo '   the prices, as the PDFs write them'
select test.check(not exists (
  select 1 from (values ('AIQR-BASIC', 5000), ('AIQR-STARTUP', 10000), ('AIQR-ENTERPRISE', 25000), ('WEBTARA-ADDON', 10000), ('APPOINTO-ADDON', 10000), ('CROCODIAL-SETUP', 3000),
      ('AI-VIDEO', 2000), ('SOCIAL-STARTUP', 10000), ('SOCIAL-ADVANCE', 25000), ('META-AWARENESS', 10000), ('META-LEADS', 25000), ('META-SALES', 50000),
      ('WP-API-A01', 2000), ('WP-API-A02', 8000), ('WP-API-A03', 12000), ('RCS-PN-B01', 2000), ('RCS-PN-B02', 8000), ('RCS-PN-B03', 12000), ('IG-PN-C01', 2000), ('IG-PN-C03', 5000),
      ('SMS-PN-D03', 12000), ('WP-REG-E01', 3000), ('BT-VR-A01', 35000), ('AI-CL-C01', 25000), ('TP-PT-B01', 1000), ('TP-SV-C03', 25000), ('IN-SH-D01', 15000), ('IN-TL-E01', 15000), ('IG-ADDON', 1000)) v(id, price)
   left join catalog_packages c on c.package_id = v.id where c.price is distinct from v.price or not c.is_active or c.gst_rate <> 18), 'every fixed price of the list, with 18 % GST on top');
select test.check(not exists (
  select 1 from (values ('AICRM-CUSTOM', 10000, null), ('WP-CB-A01', 5000, 25000), ('WP-AI-B01', 25000, 35000), ('TP-SV-C01', 10000, 15000)) v(id, lo, hi)
   left join catalog_packages c on c.package_id = v.id where c.price is not null or c.price_from is distinct from v.lo or c.price_to is distinct from v.hi), 'a start or a range is not a price');
select test.check((select count(*) = 12 from catalog_packages where is_active and price is null and price_from is null
                     and package_id in ('IG-PN-C02', 'SMS-PN-D01', 'SMS-PN-D02', 'TP-SV-C02', 'IN-CR-F01', 'IN-PP-G01', 'AU-SL-E01', 'AU-GR-F01', 'AU-BS-G01', 'AU-AC-H01', 'AU-LC-I01', 'AU-BK-J01')), 'what the list leaves open has no price');
select test.check((select count(*) = 35 from catalog_packages where retired_at is not null and not is_active) and (select count(*) = 0 from (select service_name, plan_label from catalog_packages
  where is_active and price_list = '2026-12' group by 1, 2 having count(*) > 1) d), '35 duplicate plans are retired, not deleted, and no plan is listed twice');
select test.check((select count(*) = 42 and count(*) filter (where rate_per_message = 0.36) = 3 from catalog_packages where category = 'RECHARGE' and package_id like 'RP-%'), 'the recharge rates are unchanged');

select test.check((select bool_and(includes_services @> '["WhatsApp API Registration (one-time)"]') from catalog_packages where service_name = 'WhatsApp API Panel' and is_active), 'the registration is part of the WhatsApp API Panel, so it is not charged on top');

\echo '   old quotations'
select test.check((select md5(items::text || total::text) = (select v from pl where k = 'before') from ba_quotations where id = test.pl('old')), 'a saved quotation keeps its lines and prices');
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select quotation_save(null, test.sq_lead('PL Old'), jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'AI-QR-D03', 'quantity', 1))))$$,
  'a retired plan cannot be put in a new quotation', 'no longer in the price list');

\echo '   from prices, for a role that does not edit prices'
select test.login('sq_tm');
select test.check((select count(*) = 0 from jsonb_array_elements(catalog_packages_list() -> 'items') i where i ->> 'packageId' = 'AI-QR-D03')
  and (select (i ->> 'priceFrom')::numeric = 5000 and jsonb_array_length(i -> 'features') = 0 from jsonb_array_elements(catalog_packages_list() -> 'items') i where i ->> 'packageId' = 'WP-CB-A01'), 'the builder gets the start price and no retired plan');
select test.login('sq_ba');
insert into pl select 'q', quotation_save(null, test.sq_lead('PL Clinic'), jsonb_build_object('gstApplicable', true, 'validityDays', 15, 'paymentTerms', 'Advance',
  'items', jsonb_build_array(jsonb_build_object('packageId', 'WP-CB-A01', 'quantity', 1, 'unitPrice', 8000), jsonb_build_object('packageId', 'AIQR-ENTERPRISE', 'quantity', 1, 'unitPrice', 1)))) ->> 'id';
select test.check((select total = 38940 and jsonb_array_length(price_flags) = 0 from test.plq('q')), 'a chatbot at the typed 8,000 and the Enterprise combo at the list''s 25,000, never the browser''s: 38,940 with GST, nothing pending');
select test.must_fail($$select quotation_save(test.pl('q'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-CB-A01', 'quantity', 1, 'unitPrice', 4999))))$$, 'never below the start', 'starts at Rs 5000');
select test.must_fail($$select quotation_save(test.pl('q'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-CB-A01', 'quantity', 1, 'unitPrice', 9000, 'discountPct', 5))))$$, 'nor with a discount on it', 'discount');
insert into pl select 'pend', quotation_save(null, test.sq_lead('PL Clinic'), jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-CB-A01', 'quantity', 1), jsonb_build_object('packageId', 'AU-BK-J01', 'quantity', 1, 'unitPrice', 500)))) ->> 'id';
select test.check((select jsonb_array_length(price_flags) = 2 from test.plq('pend')), 'without a typed price, or where the list has none at all, the line waits for a confirmed price');

\echo '   what the client sees and is recommended'
reset role;
select test.check((select bool_or(c ->> 'service' = 'Meta Ads Campaign') and bool_or(c ->> 'service' = 'AI Video') and not bool_or(c ->> 'service' in ('WebTara', 'Appointo', 'AIQR'))
                   from ba_quotations q, jsonb_array_elements(private.proposal_candidates(jsonb_populate_record(null::quotation_proposals, '{}'), q)) c where q.id = test.pl('q')),
  'a clinic is recommended campaigns and a video, and never what its Enterprise combo already includes (WebTara, Appointo)');
select test.check((select array_agg(c ->> 'service' order by o) @> array['Appointo', 'WebTara', 'AIQR'] from ba_quotations q, jsonb_array_elements(private.proposal_candidates(jsonb_populate_record(null::quotation_proposals, '{}'), q)) with ordinality x(c, o) where q.id = test.pl('pend')),
  'without it, Appointo, WebTara and AIQR are');
set role authenticated;
select test.login('sq_ba');
select proposal_prepare(test.pl('q'), '{"overview":"Dental clinic"}'::jsonb, '{"preset":"general","primary":"#1E3A8A","accent":"#F59E0B","background":"#F8FAFC","surface":"#FFFFFF","text":"#0F172A","muted":"#475569","font":"sans"}'::jsonb, 'PRESET');
insert into pl select 'p', proposal_for_quotation(test.pl('q')) ->> 'id';
select quotation_finalize_begin(test.pl('q'));
select quotation_finalize_record(test.pl('q'), 'ba-documents', test.sq_pdf_path(test.pl('q')), 'R2', 'r', 'e', 10);
select proposal_publish(test.pl('p'));
reset role;
insert into pl select 'tok', token from quotation_proposals where id = test.pl('p');
grant execute on all functions in schema test to anon, authenticated, service_role;
create or replace function test.plcat(p_service text, p_plan text) returns jsonb language sql security definer as $$
  select i from jsonb_array_elements(public.proposal_public_view(test.pltok(), false) -> 'catalogue') i where i ->> 'service' = p_service and i ->> 'plan' = p_plan limit 1 $$;
grant execute on function test.plcat(text, text) to service_role;
set role service_role;
select test.check((test.plcat('AI CRM', 'Custom') ->> 'priceFrom')::numeric = 10000 and test.plcat('AI CRM', 'Custom') ->> 'status' = 'REQUEST_PRICE' and jsonb_array_length(test.plcat('Social Media Handling', 'Startup (monthly)') -> 'features') = 2,
  'the client sees "from" with a request for the price, and what a plan includes');
select test.check((select count(*) = 0 from jsonb_array_elements(proposal_public_view(test.pltok(), false) -> 'catalogue') i
                    where i ->> 'category' in ('SERVICE', 'RECHARGE') or i::text ~* 'to confirm|guide lists|packageId|associate') , 'only the price list, without package IDs or the internal notes');
select test.check((test.plcat('WebTara', 'Add-on') ->> 'included')::boolean and (test.plcat('Appointo', 'Add-on') ->> 'included')::boolean and not (test.plcat('CrocoDial', 'Setup (one-time)') ->> 'included')::boolean,
  'WebTara and appointment booking are marked as in the Enterprise combo; CrocoDial is not');
select test.must_fail($q$select proposal_public_answer(test.pltok(), 1, 'ACCEPTED', null, null, array[(test.plcat('AI CRM', 'Custom') ->> 'key')::int])$q$, 'a from price cannot be bought online', 'no longer available');
reset role;
-- a version sent before the price list, with an extra whose plan was retired since
update quotation_proposal_versions set snapshot = jsonb_set(snapshot, '{offers}', '[{"key":1,"service":"Petpooja Integration","packageId":"IN-PP-G02","plan":"Semi-Annual","price":4000,"gstRate":18,"status":"PRICED","included":false,"challenge":"","benefit":"x"}]') where proposal_id = test.pl('p');
set role service_role;
select test.check((proposal_public_answer(test.pltok(), 1, 'ACCEPTED', 'Asha', null, array[1, (test.plcat('CrocoDial', 'Setup (one-time)') ->> 'key')::int]) ->> 'addonsTotal')::numeric = 8260,
  'an extra of the version the client was sent keeps its price (4,000), next to CrocoDial from the list (3,000), with GST');
reset role;
select set_config('request.jwt.claims', '', false);
\echo '=== DECEMBER 2026 PRICE LIST PASSED ==='
