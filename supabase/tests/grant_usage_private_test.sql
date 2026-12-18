-- =============================================================================
-- Schema private (migration 20270519000100): the signed-in role can use it, anon and the public cannot.
-- An invoker function that names private.* (like create_lead) fails with "permission denied for schema private" without the grant.
-- Runs after the migrations, in the same database.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- schema private: USAGE for the signed-in role'
reset role;
select set_config('request.jwt.claims', '', false), set_config('request.headers', '', false);
create or replace function test.private_name_probe() returns text language plpgsql security invoker set search_path = '' as $$
begin return private.my_role()::text; end $$;
grant execute on function test.private_name_probe() to authenticated;

revoke usage on schema private from authenticated;
set role authenticated;
select test.must_fail($$select test.private_name_probe()$$, 'without USAGE on private an invoker function that names private.* is refused', 'permission denied for schema private');
reset role;

\i supabase/migrations/20270519000100_grant_usage_private_schema.sql
\i supabase/migrations/20270519000100_grant_usage_private_schema.sql

select test.check(has_schema_privilege('authenticated', 'private', 'usage'), 'the signed-in role has USAGE on private after the migration (run twice)');
select test.check(has_schema_privilege('service_role', 'private', 'usage'), 'the service role has USAGE on private');
select test.check(not has_schema_privilege('anon', 'private', 'usage'), 'anon has no USAGE on private');
select test.check(not has_schema_privilege('public', 'private', 'usage'), 'the public has no USAGE on private');
set role authenticated;
select test.private_name_probe();
reset role;
select test.check(true, 'an invoker function that names private.* runs again for the signed-in role');
\echo '=== SCHEMA PRIVATE GRANT TESTS PASSED ==='
