# Capacity and load testing (Phase 8)

How many people the CRM can serve at once, what breaks first, and how to measure it on the real system. Findings refer to
`ARCHITECTURE_AUDIT.md`; the server side is in `SELF_HOSTED_SUPABASE_OPERATIONS.md`.

## 1. What exists

| Tool | What it does |
| --- | --- |
| `scripts/load/load-test.mjs` | A read-only load test. N "active employees" each open a mix of everyday read screens (the shell's calls, the lead and onboarding lists, pipeline counters, notifications, chat unread, the scope overview, Crocodial) with a pause between requests, at rising numbers of people. Reports requests per second, error rate, P50 / P95 / P99 per level and per route. Sends only GET requests. **Refuses production**: the host must be typed twice (`LOAD_ALLOW_HOST`) and any system whose `/health` says "production" is refused |
| `scripts/load/local-load.sh` | Runs the same test on one machine against the CRM's real API code, PostgREST and a scratch PostgreSQL. No network between the parts |
| `scripts/perf/seed-customers.sql`, `scripts/perf/seed-crocodial.sql` | Scale data for a scratch database: 100,000 customers, 2,000,000 Crocodial calls |

## 2. Local result (December 2026)

**What this is.** One machine (4 CPU cores, 15 GB RAM) running PostgreSQL 16, PostgREST 12, the test gateway, the API (one Node process) and
the load generator together. Data: 101,222 customers (32,207 leads), 2,000,000 Crocodial calls, 300,000 Crocodial leads, 26 test accounts
of every role shared by the simulated people. Each person pauses about 2 seconds between requests; 20 seconds per level; PostgREST with
its default pool of 10 connections; no statement time limit.

**What this is not.** The capacity of production. There is no Cloudflare → Contabo network in it, the hardware differs, there is no
Realtime, no writes and no Crocodial sync running, and the load generator shares the CPU with the system it loads. It is good for two
things: finding what breaks first as data and people grow, and comparing before and after a change.

### 2.1 Before and after the two fixes it found

| People at once | Before: requests/s, errors, P95 | After: requests/s, errors, P95 |
| ---: | --- | --- |
| 10 | 2.3/s, 1.2%, 1,992 ms | 4.7/s, 0%, 261 ms |
| 25 | 4.7/s, 0.5%, 2,838 ms | 10.7/s, 0%, 220 ms |
| 50 | 4.2/s, **28%**, 14,294 ms | 21.5/s, 0%, 231 ms |
| 100 | 7.2/s, **100%**, 10,172 ms | 42.3/s, 0%, 409 ms |
| 200 | 10.8/s, **91%**, 15,085 ms | 57.5/s, 0%, 2,546 ms |

Before, the system did not degrade gradually: from 50 people it stopped answering. Two requests were responsible, and neither had shown
up as slow on today's small data:

1. **The scope overview** (`GET /dashboard/scope-overview`, on the Team Lead and Department Head landing screens; DB-10). At 100,000
   customers one call ran for more than two minutes. Each call held one of PostgREST's ten database connections for that whole time, so a
   handful of people opening their dashboard took every connection and all other requests queued until they were refused (the 503
   answers after exactly 10 seconds are PostgREST giving up waiting for a connection).
2. **The lead list** (`GET /pipeline/customers`; API-09): 2 seconds per page at 32,000 leads.

After (migration `20270408000200` and the list change in `server/repositories/PipelineRepository.ts`): the overview takes 1 to 2.6
seconds at the same size (measured alone), and the list's page query 0.3 to 0.4 seconds under this load.

### 2.2 Where the limit is now (same machine, after)

| People at once | Pool of 10: requests/s, P50, P95 | Pool of 20: requests/s, P50, P95 |
| ---: | --- | --- |
| 10 | 4.7/s, 23 ms, 261 ms | 4.3/s, 24 ms, 219 ms |
| 25 | 10.7/s, 18 ms, 220 ms | 11.0/s, 20 ms, 184 ms |
| 50 | 21.5/s, 19 ms, 231 ms | 21.2/s, 23 ms, 242 ms |
| 100 | 42.3/s, 31 ms, 409 ms | 41.5/s, 25 ms, 266 ms |
| 200 | 57.5/s, 768 ms, 2,546 ms | 56.9/s, 901 ms, 2,051 ms |

Reading it:

- Up to 100 people the system keeps up with them: the request rate doubles when the people double and P95 stays under half a second.
- Between 100 and 200 people it saturates at about 57 requests a second. Doubling the connection pool does **not** raise that ceiling,
  so on this machine the limit is CPU, not connections. The pool of 20 only makes the tail a little shorter at 100 people.
- At 200 people, the slowest routes are the scope overview (P95 about 5 s), the lead list and the pipeline counters: the three that read
  the most rows per call. They are where further work would go (roadmap §5).
- No request failed at any level.

### 2.3 What can and cannot be concluded for production

- **Can:** with realistic volumes, the two requests above would have taken the CRM down for everybody once a few Department Heads or Team
  Leads were online together. That is fixed. The remaining shape (linear up to a knee, then CPU-bound) is what to expect on any machine.
- **Cannot:** the number of people the Contabo server sustains. Its four cores are shared with Realtime, Auth, Kong and the rest of the
  stack; every request also pays the network between Cloudflare and the server; and real people write as well as read. The real knee can
  only be found by running the same tool against the testing environment (§3). A planning assumption until then: **well below the 100
  people this dedicated local run handled comfortably**; treat 50 concurrently active people as the figure to verify first.

## 3. Running it against the testing environment

Only the testing environment (`test.amuwacorporation.com`), never production, and only after these are confirmed:

- [ ] The testing environment has its own database, Auth and secrets (`docs/TESTING_ENVIRONMENT.md`), not production's.
- [ ] Its outbound e-mail and WhatsApp are in test mode (the tool sends none, but people testing at the same time might).
- [ ] The scale data to test with is loaded there (or the run is understood to be at today's small volumes).
- [ ] Somebody watches the server while it runs: `vmstat 5` and `docker stats` on the Contabo host (the testing database lives on the same
      server as production, if that is how it is set up: then run the test outside working hours and stop at the first level that makes
      production's `health/database` slow).

```bash
# test accounts only, in a file that is not committed: [{ "email": "...", "password": "..." }, ...]  (one of each role is enough)
export LOAD_BASE_URL=https://test.amuwacorporation.com/api/v1
export LOAD_ALLOW_HOST=test.amuwacorporation.com
export LOAD_SUPABASE_URL=<the TESTING Supabase address>
export LOAD_SUPABASE_ANON_KEY=<its anon key>
export LOAD_ACCOUNTS_FILE=./load-accounts.json
export LOAD_LEVELS=10,25,50          # start low; add 100 and 200 only if 50 is healthy
export LOAD_SECONDS=60
export LOAD_OUT=./load-result.json
node scripts/load/load-test.mjs
```

The per-person rate limit (`RATE_LIMIT_USER_PER_MIN`) applies: many simulated people share a few accounts, so either provide enough test
accounts (about one per ten people) or raise that limit on the testing Worker for the run. A level that shows many 429 answers is
measuring the rate limit, not the system.

Three passes give the capacity statement:

1. **Normal browsing**: as above.
2. **During a Crocodial sync**: press *Sync now* on a connection while a level runs.
3. **During a backup**: start the Database backup workflow by hand while a level runs.

Sustainable capacity = the highest level at which P95 stays under 800 ms, the error rate under 1%, and on the server CPU stays under
70% with no swap activity, in all three passes.

## 4. What the load test does not cover

Writes (saving a lead, recording a payment), Realtime (every change is checked against every subscription: the cost that grows with
people online), file uploads, sign-in itself, and the browser's own work. A second mix with writes belongs in a later version and must
only ever run where outbound messages are in test mode.
