/**
 * Sending a quotation (QuotationService.send) against a fake database and storage: only an e-mail the mail server accepted marks the quotation
 * sent; anything else releases the claim so it can be tried again at once; the stored PDF is the one attached. Run: npm run test:unit
 */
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
console.log(`=== ALL QUOTATION SERVICE TESTS PASSED (${passed}) ===`);
