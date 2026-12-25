# Product pitch and price versions of a lead

Migration `supabase/migrations/20270621000100_lead_pitch_pricing.sql` (run after `20270620000100_lead_interactions.sql`; safe to run twice).
PR 4 of the plan in `docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md`. The lead workspace (`docs/LEAD_WORKSPACE.md`) gets a **Pitch & Pricing** tab.

## Product pitch

`lead_pitches`: one append-only row per event: **which product** (and optionally which catalogue package), **what happened**, notes, who and when.

* A person records **Pitched** or **Declined** (a decline needs the reason). **Quoted, Purchased and Activated** are different events: they are reserved for the quotation, payment and
  activation steps and are refused when typed (the API schema refuses them too). Nothing in this PR writes them yet; the quotation and payment flows are unchanged. *Decision.*
* The tab shows where each product stands (the latest event per product) and the full list.
* A first **Pitched** on a lead that is still New, Assigned or Contacted moves it to **Pitch in progress** (the sales stage of PR 2, with the history row) and a New lead to Contacted.
* The same event for the same product by the same person within 30 seconds is refused (a double click).
* Only for a lead or a potential customer; refused for a customer and for a lead with Accounts for payment confirmation.

## Package and pricing

`lead_price_versions`: one append-only row per price version. The price is **worked out by the database with the engine the quotations use** (`private.ba_quote_calc`): the package's
catalogue price, its GST rate and its maximum discount. **The browser sends only the package, the quantity, the discount % and whether GST applies**: a price, GST rate or total in the
request is refused (422), so no screen can change a number. The catalogue price changing later does not change a saved version.

* **Revision history:** a new version marks the earlier one *Superseded*, keeps the previous total and needs the reason for the change. At most 50 versions a lead; a unique index allows one current version.
* **Discount:** above the package's limit it is refused (403). Any discount at all marks the version **needs approval**. A version is an **internal working price, never shown to the customer**:
  the only way a price reaches the customer is a quotation, whose approval flow (`docs/QUOTATIONS.md`, the CEO's approval, no PDF without it) is untouched. So a discount here cannot bypass approval. *Decision.*
* A package with no confirmed price cannot be priced; the screen does not offer it.
* **Who:** the same people as the quotation price list (Sales Team Members, Team Leads, Department Heads, MD; **not Telecallers**), and only for a lead they may work on. A Telecaller still records pitches
  and sees "the price list is not open to your role". Everyone else gets "not found". The price tables have RLS on and no grants.
* Every version is on the timeline (`PRICE_VERSION`) and in the audit log (`LEAD_PRICE_VERSION_ADDED`, with the total, discount, previous total and reason).
* **Preview:** "Work out the price" calls the same function without saving; what is shown is the database's answer.

## API and code

`GET/POST /pipeline/leads/:id/pitches`, `GET/POST /pipeline/leads/:id/prices`, `POST /pipeline/leads/:id/prices/preview`; `shared/leadPricing.ts` (strict schemas), `LeadPricingService`, `LeadPricingRepository`,
`src/components/leads/PitchPricingTab.tsx`.

## Rollout

The code works before the migration is run (the tab shows the database's "function not found" error; everything else is unaffected). Additive: 2 tables and 4 functions; no existing function or table is changed; nothing is deleted.

## Tests

`supabase/tests/lead_pitch_pricing_test.sql` (database: the numbers, a browser price ignored, versions and supersession, the discount limit and approval flag, who may read and write, a Telecaller, direct table access, a customer),
the "Pitch records and price versions" block of `api_integration.test.ts`, `lead_pricing.test.ts` (shapes), `ui_lead_pricing.test.mjs` (the tab at 1280 and 390 px).

## Not here

Linking a quotation to its price version, writing QUOTED / PURCHASED / ACTIVATED automatically, and the demo, follow-up and quotation tabs are PR 5; reports are PR 6.
