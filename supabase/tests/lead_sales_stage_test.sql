-- =============================================================================
-- The 11-stage Sales pipeline (migration 20270617000100, docs/LEAD_SALES_STAGE.md): a new lead is NEW; handing it to someone makes it ASSIGNED; a person moves
-- a lead they own between stages (the lead status follows when it does not fit); WON cannot be set by hand and follows the customer; LOST needs a reason and can
-- be reopened; every change is in the history, the timeline and (manual) the audit log; nobody outside the lead's scope can read or change its stage; the existing
-- lead status flow still works. Runs after lead_sheet_upload_test.sql (the Wabastore Sales staff of the earlier suites).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
reset role;
\i supabase/migrations/20270617000100_lead_sales_stage.sql
\i supabase/migrations/20270617000100_lead_sales_stage.sql
\echo '--- sales stage'

select test.create_auth_user('lss_m1', 'lss.m1@amuwa.com', '{"full_name":"Stage Member One"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
select test.create_auth_user('lss_m2', 'lss.m2@amuwa.com', '{"full_name":"Stage Member Two"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
create temp table lss (k text primary key, v text);
create or replace function test.lss_stage(p_id uuid) returns text language sql stable security definer set search_path = '' as
  $$ select coalesce(sales_stage, 'NULL') from public.customers where id = p_id $$;
create or replace function test.lss_status(p_id uuid) returns text language sql stable security definer set search_path = '' as
  $$ select lead_status from public.customers where id = p_id $$;
create or replace function test.lss_life(p_id uuid) returns text language sql stable security definer set search_path = '' as
  $$ select lifecycle_stage from public.customers where id = p_id $$;
create or replace function test.lss_hist(p_id uuid) returns bigint language sql stable security definer set search_path = '' as
  $$ select count(*) from public.lead_stage_history where customer_id = p_id $$;
create or replace function test.lss_id() returns uuid language sql stable as $$ select v::uuid from lss where k = 'lead' $$;
grant execute on function test.lss_stage(uuid), test.lss_status(uuid), test.lss_life(uuid), test.lss_hist(uuid), test.lss_id() to authenticated;
grant all on lss to authenticated;

-- ---------------------------------------------------------------- a new lead
set role authenticated;
select test.login('lss_m1');
insert into lss select 'lead', create_lead('{"name":"Stage Lead","company":"Stage Lead Co","phone":"9721300001","leadSource":"Referral"}', array['AI_CALLING'])::text;
select test.check(test.lss_stage(test.lss_id()) = 'NEW' and test.lss_hist(test.lss_id()) = 0, 'a new lead is at NEW (no history row is written for the first stage)');
select test.check((lead_sales_stage_get(test.lss_id()) ->> 'stage') = 'NEW' and (lead_sales_stage_get(test.lss_id()) ->> 'canChange')::boolean, 'the owner reads the stage and may change it');

-- ---------------------------------------------------------------- handing it over makes it ASSIGNED
select test.login('th_wab');
update customers set owner_id = test.id('lss_m2') where id = test.lss_id();
select test.check(test.lss_stage(test.lss_id()) = 'ASSIGNED', 'giving the lead to another employee makes it ASSIGNED (set by the trigger)');
reset role;
select test.check((select source from public.lead_stage_history where customer_id = test.lss_id()) = 'AUTO', 'and that history row is marked AUTO');

-- ---------------------------------------------------------------- who may change it
set role authenticated;
select test.login('lss_m1');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'CONTACTED', null)$$, 'the previous owner (no longer in scope) cannot change the stage', 'Customer not found');
select test.must_fail($$select lead_sales_stage_get(test.lss_id())$$, 'nor read it', 'Customer not found');
select test.login('sup_plain');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'CONTACTED', null)$$, 'a Support member cannot change it', 'Customer not found');
select test.must_fail($$select lead_sales_stage_get(test.lss_id())$$, 'nor read it', 'Customer not found');
select test.must_fail($$select * from lead_stage_history$$, 'the history table cannot be read directly', 'permission denied');
select test.login('lss_m2');

-- ---------------------------------------------------------------- moving between stages
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'WON', 'x')$$, 'WON cannot be set by hand', 'cannot be set by hand');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'SOMETHING', null)$$, 'an unknown stage is refused', 'Choose a stage');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'LOST', null)$$, 'LOST needs a reason', 'reason this lead was lost');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'LOST', 'ab')$$, 'a one-word reason is not enough', 'reason this lead was lost');
select test.check((set_lead_sales_stage(test.lss_id(), 'CONTACTED', null) ->> 'changed')::boolean, 'moving to CONTACTED changes it');
select test.check(test.lss_stage(test.lss_id()) = 'CONTACTED' and test.lss_status(test.lss_id()) = 'CONTACTED', 'CONTACTED: the lead status follows (CONTACTED)');
select test.check(not (set_lead_sales_stage(test.lss_id(), 'CONTACTED', null) ->> 'changed')::boolean, 'the same stage again changes nothing');
select set_lead_sales_stage(test.lss_id(), 'PITCH_IN_PROGRESS', 'Sent the AI Calling pitch');
select test.check(test.lss_stage(test.lss_id()) = 'PITCH_IN_PROGRESS' and test.lss_status(test.lss_id()) = 'CONTACTED', 'PITCH IN PROGRESS fits the status CONTACTED, which stays');
select update_lead(test.lss_id(), '{"leadStatus":"INTERESTED"}');
select test.check(test.lss_stage(test.lss_id()) = 'PITCH_IN_PROGRESS' and test.lss_status(test.lss_id()) = 'INTERESTED', 'the existing status change (INTERESTED) keeps a stage that still fits');
select set_lead_sales_stage(test.lss_id(), 'DEMO_SCHEDULED', null);
select set_lead_sales_stage(test.lss_id(), 'DEMO_COMPLETED', null);
select set_lead_sales_stage(test.lss_id(), 'QUOTATION_SENT', null);
select update_lead(test.lss_id(), '{"leadStatus":"READY_TO_BUY"}');
select test.check(test.lss_stage(test.lss_id()) = 'QUOTATION_SENT', 'QUOTATION SENT also fits READY_TO_BUY');
select set_lead_sales_stage(test.lss_id(), 'NEGOTIATION', 'Asked for a discount');
select test.check(test.lss_stage(test.lss_id()) = 'NEGOTIATION' and test.lss_status(test.lss_id()) = 'READY_TO_BUY', 'NEGOTIATION keeps READY_TO_BUY');
select set_lead_sales_stage(test.lss_id(), 'INTERESTED', null);
select update_lead(test.lss_id(), '{"leadStatus":"CONTACTED"}');
select test.check(test.lss_stage(test.lss_id()) = 'CONTACTED', 'a status the stage does not fit moves the stage with it (INTERESTED -> CONTACTED status gives CONTACTED)');
select test.check(jsonb_array_length(lead_sales_stage_get(test.lss_id()) -> 'history') = 9, 'every change is in the history');
select test.check((lead_sales_stage_get(test.lss_id()) -> 'history' -> 0 ->> 'source') = 'AUTO' and (lead_sales_stage_get(test.lss_id()) -> 'history' -> 0 ->> 'to') = 'CONTACTED', 'the newest entry is the automatic one');
select test.check((select count(*) from customer_activities where customer_id = test.lss_id() and type = 'STAGE_CHANGED') = 7 and
  (select note from customer_activities where customer_id = test.lss_id() and type = 'STAGE_CHANGED' and note like '%Negotiation%Asked%' limit 1) is not null, 'a manual move is on the timeline with its reason (the 2 automatic ones are not, their status change already is)');
select test.check((lead_sales_stage_get(test.lss_id()) -> 'history' -> 6 ->> 'by') = 'Stage Member Two' and (lead_sales_stage_get(test.lss_id()) -> 'history' -> 6 ->> 'source') = 'MANUAL', 'a manual change records who made it');
reset role;
select test.check((select count(*) from public.audit_logs where action = 'LEAD_STAGE_CHANGED' and entity_id = test.lss_id()) >= 7, 'manual changes are audited');

-- ---------------------------------------------------------------- LOST, with a reason, and reopened
set role authenticated;
select test.login('lss_m2');
select set_lead_sales_stage(test.lss_id(), 'LOST', 'Chose a competitor on price');
select test.check(test.lss_stage(test.lss_id()) = 'LOST' and test.lss_life(test.lss_id()) = 'LOST' and (lead_sales_stage_get(test.lss_id()) ->> 'lossReason') = 'Chose a competitor on price',
  'LOST with a reason: the lead is Lost and the reason is kept');
select test.check((lead_sales_stage_get(test.lss_id()) ->> 'canChange')::boolean, 'a lost lead can be reopened');
select set_lead_sales_stage(test.lss_id(), 'CONTACTED', 'Customer came back');
select test.check(test.lss_stage(test.lss_id()) = 'CONTACTED' and test.lss_life(test.lss_id()) = 'LEAD' and (lead_sales_stage_get(test.lss_id()) ->> 'lossReason') is null, 'reopened: a lead again, the loss reason cleared (the history keeps it)');
select test.check((select count(*) from jsonb_array_elements(lead_sales_stage_get(test.lss_id()) -> 'history') h where h ->> 'reason' = 'Chose a competitor on price') = 1, 'the loss reason stays in the history');

-- ---------------------------------------------------------------- past the lead stage: the payment flow decides
select update_lead(test.lss_id(), '{"leadStatus":"INTERESTED"}');
select move_customer_to_potential(test.lss_id(), 15000, (current_date + 7));
select test.check(test.lss_stage(test.lss_id()) = 'NEGOTIATION' and test.lss_life(test.lss_id()) = 'POTENTIAL', 'Potential (payment expected): NEGOTIATION, set by the trigger');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'CONTACTED', null)$$, 'a customer past the lead stage cannot be moved by hand', 'past the lead stage');
select test.check(not (lead_sales_stage_get(test.lss_id()) ->> 'canChange')::boolean, 'and the screen is told so');
reset role;
update public.customers set lifecycle_stage = 'CUSTOMER' where id = test.lss_id();
select test.check(test.lss_stage(test.lss_id()) = 'WON', 'when the customer is created after Accounts verified the payment, the stage is WON (set by the trigger)');
set role authenticated;
select test.login('lss_m2');
select test.must_fail($$select set_lead_sales_stage(test.lss_id(), 'LOST', 'Changed my mind')$$, 'a won customer cannot be marked lost here', 'past the lead stage');

-- ---------------------------------------------------------------- rows made before the migration
reset role;
update public.customers set sales_stage = null where id = test.lss_id();
select test.check(test.lss_stage(test.lss_id()) = 'NULL', 'fixture: a customer from before the migration has no stored stage');
set role authenticated;
select test.login('lss_m2');
select test.check((lead_sales_stage_get(test.lss_id()) ->> 'stage') = 'WON', 'its stage is worked out from lifecycle and lead status when read');
\echo '   ok'
