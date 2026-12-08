# BA Business Research page: mobile-first cards (approved 8 Dec 2026)

## Why
The owner found the page complicated: 12 sideways-scrolling tabs plus 8 summary boxes. Most Business Associates use a phone and are not
technical. Goal: one simple path down the page, attractive, easy for a non-technical person.

## Approaches
- **Vertical list of section cards (picked).** Each card shows one plain headline and opens in place when tapped; all start closed. It scrolls the way phones
  normally do, and everything in the report is visible at a glance.
- Swipe carousel: rejected. It hides most sections behind swipes and is hard to scan.
- Keep the tabs and restyle them: rejected. Still 12 hidden choices on a phone.

## Design
- Header: back link, business name, city/category, one status line, one main button (Generate / Cancel / Download PDF).
- Cards, in order: Overview, Website, Instagram & social, Google listing, Competitors, Gaps & products, Sales pitch, Sources, Edit & download PDF.
  All cards start closed; tapping a card opens or closes it (several can be open).
- **Google listing only** (owner's decision): the Google rating, review count and "Open Google Reviews" are removed from the page.
- **Competitors**: one small card per competitor instead of a wide table. The features a competitor has that were not found for the client
  are highlighted ("They have, the client does not").
- The 8 summary boxes are removed; each card's headline carries its figure.
- Data, API, permissions, the once-per-client rule and the PDF/pitch editors are unchanged. Desktop shows the same list in a centred column.

## Later (planned, not in this change)
Competitor research accuracy: competitors must match the client's industry and area. To be planned separately (the n8n workflow's competitor
search and the CRM's screening), after this UI change.
