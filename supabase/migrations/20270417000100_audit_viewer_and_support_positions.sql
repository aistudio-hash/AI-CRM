-- =============================================================================
-- 1. Security & Audit Logs: the Managing Director could not open the log ("You do not have permission to perform this action.").
-- 2. Meta Verifier / Technical Consultant: the person is told when it changes, so their open dashboard switches.
--
-- 1. audit_log_search / audit_log_actions ran as the caller (security invoker), so every table, column and helper they touch needed its own
--    grant to `authenticated`. audit_logs has column-level grants (20261204000100 granted the columns that existed when it ran, without
--    `ip`), and a database where those grants differ (a migration run in another order, a column added later, a restore) answers Postgres'
--    own "permission denied for table ..." (42501). The API turns that bare 42501 into the generic "You do not have permission"
--    message, even for the Managing Director.
--    The two functions now run as their owner (security definer) and apply the SAME scope as the row-level policies themselves:
--      audit_logs_select (20261226000100): Super Admin everything; Department Head their department; Team Lead the lines of their team made
--      by them or their own members (private.lead_sees) and, for a line about a person, only people they lead (private.led_by);
--      audit_log_locations_super_admin (20261204000100): the place of a line, Super Admin only; the caller address (ip), Super Admin only.
--    Nobody sees more than before; the answer no longer depends on table grants. Same parameters, same result shape.
-- 2. set_meta_verifier / set_technical_consultant changed the person's dashboard (profiles.default_dashboard) without telling them, so their
--    open CRM kept the old dashboard until a reload. They now send ROLE_CHANGED (the app reloads the profile on it), only when the value
--    actually changes. The checks are unchanged (latest: 20261205000200, 20261008000400).
--
-- Additive and safe to run twice. No table or column changes; nothing is deleted.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The audit viewer
-- ---------------------------------------------------------------------------
create or replace function public.audit_log_search(
  p_search text default null, p_action text default null, p_outcome text default null, p_entity_type text default null,
  p_from date default null, p_to date default null, p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_role text := private.my_role()::text;
  v_dept uuid := private.my_department_id();
  v_sa boolean;
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total bigint;
  v_items jsonb;
begin
  if v_me is null or v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: Only managers can read the audit log.' using errcode = '42501';
  end if;
  if p_outcome is not null and p_outcome not in ('SUCCESS', 'FAILURE', 'DENIED') then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;
  v_sa := v_role = 'SUPER_ADMIN';

  with scoped as (
    select a.* from public.audit_logs a
     where (v_sa
            or (v_role = 'DEPARTMENT_HEAD' and a.department_id = v_dept)
            or (v_role = 'TEAM_HEAD' and private.lead_sees(a.team_id, a.actor_id)
                and (a.entity_type <> 'profile' or private.led_by(v_me, a.entity_id))))
       and (p_action is null or a.action = p_action)
       and (p_outcome is null or a.outcome = p_outcome)
       and (p_entity_type is null or a.entity_type = p_entity_type)
       and (p_from is null or a.created_at >= p_from::timestamptz)
       and (p_to is null or a.created_at < (p_to + 1)::timestamptz)
  ), matched as (
    select s.*, l.audit_id as l_id, l.country, l.region, l.city, l.latitude, l.longitude, l.source as l_source, l.accuracy
      from scoped s
      left join public.audit_log_locations l on v_sa and l.audit_id = s.id   -- the place: Super Admin only
     where v_term is null or lower(s.action) like '%' || v_term || '%' or lower(coalesce(s.actor_label, '')) like '%' || v_term || '%'
        or lower(coalesce(s.request_id, '')) like '%' || v_term || '%' or s.entity_id::text = v_term
        or lower(concat_ws(' ', l.city, l.region, l.country)) like '%' || v_term || '%'
  ), page as (
    select * from matched order by created_at desc, id desc limit v_size offset (v_page - 1) * v_size
  )
  select (select count(*) from matched),
         coalesce((select jsonb_agg(jsonb_build_object(
             'id', p.id, 'at', p.created_at, 'action', p.action, 'entityType', p.entity_type, 'entityId', p.entity_id,
             'outcome', p.outcome, 'actorId', p.actor_id, 'actor', coalesce(p.actor_label, pr.full_name), 'actorRole', p.actor_role,
             'departmentId', p.department_id, 'department', d.name, 'requestId', p.request_id,
             'ip', case when v_sa then p.ip end,
             'location', case when p.l_id is null then null else jsonb_build_object(
                'country', p.country, 'region', p.region, 'city', p.city, 'latitude', p.latitude, 'longitude', p.longitude,
                'source', p.l_source, 'accuracy', p.accuracy) end,
             'metadata', p.metadata) order by p.created_at desc, p.id desc)
            from page p
            left join public.profiles pr on pr.id = p.actor_id
            left join public.departments d on d.id = p.department_id), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.audit_log_search(text, text, text, text, date, date, integer, integer) from public, anon;
grant execute on function public.audit_log_search(text, text, text, text, date, date, integer, integer) to authenticated;

create or replace function public.audit_log_actions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_role text := private.my_role()::text;
  v_dept uuid := private.my_department_id();
begin
  if v_me is null or v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: Only managers can read the audit log.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(action order by action) from (
    select distinct a.action from public.audit_logs a
     where v_role = 'SUPER_ADMIN'
        or (v_role = 'DEPARTMENT_HEAD' and a.department_id = v_dept)
        or (v_role = 'TEAM_HEAD' and private.lead_sees(a.team_id, a.actor_id)
            and (a.entity_type <> 'profile' or private.led_by(v_me, a.entity_id)))) t), '[]'::jsonb);
end $$;
revoke all on function public.audit_log_actions() from public, anon;
grant execute on function public.audit_log_actions() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Meta Verifier / Technical Consultant: tell the person, so their dashboard switches
-- ---------------------------------------------------------------------------
create or replace function public.set_meta_verifier(p_user_id uuid, p_value boolean)
returns public.profiles language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
  v_was boolean;
begin
  select * into v_target from public.profiles where id = p_user_id for update;
  if v_target.id is null or not private.can_view_profile(v_target.id, v_target.role, v_target.department_id, v_target.team_id) then
    raise exception 'NOT_FOUND: User not found.' using errcode = 'P0001';
  end if;
  if not private.can_manage_profile(p_user_id)
     or not private.actor_can_assign_role(auth.uid(), 'TEAM_MEMBER', v_target.department_id, v_target.team_id) then
    raise exception 'FORBIDDEN: You cannot change this user.' using errcode = '42501';
  end if;
  if p_value and (v_target.role <> 'TEAM_MEMBER'
     or not exists (select 1 from public.teams t where t.id = v_target.team_id and t.division = 'SUPPORT')) then
    raise exception 'VALIDATION_ERROR: Only a team member of a support team can be a Meta Verifier.' using errcode = 'P0001';
  end if;
  if p_value and v_target.is_technical_consultant then
    raise exception 'VALIDATION_ERROR: This person is a Technical Consultant. Make them a team member first, then a Meta Verifier.' using errcode = 'P0001';
  end if;
  v_was := v_target.is_meta_verifier;
  update public.profiles set is_meta_verifier = coalesce(p_value, false) where id = p_user_id returning * into v_target;
  perform private.write_audit('META_VERIFIER_SET', 'profile', p_user_id, v_target.department_id, v_target.team_id,
    jsonb_build_object('value', v_target.is_meta_verifier));
  if v_target.is_meta_verifier is distinct from v_was then
    perform private.notify(v_target.id, 'ROLE_CHANGED', 'Your role has changed',
      case when v_target.is_meta_verifier then 'You are now a Meta Verifier. Your dashboard has changed to match.'
           else 'You are no longer a Meta Verifier. Your dashboard has changed to match.' end, 'profile', v_target.id);
  end if;
  return v_target;
end $$;
revoke all on function public.set_meta_verifier(uuid, boolean) from public, anon;
grant execute on function public.set_meta_verifier(uuid, boolean) to authenticated, service_role;

create or replace function public.set_technical_consultant(p_user_id uuid, p_value boolean)
returns public.profiles language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
  v_was boolean;
begin
  select * into v_target from public.profiles where id = p_user_id for update;
  if v_target.id is null or not private.can_view_profile(v_target.id, v_target.role, v_target.department_id, v_target.team_id) then
    raise exception 'NOT_FOUND: User not found.' using errcode = 'P0001';
  end if;
  if not private.can_manage_profile(p_user_id)
     or not private.actor_can_assign_role(auth.uid(), 'TEAM_MEMBER', v_target.department_id, v_target.team_id) then
    raise exception 'FORBIDDEN: You cannot change this user.' using errcode = '42501';
  end if;
  if p_value and (v_target.role <> 'TEAM_MEMBER'
     or not exists (select 1 from public.teams t where t.id = v_target.team_id and t.division = 'SUPPORT')) then
    raise exception 'VALIDATION_ERROR: Only a team member of a support team can be a Technical Consultant.' using errcode = 'P0001';
  end if;
  v_was := v_target.is_technical_consultant;
  update public.profiles set is_technical_consultant = coalesce(p_value, false)
   where id = p_user_id returning * into v_target;
  perform private.write_audit('TECHNICAL_CONSULTANT_SET', 'profile', p_user_id, v_target.department_id, v_target.team_id,
    jsonb_build_object('value', v_target.is_technical_consultant));
  if v_target.is_technical_consultant is distinct from v_was then
    perform private.notify(v_target.id, 'ROLE_CHANGED', 'Your role has changed',
      case when v_target.is_technical_consultant then 'You are now a Technical Consultant. Your dashboard has changed to match.'
           else 'You are no longer a Technical Consultant. Your dashboard has changed to match.' end, 'profile', v_target.id);
  end if;
  return v_target;
end $$;
revoke all on function public.set_technical_consultant(uuid, boolean) from public, anon;
grant execute on function public.set_technical_consultant(uuid, boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
