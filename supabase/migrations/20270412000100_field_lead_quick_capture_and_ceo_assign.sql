-- =============================================================================
-- Quick field lead capture and CEO field-lead assignment (project 2 of the dashboard simplification;
-- design docs/superpowers/specs/2026-12-06-field-lead-quick-capture-design.md).
--
-- The owner's decisions of 6 December 2026:
--  * a field lead is saved with the customer's name, the business name and the mobile number, a photo of the visiting card or the shop
--    banner, and the location read automatically (or, when the phone has none, the reason). A service is not needed to save it;
--  * the CEO (Operations Head) assigns field leads to Telecallers in the Sales departments they run.
-- What this adds:
--  * field_lead_photos (like lead_visit_photos, without a visit) and its begin / complete / abort; private bucket field-visit-photos;
--  * field_lead_captures: the photo and the location of each quick lead;
--  * public.field_lead_quick_create: field staff only, idempotent per request id (lead_create_requests), source "Field visit"; the
--    existing route trigger puts the lead in the Pending Assignment queue;
--  * public.move_customer_to_potential refuses a lead with no service (before this every lead had one, so nothing that worked stops);
--  * private.field_lead_covers: head_covers, with the Operations Head counted through scopes_of, Sales side only. The queue, the
--    Telecaller list and the assignment use it, and their gate admits an Operations Head. Notifications still go to Department Heads only;
--  * public.field_lead_my_added (the creator's own field leads) and public.field_lead_photo_download (audited).
-- Nothing is deleted. Additive / idempotent. Run the whole file at once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Photos and captures
-- ---------------------------------------------------------------------------
create table if not exists public.field_lead_photos (
  id uuid primary key default gen_random_uuid(),
  uploader_id uuid not null references public.profiles (id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 5242880),
  status text not null default 'PENDING' check (status in ('PENDING', 'READY', 'FAILED')),
  storage_bucket text not null default 'field-visit-photos',
  storage_path text not null,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  created_at timestamptz not null default now()
);
create index if not exists field_lead_photos_uploader_idx on public.field_lead_photos (uploader_id, created_at) where status = 'PENDING';
alter table public.field_lead_photos enable row level security;
revoke all on public.field_lead_photos from public, anon, authenticated;

create table if not exists public.field_lead_captures (
  lead_id uuid primary key references public.customers (id) on delete cascade,
  photo_id uuid not null unique references public.field_lead_photos (id) on delete restrict,
  location_status text not null check (location_status in ('CAPTURED', 'UNAVAILABLE')),
  latitude numeric(9, 6) check (latitude is null or latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude is null or longitude between -180 and 180),
  accuracy_m integer check (accuracy_m is null or accuracy_m between 0 and 1000000),
  location_note text check (location_note is null or length(location_note) <= 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((location_status = 'CAPTURED' and latitude is not null and longitude is not null) or (location_status = 'UNAVAILABLE' and latitude is null and longitude is null))
);
create index if not exists field_lead_captures_creator_idx on public.field_lead_captures (created_by, created_at desc);
alter table public.field_lead_captures enable row level security;
revoke all on public.field_lead_captures from public, anon, authenticated;

-- the people quick capture is for: the Field Visit employees (a Sales Team Member, Telecaller or Business Associate)
create or replace function private.require_field_lead_staff()
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = private.my_id();
  if me.id is null or not private.is_field_visit_employee(me.id) then
    raise exception 'FORBIDDEN: Field leads are added by the Sales field staff.' using errcode = '42501';
  end if;
  return me;
end $$;
revoke all on function private.require_field_lead_staff() from public, anon;
grant execute on function private.require_field_lead_staff() to authenticated;

create or replace function public.field_lead_photo_begin(p_file_name text, p_mime text, p_size bigint)
returns public.field_lead_photos language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_field_lead_staff();
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  r public.field_lead_photos;
begin
  if length(v_name) < 1 or length(v_name) > 200 then raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001'; end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'image/webp') then
    raise exception 'VALIDATION_ERROR: The photo must be a PNG, JPEG or WebP image.' using errcode = 'P0001';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'VALIDATION_ERROR: Photos can be at most 5 MB.' using errcode = 'P0001'; end if;
  update public.field_lead_photos set status = 'FAILED' where uploader_id = me.id and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.field_lead_photos f where f.uploader_id = me.id and f.status = 'PENDING') >= 20 then
    raise exception 'VALIDATION_ERROR: Too many photos are still uploading. Wait for them, then try again.' using errcode = 'P0001';
  end if;
  insert into public.field_lead_photos (id, uploader_id, file_name, mime_type, size_bytes, storage_path)
  values (v_id, me.id, v_name, p_mime, p_size, format('leads/%s/%s/%s', me.id, v_id, private.chat_clean_name(v_name)))
  returning * into r;
  return r;
end $$;
revoke all on function public.field_lead_photo_begin(text, text, bigint) from public, anon;
grant execute on function public.field_lead_photo_begin(text, text, bigint) to authenticated;

create or replace function public.field_lead_photo_pending(p_photo uuid)
returns public.field_lead_photos language plpgsql stable security definer set search_path = '' as $$
declare
  r public.field_lead_photos;
begin
  select * into r from public.field_lead_photos f where f.id = p_photo and f.status = 'PENDING' and f.uploader_id = private.my_id();
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  return r;
end $$;
revoke all on function public.field_lead_photo_pending(uuid) from public, anon;
grant execute on function public.field_lead_photo_pending(uuid) to authenticated;

create or replace function public.field_lead_photo_complete(p_photo uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.field_lead_photos := public.field_lead_photo_pending(p_photo);
begin
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'VALIDATION_ERROR: Photos can be at most 5 MB.' using errcode = 'P0001'; end if;
  update public.field_lead_photos set status = 'READY', size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
  return jsonb_build_object('id', r.id, 'name', r.file_name, 'size', r.size_bytes, 'createdAt', r.created_at);
end $$;
revoke all on function public.field_lead_photo_complete(uuid, bigint, text) from public, anon;
grant execute on function public.field_lead_photo_complete(uuid, bigint, text) to authenticated;

create or replace function public.field_lead_photo_abort(p_photo uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.field_lead_photos f set status = 'FAILED' where f.id = p_photo and f.status = 'PENDING' and f.uploader_id = private.my_id();
end $$;
revoke all on function public.field_lead_photo_abort(uuid) from public, anon;
grant execute on function public.field_lead_photo_abort(uuid) to authenticated;

-- the photo and location of a new quick lead: the caller's own finished photo, not used by another lead
create or replace function private.field_lead_capture_record(p_lead uuid, p_photo uuid, p_location jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  f public.field_lead_photos;
  v_status text := p_location ->> 'status';
begin
  if not exists (select 1 from public.customers where id = p_lead and created_by = private.my_id()) then
    raise exception 'FORBIDDEN: Not your lead.' using errcode = '42501';
  end if;
  select * into f from public.field_lead_photos where id = p_photo and uploader_id = private.my_id() and status = 'READY' for update;
  if f.id is null or exists (select 1 from public.field_lead_captures c where c.photo_id = f.id) then
    raise exception 'VALIDATION_ERROR: Take or choose the photo of the visiting card or shop banner again.' using errcode = 'P0001';
  end if;
  insert into public.field_lead_captures (lead_id, photo_id, location_status, latitude, longitude, accuracy_m, location_note, created_by)
  values (p_lead, f.id, v_status,
          case when v_status = 'CAPTURED' then (p_location ->> 'latitude')::numeric end,
          case when v_status = 'CAPTURED' then (p_location ->> 'longitude')::numeric end,
          case when v_status = 'CAPTURED' then round((p_location ->> 'accuracyM')::numeric)::integer end,
          case when v_status = 'UNAVAILABLE' then left(nullif(btrim(p_location ->> 'reason'), ''), 200) end,
          private.my_id());
end $$;
revoke all on function private.field_lead_capture_record(uuid, uuid, jsonb) from public, anon;
grant execute on function private.field_lead_capture_record(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The quick lead
-- ---------------------------------------------------------------------------
-- security invoker: the lead is inserted with the caller's own row rules, as create_lead does; the lock makes two copies of one request
-- wait for each other; a request id already used returns its lead
create or replace function public.field_lead_quick_create(p_fields jsonb, p_services text[], p_request uuid, p_photo uuid, p_location jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_fields ->> 'name', ''));
  v_company text := btrim(coalesce(p_fields ->> 'company', ''));
  v_phone text := btrim(coalesce(p_fields ->> 'phone', ''));
  v_status text := p_location ->> 'status';
begin
  perform private.require_field_lead_staff();
  if p_request is null then raise exception 'VALIDATION_ERROR: A request id is needed.' using errcode = 'P0001'; end if;
  if v_name = '' then raise exception 'VALIDATION_ERROR: Enter the customer''s name.' using errcode = 'P0001'; end if;
  if v_company = '' then raise exception 'VALIDATION_ERROR: Enter the business name.' using errcode = 'P0001'; end if;
  if v_phone = '' then raise exception 'VALIDATION_ERROR: Enter the mobile number.' using errcode = 'P0001'; end if;
  if p_photo is null then raise exception 'VALIDATION_ERROR: Add a photo of the visiting card or the shop banner.' using errcode = 'P0001'; end if;
  if p_location is null or v_status is null or v_status not in ('CAPTURED', 'UNAVAILABLE') then
    raise exception 'VALIDATION_ERROR: The location (or why it is not available) is needed.' using errcode = 'P0001';
  end if;
  if v_status = 'CAPTURED' and (p_location ->> 'latitude' is null or p_location ->> 'longitude' is null
     or (p_location ->> 'latitude')::numeric not between -90 and 90 or (p_location ->> 'longitude')::numeric not between -180 and 180) then
    raise exception 'VALIDATION_ERROR: The location is not valid.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(auth.uid()::text, '') || ':' || p_request::text, 0));
  v_id := private.lead_request_find(p_request);
  if v_id is not null then return jsonb_build_object('id', v_id, 'existing', true); end if;
  insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone, whatsapp, email, city, address, business_category, lead_source, notes)
  values (null, 'LEAD', 'NEW', v_name, v_company, v_phone, nullif(btrim(p_fields ->> 'whatsapp'), ''), nullif(btrim(p_fields ->> 'email'), ''),
          nullif(btrim(p_fields ->> 'city'), ''), nullif(btrim(p_fields ->> 'address'), ''), nullif(btrim(p_fields ->> 'businessCategory'), ''), 'Field visit',
          nullif(btrim(p_fields ->> 'notes'), ''))
  returning id into v_id;
  if coalesce(array_length(p_services, 1), 0) > 0 then perform private.set_customer_services(v_id, p_services); end if;
  insert into public.customer_activities (customer_id, type, note) values (v_id, 'LEAD_CREATED', 'Lead added from a field visit (quick capture)');
  perform private.sync_lead_note(v_id, p_fields ->> 'notes');
  perform private.field_lead_capture_record(v_id, p_photo, p_location);
  perform private.lead_request_record(p_request, v_id);
  return jsonb_build_object('id', v_id, 'existing', false);
end $$;
revoke all on function public.field_lead_quick_create(jsonb, text[], uuid, uuid, jsonb) from public, anon;
grant execute on function public.field_lead_quick_create(jsonb, text[], uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Potential needs a service (copied from 20261011000200 with the one check added)
-- ---------------------------------------------------------------------------
create or replace function public.move_customer_to_potential(p_id uuid, p_deal_amount numeric, p_due_date date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.customers := private.lock_accessible_customer(p_id);
begin
  if v.lifecycle_stage <> 'LEAD' then
    raise exception 'CONFLICT: Only leads can be moved to Potential.' using errcode = 'P0001';
  end if;
  if v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  -- a quick field lead may have been saved without a service (20270412000100): it needs one before Potential, as before Accounts
  if not exists (select 1 from public.customer_services s where s.customer_id = p_id) then
    raise exception 'VALIDATION_ERROR: Select at least one service before moving to Potential.' using errcode = 'P0001';
  end if;
  if coalesce(p_deal_amount, 0) <= 0 then
    raise exception 'VALIDATION_ERROR: Enter the deal amount before moving to Potential.' using errcode = 'P0001';
  end if;
  if p_deal_amount <> trunc(p_deal_amount) then
    raise exception 'VALIDATION_ERROR: Enter the deal amount in whole rupees (no paise).' using errcode = 'P0001';
  end if;
  if p_deal_amount < v.amount_received then
    raise exception 'VALIDATION_ERROR: The deal amount cannot be less than the % already recorded.', private.rupees(v.amount_received) using errcode = 'P0001';
  end if;
  if p_due_date is null then
    raise exception 'VALIDATION_ERROR: Enter the payment due date.' using errcode = 'P0001';
  end if;
  update public.customers
     set lifecycle_stage = 'POTENTIAL', lead_status = 'READY_TO_BUY', deal_amount = p_deal_amount, payment_due_date = p_due_date
   where id = p_id;
  perform private.log_customer_activity(p_id, 'MOVED_TO_POTENTIAL',
    format('Moved to Potential · ₹%s due %s', p_deal_amount, to_char(p_due_date, 'DD Mon YYYY')));
  perform private.write_audit('CUSTOMER_STAGE_CHANGED', 'customer', p_id, v.department_id, v.team_id,
    jsonb_build_object('from', 'LEAD', 'to', 'POTENTIAL', 'deal_amount', p_deal_amount, 'due', p_due_date));
end $$;

revoke all on function public.move_customer_to_potential(uuid, numeric, date) from public, anon;
grant execute on function public.move_customer_to_potential(uuid, numeric, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Who may assign field leads: the Department Head as before, and the CEO in the Sales departments they run
-- ---------------------------------------------------------------------------
-- head_covers for field leads: an Operations Head counts too (scopes_of lists their departments with their function), Sales side only
create or replace function private.field_lead_covers(p_head uuid, p_department uuid, p_team uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles h
     where h.id = p_head and h.status = 'ACTIVE' and h.role = 'DEPARTMENT_HEAD'
       and exists (select 1 from private.scopes_of(h.id) s
                    where s.department_id = p_department
                      and (s.division is null or s.division = 'SALES')
                      and (p_team is null or coalesce((select t.division::text from public.teams t where t.id = p_team), 'GENERAL') in ('GENERAL', 'SALES'))))
$$;
revoke all on function private.field_lead_covers(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.require_field_visit_lead_head()
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = private.my_id() and status = 'ACTIVE' and role = 'DEPARTMENT_HEAD';
  if me.id is null then raise exception 'FORBIDDEN: Field visit leads are assigned by the Sales Department Head or the CEO.' using errcode = '42501'; end if;
  return me;
end $$;
revoke all on function private.require_field_visit_lead_head() from public, anon, authenticated;

create or replace function public.field_visit_lead_queue(p_status text default 'PENDING', p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_field_visit_lead_head();
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
begin
  if p_status is null or p_status not in ('PENDING', 'ASSIGNED', 'ALL') then raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001'; end if;
  return (
    with mine as (
      select r.*, c.created_at as lead_created from public.field_visit_lead_routes r join public.customers c on c.id = r.lead_id
       where private.field_lead_covers(me.id, private.base_department(c.department_id), c.team_id)
         and (p_status = 'ALL' or r.status = p_status)
         and (v_q = '' or position(v_q in lower(c.name || ' ' || coalesce(c.company, '') || ' ' || coalesce(c.phone, '') || ' ' || coalesce(c.city, ''))) > 0))
    select jsonb_build_object(
      'total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size,
      'pending', (select count(*) from public.field_visit_lead_routes r join public.customers c on c.id = r.lead_id
                   where r.status = 'PENDING' and private.field_lead_covers(me.id, private.base_department(c.department_id), c.team_id)),
      'items', coalesce((select jsonb_agg(private.field_visit_route_json(row(m.lead_id, m.department_id, m.created_by, m.status, m.assigned_to, m.assigned_by, m.assigned_at, m.created_at, m.updated_at)::public.field_visit_lead_routes)
                                          order by m.created_at desc, m.lead_id)
                           from (select * from mine order by created_at desc, lead_id limit v_size offset (v_page - 1) * v_size) m), '[]'::jsonb)));
end $$;
revoke all on function public.field_visit_lead_queue(text, text, integer, integer) from public, anon;
grant execute on function public.field_visit_lead_queue(text, text, integer, integer) to authenticated;

create or replace function public.field_visit_lead_telecallers(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_field_visit_lead_head();
  c public.customers;
begin
  select cu.* into c from public.customers cu join public.field_visit_lead_routes r on r.lead_id = cu.id where cu.id = p_lead;
  if c.id is null or not private.field_lead_covers(me.id, private.base_department(c.department_id), c.team_id) then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'team', t.name,
                        'openLeads', (select count(*) from public.customers x where x.owner_id = p.id and x.lifecycle_stage = 'LEAD')) order by p.full_name)
                     from public.profiles p join public.teams t on t.id = p.team_id
                    where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'TELECALLER' and t.division = 'SALES'
                      and private.base_department(p.department_id) = private.base_department(c.department_id)
                      and private.field_lead_covers(me.id, private.base_department(p.department_id), p.team_id)), '[]'::jsonb);
end $$;
revoke all on function public.field_visit_lead_telecallers(uuid) from public, anon;
grant execute on function public.field_visit_lead_telecallers(uuid) to authenticated;

create or replace function public.field_visit_lead_assign(p_lead uuid, p_telecaller uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_field_visit_lead_head();
  r public.field_visit_lead_routes;
  c public.customers;
  a public.profiles;
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 500);
begin
  if length(coalesce(p_note, '')) > 500 then raise exception 'VALIDATION_ERROR: The note is too long (500 characters at most).' using errcode = 'P0001'; end if;
  select * into r from public.field_visit_lead_routes where lead_id = p_lead for update;
  select * into c from public.customers where id = p_lead for update;
  if r.lead_id is null or c.id is null or not private.field_lead_covers(me.id, private.base_department(c.department_id), c.team_id) then
    raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001';
  end if;
  if c.lifecycle_stage <> 'LEAD' then raise exception 'CONFLICT: This is no longer a lead.' using errcode = 'P0001'; end if;
  select p.* into a from public.profiles p join public.teams t on t.id = p.team_id
   where p.id = p_telecaller and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'TELECALLER' and t.division = 'SALES'
     and private.base_department(p.department_id) = private.base_department(c.department_id)
     and private.field_lead_covers(me.id, private.base_department(p.department_id), p.team_id);
  if a.id is null then raise exception 'VALIDATION_ERROR: Choose an active Telecaller of this department.' using errcode = 'P0001'; end if;
  -- a retry (or a second click) of the same assignment changes nothing
  if r.status = 'ASSIGNED' and r.assigned_to = a.id and c.owner_id = a.id then
    return private.field_visit_route_json(r) || jsonb_build_object('changed', false);
  end if;
  perform set_config('crm.field_visit_assign', 'on', true);
  -- the owner check (private.can_assign_customer_owner) lets a head - the CEO included - give a lead to a person of a department whose
  -- Sales side they cover when this names the department (the mechanism of the Sales CEO lead assignment, 20270303000100)
  perform set_config('app.sales_assign_department', private.base_department(c.department_id)::text, true);
  update public.customers set owner_id = a.id where id = c.id;
  perform set_config('app.sales_assign_department', '', true);
  perform set_config('crm.field_visit_assign', '', true);
  update public.field_visit_lead_routes set status = 'ASSIGNED', assigned_to = a.id, assigned_by = me.id, assigned_at = now() where lead_id = r.lead_id returning * into r;
  insert into public.field_visit_lead_assignment_events (lead_id, assigned_to, assigned_by, previous_owner, note) values (c.id, a.id, me.id, c.owner_id, v_note);
  insert into public.customer_activities (customer_id, actor_id, type, note)
  values (c.id, me.id, 'FIELD_VISIT_LEAD_ASSIGNED', format('Assigned to %s by %s%s', a.full_name, me.full_name, coalesce(': ' || v_note, '')));
  perform private.notify(a.id, 'LEAD_ASSIGNED', 'New lead assigned', format('%s (from a field visit) was assigned to you by %s.%s', c.name, me.full_name, coalesce(' ' || v_note, '')), 'customer', c.id);
  if r.created_by is not null and r.created_by <> a.id then
    perform private.notify(r.created_by, 'FIELD_VISIT_LEAD_ASSIGNED', format('%s was assigned', c.name), format('Your field visit lead went to %s.', a.full_name), 'customer', c.id);
  end if;
  perform private.write_audit('FIELD_VISIT_LEAD_ASSIGNED_TO_TELECALLER', 'customer', c.id, c.department_id, c.team_id,
    jsonb_build_object('telecaller', a.id, 'previousOwner', c.owner_id, 'createdBy', r.created_by));
  return private.field_visit_route_json(r) || jsonb_build_object('changed', true);
end $$;
revoke all on function public.field_visit_lead_assign(uuid, uuid, text) from public, anon;
grant execute on function public.field_visit_lead_assign(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The creator's own field leads, and the photo
-- ---------------------------------------------------------------------------
create or replace function public.field_lead_my_added(p_status text default 'ALL', p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
begin
  if p_status is null or p_status not in ('PENDING', 'ASSIGNED', 'ALL') then raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001'; end if;
  return (
    with mine as (
      select r.lead_id, r.status, r.assigned_to, r.assigned_at, r.created_at from public.field_visit_lead_routes r
       where r.created_by = me and (p_status = 'ALL' or r.status = p_status))
    select jsonb_build_object(
      'total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'leadId', c.id, 'name', c.name, 'company', c.company, 'phone', c.phone, 'status', m.status, 'createdAt', m.created_at,
          'assignedTo', (select p.full_name from public.profiles p where p.id = m.assigned_to), 'assignedAt', m.assigned_at,
          'stage', c.lifecycle_stage, 'hasPhoto', cap.lead_id is not null, 'location', cap.location_status) order by m.created_at desc, c.id)
        from (select * from mine order by created_at desc, lead_id limit v_size offset (v_page - 1) * v_size) m
        join public.customers c on c.id = m.lead_id
        left join public.field_lead_captures cap on cap.lead_id = c.id), '[]'::jsonb)));
end $$;
revoke all on function public.field_lead_my_added(text, integer, integer) from public, anon;
grant execute on function public.field_lead_my_added(text, integer, integer) to authenticated;

-- the photo of a quick lead: its creator, whoever may assign it (the Department Head, the CEO of the department), whoever may open the lead
create or replace function public.field_lead_photo_download(p_lead uuid)
returns public.field_lead_photos language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  cap public.field_lead_captures;
  f public.field_lead_photos;
  c public.customers;
begin
  select * into cap from public.field_lead_captures where lead_id = p_lead;
  select * into f from public.field_lead_photos where id = cap.photo_id and status = 'READY';
  select * into c from public.customers where id = p_lead;
  if cap.lead_id is null or f.id is null or c.id is null
     or not (cap.created_by = me or private.can_view_customer(c.id)
             or (private.my_role() = 'DEPARTMENT_HEAD' and private.field_lead_covers(me, private.base_department(c.department_id), c.team_id))) then
    raise exception 'NOT_FOUND: Photo not found.' using errcode = 'P0001';
  end if;
  perform private.write_audit('FIELD_LEAD_PHOTO_VIEWED', 'customer', c.id, c.department_id, c.team_id, jsonb_build_object('photo', f.id));
  return f;
end $$;
revoke all on function public.field_lead_photo_download(uuid) from public, anon;
grant execute on function public.field_lead_photo_download(uuid) to authenticated;
