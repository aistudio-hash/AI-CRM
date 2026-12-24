-- =============================================================================
-- Sales Motivation, stage 7: a demo target for Business Associates, and the messages that follow a target (docs/SALES_MOTIVATION.md)
--
--  Needs stages 1 to 5 (up to 20270614000100). Safe to run twice. Nothing is deleted; no existing target, point or notice changes.
--
--  1. DEMO TARGETS. sales_motivation_demo_targets: demos a day for a department, a team or one Business Associate, with history, like the Telecallers'
--     call targets. The person's own target wins, else the team's, else the department's, else the one number for the whole role that the Managing
--     Director sets (sales_motivation_targets, unchanged). Set by whoever sets the call targets (private.tc_can_manage: the department's head, its CEO,
--     HR leadership, the Super Admin). A Team Lead reads the targets of their team. A Business Associate only sees their own number, as progress.
--     Every place that measured demos against the role's number (progress, percentages, reminder, summaries) now uses the person's own target.
--  2. PROGRESS of a Business Associate: each completed demo of today says where they stand (halfway, almost there, completed, beyond the target).
--     Points are exactly as before. With no target the texts of stage 2 stay. Sales Executives keep the texts of stage 2.
--  3. MORNING MESSAGE for Telecallers and Business Associates who have a target: on working days, not on approved leave, at morning_time (default 10:00,
--     within 2 hours after it), under the existing switch of the reminder and the summaries.
--  4. NEW TARGET MESSAGE when a target that applies to a Telecaller or a Business Associate is set or changed. Triggers on the target tables, so every way
--     of setting a target is covered; they never block the saving of the target. In the quiet hours nothing is sent: the morning message follows.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Table, setting, schedule job
-- ---------------------------------------------------------------------------
create table if not exists public.sales_motivation_demo_targets (
  id uuid primary key default gen_random_uuid(),
  scope_type text not null check (scope_type in ('DEPARTMENT', 'TEAM', 'EMPLOYEE')),
  department_id uuid references public.departments (id) on delete cascade,
  team_id uuid references public.teams (id) on delete cascade,
  profile_id uuid references public.profiles (id) on delete cascade,
  daily_demos integer not null check (daily_demos between 1 and 100),
  effective_from date not null,
  effective_to date,
  note text check (note is null or length(note) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  ended_by uuid references public.profiles (id) on delete set null,
  check (effective_to is null or effective_to >= effective_from),
  check ((scope_type = 'DEPARTMENT' and department_id is not null and team_id is null and profile_id is null)
      or (scope_type = 'TEAM' and team_id is not null and department_id is null and profile_id is null)
      or (scope_type = 'EMPLOYEE' and profile_id is not null and department_id is null and team_id is null))
);
create unique index if not exists sales_motivation_demo_targets_open_key
  on public.sales_motivation_demo_targets (scope_type, (coalesce(department_id, team_id, profile_id))) where effective_to is null;
create index if not exists sales_motivation_demo_targets_profile_idx on public.sales_motivation_demo_targets (profile_id, effective_from) where profile_id is not null;
create index if not exists sales_motivation_demo_targets_team_idx on public.sales_motivation_demo_targets (team_id, effective_from) where team_id is not null;
create index if not exists sales_motivation_demo_targets_department_idx on public.sales_motivation_demo_targets (department_id, effective_from) where department_id is not null;
alter table public.sales_motivation_demo_targets enable row level security;
revoke all on table public.sales_motivation_demo_targets from public, anon, authenticated;

alter table public.sales_motivation_settings add column if not exists morning_time time not null default '10:00';

alter table public.sales_motivation_schedule_log drop constraint if exists sales_motivation_schedule_log_job_check;
alter table public.sales_motivation_schedule_log add constraint sales_motivation_schedule_log_job_check
  check (job in ('DAILY_REMINDER', 'WEEKLY_SUMMARY', 'MONTHLY_SUMMARY', 'MORNING_TARGET'));

-- ---------------------------------------------------------------------------
-- 2. The demo target that applies to a person on a day
-- ---------------------------------------------------------------------------
create or replace function private.sm_demo_target_row(p uuid, p_day date)
returns public.sales_motivation_demo_targets language sql stable security definer set search_path = '' as $$
  select t.* from public.sales_motivation_demo_targets t, public.profiles x
   where x.id = p and t.effective_from <= p_day and (t.effective_to is null or t.effective_to >= p_day)
     and ((t.scope_type = 'EMPLOYEE' and t.profile_id = x.id)
       or (t.scope_type = 'TEAM' and t.team_id = x.team_id)
       or (t.scope_type = 'DEPARTMENT' and t.department_id = private.base_department(x.department_id)))
   order by case t.scope_type when 'EMPLOYEE' then 1 when 'TEAM' then 2 else 3 end, t.effective_from desc, t.created_at desc
   limit 1
$$;
revoke all on function private.sm_demo_target_row(uuid, date) from public, anon, authenticated;

-- Business Associate: their own, their team's or their department's target, else the role's; Sales Executive: the role's
create or replace function private.sm_demo_target_for(p uuid, p_role text, p_day date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(case when p_role = 'BUSINESS_ASSOCIATE' then (private.sm_demo_target_row(p, p_day)).daily_demos::numeric end,
                  private.sm_target(p_role, 'DEMOS_COMPLETED', p_day, false))
$$;
revoke all on function private.sm_demo_target_for(uuid, text, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The settings (stage 5) with the morning time, and the writer of notices (stage 5) that always tells a changed target
-- ---------------------------------------------------------------------------
create or replace function private.sm_settings_json(s public.sales_motivation_settings)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('enabled', s.enabled, 'quietStart', to_char(s.quiet_start, 'HH24:MI'), 'quietEnd', to_char(s.quiet_end, 'HH24:MI'),
    'dailyCap', s.daily_cap, 'cooldownMinutes', s.cooldown_minutes, 'pushEnabled', s.push_enabled, 'emailEnabled', s.email_enabled,
    'successfulCallSeconds', s.successful_call_seconds, 'reminderTime', to_char(s.reminder_time, 'HH24:MI'), 'summariesEnabled', s.summaries_enabled,
    'morningTime', to_char(s.morning_time, 'HH24:MI'),
    'updatedAt', s.updated_at)
$$;
revoke all on function private.sm_settings_json(public.sales_motivation_settings) from public, anon, authenticated;

create or replace function public.sales_motivation_settings_set(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k text;
  s public.sales_motivation_settings;
begin
  perform private.sm_require_admin();
  if p is null or jsonb_typeof(p) <> 'object' or p = '{}'::jsonb then
    raise exception 'VALIDATION_ERROR: Send the settings to change.' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('enabled', 'quietStart', 'quietEnd', 'dailyCap', 'cooldownMinutes', 'pushEnabled', 'emailEnabled', 'successfulCallSeconds', 'reminderTime', 'summariesEnabled', 'morningTime') then
      raise exception 'VALIDATION_ERROR: Unknown setting "%".', left(k, 40) using errcode = 'P0001';
    end if;
  end loop;
  if p ? 'emailEnabled' and p->>'emailEnabled' is distinct from 'false' then
    raise exception 'VALIDATION_ERROR: Email notifications are not available yet.' using errcode = 'P0001';
  end if;
  begin
    update public.sales_motivation_settings set
      enabled = coalesce((p->>'enabled')::boolean, enabled),
      quiet_start = coalesce((p->>'quietStart')::time, quiet_start),
      quiet_end = coalesce((p->>'quietEnd')::time, quiet_end),
      daily_cap = coalesce((p->>'dailyCap')::integer, daily_cap),
      cooldown_minutes = coalesce((p->>'cooldownMinutes')::integer, cooldown_minutes),
      push_enabled = coalesce((p->>'pushEnabled')::boolean, push_enabled),
      successful_call_seconds = coalesce((p->>'successfulCallSeconds')::integer, successful_call_seconds),
      reminder_time = coalesce((p->>'reminderTime')::time, reminder_time),
      summaries_enabled = coalesce((p->>'summariesEnabled')::boolean, summaries_enabled),
      morning_time = coalesce((p->>'morningTime')::time, morning_time),
      updated_by = auth.uid(), updated_at = now()
    where id returning * into s;
  exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or check_violation or numeric_value_out_of_range then
    raise exception 'VALIDATION_ERROR: A setting has a value that is not allowed (the daily limit is 1 to 20, the cooldown 0 to 1440 minutes, the call length 5 to 3600 seconds, times like 21:00).'
      using errcode = 'P0001';
  end;
  -- a reminder inside the quiet hours would never be sent: refuse it here, so the setting means what it says (the whole call is undone)
  if s.quiet_start <> s.quiet_end and (case when s.quiet_start < s.quiet_end
        then s.reminder_time >= s.quiet_start and s.reminder_time < s.quiet_end
        else s.reminder_time >= s.quiet_start or s.reminder_time < s.quiet_end end) then
    raise exception 'VALIDATION_ERROR: The reminder time (%) is inside the quiet hours (% to %). Choose another time or change the quiet hours.',
      to_char(s.reminder_time, 'HH24:MI'), to_char(s.quiet_start, 'HH24:MI'), to_char(s.quiet_end, 'HH24:MI') using errcode = 'P0001';
  end if;
  -- the morning message says "Good morning", and like the reminder it must be able to go out
  if p ? 'morningTime' and (s.morning_time < '06:00' or s.morning_time > '11:30') then
    raise exception 'VALIDATION_ERROR: The morning message goes out between 06:00 and 11:30.' using errcode = 'P0001';
  end if;
  if p ? 'morningTime' and s.quiet_start <> s.quiet_end and (case when s.quiet_start < s.quiet_end
        then s.morning_time >= s.quiet_start and s.morning_time < s.quiet_end
        else s.morning_time >= s.quiet_start or s.morning_time < s.quiet_end end) then
    raise exception 'VALIDATION_ERROR: The morning message time (%) is inside the quiet hours (% to %). Choose another time or change the quiet hours.',
      to_char(s.morning_time, 'HH24:MI'), to_char(s.quiet_start, 'HH24:MI'), to_char(s.quiet_end, 'HH24:MI') using errcode = 'P0001';
  end if;
  perform private.write_audit('SM_SETTINGS_UPDATED', 'sales_motivation', null, null, null, p);
  return private.sm_settings_json(s);
end $$;
revoke all on function public.sales_motivation_settings_set(jsonb) from public, anon;
grant execute on function public.sales_motivation_settings_set(jsonb) to authenticated;

create or replace function private.sm_emit(p_profile uuid, p_kind text, p_category text, p_metric text, p_day date, p_dedupe text,
                                           p_title text, p_body text, p_points integer default 0, p_link text default null, p_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s public.sales_motivation_settings := private.sm_settings();
  v_role text := private.sm_role_of(p_profile);
  v_event uuid;
  v_why text;
  v_note uuid;
  v_quiet boolean := private.sm_is_quiet(p_at);
begin
  if v_role is null or not s.enabled or p_dedupe is null then return null; end if;
  if p_category not in ('ACHIEVEMENT', 'TARGET', 'REMINDER') then
    raise exception 'VALIDATION_ERROR: Unknown notice category.' using errcode = 'P0001';
  end if;
  insert into public.sales_motivation_events (profile_id, kind, category, metric, day, points, dedupe_key, occurred_at)
  values (p_profile, p_kind, p_category, p_metric, p_day, coalesce(p_points, 0), p_dedupe, p_at)
  on conflict (dedupe_key) do nothing
  returning id into v_event;
  if v_event is null then return null; end if;      -- the same event again: nothing is sent twice

  v_why := case
    when p_category <> 'ACHIEVEMENT' and v_quiet then 'QUIET_HOURS'
    when p_kind = 'TARGET_SET' then null           -- a changed target is always told (and takes no place in the day's limit)
    when not (p_category = 'ACHIEVEMENT' and coalesce(p_points, 0) > 0)
         and (select count(*) from public.sales_motivation_events e
               where e.profile_id = p_profile and e.status = 'SENT' and e.day = p_day and e.kind <> 'TARGET_SET' and e.id <> v_event) >= s.daily_cap then 'DAILY_CAP'
    when p_category <> 'ACHIEVEMENT' and s.cooldown_minutes > 0 and exists (
           select 1 from public.sales_motivation_events e
            where e.profile_id = p_profile and e.status = 'SENT' and e.kind = p_kind and e.metric is not distinct from p_metric and e.id <> v_event
              and e.occurred_at > p_at - make_interval(mins => s.cooldown_minutes) and e.occurred_at <= p_at) then 'COOLDOWN'
  end;
  if v_why is not null then
    update public.sales_motivation_events set status = 'SUPPRESSED', suppressed_reason = v_why where id = v_event;
    return null;
  end if;

  -- a direct insert: private.notify would drop this notice when the person is the signed-in user (their own demo, their own call)
  insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, actor_id, data)
  values (p_profile, 'SM_' || p_kind, left(p_title, 200), left(coalesce(p_body, ''), 2000), 'sales_motivation', v_event, null,
          jsonb_strip_nulls(jsonb_build_object('category', p_category, 'metric', p_metric, 'points', coalesce(p_points, 0), 'day', p_day,
                                               'link', p_link, 'quiet', v_quiet)))
  returning id into v_note;
  update public.sales_motivation_events set notification_id = v_note where id = v_event;

  -- the devices: never in the quiet hours (the notice waits in the app), never when the Managing Director turned push off
  if s.push_enabled and not v_quiet then
    insert into public.notification_deliveries (kind, profile_id, subscription_id, device_label, title, body, tag, url, expires_at, next_attempt_at)
    select 'SALES_MOTIVATION', p_profile, d.id, d.label, left(p_title, 120), left(coalesce(p_body, ''), 300), 'sm-' || v_event, '/',
           now() + case when p_category = 'ACHIEVEMENT' then interval '24 hours' else interval '3 hours' end, now()
      from (select x.id, x.label from public.push_subscriptions x where x.profile_id = p_profile and x.active order by x.created_at desc limit 10) d;
  end if;
  return v_note;
end $$;
revoke all on function private.sm_emit(uuid, text, text, text, date, text, text, text, integer, text, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The places that measure demos against the target (stages 3, 4, 5): the person's own target instead of the role's
-- ---------------------------------------------------------------------------
create or replace function private.sm_progress(p uuid, p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p);
  v_day date := private.sm_day(p_at);
  v_from date := date_trunc('month', private.sm_day(p_at))::date;
  v_out jsonb := '[]'::jsonb;
  c record;
  f record;
  w record;
  v_target numeric;
begin
  if v_role is null then return v_out; end if;
  select * into w from private.sm_month_wins(p, v_from);
  if v_role = 'TELECALLER' then
    select * into c from private.sm_calls(p, v_day);
    v_target := (private.tc_target_for(p, v_day)).daily_calls;
    v_out := v_out || private.sm_item('CALLS', 'Calls made', 'TODAY', c.outgoing, v_target);
    v_out := v_out || private.sm_item('CONNECTED_CALLS', 'Successful calls', 'TODAY', c.successful, private.sm_target(v_role, 'CONNECTED_CALLS', v_day, false));
    select * into f from private.sm_croc_follow_ups(p, v_day);
    v_out := v_out || private.sm_item('FOLLOW_UPS', 'Follow-ups done', 'TODAY', f.done, nullif(f.planned, 0));
    v_out := v_out || private.sm_item('LEADS_GENERATED', 'Qualified leads', 'TODAY',
      (select count(*) from public.ba_contacts b where b.telecaller_id = p and private.sm_day(b.created_at) = v_day), private.sm_target(v_role, 'LEADS_GENERATED', v_day, false));
    v_out := v_out || private.sm_item('CONVERSIONS', 'Customers won', 'MONTH', w.wins, private.sm_target(v_role, 'CONVERSIONS', v_day, true));
  elsif v_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    v_out := v_out || private.sm_item('DEMOS_COMPLETED', 'Demos completed', 'TODAY', private.sm_demos(p, v_day), private.sm_demo_target_for(p, v_role, v_day));
    select * into f from private.sm_pitch_follow_ups(p, v_day);
    v_out := v_out || private.sm_item('FOLLOW_UPS', 'Follow-ups done', 'TODAY', f.done, nullif(f.planned, 0));
    v_out := v_out || private.sm_item('CONVERSIONS', 'Customers won', 'MONTH', w.wins, private.sm_target(v_role, 'CONVERSIONS', v_day, true));
    v_out := v_out || private.sm_item('REVENUE', 'Revenue won', 'MONTH', w.revenue, private.sm_target(v_role, 'REVENUE', v_day, true));
  end if;
  return v_out;
end $$;
revoke all on function private.sm_progress(uuid, timestamptz) from public, anon, authenticated;

create or replace function private.sm_range_percent(p uuid, p_role text, p_from date, p_to date, p_actual numeric)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare
  v_target numeric;
begin
  if p_role = 'TELECALLER' then
    select sum((private.tc_target_for(p, d::date)).daily_calls) into v_target from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d;
  elsif p_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    select sum(private.sm_demo_target_for(p, p_role, d::date)) into v_target from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d;
  end if;
  if v_target is null or v_target <= 0 then return null; end if;
  return floor(coalesce(p_actual, 0) * 100 / v_target)::integer;
end $$;
revoke all on function private.sm_range_percent(uuid, text, date, date, numeric) from public, anon, authenticated;

create or replace function private.sm_reminder_text(p uuid, p_day date)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p);
  t numeric;
  v_done integer;
  f record;
  v_pts integer;
  v_parts text[] := '{}';
begin
  if v_role = 'TELECALLER' then
    t := (private.tc_target_for(p, p_day)).daily_calls;
    select c.outgoing into v_done from private.sm_calls(p, p_day) c;
    if t is not null and coalesce(v_done, 0) < t then
      v_pts := coalesce(private.sm_rule_points('DAILY_CALL_TARGET'), 0);
      v_parts := v_parts || ('You are ' || private.sm_count_text(t - coalesce(v_done, 0), 'call') || ' away from today''s call target.'
                             || case when v_pts > 0 then ' Reach it to earn ' || v_pts || ' motivation points.' else '' end);
    end if;
    select * into f from private.sm_croc_follow_ups(p, p_day);
  elsif v_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    t := private.sm_demo_target_for(p, v_role, p_day);
    v_done := private.sm_demos(p, p_day);
    if t is not null and v_done < t then
      v_parts := v_parts || ('You have completed ' || v_done || ' of ' || t::bigint || ' demos today.');
    end if;
    select * into f from private.sm_pitch_follow_ups(p, p_day);
  else
    return null;
  end if;
  if coalesce(f.planned, 0) > coalesce(f.done, 0) then
    v_parts := v_parts || ('You have ' || private.sm_count_text(f.planned - f.done, 'follow-up') || ' still pending today.');
  end if;
  if cardinality(v_parts) = 0 then return null; end if;
  return array_to_string(v_parts, ' ') || ' You can do it!';
end $$;
revoke all on function private.sm_reminder_text(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. The progress of a Business Associate, demo by demo
-- ---------------------------------------------------------------------------
create or replace function private.sm_demo_progress_text(p_done integer, p_target integer)
returns table (title text, body text) language sql immutable set search_path = '' as $$
  select case when p_done > p_target then 'Beyond your target'
              when p_done = p_target then 'Demo completed'
              when p_target - p_done = 1 or p_done * 100 >= 80 * p_target then 'Almost there'
              when p_done * 2 >= p_target and (p_done - 1) * 2 < p_target then 'Halfway there'
              when p_done = 1 then 'Great start'
              else 'Demo completed' end,
         case when p_done > p_target then 'You completed ' || private.sm_count_text(p_done, 'demo') || ' today, ' || (p_done - p_target) || ' more than your target. Amazing work!'
              when p_done = p_target then 'You are at your daily target of ' || private.sm_count_text(p_target, 'demo') || '.'
              when p_target - p_done = 1 or p_done * 100 >= 80 * p_target
                then p_done || ' of ' || p_target || ' demos done. Just ' || (p_target - p_done) || ' more to reach today''s target!'
              when p_done * 2 >= p_target and (p_done - 1) * 2 < p_target then p_done || ' of ' || p_target || ' demos done. Halfway there, keep going!'
              when p_done = 1 then '1 of ' || p_target || ' demos done. Great start, ' || (p_target - 1) || ' more to go!'
              else p_done || ' of ' || p_target || ' demos done. ' || (p_target - p_done) || ' more to go, keep going!' end
$$;
revoke all on function private.sm_demo_progress_text(integer, integer) from public, anon, authenticated;

-- (stage 2, changed) the points, the "demos in a day" bonus and the reversal are as before; a Business Associate's notice follows their target
create or replace function private.tg_sm_ba_demos()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_valid boolean := new.status = 'COMPLETED' and new.authorised_person_attended and new.no_show is null;
  v_was boolean := tg_op = 'UPDATE' and old.status = 'COMPLETED' and old.authorised_person_attended and old.no_show is null;
  v_day date := private.sm_day(new.starts_at);
  v_n integer;
  v_thr integer;
  v_pts integer;
  v_pts5 integer;
  v_aw uuid;
  v_aw5 uuid;
  v_role text;
  v_target integer;
  v_earned text;
  m record;
begin
  if v_valid = v_was then return new; end if;
  begin
    v_thr := private.sm_rule_threshold('DEMOS_5_IN_DAY');
    v_n := private.sm_demos(new.assigned_to, v_day);
    if v_valid then
      v_aw := private.sm_award(new.assigned_to, 'DEMO_COMPLETED', v_day, 'ba_demo', new.id::text, 'DEMO:' || new.id, 'Demo completed');
      -- a Business Associate's demo of today follows the target set for them; anything else keeps the text of stage 2
      v_role := private.sm_role_of(new.assigned_to);
      if v_role = 'BUSINESS_ASSOCIATE' and v_day = private.sm_day(now()) then
        v_target := nullif(ceil(private.sm_demo_target_for(new.assigned_to, v_role, v_day))::integer, 0);
      end if;
      -- no award: not eligible, system off, already awarded, or no points for a demo. Only in the last case is there still progress to tell.
      if v_aw is null and (v_target is null or exists (select 1 from public.sales_motivation_rules r
                                                        where r.code = 'DEMO_COMPLETED' and r.active and r.points > 0 and v_role = any (r.sales_roles))) then
        return new;
      end if;
      v_pts := case when v_aw is not null then coalesce(private.sm_rule_points('DEMO_COMPLETED'), 0) else 0 end;
      if v_aw is not null and coalesce(v_thr, 0) > 0 and v_n >= v_thr then
        v_aw5 := private.sm_award(new.assigned_to, 'DEMOS_5_IN_DAY', v_day, 'ba_demo_day', v_day::text, 'DEMOS5:' || new.assigned_to || ':' || v_day, 'Demos in a day goal');
      end if;
      v_pts5 := case when v_aw5 is not null then coalesce(private.sm_rule_points('DEMOS_5_IN_DAY'), 0) else 0 end;
      if v_target is not null then
        v_earned := case when v_pts + v_pts5 > 0 then ' You earned ' || (v_pts + v_pts5) || ' motivation points!' else '' end;
        if v_n >= v_target and not exists (select 1 from public.sales_motivation_events e where e.dedupe_key = 'DTD:' || new.assigned_to || ':' || v_day) then
          perform private.sm_emit(new.assigned_to, 'DEMO_TARGET_DONE', 'ACHIEVEMENT', 'DEMOS_COMPLETED', v_day, 'DTD:' || new.assigned_to || ':' || v_day,
            'Daily demo target completed',
            'Excellent work! You completed your daily target of ' || private.sm_count_text(v_target, 'demo') || '. Keep this momentum going!' || v_earned,
            v_pts + v_pts5, null, now());
        -- a demo that was undone and is completed again gets its points back (stage 2), but was already told
        elsif not exists (select 1 from public.sales_motivation_points x where x.dedupe_key = 'REV:DEMO:' || new.id) then
          select * into m from private.sm_demo_progress_text(v_n, v_target);
          perform private.sm_emit(new.assigned_to, case when v_aw5 is not null then 'DEMOS_GOAL' else 'DEMO_DONE' end, 'ACHIEVEMENT', 'DEMOS_COMPLETED', v_day,
            'DD:' || new.id, m.title, m.body || v_earned, v_pts + v_pts5, null, now());
        end if;
      elsif v_aw5 is not null then
        perform private.sm_emit(new.assigned_to, 'DEMOS_GOAL', 'ACHIEVEMENT', 'DEMOS_COMPLETED', v_day, 'DG:' || new.assigned_to || ':' || v_day,
          'Demo goal achieved', 'Great job! You successfully completed ' || v_n || ' demos today. You earned ' || (v_pts + v_pts5) || ' motivation points!',
          v_pts + v_pts5, null, now());
      else
        perform private.sm_emit(new.assigned_to, 'DEMO_DONE', 'ACHIEVEMENT', 'DEMOS_COMPLETED', v_day, 'DD:' || new.id, 'Demo completed',
          case when coalesce(v_thr, 0) > v_n and private.sm_rule_points('DEMOS_5_IN_DAY') is not null
               then 'You have completed ' || v_n || ' demo' || case when v_n = 1 then '' else 's' end || ' today. Complete ' || (v_thr - v_n) || ' more demos to earn '
                    || private.sm_rule_points('DEMOS_5_IN_DAY') || ' additional points!'
               else 'Demo completed. Keep pushing!' end
            || case when v_pts > 0 then ' (+' || v_pts || ' points)' else '' end,
          v_pts, null, now());
      end if;
    else
      perform private.sm_reverse('DEMO:' || new.id, 'The demo is no longer a valid completed demo');
      if coalesce(v_thr, 0) > 0 and v_n < v_thr then
        perform private.sm_reverse('DEMOS5:' || new.assigned_to || ':' || v_day, 'Fewer valid demos than the goal');
      end if;
    end if;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'ba_demo', new.id, jsonb_build_object('error', left(sqlerrm, 300)));
  end;
  return new;
end $$;
revoke all on function private.tg_sm_ba_demos() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. The morning message
-- ---------------------------------------------------------------------------
-- null when there is nothing to say: no target, or approved leave that covers the morning
create or replace function private.sm_morning_text(p uuid, p_day date)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p);
  t numeric;
begin
  if v_role = 'TELECALLER' then
    t := (private.tc_target_for(p, p_day)).daily_calls;
  elsif v_role = 'BUSINESS_ASSOCIATE' then
    t := ceil(private.sm_demo_target_for(p, v_role, p_day));
  end if;
  if coalesce(t, 0) <= 0 then return null; end if;
  if exists (select 1 from public.leave_requests l where l.employee_id = p and l.status = 'APPROVED' and p_day between l.start_date and l.end_date
                and (l.leave_type = 'FULL_DAY' or l.half_day_shift = 'MORNING')) then
    return null;
  end if;
  return 'Good morning! Today''s target is ' || private.sm_count_text(t, case when v_role = 'TELECALLER' then 'call' else 'demo' end) || '. You can do it!';
end $$;
revoke all on function private.sm_morning_text(uuid, date) from public, anon, authenticated;

-- (stage 5, changed) the scheduled run with the morning message
create or replace function public.sales_motivation_schedule_run(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.sales_motivation_settings := private.sm_settings();
  v_day date := private.sm_day(p_now);
  v_sec numeric := extract(epoch from (p_now at time zone 'Asia/Kolkata')::time);
  v_start timestamptz := clock_timestamp();
  v_morn integer := 0;
  v_rem integer := 0;
  v_wk integer := 0;
  v_mo integer := 0;
  v_seen integer := 0;
  v_from date;
  v_to date;
  v_key text;
  v_ids uuid[];
  v_id uuid;
  v_role text;
  v_text text;
  v_note uuid;
  v_outcome text;
  v_month text;
  v_label text;
  v_closing text;
  r record;
begin
  if not s.enabled then return jsonb_build_object('mornings', 0, 'reminders', 0, 'weekly', 0, 'monthly', 0, 'skipped', 'DISABLED'); end if;
  if not s.summaries_enabled then return jsonb_build_object('mornings', 0, 'reminders', 0, 'weekly', 0, 'monthly', 0, 'skipped', 'SUMMARIES_OFF'); end if;
  if private.sm_is_quiet(p_now) then return jsonb_build_object('mornings', 0, 'reminders', 0, 'weekly', 0, 'monthly', 0, 'skipped', 'QUIET_HOURS'); end if;

  -- ---- the morning message: today's target, from the morning time for 2 hours, on working days, for Telecallers and Business Associates ----------
  if v_sec >= extract(epoch from s.morning_time) and v_sec < extract(epoch from s.morning_time) + 7200 and private.office_working_day(v_day) then
    v_key := v_day::text;
    loop
      select array_agg(x.id) into v_ids from (
        select p.id from public.profiles p
         where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role in ('TELECALLER', 'BUSINESS_ASSOCIATE')
           and exists (select 1 from public.teams t where t.id = p.team_id and t.department_id = p.department_id and t.division = 'SALES')
           and not exists (select 1 from public.sales_motivation_schedule_log l where l.job = 'MORNING_TARGET' and l.period_key = v_key and l.profile_id = p.id)
         order by p.id limit 50) x;
      exit when v_ids is null or v_seen >= 300 or clock_timestamp() - v_start > interval '15 seconds';
      foreach v_id in array v_ids loop
        v_seen := v_seen + 1;
        begin
          v_text := private.sm_morning_text(v_id, v_day);
          if v_text is null then
            v_outcome := 'NOTHING_DUE';
          else
            v_note := private.sm_emit(v_id, 'MORNING_TARGET', 'TARGET', case when private.sm_role_of(v_id) = 'TELECALLER' then 'CALLS' else 'DEMOS_COMPLETED' end,
              v_day, 'MT:' || v_id || ':' || v_day || ':' || substring(v_text from '[0-9]+'), 'Your target for today', v_text, 0, null, p_now);
            v_outcome := 'NOTICE';
            if v_note is not null then v_morn := v_morn + 1; end if;
          end if;
        exception when others then
          v_outcome := 'FAILED';
          insert into public.audit_logs (action, entity_type, entity_id, metadata)
          values ('SM_ERROR', 'sales_motivation', v_id, jsonb_build_object('job', 'MORNING_TARGET', 'error', left(sqlerrm, 300)));
        end;
        insert into public.sales_motivation_schedule_log (job, period_key, profile_id, outcome) values ('MORNING_TARGET', v_key, v_id, v_outcome) on conflict do nothing;
      end loop;
    end loop;
    v_seen := 0;
  end if;

  -- ---- the daily reminder: from the reminder time for 3 hours --------------------------------------------------------------------------------
  if v_sec >= extract(epoch from s.reminder_time) and v_sec < extract(epoch from s.reminder_time) + 10800 then
    v_key := v_day::text;
    loop
      select array_agg(x.id) into v_ids from (
        select p.id from public.profiles p
         where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'
           and exists (select 1 from public.teams t where t.id = p.team_id and t.department_id = p.department_id and t.division = 'SALES')
           and not exists (select 1 from public.sales_motivation_schedule_log l where l.job = 'DAILY_REMINDER' and l.period_key = v_key and l.profile_id = p.id)
           and private.sm_role_of(p.id) is not null
         order by p.id limit 50) x;
      exit when v_ids is null or v_seen >= 300 or clock_timestamp() - v_start > interval '20 seconds';
      foreach v_id in array v_ids loop
        v_seen := v_seen + 1;
        begin
          v_text := private.sm_reminder_text(v_id, v_day);
          if v_text is null then
            v_outcome := 'NOTHING_DUE';
          else
            v_note := private.sm_emit(v_id, 'DAILY_REMINDER', 'REMINDER', 'DAILY', v_day, 'DR:' || v_id || ':' || v_day, 'Your day so far', v_text, 0, null, p_now);
            v_outcome := 'NOTICE';
            if v_note is not null then v_rem := v_rem + 1; end if;
          end if;
        exception when others then
          v_outcome := 'FAILED';
          insert into public.audit_logs (action, entity_type, entity_id, metadata)
          values ('SM_ERROR', 'sales_motivation', v_id, jsonb_build_object('job', 'DAILY_REMINDER', 'error', left(sqlerrm, 300)));
        end;
        insert into public.sales_motivation_schedule_log (job, period_key, profile_id, outcome) values ('DAILY_REMINDER', v_key, v_id, v_outcome) on conflict do nothing;
      end loop;
    end loop;
  end if;

  -- ---- the weekly summary: Monday from 09:30, for the week that ended yesterday ---------------------------------------------------------------
  if extract(isodow from v_day) = 1 and v_sec >= 34200 then
    v_from := v_day - 7;
    v_to := v_day - 1;
    v_key := v_from::text;
    v_label := 'Last week (' || to_char(v_from, 'FMDD Mon') || ' to ' || to_char(v_to, 'FMDD Mon') || ')';
    v_closing := 'A new week starts today. Let''s make it a great one!';
    v_seen := 0;
    loop
      select array_agg(x.id) into v_ids from (
        select p.id from public.profiles p
         where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'
           and exists (select 1 from public.teams t where t.id = p.team_id and t.department_id = p.department_id and t.division = 'SALES')
           and not exists (select 1 from public.sales_motivation_schedule_log l where l.job = 'WEEKLY_SUMMARY' and l.period_key = v_key and l.profile_id = p.id)
           and private.sm_role_of(p.id) is not null
         order by p.id limit 100) x;
      exit when v_ids is null or v_seen >= 300 or clock_timestamp() - v_start > interval '30 seconds';
      for r in select * from private.sm_summary_rows(v_ids, v_from, v_to) loop
        v_seen := v_seen + 1;
        v_role := private.sm_role_of(r.id);
        begin
          v_text := private.sm_summary_text(r.id, v_role, v_label, v_from, v_to, r.points, r.calls, r.demos, r.wins, false, v_closing);
          if v_text is null then
            v_outcome := 'NOTHING_DUE';
          else
            v_note := private.sm_emit(r.id, 'WEEKLY_SUMMARY', 'ACHIEVEMENT', 'WEEK', v_day, 'WS:' || r.id || ':' || v_key, 'Your weekly summary', v_text, 0, null, p_now);
            v_outcome := 'NOTICE';
            if v_note is not null then v_wk := v_wk + 1; end if;
          end if;
        exception when others then
          v_outcome := 'FAILED';
          insert into public.audit_logs (action, entity_type, entity_id, metadata)
          values ('SM_ERROR', 'sales_motivation', r.id, jsonb_build_object('job', 'WEEKLY_SUMMARY', 'error', left(sqlerrm, 300)));
        end;
        insert into public.sales_motivation_schedule_log (job, period_key, profile_id, outcome) values ('WEEKLY_SUMMARY', v_key, r.id, v_outcome) on conflict do nothing;
      end loop;
    end loop;
  end if;

  -- ---- the monthly summary: the 1st from 09:30, for the month that ended yesterday ----------------------------------------------------------
  if extract(day from v_day) = 1 and v_sec >= 34200 then
    v_to := v_day - 1;
    v_from := date_trunc('month', v_to::timestamp)::date;
    v_key := to_char(v_from, 'YYYYMM');
    v_month := to_char(v_from, 'FMMonth YYYY');
    v_label := 'In ' || v_month;
    v_closing := 'Thank you for your effort. A new month starts today!';
    v_seen := 0;
    loop
      select array_agg(x.id) into v_ids from (
        select p.id from public.profiles p
         where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'
           and exists (select 1 from public.teams t where t.id = p.team_id and t.department_id = p.department_id and t.division = 'SALES')
           and not exists (select 1 from public.sales_motivation_schedule_log l where l.job = 'MONTHLY_SUMMARY' and l.period_key = v_key and l.profile_id = p.id)
           and private.sm_role_of(p.id) is not null
         order by p.id limit 100) x;
      exit when v_ids is null or v_seen >= 300 or clock_timestamp() - v_start > interval '40 seconds';
      for r in select * from private.sm_summary_rows(v_ids, v_from, v_to) loop
        v_seen := v_seen + 1;
        v_role := private.sm_role_of(r.id);
        begin
          v_text := private.sm_summary_text(r.id, v_role, v_label, v_from, v_to, r.points, r.calls, r.demos, r.wins, true, v_closing);
          if v_text is null then
            v_outcome := 'NOTHING_DUE';
          else
            v_note := private.sm_emit(r.id, 'MONTHLY_SUMMARY', 'ACHIEVEMENT', 'MONTH', v_day, 'MS:' || r.id || ':' || v_key, 'Your ' || v_month || ' summary', v_text, 0, null, p_now);
            v_outcome := 'NOTICE';
            if v_note is not null then v_mo := v_mo + 1; end if;
          end if;
        exception when others then
          v_outcome := 'FAILED';
          insert into public.audit_logs (action, entity_type, entity_id, metadata)
          values ('SM_ERROR', 'sales_motivation', r.id, jsonb_build_object('job', 'MONTHLY_SUMMARY', 'error', left(sqlerrm, 300)));
        end;
        insert into public.sales_motivation_schedule_log (job, period_key, profile_id, outcome) values ('MONTHLY_SUMMARY', v_key, r.id, v_outcome) on conflict do nothing;
      end loop;
    end loop;
  end if;
  return jsonb_build_object('mornings', v_morn, 'reminders', v_rem, 'weekly', v_wk, 'monthly', v_mo);
end $$;
revoke all on function public.sales_motivation_schedule_run(timestamptz) from public, anon, authenticated;
grant execute on function public.sales_motivation_schedule_run(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 7. The new-target message
-- ---------------------------------------------------------------------------
-- p_before: the target of the day before the new one starts. Nothing is said when the number is the one the person already has and was last told, or when
-- just this was told today already (the same target saved twice). What was told stands in the dedupe keys of the two messages:
--   NT:<metric>:<person>:<target row>:<number>:<start>:<transaction>   (the transaction, so that going back to an earlier number is told too)
--   MT:<person>:<day>:<number>                                         (the morning message)
create or replace function private.sm_announce_target(p uuid, p_metric text, p_value integer, p_before integer, p_row uuid, p_from date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_told record;
begin
  select case when e.kind = 'TARGET_SET' then split_part(e.dedupe_key, ':', 5) else split_part(e.dedupe_key, ':', 4) end::integer as n,
         case when e.kind = 'TARGET_SET' then split_part(e.dedupe_key, ':', 6) else split_part(e.dedupe_key, ':', 3) end::date as starts, e.day
    into v_told from public.sales_motivation_events e
   where e.profile_id = p and e.kind in ('TARGET_SET', 'MORNING_TARGET') and e.metric = p_metric and e.status = 'SENT'
   order by e.created_at desc limit 1;
  if p_value is not distinct from p_before and (v_told.n is null or v_told.n = p_value) then return; end if;
  if v_told.n = p_value and v_told.day = v_today and v_told.starts = p_from then return; end if;
  perform private.sm_emit(p, 'TARGET_SET', 'TARGET', p_metric, v_today, 'NT:' || p_metric || ':' || p || ':' || p_row || ':' || p_value || ':' || p_from || ':' || txid_current(), 'New daily target',
    'Your new daily target is ' || private.sm_count_text(p_value, case when p_metric = 'CALLS' then 'call' else 'demo' end) || ', starting '
      || case when p_from <= v_today then 'today' else to_char(p_from, 'FMDD Mon') end || '. You can do it!', 0, null, now());
exception when others then
  insert into public.audit_logs (action, entity_type, entity_id, metadata)
  values ('SM_ERROR', 'sales_motivation', p, jsonb_build_object('job', 'TARGET_SET', 'error', left(sqlerrm, 300)));
end $$;
revoke all on function private.sm_announce_target(uuid, text, integer, integer, uuid, date) from public, anon, authenticated;

-- a Telecaller call target (telecaller_targets): every active Telecaller of its scope for whom the new row is the one that applies
create or replace function private.tg_sm_call_target_set()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := greatest(new.effective_from, private.sm_day(now()));
  r record;
begin
  if not coalesce((select s.enabled from private.sm_settings() s), false) or (new.effective_to is not null and new.effective_to < v_day) then return null; end if;
  begin
    for r in select p.id from public.profiles p
              where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'TELECALLER'
                and case new.scope_type when 'EMPLOYEE' then p.id = new.profile_id when 'TEAM' then p.team_id = new.team_id
                                        else p.department_id in (select d.id from public.departments d where coalesce(d.facet_of, d.id) = new.department_id) end
              limit 1000 loop
      if (private.tc_target_for(r.id, v_day)).id is not distinct from new.id then
        perform private.sm_announce_target(r.id, 'CALLS', new.daily_calls, (private.tc_target_for(r.id, new.effective_from - 1)).daily_calls, new.id, new.effective_from);
      end if;
    end loop;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'telecaller_target', new.id, jsonb_build_object('job', 'TARGET_SET', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sm_call_target_set() from public, anon, authenticated;
drop trigger if exists sm_call_target_set on public.telecaller_targets;
create trigger sm_call_target_set after insert on public.telecaller_targets for each row execute function private.tg_sm_call_target_set();

-- a demo target: the Business Associates of its scope
create or replace function private.tg_sm_demo_target_set()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := greatest(new.effective_from, private.sm_day(now()));
  r record;
begin
  if not coalesce((select s.enabled from private.sm_settings() s), false) or (new.effective_to is not null and new.effective_to < v_day) then return null; end if;
  begin
    for r in select p.id from public.profiles p
              where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE'
                and case new.scope_type when 'EMPLOYEE' then p.id = new.profile_id when 'TEAM' then p.team_id = new.team_id
                                        else p.department_id in (select d.id from public.departments d where coalesce(d.facet_of, d.id) = new.department_id) end
              limit 1000 loop
      if (private.sm_demo_target_row(r.id, v_day)).id is not distinct from new.id then
        perform private.sm_announce_target(r.id, 'DEMOS_COMPLETED', new.daily_demos,
          ceil(private.sm_demo_target_for(r.id, 'BUSINESS_ASSOCIATE', new.effective_from - 1))::integer, new.id, new.effective_from);
      end if;
    end loop;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'sales_demo_target', new.id, jsonb_build_object('job', 'TARGET_SET', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sm_demo_target_set() from public, anon, authenticated;
drop trigger if exists sm_demo_target_set on public.sales_motivation_demo_targets;
create trigger sm_demo_target_set after insert on public.sales_motivation_demo_targets for each row execute function private.tg_sm_demo_target_set();

-- the Managing Director's one number for all Business Associates: those who have no target of their own, their team's or their department's
create or replace function private.tg_sm_role_target_set()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := greatest(new.effective_from, private.sm_day(now()));
  r record;
begin
  if new.sales_role <> 'BUSINESS_ASSOCIATE' or new.metric <> 'DEMOS_COMPLETED' or new.daily_value is null or new.effective_to is not null then return null; end if;
  if tg_op = 'UPDATE' and old.daily_value is not distinct from new.daily_value then return null; end if;
  if not coalesce((select s.enabled from private.sm_settings() s), false) then return null; end if;
  begin
    for r in select p.id from public.profiles p
              where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' limit 1000 loop
      if (private.sm_demo_target_row(r.id, v_day)).id is null then
        perform private.sm_announce_target(r.id, 'DEMOS_COMPLETED', ceil(new.daily_value)::integer,
          ceil(private.sm_demo_target_for(r.id, 'BUSINESS_ASSOCIATE', new.effective_from - 1))::integer, new.id, new.effective_from);
      end if;
    end loop;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'sales_motivation', new.id, jsonb_build_object('job', 'TARGET_SET', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sm_role_target_set() from public, anon, authenticated;
drop trigger if exists sm_role_target_set on public.sales_motivation_targets;
create trigger sm_role_target_set after insert or update of daily_value on public.sales_motivation_targets for each row execute function private.tg_sm_role_target_set();

-- ---------------------------------------------------------------------------
-- 8. Reading and setting the demo targets
-- ---------------------------------------------------------------------------
-- the department a target belongs to: from the target itself, never from anything the browser sent
create or replace function private.sm_demo_target_dept(t public.sales_motivation_demo_targets)
returns uuid language sql stable security definer set search_path = '' as $$
  select case t.scope_type when 'DEPARTMENT' then t.department_id when 'TEAM' then (select x.department_id from public.teams x where x.id = t.team_id)
                           else (select x.department_id from public.profiles x where x.id = t.profile_id) end
$$;
revoke all on function private.sm_demo_target_dept(public.sales_motivation_demo_targets) from public, anon, authenticated;

-- as private.tc_target_visible: HR staff, who may manage it, and a Team Lead those that apply to their team
create or replace function private.sm_demo_target_visible(t public.sales_motivation_demo_targets)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_hr_staff() or private.tc_can_manage(private.sm_demo_target_dept(t)) or exists (
    select 1 from public.profiles me where me.id = auth.uid() and me.status = 'ACTIVE' and me.role = 'TEAM_HEAD'
       and ((t.scope_type = 'TEAM' and t.team_id = me.team_id)
         or (t.scope_type = 'DEPARTMENT' and t.department_id = private.base_department(me.department_id))
         or (t.scope_type = 'EMPLOYEE' and private.tc_can_view(t.profile_id))))
$$;
revoke all on function private.sm_demo_target_visible(public.sales_motivation_demo_targets) from public, anon, authenticated;

-- { canManage, options: { departments, teams, people }, items }: the targets the caller may see (newest first), and what they may choose in the form
create or replace function public.sales_motivation_demo_targets_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_options jsonb;
  v_items jsonb;
begin
  if not (private.is_hr_staff() or private.tc_can_manage(null) or exists (select 1 from public.profiles me
            where me.id = auth.uid() and me.status = 'ACTIVE' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD'))) then
    raise exception 'FORBIDDEN: Only HR and management see the demo targets.' using errcode = '42501';
  end if;
  with ba as materialized (
    select p.id, p.full_name, p.department_id, p.team_id, t.name as team, coalesce(d.facet_of, d.id) as base_id
      from public.profiles p join public.teams t on t.id = p.team_id and t.department_id = p.department_id join public.departments d on d.id = p.department_id
     where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and t.division = 'SALES'),
  depts as materialized (select x.id, private.tc_can_manage(x.id) as ok from (select department_id as id from ba union select base_id from ba) x),
  mine as materialized (select b.* from ba b join depts k on k.id = b.department_id and k.ok)
  select jsonb_build_object(
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d
                              where d.id in (select m.base_id from mine m join depts k on k.id = m.base_id and k.ok)), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'department', x.department) order by x.department, x.name)
                         from (select distinct m.team_id as id, m.team as name, d.name as department from mine m join public.departments d on d.id = m.department_id) x), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.full_name, 'team', m.team) order by m.full_name) from mine m), '[]'::jsonb))
    into v_options;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'scopeType', q.scope_type,
           'name', case q.scope_type when 'DEPARTMENT' then (select d.name from public.departments d where d.id = q.department_id)
                                     when 'TEAM' then (select t.name from public.teams t where t.id = q.team_id)
                                     else (select x.full_name from public.profiles x where x.id = q.profile_id) end,
           'dailyDemos', q.daily_demos, 'effectiveFrom', q.effective_from, 'effectiveTo', q.effective_to, 'note', q.note,
           'state', case when q.effective_from > v_today then 'PLANNED' when q.effective_to is null or q.effective_to >= v_today then 'CURRENT' else 'ENDED' end,
           'by', (select x.full_name from public.profiles x where x.id = q.created_by), 'at', q.created_at,
           'canManage', private.tc_can_manage(q.dept))
         order by (q.effective_to is null or q.effective_to >= v_today) desc, q.effective_from desc, q.created_at desc), '[]'::jsonb)
    into v_items
    from (select t.*, private.sm_demo_target_dept(t) as dept from public.sales_motivation_demo_targets t where private.sm_demo_target_visible(t)
           order by (t.effective_to is null or t.effective_to >= v_today) desc, t.effective_from desc, t.created_at desc limit 300) q;
  return jsonb_build_object('available', true, 'today', v_today, 'canManage', jsonb_array_length(v_options->'people') > 0, 'options', v_options, 'items', v_items);
end $$;
revoke all on function public.sales_motivation_demo_targets_list() from public, anon;
grant execute on function public.sales_motivation_demo_targets_list() to authenticated;

-- p: { scopeType, departmentId | teamId | profileId, dailyDemos, effectiveFrom (today or later), note }. The current target of the same scope ends the
-- day before; one that had not started yet, or started the same day, is replaced (the audit log keeps both).
create or replace function public.sales_motivation_demo_target_set(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_scope text := upper(coalesce(p ->> 'scopeType', ''));
  v_key text := case v_scope when 'DEPARTMENT' then p ->> 'departmentId' when 'TEAM' then p ->> 'teamId' when 'EMPLOYEE' then p ->> 'profileId' end;
  v_id uuid := case when v_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_key::uuid end;
  v_dept uuid;
  v_from date;
  v_n numeric := case when jsonb_typeof(p -> 'dailyDemos') = 'number' then (p ->> 'dailyDemos')::numeric end;
  t public.sales_motivation_demo_targets;
begin
  if v_scope not in ('DEPARTMENT', 'TEAM', 'EMPLOYEE') then raise exception 'VALIDATION_ERROR: Choose where the target applies.' using errcode = 'P0001'; end if;
  -- the department is looked up from the team or the person: a department id sent along with them is ignored
  v_dept := case v_scope when 'DEPARTMENT' then private.base_department(v_id) when 'TEAM' then (select x.department_id from public.teams x where x.id = v_id)
                         else (select x.department_id from public.profiles x where x.id = v_id) end;
  if not private.tc_can_manage(v_dept) then
    raise exception 'FORBIDDEN: Only the department''s head, its CEO, the HR Department Head or the Super Admin set demo targets.' using errcode = '42501';
  end if;
  if v_scope = 'EMPLOYEE' and private.sm_role_of(v_id) is distinct from 'BUSINESS_ASSOCIATE' then
    raise exception 'VALIDATION_ERROR: Choose a Business Associate.' using errcode = 'P0001';
  end if;
  if v_scope = 'TEAM' and not exists (select 1 from public.teams x where x.id = v_id and x.division = 'SALES') then
    raise exception 'VALIDATION_ERROR: Choose a Sales team.' using errcode = 'P0001';
  end if;
  if v_dept is null then raise exception 'VALIDATION_ERROR: Choose the department the target applies to.' using errcode = 'P0001'; end if;
  if v_n is null or v_n <> trunc(v_n) or v_n < 1 or v_n > 100 then
    raise exception 'VALIDATION_ERROR: The daily target is a whole number of demos (1 to 100).' using errcode = 'P0001';
  end if;
  begin
    v_from := case when p ->> 'effectiveFrom' ~ '^\d{4}-\d{2}-\d{2}$' then (p ->> 'effectiveFrom')::date end;
  exception when datetime_field_overflow then v_from := null;
  end;
  if v_from is null or v_from < v_today or v_from > v_today + 366 then
    raise exception 'VALIDATION_ERROR: Choose today or a later date (within a year) for the start of the target.' using errcode = 'P0001';
  end if;
  if v_scope = 'DEPARTMENT' then v_id := v_dept; end if;

  perform pg_advisory_xact_lock(hashtext('sm_demo_target:' || v_scope || ':' || v_id));   -- two managers at the same moment: one after the other
  delete from public.sales_motivation_demo_targets x where x.scope_type = v_scope and coalesce(x.department_id, x.team_id, x.profile_id) = v_id and x.effective_from >= v_from;
  update public.sales_motivation_demo_targets x set effective_to = v_from - 1, ended_by = auth.uid()
   where x.scope_type = v_scope and coalesce(x.department_id, x.team_id, x.profile_id) = v_id and (x.effective_to is null or x.effective_to >= v_from);
  insert into public.sales_motivation_demo_targets (scope_type, department_id, team_id, profile_id, daily_demos, effective_from, note, created_by)
  values (v_scope, case when v_scope = 'DEPARTMENT' then v_id end, case when v_scope = 'TEAM' then v_id end, case when v_scope = 'EMPLOYEE' then v_id end,
          v_n::integer, v_from, nullif(left(btrim(coalesce(p ->> 'note', '')), 500), ''), auth.uid())
  returning * into t;
  perform private.write_audit('SM_DEMO_TARGET_SET', 'sales_demo_target', t.id, v_dept, t.team_id,
    jsonb_build_object('scope', v_scope, 'scopeId', v_id, 'daily', t.daily_demos, 'from', v_from));
  return public.sales_motivation_demo_targets_list();
end $$;
revoke all on function public.sales_motivation_demo_target_set(jsonb) from public, anon;
grant execute on function public.sales_motivation_demo_target_set(jsonb) to authenticated;

-- Remove a target: one in force ends yesterday (today the next wider target applies again); one that has not started yet is cancelled and the target it
-- would have replaced goes on.
create or replace function public.sales_motivation_demo_target_end(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_key uuid;
  t public.sales_motivation_demo_targets;
begin
  select * into t from public.sales_motivation_demo_targets where id = p_id;
  if t.id is null or not private.sm_demo_target_visible(t) then raise exception 'NOT_FOUND: Target not found.' using errcode = 'P0001'; end if;
  if not private.tc_can_manage(private.sm_demo_target_dept(t)) then
    raise exception 'FORBIDDEN: Only the department''s head, its CEO, the HR Department Head or the Super Admin remove demo targets.' using errcode = '42501';
  end if;
  v_key := coalesce(t.department_id, t.team_id, t.profile_id);
  perform pg_advisory_xact_lock(hashtext('sm_demo_target:' || t.scope_type || ':' || v_key));
  select * into t from public.sales_motivation_demo_targets where id = p_id for update;
  if t.id is null then raise exception 'NOT_FOUND: Target not found.' using errcode = 'P0001'; end if;
  if t.effective_to is not null and t.effective_to < v_today then raise exception 'CONFLICT: This target has already ended.' using errcode = 'P0001'; end if;
  if t.effective_from >= v_today then
    delete from public.sales_motivation_demo_targets where id = t.id;
    if t.effective_from > v_today then
      update public.sales_motivation_demo_targets x set effective_to = null, ended_by = null
       where x.scope_type = t.scope_type and coalesce(x.department_id, x.team_id, x.profile_id) = v_key and x.effective_to = t.effective_from - 1;
    end if;
  else
    update public.sales_motivation_demo_targets set effective_to = v_today - 1, ended_by = auth.uid() where id = t.id;
  end if;
  perform private.write_audit('SM_DEMO_TARGET_ENDED', 'sales_demo_target', t.id, private.sm_demo_target_dept(t), t.team_id,
    jsonb_build_object('scope', t.scope_type, 'scopeId', v_key, 'daily', t.daily_demos, 'from', t.effective_from));
  return public.sales_motivation_demo_targets_list();
end $$;
revoke all on function public.sales_motivation_demo_target_end(uuid) from public, anon;
grant execute on function public.sales_motivation_demo_target_end(uuid) to authenticated;
