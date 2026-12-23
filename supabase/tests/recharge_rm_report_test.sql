-- =============================================================================
-- Recharge RM report (20270522000100): the buckets Pending / Verified / Completed / Rejected / Not received kept apart, GST counted once, the filters,
-- the snapshot of the customer's department and the RM's name, and that a later RM change does not move an earlier recharge.
-- Uses rls_test.sql's fixtures (sup_plain, sup_b, tm_a, acc_m, sa, dh_wbx). Synthetic data only; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Recharge RM report'
reset role;
\i supabase/migrations/20270522000100_recharge_rm_report.sql
\i supabase/migrations/20270522000100_recharge_rm_report.sql
-- the later migrations redefine some of these functions: run them again so the database ends in the state the migrations leave it in
\i supabase/migrations/20270524000100_recharge_choose_rm.sql
\i supabase/migrations/20270525000100_recharge_handled_by.sql

alter table public.support_recharge_events disable trigger support_recharge_events_append_only;
delete from support_recharge_events where recharge_id in (select id from support_recharges where customer_id in (select id from customers where phone like '90000009%'));
alter table public.support_recharge_events enable trigger support_recharge_events_append_only;
update support_recharge_files set recharge_id = null where file_name like 'rrp-%';
delete from support_recharges where customer_id in (select id from customers where phone like '90000009%');
delete from support_recharge_files where file_name like 'rrp-%';
delete from customer_activities where customer_id in (select id from customers where phone like '90000009%');
delete from customer_services where customer_id in (select id from customers where phone like '90000009%');
delete from customers where phone like '90000009%';
delete from notifications where type like 'RECHARGE\_%';
create temp table rc (k text primary key, v text);
grant all on rc to authenticated, anon, service_role;
create function pg_temp.rv(p_k text) returns text language sql stable as $$ select v from rc where k = p_k $$;
grant execute on function pg_temp.rv(text) to authenticated, anon;
-- every recharge of this test has one old date, so the report can be asked for that day alone (other tests leave recharges for the same RMs)
create function pg_temp.d() returns date language sql immutable as $$ select date '2020-02-02' $$;
grant execute on function pg_temp.d() to authenticated;
create function pg_temp.mk(p_key text, p_cust text, p_kind text, p_extra jsonb default '{}'::jsonb) returns void language plpgsql as $$
declare
  f public.support_recharge_files;
  r jsonb;
begin
  f := public.recharge_begin_upload('rrp-' || p_key || '.png', 'image/png', 12345);
  perform public.recharge_complete_upload(f.id, 12345, 'etag');
  r := public.recharge_create(jsonb_build_object('kind', p_kind, 'customerId', pg_temp.rv(p_cust), 'rechargeDate', pg_temp.d(), 'billingType', 'NON_GST',
         'rechargeAmount', '100', 'gstAmount', '0', 'screenshotId', f.id) || p_extra);
  insert into rc values (p_key, r ->> 'id');
end $$;
grant execute on function pg_temp.mk(text, text, text, jsonb) to authenticated;
create function pg_temp.rid(p_k text) returns uuid language sql stable as $$ select v::uuid from rc where k = p_k $$;
grant execute on function pg_temp.rid(text) to authenticated;

\echo '   customers: C1 and C2 are sup_plain''s, C3 is sup_b''s'
set role authenticated;
select test.login('sup_plain');
select test.check((select (import_customer_data('{"customers":[{"row":3,"mobile":"9000000911","name":"Rrp One","businessName":"RRP One Traders (TEST)"},{"row":4,"mobile":"9000000912","name":"Rrp Two","businessName":"RRP Two Stores (TEST)"}]}'::jsonb, true) ->> 'committed')::boolean), 'setup: two customers of sup_plain');
select test.login('sup_b');
select test.check((select (import_customer_data('{"customers":[{"row":3,"mobile":"9000000913","name":"Rrp Three","businessName":"RRP Three Foods (TEST)"}]}'::jsonb, true) ->> 'committed')::boolean), 'setup: a customer of sup_b');
reset role;
insert into rc select 'c1', id::text from customers where phone = '9000000911';
insert into rc select 'c2', id::text from customers where phone = '9000000912';
insert into rc select 'c3', id::text from customers where phone = '9000000913';

-- sup_plain records: pending Panel 100, verified Message 200, completed GST Panel 300 + 54, rejected Panel 400, not received Message 500
set role authenticated;
select test.login('sup_plain');
select pg_temp.mk('pend', 'c1', 'PANEL');
select pg_temp.mk('ver', 'c1', 'MESSAGE', '{"rechargeAmount":"200"}');
select pg_temp.mk('comp', 'c2', 'PANEL', '{"billingType":"GST","rechargeAmount":"300","gstAmount":"54","gstNumber":"27AAPFU0939F1ZV"}');
select pg_temp.mk('rej', 'c2', 'PANEL', '{"rechargeAmount":"400"}');
select pg_temp.mk('nr', 'c1', 'MESSAGE', '{"rechargeAmount":"500"}');
select test.login('sup_b');
select pg_temp.mk('other', 'c3', 'PANEL', '{"rechargeAmount":"700"}');
select test.login('acc_m');
select test.check((select recharge_verify_payment(pg_temp.rid('ver'), 'RECEIVED', 'paid') ->> 'paymentStatus' = 'PAYMENT_RECEIVED'), 'Accounts confirm the Message recharge');
select test.check((select recharge_verify_payment(pg_temp.rid('comp'), 'RECEIVED', 'paid') ->> 'paymentStatus' = 'PAYMENT_RECEIVED'), 'Accounts confirm the GST Panel recharge');
select test.check((select recharge_verify_payment(pg_temp.rid('rej'), 'REJECTED', 'wrong screenshot') ->> 'paymentStatus' = 'REJECTED'), 'Accounts reject one');
select test.check((select recharge_verify_payment(pg_temp.rid('nr'), 'NOT_RECEIVED', 'not in the account') ->> 'paymentStatus' = 'PAYMENT_NOT_RECEIVED'), 'Accounts mark one as not received');
select test.check((select recharge_verify_payment(pg_temp.rid('other'), 'RECEIVED', 'paid') ->> 'paymentStatus' = 'PAYMENT_RECEIVED'), 'and the colleague''s own customer''s');
reset role;
update support_recharges set invoice_status = 'GENERATED' where id = pg_temp.rid('comp');
update support_recharges set invoice_status = 'FAILED' where id = pg_temp.rid('other');
set role authenticated;

\echo '   snapshot'
reset role;
select test.check((select customer_department_id = (select department_id from customers where id = r.customer_id) and customer_department_id is not null and rm_name = (select full_name from profiles where id = test.id('sup_plain'))
                          from support_recharges r where r.id = pg_temp.rid('pend')), 'the customer''s department and the RM''s name are stored when the recharge is made');
set role authenticated;

\echo '   the report'
select test.login('sup_plain');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 1), 'the RM sees only their own credited recharges');
select test.check((select x ->> 'rmId' = test.id('sup_plain')::text
                          and (x ->> 'pendingAmount')::numeric = 100 and x ->> 'pendingCount' = '1'
                          and (x ->> 'verifiedAmount')::numeric = 200 and x ->> 'verifiedCount' = '1'
                          and (x ->> 'completedAmount')::numeric = 354 and x ->> 'completedCount' = '1'
                          and (x ->> 'rejectedAmount')::numeric = 400 and x ->> 'rejectedCount' = '1'
                          and (x ->> 'notReceivedAmount')::numeric = 500 and x ->> 'notReceivedCount' = '1'
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x), 'every bucket is apart: pending 100, verified 200, completed 354, rejected 400, not received 500');
select test.check((select (x ->> 'totalAmount')::numeric = 554 and x ->> 'totalCount' = '2' and (x ->> 'panelAmount')::numeric = 354 and x ->> 'panelCount' = '1'
                          and (x ->> 'messageAmount')::numeric = 200 and x ->> 'messageCount' = '1' and (x ->> 'rechargeAmount')::numeric = 500 and (x ->> 'gstAmount')::numeric = 54
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x), 'only confirmed money is the total (verified + completed), and the GST is counted once: 500 + 54 = 554');
select test.check((select (x ->> 'totalAmount')::numeric = (y ->> 'totalAmount')::numeric and x ->> 'totalCount' = y ->> 'totalCount' and (x ->> 'pendingAmount')::numeric = (y ->> 'pendingAmount')::numeric
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x, jsonb_array_elements(recharge_rm_performance(pg_temp.d(), pg_temp.d())) y), 'the old report and the new one agree on the verified total and the pending amount');
select test.check((select (x ->> 'totalAmount')::numeric = 200 and x ->> 'panelCount' = '0' from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, 'MESSAGE')) x), 'the type filter: Message only');
select test.check((select (x ->> 'totalAmount')::numeric = 0 and (x ->> 'rejectedAmount')::numeric = 400 and (x ->> 'pendingAmount')::numeric = 0 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, 'REJECTED')) x), 'the status filter: Rejected only');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, 'COMPLETED')) = 1 and (recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, 'COMPLETED') -> 0 ->> 'completedAmount')::numeric = 354), 'the status filter: Completed only');
select test.check((select (x ->> 'pendingAmount')::numeric = 100 and (x ->> 'notReceivedAmount')::numeric = 500 and (x ->> 'verifiedAmount')::numeric = 200 and (x ->> 'completedAmount')::numeric = 0
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, pg_temp.rv('c1')::uuid)) x), 'the customer filter: customer 1 has pending 100, verified 200, not received 500');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, (select department_id from customers where id = pg_temp.rv('c1')::uuid))) = 1), 'the department filter finds the customer''s department');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, gen_random_uuid())) = 0), '... and another department finds nothing');
select test.check((select jsonb_array_length(recharge_rm_report(current_date + 5, null)) = 0), 'the date range is applied');
select test.must_fail($$select recharge_rm_report(pg_temp.d(), pg_temp.d(), null, 'OTHER')$$, 'an unknown type is refused', 'Panel or Message');
select test.must_fail($$select recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, 'DONE')$$, 'an unknown status is refused', 'Choose Pending');
select test.must_fail($$select recharge_rm_report(current_date, current_date - 3)$$, 'a reversed date range is refused', 'must not be after');

\echo '   who sees what'
select test.login('sup_plain');
select test.check((select jsonb_array_length(f -> 'rms') >= 1 and (f -> 'rms') @> jsonb_build_array(jsonb_build_object('id', test.id('sup_plain'), 'name', (select full_name from profiles where id = test.id('sup_plain'))))
                          and (f -> 'customers') @> jsonb_build_array(jsonb_build_object('id', pg_temp.rv('c1'), 'name', 'RRP One Traders (TEST)')) and jsonb_array_length(f -> 'departments') >= 1
                          and not ((f -> 'customers') @> jsonb_build_array(jsonb_build_object('id', pg_temp.rv('c3'), 'name', 'RRP Three Foods (TEST)')))
                          from (select recharge_report_filters() as f) q), 'the filter choices hold the RMs, customers and departments the caller can see, and not a colleague''s customer');
select test.login('sup_b');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 1 and recharge_rm_report(pg_temp.d(), pg_temp.d()) -> 0 ->> 'rmId' = test.id('sup_b')::text and (recharge_rm_report(pg_temp.d(), pg_temp.d()) -> 0 ->> 'totalAmount')::numeric = 700), 'another RM sees only their own: 700 for a recharge whose invoice failed to send (still Completed)');
select test.login('acc_m');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 2), 'Accounts see every RM');
select test.login('sa');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 2), 'the Super Admin sees every RM');
select test.login('tm_a');
select test.must_fail($$select recharge_report_filters()$$, 'a Sales member cannot read the filter choices', 'FORBIDDEN');
select test.must_fail($$select recharge_rm_report(pg_temp.d(), pg_temp.d())$$, 'a Sales member cannot read the report', 'FORBIDDEN');
select test.login('dh_wbx');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 0), 'another department''s head sees none of the RMs');
reset role;
select test.check(not has_function_privilege('anon', 'public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text, uuid)', 'execute')
                  and has_function_privilege('authenticated', 'public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text, uuid)', 'execute'), 'an anonymous caller cannot run the report');

\echo '   history stays when the RM changes'
set session_replication_role = replica;
update customers set owner_id = test.id('sup_b'), team_id = (select team_id from profiles where id = test.id('sup_b')) where id = pg_temp.rv('c1')::uuid;
reset session_replication_role;
select test.check(private.support_member_of(pg_temp.rv('c1')::uuid) = test.id('sup_b'), 'fixture: the customer now belongs to sup_b');
set role authenticated;
select test.login('acc_m');
select test.check((select (x ->> 'totalAmount')::numeric = 554 and (x ->> 'pendingAmount')::numeric = 100 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), test.id('sup_plain'))) x), 'after the customer moves to another RM the earlier recharges stay with the first RM');
reset role;
select test.must_fail(format($$update support_recharges set rm_id = '%s' where id = '%s'$$, test.id('sup_b'), pg_temp.rid('pend')), 'the RM of a recharge cannot be rewritten', 'cannot be changed');

-- leave nothing behind: the recharge queues of the tests that run after this one (invoices) count every recharge in the database
reset role;
alter table public.support_recharge_events disable trigger support_recharge_events_append_only;
delete from support_recharge_events where recharge_id in (select id from support_recharges where customer_id in (select id from customers where phone like '90000009%'));
alter table public.support_recharge_events enable trigger support_recharge_events_append_only;
update support_recharge_files set recharge_id = null where file_name like 'rrp-%';
delete from support_recharges where customer_id in (select id from customers where phone like '90000009%');
delete from support_recharge_files where file_name like 'rrp-%';
delete from customer_activities where customer_id in (select id from customers where phone like '90000009%');
delete from customer_services where customer_id in (select id from customers where phone like '90000009%');
delete from customers where phone like '90000009%';
delete from notifications where type like 'RECHARGE\_%' and created_at >= now() - interval '1 hour';
select test.check(not exists (select 1 from support_recharges where recharge_date = date '2020-02-02'), 'the test''s recharges are removed again');
\echo '--- Recharge RM report: done'
