# Quotation cart and web proposals

Migration: `supabase/migrations/20270520000100_quotation_cart_proposals.sql` (run by hand in the Supabase SQL editor; safe to run twice).
The screens and the API work before it is run: the cart and the proposal panel simply do not appear, and the booking form asks no pincode.

## The journey

Telecaller (Crocodial) → Appointo booking (business details, now with **pincode**) → Business Associate (lead, research, demo) →
quotation built in the **package cart** → **web proposal** (link) → WhatsApp → the client accepts or asks for changes → the Business Associate revises
and republishes on the same link. Acceptance is not payment: invoicing stays with Accounts.

## Package catalogue (`catalog_packages`)

* One row per package ID; categories AUTOMATION, CHANNEL, RECHARGE, ADDON; plans MONTHLY, SEMI_ANNUAL, ANNUAL, ONE_TIME, PER_TEMPLATE,
  QUANTITY, RECHARGE. Recharge rows carry tier, message type and rate per message (never below Rs 0.16: a CHECK and the validation say so).
* `purchasable = false` marks a pricing-policy row (the recharge floor): shown in the cart as a note, never sold, never priced.
* `price is null` means **no confirmed price**. Such a package may sit in a draft (with a proposed price, flagged `PRICE_PENDING`), but the
  trigger `ba_quotations_price_pending` refuses FINAL (and the PDF claim) until a Super Admin or the Sales Department Head confirms it.
* Import: Settings › price list (`ServicePrices`) › *Package catalogue*: the pricing workbook (.xlsx) is read in the browser
  (`src/lib/catalogWorkbook.ts`: headings found by name, category from a column or the sheet name, nothing guessed, problems listed) and
  sent to `catalog_import` (adds and updates by package ID, never deletes). **Known gap:** "Pricing Plan Amuwa.xlsx" was not available when this
  was built, so the 108 package IDs are not loaded; import the workbook on each environment.

## Cart (quotation editor)

`src/components/quotations/CatalogCart.tsx` inside the existing `QuotationEditor`: category filters, search by name or ID, service cards with
their packages, Add to cart, and a sticky cart (quantity, plan switch, discount, remove, subtotal, discount, GST, payable). A cart line is
`{ packageId, quantity, discountPct, description }`: `private.ba_quote_calc` takes the price, GST, name and plan from the catalogue and ignores any
price the browser sends (except the proposed price of an unpriced package). Discount limits and the CEO discount approval are unchanged.
Price-list lines (`serviceCode`) still work as before.

## Web proposal (`quotation_proposals`, one per quotation number)

* The owner only (`proposal_mine`): `proposal_prepare` (insights drafted in the browser from the stored n8n research, verified items only —
  `src/lib/proposalInsights.ts`; theme from the industry preset), edit and `proposal_approve_insights` (changing them clears the approval),
  theme (preset, or AI tokens accepted only if they pass the WCAG checks in `server/proposals/theme.ts`, otherwise the preset), **Preview**
  (`proposal_get.preview`: exactly what publishing would show), `proposal_publish`.
* Publish needs: the latest revision FINAL or SENT (so its discount is approved and every price confirmed), validity not passed, insights
  approved, a theme. Each publish is a new version (snapshot kept in `quotation_proposal_versions`) on the **same token**; the earlier answer
  is cleared. The link expires at the end of the quotation's last valid day (India time).
* Token: 24 random bytes, URL-safe; the link is `/proposal/<token>` on the CRM's own domain. The public API (`GET /public/proposals/:token`,
  `POST /public/proposals/:token/respond`) uses the service role behind rate limits, sends `no-store` and `noindex`, and returns only the
  snapshot: business name, first name, category, city, approved insights, solutions, the investment (catalogue prices and the database's
  totals), validity, payment terms, timeline and the Business Associate's name, phone and e-mail. No notes, call history, price list or
  approval detail. An expired link shows only who to contact.
* The answer names the version it was given on; acceptance of an older version is refused, a second acceptance is refused, acceptance moves
  the quotation SENT → ACCEPTED. Both answers notify the owner (changes requested: urgent) and are audited.
* Tracking: Quotations › *Web proposals* (`ProposalsPage`): state (Draft, Published, Sent, Viewed, Accepted, Changes requested, Expired —
  lifecycle, delivery and response are kept apart in the table), amount, dates, views, last view, answer. `?preview=1` views are not counted.

## WhatsApp

Only the Business Associate's **Send via WhatsApp** click sends the quotation link; creating, finalising and publishing send nothing.
`proposal_whatsapp_request` queues one message per proposal, version and number (dedupe key). A resend (after a confirmation in the screen)
queues it again, also one already sent (20270718000100), but never one still being sent or accepted less than a minute ago. The screen shows
Sending, Sent (accepted by WhatsApp), Failed or Not sent with the reason.

**With `QUOTATION_WHATSAPP_TEMPLATE` (the test site: `quotation_generated`, Utility)** the link goes only through the WhatsApp API and number of the
demo messages, in the language `QUOTATION_WHATSAPP_LANGUAGE`, with five variables: client name, quotation link, valid until (date), its time
(11:59 PM IST of the last valid day), Business Associate. A refusal is shown as Failed; there is no fallback to another template or the webhook.
The answers to a negotiation do not use this template: they keep the webhook below, and are SKIPPED when none is connected.

**Without it** the dispatch run sends it through `server/proposals/whatsapp.ts` to `QUOTATION_WHATSAPP_WEBHOOK_URL` (else `WHATSAPP_WEBHOOK_URL`) with
`stage_code = QUOTATION_PROPOSAL`, the customer and business name, the link and the Business Associate. The Appointo demo webhook is not used.
Mode `AUTOMATION_MODE_PROPOSAL_WHATSAPP` (else `AUTOMATION_MODE`), **dry run by default**; staging posts only to `AUTOMATION_TEST_RECIPIENTS`.
Busy (408, 429, 5xx, timeout) is retried after 10 and 30 minutes, three attempts; delivery reports arrive on the existing status endpoint with
`ref = proposal-whatsapp:<id>`. The WhatsApp builder needs a route for `QUOTATION_PROPOSAL` before live use.

## Pincode

`customers.pincode` (six digits, first not 0). The booking form asks it when the lead has none; `demo_business_pincode` fills it only when
empty (the booker's permission, as the other details); the Business Associate's lead shows it with the address.

## The price sheet in the catalogue (20270521000100, December 2026)

* **Seeded from "Pricing Plan Amuwa.xlsx"** (all four sheets): 108 package IDs, 30 Automation, 15 Channel, 42 Recharges, 21 Add-ons. The sheet
  fills only three prices (WhatsApp API Panel WP-API-A01 Rs 2,000, A02 Rs 8,000, A03 Rs 12,000); every other package is "Price confirmation
  required" until the Super Admin or the Sales Department Head confirms it (Service prices › Package catalogue). The seed never overwrites a
  package already in the catalogue.
* **Sheet layout** (`src/lib/catalogWorkbook.ts`): a title row per service, then one row per duration (or message type). The title row's amount
  is a *reference* kept in the description, never a package price. A recharge row takes its tier's "Per Paise Cost" and RP code; RP-03 has no
  rate on the sheet and gets none. The three RP-14 floor rows (Rs 0.16 a message) are a policy, never sold. "-" under a one-time title is one-time.
* **Known limits (decisions for Finance):** "Per Paise Cost" is treated as an internal reference: it is shown to the Business Associate only and
  never on the client's page. Recharge amounts are not computed from it. Blue Tick and the integrations carry Monthly / Semi-Annual / Annual IDs
  although their titles say one-time: kept as the sheet has them.
* **Editor:** with a catalogue the cart is the only way to add services (the old dropdown rows remain only for older quotations). For the
  Business Associate the client step is the web proposal: Save Draft → Finalise quotation → Review Proposal → Preview → Approve and publish →
  Copy link / Send via WhatsApp. The PDF is still stored as an internal copy, but it is no longer e-mailed from the Business Associate's editor.
  The Client box shows what the CRM already knows (lead source and telecaller, address, website, Instagram, appointment and Meet link,
  research date, recent calls, notes, requirements).
* **Research sections:** strengths, verified weaknesses (only where the research checked a page that loaded and did not find the feature),
  opportunities, competitors, recommended services and the client's requirements (from the contact), each with "Show in proposal"
  (`insights.hidden`). Missing or unverifiable research is never a weakness.
* **Tracking:** adds "Delivery failed" (the latest WhatsApp message of the link failed after its retries and the link was not opened).

## Tests

`supabase/tests/quotation_proposals_test.sql` (two businesses: a jeweller and a restaurant; prices from the catalogue, pending prices block
finalising, policy rows refused, recharge floor, publish rules, owner only, public view and expiry, versions, answers, WhatsApp dedupe and
retry, preview, pincode) and `supabase/tests/quotation_proposals.test.ts` (themes, insights, workbook reader, WhatsApp payload and recipients).

## The New quotation screen follows the approved design (December 2026)

On the Business Associate's page, New quotation now opens straight onto the catalogue cards, built to the approved prototype:

* three cards per row on a desktop
* each card has a service illustration, its category, the package ID range, its plans as buttons, and the sheet's service-level reference ("Sheet lists … at service level. Not applied to any duration.")
* a status pill on each card: Sheet price, Price Confirmation Required, or Pricing rule, not purchasable
* Add to cart, then Add more

The sticky cart has a − / + quantity control and changes the plan with buttons. It shows a package ID pill and a status pill on each line. The old "Proposed ₹" box is gone: a package without a sheet price is left out of the total, and the cart counts how many are waiting.

The BA page no longer has a service dropdown or Add service rows. If the catalogue is empty or fails to load, the page says so rather than falling back to them. Price-list lines on an older quotation are shown read-only, with a remove button. The Sales team's quotation page (`companyQuotationSource`) is unchanged.

## One standard price catalogue for everyone (20270522000100)

There is a single company price catalogue (`public.catalog_packages`, with no department column). Every Business Associate, and every Sales member allowed to quote, reads the same rows through `catalog_packages_list`. No Department Head step is needed. `20270522000100_standard_price_catalogue_seed.sql` only fills the catalogue with the 108 package IDs from the price sheet, using the same rows as `20270521000100`. Run it on a server where the catalogue is empty.

* It is safe to run twice, and a package that already exists is left as it is.
* Only the three prices on the sheet are set, so no price is invented and saved quotations keep their own prices.
* Packages with a confirmed price can be quoted without approval. A missing price (PRICE_PENDING) or a discount still follows the existing rules.

When the catalogue is empty, the New quotation screen no longer tells the Business Associate to ask their Department Head.

## Catalogue layout and billing types (December 2026)

* **Cards:** three per row only on a wide desktop (`2xl`); two on a laptop, one on a phone. Each card has the same height, with its Add to cart button aligned at the bottom.
  * Each card opens with a coloured illustration panel for its category.
  * A price panel shows the selected package's price, or "Price Confirmation Required", with the package ID in small print.
  * The repeated plan summary is gone.
* **Billing type:** a service the sheet bills once or per template shows that single billing, not Monthly / Semi-Annual / Annual. This covers "Blue Tick – one-time", "Template Approval – per template" and the one-time registration. Its first package ID is used, and the card says that Finance confirms which ID applies. These are unpriced, so a quotation that contains one cannot be finalised until a price is confirmed.
* **Cart:** the cart stays in view on a laptop and scrolls on its own. It holds the only Save draft and Review Quotation buttons, and the final value is highlighted. On the BA draft, the page's bottom action bar no longer floats over the cards.

## Simple catalogue (December 2026)

The New quotation catalogue is deliberately minimal:

* **Cards:** monochrome (white, black, grey), text only. Each card shows the category, the service name, one full-width row per package with its price (the selected row has a dark border), and Add to Cart. A one-time or per-template service shows a single row with its price.
* **Price Pending:** a small label appears only where the sheet has no confirmed price.
* **Not shown on cards:** package IDs, banners and long descriptions, and the floor-price rule rows. The database still enforces the floor.
* **Cart:** name, plan, − / + quantity, an optional discount %, the price, remove and the total. Save Draft and Review Quotation are its only buttons.

Prices, calculations and the database checks are unchanged.

## Editable selling price and one-step finalise (December 2026)

Migration `20270526000100_ba_quotation_price_edit.sql` (the owner runs it by hand; safe to run twice). The Business Associate's New Quotation page only; every other role's quotation function is unchanged.

* **Selling price:** the sheet price is the **standard price** and the starting selling price. In the cart the BA can type a higher selling price (no approval for the increase) and sees the standard price, the difference and the final value of the line. A price **below** the standard price is refused (a discount is the separate, approved route; its limits and the CEO approval are unchanged).
* **No standard price:** a package with no sheet price is priced by the BA in the cart. It no longer blocks finalising (no "Price Pending" step for the BA; the card says "Set price in cart").
* **Stored separately:** each line keeps `standardPrice`, `unitPrice` (the selling price) and `uplift` (selling minus standard, times the quantity). `ba_quotations.uplift_total` is the sum, filled by a trigger, for later sales and incentive reporting. No incentive rule reads it yet. `catalog_packages` is never changed by a quotation, and the client page never shows the standard price or the uplift.
* **Finalise Quotation:** one button saves, finalises (the PDF copy is still stored, as a secondary file) and publishes the web proposal: the industry theme is chosen, the insights are drafted from the verified n8n research (publishing approves them), then the **proposal URL** appears with Open Proposal, Copy Link and Send via WhatsApp. Expiry (the validity), versions, revisions and client activity tracking are unchanged and sit under "Proposal details".
* **Removed mandatory steps:** validity period (15 days by default) and payment terms are no longer required to finalise; the commercial-terms, AI-text and quotation-text forms are not on the BA page. Kept: a client, at least one service, a valid selling price, and the existing discount approval. An old AI draft must still be marked as reviewed.
* **Client page:** the Amuwa logo, "Amuwa Corporation", quotation number and date, and the Business Associate's name and phone at the top; the five sections are unchanged.
* **Before the migration is run:** the page works, but an edited price is ignored by the old database function (the saved total shows the standard price), a package with no price still blocks finalising, and finalising still asks for validity and payment terms.

### Staging test follow-up (December 2026)

* **Verified cause of the first staging test failing** (price reset to 2,000, "Enter the validity period of the quotation", "no confirmed price" warning): migration `20270526000100` had not been run on the testing database. Those three messages exist only in the older function bodies. Run it, then save again.
* A save that comes back with a different selling price than the one typed now says "Your selling price was not saved: this server's database is missing update 20270526000100", next to the cart buttons, and nothing is finalised.
* GST is a tick box in the cart; save and finalise errors appear in the cart above the buttons; the second totals block below the cart is gone for the Business Associate.
* There is no configured quotation-validity policy in the system. The 15-day default is a decision still to be confirmed by the owner.

## Personalised proposal page (redesign, December 2026)

The public proposal (`src/components/quotations/PublicProposalPage.tsx`, `ProposalView`) is laid out as a business-growth proposal in six parts:

1. **Introduction**: Amuwa logo and tagline, quotation number and date, the business name as the heading, category and city, the research
   overview (or a generic objective), and the validity. The contact's name is shown only when it is not already part of the business name.
2. **Your Business Analysis**: Strengths and Growth Opportunities (the weaknesses and the opportunities). With no research, a short
   "being prepared" message is shown; nothing is invented.
3. **Competitor Insights**: shown only when the research confirmed a competitor.
4. **Our Recommendations**: what the client said they need, the services in the quotation (marked "In your quotation"), and other
   research recommendations under "Also worth considering (not included in this quotation)".
5. **Your Quotation**: lines, subtotal, discount, GST, total and validity (the snapshot's prices, unchanged).
6. **Next Steps**: Accept, Request changes, and the BA's WhatsApp, phone and e-mail.

**Themes** (`server/proposals/theme.ts`): jewellery uses ivory, gold and dark brown; restaurant warm cream and earth; healthcare white,
teal and blue; salon soft beige and pastel; real estate navy, charcoal and gold; retail and education keep their own presets. A category
that matches no preset gets an AI-designed theme on the first prepare (`proposalFlow.ts`, the existing `/proposal/theme` AI mode, a paid
AI call); if that fails the general preset stays. Every preset passes the contrast check.

**Research** (`src/lib/proposalInsights.ts`): only sourced strengths and opportunities, third-party ratings with a source, the Instagram
audience, the verified weaknesses, confirmed competitors with their verified presence, and the gaps that a confirmed competitor shows.
Before this change, insights were drafted only on the first prepare: a proposal prepared before the research finished stayed empty for good.
`prepareProposalDraft` now drafts again whenever the stored insights are still empty, and the BA can still edit and republish them
in the proposal panel.

## Interactive proposal website (December 2026, migration 20270528000100)

The client's page is now a single-scrolling sales website in this order:
1. Introduction.
2. Meet Amuwa Corporation.
3. The business research: strengths, growth opportunities, competitor insights and recommendations.
4. "Your challenges. Our solutions.": each research problem, an arrow, and the Amuwa service that solves it.
5. Add to my quotation.
6. The interactive price: the BA's quoted lines are fixed; a sticky summary on desktop, a bottom cart bar on a phone.
7. Trusted brands: the Amuwa group's own logos from `/public/logos`.
8. View your final offer.
9. and 10. Accept or Negotiate, which notifies the Business Associate.

**Offers** (`private.proposal_offers`, written into each published version as `offers`):
- One offer per service the latest saved research recommends (`ba_research_reports`, `recommendations[].serviceCode`), at most 6.
- A service already in the quotation is shown as "Already included".
- Any other service is offered as its primary catalogue package (active, purchasable, with an approved price, not a recharge), at that price.
- A service with no approved package is not offered.
- No offers are shown when the BA hides "Recommended services".
- The package and service codes stay internal: `proposal_public_view` removes them, and the client chooses by the offer's `key`.

**Answers** (`public.proposal_public_answer`, called by `/public/proposals/:token/respond` only when the client added services or typed an expected price):
- The chosen keys are checked against the published version: each one once, still active in the catalogue.
- The server prices them (price plus GST when the quotation has GST); the browser's numbers are never used.
- An expected price is accepted only with a negotiation.
- Then the existing `proposal_public_respond` runs, with the same version, expiry, duplicate-acceptance and notification rules.
- The note the BA receives lists the added services, their total and the expected price.
- The structured choice is stored on `quotation_proposal_responses` (`addons`, `addons_total`, `expected_price`).
- Acceptance is not a payment.
- Before the migration is run, a plain accept or change request keeps working.

**Research on the quotation page** (`ResearchCard`):
- "Generate business research" is the only thing that starts the paid n8n research. Nothing starts it on create, open, save or finalise.
- The database refuses a second run while one is waiting or running.
- Saved research is reused. "Review research" opens the research workspace.
- In the proposal panel, "Reload saved research" redrafts the insights from the saved report for the BA to review and publish.
- A new paid run of an n8n report that already exists is still not offered (the owner's decision of 7 December 2026).

**Not built (no approved data):**
- Customer reviews: no approved testimonials or photos exist in the repository.
- Limited-time offers: none exist, and none are invented. The final offer shows only the real discount and validity.

## Premium proposal design (December 2026, no migration)

The client page (`PublicProposalPage.tsx`) keeps its data, APIs, prices, tracking, expiry, revisions and WhatsApp delivery. Only the look
and a few behaviours changed.

**Theme per industry, decided on the server** (`server/proposals/theme.ts` `industryTheme`, applied in `server/proposals/public.ts` and to
the CRM preview in `ProposalService`):
- The business category picks the theme when it names an industry, also for versions published earlier. A stored industry preset is shown
  with today's colours. An AI theme stays only when the category names no industry. Otherwise the neutral default (ink, stone and brass).
- Palettes: jewellery gold, ivory and deep charcoal; fashion (new: fashion, boutique, couture, apparel, saree, tailor…) blush, champagne
  and black; restaurant terracotta, cream and olive; healthcare white, blue and teal; beauty/salon soft rose, nude and plum; real estate navy,
  slate and brass; retail vibrant orange with neutrals. "Fashion studio" used to fall under retail (indigo).
- Every preset passes the existing check: body text 4.5:1 on the page and cards, white 4.5:1 on the primary colour. The accent is
  decorative. The page uses it as text only where it reaches 4.5:1.
- Consequence: "Generate theme" in the CRM no longer changes the page when the category names an industry.

**Typography and motif** (in the component, per preset): at most two families from Google Fonts (Cormorant Garamond, Playfair Display,
Lora, Nunito, Poppins, with Manrope as the default). The page sets `--font-heading` / `--font-body` on its root, because `src/index.css`
sets every element's font from those variables (headings with `!important`). Inline `fontFamily` alone has no effect there. Each industry
has a faint SVG pattern and an icon in the hero. There are no photos.

**Behaviour:**
- Section links (`#solutions`…) scroll once the content has rendered.
- Challenges and solutions: the research offers first, then every quoted service no offer covers, as "Included in your plan". It is
  paired with a matching growth point when there is one.
- One package per service can be added ("Added" with Undo).
- The pricing hint about adding services shows only when something can be added.
- "View your final offer" appears only in the summary card and the mobile bar.
- The total counts up over 200 ms and is announced through `aria-live`.
- The Recommendations card falls back to the quoted services and what they do, but only when research exists.
- Logos are larger, with their names.
- Sections reveal on scroll. Reveal and hover lift are off under `prefers-reduced-motion`.
- The page has a loading skeleton and a themed expired page.

**Still not shown (no approved data):** customer reviews (the section is left out), competitors when the research confirmed none, and
WhatsApp / Call for an associate whose CRM profile has no valid mobile number. The snapshot takes `profiles.phone`, so add it to the profile.

## Compact page and catalogue recommendations (December 2026, migrations 20270530000100 and 20270531000100)

**Recommendations beyond the quotation** (`private.proposal_offers`, redefined; no other function changes):
- After the research offers (first, unchanged), each published version also offers catalogue packages that are not in the quotation:
  - companions of a quoted WhatsApp service (registration, template approval, Blue Tick, chatbot);
  - services for the industry (gold rate and bishi for jewellers, Petpooja for restaurants, booking for appointment businesses);
  - services the saved research or the approved insights mention (Shopify, Tally, CRM, Instagram, calling, SMS, RCS, sales follow-up).
- Each one comes with a one-line reason (the offer's `benefit`) and an empty `challenge`.
- Rules:
  - Only active, purchasable packages with a confirmed price; never a recharge.
  - One package per service, and at most 8 offers.
  - Never a service already quoted. A combined line such as "WhatsApp API + Blue Tick" counts as Blue Tick.
  - At most one chatbot.
  - Nothing when the Business Associate hides "Recommended services".
- It reads the saved report and the insights only. It never starts n8n.
- The client still chooses by key. `proposal_public_answer` prices the choice from the published version and checks the live catalogue
  (unchanged).
- Versions published before the migration keep their old offers: **publish the proposal again** to refresh them.
- Before the migration runs, the page works as before.

**Page:**
- Shorter sections: about 30% less height on a phone.
- The Amuwa section shows three tiles in one row, and each research card shows three points.
- Brand logos sit in a 4-column (phone) or 8-column (desktop) grid.
- The challenge rows show only research challenges. The pricing part is now "Recommended for your business": the Business
  Associate's lines marked Included, then each extra service with its reason, price and a + button (selected: ✓, tap again to remove),
  then the quotation total before GST and the number of selected services. The summary card and the mobile bar keep the total with GST
  and "View your final offer".

**Research reaching the proposal (same migration):**
- A research recommendation names its service by code, while catalogue packages often carry no code. The offer now also finds its
  package by service name, so a research challenge gets its priced Amuwa solution. Before, only quoted services matched, which is why
  the page showed only the Business Associate's products.
- A quotation made from a customer left the proposal without a contact, so the saved research was never found. That produced the "Your
  detailed business review is being prepared" message. A trigger now fills the contact from the customer (one contact per lead), and
  the migration fills it once for existing proposals.
- After running the migration, open the quotation's proposal, click "Reload saved research", review it, then publish again. The client
  link then shows the research and the challenge → solution rows.

**Four sections:**
1. Introduction: the hero and a compact Amuwa strip.
2. Business analysis: the research cards (two points each, "Show more" for the rest) and the challenge → solution rows.
3. Your package: the cart, the summary and the brands.
4. Final offer: the payable amount and "View your final offer".

The final offer is a checkout-style sheet with the services, the original amount and discount (only when the quotation has one), GST,
the final payable amount and the real validity date. It offers "Accept quotation" and "Negotiate with {BA}". Accepting notifies the BA,
who shares the payment details. There is no online payment on this page, and acceptance never marks anything paid.

**Animations:** section reveal, an arrow nudge, a pop on add, and the sheet sliding up. All are off under reduced motion.

## Research always reaches the page; Problem → Solution shows only new services (December 2026)

* **Why the page said "Your detailed business review is being prepared".** The page showed research only from the written insights the
  Business Associate approved. A proposal published before the research was linked, or before **Reload saved research**, had none, even
  when the saved research's challenges were already in its offers. The page now also counts the overview and the challenges the saved research
  found (`offers[].challenge`), so the business analysis shows them; the message appears only when there is no research at all.
* **The Business Associate sees where the research stands** in the proposal panel: saved (with its date), running, the last run failed (with
  its reason), none saved, or the proposal is not linked to a contact. **Reload saved research** says so when nothing is saved instead of
  emptying the fields. A new, paid run is only ever started from the contact's **Generate Business Research**.
* **Problem → Solution** lists the challenges whose Amuwa service is **not** in the quotation, each with its price and **Add to Cart**. A
  challenge the quotation already solves is named once ("Already in your quotation: …"). The Recommendations card no longer repeats a
  quoted service. The cart reads **Your Quotation Cart**, with the Business Associate's lines as **Original quotation item**.
* The final offer band reads **Your personalised quotation · Quotation amount** and opens the checkout-style offer screen (a real discount only,
  otherwise the quotation's own validity date).
* Acceptance screenshots (salon example, 390 px): `docs/screenshots/proposal-acceptance/`.

## Recommendations are new services only; Add to Cart moves them into the quotation (migration 20270601000100)

* **The logic:** the complete catalogue → minus every service already in the quotation → matched with the research's problems → new,
  priced services. `private.proposal_offers` excludes a quoted service by its **service code**, or by the **service itself** (its name
  without the plan or duration), never only by its package: a quotation with WhatsApp API Panel Monthly is never offered the Semi-Annual or
  Annual panel, and one with CRM Integration is never offered CRM Integration. A research problem whose service is already quoted is no
  longer returned (before, it came back marked "included"). The quotation's own lines are never a source of recommendations, in the
  database or on the page.
* **Business problems. Our solutions.** Each recommendation is a row: the identified problem (from the research) → the recommended
  service, its benefit, its authorised price and **+ Add to Cart**. A catalogue service matched by a rule instead of a research problem says
  "Why we suggest it" with its reason; it is never labelled as a problem.
* **Add to Cart** moves the service into **Your Final Quotation** (below the Business Associate's "Original quotation item" lines), removes
  it from the recommendations, and updates the totals. ✕ in the quotation puts it back among the recommendations.
* **View your final offer** opens the checkout-style screen: the selected services, the original quotation value, the additional services,
  the approved discount (only when the quotation carries one), GST, the final payable amount, the quotation's own deadline ("This
  discounted offer is valid until …" / "This quotation is valid until …"), **Accept & Proceed to Payment** and **Negotiate**.
* **Payment:** there is no online payment integration for proposals. Accepting records the answer with the chosen services and notifies
  the Business Associate (the existing `proposal_public_respond`), who raises the invoice with the payment details through Accounts as before;
  the page says so and never marks anything paid.
* Acceptance screenshots (CRM Integration as the original product, 390 px): `docs/screenshots/proposal-acceptance/`.

## Recommended services the Business Associate prices (migration 20270602000100)

**Why (verified on a scratch database with the seeded catalogue).** The seeded catalogue has a standard price only for the WhatsApp API Panel; no
package carries a `service_code`, and the research recommends `crm_services` codes (AI_WEBSITE, APPOINTO, WHATSAPP_API, AI_CALLING,
GBP_MANAGEMENT, SOCIAL_MEDIA_MANAGEMENT, META_ADS_MANAGEMENT) whose names differ from the package names. So before this change no research problem
ever found a priced package, every offer was dropped, and the page said "Your quotation already covers what we found." That sentence was wrong.

**The mapping (`public.research_service_map`, one central table for every Business Associate).** A research service code → the catalogue
package service it is sold as. Seeded only with what the code and data verify:

| Research service | Catalogue package | Status |
| --- | --- | --- |
| WHATSAPP_API (WhatsApp API) | WhatsApp API Panel | Verified: the same WhatsApp Business API channel (20261120000100: the service carries the message package; the catalogue sells the channel as the panel, with its recharges) |
| APPOINTO (Appointo) | none | Not mapped: Appointo is a booking app with its own e-mail account (onboarding item APPOINTO_EMAIL_ACCESS); Booking Automation is a WhatsApp automation. Similar purpose, not the same product |
| AI_CALLING (AI Calling) | none | Not mapped: two different packages match (AI Calling Package (recharges, panel & set-up), AI Calling Automation). The owner decides which |
| AI_WEBSITE, GBP_MANAGEMENT, SOCIAL_MEDIA_MANAGEMENT, META_ADS_MANAGEMENT | none | No catalogue package exists |

A research service with no mapped package is offered **as itself**: `crm_services` is the quotation's other catalogue (a service line at the
BA's typed price in `ba_quote_calc`). To add a verified pair later:
`insert into public.research_service_map (research_code, catalog_service, note) values ('AI_CALLING', 'AI Calling Automation', 'Confirmed by …') on conflict do nothing;`

**The Business Associate's prices (proposal panel → "Additional Recommended Services").** Each row shows the identified problem (or "Why we
suggest it" for a catalogue suggestion), the recommended solution, the standard price or "Standard package price unavailable", an optional selling
price, "Include as optional recommendation" and "Client must request pricing". Saved with `PATCH /proposals/:id/recommendations` →
`public.proposal_set_recommendations` (the proposal's owner, a Business Associate; stored in `quotation_proposals.recommendation_prices`; audited
as PROPOSAL_RECOMMENDATIONS_PRICED). The rule is the BA quotation's (20270526000100): any price above 0 where there is no standard price, at or
above the standard price where there is one, no Department Head step. The catalogue is never changed. The recommendations are never added to the
quotation and are not needed to finalise it. They reach the client on the next **Publish**.

**What the client sees (`offers[].status`).** PRICED: price and **+ Add to Cart** (moves into the quotation; the server prices it again from
the published version, whether package or service). REQUEST_PRICE: "Price on request" and **Request Price**, which opens the negotiation form with
"Please share the price for …" (the existing answer and notification to the BA). NO_PRODUCT: the problem with "{BA} will advise you on this". The
lead line distinguishes: services to add / services with price on request / problems with no Amuwa product yet / no additional services /
research not completed. A research problem is never hidden for want of a price. Versions published before this keep their offers (always priced).

## Default recommendations by industry (20270604000100)

Every proposal recommends additional Amuwa services by default, with or without a Business Research run:

1. **Research first:** each research problem with its service (unchanged, 20270602000100), labelled "Identified problem".
2. **Industry defaults:** from the customer's business category, company and name, labelled "Growth opportunity" (never presented as a
   verified problem). Jewellery: AIQR, Gold Rate Automation, WhatsApp Chatbot. Restaurant / café / bakery: AIQR, Petpooja Integration,
   WhatsApp Chatbot. Salon: Booking Automation, AIQR, Sales Automation. Healthcare: Booking Automation, Lead Calling Automation. Retail:
   Sales Automation, AIQR, WhatsApp Chatbot. Only active, purchasable catalogue packages.
3. **Never a quoted service:** by code, by service name, and by name without spaces or punctuation (a line "AI QR" excludes AIQR).

No price is invented: a package without a standard price is shown as Request Price until the Business Associate enters a selling price in
Recommended services before publishing. No paid research run is needed. A proposal published earlier shows the defaults after Publish again.

**No re-publish needed for an empty version (20270604000200).** A version that was published with no offers (before the research arrived,
or before the industry defaults existed) reads the live recommendations on the client page and in the client's answer, priced by the
server. A version published with offers keeps exactly what was published.

## Offer popup and at most 4 recommendations (20270604000300)

* **At most 4 recommendations** on the client page: research problems first, then the industry defaults; never a quoted service.
* **View Your Offer** (replaces "View final offer") opens a popup at once: the total before the offer, the offer percentage, the saving, the final
  payable amount and the deadline with the time left. Adding or removing a service recalculates it.
* **The Business Associate sets the offer** in the proposal panel (Client offer: a percentage and a deadline, `PATCH /proposals/:id/offer`). It follows
  the existing discount rules: a line takes the offer only when it has a standard price, an approved discount limit at or above the offer (catalogue
  package `max_discount_pct` or the Department Head's price list) and no discount of its own, so two discounts never stack. An offer no quoted service
  can take is refused (`FORBIDDEN`). It cannot outlast the proposal. It shows on the client's link at once, without publishing again.
* **The server decides the amount**: the client page shows an estimate; `proposal_public_answer` computes the discount, the GST on the reduced
  amount and the payable total, stores them on the response (`offer_pct`, `offer_discount`, `payable_total`) and writes them in the note the
  Business Associate receives. After the deadline the page shows no offer and the answer applies none. The browser never sends an amount.

## Premium industry themes, trusted brands and the offer popup layout

* **Themes** (`server/proposals/theme.ts`), picked from the lead's business category when the link is opened (also for links already sent):
  jewellery (champagne gold, ivory, black), restaurant and café, bakery (pastel pink, peach, cream), salon and spa (rose gold, blush, beige),
  healthcare (white, teal, soft blue), education (navy, royal blue), real estate (charcoal, gold, ivory), retail and fashion (black, white, lavender),
  technology (midnight blue, electric purple), manufacturing (steel grey, navy). Each has its own heading font, hero pattern and icon; every
  preset passes the readability test. Jewellery, salon and real estate names shimmer; every hero has a slowly drifting accent glow.
* **Trusted by Leading Brands** (`src/components/quotations/ProposalProof.tsx`): one moving row of nine client brands, each with its logo and name:
  Tanishq, Reliance Trends, Malabar Gold & Diamonds, PNG Jewellers, Bharati Vidyapeeth, Lodha, J.K. Shah Classes, Kolte-Patil Developers, Raymond.
  The files are in `public/logos/clients/`, taken from the owner's brand logo reference. The Amuwa group's own logos are not shown. **Before a
  release to `main` the owner confirms each business relationship and the permission to use each logo.**
* **Customer reviews**: shown only from `TESTIMONIALS` in the same file (approved quotes and photos only); empty today, so hidden.
* **Offer popup** with a live offer: "Your exclusive business offer", "Unlock N% Savings", the deadline and time left, original quotation struck
  through, special discount, final payable amount and "You save", then Accept Offer / Negotiate Offer. All animations stop with reduced motion.
## Automatic offer (20270604000400)

* The owner's rule: every proposal gets an offer on every product. On the client's **first visit** to the link (not the Business Associate's
  preview) the server sets a random whole 5–10 %, valid until 23:59 India time on the third day after (never beyond the proposal's validity).
* Once per proposal: it is not renewed after its deadline and never restarted after the Business Associate changed or removed it
  (`quotation_proposals.offer_decided`). The Business Associate can still change or remove it in the Client offer box.
* Every product takes an offer up to 10 % without a separate limit; an approved limit below the offer still applies, and a line with its own
  discount takes none (no stacking). The server computes the amounts and enforces the deadline as before.

## Motion: the industry worlds, the title, the wrapped offer

The client page is the same page with the same data and rules; this is how it looks and moves. Nothing here asks the server for anything new (no research
run, no new endpoint, no migration). Files, all in `src/components/quotations/`: `proposalPalette.ts` (the colours), `proposalShaders.ts` (the material
behind each scene), `proposalFx.ts` (scenes, particles, confetti, the flight to the cart; its own chunk with the shaders, fetched after the page),
`ProposalMotion.tsx` (the React pieces and the stylesheet), `ProposalOfferSheet.tsx` (the pop-up), `PublicProposalPage.tsx` (the page). No animation
library was added: WebGL, canvas 2D, CSS and the Web Animations API.

* **The palette per industry** (`PALETTES`, applied by `dress()`): the server still chooses the industry and sends its tokens; the page dresses that
  preset in a full palette (a deep three-colour gradient, the light it catches, three washes for the page, the two ends of a button). A theme that is
  not a preset gets one derived from its own tokens. `proposal_palette.test.ts` requires AA contrast (4.5:1) for every text on every surface.
* **Nothing covers the quotation.** There is no opening screen (one existed until 2026-12-23): the business name is revealed inside the hero, letter by
  letter out of depth (word by word for a script whose letters join), and the page can be used from the first moment.
* **One world per industry** behind the hero, on the final-offer band and in the offer pop-up. The **material** is a WebGL shader (`PAINT`): molten gold
  (jewellery), candlelight (restaurant), layers of icing (bakery), rose-gold silk (salon), glass towers seen from below (real estate), clear water
  (healthcare), a sky of folded triangles with light trails (education), a shop window (retail), cloth under two spotlights (fashion), holographic film
  over a digital sea (technology), brushed steel plates (manufacturing), heat (fitness), night-blue silk (general). The **particles** over it are canvas
  2D (`OVER`): cut stones and glints, embers, sprinkles, petals, a network, gears, a paper plane... The light follows the pointer.
* **Never in the way of a device**: one small WebGL surface is shared by all scenes; the material is painted small and stretched (about 80,000 pixels
  on a phone); a phone runs at half the frames; a device that cannot keep up is given fewer pixels until it can; a scene stops off screen or in a
  hidden tab. Without WebGL (or while a shader fails to build) the scene is drawn with `SCENES`, the canvas 2D version.
* **The page behind the sections** (`Ambient`): three washes drifting past each other, the industry's motif sliding, a few particles (`DRIFT`). Fixed
  behind the page for the client, plain and without particles in the Business Associate's preview.
* **The skin per industry** (`LOOKS` in `PublicProposalPage.tsx`, styled by `data-skin` in `ProposalMotion.tsx`): the shape of the hero's lower edge
  (wave, curve, scallop, slant, circuit trace, notch), the corners of cards and buttons, a hairline inner frame (luxe), dashed borders (sweet), lit
  edges and a monospace kicker (tech), hard shadows (plate), the motif printed faintly on the tinted sections, and how quickly things settle.
* **On the way down**: section titles rise word by word; research cards tip up out of depth, their icons draw themselves and their points are wiped in
  one by one, figures marked last; a light travels round every card's border (three times on a phone, then it rests); a comet runs along each
  problem-to-solution arrow and the solution card answers when it lands; cards lean towards the mouse (or the finger while pressed); View Your Offer is
  drawn towards the mouse before it is reached; the brands glide, coming forward as they pass the middle, and ease to a halt under the mouse.
* **+ Add to Cart**: the service moves into the quotation at once (unchanged), sparks leave the button, a pill flies to the total in the cart
  dock and lands in sparks, a line confirms it ("… added to your quotation") and only the digits that changed roll to the new total (`Roll`). The cart dock (total and View Your Offer) is a bar on a phone
  and a floating card on a wide screen.
* **View Your Offer**: with a live offer the pop-up opens **wrapped** ("Your personalised offer awaits", the real deadline, no figure). "Reveal Your
  Offer" opens it: rays, a shock wave, a flood of light and the industry's confetti, the quotation crossed out, the discount, the payable amount counting down to its new value, the saving
  counting up, and a countdown that ticks every second from the offer's real deadline (`offer.until`). The price breakdown is folded under the buttons.
  Opened once, it stays open for that tab. Without a live offer (none, or past its deadline) the pop-up is the plain summary as before: no wrapping, no
  countdown, no invented figure. The amounts are still the page's estimate; the database computes them again when the client answers.
* **Accepting**: confetti from both lower corners and a tick that draws itself.
* **Reduced motion** (`prefers-reduced-motion: reduce`): no confetti, no flight; each scene is one still picture; every element is in its
  final place; the offer opens straight to its figures. Everything works without any of the motion.
* Tests: `supabase/tests/ui_proposal_site.test.mjs` (nothing over the page, the scene drawn, the confirmation, the wrapped offer and its
  figures, the live countdown, reduced motion, nothing fixed to the screen in the preview).

## Compact premium layout (December 2026, no migration)

Same content, data and rules; less height and one personality per trade. Where an earlier section describes sizes or cards differently, this one is right.

* **Type scale:** business name 22-24 px on a phone and 28-32 px on a desktop (the smaller for names over 30 letters), section titles 19 / 22 px, text
  13-15 px, weights up to 600, no uppercase labels. `nameSize` and `H2` in `PublicProposalPage.tsx`.
* **Hero:** the owner's rule is minimal: a slim bar (Amuwa logo and name, quotation reference), the business name, and its place and trade. No introduction,
  counts, button, card or date; do not add any. The trade's animated background stays, with its emblem (`ProposalEmblem.tsx`) from 640 px up.
* **Research:** four cards side by side on a desktop; on a phone one card whose rows open and close, the first open.
* **Problem to solution:** one slim row each, joined by a line with a travelling light (a rail down the left on a phone).
* **Quotation:** one receipt (items left, amounts right). The quotation's date and validity are under the items, the offer's deadline in the closing band and the popup.
* **Themes:** the palettes follow the owner's brief. `pageTheme` (`proposalPalette.ts`) adds automobile and hospitality **in the page only**: the server's
  `theme.ts` has no preset for them, so they are recognised from the category and the name it sends.
* `ui_proposal_site.test.mjs` checks sizes, hero height, overlaps, touch height and sideways scroll at 320, 375, 390, 430, 768 and 1280 px.

## Negotiations (20270607000200)

One conversation per proposal (`quotation_negotiations`, `quotation_negotiation_messages`; nothing in it is changed or deleted).

* **Client** (`/proposal/<token>`): Negotiate asks for the total they expect (GST included) and / or what to change; a price alone is enough. The success
  line shows only after the server saved it. The page then shows the conversation, a box to write back, and any revised price. It reads again when the
  client returns to the tab. Routes: `POST /public/proposals/:token/respond` and `/message`.
* **Statuses**: New request, Under review (the owner opened it), Counteroffer sent, Accepted (the requested price approved; "Accepted by client" once the
  client accepts the proposal), Declined. The client may negotiate again: same conversation, New request again.
* **Business Associate** (Quotations: All, Drafts, Published, **Negotiations** with the number waiting, Accepted; `NegotiationsPanel.tsx`): accept, send a
  counteroffer, decline with a reason, write, edit the quotation, contact the client, open the proposal. Routes: `GET /negotiations`, `GET /negotiations/:id`,
  `POST /negotiations/:id/review`, `POST /negotiations/:id/respond`. Only the owner answers; whoever sees the quotation may read.
* **Prices**: an accepted or counter price publishes a new version on the same link whose snapshot carries `negotiated` (total, what it was, saving, its GST).
  The quotation's own lines and total are not changed; the agreed amount is on the version, on the response (`payable_total`) and in the quotation's outcome
  note. It replaces the percentage offer (never both). It cannot be below the total with every line at its approved discount limit
  (`private.proposal_item_cap`); a lower price goes through Edit quotation and its usual approval. Publishing the same quotation again keeps the agreed price;
  publishing a revision replaces it and is recorded in the conversation.
* **Safety**: the client's answer locks the proposal, the same request twice is one; the Business Associate's answer names the last message seen, so a double
  click or an answer to something older is refused (409). A client's page showing an older version cannot accept.
* **Notifications**: the owner's bell at once (request, message, acceptance; a click opens the negotiation); the client's WhatsApp for an acceptance, a
  counteroffer and a refusal, through the proposal WhatsApp queue (`stage_code` QUOTATION_PROPOSAL, `negotiation_event`, `revised_amount`, `message`). A plain
  message sends no WhatsApp. On staging only `AUTOMATION_TEST_RECIPIENTS` are sent to.
* No research runs: a new version copies the previous snapshot.
* Trap (verified, scratch database): PostgreSQL creates a PL/pgSQL function without checking that its columns exist. Where `20270528000100` was never run,
  `proposal_public_answer` was created all the same and failed only for a negotiation with a price (`42703`, shown as "Something went wrong"). The
  negotiation migration repeats those `add column if not exists`.

## Few words, catchy lines (24 Dec 2026)

The owner's rule for the client's page: less text, more personality. Data, prices, offers and rules are unchanged; only the page's words and cards are.
Where an earlier section describes the introduction, the research or the recommendation cards differently, this one is right.

* **Hero:** Amuwa's logo, the quotation reference, the business name, its place and trade. Nothing else.
* **Your Business at a Glance:** "What's Working" and "Room to Grow" (3 points each, 2 on a phone), "Meanwhile, Nearby" (2 competitors, 1 on a phone) and
  "You Asked For". `brief()` in `proposalHooks.ts` shortens a saved point to about 12 of its own words when the page is drawn, never past a "but" or "unless"; the
  full point stays saved and is the row's tooltip. Research recommendations are not listed here: they are the cards below.
* **Your Challenges. Our Smart Solutions:** each recommended service has a hookline (5 to 12 words) from the table in
  `proposalHooks.ts`, by service and trade. A recommendation may come from the catalogue without a researched problem, so **a hookline only asks or states
  something generally true; it never says this business does something badly**. The researched problem is the line's tooltip. No line is used twice on a
  page; a service without a line, or a problem without a product, shows the research's own words.
* **A new service or trade:** add one row, or one key to a row; `proposal_hooks.test.ts` checks the lengths and that no line repeats.

## A quotation, not a brochure (24 Dec 2026)

The owner's rule: no subtitles and no explaining sentences. Do not add any back. Where an earlier section differs, this one is right.

* **Recommendation card:** the hookline, the service, its price (GST and billing period in small print) and "Add to Cart" or "Request price". No labels, no
  description, no offer percentage.
* **On a phone** the glance shows its first two groups, two points each. Competitors and what the client asked for show from 640 px up.
* **Final Quotation:** only the heading. One row per service: name, billing period, quantity, price before discount and GST (a line discount as "10% off"), so the rows
  add up to the Subtotal; then discounts, GST, the final total, the offer price if one is live, and the validity.
* **One total:** the amount stands in the quotation and in the bar at the bottom, nowhere else. "View Your Offer" is in that bar; the preview in the CRM has no bar and
  shows the button above Accept.
* **The bar** is 57 px high and spans the screen on every width. It is sticky, not fixed: at the end of the page it takes its own room, so it covers nothing however
  tall its text gets (a wider font wraps it on a 320 px phone).

## The client's own world behind the name (24 Dec 2026)

Cafe, education, jewellery, retail, restaurant, fitness and salon (also spa and beauty, the same server preset) have a picture in the hero instead of the drawn scene (`ProposalBackdrop.tsx`), and a palette
taken from it for the rest of the page and the offer pop-up. Every other industry keeps its drawn scene. Only the hero has a picture.

* **Which trade:** the server's preset, as before. `pageTheme` (`proposalPalette.ts`) separates a cafe from a restaurant in the page only: by the category, or, when
  the category names both or only an eatery, by the business name ("Brew Coffee House"); otherwise it stays a restaurant.
* **The pictures are original** (path-traced in Blender, the chalk drawn as SVG). Nothing is copied from the reference pictures, so no licence is
  needed. Sources in `docs/assets/proposal-themes/`: `python <trade>.py final`, `node chalk.mjs`, then `python post.py public/proposal-themes` (writes the
  WebP files and prints where each cut-out belongs).
* **Format:** 25:6, objects on the right, the left calm for the name. On a phone `--pp-bx` chooses which part shows.
* **Motion:** a moving object is cut from the same picture and laid back over its own shadow; only `transform`, `opacity` and the chalk's mask move. With
  reduced motion it is the finished still picture.
* **Text colour:** jewellery and retail are light pictures (`light`), so their name is dark. A wash of the picture's own colour lies under the text.

## Paying online (December 2026)

After accepting, the client pays on the same link. Where an earlier section says there is no online payment, `docs/QUOTATION_PAYMENTS.md` is right.

## Interactive quotation (December 2026, migration 20270705000100)

The client's page in this order: header (initials or logo place, name, industry and place, quotation number), "Sound familiar?" (problems), solutions
in three tabs, the brands of the client's industry, questions, Your Quotation, Accept Offer / Negotiate Offer, Pay Now (`QUOTATION_PAYMENTS.md`).
"Meet Amuwa" and "Your Business at a Glance" are gone; the full research stays in the CRM.

* **Problems** (`proposalStory.ts` `problemsFor`): researched problems, the client's requirements and weaknesses first, at most four. The trade's common
  questions only fill up to three and never claim anything about the business.
* **Three tabs, one cart** (`ProposalSolutions.tsx`): *Industry* (what suits the trade, only products the catalogue sells), *Product* (the whole
  catalogue in families; a tile turns over to its services), *Expert Recommended* (the Business Associate's reviewed list: Additional Recommended
  Services in the proposal panel). One plan per service, at most 12 added services. A service nobody grouped appears under "More services".
* **Catalogue on the page** (`private.proposal_catalogue`): active, purchasable packages (never recharges) and active services sold on their own. No
  package ID, code, discount limit or sheet reference reaches the client. No price or zero is Request Price. The answer key is made from the package and
  its price, so a price changed after the page was opened is refused, never accepted unseen. Published links show it without publishing again.
* **Brands** (`ProposalProof.tsx`): each approved brand names its industries; an industry with none has no section.
* **Questions** (`faqsFor`): what is in the cart first, then the industry; at most five.
* **Before the migration is run:** the Product tab shows the recommended and quoted products only; everything else works.
* **Known limits:** the CRM stores no client logo before onboarding, so the header shows initials. On the seeded catalogue only the WhatsApp API Panel
  has a confirmed price, so most products read Request Price until prices are confirmed (Settings › Package catalogue).

## The December 2026 price list (20270712000100)

Sources: "Amuwa Price Plans" (customer list), "Amuwa Product Guide Book & Price Plans" (20 pages) and "Amuwa Pricing Plans - Sales and Support". Decisions
of 30 December 2026: AIQR Enterprise is Rs 25,000 a year (some copies say Rs 15,000); 18 % GST is added on top ("Add GST" starts ticked on a new quotation); a "from" price or a range is set by the
salesperson and asked for by the client; the message recharge rates stay as they are. Associate (wholesale) prices are not stored anywhere in the catalogue.

* **One price source:** `catalog_packages` prices the builder, the client's three tabs and cart, discounts, the online payment and the invoice. New
  categories `PRODUCT` (AIQR, WebTara, Appointo, CrocoDial, AI CRM) and `MARKETING` (AI Video, Social Media Handling, Meta Ads Campaign).
* **New columns:** `price_from` / `price_to` (a start or a range, never a price), `features` (what the client may read), `includes_services` (what a package
  already contains: it is marked "In your quotation" and not recommended), `price_list`, `retired_at`. `policy_note` is internal and holds what is still to confirm.
* **14 packages added, 35 duplicate plans retired** (one service listed under Monthly / Semi-Annual / Annual although the list has one price). Retired is not
  deleted: `is_active = false` and `retired_at`. Saved quotations, published versions, payments and invoices keep their own figures; an extra of a published
  version keeps its price. A new or edited quotation cannot use a retired plan and says so.
* **From prices:** any role that quotes types the price in the cart, at or above the start (`private.ba_quote_calc`); a client can only ask for it.
* **One plan per service:** choosing another duration or plan in the cart changes the line instead of adding a second one.
* **Product tab:** the price list only. A service that is not on it (Google Business Profile, creatives, shoots) can still be recommended from the research at
  the price the Business Associate sets; it is not removed from the CRM.
* **Do not import the old workbook** ("Pricing Plan Amuwa.xlsx") again: an import switches the packages it lists back on.
* **To confirm with the owner:** are WebTara and Appointo yearly; are the Social Media prices per month; are the Meta Ads setup cost and ad budget included;
  loyalty points on Startup and Enterprise; Instagram Panel Rs 5,000 a year against Rs 2,000 a month; Rs 8,000 panels for 6 months or for a quarter; Utility
  11.5 paise and Marketing 76 paise against the floor of 16 paise; the 1 to 2 lakh recharge slab; prices of the six automations, CRM and Petpooja integrations.

## Trusted brands by industry (20270714000100)

* **One list** (`quotation_brands`): name, logo, industries, shown or hidden. Managed under **Service prices** (Sales Head, Sales Department
  Head) and **Wabastore Sales > Trusted Brands** (Super Admin). The database checks `private.can_manage_catalog`; changes are audited.
* **A quotation shows** a brand when it is switched on, has a logo, is mapped to the industry of the client's business category and is not the
  client's own (`shared/brands.ts`). No brands, no section.
* **No approval step** (owner's decision, 30 December 2026). Whoever adds a brand makes sure it is an Amuwa client that agreed to be named.
* **Logos:** the eighteen in `public/logos/clients/` (nine supplied by the owner on 30 December, their plain margins trimmed). "Karemal Salon" of
  the handwritten list is **Karamel Salon**, as its logo writes it.
* **Before the migration** the page shows the same eighteen built-in logos.
* **Industry rule:** the business category decides; the business name is used only when the category names no industry or just "shop"
  (`server/proposals/theme.ts`). Retail shows no brand until one is given that industry.
* **Phones** (under 640 px): the brands move in one row too, on smaller cards (31 December 2026). With reduced motion the row is still and is swiped.
* **Phones, solutions:** Industry and Expert Recommended show a box for each solution, two in a line, like Product; a tap opens its plans and button.
* **Phone boxes** end with a plus and "Tap to add", "Tap to explore" or "Tap to view", so it is clear that they open.
* **Problem cards** turn over on a tap to the Amuwa service that solves them (`fixFor` in `proposalStory.ts`). The heading says "Your business challenges" only when there is research; otherwise "Common challenges".

## The client's logo

The Business Associate who owns a proposal can upload the client's own logo (proposal panel, "Client logo"). The client's page then shows it in
place of the initials, straight away, with no republish. The CRM never fetches a logo from the internet. Migration `20270715000100`; before it is
run the upload is not offered. Without an upload, a logo file we already hold (`public/logos/clients`) shows by itself when the
quotation's business has exactly that name and industry (`knownClientLogo`, no migration needed).
