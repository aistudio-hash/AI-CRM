-- =============================================================================
-- Crocodial: link a Crocodial user found in records but missing from the employee list (the account's owner login), and move a person's
-- mapping to another Crocodial user with its history. Also keeps each lead's latest remark and the names Crocodial gives the people on
-- records. docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md, section 1 and 2 (sync).
-- Run after 20270324000100. Additive and safe to run twice; pasteable in the SQL editor. Nothing is deleted.
--
-- * crocodial_ext_people_seen: every Crocodial user id seen on a stored record (lead owner / creator, caller, follow-up creator, remark
--   writer) with the name Crocodial gave it there. Filled by croc_sync_store_extra, which the sync calls after each page.
-- * croc_unlisted_users(connection): the users found in records but not in the employee list, with their record counts.
-- * croc_unlisted_link(connection, user, person, department): adds such a user to the employee list (flagged unlisted, never marked
--   missing by the employee refresh) and proposes the mapping (croc_mapping_create); the mapping is then approved as any other.
-- * croc_mapping_move(mapping, to user, reason, apply): preview (apply false) or move a person's approved mapping to another Crocodial user
--   with history: the old mapping ends at its own start (so it never covered the person), the new one starts where the old one started.
--   Refused when the target user has a mapping overlapping that period. The person's telecaller weeks in the period are recalculated
--   with the reason recorded. Audited (CROCODIAL_MAPPING_MOVED).
-- * crocodial_connections.lead_owner_fallback: when on, a lead with no assignee counts as its creator's (set only after the live check
--   shows Crocodial leaves assigned_to empty on the owner's own leads). Off by default.
--
-- Rollback: the app ignores the new columns and functions. To remove them:
--   drop function if exists public.croc_mapping_move(uuid, bigint, text, boolean), public.croc_unlisted_link(uuid, bigint, uuid, uuid),
--     public.croc_unlisted_users(uuid), public.croc_sync_store_extra(uuid, text, jsonb), public.croc_lead_owner_fallback_set(uuid, boolean),
--     private.croc_ext_counts(uuid, bigint, timestamptz, timestamptz);
--   drop trigger if exists crocodial_ext_employees_unlisted on public.crocodial_ext_employees; drop function if exists private.tg_croc_unlisted_keep();
--   drop table if exists public.crocodial_ext_people_seen;
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
alter table public.crocodial_ext_leads add column if not exists latest_remark text check (latest_remark is null or length(latest_remark) <= 2000);
alter table public.crocodial_ext_leads add column if not exists assigned_to_name text check (assigned_to_name is null or length(assigned_to_name) <= 200);
alter table public.crocodial_ext_leads add column if not exists created_by_name text check (created_by_name is null or length(created_by_name) <= 200);
create index if not exists crocodial_ext_leads_creator on public.crocodial_ext_leads (connection_id, created_by_ext);
create index if not exists crocodial_ext_leads_status on public.crocodial_ext_leads (connection_id, lower(status));

alter table public.crocodial_connections add column if not exists lead_owner_fallback boolean not null default false;

alter table public.crocodial_ext_employees add column if not exists unlisted boolean not null default false;

create table if not exists public.crocodial_ext_people_seen (
  connection_id uuid not null references public.crocodial_connections (id) on delete cascade,
  external_id bigint not null check (external_id > 0),
  name text check (name is null or length(name) <= 200),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (connection_id, external_id)
);
alter table public.crocodial_ext_people_seen enable row level security;
revoke all on public.crocodial_ext_people_seen from public, anon, authenticated;

-- an unlisted user is never marked missing by the employee refresh (it is never in the list)
create or replace function private.tg_croc_unlisted_keep()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.unlisted and new.missing_since is not null and old.missing_since is null then
    new.missing_since := null;
  end if;
  return new;
end $$;
drop trigger if exists crocodial_ext_employees_unlisted on public.crocodial_ext_employees;
create trigger crocodial_ext_employees_unlisted before update on public.crocodial_ext_employees
  for each row execute function private.tg_croc_unlisted_keep();

-- ---------------------------------------------------------------------------
-- 2. The sync's second write per page: latest remark, people's names, people seen (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.croc_sync_store_extra(p_connection uuid, p_resource text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_n integer := 0;
begin
  if not exists (select 1 from public.crocodial_sync_state where connection_id = p_connection and resource = p_resource and running_since is not null) then
    raise exception 'CONFLICT: This sync does not hold the lease.' using errcode = 'P0001';
  end if;
  if p_resource = 'leads' then
    update public.crocodial_ext_leads t
       set latest_remark = left(nullif(btrim(x.r ->> 'latestRemark'), ''), 2000),
           assigned_to_name = left(nullif(btrim(x.r ->> 'assignedToName'), ''), 200),
           created_by_name = left(nullif(btrim(x.r ->> 'createdByName'), ''), 200)
      from (select r from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r) x
     where t.connection_id = p_connection and t.external_id = private.croc_big(x.r ->> 'id')
       and (t.latest_remark, t.assigned_to_name, t.created_by_name) is distinct from
           (left(nullif(btrim(x.r ->> 'latestRemark'), ''), 2000), left(nullif(btrim(x.r ->> 'assignedToName'), ''), 200), left(nullif(btrim(x.r ->> 'createdByName'), ''), 200));
    get diagnostics v_n = row_count;
  elsif p_resource not in ('call-logs', 'followups', 'remarks') then
    raise exception 'VALIDATION_ERROR: Unknown resource.' using errcode = '22023';
  end if;
  -- people seen on these rows (the name Crocodial gives them there; a later non-empty name replaces an earlier one)
  insert into public.crocodial_ext_people_seen as t (connection_id, external_id, name, last_seen_at)
  select p_connection, q.id, max(q.name), now()
    from (select private.croc_big(r ->> k.id_key) as id, left(nullif(btrim(r ->> k.name_key), ''), 200) as name
            from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
            cross join (values ('assignedTo', 'assignedToName'), ('createdBy', 'createdByName'), ('calledBy', 'calledByName'),
                               ('writtenBy', 'writtenByName')) k(id_key, name_key)) q
   where q.id is not null and q.id > 0
   group by q.id
  on conflict (connection_id, external_id) do update set name = coalesce(excluded.name, t.name), last_seen_at = excluded.last_seen_at
    where t.name is distinct from coalesce(excluded.name, t.name) or t.last_seen_at < now() - interval '1 hour';
  return v_n;
end $$;
revoke all on function public.croc_sync_store_extra(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.croc_sync_store_extra(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Record counts of one Crocodial user in a period (leads: assigned now)
-- ---------------------------------------------------------------------------
create or replace function private.croc_ext_counts(p_connection uuid, p_external bigint, p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'calls', (select count(*) from public.crocodial_ext_calls c where c.connection_id = p_connection and c.called_by_ext = p_external and c.missing_since is null
                and c.call_at >= coalesce(p_from, '-infinity') and c.call_at < coalesce(p_to, 'infinity')),
    'connectedCalls', (select count(*) from public.crocodial_ext_calls c where c.connection_id = p_connection and c.called_by_ext = p_external and c.missing_since is null
                and c.connected and c.call_at >= coalesce(p_from, '-infinity') and c.call_at < coalesce(p_to, 'infinity')),
    'followups', (select count(*) from public.crocodial_ext_followups f where f.connection_id = p_connection and f.created_by_ext = p_external and f.missing_since is null
                and f.external_created_at >= coalesce(p_from, '-infinity') and f.external_created_at < coalesce(p_to, 'infinity')),
    'remarks', (select count(*) from public.crocodial_ext_remarks r where r.connection_id = p_connection and r.written_by_ext = p_external and r.missing_since is null
                and r.external_created_at >= coalesce(p_from, '-infinity') and r.external_created_at < coalesce(p_to, 'infinity')),
    'leads', (select count(*) from public.crocodial_ext_leads l where l.connection_id = p_connection and l.missing_since is null
                and (l.assigned_to_ext = p_external
                     or (l.assigned_to_ext is null and l.created_by_ext = p_external
                         and (select c.lead_owner_fallback from public.crocodial_connections c where c.id = p_connection)))))
$$;
revoke all on function private.croc_ext_counts(uuid, bigint, timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Crocodial users found in records but not in the employee list
-- ---------------------------------------------------------------------------
create or replace function public.croc_unlisted_users(p_connection uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_manager(p_connection);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'externalId', u.ext,
             'name', coalesce((select s.name from public.crocodial_ext_people_seen s where s.connection_id = p_connection and s.external_id = u.ext),
                              (select e.name from public.crocodial_ext_employees e where e.connection_id = p_connection and e.external_id = u.ext)),
             'added', exists (select 1 from public.crocodial_ext_employees e where e.connection_id = p_connection and e.external_id = u.ext and e.unlisted),
             'counts', private.croc_ext_counts(p_connection, u.ext, null, null),
             'mapping', (select jsonb_build_object('id', m.id, 'status', m.status, 'profileId', m.profile_id, 'profileName', p.full_name)
                           from public.crocodial_employee_mappings m join public.profiles p on p.id = m.profile_id
                          where m.connection_id = p_connection and m.external_employee_id = u.ext and m.status in ('PENDING', 'APPROVED')
                          order by m.created_at desc limit 1))
           order by u.ext)
      from (select x.ext from (
              select assigned_to_ext as ext from public.crocodial_ext_leads where connection_id = p_connection
              union select created_by_ext from public.crocodial_ext_leads where connection_id = p_connection
              union select called_by_ext from public.crocodial_ext_calls where connection_id = p_connection
              union select created_by_ext from public.crocodial_ext_followups where connection_id = p_connection
              union select written_by_ext from public.crocodial_ext_remarks where connection_id = p_connection
              union select external_id from public.crocodial_ext_people_seen where connection_id = p_connection) x
             where x.ext is not null
               and not exists (select 1 from public.crocodial_ext_employees e where e.connection_id = p_connection and e.external_id = x.ext and not e.unlisted)) u
  ), '[]'::jsonb);
end $$;
revoke all on function public.croc_unlisted_users(uuid) from public, anon;
grant execute on function public.croc_unlisted_users(uuid) to authenticated;

-- Add an unlisted user to the account's employee list and propose its mapping (approved afterwards like any other). With no person it is
-- only added to the list. p_department picks the department link whose Crocodial branch the user is put in (none: no branch).
create or replace function public.croc_unlisted_link(p_connection uuid, p_external bigint, p_profile uuid, p_department uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_branch bigint;
  v_listed boolean;
begin
  perform private.croc_require_manager(p_connection);
  if p_external is null or p_external <= 0 then
    raise exception 'VALIDATION_ERROR: Choose a Crocodial user.' using errcode = '22023';
  end if;
  select not e.unlisted into v_listed from public.crocodial_ext_employees e where e.connection_id = p_connection and e.external_id = p_external;
  if coalesce(v_listed, false) then
    raise exception 'CONFLICT: That Crocodial user is in the employee list: map it from the list.' using errcode = 'P0001';
  end if;
  -- only a user that really appears on this account's records
  if not exists (select 1 from public.crocodial_ext_people_seen s where s.connection_id = p_connection and s.external_id = p_external)
     and not exists (select 1 from public.crocodial_ext_leads l where l.connection_id = p_connection and (l.assigned_to_ext = p_external or l.created_by_ext = p_external))
     and not exists (select 1 from public.crocodial_ext_calls c where c.connection_id = p_connection and c.called_by_ext = p_external)
     and not exists (select 1 from public.crocodial_ext_followups f where f.connection_id = p_connection and f.created_by_ext = p_external)
     and not exists (select 1 from public.crocodial_ext_remarks r where r.connection_id = p_connection and r.written_by_ext = p_external) then
    raise exception 'NOT_FOUND: That Crocodial user does not appear on this account''s records.' using errcode = 'P0002';
  end if;
  select s.name into v_name from public.crocodial_ext_people_seen s where s.connection_id = p_connection and s.external_id = p_external;
  select l.branch_external_id into v_branch from public.crocodial_department_links l
   where l.connection_id = p_connection and l.department_id = p_department and l.division = 'SALES';
  insert into public.crocodial_ext_employees as t (connection_id, external_id, name, is_active, branch_ids, unlisted, missing_since)
  values (p_connection, p_external, coalesce(v_name, 'Crocodial user ' || p_external), true,
          case when v_branch is not null then array[v_branch] else '{}' end, true, null)
  on conflict (connection_id, external_id) do update
    set branch_ids = case when v_branch is not null and not (v_branch = any (t.branch_ids)) then t.branch_ids || v_branch else t.branch_ids end,
        name = coalesce(v_name, t.name), missing_since = null;
  perform private.write_audit('CROCODIAL_UNLISTED_USER_ADDED', 'crocodial_connection', p_connection, p_department, null,
    jsonb_build_object('externalEmployeeId', p_external, 'name', v_name));
  -- no person: only added to the list (to move an existing mapping onto it with croc_mapping_move)
  if p_profile is null then
    return jsonb_build_object('connectionId', p_connection, 'externalId', p_external, 'name', coalesce(v_name, 'Crocodial user ' || p_external), 'added', true);
  end if;
  return public.croc_mapping_create(p_connection, p_external, p_profile, p_department);
end $$;
revoke all on function public.croc_unlisted_link(uuid, bigint, uuid, uuid) from public, anon;
grant execute on function public.croc_unlisted_link(uuid, bigint, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Move a person's mapping to another Crocodial user, with history
-- ---------------------------------------------------------------------------
create or replace function public.croc_mapping_move(p_mapping uuid, p_to_external bigint, p_reason text default null, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.crocodial_employee_mappings;
  n public.crocodial_employee_mappings;
  e public.crocodial_ext_employees;
  v_from_name text;
  v_now timestamptz := now();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_from_counts jsonb;
  v_to_counts jsonb;
  v_weeks integer;
  w public.telecaller_weekly_performance;
  v_before jsonb;
  v_preview jsonb;
begin
  perform private.croc_require_manager((select x.connection_id from public.crocodial_employee_mappings x where x.id = p_mapping));
  select * into m from public.crocodial_employee_mappings where id = p_mapping for update;
  if m.id is null then
    raise exception 'NOT_FOUND: Mapping not found.' using errcode = 'P0002';
  end if;
  if m.status <> 'APPROVED' or m.effective_from is null then
    raise exception 'CONFLICT: Only an approved mapping can be moved.' using errcode = 'P0001';
  end if;
  if p_to_external is null or p_to_external = m.external_employee_id then
    raise exception 'VALIDATION_ERROR: Choose another Crocodial user.' using errcode = '22023';
  end if;
  select * into e from public.crocodial_ext_employees where connection_id = m.connection_id and external_id = p_to_external;
  if e.external_id is null then
    raise exception 'NOT_FOUND: That Crocodial user is not in this account''s list. Add it from "Found in records" first.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.crocodial_employee_mappings x
              where x.connection_id = m.connection_id and x.external_employee_id = p_to_external
                and (x.status = 'PENDING'
                     or (x.status in ('APPROVED', 'REVOKED') and x.effective_from is not null and x.effective_from < v_now
                         and (x.ended_at is null or x.ended_at > m.effective_from)))) then
    raise exception 'CONFLICT: That Crocodial user already belongs to someone in this period. Revoke or move that mapping first.' using errcode = 'P0001';
  end if;
  v_from_name := coalesce(m.external_name, (select x.name from public.crocodial_ext_employees x where x.connection_id = m.connection_id and x.external_id = m.external_employee_id));
  v_from_counts := private.croc_ext_counts(m.connection_id, m.external_employee_id, m.effective_from, v_now);
  v_to_counts := private.croc_ext_counts(m.connection_id, p_to_external, m.effective_from, v_now);
  select count(*) into v_weeks from public.telecaller_weekly_performance t where t.profile_id = m.profile_id and t.week_end >= (m.effective_from at time zone 'Asia/Kolkata')::date;
  v_preview := jsonb_build_object(
    'mappingId', m.id,
    'person', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = m.profile_id),
    'period', jsonb_build_object('from', m.effective_from, 'to', v_now),
    'fromUser', jsonb_build_object('externalId', m.external_employee_id, 'name', v_from_name, 'counts', v_from_counts,
                                   'creditedBefore', (select full_name from public.profiles where id = m.profile_id), 'creditedAfter', null),
    'toUser', jsonb_build_object('externalId', p_to_external, 'name', e.name, 'unlisted', e.unlisted, 'counts', v_to_counts,
                                 'creditedBefore', null, 'creditedAfter', (select full_name from public.profiles where id = m.profile_id)),
    'personBefore', v_from_counts,
    'personAfter', v_to_counts,
    'weeksToRecalculate', v_weeks,
    'applied', false);
  if not coalesce(p_apply, false) then
    return v_preview;
  end if;
  if v_reason is null or length(v_reason) < 5 then
    raise exception 'VALIDATION_ERROR: Say why the mapping is moved.' using errcode = '22023';
  end if;
  if length(v_reason) > 250 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 250 characters.' using errcode = '22023';
  end if;
  -- the old mapping ends where it started: it never covered the person
  update public.crocodial_employee_mappings set status = 'REVOKED', ended_at = effective_from,
         end_reason = left(format('Moved to Crocodial user %s: %s', p_to_external, v_reason), 300)
   where id = m.id;
  insert into public.crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, role_snapshot,
                                                  status, proposed_by, approved_by, approved_at, effective_from, branch_external_id)
  values (m.connection_id, p_to_external, e.name, m.profile_id, m.department_id, m.division, m.role_snapshot,
          'APPROVED', auth.uid(), auth.uid(), v_now, m.effective_from, m.branch_external_id)
  returning * into n;
  -- the person's telecaller weeks in the period, recalculated with the reason recorded
  for w in select * from public.telecaller_weekly_performance t
            where t.profile_id = m.profile_id and t.week_end >= (m.effective_from at time zone 'Asia/Kolkata')::date order by t.week_start loop
    v_before := private.tc_row_json(w);
    w := private.tc_compute_week(w.profile_id, w.week_start, true);
    update public.telecaller_weekly_performance set recalc_count = recalc_count + 1 where id = w.id returning * into w;
    insert into public.telecaller_performance_recalcs (performance_id, before, after, reason, recalculated_by)
    values (w.id, v_before, private.tc_row_json(w), left('Crocodial mapping moved: ' || v_reason, 1000), auth.uid());
  end loop;
  perform private.write_audit('CROCODIAL_MAPPING_MOVED', 'crocodial_mapping', n.id, m.department_id, null,
    jsonb_build_object('connectionId', m.connection_id, 'profileId', m.profile_id, 'fromMappingId', m.id, 'fromExternal', m.external_employee_id,
                       'toExternal', p_to_external, 'effectiveFrom', m.effective_from, 'reason', v_reason,
                       'before', v_from_counts, 'after', v_to_counts, 'weeksRecalculated', v_weeks));
  return v_preview || jsonb_build_object('applied', true, 'mapping', private.croc_mapping_json(n));
exception when unique_violation then
  raise exception 'CONFLICT: That Crocodial user or this person already has a mapping on this connection.' using errcode = 'P0001';
end $$;
revoke all on function public.croc_mapping_move(uuid, bigint, text, boolean) from public, anon;
grant execute on function public.croc_mapping_move(uuid, bigint, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Lead owner fallback (the creator owns a lead with no assignee), per connection
-- ---------------------------------------------------------------------------
create or replace function public.croc_lead_owner_fallback_set(p_connection uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.croc_require_manager(p_connection);
  update public.crocodial_connections set lead_owner_fallback = coalesce(p_on, false) where id = p_connection;
  perform private.write_audit('CROCODIAL_LEAD_OWNER_FALLBACK_SET', 'crocodial_connection', p_connection, null, null, jsonb_build_object('on', coalesce(p_on, false)));
  return jsonb_build_object('connectionId', p_connection, 'leadOwnerFallback', coalesce(p_on, false));
end $$;
revoke all on function public.croc_lead_owner_fallback_set(uuid, boolean) from public, anon;
grant execute on function public.croc_lead_owner_fallback_set(uuid, boolean) to authenticated;

-- the connection as the screens read it: also the lead owner fallback (the rest exactly as 20270307000100)
create or replace function private.croc_connection_json(c public.crocodial_connections)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'externalAccountLabel', c.external_account_label, 'credentialRef', c.credential_ref,
    'enabled', c.enabled, 'health', c.health, 'lastError', c.last_error, 'lastAttemptAt', c.last_attempt_at, 'lastSuccessAt', c.last_success_at,
    'timezone', c.timezone, 'createdAt', c.created_at, 'updatedAt', c.updated_at, 'mdDisabledAt', c.md_disabled_at,
    -- where the key comes from (a stored key first) and its last 4 characters; never the ciphertext or the fingerprint
    'keySource', case when c.token_ciphertext is not null then 'DATABASE' when c.credential_ref is not null then 'SERVER_SETTING' else 'NONE' end,
    'keyLast4', case when c.token_ciphertext is not null then c.token_last4 end,
    'leadOwnerFallback', c.lead_owner_fallback)
$$;
revoke all on function private.croc_connection_json(public.crocodial_connections) from public, anon, authenticated;
