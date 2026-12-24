-- =============================================================================
-- The full quotation flow for every Sales role (migration 20270620000100). Runs after quotation_negotiations_test.sql (people and departments of
-- standard_quotations_test.sql). A Sales Executive, Team Lead, Department Head, CEO and Managing Director each go from the client to a published
-- link with their own selling price; a price below the standard one, a discount without approval, a Telecaller, another department's people and
-- somebody else's quotation are refused. Research: by customer, once, without making a Business Associate contact. Synthetic; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Quotation flow for all Sales roles'
reset role;
\i supabase/migrations/20270620000100_quotation_flow_all_sales_roles.sql
\i supabase/migrations/20270620000100_quotation_flow_all_sales_roles.sql
select test.sq_user('sq_se', jsonb_build_object('provisioned_by', test.id('sq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.sq_team('sqt')));
select test.sq_user('sq_se2', jsonb_build_object('provisioned_by', test.id('sq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.sq_team('sqt')));
select test.sq_user('sq_dh2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sqt2'), 'provisioned_head_division', 'SALES'));
update profiles set status = 'ACTIVE' where id in (test.id('sq_se'), test.id('sq_se2'), test.id('sq_dh2'));
-- a Sales Executive is a Sales member with no sub-role (docs/SALES_ROLES.md)
set session_replication_role = replica;
delete from quotation_proposals where customer_id in (select id from customers where name like 'QR %');
delete from ba_quotations where customer_id in (select id from customers where name like 'QR %');
delete from ba_research_reports where customer_id in (select id from customers where name like 'QR %');
delete from ba_research_jobs where customer_id in (select id from customers where name like 'QR %');
delete from ba_contacts where lead_id in (select id from customers where name like 'QR %');
delete from customers where name like 'QR %';
delete from catalog_packages where package_id like 'QRT-%';
set session_replication_role = origin;
insert into catalog_packages (package_id, category, service_name, plan, plan_label, price, gst_rate, max_discount_pct, is_active, purchasable)
values ('QRT-A', 'AUTOMATION', 'QR Assistant', 'MONTHLY', 'Monthly', 2000, 18, 20, true, true), ('QRT-B', 'AUTOMATION', 'QR Reports', 'MONTHLY', 'Monthly', null, 18, null, true, true);
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, business_category, city, requirement)
select 'QR ' || w, 'QR Shop ' || w, w || '@example.com', '+9198222222' || lpad(n::text, 2, '0'), test.dept('sqt'), test.sq_team('sqt'), test.id('sq_se'), 'LEAD', 'NEW', 'Jewellery', 'Pune', 'Wants reminders'
  from unnest(array['sq_se', 'sq_tl', 'sq_dh', 'sq_ceo', 'sa']) with ordinality u(w, n);
create or replace function test.qr_lead(p text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = 'QR ' || p $$;
create or replace function test.qr_items(p_a numeric, p_disc numeric default 0) returns jsonb language sql immutable as $$
  select jsonb_build_array(jsonb_build_object('packageId', 'QRT-A', 'quantity', 1, 'unitPrice', p_a, 'discountPct', p_disc), jsonb_build_object('packageId', 'QRT-B', 'quantity', 2, 'unitPrice', 500)) $$;
create temp table qr (k text primary key, v text);
grant all on qr to authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   research of a client without a Business Associate contact'
set role authenticated;
select test.login('sq_se');
select test.check((quotation_flow() ->> 'proposalFirst')::boolean, 'a Sales Executive has the web proposal flow');
select test.check((select x ->> 'businessCategory' = 'Jewellery' and x ->> 'city' = 'Pune' and x ->> 'requirements' = 'Wants reminders' and x -> 'research' ->> 'report' is null and x ->> 'appointment' is null
                     from quotation_client(test.qr_lead('sq_se')) x), 'the client''s details are read from the CRM');
select test.check((quotation_research_request(test.qr_lead('sq_se')) ->> 'status') = 'QUEUED', 'the owner of the lead asks for the research');
select test.must_fail($$select quotation_research_request(test.qr_lead('sq_se'))$$, 'a second request while one waits is refused', 'already waiting');
select test.must_fail($$select ba_research_start(gen_random_uuid(), 'n8n')$$, 'a person cannot act as the research service', 'permission denied');
reset role;
select test.check(not exists (select 1 from ba_contacts where lead_id = test.qr_lead('sq_se')), 'no Business Associate contact was made for it');
select id as qr_job from ba_research_jobs where customer_id = test.qr_lead('sq_se') \gset
set role service_role;
select test.check((select x ->> 'business' = 'QR Shop sq_se' and x ->> 'contactId' is null from ba_research_start(:'qr_job', 'n8n') x), 'the research starts with the business''s details');
select test.check(ba_research_finish(:'qr_job', 'COMPLETED', '{"recommendations":[{"serviceCode":"GOLD_X","serviceName":"Gold rate updates","problem":"Customers call to ask the rate","benefit":"Sends the rate"}]}'::jsonb, null), 'and its report is stored');
set role authenticated;
select test.login('sq_se');
select test.check((select x -> 'research' -> 'report' ->> 'id' is not null and x -> 'research' -> 'job' ->> 'status' = 'COMPLETED' from quotation_client(test.qr_lead('sq_se')) x), 'the saved research is on the client');
select test.must_fail($$select quotation_research_request(test.qr_lead('sq_se'))$$, 'research is paid once per client', 'already has its business research');
select test.login('sq_dh');
select test.check((quotation_client(test.qr_lead('sq_se')) -> 'research' -> 'report') <> 'null'::jsonb, 'the Department Head reads the same saved research');

\echo '   who may not'
do $$ declare w text; begin
  foreach w in array array['sq_se2', 'sq_tc', 'sq_dh2', 'sq_ceo2', 'hr_head', 'acc_m', 'client_a'] loop
    perform test.login(w);
    perform test.must_fail($q$select quotation_client(test.qr_lead('sq_se'))$q$, w || ' does not see the client', 'not found');
    perform test.must_fail($q$select quotation_research_request(test.qr_lead('sq_tl'))$q$, w || ' cannot start its research', 'not found');
    perform test.must_fail($q$select quotation_save(null, test.qr_lead('sq_se'), jsonb_build_object('items', test.qr_items(2500)))$q$, w || ' cannot make a quotation for it', 'FORBIDDEN');
  end loop;
end $$;
select test.login('sq_tc');
select test.check(not (quotation_flow() ->> 'proposalFirst')::boolean, 'a Telecaller has no quotation flow');
reset role; set role anon;
select test.must_fail($$select quotation_client(gen_random_uuid())$$, 'signed out: refused', 'permission denied');
reset role;

\echo '   each role: own selling price, one-step finalise, a published link'
set role authenticated;
do $$ declare w text; q jsonb; p jsonb; begin
  foreach w in array array['sq_se', 'sq_tl', 'sq_dh', 'sq_ceo', 'sa'] loop
    perform test.login(w);
    perform test.must_fail(format($q$select quotation_save(null, test.qr_lead(%L), jsonb_build_object('items', test.qr_items(1500)))$q$, w), w || ': below the standard price is refused', 'cannot be below the standard price');
    q := quotation_save(null, test.qr_lead(w), jsonb_build_object('gstApplicable', true, 'items', test.qr_items(2500)));
    perform test.check((q ->> 'subtotal')::numeric = 3500 and (q ->> 'taxTotal')::numeric = 630 and (q ->> 'total')::numeric = 4130, w || ': 2,500 + 2 x 500 with 18 % GST is 4,130');
    q := quotation_finalize_begin((q ->> 'id')::uuid);
    perform test.check((q ->> 'validityDays')::int = 15 and q ->> 'paymentTerms' is null, w || ': finalises with 15 days, no payment terms asked');
    q := quotation_finalize_record((q ->> 'id')::uuid, 'ba-documents', test.sq_pdf_path((q ->> 'id')::uuid), 'R2', 'r', 'e', 10);
    p := proposal_prepare((q ->> 'id')::uuid, null, '{"preset":"jewellery","primary":"#7a4e00","accent":"#c9a227","background":"#fffaf0","surface":"#ffffff","text":"#1f1300","muted":"#5b4a2f","font":"serif"}'::jsonb, 'PRESET');
    p := proposal_publish((p ->> 'id')::uuid);
    perform test.check(p ->> 'lifecycle' = 'PUBLISHED' and length(p ->> 'token') >= 30 and (p ->> 'isMine')::boolean, w || ': the proposal link is published');
    insert into qr values ('q_' || w, q ->> 'id'), ('p_' || w, p ->> 'id'), ('t_' || w, p ->> 'token');
  end loop;
end $$;
select test.login('sq_se');
select test.check(exists (select 1 from jsonb_array_elements(proposal_recommendations((select v::uuid from qr where k = 'p_sq_se'))) r where r ->> 'source' = 'RESEARCH' and r ->> 'challenge' = 'Customers call to ask the rate'),
  'the researched problem reaches the Sales Executive''s proposal');

\echo '   somebody else''s proposal, an unapproved discount, an unpriced package'
select test.login('sq_se2');
select test.must_fail($$select proposal_publish((select v::uuid from qr where k = 'p_sq_se'))$$, 'another Sales Executive does not see it', 'not found');
select test.login('sq_tl');
select test.must_fail($$select proposal_publish((select v::uuid from qr where k = 'p_sq_se'))$$, 'the Team Lead sees it but cannot publish it', 'FORBIDDEN');
select test.login('sq_se');
insert into qr select 'disc', quotation_save(null, test.qr_lead('sq_se'), jsonb_build_object('items', jsonb_build_array(jsonb_build_object('packageId', 'QRT-A', 'quantity', 1, 'unitPrice', 2000, 'discountPct', 10)))) ->> 'id';
select test.must_fail($$select quotation_finalize_begin((select v::uuid from qr where k = 'disc'))$$, 'a discount still needs the CEO''s approval', 'CEO must approve');
insert into qr select 'pend', quotation_save(null, test.qr_lead('sq_se'), '{"items":[{"packageId":"QRT-B","quantity":1}]}'::jsonb) ->> 'id';
select quotation_save((select v::uuid from qr where k = 'pend'), null, '{"content":{"introduction":"Hello"}}'::jsonb);
select test.must_fail($$select quotation_finalize_begin((select v::uuid from qr where k = 'pend'))$$, 'a package nobody priced is never sold at Rs 0', 'no confirmed price');

\echo '   the client negotiates: it reaches the owner, who answers'
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);   -- the client is not signed in
set role service_role;
select proposal_public_answer((select v from qr where k = 't_sq_se'), 1, 'CHANGES_REQUESTED', 'Ravi', 'Please reduce', null, 3900);
reset role;
select test.check(exists (select 1 from notifications n where n.recipient_id = test.id('sq_se') and n.type = 'PROPOSAL_CHANGES_REQUESTED' and n.entity_id::text = (select v from qr where k = 'q_sq_se')), 'the Sales Executive who made it is told');
set role authenticated;
select test.login('sq_se');
select test.check((negotiation_list(true) ->> 'pending')::int >= 1 and (negotiation_list(true) -> 'items' -> 0 ->> 'expectedAmount')::numeric = 3900, 'it is in their Negotiations with the requested price');

\echo '   a contact made later gets the research'
reset role;
insert into ba_contacts (lead_id, department_id, team_id, assigned_to) values (test.qr_lead('sq_se'), test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'));
set role authenticated;
select test.login('sq_ba');
select test.check((ba_research_status((select id from ba_contacts where lead_id = test.qr_lead('sq_se'))) -> 'report') <> 'null'::jsonb, 'the Business Associate who takes the lead over reuses it');
reset role;
\echo '=== QUOTATION FLOW FOR ALL SALES ROLES TESTS PASSED ==='
