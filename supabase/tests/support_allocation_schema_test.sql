-- =============================================================================
-- Support allocation, step 1 (migration 20270429000100): the Sales-to-Support mapping, the optional shared workforce and the per-customer assignment.
-- The tables must exist, be closed to every role, keep their history and change nothing else; the two Super Admin functions must refuse everybody but the
-- Super Admin, refuse a start date in the past, and never touch a customer, a person or a department. Own synthetic departments (sas-a, sas-b).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 123. Support allocation: mapping, shared workforce, assignment (schema)'
reset role;

-- a snapshot of everything the step must not touch: departments (facets included), customers, people, tickets and onboarding
create temp table sas_before as
  select (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments) as depts,
         (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers) as custs,
         (select md5(coalesce(string_agg(concat_ws('|', id, role, department_id, team_id, manager_id), ';' order by id), '')) from public.profiles) as people,
         (select count(*) from public.support_tickets) as tickets,
         (select md5(coalesce(string_agg(concat_ws('|', customer_id, handover_stage, team_lead_id, team_member_id), ';' order by customer_id), '')) from public.customer_onboarding) as onboarding;

\i supabase/migrations/20270429000100_support_allocation_schema.sql
\i supabase/migrations/20270429000100_support_allocation_schema.sql

\echo '   the four tables exist, with row level security, nobody has a table grant, and the migration writes no row'
select test.check((select count(*) = 4 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
                      and c.relname in ('department_support_mapping', 'support_department_teams', 'customer_support_assignments', 'customer_support_assignment_history')),
                  'the four Support allocation tables exist with row level security on');
select test.check((select not exists (
                     select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['department_support_mapping', 'support_department_teams', 'customer_support_assignments', 'customer_support_assignment_history']) t,
                          unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
                     where has_table_privilege(r, 'public.' || t, p))),
                  'anon and authenticated hold no privilege on any of the four tables');
-- the mapping and the workforce link are entered by hand, so the migration must seed neither. (The assignment tables are filled from step 2 on, when the
-- earlier suites confirm customers, so they are not asserted empty here.)
select test.check((select count(*) = 0 from public.department_support_mapping) and (select count(*) = 0 from public.support_department_teams),
                  'the migration seeds nothing: no mapping and no workforce link exists (they are entered by hand)');

-- an authenticated user cannot read or write the tables directly
set role authenticated;
select test.login('sa');
do $$ begin
  begin perform 1 from public.department_support_mapping limit 1; raise exception 'readable'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.customer_support_assignments limit 1; raise exception 'readable'; exception when insufficient_privilege then null; end;
  begin insert into public.department_support_mapping (sales_department_id, version, effective_from, reason) values (null, 1, now(), 'direct'); raise exception 'writable'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select test.check(true, 'not even the Super Admin can read or write the tables directly; only the functions can');

-- fixtures: two synthetic business units, each with a Support and a Sales team
insert into public.departments (slug, name) values ('sas-a', 'SAS Alpha'), ('sas-b', 'SAS Beta') on conflict do nothing;
insert into public.teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from public.departments d where d.slug like 'sas-%';
insert into public.teams (department_id, name, division) select d.id, 'Sales', 'SALES' from public.departments d where d.slug like 'sas-%';
create temp table sas_people_before as
  select md5(coalesce(string_agg(concat_ws('|', id, role, department_id, team_id, manager_id), ';' order by id), '')) as people from public.profiles;

\echo '   set_support_mapping: only the Super Admin'
set role authenticated;
select test.login('dh_wab');
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'a Department Head tries')$$, 'a Department Head cannot map', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'a Team Member tries')$$, 'a Team Member cannot map', 'FORBIDDEN');
select test.must_fail($$select public.set_support_department_team(test.dept('sas-b'), test.team('sas-b', 'Support'), true)$$, 'a Team Member cannot link a team', 'FORBIDDEN');
reset role;
set role anon;
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'anonymous')$$, 'anonymous cannot map', 'permission denied');
reset role;
select test.check((select count(*) = 0 from public.department_support_mapping), 'the refused calls wrote nothing');

\echo '   set_support_mapping: validation'
set role authenticated;
select test.login('sa');
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), '  ')$$, 'a reason is required', 'VALIDATION_ERROR');
select test.must_fail($$select public.set_support_mapping(gen_random_uuid(), test.dept('sas-b'), 'unknown sales department')$$, 'an unknown Sales department is refused', 'NOT_FOUND');
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), gen_random_uuid(), 'unknown support department')$$, 'an unknown Support department is refused', 'NOT_FOUND');
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'backdated', now() - interval '2 days')$$, 'a start date in the past is refused (a mapping never reaches an existing customer)', 'cannot be in the past');

\echo '   set_support_mapping: map, repeat, independence between Sales departments'
create temp table sas_r (k text primary key, j jsonb);
grant all on sas_r to authenticated;
insert into sas_r select 'a1', public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'Alpha is served by Beta Support');
insert into sas_r select 'a1again', public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'same again');
insert into sas_r select 'b1', public.set_support_mapping(test.dept('sas-b'), test.dept('sas-b'), 'Beta is served by its own Support');
reset role;
select test.check((select (j ->> 'unchanged')::boolean = false and (j ->> 'version')::int = 1 from sas_r where k = 'a1'), 'the first mapping of Alpha is version 1');
select test.check((select (j ->> 'unchanged')::boolean from sas_r where k = 'a1again') and (select count(*) = 1 from public.department_support_mapping where sales_department_id = test.dept('sas-a')),
                  'repeating the same mapping is a no-op: no second row (safe to retry)');
select test.check((select count(*) = 1 from public.department_support_mapping where sales_department_id = test.dept('sas-b') and support_department_id = test.dept('sas-b')),
                  'Beta maps to its own Support independently of Alpha (a Support department may serve several Sales departments)');
select test.check((select count(*) = 1 from public.audit_logs where action = 'SUPPORT_MAPPING_SET' and entity_id = test.dept('sas-a') and actor_id = test.id('sa')),
                  'the change is audited with the Super Admin as actor');

\echo '   set_support_mapping: a later change, a future change, replacing a pending change, unmapping'
create or replace function test.sas_in_force(p_sales uuid, p_at timestamptz) returns uuid language sql stable as $$
  select (select m.support_department_id from public.department_support_mapping m where m.sales_department_id = p_sales and m.effective_from <= p_at order by m.effective_from desc limit 1)
$$;
grant execute on function test.sas_in_force(uuid, timestamptz) to authenticated;
create or replace function test.sas_latest_from(p_sales uuid) returns timestamptz language sql stable security definer set search_path = '' as $$
  select max(effective_from) from public.department_support_mapping where sales_department_id = p_sales
$$;
grant execute on function test.sas_latest_from(uuid) to authenticated;
select pg_sleep(0.05);
set role authenticated;
select test.login('sa');
select test.must_fail($$select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-a'), 'not later than the current start', test.sas_latest_from(test.dept('sas-a')))$$,
                      'a change must start after the current mapping started', 'later than the current');
insert into sas_r select 'a2', public.set_support_mapping(test.dept('sas-a'), test.dept('sas-a'), 'Alpha hired its own Support', now() + interval '30 days');
insert into sas_r select 'a3', public.set_support_mapping(test.dept('sas-a'), null, 'second thoughts, replaces the pending change', now() + interval '60 days');
reset role;
select test.check((select (j ->> 'cancelled_pending')::int = 0 from sas_r where k = 'a2'), 'the first future change replaced nothing');
select test.check((select (j ->> 'cancelled_pending')::int = 1 and (j ->> 'version')::int = 2 from sas_r where k = 'a3'), 'a pending change is replaced by the new one (version 2 again, as the cancelled row never started)');
select test.check((select count(*) = 2 from public.department_support_mapping where sales_department_id = test.dept('sas-a')), 'Alpha has exactly two rows: the started one and the pending one');
select test.check(test.sas_in_force(test.dept('sas-a'), now()) = test.dept('sas-b'), 'today Alpha is still served by Beta (nothing changed for existing or new customers)');
select test.check(test.sas_in_force(test.dept('sas-a'), now() + interval '45 days') = test.dept('sas-b'), 'before the pending date Alpha is still served by Beta');
select test.check(test.sas_in_force(test.dept('sas-a'), now() + interval '61 days') is null, 'after the pending "no mapping" date Alpha falls back to its own department (NULL)');
select test.check(test.sas_in_force(test.dept('sas-b'), now()) = test.dept('sas-b'), 'changing Alpha never touched Beta');

\echo '   history: no edit, a started row is never removed, a pending row can be cancelled'
do $$ begin
  begin update public.department_support_mapping set reason = 'edited' where sales_department_id = test.dept('sas-a'); raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then if sqlerrm not like 'VALIDATION_ERROR: A Sales-to-Support mapping cannot be edited%' then raise; end if; end;
  begin delete from public.department_support_mapping where sales_department_id = test.dept('sas-a') and effective_from <= now(); raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then if sqlerrm not like 'VALIDATION_ERROR: A mapping that has started is history%' then raise; end if; end;
  begin insert into public.department_support_mapping (sales_department_id, support_department_id, version, effective_from, reason) values (test.dept('sas-a'), test.dept('sas-b'), 1, now() + interval '90 days', 'duplicate version');
    raise exception 'accepted' using errcode = 'XX999'; exception when unique_violation then null; end;
  begin insert into public.department_support_mapping (sales_department_id, version, effective_from, reason) values (test.dept('sas-b'), 5, now() + interval '90 days', 'x');
    raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
end $$;
select test.check((select count(*) = 2 from public.department_support_mapping where sales_department_id = test.dept('sas-a')), 'the refused edits and deletes left the rows as they were');

\echo '   shared workforce: Support teams only, any department, link and unlink are audited, nobody moves'
set role authenticated;
select test.login('sa');
insert into sas_r select 'l1', public.set_support_department_team(test.dept('sas-a'), test.team('sas-b', 'Support'), true);
insert into sas_r select 'l1again', public.set_support_department_team(test.dept('sas-a'), test.team('sas-b', 'Support'), true);
insert into sas_r select 'l2', public.set_support_department_team(test.dept('sas-b'), test.team('sas-b', 'Support'), true);
select test.must_fail($$select public.set_support_department_team(test.dept('sas-a'), test.team('sas-a', 'Sales'), true)$$, 'a Sales team is refused', 'Choose a Support team');
select test.must_fail($$select public.set_support_department_team(test.dept('sas-a'), gen_random_uuid(), true)$$, 'an unknown team is refused', 'NOT_FOUND');
reset role;
select test.check((select (j ->> 'unchanged')::boolean from sas_r where k = 'l1again') and (select count(*) = 1 from public.support_department_teams where support_department_id = test.dept('sas-a') and unlinked_at is null),
                  'linking twice is a no-op');
select test.check((select count(*) = 2 from public.support_department_teams where team_id = test.team('sas-b', 'Support') and unlinked_at is null),
                  'one Support team may serve two Support departments (Alpha and Beta) with no duplicate account');
set role authenticated;
select test.login('sa');
insert into sas_r select 'u1', public.set_support_department_team(test.dept('sas-a'), test.team('sas-b', 'Support'), false);
insert into sas_r select 'u1again', public.set_support_department_team(test.dept('sas-a'), test.team('sas-b', 'Support'), false);
insert into sas_r select 'l3', public.set_support_department_team(test.dept('sas-a'), test.team('sas-b', 'Support'), true);
reset role;
select test.check((select (j ->> 'unchanged')::boolean from sas_r where k = 'u1again'), 'unlinking twice is a no-op');
select test.check((select count(*) = 2 from public.support_department_teams where support_department_id = test.dept('sas-a')) and
                  (select count(*) = 1 from public.support_department_teams where support_department_id = test.dept('sas-a') and unlinked_at is null),
                  'unlinking keeps the old link as history; linking again adds a new one');
select test.check((select count(*) >= 3 from public.audit_logs where action in ('SUPPORT_TEAM_LINKED', 'SUPPORT_TEAM_UNLINKED') and entity_id in (test.dept('sas-a'), test.dept('sas-b'))), 'links and unlinks are audited');
do $$ begin
  begin delete from public.support_department_teams; raise exception 'accepted' using errcode = 'XX999'; exception when sqlstate 'P0001' then null; end;
  begin update public.support_department_teams set team_id = test.team('sas-a', 'Support'); raise exception 'accepted' using errcode = 'XX999'; exception when sqlstate 'P0001' then null; end;
  begin update public.support_department_teams set unlinked_at = now() where unlinked_at is not null; raise exception 'accepted' using errcode = 'XX999'; exception when sqlstate 'P0001' then null; end;
end $$;
select test.check(true, 'a link cannot be deleted or edited, and a closed link cannot be re-closed');
select test.check((select people from sas_people_before) = (select md5(coalesce(string_agg(concat_ws('|', id, role, department_id, team_id, manager_id), ';' order by id), '')) from public.profiles),
                  'no person changed role, department, team or manager: mapping and linking write no profile');

\echo '   assignments: one current row per customer, Sales snapshot next to the Support side, history is append-only'
create or replace function test.sascust(p_company text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  -- the ownership trigger would place the customer with its owner; this fixture needs it in the synthetic Sales team, so triggers are off for this one insert
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, name, company, phone, lifecycle_stage, department_id, team_id)
  values (test.id('sa'), 'Client ' || p_company, 'SAS ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'LEAD', test.dept('sas-a'), test.team('sas-a', 'Sales')) returning id into v_id;
  perform set_config('session_replication_role', 'origin', true);
  return v_id;
end $$;
do $$
declare v_c uuid := test.sascust('One');
begin
  insert into public.customer_support_assignments (customer_id, sales_department_id, sales_team_id, support_department_id, support_team_id, mapping_id, assignment_type)
  values (v_c, test.dept('sas-a'), test.team('sas-a', 'Sales'), test.dept('sas-b'), test.team('sas-b', 'Support'),
          (select id from public.department_support_mapping where sales_department_id = test.dept('sas-a') and effective_from <= now() order by effective_from desc limit 1), 'ROUTED');
  begin insert into public.customer_support_assignments (customer_id, assignment_type) values (v_c, 'ROUTED'); raise exception 'accepted' using errcode = 'XX999'; exception when unique_violation then null; end;
  begin insert into public.customer_support_assignments (customer_id, assignment_type) values (test.sascust('Two'), 'TRANSFER'); raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
  insert into public.customer_support_assignment_history (customer_id, new_team_id, new_department_id, source, reason)
  values (v_c, test.team('sas-b', 'Support'), test.dept('sas-b'), 'ROUTED', 'routed from the mapping');
  begin update public.customer_support_assignment_history set reason = 'edited' where customer_id = v_c; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then null; end;
  begin insert into public.customer_support_assignment_history (customer_id, source) values (v_c, 'BULK_TRANSFER'); raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
end $$;
select test.check((select count(*) = 1 from public.customer_support_assignments a join public.customers c on c.id = a.customer_id
                    where c.company = 'SAS One' and a.sales_team_id = c.team_id and a.support_team_id <> c.team_id and a.status = 'ACTIVE'),
                  'a customer has one assignment; its Support team differs from the customer''s own (Sales) team and the customers row is untouched');
select test.check((select count(*) = 1 from public.customer_support_assignment_history h join public.customers c on c.id = h.customer_id where c.company = 'SAS One' and h.reason = 'routed from the mapping'),
                  'the history row is stored and was not edited');

\echo '   nothing else changed'
select test.check((select b.depts = (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments
                                       where slug not like 'sas-%') from sas_before b),
                  'every department row (facet_of, facet_division, revenue and unified flags) is byte-identical to before the migration');
select test.check((select b.custs = (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers
                                       where coalesce(company, '') not like 'SAS %') from sas_before b),
                  'customer ownership, department, team and stage are identical to before the migration');
select test.check((select b.tickets = (select count(*) from public.support_tickets) from sas_before b), 'no ticket was added or removed');
select test.check((select b.onboarding = (select md5(coalesce(string_agg(concat_ws('|', customer_id, handover_stage, team_lead_id, team_member_id), ';' order by customer_id), '')) from public.customer_onboarding) from sas_before b),
                  'onboarding hand-over assignments are identical to before the migration');
select test.check((select count(*) = 1 from pg_indexes where indexname = 'departments_facet_unique' and tablename = 'departments'), 'departments_facet_unique is still there');

-- tidy the synthetic rows (history triggers are switched off only for this clean-up)
alter table public.department_support_mapping disable trigger department_support_mapping_guard;
alter table public.support_department_teams disable trigger support_department_teams_guard;
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company like 'SAS %');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company like 'SAS %');
delete from public.customers where company like 'SAS %';
delete from public.support_department_teams where support_department_id in (select id from public.departments where slug like 'sas-%');
delete from public.department_support_mapping where sales_department_id in (select id from public.departments where slug like 'sas-%');
alter table public.department_support_mapping enable trigger department_support_mapping_guard;
alter table public.support_department_teams enable trigger support_department_teams_guard;
-- the audit log is append-only: its guard is switched off only here, so the synthetic departments can be removed (the audit rows reference them)
alter table public.audit_logs disable trigger audit_logs_protect;
delete from public.audit_logs where entity_id in (select id from public.departments where slug like 'sas-%') and action in ('SUPPORT_MAPPING_SET', 'SUPPORT_TEAM_LINKED', 'SUPPORT_TEAM_UNLINKED');
delete from public.teams where department_id in (select id from public.departments where slug like 'sas-%');
delete from public.departments where slug like 'sas-%';
alter table public.audit_logs enable trigger audit_logs_protect;
drop function test.sas_in_force(uuid, timestamptz);
drop function test.sas_latest_from(uuid);
\echo '=== SUPPORT ALLOCATION SCHEMA TESTS PASSED ==='
