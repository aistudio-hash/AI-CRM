// Browser test of the complete quotation flow for the Sales team (src/components/quotations/QuotationsPage.tsx with companyWebQuotationSource) as a Sales
// Team Lead, against a fake API in the page: choose a client, see everything the CRM knows, generate the business research once (only by its button),
// review and edit it, add services to the cart, finalise, get the personalised proposal link and send it on WhatsApp. The database rules are proved in
// quotation_research_all_sales_test.sql.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the quotation web flow browser test did not run'); process.exit(0); }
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
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };

// ---- the fake API
const LEAD = { id: 'lead-1', name: 'Rhea Sample', company: 'Lotus Jewellers' };
const LEAD2 = { id: 'lead-2', name: 'Dev Sample', company: 'Green Cafe' };
const details = {
  'lead-1': { ...LEAD, phone: '+91 98000 00101', whatsapp: null, email: 'lotus@example.com', industry: 'Jewellery', address: '12 Market Road', city: 'Pune', pincode: '411001', website: 'https://lotus.example.com', instagram: null,
    leadSource: 'Instagram', telecaller: 'Tara', owner: 'Lead', appointment: { title: 'Demo', startsAt: '2026-12-26T06:30:00Z', status: 'SCHEDULED', mode: 'ONLINE', meetingLink: 'https://meet.example.com/x', with: 'Bina' },
    requirements: 'A festive WhatsApp campaign', notes: 'Prefers mornings', services: [{ code: 'WA', name: 'WhatsApp API' }], researchedAt: null },
  'lead-2': { ...LEAD2, phone: null, whatsapp: null, email: null, industry: null, address: null, city: null, pincode: null, website: null, instagram: null, leadSource: null, telecaller: null, owner: null, appointment: null, requirements: null, notes: null, services: [], researchedAt: null }
};
const report = { findings: [{ key: 'WHATSAPP', state: 'NOT_DETECTED' }], toConfirm: [], sources: [{ url: 'https://lotus.example.com', title: 'Lotus Jewellers', provider: 'web', checkedAt: '2026-12-20' }, { url: 'javascript:alert(1)', title: 'bad', provider: 'web', checkedAt: '2026-12-20' }],
  recommendations: [{ findingKey: 'WHATSAPP', serviceCode: 'WA', serviceName: 'WhatsApp API', problem: 'No WhatsApp chat on the website', finding: '', why: '', benefit: 'Customers can ask at once' }],
  summary: { headline: 'A family jeweller in Pune', text: 'Lotus Jewellers sells gold and silver jewellery in Pune.', researchedWith: 'web', strengths: [{ title: 'Trusted locally', detail: 'Good reviews', sourceUrl: 'https://lotus.example.com' }], opportunities: [], unknowns: [], ratings: [] } };
const job = over => ({ id: 'j1', contactId: null, status: 'IN_PROGRESS', stage: null, stagesDone: [], error: null, retry: false, createdAt: new Date().toISOString(), startedAt: new Date().toISOString(), finishedAt: null, ...over });
const blank = () => ({ job: null, report: null, insights: null, insightsUpdatedAt: null, insightsUpdatedBy: null, requirements: 'A festive WhatsApp campaign' });
let research = { 'lead-1': blank(), 'lead-2': blank() };
const pkg = (packageId, serviceName, price) => ({ packageId, category: 'CHANNEL', serviceName, serviceCode: null, plan: 'MONTHLY', planLabel: 'Monthly', unitLabel: null, description: null, price, gstRate: 18, maxDiscountPct: 10, rechargeTier: null, messageType: null, ratePerMessage: null, purchasable: true, policyNote: null, isActive: true, priceConfirmed: price != null, priceConfirmedAt: null });
const catalog = [pkg('WP-1', 'WhatsApp API Panel', 2000), pkg('CB-1', 'WhatsApp Chatbot', null)];
let store = null, proposal = null, bodies = [];
const calls = [];
const lines = items => items.map((l, i) => { const p = catalog.find(c => c.packageId === l.packageId); return { position: i + 1, packageId: l.packageId, serviceCode: 'PKG', name: p.serviceName, plan: 'MONTHLY', planLabel: 'Monthly', unitLabel: 'Monthly', description: null, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: 0, gstRate: 0, taxable: l.quantity * l.unitPrice, gst: 0, total: l.quantity * l.unitPrice, pricePending: false, standardPrice: p.price }; });
const full = () => ({ id: 'q-1', number: 'QT-2026-00077', revision: 1, contactId: null, customerId: 'lead-1', client: { name: LEAD.name, company: LEAD.company, phone: null, email: details['lead-1'].email, address: null, city: null, businessCategory: null }, requirements: null, businessProfile: {}, priceFlags: [], content: {},
  aiGenerated: false, reviewed: true, aiModel: null, reviewedAt: null, createdBy: 'Lead', createdAt: '2026-12-24T10:00:00Z', updatedAt: '2026-12-24T10:00:00Z', finalizedAt: null, validUntil: null, hasPdf: store.status !== 'DRAFT', department: 'Whatsbox', approvalNote: null, approvalRequestedAt: null, approvedAt: null, sentTo: null, sentChannels: null,
  outcomeAt: null, outcomeNote: null, approvalStatus: 'NONE', approvalRequired: false, approvedBy: null, sentAt: null, gstApplicable: false, validityDays: 15, paymentTerms: null, timeline: null, notes: null, isMine: true, canDecide: false, owner: { id: 'u', name: 'Lead' }, discountTotal: 0, taxTotal: 0, ...store,
  subtotal: store.items.reduce((a, l) => a + l.total, 0), taxableTotal: store.items.reduce((a, l) => a + l.total, 0), total: store.items.reduce((a, l) => a + l.total, 0) });
const theme = { preset: 'jewellery', primary: '#1e3a8a', accent: '#f59e0b', background: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569', font: 'sans' };
const detail = over => ({ id: 'p-1', quotationNo: 'QT-2026-00077', quotationId: 'q-1', publishedQuotationId: null, customerId: 'lead-1', contactId: null, token: 'T'.repeat(40), version: 0, insights: {}, insightsApproved: false, theme, themeSource: 'PRESET', lifecycle: 'DRAFT', publishedAt: null, firstPublishedAt: null, expiresAt: null, expired: false,
  sentAt: null, viewCount: 0, lastViewedAt: null, response: 'NONE', responseVersion: null, responseNote: null, responseAt: null, state: 'DRAFT', client: null, total: 0, whatsapp: null, isMine: true, updatedAt: '2026-12-24T10:00:00Z', versions: [], responses: [], preview: null, ...over });
async function api(route) {
  const req = route.request(), u = new URL(req.url()), p = u.pathname.replace('/api/v1', ''), m = req.method(), body = req.postDataJSON?.() ?? null;
  calls.push(`${m} ${p}`); if (m !== 'GET') bodies.push([`${m} ${p}`, body]);
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  const no = (status, code, message) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code, message } }) });
  if (p === '/quotation-clients/workflow') return ok({ webProposal: true });
  let x = p.match(/^\/quotation-clients\/([^/]+)$/); if (x) return ok(details[x[1]]);
  x = p.match(/^\/quotation-clients\/([^/]+)\/research$/);
  if (x && m === 'GET') return ok(research[x[1]]);
  if (x && m === 'POST') {
    if (x[1] === 'lead-2') { research['lead-2'] = { ...blank(), job: job({ status: 'FAILED', error: 'n8n did not accept the request' }) }; return no(503, 'SERVICE_UNAVAILABLE', 'n8n did not accept the request'); }
    research[x[1]] = { ...blank(), job: job() }; return ok(research[x[1]].job);
  }
  if (p === '/quotation-clients/lead-1/research-insights') { research['lead-1'] = { ...research['lead-1'], insights: body.insights, insightsUpdatedAt: '2026-12-24T10:00:00Z', insightsUpdatedBy: 'Lead' }; return ok(research['lead-1']); }
  if (p === '/ba/prices') return ok([]);
  if (p === '/catalog/packages') return ok({ canManage: false, items: catalog });
  if (p === '/customers') return ok({ items: [LEAD, LEAD2], page: 1, pageSize: 20, total: 2 });
  if (p === '/quotations' && m === 'GET') return ok({ total: 0, items: [] });
  if (p === '/quotations' && m === 'POST') { store = { status: 'DRAFT', items: lines(body.items) }; return ok(full()); }
  if (p === '/quotations/q-1' && m === 'PATCH') { store.items = lines(body.items); return ok(full()); }
  if (p === '/quotations/q-1') return ok(full());
  if (p === '/quotations/q-1/finalize') { store.status = 'FINAL'; return ok(full()); }
  if (p === '/quotations/q-1/proposal' && m === 'GET') return ok(proposal);
  if (p === '/quotations/q-1/proposal' && m === 'PATCH') { proposal = detail({ insights: body.insights ?? {} }); return ok(proposal); }
  if (p === '/proposals/p-1/publish') { proposal = { ...proposal, version: 1, lifecycle: 'PUBLISHED', state: 'PUBLISHED', publishedQuotationId: 'q-1', publishedAt: '2026-12-24T10:00:00Z', expiresAt: '2027-01-08T18:30:00Z' }; return ok(proposal); }
  if (p === '/proposals/p-1/recommendations') return ok([]);
  if (p === '/proposals/p-1/offer') return ok({ pct: null, until: null, max: 10 });
  if (p === '/proposals/p-1/whatsapp') return ok({ id: 'w', status: 'SENT', detail: null, delivery: { outcome: 'SENT', note: 'Accepted by the WhatsApp automation.' } });
  return no(404, 'NOT_FOUND', `unexpected ${p}`);
}
const shot = async (page, name) => { if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${name}.png`), fullPage: true }); };
const sideways = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
  page.setDefaultTimeout(15_000);
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(() => window.mount('member'));
  await page.getByRole('button', { name: 'New quotation' }).first().click();
  await page.getByLabel('Select client').selectOption('lead-1');
  const dl = page.locator('dl').first();
  await dl.getByText('12 Market Road, Pune, 411001').waitFor();
  const shown = await dl.innerText();
  for (const t of ['Lotus Jewellers', '+91 98000 00101', 'lotus@example.com', 'Jewellery', 'Instagram', 'telecaller Tara', 'scheduled', 'with Bina', 'A festive WhatsApp campaign', 'WhatsApp API']) check(shown.includes(t), `client details show ${t}`, shown);
  const card = page.getByTestId('research-card');
  await card.getByText('Not generated').waitFor();
  check(await card.getByRole('button', { name: 'Generate Business Research' }).isVisible() && !calls.some(c => /^POST/.test(c)), 'choosing a client offers Generate Business Research and starts nothing');
  await shot(page, '1-client-no-research');
  await card.getByRole('button', { name: 'Generate Business Research' }).click();
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  check(!calls.some(c => /^POST/.test(c)), 'cancelling the confirmation starts nothing');
  await card.getByRole('button', { name: 'Generate Business Research' }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await card.getByText('Running', { exact: true }).waitFor();
  check(calls.filter(c => c === 'POST /quotation-clients/lead-1/research').length === 1 && await card.getByRole('button', { name: /Generate/ }).count() === 0 && await card.getByRole('button', { name: 'Stop this run' }).count() === 0, 'confirmed: one run starts, and no second can be started while it runs');
  research['lead-1'] = { ...blank(), job: job({ status: 'COMPLETED' }), report: { id: '11111111-1111-4111-8111-111111111111', contactId: null, jobId: 'j1', report, createdAt: '2026-12-20T10:00:00Z' } };
  await card.getByRole('button', { name: 'Check again' }).click();
  await card.getByText('Saved', { exact: true }).waitFor();
  check((await card.innerText()).includes('Research is available for this client and will be used in the personalised proposal.') && /Saved on 20 Dec 2026/.test(await card.innerText()) && await card.getByRole('button', { name: /Generate/ }).count() === 0, 'saved research shows its date and is reused, not generated again', await card.innerText());
  await card.getByRole('button', { name: 'Review Research' }).click();
  const review = page.getByTestId('research-review');
  await review.getByLabel('Business strengths (verified)').waitFor();
  check((await review.getByLabel('Business strengths (verified)').inputValue()).includes('Trusted locally') && (await review.getByLabel('Verified weaknesses').inputValue()) === 'No WhatsApp chat on the website' && (await review.getByLabel('Additional business requirements').inputValue()) === 'A festive WhatsApp campaign', 'the review starts from the verified research');
  check(await review.locator('a[href^="javascript"]').count() === 0, 'an unsafe source link is not shown');
  await review.getByLabel('Business strengths (verified)').fill('Trusted in Pune since 1998');
  await shot(page, '2-research-review');
  await review.getByRole('button', { name: 'Save research insights' }).click();
  await review.getByText(/Saved\. The next proposal/).waitFor();
  check((await review.innerText()).includes('edited on 24 Dec 2026 by Lead'), 'the edited insights are saved with who and when');
  await card.getByRole('button', { name: 'Close Research' }).click();

  await page.getByRole('button', { name: /Add WhatsApp API Panel Monthly to cart/ }).click();
  await page.getByRole('button', { name: /Add WhatsApp Chatbot Monthly to cart/ }).click();
  const cart = page.locator('#quotation-cart');
  await cart.getByLabel('Selling price (₹)').nth(0).fill('2500');
  await cart.getByLabel('Selling price (₹)').nth(1).fill('3000');
  check((await cart.innerText()).includes('₹5,500') && await page.getByText('Commercial terms').count() === 0, 'the same cart as the Business Associate: selling prices, no terms form');
  await shot(page, '3-cart');
  await page.getByRole('button', { name: 'Finalise Quotation' }).click();
  await page.getByTestId('proposal-url').waitFor();
  const sent = bodies.find(b => b[0] === 'PATCH /quotations/q-1/proposal' && b[1]?.insights)?.[1].insights;
  check(sent?.strengths?.[0] === 'Trusted in Pune since 1998', 'the proposal is written from the reviewed research', sent);
  check(/\/proposal\/T{40}$/.test(await page.getByTestId('proposal-url').innerText()) && !calls.some(c => c.startsWith('POST /ba/') || c.startsWith('GET /ba/contacts')), 'one click finalises and gives the personalised link, without any Business Associate endpoint');
  check(await page.getByRole('button', { name: 'PDF copy' }).isVisible() && await page.getByRole('button', { name: 'E-mail PDF' }).isVisible(), 'the PDF stays as the secondary option');
  await shot(page, '4-proposal-link');
  await page.getByRole('button', { name: 'Send via WhatsApp' }).first().click();
  await page.getByText(/WhatsApp: sent/).first().waitFor();
  check(calls.includes('POST /proposals/p-1/whatsapp') && calls.filter(c => c === 'POST /quotation-clients/lead-1/research').length === 1, 'the link goes out on WhatsApp; the research ran exactly once in the whole flow');
  check(!(await sideways(page)), 'no sideways scroll (desktop)');

  // a second client: nothing recorded, n8n refuses
  await page.getByRole('button', { name: 'Back to quotations' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'New quotation' }).first().click();
  await page.getByLabel('Select client').selectOption('lead-2');
  await page.getByText('Not recorded', { exact: true }).first().waitFor();
  await card.getByRole('button', { name: 'Generate Business Research' }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await card.getByRole('alert').waitFor();
  check((await card.innerText()).includes('n8n did not accept the request') && await card.getByRole('button', { name: 'Generate Business Research' }).isVisible(), 'a run that could not start says why and can be tried again');
  check(!(await sideways(page)), 'no sideways scroll at 390 px');
  await shot(page, '5-phone');
  check(errors.length === 0, 'no page errors', errors);
} finally { await browser.close(); srv.close(); }
console.log(`=== ALL QUOTATION WEB FLOW BROWSER TESTS PASSED (${passed}) ===`);
