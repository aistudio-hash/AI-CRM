-- =============================================================================
-- Recharges: the recorder may choose the Relationship Manager who is credited with a recharge.
--   * The customer's own Relationship Manager stays the default. The recorder may pick another active Support member of the recorder's own
--     department (a Team Member, a Team Lead or the Department Head) for THIS recharge only: the customer's own assignment, tickets and onboarding do not change.
--   * The pick is checked here (private.recharge_rm_ok), never trusted from the browser; it is frozen with the recharge (the existing trigger), and the audit log
--     and the recharge timeline say that it was chosen and who the customer's own RM was.
--   * A customer with no Relationship Manager can now be recorded by choosing one.
-- Additive and safe to run twice. The code works before this is run: the form only shows the choice when recharge_rm_choices() exists.
-- =============================================================================

-- may this person be credited with a recharge recorded in this department?
create or replace function private.recharge_rm_ok(p_rm uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_rm and p.status = 'ACTIVE' and p.department_id is not distinct from p_dept and p_dept is not null
       and (p.role = 'DEPARTMENT_HEAD'
            or (p.role in ('TEAM_MEMBER', 'TEAM_HEAD')
                and exists (select 1 from public.teams t where t.id = p.team_id and (t.division::text = 'SUPPORT' or private.team_unified(t.id))))))
$$;
revoke all on function private.recharge_rm_ok(uuid, uuid) from public, anon, authenticated;

-- the people the recorder may choose from: [{id, name, role, teamName}]
create or replace function public.recharge_rm_choices()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  v_out jsonb;
begin
  if coalesce(private.recharge_role() in ('MEMBER', 'LEAD', 'HEAD'), false) is not true then
    raise exception 'FORBIDDEN: Recharges are recorded by the Support team.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role, 'teamName', t.name) order by p.full_name, p.id), '[]'::jsonb) into v_out
    from public.profiles p left join public.teams t on t.id = p.team_id
   where private.recharge_rm_ok(p.id, coalesce(private.my_department_id(), me.department_id));
  return v_out;
end $$;
revoke all on function public.recharge_rm_choices() from public, anon;
grant execute on function public.recharge_rm_choices() to authenticated;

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
  if v_rm is distinct from v_default and not private.recharge_rm_ok(v_rm, coalesce(private.my_department_id(), me.department_id)) then
    raise exception 'VALIDATION_ERROR: Choose an active Support team member of your department as the Relationship Manager.' using errcode = 'P0001';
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
notify pgrst, 'reload schema';
