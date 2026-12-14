#!/usr/bin/env bash
# Two Super Admin requests for the same person at the same moment (docs/EMPLOYEE_TRANSFER.md): the second must wait for the first and then be
# refused on what it finds, never apply a second transfer or leave a second pending one. Needs the database that run.sh built (rls_test.sql
# helpers and every migration); run.sh calls it after employee_transfer_test.sql. Usage: TEST_DB=crm_rls_test bash supabase/tests/employee_transfer_concurrency_test.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
. supabase/tests/test_db_guard.sh && test_db_guard
export PGTZ="${TEST_TZ:-Asia/Kolkata}"
DB="${TEST_DB:-crm_rls_test}"
Q="psql -q -At -d $DB"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
fail() { echo "TEST FAILED: $1" >&2; exit 1; }

$Q -v ON_ERROR_STOP=1 -o /dev/null <<'SQL'
reset role;
alter table public.employee_transfers disable trigger employee_transfers_guard;
delete from public.employee_transfers where employee_email like 'ect.%@example.com';
alter table public.employee_transfers enable trigger employee_transfers_guard;
delete from public.notifications where type = 'EMPLOYEE_TRANSFERRED';
delete from auth.users where email like 'ect.%@example.com';
delete from test.users where name like 'ect\_%';
delete from teams where department_id in (select id from departments where slug like 'ect-%');
delete from departments where slug like 'ect-%';
insert into departments (slug, name) values ('ect-a', 'ECT Alpha'), ('ect-b', 'ECT Beta');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('ect-a', 'ect-b');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.create_auth_user(n, 'ect.' || n || '@example.com', jsonb_build_object('full_name', 'ECT ' || n),
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', r, 'provisioned_team_id', (select t.id from teams t join departments d on d.id = t.department_id where d.slug = s)))
from (values ('ect_lead', 'TEAM_HEAD', 'ect-b'), ('ect_one', 'TEAM_MEMBER', 'ect-a'), ('ect_two', 'TEAM_MEMBER', 'ect-a')) v(n, r, s);
select set_config('request.jwt.claims', '', false);
SQL
SA="$($Q -c "select test.id('sa')")"
TEAM="$($Q -c "select t.id from teams t join departments d on d.id = t.department_id where d.slug = 'ect-b'")"
ONE="$($Q -c "select test.id('ect_one')")"
TWO="$($Q -c "select test.id('ect_two')")"
[ -n "$SA" ] && [ -n "$TEAM" ] && [ -n "$ONE" ] && [ -n "$TWO" ] || fail "the fixtures were not created"

# $1 person, $2 effective date or 'null', $3 seconds to keep the transaction open before it commits
transfer() {
  $Q -v ON_ERROR_STOP=1 <<SQL 2>&1 || true
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$SA', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.employee_transfer_create('$1', 'TEAM_MEMBER', null, '$TEAM', null, null, null, null, null, $2, 'ECT concurrent request', null, true)->>'status';
select pg_sleep($3);
commit;
SQL
}

echo "   two requests for the same person at once, dated today"
transfer "$ONE" null 3 > "$OUT/a1" &
sleep 1
transfer "$ONE" null 0 > "$OUT/b1" &
wait
grep -q "COMPLETED" "$OUT/a1" || fail "the first request should have completed: $(cat "$OUT/a1")"
grep -q "same department" "$OUT/b1" || fail "the second request should be refused for what it finds: $(cat "$OUT/b1")"
[ "$($Q -c "select count(*) from public.employee_transfers where profile_id = '$ONE'")" = "1" ] || fail "exactly one history row expected"
[ "$($Q -c "select count(*) from public.employee_transfers where profile_id = '$ONE' and status = 'COMPLETED'")" = "1" ] || fail "that row should be Completed"
[ "$($Q -c "select count(*) from team_assignments where profile_id = '$ONE' and note like 'Transfer:%'")" = "1" ] || fail "the person moved once"
echo "ok - the second of two simultaneous transfers waits, then is refused; one history row, one move"

echo "   two requests for the same person at once, dated in the future"
transfer "$TWO" "current_date + 4" 3 > "$OUT/a2" &
sleep 1
transfer "$TWO" "current_date + 4" 0 > "$OUT/b2" &
wait
grep -q "PENDING" "$OUT/a2" || fail "the first request should be pending: $(cat "$OUT/a2")"
grep -q "pending transfer" "$OUT/b2" || fail "the second request should be refused: $(cat "$OUT/b2")"
[ "$($Q -c "select count(*) from public.employee_transfers where profile_id = '$TWO' and status = 'PENDING'")" = "1" ] || fail "exactly one pending row expected"
# even a direct duplicate cannot be written: the database holds one pending transfer per person
if $Q -v ON_ERROR_STOP=1 -o /dev/null 2>/dev/null <<SQL
select set_config('app.employee_transfer_write', 'on', false);
insert into public.employee_transfers (profile_id, employee_name, employee_email, status, to_role, reason, effective_date)
values ('$TWO', 'ECT two', 'ect.ect_two@example.com', 'PENDING', 'TEAM_MEMBER', 'duplicate', current_date + 9);
SQL
then fail "a second pending row was written"; fi
echo "ok - one pending transfer per person, whatever the timing"

$Q -v ON_ERROR_STOP=1 -o /dev/null <<'SQL'
reset role;
alter table public.employee_transfers disable trigger employee_transfers_guard;
delete from public.employee_transfers where employee_email like 'ect.%@example.com';
alter table public.employee_transfers enable trigger employee_transfers_guard;
delete from public.notifications where type = 'EMPLOYEE_TRANSFERRED';
delete from auth.users where email like 'ect.%@example.com';
delete from test.users where name like 'ect\_%';
delete from teams where department_id in (select id from departments where slug like 'ect-%');
delete from departments where slug like 'ect-%';
SQL
echo "   employee transfer concurrency: all checks passed"
