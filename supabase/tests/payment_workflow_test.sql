-- =============================================================================
-- UAT SALES-004 / 005 / 011: Send to Accounts only when the lead is Ready to buy (or the customer is on Potential with a payment recorded),
-- the payment proof is mandatory, Sales cannot start onboarding, Accounts confirms and the customer moves to onboarding by itself, and a returned
-- customer comes back to Sales with the reason (migrations 20270406000100 and 20270406000200). Calls the REAL functions (no fixture helpers).
-- Runs after payments_test.sql and reuses its users: tm_a (Sales, owner), tm_c (Sales of another department), acc_m (Accounts), sa (Super Admin).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 77. Send to Accounts, payment proof, hand-over to onboarding'
reset role;
create temp table pw (name text primary key, id uuid);
create temp table pwf (name text primary key, id uuid);
grant all on pw, pwf to authenticated, service_role;
set role authenticated;
select test.login('tm_a');
insert into pw select 'lead', create_lead('{"name":"Flow One","company":"Flow Lead Co","email":"flow.one@example.com","phone":"9819940001","leadSource":"Walk-in"}', array['AI_CALLING']);
insert into pw select 'pot', create_lead('{"name":"Flow Two","company":"Flow Potential Co","email":"flow.two@example.com","phone":"9819940002","leadSource":"Walk-in"}', array['AI_CALLING']);
insert into pw select 'empty', create_lead('{"name":"Flow Three","company":"Flow Empty Co","email":"flow.three@example.com","phone":"9819940003","leadSource":"Walk-in"}', array['AI_CALLING']);

\echo '   a lead is sent only when it is Ready to buy'
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'ok', 'INCLUSIVE')$$, 'a New lead cannot be sent', 'Ready to buy');
reset role;
update customers set lead_status = 'CONTACTED' where id = (select id from pw where name = 'lead');
set role authenticated; select test.login('tm_a');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'ok', 'INCLUSIVE')$$, 'nor a Contacted one', 'Ready to buy');
reset role;
update customers set lead_status = 'INTERESTED' where id = (select id from pw where name = 'lead');
set role authenticated; select test.login('tm_a');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'ok', 'INCLUSIVE')$$, 'nor an Interested one', 'Ready to buy');
reset role;
update customers set lead_status = 'READY_TO_BUY' where id = (select id from pw where name = 'lead');
set role authenticated; select test.login('tm_a');

\echo '   the payment proof is mandatory'
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'ok', 'INCLUSIVE')$$, 'Ready to buy, but no proof: refused', 'Upload the screenshot or proof');
select test.must_fail($$select payment_proof_begin_upload((select id from pw where name = 'lead'), 'proof.exe', 'application/x-msdownload', 1000)$$, 'only images and PDF are accepted', 'image');
select test.must_fail($$select payment_proof_begin_upload((select id from pw where name = 'lead'), 'proof.png', 'image/png', 9000000)$$, 'at most 5 MB', '5 MB');
select test.login('tm_c');
select test.must_fail($$select payment_proof_begin_upload((select id from pw where name = 'lead'), 'proof.png', 'image/png', 1000)$$, 'Sales of another department cannot add a proof', 'NOT_FOUND');
select test.must_fail($$select payment_proofs_list((select id from pw where name = 'lead'))$$, 'nor list them', 'NOT_FOUND');
select test.login('acc_m');
select test.must_fail($$select payment_proof_begin_upload((select id from pw where name = 'lead'), 'proof.png', 'image/png', 1000)$$, 'Accounts has no access before the customer reaches it', 'NOT_FOUND');
select test.login('tm_a');
insert into pwf select 'lead1', (payment_proof_begin_upload((select id from pw where name = 'lead'), 'upi-screenshot.png', 'image/png', 1000)).id;
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'ok', 'INCLUSIVE')$$, 'a started but unfinished upload is no proof', 'Upload the screenshot or proof');
select test.login('tm_c');
select test.must_fail($$select payment_proof_complete_upload((select id from pwf where name = 'lead1'), 1000)$$, 'another person cannot finish my upload', 'NOT_FOUND');
select test.login('tm_a');
select payment_proof_complete_upload((select id from pwf where name = 'lead1'), 1000);
select test.check((select jsonb_array_length(payment_proofs_list((select id from pw where name = 'lead'))) = 1), 'the finished proof is listed');
select test.must_fail($$select test.send_accounts((select id from pw where name = 'lead'), 0, 'x')$$, 'the amount is still validated', 'agreed amount');
select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'Paid by UPI', 'INCLUSIVE');
reset role;
select test.check((select payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' and lifecycle_stage = 'LEAD' from customers where id = (select id from pw where name = 'lead')), 'sent: the lead is with Accounts');
select test.check((select count(*) = 1 from payment_proof_files f join payment_requests r on r.id = f.request_id where f.customer_id = (select id from pw where name = 'lead') and r.status = 'PENDING'), 'and the proof belongs to that request');
set role authenticated; select test.login('tm_a');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'lead'), 40000, 'again', 'INCLUSIVE')$$, 'a second send is refused', 'already with Accounts');
select test.must_fail($$select payment_proof_begin_upload((select id from pw where name = 'lead'), 'late.png', 'image/png', 1000)$$, 'Sales cannot add proofs while Accounts holds it', 'before the customer is sent|Accounts');

\echo '   Accounts sees the proof, adds its own, verifies and confirms: the customer moves to onboarding by itself'
select test.login('acc_m');
select test.check((select jsonb_array_length(payment_proofs_list((select id from pw where name = 'lead'))) = 1 and payment_proofs_list((select id from pw where name = 'lead')) -> 0 ->> 'source' = 'SALES'), 'Accounts sees the proof Sales uploaded, without a copy');
select test.check((payment_proof_download((select id from pwf where name = 'lead1'))).file_name = 'upi-screenshot.png', 'and may open it');
insert into pwf select 'lead2', (payment_proof_begin_upload((select id from pw where name = 'lead'), 'bank-receipt.pdf', 'application/pdf', 2000)).id;
select payment_proof_complete_upload((select id from pwf where name = 'lead2'), 2000);
select test.check((select jsonb_array_length(payment_proofs_list((select id from pw where name = 'lead'))) = 2), 'Accounts attached its own proof to the customer');
select accounts_set_order_gst((select id from pw where name = 'lead'), 0);
select accounts_record_payment((select id from pw where name = 'lead'), 'PART', 15000, 'UPI', 'FLOW-UTR-1', null, null, true);
select accounts_confirm_and_return((select id from pw where name = 'lead'), 'Verified against the bank statement');
reset role;
select test.check((select lifecycle_stage = 'ONBOARDING' and payment_workflow = 'PAYMENT_CONFIRMED' from customers where id = (select id from pw where name = 'lead')), 'confirmed: the same customer is now in onboarding');
select test.check((select count(*) = 1 from customers where company = 'Flow Lead Co'), 'no second customer record');
select test.check((select count(*) = 1 from payment_requests where customer_id = (select id from pw where name = 'lead') and status = 'CONFIRMED'), 'the request is closed as confirmed');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('tm_a') and entity_id = (select id from pw where name = 'lead') and type = 'PAYMENT_CONFIRMED'), 'Sales is told');
set role authenticated; select test.login('acc_m');
select test.must_fail($$select accounts_confirm_and_return((select id from pw where name = 'lead'), null)$$, 'a second confirm is refused', 'not waiting for payment confirmation');

\echo '   Potential: recording a payment no longer starts onboarding, and Sales cannot start it'
select test.login('tm_a');
select move_customer_to_potential((select id from pw where name = 'pot'), 50000, current_date + 7);
select move_customer_to_potential((select id from pw where name = 'empty'), 50000, current_date + 7);
select test.must_fail($$select start_customer_onboarding((select id from pw where name = 'pot'), 20000, 'UPI', null)$$, 'Start onboarding is closed for Sales', 'Onboarding starts when Accounts confirms');
select test.must_fail($$select start_customer_onboarding((select id from pw where name = 'pot'), 0, 'UPI', null)$$, 'with any amount', 'Onboarding starts when Accounts confirms');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'empty'), 50000, 'x', 'INCLUSIVE')$$, 'no payment recorded: cannot be sent', 'Record the payment');
select record_customer_payment((select id from pw where name = 'pot'), 20000, 'UPI');
reset role;
select test.check((select lifecycle_stage = 'POTENTIAL' and amount_received = 20000 and payment_workflow = 'NONE' from customers where id = (select id from pw where name = 'pot')), 'the payment is recorded and the customer stays on Potential');
select test.check((select count(*) = 1 from customer_payments where customer_id = (select id from pw where name = 'pot') and status = 'PENDING' and source = 'SALES'), 'as a pending payment');
select test.check((select count(*) = 0 from notifications where entity_id = (select id from pw where name = 'pot') and type = 'PAYMENT_TO_VERIFY'), 'Accounts is told when Sales sends the customer, not before');
set role authenticated; select test.login('tm_a');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'pot'), 50000, 'x', 'INCLUSIVE')$$, 'a payment but no proof: refused', 'Upload the screenshot or proof');
insert into pwf select 'pot1', (payment_proof_begin_upload((select id from pw where name = 'pot'), 'wrong.png', 'image/png', 1000)).id;
select payment_proof_complete_upload((select id from pwf where name = 'pot1'), 1000);
select send_lead_to_accounts((select id from pw where name = 'pot'), 50000, 'Part payment received', 'INCLUSIVE');
reset role;
select test.check((select lifecycle_stage = 'POTENTIAL' and payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' from customers where id = (select id from pw where name = 'pot')), 'sent from Potential: with Accounts, still a potential customer');
select test.check((select count(*) >= 1 from notifications where recipient_id in (select p.id from profiles p join departments d on d.id = p.department_id where d.slug = 'accounts') and entity_id = (select id from pw where name = 'pot') and type = 'PAYMENT_CONFIRMATION_REQUESTED'), 'Accounts is notified');
set role authenticated; select test.login('tm_a');
select test.must_fail($$select record_customer_payment((select id from pw where name = 'pot'), 1000, 'UPI')$$, 'Sales cannot record more while Accounts holds it', 'with Accounts');

\echo '   Accounts returns it with a reason; Sales corrects and sends again'
select test.login('tm_c');
select test.must_fail($$select accounts_return_to_leads((select id from pw where name = 'pot'), 'x')$$, 'only Accounts can return it', 'Only the Accounts department');
select test.login('acc_m');
select test.must_fail($$select accounts_return_to_leads((select id from pw where name = 'pot'), null)$$, 'a reason is mandatory', 'Tell Sales why');
select test.must_fail($$select accounts_return_to_leads((select id from pw where name = 'pot'), '   ')$$, 'not a blank one', 'Tell Sales why');
select accounts_return_to_leads((select id from pw where name = 'pot'), 'The screenshot is of another transaction');
reset role;
select test.check((select lifecycle_stage = 'POTENTIAL' and payment_workflow = 'RETURNED_FROM_ACCOUNTS' and amount_received = 0 from customers where id = (select id from pw where name = 'pot')), 'returned: back with Sales, still on Potential, the unverified payment no longer counts');
select test.check((select count(*) = 1 from customer_payments where customer_id = (select id from pw where name = 'pot') and status = 'REJECTED' and status_reason like '%another transaction%'), 'the payment was rejected with the reason');
select test.check((select count(*) = 1 from payment_requests where customer_id = (select id from pw where name = 'pot') and status = 'RETURNED' and resolution_note like '%another transaction%'), 'the request is closed as returned, with the reason');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('tm_a') and entity_id = (select id from pw where name = 'pot') and type = 'RETURNED_FROM_ACCOUNTS' and body like '%another transaction%'), 'Sales is told why');
set role authenticated; select test.login('tm_a');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'pot'), 50000, 'again', 'INCLUSIVE')$$, 'sending again without a new payment is refused', 'Record the payment');
select record_customer_payment((select id from pw where name = 'pot'), 20000, 'CASH');
select test.must_fail($$select send_lead_to_accounts((select id from pw where name = 'pot'), 50000, 'again', 'INCLUSIVE')$$, 'and without a NEW proof (the old one belongs to the returned request)', 'Upload the screenshot or proof');
insert into pwf select 'pot2', (payment_proof_begin_upload((select id from pw where name = 'pot'), 'right.png', 'image/png', 1000)).id;
select payment_proof_complete_upload((select id from pwf where name = 'pot2'), 1000);
select send_lead_to_accounts((select id from pw where name = 'pot'), 50000, 'Corrected: bank transfer receipt', 'INCLUSIVE');
reset role;
select test.check((select count(*) = 2 from payment_requests where customer_id = (select id from pw where name = 'pot')), 'a new request: the first one stays as history');
select test.check((select count(*) = 1 from payment_proof_files f join payment_requests r on r.id = f.request_id where f.id = (select id from pwf where name = 'pot2') and r.status = 'PENDING')
               and (select count(*) = 1 from payment_proof_files f join payment_requests r on r.id = f.request_id where f.id = (select id from pwf where name = 'pot1') and r.status = 'RETURNED'), 'each proof stays with its own request');

\echo '   Accounts verifies the corrected payment: onboarding starts by itself, and cannot be bypassed'
set role authenticated; select test.login('acc_m');
select accounts_set_order_gst((select id from pw where name = 'pot'), 0);
select accounts_verify_payment((select (p ->> 'id')::uuid from jsonb_array_elements(customer_payment_overview((select id from pw where name = 'pot')) -> 'payments') p where p ->> 'status' = 'PENDING' limit 1), null);
select accounts_confirm_and_return((select id from pw where name = 'pot'), 'Receipt matches the bank statement');
reset role;
select test.check((select lifecycle_stage = 'ONBOARDING' and payment_workflow = 'PAYMENT_CONFIRMED' and amount_verified = 20000 from customers where id = (select id from pw where name = 'pot')), 'the same customer is in onboarding with the verified payment');
select test.check((select accounts_confirmed_at is not null and payment_verified from customer_onboarding where customer_id = (select id from pw where name = 'pot')), 'the onboarding record says Accounts confirmed it');
select test.check((select count(*) = 1 from customer_activities where customer_id = (select id from pw where name = 'pot') and type = 'MOVED_TO_ONBOARDING'), 'one entry in the history');
set role authenticated; select test.login('tm_a');
select test.must_fail($$update customers set lifecycle_stage = 'ONBOARDING' where id = (select id from pw where name = 'empty')$$, 'Sales cannot move a customer by writing the table', 'permission denied|row-level|0 rows|violates');
select test.must_fail($$select start_customer_onboarding((select id from pw where name = 'empty'), 1000, 'UPI', null)$$, 'nor by the old function', 'Onboarding starts when Accounts confirms');
select test.check((select lifecycle_stage = 'POTENTIAL' from customers where id = (select id from pw where name = 'empty')), 'the customer without a payment is still on Potential');

reset role;
