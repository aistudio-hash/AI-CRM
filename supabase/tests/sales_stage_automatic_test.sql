-- =============================================================================
-- Sales pipeline (migration 20270710000100): the sales stage follows a demo, a quotation and a negotiation. Forward only, never Won or Lost, never while the
-- lead is with Accounts, and never in the way of the booking, the quotation or the client's answer.
-- Synthetic department "ssa-a": Sales team "Sales One" (tl Team Lead; m1 member; ba Business Associate). Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 164. Sales stages that move by themselves'
reset role;
-- an earlier test runs 20270529000100 again, which puts the older history function back
\i supabase/migrations/20270710000100_sales_stage_automatic.sql
\i supabase/migrations/20270710000100_sales_stage_automatic.sql

set session_replication_role = replica;
delete from crocodial_crm_lead_links where external_lead_id = 990164;
delete from quotation_negotiations n where n.quotation_no like 'SSA-%';
delete from quotation_proposals p where p.quotation_no like 'SSA-%';
delete from ba_quotations q where q.quotation_no like 'SSA-%';
set session_replication_role = origin;
delete from customers where department_id in (select id from departments where slug like 'ssa-%') or name like 'SSA %';
delete from department_function_owner where department_id in (select id from departments where slug like 'ssa-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'ssa-%');
delete from auth.users where email like 'ssa.%@example.com';
delete from test.users where name like 'ssa\_%';
delete from teams where department_id in (select id from departments where slug like 'ssa-%');
delete from departments where slug like 'ssa-%';
insert into departments (slug, name) values ('ssa-a', 'SSA Alpha');
insert into teams (department_id, name, division) select id, 'Sales One', 'SALES'::team_division from departments where slug = 'ssa-a';

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.ssaman(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ssa.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SSA ' || substr(p_name, 5)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ssa-a', 'Sales One'))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.ssaman('ssa_tl', 'TEAM_HEAD');
select test.service(); select test.ssaman('ssa_m1', 'TEAM_MEMBER');
select test.service(); select test.ssaman('ssa_ba', 'TEAM_MEMBER');
reset role;
select set_config('request.jwt.claims', '', false);

create or replace function test.ssa(p_name text) returns uuid language sql stable security definer as $$ select id from public.customers where name = 'SSA ' || p_name $$;
-- the stage as the lead page reads it, without a signed-in person
create or replace function test.ssast(p_name text) returns text language sql stable security definer as $$
  select private.sales_stage_of(c.lifecycle_stage, c.lead_status, c.sales_stage, p.role::text) from public.customers c join public.profiles p on p.id = c.owner_id where c.name = 'SSA ' || p_name $$;
create or replace function test.ssahist(p_name text) returns public.lead_stage_history language sql stable security definer as $$
  select h.* from public.lead_stage_history h where h.customer_id = test.ssa(p_name) order by h.changed_at desc, h.ctid desc limit 1 $$;
-- a lead of m1, with the Business Associate who gives its demos
create or replace function test.ssalead(p_name text, p_status text default 'NEW', p_lifecycle text default 'LEAD') returns uuid language plpgsql security definer as $$
declare v uuid;
begin
  insert into public.customers (owner_id, name, company, phone, lifecycle_stage, lead_status) values (test.id('ssa_m1'), 'SSA ' || p_name, 'SSA Co ' || p_name, '98765' || lpad((abs(hashtext(p_name)) % 100000)::text, 5, '0'), 'LEAD', p_status) returning id into v;
  if p_lifecycle <> 'LEAD' then update public.customers set lifecycle_stage = p_lifecycle where id = v; end if;
  insert into public.ba_contacts (lead_id, department_id, team_id, assigned_to) values (v, test.dept('ssa-a'), test.team('ssa-a', 'Sales One'), test.id('ssa_ba'));
  return v;
end $$;
create or replace function test.ssademo(p_name text, p_at interval default interval '2 days') returns uuid language sql security definer as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, created_by)
  select k.id, 'SSA demo', now() + p_at, now() + p_at + interval '30 minutes', 'ONLINE', test.id('ssa_ba'), test.id('ssa_ba') from public.ba_contacts k where k.lead_id = test.ssa(p_name) returning id $$;
create or replace function test.ssaquote(p_name text, p_no text, p_by_contact boolean default false) returns uuid language sql security definer as $$
  insert into public.ba_quotations (quotation_no, contact_id, customer_id, owner_id, created_by, items, status)
  select p_no, case when p_by_contact then k.id end, case when not p_by_contact then k.lead_id end, test.id('ssa_m1'), test.id('ssa_m1'), '[]'::jsonb, 'FINAL'
    from public.ba_contacts k where k.lead_id = test.ssa(p_name) returning id $$;
create or replace function test.ssaask(p_name text, p_no text) returns void language plpgsql security definer as $$
declare v uuid;
begin
  insert into public.quotation_proposals (quotation_no, quotation_id, customer_id, owner_id, token)
  select p_no, q.id, q.customer_id, q.owner_id, md5(p_no) || md5(p_no || 'x') from public.ba_quotations q where q.quotation_no = p_no returning id into v;
  insert into public.quotation_negotiations (proposal_id, quotation_no, status, requested_version) values (v, p_no, 'NEW_REQUEST', 1);
end $$;

\echo '   1. a lead from the first demo to the negotiation'
select test.ssalead('One');
select test.check(test.ssast('One') = 'ASSIGNED', 'a new lead is Assigned');
select test.login('ssa_m1');
create temp table ssa_d as select test.ssademo('One') as id;
select test.check(test.ssast('One') = 'DEMO_SCHEDULED' and (select lead_status = 'INTERESTED' and sales_stage = 'DEMO_SCHEDULED' from customers where id = test.ssa('One')), 'booking a demo moves it to Demo scheduled, and the status to Interested as a change by hand does');
select test.check((select h.from_stage = 'ASSIGNED' and h.source = 'AUTO' and h.note = 'Demo booked' and h.changed_by = test.id('ssa_m1') from test.ssahist('One') h), 'the history says from where, automatic, why, and whose action it followed');
select test.check((select count(*) = 1 from customer_activities where customer_id = test.ssa('One') and type = 'STAGE_CHANGED' and note = 'Stage: Assigned to Demo Scheduled · Demo booked')
  and (select count(*) = 1 from audit_logs where entity_id = test.ssa('One') and action = 'LEAD_STAGE_CHANGED' and metadata ->> 'to' = 'DEMO_SCHEDULED' and (metadata ->> 'automatic')::boolean), 'it is in the lead''s activities and the audit log, once');
update ba_demos set status = 'RESCHEDULED', starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = (select id from ssa_d);
select test.check(test.ssast('One') = 'DEMO_SCHEDULED' and (select count(*) = 1 from lead_stage_history where customer_id = test.ssa('One') and to_stage = 'DEMO_SCHEDULED'), 'a rescheduled demo changes nothing');
select test.login('ssa_ba');
update ba_demos set status = 'COMPLETED', ended_at = now() where id = (select id from ssa_d);
select test.check(test.ssast('One') = 'DEMO_COMPLETED', 'a completed demo reads as Demo completed, not as Negotiation');
select test.check((select lead_status = 'READY_TO_BUY' from customers where id = test.ssa('One')), 'the status still becomes Ready to buy, as before');
select test.check((select h.from_stage = 'DEMO_SCHEDULED' and h.note = 'Demo completed' and h.changed_by = test.id('ssa_ba') from test.ssahist('One') h)
  and not exists (select 1 from lead_stage_history where customer_id = test.ssa('One') and to_stage = 'NEGOTIATION'), 'one step in the history, and no Negotiation in between');
select test.login('ssa_m1');
select test.ssaquote('One', 'SSA-Q1');
select test.check(test.ssast('One') = 'DEMO_COMPLETED', 'a quotation that was not sent changes nothing');
update ba_quotations set status = 'SENT', sent_at = now() where quotation_no = 'SSA-Q1';
select test.check(test.ssast('One') = 'QUOTATION_SENT' and (select h.note = 'Quotation SSA-Q1 sent' from test.ssahist('One') h), 'sending it moves the lead to Quotation sent');
select test.ssademo('One', interval '5 days');
select test.check(test.ssast('One') = 'QUOTATION_SENT', 'a second demo does not take the lead back');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.ssaask('One', 'SSA-Q1');
select test.check(test.ssast('One') = 'NEGOTIATION' and (select h.note = 'The client asked for a change to quotation SSA-Q1' and h.changed_by is null from test.ssahist('One') h), 'the client asks for another price: Negotiation, with nobody of ours as the author');
update quotation_negotiations set status = 'COUNTER_SENT' where quotation_no = 'SSA-Q1';
update ba_quotations set status = 'ACCEPTED' where quotation_no = 'SSA-Q1';
select test.check(test.ssast('One') = 'NEGOTIATION' and (select lifecycle_stage = 'LEAD' from customers where id = test.ssa('One')), 'an accepted quotation is not Won: that still follows Accounts');

\echo '   2. a person has the last word, forward only'
select test.ssalead('Two', 'CONTACTED');
set role authenticated;
select test.login('ssa_m1');
select lead_stage_set(test.ssa('Two'), 'NEGOTIATION', null, 'they called about the price');
reset role;
select test.ssademo('Two');
select test.check(test.ssast('Two') = 'NEGOTIATION', 'a demo does not take back what Sales set further on');
select test.ssaquote('Two', 'SSA-Q2', true);
update ba_quotations set status = 'SENT' where quotation_no = 'SSA-Q2';
select test.check(test.ssast('Two') = 'NEGOTIATION', 'nor does a quotation');
set role authenticated;
select lead_stage_set(test.ssa('Two'), 'CONTACTED', null, 'started again');
select test.check(test.ssast('Two') = 'CONTACTED', 'Sales can still move it back by hand');
reset role;
select test.check((select h.source = 'SALES' and h.note = 'started again' from test.ssahist('Two') h), 'and that is recorded as their change');

\echo '   3. a quotation with no demo, found through the Business Associate''s client'
select test.ssalead('Three');
select test.ssaquote('Three', 'SSA-Q3', true);
update ba_quotations set status = 'SENT' where quotation_no = 'SSA-Q3';
select test.check(test.ssast('Three') = 'QUOTATION_SENT' and (select lead_status = 'INTERESTED' from customers where id = test.ssa('Three')), 'a quotation sent straight away: Quotation sent');
select test.check((select count(*) = 1 from lead_stage_history where customer_id = test.ssa('Three') and to_stage <> 'ASSIGNED'), 'in one step');

\echo '   4. the demo is off'
select test.ssalead('Four');
create temp table ssa_d4 as select test.ssademo('Four') as id;
update ba_demos set status = 'CANCELLED' where id = (select id from ssa_d4);
select test.check(test.ssast('Four') = 'INTERESTED' and (select h.note = 'Demo cancelled' and h.from_stage = 'DEMO_SCHEDULED' from test.ssahist('Four') h), 'a cancelled demo: no longer Demo scheduled, back to Interested');
create temp table ssa_d5 as select test.ssademo('Four', interval '1 day') as id;
select test.ssademo('Four', interval '3 days');
update ba_demos set status = 'CANCELLED', no_show = 'CLIENT' where id = (select id from ssa_d5);
select test.check(test.ssast('Four') = 'DEMO_SCHEDULED', 'another demo is still coming up: it stays Demo scheduled');
update ba_demos set status = 'CANCELLED', no_show = 'CLIENT' where contact_id = (select id from ba_contacts where lead_id = test.ssa('Four')) and status = 'SCHEDULED';
select test.check(test.ssast('Four') = 'INTERESTED' and (select h.note = 'The client did not join the demo' from test.ssahist('Four') h), 'the client did not join the last one: back to Interested, with the reason');
select test.ssaquote('Four', 'SSA-Q4');
update ba_quotations set status = 'SENT' where quotation_no = 'SSA-Q4';
create temp table ssa_d6 as select test.ssademo('Four') as id;
update ba_demos set status = 'CANCELLED' where id = (select id from ssa_d6);
select test.check(test.ssast('Four') = 'QUOTATION_SENT', 'a cancelled demo takes nothing back from a lead that is further on');

\echo '   5. where it does nothing'
select test.ssalead('Potential');
update customers set lifecycle_stage = 'POTENTIAL', lead_status = 'READY_TO_BUY', deal_amount = 5000, payment_due_date = current_date + 5 where id = test.ssa('Potential');
select test.ssademo('Potential');
select test.check(test.ssast('Potential') = 'NEGOTIATION', 'a potential customer reads as Negotiation and stays there');
set role authenticated;
select test.login('ssa_m1');
select lead_stage_set(test.ssa('Potential'), 'DEMO_COMPLETED');
reset role;
select test.ssaquote('Potential', 'SSA-Q5');
update ba_quotations set status = 'SENT' where quotation_no = 'SSA-Q5';
select test.check(test.ssast('Potential') = 'QUOTATION_SENT' and (select lead_status = 'READY_TO_BUY' and lifecycle_stage = 'POTENTIAL' and deal_amount = 5000 from customers where id = test.ssa('Potential')), 'one that Sales placed earlier moves on; its status, amount and place are untouched');
select test.ssalead('Accounts', 'INTERESTED');
update customers set payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' where id = test.ssa('Accounts');
select test.ssademo('Accounts');
select test.check((select sales_stage is null from customers where id = test.ssa('Accounts')), 'with Accounts for payment confirmation: nothing changes');
select test.ssalead('Lost');
set role authenticated;
select lead_stage_set(test.ssa('Lost'), 'LOST', 'NOT_NOW');
reset role;
select test.ssademo('Lost');
select test.check(test.ssast('Lost') = 'LOST', 'a lost lead stays lost: a person reopens it and says why');
select test.ssalead('Won');
update customers set lifecycle_stage = 'ONBOARDING' where id = test.ssa('Won');
select test.ssaquote('Won', 'SSA-Q6');
update ba_quotations set status = 'SENT' where quotation_no = 'SSA-Q6';
select test.check(test.ssast('Won') = 'WON' and (select sales_stage is null from customers where id = test.ssa('Won')), 'a quotation for a customer changes no stage');

\echo '   6. it never stops the demo, and the Crocodial sync does not take it for an edit'
select test.ssalead('Broken');
create or replace function test.ssa_break() returns trigger language plpgsql as $$ begin if new.name = 'SSA Broken' and new.sales_stage is not null then raise exception 'VALIDATION_ERROR: broken on purpose'; end if; return new; end $$;
drop trigger if exists ssa_break on public.customers;
create trigger ssa_break before update on public.customers for each row execute function test.ssa_break();
select test.ssademo('Broken');
select test.check(exists (select 1 from ba_demos d join ba_contacts k on k.id = d.contact_id where k.lead_id = test.ssa('Broken')), 'the lead cannot be updated: the demo is booked all the same');
select test.check((select count(*) = 1 from audit_logs where entity_id = test.ssa('Broken') and action = 'LEAD_STAGE_AUTO_FAILED' and metadata ->> 'error' like '%broken on purpose%'), 'and the reason is in the audit log');
drop trigger ssa_break on public.customers;
drop function test.ssa_break();
select test.ssalead('Croc');
set session_replication_role = replica;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status, last_applied_at) values (gen_random_uuid(), 990164, test.ssa('Croc'), 'LINKED', (select updated_at from customers where id = test.ssa('Croc')));
set session_replication_role = origin;
select pg_sleep(2.1);
select test.ssademo('Croc');
select test.check((select k.last_applied_at = c.updated_at and c.sales_stage = 'DEMO_SCHEDULED' from crocodial_crm_lead_links k join customers c on c.id = k.customer_id where k.external_lead_id = 990164), 'the sync still sees no edit by a person after the stage moved');
update crocodial_crm_lead_links set last_applied_at = last_applied_at - interval '1 hour' where external_lead_id = 990164;
create temp table ssa_k as select last_applied_at as at from crocodial_crm_lead_links where external_lead_id = 990164;
update ba_demos set status = 'COMPLETED' where contact_id = (select id from ba_contacts where lead_id = test.ssa('Croc'));
select test.check((select k.last_applied_at = x.at from crocodial_crm_lead_links k, ssa_k x where k.external_lead_id = 990164), 'and an edit somebody did make stays an edit');
delete from crocodial_crm_lead_links where external_lead_id = 990164;
drop table ssa_k;

\echo '   7. nobody can call it, or write the stage, directly'
set role authenticated;
select test.login('ssa_m1');
select test.must_fail(format($$select private.sales_stage_auto('%s', 'NEGOTIATION', 'x')$$, test.ssa('Four')), 'the function is not open to a signed-in person', 'permission denied');
select test.must_fail(format($$update public.customers set sales_stage = 'NEGOTIATION' where id = '%s'$$, test.ssa('Four')), 'nor the column', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select private.sales_stage_auto('00000000-0000-0000-0000-000000000000', 'NEGOTIATION', 'x')$$, 'nor to anon', 'permission denied');
reset role;
drop table ssa_d, ssa_d4, ssa_d5, ssa_d6;
select set_config('request.jwt.claims', '', false);
\echo '--- 164. OK'
