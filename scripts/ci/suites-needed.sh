#!/usr/bin/env bash
# Which suites does a pull request need? Reads the changed paths, one per line, on stdin and prints four lines for $GITHUB_OUTPUT:
#   database=true|false  api=true|false  worker=true|false  unit=true|false
# The rule is the table in docs/engineering/TESTING_GUIDE.md §1.1: a suite is left out only when every changed path is known not to reach it. A path
# this file does not know reaches everything, and so does an empty list. Typecheck, build and the secret scan always run. Pull requests into `main`,
# pushes to staging and main and the nightly run do not ask: they run every suite (ci.yml, nightly.yml).
# Tests: supabase/tests/ci_selection_test.sh.
set -uo pipefail
cd "$(dirname "$0")/../.."
list="$(cat)"
database=false api=false worker=false unit=false n=0
if printf '%s\n' "$list" | bash scripts/ci/database-suite-needed.sh > /dev/null; then database=true; fi
while IFS= read -r f; do
  [ -n "$f" ] || continue
  n=$((n + 1))
  case "$f" in
    # words only: the build job still renders them
    docs/* | *.md) ;;
    # the browser tests, and the logic tests written in TypeScript
    supabase/tests/api_integration.test.ts | supabase/tests/api-part.mjs | supabase/tests/api-durations.json) api=true unit=true ;;
    supabase/tests/worker_e2e.test.ts) worker=true ;;
    supabase/tests/*.test.ts | supabase/tests/*.test.mjs | supabase/tests/ui/* | supabase/tests/run-unit* | supabase/tests/unit-durations.json) unit=true ;;
    # the browser flows are not run by CI; their shell runners reach the database suite (its guard test reads them)
    supabase/tests/e2e/*) ;;
    # the database: its own suite, what is served from it, and the logic tests that read the migrations (dashboard_explorer, report_hierarchy, ...)
    supabase/migrations/*) api=true worker=true unit=true ;;
    # a SQL test is read by the database suite only
    supabase/tests/*.sql) [ "$f" != supabase/tests/supabase_shim.sql ] || { api=true worker=true; } ;;
    # screens: the unit and browser tests, and the Worker, which serves the built app; no API or database test reads them
    src/* | public/* | index.html | docs-site/*) unit=true worker=true ;;
    # server, shared code, the Worker, packages, settings, workflows, and anything new
    *) api=true worker=true unit=true ;;
  esac
done <<< "$list"
if [ "$n" = 0 ]; then database=true api=true worker=true unit=true; fi
printf 'database=%s\napi=%s\nworker=%s\nunit=%s\n' "$database" "$api" "$worker" "$unit"
