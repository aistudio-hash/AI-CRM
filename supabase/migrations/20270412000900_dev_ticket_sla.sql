-- =============================================================================
-- Developer tickets: response targets and their escalation (Phase 3c of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §12.4, D6)
--
--  * dev_bug_sla_targets: per priority (Urgent is the brief's "Critical") and for feature requests, the reply target in working minutes
--    (15 minutes, 1 working hour, 4 working hours, 1 working day, 2 working days), an optional resolution target (empty: D6 leaves it
--    for later) and when the Managing Director is told (twice the reply target to start with).
--  * dev_bug_sla_settings: the hours that count (10:00 to 19:00 India time on working days, D6: private.office_working_day), whether
--    Urgent tickets count on other days too, and whether escalation runs. Only tickets raised after it was switched on are measured,
--    so the first run does not flood the team with every old open ticket.
--  * Measured from the ticket's history, no clock table: acknowledged (the first thing the team did), first reply (a reply to the
--    reporter or a status change), investigation (the first progress update), resolved; time in Needs information is time waiting for
--    the reporter, not counted against the resolution target. private.dev_bug_sla computes it for the tickets shown only.
--  * dev_bug_sla_run (the reminders' 5-minute run, service role): a ticket past its reply target is escalated to the developer-team
--    lead(s) and the ticket's primary contact, once; past the escalation time, the Managing Director is told how many (a count, never
--    a title or reference: D8), once per ticket.
--  * The Managing Director edits the targets and hours (audited); developers read them; the Managing Director reads counts only.
-- The code works before this migration runs (the functions are missing: nothing new is shown) and the migration with the old code.
-- Safe to run twice.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Targets and hours
-- ---------------------------------------------------------------------------
create table if not exists public.dev_bug_sla_targets (
  target_key text primary key check (target_key in ('URGENT', 'HIGH', 'MEDIUM', 'LOW', 'FEATURE_REQUEST')),
  response_minutes integer not null check (response_minutes between 1 and 43200),
  resolution_minutes integer check (resolution_minutes is null or resolution_minutes between 1 and 525600),
  escalate_after_minutes integer check (escalate_after_minutes is null or escalate_after_minutes between 1 and 43200),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.dev_bug_sla_targets enable row level security;
revoke all on public.dev_bug_sla_targets from public, anon, authenticated;
-- a working day is 9 hours (10:00 to 19:00): Low 1 working day = 540 minutes, a feature request 2 working days = 1080
insert into public.dev_bug_sla_targets (target_key, response_minutes, escalate_after_minutes)
select v.k, v.r, v.e from (values ('URGENT', 15, 30), ('HIGH', 60, 120), ('MEDIUM', 240, 480), ('LOW', 540, 1080), ('FEATURE_REQUEST', 1080, 2160)) v (k, r, e)
on conflict (target_key) do nothing;

create table if not exists public.dev_bug_sla_settings (
  id boolean primary key default true check (id),
  coverage_start time not null default time '10:00',
  coverage_end time not null default time '19:00',
  urgent_all_days boolean not null default false,
  enabled boolean not null default true,
  started_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint dev_bug_sla_settings_hours_check check (coverage_end >= coverage_start + interval '1 hour')
);
alter table public.dev_bug_sla_settings enable row level security;
revoke all on public.dev_bug_sla_settings from public, anon, authenticated;
insert into public.dev_bug_sla_settings (id) values (true) on conflict (id) do nothing;

-- once per ticket and threshold (RESPONSE: the reply target passed; ESCALATE: the Managing Director was told)
create table if not exists public.dev_bug_sla_escalations (
  bug_id uuid not null references public.dev_bugs (id) on delete cascade,
  threshold text not null check (threshold in ('RESPONSE', 'ESCALATE')),
  escalated_at timestamptz not null default now(),
  primary key (bug_id, threshold)
);
alter table public.dev_bug_sla_escalations enable row level security;
revoke all on public.dev_bug_sla_escalations from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The clock
-- ---------------------------------------------------------------------------
-- working minutes between two moments: the covered hours of each working day (India time), or of every day for Urgent tickets when the
-- Managing Director says so. At most the last 400 days are looked at (one row per day), so an old ticket costs no more than that.
create or replace function private.dev_bug_working_minutes(p_from timestamptz, p_to timestamptz, p_all_days boolean default false)
returns integer language sql stable security definer set search_path = '' as $$
  with s as (select coalesce((select coverage_start from public.dev_bug_sla_settings where id), time '10:00') cs,
                    coalesce((select coverage_end from public.dev_bug_sla_settings where id), time '19:00') ce),
       r as (select greatest(p_from, p_to - interval '400 days') f, p_to t)
  select coalesce(floor(sum(greatest(0, extract(epoch from least(r.t, (g.d + s.ce) at time zone 'Asia/Kolkata')
                                                          - greatest(r.f, (g.d + s.cs) at time zone 'Asia/Kolkata')))) / 60), 0)::integer
    from s, r, generate_series((r.f at time zone 'Asia/Kolkata')::date, (r.t at time zone 'Asia/Kolkata')::date, interval '1 day') x (day),
         lateral (select x.day::date as d) g
   where p_from is not null and p_to is not null and r.t > r.f and (coalesce(p_all_days, false) or private.office_working_day(g.d))
$$;
revoke all on function private.dev_bug_working_minutes(timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- DUE, DUE_SOON (three quarters gone), OVERDUE while it runs; MET or MISSED once it stopped; NONE when nothing is measured
create or replace function private.dev_bug_sla_state(p_minutes integer, p_target integer, p_running boolean)
returns text language sql immutable set search_path = '' as $$
  select case when p_target is null or p_minutes is null then 'NONE'
              when not p_running then case when p_minutes <= p_target then 'MET' else 'MISSED' end
              when p_minutes > p_target then 'OVERDUE'
              when p_minutes * 4 >= p_target * 3 then 'DUE_SOON'
              else 'DUE' end
$$;
revoke all on function private.dev_bug_sla_state(integer, integer, boolean) from public, anon, authenticated;

-- A ticket's measures; null for a ticket raised before the targets were switched on. p_full = false: the reply clock only (the lists).
-- What the team did is read from the history after the ticket was raised (what happened with the submission, such as the automatic
-- assignment, is not a reply), by someone other than the reporter (their own follow-ups never stop the clock).
create or replace function private.dev_bug_sla(b public.dev_bugs, p_now timestamptz default now(), p_full boolean default true)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text := case when b.category = 'FEATURE_REQUEST' then 'FEATURE_REQUEST' else b.priority end;
  t public.dev_bug_sla_targets;
  s public.dev_bug_sla_settings;
  v_all boolean;
  v_open boolean := b.status in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO');
  v_ack timestamptz;
  v_reply timestamptz;
  v_inv timestamptz;
  v_reply_min integer;
  v_wait integer := 0;
  v_end timestamptz;
  v_res_min integer;
begin
  select * into s from public.dev_bug_sla_settings where id;
  select * into t from public.dev_bug_sla_targets where target_key = v_key;
  if s.id is null or t.target_key is null or b.created_at < s.started_at then
    return null;
  end if;
  v_all := v_key = 'URGENT' and s.urgent_all_days;
  select min(e.created_at),
         min(e.created_at) filter (where e.kind = 'STATUS' or (e.kind = 'MESSAGE' and e.data ->> 'from' = 'DEVELOPER')),
         min(e.created_at) filter (where e.kind = 'PROGRESS')
    into v_ack, v_reply, v_inv
    from public.dev_bug_events e
   where e.bug_id = b.id and e.created_at > b.created_at and e.created_at <= p_now and e.actor_id is distinct from b.reporter_id
     and e.kind not in ('SUBMITTED', 'TASKS_DONE') and not (e.kind = 'MESSAGE' and e.data ->> 'from' is distinct from 'DEVELOPER');
  v_reply_min := private.dev_bug_working_minutes(b.created_at, coalesce(v_reply, p_now), v_all);
  if not p_full then
    return jsonb_build_object('targetKey', v_key, 'responseTargetMinutes', t.response_minutes, 'responseMinutes', v_reply_min,
      'responseState', case when v_reply is null and not v_open then 'NONE' else private.dev_bug_sla_state(v_reply_min, t.response_minutes, v_reply is null) end);
  end if;
  -- waiting for the reporter: each stretch in Needs information, up to the next status change (or now)
  select coalesce(sum(private.dev_bug_working_minutes(w.f, coalesce(w.t, p_now), v_all)), 0)::integer into v_wait
    from (select e.created_at f, e.data ->> 'to' st, lead(e.created_at) over (order by e.id) t
            from public.dev_bug_events e where e.bug_id = b.id and e.kind = 'STATUS' and e.created_at <= p_now) w
   where w.st = 'NEEDS_INFO';
  v_end := case when b.status in ('RESOLVED', 'CLOSED') then coalesce(b.resolved_at, b.updated_at) when v_open then p_now end;
  if t.resolution_minutes is not null and v_end is not null then
    v_res_min := greatest(private.dev_bug_working_minutes(b.created_at, v_end, v_all) - v_wait, 0);
  end if;
  return jsonb_build_object(
    'targetKey', v_key, 'responseTargetMinutes', t.response_minutes, 'responseMinutes', v_reply_min,
    'responseState', case when v_reply is null and not v_open then 'NONE' else private.dev_bug_sla_state(v_reply_min, t.response_minutes, v_reply is null) end,
    'resolutionTargetMinutes', t.resolution_minutes, 'resolutionMinutes', v_res_min,
    'resolutionState', private.dev_bug_sla_state(v_res_min, t.resolution_minutes, v_open),
    'acknowledgedAt', v_ack, 'acknowledgeMinutes', case when v_ack is not null then private.dev_bug_working_minutes(b.created_at, v_ack, v_all) end,
    'firstResponseAt', v_reply,
    'investigationAt', v_inv, 'investigationMinutes', case when v_inv is not null then private.dev_bug_working_minutes(b.created_at, v_inv, v_all) end,
    'resolvedAt', b.resolved_at, 'waitingMinutes', v_wait,
    'escalated', exists (select 1 from public.dev_bug_sla_escalations x where x.bug_id = b.id and x.threshold = 'RESPONSE'),
    'coverage', jsonb_build_object('start', to_char(s.coverage_start, 'HH24:MI'), 'end', to_char(s.coverage_end, 'HH24:MI'), 'allDays', v_all));
end $$;
revoke all on function private.dev_bug_sla(public.dev_bugs, timestamptz, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. What the ticket shows (20270412000800's details and row, plus the clock)
-- ---------------------------------------------------------------------------
create or replace function private.dev_bug_details_json(b public.dev_bugs, p_dev boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'projectId', b.project_id, 'projectName', (select p.name from public.ai_studio_projects p where p.id = b.project_id),
    'module', b.module, 'affectedUrl', b.affected_url, 'expectedBehaviour', b.expected_behaviour, 'actualBehaviour', b.actual_behaviour,
    'businessImpact', b.business_impact, 'device', b.device, 'browser', b.browser, 'os', b.os, 'environment', b.environment, 'extraNotes', b.extra_notes,
    'reopenCount', b.reopen_count,
    'duplicateOf', (select jsonb_build_object('id', case when p_dev then o.id end, 'reference', o.reference, 'status', o.status)
                      from public.dev_bugs o where o.id = b.duplicate_of),
    'triagedAt', case when p_dev then b.triaged_at end,
    'triagedByName', case when p_dev then (select full_name from public.profiles where id = b.triaged_by) end,
    'duplicates', case when p_dev then coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'reference', d.reference, 'title', d.title) order by d.created_at)
                                                   from public.dev_bugs d where d.duplicate_of = b.id), '[]'::jsonb) else '[]'::jsonb end,
    -- 20270412000800
    'work', private.dev_bug_work(b.id),
    'tasks', case when p_dev then coalesce((
               select jsonb_agg(jsonb_build_object(
                        'taskId', t.id, 'taskKey', t.task_key, 'status', t.status, 'devStage', t.dev_stage, 'progress', t.progress,
                        'canOpen', private.ai_studio_on_task(t),
                        'title', case when private.ai_studio_on_task(t) then t.title end,
                        'assigneeName', case when private.ai_studio_on_task(t) then (select full_name from public.profiles where id = t.assignee_id) end,
                        'projectName', (select name from public.ai_studio_projects where id = t.project_id),
                        'linkedByName', (select full_name from public.profiles where id = l.linked_by), 'linkedAt', l.linked_at, 'note', l.note,
                        'canUnlink', l.linked_by = auth.uid() or private.is_bug_lead(auth.uid()) or private.ai_studio_can_edit_task(t))
                      order by l.linked_at)
                 from public.dev_bug_task_links l join public.ai_studio_tasks t on t.id = l.task_id where l.bug_id = b.id), '[]'::jsonb) end,
    'canLinkTask', case when p_dev then b.status not in ('CLOSED', 'REJECTED', 'DUPLICATE') end,
    -- giving a task is AI Studio's rule (ai_studio_task_create checks it again)
    'canCreateTask', case when p_dev then b.status not in ('CLOSED', 'REJECTED', 'DUPLICATE')
                                          and coalesce(private.ai_studio_role(auth.uid()), '') in ('ADMIN', 'HEAD', 'LEAD') end,
    -- 20270412000900: the response clock and the other measures, for the team only
    'sla', case when p_dev then private.dev_bug_sla(b, now(), true) end)
$$;
revoke all on function private.dev_bug_details_json(public.dev_bugs, boolean) from public, anon, authenticated;
create or replace function private.dev_bug_row(b public.dev_bugs)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'reference', b.reference, 'title', b.title, 'status', b.status, 'progress', b.progress, 'reporterName', b.reporter_name,
    'department', b.department_name, 'designation', b.designation, 'assigneeId', b.assigned_to,
    'assigneeName', (select full_name from public.profiles where id = b.assigned_to), 'assignmentStatus', b.assignment_status,
    'assignedByName', (select full_name from public.profiles where id = b.assigned_by), 'assignedAt', b.assigned_at,
    'category', b.category, 'priority', b.priority, 'source', b.source,
    'sourceIssueReference', (select i.issue_reference from public.employee_issues i where i.id = b.source_issue_id),
    'affectedDepartment', b.affected_department_name, 'affectedEmployee', b.affected_employee_name,
    'attachmentCount', (select count(*) from public.employee_issue_attachments a
                         where a.status = 'READY' and (a.bug_id = b.id or (b.source_issue_id is not null and a.issue_id = b.source_issue_id))),
    'lastMessage', (select jsonb_build_object('from', e.data ->> 'from', 'note', left(e.note, 300), 'by', (select full_name from public.profiles where id = e.actor_id), 'at', e.created_at)
                      from public.dev_bug_events e where e.bug_id = b.id and e.kind = 'MESSAGE' order by e.id desc limit 1),
    'contributors', (select coalesce(jsonb_agg(c ->> 'name'), '[]'::jsonb) from jsonb_array_elements(private.dev_bug_contributors(b.id)) c),
    'lastUpdateAt', b.last_update_at, 'lastUpdateBy', (select full_name from public.profiles where id = b.last_update_by),
    'createdAt', b.created_at, 'updatedAt', b.updated_at, 'resolvedAt', b.resolved_at,
    -- 20270412000700
    'projectName', (select p.name from public.ai_studio_projects p where p.id = b.project_id), 'businessImpact', b.business_impact,
    'environment', b.environment, 'triaged', b.triaged_at is not null, 'reopenCount', b.reopen_count,
    'duplicateOfReference', (select o.reference from public.dev_bugs o where o.id = b.duplicate_of),
    -- 20270412000800 (an index lookup per row of the page shown)
    'work', private.dev_bug_work(b.id),
    -- 20270412000900: the response clock, for developers only (the reporter's list uses this row too); computed for the page shown
    'sla', case when private.is_developer(auth.uid()) then private.dev_bug_sla(b, now(), false) end)
$$;
revoke all on function private.dev_bug_row(public.dev_bugs) from public, anon, authenticated;
-- ---------------------------------------------------------------------------
-- 4. Counts (the Managing Director's view: numbers only, D8)
-- ---------------------------------------------------------------------------
-- open tickets, Urgent ones, not triaged, past their reply target and still without a reply, and of those, escalated to the
-- Managing Director. "Past the target" is what the 5-minute run recorded (no clock is computed for every open ticket here).
create or replace function private.dev_bug_sla_summary()
returns jsonb language sql stable security definer set search_path = '' as $$
  with o as (select b.* from public.dev_bugs b where b.status in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO')),
       late as (select x.bug_id, bool_or(x.threshold = 'ESCALATE') escalated
                  from public.dev_bug_sla_escalations x join o on o.id = x.bug_id
                 where not exists (select 1 from public.dev_bug_events e
                                    where e.bug_id = o.id and e.created_at > o.created_at and e.actor_id is distinct from o.reporter_id
                                      and (e.kind = 'STATUS' or (e.kind = 'MESSAGE' and e.data ->> 'from' = 'DEVELOPER')))
                 group by x.bug_id)
  select jsonb_build_object(
    'open', (select count(*) from o),
    'urgent', (select count(*) from o where o.priority = 'URGENT'),
    'untriaged', (select count(*) from o where o.triaged_at is null and o.status in ('PENDING', 'UNDER_REVIEW')),
    'pastReplyTarget', (select count(*) from late),
    'escalated', (select count(*) from late where late.escalated))
$$;
revoke all on function private.dev_bug_sla_summary() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Settings: developers and the Managing Director read them; the Managing Director changes them
-- ---------------------------------------------------------------------------
-- null to anyone else (the AI Studio page shows the card only when there is something to show)
create or replace function public.bug_sla_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_md boolean := private.is_super_admin();
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not (v_md or private.is_developer(auth.uid())) then
    return null;
  end if;
  return (select jsonb_build_object(
      'coverageStart', to_char(s.coverage_start, 'HH24:MI'), 'coverageEnd', to_char(s.coverage_end, 'HH24:MI'),
      'urgentAllDays', s.urgent_all_days, 'enabled', s.enabled, 'startedAt', s.started_at,
      'updatedAt', s.updated_at, 'updatedByName', (select full_name from public.profiles where id = s.updated_by),
      'canEdit', v_md,
      'targets', (select jsonb_agg(jsonb_build_object('targetKey', t.target_key, 'responseMinutes', t.response_minutes,
                                                      'resolutionMinutes', t.resolution_minutes, 'escalateAfterMinutes', t.escalate_after_minutes)
                                   order by array_position(array['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'FEATURE_REQUEST'], t.target_key))
                    from public.dev_bug_sla_targets t),
      'summary', private.dev_bug_sla_summary())
    from public.dev_bug_sla_settings s where s.id);
end $$;
revoke all on function public.bug_sla_settings() from public, anon;
grant execute on function public.bug_sla_settings() to authenticated;

-- a whole number of minutes in a range, or null when p_optional and the value is null / absent
create or replace function private.dev_bug_sla_minutes(p jsonb, p_label text, p_max integer, p_optional boolean)
returns integer language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then
    if p_optional then return null; end if;
    raise exception 'VALIDATION_ERROR: Enter the % in minutes.', p_label using errcode = '22023';
  end if;
  if jsonb_typeof(p) <> 'number' or (p #>> '{}')::numeric <> trunc((p #>> '{}')::numeric) or (p #>> '{}')::numeric < 1 or (p #>> '{}')::numeric > p_max then
    raise exception 'VALIDATION_ERROR: The % must be a whole number of minutes from 1 to %.', p_label, p_max using errcode = '22023';
  end if;
  return (p #>> '{}')::integer;
end $$;
revoke all on function private.dev_bug_sla_minutes(jsonb, text, integer, boolean) from public, anon, authenticated;

-- p: { coverageStart?, coverageEnd? ('HH:MM'), urgentAllDays?, enabled?, targets?: [{ targetKey, responseMinutes, resolutionMinutes?, escalateAfterMinutes? }] }
-- Only what is sent changes. Switching escalation back on measures tickets raised from then on.
create or replace function public.bug_sla_settings_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.dev_bug_sla_settings;
  v_before jsonb;
  v_start time;
  v_end time;
  v_item jsonb;
  v_key text;
  v_resp integer;
  v_res integer;
  v_esc integer;
  v_seen text[] := '{}';
begin
  perform private.require_super_admin();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION_ERROR: Send the settings to save.' using errcode = '22023';
  end if;
  select * into s from public.dev_bug_sla_settings where id for update;
  v_before := jsonb_build_object('coverageStart', to_char(s.coverage_start, 'HH24:MI'), 'coverageEnd', to_char(s.coverage_end, 'HH24:MI'),
    'urgentAllDays', s.urgent_all_days, 'enabled', s.enabled,
    'targets', (select jsonb_object_agg(t.target_key, jsonb_build_object('response', t.response_minutes, 'resolution', t.resolution_minutes, 'escalateAfter', t.escalate_after_minutes))
                  from public.dev_bug_sla_targets t));
  foreach v_key in array array['coverageStart', 'coverageEnd'] loop
    if p ? v_key and (jsonb_typeof(p -> v_key) <> 'string' or (p ->> v_key) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
      raise exception 'VALIDATION_ERROR: Enter the hours as HH:MM, for example 10:00.' using errcode = '22023';
    end if;
  end loop;
  v_start := coalesce((p ->> 'coverageStart')::time, s.coverage_start);
  v_end := coalesce((p ->> 'coverageEnd')::time, s.coverage_end);
  if v_end < v_start + interval '1 hour' then
    raise exception 'VALIDATION_ERROR: The working hours must end at least an hour after they start.' using errcode = '22023';
  end if;
  foreach v_key in array array['urgentAllDays', 'enabled'] loop
    if p ? v_key and jsonb_typeof(p -> v_key) <> 'boolean' then
      raise exception 'VALIDATION_ERROR: Choose yes or no.' using errcode = '22023';
    end if;
  end loop;
  if p ? 'targets' and (jsonb_typeof(p -> 'targets') <> 'array' or jsonb_array_length(p -> 'targets') > 5) then
    raise exception 'VALIDATION_ERROR: Send the targets as a list.' using errcode = '22023';
  end if;
  for v_item in select x from jsonb_array_elements(coalesce(p -> 'targets', '[]'::jsonb)) x loop
    v_key := v_item ->> 'targetKey';
    if jsonb_typeof(v_item) <> 'object' or v_key is null or v_key not in ('URGENT', 'HIGH', 'MEDIUM', 'LOW', 'FEATURE_REQUEST') or v_key = any (v_seen) then
      raise exception 'VALIDATION_ERROR: Choose the priority each target is for, once.' using errcode = '22023';
    end if;
    v_seen := v_seen || v_key;
    v_resp := private.dev_bug_sla_minutes(v_item -> 'responseMinutes', 'reply target', 43200, false);
    v_res := private.dev_bug_sla_minutes(v_item -> 'resolutionMinutes', 'resolution target', 525600, true);
    v_esc := private.dev_bug_sla_minutes(v_item -> 'escalateAfterMinutes', 'escalation time', 43200, true);
    if v_esc is not null and v_esc < v_resp then
      raise exception 'VALIDATION_ERROR: The Managing Director is told after the reply target has passed: the escalation time cannot be shorter than it.' using errcode = '22023';
    end if;
    if v_res is not null and v_res < v_resp then
      raise exception 'VALIDATION_ERROR: The resolution target cannot be shorter than the reply target.' using errcode = '22023';
    end if;
    update public.dev_bug_sla_targets set response_minutes = v_resp, resolution_minutes = v_res, escalate_after_minutes = v_esc,
           updated_by = auth.uid(), updated_at = now()
     where target_key = v_key;
  end loop;
  update public.dev_bug_sla_settings set coverage_start = v_start, coverage_end = v_end,
         urgent_all_days = coalesce((p ->> 'urgentAllDays')::boolean, urgent_all_days),
         enabled = coalesce((p ->> 'enabled')::boolean, enabled),
         started_at = case when not enabled and coalesce((p ->> 'enabled')::boolean, false) then now() else started_at end,
         updated_by = auth.uid(), updated_at = now()
   where id;
  perform private.write_audit('DEV_BUG_SLA_SETTINGS', 'dev_bug_sla_settings', null, null, null,
    jsonb_build_object('before', v_before, 'after', (select jsonb_build_object('coverageStart', to_char(x.coverage_start, 'HH24:MI'), 'coverageEnd', to_char(x.coverage_end, 'HH24:MI'),
      'urgentAllDays', x.urgent_all_days, 'enabled', x.enabled,
      'targets', (select jsonb_object_agg(t.target_key, jsonb_build_object('response', t.response_minutes, 'resolution', t.resolution_minutes, 'escalateAfter', t.escalate_after_minutes))
                    from public.dev_bug_sla_targets t)) from public.dev_bug_sla_settings x where x.id)));
  return public.bug_sla_settings();
end $$;
revoke all on function public.bug_sla_settings_save(jsonb) from public, anon;
grant execute on function public.bug_sla_settings_save(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Escalation (the reminders' 5-minute run; service role only)
-- ---------------------------------------------------------------------------
create or replace function public.dev_bug_sla_run(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  st public.dev_bug_sla_settings;
  b public.dev_bugs;
  t public.dev_bug_sla_targets;
  v jsonb;
  r record;
  v_checked integer := 0;
  v_missed integer := 0;
  v_escalated integer := 0;
  v_label text;
begin
  select * into st from public.dev_bug_sla_settings where id;
  if st.id is null or not st.enabled then
    return jsonb_build_object('checked', 0, 'replyMissed', 0, 'escalated', 0, 'enabled', false);
  end if;
  -- open tickets still without a reply (answered ones never crowd out new ones), measured since the targets were switched on, oldest first,
  -- at most 300 a run
  for b in select x.* from public.dev_bugs x
            where x.status in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO') and x.created_at >= st.started_at and x.created_at <= p_now
              and not exists (select 1 from public.dev_bug_sla_escalations e where e.bug_id = x.id and e.threshold = 'ESCALATE')
              and not exists (select 1 from public.dev_bug_events e
                               where e.bug_id = x.id and e.created_at > x.created_at and e.created_at <= p_now and e.actor_id is distinct from x.reporter_id
                                 and (e.kind = 'STATUS' or (e.kind = 'MESSAGE' and e.data ->> 'from' = 'DEVELOPER')))
            order by x.created_at limit 300 loop
    v_checked := v_checked + 1;
    v := private.dev_bug_sla(b, p_now, false);
    continue when v is null or v ->> 'responseState' <> 'OVERDUE';
    select * into t from public.dev_bug_sla_targets where target_key = v ->> 'targetKey';
    v_label := case t.target_key when 'FEATURE_REQUEST' then 'feature request' else lower(t.target_key) || ' priority' end;
    insert into public.dev_bug_sla_escalations (bug_id, threshold, escalated_at) values (b.id, 'RESPONSE', p_now) on conflict do nothing;
    if found then
      v_missed := v_missed + 1;
      -- the developer-team lead(s) and the ticket's primary contact
      for r in select distinct m.profile_id id from public.dev_team_members m where m.is_lead and private.is_developer(m.profile_id)
               union select b.assigned_to where b.assigned_to is not null and private.is_developer(b.assigned_to) loop
        perform private.notify_once(r.id, 'DEV_BUG_SLA_ESCALATED', 'No reply yet: ' || b.reference,
          'The reply target for this ' || v_label || ' ticket has passed (' || t.response_minutes || ' working minutes): ' || left(b.title, 120),
          'dev_bug', b.id, jsonb_build_object('bugId', b.id, 'threshold', 'RESPONSE'), case when b.priority = 'URGENT' then 'urgent' else 'normal' end);
      end loop;
      perform private.write_audit('DEV_BUG_SLA_ESCALATED', 'dev_bug', b.id, null, null,
        jsonb_build_object('reference', b.reference, 'threshold', 'RESPONSE', 'workingMinutes', (v ->> 'responseMinutes')::integer));
    end if;
    if t.escalate_after_minutes is not null and (v ->> 'responseMinutes')::integer > t.escalate_after_minutes then
      insert into public.dev_bug_sla_escalations (bug_id, threshold, escalated_at) values (b.id, 'ESCALATE', p_now) on conflict do nothing;
      if found then
        v_escalated := v_escalated + 1;
        perform private.write_audit('DEV_BUG_SLA_ESCALATED', 'dev_bug', b.id, null, null,
          jsonb_build_object('reference', b.reference, 'threshold', 'ESCALATE', 'workingMinutes', (v ->> 'responseMinutes')::integer));
      end if;
    end if;
  end loop;
  -- the Managing Director: how many, never which (D8)
  if v_escalated > 0 then
    for r in select p.id from public.profiles p where p.role = 'SUPER_ADMIN' and p.status = 'ACTIVE' loop
      perform private.notify(r.id, 'DEV_BUG_SLA_ESCALATED', 'Developer tickets waiting too long',
        v_escalated || case when v_escalated = 1 then ' ticket has' else ' tickets have' end
          || ' had no reply from the Developer Team past the escalation time. The Developer Team lead has been told.',
        'dev_bug_sla', null, jsonb_build_object('count', v_escalated), 'normal');
    end loop;
  end if;
  return jsonb_build_object('checked', v_checked, 'replyMissed', v_missed, 'escalated', v_escalated, 'enabled', true);
end $$;
revoke all on function public.dev_bug_sla_run(timestamptz) from public, anon, authenticated;
grant execute on function public.dev_bug_sla_run(timestamptz) to service_role;

notify pgrst, 'reload schema';
