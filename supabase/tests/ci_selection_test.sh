#!/usr/bin/env bash
# Which pull requests skip the database suite in CI (scripts/ci/database-suite-needed.sh). Run by run.sh; needs no database.
set -uo pipefail
cd "$(dirname "$0")/../.."
passed=0
check() { if [ "$1" = "$2" ]; then passed=$((passed+1)); echo "ok - $3"; else echo "FAILED: $3 (got $1, expected $2)"; exit 1; fi; }
needed() { printf '%s\n' "$@" | bash scripts/ci/database-suite-needed.sh >/dev/null; echo $?; }

check "$(needed supabase/migrations/20270101000000_x.sql)" 0 'a migration runs it'
check "$(needed src/App.tsx supabase/tests/payments_test.sql)" 0 'a SQL test among other files runs it'
check "$(needed supabase/tests/run.sh)" 0 'the suite runner runs it'
check "$(needed supabase/tests/supabase_shim.sql)" 0 'the Supabase shim runs it'
check "$(needed supabase/tests/test_db_guard.sh)" 0 'the test-database guard runs it'
check "$(needed supabase/tests/e2e/run-chat.sh)" 0 'an e2e runner runs it (the guard test checks every runner)'
check "$(needed scripts/staging/apply-migrations.sh)" 0 'the staging database script runs it (staging_migrations.sh tests it)'
check "$(needed scripts/ci/database-suite-needed.sh)" 0 'a change to this selection runs it'
check "$(needed .github/workflows/ci.yml)" 0 'a workflow change runs it'
check "$(needed package.json)" 0 'package.json runs it'
check "$(needed package-lock.json)" 0 'package-lock.json runs it'
check "$(needed supabase/functions/x/index.ts)" 0 'anything else under supabase/ runs it (when in doubt, run)'
check "$(needed)" 0 'an empty list runs it'
check "$(needed src/App.tsx server/routes.ts shared/validation.ts worker/index.ts docs/TESTING.md)" 1 'screens, API, Worker and documents only: skipped'
check "$(needed supabase/tests/api_integration.test.ts supabase/tests/ui_dashboard.test.mjs supabase/tests/e2e/chat.e2e.mjs)" 1 'TypeScript and browser tests only: skipped'
check "$(needed supabase/README.md README.md AGENTS.md)" 1 'Markdown only: skipped'
check "$(needed scripts/ops/restore-drill.sh scripts/perf/seed-crocodial.sql)" 1 'operations and performance scripts only: skipped'
check "$(printf 'src/a.ts\n\nsrc/b.ts\n' | bash scripts/ci/database-suite-needed.sh >/dev/null; echo $?)" 1 'blank lines are ignored'
check "$(printf 'src/a.ts\nsupabase/migrations/x.sql\n' | bash scripts/ci/database-suite-needed.sh)" supabase/migrations/x.sql 'it names the path that needs the suite'

echo "=== $passed CI SELECTION CHECKS PASSED ==="
