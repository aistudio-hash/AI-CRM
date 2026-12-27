# Architecture audit (December 2026)

The Phase 0 and Phase 1 result of the architecture, performance and security initiative: how the CRM is really built today, what is
sound and should stay, and a prioritised register of what to improve. Measurements are in `PERFORMANCE_BASELINE.md`, the plan in
`OPTIMISATION_ROADMAP.md`, the server side in `SELF_HOSTED_SUPABASE_OPERATIONS.md`, and what has been done so far in
`IMPLEMENTATION_PROGRESS.md`.

**How to read the evidence.** Every statement is marked by where it comes from:

- **Code**: read in the repository at the commit this branch started from (`staging`, 5 Dec 2026).
- **Scratch database**: a local PostgreSQL 16 built from all 357 migrations, with the test suite's fixtures. Reproducible.
- **Inferred**: follows from the code but was not observed running.
- **Not verified**: needs the live system. The live CRM, the test site, `supabase.amuwacorporation.com` and the Contabo server were
  **not reachable** from where this audit ran, so nothing in this document is a production measurement.

## 1. Phase 0: what was verified first

| Check | Result |
| --- | --- |
| Repository | `aistudio-hash/AI-CRM` (not the old `shreya-amuwa` one) |
| Work branch | `claude/inspiring-ride-1gmlrb`, started from the latest `staging` as `AGENTS.md` requires (the brief suggested `feature/architecture-performance-security-optimisation`; the session's assigned branch was used instead) |
| Uncommitted work | none; the tree was clean |
| Ongoing work | `staging` was 9 commits ahead of `main` (colour themes, light and dark mode); nothing else in flight |
| Release path | pull request into `staging` → test.amuwacorporation.com → the owner releases to `main` → crm.amuwacorporation.com |
| Migrations | 357 files, applied by hand in the SQL editor; latest on `staging` and `main`: `20270406000300` |
| Baseline tests | the full database suite passed on the untouched code. The unit suite had failing checks **before any change** (`no_hardcoded_secrets`, `no_native_dialogs`, `notification_category` confirmed on a clean tree; `ai_studio`, `sales_role_dashboards`, `issue_routing`, `performance_sidebar` are in files this branch does not touch); see TEST-01 |
| Production and staging isolation | by configuration they are separate Workers (`ai-crm`, `ai-crm-staging`) with separate secrets and, per `docs/TESTING_ENVIRONMENT.md`, a separate database. **Not verified** against the live settings |

## 2. Verified technology stack

| Part | What the repository shows |
| --- | --- |
| Frontend | React 18.3, Vite 5.4, Tailwind 3.4, TypeScript 5.5. A single-page app with a hand-written router (`src/utils/router.ts`). **No TanStack Query or other data library**: a typed API client (`src/lib/api/client.ts`) and per-screen hooks |
| API | Hono 4.13, one app (`server/app.ts`) with about 1,050 routes in `server/routes.ts`, layered route → controller → service (Zod) → repository (one database call) |
| Hosting | One Cloudflare Worker serves the static assets and the API (`wrangler.jsonc`, `worker/entry.ts`), with three cron triggers. `api/` and `vercel.json` are a legacy Vercel path still in the tree |
| Database access | `@supabase/supabase-js` 2.117 over HTTPS to PostgREST. **There are no direct PostgreSQL connections from the Worker**, so Cloudflare Hyperdrive has nothing to speed up (it pools TCP connections to Postgres; this app never opens one) |
| Database | PostgreSQL behind self-hosted Supabase. 376 tables, 1,102 indexes, 143 row-security policies, 1,361 public and 1,394 private functions, 245 triggers, 38 tables published to Realtime (scratch database) |
| Auth | Supabase Auth (GoTrue). The browser signs in directly; the API verifies every request in the database |
| Files | Cloudflare R2 (Supabase Storage as a fallback driver), signed short-lived links |
| Other | Sentry, Tesseract (OCR, loaded on demand), pdf-lib, JSZip, Zod 3 |

## 3. Current architecture

```mermaid
flowchart LR
  subgraph Browser
    SPA[React SPA]
  end
  subgraph Cloudflare
    W[Worker ai-crm: static assets + Hono API]
    CR[Cron: every 5 min, 03:30 and 05:00 UTC]
    R2[(R2 files)]
  end
  subgraph Contabo[Contabo VPS: 4 vCPU, 8 GB]
    RP[Reverse proxy / TLS]
    K[Kong gateway]
    PR[PostgREST]
    GT[Auth GoTrue]
    RT[Realtime]
    PG[(PostgreSQL)]
  end
  CD[Crocodial API]
  SPA -- "1. /api/v1/* with the user's token" --> W
  SPA -- "2. sign-in, token refresh" --> RP
  SPA -- "3. websocket: live changes" --> RP
  SPA -- "4. direct table reads (tickets, tasks, invoices, legacy leads)" --> RP
  W -- "api_session + 1..n RPC, as the user" --> RP
  CR --> W
  W -- "sync, as service role" --> RP
  W --> CD
  W --> R2
  RP --> K --> PR --> PG
  K --> GT --> PG
  K --> RT --> PG
```

**One API request, end to end (code):**

1. The browser calls `/api/v1/...` with `Authorization: Bearer <Supabase access token>`.
2. The Worker runs the middleware chain (`server/app.ts:85-137`): request id, access log, security headers, CORS, body limit, and a
   per-address flood limit that is a Cloudflare binding, not a database call.
3. `authenticateRequest` makes **one** call to `public.api_session` with the caller's own token (`server/auth/authenticate.ts:107`).
   PostgREST verifies the token's signature and expiry; the function returns the profile, the account status, the active department
   scope and the rate-limit result. A busy database is answered "busy, try again", never retried three more times.
4. The handler makes its own database calls, as the caller, so row security applies to everything.
5. Each of those calls is a separate HTTPS round trip Cloudflare → Contabo. **This is the dominant cost of the design**: the number of
   round trips per request matters more than the milliseconds any single query takes.

**How the browser gets data (code).** Three different paths exist side by side:

| Path | Used by | Properties |
| --- | --- | --- |
| The API client | most screens | identical GETs in flight share one call; only the service catalogue is cached (60 s); no cancellation, no timeout, no retry |
| Direct Supabase reads from the browser | tickets, work tasks, support invoices, the team-member store, legacy `crm_leads` | bypass the API client's de-duplication; several read up to 1,000 to 5,000 rows with `select('*')` and re-read everything on a live change |
| Realtime | lists that stay live | well engineered: shared channels, 0.4 to 2 s random delay, nothing while the tab is hidden (`src/lib/realtimeShared.ts`) |

## 4. Strengths to keep

These were checked and should not be redesigned:

- **The database is the security boundary.** Every one of the 376 tables has row security on; no policy is `using (true)`; none of the
  1,563 `security definer` functions lacks a `search_path`; signed-out visitors can execute exactly three functions and hold no table
  privilege (scratch database). All API data access uses the caller's own token.
- **`api_session`**: sign-in check, profile, department scope and rate limit in one round trip, with a fail-fast path when the
  database is busy.
- **Thin layering** with one database call per repository method, and a 20-second deadline on every user query.
- **Crocodial**: every external table is keyed by (connection, external id), so two Admin accounts cannot overwrite each other;
  page-batched upserts that skip unchanged rows; resumable checkpoints; per-account failure isolation; no browsing path calls Crocodial
  live; every screen shows when the data was last synced.
- **Claim-and-lease queues** for every dispatcher, so overlapping cron runs do not double-send.
- **Shared, paced Realtime channels** and top-level lazy loading of each role's dashboard.
- **Uploads** verified from the stored object (size and signature), private buckets, 120-second download links.
- **An unusually large test suite** (about 290 SQL test files, about 150 unit tests, API and Worker end-to-end tests), including
  equivalence tests that prove a faster function returns what the old one did.

## 5. Issue register

Priority: **P0** critical security, data integrity or continuity risk; **P1** major performance, reliability or scalability problem;
**P2** important efficiency or maintainability improvement; **P3** optional. Status: **Fixed** (on this branch, with tests),
**Proposed** (designed, not built), **Needs you** (an action or approval only the owner can give).

Two P0 items were found after the first audit: OPS-04 (no CI job and no nightly backup has been allowed to run: an account billing
problem) and DB-10 (the scope overview, fixed). SEC-01 and SEC-02 would be P0 **if** the live configuration is what the code allows;
that could not be checked from here.

### 5.1 Security

| ID | Pri | Finding | Evidence | Proposed solution | Status |
| --- | --- | --- | --- | --- | --- |
| SEC-01 | P1 (P0 if live) | A Google Apps Script returns every row of the lead sheet to any GET and appends any POST, with no secret; its deployment address ships in the JavaScript every visitor downloads before signing in | `google-apps-script/Code.gs:25-37, 85-97` (and the identical root `Code.gs`); the address in `src/components/departments/wabastore/WabastorePanel.tsx:253, 2304, 2341` | Check whether the deployment is live. If so: require a shared secret in `doGet` / `doPost`, redeploy under a new deployment id, remove the address from `src/` and let the server fetch the sheet | **Needs you** |
| SEC-02 | P1 (P0 if unset) | The lead webhook accepts anonymous posts when `WEBHOOK_SECRET` is not set: it warns, then inserts into `crm_leads` with the service role | `server/webhooks/leadIngest.ts:112-127, 155`; routed at `worker/index.ts:88-90` | Confirm the secret is set on both Workers; then make the handler refuse (503) when it is not, as every other internal endpoint does. Not changed here: refusing would stop inbound leads on a deployment that has no secret yet | **Fixed in code** (batch 4): with no `WEBHOOK_SECRET` the webhook answers 503; `WEBHOOK_ALLOW_UNSIGNED=true` is the deliberate opt-out. **Still needs you:** make sure the secret is set on both Workers before this reaches them, or inbound leads stop |
| SEC-03 | P1 | A third-party key (Wabastore AI Calling) and an n8n forward token are in git history; no record of rotation | commit `32eda7ba` (30 Sep 2026): `WabastorePanel.tsx`, `vite.config.ts`; removed from the tree in `3922ff82`. Values not reproduced here | Rotate both at the provider. Rewriting history is not needed once they are rotated. No service-role key, private key or payment key was found in history | **Needs you** |
| SEC-04 | P1 | Sign-out left the previous person's lead list (names, phone numbers) in the browser's storage and in memory; the next person on a shared computer saw it | `src/context/AuthContext.tsx` (logout), `src/context/LeadStoreContext.tsx:272, 352` | Forget it on sign-out | **Fixed** (`src/lib/leadCache.ts`, test `lead_cache`) |
| SEC-05 | P2 | Google Calendar connect: the signed state names only the profile, and the callback carries no CRM session, so a staff member can send their own consent link to a colleague and receive the colleague's calendar | `server/meetings/google.ts:66-87`, `server/app.ts:440-443`, `server/meetings/connect.ts:16-27` | Finish the exchange through an authenticated route that requires the state's profile to be the caller | **Fixed** (batch 4): the sign-in is tied to the browser that started it (a random value in an HttpOnly cookie sent only to Google's return address; the link carries its hash). Unit-tested; not tested against Google itself |
| SEC-06 | P2 | `zod` 3 has a high-severity advisory (memory exhaustion validating oversized collections); `hono`, `@hono/node-server`, `nodemailer` have moderate ones | `npm audit --omit=dev`: 1 high, 3 moderate, 0 critical. Partly mitigated by the 1 MB / 4 MB body limits (`server/app.ts:68-69`) | `npm audit fix` for the moderates; plan the `zod` major upgrade as its own change with the full suite | **Partly fixed** (batch 4): `hono`, `@hono/node-server`, `nodemailer` and `minimatch` updated within their version ranges (lockfile only). `zod` (high) remains: its fix is a major upgrade |
| SEC-07 | P3 | Password change needs no current password and does not end other sessions | `server/services/UserService.ts:197-201`, `server/clientRoutes.ts:41-54` | Require the current password (or a recovery session) and sign other sessions out | Proposed, and narrower than first written: `/me/password` is the step after an e-mailed link (there is no current password to ask for there). The right check is that the session came from a recovery link or is recent; that needs the token's sign-in method and a decision on how old a session may be |
| SEC-08 | P3 | `/health` is public and returns the database host, whether the service key is present and raw database error text | `server/health.ts:30-39` | Return only a status publicly; details behind the dispatch secret | **Partly fixed** (batch 4): the raw database error text is no longer returned (the code only; the text goes to the log). The other fields stay because the go-live runbook and `scripts/cf-smoke.mjs` read them, and the database host is public anyway (it is in the browser bundle) |
| SEC-09 | P3 | Per-user limits for client and candidate routes are in memory, which is per isolate on Workers, so they barely limit | `server/clientRoutes.ts:123`, `server/app.ts:613` | Use the shared (database) store, as staff routes do | Not planned for now: the shared store costs one more database round trip on every client request, and the per-address flood limit already runs at Cloudflare. Revisit if client traffic is abused |
| SEC-10 | P3 | Web-push subscription endpoints accept any `https://` address (a blind server-side POST) | `server/app.ts:541-559`, `server/automations/webPush.ts:130-140` | Allow only the known push services' hosts | Not planned for now: an allow-list of push services risks silently breaking reminders on a browser whose push host is not on it, for a request whose body is encrypted and whose answer is never shown. Revisit if abuse is seen |
| SEC-11 | P3 | CSP is strict for scripts but wide elsewhere (`connect-src https: wss:`, `img-src https:`, `style-src 'unsafe-inline'`) | `worker/securityHeaders.ts:8` | Narrow `connect-src` to the CRM, Supabase, Sentry and R2 hosts after a report-only period | Proposed |
| SEC-12 | P3 | The Crocodial client follows redirects with the Authorization header | `server/crocodial/client.ts` | `redirect: 'error'` | Proposed; needs a check that Crocodial never answers with a redirect in normal use, because refusing redirects would then stop the sync |
| SEC-13 | P2 | Nothing kept the three whole-schema properties true (row security on every table, no open policy, every privileged function pins its `search_path`): a future migration could break one unnoticed | catalog checks on the scratch database | A guard test that fails by name | **Fixed** (batch 4: `supabase/tests/schema_security_guard_test.sql`) |
| SEC-14 | P2 | A Department Head can set the **call** target of another department's team or Telecaller: `public.tc_target_set` checks the department id of the request first and looks the department up from the team or person only when none was sent | `20270312000300_telecaller_performance.sql` (`v_check := coalesce(v_dept, ...)`); reproduced on a scratch database (Dec 2026): refused without `departmentId`, written with the caller's own `departmentId` sent along | Look the department up from the team or person for those scopes, as `sales_motivation_demo_target_set` does, and test the refusal | Open |

Checked and found sound: authentication (nothing decoded locally before verification, suspended users refused in the API and in the
database), all 92 service-role call sites (a database check as the caller comes first, or the function re-checks the actor), every
secret-protected endpoint except SEC-02 (constant-time compare, fails closed), CORS (exact allow-list), SSRF (`server/net/safeFetch.ts`;
the Crocodial base address is a constant), file handling, injection (PostgREST filters escaped, no raw SQL, no `dangerouslySetInnerHTML`),
error leakage (generic messages; stack traces only in logs).

### 5.2 API and backend

| ID | Pri | Finding | Evidence | Proposed solution | Status |
| --- | --- | --- | --- | --- | --- |
| API-01 | P1 | After every successful write under `/pipeline/customers/*` the answer waited for the e-mail and WhatsApp dispatch (at least two more database calls, plus sending, with 8 s + 6 s budgets). The same for welcome e-mails and finance e-mails | `server/app.ts:153-190` (before) | Send after the answer with the helper that already existed (`afterResponse`, Worker `waitUntil`) | **Fixed** |
| API-02 | P1 | `GET /pipeline/leads/tag-counts` fans out into up to 60 parallel list queries with `count: 'exact'`, each with its own `teams` lookup when a department and division are set | `server/services/PipelineService.ts:156-162`, `server/repositories/PipelineRepository.ts:299-306` | One function that groups by tag, applying the same filters once. Needs a careful equivalence test because the list has about 25 filters | **Fixed** (batch 8, `20270410000100`: one grouped query, `public.lead_tag_counts`, run as the caller, so row security decides as for the list; the queue filters, and a database before the migration, still count tag by tag. Equivalence: 130 persona and filter combinations compared with the list's own totals in `api_integration.test.ts`) |
| API-03 | P1 | Recording or verifying a payment with an invoice makes about 15 to 17 sequential database calls; the customer detail is read two or three times and the overview twice | `server/controllers/index.ts:17-26, 786-794`, `server/services/GeneratedInvoiceService.ts:244-320` | Pass the detail already read down the chain; have the payment function return the overview. Financial path: change only with the payment suites and Accounts' sign-off | Proposed (approval) |
| API-04 | P2 | `GET /pipeline/customers/:id` read three more things one after another after its parallel batch | `server/services/PipelineService.ts:173-191` (before) | Put them in the same batch | **Fixed** |
| API-05 | P2 | 34 pipeline mutations call the write function and then read the row again | pattern across `server/services/PipelineService.ts:263-923` | Have each function return the row. Do it function by function when one is touched anyway | Proposed |
| API-06 | P2 | True N+1 loops: customer import (up to 500 sequential inserts), existing-customer import (per new login: create, record, event, link, mail), `UserService.create` (10 to 15 calls, the same team looked up three times) | `server/services/CustomerService.ts:60-63`, `CustomerImportService.ts:179-219`, `UserService.ts:79-192` | Batch functions; these are rare admin actions, so low priority | Proposed |
| API-07 | P2 | The service-role and anon clients, and R2 `HEAD` / range `GET` / `DELETE`, have no timeout (user clients have 20 s) | `server/db/supabase.ts:47, 64`, `server/storage/R2Driver.ts:54, 67, 116` | Give them the same `fetchWithTimeout` | **Fixed** (batch 2: the server's own clients have a deadline, 60 s for the service role and 20 s for token checks; batch 6: R2 `HEAD`, range `GET` and `DELETE` have 20 s) |
| API-08 | P3 | No error reporter on the Worker (Sentry is wired for the Vercel path only); a floating promise in `PipelineService.ts:630` | `server/monitoring.ts:6` | Register a Worker reporter; pass the promise to `waitUntil` | Proposed |
| API-09 | P1 | The lead / customer list (`GET /pipeline/customers`) fetched the owner, creator, services and onboarding row of **every** matching customer before sorting and keeping one page: 2.2 s per page at 32,000 leads (one request; PostgREST places the joined details before the limit) | load test and the captured SQL, `docs/architecture/CAPACITY_AND_LOAD_TESTING.md` | Choose the page by id first (filters, order, range, exact total), then read the details of the page's rows | **Fixed** (batch 4, `server/repositories/PipelineRepository.ts`; one more round trip per list, about twenty times less database work at that size) |
| API-10 | P3 | A `text/plain` attachment can never finish uploading: chat, ticket and employee-issue attachments accept `text/plain`, but the server's content check (`matchesSignature`) has no case for it and answers "does not match", so the upload is discarded at completion (open question, found while building AI Studio Phase 5c, December 2026; not reproduced on a deployed system) | `server/storage/signature.ts` (no `text/plain` case); `20261108000100_chat.sql:964`, `20261111000100_ticket_attachments.sql:98` accept it | Either check `text/plain` like `text/csv` (UTF-8, no NUL byte) in `matchesSignature` and `looksLike`, or stop offering it; then AI Studio evidence could take text logs | Open |

### 5.3 Database

| ID | Pri | Finding | Evidence | Proposed solution | Status |
| --- | --- | --- | --- | --- | --- |
| DB-01 | P2 | An index meant for "a lead's calls, newest first" was never created: two later migrations used `create index if not exists` with the name of an index that already existed. One exact duplicate index exists | `supabase/migrations/20270115000300:28`, `20270304000100:39`, `20270322000100:19`; catalog comparison on the scratch database | New migration | **Fixed** (migration `20270407000100`) |
| DB-02 | P1 | The Crocodial calls list joined every call of the period to its lead, link, customer and tag before counting, sorting and taking 20 rows, and the planner read the whole call table to do it | `croc_calls_search` in `20270402000100`; measured in `PERFORMANCE_BASELINE.md` §3 | Count and sort the calls on their own through the per-person index; look the lead up for the page only | **Fixed** (migration `20270407000200`, equivalence test) |
| DB-03 | P2 | Leads list filters and sorts on computed columns (`crocodial_status`, `crocodial_connection`, `crocodial_branch`, `last_call_at`) that are per-row functions and cannot be indexed, with an exact count | `server/repositories/PipelineRepository.ts:63, 299, 318-321` | Copy connection, branch and status onto `crocodial_crm_lead_links` (kept by the reconcile that already writes it) and filter through `exists` | Proposed |
| DB-04 | P2 | `croc_sync_status` (Super Admin page) calls `private.croc_person_at()` once per call row, twice over each connection's whole call table | `20270115000200:334-343` | Join the mappings set-based, or compute on demand | **Fixed** (migration `20270408000100`, equivalence test): 102 s → 2.2 s on 2,000,000 calls. Re-rated P1: at about 150,000 calls the page would have passed the 8-second limit and stopped working |
| DB-05 | P2 | Customer search (`ilike '%text%'`) cannot use the trigram index under row security; 0.2 to 0.5 s at 100,000 customers | `docs/PERFORMANCE_AUDIT.md` §4.1 (still true) | A search function that applies the access rule itself | Proposed |
| DB-06 | P3 | 474 foreign keys have no supporting index. Most are "who did it" columns that are never filtered on; indexing them all would only slow writes | catalog query on the scratch database | Index only those `pg_stat_statements` shows scanning (`supabase/maintenance/performance_diagnostics.sql` block 12) | Needs production statistics |
| DB-07 | P3 | Three index pairs differ only in the sort direction of the last column from a unique constraint's index (`chat_messages`, `customer_documents`, `hr_letter_templates`). `docs/DATABASE_COST_AUDIT.md` called two of them exact duplicates; they are not | catalog (`indoption`) | Leave alone unless statistics show zero scans | No action |
| DB-08 | P3 | Append-only tables have no retention or archive plan (`audit_logs`, `notifications`, `chat_messages`, Crocodial calls) | schema | Decide per table; see `OPTIMISATION_ROADMAP.md` §6 | Needs you |
| DB-09 | P2 | `chat_unread_summary` (every sign-in and every chat event, for everybody) checks access with a function per client conversation of the department, and for heads per client conversation of the company | `20261230000500` and the function's current body. Measured in batch 9 on a scratch database with 13,500 client chats (`scripts/perf/seed-chat.sql`): about 3 ms per chat, 72 s per call for a Department Head | The access rule has to become set-based (who is the member, lead, verifier or group member of which customer), with an equivalence test. Evaluating "is anything unread" first does **not** help: unread is per person, so a conversation somebody never opened is always unread for them | **Fixed** (batch 9, `20270412000100`: the caller's facts read once per call, the customer's Support member, lead and verifier from one join with the onboarding records, `meta_done` asked only inside the onboarding journey. Every role under 0.6 s on the same data, same answers: `chat_unread_summary_test.sql` compares with the old body, which still asks `private.chat_access`, for every person of the departments with chats, with the shared desk on and off. Not changed: the lists `chat_my_clients` (DB-11) and `chat_review_list` (access per chat)) |
| DB-10 | **P0 at scale** | The scope overview on the Team Lead and Department Head landing screens (`dashboard_scope_overview`) asked "my role", "my department" and "is this person mine" once per customer row, ten times over. At 100,000 customers one call ran over two minutes (92 s for a single pass as Department Head). A request is cancelled at 8 s, so by proportion it fails from a few thousand customers; and because each call holds a database connection, a handful of heads online together made **every** screen queue and fail (the local load test collapsed at 50 people) | load test, `CAPACITY_AND_LOAD_TESTING.md` §2 | Ask the per-person questions once per call; decide the scope once per overview | **Fixed** (batch 4: migration `20270408000200`, equivalence test). Over 120 s → 2.1 s (Department Head), 1.1 s (Team Lead), 6.2 → 2.6 s (Super Admin) |
| DB-11 | **P1 at scale** | The staff list of client chats (`chat_my_clients`, opened from the chat screen by Support people) asks `private.support_member_of`, `support_lead_of` and `meta_done` for every onboarding and active customer of the department, whether or not it has a chat, then `private.chat_unread` for each one kept | the function's current body (`20261209000200` and later). Measured in batch 9 on the scratch database (64,414 such customers in the department, `seed-chat.sql`): 155 s for a Support Team Member and 167 s for a Support Team Head, one run each with other tests running | The method of batch 9: work out the Support member and lead for all the customers in one join (as `chat_unread_summary` now does), ask `meta_done` only inside the onboarding journey; an equivalence test against the old body. `chat_review_list` (access per chat) to be measured with it | Proposed |

### 5.4 Crocodial

| ID | Pri | Finding | Evidence | Proposed solution | Status |
| --- | --- | --- | --- | --- | --- |
| CROC-01 | P1 | With the default hourly setting, the sync most likely ran every **two** hours: the "due" check used the same 60 minutes as the tick, and a run stamps its connection a few seconds after the tick, so the next tick found it "not due yet" | `croc_sync_due` (`20270307000100:895`), `server/crocodial/sync.ts:192` (before), `worker/index.ts:137-165`; reproduced in `crocodial_sync_order_test.sql`. Confirm on production with block 17 of `performance_diagnostics.sql` | Ask for the setting less half a tick | **Fixed** |
| CROC-02 | P1 | Five accounts were read one after another, in creation order, inside one 25-second budget; the last accounts were the ones cut off (inferred: at least 6 Crocodial calls with a 1.2 s gap plus about 17 database calls per idle account) | `server/crocodial/sync.ts:196-262` (before) | Read two accounts at a time (each has its own token), oldest sync first | **Fixed** (code + migration `20270407000100`) |
| CROC-03 | P1 | Any mapped employee's **Refresh** could start the weekly full re-read, which rewrites every lead, call, follow-up and remark of the account during working hours; the documentation says only the Super Admin's Sync now does | `server/crocodial/sync.ts:251-252` (before), `server/services/CrocodialService.ts:182`, `croc_sync_store` full-run branch | A Refresh never asks for the full re-read | **Fixed** |
| CROC-04 | P2 | Once lead import is on, held links (not enabled, unmapped assignee, out of scope, pending) are re-picked every 30 minutes and updated unconditionally, up to 50 batches of 200 per account per run; each batch also scans the account's leads twice | `20270304000100:488, 505-508`, `20270306000100:211` | Re-pick a hold only when its mapping or link configuration changed; compute the pending count once per run | Proposed; needs production facts first: it only matters where lead import is switched on and many links are held (block 13 of the SQL diagnostics shows the dead rows on `crocodial_crm_lead_links`), and the holds wait for several different things, so the re-check rule must be designed per hold status |
| CROC-05 | P2 | A partial pull resumes at a page number on a later run with the same `updated_since`; if Crocodial's order shifted in between, rows can be skipped, and after a full pull skipped rows are marked missing | `server/crocodial/sync.ts:144, 150-152`, `20270115000200:281-290` (inferred) | Restart incremental pulls from page 1 (cheap: unchanged rows are not rewritten); mark missing only when a full pull finished in one run | **Fixed differently** (batch 7): a resumed pull re-reads the last page it stored (`resumePage` in `server/crocodial/sync.ts`), which covers a shift of up to 500 rows whatever the list order. The proposed fix was rejected: a top-up of more than 10 pages restarted from page 1 every run would never finish, and a full read of a large account does not fit one run, so it would never mark anything missing |
| CROC-06 | P3 | A 429 sleeps 60 s inside `waitUntil` regardless of the deadline; the lease has no owner token; the directory rewrites every employee and branch row each run; statuses are stored in raw case but filtered lower-cased; a person who moved division shows old calls to the new head | `server/crocodial/client.ts:150-153`, `20270304000100:181`, `20270328000100:82-93`, `PipelineRepository.ts:318`, `20270117000200:92-100` | Individually small; fix when the area is next touched. The last one is a visibility question: confirm the intended rule first | **Partly fixed** (batch 7): a 429 is no longer waited out past the run's deadline; the status case is fixed and was a real bug: a status with a capital letter, offered by the filter, matched no lead and no call (reproduced; `20270409000100` and `PipelineRepository.ts`). Not changed: the lease owner token (needs a migration for a race not seen), the directory rewrite (about a hundred rows per account per run), the division move (owner's rule) |

Identity and isolation were checked and are sound: the connection is part of every key; attribution is only through an approved
mapping that holds department, division and branch; a Crocodial user id cannot be mapped on two connections; Wabastar and Wabastore
are different department rows matched by id; Crocodial roles are never read. One gap: mappings created before migration
`20270331000100` were not re-checked against the "mapped elsewhere" rule.

### 5.5 Frontend

| ID | Pri | Finding | Evidence | Proposed solution | Status |
| --- | --- | --- | --- | --- | --- |
| FE-01 | P1 | Ticket, task and invoice hooks download whole tables from the browser (up to 1,000 tickets + 5,000 updates), re-read everything on any change, and are mounted separately in many places (`useTickets` 13, `useWorkTasks` 21 call sites) with no shared copy | `src/lib/support.ts:537-588`, `src/lib/workTasks.ts:289-331`; worst users `HeadOverview.tsx:49`, `TeamLeaderDashboard.tsx:400-405`, `SupportMemberDashboard.tsx:91-93` | Step 1 (done): `useTickets` reads in two waves instead of four, runs one load at a time, and re-reads only the read markers when one ticket is marked read. Step 2: one shared store per tab. Step 3: count endpoints for the dashboards that only need numbers | **Mostly fixed** (batch 2: ticket and task lists of one tab share one download when they ask together; count endpoints for dashboards remain) |
| FE-02 | P1 | No code splitting inside role dashboards: every staff user downloads about 307 KB gzip for the shell, and the dashboard comes on top: about 428 KB gzip in total for a Telecaller, 718 KB for a Department Head, 771 KB for a Sales Head. JSZip (97 KB) is statically imported by upload and export pages and lands in almost every dashboard | build measurement in `PERFORMANCE_BASELINE.md` §2; `src/lib/xlsxReader.ts:1` | Lazy-load pages inside each dashboard and import JSZip on first use | **Mostly fixed** (batch 2 and 3: seven dashboards load menu pages on demand, JSZip on first use; the Team Member and Team Lead dashboards followed in batch 6 (Team Lead 665 → 499 KB, Team Member 519 → 480 KB gzip); the 307 KB shell remains. The shell's shared chunk is mostly the validation library, icons and the API layer, used on every screen, so splitting it needs a different approach) |
| FE-03 | P2 | About 12 to 14 API calls, one direct read and three live channels fire at every staff sign-in before any dashboard call; the legacy lead store loads the latest 100 `crm_leads` for everybody though 12 files use it | `PERFORMANCE_BASELINE.md` §2.3; `src/context/LeadStoreContext.tsx:486-541`, `src/App.tsx:845` | A boot endpoint that returns the shell's small facts in one call; mount the lead store only where it is used | **Partly fixed**; the single boot call is **not planned**: the browser already sends the sign-in requests side by side over one connection, so merging them would save database work (one sign-in check instead of twelve) but not waiting time, and would make the fast parts of the screen wait for the slowest one |
| FE-04 | P2 | The API client has no cancellation, timeout or retry, and six list screens could show an older answer over a newer one | `src/lib/api/client.ts:97`; screens listed in `IMPLEMENTATION_PROGRESS.md` | A small "latest request" guard (done for four screens); then `AbortSignal` support in the client | **Partly fixed** |
| FE-05 | P3 | One search box asked on every keystroke; several screens reload on both `focus` and `visibilitychange`; two polling timers do not stop in a hidden tab | `EmployeeReviews.tsx:94`, `DemoDayPanel.tsx:25`, `ResearchWorkspacePage.tsx:195` | Debounce (done for the reviews screen); a shared "tab came back" helper | **Partly fixed** |
| FE-06 | P3 | Lists rendered whole with no paging: the legacy leads tables and the HR directory | `LeadsTable.tsx:184`, `AllLeadsView.tsx:328`, `HRDepartmentPanel.tsx:1050` | Server paging where the data is server-side; a "show more" slice otherwise | Proposed |

### 5.6 Operations and tests

| ID | Pri | Finding | Evidence | Proposed solution | Status |
| --- | --- | --- | --- | --- | --- |
| OPS-01 | P1 | The actual server configuration, container list, PostgreSQL settings, connection pool, firewall and backup state are unknown: nothing in the repository describes the deployed Contabo server, and it was not reachable | `docs/SELF_HOSTING_SUPABASE.md` is a plan written for a different size (6 vCPU, 12 GB) | Run the two read-only diagnostics (`scripts/ops/contabo-readonly-diagnostics.sh`, `supabase/maintenance/performance_diagnostics.sql`) and send the results | **Needs you** |
| OPS-02 | P1 | Backups: a nightly logical dump to R2 exists as a GitHub Action, but whether its secrets point at the self-hosted database, and whether a restore was ever rehearsed, is not verified. Contabo snapshots are not a database backup | `.github/workflows/db-backup.yml` | See `SELF_HOSTED_SUPABASE_OPERATIONS.md` §6 | **Needs you. Now measured (6 Dec 2026): the workflow has never taken a backup.** All 39 runs since 27 Oct lasted 16 s or less and skipped the dump, encrypt and upload steps because its secrets are not set, yet each reports "success". Whether any other backup exists is unknown |
| OPS-03 | P2 | Three older documents still describe Vercel and managed Supabase as current | `docs/SCALING_AND_COST.md`, `docs/PERFORMANCE_AUDIT.md`, `docs/DATABASE_COST_AUDIT.md` | Left as dated records; `docs/architecture/` is the current picture | No action |
| OPS-04 | **P0** | **No GitHub Actions job has run** on recent pull requests or on `staging`: every job is refused before it starts with "recent account payments have failed or your spending limit needs to be increased". CI has therefore not checked batches 2 and 3, and the **nightly database backup workflow is refused the same way**, so there may be no recent backup at all | check-run annotations of pull requests #413 and #414 and of `staging` (5 Dec 2026) | Fix the billing or spending limit of the GitHub account or organisation (Settings → Billing & plans); then re-run CI and run "Database backup" by hand and check the bucket | **Needs you, today.** Cause and a way out that keeps the repository private: `CI_AND_TESTING_ARCHITECTURE.md` (an estimated 7,000 minutes in November against an allowance of the order of 2,000; proposal: a self-hosted runner for `ci.yml`). `ci.yml` is ready for the runner since 6 Dec 2026 (variable `CI_RUNS_ON`); the runner is not installed |
| TEST-01 | P2 | The unit suite fails on `staging` before any change: `no_hardcoded_secrets` (a token-shaped literal in `src/dashboard-preview/runtime/demoSupabase.ts:180`), `no_native_dialogs` (`server/repositories/InternshipRepository.ts:28`, `server/services/InternshipService.ts:52`), `notification_category` (two daily-report types without a category), and checks in `ai_studio`, `sales_role_dashboards`, `issue_routing`, `performance_sidebar` | clean-tree run on 5 Dec 2026 | Separate small fixes by whoever owns those areas; not touched here to keep this change focused | **Fixed** (batch 6: twelve tests in all, four more than first counted; see `docs/engineering/ENGINEERING_LEARNINGS.md` L-22) |
| TEST-02 | P2 | The database suite takes about 25 minutes locally and 17 to 35 minutes in CI, depending on the runner (the job's limit was raised from 35 to 50 minutes in December 2026) | `.github/workflows/ci.yml` comment | Split `run.sh` into parallel jobs that each build their own database | **Fixed** (batch 3: the API and Worker suites run in their own job beside the database suite) |
| TEST-03 | P2 | `npm run test:unit` is not run by CI at all (`.github/workflows/ci.yml` has build, database and API jobs only), which is how the eight failing checks of TEST-01 stayed on `staging` unnoticed | `.github/workflows/ci.yml` | Fix the eight checks (TEST-01), then add a unit job. Adding it before they are fixed would turn every pull request red | **Fixed** (batch 6: job "Unit and browser tests"; it fails if a browser test is skipped. Not yet seen running on GitHub while OPS-04 lasts) |
| TEST-04 | P3 | `ui_task_reports_performance` (the AI Studio daily report check) passes during the Indian day and fails after 18:30 UTC, when the date in India is already the next day: it fails the same way on untouched `staging` code | runs on 5 Dec 2026 before and after 18:30 UTC | Make the test (or the code's idea of "today") use one clock, as `supabase/tests/run.sh` already does for the SQL suites with `PGTZ` | **Fixed** (batch 6: the harness uses `officeToday()`; the product was right) |
| AS-14 | P2 | AI Studio at 50,000 tasks: the Team Lead's team task list takes 15 s, the overview 7 s, global search 2 to 8 s for every AI Studio person, the project list 1 to 2 s | `PERFORMANCE_BASELINE.md` §3.7 (measured 6 Dec 2026, scratch database) | Replace the per-row `private.ai_studio_can_see_task(t)` in those `where` clauses with the same rule as a set computed once (`DATABASE_GUIDE.md` §5, §6) | **Fixed** in `20270415003100` (Phase 11b): 15 s → 40 ms, 7 s → 71 ms, search 75 to 163 ms, projects under 100 ms; same answers (`ai_studio_task_visibility_fast_test.sql`) |
