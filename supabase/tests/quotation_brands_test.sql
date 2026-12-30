-- =============================================================================
-- The trusted brands of the quotation page (20270713000100). Runs after quotation_price_list_test.sql (the people of standard_quotations_test.sql).
-- Who may manage the list, what a quotation is allowed to show, and that nothing shows before it is approved. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 154. Trusted brands on the quotation page'
reset role;
select set_config('request.jwt.claims', '', false);
drop table if exists quotation_brands cascade;
\i supabase/migrations/20270713000100_quotation_trusted_brands.sql
\i supabase/migrations/20270713000100_quotation_trusted_brands.sql
select test.check((select count(*) = 18 and count(*) filter (where approved_at is null) = 18 and count(*) filter (where logo_file is not null) = 9 from quotation_brands),
  '18 brands of the list, 9 with their logo, none approved yet; running it again adds none');

set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select quotation_brands_list()$$, 'a Business Associate cannot open the brand list', 'FORBIDDEN');
select test.must_fail($$select quotation_brand_save(null, '{"name":"Fake Co","trades":["jewellery"],"approved":true}')$$, 'nor add a brand', 'FORBIDDEN');
select test.must_fail($$select * from quotation_brands$$, 'nor read the table', 'permission denied');
select test.check(proposal_brands('jewellery') = '[]'::jsonb, 'nothing is shown before a brand is approved');

select test.login('sa');
select test.check(jsonb_array_length(quotation_brands_list() -> 'items') = 18, 'the Super Admin sees every brand');
select quotation_brand_save(b.id, jsonb_build_object('name', b.name, 'trades', to_jsonb(b.trades), 'show', true, 'approved', true))
  from jsonb_to_recordset(quotation_brands_list() -> 'items') as b(id uuid, name text, trades text[]) where b.name in ('Tanishq', 'PNG Jewellers', 'Lodha');
select test.check((select jsonb_agg(x ->> 'name' order by x ->> 'name') = '["PNG Jewellers", "Tanishq"]' and bool_and(x ->> 'logo' like '/logos/clients/%.png')
  from jsonb_array_elements(proposal_brands('jewellery')) x), 'a jewellery quotation shows the approved jewellery brands only');
select test.check(jsonb_array_length(proposal_brands('healthcare')) = 0 and jsonb_array_length(proposal_brands('realestate')) = 1, 'an industry without approved brands shows none');
select test.must_fail(format($$select quotation_brand_save(%L, '{"name":"Urban Gym","trades":["fitness"],"approved":true}')$$,
  (select x ->> 'id' from jsonb_array_elements(quotation_brands_list() -> 'items') x where x ->> 'name' = 'Urban Gym')), 'a brand without a logo cannot be approved', 'VALIDATION_ERROR');
select test.must_fail($$select quotation_brand_save(null, '{"name":"tanishq ","trades":["jewellery"]}')$$, 'a name is listed once', 'CONFLICT');
select test.must_fail($$select quotation_brand_save(null, '{"name":"New","trades":["cars"]}')$$, 'only known industries', 'VALIDATION_ERROR');
select test.must_fail($$select quotation_brand_save(null, '{"name":"New","trades":["fitness"],"logo":"https://example.com/x.png"}')$$, 'no outside image link', 'VALIDATION_ERROR');

select quotation_brand_save(null, '{"name":"Test Gym","trades":["fitness","healthcare"],"show":true,"approved":true,"logo":"data:image/png;base64,iVBORw0KGgo="}');
select test.check(proposal_brands('fitness') -> 0 ->> 'logo' like 'data:image/png;%' and jsonb_array_length(proposal_brands('healthcare')) = 1, 'an added brand shows in every industry chosen for it');
select quotation_brand_save((proposal_brands('fitness') -> 0 ->> 'id')::uuid, '{"name":"Test Gym","trades":["fitness"],"show":false,"approved":true}');
select test.check(proposal_brands('fitness') = '[]'::jsonb and (select x ->> 'logo' like 'data:%' from jsonb_array_elements(quotation_brands_list() -> 'items') x where x ->> 'name' = 'Test Gym'),
  'a hidden brand is not shown, and keeps its logo');
select quotation_brand_delete((select (x ->> 'id')::uuid from jsonb_array_elements(quotation_brands_list() -> 'items') x where x ->> 'name' = 'Test Gym'));

select test.login('sq_dh');
select test.check(jsonb_array_length(quotation_brands_list() -> 'items') = 18, 'the Sales Department Head manages the list too');
reset role;
select test.check((select count(*) >= 6 from audit_logs where entity_type = 'quotation_brand'), 'every change is in the audit log');
delete from quotation_brands;
\i supabase/migrations/20270713000100_quotation_trusted_brands.sql
