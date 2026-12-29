-- =============================================================================
-- A database that ran both versions of the sales stages (migration 20270709000200): the older version's trigger refuses every change of a lead's
-- status; after the migration they are saved and recorded again. Everything happens in one transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 200. Sales stages: the older version''s trigger is removed'
reset role;
select set_config('request.jwt.claims', '', false);
begin;
-- as 20270617000100_lead_sales_stage.sql (staging only) leaves it on top of main's table: its own allowed values, and a trigger that writes "reason"
alter table public.customers drop constraint if exists customers_sales_stage_check;
alter table public.customers add constraint customers_sales_stage_check check (sales_stage is null or sales_stage in
  ('NEW','ASSIGNED','CONTACTED','PITCH_IN_PROGRESS','INTERESTED','DEMO_SCHEDULED','DEMO_COMPLETED','QUOTATION_SENT','NEGOTIATION','WON','LOST')) not valid;
create or replace function private.tg_customers_sales_stage() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.sales_stage is null then new.sales_stage := 'NEW'; end if;
    return new;
  end if;
  if new.lead_status is distinct from old.lead_status or new.lifecycle_stage is distinct from old.lifecycle_stage then
    insert into public.lead_stage_history (customer_id, from_stage, to_stage, reason, source, changed_by)
    values (new.id, 'NEW', 'CONTACTED', null, 'AUTO', private.my_id());
  end if;
  return new;
end $$;
drop trigger if exists customers_sales_stage on public.customers;
create trigger customers_sales_stage before insert or update of lifecycle_stage, lead_status, owner_id, sales_stage on public.customers
  for each row execute function private.tg_customers_sales_stage();
insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone)
  select p.id, 'LEAD', 'NEW', 'OST Lead', 'OST Shop', '7332200001' from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES'
   where p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' order by p.created_at, p.id limit 1;
select test.must_fail($$update public.customers set lead_status = 'CONTACTED' where name = 'OST Lead'$$, 'with both versions, a lead''s status cannot be saved (the problem)', 'reason');

\i supabase/migrations/20270709000200_remove_older_stage_trigger.sql
\i supabase/migrations/20270709000200_remove_older_stage_trigger.sql

select test.check((select sales_stage = 'NEW' from public.customers where name = 'OST Lead'), 'the lead added meanwhile is not changed');
select test.check((select private.sales_stage_of(lifecycle_stage, lead_status, sales_stage, 'TEAM_MEMBER') = 'ASSIGNED' from public.customers where name = 'OST Lead'),
  'and its stage reads as main''s stages do');
update public.customers set lead_status = 'CONTACTED' where name = 'OST Lead';
select test.check((select count(*) = 1 from public.lead_stage_history h join public.customers c on c.id = h.customer_id where c.name = 'OST Lead' and h.to_stage = 'CONTACTED'),
  'its status is saved and the change is in the stage history, once');
update public.customers set sales_stage = 'NEW_LEAD', lead_status = 'NEW' where name = 'OST Lead';
select test.check((select sales_stage = 'NEW_LEAD' from public.customers where name = 'OST Lead'), 'main''s first stage is allowed again');
select test.must_fail($$update public.customers set sales_stage = 'ANYTHING' where name = 'OST Lead'$$, 'a stage of neither version is still refused', 'customers_sales_stage_check');
select test.check((select count(*) = 2 from pg_trigger where tgrelid = 'public.customers'::regclass and tgname in ('customers_stage_history_ins', 'customers_stage_history_upd')),
  'main''s own stage triggers are still there');
rollback;
\echo '--- 200. OK'
