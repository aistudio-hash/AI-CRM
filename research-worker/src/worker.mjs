// The local research worker: polls the database for a queued job, runs it in Chromium, stores the result. Run it with `npm run worker` (see README).
// It talks to the database only through the three service-role functions (ba_research_claim / _progress / _finish) and never runs against production.
import { pathToFileURL } from 'node:url';
import { analyzeSiteFull } from './analyze.mjs';
import { findCompetitors, newMapCache } from './competitors.mjs';
import { findBusiness } from './discover.mjs';
import { geoapify } from './geoapify.mjs';
import { assertPublicUrl } from './guard.mjs';
import { runJob } from './run.mjs';
import { egressLaunchArgs, registerEgress, startEgressProxy } from './egress.mjs';
import { readGoogleListing } from './google.mjs';
import { readInstagram } from './social.mjs';
import { googlePlaceListing, placesClient } from './places.mjs';
import { freeAllowances, quotaBook } from './quota.mjs';
import { searchClient, searchInstagram, searchWebsite } from './search.mjs';

const POLL_MS = 10_000;
/** Google's Maps Platform terms forbid scraping and storing Maps content, so the logged-out Maps reader is OFF unless the owner sets RESEARCH_GOOGLE_MAPS_READ=1. */
export const googleMapsReadEnabled = env => env.RESEARCH_GOOGLE_MAPS_READ === '1';
/** A saved report is reused when it is still fresh and is the same client's (see reuse.mjs). RESEARCH_REUSE=0 switches it off, so every job researches from scratch. */
export const reuseEnabled = env => env.RESEARCH_REUSE !== '0';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** savedReportFor(rpc)(job) -> the client's newest saved report { contactId, jobId, createdAt, report } or null. Read-only; the id is checked before it goes into the request. */
export const savedReportFor = rpc => async job => {
  if (!UUID.test(String(job?.contactId ?? ''))) return null;
  const r = (await rpc.get(`ba_research_reports?contact_id=eq.${job.contactId}&order=created_at.desc&limit=1&select=contact_id,job_id,created_at,report`, 'ba_research_reports'))?.[0];
  return r ? { contactId: r.contact_id, jobId: r.job_id, createdAt: r.created_at, report: r.report } : null;
};
/**
 * Competitors: Google Places nearby (when its key is set and its free allowance lasts), else the free OpenStreetMap servers, else Geoapify.
 * Places items carry only a link built from the place ID once stored (run.mjs drops their names), so the CRM shows them live from Google.
 */
export const competitorFinder = ({ places, osm }) => async j => {
  const items = places ? await places.nearby({ business: j.business, category: j.category, city: j.city, near: j.near ?? null }).catch(() => null) : null;
  if (items?.length) return { state: 'VERIFIED_PRESENT', detail: `${Math.min(items.length, 6)} nearby businesses of the same kind from Google Maps.`, items: items.slice(0, 6), source: { url: 'https://www.google.com/maps', provider: 'google_places', checkedAt: new Date().toISOString() } };
  return osm(j);
};
const SITE_LIMIT_MS = 90_000;   // hard stop for ONE website check (a job opens the client's site and up to 4 competitors), on top of the per-page limits inside analyzeSite

export function assertNotProduction(supabaseUrl, productionHost) {
  if (!productionHost) throw new Error('PRODUCTION_SUPABASE_HOST is not set; the worker will not start without knowing which database is production.');
  if (new URL(supabaseUrl).host === productionHost) throw new Error('This is the production database. The research worker only runs against a test or staging project.');
}

/** A minimal PostgREST RPC caller (no extra dependency). Errors carry the function name and the database's reason, never the key. */
export function createRpc({ url, key, fetchImpl = fetch }) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const call = async (path, init, label) => {
    const res = await fetchImpl(`${url}${path}`, { headers, ...init });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error(`${label}: ${data?.message ?? `HTTP ${res.status}`}`);
    return data;
  };
  const rpc = (name, args) => call(`/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args ?? {}) }, name);
  rpc.get = (path, label) => call(`/rest/v1/${path}`, { method: 'GET' }, label);
  return rpc;
}

/** Cuts a promise off at `ms`; `onLimit()` gives the result to use instead. The abandoned promise's later failure is swallowed. */
export function withTimeLimit(promise, ms, onLimit) {
  promise.catch(() => {});
  let timer;
  const limit = new Promise(resolve => { timer = setTimeout(() => resolve(onLimit()), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** One round: claim a job; if there is one, run it in a fresh browser that is always closed. Returns null when nothing was waiting. */
export async function pollOnce({ claim, openBrowser, run }) {
  const job = await claim();
  if (!job) return null;
  const browser = await openBrowser();
  try { return await run(job, browser); } finally { await browser.close(); }
}

async function main() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (run with: node --env-file=../.env.local src/worker.mjs).');
  assertNotProduction(url, process.env.PRODUCTION_SUPABASE_HOST);
  const { chromium } = await import('playwright-core');
  const { recommend } = await import('./generated/recommend.mjs').catch(() => { throw new Error('Run "npm run build" first: the recommendation rules are not built yet.'); });
  const rpc = createRpc({ url, key });
  const mapCache = newMapCache(), geo = geoapify(process.env.GEOAPIFY_API_KEY), fallback = geo?.nearby ?? null;   // null unless a free Geoapify key is set
  // Google Places and web search: off until their keys are set; each request first counts against that provider's free monthly allowance.
  const quota = quotaBook({ caps: freeAllowances(process.env), file: new URL('../.provider-usage.json', import.meta.url) });
  const places = placesClient(process.env.GOOGLE_PLACES_API_KEY?.trim(), { quota });
  const search = searchClient({ keys: { tavily: process.env.TAVILY_API_KEY?.trim(), exa: process.env.EXA_API_KEY?.trim() }, order: (process.env.RESEARCH_SEARCH_ORDER || 'tavily,exa').split(',').map(x => x.trim()), quota });
  const worker = `local-${process.pid}`;
  const log = (...a) => console.log(new Date().toISOString(), ...a);
  log('Providers:', places ? 'Google Places on' : 'Google Places off (no key)', '|', search ? 'web search on' : 'web search off (no key)', '|', geo ? 'Geoapify on' : 'Geoapify off (no key)');
  const tooLong = () => ({ findings: [{ key: 'website', state: 'UNABLE_TO_VERIFY', evidenceUrl: null, detail: 'The check took too long.', checkedAt: new Date().toISOString() }], links: [], rating: null });
  const run = async (job, browser) => {
    const catalogue = await rpc.get('crm_services?select=code,name', 'crm_services');
    log('Running', job.jobId, job.business);
    const outcome = await runJob(job, {
      progress: (id, stage, done) => rpc('ba_research_progress', { p_job: id, p_stage: stage, p_done: done }),
      finish: (id, status, report, error) => rpc('ba_research_finish', { p_job: id, p_status: status, p_report: report, p_error: error }),
      analyze: u => withTimeLimit(analyzeSiteFull(browser, u, { guard: assertPublicUrl }), SITE_LIMIT_MS, tooLong),
      readInstagram: h => withTimeLimit(readInstagram(browser, h, { guard: assertPublicUrl }), SITE_LIMIT_MS, () => ({ key: 'instagram', state: 'UNABLE_TO_VERIFY', evidenceUrl: null, detail: 'The Instagram check took too long.', checkedAt: new Date().toISOString() })),
      readGoogle: places ? j => googlePlaceListing(places, j) : !googleMapsReadEnabled(process.env) ? undefined : q => withTimeLimit(readGoogleListing(browser, q, { guard: assertPublicUrl }), SITE_LIMIT_MS, () => ({
        finding: { key: 'google_listing', state: 'UNABLE_TO_VERIFY', evidenceUrl: null, detail: 'The Google check took too long.', checkedAt: new Date().toISOString() },
        reviews: { state: 'UNABLE_TO_VERIFY', origin: 'google', rating: null, count: null, evidenceUrl: null, detail: 'The Google check took too long.', checkedAt: new Date().toISOString() } })),
      findBusiness: j => findBusiness({ business: j.business, city: j.city }, { fallback: geo?.business ?? null }),
      findPlace: places ? j => googlePlaceListing(places, j) : undefined,
      searchWebsite: search ? j => searchWebsite(search, j) : undefined,
      searchInstagram: search ? j => searchInstagram(search, j) : undefined,
      discover: competitorFinder({ places, osm: j => findCompetitors({ category: j.category, city: j.city, ownName: j.business, mapTag: j.mapTag ?? null, cache: mapCache, fallback }) }),
      catalogue, recommend,
      savedFor: reuseEnabled(process.env) ? savedReportFor(rpc) : undefined,
    });
    log('Finished', job.jobId, outcome);
    return outcome;
  };
  // Every connection the research browser makes goes through this proxy (see egress.mjs); the CRM's own database host is refused as a destination too.
  const proxy = await startEgressProxy({ denyHosts: [new URL(url).hostname, process.env.PRODUCTION_SUPABASE_HOST].filter(Boolean) });
  const openBrowser = async () => { const b = await chromium.launch({ headless: true, args: egressLaunchArgs(proxy) }); registerEgress(b, proxy); return b; };
  const deps = { claim: () => rpc('ba_research_claim', { p_worker: worker }), openBrowser, run };

  let stop = false;
  process.on('SIGINT', () => { if (stop) process.exit(1); stop = true; log('Stopping after the current job (press Ctrl+C again to quit now).'); });
  const once = process.argv.includes('--once');
  // --drain (the hosted run, .github/workflows/research-worker.yml): every waiting job, then stop, so no minutes are spent waiting
  const drain = process.argv.includes('--drain');
  log('Research worker started', once ? '(one job)' : drain ? '(until no job is waiting)' : '(polling every 10 s)');
  while (!stop) {
    let outcome = null, failed = false;
    try { outcome = await pollOnce(deps); } catch (e) { failed = true; log('Error:', e.message); }
    if (once || (drain && (outcome === null || failed))) break;
    if (outcome === null) await new Promise(r => setTimeout(r, POLL_MS));
  }
  await proxy.close();
  log('Research worker stopped');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
