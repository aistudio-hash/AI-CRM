# Sales Automation API

A read-only, server-to-server feed of Sales leads for the external Sales Automation system. Migration
`20270518000100_sales_automation_api.sql`; code in `server/salesAutomation/`, `server/services/SalesAutomationService.ts`,
`server/controllers/salesAutomation.ts`; tests `supabase/tests/sales_automation_api_test.sql`, `sales_automation_unit.test.ts` and the
"Sales Automation API" block of `api_integration.test.ts`.

*Status of statements:* **verified** = seen in a test run on a scratch database; **decision** = chosen on purpose; **limit** = known and accepted.

> **Lead upload (write).** A key can also add leads from a Google Sheet once the Managing Director allows it for that key: see [SALES_LEADS_SHEETS_UPLOAD.md](SALES_LEADS_SHEETS_UPLOAD.md). Every other endpoint below is read only.

## 1. At a glance

| | |
| --- | --- |
| Base URL | live CRM `https://crm.amuwacorporation.com/api/v1/sales-automation`; testing environment `https://test.amuwacorporation.com/api/v1/sales-automation` |
| Authentication | `Authorization: Bearer sak_<43 characters>` (an integration key). No cookies, no CRM login. |
| Access | **Read only** (`GET`). Nothing the caller sends can change the CRM. |
| Scope | The Sales departments the Managing Director ticked for that integration, nothing else. |
| Format | JSON, UTC-offset timestamps (ISO 8601), UUID ids. |
| Rate limit | Per integration (default 120 requests a minute, 10 to 1200), plus a per-address flood limit. |

## 2. Who sees what (a lead, the hierarchy, history)

* A **lead** is a `customers` row at any lifecycle stage (`LEAD`, `POTENTIAL`, `ONBOARDING`, `CUSTOMER`, `LOST`). No second lead or employee table
  exists: the feed reads the CRM's own rows and its own hierarchy.
* Only leads **owned by a member or Team Lead of a Sales team** of one of the integration's departments are returned. A Support-owned
  customer in the same department is never returned (Support mapping is not Sales ownership). A lead outside the list is answered `404`, exactly as
  an id that does not exist, so ids cannot be probed.
* **Hierarchy:** Managing Director → CEO → Sales department → Department Head → Team Lead → Team member, resolved with the CRM's existing
  functions (`transfer_ceo_for`, `transfer_head_for`, `direct_lead_of`): one CEO may cover several departments, a department has several
  Sales teams, a Team Lead is their own lead. The names are read at the time of the request.
* **Ownership is the CURRENT owner** (`ownership`). The CRM derives the team and department from the owner's current placement.
  **`acquisition`** is fixed at creation and never changes on reassignment: the original Sales department and the person who acquired the lead
  (this is what revenue attribution uses; the feed changes none of it). `GET /leads/:id` adds `ownership_history`: the creation and each
  reassignment, from the audit log.
* The employee's **e-mail is `null`** unless the Managing Director switched "share employee e-mail" on for that integration. Passwords, PINs,
  tokens and other personal data are not in any answer (tests check the text of every answer).

## 3. Credentials (set up by the Managing Director)

Only the **Managing Director** manages integrations (database-enforced; CEOs and Department Heads are refused).

**On the screen:** sign in as the Managing Director, then *Management > Automations > Sales API*. *New integration* takes a name, the Sales departments
to share (only departments with a Sales team are offered; at least one), the requests a minute, whether employees' e-mail addresses are shared, and an optional
expiry day. The key appears **once**, with a Copy button; the card afterwards shows only its last four characters. Each card also has *Edit*, *New key* (the old
key stops at once), *Requests* (the recent requests) and *Disable / Enable*. Browser test: `supabase/tests/ui_sales_automation.test.mjs`.

**Without the screen**, the same through the API, signed in as the Managing Director:

```bash
# create: the key is in the answer ONCE; only its SHA-256 hash is stored
curl -s -X POST https://crm.amuwacorporation.com/api/v1/sales-automation/integrations \
  -H "Authorization: Bearer $CRM_ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Sales Automation","departmentIds":["<department id>"],"rateLimitPerMinute":120,"shareEmployeeEmail":false}'
```

| Call | Purpose |
| --- | --- |
| `GET /sales-automation/integrations` | list (name, status, departments, key hint, last used; never the key or its hash) |
| `POST /sales-automation/integrations` | create: `name`, `departmentIds` (1 to 50, each must have a Sales team), `rateLimitPerMinute`, `shareEmployeeEmail`, `expiresAt` |
| `PATCH /sales-automation/integrations/:id` | change `name`, `status` (`ACTIVE`/`DISABLED`: stops the key at once), `departmentIds`, `rateLimitPerMinute`, `shareEmployeeEmail`, `expiresAt` (`null` clears it) |
| `POST /sales-automation/integrations/:id/rotate-key` | new key (shown once); the old key stops at once |
| `GET /sales-automation/integrations/:id/audit?limit=50` | the integration's recent requests |

Store the key in the external system's secret store (an environment secret, never in code, a repository or a chat). If it leaks: rotate it.
There is **no "all departments"** option: a new integration must name its departments; narrowing the list narrows the feed at once.
The server's own database key (service role) never leaves the CRM server; the external system never receives it.

## 4. Requests, answers, errors

Every request sends `Authorization: Bearer <key>` and (optionally) `Accept: application/json`. Success:

```json
{ "success": true, "message": "Leads retrieved successfully.", "data": [ ... ],
  "pagination": { "page": 1, "limit": 50, "total": 120, "has_more": true } }
```

Failure: `{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "..." } }`.

| HTTP | `error.code` | When |
| --- | --- | --- |
| 401 | `UNAUTHENTICATED` | no key, a malformed key, an unknown, disabled, expired or rotated key (one message for all: nothing is revealed) |
| 403 | `FORBIDDEN` | a `department_id` outside the integration's list |
| 404 | `NOT_FOUND` | a lead that does not exist **or** is outside the integration's scope |
| 422 | `VALIDATION_ERROR` | an unknown or repeated parameter, a bad id, date, enum, range or cursor, a limit above the maximum |
| 429 | `RATE_LIMITED` | over the limit; `Retry-After` (seconds) says when to retry |
| 503 | `SERVICE_UNAVAILABLE` | the migration has not been run yet, or the database is busy |

Every answer carries `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` and `X-Request-Id` (quote it when asking for support). No CORS
headers are sent: the API is for servers, not browsers.

## 5. Endpoints

All paths are under the base URL. Parameters that are not listed are **refused** (`422`), so a typo never widens a result.

### A. `GET /leads`: all leads in scope

Pagination: `page` (default 1), `limit` (default 50, **max 100**). Oldest first by creation date (`created_at`, `id`), which never changes, so
editing a lead never moves it between pages. Filters (all optional, all combine with AND, every one only narrows):

`department_id`, `department_name` (exact, case-insensitive), `ceo_id`, `employee_id`, `team_id`, `team_lead_id` (the Team Lead and their
direct members), `lead_status` (`NEW`, `CONTACTED`, `INTERESTED`, `READY_TO_BUY`), `lifecycle_stage` (`LEAD`, `POTENTIAL`, `ONBOARDING`,
`CUSTOMER`, `LOST`), `lead_source`, `created_from`, `created_to`, `updated_since`, `follow_up_from`, `follow_up_to` (the NEXT follow-up date),
`search` (name, company, e-mail, phone digits; text, never SQL).

Dates: `YYYY-MM-DD` (that day, UTC; a `*_to` date alone runs to the end of that day) or a full ISO 8601 time with a zone (`2026-05-01T09:30:00+05:30`).

```bash
curl -s "https://crm.amuwacorporation.com/api/v1/sales-automation/leads?department_id=<id>&lead_status=NEW&created_from=2026-05-01&limit=100&page=1" \
  -H "Authorization: Bearer $SALES_AUTOMATION_KEY"
```

One lead (`data[0]`; `GET /leads/:leadId` adds `activities` (latest 50) and `ownership_history`):

```json
{
  "lead_id": "b87e5c1f-59e6-49fe-97df-4791e62a079c", "lead_code": "CUS-05001", "lead_name": "Lead One", "company_name": "Acme Traders",
  "email": "one@example.com", "phone": "+919000000001", "alternate_phone": "+919000000011", "location": "Pune", "city": "Pune",
  "lead_source": "Website", "lead_category": "Retail", "lead_status": "NEW", "lifecycle_stage": "LEAD",
  "created_at": "2026-12-17T10:00:50+05:30", "updated_at": "2026-12-17T11:00:50+05:30", "deleted": false,
  "ownership": {
    "employee_id": "f3523dd1-...", "employee_name": "SAO m1", "employee_email": null, "employee_designation": null, "employee_role": "SALES_EXECUTIVE", "employee_status": "ACTIVE",
    "team_id": "a972c222-...", "team_name": "Sales One", "team_lead_id": "4d586b2b-...", "team_lead_name": "SAO tl1",
    "department_id": "052bf536-...", "department_name": "SAO Alpha", "department_head_id": "19a6b085-...", "department_head_name": "SAO dha",
    "ceo_id": "4ab28449-...", "ceo_name": "SAO ceo"
  },
  "acquisition": { "division": "SALES", "department_id": "052bf536-...", "department_name": "SAO Alpha", "acquired_by_id": "f3523dd1-...", "acquired_by_name": "SAO m1" },
  "follow_up": {
    "next_follow_up_at": "2026-12-19T11:00:50+05:30", "last_follow_up_at": "2026-12-17T07:00:50+05:30", "status": "SCHEDULED", "remarks": null, "last_outcome": "INTERESTED",
    "count": 1, "next_action": { "type": "FOLLOW_UP", "at": "2026-12-19T11:00:50+05:30", "note": null }, "priority": "HOT", "call_status": null
  },
  "activity_summary": {
    "calls_made": 0, "calls_connected": 0, "meetings_scheduled": 0, "demonstrations_scheduled": 0, "demonstrations_completed": 0,
    "emails_sent": 0, "whatsapp_messages_sent": 0, "notes": 2, "last_note": "Sent the price list", "last_note_at": "2026-12-17T10:00:50+05:30", "last_activity_at": "2026-12-17T11:00:50+05:30"
  }
}
```

`employee_role` is one of `MANAGING_DIRECTOR`, `CEO`, `DEPARTMENT_HEAD`, `TEAM_LEAD`, `TELECALLER`, `BUSINESS_ASSOCIATE`, `SALES_EXECUTIVE`.
`follow_up.status` is `OVERDUE`, `SCHEDULED`, `COMPLETED` or `NONE`; `priority` is the lead temperature (`HOT`/`WARM`/`COLD`) or `null`.
**Nothing is invented:** a value the CRM does not hold is `null`, a count with nothing behind it is `0`, a list is `[]`. Calls come from Crocodial
call records; meetings and demonstrations from `meetings` / `ba_demos`; e-mails and WhatsApp messages count only those actually sent (a test
send is not counted); notes from the lead's conversation.

### B. `GET /leads/:leadId`

The lead above plus `activities` and `ownership_history` (`CREATED` and `REASSIGNED` events with who and when, and the previous owner).
`404` for an unknown lead or one outside the integration's scope.

### C. `GET /leads/sync`: new and changed leads since the last sync

See §6. Parameters: `cursor`, `limit` (default 100, **max 500**), `updated_since` (the first call only) and the same filters as `/leads`.

### D. `GET /departments`

The integration's Sales departments. No parameters. Each: `department_id`, `department_name`, `slug`, `ceo_id` / `ceo_name`,
`department_head_id` / `department_head_name`, `lead_count`, and `teams[]` (`team_id`, `team_name`, `members`, `lead_count`, `team_leads[]`).

### E. `GET /employees`

The people of the integration's Sales teams (members and Team Leads), plus each department's Sales Department Head and CEO. Parameters:
`department_id`, `team_id`, `search` (name), `include_inactive` (`true`/`false`, default `false`), `page`, `limit` (max 100). Each: `employee_id`,
`employee_name`, `employee_email` (usually `null`), `designation`, `role`, `status`, `team_id`, `team_name`, `team_lead_id`, `team_lead_name`,
`department_id`, `department_name`, `joined_at`.

### F. `GET /leads/:leadId/activities`

Newest first. Parameters: `type` (`NOTE`, `CRM_EVENT`, `CALL`, `MEETING`, `DEMONSTRATION`, `EMAIL`, `WHATSAPP`, `FOLLOW_UP`), `page`, `limit` (max 100).
Each item: `activity_id`, `type`, `subtype`, `occurred_at`, `note`, `owner` (`employee_id`, `employee_name`, or `null`) and a small `detail`.
E-mail addresses and phone numbers of the people contacted are **not** included.

## 6. Incremental sync (cursor, no duplicates, no misses)

The feed is ordered by the **server's** `updated_at` (set by the database on every write, never by a client) and the lead id as a tie-breaker.

```bash
# first run: everything (or everything since a date)
curl -s "$BASE/leads/sync?limit=500" -H "Authorization: Bearer $KEY"                     # or ...&updated_since=2026-05-01
# every following call: the cursor of the previous answer, unchanged
curl -s "$BASE/leads/sync?limit=500&cursor=$NEXT_CURSOR" -H "Authorization: Bearer $KEY"
```

```json
{ "success": true, "message": "Lead changes retrieved successfully.",
  "data": { "items": [ { "...": "a lead, as in /leads" } ],
            "deleted": [ { "lead_id": "…", "deleted_at": "2026-12-17T10:00:00+05:30", "department_id": "…" } ] },
  "sync": { "next_cursor": "eyJ1Ij…", "has_more": false, "server_time": "…", "settled_until": "…", "count": 1, "deleted_count": 0 } }
```

Rules the client follows: **store `next_cursor` after every page** and send it back unchanged (it is opaque; a damaged one is refused with `422`
instead of restarting the feed); **keep calling while `has_more` is `true`**; when it is `false`, wait (for example 1 to 5 minutes) and call again with the
last cursor. **Upsert by `lead_id`**: delivery is at-least-once (a lead edited again appears again; the newest copy wins).

Why nothing is missed or doubled (**verified**):

* The position is `(updated_at, id)` (keyset), not a page number, so rows added or edited while you page do not shift anything; a lead edited
  mid-sync is returned again after the cursor with its new values.
* A change is served only once it is older than a **10-second settling window** (`settled_until`). A row written by a transaction that was still
  open when the page was read could otherwise commit with an older time and be skipped. When the feed is exhausted the cursor moves to the settled
  horizon, never past it.
* Leads that **change owner out of the integration's departments** stop appearing; leads that move **in** appear (their `updated_at` changed).
* The first call with `updated_since` starts the feed there; afterwards only the cursor counts.

**Deleted and archived leads (decision).** The CRM hard-deletes a customer (there is no soft archive; `LOST` is a lifecycle stage and arrives as a
normal update with `lifecycle_stage: "LOST"`). A deletion is announced once in `data.deleted` as a **tombstone** (`lead_id`, `deleted_at`,
`department_id`) read from the audit log, which cannot be edited or erased; the cursor carries the position in that feed too. Remove the lead from your
side when you receive it. Filters do not apply to tombstones, except that `department_id` narrows them. A lead that was never in scope is never announced.

## 7. Audit, limits and abuse protection

* **Every request is logged** in `sales_automation_audit` (integration, endpoint, number of rows returned, request id, caller address, the **names** of the
  filters used, never their values, never a key). Failed attempts (401, 403, 429) are also written to the CRM's security log. The Managing Director reads
  an integration's trail with `GET /sales-automation/integrations/:id/audit`.
* **Rate limits:** a flood limit per address before any key work (600 a minute), 30 refused keys per address per 5 minutes, then the integration's own limit.
* **Keys:** 256 random bits, only the SHA-256 hash stored; shown once; `last_used_at` recorded; may expire; disabled or rotated at once.
* **Row-level security** stays on for every table. The feed's tables have no policy and no grant: they are reachable only through the functions
  (`security definer`, pinned `search_path`), and the data functions are granted to the server's service role alone (the browser and the CRM's signed-in
  users cannot call them; **tested**).
* The deployment works **before** the migration is run (the routes answer `503`) and the migration works with the old code.

## 8. Performance (measured on a scratch PostgreSQL 16, 200,000 customers, 5 owners, this machine shared with other work)

| Request | Time |
| --- | --- |
| `/leads` page 1 (100 rows) | 123 ms |
| `/leads` page 1000 (offset 99,900) | 217 ms |
| by employee / by department + status + dates / by CEO / by Team Lead | 108 / 94 / 118 / 110 ms |
| search by name / by phone digits | 50 / 86 ms |
| `/leads/sync` page of 500 | 82 ms on average over 400 pages (all 200,000 leads in 33 s) |
| sync with nothing new | 53 ms |
| one lead; departments; employees | 69; 97; 10 ms |

Every page is one set-based query (no query per lead). The sync keyset uses the new index `customers_updated_at_id_idx (updated_at, id)` (an
index-only scan: 0.7 ms for 501 rows). **Limit:** the list is ordered by creation date; with a **filter on one owner whose leads are very many** the
database walks that owner's index and filters by department (288 ms for an owner with 40,000 leads); for large exports use `/leads/sync`, which is
built for it. The timings are from a scratch database, not the production server (4 vCPU, 8 GB, shared): treat them as relative, and re-measure after the migration is run.

## 9. Webhooks (evaluated, not built: decision)

Polling works on its own and is the only delivery path. A webhook (the CRM calling the external system on a change) was **not** built because:
(1) the CRM has no outbound-event queue; a reliable webhook needs retries, a dead-letter list, ordering and a signing-secret store, which is a new
service (ADR 0003: no new infrastructure without a measured problem); (2) a webhook that fires from a database trigger or a request would add a network
call to every lead write, on a small shared server; (3) it cannot be tested safely here (a test must never call a real external system). If a
push is wanted later, the cursor design already gives it a safe base: a small scheduled job can read `/leads/sync` positions and POST a signed
"something changed, call sync" ping, with polling as the source of truth.

## 10. Rollout

1. The owner runs `supabase/migrations/20270518000100_sales_automation_api.sql` in the Supabase SQL editor (safe to run twice; additive only: three tables, an index, functions).
2. The Managing Director creates an integration (§3) and gives the key and the base URL to the Sales Automation team over a secure channel.
3. Check: `curl -s -H "Authorization: Bearer $KEY" $BASE/departments` returns the ticked departments; then `GET /leads?limit=1`.
4. Test the whole flow on `test.amuwacorporation.com` (its own database, test mode) before the live CRM.

## 11. Known limits

* Hard deletes are announced only from the audit log: a deletion older than the audit retention is not.
* Delivery is at-least-once, never exactly once.
* `LOST` is never set by a CRM function today; the stage is accepted as a filter and returned if a person sets it.
* A lead's activities are read from the CRM's tables (calls from Crocodial records, WhatsApp from the CRM's own dispatch log). Activity that happens in
  another system, or that the CRM has no record of, cannot appear.
* The 10-second settling window means a change is visible to the feed about 10 seconds after it is saved.
