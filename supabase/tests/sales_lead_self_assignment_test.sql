-- =============================================================================
-- "Assign to Myself" (20270403000200): the Sales Department Head, the Sales CEO and the head of a combined Sales + Support department can give a
-- sheet's leads (bulk) or an unassigned enquiry to themselves; the Sales Team Lead takes a lead of their team (sales_team_lead_assign_lead). The owner is always the
-- signed-in user, the lead lands where their own leads are kept, it is in their own leads, recorded in the activity history and audited. Nobody
-- else's options change. Runs at the end (uses sa, sh_head, sc_ceo, dh_wab, tm_a, th_wab, sup_b, th_wbx, i_head of the earlier suites).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Assign to Myself (Sales leads)'
reset role;
-- earlier suites re-run older migrations that redefine these functions; this one is safe to run twice
\i supabase/migrations/20270303000100_sales_ceo_lead_assignment.sql
\i supabase/migrations/20270403000200_sales_lead_self_assignment.sql
\i supabase/migrations/20270403000200_sales_lead_self_assignment.sql
select set_config('request.jwt.claims', '', false);
delete from crm_leads where id like 'self-inb-%';
delete from customers where phone like '+9198112%';
delete from sales_lead_sheets where file_name like 'self-%';
create temp table self_rows as select '[{"row":2,"name":"Self Lead A","phone":"+919811200001"},{"row":3,"name":"Self Lead B","phone":"+919811200002","email":"b@self.example"},{"row":4,"name":"","phone":"+919811200003"}]'::jsonb as r;
grant select on self_rows to authenticated;
set role authenticated;

\echo '   the Sales Department Head'
select test.login('sh_head');
select test.check((select x ->> 'kind' = 'SELF' and x ->> 'id' = test.id('sh_head')::text and x ->> 'role' = 'Myself' and x ->> 'departmentId' = test.dept('wabastore')::text
                     from jsonb_array_elements(sales_lead_assignees()) with ordinality e(x, n) where n = 1),
  'Myself is the first choice, for the signed-in head, in their own department');
select test.check((select count(*) = 1 from jsonb_array_elements(sales_lead_assignees()) x where x ->> 'kind' = 'SELF'), 'once');
select test.check((select bool_or(x ->> 'id' = test.id('tm_a')::text) and bool_or(x ->> 'id' = test.id('th_wab')::text) from jsonb_array_elements(sales_lead_assignees()) x),
  'the existing choices stay (the Team Leads and Team Members)');
select test.check((select (x ->> 'committed')::boolean = false and x -> 'summary' ->> 'valid' = '2' and (x -> 'assignee' ->> 'self')::boolean and x -> 'assignee' ->> 'role' = 'Myself'
                     from (select sales_lead_sheet_assign(test.id('sh_head'), 'self-leads.xlsx', null, (select r from self_rows), repeat('5', 64), false) as x) s),
  'the preview checks the rows for the head themself and saves nothing');
select test.check(((sales_lead_sheet_assign(test.id('sh_head'), 'self-leads.xlsx', 'Expo', (select r from self_rows), repeat('5', 64), true)) ->> 'committed')::boolean,
  'the head assigns the sheet to themself');
select test.must_fail($$select sales_lead_sheet_assign(test.id('sh_head'), 'self-leads.xlsx', 'Expo', (select r from self_rows), repeat('5', 64), true)$$,
  'a double click or a retry does not import it twice', 'already been uploaded');
select test.check((select count(*) = 2 from customers where phone like '+9198112%' and owner_id = test.id('sh_head')),
  'every valid row is the head''s lead, visible in their own list (My Leads)');
select test.must_fail($$select sales_lead_sheet_assign(test.id('dh_wbx'), 'self-x.xlsx', null, (select r from self_rows), repeat('6', 64), false)$$,
  'another Department Head is still refused', 'Department Head of a department you cover');
reset role;
select test.check((select bool_and(department_id = test.dept('wabastore') and lifecycle_stage = 'LEAD' and lead_source = 'Excel sheet') from customers where phone like '+9198112%'),
  'saved as leads in the head''s department');
select test.check((select count(*) = 2 from customer_activities a join customers c on c.id = a.customer_id
                    where c.phone like '+9198112%' and a.type = 'LEAD_CREATED' and a.actor_id = test.id('sh_head') and a.note like '%assigned to myself by%'),
  'each one is in the lead''s activity history');
select test.check(exists (select 1 from audit_logs where action = 'SALES_LEAD_SHEET_ASSIGNED' and actor_id = test.id('sh_head') and (metadata ->> 'self')::boolean),
  'the assignment is audited as a self-assignment');
select test.check(not exists (select 1 from notifications n join sales_lead_sheets s on s.id = n.entity_id
                               where s.file_name = 'self-leads.xlsx' and n.recipient_id = test.id('sh_head')), 'nobody is notified about their own leads');

\echo '   an unassigned enquiry'
insert into crm_leads (id, name, phone, department, sub_department) values ('self-inb-1', 'Self Inbound', '+919811200010', 'wabastore', 'sales');
set role authenticated;
select test.login('sh_head');
select test.check((sales_inbound_assign('self-inb-1', test.id('sh_head')) ->> 'self')::boolean, 'the head takes the enquiry themself');
select test.must_fail($$select sales_inbound_assign('self-inb-1', test.id('sh_head'))$$, 'not twice', 'already assigned');
reset role;
select test.check((select owner_id = test.id('sh_head') and department_id = test.dept('wabastore') from customers where source_lead_id = 'self-inb-1'), 'it is the head''s lead');
select test.check(exists (select 1 from customer_activities a join customers c on c.id = a.customer_id where c.source_lead_id = 'self-inb-1' and a.type = 'LEAD_ASSIGNED'),
  'recorded in its activity history');

\echo '   the Sales CEO and the combined Sales + Support head'
set role authenticated;
select test.login('sc_ceo');
select test.check((select coalesce(bool_and(x ->> 'id' = test.id('sc_ceo')::text and x ->> 'departmentId' in (select a::text from unnest(array[test.dept('wabastore'), test.dept('whatsbox'), test.dept('dtalk')]) a)), true)
                     from jsonb_array_elements(sales_lead_assignees()) x where x ->> 'kind' = 'SELF'),
  'the CEO''s Myself (when offered) is the CEO, in a department they cover');
select test.check((select (array_agg(x ->> 'kind'))[1] in ('SELF', 'DEPARTMENT_HEAD') from jsonb_array_elements(sales_lead_assignees()) x), 'then the Department Heads');
select test.login('i_head');
select test.check((select x ->> 'kind' = 'SELF' and x ->> 'departmentId' = test.dept('international')::text from jsonb_array_elements(sales_lead_assignees()) with ordinality e(x, n) where n = 1),
  'the head of International (Sales and Support) gets Myself first');
select test.check(((sales_lead_sheet_assign(test.id('i_head'), 'self-intl.xlsx', null, '[{"row":2,"name":"Self Intl","phone":"+919811200020"}]'::jsonb, repeat('7', 64), true)) ->> 'committed')::boolean,
  'and assigns a sheet to themself');
reset role;
select test.check((select c.owner_id = test.id('i_head') and c.department_id = test.dept('international') and t.department_id = test.dept('international')
                     from customers c join teams t on t.id = c.team_id where c.phone = '+919811200020'), 'kept in the International team');

\echo '   nobody else'
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select sales_lead_assignees()$$, 'a Team Member has no Assign Lead', 'Sales Department Head');
select test.must_fail($$select sales_lead_sheet_assign(test.id('tm_a'), 'self-tm.xlsx', null, (select r from self_rows), repeat('8', 64), false)$$,
  'and cannot assign a sheet to themself', 'Sales Department Head');
select test.login('sup_b');
select test.must_fail($$select sales_inbound_assign('self-inb-1', test.id('sup_b'))$$, 'a Support member cannot take an enquiry this way', 'Sales Department Head');

\echo '   the Sales Team Lead'
reset role;
select set_config('request.jwt.claims', '', false);  -- set up as the service, with nobody signed in
insert into customers (owner_id, lifecycle_stage, lead_status, name, phone, lead_source) values (test.id('tm_a'), 'LEAD', 'NEW', 'Self TL Lead', '+919811200030', 'Test');
set role authenticated;
select test.login('th_wab');
select test.check((select x ->> 'kind' = 'SELF' and x ->> 'id' = test.id('th_wab')::text from jsonb_array_elements(sales_team_lead_lead_assignees()) with ordinality e(x, n) where n = 1),
  'the Team Lead''s Assign Lead list starts with Myself');
select test.check((select bool_or(x ->> 'id' = test.id('tm_a')::text) and not bool_or(x ->> 'id' in (test.id('sup_b')::text, test.id('th_wbx')::text, test.id('sh_head')::text))
                     from jsonb_array_elements(sales_team_lead_lead_assignees()) x),
  'then their own members (never a Support person, another Team Lead or the head)');
select test.must_fail($$select sales_team_lead_assign_lead((select id from customers where phone = '+919811200030'), test.id('sup_b'))$$,
  'a lead cannot go to someone outside the team', 'yourself or an active member');
select test.check((sales_team_lead_assign_lead((select id from customers where phone = '+919811200030'), test.id('th_wab')) ->> 'self')::boolean,
  'the Team Lead assigns the lead to themself');
select test.must_fail($$select sales_team_lead_assign_lead((select id from customers where phone = '+919811200030'), test.id('th_wab'))$$,
  'a second click changes nothing', 'already assigned');
select test.login('th_wbx');
select test.must_fail($$select sales_team_lead_assign_lead((select id from customers where phone = '+919811200030'), test.id('th_wbx'))$$,
  'another team''s Team Lead cannot take it', 'not found');
select test.login('tm_a');
select test.must_fail($$select sales_team_lead_lead_assignees()$$, 'a Team Member has no Assign Lead', 'Sales Team Lead');
select test.login('sup_b');
select test.must_fail($$select sales_team_lead_assign_lead((select id from customers where phone = '+919811200030'), test.id('sup_b'))$$,
  'nor does Support', 'Sales Team Lead');
reset role;
select test.check((select owner_id = test.id('th_wab') and department_id = test.dept('wabastore') from customers where phone = '+919811200030'),
  'the lead is the Team Lead''s own (My Leads), in the same department');
select test.check(exists (select 1 from customer_activities a join customers c on c.id = a.customer_id
                           where c.phone = '+919811200030' and a.type = 'CUSTOMER_REASSIGNED' and a.note like '%assigned to myself%'), 'recorded in its activity history');
select test.check(exists (select 1 from audit_logs where action = 'SALES_TEAM_LEAD_LEAD_ASSIGNED' and actor_id = test.id('th_wab') and (metadata ->> 'self')::boolean), 'and audited');
select test.check(exists (select 1 from notifications where type = 'CUSTOMER_UNASSIGNED' and recipient_id = test.id('tm_a') and title like '%Self TL Lead%'),
  'the member it was taken from is told');

select set_config('request.jwt.claims', '', false);
delete from crm_leads where id like 'self-inb-%';
delete from customers where phone like '+9198112%';
delete from sales_lead_sheets where file_name like 'self-%';
\echo '=== ASSIGN TO MYSELF TESTS PASSED ==='
