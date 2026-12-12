-- =============================================================================
-- Support allocation, step 4: the Super Admin's Sales-to-Support mapping screen (read side)
--
-- Two READ-ONLY functions for the Super Admin. Saving a mapping keeps using public.set_support_mapping (step 1); nothing here writes anything.
--
--   public.support_mapping_overview()
--       Every Sales department with the mapping in force now, a change waiting for its start date, the whole history of its versions (who, why,
--       from when) and how many customers it has routed away / still serves itself; every Support department with its staffing (Department Head,
--       Team Leads, Team Members, Technical Consultants) and how many customers other departments' mappings send to it.
--   public.support_mapping_preview(p_sales, p_support, p_from)
--       What saving a mapping would do, before it is saved: from when, who serves new customers afterwards, who would receive them, what stays as it is,
--       and the problems that would stop the save (a start in the past, a start before the current mapping's) or warnings worth reading
--       (no Department Head, no Team Lead, nobody active, a change already waiting that would be replaced).
--
-- Only a Super Admin may call either (FORBIDDEN otherwise). No table, policy, grant on a table or existing function changes.
-- The screen needs nothing else: until this migration is run the two calls fail and the screen says so.
-- Needs 20270429000100_support_allocation_schema.sql (tables) and 20270429000200_support_allocation_routing.sql (the assignments). Safe to run twice.
-- =============================================================================

do $$ begin
  if to_regclass('public.customer_support_assignments') is null or to_regprocedure('public.set_support_mapping(uuid, uuid, text, timestamptz)') is null then
    raise exception 'Run 20270429000100_support_allocation_schema.sql and 20270429000200_support_allocation_routing.sql first.';
  end if;
end $$;

-- the people of one department that matter for receiving Support customers (active people only)
create or replace function private.support_mapping_staffing(p_dept uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'departmentHead', (select p.full_name from public.profiles p where p.department_id = p_dept and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' order by p.created_at limit 1),
    'departmentHeads', (select count(*) from public.profiles p where p.department_id = p_dept and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE'),
    'teamLeads', (select count(*) from public.profiles p join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
                   where p.department_id = p_dept and p.role = 'TEAM_HEAD' and p.status = 'ACTIVE'),
    'teamMembers', (select count(*) from public.profiles p join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
                     where p.department_id = p_dept and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE'),
    'consultants', (select count(*) from public.profiles p join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
                     where p.department_id = p_dept and p.status = 'ACTIVE' and p.is_technical_consultant))
$$;
revoke all on function private.support_mapping_staffing(uuid) from public, anon, authenticated;

create or replace function public.support_mapping_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
begin
  perform private.require_super_admin();
  return jsonb_build_object(
    'asOf', v_now,
    'salesDepartments', coalesce((
      select jsonb_agg(x.row order by x.name) from (
        select d.name,
               jsonb_build_object(
                 'id', d.id, 'name', d.name, 'slug', d.slug,
                 'current', (select jsonb_build_object('mappingId', m.id, 'version', m.version, 'supportDepartmentId', m.support_department_id,
                                                         'supportDepartmentName', sd.name, 'effectiveFrom', m.effective_from, 'reason', m.reason,
                                                         'setBy', p.full_name, 'setAt', m.created_at)
                               from public.department_support_mapping m
                               left join public.departments sd on sd.id = m.support_department_id
                               left join public.profiles p on p.id = m.created_by
                              where m.sales_department_id = d.id and m.effective_from <= v_now order by m.effective_from desc limit 1),
                 'pending', (select jsonb_build_object('mappingId', m.id, 'version', m.version, 'supportDepartmentId', m.support_department_id,
                                                         'supportDepartmentName', sd.name, 'effectiveFrom', m.effective_from, 'reason', m.reason,
                                                         'setBy', p.full_name, 'setAt', m.created_at)
                               from public.department_support_mapping m
                               left join public.departments sd on sd.id = m.support_department_id
                               left join public.profiles p on p.id = m.created_by
                              where m.sales_department_id = d.id and m.effective_from > v_now order by m.effective_from limit 1),
                 'history', coalesce((select jsonb_agg(jsonb_build_object('mappingId', m.id, 'version', m.version, 'supportDepartmentId', m.support_department_id,
                                                                         'supportDepartmentName', sd.name, 'effectiveFrom', m.effective_from, 'reason', m.reason,
                                                                         'setBy', p.full_name, 'setAt', m.created_at, 'started', m.effective_from <= v_now)
                                                      order by m.version desc)
                                        from public.department_support_mapping m
                                        left join public.departments sd on sd.id = m.support_department_id
                                        left join public.profiles p on p.id = m.created_by
                                       where m.sales_department_id = d.id), '[]'::jsonb),
                 'routedAway', (select count(*) from public.customer_support_assignments a
                                 where a.sales_department_id = d.id and a.status = 'ACTIVE' and a.support_department_id is distinct from a.sales_department_id),
                 'servedByItself', (select count(*) from public.customer_support_assignments a
                                     where a.sales_department_id = d.id and a.status = 'ACTIVE' and a.support_department_id is not distinct from a.sales_department_id)
               ) as row
          from public.departments d
         where d.unified_sales_support or exists (select 1 from public.teams t where t.department_id = d.id and t.division = 'SALES')) x), '[]'::jsonb),
    'supportDepartments', coalesce((
      select jsonb_agg(x.row order by x.name) from (
        select d.name,
               jsonb_build_object(
                 'id', d.id, 'name', d.name, 'slug', d.slug, 'staffing', private.support_mapping_staffing(d.id),
                 'servedFromOthers', (select count(*) from public.customer_support_assignments a
                                       where a.support_department_id = d.id and a.status = 'ACTIVE' and a.sales_department_id is distinct from a.support_department_id)
               ) as row
          from public.departments d
         where d.unified_sales_support or exists (select 1 from public.teams t where t.department_id = d.id and t.division = 'SUPPORT')) x), '[]'::jsonb));
end $$;
revoke all on function public.support_mapping_overview() from public, anon;
grant execute on function public.support_mapping_overview() to authenticated;

create or replace function public.support_mapping_preview(p_sales uuid, p_support uuid, p_from timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
  v_from timestamptz := coalesce(p_from, v_now);
  v_sales public.departments;
  v_target public.departments;
  v_latest public.department_support_mapping;
  v_pending boolean;
  v_serving_now uuid;
  v_new uuid := coalesce(p_support, p_sales);     -- "no mapping" means the Sales department's own department serves its customers
  v_staff jsonb;
  v_problems text[] := '{}';
  v_warnings text[] := '{}';
  v_unchanged boolean;
begin
  perform private.require_super_admin();
  select * into v_sales from public.departments d where d.id = p_sales;
  if v_sales.id is null then
    raise exception 'NOT_FOUND: Sales department not found.' using errcode = 'P0001';
  end if;
  select * into v_target from public.departments d where d.id = v_new;
  if v_target.id is null then
    raise exception 'NOT_FOUND: Support department not found.' using errcode = 'P0001';
  end if;

  select * into v_latest from public.department_support_mapping m where m.sales_department_id = p_sales and m.effective_from <= v_now order by m.effective_from desc limit 1;
  v_pending := exists (select 1 from public.department_support_mapping m where m.sales_department_id = p_sales and m.effective_from > v_now);
  v_serving_now := coalesce(v_latest.support_department_id, p_sales);
  v_unchanged := v_new = v_serving_now and not v_pending;
  v_staff := private.support_mapping_staffing(v_new);

  if v_from < v_now - interval '1 minute' then
    v_problems := array_append(v_problems, 'The start cannot be in the past. A mapping only applies to customers whose payment Accounts confirms from then on.');
  end if;
  if v_latest.id is not null and v_from <= v_latest.effective_from and v_new <> v_serving_now then
    v_problems := array_append(v_problems, 'The start must be later than the start of the mapping now in force.');
  end if;
  if v_new = v_serving_now and v_pending then
    v_warnings := array_append(v_warnings, 'A change is already waiting for its start date. Saving this replaces it, and the department keeps serving as it does now.');
  elsif v_pending then
    v_warnings := array_append(v_warnings, 'A change is already waiting for its start date. Saving this replaces it.');
  end if;
  if p_support is not null and p_support = p_sales then
    v_warnings := array_append(v_warnings, 'This is the Sales department''s own department: the same as having no mapping.');
  end if;
  if (v_staff ->> 'departmentHeads')::int = 0 then
    v_warnings := array_append(v_warnings, 'This Support department has no active Department Head. The notice for a new customer goes to its Team Leads and Technical Consultants, else to the Support Operations Head, else to the Super Admins.');
  end if;
  if (v_staff ->> 'teamLeads')::int = 0 then
    v_warnings := array_append(v_warnings, 'This Support department has no active Team Lead: its Department Head passes each customer to a Team Member or takes it.');
  end if;
  if (v_staff ->> 'consultants')::int = 0 and (v_staff ->> 'teamLeads')::int = 0 then
    v_warnings := array_append(v_warnings, 'No active Technical Consultant or Team Lead there: the verification notice has nobody to go to first.');
  end if;
  if (v_staff ->> 'departmentHeads')::int = 0 and (v_staff ->> 'teamLeads')::int = 0 and (v_staff ->> 'teamMembers')::int = 0 then
    v_warnings := array_append(v_warnings, 'Nobody active works in this Support department yet.');
  end if;

  return jsonb_build_object(
    'salesDepartment', jsonb_build_object('id', v_sales.id, 'name', v_sales.name),
    'servingNow', jsonb_build_object('id', v_serving_now, 'name', (select d.name from public.departments d where d.id = v_serving_now), 'own', v_serving_now = p_sales),
    'servingAfter', jsonb_build_object('id', v_target.id, 'name', v_target.name, 'own', v_new = p_sales),
    'effectiveFrom', v_from,
    'unchanged', v_unchanged,
    'pendingChangeReplaced', v_pending,
    'existingCustomersKept', (select count(*) from public.customer_support_assignments a where a.sales_department_id = p_sales and a.status = 'ACTIVE'),
    'staffing', v_staff,
    'receivesVia', case when (v_staff ->> 'teamLeads')::int > 0 then 'TEAM_LEAD' when (v_staff ->> 'departmentHeads')::int > 0 then 'DEPARTMENT_HEAD' else 'NOBODY' end,
    'problems', to_jsonb(v_problems),
    'warnings', to_jsonb(v_warnings),
    'canSave', coalesce(array_length(v_problems, 1), 0) = 0 and not v_unchanged);
end $$;
revoke all on function public.support_mapping_preview(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.support_mapping_preview(uuid, uuid, timestamptz) to authenticated;
