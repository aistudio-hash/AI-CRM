// Browser test of Accounts > Payments > Online payments (20270628000300): the set-up line, the list with each payment's invoice and delivery, Retry, a payment to
// refund, the filters, and a 360 px phone. The API is a stand-in with synthetic data.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the online payments browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/payouts_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/online_payments_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const pay = (id, over = {}) => ({ id, quotationNo: `QT-2026-0000${id}`, customerId: 'c', customer: 'Ruby Jewellers', associate: 'Asha Patil', amount: 2124, mode: 'TEST', status: 'PAID', lastState: null, lastError: null,
  orderId: 'order_T1', reference: `pay_T${id}`, method: 'UPI', paidAt: '2026-12-27T10:00:00Z', createdAt: '2026-12-27T09:50:00Z', bookStatus: 'DONE', bookError: null, onboarding: 'STARTED', invoiceId: 'i', invoiceNumber: `GST/26-27/10${id}`,
  pdf: 'STORED', email: 'SENT', emailError: null, whatsapp: 'ACCEPTED', events: [{ kind: 'CAPTURED', source: 'WEBHOOK', detail: 'UPI', at: '2026-12-27T10:00:00Z' }], ...over });
let items = [pay(1), pay(2, { customer: 'Spice Route', bookStatus: 'FAILED', bookError: 'The invoice needs the address.', invoiceId: null, invoiceNumber: null, pdf: null, email: null, whatsapp: null, onboarding: null }),
  pay(3, { customer: 'Bright Tutors', email: 'FAILED' }), pay(4, { customer: 'Paid Twice Co', bookStatus: 'DUPLICATE', bookError: 'Paid twice: refund this payment in Razorpay.', invoiceId: null, invoiceNumber: null, pdf: null }),
  pay(5, { customer: 'Waiting Traders', status: 'OPEN', bookStatus: null, lastState: 'FAILED', lastError: 'Card declined.', paidAt: null, reference: null, invoiceNumber: null, onboarding: null })];
let settings = { enabled: true, actorId: null, ready: false, canEdit: true, people: [{ id: 'p1', name: 'Neha Accounts' }], server: { ready: true, mode: 'TEST', problem: null } };
const calls = [];
const srv = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const ok = data => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
  if (u.pathname.startsWith('/api/v1/accounts/online-payments')) {
    let raw = ''; req.on('data', c => (raw += c));
    req.on('end', () => {
      calls.push([req.method, u.pathname.slice(32) + u.search, raw ? JSON.parse(raw) : null]);
      if (u.pathname.endsWith('/settings')) { if (req.method === 'POST') { const b = JSON.parse(raw); settings = { ...settings, ...b, ready: b.enabled && !!b.actorId }; } return ok(settings); }
      if (u.pathname.endsWith('/retry')) { items = items.map(x => (x.id === 2 ? pay(2, { customer: 'Spice Route' }) : x)); return ok({ booked: true, steps: [{ step: 'PDF', status: 'DONE', message: null }] }); }
      ok({ total: items.length, items: u.searchParams.get('filter') === 'OPEN' ? items.filter(x => x.status === 'OPEN') : items });
    });
    return;
  }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error(`FAILED: ${label}`, extra ?? ''); process.exit(1); } passed++; console.log(`ok - ${label}`); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(String(e)));
await page.goto(`http://127.0.0.1:${srv.address().port}/`);
await page.getByText('Ruby Jewellers').waitFor();
const card = name => page.locator('li', { has: page.getByText(name, { exact: true }) }).first();
check(/cannot pay online yet/.test(await page.getByTestId('online-payment-status').innerText()), 'before somebody is chosen the page says clients cannot pay yet');
await page.getByLabel('Automatic payments are booked under').selectOption('p1');
await page.getByRole('button', { name: 'Save' }).click();
await page.getByText('On, in Razorpay Test Mode').waitFor();
check(calls.some(c => c[0] === 'POST' && c[2]?.actorId === 'p1' && c[2]?.enabled === true), 'the Accounts member is saved and it is on, in Test Mode');
const good = await card('Ruby Jewellers').innerText();
check(/₹2,124/.test(good) && /GST\/26-27\/101/.test(good) && /e-mailed, WhatsApp sent/.test(good) && /Onboarding started/.test(good) && await card('Ruby Jewellers').getByRole('button', { name: 'Retry' }).count() === 0, 'a finished payment shows its invoice and delivery, with nothing to retry', good);
check(/e-mail not sent/.test(await card('Bright Tutors').innerText()) && await card('Bright Tutors').getByRole('button', { name: 'Retry' }).isVisible(), 'a failed e-mail can be retried');
check(/refund/.test(await card('Paid Twice Co').innerText()) && await card('Paid Twice Co').getByRole('button', { name: 'Retry' }).count() === 0, 'a second payment asks for a refund and cannot be booked');
check(/Card declined/.test(await card('Waiting Traders').innerText()), 'an unpaid one shows the last failure');
await card('Spice Route').getByRole('button', { name: 'Retry' }).click();
await page.waitForFunction(() => /GST\/26-27\/102/.test(document.body.innerText));
check(!/needs the address/.test(await card('Spice Route').innerText()), 'Retry books it and the list shows the invoice');
await page.getByRole('button', { name: 'Not paid yet' }).click();
await page.waitForFunction(() => !document.body.innerText.includes('Ruby Jewellers'));
check(await page.getByText('Waiting Traders').isVisible(), 'the filter shows the unpaid ones only');
await page.getByRole('button', { name: 'All', exact: true }).click();
await page.getByText('Ruby Jewellers').waitFor();
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/online-payments.png` });
await page.setViewportSize({ width: 360, height: 800 });
check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth) && errors.length === 0, 'no sideways scroll at 360 px and no page errors', errors);
await browser.close(); srv.close();
console.log(`=== ONLINE PAYMENTS BROWSER TESTS PASSED (${passed}) ===`);
