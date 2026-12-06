# Project 3: Crocodial "Demo Ready" → Business Associate hand-over (design)

Status: built from the owner's answer of 6 December 2026: **"Build it, switched off"** (decision D6 in
`docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md` §12). The other open decisions (D3, D4, D5, D9) were not put to the owner; the
safest reading of each is below, marked. Part of the dashboard simplification (project 3).

## What it does

When a Telecaller's lead moves, **in Crocodial**, into a status the manager has chosen as "Demo Ready", the CRM hands the lead to a
Business Associate and marks it **Demo required**. The Business Associate finds it under Demos › To schedule and books the demo
with the existing booking, as for every other hand-over today.

It is built **switched off**, per Crocodial account:

* **Off** (the default): nothing is recorded, nothing happens.
* **Preview**: each change into a Demo Ready status is recorded with what *would* happen (to which Business Associate, or why not);
  nothing changes in the CRM.
* **On**: each change into a Demo Ready status seen **after** it was switched on hands the lead over.

Only the Managing Director (Super Admin) or a CEO who runs every department of the account may change it (the same rule as the status
mapping, `private.croc_can_manage`). Every change is audited.

## What counts as a change into Demo Ready

The sync stores each Crocodial lead's current status (`crocodial_ext_leads.status`). A database trigger records a **transition** when
that status changes from something that is not a Demo Ready status into one that is (compared trimmed and case-insensitive). A lead first
seen by the CRM already in Demo Ready counts only when Crocodial's own last update is after the switch-on time. So none of these create
hand-overs: the existing backlog, switching an account on, re-mapping a status to a tag, switching a department's lead import, the weekly
full re-read, a status that only changes letter case.

## How a transition is acted on

After each sync run's reconciliation, the sync calls `public.croc_demo_ready_process` (service role only) for that account. For each
waiting transition:

1. Find the CRM lead through the existing Crocodial → CRM link (`crocodial_crm_lead_links`, status LINKED). No link yet (for example
   the department's lead import is Off, or the reconciliation has not reached it): it waits and is tried again for 3 days, then is
   closed as **No CRM lead**.
2. The CRM record must still be a lead (else **Not a lead**) and its owner a Telecaller (else **Not a Telecaller's lead**: decision D5,
   safest choice, the same rule as every other automatic hand-over).
3. Preview: record **Preview** with the Business Associate who would get it (the lead's current one, else the Telecaller's linked one,
   else the department's least-busy one: `private.ba_pick_for`), or **No Business Associate**.
4. On: the existing core `private.ba_sync_lead(lead, temperature, demo_required => true)` hands it over (idempotent: one hand-over per
   lead, notification de-duplicated, audited with `auto: true`) → **Handed over**, or **No Business Associate**.
5. Switched off before it was acted on: **Switched off** (nothing done). Recorded in Preview and switched On since: stays a Preview.

Any unexpected error for one transition marks it **Failed** with the message and does not stop the others.

## Calls made without the owner (safest choice)

* **D3 (who is the Business Associate):** chosen at hand-over, as today (`ba_pick_for`); not re-matched at booking.
* **D4 (Business Associates using the Telecaller's booking engine):** not changed. The Business Associate books with their own Schedule
  Demo, as today.
* **D5 (owner not a Telecaller):** no hand-over; recorded as "Not a Telecaller's lead".
* **D9 (Crocodial moves the lead out of Demo Ready afterwards):** the hand-over is left as it is. Only changes *into* Demo Ready are
  recorded; undoing work automatically could lose a booked demo.
* Which statuses mean Demo Ready is chosen per account (there is no "Demo Ready" in the CRM, and nothing in the repository shows what
  the live Crocodial accounts call it).

## Data (one migration, `20270413000100_crocodial_demo_ready_handover.sql`)

* `crocodial_demo_ready_settings` (one row per account): mode OFF / PREVIEW / ON, the statuses, the switch-on time, who and when.
* `crocodial_status_transitions`: one row per change into Demo Ready: account, Crocodial lead, from and to status, when seen, the mode
  it was seen in, the outcome, the CRM lead, the hand-over, the Business Associate, a short detail, the next try.
* `private.tg_croc_demo_ready_seen` on `crocodial_ext_leads` (insert, and update of `status` only when it changed).
* `public.croc_demo_ready_process(connection, limit)` (service role), `public.croc_demo_ready_get(connection)` and
  `public.croc_demo_ready_set(connection, mode, statuses)` (account managers).

## Screens and API

* Crocodial Integration › an account › **"Demo Ready → Business Associate"** (Super Admin, CEO): Off / Preview / On, the statuses
  (picked from the statuses seen on the account, or typed), the switch-on time, the counts and the latest transitions with their outcome.
* `GET /crocodial/connections/:id/demo-ready`, `POST /crocodial/connections/:id/demo-ready` `{ mode, statuses }`.

## Before the migration is run

The sync's call fails quietly (it is best-effort, like the reconciliation summary) and the panel says the feature is not installed yet.
