-- =============================================================================
-- A Support-side Department Head can be a customer's Relationship Manager (the owner's decision of 2026-12-11).
--
-- Until now every customer import and the Add Customer form needed a Relationship Manager who belongs to a Support TEAM, and a Department
-- Head belongs to no team, so a head's own name was refused ("Support Team Member ... was not found in your Support team(s)"). The CRM already
-- places a head's own leads in the first team of the head's side (private.lead_team_of, used by tg_customers_before_write) and
-- can_assign_customer_owner already lets a head assign to themselves; only these entry points refused a head:
--
--  * private.head_owns_customers(profile): an active Department Head whose side is Support (head_division = 'SUPPORT', a CEO with that side
--    included) and whose department has a Support team. A head whose side is Sales or not set cannot own customers.
--  * public.import_customer_data (Excel upload, Import Customers and the Google Sheet sync, which runs it as the person who connected the
--    sheet): the Relationship Manager may be the head THEMSELVES (name or CRM e-mail), or any such head when the Super Admin imports. Another
--    head, a Team Lead or a Team Member naming the head is refused as before. A head whose side is not Support is told so. A name shared with
--    one of the head's Support team members asks for the e-mail. The customer is placed in the department's Support team by the existing trigger.
--  * public.create_support_customer (Add Customer form): the head may choose themselves; the Super Admin may choose such a head.
--  * private.import_set_acquisition ("Brought by"): a head counts on their side.
--  * private.head_owner_refusal(profile): why a head cannot be named right now, in plain words (side not Support, no Support team, or working
--    in a department the existing assignment rule does not let them own customers in), so nobody sees the bare FORBIDDEN of the trigger.
--  * private.head_scope_team / head_customer_team (owner's decision of 2026-12-12, option a): a head's own customer goes to the Support team
--    of the department the head is WORKING IN (a head who covers several departments), where their access covers its Support side; else their
--    home Support team. private.tg_customers_before_write (copied) places it so and keeps it there on later edits.
--  * private.customer_department_of(profile): the department a customer of this owner is stored in, the same rule as tg_customers_before_write
--    (a head: the department of their team, e.g. D Talk for a Wabatalk head; anyone else: their own). The duplicate checks use it.
--
-- These three are copies of their latest definitions (20261121000100 for the import and "Brought by", 20270127000100 for the form), changed
-- only where a head is concerned. Nothing is deleted. Safe to run twice. Run after 20270502000100_crocodial_activity_reports.sql.
-- =============================================================================

-- The Support team of the department the head is working in NOW (owner's decision of 2026-12-12, option a): only for the head's own
-- customer (the head is the signed-in person), only a Support-side head, and only where their access covers that department's Support side.
-- Null otherwise; then the head's home Support team is used, as for every head's own record (private.lead_team_of).
create or replace function private.head_scope_team(p_owner uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select t.id
    from public.profiles p
    join public.teams t on t.department_id = private.base_department(private.active_department_id())
                       and not t.is_pool and t.division = 'SUPPORT'
   where p.id = p_owner and p.id = auth.uid() and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD'
     and p.team_id is null and p.head_division = 'SUPPORT'
     and private.scope_covers(p.id, private.active_department_id(), 'SUPPORT')
   order by t.created_at, t.id
   limit 1
$$;
revoke all on function private.head_scope_team(uuid) from public, anon, authenticated;

-- the team a customer of this head goes to: the department they are working in, else their home Support team
create or replace function private.head_customer_team(p_owner uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(private.head_scope_team(p_owner), private.lead_team_of(p_owner))
$$;
revoke all on function private.head_customer_team(uuid) from public, anon, authenticated;

create or replace function private.head_owns_customers(p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                  where p.id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.head_division = 'SUPPORT')
     and private.head_customer_team(p_profile) is not null
$$;
revoke all on function private.head_owns_customers(uuid) from public, anon, authenticated;

-- the department a customer of this owner is stored in (mirrors private.tg_customers_before_write)
create or replace function private.customer_department_of(p_owner uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when p.team_id is null then (select t.department_id from public.teams t where t.id = private.head_customer_team(p.id))
              else p.department_id end
    from public.profiles p where p.id = p_owner
$$;
revoke all on function private.customer_department_of(uuid) from public, anon, authenticated;

-- null when the caller may name this Department Head as Relationship Manager now; otherwise the reason, in plain words
create or replace function private.head_owner_refusal(p_head uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  h public.profiles;
  v_self boolean;
begin
  select * into h from public.profiles where id = p_head and status = 'ACTIVE' and role = 'DEPARTMENT_HEAD';
  if h.id is null then
    return 'Choose an active team member to assign this customer to.';
  end if;
  v_self := h.id = private.my_id();
  if h.head_division is distinct from 'SUPPORT' then
    return case when v_self then 'Your side isn''t set to Support. Ask the Managing Director to set it, or name a Support team member.'
                else format('%s''s side isn''t set to Support. Set it first, or name a Support team member.', h.full_name) end;
  end if;
  if private.head_customer_team(h.id) is null then
    return case when v_self then 'Your department has no Support team yet. Ask the Managing Director to add one, or name a Support team member.'
                else format('%s''s department has no Support team yet. Add one first, or name a Support team member.', h.full_name) end;
  end if;
  if not private.can_assign_customer_owner(h.id) and private.head_scope_team(h.id) is null then
    return 'You can be the Relationship Manager only in a department where you work the Support side. Switch to one, or name a Support team member here.';
  end if;
  return null;
end $$;
revoke all on function private.head_owner_refusal(uuid) from public, anon, authenticated;

-- Copy of private.tg_customers_before_write (latest: 20261220000200_department_head_leads.sql), changed only for a head's own customer:
-- it goes to the Support team of the department the head is working in (private.head_customer_team), and a later edit keeps it there
-- instead of pulling it back to the head's home department. Everyone else, and a Sales head's own leads, are placed exactly as before.
create or replace function private.tg_customers_before_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_owner public.profiles;
begin
  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, auth.uid());
    new.created_at := now();
    new.created_by := (select id from public.profiles where id = auth.uid());
  else
    new.id := old.id;
    new.created_at := old.created_at;
    -- Keep the creator, unless their account was just removed (FK sets it to null).
    new.created_by := case
      when new.created_by is null and not exists (select 1 from public.profiles where id = old.created_by) then null
      else old.created_by end;
  end if;

  if tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id then
    select * into v_owner from public.profiles where id = new.owner_id;
    if v_owner.id is null or v_owner.status <> 'ACTIVE' or (v_owner.team_id is null and private.head_customer_team(v_owner.id) is null) then
      raise exception 'VALIDATION_ERROR: Customer owner must be an active user who belongs to a team.'
        using errcode = 'P0001';
    end if;
    if auth.uid() is not null and not private.can_assign_customer_owner(new.owner_id) and private.head_scope_team(new.owner_id) is null then
      raise exception 'FORBIDDEN: You cannot assign customers to this user.' using errcode = '42501';
    end if;
  else
    select * into v_owner from public.profiles where id = new.owner_id;
  end if;
  -- Organisational context always mirrors the owner's current placement.
  if v_owner.team_id is null and private.head_customer_team(v_owner.id) is null then
    raise exception 'VALIDATION_ERROR: Customer owner no longer belongs to a team.' using errcode = 'P0001';
  end if;
  new.team_id := case
    -- 20270503000100: a Support-side head's customer stays in the Support team it was put in, while the head still works that department's Support side
    when tg_op = 'UPDATE' and new.owner_id is not distinct from old.owner_id and v_owner.team_id is null and v_owner.head_division = 'SUPPORT'
         and exists (select 1 from public.teams t where t.id = old.team_id and not t.is_pool and t.division = 'SUPPORT'
                       and private.scope_covers(v_owner.id, t.department_id, 'SUPPORT'))
      then old.team_id
    else coalesce(v_owner.team_id, private.head_customer_team(v_owner.id)) end;
  -- a head's own lead sits in the department that owns the team (a head of a Sales / Support side department such as Wabatalk leads the base department's team)
  new.department_id := case when v_owner.team_id is null then (select t.department_id from public.teams t where t.id = new.team_id) else v_owner.department_id end;

  new.email := nullif(lower(trim(new.email)), '');
  new.phone := nullif(trim(new.phone), '');
  new.updated_at := now();
  new.updated_by := coalesce((select id from public.profiles where id = auth.uid()), new.updated_by);
  return new;
end $$;

-- "Brought by": a head counts on their side
create or replace function private.import_set_acquisition(p_customer uuid, p_type text, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_type text := upper(btrim(coalesce(p_type, '')));
  v_n integer;
  v_p public.profiles;
  v_div text;
begin
  if p_name is null and v_type = '' then
    return;
  end if;
  if v_type not in ('', 'SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Brought by must be Sales or Support.';
  end if;
  if p_name is not null then
    select count(*) into v_n from public.profiles p
     where p.status = 'ACTIVE' and (lower(p.full_name) = lower(p_name) or lower(p.email) = lower(p_name));
    if v_n = 0 then
      raise exception 'VALIDATION_ERROR: Brought by - Name "%" was not found. Write the name as it is in the CRM (or use their CRM e-mail).', p_name;
    elsif v_n > 1 then
      raise exception 'VALIDATION_ERROR: More than one person is called "%". Write their CRM e-mail instead.', p_name;
    end if;
    select p.* into v_p from public.profiles p
     where p.status = 'ACTIVE' and (lower(p.full_name) = lower(p_name) or lower(p.email) = lower(p_name));
    select t.division::text into v_div from public.teams t where t.id = v_p.team_id;
    -- 20270503000100: a Department Head has no team; their side is the division they brought the customer on
    if v_div is null and v_p.role = 'DEPARTMENT_HEAD' then v_div := v_p.head_division; end if;
    if v_div is null or v_div not in ('SALES', 'SUPPORT') then
      raise exception 'VALIDATION_ERROR: % is not in a Sales or Support team, so they cannot be the one who brought the customer.', v_p.full_name;
    end if;
    if v_type <> '' and v_type <> v_div then
      raise exception 'VALIDATION_ERROR: % is in the % team, not %.', v_p.full_name, initcap(v_div), initcap(v_type);
    end if;
    v_type := v_div;
  end if;
  -- the acquisition of a customer is otherwise immutable (a trigger); the import records it once, when it adds the customer
  perform set_config('app.attribution_edit', '1', true);
  update public.customers
     set acquisition_division = v_type,
         -- a named person is recorded; "Support" alone keeps the importing member; "Sales" alone has no person to record
         acquired_by = case when v_p.id is not null then v_p.id when v_type = 'SUPPORT' then acquired_by end,
         acquisition_department_id = coalesce(v_p.department_id, acquisition_department_id)
   where id = p_customer;
  perform set_config('app.attribution_edit', '', true);
  perform private.log_customer_activity(p_customer, 'CUSTOMER_IMPORTED',
    format('Brought by %s (%s), recorded from the Excel import', coalesce(v_p.full_name, 'the ' || initcap(v_type) || ' team'), initcap(v_type)));
end $$;
revoke all on function private.import_set_acquisition(uuid, text, text) from public, anon, authenticated;

-- the Excel / Google Sheet import: the head as Relationship Manager
create or replace function public.import_customer_data(p_data jsonb, p_commit boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  owner public.profiles;
  c public.customers;
  dup public.customers;
  r jsonb;
  v_row integer;
  v_errors jsonb := '[]'::jsonb;
  v_logins jsonb := '[]'::jsonb;
  v_map jsonb := '{}'::jsonb;          -- mobile -> customer id (this file)
  v_owner_counts jsonb := '{}'::jsonb; -- owner id -> number of customers added for them
  v_added integer := 0;
  v_updated integer := 0;
  v_services integer := 0;
  v_usage integer := 0;
  v_campaigns integer := 0;
  v_mobile text;
  v_id uuid;
  v_code text;
  v_service text;
  v_kind text;
  v_period text;
  v_status text;
  v_email text;
  v_login text;
  v_metrics jsonb;
  v_member text;
  v_count integer;
  v_total integer;
  v_seen_login jsonb := '{}'::jsonb;
  v_owner uuid;
begin
  select * into me from public.profiles where id = private.my_id() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  if not private.may_work_in_support() or me.role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'FORBIDDEN: Only the Support team can import customers.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception 'VALIDATION_ERROR: The file could not be read.' using errcode = 'P0001';
  end if;
  v_total := coalesce(jsonb_array_length(p_data -> 'customers'), 0) + coalesce(jsonb_array_length(p_data -> 'services'), 0)
           + coalesce(jsonb_array_length(p_data -> 'whatsapp'), 0) + coalesce(jsonb_array_length(p_data -> 'campaigns'), 0)
           + coalesce(jsonb_array_length(p_data -> 'aiCalling'), 0) + coalesce(jsonb_array_length(p_data -> 'rcsVoice'), 0)
           + coalesce(jsonb_array_length(p_data -> 'monthly'), 0);
  if v_total = 0 then
    raise exception 'VALIDATION_ERROR: The file has no rows filled in.' using errcode = 'P0001';
  end if;
  if coalesce(jsonb_array_length(p_data -> 'customers'), 0) > 500 or v_total > 5000 then
    raise exception 'VALIDATION_ERROR: Too many rows: at most 500 customers and 5000 rows in one file.' using errcode = 'P0001';
  end if;

  begin  -- everything below is undone for a preview or when any row has an error
    -- ---- 1 Customers ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'customers', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_mobile := private.mobile10(r ->> 'mobile');
        if v_mobile is null then
          raise exception 'VALIDATION_ERROR: Mobile Number must be a 10-digit Indian mobile number.';
        end if;
        if v_map ? v_mobile then
          raise exception 'VALIDATION_ERROR: This mobile number is already on another row of this sheet.';
        end if;
        if private.import_text(r, 'name') is null then
          raise exception 'VALIDATION_ERROR: Customer Name is required.';
        end if;
        if private.import_text(r, 'businessName') is null then
          raise exception 'VALIDATION_ERROR: Business Name is required.';
        end if;
        v_email := lower(private.import_text(r, 'email', 254));
        if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
          raise exception 'VALIDATION_ERROR: E-mail is not a valid address.';
        end if;

        -- who looks after the customer
        v_member := private.import_text(r, 'member', 200);
        owner := null;
        if me.role = 'TEAM_MEMBER' then
          owner := me;
        elsif v_member is null then
          raise exception 'VALIDATION_ERROR: Support Team Member is required (the name of the member who looks after this customer).';
        elsif exists (select 1 from public.profiles h
                       where h.status = 'ACTIVE' and h.role = 'DEPARTMENT_HEAD' and (h.id = me.id or me.role = 'SUPER_ADMIN')
                         and (lower(h.full_name) = lower(v_member) or lower(h.email) = lower(v_member))) then
          -- 20270503000100: a Department Head named by themselves (or by the Super Admin) - only a Support-side head may own customers
          select count(*) into v_count
            from public.profiles h
           where h.status = 'ACTIVE' and h.role = 'DEPARTMENT_HEAD' and (h.id = me.id or me.role = 'SUPER_ADMIN')
             and (lower(h.full_name) = lower(v_member) or lower(h.email) = lower(v_member));
          if v_count > 1 or (lower(v_member) <> lower(me.email) and exists (
               select 1 from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SUPPORT'
                where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and lower(p.full_name) = lower(v_member)
                  and private.can_assign_customer_owner(p.id))) then
            raise exception 'VALIDATION_ERROR: More than one member is called "%". Write their CRM e-mail instead.', v_member;
          end if;
          select h.* into owner
            from public.profiles h
           where h.status = 'ACTIVE' and h.role = 'DEPARTMENT_HEAD' and (h.id = me.id or me.role = 'SUPER_ADMIN')
             and (lower(h.full_name) = lower(v_member) or lower(h.email) = lower(v_member));
          if private.head_owner_refusal(owner.id) is not null then
            raise exception 'VALIDATION_ERROR: %', private.head_owner_refusal(owner.id);
          end if;
        else
          select count(*) into v_count
            from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SUPPORT'
           where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD')
             and (lower(p.full_name) = lower(v_member) or lower(p.email) = lower(v_member))
             and private.can_assign_customer_owner(p.id);
          if v_count = 0 then
            raise exception 'VALIDATION_ERROR: Support Team Member "%" was not found in your Support team(s). Write the name as it is in the CRM.', v_member;
          elsif v_count > 1 then
            raise exception 'VALIDATION_ERROR: More than one member is called "%". Write their CRM e-mail instead.', v_member;
          end if;
          select p.* into owner
            from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SUPPORT'
           where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD')
             and (lower(p.full_name) = lower(v_member) or lower(p.email) = lower(v_member))
             and private.can_assign_customer_owner(p.id);
        end if;
        if not private.head_owns_customers(owner.id)
           and (owner.team_id is null or not exists (select 1 from public.teams t where t.id = owner.team_id and t.division = 'SUPPORT')) then
          raise exception 'VALIDATION_ERROR: The customer must be looked after by a member of a Support team.';
        end if;

        -- existing customer (same mobile in the department): update instead of adding twice
        select * into c from public.customers x
         where x.department_id = private.customer_department_of(owner.id) and private.mobile10(x.phone) = v_mobile
         order by (x.lifecycle_stage = 'CUSTOMER') desc, x.created_at limit 1;
        if c.id is not null then
          if not private.may_update_support_customer(c.id) then
            raise exception 'CONFLICT: % (%) already has this mobile number and is looked after by someone else%.', c.name, c.customer_code,
              case when c.lifecycle_stage in ('LEAD', 'POTENTIAL') then ' (still with Sales)' else '' end;
          end if;
          if v_email is not null then
            dup := private.find_duplicate_customer(c.department_id, v_email, null, c.id);
            perform private.raise_duplicate_customer(dup);
          end if;
          update public.customers
             set name = private.import_text(r, 'name'),
                 company = private.import_text(r, 'businessName'),
                 email = coalesce(v_email, email),
                 city = coalesce(private.import_text(r, 'city', 120), city),
                 address = coalesce(private.import_text(r, 'address', 500), address),
                 business_category = coalesce(private.import_text(r, 'category', 120), business_category),
                 customer_since = coalesce(private.import_date(r, 'customerSince'), customer_since),
                 notes = coalesce(nullif(concat_ws(E'\n', private.import_text(r, 'notes', 2000),
                                   'Sold by (Sales): ' || private.import_text(r, 'soldBy', 120)), ''), notes),
                 owner_id = case when me.role = 'TEAM_MEMBER' or v_member is null then owner_id else owner.id end
           where id = c.id;
          v_id := c.id;
          v_updated := v_updated + 1;
          perform private.log_customer_activity(v_id, 'CUSTOMER_IMPORTED', format('Details updated from the Excel import by %s', me.full_name));
        else
          dup := private.find_duplicate_customer(private.customer_department_of(owner.id), v_email, null, null);
          perform private.raise_duplicate_customer(dup);
          insert into public.customers (owner_id, name, company, phone, email, city, address, business_category, customer_since,
                                        notes, segment, status, lifecycle_stage, channel)
          values (owner.id, private.import_text(r, 'name'), private.import_text(r, 'businessName'), v_mobile, v_email,
                  private.import_text(r, 'city', 120), private.import_text(r, 'address', 500), private.import_text(r, 'category', 120),
                  private.import_date(r, 'customerSince'),
                  nullif(concat_ws(E'\n', private.import_text(r, 'notes', 2000), 'Sold by (Sales): ' || private.import_text(r, 'soldBy', 120)), ''),
                  'RETAIL', 'ACTIVE', 'CUSTOMER', 'Excel import')
          returning id into v_id;
          v_added := v_added + 1;
          perform private.import_set_acquisition(v_id, private.import_text(r, 'broughtByType', 20), private.import_text(r, 'broughtBy', 200));
          if owner.id <> me.id then
            v_owner_counts := jsonb_set(v_owner_counts, array[owner.id::text], to_jsonb(coalesce((v_owner_counts ->> owner.id::text)::integer, 0) + 1));
          end if;
          insert into public.customer_activities (customer_id, actor_id, type, note)
          values (v_id, me.id, 'CUSTOMER_IMPORTED', format('Added from the Excel import by %s%s', me.full_name,
                  case when owner.id <> me.id then format(' for %s', owner.full_name) else '' end));
        end if;
        v_map := jsonb_set(v_map, array[v_mobile], to_jsonb(v_id));

        -- the client's login (created by the API after this is saved)
        v_login := lower(private.import_text(r, 'loginEmail', 254));
        if v_login is not null then
          if v_login !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
            raise exception 'VALIDATION_ERROR: Client Login E-mail is not a valid address.';
          end if;
          if exists (select 1 from public.customer_client_accounts a where a.customer_id = v_id) then
            if not exists (select 1 from public.customer_client_accounts a where a.customer_id = v_id and a.email = v_login) then
              raise exception 'CONFLICT: This customer already has a client login with a different e-mail (%).',
                (select a.email from public.customer_client_accounts a where a.customer_id = v_id);
            end if;
          else
            if v_seen_login ? v_login then
              raise exception 'VALIDATION_ERROR: Client Login E-mail % is used on another row. Every client needs their own.', v_login;
            end if;
            if exists (select 1 from auth.users u where lower(u.email) = v_login) or exists (select 1 from public.profiles p where lower(p.email) = v_login) then
              raise exception 'CONFLICT: % already has a login. Use a different Client Login E-mail.', v_login;
            end if;
            v_seen_login := jsonb_set(v_seen_login, array[v_login], 'true'::jsonb);
            v_logins := v_logins || jsonb_build_object('customerId', v_id, 'email', v_login,
              'name', private.import_text(r, 'name'), 'businessName', private.import_text(r, 'businessName'), 'row', v_row);
          end if;
        end if;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '1 Customers', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    -- ---- 2 Services ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'services', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_id := private.import_customer_for(r ->> 'mobile', v_map);
        v_service := private.import_service_code(r ->> 'service');
        if v_service is null then
          raise exception 'VALIDATION_ERROR: Service "%" is not one of the services in the CRM. Pick it from the list.', coalesce(r ->> 'service', '');
        end if;
        v_status := upper(replace(btrim(coalesce(r ->> 'status', '')), ' ', '_'));
        if v_status = '' then
          raise exception 'VALIDATION_ERROR: Status is required.';
        end if;
        if v_status not in ('LIVE', 'SETTING_UP', 'PAUSED', 'EXPIRED', 'CANCELLED') then
          raise exception 'VALIDATION_ERROR: Status must be Live, Setting up, Paused, Expired or Cancelled.';
        end if;
        if private.import_date(r, 'startDate') is null then
          raise exception 'VALIDATION_ERROR: Start Date is required.';
        end if;
        if private.import_date(r, 'renewsOn') < private.import_date(r, 'startDate') then
          raise exception 'VALIDATION_ERROR: Renewal / Expiry Date is before the Start Date.';
        end if;
        insert into public.customer_services as cs (customer_id, service_code, plan_name, price, billing_cycle, started_on, renews_on,
                                                    service_status, activated_at, platform, panel_account, notes)
        values (v_id, v_service, private.import_text(r, 'plan', 120), private.import_num(r, 'price'), private.import_text(r, 'billingCycle', 40),
                private.import_date(r, 'startDate'), private.import_date(r, 'renewsOn'), v_status,
                case when v_status <> 'SETTING_UP' then private.import_date(r, 'startDate')::timestamptz end,
                private.import_text(r, 'platform', 120), private.import_text(r, 'panelAccount', 200), private.import_text(r, 'notes', 1000))
        on conflict (customer_id, service_code) do update
          set plan_name = excluded.plan_name, price = excluded.price, billing_cycle = excluded.billing_cycle,
              started_on = excluded.started_on, renews_on = excluded.renews_on, service_status = excluded.service_status,
              activated_at = coalesce(cs.activated_at, excluded.activated_at), platform = excluded.platform,
              panel_account = excluded.panel_account, notes = excluded.notes;
        -- the customer's main service (shown in lists) when none is set yet
        update public.customers x set service_code = v_service, service_interest = (select s.name from public.crm_services s where s.code = v_service)
         where x.id = v_id and x.service_code is null;
        v_services := v_services + 1;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '2 Services', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    -- ---- 3 WhatsApp account ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'whatsapp', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_id := private.import_customer_for(r ->> 'mobile', v_map);
        if private.import_ensure_service(v_id, 'WHATSAPP_API_BLUE_TICK') then v_services := v_services + 1; end if;
        v_metrics := jsonb_strip_nulls(jsonb_build_object(
          'apiNumber', private.import_text(r, 'apiNumber', 30), 'wabaId', private.import_text(r, 'wabaId', 60),
          'displayName', private.import_text(r, 'displayName', 120), 'blueTick', private.import_text(r, 'blueTick', 20),
          'qualityRating', private.import_text(r, 'quality', 20), 'messagingLimit', private.import_text(r, 'messagingLimit', 40),
          'packageName', private.import_text(r, 'packageName', 120),
          'packageMessages', private.import_num(r, 'packageMessages'), 'extraMessages', private.import_num(r, 'extraMessages'),
          'sent', private.import_num(r, 'sent'), 'delivered', private.import_num(r, 'delivered'), 'read', private.import_num(r, 'read'),
          'replied', private.import_num(r, 'replied'), 'failed', private.import_num(r, 'failed'), 'campaigns', private.import_num(r, 'campaigns')));
        if v_metrics ->> 'packageMessages' is null then
          raise exception 'VALIDATION_ERROR: Messages in Package is required (for example 100000).';
        end if;
        perform private.import_save_usage(v_id, 'WHATSAPP_API_BLUE_TICK', 'WHATSAPP', '', v_metrics,
          private.import_date(r, 'asOf'), private.import_date(r, 'validUntil'));
        v_usage := v_usage + 1;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '3 WhatsApp Account', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    -- ---- 4 WhatsApp campaigns ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'campaigns', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_id := private.import_customer_for(r ->> 'mobile', v_map);
        if private.import_ensure_service(v_id, 'WHATSAPP_API_BLUE_TICK') then v_services := v_services + 1; end if;
        if private.import_text(r, 'name') is null then
          raise exception 'VALIDATION_ERROR: Campaign Name is required.';
        end if;
        insert into public.service_campaigns as sc (customer_id, service_code, name, template, sent_on, audience_type, audience_size,
                                                    sent, delivered, read, replied, failed, status, updated_by)
        values (v_id, 'WHATSAPP_API_BLUE_TICK', private.import_text(r, 'name'), private.import_text(r, 'template'), private.import_date(r, 'sentOn'),
                private.import_text(r, 'audienceType', 60), private.import_num(r, 'audienceSize'), private.import_num(r, 'sent'),
                private.import_num(r, 'delivered'), private.import_num(r, 'read'), private.import_num(r, 'replied'),
                private.import_num(r, 'failed'), private.import_text(r, 'status', 40), me.id)
        on conflict (customer_id, service_code, lower(name), coalesce(sent_on, '0001-01-01'::date)) do update
          set template = excluded.template, audience_type = excluded.audience_type, audience_size = excluded.audience_size,
              sent = excluded.sent, delivered = excluded.delivered, read = excluded.read, replied = excluded.replied,
              failed = excluded.failed, status = excluded.status, updated_by = excluded.updated_by, updated_at = now();
        v_campaigns := v_campaigns + 1;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '4 WhatsApp Campaigns', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    -- ---- 5 AI Calling ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'aiCalling', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_id := private.import_customer_for(r ->> 'mobile', v_map);
        if private.import_ensure_service(v_id, 'AI_CALLING') then v_services := v_services + 1; end if;
        v_metrics := jsonb_strip_nulls(jsonb_build_object(
          'platform', private.import_text(r, 'platform', 120), 'plan', private.import_text(r, 'plan', 120),
          'numbers', private.import_text(r, 'numbers', 200), 'agent', private.import_text(r, 'agent', 120),
          'creditsBought', private.import_num(r, 'creditsBought'), 'creditsLeft', private.import_num(r, 'creditsLeft'),
          'minutesBought', private.import_num(r, 'minutesBought'), 'minutesLeft', private.import_num(r, 'minutesLeft'),
          'totalCalls', private.import_num(r, 'totalCalls'), 'connectedCalls', private.import_num(r, 'connectedCalls'),
          'notAnswered', private.import_num(r, 'notAnswered'), 'interested', private.import_num(r, 'interested'),
          'campaigns', private.import_num(r, 'campaigns'), 'contacts', private.import_num(r, 'contacts')));
        if (v_metrics ->> 'minutesLeft')::numeric > (v_metrics ->> 'minutesBought')::numeric then
          raise exception 'VALIDATION_ERROR: Minutes Left is more than Minutes Bought.';
        end if;
        if (v_metrics ->> 'creditsLeft')::numeric > (v_metrics ->> 'creditsBought')::numeric then
          raise exception 'VALIDATION_ERROR: Credits Left is more than Credits Bought.';
        end if;
        perform private.import_save_usage(v_id, 'AI_CALLING', 'AI_CALLING', '', v_metrics,
          private.import_date(r, 'asOf'), private.import_date(r, 'validUntil'));
        v_usage := v_usage + 1;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '5 AI Calling', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    -- ---- 6 RCS & Voice ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'rcsVoice', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_id := private.import_customer_for(r ->> 'mobile', v_map);
        v_service := private.import_service_code(r ->> 'service');
        v_kind := case v_service when 'RCS_REGISTRATION' then 'RCS' when 'VOICE_MESSAGE_BULK' then 'VOICE' end;
        if v_kind is null then
          raise exception 'VALIDATION_ERROR: Service must be RCS or Voice Message.';
        end if;
        if private.import_ensure_service(v_id, v_service) then v_services := v_services + 1; end if;
        v_metrics := jsonb_strip_nulls(jsonb_build_object(
          'senderId', private.import_text(r, 'senderId', 120), 'packageMessages', private.import_num(r, 'packageMessages'),
          'sent', private.import_num(r, 'sent'), 'delivered', private.import_num(r, 'delivered'), 'read', private.import_num(r, 'read'),
          'clicks', private.import_num(r, 'clicks'), 'failed', private.import_num(r, 'failed'), 'campaigns', private.import_num(r, 'campaigns')));
        perform private.import_save_usage(v_id, v_service, v_kind, '', v_metrics,
          private.import_date(r, 'asOf'), private.import_date(r, 'validUntil'));
        v_usage := v_usage + 1;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '6 RCS & Voice', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    -- ---- 7 Monthly deliverables ----
    for r in select x from jsonb_array_elements(coalesce(p_data -> 'monthly', '[]'::jsonb)) x loop
      v_row := coalesce((r ->> 'row')::integer, 0);
      begin
        v_id := private.import_customer_for(r ->> 'mobile', v_map);
        v_service := private.import_service_code(r ->> 'service');
        if v_service is null then
          raise exception 'VALIDATION_ERROR: Service "%" is not one of the services in the CRM.', coalesce(r ->> 'service', '');
        end if;
        if private.import_ensure_service(v_id, v_service) then v_services := v_services + 1; end if;
        v_period := btrim(coalesce(r ->> 'month', ''));
        if v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
          raise exception 'VALIDATION_ERROR: Month must look like Oct-2026.';
        end if;
        v_metrics := jsonb_strip_nulls(jsonb_build_object(
          'unit', private.import_text(r, 'unit', 120), 'included', private.import_num(r, 'included'), 'delivered', private.import_num(r, 'delivered'),
          'result1Name', private.import_text(r, 'result1Name', 80), 'result1Value', private.import_text(r, 'result1Value', 80),
          'result2Name', private.import_text(r, 'result2Name', 80), 'result2Value', private.import_text(r, 'result2Value', 80),
          'link', private.import_text(r, 'link', 500), 'notes', private.import_text(r, 'notes', 500)));
        if v_metrics ->> 'link' is not null and v_metrics ->> 'link' !~* '^https?://' then
          raise exception 'VALIDATION_ERROR: Link must start with https://';
        end if;
        perform private.import_save_usage(v_id, v_service, 'MONTHLY', v_period, v_metrics, null, null);
        v_usage := v_usage + 1;
      exception when others then
        v_errors := v_errors || jsonb_build_object('sheet', '7 Monthly Deliverables', 'row', v_row, 'message', private.import_message(sqlerrm));
      end;
    end loop;

    if p_commit and jsonb_array_length(v_errors) = 0 then
      -- one notification per member a Team Lead / Department Head added customers for
      for v_owner, v_count in select key::uuid, value::integer from jsonb_each_text(v_owner_counts) loop
        perform private.notify(v_owner, 'CUSTOMER_ASSIGNED', format('%s customer%s added for you', v_count, case when v_count = 1 then '' else 's' end),
          format('%s imported existing customers from Excel and assigned them to you.', me.full_name), 'customer', null);
      end loop;
      perform private.write_audit('CUSTOMERS_IMPORTED', 'customer', null, me.department_id, me.team_id,
        jsonb_build_object('added', v_added, 'updated', v_updated, 'services', v_services, 'usage', v_usage, 'campaigns', v_campaigns));
    else
      raise exception using errcode = 'P0099', message = 'import preview';
    end if;
  exception when sqlstate 'P0099' then
    null;  -- preview or errors: nothing is kept
  end;

  return jsonb_build_object(
    'committed', p_commit and jsonb_array_length(v_errors) = 0,
    'errors', v_errors,
    'summary', jsonb_build_object('added', v_added, 'updated', v_updated, 'services', v_services, 'usage', v_usage,
                                  'campaigns', v_campaigns, 'logins', jsonb_array_length(v_logins)),
    'newLogins', v_logins);
end $$;
revoke all on function public.import_customer_data(jsonb, boolean) from public, anon;
grant execute on function public.import_customer_data(jsonb, boolean) to authenticated;

-- the Add Customer form: the head may choose themselves
CREATE OR REPLACE FUNCTION public.create_support_customer(p_name text, p_company text, p_phone text, p_email text, p_segment text, p_status text, p_services jsonb, p_requirement text, p_channel text, p_notes text, p_assignee uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  owner public.profiles;
  v_list jsonb := private.normalize_service_list(p_services);
  v_service text;
  v_id uuid;
  v_code text;
  v_name text := trim(coalesce(p_name, ''));
  v_lead uuid;
begin
  v_service := v_list -> 0 ->> 'serviceCode';
  select * into me from public.profiles where id = private.my_id() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  select * into owner from public.profiles where id = coalesce(p_assignee, me.id) and status = 'ACTIVE';
  -- 20270503000100: a Department Head chosen by themselves (or by the Super Admin) is told plainly why they cannot be chosen now
  if owner.role = 'DEPARTMENT_HEAD' and owner.team_id is null and (owner.id = me.id or me.role = 'SUPER_ADMIN')
     and private.head_owner_refusal(owner.id) is not null then
    raise exception 'VALIDATION_ERROR: %', private.head_owner_refusal(owner.id) using errcode = 'P0001';
  end if;
  if owner.id is null or (owner.team_id is null and not (private.head_owns_customers(owner.id) and (owner.id = me.id or me.role = 'SUPER_ADMIN'))) then
    raise exception 'VALIDATION_ERROR: Choose an active team member to assign this customer to.' using errcode = 'P0001';
  end if;
  if not private.may_work_in_support() then
    raise exception 'FORBIDDEN: Only the Support team can add customers here.' using errcode = '42501';
  end if;
  if not (private.head_owns_customers(owner.id) and (owner.id = me.id or me.role = 'SUPER_ADMIN'))
     and not exists (select 1 from public.teams t where t.id = owner.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))) then
    raise exception 'VALIDATION_ERROR: Assign the customer to a member of the Support team.' using errcode = 'P0001';
  end if;
  if not private.can_assign_customer_owner(owner.id) and private.head_scope_team(owner.id) is null then
    raise exception 'FORBIDDEN: You cannot assign customers to this user.' using errcode = '42501';
  end if;
  perform private.check_support_customer_fields(p_name, p_email, p_phone, p_segment, p_status, v_service);
  perform private.raise_duplicate_customer(private.find_duplicate_customer(private.customer_department_of(owner.id), p_email, p_phone, null));

  insert into public.customers (owner_id, name, company, phone, email, segment, status, notes,
                                service_code, service_interest, service_details, requirement, channel, lifecycle_stage)
  values (owner.id, v_name, nullif(trim(coalesce(p_company, '')), ''), nullif(trim(coalesce(p_phone, '')), ''),
          nullif(lower(trim(coalesce(p_email, ''))), ''),
          coalesce(p_segment, 'RETAIL')::public.customer_segment, coalesce(p_status, 'ACTIVE')::public.customer_status,
          nullif(trim(coalesce(p_notes, '')), ''), v_service,
          (select name from public.crm_services where code = v_service),
          coalesce(v_list -> 0 -> 'serviceDetails', '{}'::jsonb),
          nullif(trim(coalesce(p_requirement, '')), ''), nullif(trim(coalesce(p_channel, '')), ''), 'CUSTOMER')
  returning id, customer_code into v_id, v_code;

  perform private.save_customer_services(v_id, v_list);

  insert into public.customer_activities (customer_id, actor_id, type, note)
  values (v_id, me.id, 'CUSTOMER_CREATED', format('Added by %s%s', me.full_name,
          case when owner.id <> me.id then format(' and assigned to %s', owner.full_name) else '' end));

  if owner.id <> me.id then
    perform private.notify(owner.id, 'CUSTOMER_ASSIGNED', format('Customer assigned: %s', v_name),
      format('%s (%s) was assigned to you by %s.', v_name, v_code, me.full_name), 'customer', v_id);
  end if;
  for v_lead in select id from public.profiles
                 where role = 'TEAM_HEAD' and status = 'ACTIVE' and team_id = owner.team_id and id <> me.id and private.led_by(id, owner.id) loop
    perform private.notify(v_lead, 'CUSTOMER_ADDED', format('New customer: %s', v_name),
      format('%s (%s) was added for %s.', v_name, v_code, owner.full_name), 'customer', v_id);
  end loop;
  return v_id;
end $function$;
revoke all on function public.create_support_customer(text, text, text, text, text, text, jsonb, text, text, text, uuid) from public, anon;
grant execute on function public.create_support_customer(text, text, text, text, text, text, jsonb, text, text, text, uuid) to authenticated;
