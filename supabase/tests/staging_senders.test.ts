/**
 * On the test environment every sender that reaches a person goes through the staging guard (server/security/stagingGuard.ts): e-mails
 * to anyone but a tester land in the shared test inbox without CC / BCC, WhatsApp messages and calls go only to listed numbers. In
 * production the same calls behave as before. The network is stubbed: nothing leaves this test.
 */
import { automationSettings } from '../../server/automations/config.js';
import { sendEmail, postWhatsApp, type WhatsAppPayload } from '../../server/automations/providers.js';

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
  return new Response(JSON.stringify({ id: 'stub-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const base = {
  CRM_ENVIRONMENT: 'staging', AUTOMATION_MODE: 'live', EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 're_test_dummy', EMAIL_FALLBACK: 'off',
  EMAIL_FROM: 'Amuwa <meta@amuwa.test>', EMAIL_CC: 'boss@real.com', EMAIL_BCC: 'audit@real.com', STAGING_CATCH_ALL_EMAIL: 'qa@amuwa.test',
  AUTOMATION_TEST_RECIPIENTS: 'tester@mail.com,9876543210', WHATSAPP_WEBHOOK_URL: 'https://wa.example/hook'
};
function setEnv(over: Record<string, string | undefined> = {}) {
  for (const k of [...Object.keys(base), ...Object.keys(over)]) delete process.env[k];
  for (const [k, v] of Object.entries({ ...base, ...over })) if (v !== undefined) process.env[k] = v;
  calls = [];
  return automationSettings();
}
const mail = { subject: 'Invoice 12', html: '<p>h</p>', text: 't' };
const emails = () => calls.filter(c => /\/emails$/.test(c.url));
const recipients = (c: Call) => JSON.stringify([c.body.to, c.body.cc ?? [], c.body.bcc ?? []]);

// --- e-mail -------------------------------------------------------------------------------------------------------------------------
let s = setEnv();
let r = await sendEmail(s, { email: 'real@cust.com', name: 'Real Customer', display: true }, mail, undefined, { ledger: null });
let sent = emails();
check(r.ok && sent.length === 1, 'staging: an e-mail to a customer is still sent ...', { r, calls });
check(JSON.stringify(sent[0].body.to) === '["qa@amuwa.test"]', '... to the test inbox only', sent[0].body.to);
check(sent[0].body.subject === '[TEST → real@cust.com] Invoice 12', '... with the real recipient in the subject', sent[0].body.subject);
check(!/real@cust\.com|boss@real\.com|audit@real\.com/.test(recipients(sent[0])), '... and no CC / BCC to a real person (EMAIL_CC / EMAIL_BCC dropped)', recipients(sent[0]));

s = setEnv();
r = await sendEmail(s, { email: 'Tester@Mail.com', name: 'Tester' }, mail, undefined, { ledger: null });
sent = emails();
check(r.ok && JSON.stringify(sent[0].body.to) === '["Tester@Mail.com"]' && sent[0].body.subject === 'Invoice 12', 'staging: a tester gets the real e-mail, subject unchanged', sent[0]?.body);

s = setEnv();
r = await sendEmail(s, { email: 'real@cust.com', name: 'R' }, { ...mail, subject: 'Set your password' }, undefined, { ledger: null, category: 'AUTH' as any });
sent = emails();
check(r.ok && JSON.stringify(sent[0].body.to) === '["qa@amuwa.test"]', 'staging: a password link e-mail also goes to the test inbox (testers need the link)', sent[0]?.body);

s = setEnv({ STAGING_CATCH_ALL_EMAIL: undefined });
r = await sendEmail(s, { email: 'real@cust.com', name: 'R' }, mail, undefined, { ledger: null });
check(!r.ok && r.detail === 'Staging: not a test recipient' && calls.length === 0, 'staging without a test inbox: not sent at all', { r, calls });

s = setEnv({ CRM_ENVIRONMENT: 'production' });
r = await sendEmail(s, { email: 'real@cust.com', name: 'R' }, mail, undefined, { ledger: null });
sent = emails();
check(r.ok && JSON.stringify(sent[0].body.to) === '["real@cust.com"]' && sent[0].body.subject === 'Invoice 12' && /boss@real\.com/.test(recipients(sent[0])),
  'production: unchanged (the real recipient, the real subject, the configured CC)', sent[0]?.body);

// --- the WhatsApp webhook -----------------------------------------------------------------------------------------------------------
const payload: WhatsAppPayload = { name: 'R', email: 'real@cust.com', phone: '9000000001', department: 'QA', website: '', whatsapp_number: '9000000001',
  status: 'x', source: 'test', automation: 'Client Onboarding', event_key: 'e1', stage_code: 'COMPLETED' };
s = setEnv();
r = await postWhatsApp(s, payload);
check(!r.ok && r.detail === 'Staging: not a test recipient' && calls.length === 0, 'staging: no WhatsApp to an unlisted number', { r, calls });
s = setEnv();
r = await postWhatsApp(s, { ...payload, phone: '+91 98765 43210', whatsapp_number: '+91 98765 43210' });
check(r.ok && calls.length === 1, 'staging: a listed number gets the WhatsApp message', { r, calls });
s = setEnv();
r = await postWhatsApp(s, { ...payload, phone: '9876543210', whatsapp_number: '9000000001' });
check(!r.ok && calls.length === 0, 'staging: a listed phone with an unlisted WhatsApp number is not sent (both must be listed)', { r, calls });
s = setEnv({ CRM_ENVIRONMENT: 'production' });
r = await postWhatsApp(s, payload);
check(calls.length === 1, 'production: unchanged', calls);

console.log(`=== ${passed} STAGING SENDER CHECKS PASSED ===`);
