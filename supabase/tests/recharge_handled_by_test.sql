-- =============================================================================
-- Recharges: who handled the recharge, apart from the customer's own Relationship Manager (20270525000100).
-- Uses rls_test.sql's fixtures (sup_plain, sup_b, sup_th, acc_m, sa, tm_a, dh_wbx, and the Whatsbox people). Synthetic data only; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Recharge: who handled it'
reset role;
\i supabase/migrations/20270522000100_recharge_rm_report.sql
\i supabase/migrations/20270524000100_recharge_choose_rm.sql
\i supabase/migrations/20270525000100_recharge_handled_by.sql
\i supabase/migrations/20270525000100_recharge_handled_by.sql

alter table public.support_recharge_events disable trigger support_recharge_events_append_only;
delete from support_recharge_events where recharge_id in (select id from support_recharges where customer_id in (select id from customers where phone like '90000011%'));
alter table public.support_recharge_events enable trigger support_recharge_events_append_only;
update support_recharge_files set recharge_id = null where file_name like 'hb-%';
delete from support_recharges where customer_id in (select id from customers where phone like '90000011%');
delete from support_recharge_files where file_name like 'hb-%';
delete from customer_activities where customer_id in (select id from customers where phone like '90000011%');
delete from customer_services where customer_id in (select id from customers where phone like '90000011%');
delete from customers where phone like '90000011%';
delete from notifications where type like 'RECHARGE\_%';
create temp table rc (k text primary key, v text);
grant all on rc to authenticated, anon, service_role;
create function pg_temp.rv(p_k text) returns text language sql stable as $$ select v from rc where k = p_k $$;
grant execute on function pg_temp.rv(text) to authenticated, anon;
create function pg_temp.d() returns date language sql immutable as $$ select date '2020-04-04' $$;
grant execute on function pg_temp.d() to authenticated;
create function pg_temp.pid(p_email text) returns uuid language sql stable security definer as $$ select id from auth.users where email = p_email $$;
grant execute on function pg_temp.pid(text) to authenticated;
create function pg_temp.rid(p_k text) returns uuid language sql stable as $$ select v::uuid from rc where k = p_k $$;
grant execute on function pg_temp.rid(text) to authenticated;
create function pg_temp.mk(p_key text, p_cust text, p_kind text, p_extra jsonb default '{}'::jsonb) returns void language plpgsql as $$
declare
  f public.support_recharge_files;
  r jsonb;
begin
  f := public.recharge_begin_upload('hb-' || p_key || '.png', 'image/png', 12345);
  perform public.recharge_complete_upload(f.id, 12345, 'etag');
  r := public.recharge_create(jsonb_build_object('kind', p_kind, 'customerId', pg_temp.rv(p_cust), 'rechargeDate', pg_temp.d(), 'billingType', 'NON_GST',
         'rechargeAmount', '100', 'gstAmount', '0', 'screenshotId', f.id) || p_extra);
  insert into rc values (p_key, r ->> 'id');
end $$;
grant execute on function pg_temp.mk(text, text, text, jsonb) to authenticated;

\echo '   customers: C1 and C2 are sup_plain''s, C3 is sup_b''s'
set role authenticated;
select test.login('sup_plain');
select test.check((select (import_customer_data('{"customers":[{"row":3,"mobile":"9000001111","name":"Hb One","businessName":"HB One Traders (TEST)"},{"row":4,"mobile":"9000001112","name":"Hb Two","businessName":"HB Two Foods (TEST)"}]}'::jsonb, true) ->> 'committed')::boolean), 'setup: two customers of the Support member');
select test.login('sup_b');
select test.check((select (import_customer_data('{"customers":[{"row":3,"mobile":"9000001113","name":"Hb Three","businessName":"HB Three Stores (TEST)"}]}'::jsonb, true) ->> 'committed')::boolean), 'setup: a customer of the colleague');
reset role;
insert into rc select 'c1', id::text from customers where phone = '9000001111';
insert into rc select 'c2', id::text from customers where phone = '9000001112';
insert into rc select 'c3', id::text from customers where phone = '9000001113';
select test.check((select count(*) = 6 and bool_and(pg_temp.pid(e) is not null) from unnest(array['a@amuwa.com', 'dh.wbx@amuwa.com', 'c@amuwa.com', 'root@amuwa.com', 'dh.wab@amuwa.com', 'sup.lead@amuwa.com']) e), 'fixture: the people named below exist');

\echo '   who may be chosen: the customer''s department'
set role authenticated;
select test.login('sup_plain');
select test.check((select exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = test.id('sup_b')::text and x ->> 'name' = 'Support B' and nullif(x ->> 'designation', '') is not null and x ->> 'teamName' is not null)
                          and exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = test.id('sup_th')::text and x ->> 'designation' is not null)
                          and exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('dh.wab@amuwa.com')::text)
                          and exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = test.id('sup_plain')::text)
                          from (select recharge_rm_choices(pg_temp.rv('c1')::uuid) as c) q), 'for a customer: Support members, a Team Lead, the Department Head and the recorder, each with a designation and a team');
select test.check((select not exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' in (pg_temp.pid('a@amuwa.com')::text, pg_temp.pid('dh.wbx@amuwa.com')::text, pg_temp.pid('c@amuwa.com')::text, pg_temp.pid('root@amuwa.com')::text))
                          from (select recharge_rm_choices(pg_temp.rv('c1')::uuid) as c) q), 'a Sales member and other departments'' people are not offered');
select test.check((select jsonb_array_length(recharge_rm_choices()) >= 4 from (select 1) q), 'without a customer the recorder''s own department is listed (as before)');
select test.must_fail($$select recharge_rm_choices(gen_random_uuid())$$, 'an unknown customer is not found', 'NOT_FOUND');
select test.login('acc_m');
select test.must_fail($$select recharge_rm_choices()$$, 'Accounts cannot read the choices', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail($$select recharge_rm_choices()$$, 'a Sales member cannot read the choices', 'FORBIDDEN');

\echo '   recording: by the customer''s own RM and by another employee'
select test.login('sup_plain');
select pg_temp.mk('own', 'c1', 'PANEL');
select pg_temp.mk('cov', 'c1', 'PANEL', jsonb_build_object('rechargeAmount', '5000', 'rmId', test.id('sup_b')));
select pg_temp.mk('msg', 'c2', 'MESSAGE', jsonb_build_object('rechargeAmount', '700', 'rmId', test.id('sup_b')));
select test.login('sup_b');
select pg_temp.mk('rej', 'c3', 'PANEL', jsonb_build_object('rechargeAmount', '400', 'rmId', test.id('sup_plain')));
select test.must_fail(format($$select pg_temp.mk('bad1', 'c3', 'PANEL', '{"rmId":"%s"}')$$, pg_temp.pid('dh.wbx@amuwa.com')), 'another department''s Department Head is refused', 'customer''s department');
select test.must_fail(format($$select pg_temp.mk('bad2', 'c3', 'MESSAGE', '{"rmId":"%s"}')$$, pg_temp.pid('a@amuwa.com')), 'a Sales member is refused (Message recharge too)', 'customer''s department');
reset role;
select test.check((select rm_id = test.id('sup_plain') and assigned_rm_id = test.id('sup_plain') and assigned_rm_name = 'Support Member' from support_recharges where id = pg_temp.rid('own')), 'by the customer''s own RM: the handler and the customer''s RM are the same person');
select test.check((select rm_id = test.id('sup_b') and rm_name = 'Support B' and assigned_rm_id = test.id('sup_plain') and assigned_rm_name = 'Support Member' and created_by = test.id('sup_plain')
                          from support_recharges where id = pg_temp.rid('cov')), 'by another employee of the department: attributed to them, the customer''s RM and the recorder kept apart');
select test.check((select rm_id = test.id('sup_b') and assigned_rm_id = test.id('sup_plain') and kind = 'MESSAGE' from support_recharges where id = pg_temp.rid('msg')), 'a Message recharge works the same');
select test.check(private.support_member_of(pg_temp.rv('c1')::uuid) = test.id('sup_plain') and private.support_member_of(pg_temp.rv('c2')::uuid) = test.id('sup_plain'), 'the customers'' own Relationship Managers are unchanged');
select test.check((select count(*) = 0 from support_recharges where rm_id is not null and assigned_rm_id is null), 'every recharge with a handler has its customer''s RM kept (the older ones were filled in by the migration)');

\echo '   Accounts verify; the buckets'
set role authenticated;
select test.login('acc_m');
select test.check((select recharge_verify_payment(pg_temp.rid('cov'), 'RECEIVED', 'paid') ->> 'paymentStatus' = 'PAYMENT_RECEIVED'), 'Accounts confirm the recharge handled for a colleague');
select test.check((select recharge_verify_payment(pg_temp.rid('msg'), 'RECEIVED', 'paid') ->> 'paymentStatus' = 'PAYMENT_RECEIVED'), 'and the Message recharge');
select test.check((select recharge_verify_payment(pg_temp.rid('rej'), 'REJECTED', 'wrong screenshot') ->> 'paymentStatus' = 'REJECTED'), 'and reject one');
reset role;
update support_recharges set invoice_status = 'GENERATED' where id = pg_temp.rid('msg');
set role authenticated;
select test.login('acc_m');
select test.check((select j ->> 'rmName' = 'Support B' and j ->> 'assignedRmName' = 'Support Member' and j ->> 'createdByName' = 'Support Member' and nullif(j ->> 'customerDepartmentName', '') is not null and j ->> 'paymentStatus' = 'PAYMENT_RECEIVED'
                          from (select recharge_get(pg_temp.rid('cov')) as j) q), 'Accounts see the handler, the customer''s RM, the recorder and the customer''s department on the recharge');

\echo '   the report: the amount is the handler''s'
select test.check((select x ->> 'rmId' = test.id('sup_b')::text and (x ->> 'totalAmount')::numeric = 5700 and (x ->> 'panelAmount')::numeric = 5000 and x ->> 'panelCount' = '1' and (x ->> 'messageAmount')::numeric = 700 and x ->> 'messageCount' = '1'
                          and (x ->> 'verifiedAmount')::numeric = 5000 and (x ->> 'completedAmount')::numeric = 700 and (x ->> 'pendingAmount')::numeric = 0 and (x ->> 'rejectedAmount')::numeric = 0
                          and (x ->> 'coveredAmount')::numeric = 5700 and x ->> 'coveredCount' = '2'
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x where x ->> 'rmId' = test.id('sup_b')::text), 'the handler gets the 5,000 Panel and 700 Message: total 5,700, verified 5,000, completed 700, all of it for colleagues'' customers');
select test.check((select x ->> 'rmId' = test.id('sup_plain')::text and (x ->> 'totalAmount')::numeric = 0 and (x ->> 'pendingAmount')::numeric = 100 and x ->> 'pendingCount' = '1' and (x ->> 'rejectedAmount')::numeric = 400 and x ->> 'rejectedCount' = '1'
                          and (x ->> 'coveredAmount')::numeric = 0
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x where x ->> 'rmId' = test.id('sup_plain')::text), 'the customer''s own RM gets nothing from the 5,700 handled by a colleague: only her own pending 100 and the rejected 400');
select test.check((select sum((x ->> 'totalAmount')::numeric) = 5700 and sum((x ->> 'pendingAmount')::numeric) = 100 and sum((x ->> 'rejectedAmount')::numeric) = 400 and jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 2
                          from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x), 'nothing is counted twice: 5,700 confirmed, 100 pending, 400 rejected across both people');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, null, test.id('sup_plain'))) = 2
                          and (select (x ->> 'totalAmount')::numeric from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, null, test.id('sup_plain'))) x where x ->> 'rmId' = test.id('sup_b')::text) = 5700
                          and not exists (select 1 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, null, test.id('sup_plain'))) x where (x ->> 'rejectedAmount')::numeric > 0)),
                  'the original-RM filter: customers of the first RM only (the rejected 400 was for the colleague''s customer)');
select test.check((select jsonb_array_length(x) = 1 and x -> 0 ->> 'rmId' = test.id('sup_plain')::text and (x -> 0 ->> 'rejectedAmount')::numeric = 400
                          from (select recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, null, test.id('sup_b')) as x) q), 'and the colleague''s customers: handled by the first RM, rejected 400');
select test.check((select (x ->> 'totalAmount')::numeric = 5000 and x ->> 'messageCount' = '0' from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), test.id('sup_b'), 'PANEL')) x), 'the handler and type filters together: Panel only');
select test.check((select (x ->> 'totalAmount')::numeric = 700 and x ->> 'panelCount' = '0' from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), test.id('sup_b'), 'MESSAGE', null, null, 'COMPLETED')) x), 'Message and Completed together');
select test.check((select jsonb_array_length(f -> 'assignedRms') >= 2 and (f -> 'assignedRms') @> jsonb_build_array(jsonb_build_object('id', test.id('sup_plain'), 'name', 'Support Member'))
                          from (select recharge_report_filters() as f) q), 'the filter choices include the customers'' own RMs');

\echo '   the customer''s RM changes later: the history does not'
reset role;
set session_replication_role = replica;
update customers set owner_id = test.id('sup_b'), team_id = (select team_id from profiles where id = test.id('sup_b')) where id = pg_temp.rv('c1')::uuid;
reset session_replication_role;
select test.check(private.support_member_of(pg_temp.rv('c1')::uuid) = test.id('sup_b'), 'fixture: the customer now belongs to the colleague');
set role authenticated;
select test.login('sup_plain');
select pg_temp.mk('later', 'c1', 'PANEL', jsonb_build_object('rechargeAmount', '300'));
reset role;
select test.check((select assigned_rm_id = test.id('sup_b') and rm_id = test.id('sup_b') from support_recharges where id = pg_temp.rid('later')), 'a new recharge goes to the new RM');
select test.check((select assigned_rm_id = test.id('sup_plain') and rm_id = test.id('sup_b') from support_recharges where id = pg_temp.rid('cov')), 'the earlier recharge keeps its handler and the customer''s RM of that day');
select test.must_fail(format($$update support_recharges set assigned_rm_id = '%s' where id = '%s'$$, test.id('sup_b'), pg_temp.rid('cov')), 'the customer''s RM of a recharge cannot be rewritten', 'cannot be changed');
select test.must_fail(format($$update support_recharges set rm_id = '%s' where id = '%s'$$, test.id('sup_plain'), pg_temp.rid('cov')), 'nor the handler', 'cannot be changed');
set role authenticated;
select test.login('acc_m');
select test.check((select (x ->> 'totalAmount')::numeric = 5700 and (x ->> 'pendingAmount')::numeric = 300 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), test.id('sup_b'))) x), 'the report: the earlier 5,700 is unchanged, the new 300 is pending');
select test.check((select (x ->> 'totalAmount')::numeric = 5700 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), null, null, null, null, null, test.id('sup_plain'))) x where x ->> 'rmId' = test.id('sup_b')::text), 'and the earlier customer''s-RM view is unchanged');

\echo '   who sees what'
select test.login('sup_b');
select test.check((select exists (select 1 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d())) x where x ->> 'rmId' = test.id('sup_b')::text and (x ->> 'totalAmount')::numeric = 5700)), 'the handler sees what is credited to them');
select test.login('dh_wbx');
select test.check((select jsonb_array_length(recharge_rm_report(pg_temp.d(), pg_temp.d())) = 0), 'another department''s head sees none');
reset role;
select test.check(not has_function_privilege('anon', 'public.recharge_rm_choices(uuid)', 'execute') and has_function_privilege('authenticated', 'public.recharge_rm_choices(uuid)', 'execute')
                  and not has_function_privilege('anon', 'public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text, uuid)', 'execute'), 'the new functions are for signed-in people only');

-- leave nothing behind: the recharge queues of the tests that run after this one count every recharge in the database
alter table public.support_recharge_events disable trigger support_recharge_events_append_only;
delete from support_recharge_events where recharge_id in (select id from support_recharges where customer_id in (select id from customers where phone like '90000011%'));
alter table public.support_recharge_events enable trigger support_recharge_events_append_only;
update support_recharge_files set recharge_id = null where file_name like 'hb-%';
delete from support_recharges where customer_id in (select id from customers where phone like '90000011%');
delete from support_recharge_files where file_name like 'hb-%';
delete from customer_activities where customer_id in (select id from customers where phone like '90000011%');
delete from customer_services where customer_id in (select id from customers where phone like '90000011%');
delete from customers where phone like '90000011%';
delete from notifications where type like 'RECHARGE\_%' and created_at >= now() - interval '1 hour';
select test.check(not exists (select 1 from support_recharges where recharge_date = date '2020-04-04'), 'the test''s recharges are removed again');
\echo '--- Recharge: who handled it: done'
