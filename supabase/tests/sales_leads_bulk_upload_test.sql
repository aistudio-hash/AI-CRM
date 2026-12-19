-- =============================================================================
-- Sales leads bulk upload from a Google Sheet through the Sales Automation API (migration 20270527000100).
-- Synthetic departments only:
--   slb-a: Sales team "Sales One" (tl1 Team Lead; m1, m2 members), a Support team (sup); Sales Department Head dha; Sales CEO ceo
--   slb-b: Sales team (mb); Department Head dhb (the same CEO covers both)
--   slb-c: Sales team (mc); Department Head dhc (a department no integration covers)
--   slb-n: Sales team (mn) and NO Sales Department Head
-- Integration A: slb-a + slb-b, lead upload ON.  Integration R: slb-a only, lead upload OFF (read-only, as every key was before).  Integration N: slb-n, upload ON.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 137. Sales leads bulk upload (Google Sheets): capability, scope, acting head, duplicates, idempotent retry, history'
reset role;
\i supabase/migrations/20270527000100_sales_leads_bulk_upload.sql
\i supabase/migrations/20270527000100_sales_leads_bulk_upload.sql

delete from sales_automation_integrations;
delete from lead_upload_batches where department_id in (select id from departments where slug like 'slb-%') or department_id is null;
delete from customers where department_id in (select id from departments where slug like 'slb-%');
delete from department_access where profile_id in (select id from profiles where email like 'slb.%@example.com');
delete from department_function_owner where department_id in (select id from departments where slug like 'slb-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'slb-%');
delete from operations_head_departments where department_id in (select id from departments where slug like 'slb-%');
delete from auth.users where email like 'slb.%@example.com';
delete from test.users where name like 'slb\_%';
delete from teams where department_id in (select id from departments where slug like 'slb-%');
delete from departments where slug like 'slb-%';
insert into departments (slug, name) values ('slb-a', 'SLB Alpha'), ('slb-b', 'SLB Beta'), ('slb-c', 'SLB Gamma'), ('slb-n', 'SLB NoHead');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('slb-a', 'Sales One', 'SALES'), ('slb-a', 'Support', 'SUPPORT'), ('slb-b', 'Sales', 'SALES'), ('slb-c', 'Sales', 'SALES'), ('slb-n', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.slbman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'slb.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SLB ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division, 'provisioned_operations_head', case when p_ops then true end))) $$;
create or replace function test.slbhash(p_key text) returns text language sql immutable as $$ select encode(sha256(convert_to(p_key, 'UTF8')), 'hex') $$;
-- the call the server makes: rows are sent as the API builds them
create or replace function test.slb_bulk(p_key text, p_batch text, p_rows jsonb, p_dry boolean default false) returns jsonb language sql as $$
  select public.sales_automation_leads_bulk(test.slbhash(p_key), p_batch, 'Test sheet', p_rows, p_dry, '{"request_id":"t"}') $$;
create or replace function test.slb_status(p_res jsonb, p_row int) returns text language sql as $$
  select x ->> 'status' from jsonb_array_elements(p_res -> 'results') x where (x ->> 'row')::int = p_row $$;
create or replace function test.slb_msg(p_res jsonb, p_row int) returns text language sql as $$
  select x ->> 'message' from jsonb_array_elements(p_res -> 'results') x where (x ->> 'row')::int = p_row $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.slbman('slb_dha', 'DEPARTMENT_HEAD', 'slb-a', null, 'SALES');
select test.service(); select test.slbman('slb_dhb', 'DEPARTMENT_HEAD', 'slb-b', null, 'SALES');
select test.service(); select test.slbman('slb_dhc', 'DEPARTMENT_HEAD', 'slb-c', null, 'SALES');
select test.service(); select test.slbman('slb_ceo', 'DEPARTMENT_HEAD', 'slb-a', null, 'SALES', true);
select test.service(); select test.slbman('slb_tl1', 'TEAM_HEAD', 'slb-a', 'Sales One');
select test.service(); select test.slbman('slb_m1', 'TEAM_MEMBER', 'slb-a', 'Sales One');
select test.service(); select test.slbman('slb_m2', 'TEAM_MEMBER', 'slb-a', 'Sales One');
select test.service(); select test.slbman('slb_mb', 'TEAM_MEMBER', 'slb-b', 'Sales');
select test.service(); select test.slbman('slb_mc', 'TEAM_MEMBER', 'slb-c', 'Sales');
select test.service(); select test.slbman('slb_mn', 'TEAM_MEMBER', 'slb-n', 'Sales');
select test.service(); select test.slbman('slb_sup', 'TEAM_MEMBER', 'slb-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);
set role authenticated;
select test.login('sa');
select operations_head_scope_apply(test.id('slb_ceo'), 'SALES', jsonb_build_array(
  jsonb_build_object('departmentId', test.dept('slb-a'), 'primary', true), jsonb_build_object('departmentId', test.dept('slb-b'), 'primary', true)));
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(private.transfer_head_for(test.dept('slb-a'), 'SALES') = test.id('slb_dha') and private.transfer_head_for(test.dept('slb-n'), 'SALES') is null,
  'fixture: slb-a has its head, slb-n has none');

create temp table si (k text primary key, v uuid);
grant all on si to authenticated, service_role;
set role authenticated;
select test.login('sa');
insert into si select 'A', (sales_automation_integration_create('SLB A', test.slbhash('slb-key-aaaaaaaa'), 'aaaa', array[test.dept('slb-a'), test.dept('slb-b')]) ->> 'id')::uuid;
insert into si select 'R', (sales_automation_integration_create('SLB R', test.slbhash('slb-key-rrrrrrrr'), 'rrrr', array[test.dept('slb-a')]) ->> 'id')::uuid;
insert into si select 'N', (sales_automation_integration_create('SLB N', test.slbhash('slb-key-nnnnnnnn'), 'nnnn', array[test.dept('slb-n')]) ->> 'id')::uuid;
reset role;

\echo '   1. the capability: off by default, switched on only by the Managing Director, audited'
select test.check((select count(*) = 0 from sales_automation_integrations where name like 'SLB %' and allow_lead_upload), 'a new key cannot upload');
set role service_role;
select test.service();
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-0001', '[{"row":2,"name":"X","company":"Y","phone":"9000000101"}]')$$, 'a key with upload OFF is refused', 'may not upload');
reset role;
set role authenticated;
select test.login('slb_dha');
select test.must_fail(format($$select sales_automation_integration_set_lead_upload('%s', true)$$, (select v from si where k = 'A')), 'a Department Head cannot switch it on', 'Managing Director');
select test.login('sa');
select test.must_fail(format($$select sales_automation_integration_set_lead_upload('%s', null)$$, (select v from si where k = 'A')), 'a null value is refused', 'true or false');
select test.must_fail($$select sales_automation_integration_set_lead_upload(gen_random_uuid(), true)$$, 'an unknown integration', 'not found');
select test.check((sales_automation_integration_set_lead_upload((select v from si where k = 'A'), true) ->> 'allow_lead_upload')::boolean, 'the Managing Director switches it on for A');
select sales_automation_integration_set_lead_upload((select v from si where k = 'N'), true);
reset role;
select test.check((select count(*) = 1 from sales_automation_audit where integration_id = (select v from si where k = 'A') and action = 'LEAD_UPLOAD_ENABLED'), 'switching it on is in the audit');
set role authenticated;
select test.must_fail(format($$select public.sales_automation_leads_bulk('%s', 'batch-0001', 'f', '[]', false, '{}')$$, test.slbhash('slb-key-aaaaaaaa')), 'a signed-in person cannot call the bulk function', 'permission denied');
reset role;
set role anon;
select test.must_fail(format($$select public.sales_automation_leads_bulk('%s', 'batch-0001', 'f', '[]', false, '{}')$$, test.slbhash('slb-key-aaaaaaaa')), 'signed out: refused', 'permission denied');
reset role;

\echo '   2. request checks'
set role service_role;
select test.service();
select test.must_fail($$select test.slb_bulk('slb-key-wrong-000', 'batch-0001', '[{"row":2}]')$$, 'a wrong key', 'UNAUTHENTICATED');
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'bad id!', '[{"row":2}]')$$, 'a batch_id with odd characters', 'batch_id');
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'short', '[{"row":2}]')$$, 'a batch_id that is too short', 'batch_id');
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-0002', '[]')$$, 'no rows', '1 and 500');
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-0002', '{"a":1}')$$, 'rows that are not a list', '1 and 500');
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-0002', '[{"row":2},{"row":2}]')$$, 'the same row number twice', 'own row number');
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-0002', '[{"name":"x"}]')$$, 'a row without its number', 'own row number');
select test.must_fail(format($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-0002', (select jsonb_agg(jsonb_build_object('row', i)) from generate_series(1, 501) i))$$), '501 rows', '1 and 500');
reset role;
select test.check((select count(*) = 0 from lead_upload_batches where integration_id is not null), 'no request check left an import behind');

\echo '   3. the preview (dry run) saves nothing and tells each row what would happen'
create temp table slr (k text primary key, v jsonb);
grant all on slr to authenticated, service_role;
insert into customers (owner_id, name, company, email, phone, lead_source, lifecycle_stage, lead_status)
  values (test.id('slb_m1'), 'Existing Lead', 'Existing Co', 'existing@example.com', '9000000201', 'Website', 'LEAD', 'NEW');
set role service_role;
select test.service();
insert into slr select 'dry', test.slb_bulk('slb-key-aaaaaaaa', 'batch-dry-01', $j$[
  {"row":2,"name":"Dry One","company":"Dry Co","phone":"+91 90000 00301","email":"dry1@example.com","assignee":"slb.m1@example.com","department":"slb-a"},
  {"row":3,"name":"Dry Dup","company":"Dry Co","phone":"9000000201","department":"SLB Alpha"},
  {"row":4,"name":"","company":"Dry Co","phone":"9000000302","department":"slb-a"},
  {"row":5,"name":"Dry Bad Phone","company":"Dry Co","phone":"12345","department":"slb-a"},
  {"row":6,"name":"Dry Other Dept","company":"Dry Co","phone":"9000000303","department":"slb-c"},
  {"row":7,"name":"Dry No Dept","company":"Dry Co","phone":"9000000304"}
]$j$::jsonb, true);
reset role;
select test.check((select v ->> 'dry_run' = 'true' from slr where k = 'dry'), 'the preview says it is a dry run');
select test.check(test.slb_status((select v from slr where k = 'dry'), 2) = 'READY', 'a good row is READY');
select test.check(test.slb_status((select v from slr where k = 'dry'), 3) = 'DUPLICATE' and test.slb_msg((select v from slr where k = 'dry'), 3) like 'Already in the CRM%', 'a phone already in the CRM is a DUPLICATE and says so');
select test.check(test.slb_status((select v from slr where k = 'dry'), 4) = 'INVALID' and test.slb_msg((select v from slr where k = 'dry'), 4) like '%name is required%', 'a row without a name is INVALID');
select test.check(test.slb_status((select v from slr where k = 'dry'), 5) = 'INVALID' and test.slb_msg((select v from slr where k = 'dry'), 5) like '%10-digit%', 'a bad mobile is INVALID');
select test.check(test.slb_status((select v from slr where k = 'dry'), 6) = 'INVALID' and test.slb_msg((select v from slr where k = 'dry'), 6) like 'Department%may not upload%', 'a department outside the key (cross-department) is INVALID');
select test.check(test.slb_status((select v from slr where k = 'dry'), 7) = 'INVALID' and test.slb_msg((select v from slr where k = 'dry'), 7) like 'Department is required%', 'two departments in the key and none in the row: INVALID');
select test.check((select count(*) = 0 from customers where name like 'Dry %') and (select count(*) = 0 from lead_upload_batches where integration_id is not null), 'the preview saved no lead and no import');
select test.check((select (v -> 'summary' ->> 'ready')::int = 1 and (v -> 'summary' ->> 'duplicates')::int = 1 and (v -> 'summary' ->> 'invalid')::int = 4 from slr where k = 'dry'), 'the preview summary');

\echo '   4. the upload: owner, department, hierarchy, history, services optional'
set role service_role;
select test.service();
insert into slr select 'up', test.slb_bulk('slb-key-aaaaaaaa', 'batch-up-001', $j$[
  {"row":2,"name":"Up One","company":"Up Co One","phone":"+919000000401","whatsapp":"9000000411","email":"UP1@example.com","city":"Pune","address":"1 Main Road","businessCategory":"Retail","leadSource":"Google Sheet","assignee":"slb.m1@example.com","department":"slb-a","website":"https://up1.example.com","notes":"Wants a demo"},
  {"row":3,"name":"Up Two","company":"Up Co Two","phone":"9000000402","department":"slb-a"},
  {"row":4,"name":"Up Three","company":"Up Co Three","phone":"9000000403","assignee":"SLB tl1","department":"slb-a","services":["Starter Package","AI_CRM"]},
  {"row":5,"name":"Up Beta","company":"Up Co Beta","phone":"9000000404","assignee":"slb.mb@example.com","department":"slb-b"},
  {"row":6,"name":"Up Dup File","company":"Up Co","phone":"9000000401","department":"slb-a"},
  {"row":7,"name":"Up Dup CRM","company":"Up Co","phone":"9000000201","department":"slb-a"},
  {"row":8,"name":"Up Bad Mail","company":"Up Co","phone":"9000000405","email":"nope","department":"slb-a","problem":"Enter a valid e-mail address."},
  {"row":9,"name":"Up Other Dept Owner","company":"Up Co","phone":"9000000406","assignee":"slb.mb@example.com","department":"slb-a"},
  {"row":10,"name":"Up Support Owner","company":"Up Co","phone":"9000000407","assignee":"slb.sup@example.com","department":"slb-a"},
  {"row":11,"name":"Up Unknown Owner","company":"Up Co","phone":"9000000408","assignee":"nobody@example.com","department":"slb-a"},
  {"row":12,"name":"Up Not Mine","company":"Up Co","phone":"9000000409","department":"slb-c"},
  {"row":13,"name":"Up Unknown Service","company":"Up Co","phone":"9000000410","department":"slb-a","services":["Nope Service"]}
]$j$::jsonb);
reset role;
select test.check((select (v -> 'summary' ->> 'created')::int = 4 from slr where k = 'up'), 'four rows created: ' || (select v -> 'summary' from slr where k = 'up')::text);
select test.check(test.slb_status((select v from slr where k = 'up'), 6) = 'DUPLICATE' and test.slb_msg((select v from slr where k = 'up'), 6) like '%earlier in this file%', 'the same mobile twice in the file: the second is a DUPLICATE');
select test.check(test.slb_status((select v from slr where k = 'up'), 7) = 'DUPLICATE', 'a mobile already in the CRM is a DUPLICATE and the existing lead is unchanged');
select test.check((select name = 'Existing Lead' and company = 'Existing Co' from customers where phone = '9000000201'), 'the existing lead was not overwritten');
select test.check(test.slb_status((select v from slr where k = 'up'), 8) = 'INVALID' and test.slb_msg((select v from slr where k = 'up'), 8) like '%e-mail%', 'a problem found by the API is kept as INVALID');
select test.check(test.slb_status((select v from slr where k = 'up'), 9) = 'INVALID' and test.slb_msg((select v from slr where k = 'up'), 9) like 'Assigned Employee%', 'an employee of another department cannot be assigned');
select test.check(test.slb_status((select v from slr where k = 'up'), 10) = 'INVALID' and test.slb_msg((select v from slr where k = 'up'), 10) like 'Assigned Employee%', 'a Support employee cannot be assigned a lead');
select test.check(test.slb_status((select v from slr where k = 'up'), 11) = 'INVALID' and test.slb_msg((select v from slr where k = 'up'), 11) like 'Assigned Employee%', 'an unknown employee is INVALID, never replaced by somebody else');
select test.check(test.slb_status((select v from slr where k = 'up'), 12) = 'INVALID' and test.slb_msg((select v from slr where k = 'up'), 12) like 'Department%', 'a department outside the key is INVALID');
select test.check(test.slb_status((select v from slr where k = 'up'), 13) = 'INVALID' and test.slb_msg((select v from slr where k = 'up'), 13) like 'Unknown service%', 'an unknown service is INVALID');
select test.check((select count(*) = 0 from customers where name in ('Up Dup File', 'Up Dup CRM', 'Up Bad Mail', 'Up Other Dept Owner', 'Up Support Owner', 'Up Unknown Owner', 'Up Not Mine', 'Up Unknown Service')), 'none of the refused rows made a lead');
-- the created leads
select test.check((select owner_id = test.id('slb_m1') and lifecycle_stage = 'LEAD' and lead_status = 'NEW' and department_id = test.dept('slb-a') and team_id = test.team('slb-a', 'Sales One')
                          and phone = '9000000401' and email = 'up1@example.com' and whatsapp = '9000000411' and address = '1 Main Road' and city = 'Pune'
                          and business_category = 'Retail' and lead_source = 'Google Sheet' and notes like '%Wants a demo%' and notes like '%Website: https://up1.example.com%'
                     from customers where name = 'Up One'), 'Up One: owner, department, team, fields, website in the notes');
select test.check((select owner_id = test.id('slb_dha') and department_id = test.dept('slb-a') from customers where name = 'Up Two'), 'no Assigned Employee: the lead stays with the Department Head');
select test.check((select owner_id = test.id('slb_tl1') from customers where name = 'Up Three') and (select count(*) = 2 from customer_services where customer_id = (select id from customers where name = 'Up Three')), 'a Team Lead can be assigned (by name); services given are saved');
select test.check((select count(*) = 0 from customer_services where customer_id = (select id from customers where name = 'Up One')), 'a lead with no service has none (the sheet has no service column)');
select test.check((select owner_id = test.id('slb_mb') and department_id = test.dept('slb-b') from customers where name = 'Up Beta'), 'a row of the second department goes to that department''s employee');
select test.check((select acquisition_department_id = department_id from customers where name = 'Up Beta'), 'revenue attribution is fixed at insert, as for any lead');
select test.check((select count(*) = 1 from customer_activities a join customers c on c.id = a.customer_id where c.name = 'Up One' and a.type = 'LEAD_UPLOADED' and a.note like '%SLB A%'), 'the lead''s history says where it came from');
select test.check((select count(*) = 4 from lead_upload_rows r join lead_upload_batches b on b.id = r.batch_id where b.integration_id = (select v from si where k = 'A') and r.outcome = 'CREATED' and r.customer_id is not null), 'four CREATED rows in the history');
select test.check((select (r.detail -> 'assignment' ->> 'owner_id')::uuid = test.id('slb_m1') and (r.detail -> 'assignment' ->> 'team_lead_id')::uuid = test.id('slb_tl1')
                          and (r.detail -> 'assignment' ->> 'department_head_id')::uuid = test.id('slb_dha') and (r.detail -> 'assignment' ->> 'ceo_id')::uuid = test.id('slb_ceo')
                          and r.detail -> 'assignment' ->> 'integration_name' = 'SLB A' and r.detail -> 'assignment' ->> 'assigned_at' is not null
                     from lead_upload_rows r join customers c on c.id = r.customer_id where c.name = 'Up One'), 'the import records employee, Team Lead, Department Head, CEO, integration and time');
select test.check((select count(*) = 2 from lead_upload_batches where integration_id = (select v from si where k = 'A') and request_key = 'batch-up-001' and department_id is not null and status = 'COMPLETED' and file_type = 'GOOGLE_SHEET')
              and (select count(*) = 1 from lead_upload_batches where integration_id = (select v from si where k = 'A') and request_key = 'batch-up-001' and department_id is null and invalid_count = 1),
  'one import per department (+ one for rows with no usable department), all completed');
select test.check((select b.uploaded_by = test.id('slb_dha') from lead_upload_batches b where b.integration_id = (select v from si where k = 'A') and b.department_id = test.dept('slb-a') and b.request_key = 'batch-up-001'), 'the import is attributed to the department''s Sales Department Head');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('slb_m1') and type = 'LEADS_UPLOADED'), 'the employee who was given leads is notified (the existing summary notification)');
select test.check((select count(*) = 1 from sales_automation_audit where integration_id = (select v from si where k = 'A') and action = 'LEADS_UPLOADED'), 'the upload is in the integration audit');

\echo '   5. a retry of the same batch creates nothing; a changed batch under the same id is refused'
select count(*) as before_retry from customers where department_id in (select id from departments where slug like 'slb-%') \gset
set role service_role;
select test.service();
insert into slr select 'retry', test.slb_bulk('slb-key-aaaaaaaa', 'batch-up-001', (select jsonb_agg(x) from (select jsonb_array_elements($j$[
  {"row":2,"name":"Up One","company":"Up Co One","phone":"+919000000401","whatsapp":"9000000411","email":"UP1@example.com","city":"Pune","address":"1 Main Road","businessCategory":"Retail","leadSource":"Google Sheet","assignee":"slb.m1@example.com","department":"slb-a","website":"https://up1.example.com","notes":"Wants a demo"},
  {"row":3,"name":"Up Two","company":"Up Co Two","phone":"9000000402","department":"slb-a"},
  {"row":4,"name":"Up Three","company":"Up Co Three","phone":"9000000403","assignee":"SLB tl1","department":"slb-a","services":["Starter Package","AI_CRM"]},
  {"row":5,"name":"Up Beta","company":"Up Co Beta","phone":"9000000404","assignee":"slb.mb@example.com","department":"slb-b"},
  {"row":6,"name":"Up Dup File","company":"Up Co","phone":"9000000401","department":"slb-a"},
  {"row":7,"name":"Up Dup CRM","company":"Up Co","phone":"9000000201","department":"slb-a"},
  {"row":8,"name":"Up Bad Mail","company":"Up Co","phone":"9000000405","email":"nope","department":"slb-a","problem":"Enter a valid e-mail address."},
  {"row":9,"name":"Up Other Dept Owner","company":"Up Co","phone":"9000000406","assignee":"slb.mb@example.com","department":"slb-a"},
  {"row":10,"name":"Up Support Owner","company":"Up Co","phone":"9000000407","assignee":"slb.sup@example.com","department":"slb-a"},
  {"row":11,"name":"Up Unknown Owner","company":"Up Co","phone":"9000000408","assignee":"nobody@example.com","department":"slb-a"},
  {"row":12,"name":"Up Not Mine","company":"Up Co","phone":"9000000409","department":"slb-c"},
  {"row":13,"name":"Up Unknown Service","company":"Up Co","phone":"9000000410","department":"slb-a","services":["Nope Service"]}
]$j$::jsonb) x) y));
reset role;
select test.check((select (v ->> 'replayed')::boolean and (v -> 'summary' ->> 'created')::int = 4 from slr where k = 'retry'), 'the retry says it is a replay and returns the same four created rows');
select test.check((select count(*) = :before_retry from customers where department_id in (select id from departments where slug like 'slb-%')), 'the retry created no lead');
select test.check((select jsonb_path_query_array(v -> 'results', '$[*].lead_id') = jsonb_path_query_array((select v from slr where k = 'up') -> 'results', '$[*].lead_id') from slr where k = 'retry'), 'the retry returns the same lead ids');
set role service_role;
select test.service();
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-up-001', '[{"row":2,"name":"Another","company":"Other","phone":"9000000499","department":"slb-a"}]')$$, 'the same batch_id with other rows is refused', 'different rows');
reset role;
select test.check((select count(*) = 0 from customers where name = 'Another'), 'and creates nothing');
-- a second batch with the same people: duplicates, not new leads (the same file sent under a new batch_id)
set role service_role;
select test.service();
insert into slr select 'again', test.slb_bulk('slb-key-aaaaaaaa', 'batch-up-002', '[{"row":2,"name":"Up One","company":"Up Co One","phone":"9000000401","department":"slb-a"}]');
reset role;
select test.check(test.slb_status((select v from slr where k = 'again'), 2) = 'DUPLICATE' and test.slb_msg((select v from slr where k = 'again'), 2) like 'Already in the CRM%', 'the same lead under a new batch_id is a DUPLICATE, never a second lead');
select test.check((select count(*) = 1 from customers where phone = '9000000401' and department_id in (select id from departments where slug like 'slb-%')), 'one lead for that mobile');

\echo '   6. no Department Head: the rows are refused with the reason, nothing is saved'
set role service_role;
select test.service();
insert into slr select 'nohead', test.slb_bulk('slb-key-nnnnnnnn', 'batch-nh-001', '[{"row":2,"name":"No Head","company":"X","phone":"9000000501"}]');
reset role;
select test.check(test.slb_status((select v from slr where k = 'nohead'), 2) = 'INVALID' and test.slb_msg((select v from slr where k = 'nohead'), 2) like '%no active Sales Department Head%', 'a department with no head: refused with the reason');
select test.check((select count(*) = 0 from customers where name = 'No Head'), 'and nothing was saved');

\echo '   7. the history: only the integration''s own, with the rows to fix'
set role service_role;
select test.service();
insert into slr select 'hist', public.sales_automation_lead_imports(test.slbhash('slb-key-aaaaaaaa'), '{}', '{}');
reset role;
select test.check((select (v ->> 'total')::int >= 3 from slr where k = 'hist'), 'the history lists the imports');
select test.check((select count(*) = 0 from slr, jsonb_array_elements(v -> 'items') x where k = 'hist' and x ->> 'department_id' is not null and (x ->> 'department_id')::uuid = test.dept('slb-n')), 'it holds nothing of another integration');
select (x ->> 'import_id')::uuid as imp_a from slr, jsonb_array_elements(v -> 'items') x where k = 'hist' and (x ->> 'department_id')::uuid = test.dept('slb-a') and x ->> 'batch_id' = 'batch-up-001' \gset
set role service_role;
select test.service();
insert into slr select 'one', public.sales_automation_lead_import(test.slbhash('slb-key-aaaaaaaa'), :'imp_a', '{}');
reset role;
select test.check((select (v ->> 'created')::int = 3 and (v ->> 'duplicates')::int = 2 and (v ->> 'invalid')::int = 5 and jsonb_array_length(v -> 'rows') = 10 from slr where k = 'one'), 'one import: counts and every row');
select test.check((select count(*) = 7 from slr, jsonb_array_elements(v -> 'rows') x where k = 'one' and x ->> 'status' <> 'CREATED' and x -> 'data' ->> 'name' is not null), 'the rows that were not created keep their values, to fix and send again');
select test.check((select count(*) = 3 from slr, jsonb_array_elements(v -> 'rows') x where k = 'one' and x ->> 'status' = 'CREATED' and x ->> 'lead_code' like 'CUS-%'), 'created rows carry the lead id and code');
set role service_role;
select test.service();
select test.must_fail(format($$select public.sales_automation_lead_import(test.slbhash('slb-key-nnnnnnnn'), '%s', '{}')$$, :'imp_a'), 'another integration cannot open this import', 'not found');
select test.must_fail(format($$select public.sales_automation_lead_import(test.slbhash('slb-key-rrrrrrrr'), '%s', '{}')$$, :'imp_a'), 'a key with upload off cannot open it', 'may not upload');
select test.must_fail($$select public.sales_automation_lead_imports(test.slbhash('slb-key-rrrrrrrr'), '{}', '{}')$$, 'nor list imports', 'may not upload');
reset role;

\echo '   8. the existing readers and Upload Leads are unchanged'
set role service_role;
select test.service();
select test.check((public.sales_automation_leads(test.slbhash('slb-key-rrrrrrrr'), '{}', '{}') ->> 'total')::int >= 4, 'a read-only key still reads the leads (including the uploaded ones)');
reset role;
select test.check((select (x ->> 'lead_name') is not null from jsonb_array_elements(public.sales_automation_leads(test.slbhash('slb-key-rrrrrrrr'), '{}', '{}') -> 'items') x where x ->> 'lead_name' = 'Up One' limit 1), 'the uploaded lead shows in the read feed');
select test.check((select (x -> 'ownership' ->> 'employee_name') = 'SLB m1' from jsonb_array_elements(public.sales_automation_leads(test.slbhash('slb-key-rrrrrrrr'), '{}', '{}') -> 'items') x where x ->> 'lead_name' = 'Up One' limit 1), 'with its owner');
set role authenticated;
select test.login('slb_m1');
select test.check((select (x ->> 'outcome') = 'NEW' from jsonb_array_elements(public.lead_upload_check('[{"row":2,"name":"Old Path","company":"Old Co","phone":"9000000601","services":["AI_CRM"]}]'::jsonb) -> 'rows') x), 'Upload Leads (a signed-in person) still checks a row with a service');
select test.check((select (x ->> 'outcome') = 'INVALID' and x ->> 'message' like '%Select at least one service%' from jsonb_array_elements(public.lead_upload_check('[{"row":2,"name":"Old Path","company":"Old Co","phone":"9000000601"}]'::jsonb) -> 'rows') x), 'and still requires a service: the optional service is only for the bulk function');
reset role;

\echo '   9. a disabled or switched-off key stops at once'
set role authenticated;
select test.login('sa');
select sales_automation_integration_set_lead_upload((select v from si where k = 'A'), false);
reset role;
set role service_role;
select test.service();
select test.must_fail($$select test.slb_bulk('slb-key-aaaaaaaa', 'batch-off-01', '[{"row":2,"name":"Off","company":"Off","phone":"9000000701","department":"slb-a"}]')$$, 'switched off: refused', 'may not upload');
reset role;
select test.check((select count(*) = 0 from customers where name = 'Off'), 'and nothing is saved');

\echo '--- 137. OK'
