# Price versions of a lead

Migration `supabase/migrations/20270708000100_lead_price_versions.sql` (safe to run twice). A **Pricing** tab in the lead workspace (`docs/LEAD_WORKSPACE.md`).
Product pitches already exist (`docs/SALES_SERVICE_INTEREST_PITCH.md`); this adds the price a salesperson works out for a lead, with its revision history. *verified* = seen in a test run; *decision* = chosen on purpose.

## What it does

`lead_price_versions`: one append-only row per price version. The price is **worked out by the database with the engine the quotations use** (`private.ba_quote_calc`): the package's
catalogue price, its GST rate and its maximum discount. **The browser sends only the package, the quantity, the discount % and whether GST applies**: a price, GST rate or total in the
request is refused (422), so no screen can change a number. The catalogue price changing later does not change a saved version.

* **Revision history:** a new version marks the earlier one *Superseded*, keeps the previous total and needs the reason for the change. At most 50 versions a lead; a unique index allows one current version.
* **Discount:** above the package's limit it is refused (403). Any discount marks the version **needs approval**. A version is an **internal working price, never shown to the customer**:
  the only way a price reaches the customer is a quotation, whose approval flow (`docs/QUOTATIONS.md`, the CEO's approval, no PDF without it) is untouched. So a discount here cannot bypass approval. *Decision.*
* A package with no confirmed price cannot be priced; the screen does not offer it.
* **Who:** the same people as the quotation price list (Sales Team Members, Team Leads, Department Heads, MD; **not Telecallers**), and only for a lead they may work on. Telecallers see "the price list is not
  open to your role"; everyone else gets "not found". Only for a lead or potential customer, not for a customer or a lead with Accounts for payment confirmation. The table has RLS on and no grants.
* Every version is on the timeline (`PRICE_VERSION`) and in the audit log (`LEAD_PRICE_VERSION_ADDED`, with the total, discount, previous total and reason).
* **Preview:** "Work out the price" calls the same function without saving.

## API and code

`GET /pipeline/leads/:id/prices`, `POST /pipeline/leads/:id/prices/preview`, `POST /pipeline/leads/:id/prices`; `shared/leadPricing.ts` (strict schema), `LeadPricingService`, `LeadPricingRepository`,
`src/components/leads/PricingTab.tsx`.

## Rollout

The code works before the migration is run (the tab shows the database's "function not found" error; everything else is unaffected). Additive: 1 table and 2 functions; nothing existing is changed or deleted.

## Tests

`supabase/tests/lead_price_versions_test.sql` (the arithmetic, a browser price ignored, versions and supersession, the discount limit and approval flag, who may read and write, a Telecaller, direct table access, a customer),
the "Price versions of a lead" block of `api_integration.test.ts`, `lead_price_version.test.ts` (shapes), `ui_lead_price_versions.test.mjs` (the tab at 1280 and 390 px).

## Not here

Packages and their prices are kept on *Packages and prices* (docs/QUOTATION_CART_AND_PROPOSALS.md). A version holds the price of the day it was saved; how long an offer is valid is the quotation's own date.

Linking a quotation to its price version is not done: the version is a working price. Demo, follow-up and quotation tabs and reports are not part of this change.
