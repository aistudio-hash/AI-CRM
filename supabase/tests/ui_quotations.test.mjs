// Browser test of the standard quotations (src/components/quotations/QuotationsPage.tsx and the shared editor in
// src/components/business-associate/QuotationPage.tsx) against a fake API in the page: a Sales member lists and creates a quotation for a
// lead; a 10 % discount shows "Needs the CEO's approval" and Generate PDF stays disabled until approved; Request approval asks; the CEO's
// Approvals tab shows it and Approve decides it; a final quotation is sent to the client; the Business Associate page still loads its list;
// nothing scrolls sideways at 390 px.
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
  baCatalog = [pkg('WP-API-A01', 'MONTHLY', 'Monthly', 2000), pkg('WP-API-A02', 'SEMI_ANNUAL', 'Semi-Annual', 8000),
    { ...pkg('SMS-PN-D01', 'MONTHLY', 'Monthly', null), serviceName: 'Text Message Panel' },
    { ...pkg('AICRM-CUSTOM', 'QUANTITY', 'Custom', null), category: 'PRODUCT', serviceName: 'AI CRM', priceFrom: 10000, features: ['Service records in one place'] },
    { ...pkg('WP-REG-E02', 'ONE_TIME', 'One-time', 3000), serviceName: 'Retired Service', isActive: false }];
  await page.getByRole('button', { name: /New quotation/i }).first().click();
  await page.getByRole('heading', { name: 'WhatsApp API Panel' }).waitFor();
  check(await page.getByRole('button', { name: 'Add service' }).count() === 0 && await page.locator('select:not(#qt-client)').count() === 0, 'BA: no service dropdown and no Add service rows');
  await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
  await page.getByRole('button', { name: /Add more WhatsApp API Panel Monthly/ }).click();
  const cart = page.locator('#quotation-cart');
  const totals = cart.locator('dl').last();
  check(await cart.getByLabel('Add GST').isChecked() && (await totals.innerText()).includes('₹4,720'), 'BA: a new quotation adds 18% GST on top of the price list (2 × ₹2,000 + GST)');
  await cart.getByLabel('Add GST').uncheck();
  check((await totals.innerText()).includes('₹4,000'), 'BA: Add to cart, then Add more, makes 2 × ₹2,000 in the cart');
  await page.getByRole('radio', { name: 'Semi-Annual' }).click();
  await page.getByRole('button', { name: /Add WhatsApp API Panel Semi-Annual to cart/ }).click();
  check((await totals.innerText()).includes('₹16,000') && (await cart.innerText()).includes('1 item'), 'BA: another plan of the same service changes the line, it is never sold twice');
  await page.getByRole('radio', { name: 'Monthly' }).click();
  await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
  const crm = page.locator('article', { hasText: 'AI CRM' });
  await crm.getByText("What's included").click();
  check((await crm.innerText()).includes('From ₹10,000') && await crm.getByText('Service records in one place').isVisible() && await page.locator('article').first().getByText('Main Products').isVisible(), 'BA: main products come first, with "From" where the list gives a start, and what is included');
  check(await page.getByText('Retired Service').count() === 0, 'BA: a plan that is no longer in the price list is not offered');
  await crm.getByRole('button', { name: /Add AI CRM/ }).click();
  await cart.getByLabel('Selling price (₹)').nth(1).fill('9000');
  check((await cart.innerText()).includes('Cannot be below the starting price ₹10,000'), 'BA: never below the starting price');
  await cart.getByRole('button', { name: 'Remove AI CRM' }).click();
  await page.getByRole('button', { name: /Add Text Message Panel Monthly to cart/ }).click();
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
  const waCalls = [];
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
    if (path === '/proposals/p-1/whatsapp') {
      waCalls.push(b);
      const w = waCalls.length === 1 ? { status: 'FAILED', detail: 'The WhatsApp API refused the message: Template name does not exist' } : { status: 'ACCEPTED', detail: null };
      proposal = { ...proposal, whatsapp: { ...w, attempts: 1, recipient: '98XXXXXX11', version: 1, updatedAt: '2026-12-19T10:00:00Z' } };
      return ok({ id: 'w-1', ...w, recipient: '98XXXXXX11', version: 1, attempts: 1, delivery: { mode: 'live', ready: true, note: '' } });
    }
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
  // WhatsApp: only the click sends; a failure is shown and may be tried again; a second sending asks first
  check(waCalls.length === 0, 'BA: creating, finalising and publishing send no WhatsApp message');
  const link = page.getByTestId('proposal-link');
  await link.getByRole('button', { name: 'Send via WhatsApp' }).click();
  await link.getByText('WhatsApp: Failed. The WhatsApp API refused the message').waitFor();
  await link.getByText(/· WhatsApp: Failed/).waitFor();
  await link.getByRole('button', { name: 'Send via WhatsApp' }).click();
  await link.getByRole('status').filter({ hasText: 'WhatsApp: Sent.' }).waitFor();
  await link.getByRole('button', { name: 'Send again on WhatsApp' }).click();
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  check(waCalls.length === 2 && waCalls[0].resend === false && waCalls[1].resend === true, 'BA: Failed and Sent are shown, and a second sending is not made when it is cancelled', waCalls);
  await link.getByRole('button', { name: 'Send again on WhatsApp' }).click();
  await page.getByRole('button', { name: 'Send again', exact: true }).click();
  await link.getByRole('status').filter({ hasText: 'WhatsApp: Sent.' }).waitFor();
  check(waCalls.length === 3 && waCalls[2].resend === true, 'BA: a confirmed second sending is made', waCalls);
  check(errors.length === 0, 'no page errors (BA)', errors);
  await page.close();
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL QUOTATIONS BROWSER TESTS PASSED (${passed}) ===`);
