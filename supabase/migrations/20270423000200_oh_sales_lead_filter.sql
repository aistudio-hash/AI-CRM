-- =============================================================================
-- Sales Operations Head: leads by employee (docs/SALES_DEPARTMENT_HEAD.md, "Sales Operations Head: leads by employee").
-- Run after 20270421000100_accounts_desk_round2.sql. Safe to run twice. Additive: no table, column, policy or existing function is changed, and nothing
-- is deleted or re-owned. The code works before this is run (the filter is simply not offered) and this works with the old code.
--
--   What was missing. An Operations Head with the Sales function already reads the leads of the departments they supervise (customers_select and the
--   Lead List both follow private.my_scopes()), but the Lead List could only narrow by "assigned team member" (no Department Heads, no "my own leads",
--   and the department had to be switched in the header first) and its counts ignored that choice. This adds, for an Operations Head only:
--     public.sales_oh_lead_filter_options()  the Sales departments they supervise and, for each, its ACTIVE Department Heads, Team Leads and Team Members
--     public.sales_oh_leads_list(...)        the Lead List for one chosen department and one of: All Department Leads / My Leads / a designation / a person
--   Both check the caller in the database (an active Operations Head; the department must be one of theirs on the Sales side; the person must belong to that
--   department's Sales side with that designation). Nothing here writes: filtering never creates, moves or re-owns a lead.
-- =============================================================================

-- The Sales departments the caller supervises, as an Operations Head. Empty for everybody else (a Department Head, a Team Lead, a member, the Super Admin).
-- A department counts only if it has a Sales team (or is a unified Sales + Support department): the function of the assignment decides the side, the teams
-- decide whether there is a Sales side at all (an Accounts or HR department assigned to a Sales Operations Head has only a General team).
create or replace function private.oh_sales_departments()
returns table (id uuid, name text, slug text)
language sql stable security definer set search_path = '' as $$
  select distinct d.id, d.name, d.slug
    from public.profiles me
    cross join lateral private.scopes_of(me.id) s
    join public.departments d on d.id = s.department_id and d.facet_of is null
   where me.id = auth.uid() and me.status = 'ACTIVE' and me.role = 'DEPARTMENT_HEAD' and me.is_operations_head
     and (s.division is null or s.division = 'SALES')
     and exists (select 1 from public.teams t where t.department_id = d.id and (t.division = 'SALES' or private.team_unified(t.id)))
$$;
revoke all on function private.oh_sales_departments() from public, anon, authenticated;

-- The Sales side of one department, by designation: Department Heads (not Operations Heads) whose scope covers the department for Sales, and the Team Leads
-- and Team Members of its Sales teams. Every status is returned (a person who left may still own leads); the options list keeps the active ones.
create or replace function private.oh_sales_people(p_department uuid)
returns table (id uuid, name text, designation text, team text, sub_role text, active boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, case p.role when 'TEAM_HEAD' then 'TEAM_LEAD' else 'TEAM_MEMBER' end, t.name, p.sales_sub_role::text, p.status = 'ACTIVE'
    from public.profiles p
    join public.teams t on t.id = p.team_id
   where p.department_id = p_department and p.role in ('TEAM_HEAD', 'TEAM_MEMBER')
     and (t.division = 'SALES' or private.team_unified(t.id))
  union all
  select p.id, p.full_name, 'DEPARTMENT_HEAD', null::text, null::text, p.status = 'ACTIVE'
    from public.profiles p
   where p.role = 'DEPARTMENT_HEAD' and not p.is_operations_head and private.scope_covers(p.id, p_department, 'SALES')
$$;
revoke all on function private.oh_sales_people(uuid) from public, anon, authenticated;

create or replace function private.require_oh_sales()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.oh_sales_departments()) then
    raise exception 'FORBIDDEN: This filter is for an Operations Head who supervises a Sales department.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_oh_sales() from public, anon, authenticated;

-- What the filter bar offers: the departments (a department choice is shown only when there are several) and the active people of each, by designation.
create or replace function public.sales_oh_lead_filter_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_oh_sales();
  return jsonb_build_object(
    'activeDepartmentId', (select d.id from private.oh_sales_departments() d where d.id = private.my_department_id()),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'slug', d.slug) order by d.name) from private.oh_sales_departments() d), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'designation', x.designation, 'departmentId', d.id, 'team', x.team, 'subRole', x.sub_role)
                                         order by x.name, x.id)
                          from private.oh_sales_departments() d cross join lateral private.oh_sales_people(d.id) x where x.active), '[]'::jsonb));
end $$;
revoke all on function public.sales_oh_lead_filter_options() from public, anon;
grant execute on function public.sales_oh_lead_filter_options() to authenticated;

-- The Lead List of one department, for an Operations Head, narrowed by employee. The answer has the shape of public.sales_leads_list; the differences:
--   * the department is chosen (null = the one open in the header) and must be one of the caller's Sales departments;
--   * p_scope: ALL (every lead of the department's Sales teams, and its enquiries nobody has taken), MINE (leads the caller owns), or DEPARTMENT_HEAD /
--     TEAM_LEAD / TEAM_MEMBER with p_person (that person's leads) or without it (the leads of everybody of that designation);
--   * "counts" (the status tabs) follow that employee choice: they count the leads of the chosen scope, not the whole department.
create or replace function public.sales_oh_leads_list(
  p_department uuid default null, p_scope text default 'ALL', p_person uuid default null, p_search text default null, p_filter text default 'ALL',
  p_sort text default 'assignedAt', p_dir text default 'desc', p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_dept uuid;
  v_scope text := upper(btrim(coalesce(p_scope, 'ALL')));
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_filter text := upper(coalesce(p_filter, 'ALL'));
  v_sort text;
  v_dir text := case when lower(coalesce(p_dir, 'desc')) = 'asc' then 'asc' else 'desc' end;
  v_where text;
  v_out jsonb;
begin
  perform private.require_oh_sales();
  v_dept := coalesce(p_department, private.my_department_id());
  if v_dept is null or not exists (select 1 from private.oh_sales_departments() d where d.id = v_dept) then
    raise exception 'FORBIDDEN: This is not one of the Sales departments you supervise.' using errcode = '42501';
  end if;
  if v_scope not in ('ALL', 'MINE', 'DEPARTMENT_HEAD', 'TEAM_LEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose My Leads, All Department Leads, Department Head, Team Lead or Team Member.' using errcode = 'P0001';
  end if;
  if p_person is not null then
    if v_scope in ('ALL', 'MINE') then
      raise exception 'VALIDATION_ERROR: Choose Department Head, Team Lead or Team Member before choosing a person.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from private.oh_sales_people(v_dept) x where x.id = p_person and x.designation = v_scope) then
      raise exception 'NOT_FOUND: That employee was not found in this department.' using errcode = 'P0001';
    end if;
  end if;
  if v_filter not in ('ALL', 'HOT', 'WARM', 'COLD', 'UNASSIGNED', 'ASSIGNED', 'FOLLOW_UP', 'CONVERTED') then
    raise exception 'VALIDATION_ERROR: Unknown lead filter.' using errcode = 'P0001';
  end if;
  v_sort := case p_sort when 'name' then 'name' when 'company' then 'company' when 'temperature' then 'temperature' when 'callStatus' then 'call_status'
              when 'lastContacted' then 'last_contacted' when 'followUp' then 'follow_up' when 'assignee' then 'owner_name' else 'assigned_at' end;
  v_where := case v_filter
    when 'HOT' then 'temperature = ''HOT''' when 'WARM' then 'temperature = ''WARM''' when 'COLD' then 'temperature = ''COLD'''
    when 'UNASSIGNED' then 'kind = ''INBOUND''' when 'ASSIGNED' then 'kind = ''CUSTOMER'''
    when 'FOLLOW_UP' then '(not converted and (call_status = ''FOLLOW_UP_REQUIRED'' or (follow_up is not null and follow_up < now() + interval ''1 day'')))'
    when 'CONVERTED' then 'converted' else 'true' end;

  execute format($q$
    with a as materialized (
      select b.* from private.sales_leads_base($1) b
       where case $2
               when 'ALL' then true
               when 'MINE' then b.kind = 'CUSTOMER' and b.owner_id = $6
               else b.owner_id is not null
                    and (case when $3::uuid is not null then b.owner_id = $3
                              else b.owner_id in (select x.id from private.oh_sales_people($1) x where x.designation = $2) end)
             end),
    b as (select * from a
                where ($4::text is null or lower(coalesce(name, '') || ' ' || coalesce(company, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '') || ' ' || lead_code) like '%%' || $4 || '%%')),
    f as (select * from b where %1$s),
    pg as (select * from f order by %2$I %3$s nulls last, name limit $7 offset ($5 - 1) * $7)
    select jsonb_build_object(
      'total', (select count(*) from f), 'page', $5, 'pageSize', $7,
      'scope', jsonb_build_object('departmentId', $1, 'scope', $2, 'personId', $3),
      'counts', jsonb_build_object('all', (select count(*) from a), 'hot', (select count(*) from a where temperature = 'HOT'), 'warm', (select count(*) from a where temperature = 'WARM'),
        'cold', (select count(*) from a where temperature = 'COLD'), 'unassigned', (select count(*) from a where kind = 'INBOUND'), 'assigned', (select count(*) from a where kind = 'CUSTOMER'),
        'followUp', (select count(*) from a where not converted and (call_status = 'FOLLOW_UP_REQUIRED' or (follow_up is not null and follow_up < now() + interval '1 day'))),
        'converted', (select count(*) from a where converted)),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'leadCode', lead_code, 'kind', kind, 'name', name, 'company', company, 'phone', phone, 'email', email,
          'source', source, 'temperature', temperature, 'callStatus', call_status, 'assigneeId', owner_id, 'assignee', owner_name, 'team', team_name,
          'assignedAt', assigned_at, 'lastContacted', last_contacted, 'followUp', follow_up, 'converted', converted, 'stage', stage, 'sheet', sheet_name)
          order by %2$I %3$s nulls last, name) from pg), '[]'::jsonb))
  $q$, v_where, v_sort, v_dir) into v_out using v_dept, v_scope, p_person, v_term, v_page, v_me, v_size;
  return v_out;
end $$;
revoke all on function public.sales_oh_leads_list(uuid, text, uuid, text, text, text, text, integer, integer) from public, anon;
grant execute on function public.sales_oh_leads_list(uuid, text, uuid, text, text, text, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
