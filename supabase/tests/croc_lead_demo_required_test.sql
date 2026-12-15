-- =============================================================================
-- Crocodial My leads › Demo required (migration 20270426000400): the Telecaller a Crocodial lead is assigned to sends it to Appointo; the
-- CRM lead is created (or the linked one used) only while the department's lead import is Preview or Import; pressing twice changes
-- nothing; someone else's lead, a lead in conflict, another Telecaller and a Business Associate are refused. Uses the connection, the
-- mapping (cba_tc = Crocodial user 7301) and the leads of appointo_telecaller_workspace_test.sql (run just before). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial My leads: Demo required'
reset role;
\i supabase/migrations/20270426000400_croc_lead_demo_required.sql
\i supabase/migrations/20270426000400_croc_lead_demo_required.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

select id as atw_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_ATWTEST' \gset
-- a re-run starts clean
set session_replication_role = replica;
delete from ba_contact_events where contact_id in (select b.id from ba_contacts b join customers l on l.id = b.lead_id where l.name = 'ATW Croc New');
delete from ba_contacts where lead_id in (select id from customers where name = 'ATW Croc New');
delete from crocodial_crm_lead_links where connection_id = :'atw_conn' and external_lead_id in (9303, 9304);
delete from crocodial_ext_leads where connection_id = :'atw_conn' and external_id in (9303, 9304);
delete from customers where name = 'ATW Croc New';
set session_replication_role = origin;
-- a new Crocodial lead of cba_tc with no CRM record, and one Crocodial assigns to somebody else
insert into crocodial_ext_leads (connection_id, external_id, name, company, phone_number, status, assigned_to_ext) values
  (:'atw_conn', 9303, 'ATW Croc New', 'Croc New Traders', '+91 98555 00003', 'demo ready', 7301),
  (:'atw_conn', 9304, 'ATW Not Mine', 'Other Desk', '+91 98555 00004', 'interested', 7999);
update crocodial_department_links set lead_import = 'OFF' where connection_id = :'atw_conn';

select test.login('cba_tc');
select test.must_fail($$select croc_lead_demo_required(9303)$$, 'while lead import is Off the lead is not brought into the CRM', 'Leads in the CRM pipeline');
reset role;
select test.check(not exists (select 1 from customers where name = 'ATW Croc New'), 'and no CRM lead was created');
update crocodial_department_links set lead_import = 'PREVIEW' where connection_id = :'atw_conn';

select test.login('cba_tc');
select croc_lead_demo_required(9303, 'Wants a demo of the billing app') as cd \gset
reset role;
select id as cd_lead from customers where name = 'ATW Croc New' \gset
select test.check(:'cd'::jsonb ->> 'leadId' = :'cd_lead' and (:'cd'::jsonb ->> 'imported')::boolean, 'Demo required creates the CRM lead from the Crocodial lead');
select test.check((select owner_id = test.id('cba_tc') and department_id = test.dept('cba') and lifecycle_stage::text = 'LEAD' from customers where id = :'cd_lead'),
  'owned by the Telecaller, in their department, as a lead');
select test.check((select status = 'LINKED' and customer_id = :'cd_lead' from crocodial_crm_lead_links where connection_id = :'atw_conn' and external_lead_id = 9303),
  'and linked to the Crocodial lead');
select test.check(:'cd'::jsonb ->> 'demoStatus' = 'DEMO_REQUIRED'
  and (select demo_status = 'DEMO_REQUIRED' and telecaller_id = test.id('cba_tc') from ba_contacts where lead_id = :'cd_lead'), 'the lead is Demo required, for this Telecaller');
select test.check(exists (select 1 from ba_contact_events v join ba_contacts b on b.id = v.contact_id where b.lead_id = :'cd_lead' and v.note like '%billing app%'),
  'with the Telecaller''s note for the Business Associate');

select test.login('cba_tc');
select test.check((telecaller_appointo_list(null, 'atw croc new') -> 'items' -> 0 ->> 'leadId') = :'cd_lead', 'it is in the Telecaller''s Appointo');
select test.check((select e -> 'crm' ->> 'demoStatus' from jsonb_array_elements(croc_leads(null, null, 'ALL', 1, 50) -> 'items') e where (e ->> 'id')::int = 9303) = 'DEMO_REQUIRED',
  'and Crocodial My leads shows Demo required next to it');
select croc_lead_demo_required(9303) as cd2 \gset
reset role;
select test.check(:'cd2'::jsonb ->> 'leadId' = :'cd_lead' and not (:'cd2'::jsonb ->> 'imported')::boolean
  and (select count(*) from customers where name = 'ATW Croc New') = 1 and (select count(*) from ba_contacts where lead_id = :'cd_lead') = 1,
  'pressing it again creates no second lead or Business Associate client');

\echo '   a lead linked already, someone else''s, and the refusals'
select test.login('cba_tc');
select test.check(croc_lead_demo_required(9301) ->> 'leadId' = (select id::text from customers where name = 'ATW Ready'), 'a linked Crocodial lead uses its CRM lead');
select test.must_fail($$select croc_lead_demo_required(9302)$$, 'a link in conflict (someone else''s CRM lead) is refused', 'belongs to someone else');
select test.must_fail($$select croc_lead_demo_required(9304)$$, 'a lead Crocodial assigns to somebody else is refused', 'NOT_FOUND');
select test.must_fail($$select croc_lead_demo_required(424242)$$, 'an unknown lead is refused', 'NOT_FOUND');
select test.must_fail($$select croc_lead_demo_required(9303, repeat('x', 1001))$$, 'a note over 1000 characters is refused', 'too long');
select test.login('cba_tc3');
select test.must_fail($$select croc_lead_demo_required(9303)$$, 'a Telecaller who is not connected to Crocodial is refused', 'not connected');
select test.login('cba_ba1');
select test.must_fail($$select croc_lead_demo_required(9303)$$, 'a Business Associate is refused', null);
reset role;
select test.check((select owner_id = test.id('cba_tc3') from customers where name = 'ATW Other'), 'the other person''s lead is unchanged');
select test.check(not has_function_privilege('anon', 'public.croc_lead_demo_required(bigint, text)', 'execute'), 'anon cannot call it');
update crocodial_department_links set lead_import = 'OFF' where connection_id = :'atw_conn';

\echo '--- Crocodial My leads Demo required: all checks passed'
