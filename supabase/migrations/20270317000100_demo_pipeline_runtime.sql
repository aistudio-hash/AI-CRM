-- Global client demo pipeline, phase 3: during and after the demo (docs/superpowers/specs/2026-11-29-global-demo-pipeline-design.md).
--   * the Business Associate taps Start / End (with the outcome); marks a client no-show; hands a demo back before it starts;
--   * every 5 minutes (the attendance-reminders run): a demo still running close to the BA's next demo asks the BA "running long?";
--     when they hand it over, or do not answer by 5 minutes before, the next demo is re-matched to another free BA at the same time
--     (the client is told the new BA's name, same time and link); when nobody is free the client is told it starts late;
--     a BA who has not started 15 minutes after the start is recorded as a BA no-show;
--   * suggested demo lengths per product from the real durations (shown to the CEO; never changed automatically).
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
alter table public.ba_demos add column if not exists overrun_prompted_at timestamptz;
alter table public.ba_demos add column if not exists overrun_answer text;
do $$ begin
  alter table public.ba_demos add constraint ba_demos_overrun_answer_check check (overrun_answer is null or overrun_answer in ('HAND_OVER', 'WILL_MAKE_IT'));
exception when duplicate_object then null; end $$;
create index if not exists ba_demos_running_idx on public.ba_demos (assigned_to) where started_at is not null and ended_at is null;

-- the client's e-mails about a demo: a new Business Associate (same time, same link) and "it starts a little late"
alter table public.meeting_mail_outbox drop constraint if exists meeting_mail_outbox_kind_check;
alter table public.meeting_mail_outbox add constraint meeting_mail_outbox_kind_check
  check (kind in ('REQUEST_RECEIVED', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED', 'DECLINED', 'PROPOSED', 'REMINDER_24H', 'REMINDER_1H', 'QUEUE_CONFIRMED',
                  'HOST_CHANGED', 'RUNNING_LATE'));

-- ---------------------------------------------------------------------------
-- 2. Matching again: any suitable BA (the client's own BA is not fixed when the demo is re-matched)
-- ---------------------------------------------------------------------------
create or replace function private.demo_candidates_open(p_service text, p_language text)
returns table (ba_id uuid, speaks boolean) language sql stable security definer set search_path = '' as $$
  with skilled as (
    select p.id from public.profiles p join public.ba_product_skills s on s.ba_id = p.id and s.active and s.service_code = p_service
     where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE'),
  speakers as (
    select k.id from skilled k join public.staff_locale l on l.profile_id = k.id where p_language is not null and lower(p_language) = any(l.language_codes))
  select k.id, true from skilled k where p_language is null or k.id in (select id from speakers)
  union all
  select k.id, false from skilled k where p_language is not null and not exists (select 1 from speakers)
$$;
revoke all on function private.demo_candidates_open(text, text) from public, anon, authenticated;

-- The least-loaded free BA for this demo's own time, other than its BA. Google busy is not visible to the scheduled run (the database
-- cannot read calendars): the BA's CRM meetings and demos are, and the BA is told and can hand it back again.
create or replace function private.demo_rematch_pick(d public.ba_demos)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.ba_id from private.demo_candidates_open(coalesce(d.service_code, ''), d.language) c
   where c.ba_id <> d.assigned_to
     and private.demo_ba_free(c.ba_id, d.starts_at, d.ends_at + make_interval(mins => coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15)), '[]'::jsonb, d.id)
   order by (select count(*) from public.ba_demos x where x.assigned_to = c.ba_id and x.status <> 'CANCELLED'
               and x.starts_at >= date_trunc('week', d.starts_at) and x.starts_at < date_trunc('week', d.starts_at) + interval '7 days'),
            (select max(x.starts_at) from public.ba_demos x where x.assigned_to = c.ba_id and x.status <> 'CANCELLED') nulls first, c.ba_id
   limit 1
$$;
revoke all on function private.demo_rematch_pick(public.ba_demos) from public, anon, authenticated;

-- Move a demo to another BA at the same time. Returns the new BA, or null when nobody is free. p_kind: HANDED_BACK (the BA asked) or
-- REMATCHED (the scheduled run, because the BA's previous demo runs long).
create or replace function private.demo_rematch(p_id uuid, p_kind text, p_actor uuid, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  v_new uuid;
  v_old uuid;
  m public.meetings;
begin
  select * into d from public.ba_demos where id = p_id for update;
  if d.id is null or d.status not in ('SCHEDULED', 'RESCHEDULED') or d.started_at is not null then return null; end if;
  v_old := d.assigned_to;
  v_new := private.demo_rematch_pick(d);
  if v_new is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_new::text));
  perform private.mtg_lock_host(v_new);
  -- checked again inside the new BA's lock
  if not private.demo_ba_free(v_new, d.starts_at, d.ends_at, '[]'::jsonb, d.id) then return null; end if;
  update public.ba_demos set assigned_to = v_new, handed_back_from = v_old, rematch_count = rematch_count + 1, updated_at = now() where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, p_kind, p_actor, jsonb_build_object('from', v_old, 'to', v_new, 'reason', p_reason));
  -- the client: the new BA's name, the same time and link
  select * into m from public.meetings where source_type = 'ba_demo' and source_id = d.id;
  if m.id is not null then perform private.mtg_mail_externals(m, 'HOST_CHANGED'); end if;
  perform private.notify(v_new, 'BA_DEMO_REASSIGNED', 'A demo was given to you',
    format('%s at %s (%s).', d.title, to_char(d.starts_at at time zone coalesce((select timezone from public.staff_locale where profile_id = v_new), 'Asia/Kolkata'), 'DD Mon HH12:MI AM'),
           case p_kind when 'HANDED_BACK' then 'handed back by its Business Associate' else 'its Business Associate''s previous demo is running long' end), 'ba_demo', d.id);
  perform private.notify(v_old, 'BA_DEMO_REASSIGNED', 'Your next demo was handed over', format('%s now goes to %s.', d.title, (select full_name from public.profiles where id = v_new)), 'ba_demo', d.id);
  if d.booked_by is not null then
    perform private.notify(d.booked_by, 'BA_DEMO_REASSIGNED', 'Demo moved to another Business Associate',
      format('%s: same time, now with %s.', d.title, (select full_name from public.profiles where id = v_new)), 'ba_demo', d.id);
  end if;
  perform private.write_audit('DEMO_' || p_kind, 'ba_demo', d.id, (select department_id from public.profiles where id = v_new), null, jsonb_build_object('from', v_old, 'to', v_new));
  return v_new;
end $$;
revoke all on function private.demo_rematch(uuid, text, uuid, text) from public, anon, authenticated;

-- The demo's client is told it starts a little late (once), with the meeting's private link to reschedule.
create or replace function private.demo_late_notice(p_id uuid, p_minutes integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  m public.meetings;
begin
  select * into d from public.ba_demos where id = p_id for update;
  if d.id is null or d.late_notice_sent_at is not null then return; end if;
  update public.ba_demos set late_notice_sent_at = now() where id = d.id;
  select * into m from public.meetings where source_type = 'ba_demo' and source_id = d.id;
  if m.id is not null then
    update public.meetings set decision_note = format('about %s minutes', greatest(p_minutes, 5)) where id = m.id returning * into m;
    perform private.mtg_mail_externals(m, 'RUNNING_LATE');
  end if;
  insert into public.ba_demo_events (demo_id, kind, data) values (d.id, 'LATE_NOTICE', jsonb_build_object('minutes', p_minutes));
  if d.booked_by is not null then
    perform private.notify(d.booked_by, 'BA_DEMO_RUNNING_LATE', 'A demo starts late',
      format('%s starts about %s minutes late: no other Business Associate is free. The client was told by e-mail.', d.title, greatest(p_minutes, 5)), 'ba_demo', d.id);
  end if;
end $$;
revoke all on function private.demo_late_notice(uuid, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The Business Associate during the day
-- ---------------------------------------------------------------------------
create or replace function private.demo_mine(p_id uuid)
returns public.ba_demos language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
begin
  select * into d from public.ba_demos where id = p_id for update;
  if d.id is null or d.assigned_to is distinct from private.my_id() then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001'; end if;
  return d;
end $$;
revoke all on function private.demo_mine(uuid) from public, anon, authenticated;

-- The next demo of the same BA after this one (the one an overrun would delay).
create or replace function private.demo_next_of(d public.ba_demos)
returns public.ba_demos language sql stable security definer set search_path = '' as $$
  select x.* from public.ba_demos x
   where x.assigned_to = d.assigned_to and x.id <> d.id and x.status in ('SCHEDULED', 'RESCHEDULED') and x.started_at is null and x.starts_at >= d.starts_at
   order by x.starts_at limit 1
$$;
revoke all on function private.demo_next_of(public.ba_demos) from public, anon, authenticated;

create or replace function private.demo_day_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.demo_row(d) || jsonb_build_object(
    'running', d.started_at is not null and d.ended_at is null,
    'authorisedPersonAttended', d.authorised_person_attended,
    'overrunPrompted', d.overrun_prompted_at is not null and d.ended_at is null, 'overrunAnswer', d.overrun_answer,
    'handedBackFrom', (select p.full_name from public.profiles p where p.id = d.handed_back_from),
    'next', (select jsonb_build_object('id', n.id, 'title', n.title, 'startsAt', n.starts_at) from private.demo_next_of(d) n where n.id is not null),
    'canStart', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and now() >= d.starts_at - interval '15 minutes',
    'canHandBack', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and d.starts_at > now())
$$;
revoke all on function private.demo_day_row(public.ba_demos) from public, anon, authenticated;

-- The BA's demos of a day (their own time zone; default today), in order.
create or replace function public.demo_day(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := coalesce((select l.timezone from public.staff_locale l where l.profile_id = private.my_id()),
                        (select h.timezone from public.meeting_host_settings h where h.host_id = private.my_id()), 'Asia/Kolkata');
  v_day date := coalesce(p_day, (now() at time zone v_tz)::date);
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return jsonb_build_object('day', v_day, 'timezone', v_tz,
    'items', coalesce((select jsonb_agg(private.demo_day_row(d) order by d.starts_at) from public.ba_demos d
                        where d.assigned_to = private.my_id() and (d.starts_at at time zone v_tz)::date = v_day and d.status <> 'CANCELLED'), '[]'::jsonb));
end $$;
revoke all on function public.demo_day(date) from public, anon;
grant execute on function public.demo_day(date) to authenticated;

create or replace function public.demo_start(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
begin
  if d.status not in ('SCHEDULED', 'RESCHEDULED') then raise exception 'CONFLICT: This demo is %.', lower(d.status) using errcode = 'P0001'; end if;
  if d.started_at is not null then return private.demo_day_row(d); end if;
  if now() < d.starts_at - interval '15 minutes' then raise exception 'VALIDATION_ERROR: A demo can be started at most 15 minutes early.' using errcode = 'P0001'; end if;
  update public.ba_demos set started_at = now(), no_show = case when no_show = 'BA' then null else no_show end, updated_at = now() where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id) values (d.id, 'STARTED', private.my_id());
  return private.demo_day_row(d);
end $$;
revoke all on function public.demo_start(uuid) from public, anon;
grant execute on function public.demo_start(uuid) to authenticated;

-- End the demo: completed (with whether the client's authorised person attended: the demo incentive needs it) or not completed.
create or replace function public.demo_end(p_id uuid, p_completed boolean, p_authorised boolean default false, p_feedback text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  if d.started_at is null then raise exception 'VALIDATION_ERROR: Start the demo first.' using errcode = 'P0001'; end if;
  if d.ended_at is not null then raise exception 'CONFLICT: This demo has ended already.' using errcode = 'P0001'; end if;
  if p_completed is null then raise exception 'VALIDATION_ERROR: Say whether the demo was completed.' using errcode = 'P0001'; end if;
  if v_feedback is not null and length(v_feedback) > 3000 then raise exception 'VALIDATION_ERROR: Keep the feedback under 3000 characters.' using errcode = 'P0001'; end if;
  update public.ba_demos set ended_at = now(), feedback = coalesce(v_feedback, feedback),
         status = case when p_completed then 'COMPLETED' else 'CANCELLED' end,
         authorised_person_attended = p_completed and coalesce(p_authorised, false), updated_at = now()
   where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'ENDED', private.my_id(), jsonb_build_object('minutes', round(extract(epoch from d.ended_at - d.started_at) / 60)));
  if p_completed then
    insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'COMPLETED', private.my_id(), jsonb_build_object('authorisedPersonAttended', d.authorised_person_attended));
    perform private.ba_event(d.contact_id, 'DEMO', format('Demo "%s" completed.', d.title));
    perform private.ba_advance(d.contact_id, 'SCOPE_PENDING', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING', 'DEMO_SCHEDULED']);
  elsif not exists (select 1 from public.ba_demos x where x.contact_id = d.contact_id and x.status in ('SCHEDULED', 'RESCHEDULED')) then
    perform private.ba_advance(d.contact_id, 'IN_PROGRESS', array['DEMO_SCHEDULED']);
  end if;
  return private.demo_day_row(d);
end $$;
revoke all on function public.demo_end(uuid, boolean, boolean, text) from public, anon;
grant execute on function public.demo_end(uuid, boolean, boolean, text) to authenticated;

-- The client did not come (from the start time on).
create or replace function public.demo_client_no_show(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
begin
  if d.status not in ('SCHEDULED', 'RESCHEDULED') then raise exception 'CONFLICT: This demo is %.', lower(d.status) using errcode = 'P0001'; end if;
  if now() < d.starts_at then raise exception 'VALIDATION_ERROR: A client can be marked absent only once the demo has started.' using errcode = 'P0001'; end if;
  update public.ba_demos set no_show = 'CLIENT', status = 'CANCELLED', ended_at = coalesce(ended_at, now()), updated_at = now() where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'NO_SHOW', private.my_id(), jsonb_build_object('who', 'CLIENT'));
  if d.booked_by is not null then
    perform private.notify(d.booked_by, 'BA_DEMO_NO_SHOW', 'The client did not join the demo', format('%s: call the client to book another time.', d.title), 'ba_demo', d.id);
  end if;
  return private.demo_day_row(d);
end $$;
revoke all on function public.demo_client_no_show(uuid) from public, anon;
grant execute on function public.demo_client_no_show(uuid) to authenticated;

-- Hand a demo back before it starts: another free BA takes it at the same time, or the BA is told nobody is free.
create or replace function public.demo_hand_back(p_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
  v_new uuid;
begin
  if d.status not in ('SCHEDULED', 'RESCHEDULED') or d.started_at is not null or d.starts_at <= now() then
    raise exception 'CONFLICT: Only a demo that has not started can be handed back.' using errcode = 'P0001';
  end if;
  if p_reason is not null and length(p_reason) > 500 then raise exception 'VALIDATION_ERROR: Keep the reason under 500 characters.' using errcode = 'P0001'; end if;
  v_new := private.demo_rematch(d.id, 'HANDED_BACK', private.my_id(), nullif(btrim(p_reason), ''));
  if v_new is null then
    raise exception 'CONFLICT: No other Business Associate is free at that time. Ask your Department Head, or keep the demo.' using errcode = 'P0001';
  end if;
  select * into d from public.ba_demos where id = d.id;
  return private.demo_row(d);
end $$;
revoke all on function public.demo_hand_back(uuid, text) from public, anon;
grant execute on function public.demo_hand_back(uuid, text) to authenticated;

-- The answer to "running long?" on the demo that is running: hand over the next demo now, or keep it.
create or replace function public.demo_overrun_answer(p_id uuid, p_answer text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
  n public.ba_demos;
  v_new uuid;
begin
  if p_answer not in ('HAND_OVER', 'WILL_MAKE_IT') then raise exception 'VALIDATION_ERROR: Choose hand over or I will make it.' using errcode = 'P0001'; end if;
  if d.started_at is null or d.ended_at is not null then raise exception 'CONFLICT: This demo is not running.' using errcode = 'P0001'; end if;
  update public.ba_demos set overrun_answer = p_answer, overrun_prompted_at = coalesce(overrun_prompted_at, now()) where id = d.id returning * into d;
  if p_answer = 'HAND_OVER' then
    n := private.demo_next_of(d);
    if n.id is not null then
      v_new := private.demo_rematch(n.id, 'REMATCHED', private.my_id(), 'previous demo running long');
      if v_new is null then perform private.demo_late_notice(n.id, greatest(15, round(extract(epoch from now() - d.starts_at) / 60 - extract(epoch from d.ends_at - d.starts_at) / 60)::int)); end if;
    end if;
  end if;
  return private.demo_day_row(d) || jsonb_build_object('nextHandedTo', (select p.full_name from public.profiles p where p.id = v_new), 'lateNotice', n.id is not null and v_new is null);
end $$;
revoke all on function public.demo_overrun_answer(uuid, text) from public, anon;
grant execute on function public.demo_overrun_answer(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Every 5 minutes (the server's reminders run, with the service key)
-- ---------------------------------------------------------------------------
create or replace function private.demo_pipeline_tick()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.demo_settings;
  r record;
  rd public.ba_demos;
  n public.ba_demos;
  v_new uuid;
  v_prompted integer := 0;
  v_rematched integer := 0;
  v_late integer := 0;
  v_noshow integer := 0;
begin
  select * into s from public.demo_settings where id;
  -- a demo still running close to the BA's next demo
  for rd in select d.* from public.ba_demos d where d.started_at is not null and d.ended_at is null and d.status in ('SCHEDULED', 'RESCHEDULED') loop
    n := private.demo_next_of(rd);
    continue when n.id is null or n.starts_at > now() + make_interval(mins => s.overrun_warning_minutes);
    if rd.overrun_prompted_at is null then
      update public.ba_demos set overrun_prompted_at = now() where id = rd.id;
      insert into public.ba_demo_events (demo_id, kind, data) values (rd.id, 'RUNNING_LONG', jsonb_build_object('next', n.id));
      perform private.notify(rd.assigned_to, 'BA_DEMO_RUNNING_LONG', 'Running long?',
        format('Your next demo (%s) starts at %s. Hand it over to another Business Associate, or tap "I''ll make it".', n.title,
               to_char(n.starts_at at time zone coalesce((select timezone from public.staff_locale where profile_id = rd.assigned_to), 'Asia/Kolkata'), 'HH12:MI AM')),
        'ba_demo', rd.id, null, 'urgent');
      v_prompted := v_prompted + 1;
    end if;
    -- no answer by 5 minutes before the next start: it is running long
    if rd.overrun_answer is null and n.starts_at <= now() + interval '5 minutes' then
      update public.ba_demos set overrun_answer = 'HAND_OVER' where id = rd.id;
      v_new := private.demo_rematch(n.id, 'REMATCHED', null, 'previous demo running long (no answer)');
      if v_new is not null then v_rematched := v_rematched + 1;
      else
        perform private.demo_late_notice(n.id, greatest(15, s.overrun_warning_minutes));
        v_late := v_late + 1;
      end if;
    end if;
  end loop;
  -- the BA has not started 15 minutes after the start: a BA no-show (cleared if they start after all)
  for r in select d.id, d.assigned_to, d.booked_by, d.title from public.ba_demos d
            where d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and d.no_show is null and d.starts_at < now() - interval '15 minutes'
              and d.starts_at > now() - interval '1 day' loop
    update public.ba_demos set no_show = 'BA' where id = r.id;
    insert into public.ba_demo_events (demo_id, kind, data) values (r.id, 'NO_SHOW', jsonb_build_object('who', 'BA'));
    perform private.notify(r.assigned_to, 'BA_DEMO_NO_SHOW', 'Your demo has not started', format('%s started 15 minutes ago. Start it, or tell your Department Head.', r.title), 'ba_demo', r.id, null, 'urgent');
    if r.booked_by is not null then
      perform private.notify(r.booked_by, 'BA_DEMO_NO_SHOW', 'The demo has not started', format('%s: the Business Associate has not started it yet.', r.title), 'ba_demo', r.id);
    end if;
    v_noshow := v_noshow + 1;
  end loop;
  return jsonb_build_object('prompted', v_prompted, 'rematched', v_rematched, 'lateNotices', v_late, 'baNoShows', v_noshow);
end $$;
revoke all on function private.demo_pipeline_tick() from public, anon, authenticated;
create or replace function public.demo_pipeline_tick_run()
returns jsonb language sql security definer set search_path = '' as $$ select private.demo_pipeline_tick() $$;
revoke all on function public.demo_pipeline_tick_run() from public, anon, authenticated;
grant execute on function public.demo_pipeline_tick_run() to service_role;

-- ---------------------------------------------------------------------------
-- 5. Suggested demo lengths: the real durations of the last 90 days (shown to the CEO / MD in Demo setup)
-- ---------------------------------------------------------------------------
create or replace function public.demo_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'headlineMetric', s.headline_metric, 'overrunWarningMinutes', s.overrun_warning_minutes, 'searchHorizonDays', s.search_horizon_days,
    'minNoticeMinutes', s.min_notice_minutes, 'slotGridMinutes', s.slot_grid_minutes,
    'canEditProducts', private.demo_is_ceo_or_md(), 'canEditHeadline', private.my_role() = 'SUPER_ADMIN',
    'products', coalesce((select jsonb_agg(jsonb_build_object('serviceCode', c.code, 'name', c.name,
                   'durationMinutes', coalesce(d.duration_minutes, 45), 'bufferMinutes', coalesce(d.buffer_minutes, 15), 'configured', d.service_code is not null,
                   'actual', (select case when count(*) >= 3 then jsonb_build_object('demos', count(*),
                                'medianMinutes', round((percentile_cont(0.5) within group (order by extract(epoch from x.ended_at - x.started_at) / 60))::numeric),
                                'p80Minutes', round((percentile_cont(0.8) within group (order by extract(epoch from x.ended_at - x.started_at) / 60))::numeric)) end
                                from public.ba_demos x where x.service_code = c.code and x.status = 'COMPLETED' and x.started_at is not null and x.ended_at is not null
                                 and x.started_at > now() - interval '90 days'))
                 order by c.sort_order, c.name)
                 from public.crm_services c left join public.demo_product_settings d on d.service_code = c.code where c.is_active), '[]'::jsonb))
    from public.demo_settings s where s.id);
end $$;
revoke all on function public.demo_config() from public, anon;
grant execute on function public.demo_config() to authenticated;
