# Business Associate research engine (free Playwright) — design

Owner brief: 3 Dec 2026 ("Business Associate Intelligence Engine Using Free Playwright Research") and the dashboard mock-up
(ABC Dental Clinic: summary cards, digital presence assessment, competitor table, recommended sales opportunities, sales pitch, technology stack).
Builds on the Digital Profile slice (`2026-12-03-ba-digital-profile-design.md`): that page stays as the free, instant home-page check.

## Intent

When a lead reaches a Business Associate, one click ("Generate Full Business Research") produces a source-backed report: who the business is,
its website and social presence, public reviews, nearby competitors, what is missing, which **Amuwa catalogue services** fit, and a pitch to edit.
No paid API, no paid AI. Anything not verified says so.

## Goals / non-goals

Goals: free browser research (Playwright + Chromium) in a separate worker; identity confidence with evidence; research states
(Verified Present / Not Detected / No Verified Result Found / Unable to Verify / Access Restricted / Not Applicable / Requires Manual Confirmation);
rule-based recommendations from the real catalogue (`crm_services`); editable pitch; progress stages; partial results kept; per-check retry.
Non-goals now: paid search/Places/SEO APIs; bypassing logins, CAPTCHAs or rate limits; scraping Google or Instagram behind restrictions; an LLM in the core path;
sending anything to the client; running the browser on the staging website (a Cloudflare Worker cannot run a browser).

## Approaches

| | What | Trade-off |
|---|---|---|
| **A (chosen)** | Local Node research worker (Playwright) polls a job table in the database, writes results; the CRM only reads and queues | Free; works anywhere with a browser later (any machine / free-tier host); staging site shows results only when a worker is running |
| B | Run Playwright inside the CRM API | Breaks on Cloudflare Workers; browser inside the API process |
| C | Paid browser service / search API | Forbidden by the brief |

## Design

- **Catalogue mapping (rule-based, no AI).** Findings map to real `crm_services` codes. First rules: no verified website → `AI_WEBSITE`; no booking → `APPOINTO`;
  no WhatsApp → `WHATSAPP_API`; no chat/automation → `AI_CALLING`/`AI_CRM`; weak or missing Google listing → `GBP_MANAGEMENT`/`GMB_RANKING`;
  thin social activity → `SOCIAL_MEDIA_MANAGEMENT`; no ads pixel → `META_ADS_MANAGEMENT`. A code missing from the live catalogue is never recommended.
  Each recommendation carries finding, evidence, problem, service, why, benefit, discovery question, demo feature, confidence, priority. Only "Not Detected" on a
  page that loaded produces a gap; Unable to Verify / Access Restricted produce "confirm with the client", never a gap.
- **Identity.** Candidates from permitted public searches (business name + locality, + industry, + website, + Instagram); score by name, locality, phone and domain;
  below the threshold or with several close matches the BA must pick; confidence and evidence are stored.
- **Worker.** `research-worker/` (own package, outside the app's `dependencies`, outside the Worker bundle): `BrowserProvider` interface with Chromium; Obscura is
  evaluated on paper only (not downloaded: unknown binary). Same SSRF guard as `safeGet` for every navigation, one browser context per job, hard time and page limits, closed on exit.
- **Data.** Additive migration: `ba_research_jobs` (queued, in progress, completed, partial, failed, cancelled; one active job per contact) and `ba_research_reports`
  (JSON per section with source URL, time, provider, state). Results persist; opening a lead never starts a job.
- **Dashboard** (from the mock-up): top summary cards (Website, Instagram, Google rating, Google reviews, Competitors, Opportunities, Completeness, Last researched),
  tabs (Overview, Website, Social, Reviews, Competitors, Digital presence, Missing features, Recommended products, Sales pitch, Sources), progress stages, Retry failed checks.
  The mock-up's illustrative numbers are never shown as real: every figure comes from a stored finding.

## Build order (each step works on its own)

1. Hand-over check (QA Telecaller linked to QA Business Associate — done 3 Dec on the test database).
2. Recommendation engine + states (pure, tested).  ← first code
3. Job/report tables + API (queue, status, read) + dashboard shell with states.
4. Worker: Chromium provider, website analyzer (viewport sizes, booking/WhatsApp/chat/e-commerce signals).
5. Social and public-review readers (permitted pages only), identity resolver.
6. Competitor discovery + comparison; pitch generator; end-to-end run with the two QA accounts.

## Decisions I made

- Local worker first; staging shows results only while it runs (stated in the UI as "Research worker offline").
- Obscura not downloaded or run (unvetted binary); documented as a candidate behind the same provider interface.
