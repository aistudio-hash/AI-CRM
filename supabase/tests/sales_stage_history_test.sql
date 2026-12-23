-- =============================================================================
-- Sales pipeline Phase 3 (migration 20270529000100): the 11 sales stages, the stage history, lost reasons.
-- Synthetic departments only:
--   ssh-a: Sales team "Sales One" (tl1 Team Lead; m1, m2 members), Sales team "Sales Two" (tl2; m3), a Support team (sup); Department Head dha
--   ssh-b: Sales team (mb); Department Head dhb
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 139. Sales Phase 3: stages, stage history, lost reasons'
reset role;
\i supabase/migrations/20270529000100_sales_stage_history.sql
\i supabase/migrations/20270529000100_sales_stage_history.sql

delete from customers where department_id in (select id from departments where slug like 'ssh-%') or name like 'SSH %';
delete from department_access where profile_id in (select id from profiles where email like 'ssh.%@example.com');
delete from department_function_owner where department_id in (select id from departments where slug like 'ssh-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'ssh-%');
delete from auth.users where email like 'ssh.%@example.com';
delete from test.users where name like 'ssh\_%';
delete from teams where department_id in (select id from departments where slug like 'ssh-%');
delete from departments where slug like 'ssh-%';
insert into departments (slug, name) values ('ssh-a', 'SSH Alpha'), ('ssh-b', 'SSH Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('ssh-a', 'Sales One', 'SALES'), ('ssh-a', 'Sales Two', 'SALES'), ('ssh-a', 'Support', 'SUPPORT'), ('ssh-b', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.sshman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ssh.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SSH ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.sshman('ssh_dha', 'DEPARTMENT_HEAD', 'ssh-a', null, 'SALES');
select test.service(); select test.sshman('ssh_dhb', 'DEPARTMENT_HEAD', 'ssh-b', null, 'SALES');
select test.service(); select test.sshman('ssh_tl1', 'TEAM_HEAD', 'ssh-a', 'Sales One');
select test.service(); select test.sshman('ssh_tl2', 'TEAM_HEAD', 'ssh-a', 'Sales Two');
select test.service(); select test.sshman('ssh_m1', 'TEAM_MEMBER', 'ssh-a', 'Sales One');
select test.service(); select test.sshman('ssh_m2', 'TEAM_MEMBER', 'ssh-a', 'Sales One');
select test.service(); select test.sshman('ssh_m3', 'TEAM_MEMBER', 'ssh-a', 'Sales Two');
select test.service(); select test.sshman('ssh_sup', 'TEAM_MEMBER', 'ssh-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);

create temp table sh (k text primary key, v uuid);
grant all on sh to authenticated, service_role;
create or replace function test.st(p_customer uuid) returns text language sql as $$ select public.lead_stage(p_customer) ->> 'stage' $$;
create or replace function test.hist(p_customer uuid) returns jsonb language sql as $$ select public.lead_stage(p_customer) -> 'history' $$;

\echo '   1. the rule that reads a stage (pure function)'
select test.check(private.sales_stage_of('ONBOARDING', 'READY_TO_BUY', null, 'TEAM_MEMBER') = 'WON' and private.sales_stage_of('CUSTOMER', 'NEW', null, null) = 'WON', 'a converted customer is Won');
select test.check(private.sales_stage_of('LOST', 'NEW', 'CONTACTED', 'TEAM_MEMBER') = 'LOST', 'a lost lead is Lost');
select test.check(private.sales_stage_of('POTENTIAL', 'READY_TO_BUY', null, 'TEAM_MEMBER') = 'NEGOTIATION', 'a potential customer with no stage reads as Negotiation (as the home dashboard already does)');
select test.check(private.sales_stage_of('POTENTIAL', 'READY_TO_BUY', 'QUOTATION_SENT', 'TEAM_MEMBER') = 'QUOTATION_SENT', 'a potential customer keeps a later stage');
select test.check(private.sales_stage_of('POTENTIAL', 'READY_TO_BUY', 'CONTACTED', 'TEAM_MEMBER') = 'NEGOTIATION', 'an early stage does not apply to a potential customer');
select test.check(private.sales_stage_of('LEAD', 'NEW', null, 'TEAM_MEMBER') = 'ASSIGNED' and private.sales_stage_of('LEAD', 'NEW', null, 'DEPARTMENT_HEAD') = 'NEW_LEAD' and private.sales_stage_of('LEAD', 'NEW', null, 'TEAM_HEAD') = 'NEW_LEAD',
  'a new lead is Assigned when an employee owns it, New Lead while a head does');
select test.check(private.sales_stage_of('LEAD', 'CONTACTED', null, 'TEAM_MEMBER') = 'CONTACTED' and private.sales_stage_of('LEAD', 'INTERESTED', null, 'TEAM_MEMBER') = 'INTERESTED'
  and private.sales_stage_of('LEAD', 'READY_TO_BUY', null, 'TEAM_MEMBER') = 'NEGOTIATION', 'without a stored stage the status decides');
select test.check(private.sales_stage_of('LEAD', 'CONTACTED', 'PITCH_IN_PROGRESS', 'TEAM_MEMBER') = 'PITCH_IN_PROGRESS' and private.sales_stage_of('LEAD', 'INTERESTED', 'DEMO_COMPLETED', 'TEAM_MEMBER') = 'DEMO_COMPLETED'
  and private.sales_stage_of('LEAD', 'NEW', 'NEW_LEAD', 'TEAM_MEMBER') = 'NEW_LEAD', 'a stored stage that agrees with the status is kept');
select test.check(private.sales_stage_of('LEAD', 'NEW', 'DEMO_SCHEDULED', 'TEAM_MEMBER') = 'ASSIGNED' and private.sales_stage_of('LEAD', 'INTERESTED', 'CONTACTED', 'TEAM_MEMBER') = 'INTERESTED',
  'a stored stage the status contradicts (the status was edited on the lead form) is ignored');

\echo '   2. a new lead is recorded'
set role authenticated;
select test.login('ssh_m1');
insert into sh select 'L1', public.create_lead(jsonb_build_object('ownerId', test.id('ssh_m1'), 'name', 'SSH Lead One', 'company', 'SSH Co One', 'phone', '9876540201'), array['AI_CRM']);
insert into sh select 'L2', public.create_lead(jsonb_build_object('ownerId', test.id('ssh_m1'), 'name', 'SSH Lead Two', 'company', 'SSH Co Two', 'phone', '9876540202'), array['AI_CRM']);
select test.login('ssh_dha');
insert into sh select 'LH', public.create_lead(jsonb_build_object('ownerId', test.id('ssh_dha'), 'name', 'SSH Lead Head', 'company', 'SSH Co Head', 'phone', '9876540203'), array['AI_CRM']);
select test.login('ssh_m1');
select test.check(test.st((select v from sh where k = 'L1')) = 'ASSIGNED', 'a lead owned by an employee starts as Assigned');
select test.check(jsonb_array_length(test.hist((select v from sh where k = 'L1'))) = 1 and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'toStage' = 'ASSIGNED'
  and test.hist((select v from sh where k = 'L1')) -> 0 -> 'fromStage' = 'null'::jsonb and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'source' = 'AUTO'
  and test.hist((select v from sh where k = 'L1')) -> 0 -> 'author' ->> 'fullName' = 'SSH m1', 'its first history row says where it started and who added it');
select test.login('ssh_dha');
select test.check(test.st((select v from sh where k = 'LH')) = 'NEW_LEAD', 'a lead a head keeps (nobody assigned) is New Lead');
reset role;
insert into customers (owner_id, name, phone, lifecycle_stage) select test.id('ssh_m1'), 'SSH Imported Customer', '9876540299', 'CUSTOMER';
select test.check((select count(*) = 0 from lead_stage_history h join customers c on c.id = h.customer_id where c.name = 'SSH Imported Customer'), 'a customer that was never a lead gets no history');

\echo '   3. Sales changes the stage: the status the lead form shows moves with it'
set role authenticated;
select test.login('ssh_m1');
select public.lead_stage_set((select v from sh where k = 'L1'), 'CONTACTED');
select test.check(test.st((select v from sh where k = 'L1')) = 'CONTACTED' and (select lead_status from customers where id = (select v from sh where k = 'L1')) = 'CONTACTED', 'Contacted sets the status Contacted');
select public.lead_stage_set((select v from sh where k = 'L1'), 'PITCH_IN_PROGRESS', null, 'sent the brochure');
select test.check(test.st((select v from sh where k = 'L1')) = 'PITCH_IN_PROGRESS' and (select lead_status from customers where id = (select v from sh where k = 'L1')) = 'CONTACTED', 'Pitch in progress keeps the status Contacted');
select public.lead_stage_set((select v from sh where k = 'L1'), 'DEMO_SCHEDULED');
select test.check(test.st((select v from sh where k = 'L1')) = 'DEMO_SCHEDULED' and (select lead_status from customers where id = (select v from sh where k = 'L1')) = 'INTERESTED', 'a demo stage sets the status Interested');
select public.lead_stage_set((select v from sh where k = 'L1'), 'NEGOTIATION');
select public.lead_stage_set((select v from sh where k = 'L1'), 'CONTACTED');
select test.check(test.st((select v from sh where k = 'L1')) = 'CONTACTED' and (select lead_status from customers where id = (select v from sh where k = 'L1')) = 'CONTACTED', 'a lead can move back, and the status follows');
select test.check((select count(*) = 6 from jsonb_array_elements(test.hist((select v from sh where k = 'L1'))))
  and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'toStage' = 'CONTACTED' and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'fromStage' = 'NEGOTIATION'
  and test.hist((select v from sh where k = 'L1')) -> 3 ->> 'note' = 'sent the brochure' and test.hist((select v from sh where k = 'L1')) -> 3 ->> 'source' = 'SALES',
  'every change is in the history, newest first, with the note, the source and the author');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'L1')), 'the same stage again', 'already in this stage');
select test.must_fail(format($$select public.lead_stage_set('%s', 'WON')$$, (select v from sh where k = 'L1')), 'Won cannot be set by hand', 'Won follows Accounts');
select test.must_fail(format($$select public.lead_stage_set('%s', 'FLYING')$$, (select v from sh where k = 'L1')), 'an unknown stage', 'from the list');
select test.must_fail(format($$select public.lead_stage_set('%s', null)$$, (select v from sh where k = 'L1')), 'no stage', 'from the list');
select test.must_fail(format($$select public.lead_stage_set('%s', 'INTERESTED', null, repeat('x', 1001))$$, (select v from sh where k = 'L1')), 'a note that is too long', '1000');
reset role;
select test.check((select count(*) = 5 from customer_activities where customer_id = (select v from sh where k = 'L1') and type = 'STAGE_CHANGED')
  and (select count(*) = 5 from audit_logs where entity_id = (select v from sh where k = 'L1') and action = 'LEAD_STAGE_CHANGED'), 'each change is in the lead''s activity and the audit log');

\echo '   4. the status edited on the lead form is recorded too'
set role authenticated;
select test.login('ssh_m1');
select public.update_lead((select v from sh where k = 'L1'), '{"leadStatus":"INTERESTED"}');
select test.check(test.st((select v from sh where k = 'L1')) = 'INTERESTED', 'a status edit moves the stage');
select test.check(test.hist((select v from sh where k = 'L1')) -> 0 ->> 'source' = 'AUTO' and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'toStage' = 'INTERESTED'
  and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'fromStage' = 'CONTACTED', 'and is in the history as an automatic change');
reset role;

\echo '   5. an assignment is recorded'
set role authenticated;
select test.login('ssh_dha');
update customers set owner_id = test.id('ssh_m2') where id = (select v from sh where k = 'LH');
reset role;
select test.check((select to_stage = 'ASSIGNED' and from_stage = 'NEW_LEAD' and source = 'AUTO' from lead_stage_history where customer_id = (select v from sh where k = 'LH') order by changed_at desc, id desc limit 1),
  'giving the head''s lead to an employee records New Lead to Assigned');

\echo '   6. lost, with a reason, and reopened'
set role authenticated;
select test.login('ssh_m1');
select test.must_fail(format($$select public.lead_stage_set('%s', 'LOST')$$, (select v from sh where k = 'L1')), 'lost needs a reason', 'why the lead was lost');
select test.must_fail(format($$select public.lead_stage_set('%s', 'LOST', 'MADE_UP')$$, (select v from sh where k = 'L1')), 'an unknown reason', 'why the lead was lost');
select test.must_fail(format($$select public.lead_stage_set('%s', 'LOST', 'OTHER')$$, (select v from sh where k = 'L1')), 'Other needs a few words', 'Say why');
select public.lead_stage_set((select v from sh where k = 'L1'), 'LOST', 'PRICE_TOO_HIGH', 'found it cheaper');
select test.check(test.st((select v from sh where k = 'L1')) = 'LOST' and (select lifecycle_stage from customers where id = (select v from sh where k = 'L1')) = 'LOST', 'the lead is Lost');
select test.check(test.hist((select v from sh where k = 'L1')) -> 0 ->> 'toStage' = 'LOST' and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'reasonCode' = 'PRICE_TOO_HIGH'
  and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'reasonLabel' = 'Price is too high' and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'note' = 'found it cheaper', 'the history keeps the reason and the note');
select test.check(public.lead_stage((select v from sh where k = 'L1')) -> 'next' @> '["INTERESTED","NEW_LEAD"]'::jsonb and not (public.lead_stage((select v from sh where k = 'L1')) -> 'next' @> '["LOST"]'::jsonb), 'a lost lead may only be reopened');
select test.must_fail(format($$select public.lead_stage_set('%s', 'LOST', 'NOT_NOW')$$, (select v from sh where k = 'L1')), 'lost twice', 'already in this stage');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'L1')), 'reopening needs a reason', 'reopened');
select public.lead_stage_set((select v from sh where k = 'L1'), 'INTERESTED', null, 'they came back');
select test.check(test.st((select v from sh where k = 'L1')) = 'INTERESTED' and (select lifecycle_stage = 'LEAD' and lead_status = 'INTERESTED' from customers where id = (select v from sh where k = 'L1')), 'reopened: a lead again, at the stage chosen');
select test.check(test.hist((select v from sh where k = 'L1')) -> 0 ->> 'fromStage' = 'LOST' and test.hist((select v from sh where k = 'L1')) -> 0 ->> 'reasonCode' is null, 'the reopening is in the history');
reset role;
update customers set amount_received = 500 where id = (select v from sh where k = 'L2');
set role authenticated;
select test.login('ssh_m1');
select test.must_fail(format($$select public.lead_stage_set('%s', 'LOST', 'NOT_NOW')$$, (select v from sh where k = 'L2')), 'a lead with money recorded cannot be marked lost', 'Money has been recorded');
reset role;
update customers set amount_received = 0 where id = (select v from sh where k = 'L2');

\echo '   7. Potential and Won follow the existing workflow'
set role authenticated;
select test.login('ssh_m1');
select public.lead_stage_set((select v from sh where k = 'L2'), 'DEMO_COMPLETED');
select public.move_customer_to_potential((select v from sh where k = 'L2'), 5000, (current_date + 7));
select test.check(test.st((select v from sh where k = 'L2')) = 'DEMO_COMPLETED', 'moving to Potential keeps a stage that fits Potential');
select test.check(public.lead_stage((select v from sh where k = 'L2')) -> 'next' @> '["QUOTATION_SENT","NEGOTIATION","LOST"]'::jsonb, 'a potential customer may move between the later stages or be lost');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'L2')), 'a potential customer cannot go back to an early stage', 'cannot move');
select public.lead_stage_set((select v from sh where k = 'L2'), 'QUOTATION_SENT');
select test.check((select lifecycle_stage = 'POTENTIAL' and lead_status = 'READY_TO_BUY' from customers where id = (select v from sh where k = 'L2')), 'a stage change does not touch the lifecycle or the status of a potential customer');
reset role;
update customers set lifecycle_stage = 'ONBOARDING' where id = (select v from sh where k = 'L2');
select test.check((select to_stage = 'WON' and from_stage = 'QUOTATION_SENT' and source = 'AUTO' from lead_stage_history where customer_id = (select v from sh where k = 'L2') order by changed_at desc, id desc limit 1), 'the send to Accounts (here: the lifecycle change) records Won');
set role authenticated;
select test.login('ssh_m1');
select test.check(test.st((select v from sh where k = 'L2')) = 'WON' and public.lead_stage((select v from sh where k = 'L2')) ->> 'canChange' = 'false', 'a converted customer reads as Won and cannot change stage');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'L2')), 'nor by the function', 'already been converted');
reset role;

\echo '   8. a lead with Accounts for payment confirmation'
update customers set payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' where id = (select v from sh where k = 'LH');
set role authenticated;
select test.login('ssh_m2');
select test.check(public.lead_stage((select v from sh where k = 'LH')) ->> 'canChange' = 'false', 'the screen is told it cannot change');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'LH')), 'the stage cannot change while Accounts has the lead', 'with Accounts');
reset role;
update customers set payment_workflow = 'NONE' where id = (select v from sh where k = 'LH');

\echo '   9. who may see and change the stage'
set role authenticated;
select test.login('ssh_tl1');
select test.check(test.st((select v from sh where k = 'L1')) = 'INTERESTED', 'the Team Lead of the owner reads it');
select public.lead_stage_set((select v from sh where k = 'L1'), 'NEGOTIATION');
select test.login('ssh_dha');
select public.lead_stage_set((select v from sh where k = 'L1'), 'QUOTATION_SENT');
select test.check(jsonb_array_length(test.hist((select v from sh where k = 'L1'))) >= 8, 'the Department Head reads and changes it');
select test.login('ssh_m3');
select test.must_fail(format($$select public.lead_stage('%s')$$, (select v from sh where k = 'L1')), 'a member of another team: not found', 'not found');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'L1')), 'nor change it', 'not found');
select test.login('ssh_tl2');
select test.must_fail(format($$select public.lead_stage('%s')$$, (select v from sh where k = 'L1')), 'the Team Lead of another team: not found', 'not found');
select test.login('ssh_dhb');
select test.must_fail(format($$select public.lead_stage('%s')$$, (select v from sh where k = 'L1')), 'a Department Head of another department: not found', 'not found');
select test.login('ssh_sup');
select test.must_fail(format($$select public.lead_stage_set('%s', 'CONTACTED')$$, (select v from sh where k = 'L1')), 'a Support member cannot change it', 'not found');
select test.must_fail($$select * from public.lead_stage_history$$, 'the history table is not readable directly', 'permission denied');
select test.must_fail($$update public.lead_stage_history set note = 'x'$$, 'and cannot be edited', 'permission denied');
select test.must_fail($$delete from public.lead_stage_history$$, 'or deleted', 'permission denied');
select test.must_fail(format($$update public.customers set sales_stage = 'CONTACTED' where id = '%s'$$, (select v from sh where k = 'L1')), 'the stage cannot be written straight into the lead', 'permission denied');
select test.check((select count(*) >= 8 from public.lead_lost_reasons), 'every signed-in employee can read the lost reasons');
reset role;
set role anon;
select test.must_fail($$select public.lead_stage('00000000-0000-0000-0000-000000000000')$$, 'signed out: refused', 'permission denied');
reset role;

\echo '--- 139. OK'
