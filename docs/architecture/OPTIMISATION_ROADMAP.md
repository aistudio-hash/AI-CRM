# Target architecture and optimisation roadmap

Where the CRM should go and in what order, based on `ARCHITECTURE_AUDIT.md` (issue ids such as API-02 refer to its register) and
`PERFORMANCE_BASELINE.md`. Progress is tracked in `IMPLEMENTATION_PROGRESS.md`.

## 1. Guiding decisions

1. **Keep the architecture.** A modular monolith (one React app, one Hono API on one Worker, one PostgreSQL) with the database as the
   security boundary is right for this size. No microservices, no Redis, no queue service, no second database, no rewrite. Every item
   below is a change inside the existing shape.
2. **The unit of cost is the round trip to the database server**, not the query. The Worker and the database are on different
   networks, so the first question for any screen is "how many round trips", and only then "how fast is each".
3. **Never trade correctness for speed.** Totals stay exact unless the screen says otherwise; no cache may widen what anybody sees;
   every faster function ships with a test that compares it with the one it replaces.
4. **Measure on the live system before the larger items.** Section 4 lists what is blocked until the diagnostics come back.

## 2. Target architecture

```mermaid
flowchart LR
  subgraph Browser
    SPA[React SPA: per-page lazy chunks]
    ST[One shared store per live list per tab]
  end
  subgraph Cloudflare
    W[Worker next to the database via Smart Placement]
    CR[Cron: staggered, one heavy job at a time]
  end
  subgraph Contabo[Contabo VPS: 4 vCPU, 8 GB, sized and monitored]
    K[Proxy + Kong: only API paths public]
    PR[PostgREST: pool sized to the cores]
    PG[(PostgreSQL: tuned for 8 GB shared)]
    RT[Realtime]
  end
  BK[(R2: nightly dump + WAL archive)]
  MON[Outside uptime + server alerts]
  SPA -- "1 boot call, then at most 4 per landing screen" --> W
  ST -- "live changes: re-read the changed row, not the table" --> RT
  W -- "api_session + 1 call per read, 2 per write" --> K --> PR --> PG
  CR --> W
  PG --> BK
  MON -.-> W
  MON -.-> K
```

What changes against today:

| Area | Today | Target |
| --- | --- | --- |
| Round trips per request | most endpoints 2; a few 10 to 120 | 2 for reads, 3 for writes; exceptions justified |
| Work after a write (mail, WhatsApp) | waited for before answering | after the answer (**done**) |
| Sign-in | 12 to 14 API calls | one boot call for the shell's small facts |
| Live lists (tickets, tasks, invoices) | each mounted hook downloads the whole table and re-reads it on any change | one store per tab, server-paged, re-reading only what changed |
| Dashboards that show counts | download the rows and count in the browser | a count endpoint |
| JavaScript | 428 to 771 KB gzip before a landing screen | pages inside dashboards loaded on demand |
| Where the Worker runs | next to the user | next to the database, if the measurements confirm the gain |
| Crocodial sync | effectively two-hourly, serial, last accounts starved | hourly, two accounts at a time, oldest first (**done**); held links re-checked only when something changed |
| Server | unknown configuration | measured, sized for 8 GB shared by the stack, monitored from outside, restore rehearsed |

Caching, deliberately small:

| What | Where | Key | Lifetime | Invalidated by | Why it is safe |
| --- | --- | --- | --- | --- | --- |
| Hashed static assets | Cloudflare CDN | file name with content hash | 1 year | a new build has new names | public, immutable (in place) |
| Identical GETs in flight | browser API client | token + scope + URL | the life of the request | any write clears it | per user; never outlives the request (in place) |
| Service catalogue | browser API client | token + URL | 60 s | any write by the same user | not personal; same for everyone who may read it (in place) |
| Reference lists: departments, teams, lead tags, Crocodial filter options | browser, in memory | token + scope + URL | 60 s, proposed | any write; sign-out; scope change | each is small, changes rarely, and is already filtered by the database for the caller. A change by someone else shows within a minute |
| Permission resolution | none beyond the request | | | | `api_session` is deliberately **not** cached: it carries the account status and the active department, so a cached answer could keep a suspended person in or show the wrong department (`docs/SCALING_AND_COST.md`) |
| Dashboard totals | none for now | | | | every proposal so far would show stale money or stale counts; revisit with a summary table only where a measured query stays slow (§5) |

No shared cache (KV, Durable Objects, Redis) is proposed: nothing measured needs one, and a shared cache of authenticated data is the
classic way to show one person another's records.

## 3. Phases

Each item: the issue id, what is done, how it is proved, and how to undo it. Items marked **approval** change a workflow, a response
contract, production configuration or money-related code.

### Phase 2: high-impact, low-risk (this branch)

| Item | Proof | Undo |
| --- | --- | --- |
| API-01 mail and WhatsApp dispatch after the answer | unchanged on Node and in tests (still awaited there); on the Worker it uses the same helper as chat push | revert the four lines |
| API-04 customer detail reads in one batch | API suite | revert |
| CROC-01, CROC-02, CROC-03 sync interval, two accounts at a time oldest first, Refresh never a full re-read | `crocodial_sync.test.ts` (36 checks), `crocodial_sync_order_test.sql` | revert the code; re-run `croc_sync_due` from `20270307000100` |
| DB-01 the missing calls index, one duplicate index | `crocodial_sync_order_test.sql` | re-create the old index from its migration |
| DB-02 faster calls list | `crocodial_calls_fast_path_test.sql` (1,232 requests identical), benchmark | re-run `croc_calls_search` from `20270402000100` |
| SEC-04 leads forgotten on sign-out | `lead_cache.test.ts` | revert |
| FE-01 step 1, FE-04, FE-05 tickets hook, stale-answer guards, one debounce | typecheck, UI suites | revert |

### Phase 3: next, in this order

1. **Run the diagnostics** (OPS-01) and collect the live baseline (`PERFORMANCE_BASELINE.md` §5). Everything below is re-ordered by
   what block 10 of the SQL diagnostics shows.
2. **Close the security items that need the owner** (SEC-01, SEC-02, SEC-03), then SEC-05 and `npm audit fix` for the moderates
   (SEC-06).
3. ~~**API-02** tag counts in one grouped function, with an equivalence test against the 60-call version.~~ Done in batch 8.
4. **FE-01 step 2 and 3**: one shared tickets / tasks / invoices store per tab; count endpoints for `HeadOverview` and the customer
   profile so they stop downloading tables to show numbers.
5. **FE-03**: a `GET /boot` that returns the shell's facts (profile, scopes, notification and chat unread counts, notice counts,
   settings) from one function; mount the legacy lead store only for the panels that use it.
6. **FE-02**: lazy-load the pages inside the five largest dashboards; import JSZip on first use. Target 350 KB gzip before a landing
   screen.
7. **Smart Placement** on the staging Worker, judged by the access log (approval for production).
8. **CROC-04, CROC-05**: holds re-picked only on change; incremental pulls restart from page 1.
9. **DB-03, DB-04**: indexable Crocodial filters on the leads list; set-based sync status.

### Phase 4: database and backend structure

- API-05: mutation functions return the row (one fewer round trip on 34 routes), a few per pull request.
- API-03 (**approval**, Accounts): the payment-with-invoice chain.
- DB-05: a search function that applies the access rule itself so the trigram index is used.
- API-06, API-07, API-08: batch imports, timeouts on the remaining clients, an error reporter on the Worker.
- TEST-02: split the database suite into parallel jobs.

### Phase 5: security hardening (remaining)

SEC-07 (**approval**: password change asks for the current password), SEC-08 (**approval**: `/health` shows less), SEC-09, SEC-10,
SEC-11 (CSP in report-only first), SEC-12, a CI assertion that no public function is executable by `anon` beyond the three intended
ones, and multi-factor sign-in for the Super Admin and Department Heads (**approval**: changes how they sign in).

### Phase 7: server (all need **approval**, one group at a time)

Per `SELF_HOSTED_SUPABASE_OPERATIONS.md`: unused services off after verifying use, container memory limits, the PostgreSQL settings of
its §3, pool sizes of §4, the firewall and proxy checklist of §9, monitoring of §8, WAL archiving and the restore drill of §6.

### Phase 8 and 9: capacity and final validation

The k6 load test on the testing environment at 10 / 25 / 50 / 100 / 200 concurrent users, with a Crocodial sync and a backup running
during one pass; the sustainable-capacity statement comes from that, not from estimates. Then the full regression run and the
before / after comparison on live figures.

## 4. Blocked until information arrives

| Needed | Unblocks |
| --- | --- |
| The server report and the SQL diagnostics | every server setting; whether connections, memory, CPU or disk is the limit; which statements to optimise next; whether CROC-01 really was two-hourly |
| Where the Contabo server is located | whether Smart Placement matters |
| A day of the Worker's access log | API P50 / P95 / P99 per route; the real request mix for the load test |
| Confirmation that the testing environment has its own database, Auth and secrets, and that its outbound mail and WhatsApp are in test mode | any load test or data seeding there |
| Whether the backup workflow's secrets point at the self-hosted database, and its last results | the backup and recovery section |
| Which of the five Crocodial connections are enabled and their health | nothing in code; it confirms the sync assumptions |

## 5. Growth: what will need attention, and when

Planning scenarios, not statements about today's volumes.

| As this grows | First thing to strain | Simplest answer | Not before |
| --- | --- | --- | --- |
| Calls into the millions | the calls list's exact total over long periods (3 to 4.4 s for 2,000,000 on the benchmark); `croc_activity` and team activity aggregating raw calls | a daily summary table per (connection, Crocodial user, day): calls, connected, seconds, distinct leads, maintained by the sync as it stores a page. Lists keep reading raw rows for the page; totals for whole days come from the summary. Freshness = the sync's (hourly), shown as "as of" the last sync as today. Reconciled by recomputing a day from raw rows nightly | the live diagnostics show these functions near the top of block 10 |
| Leads into the hundreds of thousands | the leads list's exact count and its non-indexable Crocodial filters (DB-03); search (DB-05) | DB-03 and DB-05; keyset paging for "next page" on the default sort | 50,000 leads in one department |
| Years of history | `audit_logs` (9 indexes), `notifications`, `chat_messages`, Crocodial calls | range partitioning by month for calls and audit logs makes retention a `detach partition` instead of a mass delete; decide retention per table first (DB-08) | a table passes about 20 million rows or 10 GB |
| More staff online | Realtime: every change is checked against every subscription; the browser-side whole-table re-reads (FE-01) | FE-01; filtered channels; fewer published tables | 100 people online together |
| More Crocodial accounts | the scheduled run's time budget | already two at a time, oldest first; raise `CONNECTION_CONCURRENCY` to 3 only after watching database CPU during a sync; a Cloudflare Queue per account only if a run can no longer cover every account within the hour | more than 10 accounts |
| More concurrent requests | PostgREST's pool, then CPU | pool sized to the cores; fewer round trips per request | the load test shows queueing |

Sharding, read replicas, a separate analytics database and a job service are not on this list: nothing in the audit points to them.

## 6. Decisions needed from the owner

1. Is the Google Apps Script deployment live (SEC-01)? Is `WEBHOOK_SECRET` set on both Workers (SEC-02)? Have the two leaked keys been
   rotated (SEC-03)?
2. Approval to run the two new migrations on the testing database, then production (see `IMPLEMENTATION_PROGRESS.md`).
3. Someone with SSH access to run the server report, and the SQL diagnostics in Studio.
4. Retention: how long to keep read notifications, chat messages, Crocodial calls and audit logs online.
5. Recovery targets: are "lose at most 24 hours, back within 4 hours" acceptable until WAL archiving is added?
6. For CROC-06: when a person moves from Support to Sales, should the Sales head see that person's earlier Support calls?
