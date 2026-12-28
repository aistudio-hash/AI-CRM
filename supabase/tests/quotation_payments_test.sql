-- =============================================================================
-- Online payment of an accepted quotation (migration 20270628000300). Runs after quotation_negotiations_test.sql (its departments and people).
-- The amount is the database's (offer, negotiated price, GST); paid only from the server's captured call; the booking makes ONE verified payment,
-- ONE paid invoice and starts onboarding with the existing functions; replays, a wrong amount, a second payment, an existing customer, a booking
-- that fails and is retried; and who may call what. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 152. Online quotation payments'
reset role;
\i supabase/migrations/20270628000300_quotation_online_payments.sql
\i supabase/migrations/20270628000300_quotation_online_payments.sql
\i supabase/migrations/20270705000100_quotation_product_catalogue.sql
grant usage on schema test to authenticated, service_role;
create temp table if not exists qy (k text primary key, v text);
delete from qy;
-- the Razorpay ids of an earlier run of this file
delete from quotation_payments;
grant all on qy to authenticated, service_role;
update quotation_payment_settings set actor_id = null, enabled = true;
update catalog_packages set max_discount_pct = 20 where package_id = 'WP-API-A01';

-- a published proposal for a new lead: WhatsApp API Panel, Rs 2,000 + 18 % = 2,360
create or replace function test.qy_make(p_key text, p_name text, p_email text, p_address text, p_offer numeric, p_qty integer default 1) returns void language plpgsql security definer as $$
declare c uuid; q uuid; p uuid;
begin
  insert into public.customers (name, company, email, phone, address, department_id, team_id, owner_id, lifecycle_stage, lead_status, business_category, city)
  values (p_name, p_name || ' Co', p_email, '+9198' || lpad((abs(hashtext(p_name || clock_timestamp())) % 100000000)::text, 8, '0'), p_address, test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW', 'Jewellery', 'Pune') returning id into c;
  perform test.login('sq_ba');
  q := (public.quotation_save(null, c, jsonb_build_object('gstApplicable', true, 'validityDays', 15, 'paymentTerms', '100% advance', 'items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', p_qty)))) ->> 'id')::uuid;
  p := (public.proposal_prepare(q, '{"overview":"x"}'::jsonb, '{"preset":"jewellery","primary":"#7A1F2B","accent":"#C9A227","background":"#FFFBF5","surface":"#FFFFFF","text":"#2A1A14","muted":"#6B5A50","font":"serif"}'::jsonb, 'PRESET') ->> 'id')::uuid;
  perform public.quotation_finalize_begin(q);
  perform public.quotation_finalize_record(q, 'ba-documents', test.sq_pdf_path(q), 'R2', 'r', 'e', 10);
  perform public.proposal_publish(p);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  update public.quotation_proposals set offer_decided = true, offer_pct = p_offer, offer_until = case when p_offer is not null then now() + interval '2 days' end where id = p;
  insert into qy values (p_key || '_c', c), (p_key || '_q', q), (p_key || '_p', p), (p_key || '_t', (select token from public.quotation_proposals where id = p));
end $$;
create or replace function test.qy(p text) returns text language sql stable security definer as $$ select v from qy where k = p $$;
create or replace function test.qy_row(p text) returns public.quotation_payments language sql stable security definer as $$ select * from public.quotation_payments where proposal_id = test.qy(p || '_p')::uuid order by created_at desc limit 1 $$;
create or replace function test.qy_neg(p text) returns uuid language sql stable security definer as $$ select id from public.quotation_negotiations where proposal_id = test.qy(p || '_p')::uuid $$;
create or replace function test.qy_seq(p text) returns bigint language sql stable security definer as $$ select max(seq) from public.quotation_negotiation_messages where negotiation_id = test.qy_neg(p) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.qy_make('a', 'QY Asha ' || gen_random_uuid(), null, null, 10);

\echo '   nothing to pay before it is accepted, set up and complete'
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check(quotation_payment_state(test.qy('a_t')) ->> 'state' = 'NOT_ACCEPTED', 'before accepting there is nothing to pay');
select test.must_fail($$select quotation_payment_start(test.qy('a_t'), 1, '{}', 'TEST')$$, 'paying before accepting is refused', 'Accept the offer first');
select test.check((proposal_public_answer(test.qy('a_t'), 1, 'ACCEPTED', 'Asha', null) ->> 'payableTotal')::numeric = 2124, 'accepted with the 10 % offer: 2,000 - 200 + 18 % = 2,124');
select test.check(quotation_payment_state(test.qy('a_t')) ->> 'state' = 'UNAVAILABLE', 'without an Accounts member to book under, no payment is offered');
reset role;
update quotation_payment_settings set actor_id = test.id('acc_m');
set role service_role;
select test.check((select x ->> 'state' = 'READY' and (x ->> 'amount')::int = 2124 and x -> 'needs' = '["address", "state", "email", "gstin"]'::jsonb and not x::text ~ 'example|QY' from quotation_payment_state(test.qy('a_t')) x),
  'then the exact amount, and which invoice details are missing (never a stored value)');
select test.must_fail($$select quotation_payment_start(test.qy('a_t'), 1, '{}', 'TEST')$$, 'the missing address is asked before any money moves', 'business address');
select test.must_fail($$select quotation_payment_start(test.qy('a_t'), 1, '{"address":"12 MG Road, Pune","stateCode":"27","email":"nope"}', 'TEST')$$, 'and a real e-mail', 'e-mail');
select test.must_fail($$select quotation_payment_start(test.qy('a_t'), 1, '{"address":"12 MG Road, Pune","stateCode":"27","email":"a@example.com","gstin":"29ABCDE1234F1Z5"}', 'TEST')$$, 'a GSTIN of another state is refused', 'another state');
select test.must_fail($$select quotation_payment_start(test.qy('a_t'), 2, '{}', 'TEST')$$, 'an old page cannot pay a newer version', 'updated');

\echo '   Pay Now: one open payment, one Razorpay order'
select test.check((select not (x ->> 'blocked')::boolean and (x ->> 'amount')::int = 2124 and x ->> 'orderId' is null
  from quotation_payment_start(test.qy('a_t'), 1, jsonb_build_object('address', '12 MG Road, Pune', 'stateCode', '27', 'email', 'asha.' || test.qy('a_c') || '@example.com'), 'TEST') x), 'the payment is prepared');
reset role;
select test.check((select lifecycle_stage = 'LEAD' and email is null and deal_amount is null from customers where id = test.qy('a_c')::uuid)
  and not exists (select 1 from customer_payments where customer_id = test.qy('a_c')::uuid) and not exists (select 1 from generated_invoices where customer_id = test.qy('a_c')::uuid), 'the rehearsal of the booking left nothing behind');
set role service_role;
select test.check(quotation_payment_attach((test.qy_row('a')).id, 'order_AAAA111111') = 'order_AAAA111111' and quotation_payment_attach((test.qy_row('a')).id, 'order_BBBB222222') = 'order_AAAA111111', 'two clicks keep the first Razorpay order');
select test.check((select x ->> 'orderId' = 'order_AAAA111111' from quotation_payment_start(test.qy('a_t'), 1, jsonb_build_object('address', '12 MG Road, Pune', 'stateCode', '27', 'email', 'asha.' || test.qy('a_c') || '@example.com'), 'TEST') x)
  and (select count(*) = 1 from quotation_payments where proposal_id = test.qy('a_p')::uuid), 'coming back later pays the same order');

\echo '   failed, cancelled, wrong amount: never paid'
select quotation_payment_attempt('order_AAAA111111', 'pay_FAIL000001', 'FAILED', 'Declined by the bank.', 'WEBHOOK');
select test.check((select x ->> 'state' = 'READY' and x ->> 'last' = 'FAILED' and x ->> 'lastError' = 'Declined by the bank.' from quotation_payment_state(test.qy('a_t')) x), 'a failed attempt says why and can be tried again');
select quotation_payment_attempt('order_AAAA111111', null, 'CANCELLED', null, 'CHECKOUT');
select test.check(quotation_payment_state(test.qy('a_t')) ->> 'last' = 'CANCELLED', 'closing the window is remembered');
select test.check((quotation_payment_captured('order_AAAA111111', 'pay_WRONG00001', 100, 'INR', 'upi', now(), 'WEBHOOK') ->> 'mismatch')::boolean and quotation_payment_state(test.qy('a_t')) ->> 'state' = 'READY', 'Rs 1 for Rs 2,124 is not a payment');
select test.check((quotation_payment_captured('order_AAAA111111', 'pay_WRONG00002', 212400, 'USD', 'card', now(), 'WEBHOOK') ->> 'mismatch')::boolean, 'nor is another currency');
select test.check(quotation_payment_captured('order_UNKNOWN1', 'pay_OTHER00001', 212400, 'INR', 'upi', now(), 'WEBHOOK') = '{"matched": false}'::jsonb, 'an order of something else is ignored');

\echo '   captured: booked once, whoever says it and however often'
select test.check((select (x ->> 'paid')::boolean and (x ->> 'booked')::boolean and x ->> 'invoiceId' is not null from quotation_payment_captured('order_AAAA111111', 'pay_GOOD000001', 212400, 'INR', 'upi', now(), 'WEBHOOK') x), 'the captured payment is paid and booked');
select test.check((select (x ->> 'replayed')::boolean and x ->> 'invoiceId' = (test.qy_row('a')).invoice_id::text from quotation_payment_captured('order_AAAA111111', 'pay_GOOD000001', 212400, 'INR', 'upi', now(), 'CHECKOUT') x), 'the same payment again returns the same invoice');
select quotation_payment_captured('order_AAAA111111', 'pay_GOOD000001', 212400, 'INR', 'upi', now(), 'CHECK');
select quotation_payment_attempt('order_AAAA111111', 'pay_GOOD000001', 'FAILED', 'late event', 'WEBHOOK');
reset role;
select test.check((select count(*) = 1 and bool_and(status = 'VERIFIED' and amount = 2124 and method = 'UPI' and reference = 'pay_GOOD000001' and verified_by = test.id('acc_m')) from customer_payments where customer_id = test.qy('a_c')::uuid), 'one verified payment in the Accounts ledger');
select test.check((select count(*) = 1 and bool_and(g.lifecycle = 'PAID' and g.total_amount between 2123.98 and 2124 and g.subtotal = 1800 and g.tax_treatment = 'INTRA_STATE' and g.invoice_number like 'GST/%' and g.payment_reference = 'pay_GOOD000001')
  from generated_invoices g where g.customer_id = test.qy('a_c')::uuid), 'one paid GST invoice from the usual series: 1,800 + 324');
select test.check((select particulars like 'WhatsApp API Panel%10% offer' and tax_rate = 18 from generated_invoice_items where invoice_id = (test.qy_row('a')).invoice_id), 'its line is the quoted service, after the offer');
select test.check((select lifecycle_stage = 'ONBOARDING' and payment_workflow = 'PAYMENT_CONFIRMED' and payment_status = 'FULLY_PAID' and deal_amount = 2124 and email is not null and address = '12 MG Road, Pune' from customers where id = test.qy('a_c')::uuid)
  and (test.qy_row('a')).onboarding = 'STARTED' and exists (select 1 from customer_onboarding where customer_id = test.qy('a_c')::uuid), 'the customer is fully paid and in onboarding; the typed details fill the empty ones');
select test.check((select count(*) = 1 from private.verified_income() i where i.customer_id = test.qy('a_c')::uuid and i.amount = 2124), 'the income is counted once');
select test.check((select paid_at is not null from ba_quotations where id = test.qy('a_q')::uuid) and (select count(*) = 1 from notifications where recipient_id = test.id('sq_ba') and type = 'QUOTATION_PAID' and entity_id = test.qy('a_q')::uuid)
  and (select count(*) = 1 from notifications where recipient_id = test.id('dh_acc') and type = 'QUOTATION_PAID' and entity_id = test.qy('a_c')::uuid), 'the quotation is paid; the Business Associate and Accounts are told once');
set role service_role;
select test.check((select x ->> 'state' = 'PAID' and (x ->> 'amount')::int = 2124 and x ->> 'reference' = 'pay_GOOD000001' and x ->> 'method' = 'UPI' and x ->> 'invoiceNumber' is not null and not (x ->> 'invoiceReady')::boolean from quotation_payment_state(test.qy('a_t')) x), 'the page shows amount, reference and invoice number');
select test.must_fail($$select quotation_payment_start(test.qy('a_t'), 1, '{}', 'TEST')$$, 'a paid quotation cannot be paid again', 'already paid');
select test.check(quotation_payment_file(test.qy('a_t')) is null, 'no file before the PDF is stored');

\echo '   the invoice steps run as the Accounts member, for these invoices only'
select test.check((quotation_payment_invoice_step((test.qy_row('a')).invoice_id, 'claim') ->> 'claimed')::boolean, 'the server claims the paid stage');
select quotation_payment_invoice_step((test.qy_row('a')).invoice_id, 'pdf', jsonb_build_object('provider', 'R2', 'bucket', 'customer-documents', 'path', format('customers/%s/invoices/%s/paid.pdf', test.qy('a_c'), (test.qy_row('a')).invoice_id),
  'reference', format('r2://customer-documents/customers/%s/invoices/%s/paid.pdf', test.qy('a_c'), (test.qy_row('a')).invoice_id), 'etag', 'e', 'size', 1000));
select quotation_payment_invoice_step((test.qy_row('a')).invoice_id, 'email', '{"outcome":"SENT","to":"a@example.com","messageId":"m1"}');
select test.check((quotation_payment_file(test.qy('a_t')) ->> 'path') like '%/paid.pdf' and (quotation_payment_state(test.qy('a_t')) ->> 'invoiceReady')::boolean, 'then the client can download it');
select test.must_fail($$select quotation_payment_invoice_step(gen_random_uuid(), 'claim')$$, 'any other invoice is refused', 'NOT_FOUND');
select test.check(coalesce(current_setting('request.jwt.claims', true), '') like '%service_role%', 'the caller is itself again afterwards');

\echo '   the link after its deadline: an accepted proposal stays open'
reset role;
update quotation_proposals set expires_at = now() - interval '1 day' where id = test.qy('a_p')::uuid;
set role service_role;
select test.check(not (proposal_public_view(test.qy('a_t'), false) ->> 'expired')::boolean and quotation_payment_state(test.qy('a_t')) ->> 'state' = 'PAID', 'the client can come back for the invoice');

\echo '   an existing customer: an additional invoice with its own payment, nothing else changed'
reset role;
select test.qy_make('b', 'QY Bina ' || gen_random_uuid(), 'bina.' || gen_random_uuid() || '@example.com', '5 FC Road, Pune, Maharashtra', null, 3);
update customers set lifecycle_stage = 'CUSTOMER', payment_workflow = 'NONE' where id = test.qy('b_c')::uuid;
set role service_role;
select proposal_public_answer(test.qy('b_t'), 1, 'ACCEPTED', 'Bina', null);
select test.check((quotation_payment_state(test.qy('b_t')) -> 'needs') = '["gstin"]'::jsonb, 'with the address and e-mail on record only the optional GSTIN is asked');
select quotation_payment_start(test.qy('b_t'), 1, '{}', 'TEST');
select quotation_payment_attach((test.qy_row('b')).id, 'order_BINA111111');
select test.check((quotation_payment_captured('order_BINA111111', 'pay_BINA000001', 708000, 'INR', 'netbanking', now(), 'WEBHOOK') ->> 'booked')::boolean, 'paid and booked');
reset role;
select test.check((select purpose = 'ADDITIONAL' and lifecycle = 'PAID' and total_amount = 7080 and subtotal = 6000 from generated_invoices where invoice_id = (test.qy_row('b')).invoice_id)
  and (select count(*) = 1 from private.verified_income() i where i.customer_id = test.qy('b_c')::uuid and i.amount = 7080)
  and (select lifecycle_stage = 'CUSTOMER' and agreed_amount is null from customers where id = test.qy('b_c')::uuid) and (test.qy_row('b')).onboarding = 'NOT_NEEDED', 'one additional paid invoice, the income once, the customer unchanged');
select test.check((select quantity_text = '3 Nos' from generated_invoice_items where invoice_id = (test.qy_row('b')).invoice_id), 'with the quoted quantity');

\echo '   a negotiated price, and a booking that fails and is retried'
select test.qy_make('d', 'QY Dev ' || gen_random_uuid(), 'dev.' || gen_random_uuid() || '@example.com', '9 Link Road, Pune, Maharashtra', null);
set role service_role;
select proposal_public_answer(test.qy('d_t'), 1, 'CHANGES_REQUESTED', 'Dev', null, null, 2000);
set role authenticated;
select test.login('sq_ba');
select negotiation_respond(test.qy_neg('d'), 'ACCEPT', null, null, test.qy_seq('d'));
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select proposal_public_answer(test.qy('d_t'), 2, 'ACCEPTED', 'Dev', null);
select test.check((quotation_payment_state(test.qy('d_t')) ->> 'amount')::int = 2000, 'the negotiated Rs 2,000 (GST included) is what is paid');
select quotation_payment_start(test.qy('d_t'), 2, '{}', 'TEST');
select quotation_payment_attach((test.qy_row('d')).id, 'order_DEVV111111');
reset role;
update quotation_payment_settings set actor_id = null;
set role service_role;
select test.check((select (x ->> 'paid')::boolean and not (x ->> 'booked')::boolean from quotation_payment_captured('order_DEVV111111', 'pay_DEVV000001', 200000, 'INR', 'card', now(), 'WEBHOOK') x), 'the money is kept as paid when the booking cannot be done');
reset role;
select test.check((test.qy_row('d')).book_status = 'FAILED' and (test.qy_row('d')).book_error like 'Choose the Accounts member%' and not exists (select 1 from customer_payments where customer_id = test.qy('d_c')::uuid)
  and exists (select 1 from notifications where recipient_id = test.id('acc_m') and type = 'QUOTATION_PAYMENT_ATTENTION' and entity_id = test.qy('d_c')::uuid), 'nothing is half booked, and Accounts is told why');
set role authenticated;
select test.login('acc_m');
select test.check((select (x ->> 'total')::int >= 1 and exists (select 1 from jsonb_array_elements(x -> 'items') i where i ->> 'id' = (test.qy_row('d')).id::text) from accounts_quotation_payments('ATTENTION') x), 'it is on the list of what needs attention');
select test.check((accounts_quotation_payment_retry((test.qy_row('d')).id) ->> 'booked')::boolean, 'an Accounts member books it with Retry');
select test.check((accounts_quotation_payment_retry((test.qy_row('d')).id) ->> 'booked')::boolean, 'Retry again changes nothing');
reset role;
select test.check((select count(*) = 1 and bool_and(amount = 2000 and method = 'CARD') from customer_payments where customer_id = test.qy('d_c')::uuid) and (select count(*) = 1 and bool_and(total_amount between 1999.98 and 2000) from generated_invoices where customer_id = test.qy('d_c')::uuid), 'one payment and one invoice');

\echo '   paid twice (an old window): recorded for a refund, never booked'
update quotation_payment_settings set actor_id = test.id('acc_m');
insert into quotation_payments (proposal_id, response_id, quotation_id, quotation_no, version, customer_id, owner_id, mode, amount, payable, gst_rate, taxable, lines, status, razorpay_order_id)
select proposal_id, response_id, quotation_id, quotation_no, version, customer_id, owner_id, mode, amount, payable, gst_rate, taxable, lines, 'SUPERSEDED', 'order_DEVV222222' from quotation_payments where razorpay_order_id = 'order_DEVV111111';
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((quotation_payment_captured('order_DEVV222222', 'pay_DEVV000002', 200000, 'INR', 'card', now(), 'WEBHOOK') ->> 'duplicate')::boolean, 'the second payment is recognised');
select quotation_payment_captured('order_DEVV222222', 'pay_DEVV000002', 200000, 'INR', 'card', now(), 'WEBHOOK');
reset role;
select test.check((select count(*) = 1 from customer_payments where customer_id = test.qy('d_c')::uuid) and (select count(*) = 1 from generated_invoices where customer_id = test.qy('d_c')::uuid)
  and (select book_status = 'DUPLICATE' from quotation_payments where razorpay_order_id = 'order_DEVV222222')
  and (select count(*) = 1 from notifications where recipient_id = test.id('acc_m') and entity_id = test.qy('d_c')::uuid and title like 'Paid twice%'), 'no second payment, invoice or income; Accounts is asked once to refund it');

\echo '   a quotation that could not be invoiced is not offered for payment'
select test.qy_make('e', 'QY Esha ' || gen_random_uuid(), 'esha.' || gen_random_uuid() || '@example.com', '1 Camp, Pune, Maharashtra', null);
set role service_role;
select proposal_public_answer(test.qy('e_t'), 1, 'ACCEPTED', 'Esha', null);
reset role;
create or replace function test.qy_block() returns trigger language plpgsql as $$ begin raise exception 'VALIDATION_ERROR: blocked for the test'; end $$;
create trigger qy_block before insert on public.generated_invoices for each row execute function test.qy_block();
set role service_role;
select test.check((select (x ->> 'blocked')::boolean and x ->> 'reason' = 'blocked for the test' from quotation_payment_start(test.qy('e_t'), 1, '{}', 'TEST') x), 'the rehearsal finds the problem before the client pays');
select quotation_payment_blocked((test.qy_row('e')).id, 'blocked for the test');
select quotation_payment_blocked((test.qy_row('e')).id, 'blocked for the test');
select test.check(quotation_payment_state(test.qy('e_t')) ->> 'lastError' is null, 'the client is not shown internal reasons');
reset role;
drop trigger qy_block on public.generated_invoices;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('acc_m') and entity_id = test.qy('e_c')::uuid and type = 'QUOTATION_PAYMENT_ATTENTION'), 'Accounts is told once');

\echo '   the scheduled run'
update quotation_payments set updated_at = now() - interval '1 hour', created_at = now() - interval '1 hour' where proposal_id = test.qy('e_p')::uuid;
select quotation_payment_attach((test.qy_row('e')).id, 'order_ESHA111111');
select test.check((quotation_payment_due(50) -> 'check') @> '[{"orderId":"order_ESHA111111"}]' and not (quotation_payment_due(50) -> 'check') @> '[{"orderId":"order_ESHA111111"}]', 'an open order is asked about, and not again at once');

\echo '   who may do what'
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select accounts_quotation_payments()$$, 'a Business Associate cannot open the Accounts list', 'FORBIDDEN');
select test.must_fail($$select accounts_quotation_payment_retry((test.qy_row('d')).id)$$, 'nor book a payment', 'FORBIDDEN');
select test.must_fail($$select quotation_payment_captured('order_ESHA111111', 'pay_FAKE000001', 236000, 'INR', 'upi', now(), 'WEBHOOK')$$, 'nobody signed in can say something was paid', 'permission denied');
select test.must_fail($$select quotation_payment_invoice_step((test.qy_row('d')).invoice_id, 'claim')$$, 'nor run the server''s invoice steps', 'permission denied');
select test.must_fail($$select * from quotation_payments$$, 'nor read the table', 'permission denied');
select test.login('acc_m');
select test.must_fail($$select accounts_quotation_payment_settings_set(true, test.id('acc_m'))$$, 'an Accounts member cannot change the settings', 'FORBIDDEN');
select test.login('dh_acc');
select test.must_fail($$select accounts_quotation_payment_settings_set(true, test.id('sq_ba'))$$, 'payments are booked under Accounts only', 'Accounts');
select test.check((accounts_quotation_payment_settings_set(true, test.id('acc_m')) ->> 'ready')::boolean, 'the Accounts Department Head chooses who');
reset role;
set role anon;
select test.must_fail($$select quotation_payment_state('x')$$, 'a signed-out visitor cannot call the functions', 'permission denied');
reset role;
select set_config('request.jwt.claims', '', false);
\echo '=== ONLINE QUOTATION PAYMENTS PASSED ==='
