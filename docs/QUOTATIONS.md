# Quotations (standard format for every sales role)

Migration: `supabase/migrations/20270315000100_standard_quotations.sql`. Run it **after** `20270314000100_incentives_support_custom.sql`.
It is safe to run twice.

## Who makes quotations

- **Makes quotations:** Sales Team Member, Team Lead, Department Head, Business Associate, CEO (Operations Head) and MD (Super Admin). Each sees a **Quotations** page in their dashboard.
- **Telecallers** make none, and they cannot open the price list.
- **Business Associates** keep their **Quotation** page for their contacts. These are the same quotations, in the same format and numbering (`QT-YYYY-NNNNN`).
- **Who sees which quotations:**

  | Person | Sees |
  |---|---|
  | The owner | their own quotations |
  | Team Lead | their team's |
  | Department Head | their department's |
  | CEO | the quotations of the departments they own |
  | MD | all quotations |

## Discount approval

- **What needs approval:** any discount, or any price below the price list (`service_prices`). The database works this out on every save.
- **Request:** the owner presses **Request approval**, and the CEO who owns the department gets a notification.
- **Decide:** the CEO approves or refuses on the **Approvals** tab. A refusal needs a note.
  - A CEO's own quotation is decided by the MD.
  - No one decides their own quotation.
- **The gate:** Generate PDF is refused until the discount is approved. A trigger on the table enforces this, so no route can skip it.
- **Changes reset the approval.** Editing the lines or GST after approval clears it.
- **The MD's own quotations** need no approval.

## Statuses

DRAFT → FINAL (PDF generated) → SENT → ACCEPTED / REJECTED, or EXPIRED.

- A final quotation's content never changes. To change it, make a **revision**: same number, revision + 1.
- **Send to client** e-mails the PDF to the lead's e-mail address through the CRM mail setup, using the same rules as invoices: live mode, a provider, and test recipients.
  - Only an e-mail the mail server accepted marks the quotation SENT.
  - Two clicks send one e-mail.
  - Without a client e-mail address, nothing is sent.
- **Expiry:** the dispatch run (`/internal/automations/dispatch`) calls `quotations_expire_run()`. It marks a sent quotation EXPIRED once its validity date has passed.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/quotations` | filters: status, approval, ownerId, customerId, q, page, pageSize |
| POST | `/quotations` | body includes `customerId` |
| GET / PATCH | `/quotations/:id` | |
| POST | `/quotations/:id/ai` | |
| POST | `/quotations/:id/review` | |
| POST | `/quotations/:id/revise` | |
| POST | `/quotations/:id/request-approval` | |
| POST | `/quotations/:id/decide` | body `{ approve, note }` |
| POST | `/quotations/:id/finalize` | |
| POST | `/quotations/:id/send` | body `{ channels: ['EMAIL'] }` |
| POST | `/quotations/:id/outcome` | body `{ outcome: 'ACCEPTED' \| 'REJECTED', note }` |
| GET | `/quotations/:id/file` | |

The `/ba/quotations…` routes keep working.

## Package cart and web proposals

Quotations can be built from the package catalogue (priced by the database) and published as a personalised web page sent by WhatsApp
instead of the PDF. See `docs/QUOTATION_CART_AND_PROPOSALS.md` (migration 20270520000100).
