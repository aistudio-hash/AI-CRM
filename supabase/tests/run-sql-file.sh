# shellcheck shell=bash
# Sourced by run.sh. run_sql runs psql as run.sh always did, and for a SQL test file also notes how long it took (the slowest are listed at the end).
#
# TEST_JOBS=3 (CI; default 0 = one after the other, exactly as before) runs the files named in sql-leaf-files.txt beside the rest. Such a file is
# "a leaf": it is slow, and no later file needs what it leaves behind. When its turn comes the database is copied as it is at that moment and the
# file runs on the copy, so it starts from exactly the state it has in the one-by-one order. The main run goes on without waiting. A leaf's output
# and its result are printed at the end, and a leaf that fails fails the run. Whether a file may be a leaf is not an opinion: the suite must pass
# both ways (the nightly run and every push to staging and main use the one-by-one order).
SQL_DIR="$(mktemp -d)"
SQL_JOBS="${TEST_JOBS:-0}"
: > "$SQL_DIR/times"

run_sql() {
  local file="${*: -1}" name started
  case "$file" in
    supabase/tests/*.sql) ;;
    *) psql -v ON_ERROR_STOP=1 -q "$@"; return ;;
  esac
  name="$(basename "$file" .sql)"
  if [ "$SQL_JOBS" -gt 0 ] && grep -qx "$name" supabase/tests/sql-leaf-files.txt; then run_leaf "$name" "$file"; return; fi
  started="$(date +%s%N)"
  psql -v ON_ERROR_STOP=1 -q "$@" || return
  echo "$((($(date +%s%N) - started) / 1000000)) $name" >> "$SQL_DIR/times"
}

run_leaf() {
  local name="$1" file="$2" copy="${DB}_leaf_$1"
  copy="${copy:0:62}"
  # at most SQL_JOBS at once: wait for a free place before copying
  while [ "$(find "$SQL_DIR" -name '*.running' | wc -l)" -ge "$SQL_JOBS" ]; do sleep 0.3; done
  psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $copy" -c "create database $copy template $DB strategy file_copy" 2>/dev/null
  # settings that `alter database` gave the original are not part of a copy
  touch "$SQL_DIR/$name.running"
  (
    started="$(date +%s%N)"; code=0
    psql -v ON_ERROR_STOP=1 -q -d "$copy" -o /dev/null -f "$file" > "$SQL_DIR/$name.log" 2>&1 || code=$?
    echo "$((($(date +%s%N) - started) / 1000000)) $name (beside)" >> "$SQL_DIR/times"
    psql -q -d postgres -c "drop database if exists $copy" > /dev/null 2>&1 || true
    echo "$code" > "$SQL_DIR/$name.code"
    rm -f "$SQL_DIR/$name.running"
  ) > /dev/null 2>&1 &
}

sql_files_done() {
  local failed="" f name
  while [ -n "$(find "$SQL_DIR" -name '*.running')" ]; do sleep 0.3; done
  for f in "$SQL_DIR"/*.log; do
    [ -e "$f" ] || continue
    name="$(basename "$f" .log)"
    echo "=== beside the others: $name"
    sed -E "s/^psql:[^ ]+ NOTICE:  //" "$f"
    [ "$(cat "$SQL_DIR/$name.code" 2>/dev/null || echo none)" = 0 ] || failed="$failed $name"
  done
  echo "Slowest SQL test files (ms):"; sort -rn "$SQL_DIR/times" | head -25
  [ -z "${SQL_TIMES:-}" ] || cp "$SQL_DIR/times" "$SQL_TIMES"
  rm -rf "$SQL_DIR"
  [ -z "$failed" ] || { echo "FAILED (ran beside the others):$failed" >&2; return 1; }
}
