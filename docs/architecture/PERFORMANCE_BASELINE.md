# Performance baseline and benchmarks (December 2026)

What was measured, under which conditions, before and after the changes on this branch, and what could **not** be measured. Findings
are in `ARCHITECTURE_AUDIT.md`.

## 1. What these numbers are, and are not

| Kind | Meaning here |
| --- | --- |
| **Measured, scratch database** | A local PostgreSQL 16.15 on the audit machine, built from every migration, one connection, warm cache (the third run of each query), `fsync` off. Good for ratios between "before" and "after" on the same machine. **Not** what users will see: no network, no concurrency, different hardware from the Contabo server |
| **Measured, build** | `npm run build` on this branch; gzip level 6 |
| **Counted from code** | Requests per screen, read from the source, not observed in a browser |
| **Not measured** | Everything on the live system: page load, LCP, INP, CLS, TTFB, API P50 / P95 / P99, throughput, error rate, Worker time, the Cloudflare → Contabo latency, CPU, memory, steal time, disk latency, connection use, behaviour during a Crocodial sync. The live CRM, the test site, the Supabase endpoint and the server were not reachable from the audit environment. Section 5 says how to collect them |

No production figure appears in this document, and no load test was run against any deployed system.

## 2. Frontend

### 2.1 JavaScript bundle (measured, build)

| | Before | After this branch |
| --- | --- | --- |
| JavaScript files | 276 | 277 |
| All JavaScript, raw | 6,404,879 B | 6,406,954 B |
| CSS, raw | 499,304 B | unchanged |
| Entry `index` | 45.7 KB raw / 15.9 KB gzip | same |
| `vendor-react` | 141.0 KB / 45.3 KB | same |
| `vendor-supabase` | 226.7 KB / 58.7 KB | same |
| `App` (the staff shell) | 303.8 KB / 86.0 KB | 304.8 KB / 86.4 KB |
| shared chunk Rollup names `useChatUnread` | 199.7 KB / 53.0 KB | same |

This branch does **not** reduce the bundle (it adds about 1 KB for the fixes). Bundle work is FE-02 in the roadmap.

What each role downloads before its landing screen is usable (measured from the chunk graph of each build: every chunk reachable
through static imports), total with the shell, gzip. "Before" is the December baseline; "after batch 2" has the menu pages of six
dashboards loaded on demand (`src/lib/lazyPage.tsx`) and JSZip loaded on first use:

| Role | Before | After batch 2 | |
| --- | ---: | ---: | --- |
| The shell every staff user loads (entry, `App`, vendors, shared chunks) | 307 KB | 307 KB | unchanged |
| Sales Head | 771 KB | 524 KB | -32% |
| Unified dashboard | 737 KB | 529 KB | -28% |
| Department Head | 718 KB | 488 KB | -32% |
| Support Lead | 689 KB | 510 KB | -26% |
| Support Member | 588 KB | 496 KB | -16% (batch 3) |
| Team Member | 542 KB | 480 KB | -11% (batch 6; 519 KB before it) |
| Team Lead | 665 KB (measured before batch 6) | 499 KB | -25% (batch 6) |
| Super Admin | 472 KB | 475 KB | unchanged |
| Accounts | 452 KB | 332 KB | -27% |
| Telecaller | 428 KB | 382 KB | -11% |

Raw sizes before: Sales Head 2,614 KB, Unified 2,505 KB, Department Head 2,462 KB, Support Lead 2,342 KB, Support Member 1,982 KB, Team
Member 1,827 KB, Super Admin 1,624 KB, Accounts 1,579 KB, Telecaller 1,442 KB; the shell 1,079 KB. All JavaScript together grew from
6.41 MB to 6.49 MB in 339 files (it was 277): the same code, cut into more pieces that are fetched when their page is opened.

What is left: the 307 KB shell (it contains the chat and the member layout, which `App.tsx` imports for everybody). Batch 6 converted
the Team Member and Team Lead dashboards: menu pages load on demand, the landing page stays in the first download (measured by building
untouched `staging` and the branch in the same way, static-import closure of the dashboard chunk, gzip).

### 2.2 Largest chunks (measured, build)

`App` 304 KB, `WabastorePanel` 227 KB, `vendor-supabase` 227 KB, `useChatUnread` 200 KB, `ClientApp` 168 KB,
`BusinessAssociateDashboard` 163 KB, `InvoiceRequests` 148 KB, `vendor-react` 141 KB, `MeetingsPage` 140 KB, `HRDepartmentPanel` 129 KB,
`AccountsDashboard` 122 KB, `jszip` 98 KB.

### 2.3 Requests at staff sign-in, before any dashboard call (counted from code)

`GET /me`; `POST` sign-in report; department scopes (Department Heads only); departments; latest 100 `crm_leads` (direct read) plus a
channel (since batch 2 only when a screen that shows them is opened); notifications list and unread count plus a channel; chat settings, then chat key status; attendance reminder settings;
pending notices; bug-report access; notice unread count; chat unread plus a channel; work-report context; a device check after 4 s.
**About 12 to 14 API calls, one direct read, three channels.** Each API call is two round trips to the database server
(`api_session` and the query), so sign-in alone costs roughly 25 to 30 Cloudflare → Contabo round trips.

Landing screens add (counted from code): Super Admin about 1 call; Team Lead 3 to 4; Telecaller 2 to 3; Accounts 4 plus the desk;
Department Head about 4 API calls plus 9 to 10 direct reads; Team Member about 2 API calls plus 7 direct reads of 500 rows each; Support
Member and Support Lead about 3 API calls plus about 13 direct reads.

## 3. Database

### 3.1 Crocodial lists at scale (measured, scratch database)

Data: `scripts/perf/seed-crocodial.sql` on top of the test organization: 5 connections, 140 mappings (28 people on each connection),
**2,000,000 calls** spread over the last 278 days (216,830 in the last 30 days), 300,000 Crocodial leads, 30,000 verified links. The
seed inserts calls in an order unrelated to their time, which is the worst case for reading by index; real calls arrive roughly in
time order. Timing: `scripts/perf/bench-crocodial.sh` (each query three times, the third shown), milliseconds.

`croc_calls_search`, the Calls list (`GET /crocodial/calls`), before and after migration `20270407000200`:

| Who | Request | Before | After | |
| --- | --- | ---: | ---: | --- |
| Super Admin | last 30 days, newest, page 1 | 1,502 | 414 | 3.6× |
| Super Admin | last 30 days, newest, page 50 | 1,101 | 379 | 2.9× |
| Super Admin | all 2,000,000 calls ("last 365 days"), page 1 | 5,383 | 4,418 | 1.2× |
| Super Admin | 30 days, longest first | 1,095 | 450 | 2.4× |
| Super Admin | 30 days, connected and outgoing only | 633 | 264 | 2.4× |
| Super Admin | 30 days, linked leads only (takes the previous path) | 372 | 263 to 404 | unchanged path |
| Department Head | last 30 days, newest, page 1 | 1,075 | 434 | 2.5× |
| Department Head | all calls, page 1 | 4,159 | 3,186 | 1.3× |
| Team Member | last 30 days, newest, page 1 | 459 | 54 | 8.5× |
| Team Member | last 30 days, newest, page 50 | 533 | 65 | 8.2× |
| Team Member | all own calls, page 1 | 590 | 295 | 2.0× |
| Team Member | 30 days, longest first | 561 | 44 | 12.8× |
| Team Member | 30 days, connected and outgoing only | 327 | 41 | 8.0× |

Why: before, the planner read the whole call table and joined each call to its lead, link, customer and tag before counting. After,
calls are read per person through the existing index and the four lookups run for the 20 rows shown. The work now follows the calls
**of the period and of the people the caller may see**, not the size of the table, which is what matters as the table grows for
years. The answers are identical (`supabase/tests/crocodial_calls_fast_path_test.sql`: 1,232 requests compared, all the same).

Honest limits:

- The whole-company, whole-history view is still 3 to 4.4 s here, because the list shows an **exact** total and so must visit every
  matching call. That is close to the 8-second limit Supabase sets for a signed-in request. If such a view becomes common, the choices
  are a shorter maximum period, an "over 10,000" total, or a daily summary table (roadmap §5).
- A request that filters or sorts by the lead (tag, stage, Crocodial status, linked) takes the previous path and is no faster.

`croc_sync_status`, the Super Admin's Crocodial sync status (`GET /crocodial/sync`), before and after migration `20270408000100`, same
data, as Super Admin:

| | Before | After |
| --- | ---: | ---: |
| 2,000,000 calls, 300,000 leads, 5 connections | 102,466 ms | 2,176 ms |

Before, a small query ran for every stored call, three times over, to decide whether its Crocodial user was mapped at the time. A signed-in
request is cancelled after 8 seconds, so by simple proportion the page would have stopped opening at roughly 150,000 calls. After, the
same question is answered for all rows at once. The two versions return the same JSON on this data and in
`supabase/tests/crocodial_sync_status_fast_test.sql`.

Other calls measured on the same data (unchanged by this branch): a person's own Crocodial leads, page 1: under 1 ms; filter options:
10 to 72 ms.

### 3.2 Customers and leads under row security (earlier measurement, still valid)

`docs/PERFORMANCE_AUDIT.md` (November 2026, 101,222 customers on a scratch database) measured the set-based row-security rewrite:
Department Head lead count 27,343 → 39 ms, page of leads 29,005 → 37 ms, `customer_pipeline_counts()` 62,945 → 69 ms. Those changes
are in place; they were not re-measured here. Remaining from that audit: search (`ilike`) 0.2 to 0.5 s, `customer_summary()` 0.14 to
0.48 s.

Batch 6 re-measured the pipeline numbers at 100,000 customers (warm, each role of Super Admin, Department Head, Team Lead and Team
Member): `customer_pipeline_counts` 74 to 123 ms; the lead list's exact count 40 to 84 ms; one page of leads 37 to 46 ms. No change made.

### 3.3 Schema facts (measured, scratch database)

376 tables, all with row security; 1,102 indexes; 143 policies; 2,755 functions; 245 triggers; 38 tables published to Realtime; 474
foreign keys without a supporting index (most are audit columns that are never filtered on); 1 exact duplicate index and 1 index that
was never created (both handled by migration `20270407000100`).

### 3.4 Database calls per API request (counted from code)

| Request | Before | After |
| --- | --- | --- |
| Any staff request, before the handler | 1 (`api_session`) | 1 |
| Typical read | 1 + 1 | same |
| `GET /pipeline/customers/:id` | 1 + 1 + 5 in parallel + up to 3 in a row (**up to 5 waits**) | 1 + 1 + 8 in parallel (**3 waits**) |
| Any successful write under `/pipeline/customers/*` | handler + at least 2 dispatch calls and the sends, before the answer | handler only; the dispatch runs after the answer |
| `POST /users`, any write under `/employee-requests/*`, `/accounts/finance/*` | + the mail dispatch before the answer | after the answer |
| `GET /pipeline/leads/tag-counts` (when the tag filter is opened) | one list query per tag with every column and joined detail, plus a `teams` lookup per tag | one count-only query per tag, the `teams` lookup once (batch 2). **Batch 8:** one grouped query for all the tags (`public.lead_tag_counts`, as the caller), except with a queue filter. Measured on 101,222 customers, a Department Head who sees 27,606 leads, 7 tags: about 120 ms of database time in 7 queries, against 40 to 100 ms in 1 (three runs each; warm cache; one user) |
| Payment with invoice | about 15 to 17 | unchanged (API-03) |

Tickets list in the browser (`useTickets`): 4 waits in a row (tickets → history → customers → read markers), now 2 (tickets, history
and read markers together; then customers). Marking one ticket read used to re-download up to 1,000 tickets and 5,000 history rows on
every open screen of that person; it now re-reads only the read markers. A tab that comes back to the front used to run the whole
download twice (it gets both a focus and a visibility event); it now runs once.

### 3.5 Crocodial sync (counted from code, not observed)

| | Before | After |
| --- | --- | --- |
| Real interval at the default "every 60 minutes" | about 120 minutes (inferred; confirm with block 17 of `performance_diagnostics.sql`) | 60 minutes |
| Accounts per scheduled run | one after another, creation order, 25 s budget | two at a time, oldest sync first, same budget |
| Idle run, per account | at least 6 Crocodial calls (1.2 s apart) and about 17 database calls | same per account |
| Full re-read (rewrites every row of an account) | Super Admin's Sync now **and any employee's Refresh**, when a week has passed | Sync now only |

### 3.6 The chat badge, `chat_unread_summary` (measured, scratch database)

Data: the 101,222 customers of `seed-customers.sql` plus `scripts/perf/seed-chat.sql`: 13,500 client chats (12,000 with the Relationship
Manager, 1,500 Meta verification), 20 messages each, read in part by two thirds of each department's people; 300 internal chats of 30
messages. 28 people. Called as each person through `set role authenticated`, milliseconds per call. "After": three warm runs, nothing
else running. "Before": one run each while other tests used the machine (4 cores); the Department Head alone, three runs: 72,194 to
75,582 ms.

| Who | Client chats in reach | Before | After (migration `20270412000100`) |
| --- | --- | ---: | ---: |
| Department Head (Wabastore) | 12,000 of the department, reviewed | 95,235 | 530 to 561 |
| Super Admin | all 13,500, reviewed | 36,440 | 493 to 567 |
| Team Head, Support | about 12,000 through the shared Support desk | 61,281 | 302 to 333 |
| Team Member, Support | about 12,000 through the shared Support desk | 66,448 | 380 to 414 |
| Team Head, Sales | none (only internal chats count) | 36,739 | 84 to 105 |
| Team Member, Sales | none | 38,189 | 64 to 84 |

Why: before, every client chat of the department went through `private.chat_access`, which worked out again who the caller is (role,
department and scopes, the Support desk) and who the customer's Support member and lead are, and often the whole onboarding state:
about 3 ms a chat, so even a Sales Team Member, who sees none of them, paid for all 12,000. A request signed in through PostgREST would
normally have been cancelled long before (Supabase's usual limit for a signed-in request is 8 seconds; not verified on this server).
After, the caller's facts are read once and the rule is worked out for all chats in one query; what remains is mostly counting the unread
messages (`private.chat_unread`, about 30 µs a chat). All 28 people get the same answers from both versions on this data; the suite
compares the two in `supabase/tests/chat_unread_summary_test.sql`. Live chat volume is unknown: the numbers show how the cost grows,
not what people see today.

### 3.7 AI Studio developer management at scale (measured, scratch database)

Data: `scripts/perf/seed-ai-studio.sql` on top of the test schema: 30 AI Studio people (4 Team Leads, 26 members), 20 projects of 8
people, **50,000 tasks** (85% done, 3% cancelled, the rest open over the stages) with **500,000 history rows**, 2,021 knowledge base links,
5,000 learnings. Measured with `scripts/perf/measure-ai-studio.sql`: each call made as the person (role `authenticated`, their claims),
once to warm, then the best of three, in milliseconds; the branch `claude/ai-studio-11-polish` (every AI Studio phase up to 10c),
6 December 2026. Budgets: §27 of `AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` (under 1 s per list, under 3 s per overview).

| Screen (function) | Team Member | Team Lead | Managing Director |
| --- | ---: | ---: | ---: |
| Home (`ai_studio_home`) | 9 | 12 | – |
| Deadlines | 0.4 | 0.1 | – |
| My Tasks, page 1 (`ai_studio_tasks_page('mine')`) | 251 | 317 | – |
| **Team tasks, page 1** (`ai_studio_tasks_page('team')`) | – | **15,243** | **4,185** |
| **Projects** (`ai_studio_projects_list`) | **1,172** | **1,200** | **2,283** |
| Board of a project | 94 | 156 | 203 |
| Task window (`ai_studio_task_get`) | – | 3 | 4 |
| **Overview** (`ai_studio_overview`) | – | **7,116** | 38 |
| People | – | 5 | 11 |
| Command Centre | – | – | 2,248 |
| Project view | – | – | 6 |
| Work summary, a project, 30 days | – | 19 | 28 |
| Knowledge base, first page / a search | 10 / 12 | 20 / 21 | 3 / 5 |
| Learnings, first page | 13 | 22 | 4 |
| **Global search** ("invoice" / "load guide deploy") | **4,052 / 4,013** | **7,974 / 7,636** | **2,023 / 1,997** |

Over budget, in bold: the Team Lead's team tasks, overview and search, the search for everyone, and the project list. Global search split
for the Team Lead: `private.search_ai_studio` (tasks, projects, reports; `20270221000100`) 8,857 ms, `private.search_ai_studio_knowledge`
(10c) 24 ms. **Cause, the same in each** (`DATABASE_GUIDE.md` §5): `private.ai_studio_can_see_task(t)` evaluated for every task row in the
`where`; each call runs `private.ai_studio_role()` (a read of `profiles`) and, for a Team Lead, `private.direct_lead_of(...)` again. The
fix is the set rewrite of §6 (same answers, compared with the old bodies in a test); register entry AS-14 in `ARCHITECTURE_AUDIT.md` §5.
Not measured: the live system (the department has three developers today, so none of this is felt yet).

**After AS-14** (`20270415003100`, Phase 11b). The visibility rule is worked out once per call. Measured on a fresh scratch database (every
migration in date order, then the same seed: the database above had older bodies of some functions left by re-run SQL tests, L-30), before
and after the migration, best of three, milliseconds:

| Screen (function) | Team Member | Team Lead | Managing Director |
| --- | ---: | ---: | ---: |
| My Tasks, page 1 | 288 → 18 | 304 → 12 | – |
| Team tasks, page 1 | – | 15,187 → 40 | 4,052 → 89 |
| Projects | 1,266 → 72 | 938 → 80 | 2,225 → 81 |
| Overview | – | 6,827 → 71 | 70 → 77 |
| Global search "invoice" / "load guide deploy" | 5,065 / 4,722 → 111 / 104 | 8,274 / 7,652 → 163 / 144 | 2,021 / 2,139 → 75 / 75 |
| Command Centre (not changed) | – | – | 2,432 / 2,908 (two runs) |

The old and new bodies gave the same answers there: 55 calls compared for two members, two Team Leads and the Managing Director,
including task lists of about 20,000 and 48,500 tasks. Everything is now within §27's budget. The Command Centre is closest to it (under 3 s);
it does its own counts and was not part of this change.

## 4. Performance budgets (proposed)

Targets to hold new work to. They are proposals until the live baseline of section 5 exists.

| Budget | Proposed limit | Today |
| --- | --- | --- |
| Database round trips per interactive API request (after `api_session`) | 1 for a read, 2 for a write; anything above needs a reason in the pull request | most endpoints meet it; exceptions are listed in the audit (API-02, API-03, API-05, API-06) |
| API calls on a landing screen, after the shell | at most 4 | Department Head, Team Member, Support dashboards exceed it |
| Shell calls at sign-in | at most 5 | 12 to 14 |
| Rows downloaded by one list request | at most 100 (server paging) | the browser-side ticket, task and invoice hooks read 500 to 5,000 |
| JavaScript before the landing screen is usable | at most 350 KB gzip for any role | 332 KB (Accounts) to 529 KB (Unified); it was 428 to 771 KB |
| Crocodial accounts read at the same time | 2 | 2 |
| Scheduled jobs at the same time on the database | 1 heavy job (sync, reconcile, backup) at a time | not enforced across job types |

Response-time targets from the brief (dashboard under 2 s, common read P95 under 300 ms, complex filter P95 under 800 ms, LCP 2.5 s,
INP 200 ms, CLS 0.1) cannot be judged without live measurements; see below.

## 5. Collecting the live baseline (needs the owner)

1. **Server:** on the Contabo host, `bash scripts/ops/contabo-readonly-diagnostics.sh > server-report.txt 2>&1`. Read-only; prints
   no secrets.
2. **Database:** paste `supabase/maintenance/performance_diagnostics.sql` into Studio's SQL editor one block at a time during a normal
   working hour. Read-only. Block 10 (top statements by total time) and block 17 (real Crocodial sync gaps) are the two that decide
   the next priorities.
3. **API timings:** the Worker already writes one JSON line per request with the time taken (`server/app.ts`, `API_ACCESS_LOG`).
   Cloudflare dashboard → the `ai-crm` Worker → Logs: export a working day, then P50 / P95 / P99 per route pattern.
4. **Round-trip latency Cloudflare → Contabo:** `GET /api/v1/health/database` reports how long the database took to answer one tiny
   query from the Worker. Twenty calls a few seconds apart give the floor every database call pays.
5. **Browser:** on the test site, per role, with the browser's network panel open: `localStorage.setItem('crm.apiDebug', '1')`, reload,
   open the landing screen, then `crmApiReport()` in the console (calls sent, shared and average time per route). Lighthouse (mobile
   profile) on the sign-in page and one dashboard for LCP, INP and CLS.
6. **Load test:** only against the testing environment, never production, after confirming it has its own database. A k6 script that
   signs in test accounts and replays the request mix of step 3 at 10, 25, 50, 100 and 200 concurrent users, with outbound e-mail and
   WhatsApp in test mode, while watching `vmstat` and `docker stats` on the server.
