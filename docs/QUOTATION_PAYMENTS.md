# Online payment of an accepted quotation (Razorpay Payment Gateway)

Migration `20270628000300_quotation_online_payments.sql`. **Test Mode only** until the owner approves real payments. Not the RazorpayX payouts of
incentives (`server/payouts/razorpayx.ts`): other keys, another webhook, nothing shared.

## The flow

Proposal link → View Your Offer → Accept → **Pay Now** → Razorpay's window → the server verifies the captured payment → payment, paid invoice, income
and onboarding in Accounts → PDF, e-mail and WhatsApp → success screen with Download Invoice. The same link keeps working: an accepted proposal
no longer closes at its deadline, so the client can come back to pay or to download the invoice.

## Set-up (once per site; for staging use Test Mode)

1. Run the migration in the Supabase SQL editor of that site's database.
2. Razorpay Dashboard, switch to **Test Mode** → Account & Settings → API Keys → Generate Test Key.
3. Set on the site's Worker (`ai-crm-staging` for the test site), as **secrets**:

   | Name | Value |
   | --- | --- |
   | `RAZORPAY_KEY_ID` | the key id, `rzp_test_…` |
   | `RAZORPAY_KEY_SECRET` | the key secret |
   | `RAZORPAY_WEBHOOK_SECRET` | a random text you choose, 16 characters or more |

4. Razorpay Dashboard (Test Mode) → Account & Settings → Webhooks → Add New Webhook:
   * URL `https://test.amuwacorporation.com/api/v1/internal/razorpay/payments`
   * Secret: the same text as `RAZORPAY_WEBHOOK_SECRET`
   * Events: `payment.captured`, `payment.authorized`, `payment.failed`, `order.paid`
5. Razorpay → Account & Settings → Payment Methods: switch on UPI, cards and net banking. The CRM shows whatever is enabled.
6. CRM → **Online payments** (Super Admin: Departments → Accounts → Online Payments; Accounts team: Payments → Online payments, to read): the Super Admin chooses the Accounts member that automatic
   payments are booked under. The page says "On, in Razorpay Test Mode" when everything is ready. Until then clients see no Pay Now.

**Real payments** need a live key **and** `RAZORPAY_LIVE_PAYMENTS=approved`. A live key alone is ignored. Set neither before the owner approves.

## Rules

* **The amount is the database's** (`private.qpay_figures`): the total stored when the client accepted (offer, negotiated price, added services, GST),
  in whole rupees like every CRM payment (`docs/PAYMENT_GST.md`). The page says so when that rounds. The browser never sends an amount.
* **Paid only when Razorpay says CAPTURED**: in a webhook with a valid signature, or in Razorpay's answer to the server's own question. The browser's
  success message is checked (signature) and then only makes the server ask. Amount and currency must match; otherwise nothing is marked paid and
  Accounts is told.
* **Once.** One open payment per proposal, one Razorpay order for it (Razorpay takes one captured payment per order), one booking per Razorpay payment. Repeated or
  simultaneous webhooks change nothing. A second payment through an older window is recorded as *Paid twice* for a refund in Razorpay, never booked.
* **A rehearsal before paying.** Pay Now runs the whole booking and undoes it. If it could not be invoiced (for example, services with different GST
  rates), the client is not asked to pay, and Accounts and the associate are told why.
* **What the invoice lacks is asked first**: address, state, e-mail, and an optional GSTIN. Only what the CRM does not have, and stored values are never
  shown (a link can be forwarded). They fill empty fields of the customer; they never replace anything.

## Booking (`private.qpay_book`): the existing functions, in one transaction

* **A new sale** (a lead without payments): payment request, `accounts_set_order_gst`, `accounts_record_payment` (verified), the paid invoice of that
  payment (`private.issue_payments_invoice`, with the quotation's lines), `accounts_confirm_and_return` (onboarding). Department income, incentives
  and the finance e-mail follow from the payment as always.
* **A customer who already has an order**: an ADDITIONAL invoice and its payment (`accounts_issue_invoice`, `accounts_confirm_invoice_payment`). Onboarding is
  not started again.
* **Onboarding keeps its own rules.** Where Accounts has to create the client's login first, the payment and invoice stand and the customer waits with
  Accounts; the page says so.
* **In whose name:** the chosen Accounts member (an invoice needs an owner). The payment's note, the audit row (`QUOTATION_PAID_ONLINE`) and the history
  say it was automatic. Without that person nothing is booked.
* If the booking fails after the money arrived, the payment stays *Paid*, Accounts is told, it is tried again (up to 6 times) and **Retry** books it.
* The quotation's status stays Accepted for the reports; `ba_quotations.paid_at` makes it read **Paid**.

## Delivery and retries

The paid invoice goes through `GeneratedInvoiceService.runStage`: PDF, e-mail, then WhatsApp with its settings, template and own retries
(`docs/INVOICE_WHATSAPP.md`). The scheduled run (`runQuotationPayments`, with the attendance reminders and the daily dispatch) asks Razorpay about open orders
(missed webhooks, for 7 days), books what is waiting and finishes deliveries (5 tries). **Retry** on the page does it now.

## Not covered

* Refunds are made in the Razorpay Dashboard; the CRM does not record them (Accounts reverses the payment as today).
* Quotations with different GST rates on one order: Accounts invoices them by hand.

Tests: `quotation_payments_test.sql`, "online payment API" in `api_integration.test.ts`, "pay:" in `ui_proposal_site.test.mjs`, `ui_online_payments.test.mjs`, `razorpay_gateway.test.ts`.
