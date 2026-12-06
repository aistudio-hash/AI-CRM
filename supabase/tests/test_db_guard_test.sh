#!/usr/bin/env bash
# The test-database guard (supabase/tests/test_db_guard.sh): it lets the suites run on this throw-away server and refuses every other.
# Run by run.sh; on its own: PGHOST=... PGPORT=... PGUSER=postgres bash supabase/tests/test_db_guard_test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
PSQL="psql -X -v ON_ERROR_STOP=1 -q"
DB=crm_guard_test
ROLE=supabase_functions_admin
passed=0
check() { if [ "$1" = "$2" ]; then passed=$((passed+1)); echo "ok - $3"; else echo "FAILED: $3 (got $1, expected $2)"; exit 1; fi; }
guard() { env "$@" bash -c '. supabase/tests/test_db_guard.sh; test_db_guard' >/dev/null 2>&1; echo $?; }
is_local() { bash -c '. supabase/tests/test_db_guard.sh; test_db_guard_local_host "$1"' _ "$1"; echo $?; }

# the role this test lends a login to, and gives back as it found it (even when a check fails)
ROLE_BEFORE="$($PSQL -d postgres -tAc "select coalesce((select rolcanlogin::text from pg_roles where rolname = '$ROLE'), 'absent')")"
restore() {
  case "$ROLE_BEFORE" in
    absent) $PSQL -d postgres -c "drop role if exists $ROLE" ;;
    false) $PSQL -d postgres -c "alter role $ROLE nologin" ;;
  esac
  $PSQL -d postgres -c "drop database if exists $DB"
}
trap restore EXIT

check "$(guard)" 0 'this throw-away server is accepted'
check "$(guard TEST_DB=crm_some_test)" 0 'a plain TEST_DB name is accepted'

echo '   refused before connecting anywhere'
check "$(guard PGHOST=db.example.com)" 2 'a remote PGHOST'
check "$(guard PGHOST=10.0.0.5)" 2 'a private network address'
check "$(guard PGHOST=localhost,db.example.com)" 2 'a list of hosts with one remote host in it'
check "$(guard PGHOSTADDR=203.0.113.5)" 2 'a PGHOSTADDR that is not a loopback address'
check "$(guard PGSERVICE=prod)" 2 'PGSERVICE (a service file can point anywhere)'
check "$(guard 'TEST_DB=postgresql://postgres@db.example.com/postgres')" 2 'a TEST_DB that is a connection string'
check "$(guard 'TEST_DB=host=db.example.com dbname=postgres')" 2 'a TEST_DB that is a key=value connection'
check "$(guard ALLOW_TEST_DB_HOST=ci-db PGHOST=db.example.com)" 2 'ALLOW_TEST_DB_HOST allows only the host it names'
# the host it names passes the host check: the guard then tries that server, which does not exist here (exit 1, not 2)
check "$(guard ALLOW_TEST_DB_HOST=ci-db.invalid PGHOST=CI-DB.invalid PGCONNECT_TIMEOUT=3)" 1 'the host ALLOW_TEST_DB_HOST names is let through (any case), then tried'

echo '   every runner that drops databases calls the guard first'
for r in supabase/tests/run.sh supabase/tests/run-api.sh supabase/tests/run-worker.sh supabase/tests/staging_migrations.sh supabase/tests/e2e/run-*.sh; do
  # run-chat-readable.sh starts run-chat.sh, which is checked itself
  [ "$r" = supabase/tests/e2e/run-chat-readable.sh ] && continue
  check "$(PGHOST=db.example.com POSTGREST_BIN=/bin/false bash "$r" >/dev/null 2>&1; echo $?)" 2 "$r refuses a remote PGHOST"
done

echo '   what counts as this machine'
for h in '' localhost LOCALHOST 127.0.0.1 127.0.0.2 ::1 '[::1]' /var/run/postgresql /tmp; do check "$(is_local "$h")" 0 "local: '$h'"; done
for h in localhost.example.com 127.0.0.1.example.com 1270.0.0.1 0.0.0.0 example.com 192.168.1.10; do check "$(is_local "$h")" 1 "not local: '$h'"; done

echo '   refused when the server looks like a real one'
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
$PSQL -d "$DB" -c "create table public.profiles (id uuid primary key)"
check "$(bash -c '. supabase/tests/test_db_guard.sh; test_db_guard_server_signs "$1"' _ "$DB" | grep -c "holds the CRM's tables")" 1 \
  'a database holding the CRM is recognized (Supabase keeps the application in the postgres database)'
check "$(bash -c '. supabase/tests/test_db_guard.sh; test_db_guard_server_signs postgres')" '' 'the postgres database of this server shows no sign'
case "$ROLE_BEFORE" in
  absent) $PSQL -d postgres -c "create role $ROLE login" ;;
  *) $PSQL -d postgres -c "alter role $ROLE login" ;;
esac
check "$(guard)" 2 "a Supabase role that can log in ($ROLE): refused"
$PSQL -d postgres -c "alter role $ROLE nologin"
check "$(guard)" 0 'the same role without login (as the test shim and the restore drill create it): accepted'

echo "=== $passed TEST DATABASE GUARD CHECKS PASSED ==="
