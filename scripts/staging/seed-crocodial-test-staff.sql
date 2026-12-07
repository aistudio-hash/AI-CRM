-- =============================================================================
-- TESTING (staging) database only: made-up CRM staff for testing the Crocodial mapping (docs/CROCODIAL_INTEGRATION.md "Testing on the test site").
-- Paste the whole file into the STAGING project's SQL editor, after the database is built (scripts/staging/apply-migrations.sh) and the first
-- Super Admin exists (npm run bootstrap:super-admin). Safe to run again: it adds only what is missing.
--
-- What it adds
--   * Three TEAM_MEMBER staff per department and division, named "QA <Department> <Sales|Support|General> <n>", e-mail qa.crm.<department>.<sales|support|general>.<n>@example.com
--     (a domain that never receives mail; these accounts have no password and nobody signs in as them: they exist to be mapped to Crocodial users).
--       Sales + Support: D Talk Corporation, Digitree Infotech, M Pillar Corporation, Wabastar, Wabastore, Whatsbox
--       Both divisions:  International (a unified Sales-and-Support department: its staff sit in its General team; needs migration 20270401000100 to be mappable)
--       AI Studio:       three Team Members in "AI Studio Team" (qa.crm.ai-studio.general.<n>@example.com), so testers can sign in to the AI Studio
--                        member dashboard (they are for sign-in testing; AI Studio's real staff are not touched)
--   * They are made through the CRM's own provisioning (auth.users with the provisioning claims), so each profile, team, division and department is the one
--     the CRM would create. Nothing is changed for an existing user, team or department, and no lead, customer, payment or invoice is touched.
--
-- Refused (nothing is written) when: there is no active Super Admin; or the database looks like production (more than 20 users with a real e-mail address:
-- the testing database has the owner and a few testers). Re-running never duplicates a user (looked up by e-mail).
-- =============================================================================
do $$
declare
  v_sa uuid;
  v_real integer;
  d record;
  v_dept uuid;
  v_team uuid;
  v_n integer;
  v_email text;
  v_id uuid;
  v_added integer := 0;
  v_cols text;
  v_vals text;
  c text;
begin
  select p.id into v_sa from public.profiles p where p.role = 'SUPER_ADMIN' and p.status = 'ACTIVE' order by p.created_at limit 1;
  if v_sa is null then
    raise exception 'Refused: there is no active Super Admin yet. Run "npm run bootstrap:super-admin" for this staging project first.';
  end if;
  select count(*) into v_real from auth.users u where u.email is not null and u.email not ilike '%@example.com';
  if v_real > 20 then
    raise exception 'Refused: % users have a real e-mail address, so this does not look like the testing database. This script is for staging only.', v_real;
  end if;

  -- the columns of auth.users this project has (the extra ones are text columns the auth service reads and expects not to be null)
  v_cols := 'id, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data';
  v_vals := '$1, $2, now(), $3, $4';
  for c in select unnest(array['confirmation_token', 'recovery_token', 'email_change', 'email_change_token_new', 'email_change_token_current',
                               'phone_change', 'phone_change_token', 'reauthentication_token']) loop
    if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = c) then
      v_cols := v_cols || ', ' || c; v_vals := v_vals || ', ''''';
    end if;
  end loop;
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'aud') then
    v_cols := v_cols || ', aud'; v_vals := v_vals || ', ''authenticated''';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'role') then
    v_cols := v_cols || ', role'; v_vals := v_vals || ', ''authenticated''';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'instance_id') then
    v_cols := v_cols || ', instance_id'; v_vals := v_vals || ', ''00000000-0000-0000-0000-000000000000''::uuid';
  end if;

  for d in select * from (values
      ('dtalk', 'D Talk Corporation', 'SALES'), ('dtalk', 'D Talk Corporation', 'SUPPORT'),
      ('digitree', 'Digitree Infotech', 'SALES'), ('digitree', 'Digitree Infotech', 'SUPPORT'),
      ('mpillar', 'M Pillar Corporation', 'SALES'), ('mpillar', 'M Pillar Corporation', 'SUPPORT'),
      ('wabastar', 'Wabastar', 'SALES'), ('wabastar', 'Wabastar', 'SUPPORT'),
      ('wabastore', 'Wabastore', 'SALES'), ('wabastore', 'Wabastore', 'SUPPORT'),
      ('whatsbox', 'Whatsbox', 'SALES'), ('whatsbox', 'Whatsbox', 'SUPPORT'),
      ('international', 'International', 'GENERAL'),
      ('ai-studio', 'AI Studio', 'GENERAL')) v(slug, dept_name, division) loop
    select id into v_dept from public.departments where slug = d.slug;
    if v_dept is null then
      raise notice 'skipped: no department with the slug % in this database', d.slug;
      continue;
    end if;
    -- the department's own team of that division (the first by name when it has several)
    select t.id into v_team from public.teams t where t.department_id = v_dept and t.division = d.division::public.team_division order by t.name limit 1;
    if v_team is null then
      raise notice 'skipped: % has no % team', d.dept_name, d.division;
      continue;
    end if;
    for v_n in 1..3 loop
      v_email := 'qa.crm.' || d.slug || '.' || lower(d.division) || '.' || v_n || '@example.com';
      if exists (select 1 from auth.users u where u.email = v_email) then continue; end if;
      v_id := gen_random_uuid();
      execute 'insert into auth.users (' || v_cols || ') values (' || v_vals || ')'
        using v_id, v_email, jsonb_build_object('full_name', 'QA ' || d.dept_name || ' ' || initcap(d.division) || ' ' || v_n),
              jsonb_build_object('provisioned_by', v_sa, 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', v_team);
      v_added := v_added + 1;
    end loop;
  end loop;

  -- provisioned accounts start pending; these are for testing and are active at once
  update public.profiles p set status = 'ACTIVE'
   where p.status <> 'ACTIVE' and p.id in (select u.id from auth.users u where u.email like 'qa.crm.%@example.com');
  raise notice 'Done: % test staff added (people that already existed were left as they are).', v_added;
end $$;

-- what is there now: staff per department and division
select d.name as department, t.division, count(*) as active_staff
  from public.profiles p
  join public.teams t on t.id = p.team_id
  join public.departments d on d.id = t.department_id
 where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.id in (select u.id from auth.users u where u.email like 'qa.crm.%@example.com')
 group by d.name, t.division
 order by d.name, t.division;
