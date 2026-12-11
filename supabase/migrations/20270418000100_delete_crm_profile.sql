-- =============================================================================
-- Delete CRM Profile (docs/DELETE_CRM_PROFILE.md): the HR Team Members "Delete CRM" trigger and the Super Admin's equivalent.
-- Run after 20270417000100. Safe to run twice; no temporary tables; nothing is deleted; no column changes meaning.
--
-- "Delete" is a SOFT deletion: the account is closed, never removed. Built on what already exists:
--   * the account status REVOKED (private.my_role() / private.my_id() answer only for ACTIVE, so every database function and policy that checks
--     the caller refuses a revoked person, and the API refuses every request from a non-ACTIVE profile: server/auth/authenticate.ts assertActive);
--   * the offboarding's Reassignment Required queue (20261223000400): the person's open work waits there for a manager, nothing is reassigned
--     to an arbitrary colleague and nothing is deleted;
--   * the audit log (private.write_audit).
-- Adds:
--   1. profiles.crm_deleted_at / crm_deleted_by / crm_deletion_reason: who deleted the CRM profile, when and why (status stays the account status).
--   2. private.crm_delete_authority(): who may delete at all. Only
--        - the Super Admin (Managing Director): the whole organisation;
--        - the HR members named for HR > Team Members (private.is_intern_manager(), the list the Super Admin keeps): the whole organisation;
--        - a Department HR (private.department_hr_scope()): the Team Leads and Team Members of their own department only.
--      Operations Heads (CEO), Department Heads, Team Leads, Team Members and every other HR member are refused, whatever else they may manage.
--   3. private.crm_delete_problem(target): why the signed-in person may not delete this profile (null = allowed). Nobody deletes a Super Admin,
--      their own profile, or an account that is not Active / Suspended.
--   4. public.crm_delete_access(), public.crm_profile_delete_preview(id), public.crm_profile_delete(id, reason), public.crm_deleted_profiles_list(filters).
--   5. A trigger: a deleted profile is restored (status changed back) only by the Super Admin or the authorised HR; the stamp is then cleared.
-- The sign-in is blocked by the API right after (as for every status change) and the person's Auth sessions / refresh tokens are ended here
-- where the Auth schema allows it, so a stolen or open session cannot be renewed.
-- Historical records (attendance, daily reports, salary, incentives, performance, customers, tasks, chats, audit) are not touched.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists crm_deleted_at timestamptz,
  add column if not exists crm_deleted_by uuid references public.profiles (id) on delete set null,
  add column if not exists crm_deletion_reason text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_crm_deletion_reason_len' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_crm_deletion_reason_len check (crm_deletion_reason is null or length(crm_deletion_reason) <= 500);
  end if;
end $$;

-- the Deleted CRM Profiles list reads the newest first; only deleted profiles are in the index
create index if not exists profiles_crm_deleted_idx on public.profiles (crm_deleted_at desc) where crm_deleted_at is not null;

-- ---------------------------------------------------------------------------
-- 2. Who may delete
-- ---------------------------------------------------------------------------
-- 'ALL' (Super Admin, named HR), 'DEPARTMENT' (Department HR) or null (everybody else, and anybody who is not ACTIVE)
create or replace function private.crm_delete_authority()
returns text language sql stable security definer set search_path = '' as $$
  select case
    when private.is_super_admin() then 'ALL'
    when private.is_intern_manager() then 'ALL'
    when private.department_hr_scope() is not null then 'DEPARTMENT'
  end
$$;
revoke all on function private.crm_delete_authority() from public, anon, authenticated;

-- why the signed-in person may not delete this profile; null when they may
create or replace function private.crm_delete_problem(t public.profiles)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when private.crm_delete_authority() is null then 'FORBIDDEN: Only HR and the Managing Director can delete CRM profiles.'
    when t.id is null then 'NOT_FOUND: Employee not found.'
    when t.role = 'SUPER_ADMIN' then 'FORBIDDEN: A Managing Director profile cannot be deleted.'
    when t.id = auth.uid() then 'FORBIDDEN: You cannot delete your own CRM profile.'
    when private.crm_delete_authority() = 'DEPARTMENT'
         and (t.department_id is distinct from private.department_hr_scope() or t.role not in ('TEAM_HEAD', 'TEAM_MEMBER'))
      then 'FORBIDDEN: This employee is outside your department.'
    when t.crm_deleted_at is not null or t.status = 'REVOKED' then 'CONFLICT: This CRM profile has already been deleted.'
    when t.status not in ('ACTIVE', 'SUSPENDED') then 'CONFLICT: Only an active or suspended account can be deleted.'
  end
$$;
revoke all on function private.crm_delete_problem(public.profiles) from public, anon, authenticated;

create or replace function private.crm_raise(p_problem text)
returns void language plpgsql set search_path = '' as $$
begin
  if p_problem is not null then
    raise exception '%', p_problem using errcode = case when p_problem like 'FORBIDDEN:%' then '42501' else 'P0001' end;
  end if;
end $$;
revoke all on function private.crm_raise(text) from public, anon, authenticated;

-- the employee ID HR knows (the HR record id, else the same EMP- code the HR directory shows)
create or replace function private.crm_employee_code(p_profile uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select h.id from public.hr_employees h join public.profiles p on p.id = p_profile
      where h.profile_id = p.id or (h.profile_id is null and lower(btrim(coalesce(h.email, ''))) = lower(p.email))
      order by (h.profile_id is not null) desc, h.created_at limit 1),
    'EMP-' || upper(left(p_profile::text, 8)))
$$;
revoke all on function private.crm_employee_code(uuid) from public, anon, authenticated;

-- one person as the popup and the list show them
create or replace function private.crm_profile_card(t public.profiles)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'name', t.full_name, 'employeeId', private.crm_employee_code(t.id), 'email', t.email,
    'departmentId', t.department_id, 'department', (select d.name from public.departments d where d.id = t.department_id),
    'designation', coalesce(nullif(t."position", ''), (select nullif(x.designation, '') from public.employee_personal_details x where x.profile_id = t.id),
                            case t.role when 'DEPARTMENT_HEAD' then case when t.is_operations_head then 'CEO' else 'Department Head' end
                                        when 'TEAM_HEAD' then 'Team Lead' else 'Team Member' end),
    'role', t.role, 'status', t.status)
$$;
revoke all on function private.crm_profile_card(public.profiles) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Read: may I, and what will happen
-- ---------------------------------------------------------------------------
create or replace function public.crm_delete_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('allowed', private.crm_delete_authority() is not null, 'scope', private.crm_delete_authority(),
                            'departmentId', case when private.crm_delete_authority() = 'DEPARTMENT' then private.department_hr_scope() end)
$$;
revoke all on function public.crm_delete_access() from public, anon;
grant execute on function public.crm_delete_access() to authenticated;

create or replace function public.crm_profile_delete_preview(p_profile uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
  s jsonb;
begin
  if private.crm_delete_authority() is null then
    perform private.crm_raise('FORBIDDEN: Only HR and the Managing Director can delete CRM profiles.');
  end if;
  select * into t from public.profiles where id = p_profile;
  perform private.crm_raise(private.crm_delete_problem(t));
  s := private.offboarding_scan(p_profile);
  return private.crm_profile_card(t) || jsonb_build_object(
    'work', jsonb_build_object(
      'customers', jsonb_array_length(s -> 'customersAsMember') + jsonb_array_length(s -> 'customersAsLead'),
      'verifications', jsonb_array_length(s -> 'customersAsVerifier'),
      'leadsOwned', jsonb_array_length(s -> 'customersOwned'),
      'openTasks', jsonb_array_length(s -> 'openTasks'),
      'directReports', jsonb_array_length(s -> 'directReports')));
end $$;
revoke all on function public.crm_profile_delete_preview(uuid) from public, anon;
grant execute on function public.crm_profile_delete_preview(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The deletion: one transaction
-- ---------------------------------------------------------------------------
-- The open work goes to the Reassignment Required queue exactly as an offboarding without a replacement does (20261223000400, steps 1 to 6),
-- so the managers who already work that queue reassign it. Leads and customers the person OWNS keep their owner (history) and stay with the
-- department's managers, who reassign them with the existing owner change (private.can_assign_customer_owner checks it).
create or replace function private.crm_delete_queue_work(t public.profiles, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s jsonb := private.offboarding_scan(t.id);
  x record;
  v_n integer := 0;
  v_id uuid;
begin
  for x in select c.id, c.department_id, c.team_id, coalesce(c.company, c.name) as nm from public.customers c
            where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsMember') j) loop
    perform private.queue_reassignment('CUSTOMER_MEMBER', x.id, x.department_id, x.team_id, t.id, x.nm, p_reason);
    v_n := v_n + 1;
  end loop;
  for x in select c.id, c.department_id, c.team_id, coalesce(c.company, c.name) as nm from public.customers c
            where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsLead') j) loop
    perform private.queue_reassignment('CUSTOMER_LEAD', x.id, x.department_id, x.team_id, t.id, x.nm, p_reason);
    v_n := v_n + 1;
  end loop;
  -- an unfinished verification cannot wait on a closed account: it is unassigned and queued (as in the offboarding)
  for x in select c.id, c.department_id, c.team_id, coalesce(c.company, c.name) as nm from public.customers c
            where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsVerifier') j) loop
    update public.customer_onboarding set meta_verifier_id = null, meta_verifier_assigned_at = null where customer_id = x.id;
    perform private.queue_reassignment('CUSTOMER_VERIFIER', x.id, x.department_id, x.team_id, t.id, x.nm, p_reason);
    v_n := v_n + 1;
  end loop;
  for x in select m.id, m.team_id, m.department_id, m.full_name from public.profiles m
            where m.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'directReports') j) loop
    perform private.queue_reassignment('MEMBER_LEAD', x.id, x.department_id, x.team_id, t.id, x.full_name, p_reason);
    v_n := v_n + 1;
  end loop;
  for x in select w.id, w.department_id, w.team_id, w.title from public.work_tasks w
            where w.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'openTasks') j) loop
    perform private.queue_reassignment('TASK', x.id, x.department_id, x.team_id, t.id, x.title, p_reason);
    v_n := v_n + 1;
  end loop;
  if t.role = 'DEPARTMENT_HEAD' and t.department_id is not null then
    perform private.queue_reassignment('DEPARTMENT_HEAD', t.department_id, t.department_id, null, t.id, (select d.name from public.departments d where d.id = t.department_id), p_reason);
    v_n := v_n + 1;
    v_id := private.owner_of_department(private.base_department(t.department_id));
    if v_id is not null and v_id <> t.id then
      perform private.notify(v_id, 'DEPARTMENT_HEAD_LEFT', format('%s needs a Department Head', (select d.name from public.departments d where d.id = t.department_id)),
        format('The CRM profile of %s was deleted. Pending department-level approvals wait for an interim or new Department Head.', t.full_name), 'profile', t.id);
    end if;
  end if;
  return v_n;
end $$;
revoke all on function private.crm_delete_queue_work(public.profiles, text) from public, anon, authenticated;

create or replace function public.crm_profile_delete(p_profile uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  v_reason text := nullif(btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g')), '');
  v_queued integer;
  v_sessions boolean := false;
  x record;
begin
  if private.crm_delete_authority() is null then
    perform private.crm_raise('FORBIDDEN: Only HR and the Managing Director can delete CRM profiles.');
  end if;
  if v_reason is null or length(v_reason) < 5 then
    raise exception 'VALIDATION_ERROR: Enter the reason for deleting this CRM profile (at least 5 characters).' using errcode = 'P0001';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 500 characters.' using errcode = 'P0001';
  end if;
  -- the row lock makes a double click, or two HR members at once, delete once: the second sees CONFLICT
  select * into t from public.profiles where id = p_profile for update;
  perform private.crm_raise(private.crm_delete_problem(t));

  v_queued := private.crm_delete_queue_work(t, v_reason);

  update public.profiles
     set status = 'REVOKED', status_reason = v_reason, status_changed_at = now(), status_changed_by = (select private.my_id()),
         crm_deleted_at = now(), crm_deleted_by = (select private.my_id()), crm_deletion_reason = v_reason
   where id = t.id;

  -- end the person's Auth sessions so nothing can be refreshed (Supabase's own tables; absent on a bare PostgreSQL, so checked first).
  -- A failure here must not undo the deletion: the API also bans the sign-in, and every request of a REVOKED profile is refused anyway.
  begin
    if to_regclass('auth.refresh_tokens') is not null then
      execute 'delete from auth.refresh_tokens where user_id = $1' using t.id::text;
    end if;
    if to_regclass('auth.sessions') is not null then
      execute 'delete from auth.sessions where user_id = $1' using t.id;
      v_sessions := true;
    end if;
  exception when others then
    v_sessions := false;
  end;

  perform private.write_audit('CRM_PROFILE_DELETED', 'profile', t.id, t.department_id, t.team_id,
    jsonb_build_object('employee', t.full_name, 'previousStatus', t.status, 'role', t.role, 'reason', v_reason, 'queued', v_queued,
                       'authority', private.crm_delete_authority(), 'sessionsEnded', v_sessions));
  if v_queued > 0 then
    for x in select m.id from public.profiles m where m.status = 'ACTIVE' and m.id <> t.id and (
               (m.role = 'DEPARTMENT_HEAD' and m.department_id is not distinct from t.department_id) or m.id = private.owner_of_department(private.base_department(t.department_id))) loop
      perform private.notify(x.id, 'REASSIGNMENT_REQUIRED', format('Reassignment required: %s', t.full_name),
        format('%s item%s waiting in the Reassignment Required queue (CRM profile deleted).', v_queued, case when v_queued = 1 then ' is' else 's are' end), 'profile', t.id);
    end loop;
  end if;
  select * into t from public.profiles where id = t.id;
  return private.crm_profile_card(t) || jsonb_build_object('deletedAt', t.crm_deleted_at, 'queued', v_queued);
end $$;
revoke all on function public.crm_profile_delete(uuid, text) from public, anon;
grant execute on function public.crm_profile_delete(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. A deleted profile is restored only by those who may delete
-- ---------------------------------------------------------------------------
-- The existing status change (set_user_status, the "Restore" of Team Members & Access) is open to a person's managers. Without this, a Department
-- Head or a Team Lead could undo HR's deletion. A signed-in person who may not delete organisation-wide is refused; the Super Admin or the
-- authorised HR may restore, and then the deletion stamp is cleared (it stays in the audit log). Work done without a signed-in person (the SQL
-- editor, maintenance) is not blocked.
create or replace function private.tg_profiles_crm_deleted_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.crm_deleted_at is not null and new.status is distinct from old.status and new.status <> 'REVOKED' then
    if auth.uid() is not null and private.crm_delete_authority() is distinct from 'ALL' then
      raise exception 'FORBIDDEN: This CRM profile was deleted by HR. Only HR or the Managing Director can restore it.' using errcode = '42501';
    end if;
    perform private.write_audit('CRM_PROFILE_RESTORED', 'profile', old.id, old.department_id, old.team_id,
      jsonb_build_object('employee', old.full_name, 'status', new.status, 'deletedAt', old.crm_deleted_at, 'deletedBy', old.crm_deleted_by,
                         'reason', old.crm_deletion_reason));
    new.crm_deleted_at := null;
    new.crm_deleted_by := null;
    new.crm_deletion_reason := null;
  end if;
  return new;
end $$;
revoke all on function private.tg_profiles_crm_deleted_guard() from public, anon, authenticated;

drop trigger if exists profiles_crm_deleted_guard on public.profiles;
create trigger profiles_crm_deleted_guard before update of status on public.profiles
  for each row execute function private.tg_profiles_crm_deleted_guard();

-- ---------------------------------------------------------------------------
-- 6. Deleted CRM Profiles
-- ---------------------------------------------------------------------------
-- Filters (all optional): q (name, e-mail or employee ID), departmentId, page (1..), pageSize (1..200, default 50). A Department HR sees their
-- department only; the Super Admin and the named HR members see every department.
create or replace function public.crm_deleted_profiles_list(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_auth text := private.crm_delete_authority();
  v_scope uuid := private.department_hr_scope();
  v_dept uuid := case when f ->> 'departmentId' ~ '^[0-9a-f-]{36}$' then (f ->> 'departmentId')::uuid end;
  v_q text := lower(nullif(btrim(coalesce(f ->> 'q', '')), ''));
  v_size integer := greatest(1, least(200, coalesce(case when f ->> 'pageSize' ~ '^\d{1,4}$' then (f ->> 'pageSize')::int end, 50)));
  v_page integer := greatest(1, coalesce(case when f ->> 'page' ~ '^\d{1,6}$' then (f ->> 'page')::int end, 1));
  v_out jsonb;
begin
  if v_auth is null then
    perform private.crm_raise('FORBIDDEN: Only HR and the Managing Director can view deleted CRM profiles.');
  end if;
  with d as (
    select p.*, private.crm_employee_code(p.id) as code from public.profiles p
     where p.crm_deleted_at is not null
       and (v_auth = 'ALL' or p.department_id = v_scope)
       and (v_dept is null or p.department_id = v_dept)),
  filtered as (
    select * from d
     where v_q is null or lower(coalesce(d.full_name, '')) like '%' || v_q || '%' or lower(coalesce(d.email, '')) like '%' || v_q || '%'
        or lower(d.code) like '%' || v_q || '%')
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(private.crm_profile_card(x) || jsonb_build_object(
               'deletedAt', x.crm_deleted_at, 'reason', x.crm_deletion_reason,
               'deletedBy', (select b.full_name from public.profiles b where b.id = x.crm_deleted_by),
               'deletedById', x.crm_deleted_by) order by x.crm_deleted_at desc, x.id)
        from (select p.* from public.profiles p where p.id in (select filtered.id from filtered)
               order by p.crm_deleted_at desc, p.id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb),
    'total', (select count(*) from filtered),
    'page', v_page, 'pageSize', v_size,
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', dd.id, 'name', dd.name) order by dd.name) from public.departments dd
                              where v_auth = 'ALL' or dd.id = v_scope), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;
revoke all on function public.crm_deleted_profiles_list(jsonb) from public, anon;
grant execute on function public.crm_deleted_profiles_list(jsonb) to authenticated;

notify pgrst, 'reload schema';
