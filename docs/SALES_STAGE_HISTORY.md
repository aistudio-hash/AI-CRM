# Sales stage and stage history (Sales pipeline, Phase 3)

Status marks: **verified** (seen running in the tests named), **decision**, **known limit**. Written 20 Dec 2026.
Plan and phases: [SALES_PIPELINE_PLAN.md](SALES_PIPELINE_PLAN.md). Migration: `supabase/migrations/20270529000100_sales_stage_history.sql`
(additive, safe to run twice, run by the owner in the Supabase SQL editor). The code works before it is run (the section shows a note).

## 1. What the user sees

On a lead's page (Sales > My Leads > open a lead), a **Sales stage** card above "Customer interest": the current stage as a pill, a form
**Move to** (only the stages the lead may move to now), an optional note, and the **Stage history** (every change, newest first: from → to,
when, who, the reason and the note; changes that followed something else, such as an assignment or a status edit, are marked "automatic").

The 11 stages: New lead, Assigned, Contacted, Pitch in progress, Interested, Demo scheduled, Demo completed, Quotation sent, Negotiation, Won, Lost.

## 2. Rules (verified: `supabase/tests/sales_stage_history_test.sql`, 139)

| Rule | Detail |
| --- | --- |
| The stage is **computed**, not a second status | `private.sales_stage_of(lifecycle, lead_status, stored stage, owner role)`. A stored stage is used only while it agrees with the lead's status, so editing the status on the lead form always wins and nothing can contradict it. |
| Won is never set by hand | It is what a customer reads as once it has gone to onboarding or customer (the existing move to Accounts). A person who tries gets "Won follows Accounts…". |
| New lead / Assigned | A new lead is Assigned when an employee owns it, New lead while a head keeps it. Giving a head's lead to an employee records New lead → Assigned automatically. |
| Moving a lead | A lead may move to any open stage, forward or back, and the lead status follows (Contacted and Pitch in progress → Contacted; Interested and the demo and quotation stages → Interested; New lead and Assigned → New). |
| Potential customers | Stages Demo scheduled to Negotiation are allowed for a lead **and** a potential customer; a potential customer may not go back to an early stage. A stage change never moves a lead to Potential (that needs a deal amount and a due date: the existing "move to Potential"). |
| Lost | Needs a reason from the list; "Other" needs a note; refused when money has been recorded (Accounts must handle it first). Sets the lifecycle to LOST. |
| Reopening | A lost lead can only be reopened, to an open stage, with a note. It becomes a lead again. |
| With Accounts | While a payment confirmation is pending (`payment_workflow = PENDING_PAYMENT_CONFIRMATION`) nothing changes (409). |
| Converted | A customer reads as Won and cannot change stage (409). |

## 3. Data

| Object | Purpose |
| --- | --- |
| `customers.sales_stage` (nullable, check constraint) | the stage Sales chose (open stages only); everything else is derived |
| `lead_lost_reasons` | the reasons (Not interested, Price is too high, Budget issue, Using a competitor, Not now, No response, Wrong contact, Other); read by every signed-in employee; changed only in the SQL editor |
| `lead_stage_history` | append only: from, to, who, when, reason, note, source (SALES or AUTO). RLS on, **no grant**; written only by the trigger below |
| `private.tg_customers_stage_history` (after insert, after update of lifecycle_stage, lead_status, sales_stage, owner_id) | writes a row whenever the computed stage changes, whoever changed it (the lead form, an assignment, the sheet upload, Accounts, the Sales Automation API) |
| `public.lead_stage(customer)` / `public.lead_stage_set(customer, stage, reason, note)` | read and change; `can_access_customer` (the owner, the Team Lead who sees the owner, the Department Head, the Managing Director), anyone else gets NOT_FOUND |

API: `GET /api/v1/pipeline/customers/:id/stage` and `POST` the same path with `{ stage, reasonCode?, note? }` (strict, Zod `leadStageSetSchema`).
Every change also writes a `STAGE_CHANGED` activity on the lead and a `LEAD_STAGE_CHANGED` audit row.

## 4. Deviations from the plan (decision)

The plan (decision 1) mapped Demo scheduled to Negotiation onto `POTENTIAL`. That would force a deal amount and a due date at the moment a salesperson
taps a stage. Phase 3 keeps the existing "move to Potential" as the only way into Potential and lets those four stages exist on a lead as well. Dashboards
that count Potential are unchanged. Lost is new: nothing in the app set `LOST` before.

## 5. Known limits (not verified or not built)

* The section is mounted on the lead page only (lifecycle Lead). Whether a lost lead can still be opened on that page, so that it can be reopened from the screen, was not checked; reopening works through the API (tested). The Potential page has no card yet (Phase 4).
* No board, filter or report by stage, and no notification yet (Phase 4). Won by conversion is Phase 5.
* Leads created before the migration have no history until their stage changes (the first history row is the change itself).
* The history is capped at the newest 200 rows in the response.
* Not run: a real database or the live app; `test:worker`.

## A database that also ran the older version

`20270617000100_lead_sales_stage.sql` was an earlier version of this feature, on `staging` only. Where both were run, its trigger refuses every change of a lead's status or stage
(*column "reason" of relation "lead_stage_history" does not exist*). `20270709000300_remove_older_stage_trigger.sql` removes that trigger and allows both lists of stage values; it changes no lead.
