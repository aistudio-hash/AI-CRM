-- =============================================================================
-- Meetings with the Managing Director: the employee who asked for the meeting is its host for the summary
-- =============================================================================
-- A "Meeting with the Managing Director" (kind CEO_MEETING) is booked on the Super Admin's time, so meetings.host_id stays the Super
-- Admin: only the Super Admin approves, rejects, moves or cancels it (20270114000100, unchanged). Until now such a meeting had no
-- meeting summary at all, and every screen named the Super Admin as its host.
--
-- From this migration, for a Meeting with the Managing Director:
--   * it has a meeting summary like a team meeting (private.mms_eligible);
--   * the employee who asked for it (created_by) is its organiser for the summary (private.mms_organises): they confirm who attended,
--     prepare the draft and name / route the writer. The Super Admin no longer does this for these meetings (they keep the CEO's
--     company-wide reading, clarification and escalation rights);
--   * the employee who asked for it writes the summary whenever they attended (private.mms_pick_owner), however senior the others are;
--   * submitting the summary completes the meeting, so the Managing Director guard lets the requester move their started, scheduled
--     meeting to COMPLETED (only that: times, decisions and every other status change stay the Super Admin's);
--   * the Super Admin can still mark it done without waiting for the summary (mtg_complete keeps the "summary first" rule for team
--     meetings only);
--   * the summary screens name the requester as host (and the Managing Director as "with").
-- Every other meeting behaves exactly as before. Additive and safe to run twice: only "create or replace" and an insert of the missing
-- summary rows (on conflict do nothing). Nothing is deleted. No temporary tables. Run after 20270415003400.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Which meetings have a summary, and who organises it
-- ---------------------------------------------------------------------------
create or replace function private.mms_eligible(m public.meetings)
returns boolean language sql immutable set search_path = '' as $$
  select m.kind in ('MEETING', 'CEO_MEETING') and m.source_type is null and m.booked_via = 'STAFF' and m.client_company is null
$$;
revoke all on function private.mms_eligible(public.meetings) from public, anon, authenticated;

-- the organiser of a meeting's summary: for a Meeting with the Managing Director the employee who asked for it, otherwise the
-- host / the one who booked it / the host's delegates (private.mtg_can_manage, as before)
create or replace function private.mms_organises(m public.meetings, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_profile is not null and m.source_type is null
    and case when m.kind = 'CEO_MEETING' then m.created_by = p_profile else private.mtg_can_manage(m, p_profile) end, false)
$$;
revoke all on function private.mms_organises(public.meetings, uuid) from public, anon, authenticated;

-- the person shown as the meeting's host on the summary screens
create or replace function private.mms_host_of(m public.meetings)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when m.kind = 'CEO_MEETING' and m.created_by is not null then m.created_by else m.host_id end
$$;
revoke all on function private.mms_host_of(public.meetings) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who writes it: the requester, when they attended
-- ---------------------------------------------------------------------------
create or replace function private.mms_pick_owner(m public.meetings)
returns table (owner_id uuid, method text, rank smallint, candidates uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_att uuid[] := private.mms_attending(m.id);
  v_rank integer;
  v_cands uuid[];
begin
  -- a Meeting with the Managing Director: the employee who asked for it writes the summary when they attended
  if m.kind = 'CEO_MEETING' and m.created_by is not null and m.created_by = any (v_att)
     and exists (select 1 from public.profiles p where p.id = m.created_by and p.status = 'ACTIVE') then
    return query select m.created_by, 'CREATOR'::text, private.mms_rank(m.created_by), array[m.created_by];
    return;
  end if;
  for v_rank in reverse 4..1 loop
    select coalesce(array_agg(x order by x), '{}') into v_cands
      from unnest(v_att) x
     where private.mms_rank(x) = v_rank
       and (x = m.host_id or x = m.created_by
            or exists (select 1 from unnest(v_att) y where y <> x and private.mms_covers(x, y)));
    if cardinality(v_cands) = 1 then
      return query select v_cands[1], 'SENIORITY'::text, v_rank::smallint, v_cands;
      return;
    elsif cardinality(v_cands) > 1 then
      if m.host_id = any (v_cands) then
        return query select m.host_id, 'HOST'::text, v_rank::smallint, v_cands;
      elsif m.created_by = any (v_cands) then
        return query select m.created_by, 'CREATOR'::text, v_rank::smallint, v_cands;
      else
        return query select null::uuid, 'SELECTION_REQUIRED'::text, v_rank::smallint, v_cands;
      end if;
      return;
    end if;
  end loop;
  return query select null::uuid, 'NO_LEADER'::text, 0::smallint, '{}'::uuid[];
end $$;
revoke all on function private.mms_pick_owner(public.meetings) from public, anon, authenticated;

-- a new summary row belongs to the host's unit (for a Meeting with the Managing Director: the requester's)
create or replace function private.mms_ensure(m public.meetings)
returns public.meeting_summaries language plpgsql security definer set search_path = '' as $$
declare
  s public.meeting_summaries;
begin
  select * into s from public.meeting_summaries where meeting_id = m.id for update;
  if s.id is null then
    insert into public.meeting_summaries (meeting_id, is_historical)
    values (m.id, m.ends_at < (select x.active_from from public.meeting_summary_settings x where x.id)
                  and m.created_at < (select x.active_from from public.meeting_summary_settings x where x.id))
    on conflict (meeting_id) do nothing;
    select * into s from public.meeting_summaries where meeting_id = m.id for update;
    if s.scope_department_id is null and s.owner_id is null then
      perform private.mms_set_scope(s.id, private.mms_host_of(m));
      select * into s from public.meeting_summaries where id = s.id;
    end if;
  end if;
  return s;
end $$;
revoke all on function private.mms_ensure(public.meetings) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Reading, the report screen and the lists: the organiser rule above
-- ---------------------------------------------------------------------------
create or replace function private.mms_can_read(p_profile uuid, s public.meeting_summaries, m public.meetings)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_profile is not null and (
    s.owner_id is not distinct from p_profile or s.drafted_by is not distinct from p_profile or private.mms_organises(m, p_profile)
    or (s.revision_no > 0 and (
          private.mms_supervises(p_profile, s)
          or exists (select 1 from public.meeting_summary_attendance a where a.meeting_id = m.id and a.profile_id = p_profile and a.attended)
          or exists (select 1 from public.meeting_summary_actions x where x.summary_id = s.id and x.assignee_id = p_profile))))
$$;
revoke all on function private.mms_can_read(uuid, public.meeting_summaries, public.meetings) from public, anon, authenticated;

create or replace function private.mms_detail(m public.meetings, p_viewer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.meeting_summaries;
  v_eligible boolean := private.mms_eligible(m);
  v_manager boolean := private.mms_organises(m, p_viewer);
  v_rank smallint := private.mms_rank(p_viewer);
  v_started boolean := m.starts_at <= now();
  v_done boolean;
  v_read boolean := false;
  v_can_edit boolean := false;
  v_can_submit boolean := false;
  v_can_assign boolean := false;
  v_writer uuid;
  v_out jsonb;
begin
  select * into s from public.meeting_summaries where meeting_id = m.id;
  v_done := s.id is not null and s.status in ('SUBMITTED', 'REVISION_REQUESTED', 'REVISED');
  if s.id is not null then
    v_read := private.mms_can_read(p_viewer, s, m);
    v_can_edit := not v_done and v_started and m.status in ('SCHEDULED', 'COMPLETED')
                  and (s.owner_id is not distinct from p_viewer or (s.owner_id is null and v_manager));
    v_can_submit := v_started and m.status in ('SCHEDULED', 'COMPLETED') and s.owner_id is not distinct from p_viewer and s.attendance_confirmed_at is not null;
    v_can_assign := not v_done and s.attendance_confirmed_at is not null
                    and (v_manager or v_rank = 4 or (v_rank in (2, 3) and private.mms_supervises(p_viewer, s)));
    v_writer := coalesce(s.owner_id, case when v_can_edit then p_viewer end);
  end if;
  v_out := jsonb_build_object(
    'meetingId', m.id, 'eligible', v_eligible, 'started', v_started, 'ended', m.ends_at <= now(),
    'meeting', jsonb_build_object(
      'id', m.id, 'reference', m.reference, 'title', m.title, 'purpose', m.description, 'kind', m.kind, 'status', m.status,
      'startsAt', m.starts_at, 'endsAt', m.ends_at, 'timezone', m.timezone,
      'department', (select d.name from public.departments d where d.id = s.scope_department_id),
      'departmentId', s.scope_department_id, 'division', s.scope_division,
      'team', (select t.name from public.teams t where t.id = s.scope_team_id),
      'host', private.mms_person(private.mms_host_of(m)), 'organiser', private.mms_person(m.created_by),
      'with', case when m.kind = 'CEO_MEETING' then private.mms_person(m.host_id) end),
    'attendance', coalesce((select jsonb_agg(private.mms_person(x) || jsonb_build_object(
        'invited', true,
        'response', (select a.response from public.meeting_attendees a where a.meeting_id = m.id and a.profile_id = x),
        'attended', (select t.attended from public.meeting_summary_attendance t where t.meeting_id = m.id and t.profile_id = x))
        order by private.mms_rank(x) desc, (select p.full_name from public.profiles p where p.id = x))
        from unnest(private.mtg_staff_ids(m)) x), '[]'::jsonb),
    'can', jsonb_build_object(
      'confirmAttendance', v_eligible and v_manager and v_started and m.status in ('SCHEDULED', 'COMPLETED') and not v_done,
      'edit', v_can_edit, 'submit', v_can_submit, 'amend', v_can_submit and v_done, 'assignOwner', v_can_assign,
      'clarify', v_rank = 4 and s.status in ('SUBMITTED', 'REVISED'),
      'flag', v_rank = 4 and coalesce(s.revision_no, 0) > 0,
      'reply', coalesce(s.revision_no, 0) > 0 and (s.owner_id is not distinct from p_viewer or s.submitted_by is not distinct from p_viewer),
      'updateActions', coalesce(s.revision_no, 0) > 0 and (s.owner_id is not distinct from p_viewer)),
    'summary', null);
  if s.id is null then
    return v_out;
  end if;
  v_out := jsonb_set(v_out, '{summary}', jsonb_build_object(
    'id', s.id, 'status', s.status, 'overdue', private.mms_overdue(s, m), 'dueAt', private.mms_due_at(m), 'isHistorical', s.is_historical,
    'owner', private.mms_person(s.owner_id), 'ownerMethod', s.owner_method, 'ownerReason', s.owner_reason,
    'ownerAssignedBy', (select p.full_name from public.profiles p where p.id = s.owner_assigned_by), 'ownerAssignedAt', s.owner_assigned_at,
    'selectionRequired', s.owner_method = 'SELECTION_REQUIRED',
    'candidates', coalesce((select jsonb_agg(private.mms_person(x)) from unnest(s.selection_candidates) x), '[]'::jsonb),
    'attendanceConfirmedAt', s.attendance_confirmed_at,
    'attendanceConfirmedBy', (select p.full_name from public.profiles p where p.id = s.attendance_confirmed_by),
    'revisionNo', s.revision_no, 'version', s.version, 'submittedAt', s.submitted_at, 'firstSubmittedAt', s.first_submitted_at,
    'submittedBy', (select p.full_name from public.profiles p where p.id = s.submitted_by),
    'updatedAt', s.updated_at,
    'canRead', v_read,
    'content', case when v_read then private.mms_content(s) end,
    'comments', case when v_read then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'body', c.body,
        'author', (select p.full_name from public.profiles p where p.id = c.author_id), 'createdAt', c.created_at) order by c.id)
        from public.meeting_summary_comments c where c.summary_id = s.id), '[]'::jsonb) end,
    'revisions', case when v_read and (s.owner_id is not distinct from p_viewer or v_manager or private.mms_supervises(p_viewer, s)) then
        coalesce((select jsonb_agg(jsonb_build_object('revisionNo', r.revision_no, 'kind', r.kind, 'changeNote', r.change_note,
          'actor', (select p.full_name from public.profiles p where p.id = r.actor_id), 'createdAt', r.created_at, 'snapshot', r.snapshot)
          order by r.revision_no desc) from public.meeting_summary_revisions r where r.summary_id = s.id), '[]'::jsonb) end,
    'history', case when v_read then coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'note', e.note,
        'actor', (select p.full_name from public.profiles p where p.id = e.actor_id), 'createdAt', e.created_at) order by e.id desc)
        from (select * from public.meeting_summary_events e2 where e2.summary_id = s.id order by e2.id desc limit 50) e), '[]'::jsonb) end,
    -- the people this report's writer may give an action item to, and the leaders it may be handed to
    'assignable', case when v_writer is not null and (v_can_edit or v_can_submit) then
        coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'roleLabel', private.mms_rank_label(private.mms_rank(p.id)))
          order by p.full_name) from public.profiles p
          where p.status = 'ACTIVE' and (p.id = v_writer or private.mms_covers(v_writer, p.id))), '[]'::jsonb) end,
    'routeTargets', case when v_can_assign then
        coalesce((select jsonb_agg(private.mms_person(p.id) order by private.mms_rank(p.id) desc, p.full_name) from public.profiles p
          where p.status = 'ACTIVE' and private.mms_rank(p.id) >= 1 and p.id is distinct from s.owner_id
            and (p.id = any (private.mms_attending(m.id))
                 or exists (select 1 from unnest(private.mms_attending(m.id)) y where y <> p.id and private.mms_covers(p.id, y)))), '[]'::jsonb) end));
  return v_out;
end $$;
revoke all on function private.mms_detail(public.meetings, uuid) from public, anon, authenticated;

create or replace function private.mms_row(s public.meeting_summaries, m public.meetings)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'meetingId', m.id, 'reference', m.reference, 'title', m.title, 'startsAt', m.starts_at, 'endsAt', m.ends_at, 'timezone', m.timezone,
    'meetingStatus', m.status,
    'department', (select d.name from public.departments d where d.id = s.scope_department_id), 'departmentId', s.scope_department_id,
    'team', (select t.name from public.teams t where t.id = s.scope_team_id), 'teamId', s.scope_team_id,
    'owner', private.mms_person(s.owner_id), 'ownerMethod', s.owner_method, 'hostName', (select p.full_name from public.profiles p where p.id = private.mms_host_of(m)),
    'attendees', (select count(*) from public.meeting_summary_attendance a where a.meeting_id = m.id and a.attended),
    'invited', cardinality(private.mtg_staff_ids(m)),
    'status', s.status, 'overdue', private.mms_overdue(s, m), 'dueAt', private.mms_due_at(m), 'isHistorical', s.is_historical,
    'awaitingAttendance', s.attendance_confirmed_at is null,
    'decisions', (select count(*) from public.meeting_summary_decisions d where d.summary_id = s.id and s.revision_no > 0),
    'actions', (select count(*) from public.meeting_summary_actions a where a.summary_id = s.id and s.revision_no > 0),
    'openActions', (select count(*) from public.meeting_summary_actions a where a.summary_id = s.id and s.revision_no > 0
                      and a.status in ('PENDING', 'IN_PROGRESS', 'BLOCKED')),
    'blockers', (select count(*) from public.meeting_summary_blockers b where b.summary_id = s.id and s.revision_no > 0),
    'needsAttention', s.revision_no > 0 and (
        exists (select 1 from public.meeting_summary_blockers b where b.summary_id = s.id and (b.needs_ceo_attention or b.ceo_follow_up))
        or exists (select 1 from public.meeting_summary_decisions d where d.summary_id = s.id and d.ceo_follow_up)),
    'submittedAt', s.submitted_at, 'revisionNo', s.revision_no, 'version', s.version)
$$;
revoke all on function private.mms_row(public.meeting_summaries, public.meetings) from public, anon, authenticated;

create or replace function public.mms_list(p_scope text default 'MINE', p_tab text default 'PENDING', p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.mtg_me();
  v_items jsonb;
  v_counts jsonb;
  v_total bigint;
begin
  if p_scope not in ('MINE', 'TEAM') or p_tab not in ('PENDING', 'DRAFT', 'SUBMITTED', 'OVERDUE', 'ALL') then
    raise exception 'VALIDATION_ERROR: Unknown list.' using errcode = 'P0001';
  end if;
  if p_scope = 'TEAM' and private.mms_rank(me.id) = 0 then
    raise exception 'FORBIDDEN: Only leaders see their teams'' meeting summaries.' using errcode = '42501';
  end if;
  with base as (
    select s, m, private.mms_tab_of(s, m) as tab
      from public.meeting_summaries s join public.meetings m on m.id = s.meeting_id
     where private.mms_eligible(m) and m.status in ('SCHEDULED', 'COMPLETED')
       and (m.ends_at <= now() or s.status <> 'PENDING')
       and (not s.is_historical or s.attendance_confirmed_at is not null)
       and case when p_scope = 'MINE'
                then s.owner_id is not distinct from me.id or s.submitted_by is not distinct from me.id
                     or (s.owner_id is null and private.mms_organises(m, me.id))
                     or (s.attendance_confirmed_at is null and private.mms_organises(m, me.id))
                else s.owner_id is distinct from me.id and private.mms_supervises(me.id, s) end)
  select (select coalesce(jsonb_agg(private.mms_row((b).s, (b).m) order by (b).m.starts_at desc), '[]'::jsonb)
            from (select * from base x where p_tab = 'ALL' or x.tab = p_tab order by (x.m).starts_at desc
                  limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) b),
         (select count(*) from base x where p_tab = 'ALL' or x.tab = p_tab),
         (select jsonb_build_object('PENDING', count(*) filter (where tab = 'PENDING'), 'DRAFT', count(*) filter (where tab = 'DRAFT'),
                   'SUBMITTED', count(*) filter (where tab = 'SUBMITTED'), 'OVERDUE', count(*) filter (where tab = 'OVERDUE')) from base)
    into v_items, v_total, v_counts;
  return jsonb_build_object('items', v_items, 'total', v_total, 'counts', v_counts);
end $$;
revoke all on function public.mms_list(text, text, integer, integer) from public, anon;
grant execute on function public.mms_list(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Confirming attendance, naming the writer and saving: the organiser rule above
-- ---------------------------------------------------------------------------
create or replace function public.mms_confirm_attendance(p_meeting uuid, p_attended uuid[], p_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.mtg_me();
  m public.meetings := private.mms_meeting_for(p_meeting, me.id);
  s public.meeting_summaries;
  v_staff uuid[] := private.mtg_staff_ids(m);
  v_extra uuid[];
  o record;
  v_keep boolean;
begin
  if not private.mms_organises(m, me.id) then
    raise exception 'FORBIDDEN: Only the host or the person who booked the meeting (for a meeting with the Managing Director: the person who asked for it) can confirm who attended.' using errcode = '42501';
  end if;
  if m.status not in ('SCHEDULED', 'COMPLETED') or m.starts_at > now() then
    raise exception 'CONFLICT: Attendance can be confirmed once the meeting has started.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(x), '{}') into v_extra from unnest(coalesce(p_attended, '{}')) x where not (x = any (v_staff));
  if cardinality(v_extra) > 0 then
    raise exception 'VALIDATION_ERROR: Only colleagues invited to this meeting can be marked as attended.' using errcode = 'P0001';
  end if;
  if cardinality(coalesce(p_attended, '{}')) = 0 then
    raise exception 'VALIDATION_ERROR: Mark at least one colleague who attended.' using errcode = 'P0001';
  end if;
  s := private.mms_ensure(m);
  if p_version is not null and s.version <> p_version then
    raise exception 'CONFLICT: This summary was changed by someone else. Reload it and try again.' using errcode = 'P0001';
  end if;
  if s.status in ('SUBMITTED', 'REVISION_REQUESTED', 'REVISED') then
    raise exception 'CONFLICT: The summary is already submitted; attendance can no longer be changed.' using errcode = 'P0001';
  end if;
  insert into public.meeting_summary_attendance (meeting_id, profile_id, attended, confirmed_by, confirmed_at)
  select m.id, x, x = any (p_attended), me.id, now() from unnest(v_staff) x
  on conflict (meeting_id, profile_id) do update set attended = excluded.attended, confirmed_by = excluded.confirmed_by, confirmed_at = now();
  -- an owner picked by hand stays while still attending and active; otherwise the rule decides again
  v_keep := s.owner_method in ('SELECTED', 'DELEGATED', 'TRANSFERRED', 'ROUTED', 'ESCALATED')
            and exists (select 1 from public.profiles p where p.id = s.owner_id and p.status = 'ACTIVE')
            and (s.owner_method in ('ROUTED', 'ESCALATED', 'TRANSFERRED') or s.owner_id = any (p_attended));
  if not v_keep then
    select * into o from private.mms_pick_owner(m);
    update public.meeting_summaries
       set owner_id = o.owner_id, owner_method = o.method, owner_reason = null, owner_assigned_by = null, owner_assigned_at = now(),
           selection_rank = o.rank, selection_candidates = o.candidates
     where id = s.id;
    if o.owner_id is not null then
      perform private.mms_set_scope(s.id, o.owner_id);
    end if;
  end if;
  update public.meeting_summaries set attendance_confirmed_at = now(), attendance_confirmed_by = me.id, version = version + 1, updated_at = now()
   where id = s.id returning * into s;
  perform private.mms_event(s.id, 'ATTENDANCE_CONFIRMED', null, jsonb_build_object('attended', to_jsonb(p_attended), 'invited', to_jsonb(v_staff),
    'owner', s.owner_id, 'method', s.owner_method));
  perform private.mtg_event(m.id, 'ATTENDANCE_CONFIRMED', null, jsonb_build_object('attended', cardinality(p_attended), 'invited', cardinality(v_staff)));
  perform private.write_audit('MEETING_ATTENDANCE_CONFIRMED', 'meeting', m.id, me.department_id, me.team_id,
    jsonb_build_object('attended', to_jsonb(p_attended), 'owner', s.owner_id, 'method', s.owner_method));
  perform private.mms_notify_owner(s, m);
  return private.mms_detail(m, me.id);
end $$;
revoke all on function public.mms_confirm_attendance(uuid, uuid[], integer) from public, anon;
grant execute on function public.mms_confirm_attendance(uuid, uuid[], integer) to authenticated;

create or replace function public.mms_assign_owner(p_meeting uuid, p_owner uuid, p_reason text default null, p_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.mtg_me();
  m public.meetings := private.mms_meeting_for(p_meeting, me.id);
  s public.meeting_summaries;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_manager boolean := private.mms_organises(m, me.id);
  v_rank smallint := private.mms_rank(me.id);
  v_att uuid[] := private.mms_attending(m.id);
  v_owner_ok boolean;
  v_method text;
begin
  select * into s from public.meeting_summaries where meeting_id = m.id for update;
  if s.id is null or s.attendance_confirmed_at is null then
    raise exception 'CONFLICT: Confirm who attended first.' using errcode = 'P0001';
  end if;
  if p_version is not null and s.version <> p_version then
    raise exception 'CONFLICT: This summary was changed by someone else. Reload it and try again.' using errcode = 'P0001';
  end if;
  if s.status in ('SUBMITTED', 'REVISION_REQUESTED', 'REVISED') then
    raise exception 'CONFLICT: The summary is already submitted.' using errcode = 'P0001';
  end if;
  if not (v_manager or v_rank = 4 or (v_rank in (2, 3) and private.mms_supervises(me.id, s)) or s.owner_id is not distinct from me.id) then
    raise exception 'FORBIDDEN: Only the organiser, a supervisor of this team or the CEO can name who writes this summary.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_owner and p.status = 'ACTIVE') then
    raise exception 'VALIDATION_ERROR: Choose an active employee.' using errcode = 'P0001';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 500 characters.' using errcode = 'P0001';
  end if;
  v_owner_ok := s.owner_id is not null and exists (select 1 from public.profiles p where p.id = s.owner_id and p.status = 'ACTIVE')
                and (s.owner_id = any (v_att) or s.owner_method in ('ROUTED', 'ESCALATED', 'TRANSFERRED'));
  if s.owner_method = 'SELECTION_REQUIRED' and p_owner = any (s.selection_candidates) and (v_manager or v_rank >= 2) then
    v_method := 'SELECTED';
  elsif v_owner_ok and s.owner_id is not distinct from me.id and v_rank = 4 and p_owner = any (v_att) then
    -- the CEO hands their own summary to someone who attended
    v_method := 'DELEGATED';
  elsif not v_owner_ok and (private.mms_rank(p_owner) = 4
        or exists (select 1 from unnest(v_att) y where y <> p_owner and private.mms_covers(p_owner, y))) then
    v_method := case when s.owner_id is not null then 'TRANSFERRED' when v_manager and me.id is distinct from p_owner then 'ROUTED' else 'ESCALATED' end;
    if v_reason is null then
      raise exception 'VALIDATION_ERROR: Say why the summary is handed to this person.' using errcode = 'P0001';
    end if;
  else
    raise exception 'FORBIDDEN: This person cannot be made responsible for the summary (they must have attended, or lead the people who did).'
      using errcode = '42501';
  end if;
  update public.meeting_summaries
     set owner_id = p_owner, owner_method = v_method, owner_reason = v_reason, owner_assigned_by = me.id, owner_assigned_at = now(),
         version = version + 1, updated_at = now()
   where id = s.id returning * into s;
  perform private.mms_set_scope(s.id, p_owner);
  select * into s from public.meeting_summaries where id = s.id;
  perform private.mms_event(s.id, 'OWNER_' || v_method, v_reason, jsonb_build_object('owner', p_owner));
  perform private.write_audit('MEETING_SUMMARY_OWNER_SET', 'meeting', m.id, me.department_id, me.team_id,
    jsonb_build_object('owner', p_owner, 'method', v_method, 'reason', v_reason));
  perform private.mms_notify_owner(s, m);
  return private.mms_detail(m, me.id);
end $$;
revoke all on function public.mms_assign_owner(uuid, uuid, text, integer) from public, anon;
grant execute on function public.mms_assign_owner(uuid, uuid, text, integer) to authenticated;

create or replace function public.mms_save(p_meeting uuid, p jsonb, p_submit boolean default false, p_version integer default null,
  p_change_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.mtg_me();
  m public.meetings := private.mms_meeting_for(p_meeting, me.id);
  s public.meeting_summaries;
  v_manager boolean := private.mms_organises(m, me.id);
  v_done boolean;
  v_writer uuid;
  v_att uuid[] := private.mms_attending(m.id);
  v_exec text := private.mms_text(p, 'executiveSummary', 8000, 'The executive summary');
  v_purpose text := private.mms_text(p, 'purposeNote', 1000, 'The purpose clarification');
  v_next text := private.mms_text(p, 'nextSteps', 4000, 'Next steps');
  v_fu_outcome text := private.mms_text(p -> 'followUp', 'outcome', 1000, 'The expected outcome');
  v_fu_required boolean := coalesce((p -> 'followUp' ->> 'required')::boolean, false);
  v_fu_date date := nullif(p -> 'followUp' ->> 'date', '')::date;
  v_no_dec boolean := coalesce((p ->> 'noDecisions')::boolean, false);
  v_no_block boolean := coalesce((p ->> 'noBlockers')::boolean, false);
  v_points jsonb := coalesce(p -> 'discussionPoints', '[]'::jsonb);
  v_dec jsonb := coalesce(p -> 'decisions', '[]'::jsonb);
  v_act jsonb := coalesce(p -> 'actions', '[]'::jsonb);
  v_blk jsonb := coalesce(p -> 'blockers', '[]'::jsonb);
  v_note text := nullif(btrim(coalesce(p_change_note, '')), '');
  x jsonb;
  i integer;
  v_kind text;
  v_new_assignees uuid[];
  r record;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION_ERROR: Send the summary.' using errcode = 'P0001';
  end if;
  if m.status not in ('SCHEDULED', 'COMPLETED') or m.starts_at > now() then
    raise exception 'CONFLICT: A summary can be written once the meeting has started.' using errcode = 'P0001';
  end if;
  s := private.mms_ensure(m);
  if p_version is null or s.version <> p_version then
    raise exception 'CONFLICT: This summary was changed by someone else. Reload it and try again.' using errcode = 'P0001';
  end if;
  v_done := s.status in ('SUBMITTED', 'REVISION_REQUESTED', 'REVISED');
  if p_submit then
    if s.owner_id is distinct from me.id then
      raise exception 'FORBIDDEN: Only the leader responsible for this summary can submit it.' using errcode = '42501';
    end if;
    if s.attendance_confirmed_at is null then
      raise exception 'CONFLICT: Confirm who attended first.' using errcode = 'P0001';
    end if;
  else
    if v_done then
      raise exception 'CONFLICT: This summary is already submitted. Submit an amendment instead.' using errcode = 'P0001';
    end if;
    if not (s.owner_id is not distinct from me.id or (s.owner_id is null and v_manager)) then
      raise exception 'FORBIDDEN: Only the leader responsible for this summary can change it.' using errcode = '42501';
    end if;
  end if;
  v_writer := coalesce(s.owner_id, me.id);

  -- the content
  if jsonb_typeof(v_points) <> 'array' or jsonb_typeof(v_dec) <> 'array' or jsonb_typeof(v_act) <> 'array' or jsonb_typeof(v_blk) <> 'array' then
    raise exception 'VALIDATION_ERROR: The summary is not in the expected shape.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(v_points) > 50 or jsonb_array_length(v_dec) > 50 or jsonb_array_length(v_act) > 100 or jsonb_array_length(v_blk) > 50 then
    raise exception 'VALIDATION_ERROR: Too many entries (at most 50 points, 50 decisions, 100 action items and 50 blockers).' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(btrim(e #>> '{}')), '[]'::jsonb) into v_points
    from jsonb_array_elements(v_points) e where nullif(btrim(coalesce(e #>> '{}', '')), '') is not null;
  if exists (select 1 from jsonb_array_elements_text(v_points) t where length(t) > 500) then
    raise exception 'VALIDATION_ERROR: Keep each discussion point under 500 characters.' using errcode = 'P0001';
  end if;
  if v_fu_required and v_fu_date is null and p_submit then
    raise exception 'VALIDATION_ERROR: Give the target date of the follow-up.' using errcode = 'P0001';
  end if;
  if p_submit then
    if v_exec is null or length(v_exec) < 20
       or (select count(distinct lower(w[1])) from regexp_matches(v_exec, '([[:alpha:]]{3,})', 'g') w) < 3 then
      raise exception 'VALIDATION_ERROR: Write the executive summary: what happened in the meeting (at least 20 characters).' using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_dec) = 0 and not v_no_dec then
      raise exception 'VALIDATION_ERROR: Record the decisions taken, or tick "No decisions were made".' using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_blk) = 0 and not v_no_block then
      raise exception 'VALIDATION_ERROR: Record the issues or blockers, or tick "No blockers".' using errcode = 'P0001';
    end if;
    if v_done and (v_note is null or length(v_note) < 3) then
      raise exception 'VALIDATION_ERROR: Say what changed in this amendment.' using errcode = 'P0001';
    end if;
  end if;
  if v_no_dec and jsonb_array_length(v_dec) > 0 then
    raise exception 'VALIDATION_ERROR: Remove the decisions or untick "No decisions were made".' using errcode = 'P0001';
  end if;
  if v_no_block and jsonb_array_length(v_blk) > 0 then
    raise exception 'VALIDATION_ERROR: Remove the blockers or untick "No blockers".' using errcode = 'P0001';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'VALIDATION_ERROR: Keep the amendment note under 1000 characters.' using errcode = 'P0001';
  end if;

  -- items: every key once, valid people, departments and teams
  for x in select e from jsonb_array_elements(v_dec || v_act || v_blk) e loop
    if (x ->> 'key') is null or (x ->> 'key') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'VALIDATION_ERROR: Every entry needs its key.' using errcode = 'P0001';
    end if;
  end loop;
  if (select count(*) <> count(distinct e ->> 'key') from jsonb_array_elements(v_dec || v_act || v_blk) e) then
    raise exception 'VALIDATION_ERROR: An entry is listed twice.' using errcode = 'P0001';
  end if;
  for x in select e from jsonb_array_elements(v_dec) e loop
    if length(btrim(coalesce(x ->> 'title', ''))) not between 2 and 200 or length(coalesce(x ->> 'description', '')) > 2000 then
      raise exception 'VALIDATION_ERROR: Give each decision a title (2 to 200 characters).' using errcode = 'P0001';
    end if;
    if coalesce(x ->> 'status', 'APPROVED') not in ('PROPOSED', 'APPROVED', 'IN_PROGRESS', 'IMPLEMENTED', 'ON_HOLD') then
      raise exception 'VALIDATION_ERROR: Unknown decision status.' using errcode = 'P0001';
    end if;
    if nullif(x ->> 'departmentId', '') is not null and not exists (select 1 from public.departments d where d.id = (x ->> 'departmentId')::uuid) then
      raise exception 'VALIDATION_ERROR: Choose a department from the list.' using errcode = 'P0001';
    end if;
    if nullif(x ->> 'teamId', '') is not null and not exists (select 1 from public.teams t where t.id = (x ->> 'teamId')::uuid
         and (nullif(x ->> 'departmentId', '') is null or t.department_id = (x ->> 'departmentId')::uuid)) then
      raise exception 'VALIDATION_ERROR: Choose a team of that department.' using errcode = 'P0001';
    end if;
    if nullif(x ->> 'decidedBy', '') is not null and not ((x ->> 'decidedBy')::uuid = any (v_att) or (x ->> 'decidedBy')::uuid = v_writer
         or private.mms_rank((x ->> 'decidedBy')::uuid) = 4) then
      raise exception 'VALIDATION_ERROR: The decision maker must be someone who attended (or the CEO).' using errcode = 'P0001';
    end if;
  end loop;
  for x in select e from jsonb_array_elements(v_act) e loop
    if length(btrim(coalesce(x ->> 'title', ''))) not between 2 and 200 or length(coalesce(x ->> 'description', '')) > 2000 then
      raise exception 'VALIDATION_ERROR: Give each action item a title (2 to 200 characters).' using errcode = 'P0001';
    end if;
    if nullif(x ->> 'assigneeId', '') is null or not private.mms_can_assign(v_writer, (x ->> 'assigneeId')::uuid) then
      raise exception 'FORBIDDEN: An action item can be given only to someone you lead (or to yourself).' using errcode = '42501';
    end if;
    if coalesce(x ->> 'priority', 'MEDIUM') not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT')
       or coalesce(x ->> 'status', 'PENDING') not in ('PENDING', 'IN_PROGRESS', 'DONE', 'BLOCKED', 'CANCELLED') then
      raise exception 'VALIDATION_ERROR: Unknown priority or status of an action item.' using errcode = 'P0001';
    end if;
    if nullif(x ->> 'decisionKey', '') is not null and not exists (select 1 from jsonb_array_elements(v_dec) d where d ->> 'key' = x ->> 'decisionKey') then
      raise exception 'VALIDATION_ERROR: An action item is linked to a decision that is not in this summary.' using errcode = 'P0001';
    end if;
  end loop;
  for x in select e from jsonb_array_elements(v_blk) e loop
    if length(btrim(coalesce(x ->> 'description', ''))) not between 2 and 2000 then
      raise exception 'VALIDATION_ERROR: Describe each blocker (2 to 2000 characters).' using errcode = 'P0001';
    end if;
    if coalesce(x ->> 'category', 'OTHER') not in ('PENDING_APPROVAL', 'RESOURCE', 'OPERATIONAL', 'CUSTOMER_ESCALATION', 'DEPENDENCY', 'CEO_DECISION', 'OTHER') then
      raise exception 'VALIDATION_ERROR: Unknown blocker type.' using errcode = 'P0001';
    end if;
  end loop;

  -- new assignees (to tell them once the summary is submitted)
  select coalesce(array_agg(distinct (e ->> 'assigneeId')::uuid), '{}') into v_new_assignees
    from jsonb_array_elements(v_act) e
   where not exists (select 1 from public.meeting_summary_actions a where a.summary_id = s.id and a.client_key = (e ->> 'key')::uuid
                       and a.assignee_id = (e ->> 'assigneeId')::uuid and s.revision_no > 0);

  -- write the items: keep the ones still listed (by key), drop the rest
  delete from public.meeting_summary_decisions d where d.summary_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_dec) e where (e ->> 'key')::uuid = d.client_key);
  delete from public.meeting_summary_actions a where a.summary_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_act) e where (e ->> 'key')::uuid = a.client_key);
  delete from public.meeting_summary_blockers b where b.summary_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_blk) e where (e ->> 'key')::uuid = b.client_key);
  i := 0;
  for x in select e from jsonb_array_elements(v_dec) e loop
    i := i + 1;
    insert into public.meeting_summary_decisions as d (summary_id, client_key, position, title, description, department_id, team_id, decided_by, status)
    values (s.id, (x ->> 'key')::uuid, i, btrim(x ->> 'title'), nullif(btrim(coalesce(x ->> 'description', '')), ''),
            nullif(x ->> 'departmentId', '')::uuid, nullif(x ->> 'teamId', '')::uuid, coalesce(nullif(x ->> 'decidedBy', '')::uuid, v_writer),
            coalesce(x ->> 'status', 'APPROVED'))
    on conflict (summary_id, client_key) do update
      set position = excluded.position, title = excluded.title, description = excluded.description, department_id = excluded.department_id,
          team_id = excluded.team_id, decided_by = excluded.decided_by, status = excluded.status, updated_at = now();
  end loop;
  i := 0;
  for x in select e from jsonb_array_elements(v_act) e loop
    i := i + 1;
    insert into public.meeting_summary_actions as a (summary_id, client_key, position, title, description, assignee_id, due_date, priority, status,
      decision_key, completed_at, updated_by)
    values (s.id, (x ->> 'key')::uuid, i, btrim(x ->> 'title'), nullif(btrim(coalesce(x ->> 'description', '')), ''),
            (x ->> 'assigneeId')::uuid, nullif(x ->> 'dueDate', '')::date, coalesce(x ->> 'priority', 'MEDIUM'), coalesce(x ->> 'status', 'PENDING'),
            nullif(x ->> 'decisionKey', '')::uuid, case when x ->> 'status' = 'DONE' then now() end, me.id)
    on conflict (summary_id, client_key) do update
      set position = excluded.position, title = excluded.title, description = excluded.description, assignee_id = excluded.assignee_id,
          due_date = excluded.due_date, priority = excluded.priority, status = excluded.status, decision_key = excluded.decision_key,
          completed_at = case when excluded.status = 'DONE' then coalesce(a.completed_at, now()) end,
          updated_by = me.id, updated_at = now();
  end loop;
  i := 0;
  for x in select e from jsonb_array_elements(v_blk) e loop
    i := i + 1;
    insert into public.meeting_summary_blockers as b (summary_id, client_key, position, category, description, needs_ceo_attention)
    values (s.id, (x ->> 'key')::uuid, i, coalesce(x ->> 'category', 'OTHER'), btrim(x ->> 'description'),
            coalesce((x ->> 'needsCeoAttention')::boolean, false))
    on conflict (summary_id, client_key) do update
      set position = excluded.position, category = excluded.category, description = excluded.description,
          needs_ceo_attention = excluded.needs_ceo_attention, updated_at = now();
  end loop;

  v_kind := case when not p_submit then 'DRAFT' when v_done then 'REVISED' else 'SUBMITTED' end;
  update public.meeting_summaries
     set purpose_note = v_purpose, executive_summary = v_exec, discussion_points = v_points, no_decisions = v_no_dec, no_blockers = v_no_block,
         next_steps = v_next, follow_up_required = v_fu_required, follow_up_date = case when v_fu_required then v_fu_date end,
         follow_up_outcome = case when v_fu_required then v_fu_outcome end,
         status = v_kind,
         drafted_by = case when p_submit then drafted_by else me.id end,
         submitted_by = case when p_submit then me.id else submitted_by end,
         submitted_at = case when p_submit then now() else submitted_at end,
         first_submitted_at = case when p_submit then coalesce(first_submitted_at, now()) else first_submitted_at end,
         revision_no = case when p_submit then revision_no + 1 else revision_no end,
         version = version + 1, updated_at = now()
   where id = s.id returning * into s;

  if not p_submit then
    perform private.mms_event(s.id, 'DRAFT_SAVED');
    return private.mms_detail(m, me.id);
  end if;

  insert into public.meeting_summary_revisions (summary_id, revision_no, kind, change_note, snapshot, actor_id)
  values (s.id, s.revision_no, v_kind, v_note, private.mms_content(s) || jsonb_build_object(
            'submittedBy', me.full_name, 'submittedAt', s.submitted_at,
            'attended', (select coalesce(jsonb_agg(p2.full_name order by p2.full_name), '[]'::jsonb) from public.profiles p2 where p2.id = any (v_att))),
          me.id);
  -- the meeting is complete with its summary (same effect as mtg_complete)
  if m.status = 'SCHEDULED' then
    update public.meetings set status = 'COMPLETED', google_sync_status = 'SKIPPED' where id = m.id returning * into m;
    perform private.mtg_event(m.id, 'COMPLETED', 'Completed with its summary.');
  end if;
  perform private.mms_event(s.id, v_kind, v_note, jsonb_build_object('revision', s.revision_no));
  perform private.write_audit('MEETING_SUMMARY_' || v_kind, 'meeting', m.id, me.department_id, me.team_id,
    jsonb_build_object('revision', s.revision_no, 'decisions', jsonb_array_length(v_dec), 'actions', jsonb_array_length(v_act),
      'blockers', jsonb_array_length(v_blk), 'note', v_note));
  -- the CEO: a new report, or one that changed
  for r in select p2.id from public.profiles p2 where p2.role = 'SUPER_ADMIN' and p2.status = 'ACTIVE' loop
    perform private.notify_once(r.id, 'MEETING_SUMMARY_' || v_kind,
      case when v_kind = 'REVISED' then 'Meeting report revised: ' else 'Meeting report: ' end || m.title,
      coalesce(me.full_name, 'A leader') || case when v_kind = 'REVISED' then ' amended the report (revision ' || s.revision_no || ')'
        || coalesce(': ' || v_note, '') || '.' else ' submitted the summary: ' || jsonb_array_length(v_dec) || ' decision(s), '
        || jsonb_array_length(v_act) || ' action item(s), ' || jsonb_array_length(v_blk) || ' blocker(s).' end,
      'meeting_summary', m.id, jsonb_build_object('meetingId', m.id, 'revision', s.revision_no), 'normal');
  end loop;
  -- the people given work
  for r in select distinct a.assignee_id, a.title from public.meeting_summary_actions a
            where a.summary_id = s.id and a.assignee_id = any (v_new_assignees) and a.status not in ('DONE', 'CANCELLED') loop
    perform private.notify_once(r.assignee_id, 'MEETING_ACTION_ASSIGNED', 'Action item from ' || m.title,
      r.title, 'meeting_summary', m.id, jsonb_build_object('meetingId', m.id), 'normal');
  end loop;
  return private.mms_detail(m, me.id);
end $$;
revoke all on function public.mms_save(uuid, jsonb, boolean, integer, text) from public, anon;
grant execute on function public.mms_save(uuid, jsonb, boolean, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Reminders: for a Meeting with the Managing Director they go to the requester, not the Super Admin
-- ---------------------------------------------------------------------------
create or replace function public.mms_sweep()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_pending integer := 0;
  v_overdue integer := 0;
  v_owner integer := 0;
  x uuid;
begin
  for r in select s, m from public.meeting_summaries s join public.meetings m on m.id = s.meeting_id
            where private.mms_eligible(m) and m.status in ('SCHEDULED', 'COMPLETED') and m.ends_at <= now() and not s.is_historical
              and s.status in ('PENDING', 'DRAFT')
            order by m.ends_at limit 500 loop
    -- the meeting ended: the organiser confirms who attended (once)
    if (r.s).attendance_confirmed_at is null and (r.s).pending_notified_at is null then
      foreach x in array case when (r.m).kind = 'CEO_MEETING' then array[(r.m).created_by] else array[(r.m).host_id, (r.m).created_by] end loop
        if x is not null and exists (select 1 from public.profiles p where p.id = x and p.status = 'ACTIVE') then
          perform private.notify_once(x, 'MEETING_SUMMARY_ATTENDANCE', 'Meeting ended: ' || (r.m).title,
            'Confirm who attended so the responsible leader can submit the summary.', 'meeting', (r.m).id,
            jsonb_build_object('meetingId', (r.m).id, 'summary', true), 'normal');
        end if;
      end loop;
      update public.meeting_summaries set pending_notified_at = now() where id = (r.s).id;
      v_pending := v_pending + 1;
    end if;
    -- a leader named but not yet told
    if (r.s).owner_id is not null and (r.s).owner_notified_id is distinct from (r.s).owner_id then
      perform private.mms_notify_owner(r.s, r.m);
      v_owner := v_owner + 1;
    end if;
    -- overdue: the leader (or, without one, the organiser) is told once
    if private.mms_overdue(r.s, r.m) and (r.s).overdue_notified_at is null then
      foreach x in array case when (r.s).owner_id is not null then array[(r.s).owner_id] when (r.m).kind = 'CEO_MEETING' then array[(r.m).created_by] else array[(r.m).host_id, (r.m).created_by] end loop
        if x is not null then
          perform private.notify_once(x, 'MEETING_SUMMARY_OVERDUE', 'Summary overdue: ' || (r.m).title,
            'The summary of this meeting (' || private.mtg_when((r.m).starts_at, (r.m).timezone) || ') was due '
              || to_char(private.mms_due_at(r.m) at time zone coalesce(nullif((r.m).timezone, ''), 'Asia/Kolkata'), 'DD Mon HH24:MI') || '.',
            'meeting', (r.m).id, jsonb_build_object('meetingId', (r.m).id, 'summary', true), 'urgent');
        end if;
      end loop;
      update public.meeting_summaries set overdue_notified_at = now() where id = (r.s).id;
      perform private.mms_event((r.s).id, 'OVERDUE');
      v_overdue := v_overdue + 1;
    end if;
  end loop;
  return jsonb_build_object('attendanceRequests', v_pending, 'ownersTold', v_owner, 'overdue', v_overdue);
end $$;
revoke all on function public.mms_sweep() from public, anon, authenticated;
grant execute on function public.mms_sweep() to service_role;

-- ---------------------------------------------------------------------------
-- 6. Completing: submitting the summary completes the meeting; the Super Admin may still mark a Managing Director meeting done
-- ---------------------------------------------------------------------------
create or replace function public.mtg_complete(p_id uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.mtg_me();
  m public.meetings := private.mtg_for_update(p_id, null);
begin
  if not private.mtg_can_view(m, me.id) then
    raise exception 'NOT_FOUND: Meeting not found.' using errcode = 'P0002';
  end if;
  if m.source_type is not null or not private.mtg_can_manage(m, me.id) then
    raise exception 'FORBIDDEN: Only the host or the person who booked the meeting can mark it done.' using errcode = '42501';
  end if;
  if m.status <> 'SCHEDULED' or m.starts_at > now() then
    raise exception 'CONFLICT: Only a scheduled meeting that has started can be marked done.' using errcode = 'P0001';
  end if;
  if m.kind = 'MEETING' and private.mms_eligible(m) and exists (select 1 from public.meeting_summaries s
                                          where s.meeting_id = m.id and not s.is_historical
                                            and s.status not in ('SUBMITTED', 'REVISION_REQUESTED', 'REVISED')) then
    raise exception 'CONFLICT: This team meeting is completed when its summary is submitted. Confirm who attended, then the responsible leader submits the summary.'
      using errcode = 'P0001';
  end if;
  update public.meetings set status = 'COMPLETED', google_sync_status = 'SKIPPED' where id = m.id returning * into m;
  perform private.mtg_event(m.id, 'COMPLETED', nullif(btrim(coalesce(p_note, '')), ''));
  return private.mtg_json(m, me.id);
end $$;
revoke all on function public.mtg_complete(uuid, text) from public, anon;
grant execute on function public.mtg_complete(uuid, text) to authenticated;

create or replace function private.tg_meetings_ceo_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or private.mtg_is_ceo(v_uid) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.kind = 'CEO_MEETING' and private.mtg_host_is_sa(new.host_id) and new.status not in ('REQUESTED', 'PENDING_AVAILABILITY') then
      raise exception 'FORBIDDEN: Only the Super Admin (CEO) can schedule a meeting with the CEO. Send a request instead.' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.kind = 'CEO_MEETING' and private.mtg_host_is_sa(old.host_id)
     and (new.status is distinct from old.status or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
          or new.decided_by is distinct from old.decided_by) then
    if not (
         -- withdraw a pending request
         (old.created_by = v_uid and old.status in ('REQUESTED', 'PROPOSED', 'PENDING_AVAILABILITY') and new.status = 'CANCELLED')
         -- ask for another time: the meeting goes back to "requested"; nobody's decision is touched
         or (old.created_by = v_uid and old.status in ('REQUESTED', 'PROPOSED', 'SCHEDULED') and new.status = 'REQUESTED'
             and new.decided_by is not distinct from old.decided_by)
         -- answer the time the CEO proposed
         or (old.created_by = v_uid and old.status = 'PROPOSED' and new.status in ('SCHEDULED', 'DECLINED')
             and new.decided_by is not distinct from old.decided_by)
         -- the requester submits the meeting summary, which completes the started meeting (nothing else changes)
         or (old.created_by = v_uid and old.status = 'SCHEDULED' and new.status = 'COMPLETED' and old.starts_at <= now()
             and new.starts_at is not distinct from old.starts_at and new.ends_at is not distinct from old.ends_at
             and new.decided_by is not distinct from old.decided_by)) then
      raise exception 'FORBIDDEN: Only the Super Admin (CEO) can approve, reject, reschedule or cancel a meeting with the CEO.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.tg_meetings_ceo_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Managing Director meetings already scheduled or held since summaries started get their (pending) summary row
-- ---------------------------------------------------------------------------
do $$
declare
  m public.meetings;
begin
  for m in select * from public.meetings x
            where x.kind = 'CEO_MEETING' and private.mms_eligible(x) and x.status in ('SCHEDULED', 'COMPLETED', 'REQUESTED', 'PROPOSED', 'PENDING_AVAILABILITY')
              and x.ends_at >= (select s.active_from from public.meeting_summary_settings s where s.id)
              and not exists (select 1 from public.meeting_summaries y where y.meeting_id = x.id) loop
    perform private.mms_ensure(m);
  end loop;
end $$;
