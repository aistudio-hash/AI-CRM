# Crocodial guide

The integration in two pages, for somebody about to change it. The full reference (screens, every migration, rollout steps) is
`docs/CROCODIAL_INTEGRATION.md` (about 970 lines): read the section this guide points to, not the whole file.

## 1. What it is

Crocodial is the outside calling and lead system. The CRM **reads** from it: leads, call logs, follow-ups, remarks, users and
branches. It never writes to Crocodial. Besides the periodic read, Crocodial's "Lead edited" events start an immediate read (§4). Everything a CRM screen shows comes from the copy in PostgreSQL, with a "last synced" time;
no browsing request calls Crocodial.

## 2. The model

```
Crocodial Admin account ──► crocodial_connections      (one row per account; its token; enabled or not)
  its branches            ──► crocodial_ext_branches
  its users               ──► crocodial_ext_employees
  department link         ──► crocodial_department_links  (connection, CRM department, division SALES|SUPPORT, branch)
  rollout switch          ──► crocodial_rollout           (department, division: allowed or not)
  employee mapping        ──► crocodial_employee_mappings (connection, Crocodial user id ↔ CRM profile, department, division,
                                                           PENDING → APPROVED → REVOKED, effective_from, ended_at)
  synced records          ──► crocodial_ext_leads / _calls / _followups / _remarks   key: (connection_id, external_id)
  CRM lead links          ──► crocodial_crm_lead_links    (connection, Crocodial lead ↔ CRM customer, with hold statuses)
  sync bookkeeping        ──► crocodial_sync_state (per connection and resource), crocodial_sync_runs
```

The accounts as the owner describes them (which are switched on and healthy is **not verified**: see Super Admin → Crocodial
Integration, or `croc_connection_health`):

| Admin account | Worker secret | Covers |
| --- | --- | --- |
| Divya | `CROCODIAL_TOKEN_DIVYA` | Dtalk Sales |
| Ashwini Rajput | `CROCODIAL_TOKEN_ASHWINI` | Whatsbox, Digitree, Wabastore: Support |
| Reshma Wadhavane | `CROCODIAL_TOKEN_RESHMA` | MPillar: Sales and Support |
| Aarti Amuwa | `CROCODIAL_TOKEN_AARTI` | International, Wabastar, Whatsbox, Wabastore: Sales |
| Digitree Infotech | `CROCODIAL_TOKEN_SARIKA` | Dtalk Sales |

A token is read from the named Worker secret, or stored encrypted in the database (`server/crocodial/keys.ts`,
`AUTOMATION_SECRET_KEY`). Only "set / not set" and the last four characters reach the browser.

## 3. Rules that must not be broken

1. **The connection is part of every key.** The same Crocodial id on two accounts is two different records. Never join, de-duplicate
   or count across connections by external id alone.
2. **Attribution is only through an approved mapping**, and only for the period it was in effect (`effective_from` to `ended_at`). A
   call by an unmapped user, or outside the period, belongs to nobody and is counted as "not attributed". Never guess from a name or a
   phone number.
3. **Crocodial roles grant nothing in the CRM.** They are not even read. Visibility is the CRM's: `private.croc_can_view(profile,
   department, division)` (yourself; the Super Admin; a Department Head whose scope covers that department and side; the direct Team Lead).
4. **Sales and Support stay apart.** Whatsbox and Wabastore are split between two accounts by division; MPillar has both on one
   account. The mapping's division decides; a head of the other side must not see the calls.
5. **Wabastar and Wabastore are different departments**, matched by id, never by name.
6. **One Crocodial user is mapped on one connection only** (`croc_user_mapped_elsewhere`). Dtalk Sales comes through two accounts;
   that rule is what stops double counting. Mappings made before `20270331000100` were not re-checked.
7. **Importing a lead triggers nothing else**: no onboarding, no payment step, no message to the customer. Import is off per
   department until switched on, and a lead that cannot be matched safely is **held** with a status
   (`NOT_ENABLED`, `UNMAPPED_ASSIGNEE`, `OUT_OF_SCOPE`, `PENDING_CREATE`, `PENDING_LINK`) for an administrator, never guessed.
8. **Tokens never leave the server**, are never logged, and the base address is a constant (`server/crocodial/client.ts`).

## 4. The sync

| | |
| --- | --- |
| Triggers | the Worker's 5-minute cron, on the ticks set by `CROCODIAL_SYNC_EVERY_MINUTES` (5, 10, 15, 20, 30, 60; default 60; `0` / `off` = never); the two daily dispatches; the Super Admin's **Sync now** (one account, 50 s); an employee's **Refresh** (after the answer, 25 s). Opening a page never triggers one |
| Unit | one Admin account at a time is read whole and split by the mappings; never per branch |
| Requests | `employees` and `branches`, then `leads`, `followups`, `remarks`, `call-logs`, 500 rows per page, with `updated_since` = the checkpoint for a top-up |
| Storing | one database call per page (`croc_sync_store`): an upsert that **skips rows that did not change** |
| Checkpoints | `crocodial_sync_state` per (connection, resource): `checkpoint`, `next_page` (a pull in progress resumes, re-reading the last page it stored so rows that moved up are not skipped), `running_since` (a 10-minute lease). The checkpoint moves only when a resource was read to the end |
| Full re-read | the very first pull; after that **only** from Sync now, when a week has passed. It rewrites every row and finds records Crocodial no longer returns (marked `missing_since`, never deleted) |
| Pace | a 1.2 s gap between requests per account; a 429 waits 60 s (twice), but never past the run's deadline (then the pull stops and resumes next run); network errors retry twice; 30 s per request |
| Concurrency | two accounts at a time (`CONNECTION_CONCURRENCY`), oldest sync first (`croc_sync_due`) |
| Failure | per account and per resource: one failing does not stop the others. A refused token stops that account only and shows as its health |
| After the read | `croc_reconcile` links Crocodial leads to CRM customers in batches, within the same time budget |

Only what the API was seen to do is written here. Whether Crocodial offers other endpoints or a different rate limit is
**not verified**: do not build on an endpoint that is not in `server/crocodial/client.ts`. The sync is periodic, not real time; the
screens say "last synced", and must keep saying it.

**"Lead edited" events (20270427000200, `server/crocodial/webhook.ts`).** Crocodial's dashboard (Calllog Ai Crm → Post Data → Leads →
Lead edited) can call a URL of ours whenever a lead changes in the dialer app; the owner showed its page and sample payload (Dec 2026).
A manager creates the URL per Admin account on the Crocodial Integration page (Live updates); the key in it is random, shown once, stored
as SHA-256 (`crocodial_webhooks`). The event's content is **not trusted or stored**: it only starts a read of that account's changed leads
through the same read-only API (`runCrocodialSync` with `resources: ['leads']`, no user list, REFRESH context), so a forged event can
change nothing. Coalesced: at most one read per account every 20 s, none while a lead read holds its lease; an event that arrives during
a read is read afterwards (`croc_webhook_take`, also from the Worker's 5-minute tick). Still read-only: the CRM sends nothing to Crocodial.

**CRM → Crocodial is not possible today (verified Dec 2026).** The "Post Data" page only sends Crocodial's events out; "Custom Webhook"
turns every request it receives into a NEW lead (round robin), so it cannot update one; the dialer app's own path
`POST /api/v1/leads/{id}` answered **404** at `app.crocodial.app` (tested by the owner with an Admin key). A status change made in the CRM
reaches Crocodial only if Crocodial confirms an update endpoint and a key allowed to use it.

**Removing a connection (20270428000300, `croc_connection_remove`).** The Super Admin can remove a switched-off connection, name typed to
confirm, only if nobody was ever approved on it and no Crocodial lead is linked to a CRM lead through it; every connection table cascades,
CRM data is untouched, audited first. **Trap (department mapping):** linking is two calls (create the link, then set its branch); when the
branch step is refused the link stays with no branch. The screen now lists such a link with where it is and moves it instead of hiding it.
**Unlinking one department (20270501000400, `croc_department_link_remove`).** It deletes the one link row only; nothing has a foreign key to
`crocodial_department_links` (mappings, calls and lead links are tied to connection + department + division). It is refused while the link
is on or while people wait or are approved for that department and division. A non-MD may never unlink a link with `md_disabled_at`,
because `croc_md_blocked` reads it, so deleting it would lift the MD's stop. Use it for a wrong department, and connection removal only to
start a whole account again.

## 5. Where things are

| | |
| --- | --- |
| API client, directory, sync | `server/crocodial/client.ts`, `directory.ts`, `sync.ts`, `keys.ts`, `runtime.ts`; events: `webhook.ts` |
| Service and repository | `server/services/CrocodialService.ts`, `server/repositories/CrocodialRepository.ts` |
| Field map (every field Crocodial sends, its stored key and CRM column) | `shared/crocodialFields.ts`; `supabase/tests/sales_role_dashboards.test.ts` fails if the sync (`server/crocodial/sync.ts`) and the map list different fields, or a mapped column exists in no migration: add a new field to both |
| Screens | `src/components/crocodial/` (admin page, team panel, activity, leads, calls) |
| Routes | `/crocodial/*` in `server/routes.ts`; the cron endpoint `/internal/crocodial/sync` in `server/app.ts` |
| Latest definitions | `croc_can_view` `20270115000100`; `croc_sync_begin` `20270127000100`; `croc_sync_store`, `croc_reconcile` `20270304000100`; `croc_sync_due` `20270407000100`; `croc_calls_search` `20270409000100`; `croc_sync_status` `20270408000100`; `croc_mapping_create` `20270331000100`; `croc_activity`, `croc_team_activity` `20270117000200` |
| Activity reports to HR (Export PDF, Send to HR, HR "Crocodial Activity") | `docs/CROCODIAL_ACTIVITY_REPORTS.md`; `croc_report_build` `20270502000100`; `src/components/crocodial/reports/`; `server/crocodial/reportPdf.ts` |
| Tests | `supabase/tests/crocodial*_test.sql` (21 files), `crocodial*.test.ts`, `ui_crocodial*.test.mjs` |
| Scale data | `scripts/perf/seed-crocodial.sql`, `scripts/perf/bench-crocodial.sh` |

## 6. Adding an Admin account

No code change. In the CRM, as the Super Admin: create the connection (name, credential reference `CROCODIAL_TOKEN_<NAME>` or paste
the key), test it, link departments and divisions to its branches, allow the rollout for those departments, propose and approve the
employee mappings, then Sync now. The owner sets the Worker secret if a reference is used. Check afterwards: no Crocodial user of
the new account is already mapped on another; the heads of each side see only their side.

## 7. Traps found so far

| Trap | Detail |
| --- | --- |
| "Due" interval equal to the cron tick | every second tick was skipped: an hourly sync ran two-hourly. The server now asks for the setting less 150 s (`dueInterval`) |
| A per-row lookup in a status or summary function | `croc_sync_status` took 102 s on 2,000,000 calls. Always set-based |
| Joining lead details to every call before paging | `croc_calls_search`: count and sort calls alone, join for the page |
| An index "created" under an existing name | `crocodial_ext_calls_lead`: `create index if not exists` did nothing, twice |
| A full re-read started by a button any employee has | now only Sync now |
| Reading accounts one by one in a fixed order | the last accounts never got their turn inside the time budget |

Open: held links are rewritten on every run where lead import is on (CROC-04); a person who moved division shows earlier calls to the
new head (confirm the intended rule before changing). Statuses are stored as Crocodial writes them ("Follow-Up"): compare them
case-insensitively, never by lower-casing one side only (batch 7 fixed exactly that bug in both lists). Details: `docs/architecture/ARCHITECTURE_AUDIT.md` §5.4.
