-- =============================================================================
-- The Managing Director gets each meeting summary by e-mail and WhatsApp, as well as in the bell.
--
-- Until now a submitted or amended summary reached the Managing Director (every active SUPER_ADMIN) only as an in-app notification
-- (mms_save: MEETING_SUMMARY_SUBMITTED / _REVISED) and a push where they allowed it. This adds, for every submission and every amendment:
--   * one e-mail with the whole summary (from the revision's snapshot: what was submitted, not what changed later), and
--   * one WhatsApp message (a short notice through Wabastore, with an approved template) to the mobile number on their CRM profile.
--
-- How (the same outbox as the lead welcome WhatsApp, 20270104000200):
--   * a trigger on meeting_summary_revisions queues one row per Managing Director and channel (never to the person who wrote it);
--     mms_save is not changed;
--   * the server claims due rows (mms_md_claim, service role only), sends, and records the answer (mms_md_finish); a retry waits 10, then
--     30 minutes, and a third failure is final; an attempt whose answer was never recorded is not repeated for WhatsApp (it may have gone);
--   * settings (Managing Director only): e-mail on/off, WhatsApp on/off, the template's name and language, "the template is approved".
--     WhatsApp waits (stays queued) until the template is approved; nothing is lost while it waits.
--
-- Additive and safe to run twice. New tables only; no existing table, column or function is changed.
-- =============================================================================

create table if not exists public.meeting_summary_md_settings (
  id boolean primary key default true check (id),
  email_enabled boolean not null default true,
  whatsapp_enabled boolean not null default true,
  template_name text check (template_name is null or template_name ~ '^[a-z0-9_]{1,100}$'),
  template_language text not null default 'en' check (template_language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  template_approved boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.meeting_summary_md_settings (id) values (true) on conflict (id) do nothing;
alter table public.meeting_summary_md_settings enable row level security;
revoke all on public.meeting_summary_md_settings from public, anon, authenticated;

create table if not exists public.meeting_summary_md_dispatches (
  id uuid primary key default gen_random_uuid(),
  revision_id bigint not null references public.meeting_summary_revisions (id) on delete cascade,
  summary_id uuid not null references public.meeting_summaries (id) on delete cascade,
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  channel text not null check (channel in ('EMAIL', 'WHATSAPP')),
  -- one message per revision, Managing Director and channel, ever
  dedupe_key text not null unique,
  status text not null default 'PENDING' check (status in ('PENDING', 'PROCESSING', 'DRY_RUN', 'SENT', 'RETRY', 'FAILED', 'SKIPPED')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  provider_ref text check (length(provider_ref) <= 200),
  response_code integer,
  detail text check (length(detail) <= 500),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists meeting_summary_md_dispatches_due_idx on public.meeting_summary_md_dispatches (next_attempt_at) where status in ('PENDING', 'RETRY');
create index if not exists meeting_summary_md_dispatches_stale_idx on public.meeting_summary_md_dispatches (locked_until) where status = 'PROCESSING';
create index if not exists meeting_summary_md_dispatches_recent_idx on public.meeting_summary_md_dispatches (created_at desc);
create index if not exists meeting_summary_md_dispatches_summary_idx on public.meeting_summary_md_dispatches (summary_id);
alter table public.meeting_summary_md_dispatches enable row level security;
revoke all on public.meeting_summary_md_dispatches from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Queue: one e-mail and one WhatsApp per Managing Director for each submitted / amended revision
-- ---------------------------------------------------------------------------
create or replace function private.tg_mms_md_enqueue()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.meeting_summaries;
  r record;
  c text;
begin
  select * into s from public.meeting_summaries where id = new.summary_id;
  if s.id is null then
    return new;
  end if;
  for r in select p.id from public.profiles p
            where p.role = 'SUPER_ADMIN' and p.status = 'ACTIVE' and p.id is distinct from new.actor_id loop
    foreach c in array array['EMAIL', 'WHATSAPP'] loop
      insert into public.meeting_summary_md_dispatches (revision_id, summary_id, meeting_id, recipient_id, channel, dedupe_key)
      values (new.id, s.id, s.meeting_id, r.id, c, 'MMSMD|' || new.id || '|' || r.id || '|' || c)
      on conflict (dedupe_key) do nothing;
    end loop;
  end loop;
  return new;
end $$;
revoke all on function private.tg_mms_md_enqueue() from public, anon, authenticated;
drop trigger if exists meeting_summary_revisions_md_enqueue on public.meeting_summary_revisions;
create trigger meeting_summary_revisions_md_enqueue after insert on public.meeting_summary_revisions
  for each row when (new.kind in ('SUBMITTED', 'REVISED')) execute function private.tg_mms_md_enqueue();

-- ---------------------------------------------------------------------------
-- Claim (server only): due messages with everything the message needs
-- ---------------------------------------------------------------------------
create or replace function public.mms_md_claim(p_limit integer default 5, p_mode text default 'dry_run', p_lease_seconds integer default 300,
  p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  st public.meeting_summary_md_settings;
  d public.meeting_summary_md_dispatches;
  p public.profiles;
  rv public.meeting_summary_revisions;
  m public.meetings;
  w public.profiles;
  v_to text;
  v_why text;
  v_out jsonb := '[]'::jsonb;
begin
  if p_mode not in ('dry_run', 'live') then
    raise exception 'VALIDATION_ERROR: Unknown mode.' using errcode = 'P0001';
  end if;
  select * into st from public.meeting_summary_md_settings where id;

  -- an attempt whose answer was never recorded (the server stopped): an e-mail is tried again (the e-mail log refuses a duplicate with the
  -- same key); a live WhatsApp is not, as it may have been sent
  update public.meeting_summary_md_dispatches
     set status = case when channel = 'WHATSAPP' and p_mode = 'live' then 'FAILED' else 'RETRY' end,
         detail = case when channel = 'WHATSAPP' and p_mode = 'live'
                       then 'The result of the last attempt was not recorded (the server stopped). It was not repeated so it is not sent twice.'
                       else detail end,
         locked_until = null, updated_at = v_now
   where status = 'PROCESSING' and locked_until < v_now;

  for d in
    select * from public.meeting_summary_md_dispatches x
     where x.status in ('PENDING', 'RETRY') and x.next_attempt_at <= v_now
     order by x.next_attempt_at, x.created_at
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    select * into p from public.profiles where id = d.recipient_id;
    v_to := case when d.channel = 'EMAIL' then nullif(btrim(coalesce(p.email, '')), '')
                 else '+91' || private.mobile10(p.phone) end;
    v_why := case
      when p.id is null or p.status <> 'ACTIVE' or p.role <> 'SUPER_ADMIN' then 'The recipient is no longer an active Managing Director.'
      when d.channel = 'EMAIL' and not coalesce(st.email_enabled, true) then 'E-mail for meeting summaries is switched off.'
      when d.channel = 'WHATSAPP' and not coalesce(st.whatsapp_enabled, true) then 'WhatsApp for meeting summaries is switched off.'
      when v_to is null then case when d.channel = 'EMAIL' then 'The Managing Director''s profile has no e-mail address.'
                                  else 'The Managing Director''s profile has no valid Indian mobile number.' end
    end;
    if v_why is not null then
      update public.meeting_summary_md_dispatches set status = 'SKIPPED', detail = v_why, locked_until = null, updated_at = v_now where id = d.id;
      continue;
    end if;
    -- WhatsApp waits (stays queued) until the template is approved
    if d.channel = 'WHATSAPP' and p_mode = 'live' and (not coalesce(st.template_approved, false) or st.template_name is null) then
      continue;
    end if;

    update public.meeting_summary_md_dispatches
       set status = 'PROCESSING', attempts = attempts + 1, locked_until = v_now + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 900))),
           updated_at = v_now
     where id = d.id returning * into d;
    select * into rv from public.meeting_summary_revisions where id = d.revision_id;
    select * into m from public.meetings where id = d.meeting_id;
    select * into w from public.profiles where id = rv.actor_id;
    v_out := v_out || jsonb_build_object(
      'id', d.id, 'channel', d.channel, 'attempts', d.attempts, 'to', v_to, 'recipientName', p.full_name,
      'kind', rv.kind, 'revision', rv.revision_no, 'changeNote', rv.change_note, 'submittedAt', rv.created_at,
      'writer', jsonb_build_object('name', w.full_name, 'designation', w.position,
                                   'department', (select x.name from public.departments x where x.id = w.department_id)),
      'meeting', jsonb_build_object('id', m.id, 'reference', m.reference, 'title', m.title, 'kind', m.kind, 'startsAt', m.starts_at, 'endsAt', m.ends_at),
      'summary', rv.snapshot,
      'template', jsonb_build_object('name', st.template_name, 'language', coalesce(st.template_language, 'en'),
                                     'approved', coalesce(st.template_approved, false)));
  end loop;
  return v_out;
end $$;
revoke all on function public.mms_md_claim(integer, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.mms_md_claim(integer, text, integer, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Finish (server only): the answer of one attempt
-- ---------------------------------------------------------------------------
create or replace function public.mms_md_finish(p_id uuid, p_outcome text, p_detail text default null, p_response_code integer default null,
  p_ref text default null, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.meeting_summary_md_dispatches;
  v_now timestamptz := coalesce(p_now, now());
  v_status text;
begin
  if p_outcome not in ('DRY_RUN', 'SENT', 'RETRY', 'FAILED', 'SKIPPED') then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;
  select * into d from public.meeting_summary_md_dispatches where id = p_id for update;
  if d.id is null then
    raise exception 'NOT_FOUND: Message not found.' using errcode = 'P0001';
  end if;
  if d.status <> 'PROCESSING' then
    raise exception 'CONFLICT: This message is not being sent.' using errcode = 'P0001';
  end if;
  v_status := case when p_outcome = 'RETRY' and d.attempts >= 3 then 'FAILED' else p_outcome end;
  update public.meeting_summary_md_dispatches
     set status = v_status, locked_until = null, response_code = p_response_code, updated_at = v_now,
         detail = case when v_status = 'SENT' then null else left(p_detail, 500) end,
         provider_ref = case when v_status = 'SENT' then left(p_ref, 200) else provider_ref end,
         sent_at = case when v_status = 'SENT' then v_now else sent_at end,
         next_attempt_at = case when v_status = 'RETRY' then v_now + (array[10, 30])[least(greatest(d.attempts, 1), 2)] * interval '1 minute'
                                else next_attempt_at end
   where id = d.id returning * into d;
  if v_status in ('SENT', 'FAILED') then
    perform private.write_audit('MEETING_SUMMARY_MD_' || d.channel || '_' || v_status, 'meeting', d.meeting_id, null, null,
      jsonb_build_object('recipient', d.recipient_id, 'attempts', d.attempts, 'detail', left(p_detail, 200)));
  end if;
  return jsonb_build_object('status', v_status, 'attempts', d.attempts);
end $$;
revoke all on function public.mms_md_finish(uuid, text, text, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.mms_md_finish(uuid, text, text, integer, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Settings and the recent messages (Managing Director only)
-- ---------------------------------------------------------------------------
create or replace function public.mms_md_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  st public.meeting_summary_md_settings;
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or me.role <> 'SUPER_ADMIN' then
    raise exception 'FORBIDDEN: Only the Managing Director can see these settings.' using errcode = '42501';
  end if;
  select * into st from public.meeting_summary_md_settings where id;
  return jsonb_build_object(
    'emailEnabled', coalesce(st.email_enabled, true), 'whatsappEnabled', coalesce(st.whatsapp_enabled, true),
    'templateName', st.template_name, 'templateLanguage', coalesce(st.template_language, 'en'), 'templateApproved', coalesce(st.template_approved, false),
    'email', me.email, 'mobile', private.mobile10(me.phone),
    'recent', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select d.created_at, jsonb_build_object('id', d.id, 'channel', d.channel, 'status', d.status, 'detail', d.detail, 'attempts', d.attempts,
                 'createdAt', d.created_at, 'sentAt', d.sent_at, 'meetingTitle', m.title, 'recipient', p.full_name) as j
          from public.meeting_summary_md_dispatches d
          join public.meetings m on m.id = d.meeting_id
          join public.profiles p on p.id = d.recipient_id
         order by d.created_at desc limit 20) x), '[]'::jsonb));
end $$;
revoke all on function public.mms_md_settings() from public, anon;
grant execute on function public.mms_md_settings() to authenticated;

create or replace function public.mms_md_set_settings(p_email_enabled boolean, p_whatsapp_enabled boolean, p_template_name text,
  p_template_language text, p_template_approved boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  v_name text := nullif(lower(btrim(coalesce(p_template_name, ''))), '');
  v_lang text := coalesce(nullif(btrim(coalesce(p_template_language, '')), ''), 'en');
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or me.role <> 'SUPER_ADMIN' then
    raise exception 'FORBIDDEN: Only the Managing Director can change these settings.' using errcode = '42501';
  end if;
  if v_name is not null and v_name !~ '^[a-z0-9_]{1,100}$' then
    raise exception 'VALIDATION_ERROR: The template name has only lower-case letters, digits and underscores, as in Wabastore.' using errcode = 'P0001';
  end if;
  if v_lang !~ '^[a-z]{2}(_[A-Z]{2})?$' then
    raise exception 'VALIDATION_ERROR: Enter the template language as in Wabastore, e.g. en or en_US.' using errcode = 'P0001';
  end if;
  if coalesce(p_template_approved, false) and v_name is null then
    raise exception 'VALIDATION_ERROR: Enter the template name before marking it approved.' using errcode = 'P0001';
  end if;
  insert into public.meeting_summary_md_settings (id) values (true) on conflict (id) do nothing;
  update public.meeting_summary_md_settings
     set email_enabled = coalesce(p_email_enabled, email_enabled), whatsapp_enabled = coalesce(p_whatsapp_enabled, whatsapp_enabled),
         template_name = v_name, template_language = v_lang, template_approved = coalesce(p_template_approved, false),
         updated_by = me.id, updated_at = now()
   where id;
  perform private.write_audit('MEETING_SUMMARY_MD_SETTINGS_SET', 'profile', me.id, null, null, jsonb_build_object(
    'emailEnabled', p_email_enabled, 'whatsappEnabled', p_whatsapp_enabled, 'templateName', v_name, 'templateLanguage', v_lang,
    'templateApproved', coalesce(p_template_approved, false)));
  return public.mms_md_settings();
end $$;
revoke all on function public.mms_md_set_settings(boolean, boolean, text, text, boolean) from public, anon;
grant execute on function public.mms_md_set_settings(boolean, boolean, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
