#!/usr/bin/env bash
# Does a pull request reach the database suite (npm run test:db)? Reads the changed paths, one per line, on stdin (ci.yml gives it
# `git diff --no-renames --name-only <base> <merge>`). Prints the first path that reaches the suite and exits 0 (run it), or exits 1
# (it can be skipped on this pull request). An empty list counts as "run it". Pushes to staging and main run every suite whatever this says.
#
# The suite reads: supabase/migrations/, the SQL tests and their shell runners under supabase/tests/ (run.sh, staging_migrations.sh,
# the guard and the e2e runners it checks), supabase_shim.sql, scripts/staging/, this folder, and what package.json says to run.
# When in doubt a path counts: only TypeScript / JavaScript tests and Markdown under supabase/ are known not to reach it.
# Tests: supabase/tests/ci_selection_test.sh. The table of which suites a path reaches: docs/engineering/TESTING_GUIDE.md §1.
set -uo pipefail
n=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  n=$((n + 1))
  case "$f" in
    supabase/tests/*.ts | supabase/tests/*.mjs | supabase/*.md) ;;
    supabase/* | scripts/staging/* | scripts/ci/* | .github/workflows/* | .github/actions/* | package.json | package-lock.json) printf '%s\n' "$f"; exit 0 ;;
  esac
done
if [ "$n" = 0 ]; then echo '(no changed file was listed)'; exit 0; fi
exit 1
