// Browser test of the demo booking form's Business Details (src/components/demo-pipeline/BookDemo.tsx, migration 20270502000200), against a fake
// API in the page, at phone width: a lead that already has its details is asked for nothing again; a lead without category and city is asked
// for those (and the booking waits); the optional website, Instagram and requirements are saved with them; the details are saved before the
// booking and the contact-level ones again after it; a refused save stops the booking while a failed save after it never undoes the booking;
// a database without the migration shows no new field; the Assign form asks for the requirements once; the appointment details are all still there.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the booking form business details browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/book_demo_business_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

// ---- the fake API
let calls = [];
let saveFails = null; // 'before' | 'after' | null
const slot = h => ({ start: `2026-12-20T${h}:00:00.000Z`, end: `2026-12-20T${h}:45:00.000Z`, localStart: `2026-12-20T${h}:00`, localLabel: `Sun 20 Dec, ${h}:00`, needsInterpreter: false });
const demo = { id: 'd-1', contactId: 'c-1', title: 'Demo', startsAt: '2026-12-20T06:00:00Z', endsAt: '2026-12-20T06:45:00Z', status: 'SCHEDULED', serviceCode: 'STARTER', service: 'Starter package',
  language: 'en', clientTimezone: 'Asia/Kolkata', clientLocalStart: 'Sun 20 Dec 2026, 11:30 AM', businessAssociate: { id: 'ba', name: 'Bina BA' }, interpreter: null,
  bookedBy: { id: 'tc', name: 'Tara' }, client: { id: 'x', name: 'Client', company: 'Co' }, meetingLink: null, startedAt: null, endedAt: null, noShow: null, createdAt: '2026-12-12T10:00:00Z' };
const lead = (id, name, company, phone) => ({ id, name, company, phone, language: null, country: 'IN', timezone: 'Asia/Kolkata' });
const common = { services: ['STARTER'], products: [{ serviceCode: 'STARTER', name: 'Starter package', durationMinutes: 45, bufferMinutes: 15, configured: true }], existingBa: null, upcoming: [] };
const contexts = {
  'lead-full': { ...common, lead: lead('lead-full', 'Shah', 'Shah Textiles', '+91 98666 00002'),
    business: { name: 'Shah Textiles', category: 'Retail', city: 'Pune', address: 'MG Road', email: 'shah@example.com', website: 'https://shah.example.com', instagram: 'https://instagram.com/shahtex', hasContact: true } },
  'lead-new': { ...common, lead: lead('lead-new', 'Patil', 'Patil Traders', '+91 98666 00001'),
    business: { name: null, category: null, city: null, address: null, email: null, website: null, instagram: null, hasContact: false } },
  'lead-old': { ...common, lead: lead('lead-old', 'Gupta', 'Gupta Sweets', '+91 98666 00003') }
};
async function api(route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace('/api/v1', '');
  const body = req.postDataJSON?.() ?? null;
  if (req.method() !== 'GET') calls.push({ m: req.method(), p, body });
  const ok = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  const bad = (status, code, message) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code, message } }) });
  let m = p.match(/^\/demo-pipeline\/leads\/([a-z-]+)$/);
  if (m && contexts[m[1]]) return ok(contexts[m[1]]);
  if (/\/business-associates$/.test(p)) return ok({ items: [], reason: null });
  if (/\/slots$/.test(p)) return ok({ slots: [slot('06')], durationMinutes: 45, clientTimezone: 'Asia/Kolkata', reason: null });
  if (/\/book$/.test(p)) { await new Promise(r => setTimeout(r, 100)); return ok(demo, 201); }
  if (/\/business-details$/.test(p)) {
    const first = calls.filter(c => /business-details$/.test(c.p)).length === 1;
    if ((saveFails === 'before' && first) || (saveFails === 'after' && !first)) return bad(500, 'INTERNAL', 'The details could not be saved.');
    return ok({ saved: Object.keys(body).filter(k => body[k]), kept: [], contact: !first });
  }
  return bad(404, 'NOT_FOUND', `unexpected ${p}`);
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const noSideways = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
async function open(leadId, assign = false) {
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  page.pageErrors = [];
  page.on('pageerror', e => page.pageErrors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(([id, a]) => window.mount(id, a), [leadId, assign]);
  await page.getByText('Product to demo').waitFor();
  return page;
}
const pickSlot = async page => { await page.getByRole('button', { name: 'Find free times' }).click(); await page.getByText('Sun 20 Dec, 06:00').click(); };
const detailCalls = () => calls.filter(c => /business-details$/.test(c.p));
const bookCalls = () => calls.filter(c => /\/book$/.test(c.p));
try {
  // ---- a lead that already has everything: nothing is asked again
  {
    calls = [];
    const page = await open('lead-full');
    const sec = page.getByTestId('business-details');
    check(await sec.isVisible(), 'the form shows a Business Details section');
    const text = await sec.textContent();
    for (const v of ['Shah', '98666 00002', 'Retail', 'Pune', 'MG Road', 'shah.example.com', 'instagram.com/shahtex']) check(text.includes(v), `prefilled from the lead: ${v}`, text);
    check(await sec.getByLabel('Business name').inputValue() === 'Shah Textiles', 'a genuine business name on the lead is prefilled in an editable input');
    check(await sec.locator('input, select, textarea').count() === 2 && await sec.getByLabel('Customer requirements').count() === 1, 'it asks for nothing else again: only the business name and the optional requirements are left');
    for (const [l, id] of [['Product to demo', 'bd-svc'], ["Client's language", 'bd-lang'], ["Client's time zone", 'bd-tz'], ['From date', 'bd-from'], ['To date', 'bd-to']]) check(await page.locator(`#${id}`).isVisible(), `the appointment details keep: ${l}`);
    await pickSlot(page);
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByTestId('demo-booked').waitFor();
    check(bookCalls().length === 1 && detailCalls().length === 0, 'a complete lead books without any details call', calls);
    check(await noSideways(page), 'nothing scrolls sideways at 390 px');
    await page.close();
  }
  // ---- a lead without category and city: asked for those, and the booking waits
  {
    calls = []; saveFails = null;
    const page = await open('lead-new');
    const sec = page.getByTestId('business-details');
    check((await sec.textContent()).includes('Patil') && (await sec.textContent()).includes('98666 00001'), 'the customer name and number are shown and not asked again');
    check(await sec.getByLabel('Business name').inputValue() === '' && await sec.getByLabel('Business name').isEditable(), 'a lead without a business name leaves the business name EMPTY and editable (never the customer name)');
    for (const l of ['Business category', 'City', 'Area / address', 'Website', 'Instagram', 'Customer requirements']) check(await sec.getByLabel(l, { exact: false }).count() === 1, `a missing detail is asked for: ${l}`);
    await pickSlot(page);
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByText('Choose the business category.').waitFor();
    check(bookCalls().length === 0 && detailCalls().length === 0, 'without a category the booking does not go', calls);
    await sec.getByLabel('Business category').selectOption('Restaurant / Food');
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByText('Enter the city.').waitFor();
    check(bookCalls().length === 0, 'without a city the booking does not go');
    await sec.getByLabel('City').fill('Pune');
    await sec.getByLabel('Area / address').fill('Koregaon Park');
    await sec.getByLabel('Website').fill('patil.example.com');
    await sec.getByLabel('Instagram').fill('@patiltraders');
    await sec.getByLabel('Customer requirements').fill('WhatsApp API for orders');
    await sec.getByLabel('Business name').fill('Patil Traders');
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByTestId('demo-booked').waitFor();
    check(calls.map(c => c.p.split('/').pop()).join(',') === 'business-details,book,business-details', 'the details are saved before the booking and again after it (the contact exists then)', calls.map(c => c.p));
    const b = detailCalls()[0].body;
    check(b.company === 'Patil Traders' && b.category === 'Restaurant / Food' && b.city === 'Pune' && b.address === 'Koregaon Park' && b.website === 'patil.example.com' && b.instagram === '@patiltraders' && b.requirements === 'WhatsApp API for orders', 'the details sent are what was typed', b);
    check(!('phone' in b) && !('name' in b) && !('ownerId' in b), 'the customer name and number are never sent back (the lead keeps them); the business name travels as its own field', b);
    check(page.pageErrors.length === 0, 'no page errors', page.pageErrors);
    await page.close();
  }
  // ---- a refused save before the booking stops it; a failed save after it never undoes it
  {
    calls = []; saveFails = 'before';
    let page = await open('lead-new');
    await page.getByTestId('business-details').getByLabel('Business category').selectOption('Restaurant / Food');
    await page.getByTestId('business-details').getByLabel('City').fill('Pune');
    await pickSlot(page);
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByText('The details could not be saved.').waitFor();
    check(bookCalls().length === 0, 'when the essential details cannot be saved the booking does not go');
    await page.close();
    calls = []; saveFails = 'after';
    page = await open('lead-new');
    await page.getByTestId('business-details').getByLabel('Business category').selectOption('Restaurant / Food');
    await page.getByTestId('business-details').getByLabel('City').fill('Pune');
    await page.getByTestId('business-details').getByLabel('Website').fill('patil.example.com');
    await pickSlot(page);
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByTestId('demo-booked').waitFor();
    check(bookCalls().length === 1 && await page.getByText(/website.*not saved|details were not saved/i).isVisible(), 'a failed second save leaves the booking in place and says what to do');
    await page.close();
  }
  // ---- a database without the migration: nothing new is asked
  {
    calls = []; saveFails = null;
    const page = await open('lead-old');
    check(await page.getByTestId('business-details').count() === 0, 'before the migration the form shows no new section');
    await pickSlot(page);
    await page.getByRole('button', { name: 'Book demo', exact: true }).click();
    await page.getByTestId('demo-booked').waitFor();
    check(detailCalls().length === 0, 'and makes no details call');
    await page.close();
  }
  // ---- the Assign form: the requirements are asked once
  {
    calls = []; saveFails = null;
    const page = await open('lead-new', true);
    check(await page.getByLabel('Customer requirements').count() === 1, 'the Assign form asks for the customer requirements once');
    check(await page.getByTestId('assign-lead-summary').count() === 0, 'and does not repeat the customer summary the Business Details section already shows');
    await page.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL BOOKING FORM BUSINESS DETAILS BROWSER TESTS PASSED (${passed}) ===`);
