-- =============================================================================
-- Careers welcome WhatsApp (owner, 18 Dec 2026): every candidate who creates an account gets one
-- pre-approved welcome message on the mobile number given at sign-up (the terms they accept say so), sent through its own WhatsApp automation webhook (CAREERS_WHATSAPP_WEBHOOK_URL). docs/CAREERS_WELCOME_WHATSAPP.md
--
-- What: one table (a queue with one row per candidate account, so a welcome is never sent twice) and three functions for the server only:
--   career_welcome_enqueue  the sign-up puts every new candidate in the queue
--   career_welcome_claim    the server takes the due messages (a lost live attempt is never repeated)
--   career_welcome_finish   the server records the answer (accepted, retry after 10 and 30 minutes, failed, skipped, dry run)
-- Nothing existing is changed or removed. Safe to run twice. The code works before this is run (it says so in the log and the sign-up is unaffected).
-- The row holds the first name and the 10-digit mobile number only, and is deleted with the candidate's sign-in account.
-- =============================================================================

create table if not exists public.career_welcome_whatsapp (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  first_name text not null check (length(first_name) between 1 and 80),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  status text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'DRY_RUN', 'ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  provider_ref text check (length(provider_ref) <= 200),
  response_code integer,
  detail text check (length(detail) <= 500),
  accepted_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists career_welcome_whatsapp_due_idx on public.career_welcome_whatsapp (status, next_attempt_at) where status in ('PENDING', 'RETRY', 'PROCESSING');
alter table public.career_welcome_whatsapp enable row level security;
revoke all on public.career_welcome_whatsapp from public, anon, authenticated;

-- The sign-up queues the welcome. One row per account: asking again does nothing. Returns whether a row was added.
create or replace function public.career_welcome_enqueue(p_user uuid, p_name text, p_phone text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_first text := left(coalesce(nullif(split_part(btrim(coalesce(p_name, '')), ' ', 1), ''), 'there'), 80);
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_n integer;
begin
  if v_first = lower(v_first) then v_first := initcap(v_first); end if; -- a name typed in lower case gets a capital letter; mixed case is kept
  if length(v_phone) = 12 and v_phone like '91%' then v_phone := substr(v_phone, 3); end if;
  if p_user is null or v_phone !~ '^[6-9][0-9]{9}$' then return false; end if;
  insert into public.career_welcome_whatsapp (user_id, first_name, phone) values (p_user, v_first, v_phone) on conflict (user_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;
revoke all on function public.career_welcome_enqueue(uuid, text, text) from public, anon, authenticated;
grant execute on function public.career_welcome_enqueue(uuid, text, text) to service_role;

-- The server takes the due messages (marks them PROCESSING with a lease) and gets what it needs to send them.
create or replace function public.career_welcome_claim(p_limit integer default 5, p_mode text default 'dry_run', p_lease_seconds integer default 300)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.career_welcome_whatsapp;
  v_ids uuid[] := '{}';
begin
  if p_mode not in ('dry_run', 'live') then raise exception 'VALIDATION_ERROR: Unknown mode.' using errcode = 'P0001'; end if;
  -- a live attempt whose result was never recorded is not repeated (it may have been sent)
  update public.career_welcome_whatsapp
     set status = case when p_mode = 'live' then 'FAILED' else 'PENDING' end,
         detail = case when p_mode = 'live' then 'The result of the last attempt was not recorded (the server stopped). It was not repeated so the candidate is not sent it twice.' else detail end,
         failed_at = case when p_mode = 'live' then now() else failed_at end, locked_until = null, updated_at = now()
   where status = 'PROCESSING' and locked_until < now();
  for x in
    select * from public.career_welcome_whatsapp w
     where w.status in ('PENDING', 'RETRY') and w.next_attempt_at <= now()
     order by w.next_attempt_at, w.created_at
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    update public.career_welcome_whatsapp set status = 'PROCESSING', attempts = x.attempts + 1,
           locked_until = now() + make_interval(secs => greatest(30, coalesce(p_lease_seconds, 300))), updated_at = now()
     where id = x.id;
    v_ids := v_ids || x.id;
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', w.id, 'attempts', w.attempts, 'firstName', w.first_name, 'to', '+91' || w.phone) order by w.created_at)
      from public.career_welcome_whatsapp w where w.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.career_welcome_claim(integer, text, integer) from public, anon, authenticated;
grant execute on function public.career_welcome_claim(integer, text, integer) to service_role;

-- The server records what the WhatsApp automation answered.
create or replace function public.career_welcome_finish(p_dispatch uuid, p_outcome text, p_detail text default null, p_response_code integer default null, p_ref text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.career_welcome_whatsapp;
  v_status text;
begin
  if p_outcome not in ('DRY_RUN', 'ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED') then raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001'; end if;
  select * into x from public.career_welcome_whatsapp where id = p_dispatch for update;
  if x.id is null then raise exception 'NOT_FOUND: Dispatch not found.' using errcode = 'P0001'; end if;
  if x.status <> 'PROCESSING' then raise exception 'CONFLICT: This dispatch is not being processed.' using errcode = 'P0001'; end if;
  v_status := case when p_outcome = 'RETRY' and x.attempts >= 3 then 'FAILED' else p_outcome end;
  update public.career_welcome_whatsapp
     set status = v_status, locked_until = null, response_code = p_response_code, updated_at = now(),
         detail = case when v_status = 'ACCEPTED' then null else left(p_detail, 500) end,
         provider_ref = case when v_status = 'ACCEPTED' then left(p_ref, 200) else provider_ref end,
         accepted_at = case when v_status = 'ACCEPTED' then now() else accepted_at end,
         failed_at = case when v_status = 'FAILED' then now() else failed_at end,
         next_attempt_at = case when v_status = 'RETRY' then now() + (array[10, 30])[greatest(1, least(x.attempts, 2))] * interval '1 minute' else next_attempt_at end
   where id = x.id;
  return jsonb_build_object('status', v_status, 'attempts', x.attempts);
end $$;
revoke all on function public.career_welcome_finish(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.career_welcome_finish(uuid, text, text, integer, text) to service_role;
