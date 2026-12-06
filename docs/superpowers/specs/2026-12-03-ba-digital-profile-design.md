# Business Associate: Digital Profile of the client (website + social), first slice

Date: 3 Dec 2026. Branch: `claude/ba-digital-profile`, cut from `claude/ba-sales-pipeline` because it needs PR 1's lead page. PR 1 is open, so nothing here is committed to that branch.
Parent design: `2026-12-02-ba-sales-intelligence-design.md` (this is the first piece of its "research engine", PR 3).

## Intent

Before a demo, a Business Associate (BA) wants to know what a client looks like online without searching Google and Instagram by hand.
Today the lead has only the "Research the client online" panel in Scope of Project: one web search that suggests 14 text fields.
The **Digital Profile** is a dedicated page for one lead that shows, with proof, what the client's website and social presence are.
Every finding says where it came from and when it was checked, and anything not confirmed says Unknown. The BA is never handed an invented fact.

## Goals

1. A **Digital Profile** page per lead, opened from the lead page (and from the Scope research panel).
2. **Website analysis** of the client's site, done on our server with no AI and no paid credits, so it can be refreshed freely.
3. **Social profiles**: the platform links found (Instagram, Facebook, LinkedIn, YouTube, X and others) with the handle, each with its source.
4. Each check shows **Found / Not found on the home page / Unknown**, an evidence link and a "checked at" time.
5. "Observed gaps" for the sales conversation, derived only from the "Not found" checks (no AI, no invention).
6. Works locally with `npm run dev` against the staging database, so the BA can check it before anything is deployed.

## Non-goals (later slices)

Competitor discovery and comparison (needs a business-discovery source such as Google Places and billing approval); AI sales recommendations,
pitch and objections; Obscura / Chromium / Cloudflare Browser Run; job queue and background worker; confirming one of several look-alike businesses;
follower counts or posts from the social platforms; PDF download; a Digital Readiness Score; the tabbed lead workspace.
The existing Scope research panel and its table are not changed.

## Anti-goals (failure even if it "works")

- Saying a client has no website, no WhatsApp, no booking, and so on, when we only did not find it on one page. Wording is always "Not found on the home page".
- Any value that no fetched page shows. No guessing, no AI-written facts in this slice.
- Reaching internal addresses, or following a redirect into one (server-side request forgery).
- Scraping a page behind a login, a CAPTCHA, or a platform that blocks automated access. Social platforms are never fetched in this slice.
- A BA seeing another BA's lead, or a non-BA reading anything.
- Spending credits or sending data to a third party without it being visible. This slice sends nothing to any third party.

## Constraints

- Follows `AGENTS.md`: layers (UI → route → controller → service → repository → database function), Zod in `shared/validation.ts` (BA block), types in
  `shared/contracts.ts`, `security definer` + `set search_path = ''`, permission checks in the database, migration safe to run twice and pasteable in the SQL editor.
- New migration timestamp must be later than `20270328000100`: **`20270329000100_ba_digital_profile.sql`** (re-check `origin/staging` before merging).
- No new npm dependency. The repo has no HTML parser; the analyzer reads only the few signals it needs with bounded patterns (limit noted in code).
- Must run on Cloudflare Workers as well as Node: use `safeGet` from `server/net/safeFetch.ts` only (it already works in both).
- Staging only. Nothing runs against production. The BA login on the test site is the QA Business Associate.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| **A (chosen)** | Own page + own table `ba_digital_profile`, own API route, server-side analyzer using `safeGet` | One new migration; checks are free, repeatable and independent of the paid search |
| B | Put the results into the existing `ba_client_research` row | No new table, but the free facts would only update when the paid Tavily/Claude search runs and be cached 30 days with it |
| C | Job queue and browser worker now | Right shape for Obscura/Chromium later; far more than this slice needs |

The owner delegated the "how"; A is my call.

## Design

### Page
A new BA page `digital-profile` (not in the sidebar; reached from the lead page "Digital profile" button and a link under the Scope research panel; Assigned Leads already opens that lead page),
URL slug `digital-profile`, target `contactId`. Header: business name, city, lead temperature, "Last checked …" and a **Check again** button.

1. **Website**: the website being analysed, with its source ("typed by you", "from the Scope profile", "found in research"). The BA can type or change it
   (this is the minimal "confirm which business" step). Then the check table, grouped:
   - Basics: reachable (HTTP status), works on HTTPS, response time, page size.
   - Content: page title, meta description, canonical link, Open Graph tags, structured data (JSON-LD types).
   - Mobile: viewport tag present (a signal, not proof of a mobile-friendly site).
   - Contact and conversion: contact form, WhatsApp link, phone link, e-mail link.
   - Tools recognised on the page: chat widget, appointment booking, online shop / payments, analytics / ad pixel (named when recognised).
   - Site files: `robots.txt`, `sitemap.xml`.
   - "This page builds itself with JavaScript" notice when the HTML is nearly empty; those checks then show **Unknown**, not "Not found".
2. **Social profiles**: platform, handle, link, "found on website" or "found in research (source)". Followers, posts and activity show
   "Not collected: platforms restrict automated access".
3. **Observed gaps**: a plain list generated in the browser from the "Not found on the home page" checks (for example "No WhatsApp link found on the home page").
4. If a Scope research result exists, its summary is shown read-only at the top with a link to apply fields in Scope. Nothing is copied automatically.

Empty, loading, error, permission-denied and "not set up yet" (migration missing) states are handled on the page. The Check button is disabled while running.

### Data
Table `public.ba_digital_profile`: `id`, `contact_id` (fk `ba_contacts`, cascade), `website_url text` (nullable: no website known), `website_source text`,
`analysis jsonb` (object, size-checked), `social jsonb` (array, size-checked), `created_by`, `created_at`. One row per run; the latest is shown, earlier runs are kept.
RLS on, no grants to `authenticated`.

Functions (all `security definer`, `set search_path = ''`, revoked from `public, anon`, granted to `authenticated`):
- `ba_digital_profile_begin(p_contact uuid)`: checks the caller owns the contact via `private.ba_my_contact`, applies a limit of 50 runs per person per day (India time),
  returns the business name, city, website candidates (Scope profile `website`, latest research website suggestion if `VERIFIED`, social links from the latest research sources).
- `ba_digital_profile_record(p_contact, p_website, p_source, p_analysis, p_social)`: validates shapes, inserts, returns the stored run.
- `ba_digital_profile_latest(p_contact)`: no web call; whoever `private.ba_can_read` allows (BA, Team Lead, Department Head) may read.

### API
`GET /ba/contacts/:id/digital-profile` (latest or null) and `POST /ba/contacts/:id/digital-profile` with `{ website?: url }`.
The service validates with Zod, calls `begin`, runs the analyzer, calls `record`. The analyzer is a pure function over fetched text so it can be unit-tested
without the network: `server/ba/digitalProfile.ts` (`analyzeHtml`, `findSocialLinks`) plus a thin `runWebsiteCheck` that does the fetching.

### Fetching rules
- Only `safeGet` (http/https, standard ports, every redirect hop re-checked, 10 s timeout, 2 MB cap). The BA-typed URL is normalised and passed through `assertPublicUrl`.
- Requests per run: the home page (`https://` first; `http://` only to report that HTTPS does not work), `/robots.txt`, `/sitemap.xml`. Three requests at most, one after another.
- The fetched page is data. Only the listed signals are read; text is clipped (title 200 chars, description 400) and shown by React as text. No HTML is ever rendered.
- A check is **FOUND** (matching evidence in the page), **NOT_FOUND** (page fetched and complete, signal absent: shown as "Not found on the home page"), or **UNKNOWN**
  (fetch failed, page looks JavaScript-built, or the check cannot be made). Every check carries `evidenceUrl` and `checkedAt`.

### Edge cases
No website known → the page says so and offers the field ("No verified website found", never "no website"). Site down, timeout, blocked or non-HTML response →
reachable shows the reason and every other check is Unknown. Redirect to an internal address → refused with a clear message. Double click → the Check button is disabled while a run is in progress
(the database only locks the contact during `begin`, so two overlapping runs from two tabs are possible; they just store two rows, which is harmless). Same URL twice in one run → one request. Very large or binary pages → capped at 2 MB, non-HTML ignored. Older database without the
migration → the page shows "Digital profile is not set up on this database yet" and the rest of the dashboard is unaffected.

### Impact on existing features
None changed. Reused read-only: the latest research row (for candidates and the summary). Adds one route group, one page, one table. Home, Lead Pipeline, Scope and Quotations are untouched except for one button.

### Tests
- Unit (`supabase/tests/ba_digital_profile.test.ts`, added to `run-unit.sh`): the analyzer against fixture HTML (a full site, a bare page, a JavaScript-only shell, a page with WhatsApp / Calendly / Tawk / Shopify signals, hostile HTML), social-link extraction, URL refusal (localhost, private IPs, credentials).
- Database (`supabase/tests/ba_digital_profile_test.sql`, one line in `run.sh`): another BA, a Telecaller and an unrelated user cannot begin / record / read; the Team Lead can read; the daily limit; invalid JSON shapes refused; safe to run the migration twice.
- Manual, in the browser with `npm run dev` against staging as the QA Business Associate: run on a real website, on a missing one, on a site that blocks us; screenshots kept.
- Not run locally (as before): API integration tests and Playwright; CI runs the API ones.

### Running it locally against staging (owner's decision, 3 Dec 2026)
- **Start the app with `npx vite --host 0.0.0.0 --port 3000`**, not `npm run dev`. `npm run dev` runs `scripts/copy-ocr-assets.mjs` first, which breaks on a folder path
  with spaces (the same Windows-only problem as `npm run build`). The OCR files are not needed for the Business Associate pages. Vite also serves the API under `/api/v1`.
- **`.env.local` (owner creates it; I never see the values).** The local API runs with staging's keys, so it needs the same safety variables as the test Worker or an e-mail could reach a real person:
  `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (all the **staging** project's),
  **`CRM_ENVIRONMENT=staging`**, **`PRODUCTION_SUPABASE_HOST=<production ref>.supabase.co`** (staging refuses to run without it), **`STAGING_CATCH_ALL_EMAIL`** (the shared test inbox),
  `AUTOMATION_TEST_RECIPIENTS`, and `VITE_CRM_ENVIRONMENT=staging` (shows the TEST ENVIRONMENT label). Optional for this slice: `TAVILY_API_KEY` and the Anthropic key (only the old Scope research needs them).
  The Digital Profile check itself needs none of the paid keys. Without `CRM_ENVIRONMENT=staging` the guard is off, so the app must not be started until it is set.
- **Sign-in is the owner's.** The login form sends the password to the staging Supabase host, so the owner signs in as the QA Business Associate in the browser pane; I take over from there.
- **Test data.** The QA Business Associate currently has no leads, and a Business Associate opens only leads handed to them (a lead they type on *Leads* does not become an openable contact).
  Needed before the manual check: a lead handed over to the QA Business Associate, either by QA Telecaller handing one over, or by running staging's `20270327000100_telecaller_ba_sync.sql`
  and linking the two QA accounts in *Demo setup*. Until that migration is run, *Assigned Leads* and *Demo Management* show errors locally; they are not this feature's bugs.
- Do not book a demo or send anything during local checks unless the guard is confirmed on (`/api/v1/health` shows `"environment": "staging"`).

### Rollout
1. Build and check locally against the **staging** database.
2. The migration `20270329000100_ba_digital_profile.sql` is run on the staging database by the owner (or by me only on the owner's explicit go-ahead).
3. Merge by pull request into `staging` as before. The code is safe before the migration is run (the page says it is not set up).

## Decisions I made (please check)

- The page is reached from the lead and is not a sidebar item.
- The website to analyse is chosen in this order: typed on the page, the Scope profile website, a VERIFIED research suggestion; the BA can always override.
- Three requests per run (home page, robots, sitemap). Not crawling further.
- A 50-runs-a-day limit per person (the checks are free, the limit only protects the outbound requests).
- Tool recognition is a fixed list of well-known vendors (chat: Tawk, Tidio, Crisp, Intercom, Drift, HubSpot, Zendesk, LiveChat; booking: Calendly, Setmore, Acuity, Booksy; shop / payments: Shopify, WooCommerce, Razorpay, Stripe, PayPal, PayU, Cashfree). The builder may extend it.
- Observed gaps are computed in the browser from the stored checks, not stored.

## Left to the builder

Exact visual layout (follow `TasksPage.tsx` / `ScopePage.tsx` styles and `ui.tsx`), the full vendor signature lists, wording of the gap sentences, and the migration's helper names.
