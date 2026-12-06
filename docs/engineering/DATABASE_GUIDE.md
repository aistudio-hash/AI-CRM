# Database guide: reading and changing PostgreSQL safely

The database is the source of truth and the security boundary of this CRM. The rules for migrations are in `AGENTS.md` §3; this file
is how to work within them, and the performance traps that were actually found here.

## 1. Before writing any SQL

1. **Find the current definition.** `grep -n "function public.<name>\|function private.<name>" supabase/migrations/*.sql` and read the
   **last** match: about 360 migrations redefine functions many times. Easier: build a scratch database
   ([TESTING_GUIDE.md](TESTING_GUIDE.md) §2) and ask it: `select pg_get_functiondef('public.<name>(<args>)'::regprocedure)`.
2. **Find who calls it.** `grep -rn "<name>" server/repositories src/lib supabase/migrations supabase/tests`.
3. **Read its tests**, and the table's constraints, indexes, triggers and policies (`\d+ public.<table>` on the scratch database).
4. **Check the numbering.** `git fetch origin staging main`, then
   `git ls-tree --name-only origin/staging supabase/migrations/ | tail -3` (and the same for `origin/main`). A new file gets a later timestamp than all of them.

## 2. How the schema is organised

| Schema | Holds |
| --- | --- |
| `public` | Tables (all with row-level security on), and the functions the API calls. PostgREST exposes this schema |
| `private` | Helper functions: who the caller is, what they may see. Not callable by API roles unless granted |
| `auth` | Supabase Auth's own tables. The CRM has triggers on `auth.users` that create the profile |

Three ways a table is protected; know which one applies before changing it:

- **Policies do the work**: the API reads the table directly as the caller (`customers`, `profiles`, `notifications`, tickets, tasks).
- **No policy at all**: row-level security is on and nothing is granted, so only `security definer` functions reach it (all the
  `crocodial_*` tables, money and audit tables). The function is the whole access rule.
- **Append-only**: `audit_logs` refuses update, delete and truncate for everybody, by trigger.

## 3. Writing a function the API calls

```sql
create or replace function public.thing_do(p_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  if not private.can_access_customer(p_id) then raise exception 'NOT_FOUND: Not found.' using errcode = 'P0002'; end if;
  ...
end $$;
revoke all on function public.thing_do(uuid, text) from public, anon;
grant execute on function public.thing_do(uuid, text) to authenticated;
```

- `security definer` **and** `set search_path = ''`, always together; every object is schema-qualified (`public.customers`).
- The function identifies the caller itself (`auth.uid()`, `private.my_role()`, ...). It never takes "who I am" as a parameter.
- A record the caller may not see is answered `NOT_FOUND`, not `FORBIDDEN`: the existence of a record is not revealed.
- Messages are for the user: `VALIDATION_ERROR: Enter the amount in whole rupees.`
- The `revoke ... from public, anon` and the `grant` follow every public function. A function only the server may call is granted to
  `service_role` only (the sync functions in `20270307000100`).
- Money and state changes: one transaction, `select ... for update` on the row being changed, an audit entry, and a guard that makes
  a retry harmless (a unique key, `on conflict do nothing`, a state check).
- Internal functions go in `private` with `revoke all ... from public, anon, authenticated`.

## 4. Writing a migration

`AGENTS.md` §3 is the rule list. What trips people up:

- **It will be pasted into the SQL editor as one script and may be run twice.** `create or replace`, `if not exists`,
  `drop ... if exists` first, `on conflict`. No temporary tables across statements.
- **`create index if not exists` matches on the NAME, not the definition.** Reusing an existing index's name silently does nothing
  ([ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) L-06). Give a changed index a new name and drop the old one.
- **`create index concurrently` cannot run inside the editor's transaction.** For today's table sizes a plain `create index` is used
  and noted; for a large table, say in the pull request that the index must be created on its own in `psql`.
- **Restate the grants** after `create or replace` only if they change; the existing ones are kept. When in doubt restate them exactly
  as they were (read `proacl` from the scratch database).
- **The header comment** says what, why, that it is safe to run twice, and how to go back.
- **Never** edit a migration that is on `staging` or `main`, drop a column or delete data unless the task says so.
- **Both orders must work**: old code with the new database, and new code with the old database.

## 5. Performance: the traps that were found here

Every large slowdown found in this database had the same shape: **a function evaluated once per row**. The data is small today, so
none of them showed until a scratch database was loaded to scale.

| Trap | What it cost | The fix |
| --- | --- | --- |
| `case private.my_role() when ...` and `private.my_department_id()` inside a `where` | 92 s for one pass over 100,000 customers | wrap in a scalar sub-select so it runs once per query: `case (select private.my_role())`, `= (select private.my_department_id())` |
| A per-row membership function (`private.lead_sees(c.team_id, c.owner_id)`) | 18 s per pass | write the rule out as a set test: `c.owner_id in (select private.my_direct_people())` |
| A `setof` helper called several times in one function, each returning whole rows | the overview called it ten times | decide the set once (an array of ids), then `... where id in (select u.id from unnest(v_ids) u(id))` |
| A lookup function per row to classify rows (`private.croc_person_at(...)`) | 102 s on 2,000,000 calls | `not exists (...)` against the small table, computed once for all groups |
| Joining details to every row before counting and paging | 1.5 s to list 20 calls | count and sort the narrow rows; join the details for the page only |
| A row-level-security policy that calls a helper with a column argument | 27 s to count leads (fixed in `20270102000100`) | compare the row with a set computed once |
| `x = any(v_big_array)` inside `plpgsql` | not measured: avoided on reasoning (once the statement's plan stops treating the array as a constant, each row may search the whole array) | join against `unnest(v_array)`, which is a hash join whatever the plan |

Rules that follow:

- **In a policy or a `where`, never call a function that takes no column argument without `(select ...)` around it**, and never call
  one that takes a column argument on a large table: rewrite it as a set.
- **A `security definer` `setof` function is opaque to the planner.** It cannot be folded into the query; calling it twice reads
  everything twice.
- **Check with data.** A function that is instant on the fixtures can take minutes at 100,000 rows. Load `scripts/perf/seed-customers.sql`
  or `scripts/perf/seed-crocodial.sql` and time it as a Department Head and a Team Lead, not only as the Super Admin (the Super Admin
  path is often the cheap one).
- **Read the plan inside a function** with `auto_explain` (`load 'auto_explain'; set auto_explain.log_nested_statements = on;
  set auto_explain.log_analyze = on; set client_min_messages = log;`). `explain` on the outer call shows nothing.
- **Exact totals are a deliberate cost** ([ADR-0006](../architecture/decisions/0006-exact-totals.md)). Do not replace `count: 'exact'`
  with an estimate to make a number faster.

## 6. Changing a hot function without changing its answer

The method used for every rewrite here; follow it for the next one.

1. Take the current body from the scratch database and keep it in the test as `test.old_<name>` (granted to `authenticated`).
2. Write the new version in a new migration: same signature, same grants, the header says "same answer".
3. In a SQL test, call both for several people (Super Admin, a Department Head, a Team Lead, a Team Member) and many argument
   combinations, and require the results to be **equal**. Where an order is only partly defined in both versions, compare as sets and say so.
4. Add checks that the comparison was about real rows (non-empty results, different sizes per role).
5. Keep the test in the suite. Run it late in `supabase/tests/run.sh` if it benefits from the other suites' data.
6. Measure before and after on scale data and put the numbers in the migration header and `docs/architecture/PERFORMANCE_BASELINE.md`.

Examples: `supabase/tests/customers_rls_equivalence_test.sql`, `head_leads_speed_test.sql`, `crocodial_calls_fast_path_test.sql`,
`crocodial_sync_status_fast_test.sql`, `dashboard_scope_overview_fast_test.sql`, `chat_unread_summary_test.sql`, `chat_my_clients_test.sql`.

## 7. Indexes

- Add one only for a query that exists, after reading its plan; say which query in the migration. An index costs a write on every insert.
- A partial index (`where lifecycle_stage = 'LEAD'`) is often the right one for a list of one state.
- Do not index every foreign key: 474 have none, and most are "who did it" columns that are never filtered on.
- Do not drop an index because it looks like a duplicate: compare column order, sort direction and condition in `pg_index`. Three pairs
  here differ only in the direction of the last column and are kept.
- Unused indexes can only be judged from production statistics over weeks (`supabase/maintenance/usage_report.sql`).

## 8. Writes, duplicates and history

- A sync or import writes only what changed: `on conflict (...) do update ... where (existing columns) is distinct from (new columns)`
  (`croc_sync_store`). A rewrite of an unchanged row costs a dead row, write-ahead log and trigger work.
- Batch by page, not by row (one call per 500 rows in the Crocodial sync).
- Prevent duplicates with a unique key, not with a check-then-insert.
- History is kept: `audit_logs`, payments, invoices and activities are never deleted by application code.

## 9. The server this runs on

PostgreSQL shares a 4 vCPU, 8 GB machine with the rest of the Supabase stack. Consequences for code: keep the number of connections a
request holds at one at a time; keep scheduled work to a few connections; assume a signed-in request is cancelled after about 8 seconds
(to be confirmed on the server); do not rely on parallel query. Server settings are never changed from code or from a migration:
they are proposed in `supabase/maintenance/proposed_postgres_settings.sql` and applied by a person with approval
([INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md)).

## 10. Production

Nobody runs a migration on production except the owner, by hand, after it ran on the testing database. An agent **prepares** the
file, proves it on a scratch database, and lists it in the pull request. Useful read-only checks for the owner:
`supabase/maintenance/verify_production_migrations.sql`, `performance_diagnostics.sql`, `usage_report.sql`.
