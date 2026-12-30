-- =============================================================================
-- Sales pipeline Phase 4b (migration 20270606000100): the reports. Synthetic departments only:
--   rpt-a: Sales team "Sales One" (tl1 Team Lead; m1, m2 members), a Support team (sup); Department Head dha; the CEO (an Operations Head, home department rpt-c) supervises rpt-a only
--   rpt-b: Sales team (mb); Department Head dhb (no CEO supervises it)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 141. Sales Phase 4b: pipeline reports'
reset role;
\i supabase/migrations/20270604000100_sales_pipeline_board.sql
\i supabase/migrations/20270606000100_sales_pipeline_reports.sql
\i supabase/migrations/20270606000100_sales_pipeline_reports.sql
-- and the version of today (it also reads the follow-ups list and the employees' own Google Sheets): everything below holds for it too
\i supabase/migrations/20270713000100_activity_report_follow_up_reminders.sql

delete from lead_upload_batches where file_name like 'RPT %';
delete from sales_automation_integrations where name like 'RPT %';
delete from customers where department_id in (select id from departments where slug like 'rpt-%') or name like 'RPT %';
delete from operations_head_departments where profile_id in (select id from profiles where email like 'rpt.%@example.com');
delete from department_access where profile_id in (select id from profiles where email like 'rpt.%@example.com');
delete from auth.users where email like 'rpt.%@example.com';
delete from test.users where name like 'rpt\_%';
delete from teams where department_id in (select id from departments where slug like 'rpt-%');
delete from departments where slug like 'rpt-%';
insert into departments (slug, name) values ('rpt-a', 'RPT Alpha'), ('rpt-b', 'RPT Beta'), ('rpt-c', 'RPT Head Office');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('rpt-a', 'Sales One', 'SALES'), ('rpt-a', 'Support', 'SUPPORT'), ('rpt-b', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.rptman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rpt.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'RPT ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.rptman('rpt_dha', 'DEPARTMENT_HEAD', 'rpt-a', null, 'SALES');
select test.service(); select test.rptman('rpt_dhb', 'DEPARTMENT_HEAD', 'rpt-b', null, 'SALES');
select test.service(); select test.rptman('rpt_ceo', 'DEPARTMENT_HEAD', 'rpt-c', null, 'SALES');
select test.service(); select test.rptman('rpt_tl1', 'TEAM_HEAD', 'rpt-a', 'Sales One');
select test.service(); select test.rptman('rpt_m1', 'TEAM_MEMBER', 'rpt-a', 'Sales One');
select test.service(); select test.rptman('rpt_m2', 'TEAM_MEMBER', 'rpt-a', 'Sales One');
select test.service(); select test.rptman('rpt_mb', 'TEAM_MEMBER', 'rpt-b', 'Sales');
select test.service(); select test.rptman('rpt_sup', 'TEAM_MEMBER', 'rpt-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);
-- the CEO: an Operations Head supervising rpt-a
update profiles set status = 'ACTIVE', is_operations_head = true where id = test.id('rpt_ceo');
insert into operations_head_departments (profile_id, department_id) values (test.id('rpt_ceo'), test.dept('rpt-a'));

create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
grant execute on function test.check(boolean, text, anyelement) to authenticated, anon, service_role;
create temp table rp (k text primary key, v uuid);
grant all on rp to authenticated, service_role;
-- a report of the signed-in person, narrowed to one fixture department (a = rpt-a, b = rpt-b)
create or replace function test.rp(p_report text, p_extra text default '{}', p_dept text default 'rpt-a') returns jsonb language sql as $$
  select public.sales_pipeline_report(p_report, jsonb_build_object('departmentId', test.dept(p_dept)) || p_extra::jsonb) $$;
-- one row of a report by its key (or by a field)
create or replace function test.row(p_rep jsonb, p_field text, p_value text) returns jsonb language sql as $$
  select r from jsonb_array_elements(p_rep -> 'rows') r where r ->> p_field = p_value limit 1 $$;

\echo '   1. fixtures: seven leads in rpt-a at different stages, one lead in rpt-b'
set role authenticated;
select test.login('rpt_m1');
insert into rp select 'A1', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m1'), 'name', 'RPT A1', 'company', 'RPT Co A1', 'phone', '9876550101', 'leadSource', 'Instagram'), array['AI_CRM']);
insert into rp select 'A2', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m1'), 'name', 'RPT A2', 'company', 'RPT Co A2', 'phone', '9876550102', 'leadSource', 'Referral'), array['AI_CRM', 'STARTER_PACKAGE']);
insert into rp select 'A3', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m1'), 'name', 'RPT A3', 'company', 'RPT Co A3', 'phone', '9876550103', 'leadSource', 'Instagram'), array['STARTER_PACKAGE']);
insert into rp select 'A4', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m1'), 'name', 'RPT A4', 'company', 'RPT Co A4', 'phone', '9876550104', 'leadSource', 'Instagram'), array['AI_CRM']);
select test.login('rpt_m2');
insert into rp select 'B1', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m2'), 'name', 'RPT B1', 'company', 'RPT Co B1', 'phone', '9876550105', 'leadSource', 'Instagram'), array['AI_CRM']);
insert into rp select 'B2', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m2'), 'name', 'RPT B2', 'company', 'RPT Co B2', 'phone', '9876550106', 'leadSource', 'Referral'), array['AI_CRM']);
insert into rp select 'B3', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_m2'), 'name', 'RPT B3', 'company', 'RPT Co B3', 'phone', '9876550107', 'leadSource', 'Referral'), array['STARTER_PACKAGE']);
select test.login('rpt_mb');
insert into rp select 'X1', public.create_lead(jsonb_build_object('ownerId', test.id('rpt_mb'), 'name', 'RPT X1', 'company', 'RPT Co X1', 'phone', '9876550108', 'leadSource', 'Instagram'), array['AI_CRM']);
reset role;
select set_config('request.jwt.claims', '', false);
insert into service_packages (service_code, name) values ('AI_CRM', 'RPT Plan') on conflict do nothing;
insert into rp select 'PK', id from service_packages where name = 'RPT Plan';

-- interests (before any conversion): quoted AI CRM for A2, B1, B2; B1 and B2 on the package
set role authenticated;
select test.login('rpt_m1');
select public.lead_interest_save((select v from rp where k = 'A2'), 'AI_CRM', '{"status":"QUOTED","price":1000}');
select test.login('rpt_m2');
select public.lead_interest_save((select v from rp where k = 'B1'), 'AI_CRM', jsonb_build_object('status', 'QUOTED', 'packageId', (select v from rp where k = 'PK'), 'price', 5000, 'quantity', 2));
select public.lead_interest_save((select v from rp where k = 'B2'), 'AI_CRM', jsonb_build_object('status', 'QUOTED', 'packageId', (select v from rp where k = 'PK'), 'price', 3000));

-- stages: A2 contacted, A3 and A4 lost with a reason, B3 quotation sent
select test.login('rpt_m1');
select public.lead_stage_set((select v from rp where k = 'A2'), 'CONTACTED');
select public.lead_stage_set((select v from rp where k = 'A3'), 'LOST', 'PRICE_TOO_HIGH', 'too dear');
select public.lead_stage_set((select v from rp where k = 'A4'), 'LOST', 'NOT_NOW', 'later');
select test.login('rpt_m2');
select public.lead_stage_set((select v from rp where k = 'B3'), 'QUOTATION_SENT');
reset role;
select set_config('request.jwt.claims', '', false);
-- follow-ups (pitch history), written directly: the screen refuses a follow-up date in the past, and the report must count the ones that were missed.
-- A1 missed, A2 completed (a later entry exists), A3 closed (the lead was lost afterwards), B3 upcoming
insert into lead_pitch_history (customer_id, pitched_at, next_action, follow_up_at, created_by, created_at) values
  ((select v from rp where k = 'A1'), now() - interval '5 days', 'Call back', now() - interval '2 days', test.id('rpt_m1'), now() - interval '5 days'),
  ((select v from rp where k = 'A2'), now() - interval '5 days', 'Send the quote', now() - interval '3 days', test.id('rpt_m1'), now() - interval '5 days'),
  ((select v from rp where k = 'A3'), now() - interval '4 days', 'Ask again', now() - interval '1 day', test.id('rpt_m1'), now() - interval '4 days'),
  ((select v from rp where k = 'B3'), now(), 'Show the demo', now() + interval '4 days', test.id('rpt_m2'), now());
insert into lead_pitch_history (customer_id, pitched_at, customer_response, created_by, created_at)
  values ((select v from rp where k = 'A2'), now() - interval '2 days', 'Got the quote', test.id('rpt_m1'), now() - interval '2 days');

-- B1 and B2 are won (converted by the existing process); X1 is lost with no recorded reason
update customers set lifecycle_stage = 'ONBOARDING', deal_amount = 10000 where id = (select v from rp where k = 'B1');
update customers set lifecycle_stage = 'ONBOARDING', deal_amount = 5000 where id = (select v from rp where k = 'B2');
update customers set lifecycle_stage = 'LOST' where id = (select v from rp where k = 'X1');

\echo '   2. conversion per employee, per department, per CEO (the Department Head)'
set role authenticated;
select test.login('rpt_dha');
select test.check(test.rp('CONVERSION_EMPLOYEE') -> 'totals' @> '{"total":7,"open":3,"won":2,"lost":2}'
  and (test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'conversionPct')::numeric = 28.6 and (test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'winRatePct')::numeric = 50.0
  and (test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'wonAmount')::numeric = 15000, 'totals: 7 leads, 3 open, 2 won, 2 lost; 28.6 % of the leads and 50 % of the decided ones are won; 15,000 won', test.rp('CONVERSION_EMPLOYEE') -> 'totals');
select test.check(jsonb_array_length(test.rp('CONVERSION_EMPLOYEE') -> 'rows') = 2, 'employee-wise: m1 and m2', test.rp('CONVERSION_EMPLOYEE') -> 'rows');
select test.check(test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m1')::text) @> '{"total":4,"won":0,"lost":2,"open":2,"name":"RPT m1"}'
  and (test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m1')::text) ->> 'conversionPct')::numeric = 0.0, 'employee-wise: m1 has 4 leads, 2 lost, none won', test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m1')::text));
select test.check(test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m2')::text) @> '{"total":3,"won":2,"lost":0}'
  and (test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m2')::text) ->> 'conversionPct')::numeric = 66.7
  and (test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m2')::text) ->> 'winRatePct')::numeric = 100.0
  and (test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m2')::text) ->> 'wonAmount')::numeric = 15000, 'employee-wise: m2 won 2 of 3 (66.7 %), all decided ones, 15,000', test.row(test.rp('CONVERSION_EMPLOYEE'), 'key', test.id('rpt_m2')::text));
select test.check(jsonb_array_length(test.rp('CONVERSION_DEPARTMENT') -> 'rows') = 1 and test.rp('CONVERSION_DEPARTMENT') -> 'rows' -> 0 @> '{"name":"RPT Alpha","total":7,"won":2,"lost":2}', 'department-wise: one row for the department', test.rp('CONVERSION_DEPARTMENT') -> 'rows');
select test.check((test.rp('CONVERSION_CEO') ->> 'restricted')::boolean and test.rp('CONVERSION_CEO') -> 'rows' = '[]'::jsonb, 'the CEO view is for the Managing Director: a Department Head gets nothing', test.rp('CONVERSION_CEO'));
select test.check((select count(*) = 0 from jsonb_array_elements(test.rp('CONVERSION_EMPLOYEE', '{"saleStatus":"WON"}') -> 'rows') r where (r ->> 'lost')::int > 0)
  and (test.rp('CONVERSION_EMPLOYEE', '{"saleStatus":"WON"}') -> 'totals' ->> 'total')::int = 2, 'the same filters as the board apply (won leads only)', test.rp('CONVERSION_EMPLOYEE', '{"saleStatus":"WON"}') -> 'totals');
select test.check((test.rp('CONVERSION_EMPLOYEE', '{"ownerId":"' || test.id('rpt_m1') || '"}') -> 'totals' ->> 'total')::int = 4, 'filter: one employee');
select test.check((test.rp('CONVERSION_EMPLOYEE', '{"createdTo":"2000-01-01"}') -> 'totals' ->> 'total')::int = 0 and test.rp('CONVERSION_EMPLOYEE', '{"createdTo":"2000-01-01"}') -> 'rows' = '[]'::jsonb
  and test.rp('CONVERSION_EMPLOYEE', '{"createdTo":"2000-01-01"}') -> 'totals' -> 'conversionPct' = 'null'::jsonb, 'an empty period: no rows and no rate (never a division by zero)');

\echo '   3. the Managing Director: per CEO, and every department'
select test.login('sa');
select test.check(jsonb_array_length(test.rp('CONVERSION_CEO') -> 'rows') = 1 and test.rp('CONVERSION_CEO') -> 'rows' -> 0 @> '{"name":"RPT ceo","total":7,"won":2,"lost":2,"departments":["RPT Alpha"]}'
  and (test.rp('CONVERSION_CEO') ->> 'restricted')::boolean = false, 'CEO-wise: the Operations Head over rpt-a has its 7 leads and its department', test.rp('CONVERSION_CEO'));
select test.check(test.rp('CONVERSION_CEO', '{}', 'rpt-b') -> 'rows' -> 0 @> '{"name":"No CEO assigned","total":1,"lost":1}' and test.rp('CONVERSION_CEO', '{}', 'rpt-b') -> 'rows' -> 0 -> 'key' = 'null'::jsonb,
  'CEO-wise: a department no CEO supervises is listed as "No CEO assigned"', test.rp('CONVERSION_CEO', '{}', 'rpt-b'));
select test.check(public.sales_pipeline_report('CONVERSION_DEPARTMENT', '{}') ->> 'restricted' = 'false'
  and (select count(*) >= 2 from jsonb_array_elements(public.sales_pipeline_report('CONVERSION_DEPARTMENT', '{}') -> 'rows') r where r ->> 'name' in ('RPT Alpha', 'RPT Beta')), 'department-wise for the Managing Director lists every department');

\echo '   4. service-wise interest and package-wise sales'
select test.login('rpt_dha');
select test.check((test.rp('SERVICES') ->> 'leadsWithInterest')::int = 7, 'services: 7 leads have an interest', test.rp('SERVICES') ->> 'leadsWithInterest');
select test.check(test.row(test.rp('SERVICES'), 'serviceCode', 'AI_CRM') @> '{"leads":5,"interested":2,"quoted":3,"won":2,"lost":1}'
  and (test.row(test.rp('SERVICES'), 'serviceCode', 'AI_CRM') ->> 'conversionPct')::numeric = 40.0 and test.row(test.rp('SERVICES'), 'serviceCode', 'AI_CRM') ->> 'name' = 'AI CRM', 'AI CRM: 5 leads (2 interested, 3 quoted), 2 won, 1 lost, 40 %', test.row(test.rp('SERVICES'), 'serviceCode', 'AI_CRM'));
select test.check(test.row(test.rp('SERVICES'), 'serviceCode', 'STARTER_PACKAGE') @> '{"leads":3,"won":0,"lost":1}', 'Starter package: 3 leads, none won, 1 lost', test.row(test.rp('SERVICES'), 'serviceCode', 'STARTER_PACKAGE'));
select test.check((select (r ->> 'packageName') = 'RPT Plan' from jsonb_array_elements(test.rp('PACKAGES') -> 'rows') r limit 1), 'packages: the package with the most won value comes first', test.rp('PACKAGES') -> 'rows' -> 0);
select test.check(test.row(test.rp('PACKAGES'), 'packageName', 'RPT Plan') @> '{"serviceCode":"AI_CRM","leads":2,"quoted":2,"wonLeads":2}'
  and (test.row(test.rp('PACKAGES'), 'packageName', 'RPT Plan') ->> 'wonValue')::numeric = 13000 and (test.row(test.rp('PACKAGES'), 'packageName', 'RPT Plan') ->> 'quotedValue')::numeric = 13000,
  'packages: RPT Plan sold to 2 leads for 13,000 (5,000 x 2 and 3,000)', test.row(test.rp('PACKAGES'), 'packageName', 'RPT Plan'));
select test.check((select count(*) = 2 from jsonb_array_elements(test.rp('PACKAGES') -> 'rows') r where r ->> 'packageName' = 'No package chosen')
  and (select (r ->> 'quotedValue')::numeric = 1000 from jsonb_array_elements(test.rp('PACKAGES') -> 'rows') r where r ->> 'serviceCode' = 'AI_CRM' and r ->> 'packageName' = 'No package chosen'),
  'packages: interests without a package are listed per service, with their quoted value (1,000)', test.rp('PACKAGES') -> 'rows');

\echo '   5. follow-up completion'
select test.check(test.rp('FOLLOW_UPS') -> 'totals' @> '{"planned":4,"completed":1,"missed":1,"upcoming":1,"closed":1}' and (test.rp('FOLLOW_UPS') -> 'totals' ->> 'completionPct')::numeric = 50.0,
  'follow-ups: 4 planned; 1 completed (a later entry), 1 missed, 1 upcoming, 1 closed (the lead was lost); 50 % of the due ones done', test.rp('FOLLOW_UPS') -> 'totals');
select test.check(test.row(test.rp('FOLLOW_UPS'), 'key', test.id('rpt_m1')::text) @> '{"planned":3,"completed":1,"missed":1,"closed":1,"upcoming":0}'
  and test.row(test.rp('FOLLOW_UPS'), 'key', test.id('rpt_m2')::text) @> '{"planned":1,"upcoming":1,"missed":0}'
  and test.row(test.rp('FOLLOW_UPS'), 'key', test.id('rpt_m2')::text) -> 'completionPct' = 'null'::jsonb, 'follow-ups per employee (m2 has nothing due yet, so no rate)', test.rp('FOLLOW_UPS') -> 'rows');
select test.check((test.rp('FOLLOW_UPS', '{"followUpFrom":"' || current_date || '"}') -> 'totals' ->> 'planned')::int = 1, 'the follow-up dates narrow the entries (from today: the upcoming one only)', test.rp('FOLLOW_UPS', '{"followUpFrom":"' || current_date || '"}') -> 'totals');

\echo '   6. lost reasons and lead sources'
select test.check((test.rp('LOST') ->> 'total')::int = 2 and (select count(*) = 2 and bool_and((r ->> 'pct')::numeric = 50.0 and (r ->> 'count')::int = 1) from jsonb_array_elements(test.rp('LOST') -> 'rows') r)
  and test.row(test.rp('LOST'), 'code', 'PRICE_TOO_HIGH') ->> 'label' = 'Price is too high' and test.row(test.rp('LOST'), 'code', 'NOT_NOW') is not null, 'lost reasons: price too high and not now, 50 % each', test.rp('LOST'));
select test.check((test.rp('LOST', '{"saleStatus":"WON"}') ->> 'total')::int = 2, 'the report always counts lost leads, whatever sale status is asked', test.rp('LOST', '{"saleStatus":"WON"}') ->> 'total');
select test.login('sa');
select test.check(test.rp('LOST', '{}', 'rpt-b') -> 'rows' -> 0 @> '{"label":"Not recorded","count":1}' and test.rp('LOST', '{}', 'rpt-b') -> 'rows' -> 0 -> 'code' = 'null'::jsonb, 'a lost lead with no recorded reason is "Not recorded"', test.rp('LOST', '{}', 'rpt-b'));
select test.login('rpt_dha');
select test.check(test.row(test.rp('SOURCES'), 'source', 'Instagram') @> '{"total":4,"won":1,"lost":2,"open":1}' and (test.row(test.rp('SOURCES'), 'source', 'Instagram') ->> 'conversionPct')::numeric = 25.0
  and (test.row(test.rp('SOURCES'), 'source', 'Instagram') ->> 'winRatePct')::numeric = 33.3, 'sources: Instagram 4 leads, 1 won (25 %), 2 lost', test.row(test.rp('SOURCES'), 'source', 'Instagram'));
select test.check(test.row(test.rp('SOURCES'), 'source', 'Referral') @> '{"total":3,"won":1,"lost":0,"open":2}' and (test.row(test.rp('SOURCES'), 'source', 'Referral') ->> 'conversionPct')::numeric = 33.3
  and (test.row(test.rp('SOURCES'), 'source', 'Referral') ->> 'wonAmount')::numeric = 5000, 'sources: Referral 3 leads, 1 won (33.3 %), 5,000', test.row(test.rp('SOURCES'), 'source', 'Referral'));

\echo '   7. Google Sheets import history'
reset role;
select set_config('request.jwt.claims', '', false);
insert into sales_automation_integrations (name, key_hash, key_hint) values ('RPT Sheet key', repeat('a', 64), 'abcd');
insert into rp select 'IG', id from sales_automation_integrations where name = 'RPT Sheet key';
insert into lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, status, created_count, duplicate_count, invalid_count, failed_count, completed_at, integration_id, source, request_key)
  select test.id('rpt_dha'), test.dept('rpt-a'), gen_random_uuid(), 'RPT sheet one', 'GOOGLE_SHEET', repeat('b', 32), 10, 'COMPLETED', 7, 2, 1, 0, now(), (select v from rp where k = 'IG'), 'GOOGLE_SHEETS', 'rpt-batch-0001';
insert into lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, status, created_count, duplicate_count, invalid_count, failed_count, completed_at, integration_id, source, request_key)
  select test.id('rpt_dha'), test.dept('rpt-a'), gen_random_uuid(), 'RPT sheet two', 'GOOGLE_SHEET', repeat('c', 32), 5, 'COMPLETED', 5, 0, 0, 0, now(), (select v from rp where k = 'IG'), 'GOOGLE_SHEETS', 'rpt-batch-0002';
insert into lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, status, created_count, duplicate_count, invalid_count, failed_count, completed_at, integration_id, source, request_key)
  select test.id('rpt_dhb'), test.dept('rpt-b'), gen_random_uuid(), 'RPT sheet beta', 'GOOGLE_SHEET', repeat('d', 32), 3, 'COMPLETED', 1, 1, 0, 1, now(), (select v from rp where k = 'IG'), 'GOOGLE_SHEETS', 'rpt-batch-0003';
-- a manual file upload of the department is not a Sheets import
insert into lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, status, created_count, completed_at)
  select test.id('rpt_dha'), test.dept('rpt-a'), gen_random_uuid(), 'RPT manual file', 'CSV', repeat('e', 32), 4, 'COMPLETED', 4, now();
set role authenticated;
select test.login('rpt_dha');
select test.check(public.sales_pipeline_report('IMPORTS', '{}') -> 'totals' @> '{"imports":2,"rows":15,"created":12,"duplicates":2,"invalid":1,"failed":0}'
  and jsonb_array_length(public.sales_pipeline_report('IMPORTS', '{}') -> 'rows') = 2, 'imports: the Department Head sees the two Sheets imports of the department, with their totals (the manual file and the other department''s are not there)', public.sales_pipeline_report('IMPORTS', '{}') -> 'totals');
select test.check(test.row(public.sales_pipeline_report('IMPORTS', '{}'), 'fileName', 'RPT sheet one') @> '{"totalRows":10,"created":7,"duplicates":2,"invalid":1,"department":"RPT Alpha","integration":"RPT Sheet key","status":"COMPLETED"}', 'imports: the file, the key, the department and the counts of one import', public.sales_pipeline_report('IMPORTS', '{}') -> 'rows');
select test.login('rpt_dhb');
select test.check((public.sales_pipeline_report('IMPORTS', '{}') -> 'totals' ->> 'imports')::int = 1 and public.sales_pipeline_report('IMPORTS', '{}') -> 'rows' -> 0 ->> 'fileName' = 'RPT sheet beta', 'imports: the other Department Head sees only theirs');
select test.login('sa');
select test.check((test.rp('IMPORTS') -> 'totals' ->> 'imports')::int = 2 and (test.rp('IMPORTS', '{}', 'rpt-b') -> 'totals' ->> 'imports')::int = 1
  and (public.sales_pipeline_report('IMPORTS', '{}') -> 'totals' ->> 'imports')::int >= 3, 'imports: the Managing Director sees every import and can narrow to a department');
select test.check((test.rp('IMPORTS', '{"createdTo":"2000-01-01"}') -> 'totals' ->> 'imports')::int = 0, 'imports: the period narrows the list');
select test.login('rpt_tl1');
select test.check((public.sales_pipeline_report('IMPORTS', '{}') ->> 'restricted')::boolean and public.sales_pipeline_report('IMPORTS', '{}') -> 'rows' = '[]'::jsonb, 'imports: a Team Lead sees none');
select test.login('rpt_m1');
select test.check((public.sales_pipeline_report('IMPORTS', '{}') ->> 'restricted')::boolean, 'imports: a member sees none');

\echo '   8. who sees what'
select test.login('rpt_m1');
select test.check((test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'total')::int = 4 and jsonb_array_length(test.rp('CONVERSION_EMPLOYEE') -> 'rows') = 1, 'a member: only the own leads, one row', test.rp('CONVERSION_EMPLOYEE') -> 'totals');
select test.check((select sum((r ->> 'total')::int) = 4 from jsonb_array_elements(test.rp('SOURCES') -> 'rows') r), 'a member: sources count only the own leads');
select test.check((test.rp('FOLLOW_UPS') -> 'totals' ->> 'planned')::int = 3, 'a member: only the own follow-ups', test.rp('FOLLOW_UPS') -> 'totals');
select test.login('rpt_tl1');
select test.check((test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'total')::int = 7, 'a Team Lead: the leads of the team', test.rp('CONVERSION_EMPLOYEE') -> 'totals');
select test.login('rpt_dhb');
select test.check((test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'total')::int = 0 and test.rp('LOST') -> 'rows' = '[]'::jsonb and test.rp('SERVICES') -> 'rows' = '[]'::jsonb and test.rp('FOLLOW_UPS') -> 'rows' = '[]'::jsonb,
  'another department''s Department Head: no lead, interest, loss or follow-up of rpt-a, whatever the filter', test.rp('CONVERSION_EMPLOYEE') -> 'totals');
select test.login('rpt_sup');
select test.check((test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'total')::int = 0 and test.rp('PACKAGES') -> 'rows' = '[]'::jsonb, 'a Support member sees no sales report');
select test.login('rpt_mb');
select test.check((test.rp('CONVERSION_EMPLOYEE') -> 'totals' ->> 'total')::int = 0, 'a member of another department: nothing of rpt-a');

\echo '   9. refusals'
select test.must_fail($$select public.sales_pipeline_report('NOPE', '{}'::jsonb)$$, 'an unknown report is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_pipeline_report(null, '{}'::jsonb)$$, 'no report is refused', 'VALIDATION_ERROR');
select test.must_fail($$select public.sales_pipeline_report('SOURCES', '[]'::jsonb)$$, 'filters that are not an object are refused', 'VALIDATION_ERROR');
select test.check(public.sales_pipeline_report(' sources ', '{}'::jsonb) ->> 'report' = 'SOURCES', 'the report name is not case or space sensitive');
reset role;
set role anon;
select test.must_fail($$select public.sales_pipeline_report('SOURCES', '{}'::jsonb)$$, 'signed out: refused', 'permission denied');
reset role;

\echo '   10. nothing was written'
reset role;
create temp table rp_before as select (select count(*) from customers) c, (select count(*) from lead_stage_history) h, (select count(*) from lead_pitch_history) p,
  (select count(*) from lead_service_interests) i, (select count(*) from lead_upload_batches) b, (select count(*) from sales_automation_audit) a;
set role authenticated;
select test.login('sa');
select public.sales_pipeline_report(r, '{}') from unnest(array['CONVERSION_EMPLOYEE', 'CONVERSION_DEPARTMENT', 'CONVERSION_CEO', 'SERVICES', 'PACKAGES', 'FOLLOW_UPS', 'LOST', 'SOURCES', 'IMPORTS']) r;
reset role;
create temp table rp_after as select (select count(*) from customers) c, (select count(*) from lead_stage_history) h, (select count(*) from lead_pitch_history) p,
  (select count(*) from lead_service_interests) i, (select count(*) from lead_upload_batches) b, (select count(*) from sales_automation_audit) a;
select test.check((select count(*) = 1 from rp_before x join rp_after y on (x.c, x.h, x.p, x.i, x.b, x.a) = (y.c, y.h, y.p, y.i, y.b, y.a)),
  'running every report writes no lead, history, interest, batch or audit row');

delete from lead_upload_batches where file_name like 'RPT %';
delete from sales_automation_integrations where name like 'RPT %';
delete from lead_service_interests where customer_id in (select id from customers where name like 'RPT %');
delete from service_packages where name = 'RPT Plan';

\echo '--- 141. OK'
