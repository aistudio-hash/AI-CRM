-- =============================================================================
-- Standard quotations (design docs/superpowers/specs/2026-11-29-standard-quotations-design.md): one quotation table and engine for every
-- sales role except Telecaller and for the CEO, linked to the lead / customer; a discount needs the CEO's approval before the PDF and sending
-- (enforced by a trigger on the table, so the Business Associate path obeys it too); visibility up the chain; sending and the client's answer.
-- Run after 20270314000100_incentives_support_custom.sql. Safe to run twice; pasteable as one script. Existing BA quotations are back-filled.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. One quotation table for every role
-- ---------------------------------------------------------------------------
-- ba_quotations keeps its name (the Business Associate code and history use it) and becomes the company's quotation table: a quotation
-- belongs to a lead / customer and an owner; a Business Associate's quotation also has its BA contact.
alter table public.ba_quotations add column if not exists customer_id uuid references public.customers (id) on delete cascade;
alter table public.ba_quotations add column if not exists owner_id uuid references public.profiles (id) on delete set null;
alter table public.ba_quotations add column if not exists department_id uuid references public.departments (id) on delete set null;
alter table public.ba_quotations add column if not exists team_id uuid references public.teams (id) on delete set null;
-- the CEO's approval of a discount (see the trigger below)
alter table public.ba_quotations add column if not exists needs_approval boolean not null default false;
alter table public.ba_quotations add column if not exists approval_status text not null default 'NONE';
alter table public.ba_quotations add column if not exists approval_requested_at timestamptz;
alter table public.ba_quotations add column if not exists approved_by uuid references public.profiles (id) on delete set null;
alter table public.ba_quotations add column if not exists approved_at timestamptz;
alter table public.ba_quotations add column if not exists approval_note text;
alter table public.ba_quotations add column if not exists approved_hash text;
-- sending, and the client's answer
alter table public.ba_quotations add column if not exists sent_at timestamptz;
alter table public.ba_quotations add column if not exists sent_by uuid references public.profiles (id) on delete set null;
alter table public.ba_quotations add column if not exists sent_channels text[];
alter table public.ba_quotations add column if not exists sent_to text;
alter table public.ba_quotations add column if not exists send_claim_by uuid references public.profiles (id) on delete set null;
alter table public.ba_quotations add column if not exists send_claim_at timestamptz;
alter table public.ba_quotations add column if not exists outcome_at timestamptz;
alter table public.ba_quotations add column if not exists outcome_by uuid references public.profiles (id) on delete set null;
alter table public.ba_quotations add column if not exists outcome_note text;
alter table public.ba_quotations alter column contact_id drop not null;
alter table public.ba_quotations drop constraint if exists ba_quotations_status_check;
alter table public.ba_quotations add constraint ba_quotations_status_check check (status in ('DRAFT', 'FINAL', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'));
alter table public.ba_quotations drop constraint if exists ba_quotations_approval_check;
alter table public.ba_quotations add constraint ba_quotations_approval_check check (approval_status in ('NONE', 'PENDING', 'APPROVED', 'REJECTED'));
alter table public.ba_quotations drop constraint if exists ba_quotations_notes2_check;
alter table public.ba_quotations add constraint ba_quotations_notes2_check check ((approval_note is null or length(approval_note) <= 2000) and (outcome_note is null or length(outcome_note) <= 2000));
alter table public.ba_quotations drop constraint if exists ba_quotations_subject_check;
alter table public.ba_quotations add constraint ba_quotations_subject_check check (customer_id is not null or contact_id is not null) not valid;
create index if not exists ba_quotations_department_idx on public.ba_quotations (department_id, created_at desc);
create index if not exists ba_quotations_owner_idx on public.ba_quotations (owner_id, created_at desc);
create index if not exists ba_quotations_customer_idx on public.ba_quotations (customer_id);
create index if not exists ba_quotations_pending_idx on public.ba_quotations (approval_status) where approval_status = 'PENDING';

-- ---------------------------------------------------------------------------
-- 2. The approval rule, enforced on the table; who sees a quotation
-- ---------------------------------------------------------------------------
-- What the CEO approves: the lines and the GST choice (not the words). A change to them after approval clears it.
create or replace function private.quotation_lines_hash(p_items jsonb, p_gst boolean)
returns text language sql immutable set search_path = '' as $$
  select md5(coalesce((select jsonb_agg(jsonb_build_array(i ->> 'serviceCode', (i ->> 'quantity')::numeric, (i ->> 'unitPrice')::numeric,
                                                         coalesce((i ->> 'discountPct')::numeric, 0), coalesce((i ->> 'gstRate')::numeric, 0)) order by ord)
                         from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as x(i, ord))::text, '[]') || '|' || coalesce(p_gst, false)::text)
$$;
revoke all on function private.quotation_lines_hash(jsonb, boolean) from public, anon, authenticated;

-- A discount: any line with a discount, or a unit price below the approved price list.
create or replace function private.quotation_needs_approval(p_items jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
      left join public.service_prices sp on sp.service_code = i ->> 'serviceCode' and sp.is_active
     where coalesce((i ->> 'discountPct')::numeric, 0) > 0 or (sp.service_code is not null and (i ->> 'unitPrice')::numeric < sp.unit_price))
$$;
revoke all on function private.quotation_needs_approval(jsonb) from public, anon, authenticated;

create or replace function private.tg_quotation_standard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  v_hash text;
begin
  -- who and where: from the BA contact, else from the customer
  if new.contact_id is not null and (new.customer_id is null or new.owner_id is null or new.department_id is null) then
    select * into c from public.ba_contacts where id = new.contact_id;
    new.customer_id := coalesce(new.customer_id, c.lead_id);
    new.owner_id := coalesce(new.owner_id, c.assigned_to);
    new.department_id := coalesce(new.department_id, c.department_id);
    new.team_id := coalesce(new.team_id, c.team_id);
  end if;
  if new.customer_id is not null and new.department_id is null then
    select x.department_id, coalesce(new.team_id, x.team_id) into new.department_id, new.team_id from public.customers x where x.id = new.customer_id;
  end if;
  new.owner_id := coalesce(new.owner_id, new.created_by);
  new.needs_approval := private.quotation_needs_approval(new.items);
  v_hash := private.quotation_lines_hash(new.items, new.gst_applicable);
  -- an approval (or a request) is for the exact lines it was given on
  if new.approval_status in ('PENDING', 'APPROVED') and new.approved_hash is distinct from v_hash then
    new.approval_status := 'NONE'; new.approved_by := null; new.approved_at := null; new.approved_hash := null; new.approval_requested_at := null;
  end if;
  -- a discounted quotation becomes final (its PDF is made) only once the CEO approved these lines; the MD's own need no approval. The check is
  -- also made when the PDF is started (the draft is claimed: claim_by / claim_at), so nothing is drawn or stored for an unapproved discount.
  if ((new.status = 'FINAL' and (tg_op = 'INSERT' or old.status = 'DRAFT'))
      or (new.status = 'DRAFT' and new.claim_by is not null and (tg_op = 'INSERT' or new.claim_at is distinct from old.claim_at)))
     and new.needs_approval
     and not (new.approval_status = 'APPROVED' and new.approved_hash = v_hash)
     and not exists (select 1 from public.profiles p where p.id = new.owner_id and p.role = 'SUPER_ADMIN') then
    raise exception 'VALIDATION_ERROR: This quotation has a discount: the CEO must approve it before it is finalised.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_quotation_standard() from public, anon, authenticated;
drop trigger if exists ba_quotations_standard on public.ba_quotations;
create trigger ba_quotations_standard before insert or update on public.ba_quotations
  for each row execute function private.tg_quotation_standard();

-- A finalised quotation's content never changes (as before: 20261119000100 tg_ba_final_immutable); what may change after it is final is its
-- journey (sent, the client's answer, expired) and the who / where columns being filled in. The status only moves forward.
create or replace function private.tg_quotation_final_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' and pg_trigger_depth() < 2 then raise exception 'CONFLICT: A finalised document cannot be deleted.' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status = 'DRAFT' then return new; end if;
  if (new.quotation_no, new.revision, new.contact_id, new.items, new.gst_applicable, new.subtotal, new.discount_total, new.taxable_total, new.tax_total,
      new.total, new.validity_days, new.valid_until, new.payment_terms, new.timeline, new.notes, new.content, new.price_flags, new.finalized_by,
      new.finalized_at, new.pdf_bucket, new.pdf_path, new.pdf_provider, new.pdf_ref, new.pdf_etag, new.pdf_size, new.approval_status, new.approved_by,
      new.approved_at, new.approved_hash)
     is distinct from
     (old.quotation_no, old.revision, old.contact_id, old.items, old.gst_applicable, old.subtotal, old.discount_total, old.taxable_total, old.tax_total,
      old.total, old.validity_days, old.valid_until, old.payment_terms, old.timeline, old.notes, old.content, old.price_flags, old.finalized_by,
      old.finalized_at, old.pdf_bucket, old.pdf_path, old.pdf_provider, old.pdf_ref, old.pdf_etag, old.pdf_size, old.approval_status, old.approved_by,
      old.approved_at, old.approved_hash) then
    raise exception 'CONFLICT: A finalised document cannot be changed. Create a new revision instead.' using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'FINAL' and new.status in ('SENT', 'EXPIRED'))
       or (old.status = 'SENT' and new.status in ('ACCEPTED', 'REJECTED', 'EXPIRED'))) then
    raise exception 'CONFLICT: This quotation cannot go from % to %.', old.status, new.status using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_quotation_final_guard() from public, anon, authenticated;
drop trigger if exists ba_quotations_immutable on public.ba_quotations;
drop trigger if exists ba_quotations_final_guard on public.ba_quotations;
create trigger ba_quotations_final_guard before update or delete on public.ba_quotations for each row execute function private.tg_quotation_final_guard();

-- Back-fill the existing (Business Associate) quotations: customer, owner, department, team, and whether they carry a discount. The
-- trigger fills them; final ones stay final (the gate only applies to a change from draft to final).
update public.ba_quotations set updated_at = updated_at where customer_id is null or owner_id is null or department_id is null;

-- Who sees a quotation: its owner; the Team Lead who leads them; the Department Head of its department; the CEO owning the department; the MD.
create or replace function private.quotation_visible(q public.ba_quotations)
returns boolean language sql stable security definer set search_path = '' as $$
  select q.owner_id = private.my_id()
      or private.my_role() = 'SUPER_ADMIN'
      or (private.my_role() = 'DEPARTMENT_HEAD' and q.department_id = private.my_department_id())
      or exists (select 1 from public.department_operations_owner o where o.department_id = q.department_id and o.operations_head_id = private.my_id())
      or (private.my_role() = 'TEAM_HEAD' and q.team_id is not null and private.lead_sees(q.team_id, q.owner_id))
$$;
revoke all on function private.quotation_visible(public.ba_quotations) from public, anon, authenticated;

-- May the caller make a quotation for this lead / customer? Whoever may work on it (the existing rule), and a CEO for the departments they
-- own; never a Telecaller.
create or replace function private.quotation_can_use_customer(p_customer uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles p where p.id = private.my_id() and p.sales_sub_role = 'TELECALLER')
     and (private.can_access_customer(p_customer)
          or exists (select 1 from public.customers c join public.department_operations_owner o on o.department_id = c.department_id
                      where c.id = p_customer and o.operations_head_id = private.my_id()))
$$;
revoke all on function private.quotation_can_use_customer(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Quotations for every role: list, open, create / edit, approval, PDF, sending, the client's answer, expiry
-- ---------------------------------------------------------------------------
-- Who decides a quotation's discount: the CEO owning its department; the MD when the owner is that CEO (or the department has none). Never the owner.
create or replace function private.quotation_decider(q public.ba_quotations)
returns uuid language sql stable security definer set search_path = '' as $$
  select o.operations_head_id from public.department_operations_owner o
   where o.department_id = q.department_id and o.operations_head_id is distinct from q.owner_id
$$;
revoke all on function private.quotation_decider(public.ba_quotations) from public, anon, authenticated;

create or replace function private.quotation_can_decide(q public.ba_quotations)
returns boolean language sql stable security definer set search_path = '' as $$
  select q.owner_id is distinct from private.my_id()
     and (private.my_role() = 'SUPER_ADMIN' or private.quotation_decider(q) = private.my_id())
$$;
revoke all on function private.quotation_can_decide(public.ba_quotations) from public, anon, authenticated;

-- The quotation as the editor, the PDF and the lists read it: the Business Associate shape plus the owner, the approval and the journey.
create or replace function private.quotation_full(q public.ba_quotations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ba_quotation_row(q) || jsonb_build_object(
    'items', q.items, 'gstApplicable', q.gst_applicable, 'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxableTotal', q.taxable_total, 'taxTotal', q.tax_total,
    'validityDays', q.validity_days, 'paymentTerms', q.payment_terms, 'timeline', q.timeline, 'notes', q.notes, 'content', q.content, 'priceFlags', q.price_flags,
    'aiModel', q.ai_model, 'reviewedAt', q.reviewed_at,
    'hasPdf', q.pdf_path is not null and q.status <> 'DRAFT',
    'customerId', q.customer_id,
    'client', (select jsonb_build_object('name', l.name, 'company', l.company, 'phone', l.phone, 'email', l.email, 'address', l.address, 'city', l.city, 'businessCategory', l.business_category)
                 from public.customers l where l.id = q.customer_id),
    'requirements', (select c.requirements from public.ba_contacts c where c.id = q.contact_id),
    'businessProfile', (select c.profile from public.ba_contacts c where c.id = q.contact_id),
    'owner', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = q.owner_id),
    'department', (select d.name from public.departments d where d.id = q.department_id),
    'isMine', q.owner_id = private.my_id(),
    'approvalRequired', q.needs_approval and coalesce((select p.role::text from public.profiles p where p.id = q.owner_id), '') <> 'SUPER_ADMIN',
    'needsApproval', q.needs_approval, 'approvalStatus', q.approval_status, 'approvalNote', q.approval_note, 'approvalRequestedAt', q.approval_requested_at,
    'approvedBy', (select p.full_name from public.profiles p where p.id = q.approved_by), 'approvedAt', q.approved_at,
    'canDecide', private.quotation_can_decide(q),
    'sentAt', q.sent_at, 'sentTo', q.sent_to, 'sentChannels', to_jsonb(q.sent_channels), 'outcomeAt', q.outcome_at, 'outcomeNote', q.outcome_note)
$$;
revoke all on function private.quotation_full(public.ba_quotations) from public, anon, authenticated;

-- The caller's own quotation, locked (for the owner's actions).
create or replace function private.quotation_mine(p_id uuid)
returns public.ba_quotations language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations;
begin
  select * into q from public.ba_quotations where id = p_id for update;
  if q.id is null or not private.quotation_visible(q) then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  if q.owner_id is distinct from private.my_id() then raise exception 'FORBIDDEN: Only the person who made this quotation can do this.' using errcode = '42501'; end if;
  return q;
end $$;
revoke all on function private.quotation_mine(uuid) from public, anon, authenticated;

-- p_filter: status, approval ('PENDING': waiting for the caller's decision), ownerId, customerId, q (number / client). Paged in the database.
create or replace function public.quotation_list(p_filter jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_total integer;
  v_items jsonb;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  with vis as (
    select q.* from public.ba_quotations q
      left join public.customers l on l.id = q.customer_id
     where private.quotation_visible(q)
       and (f ->> 'status' is null or q.status = f ->> 'status')
       and (f ->> 'approval' is null or (q.approval_status = f ->> 'approval' and (f ->> 'approval' <> 'PENDING' or private.quotation_can_decide(q))))
       and (f ->> 'ownerId' is null or q.owner_id::text = f ->> 'ownerId')
       and (f ->> 'customerId' is null or q.customer_id::text = f ->> 'customerId')
       and (v_q is null or q.quotation_no ilike '%' || v_q || '%' or l.name ilike '%' || v_q || '%' or l.company ilike '%' || v_q || '%'))
  select (select count(*) from vis),
         coalesce((select jsonb_agg(private.ba_quotation_row(x) || jsonb_build_object(
                     'client', (select l.name from public.customers l where l.id = x.customer_id),
                     'company', (select l.company from public.customers l where l.id = x.customer_id),
                     'customerId', x.customer_id, 'hasPdf', x.pdf_path is not null and x.status <> 'DRAFT',
                     'owner', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = x.owner_id),
                     'isMine', x.owner_id = private.my_id(), 'isBa', x.contact_id is not null,
                     'approvalRequired', x.needs_approval and coalesce((select p.role::text from public.profiles p where p.id = x.owner_id), '') <> 'SUPER_ADMIN',
                     'needsApproval', x.needs_approval, 'approvalStatus', x.approval_status, 'canDecide', private.quotation_can_decide(x),
                     'sentAt', x.sent_at) order by x.created_at desc)
                     from (select * from vis order by created_at desc offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 10), 1), 100)) x), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.quotation_list(jsonb, integer, integer) from public, anon;
grant execute on function public.quotation_list(jsonb, integer, integer) to authenticated;

create or replace function public.quotation_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q public.ba_quotations;
begin
  select * into q from public.ba_quotations where id = p_id;
  if q.id is null or not private.quotation_visible(q) then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_get(uuid) from public, anon;
grant execute on function public.quotation_get(uuid) to authenticated;

-- Create (p_id null, for a lead / customer the caller works on) or change a draft (its owner). p_data as ba_quotation_save.
create or replace function public.quotation_save(p_id uuid, p_customer uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  l public.customers;
  v_calc jsonb;
  v_gst boolean;
  v_content jsonb;
  v_ai boolean;
begin
  if jsonb_typeof(p_data) <> 'object' then raise exception 'VALIDATION_ERROR: The quotation is not valid.' using errcode = 'P0001'; end if;
  if p_id is null then
    select * into l from public.customers where id = p_customer;
    if l.id is null or not private.quotation_can_use_customer(l.id) then
      raise exception 'FORBIDDEN: You can make quotations only for the leads and customers you work on.' using errcode = '42501';
    end if;
  else
    q := private.quotation_mine(p_id);
    if q.status <> 'DRAFT' then raise exception 'CONFLICT: A finalised quotation cannot be changed. Create a new revision instead.' using errcode = 'P0001'; end if;
  end if;
  v_gst := coalesce((p_data ->> 'gstApplicable')::boolean, q.gst_applicable, false);
  v_calc := private.ba_quote_calc(coalesce(p_data -> 'items', q.items), v_gst);
  v_content := coalesce(p_data -> 'content', q.content, '{}'::jsonb);
  if jsonb_typeof(v_content) <> 'object' or pg_column_size(v_content) > 100000 then raise exception 'VALIDATION_ERROR: The quotation text is too long.' using errcode = 'P0001'; end if;
  v_ai := coalesce((p_data ->> 'aiGenerated')::boolean, false);
  if nullif(p_data ->> 'validityDays', '') is not null and ((p_data ->> 'validityDays')::int < 1 or (p_data ->> 'validityDays')::int > 365) then
    raise exception 'VALIDATION_ERROR: The validity period must be between 1 and 365 days.' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.ba_quotations (quotation_no, contact_id, customer_id, owner_id, department_id, team_id, items, gst_applicable, subtotal, discount_total,
                                      taxable_total, tax_total, total, validity_days, payment_terms, timeline, notes, content, price_flags, ai_generated, ai_model,
                                      ai_generated_at, created_by)
    values ('QT-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.ba_quotation_seq')::text, 5, '0'), null, l.id, private.my_id(),
            l.department_id, l.team_id, v_calc -> 'lines', v_gst,
            (v_calc ->> 'subtotal')::numeric, (v_calc ->> 'discountTotal')::numeric, (v_calc ->> 'taxableTotal')::numeric, (v_calc ->> 'taxTotal')::numeric, (v_calc ->> 'total')::numeric,
            nullif(p_data ->> 'validityDays', '')::int, nullif(btrim(p_data ->> 'paymentTerms'), ''), nullif(btrim(p_data ->> 'timeline'), ''), nullif(btrim(p_data ->> 'notes'), ''),
            v_content, v_calc -> 'flags', v_ai, case when v_ai then p_data ->> 'aiModel' end, case when v_ai then now() end, private.my_id())
    returning * into q;
    perform private.write_audit('QUOTATION_CREATED', 'ba_quotation', q.id, q.department_id, q.team_id, jsonb_build_object('customer', l.id, 'number', q.quotation_no));
  else
    update public.ba_quotations set
      items = v_calc -> 'lines', gst_applicable = v_gst, subtotal = (v_calc ->> 'subtotal')::numeric, discount_total = (v_calc ->> 'discountTotal')::numeric,
      taxable_total = (v_calc ->> 'taxableTotal')::numeric, tax_total = (v_calc ->> 'taxTotal')::numeric, total = (v_calc ->> 'total')::numeric, price_flags = v_calc -> 'flags',
      validity_days = case when p_data ? 'validityDays' then nullif(p_data ->> 'validityDays', '')::int else validity_days end,
      payment_terms = case when p_data ? 'paymentTerms' then nullif(btrim(p_data ->> 'paymentTerms'), '') else payment_terms end,
      timeline = case when p_data ? 'timeline' then nullif(btrim(p_data ->> 'timeline'), '') else timeline end,
      notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end,
      content = v_content,
      ai_generated = ai_generated or v_ai, ai_model = case when v_ai then p_data ->> 'aiModel' else ai_model end, ai_generated_at = case when v_ai then now() else ai_generated_at end,
      reviewed_by = case when v_ai then null else reviewed_by end, reviewed_at = case when v_ai then null else reviewed_at end,
      updated_at = now()
    where id = q.id returning * into q;
  end if;
  if coalesce((p_data ->> 'reviewed')::boolean, false) and q.reviewed_at is null then
    update public.ba_quotations set reviewed_by = private.my_id(), reviewed_at = now() where id = q.id returning * into q;
  end if;
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.quotation_save(uuid, uuid, jsonb) to authenticated;

create or replace function public.quotation_review(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
begin
  if q.status <> 'DRAFT' then raise exception 'CONFLICT: A finalised quotation cannot be changed.' using errcode = 'P0001'; end if;
  update public.ba_quotations set reviewed_by = private.my_id(), reviewed_at = now() where id = q.id returning * into q;
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_review(uuid) from public, anon;
grant execute on function public.quotation_review(uuid) to authenticated;

-- A new draft revision of a finalised (or sent, answered, expired) quotation: same number, revision + 1. One open draft at a time.
create or replace function public.quotation_revise(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
  n public.ba_quotations;
begin
  if q.status = 'DRAFT' then raise exception 'VALIDATION_ERROR: Edit the draft instead.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.ba_quotations x where x.quotation_no = q.quotation_no and x.status = 'DRAFT') then
    raise exception 'CONFLICT: There is already a draft revision of this quotation.' using errcode = 'P0001';
  end if;
  insert into public.ba_quotations (quotation_no, revision, contact_id, customer_id, owner_id, department_id, team_id, items, gst_applicable, subtotal, discount_total,
                                    taxable_total, tax_total, total, validity_days, payment_terms, timeline, notes, content, price_flags, created_by)
  select q.quotation_no, (select max(revision) + 1 from public.ba_quotations where quotation_no = q.quotation_no), q.contact_id, q.customer_id, q.owner_id, q.department_id,
         q.team_id, q.items, q.gst_applicable, q.subtotal, q.discount_total, q.taxable_total, q.tax_total, q.total, q.validity_days, q.payment_terms, q.timeline, q.notes,
         q.content, q.price_flags, private.my_id()
  returning * into n;
  return private.quotation_full(n);
end $$;
revoke all on function public.quotation_revise(uuid) from public, anon;
grant execute on function public.quotation_revise(uuid) to authenticated;

-- The owner asks the CEO to approve the discount.
create or replace function public.quotation_request_approval(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
  v_to uuid;
  v_admin uuid;
begin
  if q.status <> 'DRAFT' then raise exception 'CONFLICT: Only a draft is sent for approval.' using errcode = 'P0001'; end if;
  if not q.needs_approval then raise exception 'VALIDATION_ERROR: This quotation has no discount: it needs no approval.' using errcode = 'P0001'; end if;
  if q.approval_status in ('PENDING', 'APPROVED') then raise exception 'CONFLICT: This quotation is already % for approval.', lower(q.approval_status) using errcode = 'P0001'; end if;
  update public.ba_quotations set approval_status = 'PENDING', approval_requested_at = now(), approval_note = null,
         approved_hash = private.quotation_lines_hash(items, gst_applicable)
   where id = q.id returning * into q;
  v_to := private.quotation_decider(q);
  if v_to is not null then
    perform private.notify(v_to, 'QUOTATION_APPROVAL_REQUESTED', 'Quotation discount to approve',
      format('%s asks you to approve the discount on %s (%s).', (select full_name from public.profiles where id = q.owner_id), q.quotation_no, q.total), 'ba_quotation', q.id);
  else
    for v_admin in select id from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE' loop
      perform private.notify(v_admin, 'QUOTATION_APPROVAL_REQUESTED', 'Quotation discount to approve',
        format('%s asks you to approve the discount on %s (%s).', (select full_name from public.profiles where id = q.owner_id), q.quotation_no, q.total), 'ba_quotation', q.id);
    end loop;
  end if;
  perform private.write_audit('QUOTATION_APPROVAL_REQUESTED', 'ba_quotation', q.id, q.department_id, q.team_id, jsonb_build_object('number', q.quotation_no));
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_request_approval(uuid) from public, anon;
grant execute on function public.quotation_request_approval(uuid) to authenticated;

create or replace function public.quotation_decide(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into q from public.ba_quotations where id = p_id for update;
  if q.id is null or not private.quotation_visible(q) then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  if not private.quotation_can_decide(q) then
    raise exception 'FORBIDDEN: Only the CEO of the department (or the MD) approves a discount, and never their own.' using errcode = '42501';
  end if;
  if q.approval_status <> 'PENDING' then raise exception 'CONFLICT: This quotation is not waiting for approval.' using errcode = 'P0001'; end if;
  if p_approve is null then raise exception 'VALIDATION_ERROR: Approve or refuse the discount.' using errcode = 'P0001'; end if;
  if not p_approve and v_note is null then raise exception 'VALIDATION_ERROR: Add a note for the person who made it.' using errcode = 'P0001'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'VALIDATION_ERROR: Keep the note under 2000 characters.' using errcode = 'P0001'; end if;
  update public.ba_quotations
     set approval_status = case when p_approve then 'APPROVED' else 'REJECTED' end, approval_note = v_note,
         approved_by = case when p_approve then private.my_id() end, approved_at = case when p_approve then now() end,
         approved_hash = case when p_approve then approved_hash end
   where id = q.id returning * into q;
  perform private.notify(q.owner_id, 'QUOTATION_APPROVAL_DECIDED',
    case when p_approve then 'Quotation discount approved' else 'Quotation discount refused' end,
    q.quotation_no || case when p_approve then ': you can generate the PDF and send it.' else ': ' || v_note end, 'ba_quotation', q.id);
  perform private.write_audit(case when p_approve then 'QUOTATION_APPROVED' else 'QUOTATION_APPROVAL_REFUSED' end, 'ba_quotation', q.id, q.department_id, q.team_id,
    jsonb_build_object('number', q.quotation_no, 'note', v_note));
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_decide(uuid, boolean, text) from public, anon;
grant execute on function public.quotation_decide(uuid, boolean, text) to authenticated;

-- "Generate PDF", step 1: checks and claims the draft (two clicks make one PDF); the discount gate is on the table. Returns the PDF's data.
create or replace function public.quotation_finalize_begin(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
begin
  if q.status <> 'DRAFT' then raise exception 'CONFLICT: This quotation is already finalised.' using errcode = 'P0001'; end if;
  if q.ai_generated and q.reviewed_at is null then raise exception 'VALIDATION_ERROR: Review the AI draft first and confirm that you have checked it.' using errcode = 'P0001'; end if;
  if jsonb_array_length(q.items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service.' using errcode = 'P0001'; end if;
  if q.validity_days is null then raise exception 'VALIDATION_ERROR: Enter the validity period of the quotation.' using errcode = 'P0001'; end if;
  if q.payment_terms is null then raise exception 'VALIDATION_ERROR: Enter the payment terms.' using errcode = 'P0001'; end if;
  if q.claim_at is not null and q.claim_at > now() - interval '10 minutes' and q.claim_by is distinct from private.my_id() then
    raise exception 'CONFLICT: This quotation is being finalised.' using errcode = 'P0001';
  end if;
  update public.ba_quotations set claim_by = private.my_id(), claim_at = now() where id = q.id returning * into q;
  return private.quotation_full(q) || jsonb_build_object('departmentId', q.department_id, 'issuedOn', (now() at time zone 'Asia/Kolkata')::date,
    'pdfPath', format('%s/customers/%s/quotation-%s-r%s.pdf', q.department_id, q.customer_id, q.quotation_no, q.revision));
end $$;
revoke all on function public.quotation_finalize_begin(uuid) from public, anon;
grant execute on function public.quotation_finalize_begin(uuid) to authenticated;

create or replace function public.quotation_finalize_record(p_id uuid, p_bucket text, p_path text, p_provider text, p_ref text, p_etag text, p_size bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
begin
  if q.status <> 'DRAFT' then return private.quotation_full(q); end if;
  if q.claim_by is distinct from private.my_id() or q.claim_at is null or q.claim_at < now() - interval '10 minutes' then
    raise exception 'CONFLICT: Start the finalisation again.' using errcode = 'P0001';
  end if;
  if p_bucket <> 'ba-documents' or p_path <> format('%s/customers/%s/quotation-%s-r%s.pdf', q.department_id, q.customer_id, q.quotation_no, q.revision) then
    raise exception 'VALIDATION_ERROR: The stored file is not the one expected.' using errcode = 'P0001';
  end if;
  update public.ba_quotations set status = 'FINAL', finalized_by = private.my_id(), finalized_at = now(), valid_until = (now() at time zone 'Asia/Kolkata')::date + validity_days,
         pdf_bucket = p_bucket, pdf_path = p_path, pdf_provider = p_provider, pdf_ref = p_ref, pdf_etag = p_etag, pdf_size = p_size, claim_by = null, claim_at = null
   where id = q.id returning * into q;
  perform private.write_audit('QUOTATION_FINALIZED', 'ba_quotation', q.id, q.department_id, q.team_id,
    jsonb_build_object('number', q.quotation_no, 'revision', q.revision, 'total', q.total));
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_finalize_record(uuid, text, text, text, text, text, bigint) from public, anon;
grant execute on function public.quotation_finalize_record(uuid, text, text, text, text, text, bigint) to authenticated;

-- Where the PDF of a quotation is stored, for anyone who may see the quotation (any finalised or later quotation).
create or replace function public.quotation_file(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q public.ba_quotations;
begin
  select * into q from public.ba_quotations where id = p_id;
  if q.id is null or not private.quotation_visible(q) then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  if q.status = 'DRAFT' or q.pdf_path is null then raise exception 'NOT_FOUND: This quotation has no PDF yet.' using errcode = 'P0001'; end if;
  return jsonb_build_object('bucket', q.pdf_bucket, 'path', q.pdf_path, 'provider', q.pdf_provider, 'fileName', q.quotation_no || '-r' || q.revision || '.pdf');
end $$;
revoke all on function public.quotation_file(uuid) from public, anon;
grant execute on function public.quotation_file(uuid) to authenticated;

-- The Business Associate's PDF link: unchanged rights, and the PDF stays available after the quotation is sent or answered.
create or replace function public.ba_quotation_file(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  c public.ba_contacts;
begin
  select * into q from public.ba_quotations where id = p_id;
  select * into c from public.ba_contacts where id = q.contact_id;
  if q.id is null or c.id is null or not private.ba_can_read(c.assigned_to, c.department_id, c.team_id) then raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001'; end if;
  if q.status = 'DRAFT' or q.pdf_path is null then raise exception 'NOT_FOUND: This quotation has no PDF yet.' using errcode = 'P0001'; end if;
  return jsonb_build_object('bucket', q.pdf_bucket, 'path', q.pdf_path, 'provider', q.pdf_provider, 'fileName', q.quotation_no || '-r' || q.revision || '.pdf');
end $$;

-- Sending, step 1: the owner claims the sending (one send at a time) and gets the client's address. Step 2 (the server, after the e-mail
-- went): quotation_mark_sent.
create or replace function public.quotation_send_begin(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
  v_to text;
begin
  if q.status not in ('FINAL', 'SENT') then raise exception 'CONFLICT: Generate the PDF before sending the quotation.' using errcode = 'P0001'; end if;
  if q.valid_until is not null and q.valid_until < private.office_today() then
    raise exception 'CONFLICT: This quotation is no longer valid: make a new revision.' using errcode = 'P0001';
  end if;
  select nullif(btrim(l.email), '') into v_to from public.customers l where l.id = q.customer_id;
  if v_to is null then raise exception 'VALIDATION_ERROR: Add the client''s e-mail address to the lead first, then send.' using errcode = 'P0001'; end if;
  if q.send_claim_at is not null and q.send_claim_at > now() - interval '2 minutes' then
    raise exception 'CONFLICT: This quotation is being sent.' using errcode = 'P0001';
  end if;
  update public.ba_quotations set send_claim_by = private.my_id(), send_claim_at = now() where id = q.id returning * into q;
  return jsonb_build_object('quotation', private.quotation_full(q), 'to', v_to,
    'contactName', (select coalesce(nullif(btrim(l.name), ''), l.company) from public.customers l where l.id = q.customer_id));
end $$;
revoke all on function public.quotation_send_begin(uuid) from public, anon;
grant execute on function public.quotation_send_begin(uuid) to authenticated;

create or replace function public.quotation_mark_sent(p_id uuid, p_channels text[], p_to text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
begin
  if q.send_claim_by is distinct from private.my_id() then raise exception 'CONFLICT: Start sending again.' using errcode = 'P0001'; end if;
  update public.ba_quotations set status = 'SENT', sent_at = now(), sent_by = private.my_id(), sent_channels = p_channels, sent_to = left(p_to, 320),
         send_claim_by = null, send_claim_at = null
   where id = q.id returning * into q;
  perform private.write_audit('QUOTATION_SENT', 'ba_quotation', q.id, q.department_id, q.team_id,
    jsonb_build_object('number', q.quotation_no, 'revision', q.revision, 'channels', p_channels));
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_mark_sent(uuid, text[], text) from public, anon;
grant execute on function public.quotation_mark_sent(uuid, text[], text) to authenticated;

-- Sending failed: release the claim so it can be tried again at once.
create or replace function public.quotation_send_release(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
begin
  update public.ba_quotations set send_claim_by = null, send_claim_at = null where id = q.id and send_claim_by = private.my_id();
end $$;
revoke all on function public.quotation_send_release(uuid) from public, anon;
grant execute on function public.quotation_send_release(uuid) to authenticated;

-- The client's answer to a sent quotation: its owner, or a head above them (not a Team Member who is not the owner).
create or replace function public.quotation_set_outcome(p_id uuid, p_outcome text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into q from public.ba_quotations where id = p_id for update;
  if q.id is null or not private.quotation_visible(q) or (q.owner_id <> private.my_id() and private.my_role() = 'TEAM_MEMBER') then
    raise exception 'NOT_FOUND: Quotation not found.' using errcode = 'P0001';
  end if;
  if p_outcome not in ('ACCEPTED', 'REJECTED') then raise exception 'VALIDATION_ERROR: Choose accepted or rejected.' using errcode = 'P0001'; end if;
  if q.status <> 'SENT' then raise exception 'CONFLICT: Only a sent quotation gets the client''s answer.' using errcode = 'P0001'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'VALIDATION_ERROR: Keep the note under 2000 characters.' using errcode = 'P0001'; end if;
  update public.ba_quotations set status = p_outcome, outcome_at = now(), outcome_by = private.my_id(), outcome_note = v_note where id = q.id returning * into q;
  perform private.write_audit('QUOTATION_' || p_outcome, 'ba_quotation', q.id, q.department_id, q.team_id, jsonb_build_object('number', q.quotation_no, 'note', v_note));
  return private.quotation_full(q);
end $$;
revoke all on function public.quotation_set_outcome(uuid, text, text) from public, anon;
grant execute on function public.quotation_set_outcome(uuid, text, text) to authenticated;

-- The nightly run: a sent quotation past its validity is expired.
create or replace function private.quotations_expire()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  update public.ba_quotations set status = 'EXPIRED' where status = 'SENT' and valid_until < private.office_today();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.quotations_expire() from public, anon, authenticated;
create or replace function public.quotations_expire_run()
returns integer language sql security definer set search_path = '' as $$ select private.quotations_expire() $$;
revoke all on function public.quotations_expire_run() from public, anon, authenticated;
grant execute on function public.quotations_expire_run() to service_role;

-- ---------------------------------------------------------------------------
-- 4. The price list for everyone who makes quotations: also a sales Team Member and a CEO (not a Telecaller). Unchanged otherwise.
-- ---------------------------------------------------------------------------
create or replace function public.service_prices_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_business_associate() or private.my_role() in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD')
          or (private.my_role() = 'TEAM_MEMBER'
              and not exists (select 1 from public.profiles p where p.id = private.my_id() and p.sales_sub_role = 'TELECALLER'))) then
    raise exception 'FORBIDDEN: You cannot open the price list.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('serviceCode', s.code, 'name', s.name, 'category', s.category,
            'unitLabel', p.unit_label, 'unitPrice', p.unit_price, 'gstRate', p.gst_rate, 'maxDiscountPct', p.max_discount_pct, 'isActive', coalesce(p.is_active, false),
            'priced', p.service_code is not null) order by s.sort_order, s.name)
          from public.crm_services s left join public.service_prices p on p.service_code = s.code where s.is_active), '[]'::jsonb);
end $$;
