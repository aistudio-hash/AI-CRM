#!/usr/bin/env bash
# The staging database script (scripts/staging/apply-migrations.sh, docs/TESTING_ENVIRONMENT.md): it builds a database from every migration,
# refuses a database that already has the CRM's tables, and never runs against the production database.
# Usage: PGHOST=... PGUSER=... bash supabase/tests/staging_migrations.sh   (a throw-away local PostgreSQL, like run.sh)
set -uo pipefail
cd "$(dirname "$0")/../.."
DB=crm_staging_script_test
PSQL="psql -v ON_ERROR_STOP=1 -q"
SCRIPT=scripts/staging/apply-migrations.sh
URL="postgresql:///$DB"
passed=0
check() { if [ "$1" = "$2" ]; then passed=$((passed+1)); echo "ok - $3"; else echo "FAILED: $3 (got $1, expected $2)"; exit 1; fi; }

$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
# a real Supabase project has auth / storage / roles; a plain PostgreSQL needs the shim first
$PSQL -d "$DB" -f supabase/tests/supabase_shim.sql >/dev/null 2>&1

PRODUCTION_SUPABASE_HOST= bash "$SCRIPT" "$URL" >/dev/null 2>&1; check $? 2 'refused when PRODUCTION_SUPABASE_HOST is not set (it cannot know what to protect)'
PRODUCTION_SUPABASE_HOST=prod.example.co bash "$SCRIPT" "postgresql://u:p@PROD.example.co:5432/postgres" >/dev/null 2>&1; check $? 2 'refused against the production host (any case)'
PRODUCTION_SUPABASE_HOST=prod.example.co bash "$SCRIPT" >/dev/null 2>&1; check $? 2 'refused without a database URL'
PRODUCTION_SUPABASE_HOST=abcdref.supabase.co bash "$SCRIPT" "postgresql://postgres.abcdref:p@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres" >/dev/null 2>&1; check $? 2 'refused through the shared pooler too (the project is named in the user name)'
PRODUCTION_SUPABASE_HOST=abcdref.supabase.co bash "$SCRIPT" "postgresql://postgres:p@db.abcdref.supabase.co:5432/postgres" >/dev/null 2>&1; check $? 2 'refused on the direct database host db.<project>.supabase.co'
PGTZ=Asia/Kolkata PRODUCTION_SUPABASE_HOST=prod.example.co bash "$SCRIPT" "$URL" > /tmp/staging_migrations_$$.log 2>&1; rc=$?
[ $rc = 0 ] || tail -5 /tmp/staging_migrations_$$.log
check $rc 0 'an empty database: every migration applied'
check "$($PSQL -d "$DB" -tAc "select to_regclass('public.profiles') is not null")" t 'the CRM tables exist afterwards'
check "$(grep -c '^applied ' /tmp/staging_migrations_$$.log)" "$(ls supabase/migrations/*.sql | wc -l | tr -d ' ')" 'it names each migration it applied'
PRODUCTION_SUPABASE_HOST=prod.example.co bash "$SCRIPT" "$URL" >/dev/null 2>&1; check $? 3 'run again on a database that has the CRM: refused'
rm -f /tmp/staging_migrations_$$.log
$PSQL -d postgres -c "drop database if exists $DB"
echo "=== $passed STAGING MIGRATIONS CHECKS PASSED ==="
