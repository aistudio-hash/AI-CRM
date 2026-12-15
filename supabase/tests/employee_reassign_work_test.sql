-- =============================================================================
-- Employee transfer, part 3: "Reassign work" (migration 20270504000200_employee_reassign_work): Managing Director (Super Admin) only.
-- Synthetic departments rw-a (Support and Sales teams) and rw-b (Support), people rl1/rl2 (Support Team Leads), rm1/rm2 (members of rl1), rm3 (member of rl2),
-- rv1/rv2 (Meta verifiers), rs1/rs2 (Sales members of one team, one Team Lead rsl), rdh (Department Head of rw-a), rbm/rbl in rw-b.
-- Every call is made as the signed-in person. Nothing is sent: notifications are rows.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- employee transfer, part 3: reassign work (Super Admin)'
reset role;
\i supabase/migrations/20270503000200_employee_transfer.sql
\i supabase/migrations/20270504000200_employee_reassign_work.sql
\i supabase/migrations/20270504000200_employee_reassign_work.sql

drop trigger if exists rw_boom on public.support_tickets;
delete from public.reassignment_queue where label like 'RW %' or label like 'RWT-%';
delete from public.support_tickets where subject like 'RW %';
delete from public.customers where name like 'RW %';
delete from auth.users where email like 'rw.%@example.com';
delete from test.users where name like 'rw\_%';
delete from teams where department_id in (select id from departments where slug like 'rw-%');
delete from departments where slug like 'rw-%';
insert into departments (slug, name) values ('rw-a', 'RW Alpha'), ('rw-b', 'RW Beta');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug like 'rw-%';
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug = 'rw-a';

create or replace function test.rw_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.rwmk(p_name text, p_role text, p_dept text, p_team text default 'Support', p_by text default 'sa') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'rw.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'RW ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id(p_by), 'provisioned_role', p_role,
      'provisioned_department_id', test.dept(p_dept), 'provisioned_team_id', case when p_team is null then null else test.team(p_dept, p_team) end)))
$$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   people'
select test.rw_service(); select test.rwmk('rw_dh', 'DEPARTMENT_HEAD', 'rw-a', null);
select test.rw_service(); select test.rwmk('rw_l1', 'TEAM_HEAD', 'rw-a');
select test.rw_service(); select test.rwmk('rw_l2', 'TEAM_HEAD', 'rw-a');
select test.rw_service(); select test.rwmk('rw_m1', 'TEAM_MEMBER', 'rw-a', 'Support', 'rw_l1');
select test.rw_service(); select test.rwmk('rw_m2', 'TEAM_MEMBER', 'rw-a', 'Support', 'rw_l1');
select test.rw_service(); select test.rwmk('rw_m3', 'TEAM_MEMBER', 'rw-a', 'Support', 'rw_l2');
select test.rw_service(); select test.rwmk('rw_v1', 'TEAM_MEMBER', 'rw-a');
select test.rw_service(); select test.rwmk('rw_v2', 'TEAM_MEMBER', 'rw-a');
select test.rw_service(); select test.rwmk('rw_sl', 'TEAM_HEAD', 'rw-a', 'Sales');
select test.rw_service(); select test.rwmk('rw_s1', 'TEAM_MEMBER', 'rw-a', 'Sales', 'rw_sl');
select test.rw_service(); select test.rwmk('rw_s2', 'TEAM_MEMBER', 'rw-a', 'Sales', 'rw_sl');
select test.rw_service(); select test.rwmk('rw_bl', 'TEAM_HEAD', 'rw-b');
select test.rw_service(); select test.rwmk('rw_bm', 'TEAM_MEMBER', 'rw-b', 'Support', 'rw_bl');
update profiles set is_meta_verifier = true where id in (test.id('rw_v1'), test.id('rw_v2'));
select test.check((select count(*) = 13 from profiles where email like 'rw.%@example.com' and status = 'ACTIVE'), 'the RW people exist');
select test.check((select manager_id = test.id('rw_l1') from profiles where id = test.id('rw_m1')) and (select manager_id = test.id('rw_sl') from profiles where id = test.id('rw_s1')), 'members belong to the lead who added them');

-- a client handed to a Support member (and lead); a customer a Sales member owns; a ticket
create or replace function test.rwcust(p_company text, p_member text, p_lead text) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_owner uuid := test.id(p_member);
  v_team uuid := (select team_id from public.profiles where id = test.id(p_member));
  v_dept uuid := (select department_id from public.profiles where id = test.id(p_member));
begin
  insert into public.customers (owner_id, name, company, phone, lifecycle_stage, department_id, team_id)
  values (v_owner, 'RW ' || p_company, 'RW ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'LEAD', v_dept, v_team) returning id into v_id;
  insert into public.customer_services (customer_id, service_code) values (v_id, 'WHATSAPP_API');
  update public.customers set lifecycle_stage = 'ONBOARDING' where id = v_id;
  insert into public.customer_onboarding (customer_id) values (v_id) on conflict do nothing;
  update public.customer_onboarding set forwarded_to_support_at = now(), accounts_confirmed_at = now(), handover_stage = 'TEAM_MEMBER', team_member_id = v_owner, team_lead_id = test.id(p_lead),
         meta_verifier_id = null where customer_id = v_id;
  return v_id;
end $$;
create or replace function test.rwowned(p_name text, p_owner text) returns uuid language sql security definer set search_path = '' as $$
  insert into public.customers (owner_id, name, company, phone, lifecycle_stage)
  values (test.id(p_owner), 'RW ' || p_name, 'RW ' || p_name, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'CUSTOMER') returning id $$;
create or replace function test.rwticket(p_subject text, p_cust uuid, p_assignee text, p_status text default 'OPEN') returns uuid language sql security definer set search_path = '' as $$
  insert into public.support_tickets (customer_id, department_id, team_id, subject, priority, assignee_id, created_by, status)
  select p_cust, p.department_id, p.team_id, 'RW ' || p_subject, 'LOW', p.id, test.id('sa'), p_status from public.profiles p where p.id = test.id(p_assignee) returning id $$;
grant execute on all functions in schema test to anon, authenticated;
create temp table rw (name text primary key, id uuid);
grant all on rw to authenticated, service_role;
insert into rw select 'c1', test.rwcust('One', 'rw_m1', 'rw_l1');
insert into rw select 'c2', test.rwcust('Two', 'rw_m1', 'rw_l1');
insert into rw select 'c3', test.rwcust('Three', 'rw_m3', 'rw_l2');
insert into rw select 'c4', test.rwcust('Four', 'rw_m3', 'rw_l2');
insert into rw select 'o1', test.rwowned('Owned one', 'rw_s1');
insert into rw select 'o2', test.rwowned('Owned two', 'rw_s1');
update customer_onboarding set meta_verifier_id = null where customer_id in (select id from rw where name like 'c%');
update customer_onboarding set meta_verifier_id = test.id('rw_v1') where customer_id = (select id from rw where name = 'c3');
insert into rw select 't1', test.rwticket('ticket one', (select id from rw where name = 'c1'), 'rw_m1');
insert into rw select 't2', test.rwticket('ticket two', (select id from rw where name = 'c2'), 'rw_m1', 'IN_PROGRESS');
insert into rw select 't3', test.rwticket('ticket done', (select id from rw where name = 'c2'), 'rw_m1', 'CLOSED');
insert into rw select 't4', test.rwticket('ticket three', (select id from rw where name = 'c3'), 'rw_m3');
update customers set acquisition_department_id = test.dept('rw-a') where name like 'RW %';
create temp table rw_before as select c.id, c.team_id, c.department_id, c.acquisition_department_id from customers c where c.name like 'RW %';
grant all on rw_before to authenticated;
select test.check((select count(*) = 6 from customers where name like 'RW %'), 'fixture: six customers');

set role authenticated;
-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   who may call it: the Super Admin only'
select test.login('rw_dh');
select test.must_fail(format($$select employee_reassign_work_impact('%s')$$, test.id('rw_m1')), 'a Department Head cannot read the work summary', 'Managing Director');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, '%s', 'reason here', true)$$, test.id('rw_m1'), test.id('rw_m2'), test.id('rw_m2')), 'a Department Head cannot reassign', 'Managing Director');
select test.login('rw_l1');
select test.must_fail(format($$select employee_reassign_work('%s', null, null, null, null, null, 'reason here', true)$$, test.id('rw_m1')), 'a Team Lead cannot reassign', 'Managing Director');
select test.login('rw_m1');
select test.must_fail(format($$select employee_reassign_work('%s', null, null, null, null, null, 'reason here', true)$$, test.id('rw_m1')), 'a Team Member cannot reassign their own work', 'Managing Director');
reset role;
select test.check((select count(*) = 2 from customer_onboarding where team_member_id = test.id('rw_m1')) and (select count(*) = 2 from support_tickets where assignee_id = test.id('rw_m1') and status in ('OPEN', 'IN_PROGRESS')), 'the refused calls changed nothing');

set role authenticated;
select test.login('sa');
\echo '   the summary'
select test.check((employee_reassign_work_impact(test.id('rw_m1')) -> 'counts' ->> 'customersAsMember')::int = 2 and (employee_reassign_work_impact(test.id('rw_m1')) -> 'counts' ->> 'openTickets')::int = 2,
  'rw_m1: two customers and two open tickets (the closed ticket is not counted)');
select test.check((select array_agg(c ->> 'name') = array['RW m2'] from jsonb_array_elements(employee_reassign_work_impact(test.id('rw_m1')) -> 'candidates') c), 'the only candidate is m2: same team, same Team Lead (as in the offboarding)');
select test.check((employee_reassign_work_impact(test.id('rw_m1')) -> 'items' -> 'customersAsMember') @> '[{"label": "RW One"}]'::jsonb, 'the summary names the customers');
select test.check((employee_reassign_work_impact(test.id('rw_s1')) -> 'counts' ->> 'customersOwned')::int = 2, 'rw_s1 owns two customers');
select test.check((employee_transfer_impact(test.id('rw_m1')) ->> 'blocksTransfer')::boolean, 'part 1 still says the transfer is blocked');
select test.must_fail(format($$select employee_reassign_work_impact('%s')$$, test.id('sa')), 'the Super Admin account has no work to reassign', 'NOT_FOUND');

\echo '   refusals change nothing'
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, '%s', 'reason here', false)$$, test.id('rw_m1'), test.id('rw_m2'), test.id('rw_m2')), 'no confirmation, no reassignment', 'Confirm');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, '%s', 'x', true)$$, test.id('rw_m1'), test.id('rw_m2'), test.id('rw_m2')), 'a reason is mandatory', 'reason');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, '%s', '   ', true)$$, test.id('rw_m1'), test.id('rw_m2'), test.id('rw_m2')), 'a blank reason is no reason', 'reason');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, null, 'reason here', true)$$, test.id('rw_m1'), test.id('rw_bm')), 'a colleague of another department is refused', 'Choose an active colleague');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, null, 'reason here', true)$$, test.id('rw_m1'), test.id('rw_m3')), 'a member under another Team Lead is refused', 'Choose an active colleague');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, null, 'reason here', true)$$, test.id('rw_m1'), test.id('rw_m1')), 'the person cannot take their own work', 'Choose an active colleague');
select test.must_fail(format($$select employee_reassign_work('%s', null, null, null, null, null, 'reason here', true)$$, test.id('sa')), 'the Super Admin account is not reassigned', 'NOT_FOUND');
select test.must_fail(format($$select employee_reassign_work('%s', null, null, null, null, null, 'reason here', true)$$, gen_random_uuid()), 'an unknown person', 'NOT_FOUND');
reset role;
select test.check((select count(*) = 2 from customer_onboarding where team_member_id = test.id('rw_m1')) and (select count(*) = 2 from support_tickets where assignee_id = test.id('rw_m1') and status in ('OPEN', 'IN_PROGRESS'))
  and (select count(*) = 0 from reassignment_queue where label like 'RW %' and resolved_at is null), 'the refusals moved nothing and queued nothing');
set role authenticated;
select test.login('sa');

\echo '   a Support Team Member: customers and tickets move to the chosen colleague'
select test.check((employee_reassign_work(test.id('rw_m1'), test.id('rw_m2'), null, null, test.id('rw_m2'), test.id('rw_m2'), 'Moving to another department', true) -> 'moved' ->> 'member')::int = 2, 'two customers moved to m2');
reset role;
select test.check((select count(*) = 2 from customer_onboarding where team_member_id = test.id('rw_m2') and customer_id in (select id from rw where name in ('c1', 'c2'))), 'the customers belong to m2 now');
select test.check((select count(*) = 0 from support_tickets where assignee_id = test.id('rw_m1') and status in ('OPEN', 'IN_PROGRESS')) and (select count(*) = 2 from support_tickets where assignee_id = test.id('rw_m2') and subject like 'RW ticket%'), 'the two open tickets went to m2');
select test.check((select assignee_id = test.id('rw_m1') from support_tickets where id = (select id from rw where name = 't3')), 'a closed ticket is left as it was (history)');
select test.check((select count(*) = 2 from support_ticket_updates where kind = 'ASSIGNED' and assignee_id = test.id('rw_m2') and ticket_id in (select id from rw where name in ('t1', 't2'))), 'each ticket records the assignment');
select test.check((select count(*) = 2 from audit_logs where action = 'TICKET_ASSIGNED' and entity_id in (select id from rw where name in ('t1', 't2'))), 'and the audit log');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_WORK_REASSIGNED' and entity_id = test.id('rw_m1') and metadata ->> 'reason' = 'Moving to another department'), 'one audit row for the reassignment with the reason');
select test.check((select count(*) = 2 from notifications where recipient_id = test.id('rw_m2') and type = 'HANDOVER_TO_TEAM_MEMBER') and (select count(*) = 2 from notifications where recipient_id = test.id('rw_m2') and type = 'TICKET_ASSIGNED'), 'm2 is told');
select test.check((select count(*) >= 2 from customer_activities where customer_id in (select id from rw where name in ('c1', 'c2')) and type = 'ASSIGNED_TO_TEAM_MEMBER'), 'each customer''s timeline says who handed it to whom');
select test.check((select bool_and(c.team_id = b.team_id and c.department_id = b.department_id and c.acquisition_department_id is not distinct from b.acquisition_department_id) from customers c join rw_before b on b.id = c.id),
  'no customer changed team, department or revenue attribution');
select test.check((select count(*) = 0 from reassignment_queue where label like 'RW %' and resolved_at is null), 'nothing waits in the queue');
set role authenticated;
select test.login('sa');
select test.check((employee_reassign_work_impact(test.id('rw_m1')) -> 'counts' ->> 'customersAsMember')::int = 0 and (employee_reassign_work_impact(test.id('rw_m1')) -> 'counts' ->> 'openTickets')::int = 0, 'the summary now shows nothing held');
select test.check((employee_reassign_work(test.id('rw_m1'), test.id('rw_m2'), null, null, test.id('rw_m2'), test.id('rw_m2'), 'Again', true) ->> 'queued')::int = 0 and (employee_reassign_work(test.id('rw_m1'), test.id('rw_m2'), null, null, test.id('rw_m2'), test.id('rw_m2'), 'Again', true) -> 'moved' ->> 'member')::int = 0, 'repeating it moves and queues nothing (safe to retry)');
select test.check(not (employee_transfer_impact(test.id('rw_m1')) ->> 'blocksTransfer')::boolean, 'part 1 no longer blocks the transfer of m1');
select test.check((public.employee_transfer_preview(test.id('rw_m1'), 'TEAM_MEMBER', test.dept('rw-b'), test.team('rw-b', 'Support'), test.id('rw_bl'), null, null, null, null, null) ->> 'ok')::boolean,
  'and the transfer of m1 to another department now previews as ok');

\echo '   a colleague is not enough: nobody chosen, or nobody who can take it, means the queue; the items stay with the person'
select test.check((employee_reassign_work_impact(test.id('rw_m3')) -> 'candidates') = '[]'::jsonb, 'm3 has no colleague under the same Team Lead');
select test.check((employee_reassign_work(test.id('rw_m3'), null, null, null, null, null, 'Moving later', true) ->> 'queued')::int = 5, 'nothing chosen: all five items (two as member, two as owner, one ticket) are queued');
reset role;
select test.check((select count(*) = 2 from customer_onboarding where team_member_id = test.id('rw_m3')), 'the customers STAY with m3 until a manager resolves them');
select test.check((select count(*) = 2 from customers where owner_id = test.id('rw_m3') and name like 'RW %'), 'and so does their ownership');
select test.check((select count(*) = 1 from support_tickets where assignee_id = test.id('rw_m3') and status = 'OPEN'), 'the ticket stays with m3');
select test.check((select count(*) = 2 and bool_and(department_id = test.dept('rw-a')) from reassignment_queue where kind = 'CUSTOMER_MEMBER' and from_profile = test.id('rw_m3') and resolved_at is null), 'two CUSTOMER_MEMBER items for the department of the person');
select test.check((select count(*) = 1 from reassignment_queue where kind = 'TICKET' and from_profile = test.id('rw_m3') and resolved_at is null and reason like 'Transfer: Moving later%'), 'one TICKET item with the reason');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('rw_dh') and type = 'REASSIGNMENT_REQUIRED'), 'the Department Head is told');
set role authenticated;
select test.login('sa');
select test.check((employee_reassign_work(test.id('rw_m3'), null, null, null, null, null, 'Asked again', true) ->> 'queued')::int = 5, 'asking again does not duplicate the queue items');
reset role;
select test.check((select count(*) = 5 from reassignment_queue where from_profile = test.id('rw_m3') and resolved_at is null), 'still five queue items');
set role authenticated;
select test.login('sa');
select test.check((employee_transfer_impact(test.id('rw_m3')) ->> 'blocksTransfer')::boolean, 'a person with queued items is still blocked from transfer');

\echo '   the queue resolves the new kinds with the same rules'
select test.login('rw_dh');
select test.check((select count(*) = 5 from jsonb_array_elements(reassignment_queue_list()) q where q ->> 'from' = 'RW m3'), 'the Department Head sees the five items');
select test.must_fail(format($$select reassignment_resolve('%s', '%s')$$, (select q ->> 'id' from jsonb_array_elements(reassignment_queue_list()) q where q ->> 'kind' = 'TICKET' and q ->> 'from' = 'RW m3'), test.id('rw_bm')), 'a ticket cannot go to another department', 'Support colleague');
select test.must_fail(format($$select reassignment_resolve('%s', '%s')$$, (select q ->> 'id' from jsonb_array_elements(reassignment_queue_list()) q where q ->> 'kind' = 'TICKET' and q ->> 'from' = 'RW m3'), test.id('rw_s1')), 'nor to a Sales colleague', 'Support colleague');
select test.check((reassignment_resolve((select (q ->> 'id')::uuid from jsonb_array_elements(reassignment_queue_list()) q where q ->> 'kind' = 'TICKET' and q ->> 'from' = 'RW m3'), test.id('rw_m1')) ->> 'to')::uuid = test.id('rw_m1'), 'a ticket goes to a Support colleague of the department');
reset role;
select test.check((select assignee_id = test.id('rw_m1') from support_tickets where id = (select id from rw where name = 't4')), 'the ticket is m1''s now');
select test.check((select count(*) = 4 from reassignment_queue where from_profile = test.id('rw_m3') and resolved_at is null), 'four items are still waiting');
set role authenticated;
-- (the old kinds are resolved and audited in employee_offboarding_test.sql, which counts those audit rows: audit rows cannot be deleted, so this file resolves only the new kinds)

\echo '   owners: only to a colleague of the customer''s own team, and the customer does not move'
select test.login('sa');
select test.check((select array_agg(c ->> 'name') = array['RW s2'] from jsonb_array_elements(employee_reassign_work_impact(test.id('rw_s1')) -> 'candidates') c), 'the candidate for a Sales owner is the other member of the team');
select test.check((employee_reassign_work(test.id('rw_s1'), null, null, null, test.id('rw_s2'), null, 'Moving to another department', true) -> 'moved' ->> 'owner')::int = 2, 'both customers get a new owner');
reset role;
select test.check((select count(*) = 2 from customers where owner_id = test.id('rw_s2') and id in (select id from rw where name like 'o%')), 'rw_s2 owns them');
select test.check((select bool_and(c.team_id = b.team_id and c.department_id = b.department_id and c.acquisition_department_id is not distinct from b.acquisition_department_id) from customers c join rw_before b on b.id = c.id),
  'still no customer changed team, department or revenue attribution');
select test.check((select count(*) = 2 from customer_activities where type = 'OWNER_CHANGED' and customer_id in (select id from rw where name like 'o%')), 'the timeline records the change of owner');
select test.check((select count(*) = 2 from notifications where recipient_id = test.id('rw_s2') and type = 'REASSIGNED_TO_YOU'), 's2 is told');
-- an owner queued item resolved to a colleague of ANOTHER team is refused; of the same team is accepted
insert into reassignment_queue (kind, entity_id, department_id, team_id, from_profile, label, reason)
select 'CUSTOMER_OWNER', id, test.dept('rw-a'), (select team_id from customers where id = rw.id), test.id('rw_s1'), 'RW queued owner', 'test' from rw where name = 'o1';
insert into rw select 'q1', id from reassignment_queue where label = 'RW queued owner';
set role authenticated;
select test.login('rw_dh');
select test.must_fail(format($$select reassignment_resolve('%s', '%s')$$, (select id from rw where name = 'q1'), test.id('rw_m1')), 'an owner of another team is refused', 'own team');
select test.check((reassignment_resolve((select id from rw where name = 'q1'), test.id('rw_s1')) ->> 'to')::uuid = test.id('rw_s1'), 'an owner of the same team is accepted');
reset role;
select test.check((select owner_id = test.id('rw_s1') from customers where id = (select id from rw where name = 'o1')), 'and the customer has that owner');

\echo '   a Meta verifier'
select test.check((select count(*) = 1 from customer_onboarding where meta_verifier_id = test.id('rw_v1')), 'fixture: v1 verifies one customer');
set role authenticated;
select test.login('sa');
select test.check((select array_agg(c ->> 'name') = array['RW v2'] from jsonb_array_elements(employee_reassign_work_impact(test.id('rw_v1')) -> 'candidates') c), 'the candidate for a verifier is the other verifier covering the department');
select test.check((employee_reassign_work(test.id('rw_v1'), null, null, test.id('rw_v2'), null, null, 'Moving to another department', true) -> 'moved' ->> 'verifier')::int = 1, 'the verification moves');
reset role;
select test.check((select count(*) = 1 from customer_onboarding where meta_verifier_id = test.id('rw_v2')), 'v2 verifies it now');

\echo '   an item the chosen colleague cannot take is queued, not forced'
select test.check(private.work_item_apply('TICKET', (select id from rw where name = 't1'), test.id('rw_bm'), test.dept('rw-a'), test.id('sa'), 'RW m2') is not null, 'the item rule refuses a colleague of another department');
select test.check((select assignee_id = test.id('rw_m2') from support_tickets where id = (select id from rw where name = 't1')), 'and changed nothing');
select test.check(private.work_item_apply('TICKET', (select id from rw where name = 't3'), test.id('rw_m2'), test.dept('rw-a'), test.id('sa'), 'RW m1') = 'The ticket is no longer open.', 'a closed ticket is never reassigned');
select test.check(private.work_item_apply('CUSTOMER_OWNER', (select id from rw where name = 'o1'), test.id('rw_m1'), test.dept('rw-a'), test.id('sa'), 'RW s1') is not null, 'the owner rule refuses another team');

\echo '   all or nothing'
create or replace function test.rw_boom() returns trigger language plpgsql as $$ begin if new.subject = 'RW boom' then raise exception 'boom'; end if; return new; end $$;
insert into rw select 'c9', test.rwcust('Nine', 'rw_m2', 'rw_l1');
insert into rw select 't9', test.rwticket('boom', (select id from rw where name = 'c9'), 'rw_m2');
create trigger rw_boom before update on public.support_tickets for each row execute function test.rw_boom();
set role authenticated;
select test.login('sa');
select test.must_fail(format($$select employee_reassign_work('%s', '%s', null, null, null, '%s', 'Moving to another department', true)$$, test.id('rw_m2'), test.id('rw_m1'), test.id('rw_m1')), 'a failure part-way fails the whole call', 'boom');
reset role;
drop trigger rw_boom on public.support_tickets;
select test.check((select count(*) = 3 from customer_onboarding where team_member_id = test.id('rw_m2')) and (select count(*) = 0 from customer_onboarding where team_member_id = test.id('rw_m1') and customer_id = (select id from rw where name = 'c9')),
  'the customer moved before the failure was undone');

\echo '   only an active employee'
update profiles set status = 'SUSPENDED' where id = test.id('rw_m2');
set role authenticated;
select test.login('sa');
select test.must_fail(format($$select employee_reassign_work('%s', null, null, null, null, null, 'Moving to another department', true)$$, test.id('rw_m2')), 'a suspended employee is for Offboard', 'Offboard');
reset role;
update profiles set status = 'ACTIVE' where id = test.id('rw_m2');

\echo '   the security guard'
select test.check(not has_function_privilege('anon', 'public.employee_reassign_work(uuid, uuid, uuid, uuid, uuid, uuid, text, boolean)', 'execute'), 'anon cannot call it');
select test.check(has_function_privilege('authenticated', 'public.employee_reassign_work(uuid, uuid, uuid, uuid, uuid, uuid, text, boolean)', 'execute'), 'authenticated can call it (and is refused unless Super Admin)');
select test.check(not has_function_privilege('authenticated', 'private.work_item_apply(text, uuid, uuid, uuid, uuid, text)', 'execute'), 'the item function is private');

-- cleanup
drop function test.rw_boom();
delete from public.reassignment_queue where label like 'RW %';
\echo '=== EMPLOYEE REASSIGN WORK CHECKS DONE ==='
