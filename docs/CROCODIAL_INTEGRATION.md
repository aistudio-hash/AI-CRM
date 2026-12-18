# Crocodial integration (read-only connector)

Crocodial (`app.crocodial.app`) is the calling CRM the Sales staff use to call and follow up leads. This integration reads its Outbound API into the
AI-CRM, so each employee and their managers can see that work next to their CRM work.

- **Design:** `docs/superpowers/specs/2026-11-19-crocodial-integration-design.md`
- **API guide:** Crocodial's *Outbound API* guide (Setup → Outbound API)

It is delivered in parts:

| Part | What | Status |
| --- | --- | --- |
| 1 | Configuration and identity (rollout, connections, department links, approved employee mappings, Super Admin page, connection test) | pull request #246 |
| 2 | Read-only sync of leads, call logs, follow-ups and remarks (rate-limited, paged, checkpointed, reconciled) | pull request #247 |
| 3 | "My Crocodial Activity" on the employee's own dashboard | pull request #249 |
| 4 | Team Lead / Department Head / Operations Head / Super Admin pilot views | this pull request |

## Pilot: M Pillar Sales, two people

- **Rollout.** The migration allows exactly one department and function: **M Pillar · Sales**. No other department can be linked until the Super Admin allows it (rollout).
- **Accounts.** The live check on 2026-11-19 found **one** Crocodial account, "M pillar corporation", with branch 121 and 5 users. One connection (one token) serves the pilot. Its users are:
  - Supriya Mpillar (Crocodial id 371);
  - sachin (4138);
  - Vanshika (4193);
  - snehal (4194);
  - prachii (4195).
- **Only approved people are switched on.** Only the people the Super Admin maps and approves count. The pilot is Sachin and Supriya. The other three are never shown or counted unless they are approved later.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Allow a department + function (rollout) | Managing Director (Super Admin); allowed automatically when a CEO links a department they run | Crocodial Integration > 1. Rollout |
| Add a connection (one Crocodial account) | Managing Director; a CEO for departments they run | > 2. Connections |
| Put the token on the server, or paste the key on the page | Whoever deploys (server setting, MD only); the MD or the CEO (stored key) | the server's environment (see below), or the connection's key field |
| Test the connection (reads the user and branch lists only) | Managing Director; the CEO who manages it | > Test connection |
| Link the connection to a department's Sales; switch it on | Managing Director; the CEO who manages it, for departments they run | > 3. Departments |
| Map a Crocodial user to one CRM employee, check, approve or revoke | Managing Director; the CEO who manages it | > 4. People |

The database enforces each step (`croc_*` functions in `20270115000100_crocodial_integration.sql`, and who manages a connection in
`20270307000100_crocodial_ceo_connections.sql`): the Managing Director configures every connection; a CEO configures, for their own
departments, only the connections whose linked departments they ALL run (see "CEOs connect their own departments" below). Plain Department
Heads and everyone else get `FORBIDDEN`.

**When a person's activity counts.** All of these must hold at the time of the activity:
1. the connection is on;
2. its link to the person's department + Sales is on;
3. the rollout allows that department;
4. the person's mapping is approved and in effect;
5. the person is active.

**Mapping rules.**
- Switching a department on switches nobody on.
- A mapping is only possible for an active member of that department's Sales (team division SALES, or that department's Sales head).
- One Crocodial user maps to one person, and one person to one Crocodial user, per account.
- Revoking ends the mapping: activity before the end stays the person's, nothing after it does. The CRM profile, role and team are never changed.

## Who sees a person's Crocodial activity

| Viewer | Sees |
| --- | --- |
| The person | Their own only. |
| Team Lead | Only the people they lead (`private.led_by`), not another Team Lead's people in the same team. |
| Department Head / Operations Head | People in departments + Sales their scope covers (`private.scopes_of`). Support-only heads and other departments see nothing. |
| Super Admin | Everything, plus configuration. (A CEO also configures the connections they manage: see "CEOs connect their own departments".) |
| Anyone else / no login | Nothing. |

This is `private.croc_can_view(profile, department, division)`. The screens in parts 3 and 4 read only through functions that call it.

## The token (environment secret)

1. **Create the token.** In Crocodial, go to **Setup → Outbound API**, create a token, and keep **Allow changes OFF**. The CRM only reads.
2. **Put it on EVERY server that runs the CRM.** Add it under a name starting with `CROCODIAL_TOKEN_`, for example `CROCODIAL_TOKEN_RESHMA`,
   as a **Secret** (a runtime secret, not a build variable):
   - Cloudflare: Workers & Pages → the CRM Worker (`ai-crm`) → **Settings → Variables and Secrets** → Add → type **Secret**. Saving deploys it.
   - Vercel (only while a Vercel deployment still runs): Project → Settings → Environment Variables (Production), then redeploy.
   Paste only the token: no quotes, no spaces, no word `Bearer`. A value shaped otherwise is reported as "format invalid" and not used.
3. **Name it in the CRM.** In the CRM, add the connection with **that name**. The CRM stores only the name. The value never reaches the browser,
   the database, the logs or the repository.
4. **If the token is ever exposed** (pasted into a chat, an e-mail or a ticket): regenerate it in Crocodial, which ends the old one immediately,
   and update the server setting.

## Connection health (migration `20270204000100_crocodial_scoped_refresh.sql`)

Super Admin → Crocodial Integration → **Connection health** answers "why does it say the token is missing?" without showing the token:

- **Which server answered the page**: Cloudflare / Vercel / Node.js, its environment (`CRM_ENVIRONMENT` in `wrangler.jsonc`, `VERCEL_ENV` on
  Vercel), its deployment (the Worker's `CF_VERSION_METADATA` binding; the Vercel commit) and its address.
- **Credential detected / format valid** on that server (yes / no only), the expected setting name, the last test, the last successful API
  response, the last complete sync, and the latest error.
- **Every server's report** (`crocodial_runtime_reports`): each server records what it sees whenever it shows this page, tests or syncs.
- **The current category**, worst first: secret missing from this server's runtime · secret present but its format is invalid · Crocodial
  returned 401 (token refused) · 403 (API access turned off) · rate-limited · network timeout · connected. Data read earlier stays on the
  dashboards and is labelled as not current when the connection is broken now. An old "missing" status written by a server without the token
  is labelled as old once this server has the token (Test connection clears it).

**Why it can say "Token setting missing on the server" while the secret is set.** Verified: in the Workers runtime itself (workerd,
`nodejs_compat`, this Worker's compatibility date) a secret named `CROCODIAL_TOKEN_RESHMA` IS visible to the CRM code, at start-up and per
request, so the lookup code is not the cause. What decides is WHICH server answers, and both messages come from a server's own settings:
- the "(not set on the server)" badge is checked live by the server that answered the page: if it says No, that server has no runtime secret
  of exactly that name (for example the page is still served by a Vercel deployment, or the secret was saved as a build variable or on
  another Worker);
- the red "The server has no ... setting" line is the status last WRITTEN to the connection, by whichever server last tested or synced it.
  Every server that receives `/internal/automations/dispatch` also runs the Crocodial sync, so a second deployment without the token (Vercel's
  own cron, or a pg_cron / uptime job still calling the Vercel address) overwrote a working connection's status.
Fixed here:
- a server without the token records that (for itself) and leaves the connection alone while another server reported a valid token in the
  last 6 hours; only when no server has it is the connection marked, naming the server ("This server (Vercel, production) has no ...");
- the token is looked up in `process.env` and, on the Worker, also in its own bindings (`useRuntimeBindings`, `worker/entry.ts`);
- the Super Admin page shows each server's answer, so the server without the secret is named.
If Connection health shows **this page** answered by a server with "Credential detected: No", that server really has no secret of that
exact name: add it there (step 2 above). If it shows another server without it, set the same secret there or stop that deployment receiving
the scheduled calls (on Vercel: `VERCEL_CRON_PAUSED=true`; remove any pg_cron job that still calls the Vercel address).

## Refresh on every Sales dashboard (same migration)

One account-level read per Crocodial connection serves everybody; "Refresh" only asks for that read sooner. Each person then sees only what
they could already see (`private.croc_can_view`, unchanged): refreshing never widens access.

| Who | Buttons | What the scope covers |
|---|---|---|
| Team Member / Telecaller / Business Associate | **Refresh My Data** (My Crocodial Activity) | their own approved mapping |
| Team Lead | **Refresh My Team**, plus Refresh My Data when mapped | the connected people they directly lead (`private.led_by`, same team) |
| Department Head | **Refresh Department** (a choice when they cover several), plus Refresh My Data | connected Sales people of the departments their Sales scope covers (`private.scopes_of`) |
| Operations Head | **Refresh Selected Department**, **Refresh My Departments**, plus Refresh My Data | connected Sales people of their assigned departments (`operations_head_departments`); a Support-only assignment covers nobody |
| Super Admin | **Refresh Selected Department**, **Refresh All Departments** (Crocodial Activity); Sync now (Integration page) | everyone |

- **The browser sends a scope only** (`SELF`, `TEAM`, `DEPARTMENT` + a department id, `ALL`). The database (`croc_refresh_request`) works out the
  people and connections from the signed-in account; a department id is only a selector and must pass the same check. A person id, a
  Crocodial user id or a connection id is never accepted. Suspended accounts, revoked mappings, a paused rollout or a switched-off link stop it.
- **Coalescing:** per connection, a read that is running, or asked for in the last minute (by anyone, including Sync now), is joined; one
  completed in the last 2 minutes is not repeated; the same person repeating the same request within 30 seconds gets the same request back.
  Ten people clicking at once start one read. Started reads run after the answer is sent (Worker `waitUntil`), within Crocodial's 60 requests a
  minute; a large read continues on the scheduled run (`croc_sync_due` includes a pending refresh). No new queue service is used.
- **Status** (`croc_refresh_status`, the requester or the Super Admin only): Refresh queued · Syncing · Up to date · Partially synced ·
  Sync failed · Rate limited · Token missing · Token invalid · Data unavailable. "Up to date" is shown only after the read finished.
  Employees see "the connection needs the administrator" for a token problem, never details.
- **Who has which button** (`croc_refresh_capabilities`): counts come from approved mappings only; no Crocodial user, account or connection
  detail is returned. A person in a department where Crocodial is on, but without a mapping, sees "Your Crocodial account is not connected to
  Amuwa CRM. Contact your administrator." (or "waiting for administrator approval" / "switched off"); elsewhere nothing is shown.
- **Audit:** every request is `CROCODIAL_REFRESH_REQUESTED` (scope, people, connections, outcome). Mapping history, "Count all past
  activity" dates and earlier attributions are never touched by a refresh.
- **API:** `GET /api/v1/crocodial/refresh-capabilities`, `POST /api/v1/crocodial/refresh` (`{ scope, departmentId? }`),
  `GET /api/v1/crocodial/refresh/:id`, and (Super Admin) `GET /api/v1/crocodial/connection-health`.

## Sales CEO access and "Sync" buttons (migration `20270303000100_sales_ceo_lead_assignment.sql`)

The buttons are now called **Sync**: Sync My Data, Sync My Team (Team Lead), Sync Department Data (Department Head), Sync Selected Department and
Sync All My Departments (CEO; the Super Admin's is Sync All Departments). The rules above are unchanged; this only fixes when the menu shows.

- **Before:** the dashboards showed the Crocodial menu only when today's team figures had a connected person, and `rollout` looked at the
  person's home department only. A CEO whose home department is not M Pillar, or whose people were not mapped yet, lost the whole menu, and a
  failed request hid it too.
- **Now:** `croc_refresh_capabilities` also returns `eligible` and `enabledDepartments` (the Sales departments with Crocodial switched on that
  the caller covers through their home, team, Department Head scopes or CEO departments). The menu (`useCrocodialNav`) shows for a manager
  whenever `eligible` is true, even with nobody connected and without a mapping of their own; it is reloaded when the active department
  changes. A failed request keeps a manager's menu, and the page shows the error and Try again. An empty overview says which departments have
  Crocodial on and that the employees' accounts still need approval.
- **CEO menu:** "Crocodial Overview" (all their Sales departments, a department choice, team and employee drill-down, Sync buttons); a
  Department Head's entry is "Department Crocodial Activity". "My Crocodial Activity" / "My Crocodial Leads" appear only with a mapping.
- **A Support-only CEO** covers no Sales department: no menu, and a refresh is refused ("Nobody you oversee here is connected").

## Leads in the CRM pipeline (migration `20270304000100_crocodial_crm_lead_links.sql`)

Leads assigned in Crocodial can become ordinary CRM leads of the right person. This is controlled per department and starts **Off**.

**Flow:**
1. A CEO or Department Head assigns a lead in Crocodial.
2. The scheduled sync (or anyone's "Sync") reads it.
3. `assigned_to.id` and the connection give the **approved mapping**: `connection_id` + external user id, never a name. The same id on another account is another person.
4. Reconciliation (`croc_reconcile`) then finds or creates the CRM lead.
5. The owner sees it in their pipeline. The Department Head, CEO and Super Admin see it through the usual lead rules.
6. Later Crocodial changes update the same linked record.

**Switch per department** (Super Admin → Crocodial Integration → a connection → *Leads in the CRM pipeline*):
- **Off:** nothing is linked.
- **Preview:** every lead gets a planned outcome. No CRM record is changed.
- **Import:** leads are created and linked.

Review the preview before importing. Historical leads are imported only after that review.

**Matching and holds.** The database works these out; one link per (connection, external lead).

| Case | Result |
|---|---|
| No CRM record with the same phone (last 10 digits) or e-mail **in the same department** | A new lead, owned by the mapped person, source "Crocodial", activity "Imported from Crocodial" |
| One such record, still a lead, same owner | Linked (no copy) |
| One such record, a lead of another owner | **Owner conflict**: held for a decision |
| One such record past the lead stage (onboarding, customer…) | **Protected**: linked for reference, never changed or downgraded |
| Several such records | **Ambiguous**: held, candidates listed |
| Assignee without an approved mapping | **Unmapped assignee**: held, never given to someone else |
| Mapped person inactive or outside the department's Sales | **Out of scope**: held |

**Sources of truth.**
- Crocodial decides the external status, assignee, calls, follow-ups and remarks.
- The CRM keeps payments, invoices, Accounts-verified values, onboarding, services, incentives, portal access and its own assignments.

**What is written to a CRM lead.** Only for a lead still at LEAD:
- the owner, while `assignment_mode` is `EXTERNAL`;
- `lead_status`, through the **status mapping**;
- the next follow-up date.

**Ownership.**
- Changing the owner of an imported lead in the CRM switches the link to **CRM override**. The next sync never moves it back.
- The difference between the two owners is shown on the lead and in the monitor. The Super Admin can hand it back to Crocodial.
- Ownership changes seen by a sync are kept in `crocodial_lead_owner_history`. The time is when the CRM saw the change. Crocodial does not say who assigned a lead, and `created_by` is kept separately, never treated as the assigner.

**Status mapping** (per connection; unknown statuses are listed in the monitor and change nothing):
- Each Crocodial status maps to a **lead tag**. A lead whose Crocodial status is mapped takes that tag, and the tag counts as its lead status.
- In the monitor each status has a select of tags grouped by stage, plus **Ignore** (skip it on purpose) and **Not mapped** (removes the mapping).
- **Create a tag from this status** opens the tag form pre-filled with the status label and the connection's departments. Saving creates the tag and maps the status in one go.
- Only tags usable in every department linked to the connection are offered. The API refuses others with a 422, shown inline.
- API: `POST /crocodial/connections/:id/status-mappings` takes `{status, tagId, ignore}`. Send both: a body with neither a tag nor Ignore removes the mapping.
- Mappings reset by the migration are listed as unknown again.

**Migration table.** Mappings made before lead tags were moved to the basic tag of the stage in the last column. The old disposition is still accepted by the API.

| Old CRM disposition | Stage of the tag it moved to (`lead_status`) | Note |
|---|---|---|
| New | NEW | |
| Contacted | CONTACTED | |
| Follow-up | CONTACTED | |
| Interested | INTERESTED | |
| Demo scheduled | INTERESTED | no demo record is created; demo metrics still come only from CRM demos |
| Not interested | CONTACTED | lifecycle unchanged |
| Lost | CONTACTED | lifecycle unchanged |
| Converted | READY_TO_BUY | **never** changes the lifecycle; Accounts verification stays the only way to a customer |
| Ignore | none | |

**Freshness, duplicates and deletions.**
- An older copy of a lead never replaces a newer one (`external_updated_at`).
- A CRM edit newer than the last Crocodial change is kept.
- Runs are serialised per connection (advisory lock). The customer and its link are written in one transaction.
- The link is unique per (connection, external lead), so repeated or overlapping runs never create duplicates.
- A lead Crocodial stops returning is marked missing at the source. Nothing in the CRM is deleted.

**Automations.** Imported or re-assigned leads never send the welcome WhatsApp. The trigger skips them inside reconciliation (`app.suppress_lead_automations`), and works as before everywhere else.

**Lead fields kept** (`TO_STORE.leads`):
- as before;
- plus e-mail (for matching), interest, budget, deal value, products, import batch, call due date, expected close date and AI call status;
- plus only the **custom fields whose keys the Super Admin lists** for the connection (`crocodial_connections.custom_field_keys`).

The new fields are read defensively. A field of an unexpected shape is dropped and never fails the row. The field names follow the Outbound API guide; confirm them with a live read before switching Import on.

**Running it.**
- After each leads read, `runCrocodialSync` runs `croc_reconcile` in batches of 200 within the same time budget. What is left continues on the next run, since the work queue is the link table itself.
- A refresh says "Up to date" only once the leads are reconciled; until then it says "Partially synced".
- Super Admin: **Reconcile now**.

**Monitor** (Super Admin):
- links per state, ownership differences, unknown statuses, Crocodial users with leads but no mapping;
- leads missing at the source;
- last complete read per resource, the last reconciliation (looked at / created / updated / waiting / duration) and rate-limited runs.

**Resolution** (`croc_lead_link_resolve`, audited):
- **Link to** a candidate of the same department;
- **Ignore** (stays ignored);
- **Look again**;
- **Let Crocodial assign it again**.

**The lead page** (`croc_lead_activity`) shows a *Crocodial activity* section to whoever may see the lead:
- the external reference and status, the Crocodial owner, the CRM owner and any difference;
- calls (outgoing / incoming / missed, connected, talk time, last call);
- call history, credited to the person who **made** each call at that time and not the lead's owner;
- remarks, follow-ups and the assignment history seen by the CRM;
- the last sync, and a stale warning after 24 hours.

Calls and remarks are read from the Crocodial tables; nothing is copied.

**API:**
- `GET`/`POST /api/v1/crocodial/connections/:id/reconcile`
- `GET .../lead-links?status=`
- `POST .../lead-import`
- `POST .../status-mappings`
- `POST /api/v1/crocodial/lead-links/:id/resolve`
- `GET /api/v1/crocodial/lead-activity/:customerId`

**Rollout for the M Pillar Sales pilot:**
1. Run the migration.
2. Map every Crocodial status that appears under *unknown*.
3. Approve the mappings of the people who own leads.
4. Set M Pillar to **Preview** and press *Reconcile now*.
5. Review the counts and the held leads (ambiguous, conflicts).
6. Switch to **Import**.

**Rollback:**
- Set Import back to Off. Imported leads stay as normal CRM leads, and their links stop changing.
- Redeploy the previous app.
- The database part is additive. `croc_sync_store`, `private.lead_wa_after_owner` and `private.croc_refresh_connection_state` can be restored from `20270127000100_crocodial_sync_quiet.sql`, `20270104000200_lead_assignment_whatsapp.sql` and `20270204000100_crocodial_scoped_refresh.sql`.

## How the client talks to Crocodial (`server/crocodial/client.ts`)

- **Requests.** GET only, to `https://app.crocodial.app/api/datalake/outbound`. The token goes in the `Authorization: Bearer` header only.
- **Rate.** At most one request every 1.2 s per client (50 a minute, under Crocodial's 60).
  - On `429` it waits 60 s, at most twice, then stops with "rate limited".
  - Network errors and 5xx are retried twice with back-off.
  - Timeout: 30 s.
- **Paging.** Pages of 500 rows. `next_page_url` is followed only when all of these hold:
  - same origin and path;
  - https;
  - the next page number;
  - no `token` in the address.
- **Validation.** Every row is checked. A row that does not match is skipped and counted.
- **Errors become health states:**
  - `401`: token refused;
  - `403`: token turned off in Crocodial;
  - missing setting: "token setting missing on the server".
- **What the connection test keeps.** It reads `/employees` and `/branches` only, and keeps names, active flags and branch ids. Phone numbers and e-mails are dropped.

## Sync (part 2, `server/crocodial/sync.ts`, migration `20270115000200_crocodial_sync.sql`)

**What syncs, and when**
- **Which connections.** Only connections that are **on** and serve an **on** link of a **rolled-out** department (`croc_sync_due`). Anything else is never contacted.
- **When it runs.**
  - Scheduled runs sync each such connection at most every `CROCODIAL_SYNC_EVERY_MINUTES` (default 60), with a 15 s budget per run and at most 10 pages per list (see "How often it runs" below).
  - The Super Admin's **Sync now** runs at most once every 5 minutes per connection, with a 20 s budget.

**What one run does**
1. Refreshes the account's user list, so new Crocodial users appear for mapping.
2. Reads **leads, call logs, follow-ups and remarks**, each on its own: one failing resource does not stop or move the others. A refused or turned-off token stops the connection.

**How each resource is read**
- **One run at a time.** A lease (10 minutes) keeps two runs from reading the same resource.
- **What is asked for:**
  - a **full pull** the first time, and weekly only when the Super Admin presses **Sync now** (scheduled runs never re-read everything);
  - otherwise rows changed since the **checkpoint** (`updated_since`).
- **Storing.** Every page is stored as it arrives. A pull that runs out of time **resumes from its next page** on the next run. The first full pull of a large account therefore completes over a few runs.
- **The checkpoint** moves only after a resource was read to the end. It moves to that pull's start time minus a 10-minute overlap.
- **Duplicates.** Rows are upserted on (connection, Crocodial id): a row read twice is updated, never duplicated, and two accounts never mix.
- **Deletions.** A full pull marks rows Crocodial no longer returns as **missing**. Nothing is deleted.

**What is kept**
- **Leads:** name, phone, company, city, status, source, **assigned_to id**, created_by id, called, outcome, next follow-up, last interaction, and created/updated times.
- **Calls:** **called_by id**, lead id, phone, contact name, type, time, duration, connected.
- **Follow-ups:** **created_by id**, lead id, phone, note, due time, done, completed time.
- **Remarks:** **written_by id**, lead id, phone, text.

**Not kept:** e-mail, budget, deal value, custom fields, raw number, SIM, location, spam flag, recordings.

**Who a record belongs to.** `private.croc_person_at(connection, Crocodial user, time)` gives the CRM person whose approved mapping was in effect at the record's time. Re-mapping a Crocodial user never rewrites past calls. Records of a Crocodial user without an approved mapping are **not attributed to anyone**. They are kept, shown to the Super Admin as unmatched (by Crocodial user), and never counted.

**Super Admin page, "5. Sync":**
- for each resource: the last complete read, rows, and state (up to date / first read in progress / error);
- what is stored, and what is missing;
- what is not attributed;
- a warning when the last complete read is older than 24 hours.

**Live check (2026-11-19, M Pillar account, local test database only, removed afterwards):**
- **First run:** everything was read to the end in **42 requests / 48 s**: **234 leads, 18,387 call logs, 162 follow-ups, 212 remarks**, 0 unreadable rows.
- **Second (incremental) run:** 6 requests, nothing duplicated.
- **Calls by Crocodial user:**

  | Crocodial user | Who | Calls |
  | --- | --- | --- |
  | 371 | Supriya | 5,013 |
  | 4138 | sachin | 2,066 |
  | 4193 | Vanshika | 1,715 |
  | 4194 | snehal | 689 |
  | 4195 | prachii | 3,190 |
  | **340** | not in the account's user list (probably the account owner's own login) | **5,714** |

  Calls of 340, and of anyone not approved, stay unattributed until the Super Admin decides otherwise.


**Timing (migration `20270115000500`, Cloudflare):**
- **The 5-minute cron** (the attendance reminders' cron) calls `/internal/crocodial/sync` on its ticks every `CROCODIAL_SYNC_EVERY_MINUTES` (default 60, so once an hour; it was every 5 minutes, then 15). A read still in progress continues on those runs, at most 10 pages per list each time. This needs `SCHEDULED_ENABLED=true` and the dispatch secret, as for every scheduled run.
- **Sync now:** reads for up to 50 s with no page cap (a full read finishes in one press), and can be used again after 1 minute (it was 5).
- **Reading order:** leads → follow-ups → remarks → call logs. The small lists finish first, and the large call log can never hold them back.
- **Previously:** the sync only continued with the twice-daily automation run or Sync now (20 s, then 5 minutes to wait). The first read of the M Pillar account (about 40 pages) therefore looked stuck, showing "not available yet (not synced)".

## My Crocodial Activity (part 3, `public.croc_activity`, migration `20270115000300_crocodial_activity.sql`)

**Where it appears.** A section on the dashboard the person already has:

| Dashboard | What it shows |
| --- | --- |
| Telecaller Home | Calls and follow-ups |
| Business Associate Home | The same, plus demo counts **from the CRM demo schedule** |
| Team member Home | Calls and follow-ups |

**When it appears.** Only for a person whose mapping is approved and switched on (`croc_my_status`); for everyone else nothing is shown. No role, permission or dashboard changes.

**Section contents:**
- a period filter: today, 7 days, 30 days, or custom (at most 93 days);
- the source and last-sync label;
- figure cards;
- recent calls (last 4 digits of the number only);
- open follow-ups.

**Who can read it.** `GET /crocodial/activity` (optionally `?profileId=` for part 4) calls `croc_activity`. It answers for the caller, or for a person the caller may see (`private.croc_can_view`). Any other id gets 404.

**Formulas.** Days are in the account's time zone, both ends included. A record counts only through the approved mapping in effect at its time.

| Figure | How it is counted |
| --- | --- |
| Calls made | Outgoing calls by the person |
| Connected | Of those, `connected = true` |
| Connect rate | connected ÷ calls made ("—" when there are no calls made) |
| Talk time | Duration of the connected outgoing calls |
| Incoming / missed | Calls of that type, counted apart |
| Unique leads contacted | Distinct Crocodial leads of the outgoing calls (a call without a lead is not counted here) |
| Follow-ups scheduled | Created by the person, due in the period |
| Completed | Of those, done |
| Completion | completed ÷ scheduled |
| Overdue | Created by the person, not done, due before now (any date) |
| My Crocodial leads | Leads Crocodial shows as assigned to the person now. This is not the CRM owner, and nothing is copied into the CRM pipeline. |
| Demos scheduled (CRM `ba_demos`, assigned to the person) | Starting in the period and not cancelled |
| Demos completed | Of those, COMPLETED |
| Demos cancelled | Shown apart |
| Upcoming demos | From now, SCHEDULED or RESCHEDULED |

A rescheduled demo is one record, counted once. Demos are never derived from Crocodial remarks or statuses.

**States:**
- **No approved mapping:** "switched off". Nothing is shown.
- **Never fully synced:** "not available", with no figures, never zeros.
- **Last complete sync older than 24 hours:** figures are shown with a "not current" label.
- **Crocodial activity is kept apart** from the task-performance scores.

**Live check (2026-11-19, local test database, removed afterwards).** Crocodial user 4138 was mapped to one test person and 371 to another, over the last 30 days. `croc_activity` matched a direct count of the stored calls exactly, in 9 to 42 ms:

| Crocodial user | Calls made | Connected | Connect rate | Talk time |
| --- | --- | --- | --- | --- |
| 4138 | 19 | 8 | 42.1% | 424 s |
| 371 | 954 | 534 | 56% | 49,675 s |

## Management view (part 4, `public.croc_team_activity`, migration `20270115000400_crocodial_team_activity.sql`)

**Who sees what.** A **Crocodial Activity** page in the existing dashboards, inside the existing reporting hierarchy:

| Dashboard | People listed |
| --- | --- |
| Team Lead | Only the connected people they lead (`private.led_by`), never another Team Lead's people in the same team |
| Sales Department Head and Sales Operations Head (the Sales head dashboard) | The connected people of every department + Sales their scope covers (`private.scopes_of`). A Support-only head, or a head of other departments, sees nobody. |
| Super Admin | Everyone, under Automations → Crocodial Activity |
| An employee | Nobody else |

For Team Leads and heads, the entry appears only when they have at least one connected person. The database decides who is listed (`croc_team_activity`, built on `croc_can_view`). Drilling down into a person opens their activity through `croc_activity`, which checks the caller again.

**What the page shows:**
- **The label** "Crocodial Pilot — N connected employees", and a note that the totals cover only the connected employees listed, never the whole department.
- **Totals:** calls made, connected and connect rate (from the totals), talk time, follow-ups completed / scheduled and overdue, CRM demos completed / scheduled.
- **A calls-per-day chart.**
- **One row per person**, with the same figures as their own view, and Open to see their activity.
- **A breakdown by team**, and a team filter when there are several teams.

**Rules:**
- **Same formulas** as "My Crocodial Activity".
- **Not synced yet:** a person who has never been fully synced is listed as "not available yet" and **left out of the totals**, never counted as zero.
- **Stale data:** data older than 24 hours is labelled.

## Earlier activity and the heads' view (migration `20270116000300_crocodial_count_from.sql`)

**Counting earlier activity.** Approving a mapping counts activity from that moment. Everything the sync stored before it (calls,
follow-ups, remarks) counted for nobody. Under "4. People", each approved mapping now shows "Counting activity from <date>" with two actions:

- **Count all past activity.** The mapping counts from the start of the day of the first record stored for that Crocodial user.
- **Or from a date, then "Use this date".** The mapping counts from the start of that day, in the account's time zone. A future date is refused.

How it works and what is checked:

- Both actions call `public.croc_mapping_count_from(mapping, from | null)`. Only the Super Admin can use it.
- It works only on an approved mapping that is in effect.
- The new period may not overlap another mapping of the same Crocodial user, or of the same CRM person, on that account. If it does, the
  change is refused and the message names that mapping. This way one record never counts for two people.
- Every change is audited as `CROCODIAL_MAPPING_COUNT_FROM_SET`, with the previous and the new date. The History list shows it as
  "activity start date changed".
- Nothing is fetched again: the data is already stored, and the figures change as soon as the date does.

Use it only when nobody else used that Crocodial login before the person.

**Periods.** Both activity views also offer "Last 90 days". Any period of up to 93 days can still be chosen with the date fields.

**Department Heads and Team Leads.**

- Their side panel has a **Crocodial** section:
  - For a Team Lead it is a labelled section.
  - For a Department Head it is an entry that opens to its pages.
- The section shows only what applies:
  - **My Crocodial Activity** and **My Crocodial Leads**, when they are connected themselves.
  - **Team Crocodial Activity**, when they oversee connected people. This is the management view.
- It is hidden when nothing applies.
- In the management view, a Department Head (who sits above teams) is shown as "Department Head (above teams)" instead of "—".
- In "By team", Department Heads are grouped as "Department Head(s)" instead of "No team".
- The Super Admin's "Crocodial Activity" lists every connected person, heads included.

## My Crocodial Leads (migration `20270116000400_crocodial_leads.sql`)

`public.croc_leads(profile | null, search, filter, page, page_size)` returns, one page at a time, the leads that Crocodial currently assigns to
the person's mapped Crocodial user on that account. The data is the stored copy from the sync. Leads are never matched by name and never
come from another account.

- **Who can see them.** The same people as `croc_activity`: the person, their own Team Lead, the heads whose scope covers that department's
  Sales, and the Super Admin. Anyone else gets "not found".
- **Filters.** All, Follow-up due (next follow-up before now), and Never called. Each filter shows its count.
- **Search.** By name, company, city or status, or by at least 4 digits of the phone number.
- **Order.** Due follow-ups first, then upcoming ones, then the most recently worked leads.
- **Each lead shows:**
  - the masked phone number (last 4 digits);
  - the status, with "never called" marked;
  - how many times the person called that lead;
  - the next follow-up, with "(due)" marked;
  - the last activity.
- **Where it shows.**
  - "My Crocodial Leads" in the Crocodial section of the side panel of Team Leads and Department Heads.
  - Below "My Crocodial Activity" on the home page of Telecallers, Business Associates and team members. There it appears only for a
    person who is connected, and it shows nothing at all (not even an error) otherwise.
- It is read-only. Calling and updating leads still happens in the Crocodial app.

## Field mapping and the Sales dashboards (migration `20270117000200_crocodial_field_alignment.sql`)

**The source of truth** is the sync itself (`server/crocodial/sync.ts`, which validates every row Crocodial sends) and the tables it fills.
Crocodial is read by **polling** its Outbound API. There are **no webhooks**: nothing pushes events into the CRM. Repeated reads cannot
duplicate a record, because every row is stored once per (connection, Crocodial id) and updated in place. A row Crocodial stops returning is
marked missing and left out of the figures; nothing is deleted. **Crocodial has no demo data.** Demo figures always come from the CRM demo
schedule (`ba_demos`).

**One field map:** `shared/crocodialFields.ts`. It lists every field Crocodial sends, the key the sync stores it under, the CRM column, its
type, and what it is used for. A unit test checks that the sync stores exactly these fields and that every column exists in its table.

| Crocodial (call-logs) | CRM column (`crocodial_ext_calls`) | Type | Used for |
| --- | --- | --- | --- |
| `id` | `external_id` | id | the record; with the connection, it is the key that stops duplicates |
| `called_by.id` | `called_by_ext` | id | **employee:** the CRM person is the one whose approved mapping (`crocodial_employee_mappings`) was in effect at `call_at`. Never matched by name. |
| `lead.id` | `lead_ext` | id | **lead:** the Crocodial lead (`crocodial_ext_leads` of the same connection). Never matched to CRM leads. |
| `phone_number` | `phone_number` | phone | unique numbers (digits only, the last 10); shown masked to the last 4 digits |
| `contact_name` | `contact_name` | text | the contact shown, else the Crocodial lead's name |
| `call_type` | `call_type` | enum: incoming, outgoing, missed, voicemail, rejected, blocked, answered_elsewhere, unknown | **status:** shown as Incoming, Outgoing, Missed, … |
| `call_at` | `call_at` | timestamptz | **date/time:** shown in the account's time zone; periods are days of that zone |
| `duration_seconds` | `duration_seconds` | integer | duration of a connected call; talk time |
| `connected` | `connected` | boolean | **status:** Connected (true), Not connected (false), **Not reported** (empty: never shown as "not connected") |
| `synced_at` | `external_synced_at` | timestamptz | stored only |

Leads, follow-ups and remarks are mapped the same way: their `assigned_to.id` / `created_by.id` / `written_by.id` go through the mapping, and
`lead.id` goes to the Crocodial lead. The full lists are in the file.

**One formula.** These database helpers compute the figures:

- `private.croc_person_calls`: the calls attributed to a person;
- `private.croc_call_summary`: the call figures;
- `private.croc_demo_summary`: the CRM demo figures (since `20270416000100` from `private.croc_demo_rows`: the demos a person gives, and a Telecaller's handed-over leads' demos);
- `private.croc_person_state`: whether the person is connected and synced.

Every Sales screen uses them: "My Crocodial Activity", the management view, and the Sales head's Telecaller and Business Associate sections.
The same person therefore shows the same numbers everywhere.

| Call figure | Counted as |
| --- | --- |
| Total calls | outgoing calls |
| Connected | outgoing, connected = true |
| Not connected | outgoing, connected = false. An outgoing call whose `connected` is empty is in neither. |
| Unique numbers | distinct numbers called (outgoing); `+91 98…`, `098…` and `98…` are one number |
| Talk time | duration of the connected outgoing calls |
| (connect rate) | connected ÷ total calls, shown under Connected |

**Not counted twice.** The management view's totals used to add up each person's "unique leads", so a lead two people called counted twice.
Unique leads and unique numbers are now counted once across the people listed.

**Every field on the Sales dashboards, classified.** 1 = from Crocodial, 2 = from CRM records, 3 = required by the Sales workflow,
4 = unnecessary or unsupported (removed).

| Screen | Field | Class | Now |
| --- | --- | --- | --- |
| Crocodial activity (Telecaller, Business Associate and Sales member Home; Team Lead and head "My Crocodial Activity") | Total calls, Connected (+ rate), Not connected, Unique numbers, Talk time | 1 | shown, the shared five |
| | Recent calls: contact, masked number, type, status, duration, date and time | 1 | shown; an empty "connected" now reads "Not reported" (it said "not connected") |
| | Open follow-ups (Crocodial follow-ups, with overdue marked) | 1, 3 | shown |
| | Demos scheduled / completed / upcoming / cancelled (Business Associates) | 2 | shown, labelled "from the CRM demo schedule" |
| | Unique leads contacted | 1 | removed from the cards (unique numbers replaces it; still in the data) |
| | Incoming / missed | 1 | removed from the cards (the recent calls show each call's type) |
| | Follow-ups scheduled / completed / completion %, overdue follow-ups | 1 | removed: counters on top of the open follow-up list |
| | My Crocodial leads (assigned, never called) | 1 | removed: it duplicated the "My Crocodial Leads" section just below it |
| Crocodial management view (Team Lead, heads, Super Admin) | Total calls, Connected, Not connected, Rate, Unique numbers, Talk time | 1 | shown, per person and in total |
| | Demos (CRM) completed / scheduled | 2 | shown |
| | Unique leads, follow-ups, overdue | 1 | removed from the table; **back in the totals since `20270304000100`** (the CEO dashboard asks for them): incoming, missed, average call duration, follow-ups completed / pending / overdue, plus "Leads assigned now" (assigned, new, contacted, not contacted, follow-up due, status breakdown; point in time, each lead once) |
| Sales head › Telecaller List and dashboard | the five call figures, connect rate, the call log | 1 | shown (none for a person not connected: "Not connected to Crocodial") |
| | Leads created, Converted to a Business Associate, the leads list | 2, 3 | shown |
| | Calls logged, contacts called, reached, not reached yet, unique numbers, reach rate (all from the CRM contact sheets) | 4 | removed: CRM sheet counters presented as call figures |
| | Interested / not interested, follow-ups due / overdue, contacts assigned, conversion rate | 4 | removed: duplicates of the Telecaller's own workflow pages |
| Sales head › Business Associate List and dashboard | the five call figures and the call log (when connected) | 1 | shown |
| | Leads assigned, demos scheduled / completed / upcoming / cancelled, final quotations (once per quotation), deals closed, deal value | 2, 3 | shown; demos counted exactly as in their own view |
| | Leads worked, open contacts, clients met in a demo, quotation value, revenue received, deals pending, conversion rate, activity timeline | 4 | removed |

**Not changed:** the Telecaller's own Home counters (assigned contacts, calls pending / completed, leads, follow-ups due). These are the
statuses of the CRM contact sheets the Telecaller works through, and they are not labelled as Crocodial. Also unchanged: lead management,
assignments, follow-ups, field visits, the sync, mapping and permissions. **Sales Executive and Business Partner dashboards** do not exist
yet (phase 2). When they are built, they will read calls and demos only through the same helpers.

## How often it runs, and what it writes (migration `20270127000100_crocodial_sync_quiet.sql`)
- **Once an hour by default** (`CROCODIAL_SYNC_EVERY_MINUTES`, Worker variable: 5, 10, 15, 20, 30 or 60; `0`/`off` = only Sync now). The same
  setting decides when a connection is due in the daily automations run, so the two agree.
- **Only changes are written.** A top-up run reads what changed since the last run (10 minutes of overlap) and writes a new version only of
  records whose values differ; a record seen again unchanged gets no new row version (Postgres still takes a brief row lock). Before this, every
  record read was rewritten, which used up Supabase's disk I/O budget. The "Rows" figures of a run now count records changed, not records read:
  an up-to-date run shows 0.
- **At most 10 pages (5,000 records) per list per scheduled run**, within the 15-second budget; a longer read continues on the next run.
  **Sync now** has no page cap (only its 50 s budget), so a full read the Super Admin starts finishes in one press.
- **No automatic full re-read.** The very first pull of a connection reads everything. After that, scheduled runs only top up; the weekly full
  re-read (which marks records Crocodial no longer returns as missing) happens when the Super Admin presses **Sync now**.
- To check: `crocodial_sync_runs` (one row per list per run: pages, rows, full or not) and Supabase → Reports → Disk IO.

## CEOs connect their own departments (migration `20270307000100_crocodial_ceo_connections.sql`)

A CEO no longer needs the Managing Director to connect Crocodial. On the Crocodial Integration page a CEO can connect Crocodial for the departments they run, paste the key, and switch it on.

**Who can do what**

- A CEO sees and changes only the connections whose linked departments they run, EVERY one of them (a connection with at least one link). A connection that also serves a department they do not run is the Managing Director's or that department's CEO's, not theirs. They never see the rollout table or other departments' connections.
- People are chosen from the connection's mapping candidates (`croc_mapping_candidates`): the active people of a linked department who can be mapped there (the same check as proposing a mapping). This works for every department the CEO runs, not only their home department.
- A CEO runs the Sales side of every department linked to their connection: linking it, switching it on or off, and mapping people.
- The Managing Director sees every connection. The page shows who manages each one ("Managed by": the CEO names, or "Managing Director only") and where its key comes from.

**The key**

- The CEO pastes the Crocodial key into a password field. The server tests it with one live read, and only if that works does it save it.
- The key is encrypted with `AUTOMATION_SECRET_KEY` before it is stored. Only the last 4 characters are ever shown ("Stored (•••• 1a2b)"). It is not shown again, not written to logs, and not sent back to the browser.
- The same Crocodial account cannot be connected twice. The second attempt is refused with "This Crocodial account is already connected".
- "Replace key" tests and swaps the key. "Disconnect" removes the key and switches the connection off.

**The Managing Director's switch-off**

The Managing Director can switch off any connection or department link. A CEO cannot switch it back on: they see "Switched off by the Managing Director. Ask the Managing Director to switch it back on." The Managing Director sees "Switched off by you". When the Managing Director switches it on again, the CEO can use it as before.

The switch-off is a real stop for every department that connection or link serves, not only for that one item. While it is set, a CEO cannot (same message, `CONFLICT`):
- create a new connection for any of those departments;
- add a link for one of them to another connection, or switch on another connection's link for it;
- switch on another connection that has a link switched on for one of them;
- change or remove ("Disconnect") the key of the connection the Managing Director switched off (so the key cannot be freed and reused on a new connection).

A CEO may still rename the connection, and change a link that stays off. When the Managing Director switches the connection or link back on, the stop is lifted.

**If `AUTOMATION_SECRET_KEY` changes**

Stored keys can only be read with the `AUTOMATION_SECRET_KEY` they were saved with. If it is changed (rotated), every stored key becomes unreadable. Those connections show "Key needs to be entered again", and each key must be pasted in again. Plan a rotation for a quiet time and tell the CEOs.

A server that has no `AUTOMATION_SECRET_KEY` at all (for example a second deployment that still receives the scheduled call, such as an old
Vercel cron) does not mark anything: it records that it saw the connection (Connection health) and skips it, leaving the read to the server
that has the secret. "Key needs to be entered again" is set only by a server that has `AUTOMATION_SECRET_KEY` and still cannot open the key.

**M Pillar is unchanged**

The M Pillar connection still uses its server setting (the `credential_ref` Worker secret) and keeps working. It shows "Server setting". The Managing Director can optionally paste M Pillar's key on the page to move it into the database; nothing requires it.

## DTalk Sales and Crocodial branches (migration `20270321000100_crocodial_branches.sql`)

Crocodial's **DTalk** branch (Branch Head: Divya) serves **D Talk Corporation · Sales** only. DTalk Support is never connected.

**Branches.**
- A Crocodial account can hold several branches. Each department link can now serve **one branch**, chosen by its Crocodial branch id under *Departments this connection serves → Crocodial branch*.
- Once a link has a branch, only that branch's Crocodial users can be mapped into that department. The database refuses anyone else, so a DTalk user can never be mapped into M Pillar Sales or the other way round.
- A branch serves one department per connection.
- A link left at **Every branch** behaves as before. Every existing link starts that way, so M Pillar is unchanged.
- Choosing a branch is audited, and it lists any people already mapped from another branch so they can be reviewed. Nobody is unmapped automatically.
- Each mapping now shows its **branch** and the connection's **last successful sync**.

**Branch head.** Divya's Crocodial branch-head role gives her **nothing** in the CRM. Her CRM access follows her CRM role only. Crocodial roles are never read.

**Support stays out.** The rollout and every link accept **Sales** only, by the database's own check. A DTalk Support head or member sees no DTalk Sales activity (`croc_can_view`), and gets "not found" from every Crocodial screen and endpoint.

**Setup steps (Managing Director, or the CEO who runs D Talk Corporation).**
1. Run `20270321000100_crocodial_branches.sql` (after every earlier migration; safe to run twice).
2. **Find out which Crocodial account DTalk is in.** On the M Pillar connection press **Test connection**.
   - If the branch list now includes **DTalk**, DTalk is a branch of the same account. One connection, with one key, serves both departments.
   - Otherwise DTalk has its own Crocodial account. Add a **new connection** with DTalk's key: paste it on the page (it is encrypted), or put it in a server setting such as `CROCODIAL_TOKEN_DIVYA`. The DTalk sync then never contacts the M Pillar account, and the other way round.
3. **Rollout.** Allow **D Talk Corporation · Sales**. It is allowed automatically when the CEO who runs D Talk Corporation links it.
4. **Link.** On the connection, **Link (stays off)** D Talk Corporation · Sales.
   - Under *Crocodial branch*, choose **DTalk (id …)**.
   - If the account is shared, also set M Pillar's link to M Pillar's branch (id 121), so neither department can take the other's people.
5. **People.** Under *People*, map each DTalk Sales person to their CRM account by **Crocodial user id**, starting with Divya. Only DTalk-branch users are offered. Check the department, team and role shown, confirm in Crocodial that it really is that person, then propose and approve. One Crocodial user maps to one person.
6. **Statuses.** Map any status listed as unknown. Status mappings belong to the connection; on a shared account they are shared with M Pillar, and only tags usable in both departments are offered.
7. **Leads.** Under *Leads in the CRM pipeline*, set D Talk Corporation to **Preview** and press *Reconcile now*. Review the held leads, then switch to **Import**. Imported leads go to the mapped DTalk person, with source "Crocodial". They never create a customer, onboarding, Meta verification, a delivery assignment or a welcome message.
8. **Switch on** the D Talk Corporation · Sales link.

**Who sees DTalk figures.** These are the same rules as M Pillar. They are enforced in the database (`croc_can_view`) and need no new setting.

| Person | Sees |
| --- | --- |
| DTalk Sales Department Head | every connected DTalk Sales person |
| Team Lead | only the people they lead |
| Team Member / BA / Telecaller | themselves |
| Sales Operations Head (CEO) | the departments their scope covers |
| Managing Director | everyone |

**Periods.** The personal and team Crocodial panels now offer Today, Yesterday, This week (from Monday), This month, the last 7 / 30 / 90 days, and a custom range.

**What Crocodial does not provide** (shown as before, never invented):
- **Demos:** taken from the CRM demo schedule.
- **Lead conversion:** taken from the CRM (Accounts-verified).
- **E-mail addresses of Crocodial users:** not kept, so mappings stay proposed and approved by a person.
- **Per-branch reads within one account:** the Outbound API has no verified branch filter. One read serves the whole account, and the figures are then split by mapping and branch.

## Wabastar Sales (configuration only: no migration)

Crocodial's **Wabastar** branch (Branch Head: KRISHNAVENI YERRAMREDDY) serves **Wabastar · Sales** only. Wabastar Support is never connected.
Plan: `docs/superpowers/plans/2026-12-02-crocodial-wabastar-sales.md`. Test: `supabase/tests/crocodial_wabastar_test.sql`.

**Its own account.** Wabastar, M Pillar and D Talk each have their own Crocodial account and API token, so Wabastar is **its own connection**: its own
key, directory, mappings, status mappings, sync checkpoints and sync log. A Wabastar sync never contacts the M Pillar or D Talk accounts, and nothing
of the other connections is read, changed or overwritten. External ids (leads, calls, users) are per connection, so the same id on two accounts never collides.

**Support shares the department row.** Wabastar's Sales and Support are two divisions of one department (`wabastar`, unlike D Talk's separate Wabatalk
department). The division is what keeps Support out, and the database enforces it:
- the rollout and every link accept `SALES` only (a check constraint), so Support can't be rolled out or linked;
- a mapping needs an active member of a **Sales** team (or the department's Sales head): a Support member or Support head is refused;
- every screen and function reads through `private.croc_can_view(person, department, 'SALES')`: a Support head's scope is `SUPPORT`, so it never matches.

**Branch head.** Krishnaveni's Crocodial branch-head role gives her nothing in the CRM. Her access follows her CRM role only (Crocodial roles are never read).

### Steps for the Managing Director (Super Admin > Crocodial Integration)

Nothing is committed to the repository and no token is typed into code. The token is pasted into the page (or set as a server secret).

1. **Rollout.** Under *1. Rollout*, allow **Wabastar · Sales** (the department is listed by its id `330de0fc-0c19-46ae-8e6e-b778747cc5b2`). Do not allow any Support row: there is none.
2. **Create Wabastar's token in Crocodial** (Wabastar account: *Setup → Outbound API*), with **Allow changes OFF**. Never paste it in a chat, a ticket or the repository.
3. **Connection.** Under *2. Connections*, add a connection named **Wabastar** and paste the token in the key field (it is tested with one live read, then stored encrypted with
   `AUTOMATION_SECRET_KEY`; only the last 4 characters are ever shown). Alternative: add a server secret named `CROCODIAL_TOKEN_AARTI` on every server
   (Cloudflare Worker: Settings → Variables and Secrets → type Secret) and enter that name instead. Do **not** reuse the M Pillar or D Talk key or setting.
4. **Test connection.** Expect "Connected. N employees and 1 branches read". Note the **Wabastar branch id** shown in the list.
5. **Link.** Under *3. Departments*, **Link (stays off)** Wabastar · Sales on the Wabastar connection, then choose **Crocodial branch = Wabastar (id …)**.
6. **People.** Under *4. People*, map each Wabastar Sales person by **Crocodial user id** (never by name): Krishnaveni first, to her existing CRM account (check the department, team and role shown, and
   confirm in Crocodial that it is her), then every Telecaller and Business Associate. Propose, then approve. Nobody is created automatically.
7. **Statuses.** After the first sync, the Wabastar statuses seen in Crocodial are listed as unknown. Map each one to a CRM tag (or Ignore) under the connection's status mapping. These mappings belong to
   the Wabastar connection only; M Pillar's and D Talk's are not touched. Unknown statuses change no tag and are listed.
8. **Leads.** Under *Leads in the CRM pipeline*, set Wabastar to **Preview**, press *Reconcile now*, review the held leads, then switch to **Import**.
   Imported leads go to the mapped person with source "Crocodial". They never create a customer, onboarding, payment, Meta verification, delivery assignment or welcome message.
9. **Switch on** the Wabastar connection and the Wabastar · Sales link. The scheduled sync and every "Sync New Data" button then read the Wabastar connection only.

### Who sees Wabastar figures

| Person | Sees |
| --- | --- |
| Wabastar Sales Department Head | every connected Wabastar Sales person |
| Team Lead | only the people they lead |
| Team Member / Business Associate / Telecaller | themselves |
| Sales Operations Head (CEO) | the departments their scope covers |
| Managing Director | everyone |
| Wabastar Support head or member, M Pillar and D Talk people | nothing of Wabastar Sales |

### Known limits

- Demos come from the CRM demo schedule and conversion from the CRM (Accounts-verified): Crocodial's Outbound API has neither, and nothing is invented.
- A Crocodial lead whose phone number matches an existing CRM client of the **department** (Support-handled clients are in the same department row) is linked for reference only
  and the client is never changed. This is the existing behaviour for every department.

## Admin accounts (migration `20270328000100_crocodial_admin_accounts.sql`)

One connection is **one Crocodial Admin account and its one Admin token**. A sync reads everything that token can see (branches, users, leads,
calls, follow-ups, remarks); which CRM department sees which rows is decided only by the **mappings** (a department link per branch, and one
approved mapping per user). Nothing here is hardcoded to a person or department: Aarti, Divya, Reshma and any later account behave the same.

| Server setting | Account owner | Before |
| --- | --- | --- |
| `CROCODIAL_TOKEN_AARTI` | Aarti | `CROCODIAL_TOKEN_WABASTAR` |
| `CROCODIAL_TOKEN_DIVYA` | Divya | `CROCODIAL_TOKEN_DTALK` |
| `CROCODIAL_TOKEN_RESHMA` | Reshma | `CROCODIAL_TOKEN_MPILLAR` |

What the migration does (additive; safe to run twice; deletes nothing):

1. **Renames the setting a connection points to**, in place. Only a connection whose `credential_ref` is one of the three old names, and only if
   the new name is not already used by another connection. The connection id, department links, user mappings, leads, calls, history and
   status mappings are untouched. Health is set to "not tested yet" and the change is audited (`CROCODIAL_CONNECTION_CREDENTIAL_RENAMED`).
   The token itself is never stored in the database.
2. **Identity guard** in `croc_store_directory`: if a connection already holds a user/branch list and a token reads a list that has no user and
   no branch in common with it, the save is refused (`CONFLICT: This token reads a different Crocodial account ...`) and nothing changes. The
   Test connection result shows that message. If the account really is a different one, add it as a **new connection** (isolated; nothing is
   merged). The guard does not trigger when the stored list is empty (first test) or at least one id is shared.
3. **A department link must choose its branch** when the account has more than one branch: switching on a link, clearing the branch of a live
   link, or mapping a person through a link with no branch is refused (`VALIDATION_ERROR: This Crocodial account has N branches ...`). Before
   this, "no branch" meant "every branch", which on an Admin account would let one department see another branch's users. **Behaviour change:**
   a single-branch account is unaffected; a multi-branch account must choose the branch per department link (Super Admin > the link's branch picker).
4. **`public.croc_account_overview(connection)`** (Super Admin; a CEO sees only connections they manage): per account the counts of branches,
   users, leads and calls, which branches and users are mapped / not mapped, the leads and calls of unmapped users (visible only here, never on
   a department dashboard), the latest sync errors, and **overlaps** (another connection reading the same user or branch ids: reported, never merged).
   `GET /crocodial/connections/:id/account` returns it; the Super Admin page shows it under each connection (**Account overview**, loaded on request, with search and
   branch / mapping filters).

Rules that stay as they were: the Crocodial hierarchy (Admin, Branch Head, Manager, Employee) is information only and grants nothing in the CRM; visibility
is still `private.croc_can_view` and RLS; users are mapped only by Crocodial id and an explicit approval (never by name); ids are scoped by
connection, so the same id in two accounts never mixes; a user who moves branch in Crocodial keeps the confirmed mapping and the CRM org is not changed.

**API limitations (verified from the code and the live read-only data, not assumed):** the Outbound API fields this integration reads for users and
branches carry **no manager, branch head or role**, so none is shown (the overview says so). No branch filter on leads or calls has been verified, so there is
no "sync one branch" control: the whole account is read in one pass and split by mapping. "Refresh organisation structure" is the existing **Test connection** (it re-reads
users and branches).

**Rollback:** the rename can be reversed by editing the connection's setting name back (Super Admin > Edit) and restoring the old server setting. The
guards are only functions; re-running the previous migrations' definitions (`20270115000100`, `20270307000100`, `20270321000100`) restores the old behaviour. No data is dropped either way.

## Branch rollout and Sales / Support divisions (migration `20270330000100_crocodial_branch_division.sql`)

The Super Admin page now follows the **Crocodial branch**: Admin account > branch > CRM department > division > Crocodial users > CRM employees > mapping.

- **Branch picker** (per connection, searchable, lists the branches the last *Test connection* read). Choosing a branch only changes what is shown. It never links a
  department, never switches a link on and never starts a sync. Branches are never matched to departments by name.
- **3. Departments this connection serves** shows the links of the selected branch (for example `Wabastar · Sales`, `Wabastar · Support`). A branch with no link says so and
  offers department + division and **Link (stays off)**. Linking, choosing the branch and switching on are separate, audited actions.
- **1. Rollout** has an "Allow Crocodial for" form: department + division. Rows keep Pause / Allow again per division. Allowing is permission only. Support is never
  allowed automatically: only the Super Admin adds it. The M Pillar Sales row, its links, mappings, status mappings, tags and sync history are untouched.
- **Division** is a Sales / Support dropdown in the link form and in **People**. The CRM employee label is `CRM employee (<department> <division>)`, e.g.
  `CRM employee (Wabastar Support)`. The list comes from `croc_mapping_candidates(connection, department_id, division)`: by id, never by name, and a
  Support employee is never offered for Sales (and the reverse). The Crocodial user list is the branch's not-yet-mapped users.
- Changing the branch, department or division clears the user and employee selections and the check, reloads the list, and ignores a late answer for a previous
  selection. **Propose mapping** stays disabled until both users are chosen and the check says eligible. A branch with no department mapped shows a message and no mapping form.
- The database re-checks everything on propose: the Crocodial user belongs to the link's branch, the employee belongs to the department and division
  (`croc_profile_check`), and no live mapping exists for either side on that connection.

What the migration changes (additive; safe to run twice; deletes nothing):

1. The division check on `crocodial_rollout`, `crocodial_department_links` and `crocodial_employee_mappings` allows `SALES` and `SUPPORT` (existing rows are all `SALES`).
2. The unique branch index becomes `(connection_id, branch_external_id, division)`: one branch serves one department **per division** (so a Sales and a Support link can share a branch).
3. `croc_rollout_set`, `croc_department_link_save` and `croc_department_link_branch_set` accept `SUPPORT` for the **Super Admin only** (a CEO / connection manager is refused
   with `FORBIDDEN` / `VALIDATION_ERROR`). `croc_rollout_auto` stays Sales-only. Pausing a rollout switches off only that division's links.
4. New overloads `croc_mapping_check / create / candidates` with a required `p_division`. The old signatures remain as wrappers that use `'SALES'`, so an older app keeps working
   (the app sends `p_division` only for Support). Before the migration runs, the Support options are refused by the database with the old message.

Sales and Support stay independent under one Admin account: separate link rows, separate mappings, separate rollout rows, and visibility is still `croc_can_view` by the mapping's
division. **Lead import stays Sales-only**: a Support link cannot turn it on.

**Not built (no verified API support or out of scope):** Crocodial roles (admin, branch head, manager); a per-branch sync (no verified branch filter on leads or calls, so the sync reads the account and
attributes by mapping; the page shows the selected branch's stored figures, and Sync still runs for the whole connection); a Support dashboard that shows Crocodial figures (none exists today).
The CEO view keeps its Sales-only layout.

**Rollback:** nothing is dropped. Pause the Support rollout row to switch off its links. Re-running `20270328000100`'s function definitions restores the Sales-only functions; the new index is only a stricter-or-equal uniqueness per division.

## Several Admin accounts, overlapping departments (migration `20270331000100_crocodial_overlap_guard.sql`)

The same CRM department can be served by more than one Admin account (Whatsbox and Wabastore: Sales through one account, Support through another; Dtalk through two accounts),
and one Admin account can serve several departments and both divisions (M Pillar Sales and Support through one token). All of this already works with the connection model and
needs no hardcoding: a connection is one `CROCODIAL_TOKEN_<NAME>` setting; a department link is unique per **(connection, department, division)**, so two connections can each hold a link to
the same department and division, and one connection can hold a Sales and a Support link; a mapping is unique per Crocodial user and per CRM person **per connection**; every synced row is keyed
by the connection id, so nothing from one account overwrites another's.

The one gap this migration closes: **double counting when two connections read the same Crocodial user** (two tokens of one account). Crocodial ids are not reused between accounts (checked on the
live data: no user, branch or lead id is shared by the three connected accounts), so the same user id in two directories is the same user. If both connections mapped it, its leads and calls would be
counted twice. Now `croc_mapping_create` refuses the second mapping (`CONFLICT: This Crocodial user is already mapped through another connection that reads the same account...`; no other connection's
name is shown) and `croc_mapping_check` returns `externalMappedElsewhere`. A revoked mapping no longer blocks. Existing mappings, links, syncs and data are not changed. The Account overview still
lists overlaps (shared users / branches) so the Super Admin sees them before mapping.

Because attribution is only through approved mappings on the connection that read the record, a record read through a second token whose user is not mapped there appears only in that
account's overview and never on a department dashboard, and lead import holds a lead assigned to an unmapped user for reconciliation instead of importing it.

### Setting up an Admin account (Super Admin; nothing is switched on by these steps)

1. **Token:** add the server setting `CROCODIAL_TOKEN_<NAME>` as a **Secret** of every server that runs the CRM (Cloudflare: Settings > Variables and Secrets). Any name of the form `CROCODIAL_TOKEN_[A-Z0-9_]` is resolved; no list is kept in code.
2. **Connection:** Super Admin > Crocodial Integration > Add connection: a name and the setting name. Connection health must show "Credential detected: Yes".
3. **Test connection:** reads the account's branches and users. Open the Account overview: branches, users, and any overlap with another connection.
4. **1. Rollout:** allow the CRM department and division (Sales / Support). Allowing is permission only.
5. **Branch picker:** choose the Crocodial branch, then **Link (stays off)** with the department and division. Never match branches to departments by name; use the ids shown.
6. **4. People:** choose the division; the CRM employee list is the department's active staff of that division; map people by Crocodial user id and approve.
7. Switch the link on (pilot first), then lead import only if wanted (Sales only).

A CRM department that has no team of the division has no eligible employees for it: a Sales rollout needs a Sales team in the department, a Support rollout a Support team (Super Admin > Departments / Teams).
**Exception, migration `20270401000100_crocodial_unified_departments.sql`:** International and Reseller are *unified* Sales-and-Support departments; the CRM does not allow a Sales or Support team there (their staff sit in a General team).
For them an active member of the department is eligible for either division. Every other department is unchanged: a Support employee is still refused for Sales and the reverse.

### Testing on the test site (test.amuwacorporation.com) with made-up staff

1. Build the testing database (`scripts/staging/apply-migrations.sh`, `docs/TESTING_ENVIRONMENT.md` §3) and create the first Super Admin (`npm run bootstrap:super-admin`).
2. Paste `scripts/staging/seed-crocodial-test-staff.sql` into the **staging** SQL editor. It adds three active team members per department and division ("QA Wabastar Sales 1", e-mail `qa.crm.wabastar.sales.1@example.com`, no password, never mailed) for D Talk Corporation, Digitree Infotech,
   M Pillar Corporation, Wabastar, Wabastore and Whatsbox (Sales and Support each) and International (General team, eligible for both). It is safe to run again, refuses a database without a Super Admin and a database that looks like production (more than 20 users with a real e-mail address), and changes no existing user.
3. Add the `CROCODIAL_TOKEN_*` secrets to the `ai-crm-staging` Worker, add the connection, run Test connection, then follow *Setting up an Admin account*. Map each real Crocodial user to a "QA" employee of the right department and division.
   Check: Sales mapping lists only that department's Sales QA staff; Support lists only Support QA staff; another department's staff never appear.



## Filtering by Admin account, branch and division; Ashwini Rajput and Digitree Infotech (migration `20270402000100_crocodial_account_filters.sql`)

**No new engine.** Ashwini Rajput (`CROCODIAL_TOKEN_ASHWINI`, Support) and Digitree Infotech (`CROCODIAL_TOKEN_SARIKA`, Dtalk Sales: note it is *SARIKA*, not `CROCODIAL_TOKEN_DIGITREE`) are two more Admin accounts. Secret resolution, authentication, branch / user discovery (account-wide, every page), sync, rollout, mapping by verified Crocodial user id and CRM employee id are the existing ones and work for any `CROCODIAL_TOKEN_*` name; no code is needed to add an account.

**What the Crocodial API does not give** (so the CRM neither shows nor invents it): managers, branch heads, team leaders, roles and reporting lines (an employee has only id, name, active flag, branches and update time), demos and performance figures (the CRM's own demos and dashboards stay the source), and webhooks (data arrives by polling: the automatic sync and *Sync Now*; it is not real time). Manager / Team Leader / Employee filtering therefore uses the CRM's own teams and people.

**New filters** (Calls and Leads; the database filters before the page is cut and the combinations are read from the real mappings the caller may see):

| Filter | Calls | Leads |
| --- | --- | --- |
| Crocodial account (Admin account) | `connectionId` | `crocConnectionId` (`customers` computed column `crocodial_connection`) |
| Branch | `branchId` (the mapping's branch) | `crocBranchId` (`crocodial_branch`: the branch of the Crocodial user who owns the lead, through the verified mapping) |
| Division | `division` (the mapping's Sales / Support) | the existing department + division filter |
| Department, team, employee, tags, Counts as, Crocodial status, call type / outcome, dates | existing | existing |

Account → Branch → Division are dependent: each level offers only what fits the levels above, and a selection that stops fitting is cleared. `public.croc_filter_options()` returns the combinations (account, branch, department, division, people), only for people the caller may see (`private.croc_can_view`), so a Support member is offered their own account only and a caller with no Crocodial people sees no such filter. A Whatsbox Support person read through Ashwini never appears under the Sales account of Aarti, and the same Crocodial lead / call id in two accounts stays two different records.

### Setting up Ashwini Rajput and Digitree Infotech (Super Admin; nothing is switched on automatically)

1. **Ashwini Rajput**: add a connection with key name `CROCODIAL_TOKEN_ASHWINI`, *Test connection*, then in *Rollout* allow **Support** for Whatsbox, Digitree Infotech and Wabastore (Sales stays off for them: Aarti's account reads Sales). In *Branches*, link each Crocodial branch to its CRM department with division **Support**: Whatsbox, Digitree, Wabastore (a branch with no users, e.g. the default branch, is left unlinked). Turn the links and the connection on, then map users on the *Mapping* tab (the dropdown offers only active Support staff of that department).
2. **Digitree Infotech (Dtalk Sales)**: add a connection with key name `CROCODIAL_TOKEN_SARIKA`, *Test connection*, read the branch names and ids it discovers, and link the Dtalk branch to the CRM department **D Talk Corporation**, division **Sales** (the department is not called "Digitree Infotech"). Map only users who are not already mapped through the DIVYA connection: the overlap guard refuses a second mapping of the same Crocodial user (*Several Admin accounts*), so Dtalk Sales is never counted twice. The Account overview lists any user or branch both accounts can read.
3. **Check** with the account overview (branches, users, mapped / unmapped, overlaps), then use the filters above to compare.

## Migration to run (Supabase SQL editor)

- `supabase/migrations/20270115000100_crocodial_integration.sql`, then `20270115000200_crocodial_sync.sql`, then `20270115000300_crocodial_activity.sql`, then `20270115000400_crocodial_team_activity.sql`, then `20270115000500_crocodial_sync_now_minute.sql`, then `20270116000300_crocodial_count_from.sql`, then `20270116000400_crocodial_leads.sql`, then `20270117000200_crocodial_field_alignment.sql`, then `20270127000100_crocodial_sync_quiet.sql`, then `20270204000100_crocodial_scoped_refresh.sql`, then `20270303000100_sales_ceo_lead_assignment.sql`, then `20270304000100_crocodial_crm_lead_links.sql`, then `20270305000100_lead_tags.sql`, then `20270306000100_crocodial_status_tags.sql`, then `20270307000100_crocodial_ceo_connections.sql`, then `20270321000100_crocodial_branches.sql`, then `20270322000100_lead_call_tag_filters.sql`, then `20270328000100_crocodial_admin_accounts.sql`, then `20270330000100_crocodial_branch_division.sql`, then `20270331000100_crocodial_overlap_guard.sql`, then `20270401000100_crocodial_unified_departments.sql`, then `20270402000100_crocodial_account_filters.sql` (the Calls list with each linked lead's tag: see *Filtering leads and calls by tag* in `docs/WABASTORE_SALES_SUPERADMIN.md`)
  - Run them after every earlier migration.
  - It is additive and safe to run twice.
  - It adds the tables (RLS on, no grants), the `croc_*` functions, and the M Pillar Sales rollout row.
  - Before it runs, nothing changes. After it, nothing is switched on until the Super Admin does the steps above.

## Rollout steps (pilot)

1. Run the migration.
2. Add `CROCODIAL_TOKEN_RESHMA` as a **Secret** of every server that runs the CRM (Cloudflare Worker: Settings → Variables and Secrets), with a token whose "Allow changes" is off. Check Connection health shows "Credential detected: Yes" for the server that answers the page.
3. Open Super Admin > Crocodial Integration and add the connection:
   - name "M Pillar";
   - account "M pillar corporation";
   - setting `CROCODIAL_TOKEN_RESHMA`.
4. Click **Test connection**. Expect "Connected. 5 employees and 1 branches read".
5. Click **Link (stays off)** for M Pillar · Sales.
6. Under People, map and approve each person:
   1. pick "sachin (id 4138)" and the CRM account of Sachin;
   2. check the department, team and role shown;
   3. confirm in Crocodial that this user really is that person;
   4. propose, then approve;
   5. do the same for "Supriya Mpillar (id 371)".
7. Switch the connection **on** and the M Pillar Sales link **on**. Parts 2 to 4 then sync and show the activity.

## Rollback

- **Pause.** Rollout → **Pause**. This switches the department link off. Nobody's data is shown or synced, and nothing is deleted.
- **Stop calling Crocodial.** Switch the connection off, or remove the server setting. The connection then reports "token setting missing".
- **Database.** The migration only adds tables and functions. No existing table, function or data is changed.

## Admin page layout (no migration)

The Super Admin > Crocodial Integration page was redesigned for readability. Nothing it does, reads or writes changed: every action, check,
confirmation, permission and database call is the same, and the CEO's page keeps the same reduced set of sections. What moved:

- **Each connection is one card.** Its header holds the name, account, managed-by and key lines, the health and On/Off badges and the
  *Test connection*, *Switch on/off* and *Edit* actions. On the Managing Director's page a row of figures follows: Crocodial users (and how
  many are mapped), branches, departments linked (and how many are on) and the last success.
- **Working on a Crocodial branch** is a band above the steps: the branch search and picker, and the branch's own figures. Choosing a branch
  still only selects what steps 3 to 5 show.
- **3. Department mapping** (was *3. Departments this connection serves*): one row per linked department with its status badge and switch,
  and a separate *Link a department to this branch* panel (*Link (stays off)*).
- **4. Employee mapping** (was *4. People*): one card per person with the CRM employee and the Crocodial user side by side, a status badge
  (*Approved · In effect*, *Approved · Not in effect* or *Pending*) and *Approve* / *Withdraw* / *Revoke*. An approved mapping's footer holds
  *Counting activity from*, *Count all past activity*, the date choice and the last successful sync. When approved mappings are not in effect,
  one notice above the list says why. *Propose a new mapping* is its own panel, with an empty state when every user of the branch is mapped.
- **5. Synchronization** (was *5. Sync (read-only)*): *Sync now* in the step's header, a table with right-aligned row counts and a state
  badge per dataset (*Up to date*, *Running*, *First read in progress*, *Failed* with the error), then *Stored* and *Not attributed* side by side.

The styles are local to the Crocodial pages (`src/components/crocodial/ui.tsx`); the app's shared buttons and inputs are unchanged.

## Sync schedule, account order and the calls list (migrations `20270407000100`, `20270407000200`)

From the December 2026 architecture audit (`docs/architecture/ARCHITECTURE_AUDIT.md`, CROC-01 to CROC-03, DB-01, DB-02).

- **The hourly sync is hourly.** `croc_sync_due` skips a connection synced within the interval it is given. The server passed the whole
  setting (60 minutes), but a run stamps its connection a few seconds *after* its tick, so at the next tick the stamp was a few seconds
  younger than an hour and the connection was "not due yet": every second tick was skipped. The server now passes the setting less half a
  5-minute tick (`dueInterval` in `server/crocodial/sync.ts`: 3,450 seconds for the default). To see the real gaps on a database: block 17
  of `supabase/maintenance/performance_diagnostics.sql`.
- **Two accounts at a time, oldest sync first.** A scheduled run read the accounts one after another, in the order they were created,
  inside one time budget; with five accounts the last ones were the ones cut off. Each account has its own token and its own rows, so a
  run now reads two side by side (`CONNECTION_CONCURRENCY`), and `croc_sync_due` returns never-synced accounts first, then the one whose
  last run is oldest. One account failing still never stops the others.
- **A Refresh never starts the full re-read.** The weekly full re-read rewrites every stored row of an account. It was started by any
  read of a single connection, which included an employee's *Sync My Data* / *Sync My Team*; it is now started only by the Super Admin's
  **Sync now**, as this document always said.
- **A lead's calls have their index.** Two earlier migrations meant to replace `crocodial_ext_calls_lead` with (connection, lead, call
  time newest first) but reused the existing index's name with `create index if not exists`, so nothing changed. The index now exists as
  `crocodial_ext_calls_lead_recent`; the old one is dropped.
- **The calls list is faster and answers exactly as before.** When a request does not filter or sort by the lead (tag, stage, Crocodial
  status, linked / unlinked), `croc_calls_search` reads the calls per person through the existing index, counts and sorts them on their
  own, and looks up the lead, link, customer and tag for the rows of the page only. On 2,000,000 calls (scratch database): a Team
  Member's list 459 → 54 ms, the Super Admin's 30-day list 1,502 → 414 ms (`docs/architecture/PERFORMANCE_BASELINE.md` §3.1). The total
  stays exact. `supabase/tests/crocodial_calls_fast_path_test.sql` compares the new function with the previous one for 1,232 requests.

Both migrations are safe to run twice and touch no data. The code works before they are run (the order of accounts is then the old
one, and the calls list the old speed). To go back: re-run `croc_sync_due` from `20270307000100` and `croc_calls_search` from
`20270402000100`.

## Sync status no longer slows down with the number of calls (migration `20270408000100`)

`croc_sync_status` (the Super Admin's *Synchronization* step: *Stored* and *Not attributed*) asked for every stored call, follow-up and lead
whether its Crocodial user had a mapping in effect at that time, with one small query per record. On 2,000,000 calls (scratch database)
the page took 102 seconds; a signed-in request is cancelled after 8, so the page would have stopped opening at roughly 150,000 calls. The
same rule is now applied to all records at once: 2.2 seconds on the same data, the same JSON
(`supabase/tests/crocodial_sync_status_fast_test.sql` compares it with the previous function). Safe to run twice, no data touched. To
go back: re-run `croc_sync_status` from `20270115000200`.

## Demo Ready → Business Associate hand-over (migration `20270413000100`, project 3 of the dashboard simplification)

Design: `docs/superpowers/specs/2026-12-06-crocodial-demo-ready-handover-design.md`. **Built switched off.**

* **Where:** Crocodial Integration › an account › "Demo Ready → Business Associate". It is visible to the Managing Director and to a CEO
  who runs every department of the account (`private.croc_can_manage`, the same rule as the status mapping).
* **Off** is the default: nothing is recorded. **Preview** records each change into a Demo Ready status, with what would happen.
  **On** hands over the changes seen after it was switched on. Changing the mode to Preview or On sets a new switch-on time. Every
  change is audited as `CROCODIAL_DEMO_READY_SET`.
* **What counts as a change:** a trigger on `crocodial_ext_leads` records a row in `crocodial_status_transitions` when the status
  changes **into** one of the chosen statuses. Matching is trimmed and case-insensitive. A lead first seen already in Demo Ready counts
  only when Crocodial changed it after the switch-on time.
* **What does not count:** the backlog, re-mapping a status, switching lead import, the weekly full re-read, a change of letter case.
* **Acting on it:** after each sync's reconciliation, the sync calls `croc_demo_ready_process` (service role) for the account:
  * The CRM lead is found through the LINKED Crocodial link. Without a link, the change waits and is retried every 15 minutes; after 3
    days it is closed as "No CRM lead".
  * The lead must still be a lead, and its owner must be a Telecaller, or (since `20270422000100`) a Business Associate; see below.
  * Preview records which Business Associate would get it.
  * On calls the existing `private.ba_sync_lead(lead, temperature, true)`. This gives one hand-over per lead, marked Demo required,
    with a notification; it is audited as `CROCODIAL_DEMO_READY_HANDOVER`.
  * A change seen in Preview is never acted on later. A change still waiting when the hand-over is switched Off is closed as "Switched off".
* **Not changed:** the Business Associate books the demo with their own Schedule Demo, as today. A lead that Crocodial later moves
  out of Demo Ready keeps its hand-over.
* **Before the migration is run:** the sync's call fails quietly (`demoReady.error` in the run summary) and the panel cannot load.
* **Tests:**
  * `supabase/tests/croc_demo_ready_test.sql` (39 checks)
  * the "Demo Ready" block in `crocodial_sync.test.ts`
  * the "Crocodial Demo Ready" block of `api_integration.test.ts`
  * `ui_demo_ready.test.mjs`

## "Scheduled" → automatic demo booking in Appointo (migration `20270423000200`)

Design: `docs/superpowers/specs/2026-12-08-appointo-design.md` §12. **Built switched off** (no status chosen).

* **Where:** the same "Demo Ready → Business Associate" panel, "Crocodial statuses that mean Scheduled". Same managers, same Off /
  Preview / On. A status cannot mean both Demo Ready and Scheduled. Audited as `CROCODIAL_SCHEDULED_STATUSES_SET`.
* **Not instant:** Crocodial has no webhooks. The change is seen by the next incremental sync, then booked in the same run.
* **What is read from Crocodial, never invented:** the time is the latest open follow-up in the future, else the lead's
  `next_followup_at` in the future. The product is the `products` text (or a `product` custom field) matching exactly one CRM product,
  else the lead's only CRM product. The language is the CRM lead's, else a `language` custom field.
* **Acting on it** (`scheduledBookings` after `demoReadyHandovers`):
  * The CRM lead comes from the LINKED link, as for Demo Ready.
  * The owner must be an active Telecaller.
  * Missing details: the outcome is "Pending scheduling details". The Telecaller is told once and the request is looked at again every
    15 minutes for 7 days.
  * Otherwise the Worker reads the candidates' Google busy times and `croc_schedule_book` books as the Telecaller through `demo_book`.
  * A time that is not free: the outcome is "Time not free", with the next three free times. Nothing is booked.
  * Preview only says what would happen.
* **No duplicates:** one booking key per change, a settled change returns its result, a lead with a demo coming up is "already booked".
* **Known limit:** after "Time not free", a new follow-up time alone does not start a new attempt; only a new change into a Scheduled
  status does. The Telecaller books from My Demos (the free times are shown), or moves the lead out of Scheduled and back.
* **Telecaller:** notified on booking; My Demos lists what is left to complete, with "Book now".
* **Tests:**
  * `appointo_crocodial_scheduled_test.sql`
  * the "scheduled" checks of `crocodial_sync.test.ts`
  * the "Appointo: Crocodial Scheduled" block of `api_integration.test.ts`
  * `ui_book_demo.test.mjs`

## Demos (CRM): a Telecaller's demos are counted (migration `20270416000100`)

Asked by the owner on 7 December 2026: the Crocodial page's **Demos (CRM)** read 0 / 0 for the connected employees, who are mostly
Telecallers.

* **Before:** a person's CRM demos were only the demos **assigned** to them (`ba_demos.assigned_to`), that is, the Business Associate who
  gives the demo. A Telecaller who handed the lead over got nothing.
* **Now** (`private.croc_demo_rows`), a person's demos are:
  * the demos they give, as before;
  * for a **Telecaller**, the demos of the leads they handed over. That is the lead's owner when the owner is a Telecaller, otherwise the
    Telecaller recorded on the hand-over (`ba_contacts.telecaller_id`), the same rule as `private.ba_contact_telecaller`, which the
    Telecaller's My Demos already uses.
* A Business Associate's figures, and anyone else's, are unchanged.
* **Where it shows:** every figure built on `private.croc_demo_summary`: the Crocodial team page (each person's row and the cards),
  My Crocodial Activity, and the Sales role dashboards.
* **Team totals count a demo once.** A demo whose Telecaller and Business Associate are both connected employees appears on both rows but
  only once in the totals (`croc_team_activity`).
* **Still only CRM demos.** Crocodial has no demo data. A lead marked Demo Ready in Crocodial becomes a demo only when a Business Associate
  books it (Schedule Demo), after the Demo Ready hand-over gave them the lead.
* Read-only: no table, row or permission changes. Before the migration is run, the old figures show.
* Test: `supabase/tests/crocodial_telecaller_demos_test.sql`. It compares a Business Associate's figures with the old body.

## Demo Ready: a Business Associate's own lead (migration `20270422000100`)

Asked by the owner on 8 December 2026. Before this, a lead assigned in Crocodial to a Business Associate's own user (so owned by them in the
CRM) was closed as "Not a Telecaller's lead" when it moved into Demo Ready, and nothing happened.

* **Now, with the hand-over On:** such a lead goes on that Business Associate's **Demos** board with the demo status **Demo required**,
  and they are notified ("<lead> was marked Demo Ready in Crocodial. Schedule the demo."). Nothing is handed to anyone else, and the lead
  stays theirs. The outcome is **Business Associate's own lead** (`OWN_LEAD`), audited as `CROCODIAL_DEMO_READY_OWN_LEAD`, and the run
  summary counts it as `ownLead`.
* **Who counts:** an **active** Business Associate (`sales_sub_role = BUSINESS_ASSOCIATE`). A lead owned by anyone else (a Sales Executive,
  a Team Lead, a suspended Business Associate) is still not acted on. Its reason now reads "owned by neither a Telecaller nor a Business
  Associate".
* **A lead already with a Business Associate** (an earlier hand-over) keeps its contact, and that Business Associate is the one asked.
* **An open demo is not overwritten.** Demo required is set only when the lead has no demo status, or its last demo is over (completed,
  cancelled, no-show, follow-up); otherwise the change is recorded as "already has an open demo", with no new notification.
* **Preview** lists "would mark Demo required on their Demos board" and changes nothing.
* **Not changed:** the Telecaller's hand-over, the switch-on rule (only changes after the switch count), and booking: the Business Associate
  still books the demo with Schedule Demo.
* Helper `private.ba_own_lead_demo_required(lead)`; `croc_demo_ready_process` is copied from `20270413000100`, changed where marked.
* Tests: `supabase/tests/croc_demo_ready_own_lead_test.sql`, the panel's browser test (`ui_demo_ready`), and the run summary in
  `crocodial_sync.test.ts`.

## Scheduled statuses that cannot be booked yet still reach the Business Associate (migration `20270426000200`)

A Crocodial status in the account's **Scheduled** list is booked automatically only when Crocodial has the date, the time and the product
and the time is free. Before this change, a Scheduled change that waited (`PENDING_DETAILS`) or whose time was taken (`SLOT_UNAVAILABLE`)
showed only on the Telecaller's Appointo page, and the lead never reached a Business Associate. Now, the first time such a change waits
(mode On, not a preview), the lead is handed to the department's Business Associate as **Demo required**, with the same rules as a Demo Ready
change (`private.ba_sync_lead`: same department, lead id kept, one BA client per lead, the BA told once). Nothing is booked and the lead is not
Demo Scheduled until the booking is made. Test: `supabase/tests/croc_scheduled_pending_handover_test.sql`.

## Crocodial My leads: "Demo required" (migration `20270426000400`)

A Telecaller can send one of their Crocodial leads to Appointo from **Crocodial › My leads**: each row has a **Demo required** button.
The button is not shown in a Team Lead's or head's list, nor in another person's list.

`public.croc_lead_demo_required(p_external_id, p_note)` does the following:

1. It checks the caller is a Telecaller, finds their approved Crocodial mapping in effect now, and finds the lead Crocodial assigns to it.
   Someone else's lead is `NOT_FOUND`.
2. It brings the lead into the CRM only while the department's **Leads in the CRM pipeline** is **Preview** or **Import**. Off means the
   Super Admin keeps Crocodial leads out of the CRM, and the button says so.
   * A lead with no CRM record yet goes through the same per-lead import the sync uses (`private.croc_reconcile_one`, applied). That
     links the lead to the department's lead with the same phone or e-mail, or creates the lead for the caller.
   * A link that already names a CRM lead is never re-applied, so a lead in conflict stays with its owner and is refused.
3. It calls `telecaller_lead_demo_required`, so the lead goes to Appointo and to the Business Associate exactly as a lead marked Demo
   required in the CRM does. The note goes to the Business Associate.

Pressing the button twice creates no second lead or Business Associate client. Crocodial itself is not written to.

After sending, the Telecaller can **Schedule the demo now** (the Appointo booking). The row then shows **In Appointo** and the demo status.

## Live updates: Crocodial's "Lead edited" events (migration `20270427000200`)

**What it does.** When a telecaller changes a lead in Crocodial (status, name, deal value…), Crocodial calls a URL of the CRM, and the CRM
reads that account's changed leads within seconds instead of at the next scheduled sync. Everything after the read is unchanged: the
lead links, the status the CRM shows, Demo Ready and Scheduled hand-overs (`croc_reconcile`, `croc_demo_ready_process`,
`croc_schedule_prepare`). The CRM still sends nothing to Crocodial.

**Set-up (per Admin account).** Super Admin → Crocodial Integration → the account → *Live updates from Crocodial* → **Create link**, copy
the URL (shown only then). In Crocodial: **Calllog Ai Crm → Post Data → Leads → Lead edited → Set URL**, method **POST**, paste the URL,
Sign-in **No sign-in**, **Save**. Change a lead's status in Crocodial, then **Check again**: "Last event" shows it. The URL is
`https://<crm host>/api/v1/integrations/crocodial/lead-events?key=<43 characters>`; the key may also be sent as
`Authorization: Bearer <key>` or `X-Webhook-Secret`. **Create new link** replaces it at once (the old URL answers 404); **Turn off**
removes it. Who may do this: whoever manages the connection (the Managing Director, or a CEO who runs every department linked to it).

**What the CRM does with an event.**

| Step | Detail |
| --- | --- |
| Key | 32 random bytes; the database keeps the SHA-256 and the last 4 characters (`crocodial_webhooks`). Unknown key: 404, nothing recorded |
| Content | Only the event's name and Crocodial's lead id are kept, to show "Last event". The rest (phone, status, user) is **not trusted or stored**: the read through the Datalake API is the only source of lead data, so a forged event can change nothing |
| Read | `runCrocodialSync` for that account with `resources: ['leads']`, no user/branch list, REFRESH context (never a full re-read): the changed leads since the checkpoint, then the reconciliation, Demo Ready and Scheduled steps. On the Worker it runs after the answer (`waitUntil`, 25 s) |
| Coalescing | At most one read per account every 20 s, none while a lead read holds its lease. An event that arrives during a read is read right after it (up to 3 reads in one go) or by the Worker's 5-minute check (`/internal/crocodial/lead-events`, `croc_webhook_take`), unless `CROCODIAL_SYNC_EVERY_MINUTES` is `off` |
| Switched off | A connection that is off or not rolled out keeps its events recorded and is read once it is on |
| Audit | `CROCODIAL_WEBHOOK_SET`, `CROCODIAL_WEBHOOK_REMOVED` (last 4 only) |

**Not possible: CRM → Crocodial status changes.** Checked with the owner in Dec 2026: Post Data only sends Crocodial's events out;
Custom Webhook makes every request a new lead; the dialer app's `POST /api/v1/leads/{id}` answered 404 at `app.crocodial.app`. Until
Crocodial confirms an update endpoint and a key allowed to use it, a status changed in the CRM must also be changed in Crocodial.

**Tests.** `supabase/tests/crocodial_lead_events_test.sql` (who may manage, hash only, coalescing, an event during a read, switched-off
connections, audit), `crocodial_lead_events.test.ts` (key, Crocodial's sample event, the leads-only read), the "Lead edited events link"
block of `api_integration.test.ts`.

## Department mapping: a link left without a branch, and a branch that already serves a division (screen only, no migration)

Linking a department to a branch is two calls: `croc_department_link_save` creates the link (off), then `croc_department_link_branch_set`
sets its branch. When the branch already served another department in that division, the second call was refused
("This branch already serves Digitree Infotech Support…") but the link from the first call stayed, **with no branch**. The Department
mapping dropdown left out every department already linked on the connection, so that department disappeared from the list (seen on the
Ashwini connection: Whatsbox, Digitree and Wabastore Support allowed in the Rollout but not offered).

Now (`src/components/crocodial/CrocodialBranchLinks.tsx`):

* A branch that already serves a department in the chosen division says so, and the form offers nothing, so the half-done link can't happen.
* A department already linked on the connection is still listed, with where it is linked ("Whatsbox (linked: not tied to a branch)").
  Choosing it **moves that one link** to the selected branch (`croc_department_link_branch_set`, audited); its switch and people are kept,
  and no second link is created. The database still refuses a branch that serves another department in that division.

Existing links are not changed by this. To repair one left without a branch: pick the branch it should serve, choose the division and the
department, and press **Move to this branch**.

## Removing a connection to set it up again (migration `20270503000200`)

Super Admin > Crocodial Integration > a connection > **Remove connection**. The button works only while the connection is switched off;
it opens a panel where the connection's name is typed, then **Remove permanently** calls `public.croc_connection_remove(id, name)`
(`POST /crocodial/connections/:id/remove`, body `{ confirmName }`).

The database refuses unless: the caller is the Super Admin; the connection is switched off; the typed name is its name (case and spaces
ignored); **nobody was ever approved** on it (an approved mapping, even if revoked later, means its calls counted for someone); and **no
Crocodial lead is linked to a CRM lead** through it. A connection that fails these is switched off instead, as before.

What it deletes: the connection row and, through `on delete cascade`, everything stored under it (department links, branches, Crocodial
users, pending or never-approved mapping requests, synced calls / leads / remarks / follow-ups, status mappings, sync state, Demo Ready
settings, its "Lead edited" events link). What it never touches: CRM customers, employees, departments, the rollout, other connections.
The removal is audited first (`CROCODIAL_CONNECTION_REMOVED`, with the name and the counts removed).

Afterwards **Add connection** with the same name and the same server setting (for example `CROCODIAL_TOKEN_ASHWINI`) sets it up afresh:
Test connection, link each department to its branch (it starts off), map and approve people, switch on.

Before the migration is run, the button answers with an error from the server and nothing is removed.

## Unlinking one department mapped by mistake (migration `20270501000400`)

Super Admin > Crocodial Integration > a connection > 3. Department mapping: every department link has an **Unlink** button. It is for a
department linked to the wrong connection or branch (for example Whatsbox · Support linked on the Ashwini connection by mistake). It is
not the same as removing the whole connection.

* **What it removes:** only that one row of `crocodial_department_links`. Nothing references a link by key, so nothing else goes with it.
* **What it keeps:** the CRM department, the Crocodial branch, the connection and its token setting, the rollout, people mappings and their
  history, calls, leads, lead links and every other department link (D Talk Corporation · Sales and so on).
* **Who:** the same people who may set the link up (`croc_department_link_save`). The Super Admin may unlink any division. The CEO who
  manages the connection may unlink Sales for a department they run, but not a link the Managing Director switched off: unlinking it would
  lift that stop.
* **When:** only while the link is switched off, and only when nobody is waiting for approval or approved on that connection for that
  department and division. Reject or revoke them in People mapping first; their history stays.
* **The screen:** Unlink is disabled while the link is on, or while people wait or are approved on it, and the row says why. Clicking
  Unlink shows a confirmation listing what is removed and what is kept. Afterwards the list reloads and the department is offered again
  in "Link a department to this branch", subject to the rollout as before.
* **Audit:** `CROCODIAL_DEPARTMENT_LINK_REMOVED`, with the link as it was (`before`), the division and the branch.

Function: `public.croc_department_link_remove(p_link uuid)`. API: `DELETE /api/v1/crocodial/department-links/:id`, which returns the
admin overview. Until the migration is run, the button gets an error from the server and nothing changes.

## Hiding a connection from your list (screen only, no migration)

On Crocodial Integration > Connections, each connection card has a **⋮** menu with **Hide connection**. It takes only that connection out of
the signed-in person's own list. All other connections stay as they are. Hidden connections are listed under **Hidden connections** at the
end of the list, each with **Unhide**.

* **It is a view setting only.** Nothing is sent to the server. The connection stays on or off as it was. Its key, setting name, department
  links, branch mappings, people mappings and sync are not touched, and it keeps working for everyone.
* **Who it affects:** only the person who hid it. Another person, including another Super Admin or a CEO, still sees it.
* **Where it is kept:** this browser, per signed-in person (`amuwa.crocodial.hiddenConnections.<user id>`, as the remembered page is kept). It
  survives a refresh and signing out and in. Another computer or browser shows every connection. Unhiding the last one removes the setting.
* To stop a connection from working, use **Switch off**. To delete one, use **Remove connection**. Hide does neither.
* **Connection health uses the same setting.** Each connection in Connection health (Super Admin page) has the same **⋮ > Hide connection**
  and its own **Hidden connections** list with **Unhide**. Hiding or unhiding in either place changes both: `CrocodialAdminPage` holds the
  one `useHiddenConnections` state and passes it to `CrocodialConnectionHealth`. The health check, background checks, alerts and sync still
  run for a hidden connection; only the card is left out of the screen.
* **Unhide opens the card in place.** The full card (with its details, branch, departments and status) appears exactly where its entry was
  in Hidden connections, in both sections, and the hidden count drops at once. The setting is saved straight away; after a reload the card
  is back in its usual place in the list.

Code: `src/components/crocodial/CrocodialHiddenConnections.tsx`. Test: `supabase/tests/ui_crocodial.test.mjs` (the "Hide connection" checks).
