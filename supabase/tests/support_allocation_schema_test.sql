-- =============================================================================
-- Support allocation, step 1 (migration 20270427000100): the tables only. They must exist, be closed to every role, keep their history, and
-- change nothing else. Own synthetic departments (sas-a, sas-b) and teams. Runs after the other suites.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 123. Support allocation: schema'
reset role;

-- a snapshot of everything the step must not touch: the department rows (facets included) and the customers' ownership columns
create temp table sas_before as
  select (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments) as depts,
         (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers) as custs,
         (select count(*) from public.support_tickets) as tickets,
         (select md5(coalesce(string_agg(concat_ws('|', customer_id, handover_stage, team_lead_id, team_member_id), ';' order by customer_id), '')) from public.customer_onboarding) as onboarding;

\i supabase/migrations/20270427000100_support_allocation_schema.sql
\i supabase/migrations/20270427000100_support_allocation_schema.sql

\echo '   the four tables exist, with row level security, and nobody has a table grant'
select test.check((select count(*) = 4 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
                      and c.relname in ('support_unit_config', 'support_unit_config_teams', 'customer_support_assignments', 'customer_support_assignment_history')),
                  'the four Support allocation tables exist with row level security on');
select test.check((select not exists (
                     select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['support_unit_config', 'support_unit_config_teams', 'customer_support_assignments', 'customer_support_assignment_history']) t,
                          unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
                     where has_table_privilege(r, 'public.' || t, p))),
                  'anon and authenticated hold no privilege on any of the four tables');
select test.check((select count(*) = 0 from public.support_unit_config) and (select count(*) = 0 from public.support_unit_config_teams)
                  and (select count(*) = 0 from public.customer_support_assignments) and (select count(*) = 0 from public.customer_support_assignment_history),
                  'the migration moves and records nothing: every table is empty');

-- a customer's table and a real role: an authenticated user cannot read or write them even when the table grant is the only thing in the way
set role authenticated;
do $$ begin
  begin perform 1 from public.support_unit_config limit 1; raise exception 'readable'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.customer_support_assignments limit 1; raise exception 'readable'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select test.check(true, 'an authenticated user cannot read the configuration or the assignments');

-- fixtures: two business units with a Sales team and a Support team each, and a third (unified) department
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company like 'SAS %');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company like 'SAS %');
delete from public.customers where company like 'SAS %';
alter table public.support_unit_config disable trigger support_unit_config_guard;
alter table public.support_unit_config_teams disable trigger support_unit_config_teams_guard;
delete from public.support_unit_config_teams where config_id in (select id from public.support_unit_config where unit_department_id in (select id from public.departments where slug like 'sas-%'));
delete from public.support_unit_config where unit_department_id in (select id from public.departments where slug like 'sas-%');
alter table public.support_unit_config enable trigger support_unit_config_guard;
alter table public.support_unit_config_teams enable trigger support_unit_config_teams_guard;
delete from public.teams where department_id in (select id from public.departments where slug like 'sas-%');
delete from public.departments where slug like 'sas-%';
insert into public.departments (slug, name) values ('sas-a', 'SAS Alpha'), ('sas-b', 'SAS Beta');
insert into public.teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from public.departments d where d.slug like 'sas-%';
insert into public.teams (department_id, name, division) select d.id, 'Sales', 'SALES' from public.departments d where d.slug like 'sas-%';

\echo '   configuration: modes, reason, one current version per unit, versions of different units are independent'
insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason)
  values (test.dept('sas-a'), 1, 'COMMON', '2027-01-01 00:00+00', 'Starting point: Common Support');
select test.check((select count(*) = 1 from public.support_unit_config where unit_department_id = test.dept('sas-a') and superseded_at is null), 'a unit starts with one current version');
do $$ begin
  begin insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason) values (test.dept('sas-a'), 2, 'DEDICATED', now(), 'second current');
    raise exception 'accepted' using errcode = 'XX999'; exception when unique_violation then null; end;
  begin insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason) values (test.dept('sas-b'), 1, 'HYBRID', now(), 'bad mode');
    raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
  begin insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason) values (test.dept('sas-b'), 1, 'COMMON', now(), '  ');
    raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
  begin insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason) values (test.dept('sas-a'), 1, 'COMMON', now(), 'duplicate version');
    raise exception 'accepted' using errcode = 'XX999'; exception when unique_violation then null; end;
end $$;
select test.check(true, 'a second current version, an unknown mode, a blank reason and a repeated version number are all refused');

-- a new version closes the old one; another unit is not touched by it
insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason)
  values (test.dept('sas-b'), 1, 'COMMON', '2027-01-01 00:00+00', 'Starting point: Common Support');
update public.support_unit_config set superseded_at = '2027-06-01 00:00+00' where unit_department_id = test.dept('sas-a') and version = 1;
insert into public.support_unit_config (unit_department_id, version, mode, effective_from, reason)
  values (test.dept('sas-a'), 2, 'DEDICATED', '2027-06-01 00:00+00', 'Alpha hired its own Support team');
select test.check((select count(*) = 1 from public.support_unit_config where unit_department_id = test.dept('sas-a') and superseded_at is null and version = 2), 'Alpha now has version 2 as its current version');
select test.check((select mode = 'COMMON' and superseded_at is null and version = 1 from public.support_unit_config where unit_department_id = test.dept('sas-b')),
                  'changing Alpha did not touch Beta: Beta is still on Common Support, version 1, current');

\echo '   configuration is history: no edits, no deletes, a closed version stays closed'
do $$ begin
  begin update public.support_unit_config set mode = 'COMMON' where unit_department_id = test.dept('sas-a') and version = 2; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then if sqlerrm not like 'VALIDATION_ERROR: A Support configuration cannot be edited%' then raise; end if; end;
  begin update public.support_unit_config set effective_from = '2020-01-01' where unit_department_id = test.dept('sas-a') and version = 2; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then null; end;
  begin delete from public.support_unit_config where unit_department_id = test.dept('sas-a') and version = 1; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then if sqlerrm not like 'VALIDATION_ERROR: A Support configuration is history%' then raise; end if; end;
  begin update public.support_unit_config set superseded_at = now() where unit_department_id = test.dept('sas-a') and version = 1; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then if sqlerrm not like 'VALIDATION_ERROR: This Support configuration is already closed%' then raise; end if; end;
end $$;
select test.check((select mode = 'DEDICATED' from public.support_unit_config where unit_department_id = test.dept('sas-a') and version = 2), 'the stored version is unchanged after the refused edits');

\echo '   configuration teams: existing Support teams only, fixed once added, any department'
insert into public.support_unit_config_teams (config_id, team_id)
  select c.id, test.team('sas-b', 'Support') from public.support_unit_config c where c.unit_department_id = test.dept('sas-a') and c.version = 2;
select test.check((select count(*) = 1 from public.support_unit_config_teams t join public.support_unit_config c on c.id = t.config_id
                    where c.unit_department_id = test.dept('sas-a') and t.team_id = test.team('sas-b', 'Support')),
                  'a unit may use a Support team of another department (Alpha dedicated team sits in Beta)');
do $$ begin
  begin insert into public.support_unit_config_teams (config_id, team_id)
          select c.id, test.team('sas-a', 'Sales') from public.support_unit_config c where c.unit_department_id = test.dept('sas-a') and c.version = 2; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then if sqlerrm not like 'VALIDATION_ERROR: Choose a Support team%' then raise; end if; end;
  begin delete from public.support_unit_config_teams; raise exception 'accepted' using errcode = 'XX999'; exception when sqlstate 'P0001' then null; end;
  begin update public.support_unit_config_teams set team_id = test.team('sas-a', 'Support'); raise exception 'accepted' using errcode = 'XX999'; exception when sqlstate 'P0001' then null; end;
end $$;
select test.check(true, 'a Sales team, a deletion and a change of team are refused');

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
  insert into public.customer_support_assignments (customer_id, sales_department_id, sales_team_id, support_team_id, support_department_id, support_mode, assignment_type)
  values (v_c, test.dept('sas-a'), test.team('sas-a', 'Sales'), test.team('sas-b', 'Support'), test.dept('sas-b'), 'COMMON', 'BACKFILL');
  begin insert into public.customer_support_assignments (customer_id, assignment_type) values (v_c, 'ROUTED'); raise exception 'accepted' using errcode = 'XX999'; exception when unique_violation then null; end;
  begin insert into public.customer_support_assignments (customer_id, assignment_type) values (test.sascust('Two'), 'TRANSFER'); raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
  begin insert into public.customer_support_assignments (customer_id, assignment_type, support_mode) values (test.sascust('Three'), 'ROUTED', 'HYBRID'); raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
  insert into public.customer_support_assignment_history (customer_id, new_team_id, new_department_id, source, reason)
  values (v_c, test.team('sas-b', 'Support'), test.dept('sas-b'), 'BACKFILL', 'recorded from what already existed');
  begin update public.customer_support_assignment_history set reason = 'edited' where customer_id = v_c; raise exception 'accepted' using errcode = 'XX999';
    exception when sqlstate 'P0001' then null; end;
  begin insert into public.customer_support_assignment_history (customer_id, source) values (v_c, 'BULK_TRANSFER'); raise exception 'accepted' using errcode = 'XX999'; exception when check_violation then null; end;
end $$;
select test.check((select count(*) = 1 from public.customer_support_assignments a join public.customers c on c.id = a.customer_id
                    where c.company = 'SAS One' and a.sales_team_id = c.team_id and a.support_team_id <> c.team_id and a.status = 'ACTIVE'),
                  'a customer has one assignment; its Support team differs from the customer''s own (Sales) team and the customers row is untouched');
select test.check((select count(*) = 1 from public.customer_support_assignment_history h join public.customers c on c.id = h.customer_id where c.company = 'SAS One' and h.reason = 'recorded from what already existed'),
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

-- tidy the synthetic rows
alter table public.support_unit_config disable trigger support_unit_config_guard;
alter table public.support_unit_config_teams disable trigger support_unit_config_teams_guard;
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company like 'SAS %');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company like 'SAS %');
delete from public.customers where company like 'SAS %';
delete from public.support_unit_config_teams where config_id in (select id from public.support_unit_config where unit_department_id in (select id from public.departments where slug like 'sas-%'));
delete from public.support_unit_config where unit_department_id in (select id from public.departments where slug like 'sas-%');
alter table public.support_unit_config enable trigger support_unit_config_guard;
alter table public.support_unit_config_teams enable trigger support_unit_config_teams_guard;
delete from public.teams where department_id in (select id from public.departments where slug like 'sas-%');
delete from public.departments where slug like 'sas-%';
\echo '=== SUPPORT ALLOCATION SCHEMA TESTS PASSED ==='
