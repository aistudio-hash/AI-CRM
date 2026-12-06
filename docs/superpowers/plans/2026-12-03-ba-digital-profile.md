# Business Associate Digital Profile (website + social) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Digital Profile page per lead where a Business Associate sees, with sources and timestamps, what the client's website and social presence are.

**Architecture:** A pure analyzer (`server/ba/digitalProfile.ts`) reads fetched HTML for fixed signals; `runWebsiteCheck` fetches the home page, `robots.txt` and `sitemap.xml` through the existing `safeGet`. A new table `ba_digital_profile` and three `security definer` functions store and read runs; the usual route → controller → service → repository chain exposes `GET/POST /ba/contacts/:id/digital-profile`; a new BA page `digital-profile` shows it. No AI, no paid credit, no new dependency.

**Tech Stack:** TypeScript, Hono API, React + Tailwind, Supabase/PostgreSQL (`security definer` functions), Zod, esbuild-run unit tests, psql SQL tests.

**Spec:** `docs/superpowers/specs/2026-12-03-ba-digital-profile-design.md` (read it first; it is approved).

## Global Constraints

- Work on branch `claude/ba-digital-profile` (already created). **Do not commit or push until the owner asks.** Each task ends with a checkpoint listing changed files.
- Follow `AGENTS.md`: layers UI → route → controller → service → repository → database function; Zod in `shared/validation.ts` (BA block), types in `shared/contracts.ts` (one new block with a heading comment); no reordering/reformatting of existing code.
- Migration file: `supabase/migrations/20270329000100_ba_digital_profile.sql`; safe to run twice; pasteable in the SQL editor (no temp tables); functions `security definer`, `set search_path = ''`, `revoke ... from public, anon`, `grant execute ... to authenticated`; errors as `raise exception 'NOT_FOUND: ...' using errcode = 'P0001'` (also `VALIDATION_ERROR:`, `CONFLICT:`, `FORBIDDEN:`). Table: RLS on, `revoke all ... from public, anon, authenticated`.
- No new npm dependency. Outbound HTTP only through `safeGet` / `assertPublicUrl` / `BlockedTargetError` from `server/net/safeFetch.ts`. Three requests per run at most (home page, `/robots.txt`, `/sitemap.xml`), one after another.
- A finding is `FOUND`, `NOT_FOUND` (shown as "Not found on the home page") or `UNKNOWN`. Never write "has no …". Every check carries `evidenceUrl` and `checkedAt`.
- Limit: 50 runs per person per day (India time, `Asia/Kolkata`), message `CONFLICT: You have used today's 50 website checks. Saved results still open; new ones are possible again tomorrow.`
- Text taken from a fetched page is clipped (title 200 chars, description 400, other detail 200) and only ever rendered as React text.
- Staging only. Windows: start the app with `npx vite --host 0.0.0.0 --port 3000` (not `npm run dev`).
- Unit test command (from `AI-CRM/`): `npx esbuild supabase/tests/ba_digital_profile.test.ts --bundle --platform=node --format=esm --packages=external --outfile=.unit_dp.tmp.mjs --log-level=warning && node .unit_dp.tmp.mjs; rm -f .unit_dp.tmp.mjs`. Typecheck: `npm run typecheck`.

## Review Focus

Failure modes the spec implies; each has a test in the task named in brackets.

1. A typed address such as `localhost`, `10.0.0.5`, `http://user:pw@host`, `javascript:alert(1)`, `ftp://x.com`, or `  Example.COM  ` is refused or normalised before any request is made. [Task 1, Task 2]
2. The site blocks us (403), times out or is down: every check is `UNKNOWN` with the reason, nothing says "not found". [Task 2]
3. A JavaScript-only page (tiny HTML shell) gives `UNKNOWN` for anything not found, plus a `jsRendered: true` notice, never "Not found". [Task 1]
4. Hostile HTML: 2 MB of unclosed tags must be analysed in well under a second (no catastrophic backtracking); `<script>` inside a title is kept as plain text; huge values are clipped. [Task 1]
5. Social links: share buttons (`facebook.com/sharer…`), post links (`instagram.com/p/…`) and duplicates are not profiles; one profile listed once. [Task 1]
6. Another Business Associate, a Telecaller or a Support member cannot start, store or read a run for a contact that is not theirs; the Team Lead / Department Head can read only. [Task 3]
7. On a database without the migration the page says it is not set up, the rest of the dashboard still works. [Task 5]

---

### Task 1: Types and the pure analyzer

**Files:**
- Modify: `shared/contracts.ts` (append one block `// ---- Business Associate: Digital Profile (20270329000100)` after the `BaClientResearch` block, line ~4215)
- Create: `server/ba/digitalProfile.ts`
- Create: `src/lib/baDigitalProfile.ts`
- Create: `supabase/tests/ba_digital_profile.test.ts`
- Modify: `supabase/tests/run-unit.sh` (insert `ba_digital_profile` after `ba_research` in the `for t in` list)

**Interfaces:**
- Produces, in `shared/contracts.ts`:
  - `type DpStatus = 'FOUND' | 'NOT_FOUND' | 'UNKNOWN'`
  - `type DpGroup = 'BASICS' | 'CONTENT' | 'MOBILE' | 'CONTACT' | 'TOOLS' | 'FILES'`
  - `interface DpCheck { key: string; group: DpGroup; label: string; status: DpStatus; detail: string | null; evidenceUrl: string | null; checkedAt: string }`
  - `type DpPlatform = 'INSTAGRAM' | 'FACEBOOK' | 'LINKEDIN' | 'YOUTUBE' | 'X' | 'PINTEREST'`
  - `interface DpSocial { platform: DpPlatform; handle: string | null; url: string; source: 'WEBSITE' | 'RESEARCH'; sourceUrl: string }`
  - `interface BaDigitalAnalysis { websiteUrl: string | null; fetchedUrl: string | null; httpStatus: number | null; jsRendered: boolean; checks: DpCheck[] }`
  - `interface BaDigitalProfile { id: string; contactId: string; websiteUrl: string | null; websiteSource: 'TYPED' | 'SCOPE_PROFILE' | 'RESEARCH' | null; analysis: BaDigitalAnalysis; social: DpSocial[]; createdAt: string }`
- Produces, in `server/ba/digitalProfile.ts`:
  - `normaliseWebsite(input: string): string | null` — trims, adds `https://` when no scheme, lower-cases the host, returns `URL.toString()`; `null` for anything `assertPublicUrl` refuses or a non-http(s) scheme, credentials, non-standard port, `localhost`/private IP.
  - `analyzeHtml(html: string, pageUrl: string, checkedAt: string): { checks: DpCheck[]; jsRendered: boolean }` — the CONTENT, MOBILE, CONTACT and TOOLS checks of the home page (keys below).
  - `findSocialLinks(html: string, pageUrl: string): DpSocial[]` (source `WEBSITE`) and `socialFromSources(sources: { url: string; title?: string }[]): DpSocial[]` (source `RESEARCH`, `sourceUrl` = the source's own url).
- Produces, in `src/lib/baDigitalProfile.ts`: `observedGaps(checks: DpCheck[]): string[]` and `STATUS_TEXT: Record<DpStatus, string>` (`FOUND: 'Found'`, `NOT_FOUND: 'Not found on the home page'`, `UNKNOWN: 'Unknown'`).

Check keys produced by `analyzeHtml` (group in brackets): `title`, `meta_description`, `canonical`, `open_graph`, `structured_data` [CONTENT]; `viewport` [MOBILE]; `contact_form`, `whatsapp`, `phone_link`, `email_link` [CONTACT]; `chat_widget`, `booking`, `online_shop`, `analytics` [TOOLS]. `detail` carries the found value or the recognised vendor name (`title` text, `structured_data` JSON-LD `@type` list, `chat_widget` e.g. `Tawk.to`).

- [ ] **Step 1: Write the failing tests** in `supabase/tests/ba_digital_profile.test.ts` (same `check(ok, label, extra)` style and header as `ba_research.test.ts`), covering:
  - `normaliseWebsite('  Example.COM/Shop ')` → `'https://example.com/Shop'`; `'http://example.com'` kept as http; `null` for `''`, `'localhost'`, `'10.0.0.5'`, `'http://192.168.1.1/'`, `'http://user:pw@example.com'`, `'javascript:alert(1)'`, `'ftp://example.com'`, `'https://example.com:8443'`.
  - A full fixture page (title, meta description, canonical, `og:title`, a JSON-LD `LocalBusiness`, viewport meta, a `<form>` with an `email` input and a `message` textarea, a `wa.me/919811234561` link, a `tel:` link, a `mailto:` link, a `tawk.to` script, a `calendly.com` link, a `cdn.shopify.com` script, a `googletagmanager.com/gtag` script): every check is `FOUND`, `jsRendered` false, `title.detail` equals the title, `chat_widget.detail === 'Tawk.to'`, `booking.detail === 'Calendly'`, `online_shop.detail === 'Shopify'`.
  - A bare static page (title only, no scripts, 300+ characters of text): `title` FOUND; `viewport`, `contact_form`, `whatsapp`, `chat_widget`, `booking`, `online_shop`, `analytics` are `NOT_FOUND`; `jsRendered` false.
  - A JavaScript shell (`<div id="root"></div><script src="/app.js"></script>`, under 200 characters of visible text): `jsRendered` true; every check that is not found in the HTML is `UNKNOWN`, never `NOT_FOUND`.
  - Hostile input: `'<a '.repeat(700_000)` finishes `analyzeHtml` and `findSocialLinks` in under 1500 ms (measure with `Date.now()`); `<title><script>alert(1)</script></title>` keeps the text as the detail and a 5,000-character title is clipped to 200.
  - `findSocialLinks`: finds `instagram.com/acme_cakes` (handle `acme_cakes`), `facebook.com/acmecakes`, `linkedin.com/company/acme-cakes` (handle `acme-cakes`), `youtube.com/@acmecakes` (handle `@acmecakes`), `x.com/acme`, ignores `facebook.com/sharer/sharer.php?u=…`, `instagram.com/p/AbC123/`, `twitter.com/intent/tweet?…`, lists a profile that appears twice once, and resolves a relative or protocol-relative link against `pageUrl`. `socialFromSources` returns `source: 'RESEARCH'` and ignores non-social hosts.
  - `observedGaps`: given checks with `whatsapp` NOT_FOUND, `booking` NOT_FOUND, `viewport` UNKNOWN, `title` FOUND returns exactly `['No WhatsApp link found on the home page.', 'No appointment booking tool found on the home page.']` (UNKNOWN and FOUND produce nothing; one sentence per NOT_FOUND key among `viewport`, `contact_form`, `whatsapp`, `chat_widget`, `booking`, `online_shop`, `meta_description`, `structured_data`, `sitemap_xml`; other keys produce none).
- [ ] **Step 2: Run the unit test command; expected: FAIL** (modules missing).
- [ ] **Step 3: Add the contracts block** with the exact types above.
- [ ] **Step 4: Implement `normaliseWebsite`, `analyzeHtml`, `findSocialLinks`, `socialFromSources`** in `server/ba/digitalProfile.ts`. Approach: lower-case the HTML once; strip nothing destructive; use bounded, non-nested regexes on tag text (`/<a\s[^>]{0,2000}>/`-style with an upper bound, and a single linear scan for tags rather than backtracking patterns); visible text = HTML with `<script>`/`<style>` bodies and tags removed, whitespace collapsed; `jsRendered` = visible text under 200 characters and at least one `<script`. Add the one-line comment `// shortcut: signal patterns, not an HTML parser; upgrade to a parser if a check needs the DOM tree` at the top. Vendor lists as in the spec (chat: Tawk.to, Tidio, Crisp, Intercom, Drift, HubSpot, Zendesk, LiveChat; booking: Calendly, Setmore, Acuity, Booksy; shop/payments: Shopify, WooCommerce, Razorpay, Stripe, PayPal, PayU, Cashfree; analytics: Google Analytics / Tag Manager, Meta Pixel). `checkedAt` and `evidenceUrl` (= `pageUrl`) are put on every check.
- [ ] **Step 5: Implement `observedGaps` and `STATUS_TEXT`** in `src/lib/baDigitalProfile.ts` (no imports from `server/`).
- [ ] **Step 6: Run the unit test command; expected: all `ok -` lines, exit 0.** Then `npm run typecheck`; expected: no errors.
- [ ] **Step 7: Checkpoint:** `git status -s` lists exactly the five files above. Commit only if the owner asks.

---

### Task 2: Fetching the website

**Files:**
- Modify: `server/ba/digitalProfile.ts`
- Modify: `supabase/tests/ba_digital_profile.test.ts`

**Interfaces:**
- Consumes: Task 1's `normaliseWebsite`, `analyzeHtml`, `findSocialLinks`, types; `safeGet`, `SafeResponse`, `BlockedTargetError` from `server/net/safeFetch.ts`.
- Produces: `runWebsiteCheck(website: string, opts?: { get?: typeof safeGet; now?: () => number }): Promise<{ analysis: BaDigitalAnalysis; social: DpSocial[] }>`. Throws `AppError` `VALIDATION_ERROR` (`'Enter a public website address, for example https://example.com.'`, see `server/http/errors.ts` for the constructor) when `normaliseWebsite` returns null, before any request. Never throws for network, status or content problems: they become check results.
- Produces: `chooseWebsite(typed: string | null | undefined, begin: { scopeWebsite?: string | null; researchWebsite?: string | null }): { url: string; source: 'TYPED' | 'SCOPE_PROFILE' | 'RESEARCH' } | null` (typed, then scope profile, then research; the first that `normaliseWebsite` accepts; a typed value that is not acceptable throws the same `VALIDATION_ERROR`, a stored value that is not acceptable is skipped).

Behaviour to implement (decided in the spec):
- Request order: `https://<host><path>`; if it fails with an error (not an HTTP status) try `http://` once. Page used = the first that returned a response. `basics`: `reachable` (FOUND `HTTP <status>` for 2xx/3xx final, `UNKNOWN` with the reason for errors and for 4xx/5xx, e.g. `HTTP 403` or `timed out`), `https` (FOUND when the https request answered, `NOT_FOUND` with detail `Answered on http only` when only http did, `UNKNOWN` when neither did), `response_time` (FOUND, detail `<n> ms`), `page_size` (FOUND, detail `<n> KB`). Group `BASICS`.
- When the page answered 2xx and `content-type` contains `html`: run `analyzeHtml` and `findSocialLinks`. Otherwise (non-HTML or non-2xx) all CONTENT/MOBILE/CONTACT/TOOLS checks are `UNKNOWN` with detail `The address did not return a web page.` or the HTTP status, so the check list always has the same keys.
- `robots_txt` and `sitemap_xml` [FILES]: request `/robots.txt` and `/sitemap.xml` on the origin of the page that answered; FOUND on 2xx and (robots: body contains `user-agent` case-insensitively; sitemap: body contains `<urlset` or `<sitemapindex`), `NOT_FOUND` on 404/410 or a 2xx that does not look right, `UNKNOWN` on errors or other statuses. Skipped entirely (both `UNKNOWN`, detail `Not checked: the site did not answer`) when the home page did not answer.
- `BlockedTargetError` from any hop (redirect to an internal address) becomes `UNKNOWN` with that error's message; the run continues with the remaining requests only if the home page itself answered.
- Response bodies are decoded as UTF-8 text.

- [ ] **Step 1: Write the failing tests** (fake `get` returning scripted `SafeResponse`s and recording the URLs it was asked for):
  - Happy path: https answers 200 html with the full fixture from Task 1; `/robots.txt` and `/sitemap.xml` answer correctly; exactly three requests, in that order; `reachable`, `https`, `robots_txt`, `sitemap_xml` FOUND; `analysis.websiteUrl` and `fetchedUrl` set; `social` contains the fixture's links.
  - https throws, http answers 200: `https` is `NOT_FOUND` with `Answered on http only`; four requests (https attempt, http page, robots, sitemap) — assert the sequence.
  - 403 on the home page: `reachable` UNKNOWN with `HTTP 403`; every other check UNKNOWN; robots/sitemap not requested (one request only).
  - Timeout error (`new Error('timed out')`) on both schemes: `reachable` UNKNOWN containing `timed out`, `https` UNKNOWN.
  - `get` throws `BlockedTargetError('This address is not allowed.')` on the page: UNKNOWN with that message; no throw escapes.
  - A PDF (`content-type: application/pdf`): content checks UNKNOWN `The address did not return a web page.`.
  - `/robots.txt` returning an HTML 200 page: `NOT_FOUND`.
  - `runWebsiteCheck('localhost')` and `runWebsiteCheck('http://10.0.0.5')` reject with a `VALIDATION_ERROR` and the fake `get` was never called.
  - `chooseWebsite`: typed wins over scope and research; scope wins over research; an invalid stored scope value is skipped to research; nothing usable returns `null`; an invalid typed value throws.
- [ ] **Step 2: Run the unit test command; expected: FAIL** (`runWebsiteCheck` not exported).
- [ ] **Step 3: Implement `runWebsiteCheck` and `chooseWebsite`** as specified; default `get` is `safeGet` with `{ timeoutMs: 10_000, maxBytes: 2_000_000 }`, default `now` is `Date.now`; `checkedAt` is one `new Date().toISOString()` taken at the start of the run and used on every check.
- [ ] **Step 4: Run the unit test command; expected: all `ok -`.** Then `npm run typecheck`; expected: no errors.
- [ ] **Step 5: Checkpoint:** `git status -s` shows only the two files of this task (plus Task 1's). Commit only if the owner asks.

---

### Task 3: Database (table, functions, SQL tests)

**Files:**
- Create: `supabase/migrations/20270329000100_ba_digital_profile.sql`
- Create: `supabase/tests/ba_digital_profile_test.sql`
- Modify: `supabase/tests/run.sh` (one line after the `ba_client_research_test.sql` line, same format)

**Interfaces:**
- Produces: table `public.ba_digital_profile (id uuid pk default gen_random_uuid(), contact_id uuid not null references public.ba_contacts(id) on delete cascade, website_url text check (website_url is null or length(website_url) <= 1000), website_source text check (website_source is null or website_source in ('TYPED','SCOPE_PROFILE','RESEARCH')), analysis jsonb not null check (jsonb_typeof(analysis) = 'object' and pg_column_size(analysis) <= 60000), social jsonb not null default '[]' check (jsonb_typeof(social) = 'array' and pg_column_size(social) <= 20000), created_by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now())`, index `(contact_id, created_at desc)` and `(created_by, created_at desc)`, RLS on, `revoke all` from `public, anon, authenticated`.
- Produces: `private.ba_digital_profile_json(r public.ba_digital_profile) returns jsonb` → `{id, contactId, websiteUrl, websiteSource, analysis, social, createdAt}`.
- Produces: `public.ba_digital_profile_begin(p_contact uuid) returns jsonb` → `{business, city, scopeWebsite, researchWebsite, researchSources}`. Caller must pass `private.ba_my_contact(p_contact)` (BA's own contact, `FORBIDDEN` for non-BAs, `NOT_FOUND` for others' contacts); raises the daily-limit `CONFLICT` at 50 runs today by `private.my_id()` (India date); `business` = company else name; `scopeWebsite` = `nullif(trim(profile ->> 'website'), '')`; `researchWebsite` = the latest `ba_client_research.suggestions -> 'fields' -> 'website'` value only when its `basis = 'VERIFIED'`, else null; `researchSources` = that latest research row's `sources` array (or `[]`).
- Produces: `public.ba_digital_profile_record(p_contact uuid, p_website text, p_source text, p_analysis jsonb, p_social jsonb) returns jsonb` — `ba_my_contact`; refuses an unknown source and non-object analysis / non-array social with `VALIDATION_ERROR`; inserts; returns `ba_digital_profile_json`.
- Produces: `public.ba_digital_profile_latest(p_contact uuid) returns jsonb` — same read rule as `ba_research_latest` (`private.ba_can_read`), `NOT_FOUND` otherwise, `null` when no run.
- All three public functions: `revoke ... from public, anon`, `grant execute ... to authenticated`.

- [ ] **Step 1: Write `ba_digital_profile_test.sql`** modelled on `supabase/tests/ba_client_research_test.sql` (same header, helpers `test.login`, `test.check`, `test.must_fail`, `test.bac`, contacts "Hot Customer" owned by `ba_b`, "Second Qualified", users `ba_a`, `tc_a`, `sup_plain`, `dh_wab`), asserting:
  - `ba_a` cannot `begin` or `record` on Hot Customer (`not found`); `tc_a` cannot begin (`FORBIDDEN`); `sup_plain` cannot read latest (`not found`); `ba_b` cannot `select * from ba_digital_profile` (`permission denied`).
  - `begin` returns business `Hot Co`, city `Pune`, `scopeWebsite` `hotco.example.com` (set the profile website as that test does), `researchWebsite` null when no research; after inserting a research row whose suggestions have `website` `{"value":"https://hotco.example.com","basis":"VERIFIED","sources":[1]}` it returns that value and the research sources; a `basis` of `ASSUMPTION` returns null; `begin` output never contains the phone, e-mail, street address or notes.
  - `record` with source `OPENAI` → `Unknown website source`; analysis `[]` → `not valid`; social `{}` → `not valid`; a valid record returns `analysis`, `social`, `websiteUrl`; `latest` returns it and, after a second record, returns the newer one; earlier runs remain (`count(*) = 2`).
  - `dh_wab` can `latest` but cannot `begin` (`FORBIDDEN`); a contact never checked returns `null`.
  - Daily limit: insert 50 rows for `ba_b` today as `reset role`, then `begin` fails with `today's 50 website checks`, `latest` still works; cleanup restores state.
  - Re-running the migration file a second time as the final check changes nothing (run it with `\i` and assert the table row count is unchanged).
- [ ] **Step 2: Run the new SQL test against a database without the migration; expected: FAIL** (function does not exist). Use the throwaway PostgreSQL 16 cluster described in `docs/BA_SALES_PIPELINE_PROGRESS.md` and `supabase/tests/run.sh` for how to apply all migrations first (on Windows run the files by hand after `business_associate_test.sql`, `ba_sales_pipeline_test.sql`, `ba_client_research_test.sql`, because `run.sh` stops at `accounts_desk_test.sql` there).
- [ ] **Step 3: Write the migration** with the objects above, in the style of `20270225000100_ba_client_research.sql` (header comment, table, indexes, RLS, private json helper, three public functions, revokes and grants).
- [ ] **Step 4: Add the `run.sh` line.**
- [ ] **Step 5: Re-run the migration twice and the new SQL test; expected: no `FAILED` line, every check prints `ok`.** Then re-run `ba_client_research_test.sql` and `ba_sales_pipeline_test.sql`; expected: still all `ok`.
- [ ] **Step 6: Checkpoint:** three files changed/created. Commit only if the owner asks. **The migration must not be run on the staging database without the owner's explicit go-ahead.**

---

### Task 4: API (repository, service, route, client)

**Files:**
- Modify: `shared/validation.ts` (BA block, next to `baResearchSchema`, line ~2031)
- Modify: `server/repositories/BusinessAssociateRepository.ts` (after the research methods, line ~78; type next to `ResearchBegin`)
- Modify: `server/services/BusinessAssociateService.ts` (after `runResearch`, line ~232)
- Modify: `server/controllers/index.ts` (after `runResearch`, line ~1098)
- Modify: `server/routes.ts` (after the research routes, line ~1010)
- Modify: `src/lib/api/endpoints.ts` (after `runResearch`, line ~882; add `BaDigitalProfile` to the contracts import)
- Modify: `supabase/tests/ba_digital_profile.test.ts`

**Interfaces:**
- Consumes: Task 1/2 exports; Task 3 function names and return shapes.
- Produces: `baDigitalProfileSchema = z.object({ website: trimmed(300).optional() }).strict()` (the value is validated further by `chooseWebsite`).
- Produces: `interface DigitalProfileBegin { business: string; city: string | null; scopeWebsite: string | null; researchWebsite: string | null; researchSources: { url: string; title?: string }[] }`.
- Produces repository: `digitalProfileBegin(contactId: string): Promise<DigitalProfileBegin>`, `digitalProfileRecord(contactId: string, r: { website: string | null; source: string | null; analysis: unknown; social: unknown }): Promise<BaDigitalProfile>`, `digitalProfileLatest(contactId: string): Promise<BaDigitalProfile | null>` (RPC names `ba_digital_profile_begin`, `_record`, `_latest`; params `p_contact`, `p_website`, `p_source`, `p_analysis`, `p_social`).
- Produces service: `digitalProfile(contactId: unknown): Promise<BaDigitalProfile | null>` and `runDigitalProfile(contactId: unknown, body: unknown): Promise<BaDigitalProfile>` (parse `uuidSchema` and `baDigitalProfileSchema`; `begin` → `chooseWebsite(body.website, begin)`; with no website: record a run whose `websiteUrl` is null, `analysis.checks` is `[]`, and `social` comes only from `socialFromSources(begin.researchSources)` — this is the "No verified website found" state; otherwise `runWebsiteCheck`, merge `social` = website links first then research links, de-duplicated by `platform|handle`, record with the chosen `source`).
- Produces routes: `GET /ba/contacts/:id/digital-profile` → `ba.digitalProfile`; `POST /ba/contacts/:id/digital-profile` → `ba.runDigitalProfile` with `options: S` (as `runResearch`).
- Produces client: `businessAssociateApi.digitalProfile(contactId: string): Promise<BaDigitalProfile | null>` and `businessAssociateApi.runDigitalProfile(contactId: string, website?: string): Promise<BaDigitalProfile>` (sends `{}` or `{ website }`).

- [ ] **Step 1: Write failing tests** in the unit file for the pieces testable without a database: a `mergeSocial(a: DpSocial[], b: DpSocial[]): DpSocial[]` helper exported from `server/ba/digitalProfile.ts` (website links first, then research, de-duplicated by `platform|handle`, max 12), and `baDigitalProfileSchema` (accepts `{}` and `{website:'example.com'}`, rejects `{website: 5}`, an unknown key, and a 301-character website).
- [ ] **Step 2: Run the unit test command; expected: FAIL** (`mergeSocial` and schema missing).
- [ ] **Step 3: Implement `mergeSocial`, the schema, repository methods, service methods, controller handlers, routes and endpoint methods** exactly as in Interfaces, following the neighbouring research code line for line (same `rpc<T>` helper, same `parse`, same `ok(...)` handler form).
- [ ] **Step 4: Run the unit test command and `npm run typecheck`; expected: all `ok -`, no type errors.**- [ ] **Step 5: Checkpoint:** list changed files. Commit only if the owner asks.

---

### Task 5: The Digital Profile page

**Files:**
- Create: `src/components/business-associate/DigitalProfilePage.tsx`
- Modify: `src/components/business-associate/BusinessAssociateDashboard.tsx` (`BaPage` union line 36, `Section` is derived from it, `SEGMENT` map line ~104, render line ~217; do not add it to the menu arrays)
- Modify: `src/components/business-associate/TasksPage.tsx` (button in `ContactDetail` header actions, line ~299-303)
- Modify: `src/components/business-associate/ScopePage.tsx` (a one-line link under `ClientResearchPanel`, line ~220, using the existing `go`)

**Interfaces:**
- Consumes: `businessAssociateApi.digitalProfile / runDigitalProfile / research / contact` (Task 4 and existing), `observedGaps` and `STATUS_TEXT` (Task 1), UI helpers from `./ui` and `../telecaller/ui` (`PageTitle`, `Section`, `Spinner`, `tcBtn`, `tcInput`, `dateTimeText`, `ErrorBanner`) exactly as `TasksPage.tsx` imports them.
- Produces: `export const DigitalProfilePage: React.FC<{ go: BaNavigate; initialContactId?: string }>` and the BA page id `'digital-profile'` (segment `digital-profile`); `BaTarget.contactId` selects the lead. The target of the button: `go('digital-profile', { contactId: c.id })`.

Page content (from the spec): header with business name, city, temperature badge, "Last checked <date time>" and a **Check again** button (label **Check website** before the first run); the Scope research summary read-only when `businessAssociateApi.research` returns one, with a link `go('scope', { contactId })`; **Website** section: the address with its source label (`Typed by you`, `From the Scope profile`, `Found in research`), a text input + **Check website** to type or change it, then the checks grouped by `group` in the order BASICS, CONTENT, MOBILE, CONTACT, TOOLS, FILES, each row `label`, a status badge using `STATUS_TEXT` (green Found, amber Not found on the home page, grey Unknown), `detail`, an evidence link (only when `evidenceUrl` starts with `http`) and the `checkedAt` time; the `jsRendered` notice ("This page builds itself with JavaScript, so some checks cannot be made from the page source."); the "No verified website found" state when `websiteUrl` is null; **Social profiles** table (platform, handle, link, "Found on website" / "Found in research", plus the line "Followers, posts and activity are not collected: platforms restrict automated access."); **Observed gaps** list from `observedGaps(analysis.checks)` (or "None found on the home page." when empty). States: loading `Spinner`, `ErrorBanner` with retry, the button disabled and labelled `Checking…` while running, a clear "not set up yet" message when the error text mentions `ba_digital_profile` or the function name (the old-database case), and a permission/not-found message from the server text otherwise. Links open with `target="_blank" rel="noopener noreferrer nofollow"`; only `http(s)` URLs are rendered as links.

- [ ] **Step 1: Add the page id and the render line** in `BusinessAssociateDashboard.tsx` the way `scope` is wired (union, `SEGMENT`, `{page === 'digital-profile' && <DigitalProfilePage key={key} go={go} initialContactId={target.contactId} />}`); keep it out of the menu arrays. Confirm `parseBaPage('/…/digital-profile')` resolves to it (it reads `SEGMENT`; check `parseBaPage` at line ~116 and fix if it needs a reverse entry).
- [ ] **Step 2: Implement `DigitalProfilePage.tsx`** as described.
- [ ] **Step 3: Add the two entry points** (`Digital profile` secondary button with a lucide `Globe` icon in `TasksPage.tsx`'s `ContactDetail` actions; a link "Open the Digital Profile (website and social checks)" under the research panel in `ScopePage.tsx`).
- [ ] **Step 4: Run `npm run typecheck`; expected: no errors.** Then `npx vite build --config vite.config.ts` (or `tsc && vite build` as the handover notes); expected: build succeeds.
- [ ] **Step 5: Checkpoint:** list changed files. Commit only if the owner asks. Visual check happens in Task 6.

---

### Task 6: Run it locally against staging and prove it

**Files:**
- Modify: `docs/BA_SALES_PIPELINE_PROGRESS.md` (add a "Digital Profile" section: files, migration to run, results, next action)
- Modify: `docs/superpowers/specs/2026-12-03-ba-digital-profile-design.md` (one edit: the page is reached from the lead page and the Scope research panel; Assigned Leads already opens that lead page)

**Interfaces:** Consumes everything above. Needs from the owner: `.env.local` (see spec "Running it locally against staging"), their sign-in as the QA Business Associate in the browser pane, a lead handed to that account, and an explicit go-ahead to run `20270329000100_ba_digital_profile.sql` on the staging database.

- [ ] **Step 1: Ask the owner to create `.env.local`** with the variables listed in the spec and to confirm `CRM_ENVIRONMENT=staging` and `PRODUCTION_SUPABASE_HOST` are in it. Do not read or print the file's values.
- [ ] **Step 2: Start the app** with `npx vite --host 0.0.0.0 --port 3000` in the background; open `http://localhost:3000/api/v1/health` in the browser pane; expected: JSON containing `"environment": "staging"`. If it does not, stop and tell the owner.
- [ ] **Step 3: Owner signs in** as QA Business Associate in the browser pane. Confirm a lead is openable (Lead Pipeline or Assigned Leads). If none, stop and tell the owner what is needed (hand a lead over, or run staging's sync migration).
- [ ] **Step 4: Before the migration exists on staging**, open a lead → **Digital profile**; expected: the "not set up yet" message, and the rest of the dashboard unaffected (Review Focus 7). Screenshot.
- [ ] **Step 5: With the owner's go-ahead, run the migration on staging** (SQL editor, or the Supabase tools only if the owner says so); expected: success; running it twice also succeeds.
- [ ] **Step 6: Manual checks, each with a screenshot:** a real business website with a known WhatsApp link and social links (the checks match what is on the page, evidence links open the right URL); no website known (shows "No verified website found"); a blocked or nonexistent site (every check Unknown, nothing says "has no"); a typed `localhost` (refused with the validation message); a JavaScript-only site (notice shown); **Check website** twice quickly (one run, button disabled); sign in as another Business Associate and confirm the lead's page is not reachable; the Scope page link opens the Digital Profile.
- [ ] **Step 7: Run final automated checks:** the unit test command; `npm run typecheck`; the three SQL suites and the new one from Task 3; report each result honestly (API integration and Playwright tests are not run locally).
- [ ] **Step 8: Update the two docs**, then checkpoint: list changed files and results; commit and PR only if the owner asks.

---

## Self-review

- **Spec coverage:** page + entry points (T5), website checks and fetch rules (T1, T2), social links from website and research (T1, T2, T4), evidence + `checkedAt` on every check (T1, T2), observed gaps (T1, T5), data table and three functions with limit, permissions, no phone/e-mail (T3), API (T4), local run, `.env.local`, health check, test data, migration go-ahead (T6), "not set up" state (T5, T6), safe fetching and refusal of unsafe addresses (T1, T2), unit and SQL tests (T1–T3). The spec's "Scope research summary read-only" is in T5. Assigned Leads is covered through the lead page (T6 edits the spec line).
- **Type consistency:** `DpCheck`, `DpSocial`, `BaDigitalAnalysis`, `BaDigitalProfile`, `DpStatus` are defined once in Task 1 and used by name in Tasks 2, 4 and 5; function names `normaliseWebsite`, `analyzeHtml`, `findSocialLinks`, `socialFromSources`, `runWebsiteCheck`, `chooseWebsite`, `mergeSocial`, `observedGaps` match across tasks; RPC names and parameters match Task 3.
- **Proportion:** the plan fixes names, signatures, values and test assertions; bodies are left to the implementer.
