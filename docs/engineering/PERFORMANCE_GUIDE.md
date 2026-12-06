# Performance guide

What makes this CRM fast or slow, what was measured, what to keep to, and what has already been tried. Numbers and conditions are in
`docs/architecture/PERFORMANCE_BASELINE.md` and `docs/architecture/CAPACITY_AND_LOAD_TESTING.md`; this file is what to do with them.

**All figures are from a scratch database on a development machine or from a build. None is from production.** Use them as ratios.

## 1. How to think about speed here

1. **Count round trips before milliseconds.** The API runs on Cloudflare; the database is on another network. Every repository call is
   an HTTPS round trip, and every API request starts with one (`api_session`). A screen that makes 12 API calls makes about 25 round trips.
2. **One slow request can stop everything.** PostgREST has a small pool of database connections (10 by default). A request that runs for
   a long time holds one. A few people opening the same slow screen held them all, and every other screen queued until it was refused
   ([ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) L-01). A function that can take seconds at realistic volumes is a reliability
   problem, not a comfort problem.
3. **Small data hides everything.** Every serious slowdown found here was invisible on today's data and on the test fixtures. Judge a
   list, a counter or a permission helper on scale data (§6).
4. **The cause is nearly always per-row work in the database**, not the network, the hardware or React
   ([DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5).
5. **Measure, then claim.** "Should be faster" is not a result. Before and after, same data, same role, same machine.

## 2. What was slow, why, and what fixed it

| What | Root cause | Before → after | Where |
| --- | --- | --- | --- |
| Scope overview on Team Lead / Department Head landing | role, department and "is this person mine" asked once per customer row, ten passes | over 120 s → 2.1 s (Department Head), 1.1 s (Team Lead), at 100,000 customers | `20270408000200`; L-01 |
| Lead / customer list | joined details computed for every match before the limit | 2.2 s → 0.3 to 0.4 s per page at 32,000 leads | `server/repositories/PipelineRepository.ts`; L-02 |
| The API under load (same data, pool of 10) | the two above holding every connection | no answers from 50 people → no errors up to 200, P95 0.2 to 0.4 s up to 100 | `CAPACITY_AND_LOAD_TESTING.md` |
| Crocodial sync status | a lookup function per stored call, three passes | 102 s → 2.2 s on 2,000,000 calls | `20270408000100`; L-03 |
| Crocodial calls list | lead, link, customer and tag joined to every call before paging; whole call table read | 459 → 54 ms (Team Member), 1,502 → 414 ms (Super Admin, 30 days) | `20270407000200`; L-04 |
| Customer row-level security | four policies calling a helper per row | 27,343 → 39 ms (Department Head lead count, 100,000 customers) | `20270102000100`, `docs/PERFORMANCE_AUDIT.md` |
| Department Head lead list | the department's leads read four times through an opaque function | cancelled at 8 s → 0.9 s at 20,000 | `20270324000100`, `docs/HEAD_LEADS_SPEED.md` |
| Saving in the pipeline, users, finance | the answer waited for e-mail and WhatsApp sending | sending moved after the answer | `afterResponse`, `server/app.ts` |
| Customer detail | three reads in a row after a parallel batch | up to 5 waits → 3 | `PipelineService.get` |
| JavaScript before a landing screen | every page of a dashboard imported statically; JSZip in every dashboard | 428 to 771 KB → 332 to 529 KB gzip | `src/lib/lazyPage.tsx`, `src/lib/loadJsZip.ts` |
| Ticket and task lists | each mounted hook downloaded the whole list; a read marker change re-downloaded everything | one shared download; markers re-read alone | `src/lib/sharedLoad.ts`, `src/lib/support.ts` |
| Crocodial sync | "due" interval equal to the tick, so every second tick was skipped; accounts read one by one | hourly as configured; two accounts at a time | `server/crocodial/sync.ts`; L-05 |

## 3. Budgets

Hold new work to these. Exceeding one needs a reason in the pull request; do not loosen the budget or the test to make a change fit.

| | Limit |
| --- | --- |
| Database round trips per API request, after `api_session` | 1 for a read, 1 function call for a write; a list with joined details: 2 (page, then details) |
| API calls on a landing screen, after the shell | 4 |
| Rows one list request returns | 100 (server paging, `pageParams` in `shared/validation.ts`) |
| A database function on scale data (100,000 customers; 2,000,000 calls), as any role | under 1 s for a list page or a counter; under 3 s for a whole-scope overview; never near the 8 s cancellation |
| Per-row function calls in a query over a growing table | 0 |
| JavaScript before a landing screen is usable | 350 KB gzip (today 332 to 529 KB; the shell alone is 307 KB) |
| Crocodial accounts read at once | 2 (`CONNECTION_CONCURRENCY`) |
| New Realtime channels opened by a screen | 0 (use the shared one) |

Response-time targets for the live system (dashboard under 2 s, common read P95 under 300 ms, complex filter P95 under 800 ms) are
goals that cannot be judged until production is measured (`PERFORMANCE_BASELINE.md` §5).

## 4. Caching and freshness

The CRM caches very little, on purpose. Before adding a cache, read this table and
[ADR-0002](../architecture/decisions/0002-no-permission-cache.md).

| What | Where | Key | Lifetime | Cleared by | Safe because |
| --- | --- | --- | --- | --- | --- |
| Hashed static files | Cloudflare | file name with content hash | 1 year | a new build | public, never change |
| Identical GETs in flight | browser, `src/lib/api/client.ts` | URL + token + active department and division | the life of the request | any write | per person; nothing kept afterwards |
| Service catalogue (`/pipeline/services`) | same | same | 60 s | any write by that person | the same for everyone allowed to read it |
| Identical list downloads in flight (tickets, tasks) | browser, `src/lib/sharedLoad.ts` | list + team selection | the life of the download | a reload after the person's own change never joins an older one | nothing kept afterwards |
| The database-readiness answer | Worker, `server/health.ts` | none | 10 s | time | a status, not data |
| Security-event de-duplication | Worker memory | caller + kind + route | minutes | time | only suppresses repeats of a log line |

Never cached, and why:

| | Reason |
| --- | --- |
| Who the caller is, their role, status and active department (`api_session`) | a cached answer would keep a suspended person in, or show the wrong department. Proposed and rejected three times |
| Lists of business records between requests | a stale list after somebody else's change looks like lost work |
| Unread counts, pipeline counts | a cache hides the new message or lead the number exists to show |
| Any authenticated API response in a shared cache (CDN, KV) | one person's data served to another. API responses are sent `no-store` |

Data that must be immediately consistent: permissions and account status; money (payments, invoices, balances); a record the person
just changed. Data that may be up to the last sync old, and says so on screen: everything from Crocodial ("last synced ...").

On sign-out: the API client's shared answers are keyed by token and die with it; `forgetCachedLeads()` clears the legacy lead list;
any new in-browser store must be cleared the same way.

## 5. Tried or considered, and not done

Do not repeat these without new evidence. The reasoning is in the ADRs.

| Idea | Outcome |
| --- | --- |
| Cache `api_session` for a few seconds | Rejected: authorisation risk for one saved round trip (ADR-0002) |
| Cloudflare Hyperdrive | Not applicable: the Worker opens no PostgreSQL connection (ADR-0003) |
| Redis, KV, Durable Objects, Queues | Nothing measured needs them (ADR-0003) |
| One "boot" call that merges the sign-in requests | Not built: saves database work but no waiting time (the browser already sends them side by side), and one slow part would hold back the rest (ADR-0005) |
| Approximate totals (`count: 'estimated'`) | Rejected: the screens show business totals (ADR-0006) |
| Evaluate "is anything unread" before the access check in `chat_unread_summary` | Does not help: unread is per person, so a conversation never opened is always unread for them. Needs a set-based access rule instead (audit, DB-09; done that way in batch 9) |
| A larger PostgREST pool to raise capacity | No effect in the local load test: the ceiling was CPU. Size the pool to the cores (`SELF_HOSTED_SUPABASE_OPERATIONS.md` §4) |
| One grouped function for lead tag counts | Deferred: the counts load only when the tag filter is opened. Each count was made count-only instead (audit, API-02) |
| In-memory rate limits instead of the database counter | Rejected: Worker instances share no memory; the counter table is unlogged and tiny (`docs/DATABASE_COST_AUDIT.md`) |
| Lazy-loading a section inside a lazy page | Avoid: two loading flashes on one page |
| A data-fetching library | Not adopted (ADR-0010) |

## 6. How to measure

| Question | Tool |
| --- | --- |
| How slow is a database function at scale, per role? | a scratch database + `scripts/perf/seed-customers.sql`, `scripts/perf/seed-crocodial.sql` and `scripts/perf/seed-chat.sql`, then `scripts/perf/bench-customers.sh` / `bench-crocodial.sh` (third, warm run shown) |
| Why is it slow? | `auto_explain` inside the function ([DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5) |
| What does the system do as people are added? | `scripts/load/local-load.sh <db>` locally; `scripts/load/load-test.mjs` against the **testing** site only |
| What SQL does a list endpoint really send? | `alter system set log_min_duration_statement = 300` on the scratch server, call the endpoint, read the server log |
| How many API calls does a screen make? | in the browser: `localStorage.setItem('crm.apiDebug', '1')`, reload, use the screen, `crmApiReport()` |
| How much JavaScript does a role download? | `npm run build`, then follow the static imports of the dashboard's chunk in `dist/assets` (`PERFORMANCE_BASELINE.md` §2.1 describes it) |
| What is slow on the live database? | `supabase/maintenance/performance_diagnostics.sql` (read-only), blocks 10 to 12 |

State the conditions with every number: data size, role, machine, warm or cold, how many runs.

## 7. What is still slow (open)

In priority order, from the load test at 200 people and the audit: the scope overview (still 1 to 2.6 s at 100,000 customers),
the staff list of client chats (`chat_my_clients`, DB-11: minutes at 64,000 customers in a department), customer search (`ilike`, DB-05),
the Crocodial filters of the lead list (DB-03), the 307 KB shell, the payment-with-invoice chain of about 15 round trips (API-03). The register in
`docs/architecture/ARCHITECTURE_AUDIT.md` §5 has the evidence for each.

Measured and found not slow (batch 6, scratch database, 100,000 customers, warm, as the Super Admin, a Department Head, a Team Lead
and a Team Member): `customer_pipeline_counts` 74 to 123 ms; the lead list's exact count 40 to 84 ms; a lead page 37 to 46 ms. They were
on this list because they were the slowest routes in the local 200-person load test; alone they are fast, so their place there was
queuing behind everything else. Re-check them in the load test on the testing site before changing them.
