-- =============================================================================
-- Restore the triggers on auth.users
--
-- A new login gets its CRM profile from triggers on auth.users (20261008000800_provision_staff_after_app_metadata.sql,
-- 20261006000300_domain_triggers.sql). auth.users belongs to Supabase Auth, and moving a project to a self-hosted
-- Supabase can leave these triggers behind while every CRM table and function comes across. Without them, Add Team
-- Member creates a login with no profile; the next step then fails ("Team Member not found." / "Person not found.")
-- and the server deletes the login again. Client panel logins are unaffected (they never get a profile).
--
-- This re-creates the three triggers exactly as before. It changes no data and is safe to run twice.
-- If the SQL editor answers "must be owner of table users", run it as the database's admin user (supabase_admin).
-- =============================================================================

-- a login made by a manager through the API, or the first Super Admin
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.tg_handle_new_auth_user();

-- at commit, with app_metadata as Supabase Auth finally wrote it
drop trigger if exists on_auth_user_created_deferred on auth.users;
create constraint trigger on_auth_user_created_deferred after insert on auth.users
  deferrable initially deferred
  for each row execute function private.tg_handle_new_auth_user_deferred();

-- a changed login e-mail is copied to the profile
drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function private.tg_sync_auth_email();
