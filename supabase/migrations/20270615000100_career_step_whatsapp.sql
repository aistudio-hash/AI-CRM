-- =============================================================================
-- Careers WhatsApp for every step (owner, 24 Dec 2026): candidates and partners get a WhatsApp message at each step, beside the e-mail.
-- docs/CAREERS_STEP_WHATSAPP.md
--
-- One table (a queue: which approved template goes to which number) filled by two triggers, and two functions for the server only:
--   career_events      a new step of a candidate (applied, test, interview, call, update)
--   partner_requests   a new partner request, or a changed status
--   career_step_whatsapp_claim / _finish   the server takes the due messages and records the answer
-- The one welcome message at sign-up keeps its own queue (20270525000100).
--
-- A message is sent only for the templates the server names (those WhatsApp approved); one that waited over 24 hours is not sent (old news).
-- A problem here never stops HR, a candidate or a partner: the triggers only warn. Nothing existing is changed. Safe to run twice; works with the old code.
-- =============================================================================
create table if not exists public.career_step_whatsapp (
  id uuid primary key default gen_random_uuid(),
  event_id uuid unique references public.career_events (id) on delete cascade,
  partner_request_id uuid references public.partner_requests (id) on delete cascade,
  partner_status text,
  application_id uuid references public.career_applications (id) on delete cascade,
  template text not null check (template in ('amuwa_application_received', 'amuwa_test_ready', 'amuwa_interview_update', 'amuwa_application_update', 'amuwa_call_scheduled',
    'amuwa_partner_enquiry', 'amuwa_partner_update')),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  name text not null default '',
  role text not null default '',
  at timestamptz,
  status text not null default 'PENDING' check (status in ('PENDING', 'PROCESSING', 'DRY_RUN', 'ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  provider_ref text check (length(provider_ref) <= 200),
  response_code integer,
  detail text check (length(detail) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (partner_request_id, partner_status),
  check ((event_id is null) <> (partner_request_id is null))
);
create index if not exists career_step_whatsapp_due_idx on public.career_step_whatsapp (next_attempt_at) where status in ('PENDING', 'RETRY', 'PROCESSING');
create index if not exists career_step_whatsapp_application_idx on public.career_step_whatsapp (application_id);
alter table public.career_step_whatsapp enable row level security;
revoke all on public.career_step_whatsapp from public, anon, authenticated;

create or replace function private.career_mobile(p text)
returns text language sql immutable set search_path = '' as $$
  select case when d ~ '^91[6-9][0-9]{9}$' then substr(d, 3) when d ~ '^0[6-9][0-9]{9}$' then substr(d, 2) when d ~ '^[6-9][0-9]{9}$' then d end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;
revoke all on function private.career_mobile(text) from public, anon, authenticated;

create or replace function private.tg_career_event_whatsapp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_template text;
  v_phone text;
  v_name text;
  v_role text;
begin
  v_template := case new.kind
    when 'CAREER_APPLICATION_SUBMITTED' then 'amuwa_application_received'
    when 'CAREER_TEST_INVITED' then 'amuwa_test_ready'
    when 'CAREER_TRAINING_TEST_INVITED' then 'amuwa_test_ready'
    when 'CAREER_CALL_SCHEDULED' then 'amuwa_call_scheduled'
    when 'CAREER_INTERVIEW_UPDATED' then case when new.detail ->> 'status' in ('PROPOSED', 'SCHEDULED', 'CANCELLED') then 'amuwa_interview_update' end
    when 'CAREER_STAGE_CHANGED' then 'amuwa_application_update'
    when 'CAREER_DOCUMENT_UPDATED' then 'amuwa_application_update'
    when 'CAREER_TRAINING_ENROLLED' then 'amuwa_application_update'
    when 'CAREER_PLACEMENT_APPROVED' then 'amuwa_application_update'
    when 'CAREER_OFFER_UPDATED' then case when new.detail ->> 'status' in ('RELEASED', 'WITHDRAWN') then 'amuwa_application_update' end
    when 'CAREER_DECISION_RECORDED' then case when new.detail ->> 'decision' in ('SELECTED', 'REJECTED') then 'amuwa_application_update' end
  end;
  if v_template is null or new.application_id is null then return new; end if;
  -- the same message about the same application is still waiting: one is enough (both say "open your portal")
  if exists (select 1 from public.career_step_whatsapp w where w.application_id = new.application_id and w.template = v_template and w.status in ('PENDING', 'RETRY')) and v_template <> 'amuwa_call_scheduled' then return new; end if;
  select private.career_mobile(coalesce(nullif(btrim(p.phone), ''), u.raw_user_meta_data ->> 'phone')), coalesce(nullif(btrim(p.name), ''), u.raw_user_meta_data ->> 'name', '')
    into v_phone, v_name from public.career_applicants p left join auth.users u on u.id = p.id where p.id = new.applicant_id;
  if v_phone is null then return new; end if;
  select coalesce(a.snapshot #>> '{job,title}', '') into v_role from public.career_applications a where a.id = new.application_id;
  insert into public.career_step_whatsapp (event_id, application_id, template, phone, name, role, at)
  values (new.id, new.application_id, v_template, v_phone, left(v_name, 80), left(coalesce(v_role, ''), 120), case when new.kind = 'CAREER_CALL_SCHEDULED' then (new.detail ->> 'at')::timestamptz end)
  on conflict do nothing;
  return new;
exception when others then
  raise warning 'career step whatsapp not queued: %', sqlerrm;
  return new;
end $$;
revoke all on function private.tg_career_event_whatsapp() from public, anon, authenticated;
drop trigger if exists career_events_whatsapp on public.career_events;
create trigger career_events_whatsapp after insert on public.career_events for each row execute function private.tg_career_event_whatsapp();

create or replace function private.tg_partner_request_whatsapp()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.status = old.status or new.status = 'NEW') then return new; end if;
  insert into public.career_step_whatsapp (partner_request_id, partner_status, template, phone, name)
  values (new.id, new.status, case when new.status = 'NEW' then 'amuwa_partner_enquiry' else 'amuwa_partner_update' end, new.mobile, left(new.name, 80))
  on conflict do nothing;
  return new;
exception when others then
  raise warning 'partner whatsapp not queued: %', sqlerrm;
  return new;
end $$;
revoke all on function private.tg_partner_request_whatsapp() from public, anon, authenticated;
drop trigger if exists partner_requests_whatsapp on public.partner_requests;
create trigger partner_requests_whatsapp after insert or update of status on public.partner_requests for each row execute function private.tg_partner_request_whatsapp();

create or replace function public.career_step_whatsapp_claim(p_templates text[], p_mode text default 'dry_run', p_limit integer default 5)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  if p_mode not in ('dry_run', 'live') then raise exception 'VALIDATION_ERROR: Unknown mode.' using errcode = 'P0001'; end if;
  -- a live attempt whose result was never recorded is not repeated (it may have been sent)
  update public.career_step_whatsapp set status = case when p_mode = 'live' then 'FAILED' else 'PENDING' end, locked_until = null, updated_at = now(),
         detail = case when p_mode = 'live' then 'The result of the last attempt was not recorded. It was not repeated.' else detail end
   where status = 'PROCESSING' and locked_until < now();
  update public.career_step_whatsapp set status = 'SKIPPED', detail = 'Not sent within 24 hours: old news.', updated_at = now()
   where status in ('PENDING', 'RETRY') and created_at < now() - interval '24 hours';
  with due as (
    select w.id from public.career_step_whatsapp w
     where w.status in ('PENDING', 'RETRY') and w.next_attempt_at <= now() and w.template = any (coalesce(p_templates, '{}'))
     order by w.created_at limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked
  ), taken as (
    update public.career_step_whatsapp w set status = 'PROCESSING', attempts = w.attempts + 1, locked_until = now() + interval '5 minutes', updated_at = now()
      from due where w.id = due.id returning w.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'attempts', t.attempts, 'template', t.template, 'to', '+91' || t.phone, 'name', t.name, 'role', t.role, 'at', t.at) order by t.created_at), '[]'::jsonb)
    into v_out from taken t;
  return v_out;
end $$;
revoke all on function public.career_step_whatsapp_claim(text[], text, integer) from public, anon, authenticated;
grant execute on function public.career_step_whatsapp_claim(text[], text, integer) to service_role;

create or replace function public.career_step_whatsapp_finish(p_id uuid, p_outcome text, p_detail text default null, p_response_code integer default null, p_ref text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  x public.career_step_whatsapp;
  v_status text;
begin
  if p_outcome is null or p_outcome not in ('DRY_RUN', 'ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED') then raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001'; end if;
  select * into x from public.career_step_whatsapp where id = p_id for update;
  if x.id is null then raise exception 'NOT_FOUND: Message not found.' using errcode = 'P0001'; end if;
  if x.status <> 'PROCESSING' then raise exception 'CONFLICT: This message is not being processed.' using errcode = 'P0001'; end if;
  v_status := case when p_outcome = 'RETRY' and x.attempts >= 3 then 'FAILED' else p_outcome end;
  update public.career_step_whatsapp
     set status = v_status, locked_until = null, response_code = p_response_code, detail = left(p_detail, 500), provider_ref = left(p_ref, 200), updated_at = now(),
         next_attempt_at = case when v_status = 'RETRY' then now() + (array[10, 30])[least(x.attempts, 2)] * interval '1 minute' else next_attempt_at end
   where id = x.id;
  return v_status;
end $$;
revoke all on function public.career_step_whatsapp_finish(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.career_step_whatsapp_finish(uuid, text, text, integer, text) to service_role;

notify pgrst, 'reload schema';
