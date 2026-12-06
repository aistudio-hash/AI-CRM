# Crocodial leads, demos and Telecaller credit: design

Date: 2026-12-01. Status: sections 1 and 2 built (owner link, Leads page; migrations 20270417000100 and 20270417000200). Section 3 (demos from Crocodial) was not built: the Demo Ready hand-over (20270413000100) does that job (owner's decision, 6 December 2026).

## Why

Crocodial will drive Telecaller performance tracking and the demo incentive across every department. So the CRM must show exactly the leads
and calls Crocodial shows, credit each one to the person who really did the work, and carry a demo from a Telecaller's "Demo scheduled" in
Crocodial to a Business Associate in the CRM, with the incentive split between them.

M Pillar is the first department; the same setup will be repeated for others, so nothing may be M Pillar-specific.

## Goals

1. **Supriya Parab sees her Crocodial leads.** Her CRM account is linked to the Crocodial account's main login ("Supriya Mpillar", user 340,
   shown by the API as `created_by: Owner`), not to user 371 (someone else). History is corrected in both directions.
2. **A Crocodial Leads page with Crocodial-style filters and sorting**, scoped by role.
3. **Demos:** Crocodial "Demo scheduled" leads reach the Telecaller's Team Lead, who assigns a Business Associate and a date/time; the demo
   lives in the existing CRM demo schedule; completing it pays the existing demo incentive split.
4. **Telecaller credit (choice A):** the demo share goes to the Telecaller the lead was assigned to in Crocodial when it was marked
   "Demo scheduled"; the Team Lead can change it when assigning, and the change is recorded.

## Non-goals

- **No pay per call or connected call.** Calls count for performance only.
- **No writing to Crocodial.** The API has no endpoint to change a lead or add a remark (leads, call logs, follow-ups, remarks and
  recordings are read-only). Its "Allow changes" switch only covers branches and employees, including permanent deletion, so it stays **Off**.
- Call recordings (the API offers them) are not synced in this work, so there is no "Has recording" filter yet.

## Anti-goals (a failure even if it "works")

- Anyone paid for, or credited with, calls or demos they did not do.
- A demo or its incentive created twice for one Crocodial lead.
- A forgotten Crocodial status update blocking or changing someone's pay.
- A Telecaller seeing other Telecallers' leads; a Business Associate seeing demos not assigned to them.

## Constraints (from the API guide, `outbound-api-guide`, and the existing integration)

- **Base URL:** `https://app.crocodial.app/api/datalake/outbound`. Rate limit: 60 requests a minute per token.
- **Lead fields:**
  - `assigned_to {id, name}`, `created_by {id, name}`, `status`, `latest_remark`, `remark_count`, `called`;
  - `import_batch_id`, `products [{id, name}]`, `deal_value`, `last_interaction_at`, `created_at`, `updated_at`.
- **Lead filters:** `status`, `employee`, `called`, `import`, `from` / `to` (creation date), `updated_since`.
- The account's employee list (`GET /employees`) does **not** include the owner login (340), which is why it cannot be mapped today.
- **Existing rules:**
  - one live mapping per Crocodial user and per CRM person on an account;
  - each record is credited through `private.croc_person_at(connection, user, time)`;
  - a mapping's start can be moved with `croc_mapping_count_from`;
  - demos are `ba_demos` (assigned Business Associate, start / end, status);
  - the demo incentive is paid on COMPLETED plus "authorised person attended" to the Business Associate and the lead's Telecaller at the department's split;
  - Crocodial lead import into the CRM pipeline (`crocodial_crm_lead_links`, Off / Preview / Import) already exists.

## Approaches considered

The approach was decided in the conversation; there was one sensible way for each part:

- **Crocodial status update:**
  - *Write back through the API.* Not possible: no lead or remark endpoints.
  - **Chosen: read-only, plus reminders.** The CRM reminds the Telecaller to update Crocodial and shows "Crocodial not updated yet" until a sync sees it.
- **Who gets the Telecaller share:**
  - **Chosen (A): the Telecaller the lead was assigned to when marked "Demo scheduled"**, changeable by the Team Lead and recorded.
  - Rejected (B): the last connected caller. It is less predictable.
- **Where demos live:**
  - *A second demo system for Crocodial.* Rejected: it would duplicate the schedule and the incentive.
  - **Chosen: the existing CRM demo schedule (`ba_demos`) and incentive**, fed by a new Team Lead "Demos to assign" list.
- **Linking the owner login:**
  - *Ask Crocodial to list it.* Out of our control.
  - **Chosen: let the Super Admin link a Crocodial user seen in stored records** (calls, leads, follow-ups, remarks) but missing from the employee list, with a confirmation and an audit entry.

## Design

### 1. Linking the owner login and correcting history

- **New Super Admin action: link a Crocodial user found in records.**
  - The Super Admin page's "unattributed" list shows each Crocodial user id found in stored records but missing from the employee list. It shows the name Crocodial gives in those records (e.g. `created_by.name` "Owner") and the counts of calls, leads, follow-ups and remarks.
  - The Super Admin can link one of them to a CRM person, with the same department / Sales checks as a normal mapping. The person who approves must confirm, and an audit entry is written.
- **Moving Supriya Parab's link (371 → 340), with history (approved in the conversation):**
  1. Show the Super Admin a **before / after preview**: per person, the calls, connected calls, leads, follow-ups and remarks credited for the period, before and after.
  2. On confirm:
     - end her 371 mapping so that it never covered her (its whole history is removed from her);
     - create her 340 mapping with `effective_from` = the start of her former 371 mapping, so the owner login's calls in that period become hers.
  3. 371 stays unattributed until the Super Admin links it to its real user; that link's start can be set back with `croc_mapping_count_from`, so 371's history goes to that person.
  4. **Nothing to claw back.** No incentive or payout depended on these calls (confirmed: no payouts made). Weekly performance rows, if any exist for the affected weeks, are recalculated with a recorded reason.
- **Generic for every account:** this is a Super Admin tool, not a one-off script for Supriya.

### 2. The Crocodial Leads page

- **Sync:**
  - also store `latest_remark` (new column);
  - keep `products` and `import_batch_id` (already read);
  - **verify on the first live read** that `assigned_to` is filled for the owner's leads; if Crocodial leaves it empty for leads the owner created by calling directly, the page uses `created_by` as the owner for those leads only (recorded per lead as the owner source).
- **One server function, `croc_leads_v2(filters)`**, replacing `croc_leads`; the old one stays for compatibility until the screens move. Filters, counts, sorting and paging run over the whole set on the server:
  - search (name, phone, company, email);
  - creation date: Today / Yesterday / 7 days / 30 days / This month / All time / custom range;
  - import batch; product;
  - called: All / Called / Not called; source: From an import / Direct (no import);
  - status chips with counts;
  - sort by lead name, status, calls, deal value, last activity, created; 25 / 50 / 100 per page.
- **Scope (who sees which leads), from the existing rules (`croc_can_view`):**
  - Telecaller / member: their own;
  - Team Lead: Mine or My team;
  - Department Head: also the department;
  - CEO / MD: every department they cover;
  - the scope switch shows only what the person may use.
- **Columns:** lead, status, calls, owner, phone (masked as today), company, product, deal value, last activity, import. A row opens the lead's Crocodial activity (calls, remarks, follow-ups), as the existing lead card shows.
- **Mobile:** a stacked card list with the same filters behind a "Filters" button.

### 3. Demos from Crocodial

- **The queue, "Demos to assign":**
  - **New table `crocodial_demo_requests`:** connection, external lead, the Telecaller (from `assigned_to` at the time the sync first saw "Demo scheduled"), the latest remark, seen at, status (OPEN / ASSIGNED / DISMISSED), the `ba_demos` id, and who changed the Telecaller and why.
  - A lead whose status moves to the status mapped as "Demo scheduled" opens one request. It is opened by the sync, idempotent, and unique per lead while open.
  - **Which Crocodial status means "Demo scheduled" and "Demo Done"** is set per connection in the existing status mapping screen. It is not hard-coded, so other departments' naming works.
- **Team Lead screen** (Team Lead dashboard, and the Department Head's for teams without a lead): open requests of their Telecallers, each with the lead, the Telecaller, the remark and when it was seen. **Assign:**
  - choose a Business Associate of the department;
  - date and time, mode / location;
  - the Telecaller is pre-filled; changing it needs a reason and is audited.

  This creates the CRM contact (if needed) and a `ba_demos` row through the existing functions, linked to the request.
- **Business Associate:** sees the demo in the existing demo pages and dashboard; notified in-app.
- **Visibility:** both Team Leads, the Department Head, the CEO and the MD see it through the existing demo access rules (verify and extend if the Telecaller's Team Lead is not covered today).
- **Completion:**
  - the existing flow: COMPLETED plus "authorised person attended" pays the split;
  - the Telecaller share goes to the request's Telecaller (choice A), not to whoever owns the CRM lead.
- **The Crocodial reminder:**
  - when the demo is completed or cancelled, the Telecaller gets an in-app reminder: "Mark <lead> as Demo Done in Crocodial", or "update the status" for a cancelled demo;
  - the demo shows **"Crocodial not updated yet"** until a sync sees the lead in the mapped "Demo Done" status (or any non-demo status after a cancellation);
  - the Team Lead sees how many are outstanding;
  - **pay never waits for this.**
- **No duplicates:**
  - one open request per lead, and one active demo per request;
  - a cancelled demo closes its request, and the lead re-enters the queue only if Crocodial shows "Demo scheduled" again after the cancellation.

### 4. Every department

- Everything above is per connection and department.
- **Adding a department:**
  1. link the department to its Crocodial account;
  2. map the people;
  3. set the status mapping for "Demo scheduled" and "Demo Done";
  4. set the demo split.

## Testing

- **DB tests:**
  - linking an unlisted user;
  - the move with history in both directions (counts before / after);
  - `croc_leads_v2` filters, counts, sorting, paging and scope by role;
  - demo requests: opened once, idempotent across syncs, assigned once, Telecaller override audited;
  - the incentive goes to the request's Telecaller;
  - the reminder and "not updated" state;
  - the re-queue after a cancellation;
  - no cross-department access.
- **API and browser tests:** the leads page (desktop and phone), the Team Lead assign flow, the Super Admin link / move preview.
- **One live read-only check before release:** confirm `assigned_to` versus `created_by` on the owner's leads and the exact status names.

## Calls made in writing this (check these)

- **Backlog:** leads already in "Demo scheduled" when this goes live, with no CRM demo, enter the queue once, so nothing booked before launch is lost.
- **Which Team Lead:** the request goes to the Telecaller's direct Team Lead (the existing `direct_lead_of`); with none, to the department's Sales Department Head.
- **The demo's contact:** a demo needs a CRM contact; the Assign step creates one from the Crocodial lead (name, phone, company), or reuses the CRM lead already linked to it.
- **Owner fallback:** `created_by` is used as the owner only where `assigned_to` is empty, and only if the live check shows Crocodial does that.

## Left to the builder

- Exact table and column names, the migration split, and the UI component structure.
- Whether `croc_leads_v2` replaces `croc_leads` in one release or after.
- How the move preview is presented (a table per person is enough).
