/**
 * The final review of the testing environment (docs/TESTING_ENVIRONMENT.md):
 *  1. Google Calendar must not e-mail meeting guests from staging (Google sends those itself).
 *  2. Every e-mail flow reaches sendEmail on staging, so the shared test inbox gets it, instead of being dropped earlier by the old
 *     per-feature test-recipient checks.
 *  3. Staging refuses to run without PRODUCTION_SUPABASE_HOST, and a host written with a port still matches.
 *  4. The inbound lead webhook (outside /api/v1) is refused too.
 *  5. Staging refuses to run without APP_URL (links in e-mails would open the live CRM).
 *  6. An e-mail to a tester never copies anyone who is not a tester.
 * The network is stubbed: nothing leaves this test.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { stagingMisconfiguration, skipNonTester, onlyTestRecipients } from '../../server/security/stagingGuard.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

type Call = { url: string; body: any };
let calls: Call[] = [];
globalThis.fetch = (async (url: any, init?: any) => {
  let body: any = init?.body;
  try { body = JSON.parse(String(init?.body)); } catch { /* not JSON */ }
  calls.push({ url: String(url), body });
  return new Response(JSON.stringify({ id: 'stub-1', data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const base: Record<string, string> = {
  CRM_ENVIRONMENT: 'staging', AUTOMATION_MODE: 'live', EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 're_test_dummy', EMAIL_FALLBACK: 'off',
  EMAIL_FROM: 'Amuwa <meta@amuwa.test>', STAGING_CATCH_ALL_EMAIL: 'qa@amuwa.test', AUTOMATION_TEST_RECIPIENTS: 'tester@mail.com,tester2@mail.com',
  SUPABASE_URL: 'https://staging1.supabase.co', SUPABASE_ANON_KEY: 'anon-dummy', PRODUCTION_SUPABASE_HOST: 'prod.supabase.co',
  APP_URL: 'https://test.amuwa.example'
};
function setEnv(over: Record<string, string | undefined> = {}) {
  for (const k of [...Object.keys(base), ...Object.keys(over), 'EMAIL_CC', 'EMAIL_BCC']) delete process.env[k];
  for (const [k, v] of Object.entries({ ...base, ...over })) if (v !== undefined) process.env[k] = v;
  calls = [];
}

// 1. Google Calendar: no guest e-mails from staging --------------------------------------------------------------------------------------
const google = await import('../../server/meetings/google.js');
setEnv();
await google.insertEvent('tok', 'primary', { summary: 'x', attendees: [{ email: 'real@guest.com' }] }, fetch as any).catch(() => null);
await google.patchEvent('tok', 'primary', 'ev1', { summary: 'y' }, fetch as any).catch(() => null);
await google.deleteEvent('tok', 'primary', 'ev1', fetch as any).catch(() => null);
check(calls.length === 3 && calls.every(c => c.url.includes('sendUpdates=none')), 'staging: Google Calendar is told not to e-mail guests (create, change, cancel)', calls.map(c => c.url));
setEnv({ CRM_ENVIRONMENT: 'production' });
await google.insertEvent('tok', 'primary', { summary: 'x' }, fetch as any).catch(() => null);
check(calls[0]?.url.includes('sendUpdates=all'), 'production: Google still e-mails the guests', calls[0]?.url);

// 2. The old per-feature checks do not stop e-mail on staging ----------------------------------------------------------------------------
const tests = { emails: new Set(['tester@mail.com']), phones: new Set<string>() };
setEnv();
check(skipNonTester(tests, 'customer@shop.com') === false, 'staging: a non-tester e-mail goes on to sendEmail (which redirects it to the test inbox)');
check(skipNonTester(tests, 'Tester@Mail.com') === false, 'staging: a tester too');
check(onlyTestRecipients({ mode: 'live', testRecipients: tests }) === null, 'staging: the e-mail queues are not limited to testers in the database');
setEnv({ CRM_ENVIRONMENT: 'production' });
check(skipNonTester(tests, 'customer@shop.com') === true, 'production test mode: unchanged, a non-tester is skipped');
check(skipNonTester(null, 'customer@shop.com') === false, 'production without a list: unchanged, everyone is sent');
check(JSON.stringify(onlyTestRecipients({ mode: 'live', testRecipients: tests })) === '["tester@mail.com"]', 'production test mode: the queues are limited as before');

const { sendBlocker } = await import('../../server/invoices/mailer.js');
const { automationSettings } = await import('../../server/automations/config.js');
setEnv();
check(sendBlocker(automationSettings(), 'customer@shop.com') === null, 'staging: an invoice e-mail to a sample customer is sent (to the test inbox)');
setEnv({ CRM_ENVIRONMENT: 'production' });
check(/Test mode/.test(sendBlocker(automationSettings(), 'customer@shop.com') ?? ''), 'production test mode: the invoice is not sent, as before');

// no feature keeps its own e-mail test-recipient check (they would drop e-mails before the test inbox)
const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
const left = walk('server').filter(f => /testRecipients\s*&&\s*!\s*\w+(\.testRecipients)?\.emails\.has|testRecipients \? \[\.\.\.\w+\.testRecipients\.emails\]/.test(readFileSync(f, 'utf8')));
check(left.length === 0, 'every e-mail feature uses the shared check (skipNonTester / onlyTestRecipients)', left);

// 3 and 5. The misconfigurations staging refuses -----------------------------------------------------------------------------------------
const env = (over: Record<string, string | undefined>) => ({ ...base, ...over });
check(stagingMisconfiguration(env({})) === null, 'staging, correctly set up: runs');
check(/PRODUCTION_SUPABASE_HOST/.test(stagingMisconfiguration(env({ PRODUCTION_SUPABASE_HOST: undefined })) ?? ''), 'staging without PRODUCTION_SUPABASE_HOST: refused');
check(stagingMisconfiguration(env({ SUPABASE_URL: 'https://prod.supabase.co', PRODUCTION_SUPABASE_HOST: 'prod.supabase.co:443' })) === 'Staging is pointed at the production database', 'a host written with a port still matches');
check(/APP_URL/.test(stagingMisconfiguration(env({ APP_URL: undefined })) ?? ''), 'staging without APP_URL: refused (links would open the live CRM)');
check(/APP_URL/.test(stagingMisconfiguration(env({ APP_URL: 'https://crm.amuwacorporation.com/' })) ?? ''), 'staging with APP_URL on the live CRM: refused');
check(stagingMisconfiguration({ CRM_ENVIRONMENT: 'production' }) === null, 'production: never refused for any of these');

// 4. The inbound lead webhook is refused too -----------------------------------------------------------------------------------------------
setEnv({ SUPABASE_URL: 'https://prod.supabase.co' });
const { handleRequest } = await import('../../worker/index.js');
const res = await handleRequest(new Request('https://test.amuwa.example/api/webhook', { method: 'POST', body: '{}' }), { ASSETS: { fetch: async () => new Response('') } } as any);
check(res.status === 503, 'staging on the production database: the lead webhook answers 503 (nothing written)', res.status);

// 6. An e-mail to a tester copies only testers -------------------------------------------------------------------------------------------
const { sendEmail } = await import('../../server/automations/providers.js');
setEnv({ EMAIL_CC: 'boss@real.com,tester2@mail.com', EMAIL_BCC: 'audit@real.com' });
const r = await sendEmail(automationSettings(), { email: 'tester@mail.com', name: 'T' }, { subject: 'Hi', html: 'h', text: 't' }, undefined, { ledger: null, cc: ['other@real.com'] });
const sent = calls.find(c => /\/emails$/.test(c.url));
const copies = JSON.stringify([sent?.body.cc ?? [], sent?.body.bcc ?? []]);
check(r.ok && !/real\.com/.test(copies) && /tester2@mail\.com/.test(copies), 'staging: an e-mail to a tester copies testers only (EMAIL_CC / BCC and the caller\'s CC filtered)', sent?.body);

console.log(`=== ${passed} STAGING REVIEW FIX CHECKS PASSED ===`);
