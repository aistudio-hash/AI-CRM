# shellcheck shell=bash
# The test-database guard. Every test runner that drops and creates databases (run.sh, run-api.sh, run-worker.sh,
# staging_migrations.sh, e2e/run-*.sh) sources this file and calls test_db_guard before its first statement. They also create roles
# and change role grants, which are server-wide: pointed at a real server, a test run would change the roles every database on it uses.
#
# It refuses (exit 2):
#   - a server that is not on this machine: PGHOST must be empty (the local socket), localhost, 127.x.x.x, ::1 or a socket directory,
#     and PGHOSTADDR a loopback address. A CI job whose database is reached by another name (a container network) sets
#     ALLOW_TEST_DB_HOST to exactly that name;
#   - PGSERVICE (a service file can point anywhere) and a TEST_DB that is not a plain database name (psql -d also takes a connection string);
#   - a server that looks like a real one even on this machine (for example through an SSH tunnel): a Supabase role that can log in
#     (the test shim and the restore drill only create them without login), the CRM's tables in the `postgres` database (the tests
#     never use that database; Supabase keeps the application there), or Supabase's `_supabase` database.
# A server it cannot reach stops the run too (exit 1), before anything is dropped.
# Tests: supabase/tests/test_db_guard_test.sh. docs/engineering/TESTING_GUIDE.md §1.

test_db_guard_refuse() {
  echo "Refused by the test-database guard (supabase/tests/test_db_guard.sh): $1" >&2
  echo "The test suites drop and create databases and roles: run them only against a throw-away local PostgreSQL." >&2
  exit 2
}

# 0 when the host is this machine, or exactly the one ALLOW_TEST_DB_HOST names
test_db_guard_local_host() {
  local h allowed
  h="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  allowed="$(printf '%s' "${ALLOW_TEST_DB_HOST:-}" | tr '[:upper:]' '[:lower:]')"
  case "$h" in
    '' | localhost | ::1 | '[::1]' | /* | @*) return 0 ;;
  esac
  [[ "$h" =~ ^127\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ ]] && return 0
  [ -n "$allowed" ] && [ "$h" = "$allowed" ] && return 0
  return 1
}

# what the server holds that a throw-away test server never does; empty when nothing (the database to inspect: `postgres`)
test_db_guard_server_signs() {
  PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}" psql -X -q -tA -v ON_ERROR_STOP=1 -d "$1" -c "select concat_ws('; ',
    (select 'the Supabase role ' || min(rolname) || ' can log in' from pg_roles
      where rolname in ('supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'supabase_replication_admin',
                        'supabase_read_only_user', 'supabase_functions_admin') and rolcanlogin having count(*) > 0),
    case when to_regclass('public.profiles') is not null or to_regclass('public.customers') is not null
      then 'the database ' || current_database() || ' holds the CRM''s tables' end,
    case when exists (select 1 from pg_database where datname = '_supabase') then 'it has Supabase''s _supabase database' end)"
}

test_db_guard() {
  local h signs hosts addrs
  if [ -n "${TEST_DB:-}" ] && ! [[ "$TEST_DB" =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; then
    test_db_guard_refuse "TEST_DB must be a plain database name (lower-case letters, digits, _), not '$TEST_DB'."
  fi
  if [ -n "${PGSERVICE:-}" ]; then test_db_guard_refuse "PGSERVICE is set; give PGHOST/PGPORT/PGUSER of a local server instead."; fi
  # PGHOST may list several hosts, separated by commas: every one must be local
  IFS=',' read -r -a hosts <<< "${PGHOST:-}"
  for h in ${hosts[@]+"${hosts[@]}"}; do
    test_db_guard_local_host "$h" || test_db_guard_refuse "PGHOST '$h' is not this machine (set ALLOW_TEST_DB_HOST=$h only if it is a throw-away test server)."
  done
  IFS=',' read -r -a addrs <<< "${PGHOSTADDR:-}"
  for h in ${addrs[@]+"${addrs[@]}"}; do
    [[ "$h" =~ ^127\.[0-9.]+$ || "$h" = ::1 || -z "$h" ]] || test_db_guard_refuse "PGHOSTADDR '$h' is not a loopback address."
  done
  signs="$(test_db_guard_server_signs postgres)" || {
    echo "The test-database guard could not reach the PostgreSQL server (PGHOST='${PGHOST:-}', PGPORT='${PGPORT:-}')." >&2; exit 1; }
  if [ -n "$signs" ]; then test_db_guard_refuse "this server looks like a real one: $signs."; fi
}
