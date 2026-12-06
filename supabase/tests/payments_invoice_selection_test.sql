-- =============================================================================
-- Create an invoice from the recorded payments, several payments on ONE invoice (migration 20270406000300).
-- Runs after payment_invoice_billing_test.sql on the same database and re-uses its users (tm_a Sales, acc_m Accounts, dh_acc Accounts head).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1

reset role;
-- the suites above re-apply older migrations: put this one back on top (and the workflow one it builds on)
\i supabase/migrations/20270406000200_send_to_accounts_proof_workflow.sql
\i supabase/migrations/20270406000300_payments_invoice_selection.sql
create temp table sc (name text primary key, id uuid);
create temp table sp (name text primary key, id uuid);
create temp table sr (name text primary key, data jsonb);
grant all on sc, sp, sr to authenticated, service_role;

\echo '--- 78. One invoice for several recorded payments'
set role authenticated;
select test.login('tm_a');
insert into sc select 'A', create_lead('{"name":"Select One","company":"Select One Traders","email":"select.one@example.com","phone":"9819950001","leadSource":"Walk-in"}', array['AI_CALLING']);
insert into sc select 'B', create_lead('{"name":"Select Two","company":"Select Two Traders","email":"select.two@example.com","phone":"9819950002","leadSource":"Walk-in"}', array['AI_CALLING']);
select test.send_accounts((select id from sc where name = 'A'), 100000, null);
select test.send_accounts((select id from sc where name = 'B'), 100000, null);
select test.login('acc_m');
select accounts_set_order_gst((select id from sc where name = 'A'), 18);
select accounts_set_order_gst((select id from sc where name = 'B'), 18);
select accounts_record_payment((select id from sc where name = 'A'), 'PART', 23600, 'UPI', 'SEL-1', null, null, true);
select accounts_record_payment((select id from sc where name = 'A'), 'PART', 35400, 'UPI', 'SEL-2', null, null, true);
select accounts_record_payment((select id from sc where name = 'A'), 'PART', 11800, 'UPI', 'SEL-3', null, null, true);
select accounts_record_payment((select id from sc where name = 'A'), 'PART', 11800, 'CASH', null, null, null, false);
select accounts_record_payment((select id from sc where name = 'B'), 'PART', 11800, 'UPI', 'SEL-B', null, null, true);
reset role;
insert into sp select 'A1', id from customer_payments where customer_id = (select id from sc where name = 'A') and reference = 'SEL-1';
insert into sp select 'A2', id from customer_payments where customer_id = (select id from sc where name = 'A') and reference = 'SEL-2';
insert into sp select 'A3', id from customer_payments where customer_id = (select id from sc where name = 'A') and reference = 'SEL-3';
insert into sp select 'A4', id from customer_payments where customer_id = (select id from sc where name = 'A') and status = 'PENDING';
insert into sp select 'B1', id from customer_payments where customer_id = (select id from sc where name = 'B') and reference = 'SEL-B';
set role authenticated;
select test.login('acc_m');
select test.check((select count(*) = 3 from jsonb_array_elements(customer_payment_overview((select id from sc where name = 'A')) -> 'payments') p where p ->> 'status' = 'VERIFIED' and (p -> 'invoice') = 'null'::jsonb),
  'the screen can list the verified payments that have no invoice yet');

\echo '   only recorded, verified payments of one customer can be selected'
select test.must_fail($$select accounts_issue_payments_invoice(array[]::uuid[], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'nothing selected', 'Select the payment');
select test.must_fail($$select accounts_issue_payments_invoice(null, '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'nor a null list', 'Select the payment');
select test.must_fail($$select accounts_issue_payments_invoice(array[gen_random_uuid()], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'a payment that does not exist', 'not found');
select test.must_fail($$select accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'A4')], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'a payment still waiting for verification is not invoiced', 'Verify the payment first');
select test.must_fail($$select accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'B1')], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'payments of two customers cannot share an invoice', 'one customer');
select test.must_fail($$select accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'A2')])$$, 'the billing address and state are asked for, once', 'billing address and state');
select test.login('tm_a');
select test.must_fail($$select accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'A2')], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'Sales cannot create invoices', 'Accounts|not found');
reset role;
select test.check((select count(*) = 0 from payment_invoices where customer_id = (select id from sc where name = 'A')), 'all the refusals made no invoice');
set role authenticated; select test.login('acc_m');

\echo '   two payments, one invoice'
select test.login('acc_m');
insert into sr select 'one', accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'A2')], '{"businessName":"Select One Traders","address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}');
select test.check((select (data ->> 'replayed')::boolean = false and data ->> 'status' = 'Paid' and (data ->> 'total')::numeric = 59000 from sr where name = 'one'),
  'one paid invoice worth the two payments together: 23,600 + 35,400 = 59,000');
reset role;
select test.check((select count(*) = 2 and count(distinct invoice_id) = 1 from payment_invoices where payment_id in (select id from sp where name in ('A1', 'A2'))), 'both payments are on that one invoice');
select test.check((select count(*) = 1 from generated_invoices where customer_id = (select id from sc where name = 'A') and cancelled_at is null), 'and the customer has exactly one invoice');
select test.check((select subtotal = 50000 and cgst_amount = 4500 and sgst_amount = 4500 from generated_invoices where invoice_id = (select (data ->> 'id')::uuid from sr where name = 'one')), 'taxable value 50,000 with CGST + SGST 4,500 each');
select test.check((select payment_reference like '%SEL-1%' and payment_reference like '%SEL-2%' from generated_invoices where invoice_id = (select (data ->> 'id')::uuid from sr where name = 'one')), 'the payment references of both are on it');
select test.check((select count(*) = 1 from audit_logs where action = 'INVOICE_PAYMENT_CONFIRMED' and (metadata -> 'payment_ids') @> to_jsonb(array[(select id from sp where name = 'A1')])), 'the audit log names the payments');
set role authenticated; select test.login('acc_m');

\echo '   asking again, or mixing in an invoiced payment'
select test.check((accounts_issue_payments_invoice(array[(select id from sp where name = 'A2'), (select id from sp where name = 'A1')]) ->> 'replayed')::boolean, 'the same selection again returns the same invoice');
select test.check((accounts_issue_payment_invoice((select id from sp where name = 'A2')) ->> 'replayed')::boolean, 'and so does "Generate invoice" on one of them');
select test.must_fail($$select accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'A3')], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'a selection of one invoiced and one new payment is refused', 'already have an invoice');
reset role;
select test.check((select count(*) = 1 from generated_invoices where customer_id = (select id from sc where name = 'A') and cancelled_at is null), 'still one invoice');
set role authenticated; select test.login('acc_m');

\echo '   Generate invoice on a single payment still works'
insert into sr select 'single', accounts_issue_payment_invoice((select id from sp where name = 'A3'));
select test.check((select (data ->> 'replayed')::boolean = false and data ->> 'status' = 'Paid' and (data ->> 'total')::numeric = 11800 from sr where name = 'single'), 'one payment, one invoice of 11,800');
select test.check((select (data ->> 'id') <> (select data ->> 'id' from sr where name = 'one') from sr where name = 'single'), 'a different invoice');

\echo '   cancelling the combined invoice frees every payment on it'
select test.login('dh_acc');
select accounts_cancel_invoice((select (data ->> 'id')::uuid from sr where name = 'one'), 'Wrong billing name on the invoice');
reset role;
select test.check((select count(*) = 0 from payment_invoices where payment_id in (select id from sp where name in ('A1', 'A2'))), 'both payments are free to be invoiced again');
set role authenticated; select test.login('acc_m');
insert into sr select 'again', accounts_issue_payments_invoice(array[(select id from sp where name = 'A1'), (select id from sp where name = 'A2')], '{"businessName":"Select One Traders","address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}');
select test.check((select (data ->> 'replayed')::boolean = false and (data ->> 'total')::numeric = 59000 from sr where name = 'again'), 'and a corrected combined invoice can be made');

\echo '   the invoices never pass the money that was verified'
select test.must_fail($$select accounts_issue_payments_invoice(array[(select id from sp where name = 'A4')], '{"address":"Nanded City, Pune 411068, Maharashtra","stateCode":"27"}')$$, 'a pending payment is still not invoiced', 'Verify the payment first');
reset role;
select test.check((select coalesce(sum(total_amount), 0) <= (select amount_verified from customers where id = (select id from sc where name = 'A')) from generated_invoices where customer_id = (select id from sc where name = 'A') and cancelled_at is null), 'the invoices together are not worth more than the verified money');
