# Fewer subscriptions and fewer calls (Query Performance findings, 2026-11-30)

Supabase *Query Performance* showed the database was not short of power (cache hit rate 99.9%, CPU 5%, 23 of 60 connections) but spent its time on:

| What | Share | Cause |
| --- | --- | --- |
| `wal->>… as type, … as schema…` (role `supabase_admin`) | about 30% of query time | Supabase Realtime itself: every database change is checked against every subscription |
| `candidates as (select pub.schemaname… from pg_publication_tables…)` (`supabase_admin`) | 337–795 calls | a new Realtime subscription is set up (screens opening and closing their own channels) |
| `api_session(p_buckets)` | 1,017 calls, about 16% | one sign-in call per API request (token, profile, rate limit): it simply counts the API requests |
| `escalate_overdue_tickets()` | a few calls, up to 1.5 s | a **write** called by the browser on every reload of the tickets list |
| `pg_timezone_names`, "Recursively get base types", `pg_constraint…` | about 10% | the API reloading its schema cache after migrations, and the Supabase dashboard itself: not the app |

## What changed (code only, no migration)

1. **`src/lib/realtimeShared.ts` keeps a channel 30 seconds after its last listener leaves.** Moving between screens used to close the channel and open a new one
   (a new subscription for the database each time). The next screen that listens to the same tables now takes over the open channel and cancels the countdown.
2. **Four places that opened a channel of their own use the shared one:** the approvals badge (`usePendingApprovalsCount`, which also re-subscribed every time the profile object
   changed), the requests screen (`EmployeeRequestsPanel`, same table: now one subscription for both), the HR directory (`HRDepartmentPanel`) and the field visits store.
   They now also get the shared pacing (0.4–2 s random delay, nothing while the tab is hidden). `supabase/tests/realtime_channels_guard.test.ts` fails if a screen opens a channel
   of its own for a plain table again; the places that keep their own (chat thread and list, member workspace, lead store, notification bell, client dashboard) are listed there with the reason.
3. **`escalate_overdue_tickets` is asked by a tab at most once per 5 minutes** (`src/lib/support.ts`). The database already runs it every 5 minutes (the Worker cron and `pg_cron`);
   the browser call only exists for a screen that opens exactly at a deadline.
4. **See how many calls a screen makes.** In the browser: `localStorage.setItem('crm.apiDebug', '1')`, reload, use the screen, then run `crmApiReport()` in the console.
   It lists every API path (ids grouped), how many calls went to the server (`sent`), how many were answered by an identical call already in flight (`shared`) and the average time.
   Nothing is recorded unless the flag is on. Each API call costs one `api_session`, so fewer calls per screen is the cheapest speed-up.

## What was left alone, and why

* **`api_session`** is not a bug and is not cached: it also returns the active department and the account status, so a cached answer could keep a suspended user in or show the wrong department.
* **Caching `chat_unread_summary`, `work_reports_context`, `customer_pipeline_counts`:** each is about 40 calls (4% of requests); a cache would hide a new message from the unread badge. They are slow per call
  (about 150 ms, up to 2 s), so the fix is in the SQL (for example `chat_unread_summary` runs the expensive `chat_access` for every client conversation of the department, even those with nothing unread).
  That needs a migration and is a separate change.
* **Schema reloads and dashboard queries** are not the app. They repeat after migrations; avoid running several migrations one by one in quick succession.

## Tests

`realtime_shared.test.ts` (28 checks: the keep-alive, reuse by the next screen, one countdown at a time, closing when nobody comes back), `realtime_channels_guard.test.ts` (7),
`api_client_cache.test.ts` (17, including the call counter).
