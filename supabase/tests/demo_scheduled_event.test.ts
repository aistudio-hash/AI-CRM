/**
 * DEMO_SCHEDULED (server/demos/scheduledEvent.ts) against a local HTTP server standing in for the automation: one POST per event with the
 * agreed JSON, in the client's time zone and language; 5xx, 429 and a timeout are tried again, 4xx is not; nothing leaves without the secret,
 * outside live mode, or on the test site to a number that is not a tester's; the webhook's address never reaches a log, a result or src/.
 */
import { createServer } from 'node:http';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { demoScheduledPayload, demoScheduledWebhookUrl, languageName, runDemoEvents, splitNote, type DemoEventJob } from '../../server/demos/scheduledEvent.js';
import { changesDemos } from '../../server/meetings/demoKick.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const job = (over: Partial<DemoEventJob> = {}): DemoEventJob => ({
  id: 'ev-1', type: 'DEMO_SCHEDULED', attempt: 1, occurredAt: '2026-12-11T08:00:00Z',
  customer: { id: 'lead-1', name: 'Ravi', company: 'Ravi Traders', phone: '+919820000123', email: 'ravi@example.com' },
  demo: { id: '0d0d0d0d-1111-4222-8333-444455556666', status: 'SCHEDULED', service: 'WHATSAPP_API', serviceName: 'WhatsApp API', startsAt: '2026-12-15T09:30:00Z', endsAt: '2026-12-15T10:15:00Z',
    timezone: 'Asia/Dubai', language: 'hi', mode: 'ONLINE', note: 'Customer requirements: A menu\nwith photos\nTelecaller remarks: Call first\nAdditional notes: Two people', meetLink: null },
  telecaller: { id: 'tc-1', name: 'Tara', phone: '+919800000001' }, businessAssociate: { id: 'ba-1', name: 'Priya', phone: null },
  department: { id: 'dep-1', name: 'Wabastore' }, contactId: 'c-1', ...over
});

// ---- the payload
const p = demoScheduledPayload(job(), new Date('2026-12-11T08:00:05Z')) as any;
check(p.event_type === 'DEMO_SCHEDULED' && p.stage_code === 'DEMO_SCHEDULED' && p.event_key === 'ev-1' && p.event_id === 'ev-1' && p.event_timestamp === '2026-12-11T08:00:00Z' && p.application === 'Amuwa CRM', 'the event');
check(p.name === 'Ravi' && p.phone === '919820000123' && p.whatsapp_number === '919820000123' && p.number === '9820000123' && p.department === 'Wabastore' && p.status === 'Demo Scheduled' && 'source' in p && 'automation' in p && 'website' in p,
  'the keys every 1automations message of the CRM uses');
check(p.customer.id === 'lead-1' && p.customer.name === 'Ravi Traders' && p.customer.contact_person === 'Ravi' && p.customer.phone === '+919820000123' && p.customer.email === 'ravi@example.com', 'the customer', p.customer);
check(p.demo.date === '15 Dec 2026' && p.demo.start_time === '01:30 PM' && p.demo.end_time === '02:15 PM' && p.demo.timezone === 'Asia/Dubai' && p.demo.starts_at === '2026-12-15T09:30:00Z', 'the time in the client\'s own time zone', p.demo);
check(p.language === 'hi' && p.language_name === 'Hindi' && p.product === 'WhatsApp API', 'the language and the product');
check(p.customer_requirements === 'A menu\nwith photos' && p.telecaller_remarks === 'Call first' && p.demo.additional_notes === 'Two people', 'the three boxes of the form, apart');
check(p.telecaller.id === 'tc-1' && p.telecaller.name === 'Tara' && p.business_associate.id === 'ba-1' && p.crm.lead_id === 'lead-1' && p.crm.demo_id === job().demo.id, 'the Telecaller, the Business Associate and the record ids');
check(splitNote('Just this').remarks === 'Just this' && splitNote(null).remarks === '' && languageName(null) === '', 'a note without headings is the remarks; empty stays empty');
{
  const abroad = demoScheduledPayload(job({ customer: { ...job().customer, phone: '+971501234567' } })) as any;
  check(abroad.phone === '971501234567' && abroad.number === '971501234567', 'a client abroad keeps the full number');
}

// ---- the webhook
let answer: number | 'hang' = 200;
const got: { method?: string; type?: string; key?: string; body: any }[] = [];
const srv = createServer((req, res) => {
  let b = '';
  req.on('data', c => (b += c)).on('end', () => {
    got.push({ method: req.method, type: req.headers['content-type'], key: String(req.headers['idempotency-key']), body: JSON.parse(b) });
    if (answer !== 'hang') { res.writeHead(answer); res.end('secret reply'); }
  });
});
await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${(srv.address() as any).port}/webhook/private-path`;
/** The database's rules in small: one claim per due event; an event given back is due again only when the test says so. */
function stubDb(jobs: DemoEventJob[], missing = false) {
  const finished: any[] = [];
  const db = { rpc: async (fn: string, a: any) => {
    if (missing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    if (fn === 'demo_event_claim') return { data: jobs.splice(0, a.p_limit), error: null };
    finished.push(a);
    return { data: { status: a.p_outcome === 'RETRY' ? 'PENDING' : a.p_outcome }, error: null };
  } } as any;
  return { db, finished };
}
const logs: string[] = [];
const log = console.log, err = console.error;
const run = async (jobs: DemoEventJob[], opts: any = {}) => {
  const s = stubDb(jobs, opts.missing);
  console.log = (...x) => { logs.push(x.join(' ')); }; console.error = (...x) => { logs.push(x.join(' ')); };
  try { return { r: await runDemoEvents({ db: s.db, timeoutMs: 300, ...opts }), finished: s.finished }; } finally { console.log = log; console.error = err; }
};
const env = process.env;
for (const k of ['CRM_ENVIRONMENT', 'AUTOMATION_TEST_RECIPIENTS', 'STAGING_WHATSAPP_OPEN', 'AMUWA_DEMO_WHATSAPP_WEBHOOK_URL']) delete env[k];
env.AUTOMATION_MODE_DEMO_WHATSAPP = 'live';

check((await run([job()])).r.claimed === 0 && got.length === 0, 'without the secret nothing is claimed or sent');
env.AMUWA_DEMO_WHATSAPP_WEBHOOK_URL = 'http://hooks.example.test/x';
check(demoScheduledWebhookUrl() === null, 'only an https address is accepted');
env.AMUWA_DEMO_WHATSAPP_WEBHOOK_URL = URL_;
env.AUTOMATION_MODE_DEMO_WHATSAPP = 'dry_run';
check((await run([job()])).r.claimed === 0 && got.length === 0, 'nor outside live mode');
env.AUTOMATION_MODE_DEMO_WHATSAPP = 'live';
{
  const { r, finished } = await run([job()]);
  check(r.sent === 1 && got.length === 1 && got[0].method === 'POST' && got[0].type === 'application/json' && got[0].key === 'ev-1' && got[0].body.demo.id === job().demo.id, 'one POST with the JSON and the event id as its key', r);
  check(finished[0].p_outcome === 'SENT' && finished[0].p_http === 200 && finished[0].p_attempt === 1, 'a 2xx answer is recorded as SENT');
}
for (const [code, want] of [[500, 'RETRY'], [503, 'RETRY'], [429, 'RETRY'], [400, 'FAILED'], [404, 'FAILED']] as const) {
  answer = code;
  const { finished } = await run([job()]);
  check(finished[0].p_outcome === want && finished[0].p_http === code && !/secret reply|private-path/.test(finished[0].p_error), `HTTP ${code}: ${want}, without the reply or the address in the error`, finished[0]);
}
answer = 'hang';
{ const { finished } = await run([job()]); check(finished[0].p_outcome === 'RETRY' && /did not answer/.test(finished[0].p_error), 'no answer in time: tried again', finished[0]); }
answer = 200;
{ const n = got.length; await run([job({ attempt: 2 })]); check(got[n].key === 'ev-1' && got[n].body.event_key === 'ev-1' && got[n].body.attempt === 2, 'a retry carries the same event id'); }
{ const { r } = await run([job()], { missing: true }); check(!r.error && /not run/.test(r.note ?? ''), 'before the migration it is nothing to do, not an error', r); }
{ const { r } = await run([job()], { db: { rpc: async () => ({ data: null, error: { message: 'down' } }) } }); check(!!r.error, 'a database fault is reported, never thrown'); }

// ---- the test site
env.CRM_ENVIRONMENT = 'staging'; env.AUTOMATION_TEST_RECIPIENTS = '9845012367';
{ const n = got.length; const { finished } = await run([job()]); check(got.length === n && finished[0].p_outcome === 'FAILED' && /test recipient/.test(finished[0].p_error), 'the test site posts nothing for a number that is not a tester\'s'); }
{ const n = got.length; await run([job({ customer: { ...job().customer, phone: '+919845012367' } })]); check(got.length === n + 1, 'and posts for a tester\'s'); }
srv.close(); srv.closeAllConnections();

// ---- secrecy
check(logs.length > 0 && !logs.some(l => /private-path|9820000123|Ravi|secret reply/.test(l)), 'no log line has the address, a full number, a name or the reply');
const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const x = path.join(d, f); return statSync(x).isDirectory() ? walk(x) : [x]; });
check(!walk('src').concat(walk('shared')).some(f => /AMUWA_DEMO_WHATSAPP_WEBHOOK_URL|webhooks\.1automations/.test(readFileSync(f, 'utf8'))), 'the frontend never names the webhook');
check(changesDemos('POST', '/demo-pipeline/leads/x/book') && !changesDemos('GET', '/demo-pipeline/leads/x/slots'), 'a booking starts a run at once; looking for free times does not');
console.log(`ALL ${passed} DEMO_SCHEDULED CHECKS PASSED`);
