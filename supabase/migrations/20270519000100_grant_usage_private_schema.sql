-- =============================================================================
-- Give the signed-in role USAGE on schema private again (Add a lead: "You do not have permission to perform this action.")
--
-- Problem (live database, 2026-12-17): saving a new lead failed for every role. The database answered 42501 "permission denied for schema private"
-- from public.create_lead (a SECURITY INVOKER function whose body names private.set_customer_services). The SQL body of an invoker function is
-- looked up when it runs, as the signed-in role, which needs USAGE on the schema. 20261006000200_authorization_helpers.sql grants it; the live
-- database did not have it (ENGINEERING_LEARNINGS L-41 found the same condition for work_task_people).
--
-- This restores only that grant. It exposes nothing by itself: every function in private has its own EXECUTE rule (revoked from public), the API
-- reaches only the public schema, and policies and SECURITY DEFINER functions never needed the grant. Safe to run twice; run it as one script
-- in the Supabase SQL editor. Code needs nothing from it: before it is run the screen shows the same error, after it the lead saves.
-- =============================================================================
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;
