-- =============================================================================
-- Appointo, the Telecaller's workspace (migration 20270426000300): the Telecaller's demo leads with the Crocodial status, the Demo Ready time,
-- the latest remark, the department and the assignment status; the filters; the counts; another Telecaller sees none of it. Uses the people
-- and leads of appointo_choose_ba_test.sql (run before this file). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo: the Telecaller''s workspace'
reset role;
\i supabase/migrations/20270426000300_appointo_telecaller_workspace.sql
\i supabase/migrations/20270426000300_appointo_telecaller_workspace.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

-- a Demo Ready lead of cba_tc (handed over as Demo required, no booking), linked to a Crocodial lead with its status and remarks
set session_replication_role = replica;
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'ATW %');
delete from ba_contacts where lead_id in (select id from customers where name like 'ATW %');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_ATWTEST';
delete from customers where name like 'ATW %';
set session_replication_role = origin;
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source)
values ('ATW Ready', 'Kale Dairy', '+919855500001', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
select test.login('cba_tc');
select telecaller_lead_demo_required((select id from customers where name = 'ATW Ready'), true, 'Wants a WhatsApp catalogue demo');
reset role;
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('ATW', 'CROCODIAL_TOKEN_ATWTEST', true, 'Asia/Kolkata');
select id as atw_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_ATWTEST' \gset
insert into crocodial_ext_leads (connection_id, external_id, name, status) values (:'atw_conn', 9301, 'Kale Dairy', 'demo ready');
insert into crocodial_ext_remarks (connection_id, external_id, lead_ext, remark, external_created_at) values
  (:'atw_conn', 1, 9301, 'Wants WhatsApp catalogue', now() - interval '2 hours'), (:'atw_conn', 2, 9301, 'Call after 4 pm, owner decides', now() - interval '1 hour');
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status, department_id)
values (:'atw_conn', 9301, (select id from customers where name = 'ATW Ready'), 'LINKED', test.dept('cba'));

select test.login('cba_tc');
select telecaller_appointo_list(null, null, null, null, null, null, 1, 50) as atw \gset
select test.check((:'atw'::jsonb ->> 'total')::int >= 3, 'the Telecaller''s demo leads are listed');
select (select e from jsonb_array_elements(:'atw'::jsonb -> 'items') e where e ->> 'clientName' = 'ATW Ready') as atw_p \gset
select test.check(:'atw_p'::jsonb ->> 'assignmentStatus' = 'PENDING_ASSIGNMENT', 'a Demo Ready lead without a booking waits for assignment');
select test.check(:'atw_p'::jsonb -> 'crocodial' ->> 'status' = 'demo ready', 'with its Crocodial status');
select test.check(:'atw_p'::jsonb -> 'crocodial' ->> 'lastRemark' = 'Call after 4 pm, owner decides', 'and the latest Crocodial remark');
select test.check(:'atw_p'::jsonb -> 'department' ->> 'name' = 'CBA Choose', 'and the lead''s department');
select test.check(:'atw_p'::jsonb ->> 'demoReadyAt' is not null, 'and when it became Demo Ready');
select test.check(:'atw_p'::jsonb ->> 'demoStatus' = 'DEMO_REQUIRED', 'the demo status stays a separate field');
select test.check((select e ->> 'assignmentStatus' from jsonb_array_elements(:'atw'::jsonb -> 'items') e where e ->> 'clientName' = 'CBA Chosen') = 'ASSIGNED',
  'a lead with a booked demo is assigned');
select test.check(jsonb_array_length(:'atw'::jsonb -> 'businessAssociates') >= 1, 'the Business Associates of the Telecaller''s leads are offered as a filter');

select test.check((select bool_and(e ->> 'assignmentStatus' = 'PENDING_ASSIGNMENT') from jsonb_array_elements(telecaller_appointo_list(null, null, 'PENDING_ASSIGNMENT') -> 'items') e),
  'the assignment filter');
select test.check((telecaller_appointo_list(null, null, null, test.id('cba_ba2')) -> 'items') @> jsonb_build_array(jsonb_build_object('clientName', 'CBA Chosen')),
  'the Business Associate filter (the presenter)');
select test.check((telecaller_appointo_list(null, 'atw ready') ->> 'total')::int = 1, 'the search');
select test.check((telecaller_appointo_list(null, null, null, null, current_date + 400, current_date + 401) ->> 'total')::int = 0, 'the date filter');
select test.must_fail($$select telecaller_appointo_list(null, null, 'MAYBE')$$, 'an unknown assignment status is refused', 'Unknown assignment');
select test.must_fail($$select telecaller_appointo_list(null, null, null, null, current_date, current_date - 1)$$, 'an end before the start is refused', 'before the start');

select telecaller_appointo_metrics() as atw_m \gset
select test.check((:'atw_m'::jsonb ->> 'pendingAssignment')::int >= 1 and (:'atw_m'::jsonb ->> 'assigned')::int >= 1 and (:'atw_m'::jsonb ->> 'scheduled')::int >= 1
  and (:'atw_m'::jsonb ->> 'demoReady')::int >= 1, 'the counts');

\echo '   nobody else sees it'
select test.login('cba_tc3');
select test.check((telecaller_appointo_list() ->> 'total')::int = 0, 'another Telecaller sees none of these leads');
select test.login('cba_ba1');
select test.must_fail($$select telecaller_appointo_list()$$, 'a Business Associate cannot use the Telecaller''s list', null);
select test.must_fail($$select telecaller_appointo_metrics()$$, 'nor its counts', null);
reset role;
select test.check(not has_function_privilege('anon', 'public.telecaller_appointo_list(text, text, text, uuid, date, date, integer, integer)', 'execute'), 'anon cannot call it');

\echo '   Crocodial My leads names the linked CRM lead and its demo'
-- cba_tc mapped to Crocodial user 7301 on this connection; lead 9301 is LINKED to ATW Ready, 9302 is an OWNER_CONFLICT pointing at a lead of cba_tc3
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('cba'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled) values (:'atw_conn', test.dept('cba'), 'SALES', true);
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
values (:'atw_conn', 7301, 'atw tc', test.id('cba_tc'), test.dept('cba'), 'SALES', 'APPROVED', now() - interval '1 day', now() - interval '1 day');
update crocodial_ext_leads set assigned_to_ext = 7301 where connection_id = :'atw_conn' and external_id = 9301;
insert into crocodial_ext_leads (connection_id, external_id, name, status, assigned_to_ext) values (:'atw_conn', 9302, 'Someone else''s', 'interested', 7301);
set session_replication_role = replica;   -- a fixture row only: another Telecaller's lead
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source)
values ('ATW Other', 'Other Co', '+919855500002', test.dept('cba3'), test.cba_team(), test.id('cba_tc3'), 'LEAD', 'NEW', 'WARM', 'Crocodial');
set session_replication_role = origin;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status, department_id)
values (:'atw_conn', 9302, (select id from customers where name = 'ATW Other'), 'OWNER_CONFLICT', test.dept('cba'));
select test.login('cba_tc');
select croc_leads(null, null, 'ALL', 1, 50) as atw_cl \gset
select test.check((select e -> 'crm' ->> 'leadId' from jsonb_array_elements(:'atw_cl'::jsonb -> 'items') e where (e ->> 'id')::int = 9301)
  = (select id::text from customers where name = 'ATW Ready'), 'a linked Crocodial lead names its CRM lead');
select test.check((select e -> 'crm' ->> 'demoStatus' from jsonb_array_elements(:'atw_cl'::jsonb -> 'items') e where (e ->> 'id')::int = 9301) = 'DEMO_REQUIRED'
  and (select e ->> 'status' from jsonb_array_elements(:'atw_cl'::jsonb -> 'items') e where (e ->> 'id')::int = 9301) = 'demo ready',
  'with the CRM demo status next to the Crocodial call status');
select test.check((select e -> 'crm' ->> 'leadId' is null and e -> 'crm' ->> 'demoStatus' is null and e -> 'crm' ->> 'linkStatus' = 'OWNER_CONFLICT'
                     from jsonb_array_elements(:'atw_cl'::jsonb -> 'items') e where (e ->> 'id')::int = 9302),
  'a link in conflict names no CRM lead and no demo (it may be someone else''s)');
reset role;

\echo '--- Appointo Telecaller workspace: all checks passed'
