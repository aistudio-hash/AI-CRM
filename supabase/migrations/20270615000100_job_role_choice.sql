-- =============================================================================
-- The Sales job role in "Change role / team" (docs/SALES_TEAM_JOB_ROLES.md).
--
-- profiles.job_role (20270602000100) is the job role of a Team Lead or Department Head: Business Associate, Telecaller or Sales Executive. Until now
-- only an SQL function wrote it, a Department Head's was never read (they have no team, and the rule looked at the team), and a Team Member who was
-- promoted lost theirs. HR's lists showed all of them as "Not assigned". This migration:
--   1. private.job_role_of(): a Department Head, who has no team, is read from profiles.job_role. Everybody else exactly as before;
--   2. private.department_has_sales(): where a job role can apply: a Sales team, or one team for Sales and Support together (International, Reseller). Never
--      the Design Studios, whose people have no Sales roles;
--   3. a trigger on profiles: a Team Member who becomes a Team Lead or Department Head keeps the job role they worked as, on every path (Change role /
--      team, Make Team Lead, Make Department Head); a job role is cleared where it cannot apply (a team outside Sales, a head on the Support side, a CEO, a
--      new department that does no Sales work), as the profile already does with the Sales role and the Support positions, and the audit log says so;
--   4. public.staff_set_job_role(profile, job role, note): the Managing Director, or a CEO for a department they oversee, sets it. Only for an active Team
--      Lead of a Sales team or a Department Head on the Sales side (a Team Member's job role is their Sales role); one that a head has already can always be
--      changed or taken away. Audited; the person is told;
--   5. private.perf_roster(): HR's Employee Performance report of a department also lists the Department Heads who have a job role. Only HR and the Managing
--      Director see them there; every other reader gets the same people as before.
--
-- It changes no permission, position, team or dashboard, and no data. The code works before it is run (choosing a job role for a Team Lead or Department
-- Head answers that a database update is missing). Safe to run twice. Run it after 20270602000100_sales_job_roles.sql.
-- =============================================================================

create or replace function private.job_role_of(p_role text, p_sub text, p_team_division text, p_job_role text)
returns text language sql immutable set search_path = '' as $$
  select case when p_role = 'DEPARTMENT_HEAD' and p_team_division is null then p_job_role
              when p_team_division is distinct from 'SALES' then null
              when p_role = 'TEAM_MEMBER' then private.perf_designation(p_role, p_sub, p_team_division)
              else p_job_role end
$$;
revoke all on function private.job_role_of(text, text, text, text) from public, anon, authenticated;

-- ---- the departments that do Sales work ----
create or replace function private.department_has_sales(p_department uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.departments d
                  where d.id = private.base_department(p_department)
                    and (d.unified_sales_support or exists (select 1 from public.teams t where t.department_id = d.id and t.division = 'SALES'))
                    -- Amuwa Design Studio still has its old Sales team, but nobody there has a Sales role
                    and private.designstudio_role_problem(d.id, null, 'TEAM_MEMBER', null, 'BUSINESS_ASSOCIATE') is null)
$$;
revoke all on function private.department_has_sales(uuid) from public, anon, authenticated;

-- ---- the profile keeps the job role truthful ----
create or replace function private.tg_profiles_job_role()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_asked text := new.job_role;   -- what the UPDATE itself leaves
begin
  -- a Team Member's job role is their Sales role, which the profile drops when they stop being a Team Member: it continues as the job role
  if old.role = 'TEAM_MEMBER' and new.role in ('TEAM_HEAD', 'DEPARTMENT_HEAD') and new.job_role is not distinct from old.job_role then
    new.job_role := private.job_role_of(old.role::text, old.sales_sub_role, (select t.division::text from public.teams t where t.id = old.team_id), null);
  end if;
  if new.job_role is not null
     and (case when new.role = 'DEPARTMENT_HEAD'
               then coalesce(new.is_operations_head, false) or new.head_division is not distinct from 'SUPPORT'
                    -- not brought along into a department without Sales; the job role of a head who stays where they are is left as it was given
                    or ((new.role is distinct from old.role or new.department_id is distinct from old.department_id) and not private.department_has_sales(new.department_id))
               else not exists (select 1 from public.teams t where t.id = new.team_id and t.division = 'SALES') end) then
    new.job_role := null;
  end if;
  -- taken away by the new position, not by whoever saved it: the record of the move does not say so (a Team Member's old one was not in use)
  if new.job_role is null and v_asked is not null and old.job_role is not null and old.role <> 'TEAM_MEMBER' then
    perform private.write_audit('SALES_SUB_ROLE_SET', 'profile', new.id, new.department_id, new.team_id, jsonb_build_object(
      'jobRole', null, 'previousJobRole', old.job_role, 'reason', 'The new position, side or department has no Sales job role.'));
  end if;
  return new;
end $$;
revoke all on function private.tg_profiles_job_role() from public, anon, authenticated;
drop trigger if exists profiles_job_role on public.profiles;
create trigger profiles_job_role before update of role, department_id, team_id, head_division, is_operations_head, job_role on public.profiles
  for each row execute function private.tg_profiles_job_role();

-- ---- the Managing Director or a CEO sets the job role of a Sales Team Lead or Department Head ----
create or replace function public.staff_set_job_role(p_profile uuid, p_job_role text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  t public.profiles;
  v_side text;
  v_job text := nullif(upper(btrim(coalesce(p_job_role, ''))), '');
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 500);
  v_problem text;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or not (me.role = 'SUPER_ADMIN' or (me.role = 'DEPARTMENT_HEAD' and me.is_operations_head)) then
    raise exception 'FORBIDDEN: Only the Managing Director or a CEO can change a person''s job role.' using errcode = '42501';
  end if;

  select * into t from public.profiles where id = p_profile for update;
  -- the side the person works on: their team's, or the one a Department Head is labelled with
  v_side := coalesce((select x.division::text from public.teams x where x.id = t.team_id), t.head_division);
  if t.id is null or not (private.can_view_profile(t.id, t.role, t.department_id, t.team_id)
                          or private.placement_scope_covers(me.id, t.department_id, v_side)) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  if t.id = me.id then
    raise exception 'FORBIDDEN: You cannot change your own job role.' using errcode = '42501';
  end if;
  if t.role = 'SUPER_ADMIN' then
    raise exception 'FORBIDDEN: The Managing Director account cannot be changed here.' using errcode = '42501';
  end if;
  if t.status <> 'ACTIVE' then
    raise exception 'CONFLICT: Only an active person''s job role can be changed. Restore their access first.' using errcode = 'P0001';
  end if;
  if not private.placement_scope_covers(me.id, t.department_id, v_side) then
    raise exception 'FORBIDDEN: % works in a department you do not oversee.', t.full_name using errcode = '42501';
  end if;

  if t.role = 'TEAM_MEMBER' then
    raise exception 'VALIDATION_ERROR: A Team Member''s job role is their Sales role: change that instead.' using errcode = 'P0001';
  end if;
  -- taking a job role away is always possible: HR's reports show whatever is stored
  if v_job is not null then
    if v_job not in ('BUSINESS_ASSOCIATE', 'TELECALLER', 'SALES_EXECUTIVE') then
      raise exception 'VALIDATION_ERROR: Choose Business Associate, Telecaller or Sales Executive.' using errcode = 'P0001';
    end if;
    if t.is_operations_head then
      raise exception 'CONFLICT: % is a CEO and has no Sales job role.', t.full_name using errcode = 'P0001';
    end if;
    v_problem := private.designstudio_role_problem(t.department_id, t.team_id, t.role, t.head_division, v_job);
    if v_problem is not null then
      raise exception 'VALIDATION_ERROR: %', v_problem using errcode = 'P0001';
    end if;
    -- a head with no side set counts as Sales when a department they work in does Sales work, or when they have a job role already: the owner gave one to
    -- every head who is on the Sales side of Crocodial, whatever teams their department has
    if v_side is distinct from 'SALES' and not (t.role = 'DEPARTMENT_HEAD' and v_side is null and (t.job_role is not null or exists (
         select 1 from private.scopes_of(t.id) s where (s.division is null or s.division = 'SALES') and private.department_has_sales(s.department_id)))) then
      raise exception 'VALIDATION_ERROR: Only Sales people have a job role: the Team Lead of a Sales team, or a Department Head on the Sales side.' using errcode = 'P0001';
    end if;
  end if;

  if v_job is not distinct from t.job_role then
    return jsonb_build_object('id', t.id, 'jobRole', v_job, 'changed', false);   -- saved before (a second click): no second record or message
  end if;
  update public.profiles set job_role = v_job where id = t.id;
  perform private.write_audit('SALES_SUB_ROLE_SET', 'profile', t.id, t.department_id, t.team_id,
    jsonb_build_object('jobRole', v_job, 'previousJobRole', t.job_role, 'note', v_note));
  -- not ROLE_CHANGED: that one reloads the person's open dashboard and tells them it was updated, and nothing on it changes
  perform private.notify(t.id, 'USER_JOB_ROLE_CHANGED', 'Your job role has changed',
    case when v_job is null then 'You no longer have a Sales job role in the reports.'
         else format('Your job role is now %s.', initcap(replace(lower(v_job), '_', ' '))) end || ' Your position, team and dashboard stay the same.', 'profile', t.id);
  return jsonb_build_object('id', t.id, 'jobRole', v_job, 'changed', true);
end $$;
revoke all on function public.staff_set_job_role(uuid, text, text) from public, anon;
grant execute on function public.staff_set_job_role(uuid, text, text) to authenticated;

-- ---- HR > Employee Performance: a department's report also has its Department Heads with a job role (latest definition of 20270602000100) ----
create or replace function private.perf_roster(p_department uuid, p_designation text, p_profile uuid)
returns table (profile_id uuid, full_name text, designation text, department_id uuid, department_name text, team_name text)
language sql stable security definer set search_path = '' as $$
  -- people without a team (Department Heads): HR and the Managing Director only, as in private.perf_people
  with everyone as (select coalesce(private.croc_hr_can_read(), false) or private.my_role() = 'SUPER_ADMIN' as ok)
  select r.profile_id, r.full_name, r.designation, r.department_id, r.department_name, r.team_name
    from (
      select p.id as profile_id, p.full_name, private.job_role_of(p.role::text, p.sales_sub_role::text, t.division::text, p.job_role) as designation,
             p.department_id, d.name as department_name, t.id as team_id, t.name as team_name
        from public.profiles p
        left join public.teams t on t.id = p.team_id
        join public.departments d on d.id = p.department_id
       where p.status = 'ACTIVE') r, everyone
   where r.designation is not null
     and (r.team_id is not null or everyone.ok)
     and (p_department is null or r.department_id = p_department)
     and (p_designation is null or r.designation = p_designation)
     and (p_profile is null or r.profile_id = p_profile)
     and private.perf_visible(r.profile_id, r.department_id)
$$;
revoke all on function private.perf_roster(uuid, text, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
