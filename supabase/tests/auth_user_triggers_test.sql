-- =============================================================================
-- The triggers on auth.users (migration 20270417000200_restore_auth_user_triggers.sql): a lost trigger is put back, the
-- script can run twice, and a manager-made login gets its profile again while a client login gets none.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- auth.users triggers: restored after a move to self-hosted Supabase'
reset role;
select set_config('request.jwt.claims', '', false), set_config('request.headers', '', false);

delete from auth.users where id in ('a0000000-0000-4000-8000-0000000a0f01', 'a0000000-0000-4000-8000-0000000a0f02');

-- what a move to a self-hosted Supabase can leave behind: no triggers at all
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_created_deferred on auth.users;
drop trigger if exists on_auth_user_email_changed on auth.users;
\ir ../migrations/20270417000200_restore_auth_user_triggers.sql
\ir ../migrations/20270417000200_restore_auth_user_triggers.sql

select test.check((select count(*) = 3 from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal and tgenabled = 'O'
                     and tgname in ('on_auth_user_created', 'on_auth_user_created_deferred', 'on_auth_user_email_changed')),
  'the three triggers are back and switched on (the script ran twice)');
select test.check((select tgdeferrable and tginitdeferred from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'on_auth_user_created_deferred'),
  'the provisioning trigger runs at commit');

-- a Team Member made by the Super Admin through the API: an ACTIVE profile in the chosen team
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
select 'a0000000-0000-4000-8000-0000000a0f01', 'aut.member@example.com', jsonb_build_object('full_name', 'Aut Member'),
       jsonb_build_object('provisioned_by', (select id from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE' order by created_at limit 1),
                          'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from public.teams order by created_at limit 1));
select test.check((select role = 'TEAM_MEMBER' and status = 'ACTIVE' and team_id = (select id from public.teams order by created_at limit 1)
                     from public.profiles where id = 'a0000000-0000-4000-8000-0000000a0f01'),
  'a manager-made login gets an ACTIVE Team Member profile in its team');

-- a client panel login: no CRM profile (the commit-time trigger skips it)
insert into auth.users (id, email, raw_app_meta_data)
select 'a0000000-0000-4000-8000-0000000a0f02', 'aut.client@example.com',
       jsonb_build_object('provider', 'email', 'client_customer_id', gen_random_uuid());
select test.check(not exists (select 1 from public.profiles where id = 'a0000000-0000-4000-8000-0000000a0f02'), 'a client login gets no CRM profile');

-- a changed login e-mail reaches the profile
update auth.users set email = 'aut.member.new@example.com' where id = 'a0000000-0000-4000-8000-0000000a0f01';
select test.check((select email = 'aut.member.new@example.com' from public.profiles where id = 'a0000000-0000-4000-8000-0000000a0f01'),
  'a changed login e-mail is copied to the profile');

delete from auth.users where id in ('a0000000-0000-4000-8000-0000000a0f01', 'a0000000-0000-4000-8000-0000000a0f02');
