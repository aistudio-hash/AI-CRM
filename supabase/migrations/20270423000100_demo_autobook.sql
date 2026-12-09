-- =============================================================================
-- Automatic demo booking for Demo Ready leads, held until the Business Associate confirms (owner's decisions, 9 December 2026).
-- Design: docs/superpowers/specs/2026-12-09-demo-autobook-design.md. Builds on 20270413000100 (Demo Ready hand-over), 20270422000100 (a
-- Business Associate's own lead) and the demo pipeline (20270316000100 .. 20270419000100); nothing there is duplicated.
--
--  * Settings per Crocodial account: Auto-book Off (default) / Preview / On, a default product and language, how far ahead (120 minutes) and
--    when an unconfirmed booking is released (60 minutes before the start).
--  * A Demo Ready change that handed a lead over (HANDED_OVER) or put a Business Associate's own lead on their board (OWN_LEAD) is queued
--    (autobook_state PENDING) when Auto-book is Preview or On. The sync then calls croc_autobook_candidates (whose Google busy times to
--    read) and croc_autobook_run (book), both service role only.
--  * Booking goes through the same code as a person: public.demo_book is now private.demo_book_core behind the same permission check; the
--    core is demo_book's body (20270419000100) with the parts marked 20270423000100 added. The lead's Business Associate first, otherwise the best free
--    Business Associate of the department who speaks the client's language; the earliest free slot at least the lead time ahead.
--  * The demo is HELD (ba_demos.hold_expires_at): no CRM meeting is made for it (private.mtg_mirror_ba_demo), so Google and the client hear
--    nothing. The Business Associate is told to call the client and press Confirm (public.ba_demo_confirm): the meeting is made and the
--    usual invitation follows. Not confirmed by the deadline: the scheduled tick releases it and the lead waits for a demo again.
--  * A held demo cannot be handed to another Business Associate (that would e-mail the client); moving its time moves the deadline with it.
-- Safe to run twice. Adds columns, never removes anything; code deployed before it keeps working (Auto-book cannot be switched on).
-- =============================================================================

-- 1. Data
alter table public.crocodial_demo_ready_settings add column if not exists autobook_mode text not null default 'OFF';
alter table public.crocodial_demo_ready_settings add column if not exists autobook_service text references public.crm_services (code) on delete set null;
alter table public.crocodial_demo_ready_settings add column if not exists autobook_language text;
alter table public.crocodial_demo_ready_settings add column if not exists autobook_lead_minutes integer not null default 120;
alter table public.crocodial_demo_ready_settings add column if not exists autobook_confirm_minutes integer not null default 60;
alter table public.crocodial_demo_ready_settings drop constraint if exists crocodial_demo_ready_settings_autobook_check;
alter table public.crocodial_demo_ready_settings add constraint crocodial_demo_ready_settings_autobook_check check (
  autobook_mode in ('OFF', 'PREVIEW', 'ON') and (autobook_language is null or autobook_language ~ '^[a-z]{2}$')
  and autobook_lead_minutes between 60 and 2880 and autobook_confirm_minutes between 15 and 720 and autobook_lead_minutes >= autobook_confirm_minutes + 30);

alter table public.crocodial_status_transitions add column if not exists autobook_state text;
alter table public.crocodial_status_transitions add column if not exists autobook_detail text;
alter table public.crocodial_status_transitions add column if not exists autobook_demo_id uuid references public.ba_demos (id) on delete set null;
alter table public.crocodial_status_transitions drop constraint if exists crocodial_status_transitions_autobook_check;
alter table public.crocodial_status_transitions add constraint crocodial_status_transitions_autobook_check check (
  (autobook_state is null or autobook_state in ('PENDING', 'PREVIEW', 'BOOKED', 'SKIPPED', 'FAILED')) and (autobook_detail is null or length(autobook_detail) <= 300));
create index if not exists crocodial_status_transitions_autobook on public.crocodial_status_transitions (connection_id, id) where autobook_state = 'PENDING';

alter table public.ba_demos add column if not exists hold_expires_at timestamptz;
alter table public.ba_demos add column if not exists confirmed_at timestamptz;
alter table public.ba_demos add column if not exists confirmed_by uuid references public.profiles (id) on delete set null;
alter table public.ba_demos add column if not exists auto_booked boolean not null default false;
create index if not exists ba_demos_held on public.ba_demos (hold_expires_at) where hold_expires_at is not null;

alter table public.ba_demo_events drop constraint if exists ba_demo_events_kind_check;
alter table public.ba_demo_events add constraint ba_demo_events_kind_check check (kind in ('BOOKED', 'REMINDED', 'STARTED', 'ENDED', 'RUNNING_LONG', 'HANDED_BACK',
  'REMATCHED', 'LATE_NOTICE', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW', 'CONFIRMED', 'RELEASED'));
alter table public.demo_allocations drop constraint if exists demo_allocations_booked_from_check;
alter table public.demo_allocations add constraint demo_allocations_booked_from_check
  check (booked_from in ('TELECALLER', 'SALES_EXECUTIVE', 'BUSINESS_ASSOCIATE', 'OTHER', 'AUTOMATIC'));

-- 2. One booking code: the core (demo_book's body, changes marked 20270423000100) and demo_book on it (same signature, same checks)
-- (an earlier draft of this migration had one argument fewer; no other code ever called it)
drop function if exists private.demo_book_core(uuid, text, text, text, timestamptz, text, jsonb, text, uuid, timestamptz);
create or replace function private.demo_book_core(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                                  p_busy jsonb default '{}'::jsonb, p_note text default null, p_only_ba uuid default null,
                                                  p_hold_until timestamptz default null, p_automatic boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.demo_settings;
  l public.customers;
  c public.ba_contacts;
  d public.ba_demos;
  v_dur integer;
  v_buf integer;
  v_end timestamptz;
  v_ba uuid;
  v_speaks boolean;
  v_tried uuid[] := '{}';
  v_pick record;
  v_ba_row public.profiles;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  -- (20270423000100) who books: the signed-in person, or nobody for the automatic booking (said explicitly, never inferred)
  v_actor uuid := case when coalesce(p_automatic, false) then null else private.my_id() end;
  v_me_name text := coalesce((select full_name from public.profiles where id = case when coalesce(p_automatic, false) then null else private.my_id() end), 'Automatic booking');
  v_cands jsonb;
  v_fixed boolean;
begin
  -- who may book is checked by the caller (public.demo_book; the automatic booking is the service role's)
  if p_key is null or length(p_key) < 8 or length(p_key) > 100 then raise exception 'VALIDATION_ERROR: The booking is missing its key.' using errcode = 'P0001'; end if;
  select * into d from public.ba_demos where idempotency_key = p_key;
  if d.id is not null then
    if d.booked_by is distinct from v_actor then raise exception 'CONFLICT: This booking key was used already.' using errcode = 'P0001'; end if;
    return private.demo_row(d) || jsonb_build_object('repeated', true);
  end if;
  if v_note is not null and length(v_note) > 1000 then raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.crm_services where code = p_service and is_active) then raise exception 'VALIDATION_ERROR: Choose the product to demo.' using errcode = 'P0001'; end if;
  if p_language is not null and lower(p_language) !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the client''s language.' using errcode = 'P0001'; end if;
  if not private.demo_valid_timezone(p_client_tz) then raise exception 'VALIDATION_ERROR: Choose the client''s time zone.' using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  if p_start is null or p_start < now() + make_interval(mins => greatest(s.min_notice_minutes - 5, 0)) or p_start > now() + make_interval(days => s.search_horizon_days) then
    raise exception 'VALIDATION_ERROR: Choose one of the times offered.' using errcode = 'P0001';
  end if;
  select coalesce(x.duration_minutes, 45), coalesce(x.buffer_minutes, 15) into v_dur, v_buf
    from (select 1) one left join public.demo_product_settings x on x.service_code = p_service;
  v_end := p_start + make_interval(mins => v_dur);
  select * into l from public.customers where id = p_lead for update;           -- one booking at a time per lead
  -- a second booking for the same lead while one is still coming up is refused (a double submit with a new key, two people at once)
  if exists (select 1 from public.ba_demos x join public.ba_contacts k on k.id = x.contact_id
              where k.lead_id = l.id and x.status in ('SCHEDULED', 'RESCHEDULED') and x.ends_at > now()) then
    raise exception 'CONFLICT: This lead already has a demo coming up. Reschedule that demo instead of booking another.' using errcode = 'P0001';
  end if;
  -- (20270423000100) the automatic booking names its Business Associate (the lead's own, or the best free one it found)
  if p_only_ba is not null then
    perform pg_advisory_xact_lock(hashtext('ba_demo:' || p_only_ba::text));
    perform private.mtg_lock_host(p_only_ba);
    if not private.demo_ba_free(p_only_ba, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> p_only_ba::text, '[]'::jsonb)) then
      raise exception 'CONFLICT: That time was just taken. Choose another time.' using errcode = 'P0001';
    end if;
    v_ba := p_only_ba;
    v_speaks := p_language is null or exists (select 1 from public.staff_locale x where x.profile_id = p_only_ba and lower(p_language) = any(x.language_codes));
  end if;
  while v_ba is null loop
    select * into v_pick from private.demo_pick(p_lead, p_service, p_language, p_start, v_end + make_interval(mins => v_buf), p_busy)
     where ba_id <> all(v_tried) limit 1;
    if v_pick.ba_id is null then
      select c2.ba_id, c2.speaks into v_pick from private.demo_candidates(p_lead, p_service, p_language) c2
       where c2.ba_id <> all(v_tried) and private.demo_ba_free(c2.ba_id, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> c2.ba_id::text, '[]'::jsonb))
       limit 1;
      if v_pick.ba_id is null then
        raise exception 'CONFLICT: That time was just taken. Choose another time.' using errcode = 'P0001';
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_pick.ba_id::text));
    perform private.mtg_lock_host(v_pick.ba_id);
    if private.demo_ba_free(v_pick.ba_id, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> v_pick.ba_id::text, '[]'::jsonb)) then
      v_ba := v_pick.ba_id;
      v_speaks := v_pick.speaks;
      exit;
    end if;
    v_tried := v_tried || v_pick.ba_id;
  end loop;
  select * into v_ba_row from public.profiles where id = v_ba;
  select * into c from public.ba_contacts where lead_id = l.id for update;
  -- what the choice was made from, before this booking changes the figures
  v_fixed := c.id is not null;
  v_cands := private.demo_allocation_candidates(p_lead, p_service, lower(p_language), p_start, v_end + make_interval(mins => v_buf), p_busy, v_ba);
  if c.id is null then
    begin
      insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note)
      values (l.id, v_ba_row.department_id, v_ba_row.team_id, case when (v_actor is not null and private.is_telecaller()) then v_actor end, v_ba, v_actor, v_note)
      returning * into c;
    exception when unique_violation then
      raise exception 'CONFLICT: This lead was just handed over. Try again.' using errcode = 'P0001';
    end;
    perform private.ba_event(c.id, 'ASSIGNED', format('Demo booked by %s; matched to %s.', v_me_name, v_ba_row.full_name));
  end if;
  update public.customers set language = coalesce(lower(p_language), language), timezone = p_client_tz, updated_at = now() where id = l.id;
  insert into public.ba_demos (contact_id, title, description, starts_at, ends_at, mode, location, assigned_to, internal_notes, created_by,
                               service_code, language, client_timezone, booked_by, booked_via, interpreter_id, idempotency_key, hold_expires_at, auto_booked)
  values (c.id, left(format('Demo: %s for %s', (select name from public.crm_services where code = p_service), coalesce(l.company, l.name)), 200), v_note,
          p_start, v_end, 'ONLINE', 'Google Meet', v_ba, null, v_actor,
          p_service, lower(p_language), p_client_tz, v_actor, 'PIPELINE', case when not v_speaks and (v_actor is not null and private.is_telecaller()) then v_actor end, p_key,
          p_hold_until, coalesce(p_automatic, false))
  returning * into d;
  update public.meetings set timezone = p_client_tz where source_type = 'ba_demo' and source_id = d.id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'BOOKED', v_actor, jsonb_build_object('ba', v_ba, 'language', lower(p_language), 'clientTimezone', p_client_tz, 'interpreter', not v_speaks, 'tried', to_jsonb(v_tried),
                                                            'bookedFrom', coalesce(private.demo_booker_kind(v_actor), case when coalesce(p_automatic, false) then 'AUTOMATIC' end)));
  perform private.demo_allocation_record(d, l.id, lower(p_language), v_cands, v_fixed);
  perform private.ba_event(c.id, 'DEMO', format('Demo booked by %s for %s (client time %s).', v_me_name, to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'),
    to_char(d.starts_at at time zone p_client_tz, 'DD Mon YYYY HH12:MI AM')));
  perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  if p_hold_until is not null then
    -- (20270423000100) held: the Business Associate calls the client and confirms; nothing reaches the client before that
    perform private.notify(v_ba, 'BA_DEMO_HELD', 'Confirm this demo with the client',
      format('%s: %s at %s was booked for you automatically. Call the client, then press Confirm by %s, or the time is released.',
             coalesce(l.company, l.name), (select name from public.crm_services where code = p_service),
             to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM'), to_char(p_hold_until at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM')),
      'ba_demo', d.id, null, 'urgent');
  elsif v_ba is distinct from v_actor then
    perform private.notify(v_ba, 'BA_DEMO_BOOKED', 'New demo assigned',
      format('%s: %s at %s, booked by %s%s.', coalesce(l.company, l.name), (select name from public.crm_services where code = p_service),
             to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM'), v_me_name,
             case when not v_speaks then ' (an interpreter is needed)' else '' end), 'ba_demo', d.id);
  end if;
  perform private.write_audit('DEMO_BOOKED', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'ba', v_ba, 'interpreter', not v_speaks,
    'bookedFrom', coalesce(private.demo_booker_kind(v_actor), case when coalesce(p_automatic, false) then 'AUTOMATIC' end)));
  return private.demo_row(d);
end $$;
revoke all on function private.demo_book_core(uuid, text, text, text, timestamptz, text, jsonb, text, uuid, timestamptz, boolean) from public, anon, authenticated;

create or replace function public.demo_book(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                            p_busy jsonb default '{}'::jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.demo_require_booker(p_lead);
  return private.demo_book_core(p_lead, p_service, p_language, p_client_tz, p_start, p_key, p_busy, p_note);
end $$;
revoke all on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text) from public, anon;
grant execute on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text) to authenticated;

-- 3. The allocation record takes who booked from the demo (the booker, or AUTOMATIC) (copied from 20270419000100, changed there only)
create or replace function private.demo_allocation_record(d public.ba_demos, p_lead uuid, p_language text, p_cands jsonb, p_fixed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_ba public.profiles;
  f jsonb := (select e from jsonb_array_elements(p_cands) e where (e ->> 'chosen')::boolean limit 1);
  v_parts text[] := '{}';
  v_rank integer;
  v_lang text := (select l.name from (values ('en','English'),('hi','Hindi'),('mr','Marathi'),('gu','Gujarati'),('ta','Tamil'),('te','Telugu'),('kn','Kannada'),
                    ('ml','Malayalam'),('bn','Bengali'),('pa','Punjabi'),('ur','Urdu'),('ar','Arabic'),('fr','French'),('es','Spanish'),('de','German')) l(code, name)
                  where l.code = lower(p_language));
begin
  select * into v_ba from public.profiles where id = d.assigned_to;
  v_rank := coalesce((f ->> 'languageRank')::int, 3);
  if p_fixed then v_parts := v_parts || 'already the Business Associate of this client'::text; end if;
  v_parts := v_parts || 'same department as the lead'::text || 'free at that time (working hours, no block, leave, meeting or other demo)'::text;
  if p_language is not null then
    v_parts := v_parts || case v_rank when 0 then format('speaks %s (native)', coalesce(v_lang, p_language)) when 1 then format('speaks %s (fluent)', coalesce(v_lang, p_language))
                                      when 2 then format('speaks %s (working)', coalesce(v_lang, p_language)) else format('no Business Associate speaks %s: an interpreter is needed', coalesce(v_lang, p_language)) end;
  end if;
  if coalesce((f ->> 'workedWithClient')::boolean, false) and not p_fixed then v_parts := v_parts || 'has given this client a demo before'::text; end if;
  if coalesce((f ->> 'categoryDemos')::int, 0) > 0 then v_parts := v_parts || format('%s completed demo(s) in this business category', f ->> 'categoryDemos'); end if;
  v_parts := v_parts || format('%s demo(s) that week, %s upcoming before this one', coalesce(f ->> 'weekLoad', '0'), coalesce(f ->> 'upcoming', '0'));
  if jsonb_array_length(p_cands) > 1 then
    v_parts := v_parts || format('%s of %s eligible Business Associates were free', (select count(*) from jsonb_array_elements(p_cands) e where (e ->> 'free')::boolean), jsonb_array_length(p_cands));
  end if;
  insert into public.demo_allocations (demo_id, lead_id, ba_id, booked_by, booked_from, reason, candidates)
  values (d.id, p_lead, d.assigned_to, d.booked_by, coalesce(private.demo_booker_kind(d.booked_by), case when d.auto_booked then 'AUTOMATIC' else 'OTHER' end),
          left(format('%s was chosen: %s.', v_ba.full_name, array_to_string(v_parts, '; ')), 1000), p_cands)
  on conflict (demo_id) do nothing;
end $$;
revoke all on function private.demo_allocation_record(public.ba_demos, uuid, text, jsonb, boolean) from public, anon, authenticated;

-- 4. A demo's answer carries the hold (copied from 20270316000100, changed at the end)
create or replace function private.demo_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status,
    'serviceCode', d.service_code, 'service', (select c.name from public.crm_services c where c.code = d.service_code),
    'language', d.language, 'clientTimezone', d.client_timezone,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'interpreter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.interpreter_id),
    'bookedBy', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.booked_by),
    'client', (select jsonb_build_object('id', cu.id, 'name', cu.name, 'company', cu.company) from public.ba_contacts c join public.customers cu on cu.id = c.lead_id where c.id = d.contact_id),
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id)),
    'startedAt', d.started_at, 'endedAt', d.ended_at, 'noShow', d.no_show, 'createdAt', d.created_at,
    -- (20270423000100) an automatic booking waits for the Business Associate's confirmation until heldUntil
    'heldUntil', d.hold_expires_at, 'autoBooked', coalesce(d.auto_booked, false), 'confirmedAt', d.confirmed_at)
$$;
revoke all on function private.demo_row(public.ba_demos) from public, anon, authenticated;

-- 5. No meeting, so no invitation, while held (copied from 20270101000500, changed at the start)
create or replace function private.mtg_mirror_ba_demo(new public.ba_demos)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  -- (20270423000100) a held demo has no meeting yet: Google and the client hear nothing until the Business Associate confirms it
  if new.hold_expires_at is not null and not exists (select 1 from public.meetings m where m.source_type = 'ba_demo' and m.source_id = new.id) then
    return;
  end if;
  select coalesce(nullif(btrim(cu.email), ''), ba.profile ->> 'email') as email, coalesce(cu.name, cu.company) as name, cu.phone, cu.id as customer_id
    into c from public.ba_contacts ba left join public.customers cu on cu.id = ba.lead_id where ba.id = new.contact_id;
  perform private.mtg_mirror('ba_demo', new.id, 'DEMO', new.title, new.description, new.assigned_to, new.created_by, new.starts_at, new.ends_at,
    case new.mode when 'IN_PERSON' then 'IN_PERSON' else 'GOOGLE_MEET' end, new.location, new.meeting_link,
    case new.status when 'CANCELLED' then 'CANCELLED' when 'COMPLETED' then 'COMPLETED' else 'SCHEDULED' end,
    c.email, c.name, c.phone, null, c.customer_id);
exception when others then
  -- the demo itself must never fail because of the calendar
  raise warning 'meeting mirror of demo % failed: %', new.id, sqlerrm;
end $$;
revoke all on function private.mtg_mirror_ba_demo(public.ba_demos) from public, anon, authenticated;

-- 6. The scheduled tick releases unconfirmed holds (copied from 20270317000100, changed where marked)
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
  v_released integer := 0;
  h record;
begin
  select * into s from public.demo_settings where id;
  -- (20270423000100) automatic bookings not confirmed in time: released, and the lead waits for a demo again
  for h in select d.id, d.contact_id, d.assigned_to, d.title from public.ba_demos d
            where d.hold_expires_at is not null and d.hold_expires_at <= now() and d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null
            for update skip locked loop
    update public.ba_demos set status = 'CANCELLED', updated_at = now() where id = h.id;
    update public.ba_contacts set demo_status = 'DEMO_REQUIRED', demo_status_changed_at = now(), updated_at = now() where id = h.contact_id;
    insert into public.ba_demo_events (demo_id, kind, data) values (h.id, 'RELEASED', jsonb_build_object('reason', 'not confirmed in time'));
    perform private.ba_event(h.contact_id, 'DEMO', 'The automatic booking was not confirmed in time and was released. Book the demo by hand.');
    perform private.notify(h.assigned_to, 'BA_DEMO_RELEASED', 'Demo time released',
      format('%s was not confirmed in time, so the time was released. The lead still needs a demo: book it on Demos.', h.title), 'ba_demo', h.id);
    v_released := v_released + 1;
  end loop;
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
  return jsonb_build_object('released', v_released, 'prompted', v_prompted, 'rematched', v_rematched, 'lateNotices', v_late, 'baNoShows', v_noshow);
end $$;
revoke all on function private.demo_pipeline_tick() from public, anon, authenticated;

-- 7. A held demo stays with its Business Associate; moving its time moves the deadline
create or replace function private.tg_ba_demos_hold()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.hold_expires_at is not null and new.hold_expires_at is not null then
    if new.assigned_to is distinct from old.assigned_to then
      raise exception 'CONFLICT: This demo is waiting for confirmation. Confirm it first, or cancel it.' using errcode = 'P0001';
    end if;
    if new.starts_at is distinct from old.starts_at then
      new.hold_expires_at := new.starts_at - (old.starts_at - old.hold_expires_at);
    end if;
  end if;
  return new;
end $$;
revoke all on function private.tg_ba_demos_hold() from public, anon, authenticated;
drop trigger if exists ba_demos_hold on public.ba_demos;
create trigger ba_demos_hold before update on public.ba_demos for each row execute function private.tg_ba_demos_hold();

-- 8. Queue: a Demo Ready change that put a lead on a Business Associate's board, when Auto-book is Preview or On for the account
create or replace function private.tg_croc_transition_autobook()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.outcome = 'PENDING' and new.outcome in ('HANDED_OVER', 'OWN_LEAD') and new.mode = 'ON' and new.autobook_state is null
     and exists (select 1 from public.crocodial_demo_ready_settings s where s.connection_id = new.connection_id and s.autobook_mode in ('PREVIEW', 'ON')) then
    new.autobook_state := 'PENDING';
  end if;
  return new;
end $$;
revoke all on function private.tg_croc_transition_autobook() from public, anon, authenticated;
drop trigger if exists crocodial_status_transitions_autobook on public.crocodial_status_transitions;
create trigger crocodial_status_transitions_autobook before update of outcome on public.crocodial_status_transitions
  for each row execute function private.tg_croc_transition_autobook();

-- 9. What to book with: the lead's own product and language, else the account's defaults; the lead's time zone, else the account's
create or replace function private.croc_autobook_inputs(p_lead uuid, p_connection uuid)
returns table (service text, language text, timezone text) language sql stable security definer set search_path = '' as $$
  select coalesce(
           (select cs.service_code from public.customer_services cs join public.crm_services v on v.code = cs.service_code and v.is_active
             where cs.customer_id = l.id order by cs.created_at, cs.service_code limit 1),
           (select v.code from public.crm_services v where v.code = s.autobook_service and v.is_active)),
         coalesce(case when lower(l.language) ~ '^[a-z]{2}$' then lower(l.language) end, s.autobook_language),
         case when private.demo_valid_timezone(l.timezone) then l.timezone
              when private.demo_valid_timezone(c.timezone) then c.timezone else 'Asia/Kolkata' end
    from public.customers l
    cross join public.crocodial_connections c
    left join public.crocodial_demo_ready_settings s on s.connection_id = c.id
   where l.id = p_lead and c.id = p_connection
$$;
revoke all on function private.croc_autobook_inputs(uuid, uuid) from public, anon, authenticated;

-- 10. The earliest free slot from p_from: the lead's Business Associate (when they speak the language) first; otherwise the best free
--     Business Associate of the department with the product who speaks it (the existing ranking). Nothing when nobody is free in the horizon.
create or replace function private.demo_autobook_find(p_lead uuid, p_service text, p_language text, p_from timestamptz, p_busy jsonb)
returns table (starts_at timestamptz, ba_id uuid, own boolean) language plpgsql stable security definer set search_path = '' as $$
declare
  s public.demo_settings;
  v_dur integer;
  v_buf integer;
  v_first timestamptz;
  v_until timestamptz;
  v_t timestamptz;
  v_own uuid;
  v_dept uuid;
  v_pick uuid;
begin
  select * into s from public.demo_settings where id;
  select coalesce(x.duration_minutes, 45), coalesce(x.buffer_minutes, 15) into v_dur, v_buf
    from (select 1) one left join public.demo_product_settings x on x.service_code = p_service;
  v_until := now() + make_interval(days => s.search_horizon_days);
  v_first := to_timestamp(ceil(extract(epoch from greatest(p_from, now() + make_interval(mins => s.min_notice_minutes))) / (s.slot_grid_minutes * 60)) * (s.slot_grid_minutes * 60));
  select c.assigned_to, c.department_id into v_own, v_dept
    from public.ba_contacts c join public.profiles p on p.id = c.assigned_to and p.status = 'ACTIVE' where c.lead_id = p_lead;
  v_dept := coalesce(v_dept, (select department_id from public.customers where id = p_lead));
  if v_own is not null and (p_language is null or exists (select 1 from public.staff_locale x where x.profile_id = v_own and lower(p_language) = any(x.language_codes))) then
    v_t := v_first;
    while v_t + make_interval(mins => v_dur) <= v_until loop
      if private.demo_ba_free(v_own, v_t, v_t + make_interval(mins => v_dur + v_buf), coalesce(p_busy -> v_own::text, '[]'::jsonb)) then
        return query select v_t, v_own, true;
        return;
      end if;
      v_t := v_t + make_interval(mins => s.slot_grid_minutes);
    end loop;
  end if;
  v_t := v_first;
  while v_t + make_interval(mins => v_dur) <= v_until loop
    with free as materialized (
      select c.ba_id from private.demo_candidates_open(p_service, p_language) c
        join public.profiles p on p.id = c.ba_id and p.department_id = v_dept
       where c.speaks and c.ba_id is distinct from v_own
         and private.demo_ba_free(c.ba_id, v_t, v_t + make_interval(mins => v_dur + v_buf), coalesce(p_busy -> c.ba_id::text, '[]'::jsonb)))
    select f.ba_id into v_pick from free f cross join lateral private.demo_rank_facts(f.ba_id, p_lead, p_language, v_t) r
     order by r.lang_rank, r.worked_with_client desc, r.category_demos desc, r.week_load, r.upcoming, r.day_load, r.last_demo nulls first, f.ba_id
     limit 1;
    if v_pick is not null then
      return query select v_t, v_pick, false;
      return;
    end if;
    v_t := v_t + make_interval(mins => s.slot_grid_minutes);
  end loop;
end $$;
revoke all on function private.demo_autobook_find(uuid, text, text, timestamptz, jsonb) from public, anon, authenticated;

-- 11. For the sync: the Business Associates whose Google busy times the waiting bookings may need (service role only)
create or replace function public.croc_autobook_candidates(p_connection uuid, p_limit integer default 20)
returns jsonb language sql stable security definer set search_path = '' as $$
  with waiting as (
    select t.customer_id as lead, i.service, i.language
      from (select * from public.crocodial_status_transitions where connection_id = p_connection and autobook_state = 'PENDING' order by id
             limit greatest(1, least(coalesce(p_limit, 20), 100))) t
      cross join lateral private.croc_autobook_inputs(t.customer_id, p_connection) i),
  ids as (
    select c.assigned_to as id from waiting w join public.ba_contacts c on c.lead_id = w.lead
    union
    select o.ba_id from waiting w
      cross join lateral private.demo_candidates_open(w.service, w.language) o
      join public.profiles p on p.id = o.ba_id
     where w.service is not null and o.speaks
       and p.department_id = coalesce((select c.department_id from public.ba_contacts c where c.lead_id = w.lead), (select department_id from public.customers where id = w.lead)))
  select jsonb_build_object('waiting', (select count(*) from waiting), 'baIds', coalesce((select jsonb_agg(distinct id) from ids where id is not null), '[]'::jsonb),
    'from', now(), 'to', now() + make_interval(days => (select search_horizon_days from public.demo_settings where id)))
$$;
revoke all on function public.croc_autobook_candidates(uuid, integer) from public, anon, authenticated;
grant execute on function public.croc_autobook_candidates(uuid, integer) to service_role;

-- 12. Book the waiting ones (service role only). p_busy: the Google busy times by Business Associate id, as the booking dialog sends them.
create or replace function public.croc_autobook_run(p_connection uuid, p_busy jsonb default '{}'::jsonb, p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
  t public.crocodial_status_transitions;
  l public.customers;
  c public.ba_contacts;
  i record;
  f record;
  v_hold timestamptz;
  v_r jsonb;
  v_name text;
  v_horizon integer := (select search_horizon_days from public.demo_settings where id);
  n_booked integer := 0;
  n_preview integer := 0;
  n_skipped integer := 0;
  n_failed integer := 0;
begin
  select * into s from public.crocodial_demo_ready_settings where connection_id = p_connection;
  for t in
    select * from public.crocodial_status_transitions where connection_id = p_connection and autobook_state = 'PENDING'
     order by id limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked
  loop
    begin
      if s.connection_id is null or s.autobook_mode = 'OFF' then
        update public.crocodial_status_transitions set autobook_state = 'SKIPPED', autobook_detail = 'Auto-book was switched off before this lead was booked.' where id = t.id;
        n_skipped := n_skipped + 1;
        continue;
      end if;
      select * into l from public.customers where id = t.customer_id;
      select * into c from public.ba_contacts where lead_id = l.id;
      if l.id is null or l.lifecycle_stage <> 'LEAD' then
        update public.crocodial_status_transitions set autobook_state = 'SKIPPED', autobook_detail = 'The CRM record is past the lead stage.' where id = t.id;
        n_skipped := n_skipped + 1;
        continue;
      end if;
      if c.id is null or c.demo_status is distinct from 'DEMO_REQUIRED'
         or exists (select 1 from public.ba_demos x where x.contact_id = c.id and x.status in ('SCHEDULED', 'RESCHEDULED') and x.ends_at > now()) then
        update public.crocodial_status_transitions set autobook_state = 'SKIPPED', autobook_detail = 'The lead is not waiting for a demo (it has one already, or none is needed).' where id = t.id;
        n_skipped := n_skipped + 1;
        continue;
      end if;
      select * into i from private.croc_autobook_inputs(l.id, p_connection);
      if i.service is null then
        update public.crocodial_status_transitions set autobook_state = 'SKIPPED',
               autobook_detail = 'No product: the lead has none and the account has no default product. The Business Associate books it.' where id = t.id;
        n_skipped := n_skipped + 1;
        continue;
      end if;
      select * into f from private.demo_autobook_find(l.id, i.service, i.language, now() + make_interval(mins => s.autobook_lead_minutes), coalesce(p_busy, '{}'::jsonb));
      if f.ba_id is null then
        update public.crocodial_status_transitions set autobook_state = 'SKIPPED',
               autobook_detail = left(format('No Business Associate%s is free in the next %s days. The Business Associate books it.',
                                             case when i.language is not null then ' who speaks ' || i.language else '' end, v_horizon), 300) where id = t.id;
        n_skipped := n_skipped + 1;
        continue;
      end if;
      v_hold := f.starts_at - make_interval(mins => s.autobook_confirm_minutes);
      v_name := (select full_name from public.profiles where id = f.ba_id);
      if s.autobook_mode = 'PREVIEW' then
        update public.crocodial_status_transitions set autobook_state = 'PREVIEW',
               autobook_detail = left(format('Preview: would book %s%s on %s, held until %s for their confirmation.', v_name, case when f.own then '' else ' (not the lead''s own Business Associate: they were not free, or do not speak the language)' end,
                                             to_char(f.starts_at at time zone private.ba_tz(f.ba_id), 'DD Mon HH12:MI AM'), to_char(v_hold at time zone private.ba_tz(f.ba_id), 'DD Mon HH12:MI AM')), 300)
         where id = t.id;
        n_preview := n_preview + 1;
        continue;
      end if;
      v_r := private.demo_book_core(l.id, i.service, i.language, i.timezone, f.starts_at, 'autobook:' || t.id::text, coalesce(p_busy, '{}'::jsonb),
                                    'Booked automatically: the lead was marked Demo Ready in Crocodial.', f.ba_id, v_hold, true);
      update public.crocodial_status_transitions set autobook_state = 'BOOKED', autobook_demo_id = (v_r ->> 'id')::uuid,
             autobook_detail = left(format('Booked with %s%s on %s; waiting for their confirmation (by %s).', v_name, case when f.own then '' else ' (not the lead''s own Business Associate: they were not free, or do not speak the language)' end,
                                           to_char(f.starts_at at time zone private.ba_tz(f.ba_id), 'DD Mon HH12:MI AM'), to_char(v_hold at time zone private.ba_tz(f.ba_id), 'DD Mon HH12:MI AM')), 300)
       where id = t.id;
      perform private.write_audit('CROCODIAL_DEMO_AUTOBOOKED', 'ba_demo', (v_r ->> 'id')::uuid, c.department_id, c.team_id,
        jsonb_build_object('connection', p_connection, 'externalLead', t.external_lead_id, 'lead', l.id, 'ba', f.ba_id, 'ownBa', f.own,
                           'startsAt', f.starts_at, 'heldUntil', v_hold, 'service', i.service, 'language', i.language));
      n_booked := n_booked + 1;
    exception when others then
      update public.crocodial_status_transitions set autobook_state = 'FAILED', autobook_detail = left('Failed: ' || sqlerrm, 300) where id = t.id;
      n_failed := n_failed + 1;
    end;
  end loop;
  return jsonb_build_object('booked', n_booked, 'preview', n_preview, 'skipped', n_skipped, 'failed', n_failed, 'mode', coalesce(s.autobook_mode, 'OFF'));
end $$;
revoke all on function public.croc_autobook_run(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.croc_autobook_run(uuid, jsonb, integer) to service_role;

-- 13. The account's managers set Auto-book (the same people as the Demo Ready setting)
create or replace function public.croc_demo_autobook_set(p_connection uuid, p_mode text, p_service text, p_language text,
                                                         p_lead_minutes integer default 120, p_confirm_minutes integer default 60)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  old public.crocodial_demo_ready_settings;
  v_lang text := nullif(lower(btrim(coalesce(p_language, ''))), '');
  v_service text := nullif(btrim(coalesce(p_service, '')), '');
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Crocodial account not found.' using errcode = 'P0001';
  end if;
  if p_mode is null or p_mode not in ('OFF', 'PREVIEW', 'ON') then raise exception 'VALIDATION_ERROR: Choose Off, Preview or On.' using errcode = 'P0001'; end if;
  if v_service is not null and not exists (select 1 from public.crm_services where code = v_service and is_active) then
    raise exception 'VALIDATION_ERROR: Choose a product from the list.' using errcode = 'P0001';
  end if;
  if v_lang is not null and v_lang !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose a language from the list.' using errcode = 'P0001'; end if;
  if p_lead_minutes is null or p_lead_minutes not between 60 and 2880 then
    raise exception 'VALIDATION_ERROR: Book between 1 and 48 hours ahead.' using errcode = 'P0001';
  end if;
  if p_confirm_minutes is null or p_confirm_minutes not between 15 and 720 then
    raise exception 'VALIDATION_ERROR: The confirmation deadline must be between 15 minutes and 12 hours before the demo.' using errcode = 'P0001';
  end if;
  if p_lead_minutes < p_confirm_minutes + 30 then
    raise exception 'VALIDATION_ERROR: Book at least 30 minutes earlier than the confirmation deadline, so the Business Associate has time to call.' using errcode = 'P0001';
  end if;
  select * into old from public.crocodial_demo_ready_settings where connection_id = p_connection for update;
  insert into public.crocodial_demo_ready_settings as x (connection_id, mode, statuses, updated_by, updated_at,
                                                         autobook_mode, autobook_service, autobook_language, autobook_lead_minutes, autobook_confirm_minutes)
  values (p_connection, 'OFF', '{}', private.my_id(), now(), p_mode, v_service, v_lang, p_lead_minutes, p_confirm_minutes)
  on conflict (connection_id) do update
    set autobook_mode = excluded.autobook_mode, autobook_service = excluded.autobook_service, autobook_language = excluded.autobook_language,
        autobook_lead_minutes = excluded.autobook_lead_minutes, autobook_confirm_minutes = excluded.autobook_confirm_minutes,
        updated_by = excluded.updated_by, updated_at = now();
  perform private.write_audit('CROCODIAL_DEMO_AUTOBOOK_SET', 'crocodial_connection', p_connection, null, null,
    jsonb_build_object('mode', p_mode, 'service', v_service, 'language', v_lang, 'leadMinutes', p_lead_minutes, 'confirmMinutes', p_confirm_minutes,
                       'before', jsonb_build_object('mode', coalesce(old.autobook_mode, 'OFF'), 'service', old.autobook_service, 'language', old.autobook_language,
                                                    'leadMinutes', old.autobook_lead_minutes, 'confirmMinutes', old.autobook_confirm_minutes)));
  return public.croc_demo_ready_get(p_connection);
end $$;
revoke all on function public.croc_demo_autobook_set(uuid, text, text, text, integer, integer) from public, anon;
grant execute on function public.croc_demo_autobook_set(uuid, text, text, text, integer, integer) to authenticated;

-- 14. The Demo Ready panel's answer, with Auto-book (copied from 20270413000100, changed where marked)
create or replace function public.croc_demo_ready_get(p_connection uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Crocodial account not found.' using errcode = 'P0001';
  end if;
  select * into s from public.crocodial_demo_ready_settings where connection_id = p_connection;
  return jsonb_build_object(
    'connectionId', p_connection,
    'mode', coalesce(s.mode, 'OFF'),
    'statuses', coalesce(to_jsonb(s.statuses), '[]'::jsonb),
    'activatedAt', s.activated_at,
    'updatedAt', s.updated_at,
    'updatedBy', (select full_name from public.profiles where id = s.updated_by),
    -- (20270423000100) automatic booking
    'autobook', jsonb_build_object('mode', coalesce(s.autobook_mode, 'OFF'), 'serviceCode', s.autobook_service,
      'service', (select name from public.crm_services where code = s.autobook_service), 'language', s.autobook_language,
      'leadMinutes', coalesce(s.autobook_lead_minutes, 120), 'confirmMinutes', coalesce(s.autobook_confirm_minutes, 60)),
    'autobookCounts', coalesce((select jsonb_object_agg(x.autobook_state, x.n) from (
        select autobook_state, count(*) n from public.crocodial_status_transitions
         where connection_id = p_connection and autobook_state is not null and observed_at > now() - interval '30 days' group by autobook_state) x), '{}'::jsonb),
    'counts', coalesce((select jsonb_object_agg(x.outcome, x.n) from (
        select outcome, count(*) n from public.crocodial_status_transitions
         where connection_id = p_connection and observed_at > now() - interval '30 days' group by outcome) x), '{}'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'externalLeadId', t.external_lead_id, 'fromStatus', t.from_status, 'toStatus', t.to_status, 'observedAt', t.observed_at,
        'mode', t.mode, 'outcome', t.outcome, 'detail', t.detail, 'processedAt', t.processed_at, 'leadId', t.customer_id,
        'autobookState', t.autobook_state, 'autobookDetail', t.autobook_detail, 'autobookDemoId', t.autobook_demo_id,
        'leadName', coalesce(c.name, e.name),
        'businessAssociate', case when b.id is null then null else jsonb_build_object('id', b.id, 'name', b.full_name) end) order by t.id desc)
      from (select * from public.crocodial_status_transitions where connection_id = p_connection order by id desc limit 50) t
      left join public.customers c on c.id = t.customer_id
      left join public.crocodial_ext_leads e on e.connection_id = t.connection_id and e.external_id = t.external_lead_id
      left join public.profiles b on b.id = t.business_associate), '[]'::jsonb),
    'statusesSeen', coalesce((select jsonb_agg(x.st order by x.st) from (
        select distinct lower(btrim(status)) st from public.crocodial_ext_leads
         where connection_id = p_connection and status is not null and btrim(status) <> '' and length(btrim(status)) <= 120 limit 100) x), '[]'::jsonb));
end $$;
revoke all on function public.croc_demo_ready_get(uuid) from public, anon;
grant execute on function public.croc_demo_ready_get(uuid) to authenticated;

-- 15. The Business Associate confirms a held demo after speaking to the client: the meeting is made, and the usual invitation follows
create or replace function public.ba_demo_confirm(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
  k public.ba_contacts;
begin
  if d.hold_expires_at is null then
    if d.confirmed_at is not null then return private.demo_row(d); end if;   -- confirmed already (a double tap)
    raise exception 'CONFLICT: This demo does not need confirming.' using errcode = 'P0001';
  end if;
  if d.status not in ('SCHEDULED', 'RESCHEDULED') or d.starts_at <= now() then
    raise exception 'CONFLICT: This demo can no longer be confirmed. Book a new time on Demos.' using errcode = 'P0001';
  end if;
  update public.ba_demos set hold_expires_at = null, confirmed_at = now(), confirmed_by = private.my_id(), updated_at = now() where id = d.id returning * into d;
  update public.meetings set timezone = d.client_timezone where source_type = 'ba_demo' and source_id = d.id and d.client_timezone is not null;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'CONFIRMED', private.my_id(), '{}'::jsonb);
  perform private.ba_event(d.contact_id, 'DEMO', 'Demo confirmed with the client: the invitation and the meeting link go out now.');
  select * into k from public.ba_contacts where id = d.contact_id;
  perform private.write_audit('DEMO_CONFIRMED', 'ba_demo', d.id, k.department_id, k.team_id, jsonb_build_object('autoBooked', d.auto_booked, 'startsAt', d.starts_at));
  return private.demo_row(d);
end $$;
revoke all on function public.ba_demo_confirm(uuid) from public, anon;
grant execute on function public.ba_demo_confirm(uuid) to authenticated;

-- 16. The Business Associate's own demo list (Demos › Scheduled) carries the hold too (copied from 20270121000100, changed at the end)
create or replace function private.ba_demo_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'description', d.description, 'startsAt', d.starts_at, 'endsAt', d.ends_at,
    'mode', d.mode, 'location', d.location, 'meetingLink', d.meeting_link, 'assignedTo', d.assigned_to, 'assignee', (select p.full_name from public.profiles p where p.id = d.assigned_to),
    'internalNotes', d.internal_notes, 'status', d.status, 'rescheduleCount', d.reschedule_count, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes,
    'authorisedPersonAttended', d.authorised_person_attended,
    'client', (select l.name from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id),
    'company', (select l.company from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id),
    -- (20270423000100) an automatic booking waiting for this Business Associate's confirmation
    'heldUntil', d.hold_expires_at, 'autoBooked', coalesce(d.auto_booked, false), 'confirmedAt', d.confirmed_at)
$$;
revoke all on function private.ba_demo_row(public.ba_demos) from public, anon, authenticated;
