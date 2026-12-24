/**
 * Sending a quotation (QuotationService.send) against a fake database and storage: only an e-mail the mail server accepted marks the quotation
 * sent; anything else releases the claim so it can be tried again at once; the stored PDF is the one attached. Run: npm run test:unit
 */
import { QuotationRepository } from '../../server/repositories/QuotationRepository.js';
import { QuotationService } from '../../server/services/QuotationService.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const ID = '11111111-1111-4111-8111-111111111111';
const quotation = { id: ID, number: 'QT-2026-00012', revision: 1, total: 10620, validUntil: '2026-12-15', status: 'FINAL', customerId: 'c1', owner: { id: 'u1', name: 'Asha' } };
const calls: string[] = [];
const repo = {
  sendBegin: async () => { calls.push('begin'); return { quotation, to: 'sharma@example.com', contactName: 'Sharma' }; },
  file: async () => ({ bucket: 'ba-documents', path: 'd/customers/c1/quotation-QT-2026-00012-r1.pdf', provider: 'R2', fileName: 'QT-2026-00012-r1.pdf' }),
  markSent: async (_id: string, ch: string[], to: string) => { calls.push(`sent:${ch.join(',')}:${to}`); return { ...quotation, status: 'SENT' }; },
  sendRelease: async () => { calls.push('release'); return null; },
  get: async () => quotation
};
const pdf = new Uint8Array([37, 80, 68, 70]);
const storage = { readStored: async (p: string, b: string, path: string) => { calls.push(`read:${p}:${b}:${path}`); return pdf; } };
let outcome: 'SENT' | 'NOT_SENT' | 'FAILED' = 'SENT';
let mailed: any = null;
const mailer = async (i: any) => { mailed = i; return { outcome, detail: outcome === 'SENT' ? 'Sent' : 'Dry run', messageId: outcome === 'SENT' ? 'm1' : null, to: i.to }; };
const svc = new QuotationService(repo as never, storage as never, mailer);

console.log('--- sending');
{
  const r = await svc.send(ID, {});
  check(r.quotation.status === 'SENT' && r.delivery.email.outcome === 'SENT', 'a sent e-mail marks the quotation sent', r);
  check(calls.includes('read:R2:ba-documents:d/customers/c1/quotation-QT-2026-00012-r1.pdf') && mailed.pdf === pdf, 'the stored PDF is attached');
  check(calls.includes('sent:EMAIL:sharma@example.com') && !calls.includes('release'), 'by e-mail, to the client');
  check(mailed.total === 'Rs.10,620.00' && mailed.validUntil === '15 Dec 2026' && mailed.senderName === 'Asha', 'the e-mail shows the total, the validity and the sender', mailed);
}
console.log('--- not sent: nothing is marked, the claim is released');
for (const o of ['NOT_SENT', 'FAILED'] as const) {
  calls.length = 0;
  outcome = o;
  const r = await svc.send(ID, {});
  check(r.delivery.email.outcome === o && r.quotation.status === 'FINAL' && calls.includes('release') && !calls.some(c => c.startsWith('sent:')), `${o}: the quotation stays final`, calls);
}
{
  calls.length = 0;
  const broken = new QuotationService(repo as never, { readStored: async () => { throw new Error('storage down'); } } as never, mailer);
  let err: unknown = null;
  try { await broken.send(ID, {}); } catch (e) { err = e; }
  check(err && calls.includes('release'), 'a storage error releases the claim and is reported', calls);
}
{
  let err: any = null;
  try { await svc.send(ID, { channels: ['SMS'] }); } catch (e) { err = e; }
  check(err && /VALIDATION|valid/i.test(String(err.code ?? err.message)), 'an unknown channel is refused');
}
console.log('--- the web flow of every Sales role');
{
  const missing = new QuotationRepository({ rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.quotation_workflow' } }) } as never);
  check((await missing.workflow()).webProposal === false, 'before the migration is run the page keeps the earlier flow instead of failing');
  let err: any = null;
  try { await new QuotationRepository({ rpc: async () => ({ data: null, error: { code: '08006', message: 'connection lost' } }) } as never).workflow(); } catch (e) { err = e; }
  check(err, 'any other database error is reported, not hidden as "no web flow"');
}
{
  const env = { N8N_RESEARCH_WEBHOOK_URL: 'https://n8n.example/webhook/crm', N8N_RESEARCH_SECRET: 'x'.repeat(32), N8N_RESEARCH_CALLBACK_URL: 'https://crm.example/api/v1/integrations/n8n/research', SUPABASE_URL: 'https://db.example', SUPABASE_ANON_KEY: 'test-anon-key', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' };
  const keep = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  const seen: string[] = [];
  const job = { id: ID, contactId: null, status: 'QUEUED' };
  const web = new QuotationService({ researchRequest: async () => { seen.push('queued'); return job; }, researchCancel: async () => { seen.push('cancelled'); return job; } } as never, storage as never, mailer);
  for (const k of Object.keys(env)) delete process.env[k];
  let err: any = null;
  try { await web.requestResearch(ID); } catch (e) { err = e; }
  check(err?.code === 'SERVICE_UNAVAILABLE' && seen.length === 0, 'without the n8n settings nothing is queued', { err, seen });
  Object.assign(process.env, env);
  const realFetch = globalThis.fetch;
  let start: { status: number; body: unknown } = { status: 200, body: { jobId: ID, business: 'Lotus Jewellers', category: 'Jewellery', city: 'Pune', address: null, scopeWebsite: null, retry: false } };
  let accepted = true;
  globalThis.fetch = (async (input: any) => {
    const url = String(input?.url ?? input);
    const name = url.includes('/rpc/') ? url.split('/rpc/')[1] : url === env.N8N_RESEARCH_WEBHOOK_URL ? 'n8n' : `unexpected ${url}`;
    seen.push(name);
    if (name === 'ba_research_start') return new Response(JSON.stringify(start.body), { status: start.status, headers: { 'content-type': 'application/json' } });
    if (name === 'n8n') return new Response(JSON.stringify(accepted ? { ok: true } : { ok: false, error: 'busy' }), { status: accepted ? 200 : 503 });
    return new Response('true', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const r = await web.requestResearch(ID);
    check(r.status === 'IN_PROGRESS' && seen.join() === 'queued,ba_research_start,n8n', 'the queued job is started in n8n once', seen);
    seen.length = 0; accepted = false; err = null;
    try { await web.requestResearch(ID); } catch (e) { err = e; }
    check(err?.code === 'SERVICE_UNAVAILABLE' && seen.join() === 'queued,ba_research_start,n8n,ba_research_finish', 'a run n8n refuses ends as failed, so it can be tried again', seen);
    seen.length = 0; start = { status: 400, body: { code: 'P0001', message: 'CONFLICT: This client already has its business research.' } }; err = null;
    try { await web.requestResearch(ID); } catch (e) { err = e; }
    check(err?.code === 'CONFLICT' && seen.join() === 'queued,ba_research_start,cancelled', 'a client already researched is never sent to n8n, and no job is left waiting', { seen, code: err?.code });
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  err = null;
  try { web.saveInsights(ID, { reportId: ID, insights: { strengths: 'x' } }); } catch (e) { err = e; }
  check(err && /VALIDATION/i.test(String(err.code)), 'invalid insights never reach the database');
}
console.log(`=== ALL QUOTATION SERVICE TESTS PASSED (${passed}) ===`);
