# Customer interest and sales pitch (Sales pipeline, Phase 2)

Status marks: **verified** (seen running in the tests named), **decision**, **known limit**. Written 19 Dec 2026.
Plan and phases: [SALES_PIPELINE_PLAN.md](SALES_PIPELINE_PLAN.md). Migration: `supabase/migrations/20270528000100_sales_service_interest_pitch.sql`
(additive, safe to run twice, run by the owner in the Supabase SQL editor).

## 1. What the user sees

On a lead's page (Sales > My Leads > open a lead), under "Last conversation" and "Conversation history":

* **Customer interest.** One row for every service the lead has (the services chosen on the lead form). Each shows a status, and, when Sales noted
  them, the package, the price told to the customer, the billing frequency, the quantity and remarks. **Edit** opens the details of that service.
* **Sales pitch.** **Record a pitch** adds an entry: when (empty = now), the service, the package, what the customer said, how interested
  (Cold, Warm, Hot), the next action, the follow-up date, the quotation status and the demo status. The history lists the pitches newest first with
  the author. A pitch is never edited or deleted: a correction is a new pitch.

The sections load on their own. Before the migration is run they show "This section needs a database update…" and the rest of the page works.
Roles that do not work the lead (for example the technical consultant) see nothing.

## 2. The status of a service (decision)

| Status | Who sets it | How |
| --- | --- | --- |
| Interested | Sales (or the lead form: a service with nothing noted yet reads as Interested) | stored |
| Quoted | Sales | stored |
| Purchased | nobody by hand | **derived**: the lead has passed Accounts (lifecycle ONBOARDING or CUSTOMER) |
| Activated | nobody by hand | **derived**: Support confirmed the activation (`customer_services.activation_confirmed_at`) |

Nothing in the payment, Accounts, onboarding or Support-handover functions was changed. Once a lead is converted, Sales can no longer change the
status or record pitches (409): the lead is no longer being sold.

## 3. Data (verified: `supabase/tests/sales_service_interest_pitch_test.sql`)

| Table | Purpose | Notes |
| --- | --- | --- |
| `service_packages` | packages of a service: name, description, default price (whole rupees), billing frequency, active, order | unique name per service; no package or price is seeded |
| `lead_service_interests` | one row per (lead, service): status INTERESTED or QUOTED, package (id or typed name), price, billing, quantity, remarks, who and when | only for a service the lead has; `customer_services` is **not** written |
| `lead_pitch_history` | append only: pitch date, service, package, customer response, interest level, follow-up, next action, quotation and demo status, author | a response or a next action is required |

All three have RLS on and no grant to users: they are read and written only through these functions (as the signed-in person):
`service_packages_list`, `service_package_save` (Managing Director only), `lead_interests`, `lead_interest_save`, `lead_pitches`, `lead_pitch_add`.

The **price is information**: it is what Sales told the customer. No quotation, deal amount, invoice, payment or GST calculation reads it, and the
server never takes a total from the browser for any money workflow. A chosen catalogue package fills an empty price and billing frequency once,
on the server.

A pitch with a follow-up date also sets the lead's own follow-up date (`customers.next_follow_up_at`, the one the dashboards read), and writes a
`PITCH_RECORDED` activity; saving details writes `INTEREST_SAVED`. Both are audited (`PITCH_RECORDED`, `INTEREST_SAVED`, `SERVICE_PACKAGE_SAVED`).

## 4. Who may do what (database-enforced; the screen only hides)

See the table in [ROLE_AND_PERMISSION_MATRIX.md](ROLE_AND_PERMISSION_MATRIX.md). In short: whoever may work on the lead (its owner, the Team
Lead who sees that owner, the Department Head of the department, the Managing Director); another member, another department, Support, Accounts and
clients get 404. Only the Managing Director creates or changes a package. Verified refusals: another member of the same team, a Team Lead of
another team, a Department Head of another department, a Support member, signed out, direct table access.

## 5. API (verified: block "Sales pipeline Phase 2" in `supabase/tests/api_integration.test.ts`)

| Route | Purpose |
| --- | --- |
| `GET /pipeline/service-packages[?includeInactive=true]` | active packages (inactive ones only for the Managing Director) |
| `POST /pipeline/service-packages`, `PATCH /pipeline/service-packages/:id` | Managing Director only; returns the list including inactive ones |
| `GET /pipeline/customers/:id/interests` | the lead's services with what Sales noted |
| `PATCH /pipeline/customers/:id/interests/:serviceCode` | only the keys sent change, `null` clears one; status INTERESTED or QUOTED |
| `GET /pipeline/customers/:id/pitches`, `POST /pipeline/customers/:id/pitches` | the history (newest 200), add one |

Bodies are validated by the same Zod schemas as the form (`shared/validation.ts`, block "Sales pipeline Phase 2"): unknown keys are refused, so an
owner id, an author or a status of PURCHASED cannot be sent (422). The database checks again.

## 6. Rollout

1. Deploy the code. Nothing changes for users; the two sections say "database update needed".
2. The owner runs `20270528000100_sales_service_interest_pitch.sql` in the Supabase SQL editor. The sections start working.
3. The Managing Director adds packages (no screen yet, see below). Until then Sales picks "Another package (type it)".

## 7. Known limits

* Since 20270711000100 the packages come from the package catalogue (docs/QUOTATION_CART_AND_PROPOSALS.md, "Packages and prices"): a catalogue package with a CRM service is copied into `service_packages`
  by trigger. Change it there; a direct change to the copy is overwritten by the next change of the catalogue package.

* **No screen to manage packages yet** (API only). A small Managing Director screen is a follow-up.
* The sections are on the lead page only, not on the Potential page. Interests and pitches are not in reports, the board filters or the Sales
  Automation API yet (Phase 4).
* "Quoted" and the pitch's quotation status are typed by Sales; they are not linked to the quotations module.
* The pitch history shows the newest 200 entries.
* Not verified: the screen against the real API and database (the browser test uses a fake API).
