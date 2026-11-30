#!/usr/bin/env bash
# Builds the TESTING (staging) database: applies every migration in supabase/migrations/, in file-name order, to an empty Supabase project.
# docs/TESTING_ENVIRONMENT.md. It never runs against production:
#   PRODUCTION_SUPABASE_HOST=<production project host, e.g. abcd.supabase.co> \
#   bash scripts/staging/apply-migrations.sh "postgresql://postgres:<password>@db.<staging-ref>.supabase.co:5432/postgres" [--continue]
# Exit codes: 0 done; 1 a migration failed (named); 2 refused (no URL, PRODUCTION_SUPABASE_HOST unset, or the URL is production);
# 3 refused: the database already has the CRM's tables (pass --continue to apply anyway, e.g. after fixing a failed migration).
set -uo pipefail
cd "$(dirname "$0")/../.."

URL="${1:-}"
CONTINUE="${2:-}"
if [ -z "$URL" ]; then echo "Usage: PRODUCTION_SUPABASE_HOST=<host> $0 <staging database URL> [--continue]" >&2; exit 2; fi
PROD="$(printf '%s' "${PRODUCTION_SUPABASE_HOST:-}" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##')"
if [ -z "$PROD" ]; then echo "Refused: set PRODUCTION_SUPABASE_HOST to the PRODUCTION project's host, so this script can refuse it." >&2; exit 2; fi
HOST="$(node -e 'try { console.log(new URL(process.argv[1]).hostname.toLowerCase()) } catch { console.log("") }' "$URL")"
# the production project's database host is db.<ref>.supabase.co, its API host <ref>.supabase.co: both count as production
if [ -n "$HOST" ] && { [ "$HOST" = "$PROD" ] || [ "$HOST" = "db.$PROD" ] || [ "${HOST#db.}" = "$PROD" ] || [[ "$HOST" == *".$PROD" ]]; }; then
  echo "Refused: $HOST is the production database." >&2; exit 2
fi
# through Supabase's shared pooler (aws-0-<region>.pooler.supabase.com) the project is named in the user name: postgres.<ref>
REF="${PROD%%.*}"
USERNAME="$(node -e 'try { console.log(decodeURIComponent(new URL(process.argv[1]).username).toLowerCase()) } catch { console.log("") }' "$URL")"
if [ -n "$REF" ] && [[ "$USERNAME" == *".$REF" ]]; then echo "Refused: this connection is to the production project ($REF)." >&2; exit 2; fi
PSQL=(psql "$URL" -v ON_ERROR_STOP=1 -q -X)
HAS="$("${PSQL[@]}" -tAc "select to_regclass('public.profiles') is not null")" || { echo "Could not connect to the database." >&2; exit 1; }
if [ "$HAS" = "t" ] && [ "$CONTINUE" != "--continue" ]; then
  echo "Refused: this database already has the CRM's tables. Use an empty project, or pass --continue to apply the migrations again." >&2; exit 3
fi
export PGTZ=Asia/Kolkata
for f in supabase/migrations/*.sql; do
  if ! "${PSQL[@]}" -f "$f" >/dev/null; then echo "FAILED at $f (the migrations before it were applied)." >&2; exit 1; fi
  echo "applied $f"
done
echo "Done: $(ls supabase/migrations/*.sql | wc -l | tr -d ' ') migrations applied."
