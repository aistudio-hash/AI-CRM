#!/usr/bin/env bash
# Times the Crocodial call and lead lists as the API runs them, for several test users (run scripts/perf/seed-crocodial.sql first).
# usage: scripts/perf/bench-crocodial.sh <scratch db>   (PGHOST / PGPORT / PGUSER as for psql). Each query runs 3 times; the last (warm) time is shown.
DB=${1:-crm_perf}
run() { # persona, label, sql
  local ms
  ms=$(psql -d "$DB" -At <<SQL 2>&1 | grep -E "^Time:|ERROR" | tail -1
select set_config('request.jwt.claims', json_build_object('sub', test.id('$1'), 'role','authenticated')::text, false) \gset
set role authenticated;
set statement_timeout = '60s';
$3; $3;
\timing on
$3;
SQL
)
  printf '%-8s %-46s %s\n' "$1" "$2" "$ms"
}
for p in sa dh_wab tm_a; do
  run $p "calls: last 30 days, newest, page 1"        "select length(public.croc_calls_search('{}'::jsonb, 'newest', 0, 20)::text)"
  run $p "calls: last 30 days, newest, page 50"       "select length(public.croc_calls_search('{}'::jsonb, 'newest', 980, 20)::text)"
  run $p "calls: last 365 days, newest, page 1"       "select length(public.croc_calls_search(jsonb_build_object('from', (current_date - 364)::text), 'newest', 0, 20)::text)"
  run $p "calls: 30 days, longest first"              "select length(public.croc_calls_search('{}'::jsonb, 'longest', 0, 20)::text)"
  run $p "calls: 30 days, connected only, outgoing"   "select length(public.croc_calls_search('{\"connected\":\"YES\",\"callTypes\":[\"outgoing\"]}'::jsonb, 'newest', 0, 20)::text)"
  run $p "calls: 30 days, linked leads only"          "select length(public.croc_calls_search('{\"linked\":\"LINKED\"}'::jsonb, 'newest', 0, 20)::text)"
  run $p "leads: my Crocodial leads, page 1"          "select length(public.croc_leads(null, null, 'ALL', 1, 25)::text)"
  run $p "filter options"                             "select length(public.croc_filter_options()::text)"
done
