-- =============================================================================
-- Employee transfer between departments (migration 20270503000250_employee_transfer): Managing Director (Super Admin) only.
-- Synthetic departments et-a, et-b (each with Sales and Support), et-c (Sales, no CEO, no Department Head), et-d (Sales) and et-h (CEO homes).
-- CEO ceoa looks after et-a and et-d (both functions), CEO ceob after et-b. Uses the rls_test helpers and 'sa'.
-- Every call is made as the signed-in person. Nothing is sent: notifications are rows.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- employee transfer between departments (Super Admin)'
reset role;
\i supabase/migrations/20270503000250_employee_transfer.sql
\i supabase/migrations/20270503000250_employee_transfer.sql

-- the history table refuses deletes, so the cleanup lifts that guard for this session only
create or replace function test.et_clean() returns void language plpgsql security definer as $$
begin
  perform set_config('app.employee_transfer_write', 'on', false);
  alter table public.employee_transfers disable trigger employee_transfers_guard;
  delete from public.employee_transfers where employee_email like 'et.%@example.com';
  alter table public.employee_transfers enable trigger employee_transfers_guard;
  perform set_config('app.employee_transfer_write', 'off', false);
end $$;
select test.et_clean();
delete from public.notifications where type in ('EMPLOYEE_TRANSFERRED', 'EMPLOYEE_TRANSFER_REJECTED');
delete from public.support_tickets where subject like 'ET %';
delete from public.customers where name like 'ET %';
delete from department_function_owner where department_id in (select id from departments where slug like 'et-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'et-%');
delete from auth.users where email like 'et.%@example.com';
delete from test.users where name like 'et\_%';
delete from teams where department_id in (select id from departments where slug like 'et-%');
delete from departments where slug like 'et-%';
insert into departments (slug, name) values ('et-a', 'ET Alpha'), ('et-b', 'ET Beta'), ('et-c', 'ET Gamma'), ('et-d', 'ET Delta'), ('et-h', 'ET Home');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('et-a', 'et-b', 'et-c', 'et-d');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug in ('et-a', 'et-b');

create or replace function test.et_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.etmk(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null, p_ops boolean default false)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'et.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'ET ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division, 'provisioned_operations_head', case when p_ops then true end)))
$$;
create or replace function test.et_team(p_department text, p_team text) returns uuid language sql stable security definer as $$
  select t.id from public.teams t join public.departments d on d.id = t.department_id where d.slug = p_department and t.name = p_team
$$;
create or replace function test.et_dept(p_slug text) returns uuid language sql stable security definer as $$ select id from public.departments where slug = p_slug $$;
-- a plan as the signed-in Super Admin: preview(profile, role, department, team, lead, ceo, successor, sales role, side, date)
create or replace function test.et_plan(p_who text, p_role text, p_dept text default null, p_team text default null, p_lead text default null, p_ceo text default null,
                                        p_succ text default null, p_sales text default null, p_side text default null, p_eff date default null) returns jsonb
language sql as $$
  select public.employee_transfer_preview(test.id(p_who), p_role, case when p_dept is null then null else test.et_dept(p_dept) end,
    case when p_team is null then null else test.et_team(split_part(p_team, '/', 1), split_part(p_team, '/', 2)) end,
    case when p_lead is null then null else test.id(p_lead) end, case when p_ceo is null then null else test.id(p_ceo) end,
    case when p_succ is null then null else test.id(p_succ) end, p_sales, p_side, p_eff)
$$;
create or replace function test.et_do(p_who text, p_role text, p_dept text default null, p_team text default null, p_lead text default null, p_ceo text default null,
                                      p_succ text default null, p_sales text default null, p_side text default null, p_eff date default null,
                                      p_reason text default 'ET reason', p_confirm boolean default true) returns jsonb
language sql as $$
  select public.employee_transfer_create(test.id(p_who), p_role, case when p_dept is null then null else test.et_dept(p_dept) end,
    case when p_team is null then null else test.et_team(split_part(p_team, '/', 1), split_part(p_team, '/', 2)) end,
    case when p_lead is null then null else test.id(p_lead) end, case when p_ceo is null then null else test.id(p_ceo) end,
    case when p_succ is null then null else test.id(p_succ) end, p_sales, p_side, p_eff, p_reason, 'ET remarks', p_confirm)
$$;
create or replace function test.et_err(j jsonb) returns text language sql immutable as $$ select array_to_string(array(select jsonb_array_elements_text(j -> 'errors')), ' | ') $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   people'
select test.et_service(); select test.etmk('et_ceoa', 'DEPARTMENT_HEAD', 'et-h', null, null, true);
select test.et_service(); select test.etmk('et_ceob', 'DEPARTMENT_HEAD', 'et-h', null, null, true);
select test.et_service(); select test.etmk('et_dha', 'DEPARTMENT_HEAD', 'et-a', null, 'SALES');
select test.et_service(); select test.etmk('et_dhas', 'DEPARTMENT_HEAD', 'et-a', null, 'SUPPORT');
select test.et_service(); select test.etmk('et_dhb', 'DEPARTMENT_HEAD', 'et-b', null, 'SALES');
select test.et_service(); select test.etmk('et_dhball', 'DEPARTMENT_HEAD', 'et-b');
select test.et_service(); select test.etmk('et_dhd', 'DEPARTMENT_HEAD', 'et-d', null, 'SALES');
select test.et_service(); select test.etmk('et_tla', 'TEAM_HEAD', 'et-a', 'Sales');
select test.et_service(); select test.etmk('et_tlas', 'TEAM_HEAD', 'et-a', 'Support');
select test.et_service(); select test.etmk('et_tma1', 'TEAM_MEMBER', 'et-a', 'Sales');
select test.et_service(); select test.etmk('et_tma2', 'TEAM_MEMBER', 'et-a', 'Sales');
select test.et_service(); select test.etmk('et_tma3', 'TEAM_MEMBER', 'et-a', 'Sales');
select test.et_service(); select test.etmk('et_tmas', 'TEAM_MEMBER', 'et-a', 'Support');
select test.et_service(); select test.etmk('et_tlb', 'TEAM_HEAD', 'et-b', 'Sales');
select test.et_service(); select test.etmk('et_tlb2', 'TEAM_HEAD', 'et-b', 'Sales');
select test.et_service(); select test.etmk('et_tlbs', 'TEAM_HEAD', 'et-b', 'Support');
select test.et_service(); select test.etmk('et_tmb1', 'TEAM_MEMBER', 'et-b', 'Sales');
select test.et_service(); select test.etmk('et_tlc', 'TEAM_HEAD', 'et-c', 'Sales');
select test.et_service(); select test.etmk('et_tld', 'TEAM_HEAD', 'et-d', 'Sales');
select test.et_service(); select test.etmk('et_tmx1', 'TEAM_MEMBER', 'et-c', 'Sales');
select test.et_service(); select test.etmk('et_tmx2', 'TEAM_MEMBER', 'et-c', 'Sales');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set manager_id = test.id('et_tla') where id in (test.id('et_tma1'), test.id('et_tma2'), test.id('et_tma3'));
update profiles set manager_id = test.id('et_tlas') where id = test.id('et_tmas');
update profiles set manager_id = test.id('et_tlb') where id = test.id('et_tmb1');
update profiles set manager_id = test.id('et_tlc') where id in (test.id('et_tmx1'), test.id('et_tmx2'));
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('et_tma1'), test.id('et_tma2'));
-- the CEOs: ceoa looks after et-a and et-d (both functions), ceob after et-b
insert into operations_head_departments (profile_id, department_id) values
  (test.id('et_ceoa'), test.et_dept('et-a')), (test.id('et_ceoa'), test.et_dept('et-d')), (test.id('et_ceob'), test.et_dept('et-b')) on conflict do nothing;
insert into department_function_owner (department_id, division, operations_head_id)
select d, x.div, test.id('et_ceoa') from unnest(array[test.et_dept('et-a'), test.et_dept('et-d')]) d cross join (values ('SALES'), ('SUPPORT')) x(div)
union all select test.et_dept('et-b'), x.div, test.id('et_ceob') from (values ('SALES'), ('SUPPORT')) x(div)
on conflict (department_id, division) do update set operations_head_id = excluded.operations_head_id;
select test.check((select count(*) = 21 from profiles where email like 'et.%@example.com' and status = 'ACTIVE'), 'the ET people exist');
select test.check((select is_operations_head from profiles where id = test.id('et_ceoa')), 'ceoa is a CEO');
select test.check(private.operations_owner_for(test.et_dept('et-a'), 'SALES') = test.id('et_ceoa'), 'et-a is under ceoa');
select test.check(private.operations_owner_for(test.et_dept('et-b'), 'SALES') = test.id('et_ceob'), 'et-b is under ceob');

set role authenticated;
-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   who may call it: the Super Admin only'
select test.login('et_ceoa');
select test.must_fail($$select test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales')$$, 'a CEO cannot preview a transfer', 'Managing Director');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')$$, 'a CEO cannot transfer', 'Managing Director');
select test.must_fail($$select employee_transfer_employees()$$, 'a CEO cannot list the transfer screen', 'Managing Director');
select test.must_fail($$select employee_transfer_history()$$, 'a CEO cannot read the history', 'Managing Director');
select test.must_fail($$select employee_transfer_destinations()$$, 'a CEO cannot read the destinations', 'Managing Director');
select test.must_fail($$select employee_transfer_impact(test.id('et_tma1'))$$, 'a CEO cannot read the impact', 'Managing Director');
select test.login('et_dha');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')$$, 'a Department Head cannot transfer', 'Managing Director');
select test.login('et_tla');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')$$, 'a Team Lead cannot transfer', 'Managing Director');
select test.login('et_tma1');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')$$, 'a Team Member cannot transfer themselves', 'Managing Director');
select test.must_fail($$select employee_transfer_cancel(gen_random_uuid())$$, 'a Team Member cannot cancel', 'Managing Director');
reset role;
select test.check((select count(*) = 0 from public.employee_transfers where employee_email like 'et.%@example.com'), 'the refused calls wrote nothing');
-- the apply job is for the service only
set role authenticated;
select test.login('sa');
select test.must_fail($$select employee_transfer_apply_due()$$, 'even the Super Admin cannot run the job by hand', null);
-- the history table cannot be written to, even by the Super Admin
select test.must_fail($$insert into public.employee_transfers (employee_name, employee_email, status, to_role, reason, effective_date) values ('x', 'et.x@example.com', 'COMPLETED', 'TEAM_MEMBER', 'direct write', current_date)$$,
  'the history table takes no direct insert', null);

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   the screen: list, filters, search, pagination, destinations'
-- 'ET ' also matches other tests' people ('Budget Head', ...) in the full run, so these three count only this file's own e-mail addresses
select test.check((select count(*) = 21 from jsonb_array_elements(employee_transfer_employees(p_search => 'ET ', p_page_size => 100)->'items') i where i->>'email' like 'et.%@example.com'), 'the list shows the ET employees (the two CEOs too, not transferable)');
select test.check((select count(*) = 2 from jsonb_array_elements(employee_transfer_employees(p_search => 'ET ', p_page_size => 100)->'items') i where not (i->>'canTransfer')::boolean and i->>'email' like 'et.%@example.com'), 'only the two CEOs cannot be transferred');
select test.check((employee_transfer_employees(p_search => 'tma1')->'items'->0->>'name') = 'ET tma1', 'search finds by name');
select test.check((employee_transfer_employees(p_search => 'et.tma1@')->>'total')::int = 1, 'search finds by e-mail');
select test.check((employee_transfer_employees(p_search => 'ET ', p_department => test.et_dept('et-a'))->>'total')::int = 8, 'the department filter: et-a has 8 people');
select test.check((employee_transfer_employees(p_search => 'ET ', p_ceo => test.id('et_ceob'))->>'total')::int = 5, 'the CEO filter: ceob oversees 5 people (et-b)');
select test.check((employee_transfer_employees(p_search => 'ET ', p_ceo => test.id('et_ceoa'), p_role => 'TEAM_MEMBER')->>'total')::int = 4, 'CEO and role filters together');
select test.check((employee_transfer_employees(p_search => 'ET ', p_team => test.et_team('et-a', 'Support'))->>'total')::int = 2, 'the team filter');
select test.check((select count(*) = 0 from jsonb_array_elements(employee_transfer_employees(p_search => 'ET ', p_status => 'SUSPENDED', p_page_size => 100)->'items') i where i->>'email' like 'et.%@example.com'), 'the status filter');
select test.check((employee_transfer_employees(p_search => 'ET ', p_page => 2, p_page_size => 5)->'items') is not null
  and jsonb_array_length(employee_transfer_employees(p_search => 'ET ', p_page => 2, p_page_size => 5)->'items') = 5, 'pagination: the second page of five');
select test.check((select i->>'employeeId' = upper(left(test.id('et_tma1')::text, 8)) and i->'ceo'->>'name' = 'ET ceoa' and i->'teamLead'->>'name' = 'ET tla' and i->>'team' = 'Sales'
                      and i->'departmentHead'->>'name' = 'ET dha'
                     from jsonb_array_elements(employee_transfer_employees(p_search => 'et.tma1@')->'items') i),
  'a row shows employee id, CEO, department, team, Department Head and Team Lead');
select test.check((select count(*) = 5 from jsonb_array_elements(employee_transfer_destinations()->'departments') d where d->>'name' like 'ET %'), 'destinations list the departments');
select test.check((select d->'ceoSales'->>'name' = 'ET ceob' from jsonb_array_elements(employee_transfer_destinations()->'departments') d where d->>'name' = 'ET Beta'), 'a destination shows its CEO');
select test.check((select jsonb_typeof(d->'ceo') = 'null' from jsonb_array_elements(employee_transfer_destinations()->'departments') d where d->>'name' = 'ET Gamma'), 'a department with no CEO shows none');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   validation: nothing is changed by a refused transfer'
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-a', 'et-a/Support', null, 'et_ceoa')) like '%same department%', 'the same department is refused (Change placement is for that)');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-b', 'et-b/Sales', 'et_tlb', 'et_ceoa')) like '%not under the selected CEO%', 'the wrong CEO for the destination is refused');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-c', 'et-c/Sales', null, 'et_ceoa')) like '%no CEO for this function%', 'a CEO is refused where the department has none');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-b', 'et-b/Sales', null, 'et_ceob')) like '%several Team Leads%', 'a team with several Team Leads needs the Team Lead chosen');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-b', 'et-b/Sales', 'et_tlbs', 'et_ceob')) like '%active Team Lead of the destination team%', 'the Team Lead must lead the destination team');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-b', null, null, 'et_ceob')) like '%Choose the destination team%', 'a team is needed');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-b', 'et-b/Support', 'et_tlbs', 'et_ceob', null, 'TELECALLER')) like '%Sales role%', 'a Sales role only in a Sales team');
select test.check(test.et_err(test.et_plan('et_tma1', 'DEPARTMENT_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa')) like '%belongs to no team%', 'a Department Head has no team');
select test.check(test.et_err(test.et_plan('et_tma1', 'SUPER_ADMIN', 'et-d')) like '%Choose Department Head%', 'no Managing Director role can be given');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa', null, null, null, current_date - 1)) like '%in the past%', 'a past date is refused');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa', null, null, null, current_date + 400)) like '%too far ahead%', 'a date a year ahead is refused');
select test.check(test.et_err(test.et_plan('et_tma1', 'TEAM_HEAD', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa')) like '%Only a Team Member reports%', 'only a Team Member reports to a Team Lead');
select test.check(test.et_err(test.et_plan('et_ceoa', 'TEAM_MEMBER', 'et-c', 'et-c/Sales')) like '%is a CEO%', 'a CEO is not transferred here');
select test.must_fail($$select test.et_plan('sa', 'TEAM_MEMBER', 'et-c', 'et-c/Sales')$$, 'the Managing Director account cannot be transferred', 'Managing Director account');
select test.check((test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-c', 'et-c/Sales')->>'ok')::boolean and (test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-c', 'et-c/Sales')->>'applyNow')::boolean,
  'a valid plan is ok and applies at once when dated today');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   work that stays behind blocks the transfer: customers and tickets never move with the person'
reset role;
insert into customers (owner_id, name, phone, lifecycle_stage) values
  (test.id('et_tma3'), 'ET cust owned by tma3', '+919844000001', 'CUSTOMER'),
  (test.id('et_tla'), 'ET cust owned by tla', '+919844000002', 'CUSTOMER');
update customers set acquisition_department_id = test.et_dept('et-a') where name like 'ET cust %';
insert into support_tickets (customer_id, department_id, team_id, subject, priority, assignee_id, created_by)
select c.id, test.et_dept('et-a'), test.et_team('et-a', 'Support'), 'ET ticket of tlas', 'LOW', test.id('et_tlas'), test.id('sa') from customers c where c.name = 'ET cust owned by tla';
select test.check((select count(*) = 2 from customers where name like 'ET cust %' and department_id = test.et_dept('et-a')), 'fixture: both customers sit in et-a with their owners');
set role authenticated;
select test.login('sa');
select test.check(not (test.et_plan('et_tma3', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->>'ok')::boolean, 'a person who owns customers cannot be transferred');
select test.check((select b->>'count' = '1' from jsonb_array_elements(test.et_plan('et_tma3', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'blockers') b where b->>'kind' = 'CUSTOMERS_OWNED'), 'the summary names the customers');
select test.check((select b->>'message' like '%reassign them first%' from jsonb_array_elements(test.et_plan('et_tma3', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'blockers') b where b->>'kind' = 'CUSTOMERS_OWNED'),
  'with an explanation that nothing is moved silently');
select test.check((employee_transfer_impact(test.id('et_tma3'))->>'blocksTransfer')::boolean and (employee_transfer_impact(test.id('et_tma3'))->>'customersOwned')::int = 1, 'the impact summary agrees');
select test.check((employee_transfer_impact(test.id('et_tlas'))->>'openTickets')::int = 1 and (employee_transfer_impact(test.id('et_tlas'))->>'blocksTransfer')::boolean, 'and counts open tickets');
select test.must_fail($$select test.et_do('et_tma3', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')$$, 'the transfer is refused while customers are attached', 'cannot be transferred yet');
select test.check((test.et_plan('et_tlas', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'impact'->>'openTickets')::int = 1, 'a Support person with a ticket shows it in the impact');
select test.check(exists (select 1 from jsonb_array_elements(test.et_plan('et_tlas', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'blockers') b where b->>'kind' = 'OPEN_TICKETS'), 'an open ticket blocks the transfer');
reset role;
select test.check((select department_id = test.et_dept('et-a') and team_id = test.et_team('et-a', 'Sales') from profiles where id = test.id('et_tma3')), 'the refused transfer changed nothing');
select test.check((select count(*) = 0 from public.employee_transfers where employee_email like 'et.%@example.com'), 'and wrote no history');
-- the work is reassigned by the owner of the process (a separate step); here the fixture just removes it
delete from customers where name = 'ET cust owned by tma3';
update support_tickets set status = 'CLOSED' where subject = 'ET ticket of tlas';

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   same-CEO transfer: a Team Member to another department of the same CEO'
-- what must not move: the customers, tickets and their attribution, and the account itself
create or replace function test.et_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(row(c.id, c.owner_id, c.department_id, c.team_id, c.acquisition_department_id, c.lifecycle_stage)::text, '|' order by c.id) from public.customers c where c.name like 'ET cust %'), '')
    || coalesce((select string_agg(row(k.id, k.assignee_id, k.department_id, k.team_id, k.status)::text, '|' order by k.id) from public.support_tickets k where k.subject like 'ET ticket %'), ''))
$$;
create or replace function test.et_auth(p text) returns text language sql stable security definer as $$
  select md5(u::text) from auth.users u where u.id = test.id(p)
$$;
grant execute on all functions in schema test to anon, authenticated;
select test.et_fp() as fp0, test.et_auth('et_tma1') as auth0, (select count(*) from auth.users) as nauth0, (select count(*) from profiles) as nprof0 \gset
set role authenticated;
select test.login('sa');
select test.check((test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'from'->'ceo'->>'name') = 'ET ceoa'
              and (test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'to'->'ceo'->>'name') = 'ET ceoa'
              and (test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'to'->'teamLead'->>'name') = 'ET tld'
              and (test.et_plan('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->'to'->'departmentHead'->>'name') = 'ET dhd',
  'the summary shows both CEOs, the destination Department Head and the Team Lead the person will report to');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa', null, null, null, null, 'ET reason', false)$$, 'no confirmation, no transfer', 'Confirm the transfer');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa', null, null, null, null, '  ', true)$$, 'a reason is mandatory', 'reason');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa', null, null, null, null, 'ab', true)$$, 'a reason of two letters is not a reason', 'reason');
select test.check(test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')->>'status' = 'COMPLETED', 'dated today, the transfer is applied at once and recorded Completed');
reset role;
select test.check((select department_id = test.et_dept('et-d') and team_id = test.et_team('et-d', 'Sales') and role = 'TEAM_MEMBER' and manager_id = test.id('et_tld') and status = 'ACTIVE' from profiles where id = test.id('et_tma1')),
  'department, team and Team Lead changed');
select test.check((select sales_sub_role = 'TELECALLER' from profiles where id = test.id('et_tma1')), 'the Sales role was kept (a Sales to Sales move)');
select test.check(test.et_auth('et_tma1') = :'auth0', 'the sign-in account (auth user) is byte for byte the same');
select test.check((select count(*) from auth.users) = :nauth0 and (select count(*) from profiles) = :nprof0, 'no new account and no new profile');
select test.check((select count(*) = 1 from team_assignments where profile_id = test.id('et_tma1') and to_team_id = test.et_team('et-d', 'Sales') and lead_id = test.id('et_tld') and note like 'Transfer: ET reason%'), 'the move is in the team history');
select test.check((select h.status = 'COMPLETED' and h.from_department_id = test.et_dept('et-a') and h.to_department_id = test.et_dept('et-d')
                          and h.from_role = 'TEAM_MEMBER' and h.to_role = 'TEAM_MEMBER' and h.from_team_id = test.et_team('et-a', 'Sales') and h.to_team_id = test.et_team('et-d', 'Sales')
                          and h.from_lead_id = test.id('et_tla') and h.to_lead_id = test.id('et_tld') and h.from_ceo_id = test.id('et_ceoa') and h.to_ceo_id = test.id('et_ceoa')
                          and h.reason = 'ET reason' and h.remarks = 'ET remarks' and h.effective_date = current_date and h.initiated_by = test.id('sa') and h.decided_by = test.id('sa')
                          and h.decided_at is not null and h.initiated_at is not null and h.employee_email = 'et.tma1@example.com'
                     from public.employee_transfers h where h.profile_id = test.id('et_tma1')),
  'the history records previous and new CEO, department, role, team and Team Lead, the reason, remarks, dates, who started it and who completed it');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_TRANSFERRED' and entity_id = test.id('et_tma1') and actor_id = test.id('sa')
                      and metadata ->> 'reason' = 'ET reason' and metadata -> 'to' ->> 'department' = 'ET Delta'), 'the transfer is audited with who and the new placement');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('et_tma1') and type = 'EMPLOYEE_TRANSFERRED'), 'the employee is told');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('et_dha') and type = 'EMPLOYEE_TRANSFERRED'), 'the previous Department Head is told');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('et_dhd') and type = 'EMPLOYEE_TRANSFERRED'), 'the destination Department Head is told');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('et_tld') and type = 'TEAM_MEMBER_ASSIGNED'), 'the destination Team Lead is told');
select test.check(test.et_fp() = :'fp0', 'customers, tickets, their owners, teams, departments and revenue attribution did not change');
select test.check((select owner_id = test.id('et_tla') and acquisition_department_id = test.et_dept('et-a') from customers where name = 'ET cust owned by tla'), 'the customer of the old Team Lead still has its owner and its revenue department');

set role authenticated;
select test.login('sa');
select test.must_fail($$select test.et_do('et_tma1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa')$$, 'repeating the same transfer is refused', 'same department');
reset role;
select test.check((select count(*) = 1 from public.employee_transfers where profile_id = test.id('et_tma1')), 'and no second history row was written');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   cross-CEO transfer: old access is revoked, the new department is granted'
insert into department_access (profile_id, department_id, division, granted_by) values (test.id('et_tma2'), test.et_dept('et-a'), 'SALES', test.id('sa'))
  on conflict do nothing;
select test.check((select count(*) = 1 from department_access where profile_id = test.id('et_tma2')), 'fixture: tma2 holds an extra grant on et-a');
select test.et_fp() as fp1, test.et_auth('et_tma2') as auth1 \gset
set role authenticated;
select test.login('sa');
select test.check(test.et_plan('et_tma2', 'TEAM_MEMBER', 'et-b', 'et-b/Sales', 'et_tlb', 'et_ceob')->'from'->'ceo'->>'name' = 'ET ceoa'
              and test.et_plan('et_tma2', 'TEAM_MEMBER', 'et-b', 'et-b/Sales', 'et_tlb', 'et_ceob')->'to'->'ceo'->>'name' = 'ET ceob', 'the summary shows the CEO changing from ceoa to ceob');
select test.check(test.et_do('et_tma2', 'TEAM_MEMBER', 'et-b', 'et-b/Sales', 'et_tlb', 'et_ceob', null, 'BUSINESS_ASSOCIATE')->>'status' = 'COMPLETED', 'the cross-CEO transfer completes');
reset role;
select test.check((select department_id = test.et_dept('et-b') and team_id = test.et_team('et-b', 'Sales') and manager_id = test.id('et_tlb') and sales_sub_role = 'BUSINESS_ASSOCIATE' from profiles where id = test.id('et_tma2')),
  'the new department, team, Team Lead and Sales role are set');
select test.check((select count(*) = 0 from department_access where profile_id = test.id('et_tma2') and private.base_department(department_id) = test.et_dept('et-a')), 'the old department grant is revoked');
select test.check((select jsonb_array_length(snapshot -> 'accessRevoked') = 1 and snapshot -> 'accessRevoked' -> 0 ->> 'division' = 'SALES' from public.employee_transfers where profile_id = test.id('et_tma2')), 'and the history records what was revoked');
select test.check(test.et_auth('et_tma2') = :'auth1', 'the sign-in account is unchanged');
select test.check(test.et_fp() = :'fp1', 'customers, tickets and attribution unchanged');
select test.check(private.base_department((select department_id from profiles where id = test.id('et_tma2'))) = test.et_dept('et-b'), 'the person now belongs to et-b (their permissions follow the new department)');
-- the new department's Department Head and Team Lead see the person; the old Team Lead no longer does
set role authenticated;
select test.login('et_tlb');
select test.check(exists (select 1 from profiles where id = test.id('et_tma2')), 'the new Team Lead sees the person');
select test.login('et_tla');
select test.check(not exists (select 1 from profiles where id = test.id('et_tma2')), 'the old Team Lead no longer sees the person');
select test.login('et_tma2');
select test.check((select count(*) from teams where id = test.et_team('et-a', 'Sales')) = 0, 'the person no longer sees the old department''s team');
reset role;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   Sales to Support and Support to Sales'
select test.et_fp() as fp2 \gset
set role authenticated;
select test.login('sa');
select test.check(test.et_plan('et_tma3', 'TEAM_MEMBER', 'et-b', 'et-b/Support', null, 'et_ceob')->'to'->>'division' = 'SUPPORT'
              and test.et_plan('et_tma3', 'TEAM_MEMBER', 'et-b', 'et-b/Support', null, 'et_ceob')->'from'->>'division' = 'SALES', 'the summary shows the side changing from Sales to Support');
select test.check(test.et_do('et_tma3', 'TEAM_MEMBER', 'et-b', 'et-b/Support', null, 'et_ceob')->>'status' = 'COMPLETED', 'a Sales Team Member moves to a Support team');
select test.check(test.et_do('et_tmas', 'TEAM_MEMBER', 'et-c', 'et-c/Sales', null, null, null, 'TELECALLER')->>'status' = 'COMPLETED', 'a Support Team Member moves to a Sales team (a department with no CEO)');
reset role;
select test.check((select p.team_id = test.et_team('et-b', 'Support') and p.manager_id = test.id('et_tlbs') and p.sales_sub_role is null from profiles p where p.id = test.id('et_tma3')),
  'the Sales Team Member is in the Support team under its Team Lead, with no Sales role');
select test.check((select p.team_id = test.et_team('et-c', 'Sales') and p.manager_id = test.id('et_tlc') and p.sales_sub_role = 'TELECALLER' from profiles p where p.id = test.id('et_tmas')),
  'the Support Team Member is in the Sales team under its Team Lead, with the Sales role given');
select test.check((select h.to_ceo_id is null and h.from_ceo_id = test.id('et_ceoa') from public.employee_transfers h where h.profile_id = test.id('et_tmas')), 'the history shows a CEO on one side only');
select test.check(test.et_fp() = :'fp2', 'customers and tickets (also those of the Support team) did not change');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   Team Lead transfers: the team they leave must keep a Team Lead and its members'
set role authenticated;
select test.login('sa');
select test.check(test.et_err(test.et_plan('et_tlc', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa')) like '%left without a Team Lead%', 'the only Team Lead of a team that still has members cannot leave');
select test.check(test.et_err(test.et_plan('et_tlb', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa')) like '%Choose the Team Lead who takes over%', 'a Team Lead with direct reports must name who takes over');
select test.check(test.et_err(test.et_plan('et_tlb', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa', 'et_tlbs')) like '%Choose another active Team Lead of%', 'the successor must lead the same team');
select test.check(test.et_err(test.et_plan('et_tlb', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa', 'et_tlb')) like '%Choose another active Team Lead of%', 'a Team Lead cannot be their own successor');
select test.check((test.et_plan('et_tlb', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa', 'et_tlb2')->>'ok')::boolean, 'with a successor the plan is fine');
select test.check(test.et_err(test.et_plan('et_tmb1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', null, 'et_ceoa', 'et_tlb2')) like '%only needed when a Team Lead leaves%', 'a successor is refused for anyone but a leaving Team Lead');
select test.check(test.et_do('et_tlb', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa', 'et_tlb2')->>'status' = 'COMPLETED', 'the Team Lead transfers with a successor');
reset role;
select test.check((select p.role = 'TEAM_HEAD' and p.team_id = test.et_team('et-d', 'Sales') and p.department_id = test.et_dept('et-d') from profiles p where p.id = test.id('et_tlb')), 'the Team Lead now leads in the new department');
select test.check((select manager_id = test.id('et_tlb2') from profiles where id = test.id('et_tmb1')), 'their Team Member reports to the successor');
select test.check((select count(*) = 0 from profiles where manager_id = test.id('et_tlb')), 'nobody is left reporting to the Team Lead who left');
select test.check(test.et_fp() = :'fp2', 'customers and tickets did not change');
set role authenticated;
select test.login('sa');
select test.check(test.et_err(test.et_plan('et_tlb2', 'TEAM_HEAD', 'et-d', 'et-d/Sales', null, 'et_ceoa')) like '%left without a Team Lead%', 'the last Team Lead left behind cannot go now');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   Department Head transfers: the department must keep a Department Head for that side'
select test.check(test.et_err(test.et_plan('et_dhd', 'DEPARTMENT_HEAD', 'et-c', null, null, null, null, null, 'SALES')) like '%left without a Department Head%', 'the only Department Head of a department cannot leave');
select test.check(test.et_err(test.et_plan('et_dhas', 'DEPARTMENT_HEAD', 'et-c', null, null, null, null, null, 'SUPPORT')) like '%left without a Department Head for Support%', 'nor the only Support Department Head');
select test.check(test.et_err(test.et_plan('et_dhb', 'DEPARTMENT_HEAD', 'et-d', null, null, 'et_ceoa', null, null, 'SALES')) like '%already has a Department Head for Sales%', 'a Department Head cannot arrive where that side already has one');
select test.check(test.et_err(test.et_plan('et_dhb', 'DEPARTMENT_HEAD', 'et-c', 'et-c/Sales', null, null, null, null, 'SALES')) like '%belongs to no team%', 'a Department Head has no team');
select test.check((test.et_plan('et_dhb', 'DEPARTMENT_HEAD', 'et-c', null, null, null, null, null, 'SALES')->>'ok')::boolean, 'a Department Head whose side another head also covers may leave (et-b keeps its all-sides head)');
select test.check(test.et_do('et_dhb', 'DEPARTMENT_HEAD', 'et-c', null, null, null, null, null, 'SALES')->>'status' = 'COMPLETED', 'the Department Head transfers to a department without one');
reset role;
select test.check((select role = 'DEPARTMENT_HEAD' and department_id = test.et_dept('et-c') and team_id is null and head_division = 'SALES' from profiles where id = test.id('et_dhb')), 'the Department Head now heads et-c for Sales');
select test.check((select count(*) = 1 from profiles where role = 'DEPARTMENT_HEAD' and not is_operations_head and department_id = test.et_dept('et-b') and status = 'ACTIVE'), 'et-b still has its Department Head');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('et_dhball') and type = 'EMPLOYEE_TRANSFERRED' and title = 'ET dhb left your department'), 'the Department Head who stays behind is told');
select test.check(test.et_fp() = :'fp2', 'customers and tickets did not change');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   a future date is saved Pending, can be cancelled, and is applied by the daily job'
set role authenticated;
select test.login('sa');
select test.check(not (test.et_plan('et_tmx1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa', null, null, null, current_date + 3)->>'applyNow')::boolean, 'a future date is not applied now');
select test.check(test.et_do('et_tmx1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa', null, null, null, current_date + 3)->>'status' = 'PENDING', 'a future date is saved Pending');
reset role;
select test.check((select department_id = test.et_dept('et-c') from profiles where id = test.id('et_tmx1')), 'nothing changed yet');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_TRANSFER_SCHEDULED' and entity_id = test.id('et_tmx1')), 'the scheduling is audited');
set role authenticated;
select test.login('sa');
select test.must_fail($$select test.et_do('et_tmx1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa', null, null, null, current_date + 5)$$, 'a second transfer of the same person while one is pending is refused', 'pending transfer');
select test.check((select count(*) = 1 from jsonb_array_elements(employee_transfer_employees(p_search => 'et.tmx1@')->'items') i where (i->>'pendingTransfer')::boolean), 'the list shows the pending transfer');
select test.check(employee_transfer_cancel((select id from public.employee_transfers where profile_id = test.id('et_tmx1') and status = 'PENDING'), 'ET changed mind')->>'status' = 'CANCELLED', 'the Super Admin cancels a pending transfer');
reset role;
select test.check((select h.status = 'CANCELLED' and h.decided_by = test.id('sa') and h.status_reason = 'ET changed mind' from public.employee_transfers h where h.profile_id = test.id('et_tmx1')), 'the history keeps it as Cancelled, with who and why');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_TRANSFER_CANCELLED' and entity_id = test.id('et_tmx1')), 'the cancellation is audited');
set role authenticated;
select test.login('sa');
select test.must_fail($$select employee_transfer_cancel((select id from public.employee_transfers where profile_id = test.id('et_tmx1') and status = 'CANCELLED'))$$, 'a cancelled transfer cannot be cancelled again', 'Only a pending');
select test.must_fail($$select employee_transfer_cancel((select id from public.employee_transfers where profile_id = test.id('et_tma1')))$$, 'a completed transfer cannot be cancelled', 'Only a pending');
select test.must_fail($$select employee_transfer_cancel(gen_random_uuid())$$, 'an unknown transfer', 'not found');
select test.check(test.et_do('et_tmx1', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa', null, null, null, current_date + 3)->>'status' = 'PENDING', 'after a cancel a new transfer can be scheduled');
reset role;
-- the date arrives: the table's own owner moves the effective date back, as only the passing of time can
select set_config('app.employee_transfer_write', 'on', false);
alter table public.employee_transfers disable trigger employee_transfers_guard;
update public.employee_transfers set effective_date = current_date where profile_id = test.id('et_tmx1') and status = 'PENDING';
alter table public.employee_transfers enable trigger employee_transfers_guard;
select set_config('app.employee_transfer_write', 'off', false);
select test.et_service();
select test.check((employee_transfer_apply_due()->>'completed')::int = 1, 'the daily job applies the transfer that is due');
select set_config('request.jwt.claims', '', false);
select test.check((select p.department_id = test.et_dept('et-d') and p.manager_id = test.id('et_tld') from profiles p where p.id = test.id('et_tmx1')), 'the person moved');
select test.check((select h.status = 'COMPLETED' and h.decided_by = test.id('sa') from public.employee_transfers h where h.profile_id = test.id('et_tmx1') and h.status <> 'CANCELLED'), 'recorded Completed, decided by the Super Admin who scheduled it');
select test.check((select count(*) = 0 from public.employee_transfers where status = 'PENDING' and employee_email like 'et.%@example.com'), 'nothing is left pending');
select test.et_service();
select test.check((employee_transfer_apply_due()->>'completed')::int = 0, 'the job is safe to run again');
select set_config('request.jwt.claims', '', false);

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   a due transfer that no longer passes its check is Rejected, with the reason, and changes nothing'
set role authenticated;
select test.login('sa');
select test.check(test.et_do('et_tmx2', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa', null, null, null, current_date + 2)->>'status' = 'PENDING', 'scheduled');
reset role;
-- before the date, the person gets a customer: the move now cannot go through
insert into customers (owner_id, name, phone, lifecycle_stage) values (test.id('et_tmx2'), 'ET cust owned by tmx2', '+919844000009', 'CUSTOMER');
select set_config('app.employee_transfer_write', 'on', false);
alter table public.employee_transfers disable trigger employee_transfers_guard;
update public.employee_transfers set effective_date = current_date where profile_id = test.id('et_tmx2') and status = 'PENDING';
alter table public.employee_transfers enable trigger employee_transfers_guard;
select set_config('app.employee_transfer_write', 'off', false);
select test.et_service();
select test.check((employee_transfer_apply_due()->>'rejected')::int = 1, 'the job rejects it');
select set_config('request.jwt.claims', '', false);
select test.check((select h.status = 'REJECTED' and h.status_reason like '%customers%' and h.decided_at is not null from public.employee_transfers h where h.profile_id = test.id('et_tmx2')), 'recorded Rejected with the reason');
select test.check((select department_id = test.et_dept('et-c') from profiles where id = test.id('et_tmx2')), 'the person did not move');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_TRANSFER_REJECTED' and entity_id = test.id('et_tmx2')), 'the rejection is audited');
select test.check((select count(*) = 1 from notifications n where n.type = 'EMPLOYEE_TRANSFER_REJECTED' and n.recipient_id = test.id('sa') and n.entity_id = test.id('et_tmx2')), 'the Super Admin who scheduled it is told');
delete from customers where name = 'ET cust owned by tmx2';

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   all or nothing: a failure in the last step undoes every earlier step'
-- the person has a grant that the transfer revokes in its first step; a trigger then fails the last step (the notification)
insert into department_access (profile_id, department_id, division, granted_by) values (test.id('et_tmx2'), test.et_dept('et-c'), 'SALES', test.id('sa')) on conflict do nothing;
create or replace function test.et_boom() returns trigger language plpgsql as $$ begin raise exception 'ET forced failure'; end $$;
drop trigger if exists et_boom on public.notifications;
select test.id('et_tmx2') as tmx2id \gset
create trigger et_boom before insert on public.notifications for each row when (new.type = 'EMPLOYEE_TRANSFERRED' and new.recipient_id = :'tmx2id')
  execute function test.et_boom();
select test.et_fp() as fp4, (select count(*) from audit_logs where action = 'EMPLOYEE_TRANSFERRED') as naudit4, (select count(*) from public.employee_transfers) as nhist4,
       (select count(*) from team_assignments where profile_id = test.id('et_tmx2')) as nteam4 \gset
set role authenticated;
select test.login('sa');
select test.must_fail($$select test.et_do('et_tmx2', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa')$$, 'the failure is reported', 'forced failure');
reset role;
select test.check((select department_id = test.et_dept('et-c') and team_id = test.et_team('et-c', 'Sales') and manager_id = test.id('et_tlc') from profiles where id = test.id('et_tmx2')), 'the placement is exactly as before');
select test.check((select count(*) = 1 from department_access where profile_id = test.id('et_tmx2') and department_id = test.et_dept('et-c')), 'the revoked grant is back');
select test.check((select count(*) from public.employee_transfers) = :nhist4, 'no history row was left behind');
select test.check((select count(*) from audit_logs where action = 'EMPLOYEE_TRANSFERRED') = :naudit4, 'no audit row was left behind');
select test.check((select count(*) from team_assignments where profile_id = test.id('et_tmx2')) = :nteam4, 'no team history row was left behind');
-- the daily job: the failing transfer is Rejected and the others still go through
set role authenticated;
select test.login('sa');
select test.check(test.et_do('et_tmx2', 'TEAM_MEMBER', 'et-d', 'et-d/Sales', 'et_tld', 'et_ceoa', null, null, null, current_date + 2)->>'status' = 'PENDING', 'scheduled again');
reset role;
select set_config('app.employee_transfer_write', 'on', false);
alter table public.employee_transfers disable trigger employee_transfers_guard;
update public.employee_transfers set effective_date = current_date where profile_id in (test.id('et_tmx2')) and status = 'PENDING';
alter table public.employee_transfers enable trigger employee_transfers_guard;
select set_config('app.employee_transfer_write', 'off', false);
select test.et_service();
select test.check((employee_transfer_apply_due()->>'rejected')::int = 1, 'the job rejects the one that fails');
select set_config('request.jwt.claims', '', false);
select test.check((select h.status = 'REJECTED' and h.status_reason like '%forced failure%' from public.employee_transfers h where h.profile_id = test.id('et_tmx2') and h.status = 'REJECTED' order by h.initiated_at desc limit 1), 'with the database''s reason recorded');
select test.check((select department_id = test.et_dept('et-c') from profiles where id = test.id('et_tmx2')) and (select count(*) = 1 from department_access where profile_id = test.id('et_tmx2')), 'and nothing of it was applied');
drop trigger et_boom on public.notifications;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   history: immutable, complete, readable by the Super Admin only'
select test.check((select count(*) >= 8 from public.employee_transfers where employee_email like 'et.%@example.com'), 'the history holds every transfer');
select test.must_fail($$update public.employee_transfers set reason = 'edited' where status = 'COMPLETED'$$, 'a completed transfer cannot be edited, even by the table owner', 'cannot be changed|written only');
select test.must_fail($$delete from public.employee_transfers where status = 'COMPLETED'$$, 'nor deleted', 'cannot be deleted|written only|FORBIDDEN');
select test.must_fail($$update public.employee_transfers set status = 'COMPLETED' where status = 'REJECTED'$$, 'a rejected transfer stays rejected', 'cannot be changed|written only');
set role authenticated;
select test.login('et_ceoa');
select test.check((select count(*) = 0 from public.employee_transfers), 'a CEO sees no history rows');
select test.login('et_dha');
select test.check((select count(*) = 0 from public.employee_transfers), 'nor a Department Head');
select test.login('et_tma1');
select test.check((select count(*) = 0 from public.employee_transfers), 'nor the transferred person');
select test.must_fail($$update public.employee_transfers set reason = 'edited'$$, 'nor can they write it', null);
select test.login('sa');
select test.check((select count(*) >= 8 from public.employee_transfers where employee_email like 'et.%@example.com'), 'the Super Admin sees them all');
select test.check((employee_transfer_history(p_search => 'tma1')->>'total')::int = 1, 'history search by employee');
select test.check((employee_transfer_history(p_status => 'CANCELLED')->>'total')::int >= 1 and (employee_transfer_history(p_status => 'REJECTED')->>'total')::int >= 2
                  and (employee_transfer_history(p_status => 'PENDING')->>'total')::int = 0, 'history filter by status');
select test.check((employee_transfer_history(p_department => test.et_dept('et-d'))->>'total')::int >= 3, 'history filter by department (from or to)');
select test.check((employee_transfer_history(p_ceo => test.id('et_ceob'))->>'total')::int >= 2, 'history filter by CEO (from or to)');
select test.check((employee_transfer_history(p_profile => test.id('et_tma2'))->'items'->0->>'fromDepartment') = 'ET Alpha' and (employee_transfer_history(p_profile => test.id('et_tma2'))->'items'->0->>'toDepartment') = 'ET Beta'
                  and (employee_transfer_history(p_profile => test.id('et_tma2'))->'items'->0->'fromCeo'->>'name') = 'ET ceoa' and (employee_transfer_history(p_profile => test.id('et_tma2'))->'items'->0->'toTeamLead'->>'name') = 'ET tlb',
  'a history item shows previous and new CEO, department, team and Team Lead');
select test.check(jsonb_array_length(employee_transfer_history(p_page => 1, p_page_size => 3)->'items') = 3 and (employee_transfer_history(p_page => 2, p_page_size => 3)->>'page')::int = 2, 'history pagination');
reset role;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   cleanup'
select test.et_clean();
delete from public.notifications where type in ('EMPLOYEE_TRANSFERRED', 'EMPLOYEE_TRANSFER_REJECTED');
delete from public.support_tickets where subject like 'ET %';
delete from public.customers where name like 'ET %';
delete from department_access where profile_id in (select id from test.users where name like 'et\_%');
delete from department_function_owner where department_id in (select id from departments where slug like 'et-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'et-%');
select set_config('request.jwt.claims', '', false);
delete from auth.users where email like 'et.%@example.com';
delete from test.users where name like 'et\_%';
delete from teams where department_id in (select id from departments where slug like 'et-%');
delete from departments where slug like 'et-%';
\echo '   employee transfer: all checks passed'
