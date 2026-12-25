-- =============================================================================
-- Product pitch records and price versions of a lead (migration 20270621000100, docs/LEAD_PITCH_PRICING.md): pitched / declined are recorded by a person
-- (quoted / purchased / activated never), the price is worked out by the database from the catalogue (the browser's numbers are not trusted), a new version
-- supersedes the current one with the reason and the earlier total, a discount marks the version "needs approval", nobody outside the lead's scope can read or
-- write, a Telecaller cannot open the price list, and the tables cannot be touched directly. Runs after lead_interactions_test.sql.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
reset role;
\i supabase/migrations/20270621000100_lead_pitch_pricing.sql
\i supabase/migrations/20270621000100_lead_pitch_pricing.sql
\echo '--- lead pitch and price versions'

insert into public.catalog_packages (package_id, category, service_name, service_code, plan, plan_label, price, gst_rate, max_discount_pct, sort_order)
values ('LPP-1', 'AUTOMATION', 'Pitch Bot', 'AI_CALLING', 'MONTHLY', 'Monthly', 1000, 18, 10, 1),
       ('LPP-2', 'AUTOMATION', 'Pitch Bot', 'AI_CALLING', 'ANNUAL', 'Annual', 9000, 18, 10, 2)
on conflict (package_id) do update set price = excluded.price, gst_rate = excluded.gst_rate, max_discount_pct = excluded.max_discount_pct, is_active = true, service_code = excluded.service_code;
insert into public.catalog_packages (package_id, category, service_name, service_code, plan, plan_label, price, gst_rate, sort_order)
values ('LPP-NP', 'ADDON', 'Unpriced Add-on', 'AI_CALLING', 'ONE_TIME', 'One-time', null, 18, 3)
on conflict (package_id) do update set price = null, is_active = true, service_code = 'AI_CALLING';

select test.create_auth_user('lpp_tc', 'lpp.tc@amuwa.com', '{"full_name":"Pitch Telecaller"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
update public.profiles set sales_sub_role = 'TELECALLER' where id = test.id('lpp_tc');
create temp table lpp (k text primary key, v text);
grant all on lpp to authenticated;
create or replace function test.lpp_id() returns uuid language sql stable as $$ select v::uuid from lpp where k = 'lead' $$;
create or replace function test.lpp_tc_id() returns uuid language sql stable as $$ select v::uuid from lpp where k = 'tclead' $$;
create or replace function test.lpp_row(p_id uuid) returns public.customers language sql stable security definer set search_path = '' as $$ select c from public.customers c where id = p_id $$;
create or replace function test.lpp_n(p_sql text) returns bigint language plpgsql security definer set search_path = '' as $$ declare n bigint; begin execute p_sql into n; return n; end $$;
grant execute on function test.lpp_id(), test.lpp_tc_id(), test.lpp_row(uuid), test.lpp_n(text) to authenticated;

set role authenticated;
select test.login('lli_m1');
insert into lpp select 'lead', create_lead('{"name":"Pitch Lead","company":"Pitch Lead Co","phone":"9721400003","leadSource":"Referral"}', array['AI_CALLING'])::text;

-- ---------------------------------------------------------------- pitches
select test.check((lead_pitches_get(test.lpp_id()) ->> 'canAdd')::boolean and jsonb_array_length(lead_pitches_get(test.lpp_id()) -> 'items') = 0, 'a new lead has no pitches and its owner may add one');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"NOPE","stage":"PITCHED"}')$$, 'an unknown product is refused', 'Choose a product');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"PURCHASED"}')$$, 'PURCHASED cannot be typed by hand', 'recorded by the quotation');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"QUOTED"}')$$, 'nor QUOTED', 'recorded by the quotation');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"ACTIVATED"}')$$, 'nor ACTIVATED', 'recorded by the quotation');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"DECLINED"}')$$, 'a decline needs the reason', 'why the customer declined');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","packageId":"NOT-A-PACKAGE","stage":"PITCHED"}')$$, 'an unknown package is refused', 'does not belong');
select test.check(test.lpp_n('select count(*) from public.lead_pitches') = 0, 'nothing was saved by the refused ones');
select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","packageId":"LPP-1","stage":"PITCHED","notes":"Showed the monthly plan"}');
select test.check((test.lpp_row(test.lpp_id())).sales_stage = 'PITCH_IN_PROGRESS', 'a first pitch moves the lead to Pitch in progress');
select test.check((test.lpp_row(test.lpp_id())).lead_status = 'CONTACTED', 'and a New lead to Contacted');
select test.check(test.lpp_n($$select count(*) from public.customer_activities where customer_id = test.lpp_id() and type = 'PRODUCT_PITCHED'$$) = 1, 'the timeline has the pitch');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"PITCHED"}')$$, 'the same event twice within seconds is refused (double click)', 'just recorded');
select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"DECLINED","notes":"Too expensive for now"}');
select test.check((lead_pitches_get(test.lpp_id()) -> 'latest' -> 0 ->> 'stage') = 'DECLINED' and jsonb_array_length(lead_pitches_get(test.lpp_id()) -> 'items') = 2, 'the latest event per product and the full list (newest first)');

-- ---------------------------------------------------------------- prices: nothing the browser sends decides the numbers
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[]}')$$, 'a price needs a package', 'at least one package');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[{"quantity":1}]}')$$, 'every line needs a package', 'Choose a package');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[{"packageId":"LPP-NP","quantity":1}]}')$$, 'a package with no confirmed price cannot be priced', 'no confirmed price');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[{"packageId":"LPP-1","quantity":1,"discountPct":25}]}')$$, 'a discount above the package limit is refused', 'allowed');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"gstApplicable":"maybe","items":[{"packageId":"LPP-1","quantity":1}]}')$$, 'GST must be yes or no', 'GST applies');
select test.check((lead_price_version_add(test.lpp_id(), '{"gstApplicable":true,"items":[{"packageId":"LPP-1","quantity":2,"unitPrice":1,"gstRate":0,"total":5}]}', false) ->> 'total')::numeric = 2360,
  'the preview ignores a browser price, GST rate or total: 2 x 1000 + 18 % = 2360');
select test.check(test.lpp_n('select count(*) from public.lead_price_versions') = 0, 'a preview saves nothing');
select lead_price_version_add(test.lpp_id(), '{"gstApplicable":true,"items":[{"packageId":"LPP-1","quantity":2},{"packageId":"LPP-2","quantity":1}]}');
select test.check((lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'version') = '1' and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'total')::numeric = 12980
  and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'subtotal')::numeric = 11000 and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'taxTotal')::numeric = 1980, 'version 1: 11000 + 18 % GST = 12980 (worked out by the database)');
select test.check(not (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'needsApproval')::boolean, 'no discount: no approval needed');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[{"packageId":"LPP-1","quantity":1}]}')$$, 'a new version needs the reason for the change', 'why the price changed');
select lead_price_version_add(test.lpp_id(), '{"gstApplicable":true,"reason":"Customer asked for a discount","items":[{"packageId":"LPP-1","quantity":2,"discountPct":10}]}');
select test.check(jsonb_array_length(lead_price_versions_get(test.lpp_id()) -> 'items') = 2
  and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'version') = '2' and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'status') = 'CURRENT'
  and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 1 ->> 'status') = 'SUPERSEDED', 'version 2 is current and version 1 is superseded');
select test.check((lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'total')::numeric = 2124 and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'discountTotal')::numeric = 200
  and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'previousTotal')::numeric = 12980 and (lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'reason') = 'Customer asked for a discount',
  '10 % off 2000 = 1800 + 18 % = 2124, with the previous total and the reason');
select test.check((lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'needsApproval')::boolean, 'a discount marks the version as needing approval');
select test.check(test.lpp_n($$select count(*) from public.customer_activities where customer_id = test.lpp_id() and type = 'PRICE_VERSION'$$) = 2, 'both versions are on the timeline');
select test.check(test.lpp_n($$select count(*) from public.audit_logs where action = 'LEAD_PRICE_VERSION_ADDED' and entity_id = test.lpp_id()$$) = 2, 'and in the audit log');
select test.check(test.lpp_n($$select count(*) from public.lead_price_versions where customer_id = test.lpp_id() and status = 'CURRENT'$$) = 1, 'only one version is current');

-- ---------------------------------------------------------------- the catalogue price changing later does not rewrite a saved version
reset role;
update public.catalog_packages set price = 5000 where package_id = 'LPP-1';
set role authenticated;
select test.login('lli_m1');
select test.check((lead_price_versions_get(test.lpp_id()) -> 'items' -> 0 ->> 'total')::numeric = 2124, 'a saved version keeps its numbers when the catalogue price changes');
reset role;
update public.catalog_packages set price = 1000 where package_id = 'LPP-1';
set role authenticated;

-- ---------------------------------------------------------------- who may read or write
select test.login('sup_plain');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"PITCHED","notes":"not mine","packageId":"LPP-2"}')$$, 'a Support member cannot add a pitch', 'Customer not found');
select test.must_fail($$select lead_pitches_get(test.lpp_id())$$, 'nor read the pitches', 'Customer not found');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[{"packageId":"LPP-1","quantity":1}],"reason":"nope"}')$$, 'nor price the lead', 'Customer not found');
select test.must_fail($$select lead_price_versions_get(test.lpp_id())$$, 'nor read the prices', 'Customer not found');
select test.must_fail($$select * from lead_pitches$$, 'the pitch table cannot be read directly', 'permission denied');
select test.must_fail($$select * from lead_price_versions$$, 'nor the price table', 'permission denied');
select test.must_fail($$update lead_price_versions set total = 1$$, 'nor changed directly', 'permission denied');
select test.login('th_wab');
select test.check(jsonb_array_length(lead_price_versions_get(test.lpp_id()) -> 'items') = 2, 'the Team Lead of the owner reads the price versions');

-- ---------------------------------------------------------------- a Telecaller keeps the pitch record but not the price list
select test.login('lpp_tc');
insert into lpp select 'tclead', create_lead('{"name":"Tele Lead","company":"Tele Lead Co","phone":"9721400004","leadSource":"Referral"}', array['AI_CALLING'])::text;
select lead_pitch_add(test.lpp_tc_id(), '{"serviceCode":"AI_CALLING","stage":"PITCHED"}');
select test.check(jsonb_array_length(lead_pitches_get(test.lpp_tc_id()) -> 'items') = 1, 'a Telecaller can record a pitch');
select test.must_fail($$select lead_price_version_add(test.lpp_tc_id(), '{"items":[{"packageId":"LPP-1","quantity":1}]}')$$, 'but cannot price (the price list is closed to Telecallers)', 'cannot open the price list');
select test.check(not (lead_price_versions_get(test.lpp_tc_id()) ->> 'canView')::boolean and jsonb_array_length(lead_price_versions_get(test.lpp_tc_id()) -> 'items') = 0, 'and sees no prices');

-- ---------------------------------------------------------------- past the lead stage
reset role;
update public.customers set lifecycle_stage = 'CUSTOMER' where id = test.lpp_id();
set role authenticated;
select test.login('lli_m1');
select test.must_fail($$select lead_pitch_add(test.lpp_id(), '{"serviceCode":"AI_CALLING","stage":"PITCHED","notes":"after the sale"}')$$, 'a customer is not pitched to here', 'past that stage');
select test.must_fail($$select lead_price_version_add(test.lpp_id(), '{"items":[{"packageId":"LPP-1","quantity":1}],"reason":"after the sale"}')$$, 'nor priced here', 'past that stage');
select test.check(jsonb_array_length(lead_price_versions_get(test.lpp_id()) -> 'items') = 2 and not (lead_price_versions_get(test.lpp_id()) ->> 'canEdit')::boolean, 'but the history stays readable and canEdit is false');
\echo '   ok'
