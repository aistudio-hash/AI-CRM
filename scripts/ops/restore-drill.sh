#!/usr/bin/env bash
# Restore drill: restores one database backup (the file the nightly "Database backup" workflow makes: pg_dump custom format of the public,
# private and auth schemas) into a NEW, EMPTY scratch database and checks that what came back is a working CRM database.
#
# It never touches the database the backup was taken from: it only reads the dump file and writes to the scratch server you point it at.
# It refuses to run when the target database already exists, so it cannot be aimed at a live database by mistake.
#
#   usage:  PGHOST=... PGPORT=... PGUSER=postgres [PGPASSWORD=...] scripts/ops/restore-drill.sh <backup.dump> [scratch database name]
#
# The scratch server should be the same PostgreSQL as production (for self-hosted Supabase: the same supabase/postgres image, which has
# the roles and extensions the CRM uses). On a plain PostgreSQL the script creates the roles itself and reports what could not be restored.
# Exit code 0: the checks passed. 1: a check failed (the report says which). 2: wrong usage or the target already exists.
# See docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md §6.
set -uo pipefail
DUMP="${1:-}"
DB="${2:-crm_restore_drill}"
[ -n "$DUMP" ] && [ -f "$DUMP" ] || { echo "usage: $0 <backup.dump> [scratch database name]" >&2; exit 2; }
case "$DB" in *[!a-z0-9_]*|'') echo "The scratch database name may hold only a-z, 0-9 and _." >&2; exit 2;; esac
PSQL="psql -X -q -v ON_ERROR_STOP=1"
if [ "$($PSQL -d postgres -Atc "select 1 from pg_database where datname = '$DB'")" = "1" ]; then
  echo "A database named $DB already exists on this server. The drill only restores into a database it creates itself: choose another name or drop that one first." >&2
  exit 2
fi
started=$(date +%s)
echo "== Restore drill: $(basename "$DUMP") ($(du -h "$DUMP" | cut -f1)) into a new database $DB on ${PGHOST:-local}:${PGPORT:-5432}"
echo "server: $($PSQL -d postgres -Atc 'select version()' | cut -c1-60)"
echo "backup made by: $(pg_restore --list "$DUMP" 2>/dev/null | grep -m1 'Dumped from database version' | sed 's/^; *//')"

# What the backup says it holds (its table of contents), to compare with what arrives
toc="$(pg_restore --list "$DUMP" 2>/dev/null)"
want_tables=$(printf '%s\n' "$toc" | grep -cE '^[0-9]+; [0-9]+ [0-9]+ TABLE (public|private|auth) ')
want_data=$(printf '%s\n' "$toc" | grep -cE ' TABLE DATA (public|private|auth) ')
want_policies=$(printf '%s\n' "$toc" | grep -cE ' POLICY (public|private|auth) ')
want_functions=$(printf '%s\n' "$toc" | grep -cE ' FUNCTION (public|private|auth) ')
echo "the backup lists: $want_tables tables ($want_data with rows), $want_functions functions, $want_policies policies"

$PSQL -d postgres -c "create database $DB" || exit 2
# the roles and extensions a Supabase database has before the CRM's own objects (nothing happens where they exist already)
$PSQL -d "$DB" <<'SQL' >/dev/null 2>&1
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
  end loop;
end $$;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
SQL

log="$(mktemp)"
pg_restore --no-owner --no-privileges -d "$DB" "$DUMP" > "$log" 2>&1
restore_errors=$(grep -c '^pg_restore: error' "$log" || true)
echo "pg_restore finished with $restore_errors error(s)"
if [ "$restore_errors" -gt 0 ]; then
  echo "-- the first errors (objects a plain PostgreSQL cannot hold show up here; on the Supabase image there should be none):"
  grep -A1 '^pg_restore: error' "$log" | head -20 | cut -c1-220
fi
rm -f "$log"

fail=0
check() { # label, sql that returns t / f, detail sql
  local ok detail
  ok=$($PSQL -d "$DB" -Atc "$2" 2>/dev/null || echo f)
  detail=$($PSQL -d "$DB" -Atc "$3" 2>/dev/null || echo '?')
  if [ "$ok" = "t" ]; then printf 'ok      %-58s %s\n' "$1" "$detail"; else printf 'FAILED  %-58s %s\n' "$1" "$detail"; fail=1; fi
}
echo "== What came back"
check "tables restored (public, private, auth)" \
  "select count(*) = $want_tables from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','private','auth') and c.relkind in ('r','p')" \
  "select count(*) || ' of $want_tables' from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','private','auth') and c.relkind in ('r','p')"
check "functions restored" \
  "select count(*) >= $want_functions from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private','auth')" \
  "select count(*) || ' of $want_functions' from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private','auth')"
check "row-security policies restored" \
  "select count(*) = $want_policies from pg_policies where schemaname in ('public','private','auth')" \
  "select count(*) || ' of $want_policies' from pg_policies where schemaname in ('public','private','auth')"
check "every public table still has row-level security on" \
  "select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity" \
  "select count(*) || ' without' from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity"
check "sign-in accounts came back (auth.users)" "select count(*) > 0 from auth.users" "select count(*) || ' rows' from auth.users"
check "staff profiles came back" "select count(*) > 0 from public.profiles" "select count(*) || ' rows' from public.profiles"
check "every profile has its sign-in account" \
  "select count(*) = 0 from public.profiles p where not exists (select 1 from auth.users u where u.id = p.id)" \
  "select count(*) || ' orphaned' from public.profiles p where not exists (select 1 from auth.users u where u.id = p.id)"
check "a Super Admin exists and is active" "select count(*) > 0 from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE'" "select count(*) || ' active' from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE'"
check "departments came back" "select count(*) > 0 from public.departments" "select count(*) || ' rows' from public.departments"
check "customers table is readable" "select count(*) >= 0 from public.customers" "select count(*) || ' rows' from public.customers"
check "the audit log is readable" "select count(*) >= 0 from public.audit_logs" "select count(*) || ' rows, newest ' || coalesce(max(created_at)::text, 'none') from public.audit_logs"
check "the triggers on sign-in accounts exist" \
  "select count(*) >= 3 from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal and tgname in ('on_auth_user_created','on_auth_user_created_deferred','on_auth_user_email_changed')" \
  "select coalesce(string_agg(tgname, ', ' order by tgname), 'none') from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal"
check "the newest data is recent (how much would be lost)" \
  "select coalesce(max(created_at), '-infinity') > now() - interval '3 days' from public.audit_logs" \
  "select 'newest audit row is ' || coalesce(date_trunc('minute', now() - max(created_at))::text, 'missing') || ' old' from public.audit_logs"
echo "== The 12 largest tables"
$PSQL -d "$DB" -Atc "select rpad(c.relname, 40) || lpad(pg_size_pretty(pg_total_relation_size(c.oid)), 10) || lpad(coalesce(s.n_live_tup, 0)::text, 12) || ' rows' from pg_class c join pg_namespace n on n.oid = c.relnamespace left join pg_stat_user_tables s on s.relid = c.oid where n.nspname in ('public','auth') and c.relkind = 'r' order by pg_total_relation_size(c.oid) desc limit 12" 2>/dev/null
$PSQL -d "$DB" -c "analyze" >/dev/null 2>&1
echo "database size after restore: $($PSQL -d "$DB" -Atc "select pg_size_pretty(pg_database_size('$DB'))")"
echo "== Took $(( $(date +%s) - started )) seconds (the restore part of the recovery time)"
if [ "${KEEP_DRILL_DB:-}" != "1" ]; then
  $PSQL -d postgres -c "drop database $DB" && echo "the scratch database $DB was removed (KEEP_DRILL_DB=1 keeps it, to point a test build of the CRM at it)"
fi
if [ "$fail" = 0 ]; then echo "RESTORE DRILL PASSED"; else echo "RESTORE DRILL FAILED: see the lines marked FAILED above"; fi
exit $fail
