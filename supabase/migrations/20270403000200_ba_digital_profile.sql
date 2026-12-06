-- Business Associate: Digital Profile of a client. The API reads the client's website (home page, robots.txt, sitemap.xml) and collects its social
-- links; this migration stores each run and decides who may start and read one. No AI and no paid service is involved.
-- The database decides who may check which contact (only the Business Associate the contact is assigned to), limits checks to 50 per person per
-- day (India time) because each one makes outbound requests, and lets the Business Associate, Team Lead, Department Head and Super Admin read the last run.
-- What the web check is told: the business name, city and website candidates only (no phone numbers, e-mail addresses or notes).
-- Safe to run twice.

create table if not exists public.ba_digital_profile (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.ba_contacts(id) on delete cascade,
  website_url text check (website_url is null or length(website_url) <= 1000),                 -- null: no website known ("No verified website found")
  website_source text check (website_source is null or website_source in ('TYPED', 'SCOPE_PROFILE', 'RESEARCH')),
  analysis jsonb not null check (jsonb_typeof(analysis) = 'object' and pg_column_size(analysis) <= 60000),
  social jsonb not null default '[]'::jsonb check (jsonb_typeof(social) = 'array' and pg_column_size(social) <= 20000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ba_digital_profile_contact_idx on public.ba_digital_profile (contact_id, created_at desc);
create index if not exists ba_digital_profile_creator_idx on public.ba_digital_profile (created_by, created_at desc);
alter table public.ba_digital_profile enable row level security;
revoke all on table public.ba_digital_profile from public, anon, authenticated;

create or replace function private.ba_digital_profile_json(r public.ba_digital_profile)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'contactId', r.contact_id, 'websiteUrl', r.website_url, 'websiteSource', r.website_source,
                            'analysis', r.analysis, 'social', r.social, 'createdAt', r.created_at);
$$;
revoke all on function private.ba_digital_profile_json(public.ba_digital_profile) from public, anon, authenticated;

-- Before any web request. Only the Business Associate the contact is assigned to. Returns what the check needs: the business name, the city,
-- the website on the Scope profile, a VERIFIED website from the last research, and the sources of that research (for its social links).
create or replace function public.ba_digital_profile_begin(p_contact uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  r public.ba_client_research;
  v_today int;
begin
  c := private.ba_my_contact(p_contact);   -- the signed-in Business Associate's own contact (locked while this call runs)
  select * into l from public.customers where id = c.lead_id;
  select count(*) into v_today from public.ba_digital_profile
   where created_by = private.my_id() and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date;
  if v_today >= 50 then
    raise exception 'CONFLICT: You have used today''s 50 website checks. Saved results still open; new ones are possible again tomorrow.' using errcode = 'P0001';
  end if;
  select * into r from public.ba_client_research where contact_id = c.id order by created_at desc limit 1;
  return jsonb_build_object(
    'business', coalesce(nullif(trim(l.company), ''), l.name),
    'city', nullif(trim(l.city), ''),
    'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''),
    'researchWebsite', case when r.id is not null and r.suggestions -> 'fields' -> 'website' ->> 'basis' = 'VERIFIED'
                            then nullif(trim(r.suggestions -> 'fields' -> 'website' ->> 'value'), '') end,
    'researchSources', coalesce(r.sources, '[]'::jsonb));
end $$;

-- After the web check: stores the run against the contact.
create or replace function public.ba_digital_profile_record(p_contact uuid, p_website text, p_source text, p_analysis jsonb, p_social jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  r public.ba_digital_profile;
begin
  c := private.ba_my_contact(p_contact);
  if p_source is not null and p_source not in ('TYPED', 'SCOPE_PROFILE', 'RESEARCH') then
    raise exception 'VALIDATION_ERROR: Unknown website source.' using errcode = 'P0001';
  end if;
  if p_analysis is null or jsonb_typeof(p_analysis) <> 'object' or jsonb_typeof(coalesce(p_social, '[]'::jsonb)) <> 'array'
     or pg_column_size(p_analysis) > 60000 or pg_column_size(coalesce(p_social, '[]'::jsonb)) > 20000 then
    raise exception 'VALIDATION_ERROR: The website check result is not valid.' using errcode = 'P0001';
  end if;
  insert into public.ba_digital_profile (contact_id, website_url, website_source, analysis, social, created_by)
  values (c.id, nullif(left(trim(p_website), 1000), ''), p_source, p_analysis, coalesce(p_social, '[]'::jsonb), private.my_id())
  returning * into r;
  return private.ba_digital_profile_json(r);
end $$;

-- The last run of a contact (no web call), for whoever may read the contact.
create or replace function public.ba_digital_profile_latest(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  r public.ba_digital_profile;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not private.ba_can_read(c.assigned_to, c.department_id, c.team_id) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into r from public.ba_digital_profile where contact_id = c.id order by created_at desc, id limit 1;
  if r.id is null then return null; end if;
  return private.ba_digital_profile_json(r);
end $$;

revoke all on function public.ba_digital_profile_begin(uuid) from public, anon;
revoke all on function public.ba_digital_profile_record(uuid, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.ba_digital_profile_latest(uuid) from public, anon;
grant execute on function public.ba_digital_profile_begin(uuid) to authenticated;
grant execute on function public.ba_digital_profile_record(uuid, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.ba_digital_profile_latest(uuid) to authenticated;
