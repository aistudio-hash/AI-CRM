// The polling worker: refuses production, talks to the database through service-only RPCs, opens the browser only when a job is waiting,
// always closes it, and puts a hard time limit on the website check. Network and browser are stand-ins here.
import { assertNotProduction, createRpc, googleMapsReadEnabled, pollOnce, reuseEnabled, savedReportFor, withTimeLimit } from '../src/worker.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const throws = async fn => { try { await fn(); return null; } catch (e) { return e.message; } };

// ---- production guard
check(/production/i.test(await throws(() => assertNotProduction('https://supabase.amuwacorporation.com', 'supabase.amuwacorporation.com'))), 'the worker refuses to run against the production host (the self-hosted server)');
check(/PRODUCTION_SUPABASE_HOST/.test(await throws(() => assertNotProduction('https://x.supabase.co', ''))), 'the worker refuses to run when the production host is not declared');
check(await throws(() => assertNotProduction('https://efjjomtcfwffswgbuobe.supabase.co', 'supabase.amuwacorporation.com')) === null, 'a test project host is accepted');

// ---- database calls
const calls = [];
const fakeFetch = (status, body) => async (url, init) => { calls.push({ url, init }); return { ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }; };
let rpc = createRpc({ url: 'https://t.supabase.co', key: 'KEY', fetchImpl: fakeFetch(200, { jobId: 'j' }) });
const got = await rpc('ba_research_claim', { p_worker: 'w' });
check(got.jobId === 'j' && calls[0].url === 'https://t.supabase.co/rest/v1/rpc/ba_research_claim' && calls[0].init.method === 'POST' && JSON.parse(calls[0].init.body).p_worker === 'w', 'an RPC is a POST of its arguments to /rest/v1/rpc/<name>', calls[0]);
check(calls[0].init.headers.apikey === 'KEY' && calls[0].init.headers.Authorization === 'Bearer KEY', 'the service key is sent as the api key and bearer token');
rpc = createRpc({ url: 'https://t.supabase.co', key: 'KEY', fetchImpl: fakeFetch(400, { message: 'VALIDATION_ERROR: nope' }) });
const msg = await throws(() => rpc('x', {}));
check(/x/.test(msg) && /VALIDATION_ERROR/.test(msg) && !/KEY/.test(msg), 'a failed call names the function and the reason, never the key', msg);

// ---- one polling round
const mkDeps = (job, over = {}) => {
  const log = { opened: 0, closed: 0, ran: [] };
  return { log, deps: {
    claim: async () => job,
    openBrowser: async () => { log.opened++; return { close: async () => { log.closed++; } }; },
    run: async (j, browser) => { log.ran.push(j.jobId); if (over.runThrows) throw new Error('x'); return 'PARTIAL'; },
  } };
};
let { deps, log } = mkDeps(null);
check(await pollOnce(deps) === null && log.opened === 0, 'with no job waiting, the browser is never started');
({ deps, log } = mkDeps({ jobId: 'j1' }));
check(await pollOnce(deps) === 'PARTIAL' && log.opened === 1 && log.closed === 1 && log.ran[0] === 'j1', 'a waiting job is run in a browser that is closed afterwards', log);
({ deps, log } = mkDeps({ jobId: 'j2' }, { runThrows: true }));
check(await throws(() => pollOnce(deps)) !== null && log.closed === 1, 'the browser is closed even when the run throws', log);

// ---- time limit
const slow = new Promise(() => {});
const r = await withTimeLimit(slow, 50, () => 'LIMIT');
check(r === 'LIMIT', 'a check that never finishes is cut off at the limit');
check(await withTimeLimit(Promise.resolve('fast'), 50, () => 'LIMIT') === 'fast', 'a check that finishes in time keeps its own result');

// Google Maps content may not be scraped or stored under Google's Maps Platform terms, so reading it is OFF unless the owner switches it on in the worker's environment.
check(googleMapsReadEnabled({}) === false && googleMapsReadEnabled({ RESEARCH_GOOGLE_MAPS_READ: '0' }) === false && googleMapsReadEnabled({ RESEARCH_GOOGLE_MAPS_READ: 'true' }) === false, 'reading Google Maps is off by default and for anything but "1"');
check(googleMapsReadEnabled({ RESEARCH_GOOGLE_MAPS_READ: '1' }) === true, 'it is on only when the owner sets RESEARCH_GOOGLE_MAPS_READ=1');

// ---- the client's latest saved report (read through the same service-role connection; nothing is written)
const CID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const seen = [];
const rows = [{ contact_id: CID, job_id: 'old-job', created_at: '2026-12-01T10:00:00Z', report: { findings: [] } }];
const getter = createRpc({ url: 'https://t.supabase.co', key: 'KEY', fetchImpl: async (url, init) => { seen.push({ url, init }); return { ok: true, status: 200, text: async () => JSON.stringify(rows) }; } });
const saved = await savedReportFor(getter)({ contactId: CID });
check(saved.contactId === CID && saved.jobId === 'old-job' && saved.createdAt === '2026-12-01T10:00:00Z' && Array.isArray(saved.report.findings), 'the latest saved report of the client is returned in the shape the reuse rules read', saved);
check(seen[0].init.method === 'GET' && seen[0].url.includes('ba_research_reports?contact_id=eq.' + CID) && seen[0].url.includes('order=created_at.desc') && seen[0].url.includes('limit=1'), 'it asks for exactly one report of that client, newest first', seen[0].url);
seen.length = 0;
check(await savedReportFor(getter)({ contactId: "x' or 1=1" }) === null && await savedReportFor(getter)({}) === null && seen.length === 0, 'an id that is not a UUID is never put into the request');
check(await savedReportFor(createRpc({ url: 'https://t.supabase.co', key: 'KEY', fetchImpl: async () => ({ ok: true, status: 200, text: async () => '[]' }) }))({ contactId: CID }) === null, 'a client with no report has nothing to reuse');
check(reuseEnabled({}) === true && reuseEnabled({ RESEARCH_REUSE: '0' }) === false, 'reuse is on unless the owner sets RESEARCH_REUSE=0');

console.log(`${passed} worker checks passed`);
