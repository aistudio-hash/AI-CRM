-- =============================================================================
-- Inventory cart and web proposals (migrations 20270520000100 and 20270521000100). Runs after standard_quotations_test.sql (its departments, people and leads).
-- Catalogue: who may import / confirm prices, the recharge floor, prices from the catalogue never from the browser, pending prices block
-- finalising. Proposals: only the quotation's owner prepares / publishes / sends, publishing needs a final quotation + approved insights + a
-- theme, the public view shows the snapshot only, an answer binds to the exact version, expiry stops answers, a revision keeps the link,
-- WhatsApp requests are de-duplicated. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 150. Quotation cart and web proposals'
reset role;
-- this file walks through the migrations in their order: the catalogue starts as it was before the price list of 20270712000100
-- (that one has its own file, quotation_price_list_test.sql, which runs it again)
delete from catalog_packages where price_list = '2026-12';
delete from research_service_map where note like 'Price list of December 2026%';
\i supabase/migrations/20270520000100_quotation_cart_proposals.sql
\i supabase/migrations/20270520000100_quotation_cart_proposals.sql
\i supabase/migrations/20270521000100_quotation_cart_catalogue.sql
\i supabase/migrations/20270521000100_quotation_cart_catalogue.sql
\i supabase/migrations/20270522000100_standard_price_catalogue_seed.sql
\i supabase/migrations/20270522000100_standard_price_catalogue_seed.sql
-- the later migration redefines functions the two above set (proposal_publish, proposal_snapshot, ba_quote_calc): re-apply it last, twice
\i supabase/migrations/20270526000100_ba_quotation_price_edit.sql
\i supabase/migrations/20270526000100_ba_quotation_price_edit.sql
-- redefines proposal_whatsapp_request
\i supabase/migrations/20270718000100_quotation_whatsapp_resend.sql
\i supabase/migrations/20270718000100_quotation_whatsapp_resend.sql
grant execute on all functions in schema test to anon, authenticated, service_role;
set session_replication_role = replica;
delete from quotation_proposals where customer_id in (select id from customers where name like 'QP %');
delete from ba_quotations where customer_id in (select id from customers where name like 'QP %');
delete from customers where name like 'QP %';
delete from catalog_packages where package_id like 'QPT-%';
set session_replication_role = origin;
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, business_category, city)
values ('QP Jewel Lead', 'Ruby Jewellers', 'ruby@example.com', '+919811111101', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW', 'Jewellery', 'Pune'),
       ('QP Food Lead', 'Spice Route Restaurant', null, '+919811111102', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW', 'Restaurant', 'Nagpur');
create temp table qp (k text primary key, v text);
grant all on qp to authenticated, service_role;
grant usage on schema test to service_role;
create or replace function test.qp(p_k text) returns uuid language sql stable as $$ select v::uuid from qp where k = p_k $$;
create or replace function test.qptok() returns text language sql stable as $$ select v from qp where k = 'tok' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   the catalogue'
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select catalog_import('[{"packageId":"QPT-X","category":"ADDON","serviceName":"X","plan":"ONE_TIME"}]')$$, 'a Business Associate cannot import the catalogue', 'FORBIDDEN');
select test.login('sq_dh');
select test.check((catalog_import('[
  {"packageId":"QPT-A1","category":"AUTOMATION","serviceName":"Chatbot","plan":"MONTHLY","price":"2000","gstRate":"18","maxDiscountPct":"10"},
  {"packageId":"QPT-A2","category":"AUTOMATION","serviceName":"Chatbot","plan":"ANNUAL","price":""},
  {"packageId":"QPT-R1","category":"RECHARGE","serviceName":"Marketing recharge","plan":"RECHARGE","price":"5000","rechargeTier":"Tier 1","messageType":"Marketing","ratePerMessage":"0.25"},
  {"packageId":"QPT-F1","category":"RECHARGE","serviceName":"Recharge floor","plan":"RECHARGE","ratePerMessage":"0.16","purchasable":false,"policyNote":"Lowest rate, not sold"}
]'::jsonb) ->> 'added')::int = 4, 'the Sales Department Head imports four packages');
select test.must_fail($$select catalog_import('[{"packageId":"QPT-R2","category":"RECHARGE","serviceName":"Too cheap","plan":"RECHARGE","price":"100","ratePerMessage":"0.15"}]')$$, 'a rate below Rs 0.16 a message is refused', 'check');
select test.must_fail($$select catalog_package_set_price('QPT-F1', 100, 18, null)$$, 'the floor policy cannot be priced', 'pricing policy');
select test.login('sq_tc');
select test.must_fail($$select catalog_packages_list()$$, 'a Telecaller cannot open the catalogue', 'FORBIDDEN');
select test.login('sq_ba');
select test.check((select count(*) from jsonb_array_elements(catalog_packages_list() -> 'items') i where i ->> 'packageId' like 'QPT-%') = 4, 'a Business Associate reads the catalogue');

\echo '   cart lines: catalogue prices, discount limit, recharge, policy rows, pending prices'
insert into qp select 'q1', quotation_save(null, test.sq_lead('QP Jewel Lead'), jsonb_build_object('gstApplicable', true, 'validityDays', 15, 'paymentTerms', '50% advance, balance on go-live',
  'items', jsonb_build_array(jsonb_build_object('packageId', 'QPT-A1', 'quantity', 2, 'unitPrice', 1, 'discountPct', 0),
                             jsonb_build_object('packageId', 'QPT-R1', 'quantity', 1, 'unitPrice', 0)))) ->> 'id';
reset role;
select test.check((select (i ->> 'unitPrice')::numeric = 2000 and i ->> 'packageId' = 'QPT-A1' from ba_quotations q, jsonb_array_elements(q.items) i where q.id = test.qp('q1') and (i ->> 'position')::int = 1), 'the price is the catalogue''s, not the one the browser sent');
select test.check((select (i ->> 'messages')::numeric = 20000 and i ->> 'messageType' = 'Marketing' from ba_quotations q, jsonb_array_elements(q.items) i where q.id = test.qp('q1') and (i ->> 'position')::int = 2), 'a recharge line carries its rate, type and message count');
select test.check((select total = round((4000 + 5000) * 1.18, 2) from ba_quotations where id = test.qp('q1')), 'the totals are the database''s (GST included)');
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select quotation_save(test.qp('q1'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'QPT-A1', 'quantity', 1, 'discountPct', 15))))$$, 'a discount above the package limit is refused', 'FORBIDDEN');
select test.must_fail($$select quotation_save(test.qp('q1'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'QPT-F1', 'quantity', 1))))$$, 'the recharge floor cannot be put in a cart', 'pricing policy');
insert into qp select 'q2', quotation_save(null, test.sq_lead('QP Food Lead'), jsonb_build_object('validityDays', 10, 'paymentTerms', 'Advance',
  'items', jsonb_build_array(jsonb_build_object('packageId', 'QPT-A2', 'quantity', 1, 'unitPrice', 15000)))) ->> 'id';
select test.check((quotation_get(test.qp('q2')) -> 'priceFlags') @> '[{"kind":"PRICE_PENDING"}]', 'a package without a confirmed price saves as a draft, flagged PRICE_PENDING');
select test.must_fail($$select quotation_finalize_begin(test.qp('q2'))$$, 'and cannot be finalised', 'confirmed price');

\echo '   the price sheet (20270521000100): every package ID, only the prices the sheet fills, insight sections'
reset role;
select test.check((select count(*) = 108 and count(*) filter (where price is not null) = 3 and count(*) filter (where not purchasable) = 3
                     and count(*) filter (where category = 'RECHARGE') = 42
                   from catalog_packages where package_id ~ '^(WP|AI|AU|RCS|IG|SMS|BT|TP|IN|RP)-'), 'the sheet''s 108 package IDs are in the catalogue, 3 priced, 3 floor rows');
select test.check((select price = 2000 from catalog_packages where package_id = 'WP-API-A01') and (select price is null from catalog_packages where package_id = 'WP-CB-A01'), 'a filled price is kept; a blank one stays unpriced');
set role authenticated;
-- one company catalogue: two different quoting accounts see the same 108 packages, with no Department Head step
select test.login('sq_ba');
select test.check(jsonb_array_length(catalog_packages_list() -> 'items') >= 108 and not (catalog_packages_list() ->> 'canManage')::boolean, 'a Business Associate sees the whole standard catalogue');
select test.login('sq_tm');
select test.check((select count(*) >= 108 from jsonb_array_elements(catalog_packages_list() -> 'items') e where e ->> 'packageId' ~ '^(WP|AI|AU|RCS|IG|SMS|BT|TP|IN|RP)-'), 'a second quoting account sees the same catalogue');
select test.login('sq_ba');
insert into qp select 'q3', quotation_save(null, test.sq_lead('QP Food Lead'), jsonb_build_object('validityDays', 10, 'paymentTerms', 'Advance',
  'items', jsonb_build_array(jsonb_build_object('packageId', 'RP-03-C01', 'quantity', 1)))) ->> 'id';
select test.check((quotation_get(test.qp('q3')) -> 'priceFlags') @> '[{"kind":"PRICE_PENDING"}]', 'a recharge tier with no rate on the sheet (RP-03) is price-pending, not an error');
select test.must_fail($$select proposal_prepare(test.qp('q2'), '{"hidden":["notes"]}'::jsonb)$$, 'an unknown section cannot be hidden', 'Unknown insight section');
select proposal_prepare(test.qp('q2'), '{"overview":"Restaurant in Nagpur","weaknesses":["No menu on the website (checked)"],"competitors":["Nearby cafe"],"requirements":["Table booking on WhatsApp"],"hidden":["competitors"]}'::jsonb);
select test.check((select x -> 'preview' -> 'insights' ? 'weaknesses' and x -> 'preview' -> 'insights' ? 'requirements' and not (x -> 'preview' -> 'insights' ? 'competitors') and not (x -> 'preview' -> 'insights' ? 'hidden')
                   from proposal_get((proposal_for_quotation(test.qp('q2')) ->> 'id')::uuid) x), 'the client sees only the sections shown in the proposal');

\echo '   proposals: prepare, approve, publish (owner only)'
select test.check((select (x ->> 'lifecycle') = 'DRAFT' and (x ->> 'token') ~ '^[A-Za-z0-9_-]{32,}$' from proposal_prepare(test.qp('q1'),
  '{"overview":"Family jeweller in Pune","strengths":["4.6 stars on Google (cited)"],"opportunities":["No online booking seen on the website"],"competitors":[]}'::jsonb,
  '{"preset":"jewellery","primary":"#7A1F2B","accent":"#C9A227","background":"#FFFBF5","surface":"#FFFFFF","text":"#2A1A14","muted":"#6B5A50","font":"serif"}'::jsonb, 'PRESET') x), 'the owner prepares a draft proposal with a secret link');
insert into qp select 'p1', proposal_for_quotation(test.qp('q1')) ->> 'id';
select test.must_fail($$select proposal_publish(test.qp('p1'))$$, 'a draft quotation cannot be published', 'Finalise');
select quotation_finalize_begin(test.qp('q1'));
select quotation_finalize_record(test.qp('q1'), 'ba-documents', test.sq_pdf_path(test.qp('q1')), 'R2', 'r', 'e', 10);
select test.must_fail($$select proposal_prepare(test.qp('q1'), '{"strengths":["a","b","c","d","e","f","g"]}'::jsonb)$$, 'more than six points are refused', 'at most 6');
select test.login('sq_tm');
select test.must_fail($$select proposal_publish(test.qp('p1'))$$, 'another sales person cannot publish it', 'NOT_FOUND');
select test.login('sq_tc');
select test.must_fail($$select proposal_get(test.qp('p1'))$$, 'a Telecaller cannot see it', 'NOT_FOUND');
select test.login('sq_dh');
select test.check((proposal_get(test.qp('p1')) ->> 'quotationNo') is not null, 'the Department Head sees it');
select test.must_fail($$select proposal_publish(test.qp('p1'))$$, 'but only the owner publishes', 'FORBIDDEN');
select test.login('sq_ba');
select test.check((select x ->> 'state' = 'PUBLISHED' and (x ->> 'version')::int = 1 from proposal_publish(test.qp('p1')) x), 'the owner publishes version 1');
select test.check((select x ->> 'status' = 'SENT' and x -> 'sentChannels' = '["WEB"]' from quotation_get(test.qp('q1')) x), 'the quotation is marked sent on the web');
-- 20270526000100: publishing is the approval of the drafted insights (one click for the Business Associate)
select test.check((proposal_get(test.qp('p1')) ->> 'insightsApproved')::boolean, 'publishing approved the drafted insights itself');
reset role;
set role anon;
select test.must_fail($$select proposal_public_view('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')$$, 'the public functions are not open to anon', 'permission denied for function');
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select proposal_public_view('x')$$, 'nor to a signed-in user', 'permission denied');
select test.must_fail($$select * from quotation_proposals$$, 'the table is not readable directly', 'permission denied');

\echo '   the public link'
reset role;
insert into qp select 'tok', token from quotation_proposals where id = test.qp('p1') on conflict (k) do update set v = excluded.v;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select v ->> 'expired' = 'false' and v -> 'business' ->> 'name' = 'Ruby Jewellers' and (v -> 'investment' ->> 'total')::numeric = round(9000 * 1.18, 2)
                     and v -> 'theme' ->> 'preset' = 'jewellery' and v -> 'associate' ->> 'name' is not null from proposal_public_view(test.qptok()) v), 'the client sees business, theme, investment and the associate');
select test.check((select not (v::text ~* 'priceFlags|approval|maxDiscount|requirements|"notes"|serviceCode|packageId|ratePerMessage|email@|ruby@example') from proposal_public_view(test.qptok(), false) v), 'no internal fields or the client''s own contact details are exposed');
select test.check((select view_count = 1 from quotation_proposals where id = test.qp('p1')), 'a view is counted (a preview is not)');
select test.must_fail($$select proposal_public_view('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')$$, 'a guessed token finds nothing', 'NOT_FOUND');
select test.must_fail($$select proposal_public_respond(test.qptok(), 2, 'ACCEPTED')$$, 'an answer to another version is refused', 'updated');
select test.must_fail($$select proposal_public_respond(test.qptok(), 1, 'CHANGES_REQUESTED', null, '')$$, 'a change request needs a note', 'what you would like changed');
select test.check((proposal_public_respond(test.qptok(), 1, 'CHANGES_REQUESTED', 'Ravi', 'Please add a second chatbot') ->> 'response') = 'CHANGES_REQUESTED', 'the client asks for changes');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('sq_ba') and type = 'PROPOSAL_CHANGES_REQUESTED' and entity_id = test.qp('q1')), 'the Business Associate is notified');

\echo '   revise and republish: same link, new version; acceptance binds to it'
reset role;
set role authenticated;
select test.login('sq_ba');
insert into qp select 'q1r2', quotation_revise(test.qp('q1')) ->> 'id';
select quotation_save(test.qp('q1r2'), null, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'QPT-A1', 'quantity', 3))));
select quotation_finalize_begin(test.qp('q1r2'));
select quotation_finalize_record(test.qp('q1r2'), 'ba-documents', test.sq_pdf_path(test.qp('q1r2')), 'R2', 'r', 'e', 10);
select proposal_prepare(test.qp('q1r2'));
select test.check((select x ->> 'lifecycle' = 'PUBLISHED' and (x ->> 'version')::int = 2 and x ->> 'token' = test.qptok() from proposal_publish(test.qp('p1')) x), 'the revision is published as version 2 on the same link');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select (v ->> 'revision')::int = 2 and v ->> 'response' = 'NONE' from proposal_public_view(test.qptok(), false) v), 'the link shows revision 2 with no answer yet');
select test.must_fail($$select proposal_public_respond(test.qptok(), 1, 'ACCEPTED')$$, 'accepting the old version is refused', 'updated');
select test.check((proposal_public_respond(test.qptok(), 2, 'ACCEPTED', 'Ravi') ->> 'response') = 'ACCEPTED', 'the client accepts version 2');
reset role;
select test.check((select response_quotation_id = test.qp('q1r2') from quotation_proposals where id = test.qp('p1')), 'the acceptance is tied to the exact revision');
select test.check((select status = 'ACCEPTED' from ba_quotations where id = test.qp('q1r2')) and (select status = 'SENT' from ba_quotations where id = test.qp('q1')), 'only that revision is accepted');
select test.check((select count(*) = 2 from quotation_proposal_versions where proposal_id = test.qp('p1')), 'both versions are kept');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.must_fail($$select proposal_public_respond(test.qptok(), 2, 'ACCEPTED')$$, 'a second acceptance is refused', 'already accepted');

\echo '   WhatsApp: one message per version and number'
reset role;
set role authenticated;
select test.login('sq_ba');
select test.check((select a ->> 'id' = b ->> 'id' from (select proposal_whatsapp_request(test.qp('p1')) a) x, (select proposal_whatsapp_request(test.qp('p1')) b) y), 'two clicks queue one message');
select test.login('sq_tm');
select test.must_fail($$select proposal_whatsapp_request(test.qp('p1'))$$, 'another person cannot send it', 'NOT_FOUND');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select jsonb_array_length(proposal_whatsapp_claim(5, 'dry_run')) >= 1), 'the server claims it');
select test.check((select (proposal_whatsapp_finish(id, 'RETRY', 'busy') ->> 'status') = 'RETRY' from proposal_whatsapp_dispatches where proposal_id = test.qp('p1')), 'a busy provider is retried later');

\echo '   WhatsApp: a sent message is sent again only on purpose'
reset role;
set role authenticated;
select test.login('sq_ba');
select test.check((select proposal_whatsapp_request(test.qp('p1'), true) ->> 'status' = 'RETRY'), 'a message still on its way is not queued again');
reset role;
update proposal_whatsapp_dispatches set status = 'ACCEPTED', accepted_at = now(), provider_ref = 'wamid.1' where proposal_id = test.qp('p1');
set role authenticated;
select test.login('sq_ba');
select test.check((select proposal_whatsapp_request(test.qp('p1'), true) ->> 'status' = 'ACCEPTED'), 'a repeated click just after it was sent does not send it twice');
reset role;
update proposal_whatsapp_dispatches set accepted_at = now() - interval '2 minutes' where proposal_id = test.qp('p1');
set role authenticated;
select test.login('sq_ba');
select test.check((select proposal_whatsapp_request(test.qp('p1')) ->> 'status' = 'ACCEPTED'), 'without resend a sent message stays sent');
select test.login('sq_tm');
select test.must_fail($$select proposal_whatsapp_request(test.qp('p1'), true)$$, 'another person cannot send it again', 'NOT_FOUND');
select test.login('sq_ba');
select test.check((select proposal_whatsapp_request(test.qp('p1'), true) ->> 'status' = 'PENDING'), 'the owner sends it again on purpose');
reset role;
select test.check((select count(*) = 1 and bool_and(provider_ref is null and attempts = 0) from proposal_whatsapp_dispatches where proposal_id = test.qp('p1')), 'as the same message, ready for a new attempt');
update proposal_whatsapp_dispatches set created_at = now() - interval '2 hours' where proposal_id = test.qp('p1');
\i supabase/migrations/20270718000100_quotation_whatsapp_resend.sql
select test.check((select status = 'SKIPPED' from proposal_whatsapp_dispatches where proposal_id = test.qp('p1')), 'a link that waited for hours is closed, not sent by itself');

\echo '   delivery failed: the latest WhatsApp message failed and the link was not opened'
reset role;
set session_replication_role = replica;
update quotation_proposals set response = 'NONE', view_count = 0 where id = test.qp('p1');
update proposal_whatsapp_dispatches set status = 'FAILED' where proposal_id = test.qp('p1');
set session_replication_role = origin;
select test.check((select private.proposal_json(p) ->> 'state' = 'DELIVERY_FAILED' from quotation_proposals p where id = test.qp('p1')), 'the tracking shows Delivery failed');

\echo '   expiry: no answers after the quotation''s validity'
reset role;
set session_replication_role = replica;
update quotation_proposals set expires_at = now() - interval '1 minute', response = 'NONE' where id = test.qp('p1');
set session_replication_role = origin;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select v ->> 'expired' = 'true' and v -> 'investment' is null from proposal_public_view(test.qptok()) v), 'an expired link shows no investment');
select test.must_fail($$select proposal_public_respond(test.qptok(), 2, 'ACCEPTED')$$, 'an expired proposal takes no answer', 'expired');
reset role;
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select proposal_whatsapp_request(test.qp('p1'), true)$$, 'nor a new WhatsApp message', 'expired');
select test.check((select (proposal_get(test.qp('p1')) -> 'preview' ->> 'version')::int = 3 and proposal_get(test.qp('p1')) -> 'preview' -> 'investment' is not null), 'the owner previews what publishing would show');
reset role;

\echo '   offers: research-recommended packages the client may add (20270528000100)'
\i supabase/migrations/20270528000100_proposal_client_addons.sql
\i supabase/migrations/20270528000100_proposal_client_addons.sql
reset role;
set session_replication_role = replica;
update quotation_proposals set expires_at = now() + interval '5 days', response = 'NONE', response_version = null,
       contact_id = coalesce(contact_id, (select id from ba_contacts order by created_at limit 1)) where id = test.qp('p1');
set session_replication_role = origin;
insert into catalog_packages (package_id, category, service_name, service_code, plan, plan_label, price, gst_rate, sort_order)
values ('QPT-O1', 'AUTOMATION', 'Offer Bot', 'QPT_OFFER', 'MONTHLY', 'Monthly', 1000, 18, 1), ('QPT-O2', 'AUTOMATION', 'Offer Bot', 'QPT_OFFER', 'ANNUAL', 'Annual', 9000, 18, 2),
       ('QPT-O3', 'AUTOMATION', 'Retired Bot', 'QPT_GONE', 'MONTHLY', 'Monthly', 500, 18, 1)
on conflict (package_id) do update set price = excluded.price, is_active = true;
insert into ba_research_reports (contact_id, report) select contact_id, '{"recommendations":[
  {"serviceCode":"QPT_OFFER","serviceName":"Offer Bot","problem":"Missed customer enquiries","benefit":"Replies at once"},
  {"serviceCode":"QPT_OFFER","serviceName":"Offer Bot","problem":"A second problem for the same service"},
  {"serviceCode":"QPT_GONE","serviceName":"Retired Bot","problem":"Manual follow-ups","benefit":"Follow-ups go out by themselves"},
  {"serviceCode":"QPT_NONE","serviceName":"Not in the catalogue","problem":"No approved package"}]}'::jsonb from quotation_proposals where id = test.qp('p1');
select test.check((select jsonb_array_length(o) = 2 and o -> 0 ->> 'packageId' = 'QPT-O1' and (o -> 0 ->> 'price')::numeric = 1000 and o -> 0 ->> 'challenge' = 'Missed customer enquiries'
                     and (o -> 0 ->> 'key')::int = 1 and o -> 1 ->> 'packageId' = 'QPT-O3'
                   from (select private.proposal_offers(p, q) o from quotation_proposals p join ba_quotations q on q.id = p.published_quotation_id where p.id = test.qp('p1')) x),
  'offers: one primary priced package per recommended service, never a service with no approved package');
-- the published version carries the offers (as publishing would have written them)
update quotation_proposal_versions v set snapshot = v.snapshot || jsonb_build_object('offers', private.proposal_offers(p, q))
  from quotation_proposals p, ba_quotations q where v.proposal_id = p.id and p.id = test.qp('p1') and v.version = p.version and q.id = v.quotation_id;
update catalog_packages set is_active = false where package_id = 'QPT-O3';
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select jsonb_array_length(v -> 'offers') = 2 and not (v::text ~* 'serviceCode|packageId|QPT-O') from proposal_public_view(test.qptok(), false) v), 'the client sees the offers without package or service codes');
select test.must_fail($$select proposal_public_answer(test.qptok(), 2, 'ACCEPTED', null, null, '{1,1}')$$, 'an extra service is chosen once', 'once');
select test.must_fail($$select proposal_public_answer(test.qptok(), 2, 'ACCEPTED', null, null, '{9}')$$, 'an offer that does not exist is refused', 'no longer available');
select test.must_fail($$select proposal_public_answer(test.qptok(), 2, 'ACCEPTED', null, null, '{2}')$$, 'a package withdrawn from the catalogue since publishing is refused', 'no longer available');
select test.must_fail($$select proposal_public_answer(test.qptok(), 2, 'ACCEPTED', null, null, null, 5000)$$, 'an expected price goes with a negotiation only', 'expect');
select test.check((proposal_public_answer(test.qptok(), 2, 'CHANGES_REQUESTED', 'Ravi', 'Can you do better?', '{1}', 5000) ->> 'response') = 'CHANGES_REQUESTED', 'the client negotiates with an extra service and an expected price');
reset role;
select test.check((select addons -> 0 ->> 'service' = 'Offer Bot' and addons_total = round(1000 * 1.18, 2) and expected_price = 5000 and note ~ 'Services added by the client: Offer Bot' and note ~ 'Expected price: Rs 5000.00'
                   from quotation_proposal_responses where proposal_id = test.qp('p1') order by created_at desc limit 1), 'the choice, its server-priced total and the expected price are stored with the answer');
select test.check((select response_note ~ 'Offer Bot' from quotation_proposals where id = test.qp('p1')), 'the Business Associate is told what was added (the existing answer and notification)');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((proposal_public_answer(test.qptok(), 2, 'ACCEPTED', 'Ravi', null, '{1}') ->> 'addonsTotal')::numeric = 1180, 'the client accepts with the extra service');
reset role;
select test.check((select status = 'ACCEPTED' from ba_quotations where id = test.qp('q1r2')) and not exists (select 1 from information_schema.columns where table_name = 'quotation_proposal_responses' and column_name ~ 'paid'), 'acceptance is not a payment');
set role anon;
select test.must_fail($$select proposal_public_answer('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 1, 'ACCEPTED')$$, 'the answer function is not open to anon', 'permission denied for function');
reset role;

\echo '   offers: catalogue services the quotation does not have yet (20270530000100, 20270531000100)'
\i supabase/migrations/20270530000100_proposal_catalogue_recommendations.sql
\i supabase/migrations/20270530000100_proposal_catalogue_recommendations.sql
\i supabase/migrations/20270531000100_proposal_research_link.sql
\i supabase/migrations/20270531000100_proposal_research_link.sql
reset role;
insert into catalog_packages (package_id, category, service_name, plan, plan_label, price, gst_rate, sort_order)
values ('QPT-T1', 'ADDON', 'Template Approval – per template', 'MONTHLY', 'Monthly', 1000, 18, -2), ('QPT-T2', 'ADDON', 'Template Approval – per template', 'ANNUAL', 'Annual', 9000, 18, -1)
on conflict (package_id) do update set price = excluded.price, is_active = true;
update catalog_packages set price = null where service_name like 'WhatsApp API Registration%';
create or replace function test.qpt_offers(p_items jsonb) returns jsonb language sql as $f$
  select private.proposal_offers(p, jsonb_populate_record(q, jsonb_build_object('items', p_items)))
    from quotation_proposals p join ba_quotations q on q.id = p.published_quotation_id where p.id = test.qp('p1') $f$;
select test.check((select count(*) = 1 and bool_and(t ->> 'packageId' = 'QPT-T1' and (t ->> 'price')::numeric = 1000 and t ->> 'included' = 'false' and length(t ->> 'benefit') > 10
                     and (t ->> 'key')::int > 1) and min(o -> 0 ->> 'packageId') = 'QPT-O1'
                   from test.qpt_offers('[{"name":"WhatsApp API Panel"}]') o, jsonb_array_elements(o) t where t ->> 'service' ~ '^Template Approval'),
  'offers: after the research, a priced companion of a quoted WhatsApp service is offered once, with its reason');
select test.check((select not (o::text ~ 'Template Approval|WhatsApp API Registration') from test.qpt_offers('[{"name":"WhatsApp API + Template Approval"}]') o),
  'offers: never a service already in the quotation, nor one without a confirmed price');
select test.check((select not (o::text ~ 'Template Approval') from test.qpt_offers('[{"name":"Offer Bot"}]') o), 'offers: no WhatsApp companion without a quoted WhatsApp service');
-- a research recommendation whose code the catalogue does not carry still finds its priced package by service name
update ba_research_reports set report = jsonb_set(report, '{recommendations}', report -> 'recommendations' || '[{"serviceCode":"QPT_NAMED","serviceName":"Template Approval","problem":"Slow template approvals","benefit":"Approved faster"}]'::jsonb)
 where id = (select id from ba_research_reports where contact_id = (select contact_id from quotation_proposals where id = test.qp('p1')) order by created_at desc limit 1);
select test.check((select count(*) = 1 and bool_and(t ->> 'challenge' = 'Slow template approvals' and t ->> 'packageId' = 'QPT-T1')
                   from test.qpt_offers('[{"name":"Offer Bot"}]') o, jsonb_array_elements(o) t where t ->> 'service' ~ '^Template Approval'),
  'offers: a research challenge gets its catalogue package by name, once (not again as a companion)');

\echo '   offers: new services only, never one already quoted, by service and not by package (20270601000100)'
\i supabase/migrations/20270601000100_proposal_new_services_only.sql
\i supabase/migrations/20270601000100_proposal_new_services_only.sql
reset role;
insert into catalog_packages (package_id, category, service_name, plan, plan_label, price, gst_rate, sort_order)
values ('QPT-C1', 'ADDON', 'CRM Integration', 'ONE_TIME', 'One-time', 50000, 18, -3), ('QPT-P1', 'CHANNEL', 'WhatsApp API Panel', 'MONTHLY', 'Monthly', 2000, 18, -5),
       ('QPT-P2', 'CHANNEL', 'WhatsApp API Panel', 'ANNUAL', 'Annual (Yearly)', 12000, 18, -4)
on conflict (package_id) do update set price = excluded.price, is_active = true, purchasable = true;
update ba_research_reports set report = jsonb_set(report, '{recommendations}', report -> 'recommendations' || '[{"serviceCode":"QPT_CRM","serviceName":"CRM Integration","problem":"Client details kept in notebooks","benefit":"Every client in one place"},{"serviceCode":"QPT_PANEL","serviceName":"WhatsApp API Panel","problem":"Missed customer enquiries","benefit":"Answer every enquiry on WhatsApp"}]'::jsonb)
 where id = (select id from ba_research_reports where contact_id = (select contact_id from quotation_proposals where id = test.qp('p1')) order by created_at desc limit 1);
select test.check((select count(*) filter (where t ->> 'service' = 'CRM Integration') = 0
                      and count(*) filter (where t ->> 'service' = 'WhatsApp API Panel' and t ->> 'challenge' = 'Missed customer enquiries' and (t ->> 'price')::numeric = 2000) = 1
                   from test.qpt_offers('[{"packageId":"QPT-C1","name":"CRM Integration","serviceCode":null}]') o, jsonb_array_elements(o) t),
  'offers: a quotation with CRM Integration is never offered CRM Integration again; the research problem gets a new service (WhatsApp API Panel, priced)');
select test.check((select count(*) filter (where t ->> 'service' = 'CRM Integration' and t ->> 'challenge' = 'Client details kept in notebooks') = 1
                   from test.qpt_offers('[{"name":"Offer Bot"}]') o, jsonb_array_elements(o) t),
  'offers: CRM Integration is offered for its research problem when the quotation does not have it');
select test.check((select count(*) filter (where t ->> 'service' ~* '^whatsapp api panel') = 0
                   from test.qpt_offers('[{"packageId":"QPT-P1","name":"WhatsApp API Panel"}]') o, jsonb_array_elements(o) t),
  'offers: a quoted WhatsApp API Panel (Monthly) is never offered again in another duration (Annual), from the research or the catalogue');
select test.check((select count(*) filter (where t ->> 'service' ~* '^whatsapp api panel') = 0
                   from test.qpt_offers('[{"name":"WhatsApp API Panel – Semi-Annual"}]') o, jsonb_array_elements(o) t),
  'offers: a quoted line without a package is matched by its service name too');
select test.check((select coalesce(bool_and((t ->> 'included')::boolean = false and t ->> 'price' is not null), true)
                   from test.qpt_offers('[{"packageId":"QPT-C1","name":"CRM Integration"}]') o, jsonb_array_elements(o) t),
  'offers: every offer is a new, priced service (nothing from the quotation itself, nothing marked included)');
drop function test.qpt_offers(jsonb);

\echo '   offers: research problems the Business Associate prices, on the seeded catalogue (20270602000100)'
\i supabase/migrations/20270602000100_proposal_recommendation_pricing.sql
\i supabase/migrations/20270602000100_proposal_recommendation_pricing.sql
reset role;
-- the seeded catalogue as it is on the servers: only the WhatsApp API Panel has a standard price; no test package is left
update catalog_packages set is_active = false where package_id like 'QPT-%';
update catalog_packages set price = null where package_id not in ('WP-API-A01', 'WP-API-A02', 'WP-API-A03') and category <> 'RECHARGE';
update catalog_packages set price = 2000 where package_id = 'WP-API-A01';
-- real research codes from server/ba/researchRecommend.ts, and one the service catalogue does not carry
update ba_research_reports set report = jsonb_build_object('recommendations', '[
  {"serviceCode":"AI_WEBSITE","serviceName":"AI Website","problem":"Customers who search for the business find no page of its own","benefit":"A place to see services and send an inquiry"},
  {"serviceCode":"WHATSAPP_API","serviceName":"WhatsApp API","problem":"No WhatsApp contact option on the website","benefit":"Inquiries on a channel customers already open"},
  {"serviceCode":"AI_CALLING","serviceName":"AI Calling","problem":"Questions outside working hours wait for a reply"},
  {"serviceCode":"QPT_NONE","serviceName":"Not sold by Amuwa","problem":"A problem with no catalogue product"}]'::jsonb)
 where id = (select id from ba_research_reports where contact_id = (select contact_id from quotation_proposals where id = test.qp('p1')) order by created_at desc limit 1);
create or replace function test.qpt_offers(p_items jsonb) returns jsonb language sql as $f$
  select private.proposal_offers(p, jsonb_populate_record(q, jsonb_build_object('items', p_items)))
    from quotation_proposals p join ba_quotations q on q.id = p.quotation_id where p.id = test.qp('p1') $f$;
select test.check((select count(*) filter (where t ->> 'service' = 'AI Website' and t ->> 'status' = 'REQUEST_PRICE' and t ->> 'price' is null
                                                 and t ->> 'challenge' ~ 'no page of its own') = 1
                      and count(*) filter (where t ->> 'service' ~* '^whatsapp api( panel)?$') = 0
                      and count(*) filter (where t ->> 'challenge' = 'A problem with no catalogue product' and t ->> 'status' = 'NO_PRODUCT') = 1
                   from test.qpt_offers('[{"packageId":"WP-API-A01","name":"WhatsApp API Panel"}]') o, jsonb_array_elements(o) t),
  'offers: an unpriced research service is shown as Request Price, a problem with no product is still shown, the quoted panel is never offered');
select test.check((select count(*) filter (where t ->> 'service' = 'WhatsApp API Panel' and t ->> 'status' = 'PRICED' and (t ->> 'price')::numeric = 2000
                                                 and t ->> 'challenge' = 'No WhatsApp contact option on the website') = 1
                   from test.qpt_offers('[{"name":"AI QR"}]') o, jsonb_array_elements(o) t),
  'offers: the central map sells the research''s WhatsApp API as the WhatsApp API Panel at its standard price');
select test.check((select count(*) filter (where t ->> 'service' ~* 'booking|appointo') = 0 from test.qpt_offers('[{"name":"AI QR"}]') o, jsonb_array_elements(o) t),
  'offers: nothing is invented: no booking service for a business the research and industry do not point to');
select test.login('sq_ba');
select test.check((select jsonb_array_length(proposal_recommendations(test.qp('p1'))) > 0), 'the Business Associate reads the recommendations of the proposal');
select test.must_fail($$select proposal_set_recommendations(test.qp('p1'), '[{"ref":"AI_WEBSITE","price":-5}]')$$, 'a selling price must be above 0', 'selling price');
select test.must_fail($$select proposal_set_recommendations(test.qp('p1'), '[{"ref":"QPT_NONE","price":500}]')$$, 'a problem with no product cannot be priced', 'no catalogue product');
select test.must_fail($$select proposal_set_recommendations(test.qp('p1'), '[{"ref":"NOT_SUGGESTED","price":500}]')$$, 'only a suggested recommendation is priced', 'no longer suggested');
select test.check((select x ->> 'status' = 'PRICED' and (x ->> 'price')::numeric = 15000 and x ->> 'priceSource' = 'ASSOCIATE'
                   from jsonb_array_elements(proposal_set_recommendations(test.qp('p1'), '[{"ref":"AI_WEBSITE","include":true,"price":15000},{"ref":"AI_CALLING","include":false}]')) x
                   where x ->> 'ref' = 'AI_WEBSITE'), 'the Business Associate sets the selling price of a service without a standard price, with no approval step');
reset role;
select test.check((select exists (select 1 from audit_logs where action = 'PROPOSAL_RECOMMENDATIONS_PRICED')), 'the selling price is audited');
select test.check((select not exists (select 1 from catalog_packages where price is not null and package_id not in ('WP-API-A01', 'WP-API-A02', 'WP-API-A03') and category <> 'RECHARGE')),
  'the catalogue itself is never changed by a recommendation price');
select test.check((select count(*) filter (where t ->> 'service' = 'AI Website' and t ->> 'status' = 'PRICED' and (t ->> 'price')::numeric = 15000) = 1
                      and count(*) filter (where t ->> 'service' = 'AI Calling') = 0
                   from test.qpt_offers('[{"packageId":"WP-API-A01","name":"WhatsApp API Panel"}]') o, jsonb_array_elements(o) t),
  'offers: the client gets the BA''s selling price; a recommendation the BA leaves out is not shown');
select test.login('sq_tm');
select test.must_fail($$select proposal_set_recommendations(test.qp('p1'), '[{"ref":"AI_WEBSITE","price":1}]')$$, 'nobody else sets the selling price', 'NOT_FOUND|FORBIDDEN');
reset role;
-- publish for real: the BA's priced recommendation reaches the client, who adds it to the quotation
set session_replication_role = replica;
update ba_quotations set status = 'FINAL', valid_until = (now() at time zone 'Asia/Kolkata')::date + 10,
       items = '[{"position":1,"packageId":"WP-API-A01","name":"WhatsApp API Panel","serviceCode":"PKG_WP_API_A01","quantity":1,"unitPrice":2000,"discountPct":0,"gstRate":18,"amount":2000,"discount":0,"taxable":2000,"gst":360,"total":2360}]'::jsonb
 where id = (select quotation_id from quotation_proposals where id = test.qp('p1'));
update quotation_proposals set response = 'NONE', response_version = null where id = test.qp('p1');
set session_replication_role = origin;
select test.login('sq_ba');
select test.check((select (x ->> 'version')::int > 0 from proposal_publish(test.qp('p1')) x), 'the Business Associate publishes the proposal with the priced recommendation');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select count(*) filter (where o ->> 'service' = 'AI Website' and o ->> 'status' = 'PRICED' and (o ->> 'price')::numeric = 15000) = 1
                      and count(*) filter (where o ->> 'status' = 'NO_PRODUCT') = 1 and bool_and(not (v::text ~ 'serviceCode|packageId'))
                   from proposal_public_view(test.qptok(), false) v, jsonb_array_elements(v -> 'offers') o),
  'the client sees the priced recommendation and the unpriced problem, without internal codes');
select test.must_fail(format($$select proposal_public_answer(test.qptok(), %s, 'ACCEPTED', null, null, array[%s])$$,
                      (select version from quotation_proposals where id = test.qp('p1')),
                      (select o ->> 'key' from quotation_proposal_versions v join quotation_proposals p on p.id = v.proposal_id and v.version = p.version, jsonb_array_elements(v.snapshot -> 'offers') o
                        where p.id = test.qp('p1') and o ->> 'status' = 'NO_PRODUCT')),
  'a recommendation without a price cannot be added to the cart', 'no longer available');
select test.check((select (proposal_public_answer(test.qptok(), p.version, 'ACCEPTED', 'Ravi', null,
                     array[(select (o ->> 'key')::int from quotation_proposal_versions v, jsonb_array_elements(v.snapshot -> 'offers') o
                             where v.proposal_id = p.id and v.version = p.version and o ->> 'service' = 'AI Website')]) ->> 'addonsTotal')::numeric = 17700
                   from quotation_proposals p where p.id = test.qp('p1')),
  'the client adds the BA-priced service and accepts (Rs 15,000 + 18 % GST, priced by the server)');
reset role;
select test.check((select addons -> 0 ->> 'service' = 'AI Website' and addons -> 0 ->> 'serviceCode' = 'AI_WEBSITE' and note ~ 'Services added by the client: AI Website'
                   from quotation_proposal_responses where proposal_id = test.qp('p1') order by created_at desc limit 1), 'the Business Associate is told which service the client added');
update catalog_packages set price = 1000 where package_id = (select package_id from catalog_packages where service_name like 'Template Approval%' and is_active order by sort_order limit 1);
select test.login('sq_ba');
select test.must_fail(format($$select proposal_set_recommendations(test.qp('p1'), '[{"ref":"%s","price":999}]')$$,
                      (select x ->> 'ref' from jsonb_array_elements(proposal_recommendations(test.qp('p1'))) x where x ->> 'service' like 'Template Approval%')),
  'a selling price below the standard price is refused (a discount has its own approval)', 'below its standard price');
reset role;
update catalog_packages set price = null where service_name like 'Template Approval%';
drop function test.qpt_offers(jsonb);

\echo '   offers: default recommendations by industry, with or without research (20270604000100)'
\i supabase/migrations/20270604000100_proposal_industry_recommendations.sql
\i supabase/migrations/20270604000100_proposal_industry_recommendations.sql
create or replace function test.qpt_offers(p_items jsonb) returns jsonb language sql as $f$
  select private.proposal_offers(p, jsonb_populate_record(q, jsonb_build_object('items', p_items)))
    from quotation_proposals p join ba_quotations q on q.id = p.quotation_id where p.id = test.qp('p1') $f$;
-- a jeweller (Ruby Jewellers) with no research at all: the industry defaults are still offered, as growth opportunities (no problem invented)
update ba_research_reports set report = '{}'::jsonb where contact_id = (select contact_id from quotation_proposals where id = test.qp('p1'));
select test.check((select count(*) filter (where t ->> 'service' = 'AIQR') = 1 and count(*) filter (where t ->> 'service' = 'Gold Rate Automation') = 1
                      and count(*) filter (where t ->> 'service' = 'WhatsApp Chatbot') = 1
                      and bool_and(coalesce(t ->> 'challenge', '') = '' and t ->> 'status' in ('PRICED', 'REQUEST_PRICE'))
                   from test.qpt_offers('[{"packageId":"WP-API-A01","name":"WhatsApp API Panel"}]') o, jsonb_array_elements(o) t),
  'offers: a jeweller without research gets AIQR, Gold Rate Automation and WhatsApp Chatbot, with no research problem invented');
select test.check((select count(*) filter (where t ->> 'service' ~* '^(aiqr|whatsapp chatbot)') = 0
                   from test.qpt_offers('[{"name":"AI QR"},{"name":"WhatsApp Chatbot"}]') o, jsonb_array_elements(o) t),
  'offers: a service already in the quotation is never recommended (AI QR written with a space too)');
select test.check((select count(*) filter (where t ->> 'service' ~* '^(booking automation|lead calling automation|petpooja)') = 0
                   from test.qpt_offers('[]') o, jsonb_array_elements(o) t),
  'offers: no default of another industry for a jeweller');
select test.check((select count(*) filter (where t ->> 'price' is not null) = 0 from test.qpt_offers('[]') o, jsonb_array_elements(o) t
                    where t ->> 'service' in ('AIQR', 'Gold Rate Automation')),
  'offers: no price is invented for a package without a standard price (Request Price until the BA prices it)');
select test.login('sq_ba');
select test.check((select x ->> 'status' = 'PRICED' and (x ->> 'price')::numeric = 4000 and x ->> 'source' = 'CATALOGUE'
                   from jsonb_array_elements(proposal_set_recommendations(test.qp('p1'),
                          format('[{"ref":"%s","price":4000}]', (select x ->> 'ref' from jsonb_array_elements(proposal_recommendations(test.qp('p1'))) x where x ->> 'service' = 'AIQR'))::jsonb)) x
                   where x ->> 'service' = 'AIQR'), 'the Business Associate prices an industry default before publishing');
reset role;
-- the restaurant's quotation context: Petpooja, AIQR and the chatbot (the industry comes from the customer)
select test.check((select count(*) filter (where t ->> 'service' ~* '^petpooja') = 1 and count(*) filter (where t ->> 'service' = 'AIQR') = 1
                   from quotation_proposals p, ba_quotations q, customers c,
                        jsonb_array_elements(private.proposal_offers(p, jsonb_populate_record(q, jsonb_build_object('customer_id', c.id, 'items', '[]'::jsonb)))) t
                   where p.id = test.qp('p1') and q.id = p.quotation_id and c.company = 'Spice Route Restaurant'),
  'offers: a restaurant gets Petpooja Integration and AIQR by default');
drop function test.qpt_offers(jsonb);

\echo '   the client page reads the live recommendations when its version was published without any (20270604000200)'
\i supabase/migrations/20270604000200_proposal_live_offers.sql
\i supabase/migrations/20270604000200_proposal_live_offers.sql
-- the Cake of The Day case: published before any recommendation existed, never published again
update quotation_proposal_versions v set snapshot = v.snapshot || '{"offers":[]}'::jsonb
  from quotation_proposals p where p.id = test.qp('p1') and v.proposal_id = p.id and v.version = p.version;
set session_replication_role = replica;
update quotation_proposals set response = 'NONE', response_version = null where id = test.qp('p1');
set session_replication_role = origin;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select count(*) filter (where o ->> 'service' = 'AIQR' and o ->> 'status' = 'PRICED' and (o ->> 'price')::numeric = 4000) = 1
                      and count(*) filter (where o ->> 'service' = 'Gold Rate Automation' and o ->> 'status' = 'REQUEST_PRICE') = 1
                      and bool_and(not (o::text ~ 'serviceCode|packageId'))
                   from proposal_public_view(test.qptok(), false) v, jsonb_array_elements(v -> 'offers') o),
  'a version published with no offers shows the live defaults, at the BA''s selling price, without a re-publish');
select test.check((select (proposal_public_answer(test.qptok(), p.version, 'ACCEPTED', 'Ravi', null,
                     array[(select (o ->> 'key')::int from jsonb_array_elements(proposal_public_view(test.qptok(), false) -> 'offers') o where o ->> 'service' = 'AIQR')]) ->> 'addonsTotal')::numeric = 4720
                   from quotation_proposals p where p.id = test.qp('p1')),
  'the client adds a live default to the quotation and accepts (Rs 4,000 + 18 % GST, priced by the server)');
reset role;

\echo '   the offer: the BA sets it within the approved discount limits, the server applies it until its deadline (20270604000300)'
\i supabase/migrations/20270604000300_proposal_offer.sql
\i supabase/migrations/20270604000300_proposal_offer.sql
\i supabase/migrations/20270604000400_proposal_auto_offer.sql
\i supabase/migrations/20270604000400_proposal_auto_offer.sql
set session_replication_role = replica;
update ba_quotations set total = 2360, subtotal = 2000, tax_total = 360, gst_applicable = true where id = (select quotation_id from quotation_proposals where id = test.qp('p1'));
update quotation_proposals set response = 'NONE', response_version = null, expires_at = now() + interval '10 days' where id = test.qp('p1');
set session_replication_role = origin;
update catalog_packages set max_discount_pct = null where package_id = 'WP-API-A01';
select test.check((select jsonb_array_length(private.proposal_offers(p, q)) <= 4 from quotation_proposals p join ba_quotations q on q.id = p.quotation_id where p.id = test.qp('p1')),
  'the client page shows at most 4 recommendations');
select test.login('sq_ba');
select test.must_fail($$select proposal_set_offer(test.qp('p1'), 15, now() + interval '2 days')$$, 'without an approved limit an offer is allowed up to 10 % only (20270604000400)', 'approved discount limit');
reset role;
update catalog_packages set max_discount_pct = 5 where package_id = 'WP-API-A01';
select test.login('sq_ba');
select test.must_fail($$select proposal_set_offer(test.qp('p1'), 10, now() + interval '2 days')$$, 'an approved limit below the offer still applies', 'approved discount limit');
reset role;
update catalog_packages set max_discount_pct = 10 where package_id = 'WP-API-A01';
select test.login('sq_ba');
select test.must_fail($$select proposal_set_offer(test.qp('p1'), 15, now() + interval '2 days')$$, 'an offer above the approved limit is refused', 'approved discount limit');
select test.must_fail($$select proposal_set_offer(test.qp('p1'), 10, now() - interval '1 hour')$$, 'the deadline must be in the future', 'deadline in the future');
select test.must_fail($$select proposal_set_offer(test.qp('p1'), 10, now() + interval '30 days')$$, 'the offer cannot outlast the proposal', 'beyond the proposal');
select test.check((select (x ->> 'pct')::numeric = 10 and (x ->> 'eligibleLines')::int = 1 from proposal_set_offer(test.qp('p1'), 10, now() + interval '2 days') x),
  'the Business Associate sets a 10 % offer within the approved limit');
select test.login('sq_tm');
select test.must_fail($$select proposal_set_offer(test.qp('p1'), 5, now() + interval '2 days')$$, 'nobody else sets the offer', 'NOT_FOUND|FORBIDDEN');
reset role;
select test.check((select exists (select 1 from audit_logs where action = 'PROPOSAL_OFFER_SET')), 'the offer is audited');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select (v -> 'offer' ->> 'pct')::numeric = 10 and v -> 'offer' -> 'lines' = '[true]'::jsonb
                      and coalesce(bool_and((o ->> 'offerEligible')::boolean) filter (where o ->> 'price' is not null), true)
                   from proposal_public_view(test.qptok(), false) v left join lateral jsonb_array_elements(v -> 'offers') o on true group by v),
  'the client sees the live offer on the quoted line and on every priced recommendation');
select test.check((select (r ->> 'offerDiscount')::numeric = 200 and (r ->> 'payableTotal')::numeric = 2124
                   from quotation_proposals p, proposal_public_answer(test.qptok(), p.version, 'ACCEPTED', 'Ravi', null, null) r where p.id = test.qp('p1')),
  'accepting applies the offer on the server: Rs 2,000 less 10 % = Rs 1,800 + 18 % GST = Rs 2,124');
reset role;
select test.check((select offer_pct = 10 and offer_discount = 200 and payable_total = 2124 and note ~ 'Offer: 10 %'
                   from quotation_proposal_responses where proposal_id = test.qp('p1') order by created_at desc limit 1), 'the Business Associate is told the offer and the payable amount');
set session_replication_role = replica;
update quotation_proposals set response = 'NONE', response_version = null, offer_until = now() - interval '1 minute' where id = test.qp('p1');
set session_replication_role = origin;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select v -> 'offer' = 'null'::jsonb or not (v ? 'offer') from proposal_public_view(test.qptok(), false) v), 'after its deadline the client sees no offer');
select test.check((select (r ->> 'offerDiscount')::numeric = 0 and (r ->> 'payableTotal')::numeric = 2360
                   from quotation_proposals p, proposal_public_answer(test.qptok(), p.version, 'ACCEPTED', 'Ravi', null, null) r where p.id = test.qp('p1')),
  'after its deadline the server applies no offer, whatever the browser shows');
reset role;
select test.login('sq_ba');
select test.check((select x ->> 'pct' is null from proposal_set_offer(test.qp('p1'), 0, null) x), 'the Business Associate removes the offer');
reset role;
update catalog_packages set max_discount_pct = null where package_id = 'WP-API-A01';

\echo '   the automatic offer: a random 5-10 % on the client''s first visit, valid to the third day, once per proposal (20270604000400)'
set session_replication_role = replica;
update quotation_proposals set offer_pct = null, offer_until = null, offer_decided = false, response = 'NONE', response_version = null where id = test.qp('p1');
set session_replication_role = origin;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select v -> 'offer' = 'null'::jsonb or not (v ? 'offer') from proposal_public_view(test.qptok(), false) v), 'the Business Associate''s preview does not start the offer');
select test.check((select (v -> 'offer' ->> 'pct')::numeric between 5 and 10 and (v -> 'offer' ->> 'pct')::numeric = round((v -> 'offer' ->> 'pct')::numeric)
                      and (v -> 'offer' ->> 'until')::timestamptz > now() + interval '2 days' and (v -> 'offer' ->> 'until')::timestamptz < now() + interval '4 days'
                      and v -> 'offer' -> 'lines' = '[true]'::jsonb
                   from proposal_public_view(test.qptok(), true) v),
  'the client''s first visit starts a whole 5-10 % offer on every product until the end of the third day');
select test.check((select (a -> 'offer' ->> 'pct') = (b -> 'offer' ->> 'pct') from proposal_public_view(test.qptok(), true) a, proposal_public_view(test.qptok(), true) b),
  'the same offer on every later visit');
select test.check((select (r ->> 'offerDiscount')::numeric > 0 and (r ->> 'payableTotal')::numeric < 2360
                   from quotation_proposals p, proposal_public_answer(test.qptok(), p.version, 'ACCEPTED', 'Ravi', null, null) r where p.id = test.qp('p1')),
  'the server applies the automatic offer when the client accepts');
reset role;
set session_replication_role = replica;
update quotation_proposals set response = 'NONE', response_version = null, offer_until = now() - interval '1 minute' where id = test.qp('p1');
set session_replication_role = origin;
set role service_role;
select test.check((select v -> 'offer' = 'null'::jsonb from proposal_public_view(test.qptok(), true) v), 'after its deadline no new offer starts');
reset role;
set session_replication_role = replica;
update quotation_proposals set offer_pct = null, offer_until = null, offer_decided = false where id = test.qp('p1');
set session_replication_role = origin;
select test.login('sq_ba');
select proposal_set_offer(test.qp('p1'), 0, null);
reset role;
set role service_role;
select test.check((select v -> 'offer' = 'null'::jsonb from proposal_public_view(test.qptok(), true) v), 'an offer the Business Associate removed is not started again');
reset role;
set session_replication_role = replica;
update quotation_proposals set response = 'NONE', response_version = null where id = test.qp('p1');
set session_replication_role = origin;

select test.check((select contact_id is not null from quotation_proposals where id = test.qp('p1')), 'the proposal has its contact');
update quotation_proposals set contact_id = null where id = test.qp('p1');
select test.check((select contact_id = (select c.id from ba_contacts c where c.lead_id = p.customer_id) from quotation_proposals p where p.id = test.qp('p1'))
                  or not exists (select 1 from ba_contacts c join quotation_proposals p on c.lead_id = p.customer_id where p.id = test.qp('p1')),
  'a proposal without a contact takes its customer''s contact, so the saved research is found');

\echo '   pincode: its own column, six digits only'
select test.check(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'pincode'), 'customers have a pincode');
select test.must_fail($$update customers set pincode = '012345' where id = (select id from customers limit 1)$$, 'a pincode starting with 0 is refused', 'customers_pincode_format');
select test.check((select private.ba_lead_row(c) ? 'pincode' from ba_contacts c limit 1) is not false, 'the Business Associate sees the pincode');
\echo '   20270705000100: the whole catalogue on the client''s page'
\i supabase/migrations/20270607000200_quotation_negotiations.sql
\i supabase/migrations/20270628000300_quotation_online_payments.sql
\i supabase/migrations/20270705000100_quotation_product_catalogue.sql
\i supabase/migrations/20270705000100_quotation_product_catalogue.sql
create or replace function test.qcat(p_service text, p_plan text default null) returns jsonb language sql security definer as $$
  select i from jsonb_array_elements(public.proposal_public_view(test.qptok(), false) -> 'catalogue') i
   where i ->> 'service' = p_service and (p_plan is null or i ->> 'plan' = p_plan) limit 1 $$;
insert into catalog_packages (package_id, category, service_name, plan, plan_label, price, max_discount_pct, sort_order) values
  ('QC-ONE', 'ADDON', 'Catalogue Test Service', 'MONTHLY', 'Monthly', 700, 20, 9001), ('QC-TWO', 'ADDON', 'Catalogue Test Service', 'ANNUAL', 'Annual', 7000, null, 9002),
  ('QC-ASK', 'ADDON', 'Catalogue Unpriced Service', 'MONTHLY', 'Monthly', null, null, 9003) on conflict (package_id) do nothing;
create or replace view test.qpv as select p.version, coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false) as gst from public.quotation_proposals p join public.quotation_proposal_versions v on v.proposal_id = p.id and v.version = p.version where p.id = test.qp('p1');
grant select on test.qpv to service_role;
set role service_role;
select test.check((test.qcat('Catalogue Test Service', 'Monthly') ->> 'price')::numeric = 700 and test.qcat('Catalogue Unpriced Service') ->> 'status' = 'REQUEST_PRICE',
  'the client sees every product with its catalogue price; one without a price is Request Price');
select test.check((select count(*) = 0 from jsonb_array_elements(proposal_public_view(test.qptok(), false) -> 'catalogue') i
                    where i ? 'packageId' or i ? 'serviceCode' or i ? 'maxPct' or i ? 'description' or i ->> 'category' = 'RECHARGE'), 'no package ID, code, discount limit, sheet note or recharge reaches the client');
select test.check((select count(*) > 0 from jsonb_array_elements(proposal_public_view(test.qptok(), false) -> 'catalogue') i where (i ->> 'included')::boolean), 'the services already quoted are marked');
select test.must_fail($q$select proposal_public_answer(test.qptok(), (select version from test.qpv), 'ACCEPTED', null, null, array[(test.qcat('Catalogue Unpriced Service') ->> 'key')::int])$q$, 'an unpriced product cannot be added', 'no longer available');
select test.must_fail($q$select proposal_public_answer(test.qptok(), (select version from test.qpv), 'ACCEPTED', null, null, array[(test.qcat('Catalogue Test Service', 'Monthly') ->> 'key')::int, (test.qcat('Catalogue Test Service', 'Annual') ->> 'key')::int])$q$, 'one plan of a service only', 'one plan');
select test.must_fail(format($q$select proposal_public_answer(test.qptok(), (select version from test.qpv), 'ACCEPTED', null, null, array[%s])$q$,
  (select i ->> 'key' from jsonb_array_elements(proposal_public_view(test.qptok(), false) -> 'catalogue') i where (i ->> 'included')::boolean limit 1)), 'a service already quoted cannot be added again', 'no longer available');
create temp table qcat_key as select (test.qcat('Catalogue Test Service', 'Monthly') ->> 'key')::int as k;
reset role;
update catalog_packages set price = 900 where package_id = 'QC-ONE';
set role service_role;
select test.must_fail(format($q$select proposal_public_answer(test.qptok(), (select version from test.qpv), 'ACCEPTED', null, null, array[%s])$q$, (select k from qcat_key)), 'a price changed after the page was opened is never accepted unseen', 'no longer available');
select test.check((proposal_public_answer(test.qptok(), (select version from test.qpv), 'ACCEPTED', 'Ravi', null, array[(test.qcat('Catalogue Test Service', 'Monthly') ->> 'key')::int]) ->> 'addonsTotal')::numeric
  = case when (select gst from test.qpv) then 1062 else 900 end, 'a product from the catalogue is added at the database''s price with its GST');
reset role;
select test.check((select addons -> 0 ->> 'packageId' = 'QC-ONE' from quotation_proposal_responses where proposal_id = test.qp('p1') order by created_at desc limit 1), 'and Accounts gets its package');
select test.login('sq_ba');
select test.check((select jsonb_array_length(proposal_get(test.qp('p1')) -> 'preview' -> 'catalogue') > 0), 'the Business Associate''s preview has it too');
reset role;
delete from catalog_packages where package_id like 'QC-%';
\echo '=== QUOTATION CART AND PROPOSAL TESTS PASSED ==='
