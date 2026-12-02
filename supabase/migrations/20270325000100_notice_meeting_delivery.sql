-- =============================================================================
-- Notice Board delivery and meeting invitations: reaching the people they are meant for.
--
-- NOTICES. Recipients (company_notice_recipients) are the only thing every Notice Board list, the unread badge, the popup queue, the
-- acknowledgement and the read receipts look at. They were written at one moment only: when the notice was released.
--  * A notice with a publish date goes out only when the Worker's 5-minute run calls notice_release_due. That run does nothing while the
--    Worker variable SCHEDULED_ENABLED is not "true", and it was skipped whenever the attendance reminders failed first. Such a notice stayed
--    SCHEDULED with no recipients ("Targeted: 0") and nobody ever saw it.
--  * An employee who joined, or moved to the department / designation a live notice is addressed to, after it went out was never added.
-- notice_catch_up() fixes both from the reading side, so delivery no longer depends on the scheduler alone:
--  * it releases notices whose publish time has come (the same private.notice_release the scheduler uses: idempotent, one bell per person
--    and notice by its dedupeKey, recipients "on conflict do nothing"), and
--  * it adds the caller to every live notice (published, not expired, not archived, not deleted) whose audience includes them now and that
--    they are not yet a recipient of; a publisher opening a notice's receipts brings that notice's whole audience up to date.
--   Nothing is removed: someone who left an audience keeps the notices (and the receipts) they already had.
-- notice_receipts also says how many people a still-scheduled notice will reach ("expected"), instead of only "0 targeted".
--
-- MEETINGS. The invitation picker could only find the first 200 employees in alphabetical order (mtg_directory without a search):
-- everyone after them could not be invited, so they never got the meeting. The screen now searches the database as you type; and
-- mtg_directory_group returns the caller's own team or department, so a Team Lead / Department Head can invite them in one click.
--
-- Additive and safe to run twice; no temporary tables; nothing is deleted. Run after 20270324000100.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Does a notice's audience include this person now? (the same rule as private.notice_audience: one source of truth)
-- ---------------------------------------------------------------------------
create or replace function private.notice_includes(n public.company_notices, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_profile is not null and exists (
    select 1 from private.notice_audience(n.audience_type, n.audience_departments, n.audience_roles, n.audience_employees, n.publisher_id) a
     where a.profile_id = p_profile), false)
$$;

-- ---------------------------------------------------------------------------
-- 2. notice_catch_up: release what is due; add the caller (or, for a publisher, a notice's whole audience) where missing
-- ---------------------------------------------------------------------------
create or replace function public.notice_catch_up(p_notice uuid default null, p_push boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r record;
  x jsonb;
  v_released integer := 0;
  v_added integer := 0;
  v_ids jsonb := '[]'::jsonb;
begin
  if me is null or not exists (select 1 from public.profiles where id = me and status = 'ACTIVE') then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;

  -- (a) notices whose publish time has come but the scheduler has not released (skip locked: two readers never wait for each other)
  for r in select n.id from public.company_notices n
            where n.status = 'SCHEDULED' and n.publish_at <= now() and (n.expires_at is null or n.expires_at > now())
            order by n.publish_at limit 20 for update skip locked loop
    x := private.notice_release(r.id, p_push);
    v_released := v_released + 1;
    v_ids := v_ids || coalesce(x -> 'ids', '[]'::jsonb);
  end loop;

  -- (b) live notices this employee now belongs to the audience of but was never given (joined later, moved department or designation)
  for r in select n.id from public.company_notices n
            where n.status = 'PUBLISHED' and (n.expires_at is null or n.expires_at > now()) and n.publisher_id <> me
              and not exists (select 1 from public.company_notice_recipients c where c.notice_id = n.id and c.profile_id = me)
              and private.notice_includes(n, me)
            order by n.publish_at desc limit 20 loop
    -- the same release the scheduler uses: it adds everyone the audience holds now (the caller included) and notifies only rows not yet notified
    x := private.notice_release(r.id, p_push);
    v_added := v_added + 1;
    v_ids := v_ids || coalesce(x -> 'ids', '[]'::jsonb);
  end loop;

  -- (c) a publisher opening one notice's receipts: its whole current audience, so "Targeted" counts everyone it is meant for
  if p_notice is not null and private.notice_publisher_role() is not null then
    select n.id into r from public.company_notices n
     where n.id = p_notice and n.status = 'PUBLISHED' and (n.expires_at is null or n.expires_at > now())
       and private.notice_visible(n)
       for update;
    if r.id is not null then
      x := private.notice_release(r.id, p_push);
      v_ids := v_ids || coalesce(x -> 'ids', '[]'::jsonb);
    end if;
  end if;

  return jsonb_build_object('released', v_released, 'added', v_added, 'deliveryIds', v_ids);
end $$;

-- ---------------------------------------------------------------------------
-- 3. notice_receipts: unchanged, plus "expected" (how many the audience holds now: the reach of a scheduled notice)
-- ---------------------------------------------------------------------------
create or replace function public.notice_receipts(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.company_notices;
begin
  select * into n from public.company_notices where id = p_id;
  -- (20270202000100) the notice managers (Super Admin, HR, CRM team) see the receipts of every company-wide notice, and of their own
  -- (20270205000100) a deleted notice is not found
  -- (20270224000100) a Sales / Support notice for ticked employees only counts as "selected employees"
  if n.id is null or n.status = 'DELETED' or not (n.publisher_id = auth.uid() or coalesce(private.notice_publisher_role() = 'SUPER_ADMIN', false)
                          or (private.notice_publisher_role() is not null and n.audience_type <> 'EMPLOYEES' and cardinality(n.audience_employees) = 0)) then
    raise exception 'NOT_FOUND: Notice not found.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'noticeId', n.id, 'status', n.status,
    'total', (select count(*) from public.company_notice_recipients where notice_id = n.id),
    -- (20270325000100) the people the audience holds now (for a scheduled notice: who it will reach when it goes out)
    'expected', (select count(*) from private.notice_audience(n.audience_type, n.audience_departments, n.audience_roles, n.audience_employees, n.publisher_id)),
    'read', (select count(*) from public.company_notice_recipients where notice_id = n.id and read_at is not null),
    'unread', (select count(*) from public.company_notice_recipients where notice_id = n.id and read_at is null),
    'acknowledged', (select count(*) from public.company_notice_recipients where notice_id = n.id and acknowledged_at is not null),
    'notAcknowledged', (select count(*) from public.company_notice_recipients where notice_id = n.id and acknowledged_at is null),
    'readPercent', (select case when count(*) = 0 then 0 else round(100.0 * count(*) filter (where read_at is not null) / count(*), 1) end from public.company_notice_recipients where notice_id = n.id),
    'acknowledgedPercent', (select case when count(*) = 0 then 0 else round(100.0 * count(*) filter (where acknowledged_at is not null) / count(*), 1) end from public.company_notice_recipients where notice_id = n.id),
    'version', n.version,
    'push', (select jsonb_build_object('devices', count(*), 'accepted', count(*) filter (where status = 'ACCEPTED_BY_PUSH_SERVICE'),
               'pending', count(*) filter (where status in ('PENDING', 'PROCESSING', 'RETRY_PENDING')), 'failed', count(*) filter (where status in ('FAILED', 'EXPIRED')),
               'cancelled', count(*) filter (where status = 'CANCELLED'))
             from public.notification_deliveries where kind = 'COMPANY_NOTICE' and tag = 'notice-' || n.id),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', p.full_name,
               'department', (select d.name from public.departments d where d.id = private.base_department(p.department_id)),
               'notifiedAt', r.notified_at, 'readAt', r.read_at, 'acknowledgedAt', r.acknowledged_at, 'acknowledgedVersion', r.acknowledged_version)
               order by r.acknowledged_at nulls first, p.full_name)
             from public.company_notice_recipients r join public.profiles p on p.id = r.profile_id where r.notice_id = n.id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- 4. mtg_directory_group: the caller's own team or department, to invite them at once (same fields as mtg_directory)
-- ---------------------------------------------------------------------------
create or replace function public.mtg_directory_group(p_group text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.mtg_me();
  v_group text := upper(coalesce(p_group, ''));
begin
  if v_group not in ('TEAM', 'DEPARTMENT') then
    raise exception 'VALIDATION_ERROR: Choose your team or your department.' using errcode = '22023';
  end if;
  if v_group = 'TEAM' and me.team_id is null then
    raise exception 'VALIDATION_ERROR: You are not in a team.' using errcode = '22023';
  end if;
  if v_group = 'DEPARTMENT' and me.department_id is null then
    raise exception 'VALIDATION_ERROR: You are not in a department.' using errcode = '22023';
  end if;
  return coalesce((select jsonb_agg(x order by x ->> 'name') from (
    select jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email, 'role', p.role, 'position', p.position,
             'department', d.name, 'isCeo', p.role = 'SUPER_ADMIN',
             'googleConnected', exists (select 1 from public.google_calendar_connections g where g.profile_id = p.id and g.status = 'CONNECTED')) x
      from public.profiles p left join public.departments d on d.id = p.department_id
     where p.status = 'ACTIVE' and p.id <> me.id and p.role <> 'SUPER_ADMIN'
       and case v_group when 'TEAM' then p.team_id = me.team_id
                        else private.base_department(p.department_id) = private.base_department(me.department_id) end
     order by p.full_name
     limit 200) s), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------
revoke all on function private.notice_includes(public.company_notices, uuid) from public, anon, authenticated;
revoke all on function public.notice_catch_up(uuid, boolean) from public, anon;
grant execute on function public.notice_catch_up(uuid, boolean) to authenticated;
revoke all on function public.notice_receipts(uuid) from public, anon;
grant execute on function public.notice_receipts(uuid) to authenticated;
revoke all on function public.mtg_directory_group(text) from public, anon;
grant execute on function public.mtg_directory_group(text) to authenticated;
