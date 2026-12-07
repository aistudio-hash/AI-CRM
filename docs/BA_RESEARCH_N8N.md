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
3. n8n workflow **Amuwa CRM — BA Business Research** (`MZFBkFUUx36PTbSy`, a copy of `Zc1NX00hZe3q8Dew`; the empty placeholder `sGPWsnpECL0ns0zW` with the same name can be archived) researches the business and posts the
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

## Cost
Claude Haiku 5.5 (web search) + Claude Sonnet 5.5 (writing); Google Places stays disabled; Geoapify free tier. One measured run of the
original (1 Dec 2026, a business not found online) cost about US$0.063 (about ₹5), at the prices on Anthropic's pricing page on 7 Dec 2026:
Haiku 5.5 $0.10 / $0.50 per million tokens (prompts up to 100,000 tokens; 5x above that), Sonnet 5.5 $2 / $10, web search $10 per 1,000
searches. The 4 web searches were about 64% of that run. First CRM run (7 Dec 2026, The White Door, a salon with a website):
45,686 / 2,076 Haiku tokens, 3 searches, 2,624 / 1,072 Sonnet tokens (1,619 cache write), about US$0.056 (about ₹4.7), 29 s in n8n.
n8n Code nodes have no `URL` global: the callback check uses a pattern, not `new URL()`. Businesses with a website and listings use more tokens and searches: measure on
the first real CRM runs before budgeting.
