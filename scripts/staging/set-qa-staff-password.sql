-- =============================================================================
-- TESTING (staging) database only: give every made-up Crocodial QA employee (qa.crm.*@example.com, added by
-- scripts/staging/seed-crocodial-test-staff.sql) the SAME password, so testers can sign in as them on test.amuwacorporation.com.
--
-- How to use
--   1. Paste the whole file into the STAGING project's SQL editor (never the live project).
--   2. Replace CHANGE_ME_TEST_PASSWORD below with the password you want (at least 8 characters). Do not commit the file with it,
--      and share it with the testing team privately, not in a chat or a ticket.
--   3. Run it. It lists the accounts it changed.
--
-- Covers every department the seed script fills, AI Studio included (qa.crm.ai-studio.general.<n>@example.com).
-- What it changes: only the password (and, if missing, the "e-mail confirmed" time) of auth.users whose e-mail is like
-- qa.crm.%@example.com, and it adds their missing "email" row in auth.identities (without it Supabase Auth refuses the sign-in). No other user, profile, team, lead, customer, payment or invoice is touched. Safe to run again (it just sets the
-- password again). To undo, run it again with a new random password, or suspend these users in Team Members.
--
-- Refused (nothing is written) when: the password was not changed or is shorter than 8 characters; or the database looks like production
-- (more than 20 users with a real e-mail address, the same check as seed-crocodial-test-staff.sql); or there are no QA staff yet.
-- =============================================================================
do $$
declare
  v_password constant text := 'CHANGE_ME_TEST_PASSWORD';   -- <== put the shared test password here
  v_real integer;
  v_changed integer;
begin
  if v_password = 'CHANGE_ME_TEST_PASSWORD' or length(v_password) < 8 then
    raise exception 'Refused: replace CHANGE_ME_TEST_PASSWORD with a test password of at least 8 characters.';
  end if;
  select count(*) into v_real from auth.users u where u.email is not null and u.email not ilike '%@example.com';
  if v_real > 20 then
    raise exception 'Refused: % users have a real e-mail address, so this does not look like the testing database. This script is for staging only.', v_real;
  end if;

  update auth.users u
     set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(u.email_confirmed_at, now()),
         updated_at = now()
   where u.email like 'qa.crm.%@example.com';
  get diagnostics v_changed = row_count;
  if v_changed = 0 then
    raise exception 'Refused: there are no qa.crm.*@example.com staff. Run scripts/staging/seed-crocodial-test-staff.sql first.';
  end if;
  -- Supabase Auth signs a password in only through the user's "email" identity. The seed script writes auth.users directly, which makes
  -- none, so add it where it is missing (newer auth schemas have provider_id and a uuid id; older ones use the user id as a text id).
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'identities' and column_name = 'provider_id') then
    insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    select gen_random_uuid(), u.id::text, u.id,
           jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true, 'phone_verified', false),
           'email', now(), now(), now()
      from auth.users u
     where u.email like 'qa.crm.%@example.com'
       and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');
  else
    insert into auth.identities (id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    select u.id::text, u.id,
           jsonb_build_object('sub', u.id::text, 'email', u.email),
           'email', now(), now(), now()
      from auth.users u
     where u.email like 'qa.crm.%@example.com'
       and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');
  end if;

  raise notice 'Done: the password of % QA test staff was set, and each has its sign-in identity.', v_changed;
end $$;

-- the accounts that can now sign in with that password
select u.email, p.full_name, d.name as department, t.division, p.status
  from auth.users u
  join public.profiles p on p.id = u.id
  left join public.teams t on t.id = p.team_id
  left join public.departments d on d.id = t.department_id
 where u.email like 'qa.crm.%@example.com'
 order by d.name, t.division, u.email;
