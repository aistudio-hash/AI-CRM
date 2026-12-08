-- =============================================================================
-- Sales Operations Head: leads by employee (migration 20270422000200). Synthetic data only.
--   ol-a, ol-b, ol-c: a Sales and a Support team each;  ol-g: only a General team (the Accounts / HR shape).
-- People: a Sales Operations Head over ol-a + ol-b + ol-g, a Sales Operations Head over ol-c, a Support Operations Head over ol-a, the Sales and Support
-- Department Heads, Team Leads and Team Members of each department, one Team Member who has left (status suspended) and still owns a lead.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 126. Sales Operations Head: leads by employee (My Leads / All Department Leads / Department Head / Team Lead / Team Member)'
reset role;
-- earlier suites re-apply older migrations: bring back the latest account provisioning, then this migration (twice: it must be re-runnable)
\i supabase/migrations/20261223000100_team_lead_ownership.sql
\i supabase/migrations/20270422000200_oh_sales_lead_filter.sql
\i supabase/migrations/20270422000200_oh_sales_lead_filter.sql

delete from customer_activities where customer_id in (select id from customers where name like 'OL %');
delete from customers where name like 'OL %';
delete from crm_leads where id like 'ol-inb-%';
delete from approval_requests where subject_user_id in (select id from profiles where email like 'ol.%@example.com');
delete from auth.users where email like 'ol.%@example.com';
delete from test.users where name like 'ol\_%';
delete from teams where department_id in (select id from departments where slug like 'ol-%');
delete from departments where slug like 'ol-%';
insert into departments (slug, name) values ('ol-a', 'OL Alpha'), ('ol-b', 'OL Beta'), ('ol-c', 'OL Gamma'), ('ol-g', 'OL General');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('ol-a', 'ol-b', 'ol-c');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug in ('ol-a', 'ol-b', 'ol-c');
insert into teams (department_id, name, division) select d.id, 'General', 'GENERAL' from departments d where d.slug = 'ol-g';

create or replace function test.olmk(p_name text, p_role text, p_dept text, p_division text default null, p_team text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ol.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'OL ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division, 'provisioned_operations_head', case when p_ops then true end))) $$;
create or replace function test.olhdr(p_department uuid, p_division text default null) returns void language sql as $$
  select set_config('request.headers', jsonb_strip_nulls(jsonb_build_object('x-active-department', p_department::text, 'x-active-division', p_division))::text, false)
$$;
create or replace function test.olnohdr() returns void language sql as $$ select set_config('request.headers', '', false) $$;
grant execute on all functions in schema test to anon, authenticated;

-- Department Heads: a Sales head in each department, a Support head in ol-a
select test.olmk('ol_dha', 'DEPARTMENT_HEAD', 'ol-a', 'SALES');
select test.olmk('ol_dhap', 'DEPARTMENT_HEAD', 'ol-a', 'SUPPORT');
select test.olmk('ol_dhb', 'DEPARTMENT_HEAD', 'ol-b', 'SALES');
select test.olmk('ol_dhc', 'DEPARTMENT_HEAD', 'ol-c', 'SALES');
-- Team Leads and Team Members
select test.olmk('ol_tla', 'TEAM_HEAD', 'ol-a', null, 'Sales');
select test.olmk('ol_tlap', 'TEAM_HEAD', 'ol-a', null, 'Support');
select test.olmk('ol_tlb', 'TEAM_HEAD', 'ol-b', null, 'Sales');
select test.olmk('ol_tlc', 'TEAM_HEAD', 'ol-c', null, 'Sales');
select test.olmk('ol_tma1', 'TEAM_MEMBER', 'ol-a', null, 'Sales');
select test.olmk('ol_tma2', 'TEAM_MEMBER', 'ol-a', null, 'Sales');
select test.olmk('ol_tmaoff', 'TEAM_MEMBER', 'ol-a', null, 'Sales');
select test.olmk('ol_tmap', 'TEAM_MEMBER', 'ol-a', null, 'Support');
select test.olmk('ol_tmb', 'TEAM_MEMBER', 'ol-b', null, 'Sales');
select test.olmk('ol_tmc', 'TEAM_MEMBER', 'ol-c', null, 'Sales');
-- Operations Heads: Sales over ol-a + ol-b + ol-g (ol-g has no Sales team), Sales over ol-c only, Support over ol-a
select test.olmk('ol_ohs', 'DEPARTMENT_HEAD', 'ol-a', 'SALES', null, true);
select test.olmk('ol_ohs1', 'DEPARTMENT_HEAD', 'ol-c', 'SALES', null, true);
select test.olmk('ol_ohsup', 'DEPARTMENT_HEAD', 'ol-a', 'SUPPORT', null, true);

set role authenticated;
select test.login('sa');
select operations_head_assign_new(test.id('ol_ohs'), array[test.dept('ol-a'), test.dept('ol-b'), test.dept('ol-g')]);
select operations_head_assign_new(test.id('ol_ohs1'), array[test.dept('ol-c')]);
select operations_head_assign_new(test.id('ol_ohsup'), array[test.dept('ol-a')]);
reset role;

-- the data: every person owns some leads (the Operations Head's own go to the Sales team of their home department, as for any head)
insert into customers (owner_id, name, phone, lifecycle_stage, lead_temperature, call_status) values
  (test.id('ol_ohs'),   'OL Mine 1',     '+919830000001', 'LEAD', 'HOT',  'PENDING'),
  (test.id('ol_ohs'),   'OL Mine 2',     '+919830000002', 'LEAD', 'COLD', 'PENDING'),
  (test.id('ol_dha'),   'OL DH A Lead',  '+919830000003', 'LEAD', 'WARM', 'PENDING'),
  (test.id('ol_tla'),   'OL TL A Lead',  '+919830000004', 'LEAD', 'HOT',  'PENDING'),
  (test.id('ol_tma1'),  'OL TM1 Hot',    '+919830000005', 'LEAD', 'HOT',  'PENDING'),
  (test.id('ol_tma1'),  'OL TM1 Cold',   '+919830000006', 'LEAD', 'COLD', 'PENDING'),
  (test.id('ol_tma2'),  'OL TM2 Warm',   '+919830000007', 'LEAD', 'WARM', 'PENDING'),
  (test.id('ol_tmaoff'),'OL Off Lead',   '+919830000008', 'LEAD', 'HOT',  'PENDING'),
  (test.id('ol_tmap'),  'OL Support Cust', '+919830000009', 'CUSTOMER', null, 'PENDING'),
  (test.id('ol_dhb'),   'OL DH B Lead',  '+919830000010', 'LEAD', 'HOT',  'PENDING'),
  (test.id('ol_tlb'),   'OL TL B Lead',  '+919830000011', 'LEAD', 'WARM', 'PENDING'),
  (test.id('ol_tmb'),   'OL TM B Lead',  '+919830000012', 'LEAD', 'COLD', 'PENDING'),
  (test.id('ol_tmc'),   'OL TM C Lead',  '+919830000013', 'LEAD', 'HOT',  'PENDING');
-- one lead of ol_tma1 already moved on to Potential (it still counts as a lead of the department: "converted")
insert into customers (owner_id, name, phone, lifecycle_stage, lead_temperature, call_status)
  values (test.id('ol_tma1'), 'OL TM1 Converted', '+919830000014', 'LEAD', 'HOT', 'PENDING');
update customers set lifecycle_stage = 'POTENTIAL', deal_amount = 1000, payment_due_date = current_date + 10 where name = 'OL TM1 Converted';
insert into customer_activities (customer_id, type, note) select id, 'LEAD_CREATED', 'OL test' from customers where name like 'OL %' and lifecycle_stage in ('POTENTIAL', 'LEAD');
insert into crm_leads (id, name, phone, department, sub_department) values ('ol-inb-1', 'OL Inbound', '+919830000099', 'ol-a', 'sales');
-- a Team Member who left: not offered in the list, but their lead is still a lead of the department
update profiles set status = 'SUSPENDED' where id = test.id('ol_tmaoff');
select test.check((select count(*) = 14 from customers where name like 'OL %'), 'fourteen test customers');
select test.check((select department_id = test.dept('ol-a') and team_id = test.team('ol-a', 'Sales') from customers where name = 'OL Mine 1'), 'a head''s own lead sits in the Sales team of their department');

create temp table ol_snap as select id, owner_id, department_id, team_id, lifecycle_stage, updated_at from customers where name like 'OL %';
create temp table ol_snap_counts as select (select count(*) from customers) c, (select count(*) from customer_activities) a, (select count(*) from audit_logs) l;
grant select on ol_snap, ol_snap_counts to authenticated;

set role authenticated;
select test.login('ol_ohs');
select test.olnohdr();

\echo '   the options: departments and people come from the database, per designation'
select test.check((select jsonb_array_length(sales_oh_lead_filter_options() -> 'departments') = 2
                     and bool_and(x ->> 'slug' in ('ol-a', 'ol-b')) from jsonb_array_elements(sales_oh_lead_filter_options() -> 'departments') x),
  'two departments: ol-a and ol-b (ol-g has no Sales team and ol-c is not supervised)');
select test.check((select (sales_oh_lead_filter_options() ->> 'activeDepartmentId')::uuid = test.dept('ol-a')), 'the open department is the home department');
select test.check((select count(*) = 1 and bool_and(x ->> 'id' = test.id('ol_dha')::text) from jsonb_array_elements(sales_oh_lead_filter_options() -> 'people') x
                    where x ->> 'designation' = 'DEPARTMENT_HEAD' and x ->> 'departmentId' = test.dept('ol-a')::text),
  'Department Heads of ol-a: the Sales head only (not the Support head, not an Operations Head)');
select test.check((select count(*) = 1 and bool_and(x ->> 'id' = test.id('ol_tla')::text) from jsonb_array_elements(sales_oh_lead_filter_options() -> 'people') x
                    where x ->> 'designation' = 'TEAM_LEAD' and x ->> 'departmentId' = test.dept('ol-a')::text), 'Team Leads of ol-a: the Sales Team Lead only');
select test.check((select count(*) = 2 and bool_and((x ->> 'id') in (test.id('ol_tma1')::text, test.id('ol_tma2')::text)) from jsonb_array_elements(sales_oh_lead_filter_options() -> 'people') x
                    where x ->> 'designation' = 'TEAM_MEMBER' and x ->> 'departmentId' = test.dept('ol-a')::text),
  'Team Members of ol-a: the two active Sales members (not the Support member, not the one who left)');
select test.check((select count(*) = 3 and bool_and(x ->> 'name' like 'OL %') from jsonb_array_elements(sales_oh_lead_filter_options() -> 'people') x where x ->> 'departmentId' = test.dept('ol-b')::text),
  'ol-b has its own three people');
select test.check(not exists (select 1 from jsonb_array_elements(sales_oh_lead_filter_options() -> 'people') x where x ->> 'id' in (test.id('ol_dhc')::text, test.id('ol_tlc')::text, test.id('ol_tmc')::text, test.id('ol_ohs')::text, test.id('ol_ohsup')::text)),
  'nobody of ol-c, and no Operations Head, is offered');

\echo '   All Department Leads and My Leads'
select test.check((select (r ->> 'total')::int = 10 from (select sales_oh_leads_list(test.dept('ol-a'), 'ALL') r) q),
  'All Department Leads of ol-a: 2 mine + DH + TL + 3 + 1 converted + the member who left + 1 inbound enquiry = 10 (not the Support customer)');
select test.check((select (r -> 'counts' ->> 'all')::int = 10 and (r -> 'counts' ->> 'hot')::int = 5 and (r -> 'counts' ->> 'unassigned')::int = 1 and (r -> 'counts' ->> 'converted')::int = 1
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'ALL') r) q), 'the counts of the whole department');
select test.check((select (r ->> 'total')::int = 2 and not exists (select 1 from jsonb_array_elements(r -> 'items') x where x ->> 'assigneeId' <> test.id('ol_ohs')::text)
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'MINE') r) q), 'My Leads: only the leads the Operations Head owns');
select test.check((select (r -> 'counts' ->> 'all')::int = 2 and (r -> 'counts' ->> 'hot')::int = 1 and (r -> 'counts' ->> 'cold')::int = 1 and (r -> 'counts' ->> 'unassigned')::int = 0
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'MINE') r) q), 'the counts follow My Leads');
select test.check((select (r ->> 'total')::int = 0 from (select sales_oh_leads_list(test.dept('ol-b'), 'MINE') r) q), 'My Leads in another department: none (the own leads are in the home department)');

\echo '   a chosen person, by designation'
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL DH A Lead' from (select sales_oh_leads_list(test.dept('ol-a'), 'DEPARTMENT_HEAD', test.id('ol_dha')) r) q), 'Department Head: their leads');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL TL A Lead' from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_LEAD', test.id('ol_tla')) r) q), 'Team Lead: their own leads');
select test.check((select (r ->> 'total')::int = 3 and not exists (select 1 from jsonb_array_elements(r -> 'items') x where x ->> 'assigneeId' <> test.id('ol_tma1')::text)
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1')) r) q), 'Team Member: their leads (including the one that moved on)');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL TM2 Warm' from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma2')) r) q), 'another Team Member: a different list');
select test.check((select (r ->> 'total')::int = 5 and not exists (select 1 from jsonb_array_elements(r -> 'items') x where x ->> 'assigneeId' not in (test.id('ol_tma1')::text, test.id('ol_tma2')::text, test.id('ol_tmaoff')::text))
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER') r) q),
  'a designation without a person: every Team Member of the department (also the one who left)');
select test.check((select (r ->> 'total')::int = 1 from (select sales_oh_leads_list(test.dept('ol-a'), 'DEPARTMENT_HEAD') r) q), 'Department Heads of the department');
select test.check((select (r ->> 'total')::int = 1 from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tmaoff')) r) q), 'a person who has left can still be asked for by id (their leads are not lost)');

\echo '   status filter and employee filter together; counts follow the employee choice'
select test.check((select (r ->> 'total')::int = 2 and not exists (select 1 from jsonb_array_elements(r -> 'items') x where x ->> 'temperature' <> 'HOT')
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1'), null, 'HOT') r) q), 'Hot leads of one Team Member');
select test.check((select (r -> 'counts' ->> 'all')::int = 3 and (r -> 'counts' ->> 'hot')::int = 2 and (r -> 'counts' ->> 'cold')::int = 1 and (r -> 'counts' ->> 'converted')::int = 1
                     from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1'), null, 'HOT') r) q), 'the counts are the person''s, whichever tab is open');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL TM1 Converted' from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1'), null, 'CONVERTED') r) q), 'Converted leads of one Team Member');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL TM1 Cold' from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1'), 'cold', 'ALL') r) q), 'search and employee together');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL Inbound' from (select sales_oh_leads_list(test.dept('ol-a'), 'ALL', null, null, 'UNASSIGNED') r) q), 'the Unassigned tab still lists the enquiries nobody took');
select test.check((select (r ->> 'total')::int = 0 from (select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma2'), null, 'UNASSIGNED') r) q), 'enquiries nobody took are not any person''s');
select test.check((select jsonb_array_length(r -> 'items') = 2 and (r ->> 'total')::int = 10 and (r ->> 'page')::int = 2 from (select sales_oh_leads_list(test.dept('ol-a'), 'ALL', null, null, 'ALL', 'name', 'asc', 2, 8) r) q), 'paging works with the employee filter');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'ALL', null, null, 'BOGUS')$$, 'an unknown status filter is refused', 'Unknown lead filter');

\echo '   an Operations Head over two departments'
select test.check((select (r ->> 'total')::int = 3 and not exists (select 1 from jsonb_array_elements(r -> 'items') x where x ->> 'name' not like 'OL % B %') from (select sales_oh_leads_list(test.dept('ol-b'), 'ALL') r) q),
  'ol-b: only its own three leads, without choosing it in the header');
select test.check((select (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'OL TL B Lead' from (select sales_oh_leads_list(test.dept('ol-b'), 'TEAM_LEAD', test.id('ol_tlb')) r) q), 'a person of the second department');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-b'), 'TEAM_MEMBER', test.id('ol_tma1'))$$, 'a person of the first department is not found in the second', 'NOT_FOUND');
select test.olhdr(test.dept('ol-b'));
select test.check((select (r ->> 'total')::int = 3 from (select sales_oh_leads_list(null, 'ALL') r) q), 'no department given: the one open in the header');
select test.check((select (sales_oh_lead_filter_options() ->> 'activeDepartmentId')::uuid = test.dept('ol-b')), 'and the options name it as the open one');
select test.olhdr(test.dept('ol-c'));
select test.check((select (r ->> 'total')::int = 10 from (select sales_oh_leads_list(null, 'ALL') r) q), 'a header asking for an unsupervised department is ignored (back to the home department)');
select test.olnohdr();

\echo '   the strict limits: another department, the Support side, wrong designation'
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-c'), 'ALL')$$, 'a department that is not supervised is refused', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-g'), 'ALL')$$, 'a supervised department without a Sales side is refused', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tmc'))$$, 'a Team Member of another department is not found', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tmap'))$$, 'a Support Team Member of the same department is not found', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_LEAD', test.id('ol_tlap'))$$, 'a Support Team Lead is not found', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'DEPARTMENT_HEAD', test.id('ol_dhap'))$$, 'the Support Department Head is not found', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_LEAD', test.id('ol_tma1'))$$, 'a Team Member is not a Team Lead', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_ohs'))$$, 'the Operations Head is not a Team Member', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', gen_random_uuid())$$, 'an id that does not exist is not found', 'NOT_FOUND');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'ALL', test.id('ol_tma1'))$$, 'a person cannot be combined with All Department Leads', 'VALIDATION_ERROR');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'MINE', test.id('ol_tma1'))$$, 'nor with My Leads', 'VALIDATION_ERROR');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'EVERYONE')$$, 'an unknown employee view is refused', 'VALIDATION_ERROR');
select test.must_fail($$select sales_oh_leads_list(gen_random_uuid(), 'ALL')$$, 'an unknown department is refused', 'FORBIDDEN');

\echo '   the existing pages are unchanged and agree with the new list'
select test.olhdr(test.dept('ol-a'));
select test.check((select (select array_agg(x ->> 'id' order by x ->> 'id') from jsonb_array_elements(sales_leads_list(null, 'ALL', null, 'name', 'asc', 1, 100) -> 'items') x)
                        = (select array_agg(x ->> 'id' order by x ->> 'id') from jsonb_array_elements(sales_oh_leads_list(test.dept('ol-a'), 'ALL', null, null, 'ALL', 'name', 'asc', 1, 100) -> 'items') x)),
  'All Department Leads is exactly what the existing Lead List shows for the open department');
select test.check((select (sales_leads_list() -> 'counts') = (sales_oh_leads_list(test.dept('ol-a'), 'ALL') -> 'counts')), 'and the same counts');
select test.check((select (r ->> 'total')::int = 3 from (select sales_leads_list(null, 'ALL', test.id('ol_tma1')) r) q), 'the existing assigned-member filter still works');
select test.check((select count(*) = 9 from customers c where c.name like 'OL %' and c.department_id = test.dept('ol-a')), 'row security: the Operations Head reads the department''s nine Sales leads (not the Support customer)');
select test.olnohdr();

\echo '   row security (the pipeline page): filtering by owner or department can never widen what is read'
select test.olhdr(test.dept('ol-a'));
select test.check((select count(*) = 3 from customers where owner_id = test.id('ol_tma1') and name like 'OL %'), 'a Team Member''s leads, by owner');
select test.check((select count(*) = 0 from customers where owner_id = test.id('ol_tmap') and name like 'OL %'), 'the Support member''s customer is not readable (Sales side only)');
select test.check((select count(*) = 0 from customers where owner_id in (test.id('ol_tmc'), test.id('ol_tmb')) and name like 'OL %'), 'leads of another department are not readable, whatever owner is asked for');
select test.check((select count(*) = 0 from customers where department_id = test.dept('ol-c') and name like 'OL %'), 'nor by department');
select test.olnohdr();

\echo '   nobody else can use the Operations Head filter to see more'
select test.login('ol_ohs1');
select test.check((select jsonb_array_length(sales_oh_lead_filter_options() -> 'departments') = 1 and (sales_oh_lead_filter_options() -> 'departments' -> 0 ->> 'slug') = 'ol-c'), 'another Operations Head is offered only their own department');
select test.check((select (r ->> 'total')::int = 1 from (select sales_oh_leads_list(test.dept('ol-c'), 'ALL') r) q), 'and only its leads');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'ALL')$$, 'the first department is refused to them', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1'))$$, 'and so is its people', 'FORBIDDEN');
select test.login('ol_ohsup');
select test.must_fail($$select sales_oh_lead_filter_options()$$, 'a Support Operations Head is refused the options', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'ALL')$$, 'and the list', 'FORBIDDEN');
select test.login('ol_dha');
select test.must_fail($$select sales_oh_lead_filter_options()$$, 'a Sales Department Head is refused the options', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'ALL')$$, 'and the list', 'FORBIDDEN');
select test.login('ol_tla');
select test.must_fail($$select sales_oh_lead_filter_options()$$, 'a Team Lead is refused the options', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'TEAM_MEMBER', test.id('ol_tma1'))$$, 'and the list', 'FORBIDDEN');
select test.login('ol_tma1');
select test.must_fail($$select sales_oh_lead_filter_options()$$, 'a Team Member is refused the options', 'FORBIDDEN');
select test.must_fail($$select sales_oh_leads_list(test.dept('ol-a'), 'MINE')$$, 'and the list', 'FORBIDDEN');
select test.login('sa');
select test.must_fail($$select sales_oh_lead_filter_options()$$, 'the Super Admin has no Operations Head filter either', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail($$select sales_oh_leads_list(null, 'ALL')$$, 'another department''s Team Member is refused', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail($$select sales_oh_leads_list(null, 'ALL')$$, 'another department''s Department Head is refused', 'FORBIDDEN');
reset role;
\echo '   filtering changed nothing: no lead created, moved, re-owned or logged'
select test.check((select count(*) = 0 from ol_snap s join customers c on c.id = s.id
                    where c.owner_id is distinct from s.owner_id or c.department_id is distinct from s.department_id or c.team_id is distinct from s.team_id
                       or c.lifecycle_stage is distinct from s.lifecycle_stage or c.updated_at is distinct from s.updated_at), 'owner, department, team, stage and update time of every lead are as before');
select test.check((select c = (select count(*) from customers) and a = (select count(*) from customer_activities) and l = (select count(*) from audit_logs) from ol_snap_counts),
  'no customer, activity or audit row was added');
select test.check((select count(*) = 14 from customers where name like 'OL %'), 'and no lead was duplicated');

-- an Operations Head who is suspended loses the filter at once
update profiles set status = 'SUSPENDED' where id = test.id('ol_ohs1');
set role authenticated;
select test.login('ol_ohs1');
select test.must_fail($$select sales_oh_lead_filter_options()$$, 'a suspended Operations Head is refused', 'FORBIDDEN');
-- the private helpers cannot be called by a signed-in user
select test.must_fail($$select * from private.oh_sales_people(test.dept('ol-a'))$$, 'the people helper is not callable by a signed-in user', 'permission denied');
select test.must_fail($$select * from private.oh_sales_departments()$$, 'nor the departments helper', 'permission denied');
reset role;

-- clean up
delete from customer_activities where customer_id in (select id from customers where name like 'OL %');
delete from customers where name like 'OL %';
delete from crm_leads where id like 'ol-inb-%';
delete from approval_requests where subject_user_id in (select id from profiles where email like 'ol.%@example.com');
delete from auth.users where email like 'ol.%@example.com';
delete from test.users where name like 'ol\_%';
delete from teams where department_id in (select id from departments where slug like 'ol-%');
delete from departments where slug like 'ol-%';
drop table ol_snap;
drop table ol_snap_counts;
\echo '=== OPERATIONS HEAD LEAD FILTER TESTS PASSED ==='
