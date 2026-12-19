-- =============================================================================
-- Recharges: the recorder chooses the Relationship Manager who is credited (20270524000100). The customer's own RM is the default; another active Support
-- member of the recorder's department may be chosen for that recharge only; nobody else may; the choice is audited and frozen with the recharge.
-- Uses rls_test.sql's fixtures (sup_plain, sup_b, sup_th, acc_m, sa, tm_a, dh_wbx). Synthetic data only; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Recharge: choose the Relationship Manager'
reset role;
\i supabase/migrations/20270522000100_recharge_rm_report.sql
\i supabase/migrations/20270524000100_recharge_choose_rm.sql
\i supabase/migrations/20270524000100_recharge_choose_rm.sql
-- a later migration redefines recharge_create and the choices: run it again so the database ends in the state the migrations leave it in
\i supabase/migrations/20270525000100_recharge_handled_by.sql

alter table public.support_recharge_events disable trigger support_recharge_events_append_only;
delete from support_recharge_events where recharge_id in (select id from support_recharges where customer_id in (select id from customers where phone like '90000010%'));
alter table public.support_recharge_events enable trigger support_recharge_events_append_only;
update support_recharge_files set recharge_id = null where file_name like 'crm-%';
delete from support_recharges where customer_id in (select id from customers where phone like '90000010%');
delete from support_recharge_files where file_name like 'crm-%';
delete from customer_activities where customer_id in (select id from customers where phone like '90000010%');
delete from customer_services where customer_id in (select id from customers where phone like '90000010%');
delete from customers where phone like '90000010%';
delete from notifications where type like 'RECHARGE\_%';
-- a revoked Support member of the department, made here (the people other suites leave behind depend on which suites ran before this one)
delete from test.users where name = 'crm_rev';
delete from auth.users where email = 'crm.rev@amuwa.com';
select test.create_auth_user('crm_rev', 'crm.rev@amuwa.com', '{"full_name":"Crm Revoked"}',
  jsonb_build_object('provisioned_by', test.id('sup_th'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Support')));
update public.profiles set status = 'REVOKED' where id = test.id('crm_rev');
create temp table rc (k text primary key, v text);
grant all on rc to authenticated, anon, service_role;
create function pg_temp.rv(p_k text) returns text language sql stable as $$ select v from rc where k = p_k $$;
grant execute on function pg_temp.rv(text) to authenticated, anon;
create function pg_temp.d() returns date language sql immutable as $$ select date '2020-03-03' $$;
grant execute on function pg_temp.d() to authenticated;
create function pg_temp.pid(p_email text) returns uuid language sql stable security definer as $$ select id from auth.users where email = p_email $$;
grant execute on function pg_temp.pid(text) to authenticated;
create function pg_temp.mk(p_key text, p_cust text, p_extra jsonb default '{}'::jsonb) returns void language plpgsql as $$
declare
  f public.support_recharge_files;
  r jsonb;
begin
  f := public.recharge_begin_upload('crm-' || p_key || '.png', 'image/png', 12345);
  perform public.recharge_complete_upload(f.id, 12345, 'etag');
  r := public.recharge_create(jsonb_build_object('kind', 'PANEL', 'customerId', pg_temp.rv(p_cust), 'rechargeDate', pg_temp.d(), 'billingType', 'NON_GST',
         'rechargeAmount', '111', 'gstAmount', '0', 'screenshotId', f.id) || p_extra);
  insert into rc values (p_key, r ->> 'id');
end $$;
grant execute on function pg_temp.mk(text, text, jsonb) to authenticated;
create function pg_temp.rid(p_k text) returns uuid language sql stable as $$ select v::uuid from rc where k = p_k $$;
grant execute on function pg_temp.rid(text) to authenticated;

\echo '   customers: C1 is sup_plain''s, C2 has no Relationship Manager'
set role authenticated;
select test.login('sup_plain');
select test.check((select (import_customer_data('{"customers":[{"row":3,"mobile":"9000001011","name":"Crm One","businessName":"CRM One Traders (TEST)"},{"row":4,"mobile":"9000001012","name":"Crm Two","businessName":"CRM Two Foods (TEST)"}]}'::jsonb, true) ->> 'committed')::boolean), 'setup: two customers of the Support member');
reset role;
insert into rc select 'c1', id::text from customers where phone = '9000001011';
insert into rc select 'c2', id::text from customers where phone = '9000001012';
set session_replication_role = replica;
update customers set team_id = (select team_id from profiles where id = pg_temp.pid('th.wab@amuwa.com')), owner_id = pg_temp.pid('th.wab@amuwa.com') where id = pg_temp.rv('c2')::uuid;
reset session_replication_role;
select test.check(private.support_member_of(pg_temp.rv('c1')::uuid) = test.id('sup_plain') and private.support_member_of(pg_temp.rv('c2')::uuid) is null, 'fixture: C1 has sup_plain as its Relationship Manager, C2 has none');

\echo '   the people who may be chosen'
-- an unknown e-mail would give an empty id, which the function reads as "no choice": every person used below must exist
select test.check((select count(*) = 6 and bool_and(pg_temp.pid(e) is not null) from unnest(array['a@amuwa.com', 'crm.rev@amuwa.com', 'dh.wbx@amuwa.com', 'c@amuwa.com', 'root@amuwa.com', 'dh.wab@amuwa.com']) e), 'fixture: the people named below exist');
set role authenticated;
select test.login('sup_plain');
select test.check((select exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = test.id('sup_b')::text and x ->> 'name' = 'Support B' and x ->> 'role' = 'TEAM_MEMBER' and x ->> 'teamName' is not null)
                          and exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = test.id('sup_th')::text and x ->> 'role' = 'TEAM_HEAD')
                          and exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('dh.wab@amuwa.com')::text and x ->> 'role' = 'DEPARTMENT_HEAD')
                          and exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = test.id('sup_plain')::text)
                          from (select recharge_rm_choices() as c) q), 'a Support member, a Team Lead and the Department Head of the department can be chosen, and so can the recorder');
select test.check((select not exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('a@amuwa.com')::text)
                          and not exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('crm.rev@amuwa.com')::text)
                          and not exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('dh.wbx@amuwa.com')::text)
                          and not exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('c@amuwa.com')::text)
                          and not exists (select 1 from jsonb_array_elements(c) x where x ->> 'id' = pg_temp.pid('root@amuwa.com')::text)
                          from (select recharge_rm_choices() as c) q), 'a Sales member, a revoked person, another department''s people and the Super Admin are not offered');
select test.login('acc_m');
select test.must_fail($$select recharge_rm_choices()$$, 'Accounts cannot read the choices (they do not record recharges)', 'FORBIDDEN');
select test.login('sa');
select test.must_fail($$select recharge_rm_choices()$$, 'nor can the Super Admin', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail($$select recharge_rm_choices()$$, 'nor a Sales member', 'FORBIDDEN');

\echo '   recording with and without a choice'
select test.login('sup_plain');
select pg_temp.mk('plain', 'c1');
select pg_temp.mk('same', 'c1', jsonb_build_object('rmId', test.id('sup_plain')));
select pg_temp.mk('blank', 'c1', jsonb_build_object('rmId', ''));
select pg_temp.mk('pick', 'c1', jsonb_build_object('rmId', test.id('sup_b')));
select pg_temp.mk('lead', 'c1', jsonb_build_object('rmId', test.id('sup_th')));
reset role;
select test.check((select count(*) = 3 and bool_and(rm_id = test.id('sup_plain')) from support_recharges where id in (pg_temp.rid('plain'), pg_temp.rid('same'), pg_temp.rid('blank'))),
                  'no choice, the customer''s own RM chosen again, and a blank choice all credit the customer''s own RM');
select test.check((select rm_id = test.id('sup_b') and rm_name = 'Support B' and rm_team_id = (select team_id from profiles where id = test.id('sup_b')) from support_recharges where id = pg_temp.rid('pick')),
                  'a chosen colleague is the RM of the recharge, with their name and team stored');
select test.check((select rm_id = test.id('sup_th') from support_recharges where id = pg_temp.rid('lead')), 'a Team Lead can be chosen');
select test.check(private.support_member_of(pg_temp.rv('c1')::uuid) = test.id('sup_plain'), 'the customer''s own Relationship Manager is not changed by the choice');
select test.check((select (metadata ->> 'rm_chosen_by_recorder')::boolean and metadata ->> 'rm_id' = test.id('sup_b')::text and metadata ->> 'customer_rm_id' = test.id('sup_plain')::text
                          from audit_logs where action = 'SUPPORT_RECHARGE_CREATED' and entity_id = pg_temp.rid('pick')), 'the audit log says it was chosen, who was chosen and who the customer''s own RM is');
select test.check((select not (metadata ->> 'rm_chosen_by_recorder')::boolean from audit_logs where action = 'SUPPORT_RECHARGE_CREATED' and entity_id = pg_temp.rid('plain')), 'and that the default was used when nothing was chosen');
select test.check((select (detail ->> 'rmChosen')::boolean and detail ->> 'customerRm' = test.id('sup_plain')::text from support_recharge_events where recharge_id = pg_temp.rid('pick') and action = 'CREATED'), 'the recharge timeline keeps it too');

\echo '   who may not be chosen'
set role authenticated;
select test.login('sup_plain');
select test.must_fail(format($$select pg_temp.mk('bad1', 'c1', '{"rmId":"%s"}')$$, pg_temp.pid('a@amuwa.com')), 'a Sales member is refused', 'active Support team member');
select test.must_fail(format($$select pg_temp.mk('bad2', 'c1', '{"rmId":"%s"}')$$, pg_temp.pid('crm.rev@amuwa.com')), 'a revoked person is refused', 'active Support team member');
select test.must_fail(format($$select pg_temp.mk('bad3', 'c1', '{"rmId":"%s"}')$$, pg_temp.pid('dh.wbx@amuwa.com')), 'a person of another department is refused', 'active Support team member');
select test.must_fail(format($$select pg_temp.mk('bad4', 'c1', '{"rmId":"%s"}')$$, pg_temp.pid('root@amuwa.com')), 'the Super Admin is refused', 'active Support team member');
select test.must_fail(format($$select pg_temp.mk('bad5', 'c1', '{"rmId":"%s"}')$$, gen_random_uuid()), 'an unknown person is refused', 'active Support team member');
select test.must_fail($$select pg_temp.mk('bad6', 'c1', '{"rmId":"not-an-id"}')$$, 'text that is not an id is refused', 'Choose the Relationship Manager');
reset role;
select test.check((select count(*) = 0 from support_recharges where customer_id = pg_temp.rv('c1')::uuid and id not in (select pg_temp.rid(k) from rc where k in ('plain', 'same', 'blank', 'pick', 'lead'))), 'a refused choice records nothing');

\echo '   a customer with no Relationship Manager'
set role authenticated;
select test.login('sup_th');
select test.must_fail($$select pg_temp.mk('none', 'c2')$$, 'without a choice it is still refused', 'no Relationship Manager yet');
select pg_temp.mk('none2', 'c2', jsonb_build_object('rmId', test.id('sup_b')));
reset role;
select test.check((select rm_id = test.id('sup_b') from support_recharges where id = pg_temp.rid('none2')), 'with a choice the recharge is recorded and credited to the chosen RM');

\echo '   a retry, the credit and what stays fixed'
set role authenticated;
select test.login('sup_plain');
select test.check((select (recharge_update(pg_temp.rid('pick'), jsonb_build_object('rechargeDate', pg_temp.d(), 'billingType', 'NON_GST', 'rechargeAmount', '111', 'gstAmount', '0', 'rmId', test.id('sup_th'))) ->> 'rmId')::uuid = test.id('sup_b')),
                  'editing the recharge cannot change the RM, even if one is sent');
select test.login('acc_m');
select test.check((select recharge_verify_payment(pg_temp.rid('pick'), 'RECEIVED', 'paid') ->> 'paymentStatus' = 'PAYMENT_RECEIVED'), 'Accounts confirm the recharge');
select test.check((select (x ->> 'verifiedAmount')::numeric = 111 and x ->> 'verifiedCount' = '1' and (x ->> 'pendingAmount')::numeric = 0 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), test.id('sup_b'), null, pg_temp.rv('c1')::uuid)) x),
                  'the amount is credited to the chosen RM in the RM-wise report, under the chosen RM''s name');
select test.check((select (x ->> 'pendingAmount')::numeric = 333 and x ->> 'pendingCount' = '3' and (x ->> 'verifiedAmount')::numeric = 0 from jsonb_array_elements(recharge_rm_report(pg_temp.d(), pg_temp.d(), test.id('sup_plain'), null, pg_temp.rv('c1')::uuid)) x),
                  'and not to the customer''s own RM, whose three recharges are still pending');
reset role;
select test.must_fail(format($$update support_recharges set rm_id = '%s' where id = '%s'$$, test.id('sup_plain'), pg_temp.rid('pick')), 'the RM of a recharge still cannot be rewritten afterwards', 'cannot be changed');
select test.check(not has_function_privilege('anon', 'public.recharge_rm_choices(uuid)', 'execute') and has_function_privilege('authenticated', 'public.recharge_rm_choices(uuid)', 'execute')
                  and not has_function_privilege('authenticated', 'private.recharge_rm_ok(uuid, uuid)', 'execute'), 'the choices are for signed-in people only, and the check itself is private');

delete from test.users where name = 'crm_rev';
delete from auth.users where email = 'crm.rev@amuwa.com';
-- leave nothing behind: the recharge queues of the tests that run after this one count every recharge in the database
alter table public.support_recharge_events disable trigger support_recharge_events_append_only;
delete from support_recharge_events where recharge_id in (select id from support_recharges where customer_id in (select id from customers where phone like '90000010%'));
alter table public.support_recharge_events enable trigger support_recharge_events_append_only;
update support_recharge_files set recharge_id = null where file_name like 'crm-%';
delete from support_recharges where customer_id in (select id from customers where phone like '90000010%');
delete from support_recharge_files where file_name like 'crm-%';
delete from customer_activities where customer_id in (select id from customers where phone like '90000010%');
delete from customer_services where customer_id in (select id from customers where phone like '90000010%');
delete from customers where phone like '90000010%';
delete from notifications where type like 'RECHARGE\_%' and created_at >= now() - interval '1 hour';
select test.check(not exists (select 1 from support_recharges where recharge_date = date '2020-03-03'), 'the test''s recharges are removed again');
\echo '--- Recharge: choose the Relationship Manager: done'
