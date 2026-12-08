# Business Associate research in n8n

From December 2026 every new Business Associate research report comes from n8n. The PC research worker (`research-worker/`) is kept for
later cost work and is no longer started by the CRM.

## How it runs
1. The BA clicks **Generate Full Business Research** (Business research page). Nothing else starts research: no trigger, schedule or page load.
   **Paid research runs once per client** (owner's decision, 7 Dec 2026): once a client has an n8n report the page shows no Refresh button, and
   `ba_research_start` (migration `20270415003400`) refuses the client, so a retry or a direct API call is never sent to n8n. Old reports made by
   the free PC worker do not count. There is no override yet.
2. The API queues the job as the BA (`ba_research_request` / `ba_research_retry`: own client only, one active job per client), then starts
   exactly that job with the service key (`ba_research_start`, migration `20270415003300`) and posts the business details to the n8n webhook.
   Sent: CRM job id, business name, category (and the n8n business type), city, address, website on the profile, language `en`. Not sent: phone, notes, requirements.
3. n8n workflow **Amuwa CRM — BA Business Research** (`MZFBkFUUx36PTbSy`, a copy of `Zc1NX00hZe3q8Dew`; the empty placeholder `sGPWsnpECL0ns0zW` with the same name was archived on 8 Dec 2026) researches the business and posts the
   report to `POST /api/v1/integrations/n8n/research` with the shared secret.
4. The API maps the report (`server/ba/n8nResearch.ts`) onto the existing report shape, adds recommendations from the CRM rules and the
   `crm_services` catalogue, and stores it with `ba_research_finish` (only a job still in progress: a repeated callback stores nothing).
5. The page polls every 5 s while a job runs; the BA can leave and come back. After 15 minutes without an answer the page says so; the n8n
   copy also marks jobs older than 10 minutes as failed and tells the CRM.

If n8n refuses or cannot be reached, the job ends as **Failed** with the reason. With no n8n settings the button refuses (nothing is queued).

## Settings (server only, never in the browser)
| Name | Value |
|---|---|
| `N8N_RESEARCH_WEBHOOK_URL` | `https://koku.app.n8n.cloud/webhook/amuwa-crm-ba-research` (live only while the workflow is published) |
| `N8N_RESEARCH_SECRET` | 24+ random characters; the same value is the n8n Header Auth credential (header `x-amuwa-research-secret`) |
| `N8N_RESEARCH_CALLBACK_URL` | `https://test.amuwacorporation.com/api/v1/integrations/n8n/research` (staging) or a `*.trycloudflare.com` tunnel for local tests |

The n8n copy accepts callback addresses only on `test.amuwacorporation.com` and `*.trycloudflare.com` (node "Check the request"); add the
production host there before production use.

## The n8n copy, compared with the original
- Own webhook path with Header Auth (the original is open to any caller), and its own data table `amuwa_crm_ba_research_jobs`.
- The six `DB:` nodes are disabled: they wrote to the web app's Supabase project.
- The guard keeps only the hourly limit (10 runs an hour); reuse of a recent or running job is left to the CRM.
- Three new nodes post the report, a failure or a time-out back to the CRM.
- The import file is `docs/n8n/amuwa-crm-ba-business-research.workflow.json` (no secrets: credentials are referenced by name).

## Competitor research (8 Dec 2026)
The Code nodes are generated from the CRM's own copy of the research engine, `n8n/ba-research/engine.mjs` (copied from amuwa-webapp
`research/engine.mjs` at f42aa7f; the web app and its Customer Qualification workflow are not touched). After changing the engine run
`node scripts/build-ba-research-workflow.mjs`; the unit test `ba_competitor_engine` fails when the import file is out of step. The CRM's own
node "Guard: busy or duplicate?" is kept as written. The live workflow changes only when the owner imports the file in n8n.

- **Map radius:** one Geoapify request (8 km circle, 40 places); the engine keeps the smallest of 2.5, 5 and 8 km that holds 3 independent
  places. Nearby lists cached before this change are not reused (new cache key).
- **Screening, every trade:** a competitor must sell the same thing (dental vs skin clinic, bakery vs sweet shop, salon vs spa); a related
  trade is listed as "related", chains as national. At most 3 competitors, never filled up to 3.
- **Confidence:** Confirmed (named on a cited page and in the area or on the map within 5 km), Likely (on the map, name or map category shows
  the same trade, or cited but farther), Unverified (on the map, trade unknown: listed under "Also nearby", never compared). A missing website
  never drops a map place.
- **Channels:** all 3 competitor websites are audited (`maxAccepted: 3`). New checks on the pages already fetched: online booking, WhatsApp,
  chat widget, online shop/payments, Instagram and Google links. A page built by JavaScript gives "not available", never "missing".
- **Search:** the competitor question may use a 3rd web search only when the first two found fewer than 2 other businesses; it asks for each
  rival's Google rating and reviews, Instagram followers and posts, website and booking page, cited.
- **Report:** `competitors.advantages` lists, per competitor advantage, the evidence, the Amuwa product and the question for the BA. "Client lacks it"
  only when the client's own check ran and found nothing; Instagram and Google listing of the client are always "ask the client".
  Older reports without these fields still open (all new fields optional; the screen recomputes from the stored report).
- **Live test 1 (8 Dec 2026, manual runs 5569–5571, fake callback):** 35–40 s and about ₹4.9–6.3 per report. It found:
  - The client listed as its own competitor ("Dr.Khanna Dental Clinic").
  - Restaurants offered as a bakery's competitors, because the CRM category "Restaurant / Food" counted as the client's own kind.
  - No dentist or bakery fetched from the map, because the 40 nearest places of the whole trade crowd them out.
  - A men's barber picked before a unisex salon.
  - Distances measured from the city centre (the CRM sent no address) but worded as if from the client.

  Fixed in the engine:
  - The client's specialisation comes from its name first.
  - The map is asked for that specialisation only (`BA_MAP_CATEGORIES`).
  - The client is excluded by its distinctive name words.
  - The best 3 map places are kept, a place's name deciding its kind before its map category.
  - "From the city centre" wording, and no Confirmed from such a distance.
  - The CRM's `address` is kept by "Check the request" and used for the map centre.
- **Live test 2 (8 Dec 2026, runs 5576–5578, after the fixes and the import into `MZFBkFUUx36PTbSy`):**
  - Cost and time: 37–43 s and about ₹5.1–6.6 per report (3–4 web searches).
  - Relevance: all 9 competitors share the client's specialisation (3 salons, 3 dental clinics, 3 bakeries); 5 of the 9 are also named on cited pages.
  - Channels: one competitor website was read (Smile Invent Dental Clinic: booking, WhatsApp, Instagram, Google listing). Others had no website found.
  - Ratings and followers: no competitor came with a cited Google rating or Instagram follower count, so nothing is compared on those.
- **Known limit:** a contact without an address in the CRM is searched around the city centre. Its competitors are then in the city, not necessarily near the client.

## Cost
Claude Haiku 5.5 (web search) + Claude Sonnet 5.5 (writing); Google Places stays disabled; Geoapify free tier. One measured run of the
original (1 Dec 2026, a business not found online) cost about US$0.063 (about ₹5), at the prices on Anthropic's pricing page on 7 Dec 2026:
Haiku 5.5 $0.10 / $0.50 per million tokens (prompts up to 100,000 tokens; 5x above that), Sonnet 5.5 $2 / $10, web search $10 per 1,000
searches. The 4 web searches were about 64% of that run. First CRM run (7 Dec 2026, The White Door, a salon with a website):
45,686 / 2,076 Haiku tokens, 3 searches, 2,624 / 1,072 Sonnet tokens (1,619 cache write), about US$0.056 (about ₹4.7), 29 s in n8n.
n8n Code nodes have no `URL` global: the callback check uses a pattern, not `new URL()`. Businesses with a website and listings use more tokens and searches: measure on
the first real CRM runs before budgeting. The competitor changes add at most one web search (US$0.01) and the tokens of its results, an
estimated ₹0.5–2 per report; auditing 3 competitor sites costs no API calls. Not yet measured on a live run.
