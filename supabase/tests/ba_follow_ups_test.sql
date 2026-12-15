-- =============================================================================
-- One rule for a Business Associate's due follow-ups (migration 20270505000200): the Home card and My clients › Follow-up required agree.
-- Runs after demo_pipeline_test.sql (its people dm_*). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- BA follow-ups: one rule'
reset role;
set session_replication_role = replica;
delete from ba_contacts where lead_id in (select id from customers where name like 'FU %');
delete from customers where name like 'FU %';
set session_replication_role = origin;
-- the lead's own follow-up (set by the Telecaller) was yesterday, the contact has none: it is due
insert into customers (owner_id, name, company, phone, department_id, team_id, lifecycle_stage, lead_status, next_follow_up_at) values
  (test.id('dm_tc'), 'FU Lead Date', 'Lead Date Co', '+919870200001', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', now() - interval '1 day'),
  (test.id('dm_tc'), 'FU Demo Follow', 'Demo Follow Co', '+919870200002', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', null),
  (test.id('dm_tc'), 'FU Lost', 'Lost Co', '+919870200003', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', now() - interval '1 day'),
  (test.id('dm_tc'), 'FU Later', 'Later Co', '+919870200004', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', now() + interval '3 days');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, stage, demo_status)
  select id, department_id, team_id, owner_id, test.id('dm_ba_hi'),
         case name when 'FU Lost' then 'LOST' else 'NEW' end, case name when 'FU Demo Follow' then 'FOLLOW_UP_REQUIRED' end
    from customers where name like 'FU %';
select test.login('dm_ba_hi');
select (ba_dashboard_metrics() ->> 'pendingFollowUps')::int as fu_card \gset
select (ba_contacts_list(null, null, 1, 100, 'FOLLOW_UP') ->> 'total')::int as fu_list \gset
select test.check(:fu_card = :fu_list, 'the Home card and My clients › Follow-up required give the same number');
select test.check(exists (select 1 from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'FOLLOW_UP') -> 'items') i where i ->> 'name' = 'FU Lead Date'),
  'a follow-up date on the lead (set by the Telecaller) counts when the contact has none');
select test.check(exists (select 1 from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'FOLLOW_UP') -> 'items') i where i ->> 'name' = 'FU Demo Follow'),
  'a demo marked Follow-up required counts');
select test.check(not exists (select 1 from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'FOLLOW_UP') -> 'items') i where i ->> 'name' in ('FU Lost', 'FU Later')),
  'a lost client and a follow-up still to come do not');
select test.check((select i ->> 'nextFollowUp' from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'FOLLOW_UP') -> 'items') i where i ->> 'name' = 'FU Lead Date')
                  = ((now() - interval '1 day') at time zone 'Asia/Kolkata')::date::text, 'the row shows the lead''s follow-up date when the contact has none (20270505000300)');
reset role;
\echo '   BA follow-ups: all checks passed'
