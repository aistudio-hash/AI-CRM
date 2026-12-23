-- =============================================================================
-- Sales Motivation, stage 5: push notices and the scheduled reminder and summaries (docs/SALES_MOTIVATION.md)
--
--  Needs stages 1 to 4 (20270608000100, 20270609000100, 20270609000200, 20270613000100). Safe to run twice. Nothing is deleted; the system stays
--  switched off until the Managing Director switches it on, and while it is off every function here returns at once and writes nothing.
--
--  1. PUSH. Every motivation notice that reaches the bell is also pushed to the person's devices (the existing outbox, notification_deliveries), unless
--     the Managing Director turned push off, or it is the quiet hours (then the notice is in the app only). A new delivery kind SALES_MOTIVATION: the
--     check constraint is restated with the full latest list (ATTENDANCE_REMINDER, TEST, SA_ATTENDANCE, COMPANY_NOTICE, MEETING + the new one). One
--     delivery per notice and device, tag 'sm-<event id>', so the delivery status of a notice can be read back. A tap opens the CRM.
--  2. SCHEDULED NOTICES, India time, all through private.sm_emit (so the quiet hours, the daily cap and the cooldown apply and every notice is
--     recorded once, with its reason when it was held back):
--       * daily reminder at the reminder time (default 17:30, within 3 hours after it): what is still open today (calls to the target, demos to the
--         target, follow-ups pending). Nothing is sent to a person who has nothing open.
--       * weekly summary on Monday (from 09:30): last week, Monday to Sunday.
--       * monthly summary on the 1st (from 09:30): the month that ended.
--     public.sales_motivation_schedule_run(now) does it, service_role only, called from the 5-minute run. It is idempotent: a small log
--     (sales_motivation_schedule_log) holds one row per job, period and person, so a late or repeated run changes nothing; each run handles a bounded
--     number of people and a time budget, the next run continues.
--  3. SETTINGS: reminder_time (default 17:30) and summaries_enabled (default on). The reminder time must be outside the quiet hours.
--  4. The delivery status in the Managing Director's list now carries the push outcome of each notice (devices, delivered, waiting, failed).
--
--  Read the numbers from the same sources as stages 2 to 4; nothing about salary, wallet or incentives is touched. Email stays off.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Settings, the push kind, the schedule log
-- ---------------------------------------------------------------------------
alter table public.sales_motivation_settings add column if not exists reminder_time time not null default '17:30';
alter table public.sales_motivation_settings add column if not exists summaries_enabled boolean not null default true;

alter table public.notification_deliveries drop constraint if exists notification_deliveries_kind_check;
alter table public.notification_deliveries add constraint notification_deliveries_kind_check
  check (kind in ('ATTENDANCE_REMINDER', 'TEST', 'SA_ATTENDANCE', 'COMPANY_NOTICE', 'MEETING', 'SALES_MOTIVATION'));

create table if not exists public.sales_motivation_schedule_log (
  job text not null check (job in ('DAILY_REMINDER', 'WEEKLY_SUMMARY', 'MONTHLY_SUMMARY')),
  period_key text not null check (length(period_key) between 4 and 20),       -- the India day (reminder), the first day of the week or month summarised
  profile_id uuid not null references public.profiles (id) on delete cascade,
  outcome text not null check (outcome in ('NOTICE', 'NOTHING_DUE', 'FAILED')),
  created_at timestamptz not null default now(),
  primary key (job, period_key, profile_id)
);
create index if not exists sales_motivation_schedule_log_created_idx on public.sales_motivation_schedule_log (created_at);
alter table public.sales_motivation_schedule_log enable row level security;
revoke all on table public.sales_motivation_schedule_log from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The settings functions (stage 1) with the two new settings
-- ---------------------------------------------------------------------------
create or replace function private.sm_settings_json(s public.sales_motivation_settings)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('enabled', s.enabled, 'quietStart', to_char(s.quiet_start, 'HH24:MI'), 'quietEnd', to_char(s.quiet_end, 'HH24:MI'),
    'dailyCap', s.daily_cap, 'cooldownMinutes', s.cooldown_minutes, 'pushEnabled', s.push_enabled, 'emailEnabled', s.email_enabled,
    'successfulCallSeconds', s.successful_call_seconds, 'reminderTime', to_char(s.reminder_time, 'HH24:MI'), 'summariesEnabled', s.summaries_enabled,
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
    if k not in ('enabled', 'quietStart', 'quietEnd', 'dailyCap', 'cooldownMinutes', 'pushEnabled', 'emailEnabled', 'successfulCallSeconds', 'reminderTime', 'summariesEnabled') then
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
  perform private.write_audit('SM_SETTINGS_UPDATED', 'sales_motivation', null, null, null, p);
  return private.sm_settings_json(s);
end $$;
revoke all on function public.sales_motivation_settings_set(jsonb) from public, anon;
grant execute on function public.sales_motivation_settings_set(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The writer of notices (stage 1) with the push
-- ---------------------------------------------------------------------------
-- As before, plus: when the notice reaches the bell, it is queued for the person's devices (at most the 10 newest) unless push is off or it is the quiet hours.
-- A reminder or a target notice is worth little hours later, so it expires after 3 hours; an achievement after 24.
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
    when not (p_category = 'ACHIEVEMENT' and coalesce(p_points, 0) > 0)
         and (select count(*) from public.sales_motivation_events e
               where e.profile_id = p_profile and e.status = 'SENT' and e.day = p_day and e.id <> v_event) >= s.daily_cap then 'DAILY_CAP'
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
-- 4. The numbers of a period for a list of people (the same sources as the leaderboard, without its scope check: the runner is the server itself)
-- ---------------------------------------------------------------------------
create or replace function private.sm_summary_rows(p_ids uuid[], p_from date, p_to date)
returns table (id uuid, points bigint, calls bigint, demos bigint, wins bigint)
language sql stable security definer set search_path = '' as $$
  with people as materialized (select unnest(p_ids) as id),
  pts as (
    select l.profile_id, sum(l.points) as points
      from public.sales_motivation_points l
     where l.profile_id in (select id from people) and l.day between p_from and p_to
     group by l.profile_id),
  calls as (
    select x.profile_id, count(*) as calls
      from (select distinct on (c.connection_id, c.external_id) m.profile_id
              from (select distinct m0.connection_id, m0.external_employee_id from public.crocodial_employee_mappings m0
                     where m0.profile_id in (select id from people) and m0.status in ('APPROVED', 'REVOKED')) k
              join public.crocodial_ext_calls c on c.connection_id = k.connection_id and c.called_by_ext = k.external_employee_id
              join public.crocodial_employee_mappings m on m.connection_id = c.connection_id and m.external_employee_id = c.called_by_ext
                   and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null and m.effective_from <= c.call_at
                   and (m.ended_at is null or m.ended_at > c.call_at)
             where c.call_type = 'outgoing' and c.missing_since is null
               and c.call_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.call_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
             order by c.connection_id, c.external_id, m.effective_from desc) x
     where x.profile_id in (select id from people)
     group by x.profile_id),
  dm as (
    select d.assigned_to as profile_id, count(*) as demos
      from public.ba_demos d
     where d.assigned_to in (select id from people) and d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null
       and d.starts_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and d.starts_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
     group by d.assigned_to),
  won as (
    select w.profile_id, count(distinct w.customer_id) as wins
      from (select c.owner_id as profile_id, c.id as customer_id
              from public.customers c
             where c.owner_id in (select id from people)
               and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
               and c.stage_changed_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
            union
            select b.telecaller_id, c.id
              from public.ba_contacts b join public.customers c on c.id = b.lead_id
             where b.telecaller_id in (select id from people)
               and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
               and c.stage_changed_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')) w
     group by w.profile_id)
  select p.id, coalesce(pts.points, 0), coalesce(calls.calls, 0), coalesce(dm.demos, 0), coalesce(won.wins, 0)
    from people p
    left join pts on pts.profile_id = p.id
    left join calls on calls.profile_id = p.id
    left join dm on dm.profile_id = p.id
    left join won on won.profile_id = p.id
$$;
revoke all on function private.sm_summary_rows(uuid[], date, date) from public, anon, authenticated;

-- "5 calls", "1 call"
create or replace function private.sm_count_text(n numeric, p_word text)
returns text language sql immutable set search_path = '' as $$
  select n::bigint::text || ' ' || p_word || case when n = 1 then '' else 's' end
$$;
revoke all on function private.sm_count_text(numeric, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. What the notices say
-- ---------------------------------------------------------------------------
-- the daily reminder: what is still open today; null when nothing is (a person who is on target and has no follow-ups pending gets no reminder)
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
    t := private.sm_target(v_role, 'DEMOS_COMPLETED', p_day, false);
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

-- the weekly / monthly summary text from the numbers of the period; null when the person did nothing in it
create or replace function private.sm_summary_text(p uuid, p_role text, p_label text, p_from date, p_to date, p_points bigint, p_calls bigint, p_demos bigint,
                                                   p_wins bigint, p_monthly boolean, p_closing text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_pct integer;
  v_text text;
  w record;
  v_target numeric;
begin
  if coalesce(p_points, 0) = 0 and coalesce(p_calls, 0) = 0 and coalesce(p_demos, 0) = 0 and coalesce(p_wins, 0) = 0 then return null; end if;
  v_pct := private.sm_range_percent(p, p_role, p_from, p_to, case p_role when 'TELECALLER' then p_calls when 'BUSINESS_PARTNER' then null else p_demos end);
  v_text := p_label || ': ' ||
    case when p_role = 'TELECALLER' then 'you made ' || private.sm_count_text(p_calls, 'call')
         when p_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then 'you completed ' || private.sm_count_text(p_demos, 'demo')
         else 'you were active' end
    || case when p_wins > 0 then ', won ' || private.sm_count_text(p_wins, 'customer') else '' end
    || ' and earned ' || p_points || ' motivation points.';
  if v_pct is not null then
    v_text := v_text || ' That is ' || v_pct || '% of your ' || case when p_role = 'TELECALLER' then 'call' else 'demo' end || ' target.';
  end if;
  if p_monthly and p_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    v_target := private.sm_target(p_role, 'REVENUE', p_to, true);
    if v_target is not null then
      select * into w from private.sm_month_wins(p, p_from);
      v_text := v_text || ' Revenue won: ' || floor(coalesce(w.revenue, 0))::bigint || ' (' || floor(coalesce(w.revenue, 0) * 100 / v_target)::integer || '% of your monthly target).';
    end if;
  end if;
  return v_text || ' ' || p_closing;
end $$;
revoke all on function private.sm_summary_text(uuid, text, text, date, date, bigint, bigint, bigint, bigint, boolean, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. The scheduled run (service_role only; the Worker calls it on its 5-minute run)
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_schedule_run(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.sales_motivation_settings := private.sm_settings();
  v_day date := private.sm_day(p_now);
  v_sec numeric := extract(epoch from (p_now at time zone 'Asia/Kolkata')::time);
  v_start timestamptz := clock_timestamp();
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
  if not s.enabled then return jsonb_build_object('reminders', 0, 'weekly', 0, 'monthly', 0, 'skipped', 'DISABLED'); end if;
  if not s.summaries_enabled then return jsonb_build_object('reminders', 0, 'weekly', 0, 'monthly', 0, 'skipped', 'SUMMARIES_OFF'); end if;
  if private.sm_is_quiet(p_now) then return jsonb_build_object('reminders', 0, 'weekly', 0, 'monthly', 0, 'skipped', 'QUIET_HOURS'); end if;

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
  return jsonb_build_object('reminders', v_rem, 'weekly', v_wk, 'monthly', v_mo);
end $$;
revoke all on function public.sales_motivation_schedule_run(timestamptz) from public, anon, authenticated;
grant execute on function public.sales_motivation_schedule_run(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 7. The delivery status (stage 4) with the push outcome of each notice
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_deliveries(p_from date default null, p_to date default null, p_status text default 'ALL',
  p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_from date := coalesce(p_from, v_today - 6);
  v_to date := coalesce(p_to, v_today);
  v_status text := upper(coalesce(nullif(btrim(p_status), ''), 'ALL'));
  v_total integer;
  v_items jsonb;
begin
  if v_status not in ('ALL', 'SENT', 'SUPPRESSED', 'UNREAD') then raise exception 'VALIDATION_ERROR: Choose All, Sent, Held back or Unread.' using errcode = 'P0001'; end if;
  if v_to < v_from or v_to - v_from > 92 then raise exception 'VALIDATION_ERROR: Choose a range of at most 93 days.' using errcode = 'P0001'; end if;
  if p_page is null or p_page < 1 or p_page > 10000 then raise exception 'VALIDATION_ERROR: Choose a page from 1.' using errcode = 'P0001'; end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 50 then raise exception 'VALIDATION_ERROR: Choose 1 to 50 rows a page.' using errcode = 'P0001'; end if;
  perform 1 from private.sm_scope_people(null, null) limit 1;                         -- the scope check (refuses everybody but the three viewing roles)

  with people as materialized (select s.id, s.full_name, s.sales_role from private.sm_scope_people(null, null) s),
  rows as (
    select e.id, e.profile_id, p.full_name, p.sales_role, e.kind, e.category, e.day, e.points, e.status, e.suppressed_reason, e.occurred_at,
           n.title, n.read_at
      from public.sales_motivation_events e
      join people p on p.id = e.profile_id
      left join public.notifications n on n.id = e.notification_id
     where e.day between v_from and v_to
       and case v_status when 'SENT' then e.status = 'SENT' when 'SUPPRESSED' then e.status = 'SUPPRESSED'
                         when 'UNREAD' then e.status = 'SENT' and n.read_at is null else true end),
  page as (select * from rows order by occurred_at desc, id limit p_page_size offset (p_page - 1) * p_page_size)
  select (select count(*) from rows),
         coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'profileId', x.profile_id, 'name', x.full_name, 'role', x.sales_role, 'kind', x.kind, 'category', x.category,
           'title', x.title, 'day', x.day, 'points', x.points, 'status', x.status, 'reason', x.suppressed_reason, 'occurredAt', x.occurred_at, 'readAt', x.read_at,
           'push', jsonb_build_object('devices', coalesce(d.devices, 0), 'delivered', coalesce(d.delivered, 0), 'waiting', coalesce(d.waiting, 0), 'failed', coalesce(d.failed, 0)))
           order by x.occurred_at desc, x.id), '[]'::jsonb)
    into v_total, v_items
    from page x
    left join lateral (
      select count(*)::int as devices,
             count(*) filter (where nd.status = 'ACCEPTED_BY_PUSH_SERVICE')::int as delivered,
             count(*) filter (where nd.status in ('PENDING', 'PROCESSING', 'RETRY_PENDING'))::int as waiting,
             count(*) filter (where nd.status in ('FAILED', 'EXPIRED', 'CANCELLED'))::int as failed
        from public.notification_deliveries nd
       where nd.kind = 'SALES_MOTIVATION' and nd.profile_id = x.profile_id and nd.tag = 'sm-' || x.id) d on true;
  return jsonb_build_object('from', v_from, 'to', v_to, 'status', v_status, 'total', v_total, 'page', p_page, 'pageSize', p_page_size, 'items', v_items);
end $$;
revoke all on function public.sales_motivation_deliveries(date, date, text, integer, integer) from public, anon;
grant execute on function public.sales_motivation_deliveries(date, date, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
