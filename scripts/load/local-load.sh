#!/usr/bin/env bash
# A load test on this machine only: PostgreSQL (an existing scratch database, e.g. one seeded with scripts/perf/seed-crocodial.sql and
# scripts/perf/seed-customers.sql) -> PostgREST -> the test gateway -> the CRM's real API code -> scripts/load/load-test.mjs.
# It shows how the API and the database behave as the number of people rises, WITHOUT the network between Cloudflare and the server and
# on this machine's hardware: use it to compare before and after a change and to find what breaks first, not as the capacity of production.
#   usage: PGHOST=... PGPORT=... PGUSER=postgres POSTGREST_BIN=/path/postgrest scripts/load/local-load.sh <scratch database> [pool size]
# LOAD_LEVELS, LOAD_SECONDS, LOAD_THINK_MS, LOAD_OUT are passed on to load-test.mjs.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGDATABASE="${1:?give the scratch database name}"
POOL="${2:-10}"   # PostgREST's connection pool (the Supabase default is 10)
export JWT_SECRET="local-test-secret-that-is-at-least-32-chars"
WORK="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$WORK" ./.load_stack.tmp.mjs' EXIT
free_port() { node -e "const s=require('net').createServer();s.listen(0,()=>{process.stdout.write(String(s.address().port));s.close()})"; }
GW_PORT=$(free_port); PGRST_PORT=$(free_port); API_PORT=$(free_port)
psql -q -v ON_ERROR_STOP=1 -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then
  create role authenticator login noinherit password 'authenticator'; end if; end \$\$;
  grant anon, authenticated, service_role to authenticator;"
cat > "$WORK/postgrest.conf" <<CONF
db-uri = "postgres://authenticator:authenticator@/${PGDATABASE}?host=${PGHOST}&port=${PGPORT}"
db-schemas = "public"
db-anon-role = "anon"
db-pool = ${POOL}
jwt-secret = "${JWT_SECRET}"
server-port = ${PGRST_PORT}
CONF
"$POSTGREST_BIN" "$WORK/postgrest.conf" > "$WORK/postgrest.log" 2>&1 &
GATEWAY_PORT=${GW_PORT} POSTGREST_URL=http://127.0.0.1:${PGRST_PORT} node supabase/tests/local-gateway.mjs > "$WORK/gateway.log" 2>&1 &
for i in $(seq 1 300); do curl -sf -m 2 "http://127.0.0.1:${PGRST_PORT}/" >/dev/null 2>&1 && break; sleep 0.2; done
npx esbuild scripts/load/local-stack.ts --bundle --platform=node --format=esm --packages=external --outfile=./.load_stack.tmp.mjs --log-level=warning
GATEWAY_URL=http://127.0.0.1:${GW_PORT} API_PORT=${API_PORT} TOKENS_OUT="$WORK/tokens.json" node ./.load_stack.tmp.mjs > "$WORK/api.log" 2>&1 &
for i in $(seq 1 150); do curl -sf -m 2 "http://127.0.0.1:${API_PORT}/api/v1/health" >/dev/null 2>&1 && break; sleep 0.2; done
echo "PostgREST pool: ${POOL} connections; database: ${PGDATABASE}"
LOAD_BASE_URL="http://127.0.0.1:${API_PORT}/api/v1" LOAD_ALLOW_HOST="127.0.0.1:${API_PORT}" LOAD_TOKENS_FILE="$WORK/tokens.json" node scripts/load/load-test.mjs
grep -c "statement timeout\|57014" "$WORK/postgrest.log" 2>/dev/null | xargs -I{} echo "statement timeouts seen by PostgREST: {}"
