-- =============================================================================
-- META-001 / META-002: a customer the Meta Verifier sent back (migration 20270405000100). Runs after sales_meta_handoff_test.sql and reuses its
-- users: tm_a (Sales, the owner), tm_c (Sales of another department), late_verifier (Meta Verifier), late_consultant (Technical Consultant).
-- Walks the whole round with a client login: send-back -> Sales sees it -> the client corrects in the portal -> the same application is back in the
-- verifier's queue -> the verifier approves; then a second round, a retry, no active verifier, and the Technical Consultant route (unchanged).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 76. Meta Verifier send-back, client correction, resubmission'
reset role;
delete from customers where company in ('Sendback Meta Co', 'Sendback Other Co', 'Sendback Tech Co');
update profiles set status = 'ACTIVE' where id = test.id('late_verifier');
create temp table sb (name text primary key, id uuid);
grant all on sb to authenticated, service_role;
set role authenticated;
select test.login('tm_a');
insert into sb select 'meta', create_lead('{"name":"Sendback One","company":"Sendback Meta Co","email":"sendback.one@example.com","whatsapp":"+91 98199 30001","phone":"9819930001","leadSource":"Walk-in"}', array['WHATSAPP_API']);
insert into sb select 'other', create_lead('{"name":"Sendback Two","company":"Sendback Other Co","email":"sendback.two@example.com","whatsapp":"+91 98199 30002","phone":"9819930002","leadSource":"Walk-in"}', array['WHATSAPP_API']);
insert into sb select 'tech', create_lead('{"name":"Sendback Three","company":"Sendback Tech Co","email":"sendback.three@example.com","phone":"9819930003","leadSource":"Walk-in"}', array['AI_CALLING']);
reset role;
update customers set lifecycle_stage = 'POTENTIAL', deal_amount = 1000, amount_received = 1000, stage_changed_at = now() where id in (select id from sb);
set role authenticated;
select test.login('tm_a');
select test.start_onboarding(id, 0, 'UPI', null) from sb;  -- fixture: Sales can no longer start onboarding itself (20270406000200)
reset role;
insert into customer_onboarding_entries (customer_id, item_code, value, status, saved_at)
select a.id, i.code, case when i.kind = 'YES_NO' then 'YES' else 'saved' end, 'SAVED', now()
  from sb a cross join lateral private.customer_items(a.id) i
on conflict (customer_id, item_code) do nothing;
select private.refresh_onboarding_progress(id) from sb;
update customer_onboarding set accounts_confirmed_at = now(), sent_to_accounts_at = now() where customer_id in (select id from sb);
-- a login for each client
select test.create_auth_user('sb_client_meta', 'sendback.one.login@example.com', '{}'::jsonb, jsonb_build_object('provider', 'email', 'client_customer_id', (select id from sb where name = 'meta')));
select test.create_auth_user('sb_client_other', 'sendback.two.login@example.com', '{}'::jsonb, jsonb_build_object('provider', 'email', 'client_customer_id', (select id from sb where name = 'other')));
select test.create_auth_user('sb_client_tech', 'sendback.three.login@example.com', '{}'::jsonb, jsonb_build_object('provider', 'email', 'client_customer_id', (select id from sb where name = 'tech')));
insert into customer_client_accounts (customer_id, auth_user_id, email) values
  ((select id from sb where name = 'meta'), test.id('sb_client_meta'), 'sendback.one.login@example.com'),
  ((select id from sb where name = 'other'), test.id('sb_client_other'), 'sendback.two.login@example.com'),
  ((select id from sb where name = 'tech'), test.id('sb_client_tech'), 'sendback.three.login@example.com');
set role authenticated;
select test.login('tm_a');
select forward_onboarding_to_support(id) from sb;

\echo '   the verifier sends the application back (two items wrong)'
select test.login('late_verifier');
select review_onboarding_entry((select id from sb where name = 'meta'), 'BUSINESS_NAME', 'REJECTED', 'The name does not match the GST certificate');
select review_onboarding_entry((select id from sb where name = 'meta'), 'BUSINESS_ADDRESS', 'REJECTED', 'The address is incomplete');
select review_onboarding_entry((select id from sb where name = 'other'), 'BUSINESS_NAME', 'REJECTED', 'Name is wrong');
select return_onboarding_to_sales((select id from sb where name = 'meta'), 'Please correct the name and the address');
select return_onboarding_to_sales((select id from sb where name = 'other'), 'Please correct the name');
select test.check((select returned_at is not null and forwarded_to_support_at is null from customer_onboarding where customer_id = (select id from sb where name = 'meta')) is not distinct from true,
  'it left the verifier''s queue');
select test.must_fail($$select review_onboarding_entry((select id from sb where name = 'meta'), 'BUSINESS_NAME', 'VERIFIED', null)$$, 'and cannot be approved while it is with Sales', 'NOT_FOUND');

\echo '   META-001: Sales can open the customer it was sent back to, and sees why'
select test.login('tm_a');
select test.check((select count(*) = 1 from customers where id = (select id from sb where name = 'meta')), 'the owner still sees the customer');
select test.check((select count(*) = 2 from jsonb_array_elements(customer_onboarding_checklist((select id from sb where name = 'meta'))) i
                    where i -> 'entry' ->> 'status' = 'REJECTED' and length(coalesce(i -> 'entry' ->> 'reviewNote', '')) > 0), 'with each wrong item and the reason');
select test.check(((customer_pipeline_counts() -> 'onboarding' ->> 'RETURNED')::int) >= 2, 'the Sent back count includes both');
select test.check((select count(*) = 1 from customers where id = (select id from sb where name = 'meta') and (select returned_at is not null from customer_onboarding where customer_id = id)), 'listed as sent back');
select test.check((select length(coalesce(o.returned_by_name, '')) > 0 from customer_onboarding o where o.customer_id = (select id from sb where name = 'meta')),
  'and says who sent it back (the verifier''s name is kept with the send-back, Sales cannot read that profile)');
select test.login('tm_c');
select test.check((select count(*) = 0 from customers where id in (select id from sb)), 'Sales of another department sees none of it');
select test.must_fail($$select customer_onboarding_checklist((select id from sb where name = 'meta'))$$, 'nor the checklist', 'NOT_FOUND');
select test.must_fail($$select forward_onboarding_to_support((select id from sb where name = 'meta'))$$, 'nor can they send it again', 'NOT_FOUND');

\echo '   META-002: the client corrects in the portal'
select test.login('sb_client_meta');
select client_save_detail('BUSINESS_NAME', 'Sendback Meta Company Pvt Ltd');
reset role;
select test.check((select returned_at is not null and forwarded_to_support_at is null from customer_onboarding where customer_id = (select id from sb where name = 'meta')) is not distinct from true,
  'one item fixed, one still wrong: it stays with Sales / the client');
set role authenticated;
select test.login('late_verifier');
select test.check(not private.can_review_onboarding((select id from sb where name = 'meta')), 'and the verifier cannot act on it yet');
select test.login('sb_client_other');
select client_save_detail('BUSINESS_NAME', 'Sendback Other Company Pvt Ltd');
reset role;
select test.check((select returned_at is not null and forwarded_to_support_at is null from customer_onboarding where customer_id = (select id from sb where name = 'meta')) is not distinct from true,
  'another client''s correction does not move this customer');
select test.check((select returned_at is null and forwarded_to_support_at is not null from customer_onboarding where customer_id = (select id from sb where name = 'other')),
  'it moves only the client''s own customer, which had a single item sent back');
set role authenticated;
select test.login('sb_client_meta');
select client_save_detail('BUSINESS_ADDRESS', '12 MG Road, Bengaluru 560001');
reset role;
select test.check((select returned_at is null and forwarded_to_support_at is not null and return_note is null and forwarded_by is null from customer_onboarding where customer_id = (select id from sb where name = 'meta')),
  'the last fix puts the same application back in the verifier''s queue');
select test.check((select count(*) = 1 from customer_onboarding where customer_id = (select id from sb where name = 'meta')), 'still one onboarding record: no duplicate application');
select test.check((select count(*) = 1 from customer_activities where customer_id = (select id from sb where name = 'meta') and type = 'FORWARDED_TO_SUPPORT' and note like 'Corrected by the client%'), 'the history records the resubmission');
select test.check((select count(*) = 1 from verification_notes where customer_id = (select id from sb where name = 'meta') and outcome = 'PENDING' and body like '%Please correct the name and the address%'), 'with the reason it had been sent back');
select test.check((select count(*) = 1 from audit_logs where entity_id = (select id from sb where name = 'meta') and action = 'ONBOARDING_FORWARDED' and (metadata ->> 'by') = 'CLIENT'), 'and the audit log');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('late_verifier') and entity_id = (select id from sb where name = 'meta') and title like 'Re-verify:%')
               and (select count(*) >= 1 from notifications where recipient_id = test.id('tm_a') and entity_id = (select id from sb where name = 'meta') and title like 'Corrected by the client:%'), 'the verifier and the owner are told');
select test.check((select count(*) = 2 from customer_onboarding_entries where customer_id = (select id from sb where name = 'meta') and item_code in ('BUSINESS_NAME', 'BUSINESS_ADDRESS') and status = 'SAVED' and review_note is not null),
  'the corrected items show again as to-verify, and keep what was said about them');

\echo '   a retry or a double click changes nothing'
set role authenticated;
select test.login('sb_client_meta');
select client_save_detail('BUSINESS_ADDRESS', '12 MG Road, Bengaluru 560001');
reset role;
select test.check((select count(*) = 1 from customer_activities where customer_id = (select id from sb where name = 'meta') and type = 'FORWARDED_TO_SUPPORT' and note like 'Corrected by the client%')
               and (select count(*) = 1 from verification_notes where customer_id = (select id from sb where name = 'meta') and outcome = 'PENDING'), 'no second resubmission');

\echo '   the verifier sees the corrected application and can approve it'
set role authenticated;
select test.login('late_verifier');
select test.check((select count(*) = 1 from customers where id = (select id from sb where name = 'meta')), 'it is in the queue');
select review_onboarding_entry((select id from sb where name = 'meta'), 'BUSINESS_NAME', 'VERIFIED', null);
select review_onboarding_entry((select id from sb where name = 'meta'), 'BUSINESS_ADDRESS', 'VERIFIED', null);
select test.check((select count(*) = 2 from customer_onboarding_entries where customer_id = (select id from sb where name = 'meta') and item_code in ('BUSINESS_NAME', 'BUSINESS_ADDRESS') and status = 'VERIFIED'), 'both corrected items are approved');
select test.login('sb_client_meta');
select test.must_fail($$select client_save_detail('BUSINESS_NAME', 'changed after approval')$$, 'the client cannot change an approved item', 'already verified');

\echo '   a second round: rejected again, fixed again'
select test.login('late_verifier');
select review_onboarding_entry((select id from sb where name = 'meta'), 'CUSTOMER_NAME', 'REJECTED', 'Use the owner''s full name');
select return_onboarding_to_sales((select id from sb where name = 'meta'), 'Second round');
select test.login('sb_client_meta');
select client_save_detail('CUSTOMER_NAME', 'Sendback One Owner');
reset role;
select test.check((select returned_at is null and forwarded_to_support_at is not null from customer_onboarding where customer_id = (select id from sb where name = 'meta')), 'back in the queue again');
select test.check((select count(*) = 2 from verification_notes where customer_id = (select id from sb where name = 'meta') and outcome = 'PENDING'), 'both rounds are in the history');

\echo '   no active Meta Verifier: the client''s save still works, nothing moves, Sales can send it again later'
set role authenticated;
select test.login('late_verifier');
select review_onboarding_entry((select id from sb where name = 'meta'), 'CUSTOMER_NAME', 'REJECTED', 'Again');
select return_onboarding_to_sales((select id from sb where name = 'meta'), 'Third round');
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('late_verifier');
set role authenticated;
select test.login('sb_client_meta');
select client_save_detail('CUSTOMER_NAME', 'Sendback One Owner Jr');
reset role;
select test.check((select returned_at is not null and forwarded_to_support_at is null from customer_onboarding where customer_id = (select id from sb where name = 'meta')) is not distinct from true,
  'it stays with Sales, and the client''s save was kept');
update profiles set status = 'ACTIVE' where id = test.id('late_verifier');
set role authenticated;
select test.login('tm_a');
select forward_onboarding_to_support((select id from sb where name = 'meta'));
reset role;
select test.check((select forwarded_to_support_at is not null and returned_at is null from customer_onboarding where customer_id = (select id from sb where name = 'meta')), 'Sales'' own "Send again" still works');

\echo '   the Technical Consultant route is unchanged: the client''s fix does not move it by itself'
set role authenticated;
select test.login('late_consultant');
select review_onboarding_entry((select id from sb where name = 'tech'), 'BUSINESS_NAME', 'REJECTED', 'Name is wrong');
select return_onboarding_to_sales((select id from sb where name = 'tech'), 'Fix the name');
select test.login('sb_client_tech');
select client_save_detail('BUSINESS_NAME', 'Sendback Tech Company');
reset role;
select test.check((select returned_at is not null and forwarded_to_support_at is null from customer_onboarding where customer_id = (select id from sb where name = 'tech')) is not distinct from true,
  'still returned: Sales sends it again');

reset role;
delete from customers where id in (select id from sb);
