-- Talent pool: a candidate who found no suitable role can ask to be e-mailed when a matching one is published (owner, 14 Dec 2026).
-- Decisions: every HR staff member sees the pool; at most 3 alert e-mails per candidate per week; e-mail only; "Invite to apply" later.
-- Interests are used for matching (they are about the kind of work); hobbies are kept for HR to read but never used for matching.
-- Safe to run twice. Nothing existing is changed or removed: new columns (empty), a new table, new functions, and career_mail_claim
-- returns two more fields (old code ignores them).

-- 1. The candidate's choice, on their own applicant row
alter table public.career_applicants
  add column if not exists talent_pool_at timestamptz,
  add column if not exists talent_pool_left_at timestamptz,
  add column if not exists talent_interests text not null default '',
  add column if not exists talent_hobbies text not null default '',
  add column if not exists talent_job_type text not null default 'ANY';
alter table public.career_applicants drop constraint if exists career_applicants_talent_check;
alter table public.career_applicants add constraint career_applicants_talent_check
  check (talent_job_type in ('FULL_TIME', 'INTERNSHIP', 'ANY') and length(talent_interests) <= 500 and length(talent_hobbies) <= 500);
create index if not exists career_applicants_talent_idx on public.career_applicants (talent_pool_at) where talent_pool_at is not null and talent_pool_left_at is null;

-- 2. One alert per candidate per vacancy (a retry never sends twice); also the record for the weekly limit
create table if not exists public.career_talent_alerts (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.career_applicants(id),
  posting_id uuid not null references public.career_postings(id),
  event_id uuid references public.career_events(id),
  created_at timestamptz not null default now(),
  unique (applicant_id, posting_id)
);
alter table public.career_talent_alerts enable row level security;
revoke all on public.career_talent_alerts from public, anon, authenticated;
create index if not exists career_talent_alerts_recent_idx on public.career_talent_alerts (applicant_id, created_at desc);

-- 3. Words for matching: lower case, punctuation removed, a few common spellings folded together (the careers site uses the same list)
create or replace function private.talent_norm(p text)
returns text language sql immutable set search_path = '' as $$
  select case v
    when 'ms excel' then 'excel' when 'advanced excel' then 'excel' when 'microsoft excel' then 'excel' when 'basic excel' then 'excel'
    when 'tally prime' then 'tally' when 'tally erp' then 'tally' when 'tally erp 9' then 'tally'
    when 'ms word' then 'word' when 'microsoft word' then 'word' when 'ms office' then 'office' when 'microsoft office' then 'office'
    when 'js' then 'javascript' when 'reactjs' then 'react' when 'react js' then 'react' when 'nodejs' then 'node' when 'node js' then 'node'
    when 'adobe photoshop' then 'photoshop' when 'adobe illustrator' then 'illustrator' when 'premiere pro' then 'premiere' when 'adobe premiere' then 'premiere'
    when 'facebook ads' then 'meta ads' when 'fb ads' then 'meta ads' when 'instagram ads' then 'meta ads'
    else v end
  from (select btrim(regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9+# ]', ' ', 'g'), ' +', ' ', 'g')) as v) x
$$;
revoke all on function private.talent_norm(text) from public, anon, authenticated;

-- 4. The candidate reads and changes their own choice (no id is taken: nobody can change someone else's)
create or replace function public.career_talent_pool()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.career_me_id(); a public.career_applicants;
begin
  select * into a from public.career_applicants where id = me;
  return jsonb_build_object('member', a.talent_pool_at is not null and a.talent_pool_left_at is null, 'joinedAt', a.talent_pool_at,
    'interests', a.talent_interests, 'hobbies', a.talent_hobbies, 'jobType', a.talent_job_type);
end $$;
revoke all on function public.career_talent_pool() from public, anon;
grant execute on function public.career_talent_pool() to authenticated;

create or replace function public.career_talent_pool_set(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.career_me_id(); v_join boolean; v_int text; v_hob text; v_type text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data->'join') <> 'boolean' then
    raise exception 'VALIDATION_ERROR: Say whether to join or leave the talent pool.' using errcode = 'P0001';
  end if;
  v_join := (p_data->>'join')::boolean;
  v_int := btrim(coalesce(p_data->>'interests', ''));
  v_hob := btrim(coalesce(p_data->>'hobbies', ''));
  v_type := coalesce(nullif(p_data->>'jobType', ''), 'ANY');
  if length(v_int) > 500 or length(v_hob) > 500 then
    raise exception 'VALIDATION_ERROR: Keep interests and hobbies under 500 characters each.' using errcode = 'P0001';
  end if;
  if v_type not in ('FULL_TIME', 'INTERNSHIP', 'ANY') then
    raise exception 'VALIDATION_ERROR: Choose full time, internship or either.' using errcode = 'P0001';
  end if;
  if v_join then
    update public.career_applicants
       set talent_pool_at = case when talent_pool_at is null or talent_pool_left_at is not null then now() else talent_pool_at end,
           talent_pool_left_at = null,
           talent_interests = case when p_data ? 'interests' then v_int else talent_interests end,
           talent_hobbies = case when p_data ? 'hobbies' then v_hob else talent_hobbies end,
           talent_job_type = case when p_data ? 'jobType' then v_type else talent_job_type end,
           updated_at = now()
     where id = me;
  else
    -- leaving stops every alert at once; the answers stay in the profile, where the candidate can edit them
    update public.career_applicants set talent_pool_left_at = coalesce(talent_pool_left_at, now()), updated_at = now()
     where id = me and talent_pool_at is not null;
  end if;
  perform private.write_audit(case when v_join then 'CAREER_TALENT_POOL_JOINED' else 'CAREER_TALENT_POOL_LEFT' end, 'career_applicant', me, null, null, '{}'::jsonb);
  return public.career_talent_pool();
end $$;
revoke all on function public.career_talent_pool_set(jsonb) from public, anon;
grant execute on function public.career_talent_pool_set(jsonb) to authenticated;

-- 5. HR staff (Recruiters, the HR Assistant and HR leadership: private.recruiter_require) read the pool. Contact details are not in the list.
create or replace function public.recruiter_talent_pool(p_search text default null, p_page integer default 1)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_search, '')), ''); v_page integer := greatest(coalesce(p_page, 1), 1); v_total integer; v_items jsonb;
begin
  perform private.recruiter_require();
  if length(coalesce(v_q, '')) > 100 then raise exception 'VALIDATION_ERROR: Keep the search under 100 characters.' using errcode = 'P0001'; end if;
  with pool as (
    select a.* from public.career_applicants a
     where a.talent_pool_at is not null and a.talent_pool_left_at is null
       and (v_q is null or concat_ws(' ', a.name, a.city, a.education, a.experience, a.skills, a.talent_interests, a.talent_hobbies) ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
  )
  select (select count(*) from pool),
         coalesce((select jsonb_agg(x order by x->>'joinedAt' desc) from (
           select jsonb_build_object('id', p.id, 'name', p.name, 'city', p.city, 'education', p.education, 'experience', p.experience, 'skills', p.skills,
                    'interests', p.talent_interests, 'hobbies', p.talent_hobbies, 'jobType', p.talent_job_type, 'joinedAt', p.talent_pool_at,
                    'resumeId', (select f.id from public.career_files f where f.applicant_id = p.id and f.status = 'READY' order by f.created_at desc limit 1),
                    'alerts', (select count(*) from public.career_talent_alerts t where t.applicant_id = p.id)) as x
             from pool p order by p.talent_pool_at desc limit 20 offset (v_page - 1) * 20) y), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page);
end $$;
revoke all on function public.recruiter_talent_pool(text, integer) from public, anon;
grant execute on function public.recruiter_talent_pool(text, integer) to authenticated;

-- 6. The resume of a pool member, for HR staff (the server signs a short-lived link). Only a member's own, ready file.
create or replace function public.recruiter_talent_resume(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.career_files;
begin
  perform private.recruiter_require();
  select fl.* into f from public.career_files fl join public.career_applicants a on a.id = fl.applicant_id
   where fl.id = p_id and fl.status = 'READY' and a.talent_pool_at is not null and a.talent_pool_left_at is null;
  if f.id is null then raise exception 'NOT_FOUND: Resume not found.' using errcode = 'P0001'; end if;
  return to_jsonb(f);
end $$;
revoke all on function public.recruiter_talent_resume(uuid) from public, anon;
grant execute on function public.recruiter_talent_resume(uuid) to authenticated;

-- 7. The daily run (called by the server's scheduled job with the service key): match newly published vacancies to the pool.
--    A match is a skill of the candidate found in the vacancy's skills or title, or an interest found in its title or team.
--    Job type must match when the candidate chose one. Never age, gender, religion, date of birth, hobbies or name.
--    At most one alert per candidate per vacancy and 3 per candidate per 7 days; people who already applied are skipped; a batch is bounded.
create or replace function public.career_talent_match_run()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v_eid uuid; v_sent integer := 0; v_recipient text;
begin
  for r in
    with jobs as (
      select j.id, j.title, j.team, j.employment_type, j.published_at,
             array(select private.talent_norm(s) from regexp_split_to_table(coalesce(j.skills, ''), '[,;\n]') s where private.talent_norm(s) <> '') as skills,
             ' ' || private.talent_norm(concat_ws(' ', j.title, j.team)) || ' ' as words
        from public.career_postings j
       where j.published and j.vacancy_status = 'OPEN' and (j.closes_at is null or j.closes_at > now())
         and j.published_at > now() - interval '14 days'
    ), people as (
      select a.id, a.talent_job_type,
             array(select private.talent_norm(s) from regexp_split_to_table(coalesce(a.skills, ''), '[,;\n]') s where private.talent_norm(s) <> '') as skills,
             -- interests word by word ("graphic design" -> graphic, design), without short or filler words
             array(select private.talent_norm(s) from regexp_split_to_table(coalesce(a.talent_interests, ''), '[,;\n ]') s
                    where length(private.talent_norm(s)) >= 4 and private.talent_norm(s) not in ('with', 'work', 'working', 'jobs', 'role', 'roles', 'team', 'like', 'want', 'some', 'good', 'field', 'area')) as interests,
             3 - (select count(*) from public.career_talent_alerts t where t.applicant_id = a.id and t.created_at > now() - interval '7 days') as room
        from public.career_applicants a
        join auth.users u on u.id = a.id and u.email_confirmed_at is not null
       where a.talent_pool_at is not null and a.talent_pool_left_at is null
    ), matches as (
      select p.id as applicant_id, j.id as posting_id, j.title, p.room,
             row_number() over (partition by p.id order by j.published_at desc, j.id) as n
        from people p join jobs j
          on (p.talent_job_type = 'ANY' or p.talent_job_type = j.employment_type)
         and (p.skills && j.skills
              or exists (select 1 from unnest(p.skills) s where length(s) >= 3 and j.words like '% ' || s || ' %')
              -- an interest matches the start of a word, so "design" finds "Designer"
              or exists (select 1 from unnest(p.interests) i where j.words like '% ' || i || '%'))
       where p.room > 0
         and not exists (select 1 from public.career_talent_alerts t where t.applicant_id = p.id and t.posting_id = j.id)
         and not exists (select 1 from public.career_applications ap where ap.applicant_id = p.id and ap.posting_id = j.id)
    )
    select * from matches where n <= room order by applicant_id, n limit 500
  loop
    insert into public.career_events (applicant_id, application_id, actor_auth_id, kind, detail)
    values (r.applicant_id, null, null, 'CAREER_NEW_ROLE', jsonb_build_object('posting_id', r.posting_id, 'title', r.title))
    returning id into v_eid;
    insert into public.career_talent_alerts (applicant_id, posting_id, event_id) values (r.applicant_id, r.posting_id, v_eid)
    on conflict (applicant_id, posting_id) do nothing;
    select email into v_recipient from auth.users where id = r.applicant_id;
    insert into public.career_mail_jobs (event_id, applicant_id, recipient) values (v_eid, r.applicant_id, v_recipient) on conflict (event_id) do nothing;
    v_sent := v_sent + 1;
  end loop;
  return jsonb_build_object('alerts', v_sent);
end $$;
revoke all on function public.career_talent_match_run() from public, anon, authenticated;
grant execute on function public.career_talent_match_run() to service_role;

-- 8. The e-mail sender learns what each message is about, so a new-role alert says so (older code reads only id and recipient)
create or replace function public.career_mail_claim(p_live boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 -- A worker that died after sending has an ambiguous delivery outcome. Do not resend automatically.
 update public.career_mail_jobs set status='FAILED',finished_at=now() where status='SENDING' and claimed_at<now()-interval '10 minutes';
 with next as (select id from public.career_mail_jobs where status='PENDING' order by id limit 10 for update skip locked),
 claimed as (update public.career_mail_jobs j set status=case when p_live then 'SENDING' else 'DRY_RUN' end,claimed_at=now() from next where j.id=next.id returning j.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'recipient',c.recipient,'kind',e.kind,
          'title',case when e.kind='CAREER_NEW_ROLE' then e.detail->>'title' end,
          'postingId',case when e.kind='CAREER_NEW_ROLE' then e.detail->>'posting_id' end)),'[]')
   into result from claimed c left join public.career_events e on e.id=c.event_id;
 return result;
end $$;
revoke all on function public.career_mail_claim(boolean) from public,anon,authenticated;
grant execute on function public.career_mail_claim(boolean) to service_role;

notify pgrst, 'reload schema';
