-- Talent pool: the kind of work a candidate is looking for (owner, 16 Dec 2026).
-- A candidate who found no suitable role picks up to 3 kinds of work (Sales, Marketing, Tech, Support, Design, Accounts, HR, Other), so HR can
-- filter the Talent Pool by kind and the daily match can use it. Typed interests stay as they are. Existing members have none chosen.
-- Safe to run twice. Nothing existing is removed: a new column (empty), a helper function, the same functions with one more answer.
-- The old HR list function (two arguments) is replaced by one with an optional third argument, so code that still calls it with two keeps working.

-- 1. The choice, on the candidate's own applicant row
alter table public.career_applicants add column if not exists talent_kinds text[] not null default '{}';
alter table public.career_applicants drop constraint if exists career_applicants_talent_kinds_check;
alter table public.career_applicants add constraint career_applicants_talent_kinds_check
  check (talent_kinds <@ array['SALES', 'MARKETING', 'TECH', 'SUPPORT', 'DESIGN', 'ACCOUNTS', 'HR', 'OTHER']::text[] and cardinality(talent_kinds) <= 3);
create index if not exists career_applicants_talent_kinds_idx on public.career_applicants using gin (talent_kinds)
  where talent_pool_at is not null and talent_pool_left_at is null;

-- 2. What each kind looks for in a vacancy's title or team: the start of a word (lower case, as private.talent_norm writes it)
create or replace function private.talent_kind_words(p_kinds text[])
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(w), '{}'::text[])
    from unnest(coalesce(p_kinds, '{}'::text[])) k
    cross join lateral unnest(case k
      when 'SALES' then array['sales', 'telecall', 'calling', 'business development']
      when 'MARKETING' then array['marketing', 'social', 'seo', 'advert', 'content']
      when 'TECH' then array['tech', 'develop', 'engineer', 'software', 'web', 'coding', 'program']
      when 'SUPPORT' then array['support', 'customer', 'helpdesk']
      when 'DESIGN' then array['design', 'graphic', 'video', 'creative', 'editor']
      when 'ACCOUNTS' then array['account', 'finance', 'tally', 'billing']
      when 'HR' then array['recruit', 'hr', 'human', 'talent']
      else array[]::text[] end) w
$$;
revoke all on function private.talent_kind_words(text[]) from public, anon, authenticated;

-- 3. The candidate reads and changes their own choice (no id is taken: nobody can change someone else's)
create or replace function public.career_talent_pool()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.career_me_id(); a public.career_applicants;
begin
  select * into a from public.career_applicants where id = me;
  return jsonb_build_object('member', a.talent_pool_at is not null and a.talent_pool_left_at is null, 'joinedAt', a.talent_pool_at,
    'interests', a.talent_interests, 'hobbies', a.talent_hobbies, 'jobType', a.talent_job_type,
    'kinds', to_jsonb(a.talent_kinds));
end $$;
revoke all on function public.career_talent_pool() from public, anon;
grant execute on function public.career_talent_pool() to authenticated;
create or replace function public.career_talent_pool_set(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.career_me_id(); v_join boolean; v_int text; v_hob text; v_type text; v_kinds text[];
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
  if p_data ? 'kinds' then
    if jsonb_typeof(p_data->'kinds') <> 'array' then
      raise exception 'VALIDATION_ERROR: Choose the kinds of work from the list.' using errcode = 'P0001';
    end if;
    v_kinds := array(select distinct k from jsonb_array_elements_text(p_data->'kinds') k order by k);
    if not coalesce(v_kinds <@ array['SALES', 'MARKETING', 'TECH', 'SUPPORT', 'DESIGN', 'ACCOUNTS', 'HR', 'OTHER']::text[], false) then
      raise exception 'VALIDATION_ERROR: Choose the kinds of work from the list.' using errcode = 'P0001';
    end if;
    if cardinality(v_kinds) > 3 then
      raise exception 'VALIDATION_ERROR: Choose up to 3 kinds of work.' using errcode = 'P0001';
    end if;
  end if;
  if v_join then
    update public.career_applicants
       set talent_pool_at = case when talent_pool_at is null or talent_pool_left_at is not null then now() else talent_pool_at end,
           talent_pool_left_at = null,
           talent_interests = case when p_data ? 'interests' then v_int else talent_interests end,
           talent_hobbies = case when p_data ? 'hobbies' then v_hob else talent_hobbies end,
           talent_job_type = case when p_data ? 'jobType' then v_type else talent_job_type end,
           talent_kinds = case when p_data ? 'kinds' then v_kinds else talent_kinds end,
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

-- 4. HR staff (private.recruiter_require) read the pool; an optional kind filters it ('NONE' = nobody has chosen yet). Contact details are not in the list.
drop function if exists public.recruiter_talent_pool(text, integer);
create or replace function public.recruiter_talent_pool(p_search text default null, p_page integer default 1, p_kind text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_search, '')), ''); v_kind text := nullif(btrim(coalesce(p_kind, '')), '');
        v_page integer := greatest(coalesce(p_page, 1), 1); v_total integer; v_items jsonb; v_counts jsonb;
begin
  perform private.recruiter_require();
  if length(coalesce(v_q, '')) > 100 then raise exception 'VALIDATION_ERROR: Keep the search under 100 characters.' using errcode = 'P0001'; end if;
  if v_kind is not null and v_kind <> 'NONE' and not (array[v_kind] <@ array['SALES', 'MARKETING', 'TECH', 'SUPPORT', 'DESIGN', 'ACCOUNTS', 'HR', 'OTHER']::text[]) then
    raise exception 'VALIDATION_ERROR: Choose a kind of work from the list.' using errcode = 'P0001';
  end if;
  with found as (
    select a.* from public.career_applicants a
     where a.talent_pool_at is not null and a.talent_pool_left_at is null
       and (v_q is null or concat_ws(' ', a.name, a.city, a.education, a.experience, a.skills, a.talent_interests, a.talent_hobbies) ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
  ), pool as (
    select f.* from found f
     where v_kind is null or (v_kind = 'NONE' and cardinality(f.talent_kinds) = 0) or v_kind = any(f.talent_kinds)
  )
  select (select count(*) from pool),
         coalesce((select jsonb_agg(x order by x->>'joinedAt' desc) from (
           select jsonb_build_object('id', p.id, 'name', p.name, 'city', p.city, 'education', p.education, 'experience', p.experience, 'skills', p.skills,
                    'interests', p.talent_interests, 'hobbies', p.talent_hobbies, 'jobType', p.talent_job_type, 'kinds', to_jsonb(p.talent_kinds), 'joinedAt', p.talent_pool_at,
                    'resumeId', (select f.id from public.career_files f where f.applicant_id = p.id and f.status = 'READY' order by f.created_at desc limit 1),
                    'alerts', (select count(*) from public.career_talent_alerts t where t.applicant_id = p.id)) as x
             from pool p order by p.talent_pool_at desc limit 20 offset (v_page - 1) * 20) y), '[]'::jsonb),
         -- how many of the search's results each filter button would show
         (select jsonb_build_object('NONE', count(*) filter (where cardinality(f.talent_kinds) = 0),
                  'SALES', count(*) filter (where 'SALES' = any(f.talent_kinds)), 'MARKETING', count(*) filter (where 'MARKETING' = any(f.talent_kinds)),
                  'TECH', count(*) filter (where 'TECH' = any(f.talent_kinds)), 'SUPPORT', count(*) filter (where 'SUPPORT' = any(f.talent_kinds)),
                  'DESIGN', count(*) filter (where 'DESIGN' = any(f.talent_kinds)), 'ACCOUNTS', count(*) filter (where 'ACCOUNTS' = any(f.talent_kinds)),
                  'HR', count(*) filter (where 'HR' = any(f.talent_kinds)), 'OTHER', count(*) filter (where 'OTHER' = any(f.talent_kinds))) from found f)
    into v_total, v_items, v_counts;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'kindCounts', v_counts);
end $$;
revoke all on function public.recruiter_talent_pool(text, integer, text) from public, anon;
grant execute on function public.recruiter_talent_pool(text, integer, text) to authenticated;

-- 5. The daily match: a chosen kind of work also counts (skills and typed interests work as before; at most 3 e-mails a week stays)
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
             private.talent_kind_words(a.talent_kinds) as kind_words,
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
              or exists (select 1 from unnest(p.interests) i where j.words like '% ' || i || '%')
              -- a chosen kind of work matches the start of a word of the title or team
              or exists (select 1 from unnest(p.kind_words) k where j.words like '% ' || k || '%'))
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
