-- =============================================================================
-- Sales team job roles: a guarded, repeatable way to give one Sales team its job roles (Telecaller, Sales Executive, Business Associate).
--
-- The job role of a Sales Team Member IS profiles.sales_sub_role (nothing else stores it):
--     TELECALLER            -> Telecaller              (dashboard 'telecaller')
--     BUSINESS_ASSOCIATE    -> Business Associate      (dashboard 'business-associate')
--     null                  -> Sales Executive         (dashboard 'sales-member')
-- The CRM dashboards, the Crocodial / Appointo / Field Visit routing and HR > Employee Performance (private.perf_designation) all read it, and the
-- profiles trigger recomputes default_dashboard when it changes, so changing this one column is the whole mapping (the designation text is not it).
--
-- This migration changes NO data. It adds private.apply_sales_team_job_roles(), which the owner runs in two steps (docs/SALES_TEAM_JOB_ROLES.md):
--   1. a preview (p_confirm_team null): names the team the two people share and lists who would change, changing nothing;
--   2. the apply, with the team id the owner confirmed from the preview: only then are rows changed.
-- Rules, enforced here:
--   * both named people must exist, be ACTIVE Team Members of a SALES team, and share ONE team (else nothing is touched and the error says why);
--   * only ACTIVE Team Members of that same team change; Team Leads, Department Heads, other teams and departments, accounts and permissions never do;
--   * the remaining members become Business Associates; a member who already holds another Sales role (Influencer, Visit Sales, Business Partner)
--     is skipped and listed, never overwritten;
--   * a row already holding its target role is left alone (running it again changes nothing, writes no audit);
--   * every change writes an audit record (SALES_SUB_ROLE_SET, with the previous value).
-- Reporting history is untouched: Crocodial, Appointo, pipeline, visit and payment records are not edited; a past figure stays attributed to the
-- person who earned it, and the reports read the role as it is now.
-- Not callable by the app (service role / SQL editor only). Safe to run twice. Run after 20270529000100_sales_stage_history.sql.
-- =============================================================================

create or replace function private.apply_sales_team_job_roles(p_telecaller_email text, p_executive_email text, p_confirm_team uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_tc public.profiles;
  v_se public.profiles;
  v_team public.teams;
  v_dept text;
  v_ba jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_changed int := 0;
  v_row record;
  v_target text;
begin
  select * into v_tc from public.profiles where email = lower(trim(p_telecaller_email));
  select * into v_se from public.profiles where email = lower(trim(p_executive_email));
  if v_tc.id is null then raise exception 'NOT_FOUND: No profile has the Telecaller email given. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_se.id is null then raise exception 'NOT_FOUND: No profile has the Sales Executive email given. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_tc.id = v_se.id then raise exception 'VALIDATION_ERROR: The two emails are the same person. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_tc.status <> 'ACTIVE' or v_se.status <> 'ACTIVE' then raise exception 'VALIDATION_ERROR: Both people must be ACTIVE. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_tc.role <> 'TEAM_MEMBER' or v_se.role <> 'TEAM_MEMBER' then raise exception 'VALIDATION_ERROR: Both people must be Team Members. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_tc.team_id is null or v_tc.team_id is distinct from v_se.team_id then
    raise exception 'VALIDATION_ERROR: The two people are not in the same team, so the team to update is not certain. Nothing was changed.' using errcode = 'P0001';
  end if;
  select * into v_team from public.teams where id = v_tc.team_id;
  if v_team.division is distinct from 'SALES' then raise exception 'VALIDATION_ERROR: Their team is not a Sales team. Nothing was changed.' using errcode = 'P0001'; end if;
  select name into v_dept from public.departments where id = v_team.department_id;

  -- the people who would become Business Associates: the other ACTIVE Team Members of this team
  for v_row in
    select p.id, p.full_name, p.email, p.sales_sub_role, p.department_id, p.team_id
      from public.profiles p
     where p.team_id = v_team.id and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and p.id not in (v_tc.id, v_se.id)
     order by p.full_name, p.id
  loop
    if v_row.sales_sub_role is not null and v_row.sales_sub_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE') then
      v_skipped := v_skipped || jsonb_build_object('name', v_row.full_name, 'email', v_row.email, 'holds', v_row.sales_sub_role);
    else
      v_ba := v_ba || jsonb_build_object('name', v_row.full_name, 'email', v_row.email, 'was', coalesce(v_row.sales_sub_role, 'SALES_EXECUTIVE'));
    end if;
  end loop;

  if p_confirm_team is not null then
    if p_confirm_team <> v_team.id then
      raise exception 'VALIDATION_ERROR: The team confirmed is not the team these two people are in. Run the preview again. Nothing was changed.' using errcode = 'P0001';
    end if;
    for v_row in
      select p.id, p.sales_sub_role, p.department_id, p.team_id, 1 as ord
        from public.profiles p where p.id = v_tc.id
      union all select p.id, p.sales_sub_role, p.department_id, p.team_id, 2 from public.profiles p where p.id = v_se.id
      union all select p.id, p.sales_sub_role, p.department_id, p.team_id, 3
        from public.profiles p
       where p.team_id = v_team.id and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and p.id not in (v_tc.id, v_se.id)
         and (p.sales_sub_role is null or p.sales_sub_role in ('TELECALLER', 'BUSINESS_ASSOCIATE'))
    loop
      v_target := case v_row.ord when 1 then 'TELECALLER' when 2 then null else 'BUSINESS_ASSOCIATE' end;
      if v_row.sales_sub_role is distinct from v_target then
        update public.profiles set sales_sub_role = v_target where id = v_row.id;
        perform private.write_audit('SALES_SUB_ROLE_SET', 'profile', v_row.id, v_row.department_id, v_row.team_id,
          jsonb_build_object('salesSubRole', v_target, 'previousSalesSubRole', v_row.sales_sub_role, 'via', 'migration 20270601000100'));
        v_changed := v_changed + 1;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'applied', p_confirm_team is not null, 'changed', v_changed,
    'team', jsonb_build_object('id', v_team.id, 'name', v_team.name, 'department', v_dept),
    'telecaller', jsonb_build_object('name', v_tc.full_name, 'email', v_tc.email, 'was', coalesce(v_tc.sales_sub_role, 'SALES_EXECUTIVE')),
    'salesExecutive', jsonb_build_object('name', v_se.full_name, 'email', v_se.email, 'was', coalesce(v_se.sales_sub_role, 'SALES_EXECUTIVE')),
    'businessAssociates', v_ba, 'skipped', v_skipped);
end $$;
revoke all on function private.apply_sales_team_job_roles(text, text, uuid) from public, anon, authenticated;
grant execute on function private.apply_sales_team_job_roles(text, text, uuid) to service_role;
