-- =============================================================================
-- Send to Accounts, the payment proof and the hand-over to onboarding (UAT SALES-005 / SALES-011, with SALES-004).
--
-- WHAT THE TEST SITE SHOWED
--   * "Send to Accounts" was offered on every lead, even a new one that has not shown any intention to buy.
--   * On Potential, "Confirm & start onboarding" (and recording the first payment) moved the customer to onboarding by itself. Accounts never
--     got the customer ("not paid"), nobody verified the money and no proof existed.
--
-- THE RULES NOW (all in the database; the buttons only follow them)
--   * A LEAD can be sent to Accounts only when its status is Ready to buy. A POTENTIAL customer can be sent once a payment has been recorded.
--   * The proof (screenshot or PDF) of the payment is mandatory: at least one proof uploaded for the customer (payment_proof_files) is attached to the request.
--   * Sales can no longer start onboarding: start_customer_onboarding refuses everybody, and recording a payment on Potential only records it.
--     Onboarding starts when Accounts verifies the money and confirms (accounts_confirm_and_return): the SAME customer moves on by itself.
--   * Accounts returns the customer to Sales with a reason (mandatory). The payments Sales recorded are rejected with that reason, the request is
--     closed as RETURNED, Sales sees the reason, corrects (records the payment again, adds a new proof) and sends again: a new request, the old one stays.
--   * Accounts works with a customer that is on Potential too (record / verify a payment, confirm, return).
-- Nothing is deleted. Safe to run twice. Run after 20270406000100_payment_proof_files.sql.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.send_lead_to_accounts(p_customer uuid, p_amount numeric, p_note text DEFAULT NULL::text, p_tax_basis text DEFAULT 'INCLUSIVE'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_accessible_customer(p_customer);
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 1000);
  v_basis text := 'EXCLUSIVE'; -- Sales never decides about GST: Accounts adds it, line by line, when it makes the invoice (p_tax_basis is ignored)
  v_request uuid;
  v_payable numeric;
begin
  if v_basis not in ('INCLUSIVE', 'EXCLUSIVE') then
    raise exception 'VALIDATION_ERROR: Say whether the agreed amount includes or excludes GST.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage = 'LEAD' then
    if v.lead_status <> 'READY_TO_BUY' then
      raise exception 'VALIDATION_ERROR: Mark the lead as Ready to buy before sending it to Accounts.' using errcode = 'P0001';
    end if;
  elsif v.lifecycle_stage = 'POTENTIAL' then
    if coalesce(v.amount_received, 0) <= 0 then
      raise exception 'VALIDATION_ERROR: Record the payment the customer made before sending the customer to Accounts.' using errcode = 'P0001';
    end if;
  else
    raise exception 'CONFLICT: Only a lead that is ready to buy, or a potential customer, can be sent to Accounts.' using errcode = 'P0001';
  end if;
  if v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' or exists (
       select 1 from public.payment_requests r where r.customer_id = p_customer and r.status = 'PENDING') then
    raise exception 'CONFLICT: This lead is already with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.customer_services s where s.customer_id = p_customer) then
    raise exception 'VALIDATION_ERROR: Select at least one service before sending to Accounts.' using errcode = 'P0001';
  end if;
  if v.phone is null and v.email is null then
    raise exception 'VALIDATION_ERROR: Add a phone number or e-mail before sending to Accounts.' using errcode = 'P0001';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'VALIDATION_ERROR: Enter the agreed amount.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.payment_proof_files f
                  where f.customer_id = p_customer and f.status = 'READY' and f.request_id is null and f.source = 'SALES') then
    raise exception 'VALIDATION_ERROR: Upload the screenshot or proof of the payment before sending to Accounts.' using errcode = 'P0001';
  end if;
  if p_amount <> trunc(p_amount) then
    raise exception 'VALIDATION_ERROR: Enter the agreed amount in whole rupees (no paise).' using errcode = 'P0001';
  end if;
  if p_amount < v.amount_received then
    raise exception 'VALIDATION_ERROR: The agreed amount cannot be less than the % already recorded.', private.rupees(v.amount_received) using errcode = 'P0001';
  end if;

  insert into public.payment_requests (customer_id, agreed_amount, sales_note, requested_by)
  values (p_customer, p_amount, v_note, (select private.my_id()))
  returning id into v_request;
  -- the proofs Sales uploaded belong to this request from now on (a new one is needed for a later request)
  update public.payment_proof_files set request_id = v_request
   where customer_id = p_customer and status = 'READY' and request_id is null and source = 'SALES';
  -- deal_amount is what the customer has to pay in total: the agreed amount until Accounts invoices it, then the invoices' own totals
  -- (with the GST Accounts chose). Every payment, balance and status rule keeps reading it. agreed_amount keeps what Sales agreed.
  update public.customers
     set payment_workflow = 'PENDING_PAYMENT_CONFIRMATION', deal_amount = p_amount, agreed_amount = p_amount, agreed_tax_basis = v_basis,
         lead_status = 'READY_TO_BUY'
   where id = p_customer;
  perform private.sync_order_payable(p_customer);
  select deal_amount into v_payable from public.customers where id = p_customer;
  perform private.log_customer_activity(p_customer, 'SENT_TO_ACCOUNTS',
    format('Sent to Accounts for payment confirmation (agreed %s)', private.rupees(p_amount)) || coalesce(' · ' || v_note, ''));
  perform private.write_audit('PAYMENT_SENT_TO_ACCOUNTS', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('request_id', v_request, 'agreed_amount', p_amount, 'tax_basis', v_basis, 'payable', v_payable, 'note', v_note));
  perform private.notify_accounts('PAYMENT_CONFIRMATION_REQUESTED', format('Confirm payment: %s', coalesce(v.company, v.name)),
    format('Sales sent a customer for payment confirmation (agreed %s).', private.rupees(p_amount)), p_customer);
  return v_request;
end $function$;

CREATE OR REPLACE FUNCTION public.accounts_confirm_and_return(p_customer uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_customer_for_accounts(p_customer);
  r public.payment_requests;
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 1000);
  v_method text;
  v_last public.customer_payments;
  v_direct boolean := private.customer_journey(p_customer) = 'DIRECT';
begin
  select * into r from public.payment_requests where customer_id = p_customer and status = 'PENDING' for update;
  if r.id is null or v.lifecycle_stage not in ('LEAD', 'POTENTIAL') or v.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This customer is not waiting for payment confirmation.' using errcode = 'P0001';
  end if;
  if v.amount_verified <= 0 then
    raise exception 'VALIDATION_ERROR: Record and verify the payment before returning the customer to Sales.' using errcode = 'P0001';
  end if;
  if v_direct and not exists (select 1 from public.customer_client_accounts where customer_id = p_customer) then
    raise exception 'VALIDATION_ERROR: Create the client''s dashboard login before returning the customer to Sales.' using errcode = 'P0001';
  end if;
  select * into v_last from public.customer_payments where customer_id = p_customer and status = 'VERIFIED' order by paid_at desc, recorded_at desc limit 1;
  v_method := v_last.method;

  update public.payment_requests
     set status = 'CONFIRMED', resolved_by = (select private.my_id()), resolved_at = now(), resolution_note = v_note
   where id = r.id;
  update public.customers
     set lifecycle_stage = 'ONBOARDING', payment_workflow = 'PAYMENT_CONFIRMED',
         accounts_owner_id = coalesce(accounts_owner_id, (select private.my_id()))
   where id = p_customer;
  insert into public.customer_onboarding (customer_id, stage, payment_method, started_by, accounts_confirmed_at, accounts_confirmed_by,
                                          accounts_note, payment_verified)
  values (p_customer, 'COLLECT_REQUIREMENTS', v_method, r.requested_by, now(), (select private.my_id()), v_note, true)
  on conflict (customer_id) do update
    set stage = 'COLLECT_REQUIREMENTS', payment_method = excluded.payment_method, started_at = now(),
        accounts_confirmed_at = now(), accounts_confirmed_by = excluded.accounts_confirmed_by,
        accounts_note = excluded.accounts_note, payment_verified = true;
  perform private.sync_payment_totals(p_customer);
  perform private.refresh_onboarding_progress(p_customer);
  perform private.generated_invoice_fills_checklist(p_customer);

  perform private.log_customer_activity(p_customer, 'PAYMENT_CONFIRMED',
    format('Payment confirmed by Accounts (%s verified of %s)', private.rupees(v.amount_verified), private.rupees(v.deal_amount)) || coalesce(' · ' || v_note, ''));
  perform private.log_customer_activity(p_customer, 'MOVED_TO_ONBOARDING',
    case when v_direct then 'Returned to Sales - the client login is ready, the documents are next' else 'Returned to Sales - now in Customer onboarding' end);
  perform private.write_audit('PAYMENT_CONFIRMED_RETURNED', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('request_id', r.id, 'verified', v.amount_verified, 'agreed', v.deal_amount, 'note', v_note, 'journey', case when v_direct then 'DIRECT' end));
  perform private.notify(v.owner_id, 'PAYMENT_CONFIRMED', format('Payment confirmed: %s', coalesce(v.company, v.name)),
    case when v_direct then 'Accounts verified the payment and created the client''s login. Please verify the customer''s documents.'
         else 'Accounts verified the payment. The customer is now in Customer onboarding.' end, 'customer', p_customer);
end $function$;

CREATE OR REPLACE FUNCTION public.accounts_return_to_leads(p_customer uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_customer_for_accounts(p_customer);
  r public.payment_requests;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 1000);
begin
  select * into r from public.payment_requests where customer_id = p_customer and status = 'PENDING' for update;
  if r.id is null or v.lifecycle_stage not in ('LEAD', 'POTENTIAL') or v.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This customer is not waiting for payment confirmation.' using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'VALIDATION_ERROR: Tell Sales why the customer is returned (what is wrong with the payment or its proof).' using errcode = 'P0001';
  end if;
  -- a payment Accounts recorded itself must be settled first; the ones Sales recorded are the ones being returned: they are rejected with the reason
  if exists (select 1 from public.customer_payments where customer_id = p_customer and status = 'PENDING' and source <> 'SALES') then
    raise exception 'CONFLICT: Verify or reject the pending payments first, so nothing is left unaccounted for.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.customer_payments where customer_id = p_customer and status = 'VERIFIED') then
    raise exception 'CONFLICT: A payment of this customer is already verified, so they cannot be returned to Leads. Confirm the payment and return them to Sales onboarding instead.' using errcode = 'P0001';
  end if;
  update public.customer_payments
     set status = 'REJECTED', status_reason = left('Returned to Sales: ' || v_reason, 500), verified_by = (select private.my_id()), verified_at = now()
   where customer_id = p_customer and status = 'PENDING' and source = 'SALES';
  perform private.sync_payment_totals(p_customer);
  update public.payment_requests
     set status = 'RETURNED', resolved_by = (select private.my_id()), resolved_at = now(), resolution_note = v_reason
   where id = r.id;
  -- The lead (its status stays Ready to buy, so Sales can fix what Accounts asked for and send it again), its conversations and every payment on record are kept as they are.
  update public.customers
     set payment_workflow = 'RETURNED_FROM_ACCOUNTS', next_follow_up_at = coalesce(next_follow_up_at, now())
   where id = p_customer;
  perform private.log_customer_activity(p_customer, 'RETURNED_FROM_ACCOUNTS',
    case when v.lifecycle_stage = 'LEAD' then 'Customer backed off at Accounts - returned to Leads' else 'Returned to Sales by Accounts' end || coalesce(' · ' || v_reason, ''));
  perform private.write_audit('PAYMENT_RETURNED_TO_LEADS', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('request_id', r.id, 'reason', v_reason, 'verified', v.amount_verified));
  perform private.notify(v.owner_id, 'RETURNED_FROM_ACCOUNTS', format('Returned from Accounts: %s', coalesce(v.company, v.name)),
    v_reason,
    'customer', p_customer);
end $function$;

CREATE OR REPLACE FUNCTION public.start_customer_onboarding(p_id uuid, p_amount_received numeric, p_payment_method text, p_target_handover date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Onboarding starts when Accounts verifies the money and confirms (accounts_confirm_and_return); Sales cannot start it, by screen or by direct call.
  raise exception 'CONFLICT: Onboarding starts when Accounts confirms the payment. Send the customer to Accounts with the payment proof.' using errcode = 'P0001';
end $function$;

CREATE OR REPLACE FUNCTION public.record_customer_payment(p_id uuid, p_amount numeric, p_method text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_accessible_customer(p_id);
begin
  if v.lifecycle_stage not in ('POTENTIAL', 'ONBOARDING') then
    raise exception 'CONFLICT: Payments are recorded while the customer is in Potential or Onboarding.' using errcode = 'P0001';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'VALIDATION_ERROR: Enter the amount received.' using errcode = 'P0001';
  end if;
  if p_amount <> trunc(p_amount) then
    raise exception 'VALIDATION_ERROR: Enter the amount received in whole rupees (no paise).' using errcode = 'P0001';
  end if;
  if v.amount_received + p_amount > v.deal_amount then
    raise exception 'VALIDATION_ERROR: Amount received cannot exceed the deal amount (₹%).', v.deal_amount using errcode = 'P0001';
  end if;

  if v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This customer is with Accounts, who record and verify the payments now.' using errcode = 'P0001';
  end if;
  -- the first payment is the one Accounts checks against the proof, so Sales must say how the customer paid
  if v.lifecycle_stage = 'POTENTIAL' and (p_method is null or p_method not in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER')) then
    raise exception 'VALIDATION_ERROR: Select how the customer paid.' using errcode = 'P0001';
  end if;

  insert into public.customer_payments (customer_id, payment_type, amount, method, status, source, recorded_by)
  values (p_id, case when v.amount_received + p_amount >= v.deal_amount then 'FULL' else 'PART' end, p_amount,
          nullif(p_method, ''), 'PENDING', 'SALES', (select private.my_id()));
  perform private.sync_payment_totals(p_id);
  perform private.log_customer_activity(p_id, 'PAYMENT_RECEIVED',
    format('₹%s recorded%s - waiting for Accounts to verify', p_amount, coalesce(' via ' || p_method, '')));
  perform private.write_audit('PAYMENT_RECORDED', 'customer', p_id, v.department_id, v.team_id,
    jsonb_build_object('amount', p_amount, 'method', p_method, 'total_received', v.amount_received + p_amount));
  -- on Potential Accounts hears about the payment when Sales sends the customer (with the proof), not before
  if v.lifecycle_stage = 'ONBOARDING' then
  perform private.notify_accounts('PAYMENT_TO_VERIFY', format('Verify payment: %s', coalesce(v.company, v.name)),
    format('Sales recorded %s. Please verify it.', private.rupees(p_amount)), p_id);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.accounts_record_payment(p_customer uuid, p_type text, p_amount numeric, p_method text, p_reference text DEFAULT NULL::text, p_paid_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_note text DEFAULT NULL::text, p_verify boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_customer_for_accounts(p_customer);
  v_ref text := left(nullif(btrim(coalesce(p_reference, '')), ''), 120);
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 1000);
  v_paid timestamptz := coalesce(p_paid_at, now());
  v_request uuid;
  v_id uuid;
  v_status text := case when coalesce(p_verify, false) then 'VERIFIED' else 'PENDING' end;
begin
  if v.lifecycle_stage not in ('LEAD', 'POTENTIAL', 'ONBOARDING', 'CUSTOMER') then
    raise exception 'CONFLICT: Payments cannot be recorded for this customer right now.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage in ('LEAD', 'POTENTIAL') and v.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is not with Accounts.' using errcode = 'P0001';
  end if;
  perform private.check_payment_fields(v, null, p_type, p_amount, p_method, v_ref, v_paid);
  select id into v_request from public.payment_requests where customer_id = p_customer and status = 'PENDING';

  begin
    insert into public.customer_payments (customer_id, request_id, payment_type, amount, method, reference, paid_at, status,
                                          source, note, recorded_by, verified_by, verified_at)
    values (p_customer, v_request, p_type, p_amount, p_method, v_ref, v_paid, v_status, 'ACCOUNTS', v_note,
            (select private.my_id()),
            case when v_status = 'VERIFIED' then (select private.my_id()) end,
            case when v_status = 'VERIFIED' then now() end)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'CONFLICT: A payment with this reference is already recorded for this customer.' using errcode = 'P0001';
  end;
  perform private.sync_payment_totals(p_customer);
  update public.customers set accounts_owner_id = coalesce(accounts_owner_id, (select private.my_id())) where id = p_customer;
  perform private.log_customer_activity(p_customer, case when v_status = 'VERIFIED' then 'PAYMENT_VERIFIED' else 'PAYMENT_RECORDED' end,
    format('%s %s of %s %s', case p_type when 'PART' then 'Part payment' else 'Full payment' end, case when v_status = 'VERIFIED' then 'verified' else 'recorded (pending verification)' end,
           private.rupees(p_amount), 'by Accounts'));
  perform private.write_audit(case when v_status = 'VERIFIED' then 'PAYMENT_VERIFIED' else 'PAYMENT_RECORDED' end, 'customer', p_customer,
    v.department_id, v.team_id, jsonb_build_object('payment_id', v_id, 'type', p_type, 'amount', p_amount, 'method', p_method, 'reference', v_ref));
  if v_status = 'VERIFIED' then
    perform private.notify(v.owner_id, 'PAYMENT_VERIFIED', format('Payment verified: %s', coalesce(v.company, v.name)),
      format('Accounts verified %s (%s).', private.rupees(p_amount), case p_type when 'PART' then 'part payment' else 'full payment' end), 'customer', p_customer);
  end if;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION private.accounts_may_create_login(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.is_accounts_staff() and exists (
    select 1 from public.customers c
     where c.id = p_customer
       and c.amount_verified > 0
       and c.lifecycle_stage in ('LEAD', 'POTENTIAL', 'ONBOARDING', 'CUSTOMER')
       and private.accounts_can_view(c.id))
$function$;

CREATE OR REPLACE FUNCTION public.customer_journey_info(p_customer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers;
  o public.customer_onboarding;
  pr public.customer_client_provisioning;
  a public.customer_client_accounts;
  v_journey text;
  v_accounts boolean := private.is_accounts_staff();
  v_sent integer; v_total integer; v_unsent_direct integer;
  v_login text;
  v_step text;
  v_services jsonb;
begin
  if not (private.accounts_can_view(p_customer) or private.can_access_customer(p_customer) or private.can_view_onboarding_review(p_customer)) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into v from public.customers where id = p_customer;
  select * into o from public.customer_onboarding where customer_id = p_customer;
  select * into pr from public.customer_client_provisioning where customer_id = p_customer;
  select * into a from public.customer_client_accounts where customer_id = p_customer;
  v_journey := private.customer_journey(p_customer);
  v_login := case when a.customer_id is not null then 'CREATED' when pr.customer_id is not null then pr.status else 'NOT_STARTED' end;
  select count(*) filter (where cs.sent_to_delivery_at is not null), count(*),
         count(*) filter (where cs.sent_to_delivery_at is null and not sv.requires_technical_consultant)
    into v_sent, v_total, v_unsent_direct
    from public.customer_services cs join public.crm_services sv on sv.code = cs.service_code where cs.customer_id = p_customer;
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', sv.code, 'name', sv.name, 'category', sv.category, 'requiresTechnicalConsultant', sv.requires_technical_consultant,
           'deliveryDepartment', (select jsonb_build_object('id', d.id, 'name', d.name) from public.departments d
                                   where d.id = coalesce(cs.delivery_department_id, sv.delivery_department_id)),
           'sentToDeliveryAt', cs.sent_to_delivery_at,
           'sentToDeliveryBy', (select full_name from public.profiles where id = cs.sent_to_delivery_by)) order by sv.sort_order), '[]'::jsonb)
    into v_services
    from public.customer_services cs join public.crm_services sv on sv.code = cs.service_code where cs.customer_id = p_customer;

  v_step := case
    when v.lifecycle_stage = 'LOST' then 'LOST'
    when v.lifecycle_stage in ('LEAD', 'POTENTIAL') and v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
      case when v.amount_verified <= 0 then 'PENDING_PAYMENT'
           when v_journey = 'DIRECT' and v_login = 'FAILED' then 'LOGIN_FAILED'
           when v_journey = 'DIRECT' and v_login = 'CREATED' then 'LOGIN_CREATED'
           when v_journey = 'DIRECT' then 'LOGIN_PENDING'
           when v.amount_verified < coalesce(v.deal_amount, 0) then 'PAYMENT_PARTIAL'
           else 'PAYMENT_CONFIRMED' end
    when v.lifecycle_stage = 'LEAD' then 'LEAD'
    when v_journey = 'DIRECT' and v.lifecycle_stage = 'ONBOARDING' then
      case when v_total > 0 and v_sent >= v_total then 'SENT_TO_DELIVERY'
           when v_sent > 0 then 'PARTLY_SENT_TO_DELIVERY'
           when o.items_rejected = 0 and o.items_verified >= o.items_total then 'DOCUMENTS_VERIFIED'
           -- Sales is still collecting what the customer has to give, or every item is in and waits to be verified (or was sent back)
           when o.items_rejected = 0 and o.items_saved < o.items_total then 'RETURNED_TO_SALES'
           else 'DOCUMENTS_PENDING' end
    when v.lifecycle_stage = 'CUSTOMER' and v_total > 0 and v_sent >= v_total then 'SENT_TO_DELIVERY'
    when v.lifecycle_stage = 'CUSTOMER' then 'CUSTOMER'
    else 'TECHNICAL_CONSULTANT' end;

  return jsonb_build_object(
    'customerId', v.id, 'journey', v_journey, 'followsTechnicalConsultant', v_journey in ('TECHNICAL', 'MIXED'),
    'step', v_step, 'lifecycleStage', v.lifecycle_stage,
    'services', v_services,
    'referrer', (select jsonb_build_object('id', p.id, 'name', p.full_name, 'division', t.division::text, 'department', d.name)
                   from public.profiles p left join public.teams t on t.id = p.team_id left join public.departments d on d.id = p.department_id
                  where p.id = v.owner_id),
    'payment', jsonb_build_object('workflow', v.payment_workflow, 'dealAmount', v.deal_amount, 'verified', v.amount_verified,
                 'balance', greatest(coalesce(v.deal_amount, 0) - v.amount_verified, 0), 'status', v.payment_status),
    'clientLogin', jsonb_build_object('status', v_login, 'email', coalesce(a.email, pr.email), 'attempts', coalesce(pr.attempts, 0),
                 'lastError', case when v_login = 'FAILED' then pr.last_error end, 'updatedAt', coalesce(pr.updated_at, a.created_at),
                 'createdAt', a.created_at, 'createdBy', (select full_name from public.profiles where id = a.created_by)),
    'documents', jsonb_build_object('total', coalesce(o.items_total, 0), 'saved', coalesce(o.items_saved, 0), 'verified', coalesce(o.items_verified, 0),
                 'rejected', coalesce(o.items_rejected, 0)),
    'delivery', jsonb_build_object('sent', v_sent, 'total', v_total, 'unsentDirect', v_unsent_direct, 'allSent', v_total > 0 and v_sent >= v_total),
    'can', jsonb_build_object(
      'createLogin', private.accounts_may_create_login(p_customer) and v_login <> 'CREATED',
      'returnToSales', v_accounts and v.lifecycle_stage in ('LEAD', 'POTENTIAL') and v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' and v.amount_verified > 0
                       and (v_journey <> 'DIRECT' or v_login = 'CREATED'),
      'verifyDocuments', private.can_verify_direct_documents(p_customer),
      'sendToDelivery', private.can_access_customer(p_customer) and v.lifecycle_stage = 'ONBOARDING' and v.payment_workflow = 'PAYMENT_CONFIRMED'
                        and v_journey in ('DIRECT', 'MIXED') and v_unsent_direct > 0 and v.amount_verified > 0
                        and (v_journey <> 'DIRECT' or v_login = 'CREATED')
                        and coalesce(o.items_rejected, 0) = 0 and (coalesce(o.items_total, 0) = 0 or o.items_verified >= o.items_total)));
end $function$;

-- a Potential customer that Sales sent to Accounts needs its GST rate chosen too (it was possible only for a lead before)
CREATE OR REPLACE FUNCTION public.accounts_set_order_gst(p_customer uuid, p_rate numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_customer_for_accounts(p_customer);
  v_before numeric;
  v_payable_before numeric;
  v_other_rates integer;
begin
  if v.agreed_amount is null or v.agreed_tax_basis <> 'EXCLUSIVE' then
    raise exception 'CONFLICT: The agreed amount of this order already includes GST, so no GST rate is chosen for it.' using errcode = 'P0001';
  end if;
  if p_rate is null or not exists (select 1 from public.order_gst_rates r where r.rate = p_rate and r.is_active) then
    raise exception 'VALIDATION_ERROR: Choose one of the GST rates on the list.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage not in ('LEAD', 'ONBOARDING', 'CUSTOMER')
     and not (v.lifecycle_stage = 'POTENTIAL' and v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION') then
    raise exception 'CONFLICT: GST cannot be chosen for this customer right now.' using errcode = 'P0001';
  end if;
  if v.order_gst_rate is not distinct from p_rate then
    return private.order_gst_json(p_customer) || jsonb_build_object('order', private.order_summary(p_customer), 'unchanged', true);
  end if;
  if v.order_gst_rate is not null and (
       exists (select 1 from public.generated_invoices g where g.customer_id = v.id and g.payment_ledger = 'CUSTOMER')
       or exists (select 1 from public.customer_payments p where p.customer_id = v.id and p.status in ('PENDING', 'VERIFIED'))) then
    raise exception 'CONFLICT: The GST rate of this order is fixed once an invoice or a payment exists. Reject or reverse the payments first.' using errcode = 'P0001';
  end if;
  -- an older order (GST on its payments or invoices): choosing a rate must agree with what is already recorded, never contradict it
  select count(distinct r) into v_other_rates from (
    select p.gst_rate as r from public.customer_payments p where p.customer_id = v.id and p.gst_rate is not null and p.status in ('PENDING', 'VERIFIED')
    union all
    select i.tax_rate from public.generated_invoice_items i join public.generated_invoices g on g.invoice_id = i.invoice_id
     where g.customer_id = v.id and g.payment_ledger = 'CUSTOMER') x
   where r is distinct from p_rate;
  if v_other_rates > 0 then
    raise exception 'CONFLICT: Payments or invoices of this order already carry a different GST rate. This order needs a person to reconcile it (see the GST reconciliation list).' using errcode = 'P0001';
  end if;
  v_before := v.order_gst_rate;
  v_payable_before := v.deal_amount;
  update public.customers set order_gst_rate = p_rate, order_gst_set_at = now(), order_gst_set_by = (select private.my_id()) where id = v.id;
  perform private.sync_order_payable(v.id);
  perform private.sync_payment_totals(v.id);
  perform private.log_customer_activity(v.id, 'ORDER_GST_SET',
    format('GST %s%% chosen for the order: %s before GST, %s payable', p_rate::text, private.rupees(v.agreed_amount), private.rupees((select deal_amount from public.customers where id = v.id))));
  perform private.write_audit('ORDER_GST_SET', 'customer', v.id, v.department_id, v.team_id,
    jsonb_build_object('rate', p_rate, 'was', v_before, 'agreed', v.agreed_amount, 'payable_was', v_payable_before, 'payable', (select deal_amount from public.customers where id = v.id)));
  return private.order_gst_json(v.id) || jsonb_build_object('order', private.order_summary(v.id));
end $function$;

notify pgrst, 'reload schema';
