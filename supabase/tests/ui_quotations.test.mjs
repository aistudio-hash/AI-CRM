// Browser test of the standard quotations (src/components/quotations/QuotationsPage.tsx and the shared editor in
// src/components/business-associate/QuotationPage.tsx) against a fake API in the page: a Sales member lists and creates a quotation for a
// lead; a 10 % discount shows "Needs the CEO's approval" and Generate PDF stays disabled until approved; Request approval asks; the CEO's
// Approvals tab shows it and Approve decides it; a final quotation is sent to the client; the Business Associate page still loads its list;
// nothing scrolls sideways at 390 px. With the package catalogue: compact cards, one action area, live totals, the cart sheet on tablets and phones.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the quotations browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/quotations_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

// ---- the fake API: one quotation store shared by the member and the CEO
const prices = [{ serviceCode: 'STARTER', name: 'Starter package', category: 'X', unitLabel: 'one time', unitPrice: 10000, gstRate: 18, maxDiscountPct: 20, isActive: true, priced: true }];
const lead = { id: 'lead-1', name: 'Sharma', company: 'Sharma Traders', phone: '+91 98200 11111', email: 'sharma@example.com', notes: null };
let store = null;
const calls = [];
const full = () => ({
  ...store, contactId: null, customerId: lead.id, client: { name: lead.name, company: lead.company, phone: lead.phone, email: lead.email, address: null, city: null, businessCategory: null },
  requirements: null, businessProfile: {}, priceFlags: [], content: {}, aiGenerated: false, reviewed: true, aiModel: null, reviewedAt: null, createdBy: 'Asha', createdAt: '2026-11-29T10:00:00Z', updatedAt: '2026-11-29T10:00:00Z',
  finalizedAt: store.status === 'DRAFT' ? null : '2026-11-29', validUntil: store.status === 'DRAFT' ? null : '2026-12-14', hasPdf: store.status !== 'DRAFT', department: 'Wabastore', approvalNote: null,
  approvalRequestedAt: null, approvedAt: null, sentTo: store.sentAt ? lead.email : null, sentChannels: null, outcomeAt: null, outcomeNote: null
});
const calc = items => {
  const lines = items.map((l, i) => { const gross = l.quantity * l.unitPrice; const d = gross * (l.discountPct || 0) / 100; const g = (gross - d) * (l.gstRate || 0) / 100;
    return { position: i + 1, serviceCode: l.serviceCode, name: 'Starter package', unitLabel: 'one time', description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct || 0, gstRate: l.gstRate || 0, taxable: gross - d, gst: g, total: gross - d + g }; });
  const sub = lines.reduce((a, l) => a + l.quantity * l.unitPrice, 0), taxable = lines.reduce((a, l) => a + l.taxable, 0), tax = lines.reduce((a, l) => a + l.gst, 0);
  return { items: lines, subtotal: sub, discountTotal: sub - taxable, taxableTotal: taxable, taxTotal: tax, total: taxable + tax, needsApproval: lines.some(l => l.discountPct > 0) };
};
let who = 'member';
async function api(route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace('/api/v1', '');
  const body = req.postDataJSON?.() ?? null;
  calls.push(`${req.method()} ${p}`);
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  const mine = () => ({ isMine: who === 'member', canDecide: who === 'ceo' && store.approvalStatus === 'PENDING', owner: { id: 'u-asha', name: 'Asha' } });
  if (p === '/ba/prices') return ok(prices);
  // a database without 20270620000100 keeps the PDF flow for the other Sales roles
  if (p === '/quotations/flow') return ok({ proposalFirst: false });
  // the price-sheet catalogue: only the Business Associate's page is given one here (the Sales flow above keeps its price-list rows)
  if (p === '/catalog/packages') return baCatalog ? ok({ canManage: false, items: baCatalog }) : route.fulfill({ status: 404, contentType: 'application/json', body: '{"success":false}' });
  if (p === '/customers' && req.method() === 'GET') return ok({ items: [lead], page: 1, pageSize: 20, total: 1 });
  if (p === `/customers/${lead.id}`) return ok(lead);
  if (p === '/ba/quotations') return ok([{ id: 'ba-q', contactId: 'c1', number: 'QT-2026-00001', revision: 1, status: 'SENT', total: 5000, aiGenerated: false, reviewed: true, createdAt: '2026-11-01', updatedAt: '2026-11-02', finalizedAt: '2026-11-02', validUntil: '2026-11-30', hasPdf: true, createdBy: 'Bina', client: 'BA Client', company: 'BA Co' }]);
  if (p === '/quotations' && req.method() === 'GET') {
    const pending = u.searchParams.get('approval') === 'PENDING';
    const rows = store && (!pending || store.approvalStatus === 'PENDING') ? [{ ...full(), ...mine(), client: lead.name, company: lead.company, isBa: false }] : [];
    return ok({ total: rows.length, items: rows });
  }
  if (p === '/quotations' && req.method() === 'POST') {
    store = { id: 'q-1', number: 'QT-2026-00012', revision: 1, status: 'DRAFT', approvalStatus: 'NONE', approvalRequired: false, approvedBy: null, sentAt: null, gstApplicable: body.gstApplicable, validityDays: body.validityDays, paymentTerms: body.paymentTerms, timeline: body.timeline, notes: body.notes };
    const c = calc(body.items); Object.assign(store, c, { approvalRequired: c.needsApproval });
    return ok({ ...full(), ...mine() });
  }
  const m = p.match(/^\/quotations\/q-1(?:\/(.*))?$/);
  if (m) {
    const action = m[1];
    // the web proposal of the quotation (20270520000100): none prepared yet
    if (action === 'proposal' && req.method() === 'GET') return ok(null);
    if (!action && req.method() === 'PATCH') { const c = calc(body.items ?? store.items); Object.assign(store, c, { approvalRequired: c.needsApproval, paymentTerms: body.paymentTerms ?? store.paymentTerms, validityDays: body.validityDays ?? store.validityDays }); if (c.needsApproval && store.approvalStatus === 'APPROVED') store.approvalStatus = 'APPROVED'; }
    if (action === 'request-approval') store.approvalStatus = 'PENDING';
    if (action === 'decide') { store.approvalStatus = body.approve ? 'APPROVED' : 'REJECTED'; store.approvedBy = 'Chandra CEO'; }
    if (action === 'finalize') store.status = 'FINAL';
    if (action === 'send') { store.status = 'SENT'; store.sentAt = '2026-11-29T11:00:00Z'; return ok({ quotation: { ...full(), ...mine() }, delivery: { email: { outcome: 'SENT', detail: 'Sent', to: lead.email } } }); }
    return ok({ ...full(), ...mine() });
  }
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `unexpected ${p}` } }) });
}

let baCatalog = null;
const pkg = (packageId, plan, planLabel, price) => ({ packageId, category: 'CHANNEL', serviceName: 'WhatsApp API Panel', serviceCode: null, plan, planLabel, unitLabel: null, description: null, price, gstRate: 18, maxDiscountPct: 10, rechargeTier: null, messageType: null, ratePerMessage: null, purchasable: true, policyNote: null, isActive: true, priceConfirmed: price !== null, priceConfirmedAt: null });
let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const open = async (as, width = 1280) => {
  who = as === 'ba' ? 'member' : as;
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(w => window.mount(w), as);
  return { page, errors };
};
const noSideways = async page => {
  const r = await page.evaluate(() => ({ ok: document.documentElement.scrollWidth <= window.innerWidth + 1,
    wide: [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('.overflow-x-auto')).slice(0, 5).map(e => `${e.tagName}.${e.className}`.slice(0, 120)) }));
  if (!r.ok) console.error('too wide:', r.wide);
  return r.ok;
};
try {
  // ---- the Sales member
  let { page, errors } = await open('member');
  await page.getByText('No quotation yet').waitFor();
  check(true, 'the member sees the (empty) list');
  await page.getByRole('button', { name: 'New quotation' }).first().click();
  await page.getByLabel('Select client').selectOption(lead.id);
  await page.locator('dd', { hasText: 'Sharma Traders' }).waitFor();
  await page.getByRole('button', { name: 'Add service' }).click();
  await page.locator('#qt-svc-0').selectOption('STARTER');
  await page.locator('#qt-disc-0').fill('10');
  await page.locator('#qt-valid').fill('15');
  await page.locator('#qt-pay').fill('50% advance');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.getByTestId('quote-approval').waitFor();
  check(/Needs the CEO's approval/.test(await page.getByTestId('quote-approval').innerText()), 'a 10 % discount shows that the CEO must approve it');
  check(await page.getByRole('button', { name: 'Generate PDF' }).isDisabled(), 'Generate PDF is disabled until it is approved');
  await page.getByRole('button', { name: 'Request approval' }).click();
  await page.getByText("Waiting for the CEO's approval of the discount.").waitFor();
  check(calls.includes('POST /quotations/q-1/request-approval'), 'Request approval sends the request');
  check(await noSideways(page), 'the editor does not scroll sideways (desktop)');
  check(errors.length === 0, 'no page errors (member)', errors);
  await page.close();

  // ---- the CEO approves
  ({ page, errors } = await open('ceo'));
  await page.getByRole('tab', { name: 'Approvals' }).click();
  await page.getByRole('button', { name: /Open QT-2026-00012/ }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('Discount approved.', { exact: true }).waitFor();
  check(calls.includes('POST /quotations/q-1/decide'), 'the CEO\'s Approvals tab shows it and Approve decides it');
  check(!(await page.getByRole('button', { name: 'Save Draft' }).count()), 'the CEO does not edit someone else\'s draft');
  await page.close();

  // ---- the member generates the PDF and sends it
  ({ page, errors } = await open('member', 390));
  await page.getByRole('button', { name: /Open QT-2026-00012/ }).click();
  await page.getByText(/Discount approved by Chandra CEO/).first().waitFor();
  check(!(await page.getByRole('button', { name: 'Generate PDF' }).isDisabled()), 'once approved, Generate PDF is enabled');
  await page.getByRole('button', { name: 'Generate PDF' }).click();
  await page.getByRole('button', { name: 'Send to client' }).click();
  await page.getByText('Sent to sharma@example.com.').waitFor();
  check(calls.includes('POST /quotations/q-1/send'), 'after FINAL, Send to client sends it');
  check(await page.getByRole('button', { name: 'Client accepted' }).isVisible(), 'a sent quotation offers the client\'s answer');
  check(await noSideways(page), 'no sideways scroll at 390 px');
  check(errors.length === 0, 'no page errors (phone)', errors);
  await page.close();

  // ---- the Business Associate's own page still works
  ({ page, errors } = await open('ba'));
  await page.getByText('BA Client').waitFor();
  check(await page.getByText('Sent', { exact: true }).isVisible(), 'the Business Associate page lists its quotations, with the new statuses');
  // New quotation opens on the catalogue cards: packages as buttons, a sticky cart, no service dropdown or Add service rows
  baCatalog = [pkg('WP-API-A01', 'MONTHLY', 'Monthly', 2000), pkg('WP-API-A02', 'SEMI_ANNUAL', 'Semi-Annual', null)];
  await page.getByRole('button', { name: /New quotation/i }).first().click();
  await page.getByRole('heading', { name: 'WhatsApp API Panel' }).waitFor();
  check(await page.getByRole('button', { name: 'Add service' }).count() === 0 && await page.locator('select:not(#qt-client)').count() === 0, 'BA: no service dropdown and no Add service rows');
  await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
  await page.getByRole('button', { name: /Add more WhatsApp API Panel Monthly/ }).click();
  const cart = page.locator('#quotation-cart');
  const totals = cart.locator('dl').last();
  check((await totals.innerText()).includes('₹4,000'), 'BA: Add to cart, then Add more, makes 2 × ₹2,000 in the cart');
  await page.getByRole('radio', { name: 'Semi-Annual' }).click();
  await page.getByRole('button', { name: /Add WhatsApp API Panel Semi-Annual to cart/ }).click();
  check((await cart.innerText()).includes('Enter the selling price') && (await totals.innerText()).includes('₹4,000'), 'BA: a package with no sheet price asks for the selling price and is not in the total yet');
  // a package with no standard price is priced right in the cart
  const sell = cart.getByLabel('Selling price (₹)');
  await sell.nth(1).fill('3000');
  check((await totals.innerText()).includes('₹7,000') && /Standard price\s+None/.test(await cart.innerText()), 'BA: the typed price of a package with no standard price counts in the total');
  // the standard price is fetched; selling above it shows the difference and recalculates, below it is refused on the spot
  check(await sell.nth(0).inputValue() === '2000', 'BA: the standard price is the starting selling price');
  await sell.nth(0).fill('1500');
  check((await cart.innerText()).includes('Cannot be below the standard price ₹2,000'), 'BA: a selling price below the standard price is flagged');
  await sell.nth(0).fill('2500');
  check((await cart.innerText()).includes('+₹500') && (await totals.innerText()).includes('₹8,000'), 'BA: selling above the standard price shows +₹500 per unit and recalculates (2 × 2,500 + 3,000)');
  check(await page.getByRole('button', { name: 'Finalise Quotation' }).isVisible() && await page.getByText('Commercial terms').count() === 0 && await page.getByText('Generate with AI').count() === 0, 'BA: Finalise Quotation, with no commercial-terms or AI forms below the cart');
  // ---- Finalise Quotation: one click saves, finalises and publishes the proposal, then shows the link with its three actions
  who = 'member';
  const baCalls = [];
  const detail = (over = {}) => ({ id: 'p-1', quotationNo: 'QT-2026-00099', quotationId: 'q-1', publishedQuotationId: null, customerId: 'lead-1', contactId: 'c1', token: 'T'.repeat(40), version: 0, insights: {}, insightsApproved: false,
    theme: { preset: 'general', primary: '#1e3a8a', accent: '#f59e0b', background: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569', font: 'sans' }, themeSource: 'PRESET', lifecycle: 'DRAFT', publishedAt: null, firstPublishedAt: null,
    expiresAt: null, expired: false, sentAt: null, viewCount: 0, lastViewedAt: null, response: 'NONE', responseVersion: null, responseNote: null, responseAt: null, state: 'DRAFT', client: null, total: 0, whatsapp: null, isMine: true,
    updatedAt: '2026-12-19T10:00:00Z', versions: [], responses: [], preview: null, ...over });
  let proposal = null;
  let stale = true; // first attempt: a database without the price-edit migration hands the standard price back
  await page.route('**/api/v1/**', route => {
    const req = route.request(); const path = new URL(req.url()).pathname.replace('/api/v1', ''); const b = req.postDataJSON?.() ?? null;
    const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
    if (req.method() !== 'GET') baCalls.push(`${req.method()} ${path}`);
    if (path === '/ba/contacts' && req.method() === 'GET') return ok({ items: [{ id: 'c1', name: 'BA Client', company: 'BA Co' }], total: 1, page: 1, pageSize: 100 });
    if (path === '/ba/contacts/c1') return ok({ id: 'c1', name: 'BA Client', company: 'BA Co', phone: '9820011111', email: null, address: null, profile: {}, demos: [], events: [], services: [], requirements: null });
    if (path === '/ba/contacts/c1/research-job') return route.fulfill({ status: 404, contentType: 'application/json', body: '{"success":false,"error":{"code":"NOT_FOUND","message":"none"}}' });
    if (path === '/ba/quotations' && req.method() === 'POST') { store = { id: 'q-1', number: 'QT-2026-00099', revision: 1, status: 'DRAFT', approvalStatus: 'NONE', approvalRequired: false, approvedBy: null, sentAt: null, gstApplicable: false, validityDays: null, paymentTerms: null, timeline: null, notes: null, ...calc(b.items) }; if (stale) store.items = store.items.map(i => ({ ...i, unitPrice: 2000 })); return ok({ id: 'q-1' }); }
    if (path === '/ba/quotations/q-1/finalize') { store.status = 'FINAL'; return ok({ id: 'q-1' }); }
    if (path === '/quotations/q-1/proposal' && req.method() === 'GET') return ok(proposal);
    if (path === '/quotations/q-1/proposal' && req.method() === 'PATCH') { proposal = proposal ?? detail(); return ok(proposal); }
    // a category outside the predefined industries asks for a theme designed for it
    if (path === '/quotations/q-1/proposal/theme') { proposal = detail({ themeSource: 'AI', theme: { ...detail().theme, preset: 'general', primary: '#3f3a63' } }); return ok(proposal); }
    if (path === '/proposals/p-1/publish') { proposal = detail({ version: 1, lifecycle: 'PUBLISHED', state: 'PUBLISHED', publishedQuotationId: 'q-1', publishedAt: '2026-12-19T10:00:00Z', expiresAt: '2027-01-03T18:30:00Z', total: 8000 }); return ok(proposal); }
    return route.fallback();
  });
  // reopen the editor so the client list is read through the routes above
  await page.getByRole('button', { name: /View previous quotations/ }).click();
  await page.getByRole('button', { name: /New quotation/i }).first().click();
  await page.getByLabel('Select client').selectOption('c1');
  await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
  await page.locator('#quotation-cart').getByLabel('Selling price (₹)').fill('2500');
  check(await page.getByLabel('Add GST').isVisible() && await page.getByText('GST applies to this quotation').count() === 0 && await page.getByTestId('quote-totals').count() === 0, 'BA: GST is chosen in the cart and there is no second totals block below it');
  await page.getByRole('button', { name: 'Finalise Quotation' }).click();
  await page.locator('#quotation-cart').getByRole('alert').filter({ hasText: 'selling price was not saved' }).waitFor();
  check(await page.getByTestId('proposal-url').count() === 0, 'BA: a server that reprices an edited price says so next to the buttons and finalises nothing');
  stale = false;
  await page.getByRole('button', { name: 'Finalise Quotation' }).click();
  await page.getByTestId('proposal-url').waitFor();
  check(baCalls.includes('POST /quotations/q-1/proposal/theme'), 'BA: a business outside the predefined industries gets a theme designed for its category');
  check(/\/proposal\/T{40}$/.test(await page.getByTestId('proposal-url').innerText()), 'BA: Finalise Quotation shows the personalised proposal URL');
  check(await page.getByRole('link', { name: 'Open Proposal' }).isVisible() && await page.getByRole('button', { name: 'Copy Link' }).isVisible() && await page.getByRole('button', { name: 'Send via WhatsApp' }).isVisible(), 'BA: Open Proposal, Copy Link and Send via WhatsApp are offered');
  const order = ['POST /ba/quotations', 'POST /ba/quotations/q-1/finalize', 'PATCH /quotations/q-1/proposal', 'POST /proposals/p-1/publish'].map(c => baCalls.indexOf(c));
  check(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), 'BA: one click saves, finalises, prepares and publishes, in that order', baCalls);
  check(errors.length === 0, 'no page errors (BA)', errors);
  await page.close();

  // ---- every other Sales role: the same flow, by customer (20270620000100)
  for (const width of [1280, 390, 320]) {
    ({ page, errors } = await open('member', width));
    const done = [];
    let research = { job: null, report: null }, link = null;
    const report = { findings: [], sources: [], toConfirm: [], recommendations: [], competitors: null, identity: null, business: null, reviews: null };
    await page.route('**/api/v1/**', route => {
      const req = route.request(); const at = new URL(req.url()).pathname.replace('/api/v1', ''); const b = req.postDataJSON?.() ?? null;
      const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      if (req.method() !== 'GET') done.push(`${req.method()} ${at}`);
      if (at === '/quotations/flow') return ok({ proposalFirst: true });
      if (at === '/quotations' && req.method() === 'GET') return ok({ total: 0, items: [] });
      if (at === `/quotations/clients/${lead.id}`) return ok({ ...lead, businessCategory: 'Jewellery', city: 'Pune', address: 'MG Road', pincode: '411001', leadSource: 'Instagram', requirements: 'Wants reminders', website: null, instagram: null,
        appointment: { startsAt: '2026-12-20T10:30:00Z', status: 'COMPLETED', with: 'Bina' }, research });
      if (at === `/quotations/clients/${lead.id}/research`) { research = { job: null, report: { id: 'r1', contactId: null, jobId: 'j1', report, createdAt: '2026-12-24T06:00:00Z' } }; return ok({ id: 'j1', contactId: null, status: 'IN_PROGRESS' }); }
      if (at === '/quotations' && req.method() === 'POST') {
        store = { id: 'q-1', number: 'QT-2026-00120', revision: 1, status: 'DRAFT', approvalStatus: 'NONE', approvalRequired: false, approvedBy: null, sentAt: null, gstApplicable: false, validityDays: null, paymentTerms: null, timeline: null, notes: null };
        const c = calc(b.items); Object.assign(store, c, { items: c.items.map((x, i) => ({ ...x, packageId: b.items[i].packageId, serviceCode: 'PKG' })) });
        return ok({ ...full(), isMine: true, canDecide: false, owner: { id: 'u-asha', name: 'Asha' } });
      }
      if (at === '/quotations/q-1/proposal') { if (req.method() === 'PATCH') link = link ?? detail({ contactId: null, theme: { ...detail().theme, preset: 'jewellery' } }); return ok(link); }
      if (at === '/proposals/p-1/publish') { link = detail({ contactId: null, version: 1, lifecycle: 'PUBLISHED', state: 'PUBLISHED', publishedQuotationId: 'q-1', expiresAt: '2027-01-08T18:30:00Z', total: 2500 }); return ok(link); }
      return route.fallback();
    });
    await page.reload(); await page.evaluate(() => window.mount('member'));
    await page.getByRole('button', { name: 'New quotation' }).first().click();
    await page.getByLabel('Select client').selectOption(lead.id);
    await page.getByText('MG Road, Pune, 411001').waitFor();
    check(await page.getByText('Jewellery').first().isVisible() && await page.getByText(/completed · with Bina/).isVisible() && await page.getByText('Wants reminders').isVisible(), `${width}: Sales role: category, place, appointment and requirements are filled in`);
    check(await page.locator('#qt-pay').count() === 0 && await page.locator('#qt-valid').count() === 0 && await page.getByRole('button', { name: 'Generate PDF' }).count() === 0, `${width}: Sales role: no mandatory terms and no Generate PDF step`);
    await page.getByRole('button', { name: 'Generate business research' }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await page.getByRole('button', { name: 'Review research' }).click();
    check(/Business overview/.test(await page.getByTestId('saved-research').innerText()), `${width}: Sales role: the research is generated once and can be reviewed on the page`);
    await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
    if (width < 1024) await page.getByRole('button', { name: 'Review cart' }).click();
    await page.locator('#quotation-cart').getByLabel('Selling price (₹)').fill('2500');
    check(await noSideways(page), `${width}: Sales role: no sideways scroll in the editor`);
    await page.getByRole('button', { name: 'Finalise Quotation' }).click();
    await page.getByTestId('proposal-url').waitFor();
    check(/\/proposal\/T{40}$/.test(await page.getByTestId('proposal-url').innerText()) && await page.getByRole('link', { name: 'Open Proposal' }).isVisible() && await page.getByRole('button', { name: 'Copy Link' }).isVisible()
      && await page.getByRole('button', { name: 'Send via WhatsApp' }).isVisible() && await page.getByRole('button', { name: 'Create revision' }).isVisible() && await page.getByText(/^Proposal details/).isVisible(), `${width}: Sales role: the link with Open, Copy, WhatsApp, details and revision`);
    check(await page.getByRole('button', { name: 'PDF copy' }).isVisible() && await page.getByRole('button', { name: 'E-mail PDF' }).isVisible(), `${width}: Sales role: the PDF stays as the second option`);
    const steps = ['POST /quotations', 'POST /quotations/q-1/finalize', 'PATCH /quotations/q-1/proposal', 'POST /proposals/p-1/publish'].map(c => done.indexOf(c));
    check(steps.every((i, n) => i >= 0 && (n === 0 || i > steps[n - 1])) && !done.some(c => c.includes('/ba/')), `${width}: Sales role: one click saves, finalises and publishes, through the company's own endpoints`, done);
    check(await noSideways(page), `${width}: Sales role: no sideways scroll with the link`);
    check(errors.length === 0, `${width}: no page errors (Sales role)`, errors);
    await page.close();
  }

  // ---- every other role (Team Lead, Team Member, Department Head, CEO, MD) with the catalogue: compact cards, one action area, live totals
  const svc = (category, serviceName, plans) => plans.map(([plan, planLabel, price], i) => ({ ...pkg(`${category}-${serviceName}-${i}`, plan, planLabel, price), category, serviceName, gstRate: 18, messageType: plan === 'RECHARGE' ? planLabel : null }));
  const three = (a, b, c) => [['MONTHLY', 'Monthly', a], ['SEMI_ANNUAL', 'Semi-Annual', b], ['ANNUAL', 'Annual', c]];
  baCatalog = [
    ...['WhatsApp Chatbot', 'WhatsApp AI Chatbot', 'AI Calling Package (recharges, panel & set-up)', 'AIQR', 'Sales Automation', 'Gold Rate Automation', 'Booking Automation'].flatMap(n => svc('AUTOMATION', n, three(null, null, null))),
    ...svc('CHANNEL', 'WhatsApp API Panel', three(2000, 8000, 12000)), ...svc('CHANNEL', 'RCS Messaging Panel', three(null, null, null)), ...svc('CHANNEL', 'Instagram Panel (with WhatsApp API)', three(null, null, null)),
    ...svc('CHANNEL', 'WhatsApp API Registration (one-time)', [['ONE_TIME', 'One-time', null]]),
    ...svc('RECHARGE', 'Recharge ₹10K – ₹25K', [['RECHARGE', 'Utility', null], ['RECHARGE', 'Marketing', null], ['RECHARGE', 'Marketing to Utility', null]]),
    ...svc('ADDON', 'CRM Integration', [['MONTHLY', 'Monthly', 5000], ['ANNUAL', 'Annual', 50000]]), ...svc('ADDON', 'Blue Tick (verified badge) – one-time', three(null, null, null)), ...svc('ADDON', 'Template Approval – per template', [['PER_TEMPLATE', 'Per template', null]])
  ];
  const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  const catalogueCalc = items => {
    const out = items.map((l, i) => { const p = baCatalog.find(x => x.packageId === l.packageId); const gross = l.quantity * (p.price ?? 0), t = gross - gross * (l.discountPct || 0) / 100;
      return { position: i + 1, packageId: p.packageId, serviceCode: '', name: p.serviceName, unitLabel: null, description: null, quantity: l.quantity, unitPrice: p.price ?? 0, discountPct: l.discountPct || 0, gstRate: 18, taxable: t, gst: 0, total: t }; });
    const sub = out.reduce((a, l) => a + l.quantity * l.unitPrice, 0), t = out.reduce((a, l) => a + l.taxable, 0);
    return { items: out, subtotal: sub, discountTotal: sub - t, taxableTotal: t, taxTotal: 0, total: t, needsApproval: out.some(l => l.discountPct > 0) };
  };
  const companyRoutes = page => page.route('**/api/v1/quotations**', route => {
    const req = route.request(); const path = new URL(req.url()).pathname.replace('/api/v1', ''); const b = req.postDataJSON?.() ?? null;
    if (!['POST', 'PATCH'].includes(req.method()) || !b?.items) return route.fallback();
    calls.push(`${req.method()} ${path}`);
    if (req.method() === 'POST') store = { id: 'q-1', number: 'QT-2026-00012', revision: 1, status: 'DRAFT', approvalStatus: 'NONE', approvedBy: null, sentAt: null, gstApplicable: b.gstApplicable, validityDays: null, paymentTerms: null, timeline: null, notes: null };
    const c = catalogueCalc(b.items); Object.assign(store, c, { approvalRequired: c.needsApproval });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { ...full(), isMine: true, canDecide: false, owner: { id: 'u-asha', name: 'Asha' } } }) });
  });
  const newQuote = async page => { store = null; await companyRoutes(page); await page.getByRole('button', { name: 'New quotation' }).first().click(); await page.getByLabel('Select client').selectOption(lead.id); await page.getByTestId('service-card').first().waitFor(); };
  const only = async (page, name) => await page.getByRole('button', { name, exact: true }).count() === 1;
  const total = page => page.getByTestId('cart-total').innerText();
  store = null;
  ({ page, errors } = await open('member', 1440));
  await newQuote(page);
  await shot(page, 'desktop-empty');
  check(/Your cart is empty/.test(await page.locator('#quotation-cart').innerText()), 'the empty cart says what to do');
  const heights = await page.getByTestId('service-card').evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
  // one row of plans; a second row (long plan names, a wider fallback font) is still far below the old cards, which stacked every plan (about 250 px)
  check(Math.max(...heights) <= 190, 'the cards are compact', heights);
  for (const n of ['Save Draft', 'Preview', 'Review Proposal', 'Generate PDF']) check(await only(page, n), `${n} is on the page once`);
  check(await page.getByRole('group', { name: 'Quotation actions' }).getByRole('button').count() === 4, 'the four actions are together in the cart');
  await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
  await page.getByRole('button', { name: /Add CRM Integration Monthly to cart/ }).click();
  check(await total(page) === '₹7,000' && /2 items/.test(await page.locator('#quotation-cart').innerText()), 'two services: 2 items, total ₹7,000', await page.locator('#quotation-cart').innerText());
  check(await page.locator('#quotation-cart').getByLabel('Selling price (₹)').count() === 0, 'before migration 20270620000100 the other roles do not edit the selling price');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.getByText('Draft saved.').waitFor();
  await page.getByRole('button', { name: 'Increase quantity of WhatsApp API Panel' }).click();
  check(await total(page) === '₹9,000', 'the total of a saved draft follows a change at once, before saving again');
  await page.getByLabel('Discount percent on CRM Integration').fill('10');
  check(await total(page) === '₹8,500', 'and a discount');
  await page.getByRole('button', { name: 'Remove CRM Integration' }).click();
  check(await total(page) === '₹4,000', 'and a removed line');
  await page.waitForTimeout(350);
  check(await page.locator('#quotation-cart li').count() === 1, 'the removed line is gone once it has closed');
  await page.getByRole('button', { name: /Add CRM Integration Monthly to cart/ }).click();
  await page.waitForTimeout(350);
  await page.getByTestId('service-card').last().scrollIntoViewIfNeeded();
  await shot(page, 'desktop-cart');
  const inView = await page.locator('#quotation-cart').evaluate(e => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= window.innerHeight; });
  check(inView, 'the cart and its actions stay in view while the catalogue scrolls');
  await page.getByRole('button', { name: 'Review Proposal' }).click();
  await page.locator('#quotation-preview').waitFor();
  check((await page.locator('#quotation-preview').innerText()).includes('₹9,000'), 'Review Proposal opens the preview with the same total');
  await page.getByRole('button', { name: 'Hide preview' }).click();
  await page.getByLabel('Search services').fill('zzz');
  await page.getByText(/No service matches/).waitFor();
  await page.getByRole('button', { name: 'Show all services' }).click();
  await page.getByRole('button', { name: /^Channel/ }).click();
  check(await page.getByTestId('service-card').count() === 4, 'a category shows its services only');
  await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); document.documentElement.classList.add('dark'); });
  await page.waitForTimeout(300);
  await shot(page, 'desktop-dark');
  check(await noSideways(page) && errors.length === 0, 'no sideways scroll and no page errors (desktop)', errors);
  await page.close();

  // tablet and phones: the sheet, its bar above the tab bar, nothing covered
  for (const width of [768, 390, 320]) {
    ({ page, errors } = await open('member', width));
    await page.evaluate(() => { document.documentElement.style.setProperty('--tabbar-h', '64px'); document.body.style.paddingBottom = '64px'; });
    await newQuote(page);
    check(await page.locator('#quotation-cart').count() === 0 && await page.getByRole('button', { name: 'Save Draft' }).count() === 0, `${width}px: the cart is closed at first`);
    const cols = await page.getByTestId('service-card').evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().left))).size);
    check(width === 768 ? cols >= 2 : cols === 1, `${width}px: ${width === 768 ? 'two or more columns' : 'one column'}`, cols);
    await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
    await page.waitForTimeout(300);
    await shot(page, `w${width}-catalogue`);
    const small = await page.locator('main button:visible, #root button:visible').evaluateAll(els => els.filter(e => e.closest('[data-testid=service-card],[data-testid=cart-bar]') && e.getBoundingClientRect().height < 40).map(e => e.textContent));
    check(small.length === 0, `${width}px: the controls are large enough to touch`, small);
    const bar = await page.getByTestId('cart-bar').evaluate(e => { const b = e.getBoundingClientRect(); return { bottom: b.bottom, h: window.innerHeight }; });
    check(bar.bottom <= bar.h - 63, `${width}px: the total bar sits above the tab bar`, bar);
    check(await page.getByTestId('cart-bar').locator('.truncate').evaluateAll(els => els.every(e => e.scrollWidth <= e.clientWidth)), `${width}px: the total is not cut off`);
    // the bar is in the page's flow: at the end of the page it is below the last section, not over it
    const clear = await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); const b = document.querySelector('[data-testid=cart-bar]'); return b.getBoundingClientRect().top >= b.previousElementSibling.getBoundingClientRect().bottom - 1; });
    check(clear, `${width}px: the bar covers nothing at the end of the page`);
    await page.getByRole('button', { name: /^Open cart, 1 item, total ₹2,000/ }).click();
    await page.waitForTimeout(350);
    await shot(page, `w${width}-sheet`);
    check(await page.getByRole('dialog', { name: 'Your cart' }).getByRole('button', { name: 'Save Draft' }).isVisible() && await noSideways(page), `${width}px: the sheet holds the cart and the actions, with no sideways scroll`);
    await page.keyboard.press('Escape');
    check(await page.getByRole('dialog').count() === 0, `${width}px: Escape closes the sheet`);
    check(await noSideways(page) && errors.length === 0, `${width}px: no sideways scroll, no page errors`, errors);
    await page.close();
  }

  // the Business Associate's cart with its selling prices, on a desktop and in the sheet
  for (const width of [1280, 390]) {
    ({ page, errors } = await open('ba', width));
    await page.getByRole('button', { name: /New quotation/i }).first().click();
    await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
    if (width === 390) await page.getByRole('button', { name: 'Review cart' }).click();
    await page.getByLabel('Selling price (₹)').fill('2500');
    await page.waitForTimeout(350);
    await shot(page, `ba-${width}`);
    check(await total(page) === '₹2,500' && await only(page, 'Save Draft') && await only(page, 'Finalise Quotation') && await noSideways(page), `BA ${width}px: selling price, one Save Draft and one Finalise Quotation`);
    check(errors.length === 0, `BA ${width}px: no page errors`, errors);
    await page.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL QUOTATIONS BROWSER TESTS PASSED (${passed}) ===`);
