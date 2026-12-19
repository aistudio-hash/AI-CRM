-- =============================================================================
-- BA quotations: selling price editable at or above the standard price (migration 20270526000100). Runs right after business_associate_test.sql
-- (its Business Associates ba_a / ba_b and the contact 'Hot Customer'). Synthetic data; the catalogue is the seeded sheet (WP-API-A01 = Rs 2,000,
-- WP-CB-A01 has no sheet price).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- BA selling price above the standard price'
reset role;
create temp table t_pe (k text primary key, v text);
grant all on t_pe to authenticated;
-- a contact of ba_a (business_associate_test.sql hands 'Hot Customer' on later, so pick whichever contact ba_a still has)
insert into t_pe select 'c', id::text from public.ba_contacts where assigned_to = test.id('ba_a') and lead_id is not null order by created_at limit 1;
select test.check((select count(*) = 1 from t_pe where k = 'c'), 'ba_a has a contact to quote');
set role authenticated;
select test.login('ba_a');

insert into t_pe select 'up', ba_quotation_save(null, (select v::uuid from t_pe where k = 'c'), jsonb_build_object('items', jsonb_build_array(
  jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1, 'unitPrice', 2500)))) ->> 'id';
select test.check((select (i ->> 'unitPrice')::numeric = 2500 and (i ->> 'standardPrice')::numeric = 2000 and (i ->> 'uplift')::numeric = 500
                     from ba_quotations q, jsonb_array_elements(q.items) i where q.id = (select v::uuid from t_pe where k = 'up')),
  'the BA sells at 2,500: the selling price, the standard price and the uplift are stored separately');
select test.check((select q.total = 2500 and q.uplift_total = 500 and q.needs_approval = false and jsonb_array_length(q.price_flags) = 0
                     from ba_quotations q where q.id = (select v::uuid from t_pe where k = 'up')), 'the quotation is 2,500, records the 500 uplift, needs no approval and has no flag');
reset role;
select test.check((select price = 2000 from public.catalog_packages where package_id = 'WP-API-A01'), 'the central catalogue price is not changed by the edit');
set role authenticated;
select test.login('ba_a');
select test.must_fail($$select ba_quotation_save(null, (select v::uuid from t_pe where k = 'c'), jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1, 'unitPrice', 1500))))$$,
  'a selling price below the standard price is refused', 'cannot be below the standard price');
select test.check((select (i ->> 'unitPrice')::numeric = 2000 and (i ->> 'uplift')::numeric = 0
                     from jsonb_array_elements(ba_quotation_save((select v::uuid from t_pe where k = 'up'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1)))) -> 'items') i),
  'with no price typed the standard price is used');
select ba_quotation_save((select v::uuid from t_pe where k = 'up'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 2, 'unitPrice', 2500))));
select test.check((select uplift_total = 1000 from ba_quotations where id = (select v::uuid from t_pe where k = 'up')), 'the uplift is per unit times the quantity (2 x 500)');

\echo '   a package without a sheet price: the BA types the price'
select test.must_fail($$select ba_quotation_save((select v::uuid from t_pe where k = 'up'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-CB-A01', 'quantity', 1))))$$,
  'no price typed on a package with no sheet price is refused', 'enter the selling price');
select ba_quotation_save((select v::uuid from t_pe where k = 'up'), null, jsonb_build_object('validityDays', null, 'paymentTerms', null, 'items', jsonb_build_array(
  jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1, 'unitPrice', 2500), jsonb_build_object('packageId', 'WP-CB-A01', 'quantity', 1, 'unitPrice', 3000))));
select test.check((select q.total = 5500 and q.uplift_total = 500 and not exists (select 1 from jsonb_array_elements(q.items) i where (i ->> 'pricePending')::boolean) and jsonb_array_length(q.price_flags) = 0
                     from ba_quotations q where q.id = (select v::uuid from t_pe where k = 'up')), 'the typed price is the selling price, nothing is pending or flagged');

\echo '   finalising needs no extra approval, validity or payment terms; the proposal publishes in one step'
select test.check((ba_quotation_finalize_begin((select v::uuid from t_pe where k = 'up')) ->> 'id') is not null, 'finalising starts with no payment terms and no validity period typed');
select test.check((select validity_days = 15 from ba_quotations where id = (select v::uuid from t_pe where k = 'up')), 'the validity defaults to 15 days');
select ba_quotation_finalize_record((select v::uuid from t_pe where k = 'up'), 'ba-documents',
  (select format('%s/%s/quotation-%s-r%s.pdf', c.department_id, c.id, q.quotation_no, q.revision) from public.ba_quotations q join public.ba_contacts c on c.id = q.contact_id where q.id = (select v::uuid from t_pe where k = 'up')), 'R2', 'r2://pe', 'etag', 10);
select proposal_prepare((select v::uuid from t_pe where k = 'up'), '{"overview":"Jeweller"}'::jsonb,
  '{"preset":"general","primary":"#1E3A8A","accent":"#F59E0B","background":"#F8FAFC","surface":"#FFFFFF","text":"#0F172A","muted":"#475569","font":"sans"}'::jsonb, 'PRESET');
insert into t_pe select 'pid', proposal_for_quotation((select v::uuid from t_pe where k = 'up')) ->> 'id';
select test.check((select x ->> 'state' = 'PUBLISHED' from proposal_publish((select v::uuid from t_pe where k = 'pid')) x), 'the proposal publishes without a separate insights approval');
reset role;
select test.check((select v -> 'investment' -> 'lines' @> '[{"unitPrice": 2500}]' and v ->> 'quotationDate' is not null and not (v::text ~* 'standardPrice|uplift')
                     from public.quotation_proposal_versions pv, lateral (select pv.snapshot as v) s
                    where pv.proposal_id = (select v::uuid from t_pe where k = 'pid') and pv.version = 1),
  'the client sees the final selling price and the date, never the standard price or the uplift');

\echo '   another Business Associate cannot use the quotation'
set role authenticated;
select test.login('ba_b');
select test.must_fail($$select ba_quotation_save((select v::uuid from t_pe where k = 'up'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1, 'unitPrice', 9999))))$$, 'another Business Associate cannot change it', 'not found|finalised');
reset role;
