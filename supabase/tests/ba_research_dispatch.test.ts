// Starting the hosted research worker when a job is queued (server/ba/researchDispatch.ts): a fake GitHub, no network.
import { dispatchResearchWorker } from '../../server/ba/researchDispatch.js';

let passed = 0;
const check = (ok: boolean, label: string, extra?: unknown) => { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log(`ok - ${label}`); };

const calls: { url: string; init: RequestInit }[] = [];
const github = (status: number) => (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status }); }) as unknown as typeof fetch;

check(await dispatchResearchWorker({}, github(204)) === false && calls.length === 0, 'no token or repository set: nothing is started (the local worker setup is unchanged)');
check(await dispatchResearchWorker({ RESEARCH_DISPATCH_TOKEN: 't', RESEARCH_DISPATCH_REPO: 'a/b/../c' }, github(204)) === false && calls.length === 0, 'a repository name that is not "owner/name" is never called');
check(await dispatchResearchWorker({ RESEARCH_DISPATCH_TOKEN: 't', RESEARCH_DISPATCH_REPO: 'org/crm' }, github(204)) === true
  && calls[0].url === 'https://api.github.com/repos/org/crm/actions/workflows/research-worker.yml/dispatches' && JSON.parse(String(calls[0].init.body)).ref === 'staging'
  && (calls[0].init.headers as Record<string, string>).Authorization === 'Bearer t', 'with both set, the research-worker workflow is started on the staging code');
check(await dispatchResearchWorker({ RESEARCH_DISPATCH_TOKEN: 't', RESEARCH_DISPATCH_REPO: 'org/crm' }, github(403)) === false, 'GitHub refusing (no minutes, bad token) is reported as not started, never thrown');
check(await dispatchResearchWorker({ RESEARCH_DISPATCH_TOKEN: 't', RESEARCH_DISPATCH_REPO: 'org/crm' }, (async () => { throw new Error('offline'); }) as unknown as typeof fetch) === false, 'GitHub unreachable: not started, the job stays queued');

console.log(`${passed} research dispatch checks passed`);
