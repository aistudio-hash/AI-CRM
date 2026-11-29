/**
 * Quotation e-mails (standard quotations): the subject, the recipient, the PDF attachment, and the outcomes (SENT / NOT_SENT / FAILED).
 * Sent through a local mock of the mail provider: nothing leaves this machine. Run: npm run test:unit
 */
import http from 'node:http';
import { automationSettings } from '../../server/automations/config.js';
import { quotationFileName, renderQuotationEmail, sendQuotationEmail } from '../../server/quotations/mailer.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

let fail = false;
const sent: any[] = [];
const provider = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', () => {
    if (fail) { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"message":"boom"}'); return; }
    sent.push(JSON.parse(raw));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `msg-${sent.length}` }));
  });
});
await new Promise<void>(r => provider.listen(0, r));
const base = `http://127.0.0.1:${(provider.address() as any).port}`;
Object.assign(process.env, { AUTOMATION_MODE: 'live', EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 're_test', EMAIL_API_BASE_URL: base, EMAIL_FROM: 'Amuwa <meta@amuwa.com>' });
const settings = automationSettings();
const pdf = new TextEncoder().encode('%PDF-1.4 test');
const input = { to: 'Sharma@Example.com', contactName: 'Mr <Sharma>', number: 'QT-2026-00012', revision: 1, total: 'Rs.10,620.00', validUntil: '15 Dec 2026', senderName: 'Asha', pdf, customerId: null };

console.log('--- the quotation e-mail');
{
  check(quotationFileName('QT-2026-00012', 1) === 'QT-2026-00012-r1.pdf', 'the attachment is named after the number and revision');
  const m = renderQuotationEmail(input);
  check(m.subject === 'Quotation QT-2026-00012 from Amuwa Corporation', 'the subject names the quotation and the company', m.subject);
  check(m.html.includes('Dear Mr Sharma,') && !m.html.includes('<Sharma>'), 'the greeting uses a safe name');
  check(m.text.includes('Rs.10,620.00') && m.text.includes('15 Dec 2026') && m.text.includes('Asha'), 'the text carries the total, the validity and the sender');
  const r = await sendQuotationEmail(input, settings);
  check(r.outcome === 'SENT' && r.messageId === 'msg-1' && r.to === 'sharma@example.com', 'SENT when the mail server accepts it', r);
  check(sent[0].to[0] === 'Mr Sharma <sharma@example.com>' && sent[0].attachments?.[0]?.filename === 'QT-2026-00012-r1.pdf', 'to the client, with the PDF', sent[0]);
}

console.log('--- nothing is reported sent that was not sent');
{
  const r1 = await sendQuotationEmail({ ...input, to: null }, settings);
  check(r1.outcome === 'NOT_SENT' && /client has no valid e-mail/.test(r1.detail), 'no address: NOT_SENT, explained', r1);
  const r2 = await sendQuotationEmail(input, { ...settings, mode: 'dry_run' });
  check(r2.outcome === 'NOT_SENT' && /Dry run/.test(r2.detail), 'a dry run: NOT_SENT', r2);
  const r3 = await sendQuotationEmail(input, { ...settings, email: { ...settings.email, provider: null as never } });
  check(r3.outcome === 'NOT_SENT', 'no provider: NOT_SENT', r3);
  fail = true;
  const r4 = await sendQuotationEmail(input, settings);
  check(r4.outcome === 'FAILED' && r4.messageId === null, 'a provider error: FAILED', r4);
  fail = false;
}

provider.close();
console.log(`=== ALL QUOTATION MAILER TESTS PASSED (${passed}) ===`);
