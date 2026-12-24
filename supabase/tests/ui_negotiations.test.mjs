// Browser test of the Business Associate's Negotiations tab (src/components/quotations/NegotiationsPanel.tsx inside the BA's Quotation page) against a fake
// API: the filters and the badge, a request with both amounts, View & Respond (under review, figures, services, history), a price below the allowed
// limit, a counteroffer, a server refusal, a refusal with a reason, contact and proposal links, and 390 px. The rules are the database's
// (supabase/tests/quotation_negotiations_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the negotiations browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/quotations_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(built.outputFiles[0].text); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error(`FAILED: ${label}`, extra ?? ''); process.exit(1); } passed++; console.log(`ok - ${label}`); };

const at = '2026-12-23T06:00:00Z';
const msg = (seq, side, kind, amount, body) => ({ seq, side, kind, amount, body, version: 1, at, author: side === 'ASSOCIATE' ? 'Asha Patil' : null });
const make = (id, no, company, expected, message, over = {}) => ({
  id, proposalId: `p-${id}`, quotationId: `q-${id}`, quotationNo: no, version: 1, token: 'T'.repeat(40), status: 'NEW_REQUEST', closed: false, expired: false, expiresAt: '2027-01-10T00:00:00Z',
  expectedAmount: expected, agreedAmount: null, message, addons: [], client: { name: 'Ravi Shah', company, phone: '9811111101' }, requestedAt: at, updatedAt: at, isMine: true, lastSeq: 1,
  quotationTotal: 25000, quoted: 25000, payable: 23000, lowest: 20000, offerPct: 8, offerUntil: at, negotiated: null,
  messages: [msg(1, 'CLIENT', 'REQUEST', expected, message)], items: [{ name: 'WhatsApp API Panel', plan: 'Monthly', quantity: 1, unitPrice: 21186.44, discountPct: 0, total: 25000 }],
  versions: [{ version: 1, revision: 1, total: 25000, agreed: false, publishedAt: at }], whatsapp: null, ...over
});
const all = [make('n1', 'QT-2026-00021', 'Ruby Jewellers', 21000, 'Can we revise the monthly package price?'), make('n2', 'QT-2026-00022', 'Sweet Crumbs', 12000, 'Looking for a more affordable package.')];
const sent = [];
const browser = await chromium.launch();
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const rows = structuredClone(all); sent.length = 0;
    const page = await browser.newPage({ viewport, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    const shot = async n => { if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `ba-${label}-${n}.png`), fullPage: true }); };
    await page.route('**/api/v1/**', route => {
      const req = route.request(); const p = new URL(req.url()).pathname.replace('/api/v1', '');
      const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      if (p === '/ba/quotations') return ok(['DRAFT', 'SENT', 'ACCEPTED'].map((status, i) => ({ id: `b${i}`, contactId: 'c', number: `QT-2026-0003${i}`, revision: 1, status, total: 5000, aiGenerated: false, reviewed: true, createdAt: at, updatedAt: at, finalizedAt: null, validUntil: null, hasPdf: false, createdBy: 'Asha', client: 'Ravi', company: status })));
      if (p === '/negotiations') return ok({ total: rows.length, pending: rows.filter(r => ['NEW_REQUEST', 'UNDER_REVIEW'].includes(r.status)).length, items: rows });
      const m = /^\/negotiations\/(\w+)(\/\w+)?$/.exec(p); const n = m && rows.find(r => r.id === m[1]);
      if (!n) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"success":false,"error":{"code":"NOT_FOUND","message":"Not found"}}' });
      if (m[2] === '/review' && n.status === 'NEW_REQUEST') n.status = 'UNDER_REVIEW';
      if (m[2] === '/respond') {
        const b = req.postDataJSON(); sent.push(b);
        if (b.action === 'COUNTER' && b.amount < n.lowest) return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'The approved discount limits allow no less than Rs 20000.00 for this quotation.' } }) });
        n.lastSeq += 1; n.messages.push(msg(n.lastSeq, 'ASSOCIATE', b.action, b.amount ?? null, b.message ?? null));
        n.status = { COUNTER: 'COUNTER_SENT', DECLINE: 'DECLINED', ACCEPT: 'ACCEPTED' }[b.action] ?? n.status;
        if (b.action === 'COUNTER') { n.negotiated = b.amount; n.version = 2; }
      }
      return ok(n);
    });
    await page.goto(base);
    await page.evaluate(() => window.mount('ba'));
    const tabs = page.getByRole('tablist', { name: 'Quotation lists' });
    await tabs.getByText('2', { exact: true }).waitFor();
    check((await tabs.getByRole('tab').allInnerTexts()).map(t => t.replace(/\s+/g, '')).join('|') === 'Allquotations|Drafts|Published|Negotiations2|Accepted', `${label}: the filters, with the number of requests waiting`);
    await tabs.getByRole('tab', { name: 'Drafts' }).click();
    check(await page.getByText('QT-2026-00030').isVisible() && await page.getByText('QT-2026-00031').count() === 0, `${label}: Drafts shows only drafts`);
    await tabs.getByRole('tab', { name: /Negotiations/ }).click();
    const card = page.getByTestId('negotiation').first();
    const text = await card.innerText();
    check(/Ruby Jewellers/.test(text) && /QT-2026-00021/.test(text) && /New request/i.test(text) && /25,000/.test(text) && /21,000/.test(text) && /Can we revise the monthly package price\?/.test(text) && await page.getByText('2 pending').isVisible(), `${label}: a request shows the client, the quotation, both amounts and the message`, text);
    check((await card.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).startsWith('https://wa.me/919811111101') && await card.getByRole('link', { name: 'Call' }).getAttribute('href') === 'tel:+919811111101', `${label}: the client can be contacted at once`);
    await shot('1-negotiations');
    await card.getByRole('button', { name: /View and respond/ }).click();
    const d = page.getByTestId('negotiation-detail'); await d.waitFor();
    const dt = await d.innerText();
    check(/Under review/i.test(dt) && /8% \(client pays/.test(dt) && /Lowest you can approve/.test(dt) && /20,000/.test(dt) && /WhatsApp API Panel/.test(dt) && /Requested a new price/.test(dt), `${label}: opened: under review, with the discount, the lowest price, the services and the history`, dt);
    check((await d.getByRole('link', { name: 'View proposal' }).getAttribute('href')).endsWith(`/proposal/${'T'.repeat(40)}?preview=1`), `${label}: View proposal opens the client's page without counting a view`);
    await shot('2-respond');
    await d.getByRole('button', { name: 'Send counteroffer' }).click();
    await d.getByLabel(/Revised total/).fill('19,000');
    await d.getByRole('button', { name: 'Send counteroffer' }).last().click();
    await d.getByText(/allow no less than Rs 20000/).waitFor();
    check(await d.getByLabel(/Revised total/).inputValue() === '19,000', `${label}: a price below the limit is refused by the server, what was typed stays`);
    await d.getByLabel(/Revised total/).fill('22000');
    await d.getByLabel(/Message to the client/).fill('Our best price');
    await d.getByRole('button', { name: 'Send counteroffer' }).last().click();
    await d.getByText(/Counteroffer sent\. The client sees it/).waitFor();
    check(JSON.stringify(sent.at(-1)) === JSON.stringify({ action: 'COUNTER', amount: 22000, message: 'Our best price', seen: 1 }) && await d.getByTestId('negotiation-messages').getByText('Our best price').isVisible(), `${label}: the counteroffer is sent with the last message seen, and joins the conversation`, sent.at(-1));
    await shot('3-counter-sent');
    await d.getByRole('button', { name: 'Negotiations' }).click();
    await tabs.getByText('1', { exact: true }).waitFor();
    check(await page.getByText('1 pending').isVisible(), `${label}: the badge goes down`);
    await page.getByTestId('negotiation').nth(1).getByRole('button', { name: /View and respond/ }).click();
    await d.waitFor();
    check(await d.getByRole('button', { name: /^Accept/ }).isDisabled() && await d.getByText(/below the .*20,000/).isVisible(), `${label}: a request below the limit cannot be accepted, and says why`);
    await d.getByRole('button', { name: 'Decline request' }).click();
    await d.getByRole('button', { name: 'Decline request' }).last().click();
    check(await d.getByText('Give the client a reason.').isVisible() && sent.length === 2, `${label}: a refusal needs a reason`);
    await d.getByLabel(/Reason/).fill('This is already our lowest price');
    await d.getByRole('button', { name: 'Decline request' }).last().click();
    await d.getByText(/Request declined\. The client/).waitFor();
    check(sent.at(-1).action === 'DECLINE' && await d.getByRole('button', { name: 'Edit quotation' }).isVisible(), `${label}: declined with the reason; the quotation can still be revised`);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${label}: nothing scrolls sideways`);
    check(errors.length === 0, `${label}: no page errors`, errors);
    await page.close();
  }
  // the notice in the dashboard of another Sales role: Quotations › Negotiations, on the quotation it is about; forgotten once the page is left
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', route => {
    const p = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
    if (p === '/negotiations') return ok({ total: 2, pending: 2, items: all });
    if (p === '/negotiations/n2' || p === '/negotiations/n2/review') return ok(all[1]);
    if (p === '/quotations') return ok({ total: 0, items: [] });
    if (p === '/quotation-clients/workflow') return ok({ webProposal: true });
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"success":false}' });
  });
  await page.goto(base); await page.evaluate(() => window.mountOther());
  await page.getByRole('button', { name: 'Tap the notice' }).click();
  await page.getByText('Looking for a more affordable package.').first().waitFor();
  check(await page.getByRole('tab', { name: /Negotiations/ }).getAttribute('aria-selected') === 'true', 'another Sales role: the notice opens Negotiations');
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Home').click());
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Quotations page').click());
  await page.getByText('No quotation yet').waitFor();
  check(errors.length === 0, 'another Sales role: opening the page later starts on the list, no page errors', errors);
  await page.close();
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL NEGOTIATIONS BROWSER TESTS PASSED (${passed}) ===`);
