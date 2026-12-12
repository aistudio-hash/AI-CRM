-- =============================================================================
-- A Support-side Department Head can be a customer's Relationship Manager (migration 20270503000100; the owner's decision of 2026-12-11).
-- Excel / Google Sheet import (import_customer_data), the Add Customer form (create_support_customer) and "Brought by" (import_set_acquisition).
-- Only a head whose side is Support; only the head themselves or the Super Admin may name them. Runs after the other suites (same database).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- customers owned by a Support-side Department Head'
reset role;
\i supabase/migrations/20270503000100_head_owned_customers.sql
-- the heads' sides as the other suites left them, put back at the end
create temp table hoc_side as select id, head_division from profiles where id in (test.id('dh_wab'), test.id('dh_wbx'));
update profiles set head_division = 'SUPPORT' where id = test.id('dh_wab');
update profiles set head_division = null where id = test.id('dh_wbx');
do $$ begin
  if not exists (select 1 from profiles where email = 'hoc.wt@amuwa.com') then
    perform test.create_auth_user('hoc_wt', 'hoc.wt@amuwa.com', '{"full_name":"HOC Wabatalk Head"}',
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.wtid(), 'provisioned_head_division', 'SUPPORT'));
  end if;
end $$;
create temp table hoc_name as select id, full_name from profiles where id = test.id('sup_plain');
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
  ('member',    '{"customers":[{"row":3,"mobile":"9311700018","name":"HOC Member","businessName":"HOC Member (TEST)","member":"DH Wabastore"}]}'),
  ('wt_home',   '{"customers":[{"row":3,"mobile":"9311700019","name":"HOC Shared Home","businessName":"HOC SH (TEST)","member":"wt.p@amuwa.com"}]}'),
  ('wt_other',  '{"customers":[{"row":3,"mobile":"9311700020","name":"HOC Shared Other","businessName":"HOC SO (TEST)","member":"wt.p@amuwa.com"}]}'),
  ('facet',     '{"customers":[{"row":3,"mobile":"9311700021","name":"HOC Facet","businessName":"HOC Facet (TEST)","member":"hoc.wt@amuwa.com","email":"hoc.facet@example.com"}]}'),
  ('facet_nm',  '{"customers":[{"row":3,"mobile":"9311700022","name":"HOC Facet NM","businessName":"HOC Facet NM (TEST)","member":"hoc.wt@amuwa.com"}]}');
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

\echo '   the same sheet imported again (the Google Sheet sync) updates, never adds twice'
set role authenticated;
select test.login('dh_wab');
select test.check((select (r -> 'summary' ->> 'updated')::int = 1 and (r -> 'summary' ->> 'added')::int = 0
                     from (select import_customer_data((select j from hoc where k = 'own_name'), true) r) x), 'importing the head''s row again updates it');
reset role;
select test.check((select count(*) = 1 from customers where private.mobile10(phone) = '9311700011'), 'there is still one customer with that mobile');

\echo '   a name the head shares with one of their Support team members'
update profiles set full_name = 'DH Wabastore' where id = test.id('sup_plain');
set role authenticated;
select test.login('dh_wab');
select test.check((select import_customer_data((select j from hoc where k = 'lead_head'), false) -> 'errors' -> 0 ->> 'message' ilike 'More than one member is called "DH Wabastore"%'),
  'asks for the CRM e-mail');
reset role;
update profiles p set full_name = n.full_name from hoc_name n where p.id = n.id;

\echo '   with the Support desk switched ON, the Support team sees the head''s customers (desk off: pull request 3)'
create temp table hoc_desk as select support_desk_department_wide as v from access_settings where id;
update access_settings set support_desk_department_wide = true where id;
set role authenticated;
select test.login('sup_th');
select test.check((select count(*) = 1 from customers where id = (select id from hoc_c where name = 'HOC Own Name')), 'the Support Team Lead sees the head''s customer (desk on)');
select test.login('sup_plain');
select test.check((select count(*) = 1 from customers where id = (select id from hoc_c where name = 'HOC Own Name')), 'a Support Team Member sees it too (desk on)');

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
  '[{"serviceCode":"AI_CRM"}]'::jsonb, null, 'Phone', null, test.id('dh_wab'))$$, 'Add Customer: a Team Lead cannot choose the head', 'Choose an active team member to assign this customer to');
select test.login('sa');
insert into hoc_f select 'form_sa', create_support_customer('HOC Form SA', 'HOC Form SA Co', '+91 98450 70713', 'hoc.form.sa@example.com', 'RETAIL', 'ACTIVE',
  '[{"serviceCode":"AI_CRM"}]'::jsonb, null, 'Phone', null, test.id('dh_wab'));
select test.check((select owner_id = test.id('dh_wab') from customers where id = (select id from hoc_f where k = 'form_sa')), 'Add Customer: the Super Admin can choose the head');

\echo '   a head who leaves the Support side keeps their customers but gets no new ones'
reset role;
update profiles set head_division = null where id = test.id('dh_wab');
select test.check((select count(*) = 3 from customers where id in (select id from hoc_c) and owner_id = test.id('dh_wab')), 'their customers stay theirs');
set role authenticated;
select test.login('sa');
select test.check((select import_customer_data((select j from hoc where k = 'later'), false) -> 'errors' -> 0 ->> 'message'
                   = 'DH Wabastore''s side isn''t set to Support. Set it first, or name a Support team member.'),
  'a new row naming them is refused, the message naming the head');
reset role;
update profiles p set head_division = s.head_division from hoc_side s where p.id = s.id;

\echo '   a head who works in several departments (the shared Support head: Wabastar home, Whatsbox and Wabatalk; owner decision of 2026-12-12)'
set role authenticated;
select test.login('wt_p');
select test.hdr(test.dept('whatsbox'), 'SUPPORT');
select test.check((select (import_customer_data((select j from hoc where k = 'wt_other'), true) ->> 'committed')::boolean),
  'working in Whatsbox, the head can be the Relationship Manager');
insert into hoc_f select 'form_other', create_support_customer('HOC Form Other', 'HOC Form Other Co', '+91 98450 70714', 'hoc.form.other@example.com', 'RETAIL', 'ACTIVE',
  '[{"serviceCode":"AI_CRM"}]'::jsonb, null, 'Phone', null, test.id('wt_p'));
select test.check((select (r -> 'summary' ->> 'updated')::int = 1 and (r -> 'summary' ->> 'added')::int = 0
                     from (select import_customer_data((select j from hoc where k = 'wt_other'), true) r) x), 'a second import there updates it');
select test.hdr(test.dept('wabastar'), 'SUPPORT');
select test.check((select (import_customer_data((select j from hoc where k = 'wt_home'), true) ->> 'committed')::boolean), 'and in their own department too');
reset role;
select test.check((select count(*) = 2 and bool_and(owner_id = test.id('wt_p') and department_id = test.dept('whatsbox') and team_id = test.team('whatsbox', 'Support'))
                     from customers where private.mobile10(phone) in ('9311700020', '9845070714')),
  'the import and the form put the customer in the Support team of the department the head was working in');
select test.check((select owner_id = test.id('wt_p') and department_id = test.dept('wabastar') and team_id = test.team('wabastar', 'Support')
                     from customers where private.mobile10(phone) = '9311700019'),
  'in the home department, the home Support team');
select test.check((select private.support_member_of(id) = test.id('wt_p') from customers where private.mobile10(phone) = '9311700020'), 'recharges find the head there too');
select test.nohdr();
update customers set notes = 'edited later' where private.mobile10(phone) = '9311700020';
select test.check((select department_id = test.dept('whatsbox') and team_id = test.team('whatsbox', 'Support') from customers where private.mobile10(phone) = '9311700020'),
  'a later edit keeps it in Whatsbox (it is not pulled back to the head''s home department)');
set role authenticated;
select test.login('wx_p');
select test.check((select count(*) = 1 from customers where private.mobile10(phone) = '9311700020'), 'Whatsbox''s Support team sees it (desk on)');
select test.login('wt_p');
select test.hdr(test.dept('whatsbox'), 'SUPPORT');
select test.check((select count(*) = 1 from customers where private.mobile10(phone) = '9311700020'), 'and so does the head, working in Whatsbox');
select test.nohdr();
select test.login('sup_th');
select test.check((select import_customer_data(jsonb_build_object('customers', jsonb_build_array(jsonb_build_object('row', 3, 'mobile', '9311700024', 'name', 'HOC TL WT',
                     'businessName', 'HOC TLWT (TEST)', 'member', 'wt.p@amuwa.com'))), false) -> 'errors' -> 0 ->> 'message' ilike '%was not found%'),
  'a Team Lead still cannot name that head');
reset role;

\echo '   a head whose own department is Wabatalk (its customers are D Talk''s): no duplicates on a second import'
select test.check((select private.customer_department_of(test.id('hoc_wt')) = test.dept('dtalk') and private.customer_department_of(test.id('sup_plain')) = department_id
                     from profiles where id = test.id('sup_plain')),
  'a head''s customers are stored in the department of their team; a member''s in their own');
set role authenticated;
select test.login('hoc_wt');
select test.nohdr();
select test.check((select (import_customer_data((select j from hoc where k = 'facet'), true) ->> 'committed')::boolean)
              and (select (import_customer_data((select j from hoc where k = 'facet_nm'), true) ->> 'committed')::boolean), 'the Wabatalk head''s rows are saved');
select test.check((select (r -> 'summary' ->> 'updated')::int = 1 and (r -> 'summary' ->> 'added')::int = 0
                     from (select import_customer_data((select j from hoc where k = 'facet'), true) r) x), 'a second import of a row with an e-mail updates it');
select test.check((select (r -> 'summary' ->> 'updated')::int = 1 and (r -> 'summary' ->> 'added')::int = 0
                     from (select import_customer_data((select j from hoc where k = 'facet_nm'), true) r) x), 'and of a row without one');
select test.must_fail($$select create_support_customer('HOC Facet Again', 'HOC FA Co', '9311700022', null, 'RETAIL', 'ACTIVE',
  '[{"serviceCode":"AI_CRM"}]'::jsonb, null, 'Phone', null, test.id('hoc_wt'))$$, 'Add Customer: the same mobile is found as a duplicate', 'CONFLICT|already');
reset role;
select test.check((select count(*) = 2 and bool_and(department_id = test.dept('dtalk') and owner_id = test.id('hoc_wt')) from customers
                    where private.mobile10(phone) in ('9311700021', '9311700022')),
  'one customer per mobile, in D Talk, the head''s');
update access_settings a set support_desk_department_wide = d.v from hoc_desk d where a.id;
