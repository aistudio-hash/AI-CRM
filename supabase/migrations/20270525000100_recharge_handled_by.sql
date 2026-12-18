-- =============================================================================
-- Recharges: who handled the recharge, kept apart from the customer's own Relationship Manager.
--   * support_recharges.rm_id stays "the employee the recharge is attributed to" (the handler; every report reads it). New: assigned_rm_id / assigned_rm_name
--     keep the customer's own Relationship Manager as it was when the recharge was recorded, frozen with the recharge, so a later change of the customer's RM
--     moves neither. Recharges made before this get assigned_rm_id = rm_id (until now the credited person always was the customer's RM).
--   * The people who may be chosen are the active Support members (and the Department Head) of the CUSTOMER'S department, with their designation:
--     recharge_rm_choices(p_customer). The database checks the pick again in recharge_create; nothing is trusted from the browser.
--   * recharge_json carries the original RM and the customer's department (Accounts see both next to the handler); the report has an "original RM" filter and
--     shows, per handler, how much confirmed money was for customers of colleagues (coveredAmount / coveredCount).
-- Additive and safe to run twice. The customer's own assignment is never changed. Nothing here touches a wallet, a salary or an incentive.
-- =============================================================================

alter table public.support_recharges
  add column if not exists assigned_rm_id uuid references public.profiles (id) on delete set null,
  add column if not exists assigned_rm_name text;

-- the snapshot taken when the recharge is recorded: the customer's department, the handler's name, and the customer's own RM and name
create or replace function private.tg_support_recharges_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_id is not null and new.customer_department_id is null then
    select c.department_id into new.customer_department_id from public.customers c where c.id = new.customer_id;
  end if;
  if new.rm_id is not null and new.rm_name is null then
    select p.full_name into new.rm_name from public.profiles p where p.id = new.rm_id;
  end if;
  if new.customer_id is not null and new.assigned_rm_id is null then
    new.assigned_rm_id := private.support_member_of(new.customer_id);
  end if;
  if new.assigned_rm_id is not null and new.assigned_rm_name is null then
    select p.full_name into new.assigned_rm_name from public.profiles p where p.id = new.assigned_rm_id;
  end if;
  return new;
end $$;
revoke all on function private.tg_support_recharges_snapshot() from public, anon, authenticated;
drop trigger if exists support_recharges_snapshot on public.support_recharges;
create trigger support_recharges_snapshot before insert on public.support_recharges for each row execute function private.tg_support_recharges_snapshot();

-- once set, the customer's own RM on a recharge is never rewritten
create or replace function private.tg_support_recharges_assigned_frozen()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.assigned_rm_id is not null and new.assigned_rm_id is distinct from old.assigned_rm_id then
    raise exception 'FORBIDDEN: The customer''s Relationship Manager of a recharge cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.tg_support_recharges_assigned_frozen() from public, anon, authenticated;
drop trigger if exists support_recharges_assigned_frozen on public.support_recharges;
create trigger support_recharges_assigned_frozen before update on public.support_recharges for each row execute function private.tg_support_recharges_assigned_frozen();

-- the recharges made before this: the credited person was the customer's own RM
update public.support_recharges set assigned_rm_id = rm_id where assigned_rm_id is null and rm_id is not null;
update public.support_recharges r set assigned_rm_name = coalesce(r.rm_name, p.full_name)
  from public.profiles p where p.id = r.assigned_rm_id and r.assigned_rm_name is null;
create index if not exists support_recharges_assigned_rm_idx on public.support_recharges (assigned_rm_id) where assigned_rm_id is not null;

-- the people the recorder may choose from, in the customer's department: [{id, name, role, designation, teamName}]
drop function if exists public.recharge_rm_choices();
create or replace function public.recharge_rm_choices(p_customer uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  v_dept uuid;
  v_out jsonb;
begin
  if coalesce(private.recharge_role() in ('MEMBER', 'LEAD', 'HEAD'), false) is not true then
    raise exception 'FORBIDDEN: Recharges are recorded by the Support team.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  v_dept := coalesce(private.my_department_id(), me.department_id);
  if p_customer is not null then
    select c.department_id into v_dept from public.customers c
     where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and private.can_view_customer(c.id);
    if not found then
      raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
    end if;
    v_dept := coalesce(v_dept, private.my_department_id(), me.department_id);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role, 'teamName', t.name,
           'designation', coalesce((select nullif(btrim(h.designation), '') from public.hr_employees h where h.profile_id = p.id order by h.id limit 1),
                                   nullif(btrim(p."position"), ''),
                                   case p.role when 'DEPARTMENT_HEAD' then 'Department Head' when 'TEAM_HEAD' then 'Team Lead' else 'Team Member' end))
         order by p.full_name, p.id), '[]'::jsonb) into v_out
    from public.profiles p left join public.teams t on t.id = p.team_id
   where private.recharge_rm_ok(p.id, v_dept);
  return v_out;
end $$;
revoke all on function public.recharge_rm_choices(uuid) from public, anon;
grant execute on function public.recharge_rm_choices(uuid) to authenticated;

-- the recharge as the screens read it: with the customer's own RM and the customer's department
create or replace function private.recharge_json(r public.support_recharges)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f public.support_recharge_files;
  v_by text; v_rm text; v_team text; v_ver text; v_arm text; v_cdept text;
begin
  select * into f from public.support_recharge_files where id = r.screenshot_id and status = 'READY';
  select p.full_name into v_by from public.profiles p where p.id = r.created_by;
  select p.full_name into v_rm from public.profiles p where p.id = r.rm_id;
  select coalesce(p.full_name, r.assigned_rm_name) into v_arm from (select 1) o left join public.profiles p on p.id = r.assigned_rm_id;
  select d.name into v_cdept from public.departments d where d.id = r.customer_department_id;
  select p.full_name into v_ver from public.profiles p where p.id = r.payment_verified_by;
  select t.name into v_team from public.teams t where t.id = r.team_id;
  return jsonb_build_object(
    'id', r.id,
    'reference', (case r.kind when 'PANEL' then 'PRC-' else 'MRC-' end) || lpad(r.ref_no::text, 5, '0'),
    'kind', r.kind,
    'customerId', r.customer_id,
    'customerName', r.customer_name,
    'customerEmail', r.customer_email,
    'customerPhone', r.customer_phone,
    'customerAddress', r.customer_address,
    'customerGstin', r.customer_gstin,
    'rmId', r.rm_id,
    'rmName', v_rm,
    'assignedRmId', r.assigned_rm_id,
    'assignedRmName', v_arm,
    'customerDepartmentId', r.customer_department_id,
    'customerDepartmentName', v_cdept,
    'rechargeDate', r.recharge_date,
    'billingType', r.billing_type,
    'rechargeAmount', r.recharge_amount,
    'gstAmount', r.gst_amount,
    'totalAmount', r.total_amount,
    'paymentReference', r.payment_reference,
    'remarks', r.remarks,
    'supportStatus', 'SUBMITTED',
    'submittedAt', r.submitted_at,
    'paymentStatus', r.payment_status,
    'paymentNote', r.payment_note,
    'paymentVerifiedAt', r.payment_verified_at,
    'paymentVerifiedByName', v_ver,
    'invoiceStatus', r.invoice_status,
    'createdById', r.created_by,
    'createdByName', v_by,
    'teamName', v_team,
    'createdAt', r.created_at,
    'updatedAt', r.updated_at,
    'screenshot', case when f.id is null then null
                  else jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type, 'size', f.size_bytes) end,
    'canEdit', private.recharge_can_edit(r),
    'canCorrect', private.recharge_can_correct(r),
    'verifyActions', to_jsonb(private.recharge_verify_actions(r))
  );
end $$;

-- recharge_create: the person chosen must belong to the customer's department
create or replace function public.recharge_create(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  v_role text := private.recharge_role();
  v_kind text := upper(btrim(coalesce(p ->> 'kind', '')));
  v_req uuid := private.try_uuid(p ->> 'requestId');
  v_file uuid := private.try_uuid(p ->> 'screenshotId');
  v_customer uuid := private.try_uuid(p ->> 'customerId');
  c public.customers;
  v_rm uuid;
  v_default uuid;
  v_pick uuid := private.try_uuid(p ->> 'rmId');
  v_clean jsonb;
  r public.support_recharges;
begin
  if v_role is null or v_role in ('SUPER_ADMIN', 'ACCOUNTS') then
    raise exception 'FORBIDDEN: Recharges are recorded by the Support team.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  if me.department_id is null then
    raise exception 'FORBIDDEN: Your profile has no department.' using errcode = '42501';
  end if;
  if v_kind not in ('PANEL', 'MESSAGE') then
    raise exception 'VALIDATION_ERROR: Choose Panel Recharge or Message Recharge.' using errcode = 'P0001';
  end if;
  -- a double click or a retry returns the record already saved
  if v_req is not null then
    select * into r from public.support_recharges where created_by = me.id and client_request_id = v_req;
    if r.id is not null then
      return private.recharge_json(r);
    end if;
  end if;
  if v_customer is null then
    raise exception 'VALIDATION_ERROR: Choose the customer.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = v_customer and lifecycle_stage in ('ONBOARDING', 'CUSTOMER');
  if c.id is null or not private.can_view_customer(c.id) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  -- the Relationship Manager is the customer's own, unless the recorder chose another Support member of the department for this recharge (the customer's own
  -- assignment is not changed). It is never taken from the request unless it passes private.recharge_rm_ok.
  v_default := private.support_member_of(c.id);
  if nullif(btrim(coalesce(p ->> 'rmId', '')), '') is not null and v_pick is null then
    raise exception 'VALIDATION_ERROR: Choose the Relationship Manager from the list.' using errcode = 'P0001';
  end if;
  v_rm := coalesce(v_pick, v_default);
  if v_rm is null then
    raise exception 'CONFLICT: This customer has no Relationship Manager yet. Choose one for this recharge, or ask your Team Lead to assign one.' using errcode = 'P0001';
  end if;
  if v_rm is distinct from v_default and not private.recharge_rm_ok(v_rm, coalesce(c.department_id, private.my_department_id(), me.department_id)) then
    raise exception 'VALIDATION_ERROR: Choose an active Support team member of the customer''s department as the Relationship Manager.' using errcode = 'P0001';
  end if;
  v_clean := private.recharge_clean2(p, private.recharge_last_gstin(c.id));
  if v_file is null then
    raise exception 'VALIDATION_ERROR: Upload the screenshot of the payment.' using errcode = 'P0001';
  end if;
  perform private.recharge_check_reference(v_clean ->> 'ref', null);
  perform private.recharge_take_file(v_file);
  insert into public.support_recharges (kind, department_id, team_id, created_by, client_request_id, customer_id, customer_name, customer_email, customer_phone, customer_address,
      customer_gstin, rm_id, rm_team_id, billing_type, recharge_amount, gst_amount, non_gst_amount, total_amount, recharge_date, payment_reference, remarks, screenshot_id, updated_by)
  values (v_kind, coalesce(private.my_department_id(), me.department_id), me.team_id, me.id, v_req, c.id, coalesce(nullif(btrim(c.company), ''), c.name), c.email, c.phone,
      private.recharge_customer_address(c.id), v_clean ->> 'gstin', v_rm, (select p2.team_id from public.profiles p2 where p2.id = v_rm), v_clean ->> 'type',
      (v_clean ->> 'amount')::numeric, (v_clean ->> 'gst')::numeric, case when v_clean ->> 'type' = 'NON_GST' then (v_clean ->> 'amount')::numeric else 0 end,
      (v_clean ->> 'amount')::numeric + (v_clean ->> 'gst')::numeric, (v_clean ->> 'date')::date, v_clean ->> 'ref', v_clean ->> 'rem', v_file, me.id)
  returning * into r;
  update public.support_recharge_files set recharge_id = r.id where id = v_file;
  perform private.recharge_event(r.id, 'CREATED', null, r.payment_status, null, jsonb_build_object('kind', r.kind, 'total', r.total_amount, 'billing', r.billing_type, 'rm', r.rm_id, 'rmChosen', v_rm is distinct from v_default, 'customerRm', v_default));
  perform private.write_audit('SUPPORT_RECHARGE_CREATED', 'support_recharge', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'total', r.total_amount, 'billing', r.billing_type, 'rm_id', r.rm_id, 'customer_rm_id', v_default, 'rm_chosen_by_recorder', v_rm is distinct from v_default, 'customer_id', r.customer_id, 'recharge_date', r.recharge_date));
  perform private.write_audit('SUPPORT_RECHARGE_SUBMITTED', 'support_recharge', r.id, r.department_id, r.team_id, jsonb_build_object('to', 'ACCOUNTS'));
  perform private.recharge_notify_accounts(r, 'RECHARGE_SUBMITTED', 'Recharge to verify', format('%s (%s) was submitted for payment verification.', private.recharge_label(r), private.rupees(r.total_amount)));
  return private.recharge_json(r);
end $$;

revoke all on function public.recharge_create(jsonb) from public, anon;
grant execute on function public.recharge_create(jsonb) to authenticated;

-- the RM report: the customer's own RM as a filter, and what each handler confirmed for colleagues' customers
drop function if exists public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text);
create or replace function public.recharge_rm_report(
  p_from date default null, p_to date default null, p_rm uuid default null, p_kind text default null,
  p_customer uuid default null, p_department uuid default null, p_status text default null, p_assigned_rm uuid default null)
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
           count(*) filter (where b.bucket = 'NOT_RECEIVED') as "notReceivedCount",
           coalesce(sum(r.total_amount) filter (where b.bucket in ('VERIFIED', 'COMPLETED') and r.assigned_rm_id is not null and r.assigned_rm_id <> r.rm_id), 0) as "coveredAmount",
           count(*) filter (where b.bucket in ('VERIFIED', 'COMPLETED') and r.assigned_rm_id is not null and r.assigned_rm_id <> r.rm_id) as "coveredCount"
      from public.support_recharges r
     cross join lateral (select case when r.payment_status = 'PENDING_VERIFICATION' then 'PENDING'
                                     when r.payment_status = 'PAYMENT_RECEIVED' and r.invoice_status = 'NOT_GENERATED' then 'VERIFIED'
                                     when r.payment_status = 'PAYMENT_RECEIVED' then 'COMPLETED'
                                     when r.payment_status = 'PAYMENT_NOT_RECEIVED' then 'NOT_RECEIVED'
                                     when r.payment_status = 'REJECTED' then 'REJECTED' end as bucket) b
     where r.rm_id is not null and private.recharge_visible(r)
       and (p_rm is null or r.rm_id = p_rm) and (p_assigned_rm is null or r.assigned_rm_id = p_assigned_rm) and (v_kind is null or r.kind = v_kind)
       and (p_customer is null or r.customer_id = p_customer) and (p_department is null or r.customer_department_id = p_department)
       and (v_status is null or b.bucket = v_status)
       and (p_from is null or r.recharge_date >= p_from) and (p_to is null or r.recharge_date <= p_to)
     group by r.rm_id) t;
  return v_out;
end $$;
revoke all on function public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text, uuid) from public, anon;
grant execute on function public.recharge_rm_report(date, date, uuid, text, uuid, uuid, text, uuid) to authenticated;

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
    'assignedRms', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name), '[]'::jsonb)
              from (select distinct r.assigned_rm_id as id, coalesce((select p.full_name from public.profiles p where p.id = r.assigned_rm_id), r.assigned_rm_name, 'Unknown') as name
                      from public.support_recharges r where r.assigned_rm_id is not null and private.recharge_visible(r)) x),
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
