# Design: One standard quotation for every sales role and the CEO

Status: approved in conversation on 2026-11-29 (owner). Part 2 of 3.

## Intent

Every sales dashboard **except Telecaller**, and the **CEO's** dashboard, can create a quotation and send it to the client, in **one standard
format**. Quotations are visible up the chain: a Department Head sees their department's, the CEO sees every department's (including the
Department Heads' own quotations). Discounts below the price list need the **CEO's approval** before the quotation can be sent.

## What the owner decided

- Roles that create quotations: Team Member (sales), Team Lead, Department Head, Business Associate, CEO (Operations Head); the MD (Super Admin)
  sees all. **Not** Telecaller.
- One standard format for everyone.
- Discounts (any line below its list price, or a discount on the total) need the **CEO's approval before sending**.

## Proposals (the builder's starting point; the owner approved "go with your picks")

- The standard **is the existing Business Associate quotation** (line items from the price list, GST, discount, validity, payment terms,
  timeline, notes, optional AI first draft, server-generated PDF saved against the client, number + revisions). It is the most complete format
  in the CRM; making a second one would contradict "one standard format".
- Sending: e-mail with the PDF attached, through the CRM's e-mail providers (SMTP / SES, `server/automations/providers.ts`); WhatsApp as an
  optional second channel using the same mechanism as invoice WhatsApp (`server/invoices/whatsapp.ts`) when it is configured.
- Status after sending is set by the person: Accepted / Rejected; Expired is automatic after `valid_until`.

## Goals

1. A **Quotations** page on each allowed dashboard: list (paged, 10 per page), New quotation (from a lead or customer the person can already
   see), the BA editor, PDF, Send.
2. One numbering and one PDF layout for the whole company.
3. Visibility: own; Team Lead → team; Department Head → department; CEO → departments they own (`department_operations_owner`); Super Admin →
   all. Enforced in the database.
4. Discount approval by the CEO; a discounted quotation cannot be sent until approved; any change after approval needs approval again.
5. Status: DRAFT → (PENDING_APPROVAL → APPROVED) → FINAL (PDF generated) → SENT → ACCEPTED / REJECTED / EXPIRED.

## Non-goals

- Client-side e-signature / online acceptance page (could come later: a signed link like the meetings guest link).
- Turning an accepted quotation into an invoice automatically (Accounts' invoices stay as they are).
- Changing BA research, scope documents, demos.

## Anti-goals

- Two quotation formats or numberings in use at the same time.
- A discount reaching a client without the CEO's approval, including by editing after approval.
- Anyone seeing another department's quotations (outside the CEO / MD rules).

## Current state

- `public.ba_quotations` (`20261119000100_business_associate.sql`): `quotation_no` + `revision` (unique), `contact_id → ba_contacts`
  (a BA contact, which points at a lead in `customers` through `ba_contacts.lead_id`), DRAFT / FINAL, items jsonb, GST, totals, validity,
  payment terms, timeline, notes, content, `price_flags`, AI fields, reviewed / finalized, PDF storage columns; `public.ba_quotation_seq`.
- Server: `server/ba/pdf.ts renderQuotationPdf`, `server/ba/ai.ts`; routes `/ba/quotations…` (create, update, ai, review, revise,
  finalize, file).
- UI: `src/components/business-associate/QuotationPage.tsx`; `ServicePrices.tsx` (price list); Accounts' `QuotationPdfModal.tsx`
  (print view).
- Sales leads and customers live in `public.customers`.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Generalise the BA quotation into the company quotation** (one table, linked to a customer/lead; BA contact optional) | One format, one numbering, BA history kept | **Chosen** |
| A new quotation system for the pipeline, BA's left alone | Two formats - what the owner asked to avoid | Rejected |

## Design

### Data (new migration; additive; safe to run twice)

- `ba_quotations` becomes the company table (keep the name to avoid breaking existing code and history; a view `public.quotations` may be
  added for readability):
  - add `customer_id uuid references customers(id)`; backfill from `ba_contacts.lead_id` for existing rows; make `contact_id` nullable;
    check: `customer_id is not null`.
  - add `owner_id` (who created it; backfill from `created_by`), `department_id`, `team_id` (snapshot at creation, for visibility).
  - extend `status`: DRAFT, PENDING_APPROVAL, APPROVED, FINAL, SENT, ACCEPTED, REJECTED, EXPIRED (re-add the check by name).
  - add `needs_approval boolean`, `approved_by`, `approved_at`, `approval_note`, `approved_hash text` (hash of items/discounts/totals at
    approval; a later change that alters the hash clears approval), `sent_at`, `sent_by`, `sent_channels text[]`, `sent_to_email`,
    `outcome_at`, `outcome_by`, `outcome_note`.
  - index (`department_id`, `created_at desc`), (`owner_id`, `created_at desc`), (`customer_id`).
- Number format unchanged (`ba_quotation_seq`), so existing numbers continue.

### Discount rule

`needs_approval` = any line's unit price below its price in `public.service_prices` (the approved price list; the comparison the save
function already makes for `price_flags`), or a line/total discount > 0. Computed in the database on save, never trusted from the browser.

### Functions (security definer; permissions inside)

- `quotation_list(filters, page)` - scope by role as in Goals 3; paged in the database.
- `quotation_create(customer_id, …)` - caller must be allowed to see the customer (same rule as the lead pages); Telecaller refused.
- `quotation_update(id, …, expected_version)` - owner only, DRAFT/APPROVED only; recomputes totals, flags, `needs_approval`, clears
  approval if the hash changed.
- `quotation_request_approval(id)` → PENDING_APPROVAL; notifies the CEO owning the department.
- `quotation_decide(id, approve, note)` - the Operations Head owning the quotation's department (or Super Admin); never the owner deciding
  their own (a CEO's own discounted quotation is decided by the Super Admin); row lock; PENDING only.
- `quotation_finalize(id)` - DRAFT without discount, or APPROVED with an unchanged hash; server renders the PDF (existing path).
- `quotation_mark_sent(id, channels, to)` - set by the server after a successful send.
- `quotation_set_outcome(id, ACCEPTED|REJECTED, note)` - owner, or anyone above them in scope.
- Expiry: the nightly dispatch marks SENT quotations past `valid_until` as EXPIRED.
- Audit log on every status change.

### Server

- Move the BA quotation handlers to a shared `server/quotations/*` module used by all roles; keep `/ba/quotations…` routes working (they call
  the shared module).
- `POST /quotations/:id/send` - generates/loads the PDF, sends an e-mail (subject/body template with the company letterhead) with the PDF
  attached via the existing providers; WhatsApp if enabled; then `quotation_mark_sent`. Rate-limited like other sends.

### Screens

- **Quotations** page on: Sales Team Member, Team Lead, Department Head, BA (existing page, now the shared component), CEO dashboards.
- List: number/revision, client, total, status chip, sent date, valid until; filters by status and (for heads/CEO) by person / team.
- **Approvals** tab for the CEO (pending discounted quotations; side-by-side list price vs quoted price).
- Editor and PDF: the BA ones (one component), with "Send to client" after finalize.

## Tests

SQL: visibility per role (incl. a CEO not owning the department refused); Telecaller refused; discount detection; approval required before
finalize/send; edit after approval clears it; self-approval refused; double decide → CONFLICT; expiry. API: create → approve → finalize →
send (fake provider) → accept. Browser: create and send; CEO approve.

## Rollout

One migration (backfill included, safe to run twice). BA quotations keep working before and after.

## Left to the builder

E-mail wording and letterhead details, list filters, exact dashboard placement.
