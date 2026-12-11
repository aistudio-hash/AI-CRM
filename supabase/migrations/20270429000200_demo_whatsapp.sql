-- =============================================================================
-- Demo WhatsApp: the lead gets the demo's date, time, Business Associate and Google Meet link on WhatsApp (docs/DEMO_WHATSAPP.md)
--
-- Depends on 20270429000100_demo_meet_on_ba_calendar.sql (the Meet link is made on the presenting BA's own Google Calendar).
--
-- When an online Business Associate demo (ba_demos) is scheduled and has its joining link (a typed ba_demos.meeting_link, else the Google Meet
-- link on its meeting, meetings.meet_link), one message is queued for the lead:
--   BOOKED       the first message about this demo (template demo_confirmation_ba)
--   RESCHEDULED  the time or the link changed after the lead was told (amuwa_demo_rescheduled). A new Business Associate with a new Meet
--                link is such a change; a new Business Associate keeping a link typed by hand is not (the client's time and link stand)
--   CANCELLED    the demo was cancelled after the lead was told (amuwa_demo_cancelled)
-- Which of BOOKED / RESCHEDULED is decided when the message is sent, so a demo moved twice before anything went out sends one BOOKED with the
-- latest time. A message never goes before its Meet link exists.
--
--   demo_whatsapp_settings     one row: on/off and, for each message, the template (name, language, approved)
--   demo_whatsapp_dispatches   one row per message: PENDING -> PROCESSING -> ACCEPTED -> DELIVERED -> READ, or RETRY (10 then 30 min,
--                              3 attempts) -> FAILED; DRY_RUN (decided, not sent), SKIPPED (with the reason) and SUPERSEDED (a later change
--                              replaced it before it went). A FAILED message tells the Business Associate and the Telecaller.
--
-- A message is queued only when the time or link differs from the demo's latest message (one not replaced): saving the same demo again, a
-- double click, a retried request or a second sync adds nothing, and a demo moved back to its first time is announced again. Unique key
-- DEMOWA|<demo>|ANNOUNCE|<start epoch>|<md5 of the link>|<n>. The triggers never block saving a demo: problems become warnings. Re-runnable. Nothing is sent by this migration,
-- and it starts switched OFF with no template approved.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------------
create table if not exists public.demo_whatsapp_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  booked_template text check (booked_template is null or booked_template ~ '^[a-z0-9_]{1,255}$'),
  booked_language text not null default 'en' check (booked_language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  booked_approved boolean not null default false,
  rescheduled_template text check (rescheduled_template is null or rescheduled_template ~ '^[a-z0-9_]{1,255}$'),
  rescheduled_language text not null default 'en' check (rescheduled_language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  rescheduled_approved boolean not null default false,
  cancelled_template text check (cancelled_template is null or cancelled_template ~ '^[a-z0-9_]{1,255}$'),
  cancelled_language text not null default 'en' check (cancelled_language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  cancelled_approved boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
-- the templates submitted to Meta, switched OFF and NOT approved; a database that already has the row keeps it
insert into public.demo_whatsapp_settings (id, booked_template, rescheduled_template, cancelled_template)
values (true, 'demo_confirmation_ba', 'amuwa_demo_rescheduled', 'amuwa_demo_cancelled')
on conflict (id) do nothing;
alter table public.demo_whatsapp_settings enable row level security;
revoke all on public.demo_whatsapp_settings from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Dispatches
-- ---------------------------------------------------------------------------
create table if not exists public.demo_whatsapp_dispatches (
  id uuid primary key default gen_random_uuid(),
  demo_id uuid not null references public.ba_demos (id) on delete cascade,
  intent text not null check (intent in ('ANNOUNCE', 'CANCEL')),
  -- decided when it is claimed
  kind text check (kind is null or kind in ('BOOKED', 'RESCHEDULED', 'CANCELLED')),
  -- the demo's time and link when it was queued (a CANCEL keeps the time the lead was told)
  starts_at timestamptz not null,
  meet_link text check (meet_link is null or length(meet_link) <= 500),
  dedupe_key text not null unique check (length(dedupe_key) <= 300),
  status text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'DRY_RUN', 'ACCEPTED', 'DELIVERED', 'READ', 'RETRY', 'FAILED', 'SKIPPED', 'SUPERSEDED')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  recipient_masked text check (length(recipient_masked) <= 40),
  provider_ref text check (length(provider_ref) <= 200),
  response_code integer,
  detail text check (length(detail) <= 500),
  requested_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists demo_whatsapp_dispatches_demo_idx on public.demo_whatsapp_dispatches (demo_id, created_at desc);
create index if not exists demo_whatsapp_dispatches_due_idx on public.demo_whatsapp_dispatches (status, next_attempt_at) where status in ('PENDING', 'RETRY', 'PROCESSING');
create index if not exists demo_whatsapp_dispatches_ref_idx on public.demo_whatsapp_dispatches (provider_ref) where provider_ref is not null;
alter table public.demo_whatsapp_dispatches enable row level security;
revoke all on public.demo_whatsapp_dispatches from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
-- The demo's joining link: a typed link wins, else the Google Meet link made on the presenting BA's calendar.
create or replace function private.demo_wa_link(d public.ba_demos)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1))
$$;
revoke all on function private.demo_wa_link(public.ba_demos) from public, anon, authenticated;

-- The lead's WhatsApp number (ten digits) for a demo, null when there is no valid Indian mobile number.
create or replace function private.demo_wa_number(p_demo uuid)
returns text language sql stable security definer set search_path = '' as $$
  select private.lead_wa_number(c.lead_id) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where d.id = p_demo
$$;
revoke all on function private.demo_wa_number(uuid) from public, anon, authenticated;

-- Has the lead been told about this demo? (a message accepted by the provider; in a test run, a test-run message counts too)
create or replace function private.demo_wa_told(p_demo uuid, p_mode text, p_except uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.demo_whatsapp_dispatches x
                  where x.demo_id = p_demo and x.intent = 'ANNOUNCE' and x.id is distinct from p_except
                    and (x.status in ('ACCEPTED', 'DELIVERED', 'READ') or (p_mode = 'dry_run' and x.status = 'DRY_RUN')))
$$;
revoke all on function private.demo_wa_told(uuid, text, uuid) from public, anon, authenticated;

-- Who may see a demo's message status: its presenter, the client's Business Associate (and those who read their records), the Telecaller,
-- the person who booked it, and the managers of the presenter's department. Never a client.
create or replace function private.demo_wa_can_view(p_demo uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id
     where d.id = p_demo
       and (d.assigned_to = private.my_id() or d.booked_by = private.my_id() or d.created_by = private.my_id()
            or c.telecaller_id = private.my_id() or private.ba_contact_telecaller(c) = private.my_id()
            or private.ba_can_read(c.assigned_to, c.department_id, c.team_id)
            or private.demo_can_manage(d.assigned_to)))
$$;
revoke all on function private.demo_wa_can_view(uuid) from public, anon, authenticated;

-- A message that could not be sent tells the presenter and the Telecaller (and whoever booked it), each once.
create or replace function private.demo_wa_notify_failed(p_demo uuid, p_detail text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  c public.ba_contacts;
  v_lead text;
  v_who uuid;
  v_sent uuid[] := '{}';
begin
  select * into d from public.ba_demos where id = p_demo;
  select * into c from public.ba_contacts where id = d.contact_id;
  if d.id is null or c.id is null then
    return;
  end if;
  select l.name into v_lead from public.customers l where l.id = c.lead_id;
  foreach v_who in array array[d.assigned_to, private.ba_contact_telecaller(c), c.telecaller_id, d.booked_by] loop
    if v_who is not null and not (v_who = any (v_sent)) then
      v_sent := v_sent || v_who;
      perform private.notify_once(v_who, 'DEMO_WHATSAPP_FAILED', left('WhatsApp to ' || coalesce(v_lead, 'the client') || ' failed', 200),
        left(rtrim(coalesce(p_detail, 'The demo message could not be sent'), '. ') || '. Share the Meet link with the client yourself, or use Send again.', 1000),
        'ba_demo', d.id, jsonb_build_object('demoId', d.id, 'contactId', c.id), 'urgent');
    end if;
  end loop;
exception when others then
  raise warning 'demo WhatsApp failure notice not sent for demo %: %', p_demo, sqlerrm; -- never undoes recording the failure
end $$;
revoke all on function private.demo_wa_notify_failed(uuid, text) from public, anon, authenticated;

create or replace function private.demo_wa_json(x public.demo_whatsapp_dispatches)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'intent', x.intent, 'kind', x.kind, 'status', x.status, 'recipient', x.recipient_masked,
    'startsAt', x.starts_at, 'attempts', x.attempts, 'detail', x.detail,
    'nextAttemptAt', case when x.status in ('PENDING', 'RETRY') then x.next_attempt_at end,
    'acceptedAt', x.accepted_at, 'deliveredAt', x.delivered_at, 'failedAt', x.failed_at, 'createdAt', x.created_at, 'updatedAt', x.updated_at)
$$;
revoke all on function private.demo_wa_json(public.demo_whatsapp_dispatches) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Queueing (triggers)
-- ---------------------------------------------------------------------------
create or replace function private.demo_wa_queue(p_demo uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.demo_whatsapp_settings;
  d public.ba_demos;
  v_link text;
  v_key text;
  v_phone text;
begin
  select * into s from public.demo_whatsapp_settings where id;
  if s.id is null or not s.enabled then
    return;
  end if;
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null or d.mode <> 'ONLINE' then
    return;
  end if;
  v_phone := private.demo_wa_number(d.id);

  if d.status in ('SCHEDULED', 'RESCHEDULED') then
    v_link := private.demo_wa_link(d);
    if d.starts_at <= now() or v_link is null then
      return; -- nothing to tell yet: the message waits for the link (the meetings trigger calls again when it arrives)
    end if;
    -- one change at a time for a demo (its own save and its meeting's new link can come together)
    perform pg_advisory_xact_lock(hashtext('demo_whatsapp_queue:' || d.id::text));
    if exists (select 1 from (select x.starts_at, x.meet_link from public.demo_whatsapp_dispatches x
                               where x.demo_id = d.id and x.intent = 'ANNOUNCE' and x.status <> 'SUPERSEDED'
                               order by x.created_at desc limit 1) last
                where last.starts_at = d.starts_at and last.meet_link = v_link) then
      return; -- the latest message already has this time and link (a re-save, a double click, a second sync)
    end if;
    -- an older message not sent yet is replaced by this one (the lead gets only the latest)
    update public.demo_whatsapp_dispatches set status = 'SUPERSEDED', detail = 'Replaced by a later change to the demo.', updated_at = now()
     where demo_id = d.id and intent = 'ANNOUNCE' and status in ('PENDING', 'RETRY');
    if exists (select 1 from (select x.starts_at, x.meet_link from public.demo_whatsapp_dispatches x
                               where x.demo_id = d.id and x.intent = 'ANNOUNCE' and x.status <> 'SUPERSEDED'
                               order by x.created_at desc limit 1) last
                where last.starts_at = d.starts_at and last.meet_link = v_link) then
      return; -- moved back before the change went out: the lead already has this time and link
    end if;
    v_key := format('DEMOWA|%s|ANNOUNCE|%s|%s|%s', d.id, extract(epoch from d.starts_at)::bigint, md5(v_link),
                    (select count(*) + 1 from public.demo_whatsapp_dispatches x where x.demo_id = d.id and x.intent = 'ANNOUNCE'));
    insert into public.demo_whatsapp_dispatches (demo_id, intent, starts_at, meet_link, dedupe_key, recipient_masked)
    values (d.id, 'ANNOUNCE', d.starts_at, v_link, v_key, case when v_phone is not null then '+91XXXXXX' || right(v_phone, 4) end)
    on conflict (dedupe_key) do nothing;
  elsif d.status = 'CANCELLED' then
    update public.demo_whatsapp_dispatches set status = 'SUPERSEDED', detail = 'The demo was cancelled before this message went.', updated_at = now()
     where demo_id = d.id and intent = 'ANNOUNCE' and status in ('PENDING', 'RETRY');
    -- only a demo the lead may have heard about; whether they did is decided when it is sent
    if d.starts_at > now() and exists (select 1 from public.demo_whatsapp_dispatches where demo_id = d.id and intent = 'ANNOUNCE') then
      insert into public.demo_whatsapp_dispatches (demo_id, intent, starts_at, meet_link, dedupe_key, recipient_masked)
      select d.id, 'CANCEL', coalesce(a.starts_at, d.starts_at), null,
             format('DEMOWA|%s|CANCEL|%s', d.id, extract(epoch from coalesce(a.starts_at, d.starts_at))::bigint),
             case when v_phone is not null then '+91XXXXXX' || right(v_phone, 4) end
        from (select null) z
        left join lateral (select x.starts_at from public.demo_whatsapp_dispatches x
                            where x.demo_id = d.id and x.intent = 'ANNOUNCE' and x.status in ('ACCEPTED', 'DELIVERED', 'READ', 'DRY_RUN')
                            order by x.created_at desc limit 1) a on true
      on conflict (dedupe_key) do nothing;
    end if;
  end if;
exception when others then
  raise warning 'demo WhatsApp not queued for demo %: %', p_demo, sqlerrm;
end $$;
revoke all on function private.demo_wa_queue(uuid) from public, anon, authenticated;

create or replace function private.demo_wa_after_demo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.demo_wa_queue(new.id);
  return null;
end $$;
revoke all on function private.demo_wa_after_demo() from public, anon, authenticated;

drop trigger if exists ba_demos_whatsapp on public.ba_demos;
create trigger ba_demos_whatsapp after insert or update of status, starts_at, assigned_to, mode, meeting_link on public.ba_demos
  for each row execute function private.demo_wa_after_demo();

create or replace function private.demo_wa_after_meeting()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.demo_wa_queue(new.source_id);
  return null;
end $$;
revoke all on function private.demo_wa_after_meeting() from public, anon, authenticated;

drop trigger if exists meetings_demo_whatsapp on public.meetings;
create trigger meetings_demo_whatsapp after update of meet_link on public.meetings
  for each row when (new.source_type = 'ba_demo' and new.meet_link is not null and new.meet_link is distinct from old.meet_link)
  execute function private.demo_wa_after_meeting();

-- ---------------------------------------------------------------------------
-- 5. Settings (Super Admin and Sales Department Head, as for the lead welcome WhatsApp)
-- ---------------------------------------------------------------------------
create or replace function public.demo_whatsapp_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.demo_whatsapp_settings;
begin
  if not private.lead_wa_can_manage() then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can see the demo WhatsApp settings.' using errcode = '42501';
  end if;
  select * into s from public.demo_whatsapp_settings where id;
  return jsonb_build_object('enabled', coalesce(s.enabled, false),
    'booked', jsonb_build_object('templateName', s.booked_template, 'templateLanguage', coalesce(s.booked_language, 'en'), 'templateApproved', coalesce(s.booked_approved, false)),
    'rescheduled', jsonb_build_object('templateName', s.rescheduled_template, 'templateLanguage', coalesce(s.rescheduled_language, 'en'), 'templateApproved', coalesce(s.rescheduled_approved, false)),
    'cancelled', jsonb_build_object('templateName', s.cancelled_template, 'templateLanguage', coalesce(s.cancelled_language, 'en'), 'templateApproved', coalesce(s.cancelled_approved, false)),
    'updatedAt', s.updated_at, 'updatedBy', (select full_name from public.profiles where id = s.updated_by),
    'counts', (select jsonb_build_object(
                 'queued', count(*) filter (where status in ('PENDING', 'PROCESSING', 'RETRY')),
                 'sent', count(*) filter (where status in ('ACCEPTED', 'DELIVERED', 'READ')),
                 'failed', count(*) filter (where status = 'FAILED'),
                 'skipped', count(*) filter (where status = 'SKIPPED'),
                 'dryRun', count(*) filter (where status = 'DRY_RUN'))
                 from public.demo_whatsapp_dispatches));
end $$;
revoke all on function public.demo_whatsapp_settings_get() from public, anon;
grant execute on function public.demo_whatsapp_settings_get() to authenticated;

create or replace function public.demo_whatsapp_settings_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.demo_whatsapp_settings;
  s public.demo_whatsapp_settings;
  k text;
  v_name text;
  v_lang text;
  v_appr boolean;
  v_names text[] := array[null, null, null];
  v_langs text[] := array['en', 'en', 'en'];
  v_apprs boolean[] := array[false, false, false];
  i integer := 0;
begin
  if not private.lead_wa_can_manage() then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can change the demo WhatsApp settings.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' or jsonb_typeof(p -> 'enabled') <> 'boolean' then
    raise exception 'VALIDATION_ERROR: Choose on or off.' using errcode = 'P0001';
  end if;
  select * into v_old from public.demo_whatsapp_settings where id;
  foreach k in array array['booked', 'rescheduled', 'cancelled'] loop
    i := i + 1;
    if jsonb_typeof(p -> k) <> 'object' then
      raise exception 'VALIDATION_ERROR: Enter the % message''s template.', k using errcode = 'P0001';
    end if;
    v_name := nullif(btrim(coalesce(p -> k ->> 'templateName', '')), '');
    v_lang := coalesce(nullif(btrim(coalesce(p -> k ->> 'templateLanguage', '')), ''), 'en');
    v_appr := coalesce((p -> k ->> 'templateApproved')::boolean, false);
    if v_name is not null and v_name !~ '^[a-z0-9_]{1,255}$' then
      raise exception 'VALIDATION_ERROR: The template name uses lower case letters, digits and underscores only, exactly as registered with the provider.' using errcode = 'P0001';
    end if;
    if v_lang !~ '^[a-z]{2}(_[A-Z]{2})?$' then
      raise exception 'VALIDATION_ERROR: The template language looks like en or en_US.' using errcode = 'P0001';
    end if;
    if v_appr and v_name is null then
      raise exception 'VALIDATION_ERROR: Enter the template name before marking it approved.' using errcode = 'P0001';
    end if;
    -- a different template (name or language) is a different, unapproved template: the change withdraws an approval
    if k = 'booked' and v_old.booked_approved and (v_old.booked_template is distinct from v_name or v_old.booked_language <> v_lang) then v_appr := false; end if;
    if k = 'rescheduled' and v_old.rescheduled_approved and (v_old.rescheduled_template is distinct from v_name or v_old.rescheduled_language <> v_lang) then v_appr := false; end if;
    if k = 'cancelled' and v_old.cancelled_approved and (v_old.cancelled_template is distinct from v_name or v_old.cancelled_language <> v_lang) then v_appr := false; end if;
    v_names[i] := v_name; v_langs[i] := v_lang; v_apprs[i] := v_appr;
  end loop;
  insert into public.demo_whatsapp_settings (id) values (true) on conflict (id) do nothing;
  update public.demo_whatsapp_settings
     set enabled = (p ->> 'enabled')::boolean,
         booked_template = v_names[1], booked_language = v_langs[1], booked_approved = v_apprs[1],
         rescheduled_template = v_names[2], rescheduled_language = v_langs[2], rescheduled_approved = v_apprs[2],
         cancelled_template = v_names[3], cancelled_language = v_langs[3], cancelled_approved = v_apprs[3],
         updated_by = auth.uid(), updated_at = now()
   where id returning * into s;
  perform private.write_audit('DEMO_WHATSAPP_SETTINGS_CHANGED', 'demo_whatsapp_settings', null, null, null,
    jsonb_build_object('enabled', s.enabled, 'booked', s.booked_template, 'bookedApproved', s.booked_approved,
                       'rescheduled', s.rescheduled_template, 'rescheduledApproved', s.rescheduled_approved,
                       'cancelled', s.cancelled_template, 'cancelledApproved', s.cancelled_approved));
  return public.demo_whatsapp_settings_get();
end $$;
revoke all on function public.demo_whatsapp_settings_save(jsonb) from public, anon;
grant execute on function public.demo_whatsapp_settings_save(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. A demo's message status, and "Send again"
-- ---------------------------------------------------------------------------
create or replace function public.demo_whatsapp_for_demo(p_demo uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  x public.demo_whatsapp_dispatches;
  d public.ba_demos;
  v_email text;
  v_mail_status text;
  v_mail_kind text;
  v_mail_at timestamptz;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then
    raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001';
  end if;
  if not private.demo_wa_can_view(p_demo) then
    raise exception 'FORBIDDEN: You cannot see this demo.' using errcode = '42501';
  end if;
  select * into x from public.demo_whatsapp_dispatches where demo_id = p_demo and status <> 'SUPERSEDED' order by created_at desc limit 1;
  -- the e-mail to the client is independent of WhatsApp: a client without an address is "not available", never "failed"
  -- the same address the meeting e-mail uses (the lead's, else the one on the BA contact)
  select coalesce(nullif(btrim(l.email), ''), nullif(btrim(c.profile ->> 'email'), '')) into v_email
    from public.ba_contacts c left join public.customers l on l.id = c.lead_id where c.id = d.contact_id;
  if v_email is not null then
    select o.status, o.kind, coalesce(o.sent_at, o.created_at) into v_mail_status, v_mail_kind, v_mail_at
      from public.meeting_mail_outbox o join public.meetings m on m.id = o.meeting_id
     where m.source_type = 'ba_demo' and m.source_id = d.id and lower(o.to_email) = lower(v_email)
     order by o.created_at desc limit 1;
  end if;
  return jsonb_build_object(
    'whatsapp', case when x.id is null then null else private.demo_wa_json(x) || jsonb_build_object(
                  'canRetry', x.status in ('FAILED', 'SKIPPED', 'DRY_RUN') and (d.assigned_to = private.my_id() or private.demo_can_manage(d.assigned_to))) end,
    'email', case when v_email is null then jsonb_build_object('status', 'NOT_AVAILABLE')
                  when v_mail_status is null then jsonb_build_object('status', 'NONE')
                  else jsonb_build_object('status', v_mail_status, 'kind', v_mail_kind, 'at', v_mail_at) end);
end $$;
revoke all on function public.demo_whatsapp_for_demo(uuid) from public, anon;
grant execute on function public.demo_whatsapp_for_demo(uuid) to authenticated;

create or replace function public.demo_whatsapp_retry(p_demo uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  x public.demo_whatsapp_dispatches;
  n public.demo_whatsapp_dispatches;
  v_phone text;
  v_tries integer;
  v_base text;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then
    raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001';
  end if;
  if not (d.assigned_to = private.my_id() or private.demo_can_manage(d.assigned_to)) then
    raise exception 'FORBIDDEN: Only the presenting Business Associate or their manager can send the demo WhatsApp again.' using errcode = '42501';
  end if;
  -- one retry at a time for a demo (a double click waits here, then sees the first one's row)
  perform pg_advisory_xact_lock(hashtext('demo_whatsapp_retry:' || p_demo::text));
  select * into x from public.demo_whatsapp_dispatches where demo_id = p_demo and status <> 'SUPERSEDED' order by created_at desc limit 1 for update;
  if x.id is null then
    raise exception 'CONFLICT: No WhatsApp message was queued for this demo yet.' using errcode = 'P0001';
  end if;
  if x.status in ('PENDING', 'PROCESSING', 'RETRY') then
    return jsonb_build_object('requested', true, 'replayed', true, 'whatsapp', private.demo_wa_json(x)); -- already on its way
  end if;
  if x.status not in ('FAILED', 'SKIPPED', 'DRY_RUN') then
    raise exception 'CONFLICT: The message was already sent to the client.' using errcode = 'P0001';
  end if;
  v_phone := private.demo_wa_number(p_demo);
  if v_phone is null then
    raise exception 'CONFLICT: The client has no valid WhatsApp or mobile number. Add it to the lead and try again.' using errcode = 'P0001';
  end if;
  v_base := regexp_replace(x.dedupe_key, '\|retry[0-9]+$', '');
  select count(*) into v_tries from public.demo_whatsapp_dispatches where demo_id = p_demo and starts_with(dedupe_key, v_base || '|retry');
  insert into public.demo_whatsapp_dispatches (demo_id, intent, starts_at, meet_link, dedupe_key, recipient_masked, requested_by)
  values (p_demo, x.intent, x.starts_at, x.meet_link,
          v_base || '|retry' || (v_tries + 1),
          '+91XXXXXX' || right(v_phone, 4), private.my_id())
  returning * into n;
  perform private.write_audit('DEMO_WHATSAPP_RETRY', 'ba_demo', p_demo, null, null, jsonb_build_object('previous', x.status));
  return jsonb_build_object('requested', true, 'replayed', false, 'whatsapp', private.demo_wa_json(n));
end $$;
revoke all on function public.demo_whatsapp_retry(uuid) from public, anon;
grant execute on function public.demo_whatsapp_retry(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. The worker (service role): claim, finish, provider status reports
-- ---------------------------------------------------------------------------
create or replace function public.demo_whatsapp_claim(p_limit integer default 5, p_mode text default 'dry_run', p_lease_seconds integer default 300, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  s public.demo_whatsapp_settings;
  x public.demo_whatsapp_dispatches;
  d public.ba_demos;
  v_ids uuid[] := '{}';
  v_why text;
  v_kind text;
  v_link text;
  v_ok boolean;
  v_stuck uuid;
begin
  if p_mode not in ('dry_run', 'live') then
    raise exception 'VALIDATION_ERROR: Unknown mode.' using errcode = 'P0001';
  end if;
  select * into s from public.demo_whatsapp_settings where id;

  -- A live attempt whose result was never recorded (the server stopped) is not repeated: it might have been sent.
  -- The Business Associate and the Telecaller are told, as for any failure.
  for v_stuck in
    with u as (
      update public.demo_whatsapp_dispatches
         set status = case when p_mode = 'live' then 'FAILED' else 'PENDING' end,
             detail = case when p_mode = 'live' then 'The result of the last attempt was not recorded (the server stopped). It was not repeated so the client is not sent it twice; check the provider and use "Send again".' else detail end,
             failed_at = case when p_mode = 'live' then v_now else failed_at end, locked_until = null, updated_at = v_now
       where status = 'PROCESSING' and locked_until < v_now
      returning demo_id, status
    )
    select distinct demo_id from u where status = 'FAILED'
  loop
    perform private.demo_wa_notify_failed(v_stuck, 'The result of the WhatsApp message was not recorded');
  end loop;

  for x in
    select * from public.demo_whatsapp_dispatches q
     where q.status in ('PENDING', 'RETRY') and q.next_attempt_at <= v_now
     order by q.next_attempt_at, q.created_at
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    select * into d from public.ba_demos where id = x.demo_id;
    v_link := private.demo_wa_link(d);
    v_kind := case when x.intent = 'CANCEL' then 'CANCELLED'
                   when private.demo_wa_told(x.demo_id, p_mode, x.id) then 'RESCHEDULED' else 'BOOKED' end;
    v_why := case
      when s.id is null or not s.enabled then 'Demo WhatsApp was switched off.'
      when private.demo_wa_number(x.demo_id) is null then 'NO_VALID_NUMBER: The client has no valid WhatsApp or mobile number.'
      when x.intent = 'CANCEL' and not private.demo_wa_told(x.demo_id, p_mode, x.id) then 'The client was never told about this demo.'
      when x.intent = 'ANNOUNCE' and (d.status not in ('SCHEDULED', 'RESCHEDULED') or d.mode <> 'ONLINE') then 'The demo is no longer scheduled online.'
      when x.intent = 'ANNOUNCE' and d.starts_at <= v_now then 'The demo has already started.'
    end;
    if v_why is not null then
      update public.demo_whatsapp_dispatches set status = 'SKIPPED', kind = v_kind, detail = v_why, locked_until = null, updated_at = v_now where id = x.id;
      if v_why like 'NO_VALID_NUMBER:%' then
        -- nobody else will tell the client: the BA and the Telecaller share the link themselves
        perform private.demo_wa_notify_failed(x.demo_id, 'The client has no valid WhatsApp or mobile number');
      end if;
      continue;
    end if;
    if x.intent = 'ANNOUNCE' and v_link is null then
      -- the link was removed after it was queued (a BA change): wait for the new one, which queues its own message
      update public.demo_whatsapp_dispatches set next_attempt_at = v_now + interval '5 minutes', updated_at = v_now where id = x.id;
      continue;
    end if;
    v_ok := case v_kind when 'BOOKED' then s.booked_approved and s.booked_template is not null
                        when 'RESCHEDULED' then s.rescheduled_approved and s.rescheduled_template is not null
                        else s.cancelled_approved and s.cancelled_template is not null end;
    if p_mode = 'live' and not v_ok then
      -- waits until that template is approved, out of the way of the messages that can go
      update public.demo_whatsapp_dispatches set next_attempt_at = v_now + interval '15 minutes', updated_at = v_now where id = x.id;
      continue;
    end if;
    update public.demo_whatsapp_dispatches set status = 'PROCESSING', kind = v_kind, attempts = x.attempts + 1,
           locked_until = v_now + make_interval(secs => greatest(30, coalesce(p_lease_seconds, 300))), updated_at = v_now
     where id = x.id;
    v_ids := v_ids || x.id;
  end loop;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', q.id, 'attempts', q.attempts, 'demoId', q.demo_id, 'kind', q.kind, 'dedupeKey', q.dedupe_key,
             'leadName', l.name, 'company', l.company, 'email', nullif(btrim(coalesce(l.email, c.profile ->> 'email')), ''),
             'endsAt', dd.ends_at, 'demoStatus', dd.status, 'mode', dd.mode, 'service', dd.service_code, 'serviceName', sv.name,
             'baId', dd.assigned_to,
             -- who asked for the demo and from where (Telecaller, Sales Executive, ...): the allocation's record, else the booker's role
             'requestedById', rq.id, 'requestedByName', rq.full_name,
             'requestSource', coalesce(al.booked_from, private.demo_booker_kind(rq.id), 'OTHER'),
             'departmentId', c.department_id, 'departmentName', dp.name,
             -- the presenter NOW (a BA change after queueing is what the client should see)
             'baName', b.full_name,
             -- an announcement tells the demo's current time and link; a cancellation the time the client was told
             'startsAt', case when q.intent = 'ANNOUNCE' then dd.starts_at else q.starts_at end,
             'timezone', coalesce(nullif(dd.client_timezone, ''), m.timezone, 'Asia/Kolkata'),
             'meetLink', case when q.intent = 'ANNOUNCE' then private.demo_wa_link(dd) end,
             'to', '+91' || private.demo_wa_number(q.demo_id),
             'template', case q.kind
                when 'BOOKED' then jsonb_build_object('name', s.booked_template, 'language', s.booked_language, 'approved', s.booked_approved)
                when 'RESCHEDULED' then jsonb_build_object('name', s.rescheduled_template, 'language', s.rescheduled_language, 'approved', s.rescheduled_approved)
                else jsonb_build_object('name', s.cancelled_template, 'language', s.cancelled_language, 'approved', s.cancelled_approved) end
           ) order by q.created_at)
      from public.demo_whatsapp_dispatches q
      join public.ba_demos dd on dd.id = q.demo_id
      join public.ba_contacts c on c.id = dd.contact_id
      join public.customers l on l.id = c.lead_id
      left join public.profiles b on b.id = dd.assigned_to
      left join public.meetings m on m.source_type = 'ba_demo' and m.source_id = dd.id
      left join public.profiles rq on rq.id = coalesce(dd.booked_by, dd.created_by)
      left join public.demo_allocations al on al.demo_id = dd.id
      left join public.departments dp on dp.id = c.department_id
      left join public.crm_services sv on sv.code = dd.service_code
     where q.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.demo_whatsapp_claim(integer, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.demo_whatsapp_claim(integer, text, integer, timestamptz) to service_role;

create or replace function public.demo_whatsapp_finish(p_dispatch uuid, p_outcome text, p_detail text default null, p_response_code integer default null, p_ref text default null, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.demo_whatsapp_dispatches;
  d public.ba_demos;
  c public.ba_contacts;
  v_now timestamptz := coalesce(p_now, now());
  v_status text;
begin
  if p_outcome not in ('DRY_RUN', 'ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED') then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;
  select * into x from public.demo_whatsapp_dispatches where id = p_dispatch for update;
  if x.id is null then
    raise exception 'NOT_FOUND: Dispatch not found.' using errcode = 'P0001';
  end if;
  if x.status <> 'PROCESSING' then
    raise exception 'CONFLICT: This dispatch is not being processed.' using errcode = 'P0001';
  end if;
  v_status := case when p_outcome = 'RETRY' and x.attempts >= 3 then 'FAILED' else p_outcome end;
  update public.demo_whatsapp_dispatches
     set status = v_status, locked_until = null, response_code = p_response_code, updated_at = v_now,
         detail = case when v_status in ('ACCEPTED', 'DRY_RUN') then null else left(p_detail, 500) end,
         provider_ref = case when v_status = 'ACCEPTED' then left(p_ref, 200) else provider_ref end,
         accepted_at = case when v_status = 'ACCEPTED' then v_now else accepted_at end,
         failed_at = case when v_status = 'FAILED' then v_now else failed_at end,
         next_attempt_at = case when v_status = 'RETRY' then v_now + (array[10, 30])[greatest(1, least(x.attempts, 2))] * interval '1 minute' else next_attempt_at end
   where id = x.id returning * into x;
  if v_status in ('ACCEPTED', 'FAILED', 'SKIPPED') then
    select * into d from public.ba_demos where id = x.demo_id;
    select * into c from public.ba_contacts where id = d.contact_id;
    perform private.write_audit('DEMO_WHATSAPP_' || v_status, 'ba_demo', d.id, c.department_id, c.team_id,
      jsonb_build_object('kind', x.kind, 'attempts', x.attempts, 'detail', left(p_detail, 200)));
    if v_status = 'FAILED' then
      perform private.demo_wa_notify_failed(d.id, p_detail);
    end if;
  end if;
  return jsonb_build_object('status', v_status, 'attempts', x.attempts, 'nextAttemptAt', case when v_status = 'RETRY' then x.next_attempt_at end);
end $$;
revoke all on function public.demo_whatsapp_finish(uuid, text, text, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.demo_whatsapp_finish(uuid, text, text, integer, text, timestamptz) to service_role;

-- The provider's delivery report, matched by its message reference (or our own demo-whatsapp:<id>). Only forward: ACCEPTED -> DELIVERED -> READ.
create or replace function public.demo_whatsapp_status_update(p_ref text, p_status text, p_detail text default null, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.demo_whatsapp_dispatches;
  v_now timestamptz := coalesce(p_now, now());
  v_status text := upper(coalesce(p_status, ''));
  v_ref text := left(btrim(coalesce(p_ref, '')), 200);
  v_rank jsonb := '{"ACCEPTED":1,"DELIVERED":2,"READ":3}';
  v_id uuid;
begin
  if v_status not in ('DELIVERED', 'READ', 'FAILED') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001';
  end if;
  if v_ref = '' then
    return jsonb_build_object('matched', false);
  end if;
  if v_ref ~* '^demo-whatsapp:[0-9a-f-]{36}$' then
    v_id := substr(v_ref, 15)::uuid;
  end if;
  select * into x from public.demo_whatsapp_dispatches
   where provider_ref = v_ref or id = v_id order by created_at desc limit 1 for update;
  if x.id is null then
    return jsonb_build_object('matched', false);
  end if;
  if v_status = 'FAILED' then
    if x.status in ('DELIVERED', 'READ') then
      return jsonb_build_object('matched', true, 'status', x.status, 'ignored', true);
    end if;
    update public.demo_whatsapp_dispatches set status = 'FAILED', failed_at = v_now, detail = left(coalesce(p_detail, 'The message could not be delivered.'), 500), updated_at = v_now where id = x.id;
    if x.status <> 'FAILED' then
      perform private.demo_wa_notify_failed(x.demo_id, coalesce(p_detail, 'The message could not be delivered.'));
    end if;
    return jsonb_build_object('matched', true, 'status', 'FAILED');
  end if;
  if x.status not in ('ACCEPTED', 'DELIVERED', 'READ') or coalesce((v_rank ->> x.status)::int, 0) >= (v_rank ->> v_status)::int then
    return jsonb_build_object('matched', true, 'status', x.status, 'ignored', true);
  end if;
  update public.demo_whatsapp_dispatches set status = v_status, delivered_at = coalesce(delivered_at, v_now), detail = null, updated_at = v_now where id = x.id;
  return jsonb_build_object('matched', true, 'status', v_status);
end $$;
revoke all on function public.demo_whatsapp_status_update(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.demo_whatsapp_status_update(text, text, text, timestamptz) to service_role;

notify pgrst, 'reload schema';
