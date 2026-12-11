-- =============================================================================
-- A Support-side Department Head can be a customer's Relationship Manager (migration 20270429000200; the owner's decision of 2026-12-11).
-- Excel / Google Sheet import (import_customer_data), the Add Customer form (create_support_customer) and "Brought by" (import_set_acquisition).
-- Only a head whose side is Support; only the head themselves or the Super Admin may name them. Runs after the other suites (same database).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- customers owned by a Support-side Department Head'
reset role;
\i supabase/migrations/20270429000200_head_owned_customers.sql
-- the heads' sides as the other suites left them, put back at the end
create temp table hoc_side as select id, head_division from profiles where id in (test.id('dh_wab'), test.id('dh_wbx'));
update profiles set head_division = 'SUPPORT' where id = test.id('dh_wab');
update profiles set head_division = null where id = test.id('dh_wbx');
create temp table hoc (k text primary key, j jsonb);
grant all on hoc to authenticated, service_role;
insert into hoc values
  ('own_name',  '{"customers":[{"row":3,"mobile":"9311700011","name":"HOC Own Name","businessName":"HOC Own (TEST)","member":"DH Wabastore"}]}'),
  ('own_mail',  '{"customers":[{"row":3,"mobile":"9311700012","name":"HOC Own Mail","businessName":"HOC Mail (TEST)","member":"dh.wab@amuwa.com"}]}'),
  ('brought',   '{"customers":[{"row":3,"mobile":"9311700013","name":"HOC Brought","businessName":"HOC Brought (TEST)","member":"DH Wabastore","broughtByType":"Support","broughtBy":"DH Wabastore"}]}'),
  ('wbx_own',   '{"customers":[{"row":3,"mobile":"9311700014","name":"HOC Wbx","businessName":"HOC Wbx (TEST)","member":"DH Whatsbox"}]}'),
  ('lead_head', '{"customers":[{"row":3,"mobile":"9311700015","name":"HOC Lead Head","businessName":"HOC LH (TEST)","member":"DH Wabastore"}]}'),
  ('later',     '{"customers":[{"row":3,"mobile":"9311700016","name":"HOC Later","businessName":"HOC Later (TEST)","member":"DH Wabastore"}]}'),
  ('sa_head',   '{"customers":[{"row":3,"mobile":"9311700017","name":"HOC By SA","businessName":"HOC SA (TEST)","member":"DH Wabastore"}]}'),
  ('member',    '{"customers":[{"row":3,"mobile":"9311700018","name":"HOC Member","businessName":"HOC Member (TEST)","member":"DH Wabastore"}]}');
set role authenticated;

\echo '   the head names themselves'
select test.login('dh_wab');
select test.check((select (import_customer_data((select j from hoc where k = 'own_name'), true) ->> 'committed')::boolean),
  'a Support-side head can be the Relationship Manager by their own name');
select test.check((select (import_customer_data((select j from hoc where k = 'own_mail'), true) ->> 'committed')::boolean), 'or their CRM e-mail');
select test.check((select (import_customer_data((select j from hoc where k = 'brought'), true) ->> 'committed')::boolean), 'the head can be who brought the customer');
create temp table hoc_c as select id, name from customers where name in ('HOC Own Name', 'HOC Own Mail', 'HOC Brought');
reset role;
select test.check((select count(*) = 3 and bool_and(c.owner_id = test.id('dh_wab') and c.team_id = private.lead_team_of(test.id('dh_wab'))
                     and c.team_id = test.team('wabastore', 'Support') and c.department_id = test.dept('wabastore'))
                     from customers c where c.id in (select id from hoc_c)),
  'the head''s customers sit in the department''s Support team, owned by the head');
select test.check((select private.support_member_of(id) = test.id('dh_wab') from hoc_c where name = 'HOC Own Name'), 'recharges find the head as the customer''s RM');
select test.check((select acquisition_division = 'SUPPORT' and acquired_by = test.id('dh_wab') from customers where id = (select id from hoc_c where name = 'HOC Brought')),
  'and "Brought by" records the head, on the Support side');

\echo '   the Support team sees the head''s customers'
set role authenticated;
select test.login('sup_th');
select test.check((select count(*) = 1 from customers where id = (select id from hoc_c where name = 'HOC Own Name')), 'the Support Team Lead sees the head''s customer');
select test.login('sup_plain');
select test.check((select count(*) = 1 from customers where id = (select id from hoc_c where name = 'HOC Own Name')), 'a Support Team Member sees it too (the Support desk)');

\echo '   who may not name the head, and which heads may not own customers'
select test.login('sup_th');
select test.check((select import_customer_data((select j from hoc where k = 'lead_head'), false) -> 'errors' -> 0 ->> 'message' ilike '%was not found in your Support team(s)%'),
  'a Team Lead cannot give a customer to the head');
select test.login('dh_wbx');
select test.check((select import_customer_data((select j from hoc where k = 'wbx_own'), false) -> 'errors' -> 0 ->> 'message'
                   = 'Your side isn''t set to Support. Ask the Managing Director to set it, or name a Support team member.'),
  'a head whose side is not set is told why');
select test.check((select import_customer_data((select j from hoc where k = 'lead_head'), false) -> 'errors' -> 0 ->> 'message' ilike '%was not found%'),
  'nor another department''s head');
reset role;
-- (one Sales head per department: an existing Sales-side head is used, not dh_wbx switched to Sales)
select test.check((select count(*) > 0 and bool_and(not private.head_owns_customers(id)) from profiles where role = 'DEPARTMENT_HEAD' and head_division = 'SALES' and status = 'ACTIVE'),
  'a Sales-side head cannot own customers');
set role authenticated;
select test.login('sup_plain');
select test.check((select (import_customer_data((select j from hoc where k = 'member'), true) ->> 'committed')::boolean), 'a Team Member''s upload is saved');
select test.check((select owner_id = test.id('sup_plain') from customers where name = 'HOC Member'), 'a Team Member still gets the customers for themselves, whatever the column says');

\echo '   the Super Admin may name the head'
select test.login('sa');
select test.check((select (import_customer_data((select j from hoc where k = 'sa_head'), true) ->> 'committed')::boolean), 'the Super Admin''s upload naming the head is saved');
select test.check((select owner_id = test.id('dh_wab') from customers where name = 'HOC By SA'), 'the Super Admin can make the head the Relationship Manager');

\echo '   the Add Customer form'
select test.login('dh_wab');
create temp table hoc_f (k text primary key, id uuid);
insert into hoc_f select 'form', create_support_customer('HOC Form', 'HOC Form Co', '+91 98450 70711', 'hoc.form@example.com', 'RETAIL', 'ACTIVE',
  '[{"serviceCode":"AI_CRM"}]'::jsonb, null, 'Phone', null, test.id('dh_wab'));
select test.check((select owner_id = test.id('dh_wab') from customers where id = (select id from hoc_f where k = 'form')), 'Add Customer: the head can choose themselves');
select test.login('sup_th');
select test.must_fail($$select create_support_customer('HOC Form TL', 'HOC Form TL Co', '+91 98450 70712', 'hoc.form.tl@example.com', 'RETAIL', 'ACTIVE',
  '[{"serviceCode":"AI_CRM"}]'::jsonb, null, 'Phone', null, test.id('dh_wab'))$$, 'Add Customer: a Team Lead cannot choose the head', 'FORBIDDEN|Support team|active team member');

\echo '   a head who leaves the Support side keeps their customers but gets no new ones'
reset role;
update profiles set head_division = null where id = test.id('dh_wab');
select test.check((select count(*) = 3 from customers where id in (select id from hoc_c) and owner_id = test.id('dh_wab')), 'their customers stay theirs');
set role authenticated;
select test.login('sa');
select test.check((select import_customer_data((select j from hoc where k = 'later'), false) -> 'errors' -> 0 ->> 'message'
                   = 'Your side isn''t set to Support. Ask the Managing Director to set it, or name a Support team member.'),
  'a new row naming them is refused with the message');
reset role;
update profiles p set head_division = s.head_division from hoc_side s where p.id = s.id;
