/**
 * On the test environment every sender that reaches a person goes through the staging guard (server/security/stagingGuard.ts): e-mails
 * to anyone but a tester land in the shared test inbox without CC / BCC, WhatsApp messages and calls go only to listed numbers. In
 * production the same calls behave as before. The network is stubbed: nothing leaves this test.
 */
import { automationSettings } from '../../server/automations/config.js';
import { sendEmail, postWhatsApp, type WhatsAppPayload } from '../../server/automations/providers.js';
import { BuilderInvoiceSender, type InvoiceWhatsAppJob } from '../../server/invoices/whatsapp.js';
import { WabastoreClient } from '../../server/automations/subscriptionMessages.js';
import { BolifyWebhookSender, BolifyApiSender, bolifyConfig, bolifyApiConfig } from '../../server/automations/bolify.js';
import { stagingWebhookRefusal } from '../../server/services/AutomationService.js';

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
  AUTOMATION_TEST_RECIPIENTS: 'tester@mail.com,9845012367', WHATSAPP_WEBHOOK_URL: 'https://wa.example/hook'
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
const payload: WhatsAppPayload = { name: 'R', email: 'real@cust.com', phone: '9182736450', department: 'QA', website: '', whatsapp_number: '9182736450',
  status: 'x', source: 'test', automation: 'Client Onboarding', event_key: 'e1', stage_code: 'COMPLETED' };
s = setEnv();
r = await postWhatsApp(s, payload);
check(!r.ok && r.detail === 'Staging: not a test recipient' && calls.length === 0, 'staging: no WhatsApp to an unlisted number', { r, calls });
s = setEnv();
r = await postWhatsApp(s, { ...payload, phone: '+91 98450 12367', whatsapp_number: '+91 98450 12367' });
check(r.ok && calls.length === 1, 'staging: a listed number gets the WhatsApp message', { r, calls });
s = setEnv();
r = await postWhatsApp(s, { ...payload, phone: '9845012367', whatsapp_number: '9182736450' });
check(!r.ok && calls.length === 0, 'staging: a listed phone with an unlisted WhatsApp number is not sent (both must be listed)', { r, calls });
s = setEnv({ CRM_ENVIRONMENT: 'production' });
r = await postWhatsApp(s, payload);
check(calls.length === 1, 'production: unchanged', calls);

// --- the other WhatsApp senders and the AI calls (each takes its own fetch) ----------------------------------------------------------
let posted = 0;
const doFetch = async () => { posted++; return new Response('{"id":"m1"}', { status: 200 }) as any; };
const job = (to: string): InvoiceWhatsAppJob => ({ id: 'j1', attempts: 0, invoiceId: 'i1', customerId: 'c1', number: 'GST/26-27/001', invoiceDate: '2026-11-30',
  total: 1180, customerName: 'R', to, file: { provider: 'R2', bucket: 'b', path: 'p.pdf', sizeBytes: 10, etag: null }, template: { name: null, language: 'en', approved: true } });
const cases: [string, (to: string) => Promise<{ outcome: string; detail: string }>][] = [
  ['invoice WhatsApp', to => new BuilderInvoiceSender(doFetch).send(job(to), 'https://files.example/x')],
  ['Wabastore WhatsApp (subscription reminders, leads, invoices)', to => new WabastoreClient({ webhookUrl: 'https://wabastore.example/hook', apiKey: null, timeoutMs: 5000 }, doFetch).post(to, { x: 1 })],
  ['Bolify call (webhook)', to => new BolifyWebhookSender({ ...bolifyConfig({ BOLIFY_WEBHOOK_URL: 'https://bolify.example/hook' } as any) }, doFetch).callCustomer({ name: 'Ravi Kumar', phone: to }, ['WhatsApp'])],
  ['Bolify call (API)', to => new BolifyApiSender({ ...bolifyApiConfig({ BOLIFY_API_KEY: 'k_dummy' } as any) }, doFetch).callCustomer({ name: 'Ravi Kumar', phone: to }, ['WhatsApp'])]
];
for (const [name, send] of cases) {
  setEnv({ AUTOMATION_TEST_RECIPIENTS: undefined }); posted = 0;
  let out = await send('+919182736450');
  check(posted === 0 && out.detail === 'Staging: not a test recipient', `staging: ${name} is not sent to an unlisted number (even when no approved list is set)`, out);
  setEnv(); posted = 0;
  out = await send('+919845012367');
  check(posted === 1, `staging: ${name} reaches a listed number`, out);
  setEnv({ CRM_ENVIRONMENT: 'production', AUTOMATION_TEST_RECIPIENTS: undefined }); posted = 0;
  out = await send('+919182736450');
  check(posted === 1, `production: ${name} unchanged`, out);
}

// --- the Technical Consultant's Google Sheet automations (EMAIL / WHATSAPP / AI_CALLING) ------------------------------------------------
s = setEnv();
const customer = { name: 'R', email: 'real@cust.com', phone: '+919182736450', whatsapp: '+919182736450' };
check(stagingWebhookRefusal('EMAIL', customer, s.testRecipients) === 'Staging: not a test recipient', 'staging: the e-mail sheet is not sent a customer who is not a tester');
check(stagingWebhookRefusal('EMAIL', { ...customer, email: 'Tester@mail.com' }, s.testRecipients) === null, 'staging: ... but is for a tester');
check(stagingWebhookRefusal('WHATSAPP', customer, s.testRecipients) !== null, 'staging: the WhatsApp sheet is not sent an unlisted number');
check(stagingWebhookRefusal('AI_CALLING', { ...customer, phone: '9845012367', whatsapp: '' }, s.testRecipients) === null, 'staging: the AI calling sheet gets a listed number');
s = setEnv({ CRM_ENVIRONMENT: 'production' });
check(stagingWebhookRefusal('EMAIL', customer, s.testRecipients) === null, 'production: the sheets are unchanged');

console.log(`=== ${passed} STAGING SENDER CHECKS PASSED ===`);
