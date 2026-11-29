-- =============================================================================
-- Standard quotations (migration 20270315000100; design docs/superpowers/specs/2026-11-29-standard-quotations-design.md): one quotation
-- table and engine for every sales role except Telecaller and for the CEO; a discount needs the CEO's approval before the PDF / sending,
-- enforced on the table (so the Business Associate path obeys it too); visibility up the chain.
-- Uses its own departments (sqt, sqt2). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 149. Standard quotations'
reset role;
\i supabase/migrations/20270315000100_standard_quotations.sql
\i supabase/migrations/20270315000100_standard_quotations.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('sqt', 'SQT Alpha'), ('sqt2', 'SQT Beta') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d
   where d.slug in ('sqt', 'sqt2') and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.sq_team(p_dept text) returns uuid language sql stable as $$
  select t.id from public.teams t where t.department_id = test.dept(p_dept) and t.name = 'Sales' $$;
create or replace function test.sq_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'SQ ' || p_name), p_meta);
  end if;
end $$;
select test.sq_user('sq_ceo', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sqt'), 'provisioned_operations_head', true));
select test.sq_user('sq_ceo2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sqt2'), 'provisioned_operations_head', true));
select test.sq_user('sq_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sqt'), 'provisioned_head_division', 'SALES'));
select test.sq_user('sq_tl', jsonb_build_object('provisioned_by', test.id('sq_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.sq_team('sqt')));
select test.sq_user('sq_tm', jsonb_build_object('provisioned_by', test.id('sq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.sq_team('sqt')));
select test.sq_user('sq_tc', jsonb_build_object('provisioned_by', test.id('sq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.sq_team('sqt')));
select test.sq_user('sq_ba', jsonb_build_object('provisioned_by', test.id('sq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.sq_team('sqt')));
insert into department_operations_owner (department_id, operations_head_id) values (test.dept('sqt'), test.id('sq_ceo')), (test.dept('sqt2'), test.id('sq_ceo2'))
  on conflict (department_id) do update set operations_head_id = excluded.operations_head_id;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'sq%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('sq_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('sq_ba');
-- the price list: one service at 10000, discounts up to 20 %
select code as sq_svc from crm_services where is_active order by sort_order limit 1 \gset
insert into service_prices (service_code, unit_label, unit_price, gst_rate, max_discount_pct, is_active) values (:'sq_svc', 'one time', 10000, 18, 20, true)
  on conflict (service_code) do update set unit_price = 10000, gst_rate = 18, max_discount_pct = 20, is_active = true;
-- leads: one of the member's, one of the BA's (with a BA contact)
-- a re-run clears the last run's rows (final ones too: the guard is for the app, not for the test's clean-up)
set session_replication_role = replica;
delete from ba_quotations where coalesce(customer_id, (select lead_id from ba_contacts c where c.id = contact_id)) in (select id from customers where name like 'SQ %');
delete from ba_contacts where lead_id in (select id from customers where name like 'SQ %');
delete from customers where name like 'SQ %';
set session_replication_role = origin;
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status)
values ('SQ Member Lead', 'Sharma Traders', 'sharma@example.com', '+919800000001', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_tm'), 'LEAD', 'NEW'),
       ('SQ BA Lead', 'Neha Jewellers', 'neha@example.com', '+919800000002', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW'),
       ('SQ No Mail Lead', 'Quiet Shop', null, '+919800000003', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_tm'), 'LEAD', 'NEW');
insert into ba_contacts (lead_id, department_id, team_id, assigned_to) select id, department_id, team_id, owner_id from customers where name = 'SQ BA Lead';
create or replace function test.sq_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
create or replace function test.sq_contact() returns uuid language sql stable as $$
  select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'SQ BA Lead' $$;
create temp table sq (k text primary key, v text);
-- where the PDF of a quotation made from a lead is expected (read as the owner of the test, not the signed-in person)
create or replace function test.sq_pdf_path(p_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select format('%s/customers/%s/quotation-%s-r%s.pdf', q.department_id, q.customer_id, q.quotation_no, q.revision) from public.ba_quotations q where q.id = p_id $$;
grant all on sq to authenticated;
grant execute on all functions in schema test to anon, authenticated, service_role;
create or replace function test.sq_item(p_price numeric, p_disc numeric) returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_build_object('serviceCode', (select code from public.crm_services where is_active order by sort_order limit 1),
    'quantity', 1, 'unitPrice', p_price, 'discountPct', p_disc, 'gstRate', 18)) $$;

\echo '   the BA path: back-fill, discount detection and the approval gate on the table'
set role authenticated;
select test.login('sq_ba');
insert into sq select 'ba_full', ba_quotation_save(null, test.sq_contact(), jsonb_build_object('items', test.sq_item(10000, 0), 'gstApplicable', true,
  'validityDays', 15, 'paymentTerms', '50% advance')) ->> 'id';
insert into sq select 'ba_disc', ba_quotation_save(null, test.sq_contact(), jsonb_build_object('items', test.sq_item(10000, 10), 'gstApplicable', true,
  'validityDays', 15, 'paymentTerms', '50% advance')) ->> 'id';
insert into sq select 'ba_low', ba_quotation_save(null, test.sq_contact(), jsonb_build_object('items', test.sq_item(9000, 0), 'gstApplicable', true,
  'validityDays', 15, 'paymentTerms', '50% advance')) ->> 'id';
reset role;
select test.check((select customer_id = test.sq_lead('SQ BA Lead') and owner_id = test.id('sq_ba') and department_id = test.dept('sqt') and team_id = test.sq_team('sqt')
                   from ba_quotations where id = (select v::uuid from sq where k = 'ba_full')), 'a BA quotation carries its customer, owner, department and team');
select test.check((select not needs_approval from ba_quotations where id = (select v::uuid from sq where k = 'ba_full')), 'at the list price with no discount: no approval needed');
select test.check((select needs_approval from ba_quotations where id = (select v::uuid from sq where k = 'ba_disc')), 'a 10 % discount needs approval');
select test.check((select needs_approval from ba_quotations where id = (select v::uuid from sq where k = 'ba_low')), 'a price below the list price needs approval');
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select ba_quotation_finalize_begin((select v::uuid from sq where k = 'ba_disc'))$$, 'the BA cannot start the PDF of a discounted quotation', 'CEO must approve');
-- the approval gate holds on the table even if a function skipped the check
reset role;
select test.must_fail($$update ba_quotations set status = 'FINAL' where id = (select v::uuid from sq where k = 'ba_disc')$$, 'a discounted quotation never becomes final unapproved', 'CEO must approve');
select test.check((select status = 'DRAFT' from ba_quotations where id = (select v::uuid from sq where k = 'ba_full')), 'a quotation without a discount is not held back');

\echo '   an approval is cleared by a change to the lines, kept by a change to the words'
update ba_quotations set approval_status = 'APPROVED', approved_by = test.id('sq_ceo'), approved_at = now(),
       approved_hash = private.quotation_lines_hash(items, gst_applicable) where id = (select v::uuid from sq where k = 'ba_disc');
set role authenticated;
select test.login('sq_ba');
select ba_quotation_save((select v::uuid from sq where k = 'ba_disc'), null, jsonb_build_object('notes', 'Includes onboarding'));
reset role;
select test.check((select approval_status = 'APPROVED' from ba_quotations where id = (select v::uuid from sq where k = 'ba_disc')), 'changing the notes keeps the approval');
set role authenticated;
select test.login('sq_ba');
select ba_quotation_save((select v::uuid from sq where k = 'ba_disc'), null, jsonb_build_object('items', test.sq_item(10000, 15)));
reset role;
select test.check((select approval_status = 'NONE' and approved_by is null and approved_hash is null from ba_quotations where id = (select v::uuid from sq where k = 'ba_disc')),
  'changing a line''s discount clears the approval');

\echo '   who sees a quotation'
create or replace function test.sq_sees(p_user text, p_key text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', test.id(p_user), 'role', 'authenticated')::text, true);
  select private.quotation_visible(q) into v from public.ba_quotations q where q.id = (select s.v::uuid from sq s where s.k = p_key);
  return v;
end $$;
select test.check(test.sq_sees('sq_ba', 'ba_full'), 'its owner');
select test.check(test.sq_sees('sq_tl', 'ba_full'), 'the Team Lead of the team');
select test.check(test.sq_sees('sq_dh', 'ba_full'), 'the Department Head');
select test.check(test.sq_sees('sq_ceo', 'ba_full'), 'the CEO owning the department');
select test.check(test.sq_sees('sa', 'ba_full'), 'the MD');
select test.check(not test.sq_sees('sq_ceo2', 'ba_full'), 'not another department''s CEO');
select test.check(not test.sq_sees('sq_tm', 'ba_full'), 'not a colleague');

\echo '   every sales role but the Telecaller creates quotations for the leads it works on'
set role authenticated;
select test.login('sq_tm');
insert into sq select 'm1', quotation_save(null, test.sq_lead('SQ Member Lead'), jsonb_build_object('items', test.sq_item(10000, 10), 'gstApplicable', true,
  'validityDays', 15, 'paymentTerms', '50% advance, 50% on delivery')) ->> 'id';
select test.check((select quotation_get((select v::uuid from sq where k = 'm1')) ->> 'number' like 'QT-%' and (quotation_get((select v::uuid from sq where k = 'm1')) ->> 'needsApproval')::boolean
                   and quotation_get((select v::uuid from sq where k = 'm1')) -> 'client' ->> 'company' = 'Sharma Traders'),
  'a Sales member makes a quotation for their own lead: the company number, the client, and the discount flagged');
select test.must_fail($$select quotation_save(null, test.sq_lead('SQ BA Lead'), jsonb_build_object('items', test.sq_item(10000, 0)))$$,
  'not for a lead they do not work on', 'FORBIDDEN|NOT_FOUND');
select test.login('sq_tc');
select test.must_fail($$select quotation_save(null, test.sq_lead('SQ Member Lead'), jsonb_build_object('items', test.sq_item(10000, 0)))$$, 'a Telecaller cannot make quotations', 'FORBIDDEN|NOT_FOUND');
select test.login('sq_ceo');
insert into sq select 'ceo1', quotation_save(null, test.sq_lead('SQ Member Lead'), jsonb_build_object('items', test.sq_item(10000, 5), 'gstApplicable', true,
  'validityDays', 15, 'paymentTerms', 'Advance')) ->> 'id';
select test.check((select v is not null from sq where k = 'ceo1'), 'the CEO makes a quotation for a lead in a department they own');
select test.login('sq_ceo2');
select test.must_fail($$select quotation_get((select v::uuid from sq where k = 'm1'))$$, 'another department''s CEO cannot open it', 'NOT_FOUND');

\echo '   the discount goes to the CEO'
select test.login('sq_tm');
select test.must_fail($$select quotation_finalize_begin((select v::uuid from sq where k = 'm1'))$$, 'the PDF waits for the CEO', 'CEO must approve');
select test.check((select quotation_request_approval((select v::uuid from sq where k = 'm1')) ->> 'approvalStatus' = 'PENDING'), 'the member asks the CEO');
select test.must_fail($$select quotation_request_approval((select v::uuid from sq where k = 'm1'))$$, 'asking twice is refused', 'CONFLICT');
select test.must_fail($$select quotation_decide((select v::uuid from sq where k = 'm1'), true, null)$$, 'the member cannot approve it', 'FORBIDDEN');
reset role;
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('sq_ceo') and type = 'QUOTATION_APPROVAL_REQUESTED'), 'the CEO is asked');
set role authenticated;
select test.login('sq_dh');
select test.must_fail($$select quotation_decide((select v::uuid from sq where k = 'm1'), true, null)$$, 'nor the Department Head (the CEO approves)', 'FORBIDDEN');
select test.login('sq_ceo2');
select test.must_fail($$select quotation_decide((select v::uuid from sq where k = 'm1'), true, null)$$, 'nor another department''s CEO', 'FORBIDDEN|NOT_FOUND');
select test.login('sq_ceo');
select test.check((select (quotation_list(jsonb_build_object('approval', 'PENDING'), 0, 10) ->> 'total')::int >= 1), 'the CEO sees it waiting');
select test.must_fail($$select quotation_decide((select v::uuid from sq where k = 'm1'), false, ' ')$$, 'a refusal needs a note', 'VALIDATION_ERROR');
select test.check((select quotation_decide((select v::uuid from sq where k = 'm1'), true, 'OK for this client') ->> 'approvalStatus' = 'APPROVED'), 'the CEO approves');
select test.must_fail($$select quotation_decide((select v::uuid from sq where k = 'm1'), true, null)$$, 'a second decision is refused', 'CONFLICT');
-- the CEO's own discounted quotation: only the MD decides it
select quotation_request_approval((select v::uuid from sq where k = 'ceo1'));
select test.must_fail($$select quotation_decide((select v::uuid from sq where k = 'ceo1'), true, null)$$, 'a CEO does not approve their own discount', 'FORBIDDEN');
select test.login('sa');
select test.check((select quotation_decide((select v::uuid from sq where k = 'ceo1'), true, null) ->> 'approvalStatus' = 'APPROVED'), 'the MD approves the CEO''s');
reset role;
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('sq_tm') and type = 'QUOTATION_APPROVAL_DECIDED'), 'the member is told');

\echo '   the PDF, sending and the answer'
set role authenticated;
select test.login('sq_tm');
select test.check((select (quotation_finalize_begin((select v::uuid from sq where k = 'm1')) ->> 'number') is not null), 'the approved quotation''s PDF can be started');
select test.must_fail(format($$select quotation_finalize_record(%L, 'ba-documents', 'wrong/path.pdf', 'R2', 'r', 'e', 10)$$, (select v from sq where k = 'm1')),
  'only the expected file is accepted', 'VALIDATION_ERROR');
select test.check((select quotation_finalize_record((select v::uuid from sq where k = 'm1'), 'ba-documents',
  test.sq_pdf_path((select v::uuid from sq where k = 'm1')), 'R2', 'r', 'e', 10) ->> 'status' = 'FINAL'), 'it becomes final with its PDF');
select test.check((select quotation_send_begin((select v::uuid from sq where k = 'm1')) ->> 'to' = 'sharma@example.com'), 'sending goes to the client''s e-mail');
select test.must_fail($$select quotation_send_begin((select v::uuid from sq where k = 'm1'))$$, 'a second send at the same time is refused', 'CONFLICT');
select test.check((select quotation_mark_sent((select v::uuid from sq where k = 'm1'), array['EMAIL'], 'sharma@example.com') ->> 'status' = 'SENT'), 'it is marked sent');
select test.login('sq_tc');
select test.must_fail($$select quotation_set_outcome((select v::uuid from sq where k = 'm1'), 'ACCEPTED', null)$$, 'a Telecaller cannot record the answer', 'NOT_FOUND|FORBIDDEN');
select test.login('sq_tm');
select test.check((select quotation_set_outcome((select v::uuid from sq where k = 'm1'), 'ACCEPTED', 'Signed on the call') ->> 'status' = 'ACCEPTED'), 'the client accepted');
select test.must_fail($$select quotation_set_outcome((select v::uuid from sq where k = 'm1'), 'REJECTED', null)$$, 'the answer is final', 'CONFLICT');
-- a lead without an e-mail address
insert into sq select 'nomail', quotation_save(null, test.sq_lead('SQ No Mail Lead'), jsonb_build_object('items', test.sq_item(10000, 0), 'gstApplicable', true,
  'validityDays', 15, 'paymentTerms', 'Advance')) ->> 'id';
select quotation_finalize_begin((select v::uuid from sq where k = 'nomail'));
select quotation_finalize_record((select v::uuid from sq where k = 'nomail'), 'ba-documents', test.sq_pdf_path((select v::uuid from sq where k = 'nomail')), 'R2', 'r', 'e', 10);
select test.must_fail($$select quotation_send_begin((select v::uuid from sq where k = 'nomail'))$$, 'no e-mail: sending explains what is missing', 'e-mail');

\echo '   the price list for quotations'
select test.login('sq_tm');
select test.check(jsonb_array_length(service_prices_list()) > 0, 'a sales Team Member reads the price list');
select test.login('sq_tc');
select test.must_fail($$select service_prices_list()$$, 'a Telecaller does not', 'FORBIDDEN');
\echo '   who sees what in the lists; expiry'
select test.login('sq_tl');
select test.check((select exists (select 1 from jsonb_array_elements(quotation_list('{}'::jsonb, 0, 50) -> 'items') i where i ->> 'id' = (select v from sq where k = 'm1'))), 'the Team Lead lists the member''s quotation');
select test.login('sq_dh');
select test.check((select exists (select 1 from jsonb_array_elements(quotation_list('{}'::jsonb, 0, 50) -> 'items') i where i ->> 'id' = (select v from sq where k = 'm1'))), 'the Department Head too');
select test.login('sq_ceo2');
select test.check((select not exists (select 1 from jsonb_array_elements(quotation_list('{}'::jsonb, 0, 50) -> 'items') i where i ->> 'id' = (select v from sq where k = 'm1'))), 'not another department''s CEO');
select test.login('sq_tm');
select test.check((select (quotation_list('{}'::jsonb, 0, 1) ->> 'total')::int = 2 and jsonb_array_length(quotation_list('{}'::jsonb, 0, 1) -> 'items') = 1), 'the list is paged');
select test.check((select (quotation_list(jsonb_build_object('status', 'ACCEPTED'), 0, 10) ->> 'total')::int = 1), 'and filtered by status');
reset role;
-- the fixture: a quotation sent long ago (the guard keeps a final quotation's dates; the test sets them directly)
set session_replication_role = replica;
update ba_quotations set status = 'SENT', valid_until = current_date - 1 where id = (select v::uuid from sq where k = 'nomail');
set session_replication_role = origin;
select test.check((select private.quotations_expire() >= 1), 'expiry runs');
select test.check((select status = 'EXPIRED' from ba_quotations where id = (select v::uuid from sq where k = 'nomail')), 'a sent quotation past its validity is expired');
