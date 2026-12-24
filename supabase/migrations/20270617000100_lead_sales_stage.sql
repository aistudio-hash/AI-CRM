-- =============================================================================
-- The 11-stage Sales pipeline (docs/LEAD_SALES_STAGE.md; PR 2 of the plan in
-- docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md).
--
-- NEW, ASSIGNED, CONTACTED, PITCH_IN_PROGRESS, INTERESTED, DEMO_SCHEDULED, DEMO_COMPLETED, QUOTATION_SENT, NEGOTIATION, WON, LOST.
-- ADDITIVE: three nullable columns on customers, one history table, new functions. lifecycle_stage and lead_status keep working exactly as before:
-- a trigger keeps sales_stage in step when they change (a stage that still fits is kept; otherwise it is derived), and a person moves a LEAD between
-- stages with set_lead_sales_stage (the caller's own row-level security decides who may). WON is never set by hand: it follows lifecycle_stage CUSTOMER,
-- i.e. after Accounts verified the payment and onboarding finished. LOST needs a reason. Every change is written to lead_stage_history and the timeline.
-- Rows made before this migration have sales_stage null; their stage is derived when read (no mass update of customers). Safe to run twice.
-- =============================================================================

alter table public.customers add column if not exists sales_stage text;
alter table public.customers add column if not exists sales_stage_at timestamptz;
alter table public.customers add column if not exists loss_reason text;
alter table public.customers drop constraint if exists customers_sales_stage_check;
alter table public.customers add constraint customers_sales_stage_check check (sales_stage is null or sales_stage in
  ('NEW','ASSIGNED','CONTACTED','PITCH_IN_PROGRESS','INTERESTED','DEMO_SCHEDULED','DEMO_COMPLETED','QUOTATION_SENT','NEGOTIATION','WON','LOST'));
alter table public.customers drop constraint if exists customers_loss_reason_check;
alter table public.customers add constraint customers_loss_reason_check check (loss_reason is null or length(loss_reason) <= 500);

create table if not exists public.lead_stage_history (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  from_stage text,
  to_stage text not null,
  reason text check (reason is null or length(reason) <= 500),
  source text not null check (source in ('MANUAL', 'AUTO')),
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists lead_stage_history_customer_idx on public.lead_stage_history (customer_id, changed_at desc);
alter table public.lead_stage_history enable row level security;
revoke all on table public.lead_stage_history from public, anon, authenticated;   -- read through lead_sales_stage_get

-- The stage a customer's lifecycle and lead status mean on their own.
create or replace function private.sales_stage_derive(p_life text, p_status text)
returns text language sql immutable set search_path = '' as $$
  select case p_life
    when 'CUSTOMER' then 'WON'
    when 'LOST' then 'LOST'
    when 'POTENTIAL' then 'NEGOTIATION'
    when 'ONBOARDING' then 'NEGOTIATION'
    else case p_status when 'CONTACTED' then 'CONTACTED' when 'INTERESTED' then 'INTERESTED' when 'READY_TO_BUY' then 'NEGOTIATION' else 'NEW' end
  end
$$;

-- Does a finer stage still agree with the lifecycle and lead status? (then a status change does not reset it)
create or replace function private.sales_stage_fits(p_stage text, p_life text, p_status text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(case p_stage
    when 'NEW' then p_life = 'LEAD' and p_status = 'NEW'
    when 'ASSIGNED' then p_life = 'LEAD' and p_status = 'NEW'
    when 'CONTACTED' then p_life = 'LEAD' and p_status = 'CONTACTED'
    when 'PITCH_IN_PROGRESS' then p_life = 'LEAD' and p_status in ('CONTACTED', 'INTERESTED')
    when 'INTERESTED' then p_life = 'LEAD' and p_status = 'INTERESTED'
    when 'DEMO_SCHEDULED' then p_life = 'LEAD' and p_status in ('CONTACTED', 'INTERESTED', 'READY_TO_BUY')
    when 'DEMO_COMPLETED' then p_life = 'LEAD' and p_status in ('CONTACTED', 'INTERESTED', 'READY_TO_BUY')
    when 'QUOTATION_SENT' then p_life = 'LEAD' and p_status in ('CONTACTED', 'INTERESTED', 'READY_TO_BUY')
    when 'NEGOTIATION' then (p_life = 'LEAD' and p_status in ('INTERESTED', 'READY_TO_BUY')) or p_life in ('POTENTIAL', 'ONBOARDING')
    when 'WON' then p_life = 'CUSTOMER'
    when 'LOST' then p_life = 'LOST'
    else false end, false)
$$;

-- The stage a person moves a lead to also sets this lead status when the current one does not fit.
create or replace function private.sales_stage_default_status(p_stage text)
returns text language sql immutable set search_path = '' as $$
  select case p_stage when 'NEW' then 'NEW' when 'ASSIGNED' then 'NEW' when 'CONTACTED' then 'CONTACTED' when 'PITCH_IN_PROGRESS' then 'CONTACTED' else 'INTERESTED' end
$$;

create or replace function private.tg_customers_sales_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
  v_new text;
  v_manual boolean;
  v_reason text;
begin
  if tg_op = 'INSERT' then
    if new.sales_stage is null then new.sales_stage := private.sales_stage_derive(new.lifecycle_stage, new.lead_status); end if;
    new.sales_stage_at := now();
    return new;
  end if;
  v_old := coalesce(old.sales_stage, private.sales_stage_derive(old.lifecycle_stage, old.lead_status));
  v_manual := new.sales_stage is distinct from old.sales_stage;
  if v_manual and new.sales_stage is null then return new; end if;   -- cleared: the stage is worked out when read
  if v_manual then
    v_new := new.sales_stage;
  else
    if new.lifecycle_stage is not distinct from old.lifecycle_stage and new.lead_status is not distinct from old.lead_status
       and new.owner_id is not distinct from old.owner_id then
      return new;
    end if;
    v_new := v_old;
    if not private.sales_stage_fits(v_old, new.lifecycle_stage, new.lead_status) then
      v_new := private.sales_stage_derive(new.lifecycle_stage, new.lead_status);
    elsif v_old = 'NEW' and new.owner_id is distinct from old.owner_id and new.lifecycle_stage = 'LEAD' then
      v_new := 'ASSIGNED';   -- handed to someone and not worked yet
    end if;
    if v_new = v_old then return new; end if;
    new.sales_stage := v_new;
  end if;
  if v_new is not distinct from v_old then return new; end if;
  new.sales_stage_at := now();
  v_reason := nullif(btrim(coalesce(current_setting('app.sales_stage_reason', true), '')), '');
  insert into public.lead_stage_history (customer_id, from_stage, to_stage, reason, source, changed_by)
  values (new.id, v_old, v_new, v_reason, case when v_manual then 'MANUAL' else 'AUTO' end, private.my_id());
  if v_manual then
    -- only a person's move is added to the timeline: the automatic ones follow a status / payment change that already has its own entry
    insert into public.customer_activities (customer_id, type, note)
    values (new.id, 'STAGE_CHANGED', left(initcap(replace(lower(v_old), '_', ' ')) || ' → ' || initcap(replace(lower(v_new), '_', ' '))
                                           || coalesce('. ' || v_reason, ''), 5000));
    perform private.write_audit('LEAD_STAGE_CHANGED', 'customer', new.id, new.department_id, new.team_id,
      jsonb_build_object('from', v_old, 'to', v_new, 'reason', v_reason));
  end if;
  return new;
end $$;
revoke all on function private.tg_customers_sales_stage() from public, anon, authenticated;

drop trigger if exists customers_sales_stage on public.customers;
create trigger customers_sales_stage before insert or update of lifecycle_stage, lead_status, owner_id, sales_stage on public.customers
  for each row execute function private.tg_customers_sales_stage();

-- A person moves a LEAD to another stage. SECURITY DEFINER because the stage columns are not writable by the caller directly; the caller must be allowed to work
-- on the customer (private.lock_accessible_customer, the check move_customer_to_potential uses), otherwise NOT_FOUND.
create or replace function public.set_lead_sales_stage(p_lead uuid, p_stage text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers;
  v_stage text := upper(btrim(coalesce(p_stage, '')));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_cur text;
  v_status text;
begin
  if v_stage not in ('NEW','ASSIGNED','CONTACTED','PITCH_IN_PROGRESS','INTERESTED','DEMO_SCHEDULED','DEMO_COMPLETED','QUOTATION_SENT','NEGOTIATION','WON','LOST') then
    raise exception 'VALIDATION_ERROR: Choose a stage from the list.' using errcode = 'P0001';
  end if;
  if v_stage = 'WON' then
    raise exception 'VALIDATION_ERROR: A lead becomes Won by itself once Accounts has verified the payment and the customer is created. It cannot be set by hand.' using errcode = 'P0001';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: Keep the reason within 500 characters.' using errcode = 'P0001';
  end if;
  c := private.lock_accessible_customer(p_lead);
  if c.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  if c.lifecycle_stage not in ('LEAD', 'LOST') then
    raise exception 'CONFLICT: This customer is past the lead stage. Its stage follows the payment and onboarding steps.' using errcode = 'P0001';
  end if;
  v_cur := coalesce(c.sales_stage, private.sales_stage_derive(c.lifecycle_stage, c.lead_status));
  if v_cur = v_stage then
    return jsonb_build_object('stage', v_stage, 'changed', false);
  end if;
  if v_stage = 'LOST' and (v_reason is null or length(v_reason) < 3) then
    raise exception 'VALIDATION_ERROR: Enter the reason this lead was lost.' using errcode = 'P0001';
  end if;
  v_status := case when v_stage = 'LOST' or private.sales_stage_fits(v_stage, 'LEAD', c.lead_status) then c.lead_status
                   else private.sales_stage_default_status(v_stage) end;
  perform set_config('app.sales_stage_reason', coalesce(v_reason, ''), true);
  update public.customers
     set sales_stage = v_stage,
         lifecycle_stage = case when v_stage = 'LOST' then 'LOST' else 'LEAD' end,
         lead_status = v_status,
         loss_reason = case when v_stage = 'LOST' then v_reason else null end
   where id = p_lead;
  perform set_config('app.sales_stage_reason', '', true);
  return jsonb_build_object('stage', v_stage, 'changed', true);
end $$;
revoke all on function public.set_lead_sales_stage(uuid, text, text) from public, anon;
grant execute on function public.set_lead_sales_stage(uuid, text, text) to authenticated;

-- The stage, whether the caller may move it, and its history (newest first). Only for a customer the caller may see.
create or replace function public.lead_sales_stage_get(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
begin
  if not private.can_view_customer(p_lead) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = p_lead;
  return jsonb_build_object(
    'stage', coalesce(c.sales_stage, private.sales_stage_derive(c.lifecycle_stage, c.lead_status)),
    'since', coalesce(c.sales_stage_at, c.stage_changed_at),
    'lossReason', c.loss_reason,
    'canChange', c.lifecycle_stage in ('LEAD', 'LOST') and c.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' and private.can_access_customer(p_lead),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'from', h.from_stage, 'to', h.to_stage, 'reason', h.reason, 'source', h.source,
                                         'by', p.full_name, 'at', h.changed_at) order by h.changed_at desc)
                           from (select * from public.lead_stage_history where customer_id = p_lead order by changed_at desc limit 100) h
                           left join public.profiles p on p.id = h.changed_by), '[]'::jsonb));
end $$;
revoke all on function public.lead_sales_stage_get(uuid) from public, anon;
grant execute on function public.lead_sales_stage_get(uuid) to authenticated;

notify pgrst, 'reload schema';
