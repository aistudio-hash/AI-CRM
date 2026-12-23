-- =============================================================================
-- Business partner requests from the careers website (owner request, 23 Dec 2026).
--
-- Until now the "Partner request" form only opened the visitor's e-mail app, so a request nobody pressed Send on was lost. The website now sends
-- it to the CRM (POST /partner-requests, no account needed), HR is notified at once, and HR works through a list: New, Called, Agreed, Not going ahead.
--
-- Who: HR Assistants, the HR Department Head and the Super Admin (private.is_hr_leadership()). HR Recruiters, other departments and clients are
-- refused. The website itself never touches the database: only the server (service_role) can add a request, after its own limits.
--
-- What it is NOT: a partner is not a candidate, a client or an employee. A request creates no account and gives no access to anything.
-- Safe to run twice. The code works before it is run (the form says to call instead; the page in the CRM says it is not available yet).
-- =============================================================================

create table if not exists public.partner_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 120),
  -- ten digits, without +91
  mobile text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  email text check (email is null or length(email) between 3 and 254),
  city text not null default '' check (length(city) <= 80),
  who text check (who is null or who in ('AGENCY', 'BUSINESS_OWNER', 'NETWORK', 'OTHER')),
  way text check (way is null or way in ('REFER', 'SELL_SETUP', 'NOT_SURE')),
  status text not null default 'NEW' check (status in ('NEW', 'CALLED', 'AGREED', 'CLOSED')),
  note text not null default '' check (length(note) <= 2000),
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
-- a double click, or the same person asking again before anybody called, is one request
create unique index if not exists partner_requests_one_new_idx on public.partner_requests (mobile) where status = 'NEW';
create index if not exists partner_requests_status_idx on public.partner_requests (status, created_at desc);
alter table public.partner_requests enable row level security;
revoke all on public.partner_requests from public, anon, authenticated;

create or replace function private.partner_request_json(r public.partner_requests)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'name', r.name, 'mobile', r.mobile, 'email', r.email, 'city', r.city, 'who', r.who, 'way', r.way, 'status', r.status,
           'note', r.note, 'createdAt', r.created_at, 'handledAt', r.handled_at, 'handledBy', (select p.full_name from public.profiles p where p.id = r.handled_by))
$$;
revoke all on function private.partner_request_json(public.partner_requests) from public, anon, authenticated;

create or replace function private.partner_requests_require()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_hr_leadership() then
    raise exception 'FORBIDDEN: Partner requests are for the HR team.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.partner_requests_require() from public, anon, authenticated;

-- Server only: one request from the website. `created` is false when this mobile number already has a request waiting for a call; the website is
-- never told which, so the form cannot be used to find out who has asked.
create or replace function public.partner_request_submit(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.partner_requests;
  v_name text := regexp_replace(btrim(coalesce(p_data ->> 'name', '')), '\s+', ' ', 'g');
  v_mobile text := right(regexp_replace(coalesce(p_data ->> 'mobile', ''), '\D', '', 'g'), 10);
begin
  if length(v_name) not between 2 and 120 then raise exception 'VALIDATION_ERROR: Enter your name.' using errcode = 'P0001'; end if;
  if v_mobile !~ '^[6-9][0-9]{9}$' then raise exception 'VALIDATION_ERROR: Enter a 10-digit mobile number.' using errcode = 'P0001'; end if;
  insert into public.partner_requests (name, mobile, email, city, who, way)
  values (v_name, v_mobile, nullif(lower(btrim(coalesce(p_data ->> 'email', ''))), ''), left(btrim(coalesce(p_data ->> 'city', '')), 80), nullif(p_data ->> 'who', ''), nullif(p_data ->> 'way', ''))
  on conflict (mobile) where status = 'NEW' do nothing
  returning * into r;
  if r.id is null then
    select * into r from public.partner_requests where mobile = v_mobile and status = 'NEW';
    return jsonb_build_object('id', r.id, 'created', false);
  end if;
  perform private.notify(l.id, 'PARTNER_REQUEST_NEW', 'New partner request: ' || r.name,
                         'Call them back' || case when r.city <> '' then ' (' || r.city || ')' else '' end || '. Open Recruitment, Partner Requests.', 'partner_request', r.id)
    from public.profiles l
   where l.status = 'ACTIVE' and (l.role = 'SUPER_ADMIN' or (coalesce(l.hr_sub_role, '') <> 'HR_RECRUITER' and not l.is_operations_head and l.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')
                                     and exists (select 1 from public.departments d where d.id = l.department_id and d.slug = 'hr')));
  return jsonb_build_object('id', r.id, 'created', true);
end $$;
revoke all on function public.partner_request_submit(jsonb) from public, anon, authenticated;
grant execute on function public.partner_request_submit(jsonb) to service_role;

-- The list for HR: newest first, 20 a page, with how many there are of each status for the same search.
create or replace function public.partner_requests_list(p_status text default null, p_search text default null, p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_like text := '%' || replace(replace(replace(btrim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_page integer := greatest(coalesce(p_page, 1), 1);
begin
  perform private.partner_requests_require();
  if p_status is not null and p_status not in ('NEW', 'CALLED', 'AGREED', 'CLOSED') then raise exception 'VALIDATION_ERROR: Choose a valid status.' using errcode = 'P0001'; end if;
  return (
    with hit as (select r.id, r.status, r.created_at from public.partner_requests r where r.name ilike v_like or r.mobile like v_like or r.city ilike v_like or coalesce(r.email, '') ilike v_like),
         shown as (select h.id, h.created_at from hit h where p_status is null or h.status = p_status order by h.created_at desc, h.id limit 20 offset (v_page - 1) * 20)
    select jsonb_build_object('page', v_page, 'total', (select count(*) from hit h where p_status is null or h.status = p_status),
      'counts', jsonb_build_object('NEW', count(*) filter (where status = 'NEW'), 'CALLED', count(*) filter (where status = 'CALLED'),
                                   'AGREED', count(*) filter (where status = 'AGREED'), 'CLOSED', count(*) filter (where status = 'CLOSED')),
      'items', coalesce((select jsonb_agg(private.partner_request_json(r) order by s.created_at desc, s.id) from shown s join public.partner_requests r on r.id = s.id), '[]'::jsonb))
      from hit);
end $$;
revoke all on function public.partner_requests_list(text, text, integer) from public, anon;
grant execute on function public.partner_requests_list(text, text, integer) to authenticated;

-- HR records what happened: the status and one note.
create or replace function public.partner_request_update(p_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.partner_requests;
  r public.partner_requests;
begin
  perform private.partner_requests_require();
  if p_status is null or p_status not in ('NEW', 'CALLED', 'AGREED', 'CLOSED') then raise exception 'VALIDATION_ERROR: Choose a valid status.' using errcode = 'P0001'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'VALIDATION_ERROR: Keep the note under 2000 characters.' using errcode = 'P0001'; end if;
  select * into b from public.partner_requests where id = p_id for update;
  if b.id is null then raise exception 'NOT_FOUND: Partner request not found.' using errcode = 'P0001'; end if;
  if p_status = 'NEW' and b.status <> 'NEW' and exists (select 1 from public.partner_requests x where x.mobile = b.mobile and x.status = 'NEW') then
    raise exception 'CONFLICT: This person has sent a newer request. Use that one.' using errcode = 'P0001';
  end if;
  update public.partner_requests set status = p_status, note = coalesce(btrim(p_note), note), handled_by = auth.uid(), handled_at = now() where id = b.id returning * into r;
  perform private.write_audit('PARTNER_REQUEST_UPDATED', 'partner_request', r.id, null, null,
    jsonb_build_object('before', b.status, 'after', r.status, 'note_changed', b.note is distinct from r.note));
  -- `changed` tells the server whether to e-mail the partner about the new status
  return private.partner_request_json(r) || jsonb_build_object('changed', b.status <> r.status);
end $$;
revoke all on function public.partner_request_update(uuid, text, text) from public, anon;
grant execute on function public.partner_request_update(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
