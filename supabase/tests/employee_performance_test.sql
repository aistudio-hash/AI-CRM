-- =============================================================================
-- Employee Performance reports (migration 20270507000100): the figures of a Telecaller, a Business Associate and a Sales Executive from Crocodial,
-- Appointo, the Sales Pipeline, Field Visit, proposals and Accounts, with the counting rules (a Hot lead once, a rescheduled demo once, a revised
-- proposal once, only VERIFIED payments, a payment credited to two people once in the department's figure, the Sales Executive's original
-- attribution after a transfer, unavailable Crocodial data is NULL not zero) and who may read what. Synthetic data only.
-- Runs after rls_test.sql (reuses sa, hr_head, dh_wab).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Employee Performance reports'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270117000200_crocodial_field_alignment.sql
\i supabase/migrations/20270416000100_crocodial_telecaller_demos.sql
\i supabase/migrations/20270502000100_crocodial_activity_reports.sql
\i supabase/migrations/20270503000100_crocodial_hr_activity.sql
\i supabase/migrations/20270507000100_employee_performance_reports.sql
\i supabase/migrations/20270507000100_employee_performance_reports.sql
\i supabase/migrations/20270526000100_employee_performance_any_role.sql
\i supabase/migrations/20270526000100_employee_performance_any_role.sql
-- the job role (20270602000100) goes on top of the older definitions re-applied above
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270615000100_job_role_choice.sql

create or replace function test.pf_user(p_name text, p_full text, p_role text, p_team text) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', p_full),
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('mpillar', p_team)));
  end if;
end $$;
select test.pf_user('pf_tc', 'PF Telecaller', 'TEAM_MEMBER', 'Sales');
select test.pf_user('pf_tc2', 'PF Telecaller Unmapped', 'TEAM_MEMBER', 'Sales');
select test.pf_user('pf_ba', 'PF Associate', 'TEAM_MEMBER', 'Sales');
select test.pf_user('pf_se', 'PF Seller', 'TEAM_MEMBER', 'Sales');
select test.pf_user('pf_tl', 'PF Lead', 'TEAM_HEAD', 'Sales');
select test.pf_user('pf_tl2', 'PF Lead Two', 'TEAM_HEAD', 'Sales');
select test.pf_user('pf_sup', 'PF Support Member', 'TEAM_MEMBER', 'Support');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'pf\_%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('pf_tc'), test.id('pf_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('pf_ba');
update profiles set sales_sub_role = null where id in (test.id('pf_se'), test.id('pf_sup'));
update profiles set manager_id = test.id('pf_tl') where id in (test.id('pf_tc'), test.id('pf_ba'));
update profiles set manager_id = test.id('pf_tl2') where id in (test.id('pf_tc2'), test.id('pf_se'));
-- a head of M Pillar (scope rows written without the one-head trigger: not what is tested here)
insert into departments (slug, name) values ('pf-home', 'PF Home') on conflict (slug) do nothing;
select test.create_auth_user('pf_dh', 'pf.dh@example.com', '{"full_name":"PF Head"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('pf-home')))
  where not exists (select 1 from test.users where name = 'pf_dh');
update profiles set status = 'ACTIVE' where id = test.id('pf_dh');
set session_replication_role = replica;
delete from department_access where profile_id = test.id('pf_dh');
insert into department_access (profile_id, department_id, division) values (test.id('pf_dh'), test.dept('mpillar'), 'SALES');
-- a clean slate for a rerun
delete from customer_payments where reference like 'PF %';
delete from ba_quotations where quotation_no like 'PF-%';
delete from lead_visits where notes like 'PF %';
delete from field_visit_lead_routes where lead_id in (select id from customers where name like 'PF %');
delete from ba_contact_events where contact_id in (select id from ba_contacts where lead_id in (select id from customers where name like 'PF %'));
delete from ba_demos where title like 'PF %';
delete from ba_contacts where lead_id in (select id from customers where name like 'PF %');
delete from customers where name like 'PF %';
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_PFTEST';
-- the cascade does not run without triggers: sweep what the connection owned (so the file can be run again)
delete from crocodial_employee_mappings where connection_id not in (select id from crocodial_connections);
delete from crocodial_ext_calls where connection_id not in (select id from crocodial_connections);
delete from crocodial_ext_leads where connection_id not in (select id from crocodial_connections);
delete from crocodial_sync_state where connection_id not in (select id from crocodial_connections);
delete from crocodial_department_links where connection_id not in (select id from crocodial_connections);
create temp table pf_off as select id from crocodial_connections where enabled;
update crocodial_connections set enabled = false where enabled;

-- Crocodial: one account, M Pillar Sales; Telecaller and Business Associate mapped, the second Telecaller not
create temp table pf (k text primary key, id uuid);
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('PF', 'CROCODIAL_TOKEN_PFTEST', true, 'Asia/Kolkata');
insert into pf select 'c', id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_PFTEST';
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('mpillar'), 'SALES', true) on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled) select id, test.dept('mpillar'), 'SALES', true from pf;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select (select id from pf), e, n, test.id(p), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '90 days', now() - interval '90 days' from (values (6001, 'tc', 'pf_tc'), (6002, 'ba', 'pf_ba')) v(e, n, p);
insert into crocodial_sync_state (connection_id, resource, checkpoint, last_full_at, last_ok_at) select (select id from pf), r, now(), now(), now() from unnest(array['leads', 'call-logs', 'followups', 'remarks']) r;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, call_type, call_at, duration_seconds, connected, phone_number) values
  ((select id from pf), 1, 6001, 1, 'outgoing', now() - interval '1 day', 60, true, '+919000000001'), ((select id from pf), 2, 6001, 2, 'outgoing', now() - interval '1 day', 40, true, '+919000000002'),
  ((select id from pf), 3, 6001, 3, 'outgoing', now() - interval '2 days', 30, true, '+919000000003'), ((select id from pf), 4, 6001, 4, 'outgoing', now() - interval '2 days', 0, false, '+919000000004'),
  ((select id from pf), 5, 6001, 5, 'outgoing', now() - interval '3 days', 0, false, '+919000000005'), ((select id from pf), 6, 6001, 1, 'incoming', now() - interval '1 day', 20, true, '+919000000001'),
  ((select id from pf), 7, 6001, 6, 'outgoing', now() - interval '40 days', 99, true, '+919000000006'),
  ((select id from pf), 8, 6002, 7, 'outgoing', now() - interval '1 day', 50, true, '+919000000007'), ((select id from pf), 9, 6002, 8, 'outgoing', now() - interval '1 day', 70, true, '+919000000008'),
  ((select id from pf), 10, 6002, 9, 'outgoing', now() - interval '2 days', 0, false, '+919000000009'), ((select id from pf), 11, 6002, 10, 'outgoing', now() - interval '2 days', 0, false, '+919000000010');
-- the Telecaller's leads in Crocodial: two Hot (one entered twice under another id and spelling), two Interested, one Hot long ago; the Associate's Hot lead is not the Telecaller's
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, assigned_to_ext, external_updated_at) values
  ((select id from pf), 101, 'pf hot a', '+919100000001', 'Hot', 6001, now() - interval '1 day'), ((select id from pf), 102, 'pf hot b', '9100000002', 'Hot', 6001, now() - interval '2 days'),
  ((select id from pf), 103, 'pf hot b again', '+91 91000 00002', 'hot', 6001, now() - interval '1 day'),
  ((select id from pf), 104, 'pf interested', '9100000004', 'Interested', 6001, now() - interval '1 day'), ((select id from pf), 105, 'pf interested 2', '9100000005', 'Interested', 6001, now() - interval '1 day'),
  ((select id from pf), 106, 'pf hot old', '9100000006', 'Hot', 6001, now() - interval '40 days'), ((select id from pf), 107, 'pf hot of ba', '9100000007', 'Hot', 6002, now() - interval '1 day');

-- CRM: three leads. L1 the Telecaller's lead (given to the Associate), L2 another of the Telecaller's, L3 a Field Visit lead captured by the Seller and since transferred to the Associate
insert into customers (owner_id, team_id, department_id, name, phone, lifecycle_stage)
select test.id(o), test.team('mpillar', 'Sales'), test.dept('mpillar'), n, ph, 'LEAD' from (values ('pf_tc', 'PF L1', '9899100001'), ('pf_tc', 'PF L2', '9899100002'), ('pf_ba', 'PF L3', '9899100003'), ('pf_se', 'PF L4', '9899100004')) v(o, n, ph);
insert into ba_contacts (lead_id, department_id, assigned_to, telecaller_id, assigned_at)
select l.id, test.dept('mpillar'), test.id('pf_ba'), case when v.t is null then null else test.id(v.t) end, now() - interval '1 day'
  from (values ('PF L1', 'pf_tc'), ('PF L2', 'pf_tc'), ('PF L3', null)) v(n, t) join customers l on l.name = v.n;
insert into field_visit_lead_routes (lead_id, department_id, created_by, status, assigned_to, assigned_by)
select id, test.dept('mpillar'), test.id('pf_se'), 'ASSIGNED', test.id('pf_ba'), test.id('pf_ba') from customers where name = 'PF L3';
-- demos (Appointo): one record however often it is rescheduled
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, no_show)
select c.id, v.t, v.s, v.s + interval '1 hour', 'ONLINE', test.id('pf_ba'), v.st, test.id('pf_ba'), v.ns
  from (values ('PF L1', 'PF done', now() - interval '2 days', 'COMPLETED', null), ('PF L1', 'PF moved', now() - interval '1 day', 'RESCHEDULED', null),
               ('PF L1', 'PF cancelled', now() - interval '1 day', 'CANCELLED', null), ('PF L2', 'PF client absent', now() - interval '1 day', 'SCHEDULED', 'CLIENT'),
               ('PF L1', 'PF old', now() - interval '40 days', 'COMPLETED', null), ('PF L3', 'PF seller lead demo', now() - interval '1 day', 'COMPLETED', null)) v(n, t, s, st, ns)
  join customers l on l.name = v.n join ba_contacts c on c.lead_id = l.id;
-- follow-ups: three CONTACT events on one lead the same day count once
insert into ba_contact_events (contact_id, kind, note, actor_id, created_at)
-- (times counted from the start of today in India, not back from now(): in the first hours after India's midnight "an hour ago" is still yesterday)
select c.id, 'CONTACT', 'pf', test.id('pf_ba'), v.at from (values ('PF L1', ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' + interval '10 minutes'),
  ('PF L1', ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' + interval '20 minutes'),
  ('PF L1', ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' + interval '30 minutes'),
  ('PF L1', ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' - interval '12 hours'),
  ('PF L2', ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata' + interval '40 minutes')) v(n, at) join customers l on l.name = v.n join ba_contacts c on c.lead_id = l.id;
-- proposals: quotation 1 was revised and re-sent (one proposal, the latest amount); quotation 2 is on the Seller's lead; a draft is not sent
insert into ba_quotations (quotation_no, revision, contact_id, customer_id, status, items, total, sent_at, sent_by, owner_id, created_by)
select v.no, v.rev, c.id, l.id, v.st, '[]'::jsonb, v.tot, v.sent, test.id('pf_ba'), test.id('pf_ba'), test.id('pf_ba')
  from (values ('PF-Q1', 1, 'PF L1', 'SENT', 1000, now() - interval '3 days'), ('PF-Q1', 2, 'PF L1', 'SENT', 1200, now() - interval '2 days'),
               ('PF-Q2', 1, 'PF L3', 'SENT', 500, now() - interval '1 day'), ('PF-Q3', 1, 'PF L2', 'DRAFT', 9999, null)) v(no, rev, n, st, tot, sent)
  join customers l on l.name = v.n join ba_contacts c on c.lead_id = l.id;
-- Accounts: only VERIFIED money. P1 on the Telecaller's lead (Associate's), P2 on the Seller's lead (credited to the Associate AND the Seller), a pending and a reversed one
insert into customer_payments (customer_id, payment_type, amount, method, reference, paid_at, status, recorded_by, verified_by, verified_at)
select l.id, 'PART', v.amt, 'UPI', v.ref, now() - interval '1 day', v.st, test.id('sa'), case when v.st in ('VERIFIED', 'REVERSED') then test.id('sa') end, case when v.st in ('VERIFIED', 'REVERSED') then v.at end
  from (values ('PF L1', 700, 'PF P1', 'VERIFIED', now() - interval '1 day'), ('PF L3', 300, 'PF P2', 'VERIFIED', now() - interval '1 day'), ('PF L1', 999, 'PF P3', 'PENDING', null::timestamptz),
               ('PF L1', 888, 'PF P4', 'REVERSED', now() - interval '1 day')) v(n, amt, ref, st, at) join customers l on l.name = v.n;
-- Field Visit: the Seller visited the same shop twice on one day (one unique visit), and again the day before; and another shop; one visit is only scheduled
insert into lead_visits (lead_id, employee_id, visit_date, status, notes, purpose)
select l.id, test.id('pf_se'), (now() at time zone 'Asia/Kolkata')::date - v.d, v.st, 'PF visit', 'PF purpose' from (values ('PF L3', 0, 'COMPLETED'), ('PF L3', 0, 'COMPLETED'), ('PF L3', 1, 'COMPLETED'), ('PF L4', 0, 'COMPLETED'), ('PF L4', 2, 'SCHEDULED')) v(n, d, st) join customers l on l.name = v.n;
set session_replication_role = origin;

create temp table pr (k text primary key, v jsonb);
grant all on pr to authenticated;
create temp table today as select (now() at time zone 'Asia/Kolkata')::date as d;
grant all on today to authenticated;
create function pg_temp.emp(p_report jsonb, p_name text) returns jsonb language sql as $$
  select e from jsonb_array_elements(p_report -> 'sections') s, jsonb_array_elements(s -> 'employees') e where e ->> 'name' = p_name $$;
create function pg_temp.sec(p_report jsonb, p_des text) returns jsonb language sql as $$ select s from jsonb_array_elements(p_report -> 'sections') s where s ->> 'designation' = p_des and s ->> 'departmentName' = 'M Pillar Corporation' $$;
grant execute on all functions in schema pg_temp to authenticated;

\echo '   the figures'
set role authenticated;
select test.login('hr_head');
insert into pr select 'hr', public.perf_report((select d - 6 from today), (select d from today), test.dept('mpillar'));
reset role;
select test.check((select (m ->> 'calls')::int = 5 and (m ->> 'callSeconds')::int = 130 and (m ->> 'hotLeads')::int = 2 and (m ->> 'demosScheduled')::int = 3 and (m ->> 'demosAttempted')::int = 2
                     from (select pg_temp.emp(v, 'PF Telecaller') -> 'metrics' as m from pr where k = 'hr') x),
  'Telecaller: 5 calls and 130 s from Crocodial (the 40-day-old call is outside), 2 Hot leads (a Hot lead entered twice counts once; Interested and an old Hot lead do not), 3 demos scheduled (a rescheduled demo once, the cancelled one not), 2 attempted');
select test.check((select (m -> 'calls') = 'null'::jsonb and (m -> 'callSeconds') = 'null'::jsonb and (m -> 'hotLeads') = 'null'::jsonb and (m ->> 'demosScheduled')::int = 0
                     from (select pg_temp.emp(v, 'PF Telecaller Unmapped') -> 'metrics' as m from pr where k = 'hr') x), 'a Telecaller with no Crocodial mapping: calls, duration and Hot leads are NOT AVAILABLE (null), not zero; their CRM demos are a real 0');
select test.check((select (m ->> 'connectedCalls')::int = 2 and (m ->> 'callSeconds')::int = 120 and (m ->> 'leads')::int = 3 and (m ->> 'demosGiven')::int = 2 and (m ->> 'followUps')::int = 3
                          and (m ->> 'proposalsSent')::int = 2 and (m ->> 'amountProposed')::numeric = 1700 and (m ->> 'amountReceived')::numeric = 1000
                     from (select pg_temp.emp(v, 'PF Associate') -> 'metrics' as m from pr where k = 'hr') x),
  'Business Associate: 2 connected calls / 120 s, 3 leads, 2 demos given, 3 follow-ups (three the same day on one lead count once), 2 proposals (a revised one counts once, at its latest 1200) = 1700 proposed, 1000 received (verified only)');
select test.check((select (m ->> 'uniqueVisits')::int = 3 and (m ->> 'shopsCovered')::int = 2 and (m ->> 'demos')::int = 1 and (m ->> 'proposalsSent')::int = 1 and (m ->> 'amountProposed')::numeric = 500 and (m ->> 'amountReceived')::numeric = 300
                     from (select pg_temp.emp(v, 'PF Seller') -> 'metrics' as m from pr where k = 'hr') x),
  'Sales Executive: 3 unique visits (the same shop twice in a day counts once), 2 shops, and the demo, proposal and payment of the lead they captured stay theirs after it was transferred to the Associate');
-- other test files leave their own people in this department, so the totals are checked against the people listed (and must hold at least these fixtures)
select test.check((select (s -> 'totals' ->> 'calls')::int = (select sum((e -> 'metrics' ->> 'calls')::int) from jsonb_array_elements(s -> 'employees') e)
                          and (s -> 'unavailable' ->> 'calls')::int = (select count(*) from jsonb_array_elements(s -> 'employees') e where e -> 'metrics' -> 'calls' = 'null'::jsonb) and (s -> 'unavailable' ->> 'calls')::int >= 1
                          and (s -> 'totals' ->> 'calls')::int >= 5 and (s -> 'totals' ->> 'demosScheduled')::int = (select sum((e -> 'metrics' ->> 'demosScheduled')::int) from jsonb_array_elements(s -> 'employees') e) and (s -> 'totals' ->> 'demosScheduled')::int >= 3
                     from (select pg_temp.sec(v, 'TELECALLER') as s from pr where k = 'hr') x), 'the Telecaller totals add the people with data, leave the unavailable out and say how many');
-- the department's own figure: the Associate's and the Seller's figures added, less what is credited to both (1 proposal, 500 proposed, 300 received)
select test.check((select (d -> 'once' ->> 'amountReceived')::numeric = (ba -> 'totals' ->> 'amountReceived')::numeric + (se -> 'totals' ->> 'amountReceived')::numeric - 300
                          and (d -> 'once' ->> 'proposalsSent')::int = (ba -> 'totals' ->> 'proposalsSent')::int + (se -> 'totals' ->> 'proposalsSent')::int - 1
                          and (d -> 'once' ->> 'amountProposed')::numeric = (ba -> 'totals' ->> 'amountProposed')::numeric + (se -> 'totals' ->> 'amountProposed')::numeric - 500
                          and (ba -> 'totals' ->> 'amountReceived')::numeric >= 1000
                     from (select d, pg_temp.sec(v, 'BUSINESS_ASSOCIATE') ba, pg_temp.sec(v, 'SALES_EXECUTIVE') se from pr, jsonb_array_elements(v -> 'departments') d where k = 'hr' and d ->> 'departmentName' = 'M Pillar Corporation') x),
  'the department''s own figure counts the 300 credited to both the Associate and the Seller once (not twice), and so the proposals and the amount proposed');
select test.check((select (select count(*) from jsonb_array_elements(v -> 'sections')) = 3 from pr where k = 'hr'), 'one section per designation for the department');

\echo '   who may read'
set role authenticated;
select test.login('pf_dh');
insert into pr select 'dh', public.perf_report((select d - 6 from today), (select d from today));
select test.login('pf_tl');
insert into pr select 'tl', public.perf_report((select d - 6 from today), (select d from today));
select test.login('pf_tc');
insert into pr select 'own', public.perf_report((select d - 6 from today), (select d from today));
select test.login('pf_sup');
insert into pr select 'sup', public.perf_report((select d - 6 from today), (select d from today));
select test.login('dh_wab');
insert into pr select 'other', public.perf_report((select d - 6 from today), (select d from today), test.dept('mpillar'));
select test.login('sa');
insert into pr select 'sa', public.perf_report((select d - 6 from today), (select d from today), test.dept('mpillar'));
select test.login('hr_head');
insert into pr select 'f_des', public.perf_report((select d - 6 from today), (select d from today), test.dept('mpillar'), 'BUSINESS_ASSOCIATE');
insert into pr select 'f_one', public.perf_report((select d - 6 from today), (select d from today), null, null, test.id('pf_se'));
insert into pr select 'opts', public.perf_options();
reset role;
select test.check((select (select count(*) from jsonb_array_elements(v -> 'sections') s, jsonb_array_elements(s -> 'employees') e where e ->> 'name' like 'PF %') = 4 from pr where k = 'dh'), 'a Department Head sees the four Sales people of their department (not the Support member)');
select test.check((select (select count(*) from jsonb_array_elements(v -> 'sections') s, jsonb_array_elements(s -> 'employees') e where e ->> 'name' like 'PF %') = 2 from pr where k = 'tl'), 'a Team Lead sees their direct people (the Telecaller and the Associate), not the others in the team');
select test.check((select (select count(*) from jsonb_array_elements(v -> 'sections') s, jsonb_array_elements(s -> 'employees') e) = 1 and pg_temp.emp(v, 'PF Telecaller') is not null from pr where k = 'own'), 'an employee sees their own report only');
select test.check((select not (v ->> 'hasData')::boolean from pr where k = 'sup'), 'a Support member (no designation here) has no report');
select test.check((select not (v ->> 'hasData')::boolean from pr where k = 'other'), 'another department''s head gets nothing for M Pillar, whatever department is asked');
select test.check((select (select count(*) from jsonb_array_elements(v -> 'sections') s, jsonb_array_elements(s -> 'employees') e where e ->> 'name' like 'PF %') = 4 from pr where k = 'sa'), 'the Super Admin sees everyone');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and v -> 'sections' -> 0 ->> 'designation' = 'BUSINESS_ASSOCIATE' from pr where k = 'f_des'), 'the designation filter');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and (v -> 'sections' -> 0 ->> 'employeeCount')::int = 1 and v -> 'sections' -> 0 -> 'employees' -> 0 ->> 'name' = 'PF Seller' from pr where k = 'f_one'), 'the employee filter');
select test.check((select exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'PF Seller' and e ->> 'designation' = 'SALES_EXECUTIVE') and jsonb_array_length(v -> 'departments') >= 1 from pr where k = 'opts'), 'the filter choices come from the CRM (departments, designations, employees)');
set role authenticated;
select test.login('pf_tc');
select test.must_fail($$select public.perf_report(current_date - 120, current_date)$$, 'more than 93 days is refused', 'at most 93 days');
select test.must_fail($$select public.perf_report(null, null, null, 'CEO')$$, 'only the three designations', 'Telecaller, Business Associate or Sales Executive');
set role anon;
select test.must_fail($$select public.perf_report()$$, 'signed out: refused', 'permission denied');
reset role;

\echo '   every employee, and a job role chosen for one report (20270526000100)'
set role authenticated;
select test.login('hr_head');
insert into pr select 'all_opts', public.perf_options_all();
insert into pr select 'as_none', public.perf_report_as((select d - 6 from today), (select d from today), null, null, test.id('pf_sup'));
insert into pr select 'as_tc', public.perf_report_as((select d - 6 from today), (select d from today), null, null, test.id('pf_sup'), 'TELECALLER');
insert into pr select 'as_own', public.perf_report_as((select d - 6 from today), (select d from today), null, null, test.id('pf_ba'));
insert into pr select 'as_dept', public.perf_report_as((select d - 6 from today), (select d from today), test.dept('mpillar'));
select test.must_fail($$select public.perf_report_as(null, null, test.dept('mpillar'), null, null, 'TELECALLER')$$, 'a job role to report as needs the employee', 'Choose the employee');
select test.must_fail($$select public.perf_report_as(null, null, null, null, test.id('pf_sup'), 'CEO')$$, 'only the three job roles', 'Telecaller, Business Associate or Sales Executive');
select test.login('pf_dh');
insert into pr select 'dh_opts', public.perf_options_all();
insert into pr select 'dh_as', public.perf_report_as((select d - 6 from today), (select d from today), null, null, test.id('pf_sup'), 'TELECALLER');
select test.login('dh_wab');
insert into pr select 'other_as', public.perf_report_as((select d - 6 from today), (select d from today), null, null, test.id('pf_ba'), 'TELECALLER');
set role anon;
select test.must_fail($$select public.perf_options_all()$$, 'signed out: no employee list', 'permission denied');
reset role;
select test.check((select exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'PF Support Member' and e -> 'designation' = 'null'::jsonb)
                          and exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'PF Seller' and e ->> 'designation' = 'SALES_EXECUTIVE')
                     from pr where k = 'all_opts'), 'HR''s Employee Name list holds everyone, a person with no designation too (designation null)');
select test.check((select (v ->> 'missingRole')::boolean and not (v ->> 'hasData')::boolean from pr where k = 'as_none'), 'an employee with no designation and no job role chosen: the report says so and shows nothing');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and v -> 'sections' -> 0 ->> 'designation' = 'TELECALLER' and pg_temp.emp(v, 'PF Support Member') -> 'assignedDesignation' = 'null'::jsonb
                          and pg_temp.emp(v, 'PF Support Member') -> 'metrics' -> 'calls' = 'null'::jsonb and (pg_temp.emp(v, 'PF Support Member') -> 'metrics' ->> 'demosScheduled')::int = 0
                     from pr where k = 'as_tc'), 'reported as a Telecaller: the Telecaller parameters, Crocodial N/A (no mapping), a real 0 for demos');
select test.check((select sales_sub_role is null from profiles where id = test.id('pf_sup')), 'reporting as a job role changes nothing on the employee');
select test.check((select pg_temp.emp(a.v, 'PF Associate') -> 'metrics' = pg_temp.emp(b.v, 'PF Associate') -> 'metrics' from pr a, pr b where a.k = 'as_own' and b.k = 'hr'),
  'an employee with no job role chosen is reported as their own designation, with the same figures as before');
select test.check((select (select jsonb_agg(s - 'employees') from jsonb_array_elements(a.v -> 'sections') s) = (select jsonb_agg(s - 'employees') from jsonb_array_elements(b.v -> 'sections') s)
                          and a.v -> 'departments' = b.v -> 'departments'
                     from pr a, pr b where a.k = 'as_dept' and b.k = 'hr'), 'without an employee, perf_report_as is perf_report (the same sections, totals and department figures)');
select test.check((select not exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'PF Support Member')
                          and exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'name' = 'PF Seller') from pr where k = 'dh_opts'),
  'a Department Head''s list is unchanged: the people with a designation, not the Support member');
select test.check((select not (v ->> 'hasData')::boolean from pr where k = 'dh_as'), 'a Department Head cannot report someone without a designation as a job role');
select test.check((select not (v ->> 'hasData')::boolean from pr where k = 'other_as'), 'another department''s head cannot report M Pillar''s people, whatever job role is asked');

set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_PFTEST';
-- the cascade does not run without triggers: sweep what the connection owned (so the file can be run again)
delete from crocodial_employee_mappings where connection_id not in (select id from crocodial_connections);
delete from crocodial_ext_calls where connection_id not in (select id from crocodial_connections);
delete from crocodial_ext_leads where connection_id not in (select id from crocodial_connections);
delete from crocodial_sync_state where connection_id not in (select id from crocodial_connections);
delete from crocodial_department_links where connection_id not in (select id from crocodial_connections);
set session_replication_role = origin;
update crocodial_connections set enabled = true where id in (select id from pf_off);
\echo '=== EMPLOYEE PERFORMANCE TESTS PASSED ==='
