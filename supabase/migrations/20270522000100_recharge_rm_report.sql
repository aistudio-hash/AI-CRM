-- Recharges: the RM report with its buckets kept apart and filters, plus a snapshot of the customer's department and the RM's name.
-- Additive and safe to run twice. recharge_rm_performance (3 arguments) is left as it is so the old screen keeps working before this runs.
--
-- Buckets (every recharge is in exactly one; amounts are total_amount = recharge amount + GST, counted once):
--   PENDING       payment_status PENDING_VERIFICATION (Accounts has not decided)
--   VERIFIED      PAYMENT_RECEIVED and no invoice yet
--   COMPLETED     PAYMENT_RECEIVED and the invoice is generated (sent or not)
--   REJECTED      REJECTED (sent back by Accounts)
--   NOT_RECEIVED  PAYMENT_NOT_RECEIVED
-- "Received" (verified + completed) is what the old report called the verified total. Nothing here credits a wallet or an incentive.

alter table public.support_recharges
  add column if not exists customer_department_id uuid references public.departments (id) on delete set null,
  add column if not exists rm_name text;

-- who the recharge is attributed to, and the customer's department, as they were when the recharge was recorded
create or replace function private.tg_support_recharges_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_id is not null and new.customer_department_id is null then
    select c.department_id into new.customer_department_id from public.customers c where c.id = new.customer_id;
  end if;
  if new.rm_id is not null and new.rm_name is null then
    select p.full_name into new.rm_name from public.profiles p where p.id = new.rm_id;
  end if;
  return new;
end $$;
revoke all on function private.tg_support_recharges_snapshot() from public, anon, authenticated;
drop trigger if exists support_recharges_snapshot on public.support_recharges;
create trigger support_recharges_snapshot before insert on public.support_recharges for each row execute function private.tg_support_recharges_snapshot();

-- the recharges made before this existed get the same snapshot (only where it is empty; nothing else changes)
update public.support_recharges r set customer_department_id = c.department_id
  from public.customers c where c.id = r.customer_id and r.customer_department_id is null and c.department_id is not null;
update public.support_recharges r set rm_name = p.full_name
  from public.profiles p where p.id = r.rm_id and r.rm_name is null;

create index if not exists support_recharges_rm_date_idx on public.support_recharges (rm_id, recharge_date desc) where rm_id is not null;
create index if not exists support_recharges_customer_idx on public.support_recharges (customer_id) where customer_id is not null;
create index if not exists support_recharges_cust_dept_idx on public.support_recharges (customer_department_id) where customer_department_id is not null;
create index if not exists support_recharges_payment_idx on public.support_recharges (payment_status, recharge_date desc);

-- Per RM: Panel and Message counts and amounts, the total received, and every bucket apart. Computed from the rows each time (no counters).
create or replace function public.recharge_rm_report(
  p_from date default null, p_to date default null, p_rm uuid default null, p_kind text default null,
  p_customer uuid default null, p_department uuid default null, p_status text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := nullif(btrim(coalesce(p_kind, '')), '');
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_out jsonb;
begin
  if private.recharge_role() is null then
    raise exception 'FORBIDDEN: Recharges are for the Support team and Accounts.' using errcode = '42501';
  end if;
  if v_kind is not null and v_kind not in ('PANEL', 'MESSAGE') then
    raise exception 'VALIDATION_ERROR: Choose Panel or Message.' using errcode = 'P0001';
  end if;
  if v_status is not null and v_status not in ('PENDING', 'VERIFIED', 'COMPLETED', 'REJECTED', 'NOT_RECEIVED') then
    raise exception 'VALIDATION_ERROR: Choose Pending, Verified, Completed, Rejected or Not received.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'VALIDATION_ERROR: The "from" date must not be after the "to" date.' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t."totalAmount" desc, t."rmName"), '[]'::jsonb) into v_out from (
    select r.rm_id as "rmId", coalesce((select p.full_name from public.profiles p where p.id = r.rm_id), max(r.rm_name), 'Unknown') as "rmName",
           coalesce(sum(r.total_amount) filter (where b.bucket in ('VERIFIED', 'COMPLETED') and r.kind = 'PANEL'), 0) as "panelAmount",
           coalesce(sum(r.total_amount) filter (where b.bucket in ('VERIFIED', 'COMPLETED') and r.kind = 'MESSAGE'), 0) as "messageAmount",
           coalesce(sum(r.total_amount) filter (where b.bucket in ('VERIFIED', 'COMPLETED')), 0) as "totalAmount",
           coalesce(sum(r.recharge_amount) filter (where b.bucket in ('VERIFIED', 'COMPLETED')), 0) as "rechargeAmount",
           coalesce(sum(r.gst_amount) filter (where b.bucket in ('VERIFIED', 'COMPLETED')), 0) as "gstAmount",
           count(*) filter (where b.bucket in ('VERIFIED', 'COMPLETED') and r.kind = 'PANEL') as "panelCount",
           count(*) filter (where b.bucket in ('VERIFIED', 'COMPLETED') and r.kind = 'MESSAGE') as "messageCount",
           count(*) filter (where b.bucket in ('VERIFIED', 'COMPLETED')) as "totalCount",
           coalesce(sum(r.total_amount) filter (where b.bucket = 'PENDING'), 0) as "pendingAmount",
           count(*) filter (where b.bucket = 'PENDING') as "pendingCount",
           coalesce(sum(r.total_amount) filter (where b.bucket = 'VERIFIED'), 0) as "verifiedAmount",
           count(*) filter (where b.bucket = 'VERIFIED') as "verifiedCount",
           coalesce(sum(r.total_amount) filter (where b.bucket = 'COMPLETED'), 0) as "completedAmount",
           count(*) filter (where b.bucket = 'COMPLETED') as "completedCount",
           coalesce(sum(r.total_amount) filter (where b.bucket = 'REJECTED'), 0) as "rejectedAmount",
           count(*) filter (where b.bucket = 'REJECTED') as "rejectedCount",
           coalesce(sum(r.total_amount) filter (where b.bucket = 'NOT_RECEIVED'), 0) as "notReceivedAmount",
           count(*) filter (where b.bucket = 'NOT_RECEIVED') as "notReceivedCount"
      from public.support_recharges r
     cross join lateral (select case when r.payment_status = 'PENDING_VERIFICATION' then 'PENDING'
                                     when r.payment_status = 'PAYMENT_RECEIVED' and r.invoice_status = 'NOT_GENERATED' then 'VERIFIED'
                                     when r.payment_status = 'PAYMENT_RECEIVED' then 'COMPLETED'
                                     when r.payment_status = 'PAYMENT_NOT_RECEIVED' then 'NOT_RECEIVED'
                                     when r.payment_status = 'REJECTED' then 'REJECTED' end as bucket) b
     where r.rm_id is not null and private.recharge_visible(r)
       and (p_rm is null or r.rm_id = p_rm) and (v_kind is null or r.kind = v_kind)
       and (p_customer is null or r.customer_id = p_customer) and (p_department is null or r.customer_department_id = p_department)
       and (v_status is null or b.bucket = v_status)
       and (p_from is null or r.recharge_date >= p_from) and (p_to is null or r.recharge_date <= p_to)
     group by r.rm_id) t;
  return v_out;
end $$;
revoke all on function public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text) from public, anon;
grant execute on function public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text) to authenticated;

-- The choices of the report's filters: only RMs, customers and departments that appear on recharges the caller may see.
create or replace function public.recharge_report_filters()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if private.recharge_role() is null then
    raise exception 'FORBIDDEN: Recharges are for the Support team and Accounts.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'rms', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name), '[]'::jsonb)
              from (select distinct r.rm_id as id, coalesce((select p.full_name from public.profiles p where p.id = r.rm_id), r.rm_name, 'Unknown') as name
                      from public.support_recharges r where r.rm_id is not null and private.recharge_visible(r)) x),
    'customers', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name), '[]'::jsonb)
                    from (select distinct r.customer_id as id, r.customer_name as name
                            from public.support_recharges r where r.customer_id is not null and private.recharge_visible(r) order by r.customer_name limit 500) x),
    'departments', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name), '[]'::jsonb)
                      from (select distinct d.id, d.name from public.support_recharges r join public.departments d on d.id = r.customer_department_id
                             where private.recharge_visible(r)) x));
end $$;
revoke all on function public.recharge_report_filters() from public, anon;
grant execute on function public.recharge_report_filters() to authenticated;

notify pgrst, 'reload schema';
