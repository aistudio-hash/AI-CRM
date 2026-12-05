-- =============================================================================
-- Remove the Visit Sales Sales role (owner's decision, 2026-12-05).
--
-- The company's Sales Executives (a Sales Team Member with NO Sales role: docs/SALES_ROLES.md) are the people who go on field visits, so a
-- separate "Visit Sales" role is not wanted. It never had a dashboard of its own (a "not set up yet" page) and, on 2026-12-05, no profile
-- and no incentive rule on the live database used it.
--
--  1. Anyone still holding it becomes a Sales Executive (no Sales role). The profiles trigger recomputes their default dashboard
--     (sales-visit-sales -> sales-member). Each change is audited (SALES_SUB_ROLE_SET, reason "Visit Sales removed").
--  2. profiles.sales_sub_role can no longer hold it (TELECALLER, BUSINESS_ASSOCIATE, INFLUENCER, BUSINESS_PARTNER or null).
--  3. set_sales_sub_role(): refuses it with the list of the four roles.
--  4. Dashboard Explorer: the Managing Director's preview no longer lists a Visit Sales position (private.dashboard_explorer_ids).
--
-- Incentive rules: none uses it; an old rule scoped to it would simply match nobody. The rule editor no longer offers it.
-- Safe to run twice. Run after 20270402000100_crocodial_account_filters.sql.
-- =============================================================================

do $$
declare
  r record;
begin
  for r in select id, department_id, team_id from public.profiles where sales_sub_role = 'VISIT_SALES' for update loop
    update public.profiles set sales_sub_role = null where id = r.id;
    perform private.write_audit('SALES_SUB_ROLE_SET', 'profile', r.id, r.department_id, r.team_id,
      jsonb_build_object('salesSubRole', null, 'previous', 'VISIT_SALES', 'reason', 'Visit Sales removed: Sales Executives do the field visits'));
  end loop;
end $$;

alter table public.profiles drop constraint if exists profiles_sales_sub_role_check;
alter table public.profiles add constraint profiles_sales_sub_role_check
  check (sales_sub_role is null or sales_sub_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'INFLUENCER', 'BUSINESS_PARTNER'));

-- as in 20261212000200_team_lead_direct_member_creation.sql, without Visit Sales
create or replace function public.set_sales_sub_role(p_profile uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  v_division text;
begin
  select * into t from public.profiles where id = p_profile;
  if t.id is null then raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001'; end if;
  if not (private.my_role() = 'SUPER_ADMIN'
          or (private.my_role() = 'DEPARTMENT_HEAD' and t.department_id = private.my_department_id())
          or (private.my_role() = 'TEAM_HEAD' and t.role = 'TEAM_MEMBER' and t.team_id is not null
              and t.team_id = (select p.team_id from public.profiles p where p.id = private.my_id()))) then
    raise exception 'FORBIDDEN: Only the Super Admin, the Department Head or the Team Lead of the team can set a Sales role.' using errcode = '42501';
  end if;
  if p_role is not null and p_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'INFLUENCER', 'BUSINESS_PARTNER') then
    raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate, Influencer or Business Partner (or no Sales role for a Sales Executive).' using errcode = 'P0001';
  end if;
  select division into v_division from public.teams where id = t.team_id;
  if p_role is not null and (t.role <> 'TEAM_MEMBER' or v_division is distinct from 'SALES') then
    raise exception 'VALIDATION_ERROR: A Sales role can only be given to a Team Member of a Sales team.' using errcode = 'P0001';
  end if;
  update public.profiles set sales_sub_role = p_role where id = t.id returning * into t;
  perform private.write_audit('SALES_SUB_ROLE_SET', 'profile', t.id, t.department_id, t.team_id, jsonb_build_object('salesSubRole', p_role));
  return jsonb_build_object('id', t.id, 'salesSubRole', t.sales_sub_role, 'defaultDashboard', t.default_dashboard);
end $$;
revoke all on function public.set_sales_sub_role(uuid, text) from public, anon;
grant execute on function public.set_sales_sub_role(uuid, text) to authenticated;

-- Dashboard Explorer (20270301000100): the Managing Director's preview no longer offers a Visit Sales position. Same list, without 'visit-sales'.
create or replace function private.dashboard_explorer_ids()
returns text[] language sql immutable set search_path = '' as $$
  select array['ceo-sales','ceo-support','ceo-multi','sales-department-head','sales-team-lead','sales-team-member','telecaller','business-associate',
               'influencer','business-partner','support-department-head','support-team-lead','support-team-member','meta-verifier',
               'technical-consultant','hr-department-head','hr-team-lead','hr-assistant','hr-recruiter','accounts-department-head','accounts-team-lead',
               'accounts-team-member','ai-studio-head','ai-studio-lead','ai-studio-member','design-studio-head','design-studio-lead','design-studio-member',
               'unified-head','unified-lead','unified-member','general-team-lead','general-team-member']::text[]
$$;
revoke all on function private.dashboard_explorer_ids() from public, anon, authenticated;
