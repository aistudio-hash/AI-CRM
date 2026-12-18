# Recharges: Support, Relationship Manager credit and Accounts verification

Migrations (run in this order): `supabase/migrations/20270228000200_support_recharges.sql` (the first version), `20270310000100_recharge_accounts_workflow.sql` (customer, RM, GST, Accounts verification) and `20270311000100_recharge_invoices.sql` (invoices and their delivery). All are safe to run twice; nothing is deleted or rewritten.
Tests: `supabase/tests/support_recharges_test.sql` and `support_recharge_invoices_test.sql` (database), `support_recharges_validation.test.ts` and `recharge_invoice_service.test.ts` (rules and the invoice service with a fake mailer / WhatsApp), `ui_recharges.test.mjs` (screens at desktop and phone width) and a "Support Recharges" block in `api_integration.test.ts`.

## The workflow

Support records a recharge for a **customer** → the CRM reads that customer's **Relationship Manager (RM)** from its own assignment and credits the recharge to them →
the recharge appears in the **Accounts → Recharge verification** queue (a persistent record, not just a notification) → an Accountant checks the money really arrived →
Payment received / Payment not received / Rejected → the Accountant generates the **invoice** → reviews it → sends it to the customer by **e-mail** and **WhatsApp** → the CRM records each channel's outcome.

* **Panel Recharge** and **Message Recharge** are two tabs over one table (`support_recharges.kind`): separate records, summaries, filters and performance figures.
* **The screenshot is only proof.** Uploading it never marks anything received; only an Accounts user (or the Super Admin) can.

## The Relationship Manager

* The RM is `private.support_member_of(customer)` (the onboarding team member, otherwise the Support owner), read from the database **when the recharge is created** and then **frozen**
  on the recharge (`rm_id`, `rm_team_id`). Nothing in a request names an RM, a department or an owner; the person recording is not the RM unless it is their own customer.
* A trigger refuses any later change of the customer, the RM, the recorder, the kind or the department. A later change of the customer's RM does not move recharges already made; new
  recharges go to the new RM.
* A customer with no Relationship Manager cannot take a recharge unless the recorder chooses one (below) (`CONFLICT` otherwise).
* **The recorder may choose who is credited** (migration `20270524000100_recharge_choose_rm.sql`). The form's "Credit this recharge to (Relationship Manager)" list starts on the customer's own RM; the recorder may pick another
  active Support member of their own department (a Team Member, a Team Lead or the Department Head). `recharge_rm_choices()` lists them (Support roles only) and `recharge_create` accepts an optional `rmId`, checked by
  `private.recharge_rm_ok` (active, same department, Support team or Department Head). Anyone else, or an unknown id, is refused (`VALIDATION_ERROR`). The choice is for **this recharge only**: the customer's own
  assignment, tickets and onboarding do not change. It is frozen with the recharge by the same trigger, written to the audit log (`rm_chosen_by_recorder`, `customer_rm_id`) and the timeline, and the amount is credited to the
  chosen person in the RM-wise report. Editing a recharge cannot change its RM. Before the migration is run the form shows no list and the customer's own RM is used, as before.
* **Recharge Handled By / Relationship Manager** (migration `20270525000100_recharge_handled_by.sql`). The choice above becomes a **required** field, "Recharge Handled By / Relationship Manager":
  * It lists the eligible employees of **the customer's department** (`recharge_rm_choices(p_customer)`; the recorder's own department when no customer is given), each with name, designation (HR designation,
    else position, else Department Head / Team Lead / Team Member) and team. The recorder can search by name. It starts on the customer's own RM (no blank option) and always shows who is selected and that the
    customer's own RM is unchanged. The browser sends `rmId` only when it differs from the customer's RM.
  * **Stored apart:** `rm_id` / `rm_name` stay "who handled it and is credited"; the new `assigned_rm_id` / `assigned_rm_name` keep the customer's own RM at the moment of recording. A trigger fills them on insert and
    freezes `assigned_rm_id`, so a later change of the customer's RM changes nothing in history. Existing recharges were backfilled with `assigned_rm_id = rm_id`. The customer's department is the existing snapshot
    `customer_department_id`; the recorder is `created_by`.
  * **Authorization is in the database** (`private.recharge_rm_ok`): the handler must be active, in the customer's department and in Support (Team Member, Team Lead or Department Head). Another department, Sales or a
    revoked person is refused (`VALIDATION_ERROR`). There is no cross-department path: it would need its own authorized process, which does not exist yet (open question for the owner).
  * **Reports:** the amount counts for the handler only, once (the customer's own RM gets none unless they handled it). `recharge_rm_report` has a new optional filter `p_assigned_rm` (the customer's own RM) and a
    column "For colleagues' customers" (`coveredAmount` / `coveredCount`: confirmed money the person handled for a customer whose own RM is someone else; a part of the confirmed total, never added to it).
    Nothing here touches a wallet, salary or incentive.
  * **Accounts and Support** see, on every recharge, the customer, the customer's department, the customer's own RM and the handler (`assignedRmName`, `customerDepartmentName` in the recharge).
  * **Before the migration is run** the form and the report behave as after `20270524000100`: the list is the recorder's department and nothing is shown about the customer's own RM.
  * The migrations must be run in order: `20270522000100`, `20270524000100`, `20270525000100`. Re-running the older `20270524000100` after this one would re-create the zero-argument `recharge_rm_choices()`; run it first.
* The customer's name, e-mail, phone, billing address and last known GST number are filled in from the record (Support does not type them); Accounts can correct them.

## Performance (RM tracking)

`recharge_rm_performance(from, to, rm)` (screen: Recharges → **RM performance**) returns, per RM: Panel amount and count, Message amount and count, total amount and count, and the pending amount
and count shown apart. **Only recharges whose payment Accounts confirmed are counted.** The figures are computed from the rows on every read, so verifying twice, editing or re-opening can never
count a recharge twice. Nothing in the incentive, Wallet or payout rules was changed: there is no recharge incentive rule in the CRM, so no incentive is created; attribution and reporting only.
Who sees whose figures: an RM their own, a Team Lead the team's, a Support Department Head the department's, Accounts and the Super Admin all.

## The RM report with its buckets and filters (migration `20270522000100_recharge_rm_report.sql`)

`recharge_rm_report(from, to, rm, kind, customer, department, status)` (API `GET /support/recharge-report`, filter choices `GET /support/recharge-report-filters`)
is what the **RM performance** screen reads. `recharge_rm_performance` stays as it was, and the screen falls back to it (with the new filters switched off, and
says so) until the migration is run. Every recharge is in exactly one bucket, worked out from the rows on each read (there are no counters):

| Bucket | Meaning |
| --- | --- |
| Pending | `payment_status` = Pending verification |
| Verified | Payment received, no invoice yet |
| Completed | Payment received and the invoice is generated (sent or not) |
| Rejected | Rejected by Accounts |
| Not received | Payment not received |

The **confirmed total** per RM (and the Panel and Message amounts and counts) is Verified + Completed only. It is the amount plus the GST, counted once (the
report also shows the amount and the GST apart). Pending, Rejected and Not received are shown apart and never added to it. Nothing here credits the RM's wallet or
counts as an incentive or salary. A later change of a customer's RM does not move earlier recharges (`rm_id` is frozen), so history stays with the RM it was made
for. The customer filter is the customer, the department filter is the customer's department. Visibility is the same as everywhere else in Recharges (an RM
their own, a Team Lead the team's, the Support head the department's, Accounts and the Super Admin all). *Decision:* "Verified" and "Completed" are kept apart by
the invoice, because Accounts' workflow has no separate Completed step. *Known limit:* for recharges made before the migration the department is the customer's department
at the time the migration is run (it fills the snapshot once); a recharge with no customer has none.

The migration also stores, when a recharge is made, the customer's department (`customer_department_id`) and the RM's name (`rm_name`), and adds indexes for the
RM, customer, department and payment status.

## GST and Non-GST

`billing_type` is **GST** (amount before GST + GST amount + the customer's 15-character GST number) or **NON_GST** (the amount only, GST must be 0). The total is always amount + GST (calculated
in the database; a total sent by the browser must match; a table constraint enforces it). The tax rate is **not assumed**: the GST amount is what Support enters, and Accounts can correct it
(with a reason, until an invoice exists). Amounts: above zero, at most 2 decimals, never negative.

## Statuses

* Support status: **Submitted to Accounts** (there is no draft).
* Payment verification (`payment_status`): **Pending verification** → **Payment received**, **Payment not received** or **Rejected** (a note is required for the last two).
  Payment received can be taken back only while no invoice exists. Not received / rejected go back to Support, who correct and submit again (it becomes Pending verification again).
  Repeating a decision changes nothing (no second event, audit row or notification).
* Invoice status (`invoice_status`): Not generated, Generated, Sent, Email sent, WhatsApp sent, Partially sent, Failed. Kept apart from the payment status: a confirmed payment does not mean an invoice was made, and an invoice made does not mean it was delivered.

## Who can do what

| | Support Member | Team Lead | Department Head (Support side) | Accounts | Super Admin |
| --- | --- | --- | --- | --- | --- |
| see | their own recharges and those made for their customers | the team's | the department's | all | all |
| create | yes | yes | yes | no | no |
| edit | own, until Accounts have the money (or after it was sent back) | the team's pending ones, and their own | the department's pending ones, and their own | no | no |
| verify the payment | no | no | no | **yes** | **yes** |
| correct billing details | no | no | no | **yes** (reason required) | **yes** |
| open the screenshot | own and credited | team's | department's | all | all |

Sales, HR, other departments' heads, clients and anonymous callers have no access.

## The screenshot

PNG, JPEG, WebP or PDF, up to 5 MB, in the **private** bucket `support-recharge-files` (Cloudflare R2 or Supabase Storage, the same provider switch as every other file). The browser uploads with a
single-use signed upload; the API looks at the stored object (it exists, its size, its first bytes match its type) before the file counts. It opens only through a **2-minute signed link** issued
after the database confirmed the person may read that recharge; every view is audited. A replaced screenshot is kept.

## Notifications and audit

* Notified: Accounts when a recharge is submitted (and again when it is corrected and resubmitted); the recorder and the RM when Accounts confirm, do not receive, or reject.
  Types `RECHARGE_SUBMITTED`, `RECHARGE_PAYMENT_RECEIVED`, `RECHARGE_PAYMENT_NOT_RECEIVED`, `RECHARGE_REJECTED` (category Accounts).
* Timeline (`support_recharge_events`, append-only) and audit log: created, submitted, edited, resubmitted, billing corrected (before and after), payment verified / not received, rejected,
  screenshot viewed.

## Data and functions

`support_recharges`, `support_recharge_files` and `support_recharge_events` have row level security on and **no grants**; only SECURITY DEFINER functions (`search_path` empty) read or write them:
`recharge_list`, `recharge_get`, `recharge_create` (idempotent per request id), `recharge_update`, `recharge_customers`, `recharge_customer_context`, `recharge_verify_payment`,
`recharge_accounts_correct`, `recharge_rm_performance`, `recharge_begin_upload`, `recharge_pending_upload`, `recharge_complete_upload`, `recharge_abort_upload`, `recharge_attachment_download`.
`recharge_set_status` (the old Team Lead / Head status change) now refuses everyone.

API: `GET/POST /support/recharges`, `GET /support/recharges/:id`, `POST /support/recharges/:id/update`, `POST /support/recharges/:id/verify`, `POST /support/recharges/:id/correct`,
`GET /support/recharge-customers` (+ `/:id`), `GET /support/recharge-performance`, `POST /support/recharge-uploads` (+ `/:id/complete`, `/:id/abort`), `GET /support/recharge-files/:id/url`.

## Recharges made before this change

They keep their amounts and screenshot. They have no customer or RM recorded, so they appear in Accounts' queue as Pending verification (or Rejected, if a lead had rejected them) and **cannot be
confirmed** (nobody to credit); Accounts can reject them and Support records them again against the customer.

## The invoice

* **Who and when.** Only Accounts (and the Super Admin) generate it, and only for a recharge whose payment is **Payment received**. Generating again returns the invoice that exists: one invoice per recharge
  (unique), never a second number. Once it exists the payment status and the billing details are locked (the customer's e-mail and mobile can still be corrected, with a reason, to deliver it).
* **The number** comes from the existing invoice series (`private.take_invoice_number`, the same financial-year counter as every other CRM invoice: `GST/26-27/014` or `Amuwa/26-27/003`), taken inside the
  transaction, so two requests can never get the same number and a refused invoice leaves no gap. Nothing in a request is a number, an amount or a tax figure: the database builds the invoice from the
  recharge (`recharge_invoice_plan`). The plan is shown before generating (what it will hold, and what is missing: the billing address, a valid GST number).
* **Tax.** The rate is not assumed: the GST amount is what the recharge holds (as Support entered it and Accounts confirmed it); the rate shown is only the arithmetic of the two amounts. A GST invoice is split
  CGST + SGST when the customer's GST number is in the company's state, IGST otherwise (Accounts can choose the other); a Non-GST invoice has no tax. HSN/SAC defaults to 998313 and can be entered (4 to 8 digits).
  Constraints in the table keep `total = taxable + GST` and `CGST + SGST + IGST = GST`.
* **Not the order ledger.** These invoices are in their own table (`support_recharge_invoices`); they do not touch `member_invoices`, the customer's agreed amount, part payments or the income reports.
* **The PDF** is drawn by the existing invoice renderer (PAID stamp) from the database snapshot only, and stored in the private `recharge-invoices` bucket under a fixed path (the database accepts no other).
  A failed PDF leaves the invoice with the reason; "Retry the PDF" finishes it. Accounts review it through a 2-minute signed link before sending (every opening is audited).

## Sending it (e-mail and WhatsApp)

* Nothing is sent unless an Accounts user presses **Send invoice**. E-mail and WhatsApp are two channels with their own record each (`support_recharge_deliveries`): who asked, when, the outcome, the failure, whether it was a re-send.
* E-mail uses the CRM's existing mailer (customer name, recharge, invoice number, the PDF attached); WhatsApp uses the existing integration (Wabastore or the Automation Builder webhook) with a short-lived
  link to the private PDF that is never stored, logged or returned to the browser. The mail / WhatsApp modes of the server apply: in test mode (or switched off, or not connected, or an unapproved template) the
  outcome is **NOT_SENT**, never SENT. A channel is SENT only when the provider accepted the message.
* **No accidental duplicates.** A channel that already went refuses a second send unless "Send again" is chosen (recorded as a re-send); a send in progress blocks a second click; a send that never finished
  (10 minutes) times out and can be started again. A failed channel is retried without "send again". A failed re-send never undoes that it was sent before.
* **Statuses.** Per channel: Sending, Sent, Not sent, Failed. The recharge's invoice status follows: Generated → Email sent / WhatsApp sent / Sent (both) / Partially sent (one went, the other failed) / Failed.
* **Who sees what.** Accounts see the recipient and the provider's answer; Support see the invoice number, date, total and each channel's outcome, never the customer's contact or the provider's answer.
* **Notifications and audit.** The RM and the recorder are told when the invoice is generated and when it is sent; Accounts colleagues are told when a delivery fails (types `RECHARGE_INVOICE_GENERATED`,
  `RECHARGE_INVOICE_SENT`, `RECHARGE_INVOICE_SEND_FAILED`). The timeline and the audit log record: generated, viewed, e-mailed, sent on WhatsApp, re-sent, not sent, failed, contact corrected (no e-mail address or phone number is written to the audit log).

API: `GET/POST /support/recharges/:id/invoice`, `GET /support/recharges/:id/invoice/plan`, `POST /support/recharges/:id/invoice/pdf`, `GET /support/recharges/:id/invoice/file`, `POST /support/recharges/:id/invoice/send`, `POST /support/recharges/:id/contact`.
