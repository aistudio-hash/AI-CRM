-- =============================================================================
-- Sales lead self-assignment ("Assign to Myself"). Run after 20270403000100_hr_only_internship_reviews.sql. Safe to run twice (create or
-- replace function only). Nothing is deleted and no existing option is removed.
--
-- The Sales Operational Head (Sales CEO), the Sales Department Head and the Sales Team Lead can give a lead to themselves from the Assign Lead
-- dropdown. The owner is always the signed-in user (auth.uid()), never an id chosen by the browser for someone else.
--  * private.sales_self_lead_department(): the department where the caller's own leads are kept (the department of their team, or of
--    private.lead_team_of for a head without a team), and only when that is a department the caller may assign Sales leads in
--    (private.sales_assign_departments()). Null otherwise: no "Assign to Myself" there, so no lead lands in a department the caller does not cover.
--  * private.lead_team_of(): a head of a combined Sales + Support department (International, Reseller: one GENERAL team) now keeps their own leads
--    in that team (it returned nothing, so they could not own a lead). Every other head is unchanged (the team of their own function first).
--  * private.can_assign_customer_owner(): also true for the head themself, inside the functions below only (transaction-local setting).
--  * sales_lead_assignees(): a first row "Myself" (kind SELF) for the caller when sales_self_lead_department() is set.
--  * sales_lead_sheet_assign(): p_assignee = the caller -> the leads are created owned by them (bulk: every valid row of the sheet), deduplicated in
--    that department, each with a LEAD_CREATED activity "(assigned to myself by ...)", audited with "self": true; no notification to oneself.
--  * sales_inbound_assign(): the head may take an unassigned enquiry of their active department themself (LEAD_ASSIGNED activity, audit).
--  * The Sales Team Lead had no Assign Lead control (Team Customers was read-only; team_lead_assign_customer() is for Support / combined-department
--    Team Leads, private.current_team_lead). New, with the same rule as that function: sales_team_lead_lead_assignees() (Myself first, then the
--    Team Lead's own active direct members without a Sales sub-role) and sales_team_lead_assign_lead(): a lead (LEAD stage) the Team Lead can
--    already see (private.lead_sees: their own or their direct members' leads in their team) goes to themself or one of those members.
--    A Sales team or the only team of a combined Sales + Support department; never another team, another lead's members or a Support team.
-- =============================================================================

-- 1. A combined Sales + Support department: the head's own leads go to its (only) team
create or replace function private.lead_team_of(p_owner uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select t.id from public.profiles p
    join public.teams t on t.department_id = private.base_department(p.department_id) and not t.is_pool
   where p.id = p_owner and p.role = 'DEPARTMENT_HEAD' and p.team_id is null
     and (t.division::text = coalesce(p.head_division, 'SALES') or private.dept_is_unified(t.department_id))
   order by (t.division::text = coalesce(p.head_division, 'SALES')) desc, t.created_at, t.id
   limit 1
$$;
revoke all on function private.lead_team_of(uuid) from public, anon, authenticated;

-- 2. Where the caller's own leads are kept, when they may assign Sales leads there
create or replace function private.sales_self_lead_department()
returns uuid language sql stable security definer set search_path = '' as $$
  select t.department_id
    from public.profiles p
    join public.teams t on t.id = coalesce(p.team_id, private.lead_team_of(p.id))
   where p.id = auth.uid() and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD'
     and t.department_id in (select a.department_id from private.sales_assign_departments() a)
$$;
revoke all on function private.sales_self_lead_department() from public, anon, authenticated;

-- 3. Owner check: the head themself, inside the functions below
create or replace function private.can_assign_customer_owner(p_owner uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.profiles;
  v_owner public.profiles;
  v_assign text := nullif(current_setting('app.sales_assign_department', true), '');
begin
  select * into v_me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  select * into v_owner from public.profiles where id = p_owner and status = 'ACTIVE';
  if v_me.id is null or v_owner.id is null or (v_owner.team_id is null and private.lead_team_of(v_owner.id) is null) then
    return false;
  end if;
  -- Assign to Myself: the head's own lead, in the department the function checked (where the head's own leads are kept)
  if v_me.role = 'DEPARTMENT_HEAD' and v_assign is not null and v_owner.id = v_me.id
     and (select t.department_id from public.teams t where t.id = coalesce(v_me.team_id, private.lead_team_of(v_me.id)))::text = v_assign then
    return true;
  end if;
  if v_me.role = 'DEPARTMENT_HEAD' and v_assign is not null
     and private.base_department(v_owner.department_id)::text = v_assign
     and private.scope_covers(v_me.id, v_assign::uuid, 'SALES') then
    return true;
  end if;
  return case v_me.role
    when 'SUPER_ADMIN' then true
    when 'DEPARTMENT_HEAD' then v_owner.department_id = private.scoped_department(v_me.id, v_me.department_id)
    when 'TEAM_HEAD' then v_owner.team_id = v_me.team_id
    when 'TEAM_MEMBER' then v_owner.id = v_me.id
    else false
  end;
end $$;

-- 4. The assignee list: "Myself" first
create or replace function public.sales_lead_assignees()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_ceo boolean := private.is_sales_ceo();
  v_self uuid := private.sales_self_lead_department();
begin
  perform private.require_sales_assigner();
  return coalesce((select jsonb_agg(x order by x ->> 'sortKey', x ->> 'name') from (
    -- Assign to Myself (20270403000200): the caller, first, when their own leads are kept in a department they may assign in
    select jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'team', null, 'teamId', null, 'role', 'Myself', 'kind', 'SELF',
        'subRole', null, 'mode', 'LEADS', 'openContacts', 0,
        'openLeads', (select count(*) from public.customers c where c.owner_id = p.id and c.lifecycle_stage = 'LEAD'),
        'departmentId', d.id, 'department', d.name, 'sortKey', '00') as x
      from public.profiles p join public.departments d on d.id = v_self
     where p.id = auth.uid() and v_self is not null
    union all
    -- Sales Department Heads (a Sales CEO only)
    select jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'team', null, 'teamId', null, 'role', 'Department Head', 'kind', 'DEPARTMENT_HEAD',
        'subRole', p.sales_sub_role, 'mode', 'LEADS', 'openContacts', 0,
        'openLeads', (select count(*) from public.customers c where c.owner_id = p.id and c.lifecycle_stage = 'LEAD'),
        'departmentId', d.id, 'department', d.name, 'sortKey', '0' || d.name) as x
      from private.sales_assign_departments() a
      join public.departments d on d.id = a.department_id
      join private.sales_dept_heads(a.department_id) h on true
      join public.profiles p on p.id = h.profile_id
     where v_ceo and p.id <> auth.uid()
    union all
    -- the Sales Team Leads, Team Members and Telecallers (as before: the active department; a Sales CEO: every department they cover)
    select jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'team', t.name, 'teamId', t.id, 'role', case p.role when 'TEAM_HEAD' then 'Team Lead' else 'Team Member' end,
        'kind', case when p.sales_sub_role = 'TELECALLER' then 'TELECALLER' when p.role = 'TEAM_HEAD' then 'TEAM_LEAD' else 'TEAM_MEMBER' end,
        'subRole', p.sales_sub_role, 'mode', case when p.sales_sub_role = 'TELECALLER' then 'TELECALLER' else 'LEADS' end,
        'openContacts', case when p.sales_sub_role = 'TELECALLER'
          then (select count(*) from public.telecaller_contacts c where c.assigned_to = p.id and c.call_status = 'PENDING') else 0 end,
        'openLeads', (select count(*) from public.customers c where c.owner_id = p.id and c.lifecycle_stage = 'LEAD'),
        'departmentId', d.id, 'department', d.name,
        'sortKey', case when p.sales_sub_role = 'TELECALLER' then '3' when p.role = 'TEAM_HEAD' then '1' else '2' end || d.name)
      from public.profiles p
      join public.teams t on t.id = p.team_id
      join public.departments d on d.id = p.department_id
     where p.status = 'ACTIVE' and t.division = 'SALES'
       and (p.role = 'TEAM_HEAD' or (p.role = 'TEAM_MEMBER' and (p.sales_sub_role is null or p.sales_sub_role = 'TELECALLER')))
       and (p.department_id = private.my_department_id()
            or (v_ceo and p.sales_sub_role is distinct from 'TELECALLER' and p.department_id in (select department_id from private.sales_assign_departments())))
  ) q), '[]'::jsonb);
end $$;
revoke all on function public.sales_lead_assignees() from public, anon;
grant execute on function public.sales_lead_assignees() to authenticated;

-- 5. Sheet assignment (bulk): to oneself
create or replace function public.sales_lead_sheet_assign(p_assignee uuid, p_file_name text, p_note text, p_rows jsonb, p_hash text, p_commit boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.profiles;
  v_team public.teams;
  v_ceo boolean := private.is_sales_ceo();
  v_dept uuid;
  v_head boolean := false;
  v_self boolean := false;
  r jsonb;
  v_issues jsonb := '[]'::jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_seen_phone text[] := '{}';
  v_seen_email text[] := '{}';
  v_phones text[];
  v_emails text[];
  v_known_phone text[];
  v_known_email text[];
  v_mode text;
  v_row integer; v_name text; v_phone text; v_email text; v_problem text; v_kind text;
  v_valid integer := 0; v_invalid integer := 0; v_dup integer := 0;
  v_sheet uuid;
  v_list jsonb;
  v_exists boolean;
  v_lead uuid;
  v_me_name text := (select full_name from public.profiles where id = auth.uid());
begin
  perform private.require_sales_assigner();
  select * into a from public.profiles where id = p_assignee;
  if a.id is not null and a.id = auth.uid() then
    -- Assign to Myself (20270403000200): the signed-in head's own leads, kept where their own leads always are (never a department sent by the browser)
    v_dept := private.sales_self_lead_department();
    if v_dept is null then
      raise exception 'VALIDATION_ERROR: Your own leads cannot be kept in this department. Switch to your own department, or choose a Sales team member.' using errcode = 'P0001';
    end if;
    v_self := true;
  elsif a.id is not null and a.role = 'DEPARTMENT_HEAD' then
    -- a Sales Department Head: only for a Sales CEO, in a department their scope covers (the department is the head's own)
    v_dept := private.base_department(a.department_id);
    if not v_ceo or a.id = auth.uid()
       or v_dept not in (select department_id from private.sales_assign_departments())
       or a.id not in (select profile_id from private.sales_dept_heads(v_dept)) then
      raise exception 'VALIDATION_ERROR: Choose an active Sales Department Head of a department you cover.' using errcode = 'P0001';
    end if;
    v_head := true;
  else
    select * into v_team from public.teams where id = a.team_id;
    if a.id is null or a.status <> 'ACTIVE' or v_team.division is distinct from 'SALES'
       or not (a.role = 'TEAM_HEAD' or (a.role = 'TEAM_MEMBER' and (a.sales_sub_role is null or a.sales_sub_role = 'TELECALLER')))
       or not (a.department_id = private.my_department_id()
               or (v_ceo and a.sales_sub_role is distinct from 'TELECALLER' and a.department_id in (select department_id from private.sales_assign_departments()))) then
      raise exception 'VALIDATION_ERROR: Choose an active Sales Team Lead, Team Member or Telecaller of your department.' using errcode = 'P0001';
    end if;
    v_dept := a.department_id;
  end if;
  v_mode := case when a.sales_sub_role = 'TELECALLER' and not v_head then 'TELECALLER' else 'LEADS' end;
  if length(btrim(coalesce(p_file_name, ''))) < 1 or length(p_file_name) > 200 then raise exception 'VALIDATION_ERROR: The file name is missing.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'VALIDATION_ERROR: The sheet has no contact rows.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'VALIDATION_ERROR: A sheet can have at most 2,000 contacts.' using errcode = 'P0001'; end if;
  if length(coalesce(p_hash, '')) < 16 then raise exception 'VALIDATION_ERROR: The sheet could not be identified.' using errcode = 'P0001'; end if;

  -- what the CRM already knows in that department (one query, not one per row)
  select array_agg(distinct regexp_replace(coalesce(x ->> 'phone', ''), '[\s().-]', '', 'g')), array_agg(distinct lower(nullif(btrim(coalesce(x ->> 'email', '')), '')))
    into v_phones, v_emails from jsonb_array_elements(p_rows) x;
  select array_agg(regexp_replace(c.phone, '[\s().-]', '', 'g')) filter (where c.phone is not null),
         array_agg(c.email) filter (where c.email is not null)
    into v_known_phone, v_known_email from public.customers c
   where c.department_id = v_dept
     and (regexp_replace(coalesce(c.phone, ''), '[\s().-]', '', 'g') = any (v_phones) or c.email = any (v_emails));
  v_known_phone := coalesce(v_known_phone, '{}'); v_known_email := coalesce(v_known_email, '{}');

  for r in select * from jsonb_array_elements(p_rows) loop
    v_row := coalesce((r ->> 'row')::int, 0);
    v_name := nullif(btrim(coalesce(r ->> 'name', '')), '');
    v_phone := regexp_replace(coalesce(r ->> 'phone', ''), '[\s().-]', '', 'g');
    v_email := lower(nullif(btrim(coalesce(r ->> 'email', '')), ''));
    v_problem := null; v_kind := 'INVALID';
    if v_name is null then v_problem := 'The contact name is missing.';
    elsif length(v_name) > 200 then v_problem := 'The contact name is too long.';
    elsif v_phone !~ '^\+?[0-9]{7,15}$' then v_problem := 'The phone number is missing or not valid (7 to 15 digits).';
    elsif v_email is not null and (v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(v_email) > 254) then v_problem := 'The e-mail address is not valid.';
    elsif length(coalesce(r ->> 'company', '')) > 200 or length(coalesce(r ->> 'remarks', '')) > 1000 then v_problem := 'The company or remarks text is too long.';
    elsif v_phone = any (v_seen_phone) or (v_email is not null and v_email = any (v_seen_email)) then v_problem := 'This phone number or e-mail appears twice in the sheet.'; v_kind := 'DUPLICATE';
    elsif v_phone = any (v_known_phone) or (v_email is not null and v_email = any (v_known_email)) then v_problem := 'This person is already in the CRM (same phone number or e-mail).'; v_kind := 'DUPLICATE';
    end if;
    if v_problem is not null then
      v_issues := v_issues || jsonb_build_object('row', v_row, 'kind', v_kind, 'message', v_problem,
        'name', left(coalesce(r ->> 'name', ''), 200), 'phone', left(coalesce(r ->> 'phone', ''), 40), 'email', left(coalesce(r ->> 'email', ''), 254),
        'company', left(coalesce(r ->> 'company', ''), 200));
      if v_kind = 'DUPLICATE' then v_dup := v_dup + 1; else v_invalid := v_invalid + 1; end if;
    else
      v_seen_phone := v_seen_phone || v_phone;
      if v_email is not null then v_seen_email := v_seen_email || v_email; end if;
      v_valid := v_valid + 1;
      v_clean := v_clean || jsonb_build_object('row', v_row, 'name', v_name, 'company', nullif(btrim(coalesce(r ->> 'company', '')), ''), 'phone', v_phone, 'email', v_email,
        'remarks', nullif(btrim(coalesce(r ->> 'remarks', '')), ''));
    end if;
  end loop;

  -- one upload of a file at a time per department (a double click or a retry must not import it twice)
  if p_commit then perform pg_advisory_xact_lock(hashtext('sales_lead_sheet:' || v_dept::text || ':' || p_hash)); end if;
  select exists (select 1 from public.sales_lead_sheets s where s.department_id = v_dept and s.content_hash = p_hash) into v_exists;
  if p_commit and v_exists then raise exception 'CONFLICT: This sheet has already been uploaded and assigned.' using errcode = 'P0001'; end if;
  if p_commit and v_valid = 0 then raise exception 'VALIDATION_ERROR: The sheet has no valid contact to assign. Fix the rows listed and upload it again.' using errcode = 'P0001'; end if;

  if p_commit then
    if v_mode = 'TELECALLER' then
      v_list := public.telecaller_list_assign(a.id, p_file_name, p_note,
        (select jsonb_agg(jsonb_build_object('row', x ->> 'row', 'name', x ->> 'name', 'company', x ->> 'company', 'phone', x ->> 'phone', 'email', x ->> 'email', 'remarks', x ->> 'remarks')) from jsonb_array_elements(v_clean) x),
        p_hash, true);
      if not coalesce((v_list ->> 'committed')::boolean, false) then raise exception 'VALIDATION_ERROR: The sheet could not be assigned to the Telecaller.' using errcode = 'P0001'; end if;
    end if;
    insert into public.sales_lead_sheets (department_id, uploaded_by, assigned_to, mode, telecaller_list_id, file_name, note, content_hash, total_rows, valid_count, invalid_count, duplicate_count, issues)
    values (v_dept, private.my_id(), a.id, v_mode, case when v_mode = 'TELECALLER' then (v_list ->> 'listId')::uuid end, btrim(p_file_name),
            nullif(btrim(coalesce(p_note, '')), ''), p_hash, jsonb_array_length(p_rows), v_valid, v_invalid, v_dup, v_issues)
    returning id into v_sheet;
    if v_mode = 'LEADS' then
      perform set_config('app.sales_assign_department', v_dept::text, true);
      with ins as (
        insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone, email, lead_source, call_status, notes, source_sheet_id)
        select a.id, 'LEAD', 'NEW', x ->> 'name', x ->> 'company', x ->> 'phone', x ->> 'email', 'Excel sheet', 'PENDING', x ->> 'remarks', v_sheet
          from jsonb_array_elements(v_clean) x
        returning id)
      insert into public.customer_activities (customer_id, actor_id, type, note)
      select id, private.my_id(), 'LEAD_CREATED',
             'Lead added from the sheet ' || btrim(p_file_name) || case when v_self then ' (assigned to myself by ' || coalesce(v_me_name, 'the head') || ')'
                                                                         when v_head then ' (assigned by ' || coalesce(v_me_name, 'the CEO') || ')' else '' end from ins;
      perform set_config('app.sales_assign_department', '', true);
      if not v_self then perform private.notify(a.id, 'LEAD_SHEET_ASSIGNED', format('New leads: %s', btrim(p_file_name)),
        format('%s lead%s from a sheet were assigned to you%s.', v_valid, case when v_valid = 1 then '' else 's' end,
               case when v_head then ' by ' || coalesce(v_me_name, 'the CEO') else '' end), 'sales_lead_sheet', v_sheet); end if;
      if a.role = 'TEAM_MEMBER' then
        for v_lead in select p.id from public.profiles p
                       where p.role = 'TEAM_HEAD' and p.status = 'ACTIVE' and p.team_id = a.team_id and p.id <> private.my_id() and private.led_by(p.id, a.id) loop
          perform private.notify(v_lead, 'LEAD_SHEET_ASSIGNED', format('New leads for %s', a.full_name),
            format('%s lead%s from the sheet %s were assigned to %s.', v_valid, case when v_valid = 1 then '' else 's' end, btrim(p_file_name), a.full_name), 'sales_lead_sheet', v_sheet);
        end loop;
      end if;
    end if;
    perform private.write_audit('SALES_LEAD_SHEET_ASSIGNED', 'sales_lead_sheet', v_sheet, v_dept, a.team_id,
      jsonb_build_object('assignee', a.id, 'assigneeRole', private.sales_assignee_role(a), 'mode', v_mode, 'valid', v_valid, 'invalid', v_invalid, 'duplicates', v_dup,
                         'byCeo', v_ceo, 'self', v_self));
  end if;
  return jsonb_build_object('committed', v_sheet is not null, 'sheetId', v_sheet, 'mode', v_mode, 'alreadyAssigned', v_exists,
    'assignee', jsonb_build_object('id', a.id, 'name', a.full_name, 'role', case when v_self then 'Myself' else private.sales_assignee_role(a) end, 'team', v_team.name, 'self', v_self,
                                   'departmentId', v_dept, 'department', (select name from public.departments where id = v_dept)),
    'issues', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (select x from jsonb_array_elements(v_issues) x limit 300) q),
    'summary', jsonb_build_object('rows', jsonb_array_length(p_rows), 'valid', v_valid, 'invalid', v_invalid, 'duplicates', v_dup),
    'preview', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (select x from jsonb_array_elements(v_clean) x limit 25) q));
end $$;
revoke all on function public.sales_lead_sheet_assign(uuid, text, text, jsonb, text, boolean) from public, anon;
grant execute on function public.sales_lead_sheet_assign(uuid, text, text, jsonb, text, boolean) to authenticated;

-- 6. An unassigned enquiry: to oneself
create or replace function public.sales_inbound_assign(p_lead text, p_assignee uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.crm_leads;
  a public.profiles;
  v_team public.teams;
  v_customer uuid;
  v_self boolean := p_assignee = auth.uid();
  v_dept uuid;
begin
  perform private.require_sales_head();
  select * into a from public.profiles where id = p_assignee;
  select * into v_team from public.teams where id = a.team_id;
  if v_self then
    -- Assign to Myself (20270403000200): only where the head's own leads are kept, which must be this (active) department
    v_dept := private.sales_self_lead_department();
    if v_dept is null or v_dept is distinct from private.my_department_id() then
      raise exception 'VALIDATION_ERROR: Your own leads cannot be kept in this department. Switch to your own department, or choose a Sales team member.' using errcode = 'P0001';
    end if;
  elsif a.id is null or a.status <> 'ACTIVE' or a.department_id is distinct from private.my_department_id() or v_team.division is distinct from 'SALES'
     or not (a.role = 'TEAM_HEAD' or (a.role = 'TEAM_MEMBER' and a.sales_sub_role is null)) then
    raise exception 'VALIDATION_ERROR: Choose an active Sales Team Lead or Team Member (without a Sales role) of your department.' using errcode = 'P0001';
  end if;
  select * into l from public.crm_leads where id = p_lead for update;
  if l.id is null or l.department is distinct from (select slug from public.departments where id = private.my_department_id()) or coalesce(l.sub_department, 'sales') <> 'sales' then
    raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001';
  end if;
  if l.converted_customer_id is not null or l.assigned_to is not null then raise exception 'CONFLICT: This lead is already assigned.' using errcode = 'P0001'; end if;
  if v_self then
    perform set_config('app.sales_assign_department', v_dept::text, true);
    v_customer := private.customer_from_inbound_lead(l, a.id);
    perform set_config('app.sales_assign_department', '', true);
    perform private.log_customer_activity(v_customer, 'LEAD_ASSIGNED', format('Assigned to myself by %s', a.full_name));
    perform private.write_audit('SALES_INBOUND_LEAD_ASSIGNED', 'customer', v_customer, v_dept, null, jsonb_build_object('assignee', a.id, 'inboundLead', l.id, 'self', true));
    return jsonb_build_object('customerId', v_customer, 'assignee', a.full_name, 'self', true);
  end if;
  v_customer := private.customer_from_inbound_lead(l, a.id);
  perform private.notify(a.id, 'LEAD_ASSIGNED', 'New lead assigned', format('%s was assigned to you.', coalesce(l.name, 'A lead')), 'customer', v_customer);
  perform private.write_audit('SALES_INBOUND_LEAD_ASSIGNED', 'customer', v_customer, a.department_id, a.team_id, jsonb_build_object('assignee', a.id, 'inboundLead', l.id));
  return jsonb_build_object('customerId', v_customer, 'assignee', a.full_name);
end $$;
revoke all on function public.sales_inbound_assign(text, uuid) from public, anon;
grant execute on function public.sales_inbound_assign(text, uuid) to authenticated;

-- 7. The Sales Team Lead: who a lead can go to (Myself first) and the assignment
create or replace function private.sales_team_lead_me()
returns public.profiles language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
    join public.teams t on t.id = p.team_id and (t.division = 'SALES' or private.team_unified(t.id))
   where p.id = auth.uid() and p.status = 'ACTIVE' and p.role = 'TEAM_HEAD'
$$;
revoke all on function private.sales_team_lead_me() from public, anon, authenticated;

create or replace function private.sales_team_lead_may_own(p_me public.profiles, p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_owner = p_me.id or exists (
    select 1 from public.profiles m
     where m.id = p_owner and m.status = 'ACTIVE' and m.team_id = p_me.team_id and private.is_ordinary_member(m)
       and m.sales_sub_role is null and private.direct_lead_of(m.id) = p_me.id)
$$;
revoke all on function private.sales_team_lead_may_own(public.profiles, uuid) from public, anon, authenticated;

create or replace function public.sales_team_lead_lead_assignees()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.sales_team_lead_me();
begin
  if me.id is null then raise exception 'FORBIDDEN: Only a Sales Team Lead can assign leads here.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'sortKey', x ->> 'name') from (
    select jsonb_build_object('id', p.id, 'name', p.full_name, 'role', case when p.id = me.id then 'Myself' else 'Team Member' end,
             'kind', case when p.id = me.id then 'SELF' else 'TEAM_MEMBER' end,
             'openLeads', (select count(*) from public.customers c where c.owner_id = p.id and c.lifecycle_stage = 'LEAD'),
             'sortKey', case when p.id = me.id then '0' else '1' end) as x
      from public.profiles p
     where p.team_id = me.team_id and private.sales_team_lead_may_own(me, p.id)) q), '[]'::jsonb);
end $$;
revoke all on function public.sales_team_lead_lead_assignees() from public, anon;
grant execute on function public.sales_team_lead_lead_assignees() to authenticated;

create or replace function public.sales_team_lead_assign_lead(p_customer uuid, p_assignee uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.sales_team_lead_me();
  c public.customers;
  v_new public.profiles;
  v_old text;
  v_self boolean := p_assignee = auth.uid();
begin
  if me.id is null then raise exception 'FORBIDDEN: Only a Sales Team Lead can assign leads here.' using errcode = '42501'; end if;
  select * into c from public.customers where id = p_customer for update;
  if c.id is null or c.lifecycle_stage <> 'LEAD' or not private.lead_sees(c.team_id, c.owner_id) then
    raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001';
  end if;
  if p_assignee is null or not private.sales_team_lead_may_own(me, p_assignee) then
    raise exception 'VALIDATION_ERROR: Choose yourself or an active member of your team.' using errcode = 'P0001';
  end if;
  if c.owner_id = p_assignee then
    raise exception 'CONFLICT: The lead is already assigned to this person.' using errcode = 'P0001';
  end if;
  select * into v_new from public.profiles where id = p_assignee;
  select full_name into v_old from public.profiles where id = c.owner_id;
  -- the customers trigger checks the owner again (active, the Team Lead's team) and keeps the department / team in step
  update public.customers set owner_id = p_assignee where id = c.id;
  perform private.log_customer_activity(c.id, 'CUSTOMER_REASSIGNED',
    format('Assignment changed by %s: %s → %s', me.full_name, coalesce(v_old, 'unassigned'),
           case when v_self then format('%s (Team Lead, assigned to myself)', v_new.full_name) else v_new.full_name end));
  if c.owner_id is not null and c.owner_id <> me.id then
    perform private.notify(c.owner_id, 'CUSTOMER_UNASSIGNED', format('Lead reassigned: %s', c.name),
      format('%s reassigned %s to %s.', me.full_name, c.name, v_new.full_name), 'customer', c.id);
  end if;
  if not v_self then
    perform private.notify(v_new.id, 'LEAD_ASSIGNED', 'New lead assigned', format('%s assigned %s to you.', me.full_name, c.name), 'customer', c.id);
  end if;
  perform private.write_audit('SALES_TEAM_LEAD_LEAD_ASSIGNED', 'customer', c.id, c.department_id, c.team_id,
    jsonb_build_object('from', c.owner_id, 'to', p_assignee, 'self', v_self));
  return jsonb_build_object('customerId', c.id, 'assignee', v_new.full_name, 'self', v_self);
end $$;
revoke all on function public.sales_team_lead_assign_lead(uuid, uuid) from public, anon;
grant execute on function public.sales_team_lead_assign_lead(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
