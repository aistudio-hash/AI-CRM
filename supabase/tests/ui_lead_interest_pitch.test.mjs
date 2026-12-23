// Browser test of the lead page's "Customer interest" and "Sales pitch" sections (20270528000100): the services of the lead with their status, editing
// the details (a catalogue package, a typed one, the checks before anything is sent, a server refusal shown as it is), recording a pitch (the checks, what
// is sent, newest first), the roles that do not work the lead (nothing shown) and an old database (a note, the rest of the page works). Desktop and
// phone width. The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the lead interest browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_interest_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const LEAD = '11111111-1111-4111-8111-111111111111';
const PKG = '22222222-2222-4222-8222-222222222222';
const item = (code, name, extra = {}) => ({ serviceCode: code, serviceName: name, category: 'Messaging & AI', status: 'INTERESTED', statusFrom: 'LEAD_FORM', packageId: null, packageName: null, price: null,
  billingFrequency: null, quantity: null, remarks: null, updatedAt: null, updatedBy: null, ...extra });
const fresh = () => ({
  calls: [], mode: 'ok', saveFail: null,
  interests: [item('AI_CRM', 'AI CRM'), item('STARTER_PACKAGE', 'Starter Package')],
  pitches: [],
  packages: [{ id: PKG, serviceCode: 'AI_CRM', serviceName: 'AI CRM', name: 'Basic plan', description: null, defaultPrice: 4999, billingFrequency: 'MONTHLY', isActive: true, sortOrder: 0 }]
});
let state = fresh();
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res, body) {
  const p = new URL(req.url, 'http://x').pathname.replace('/api/v1', '');
  state.calls.push({ method: req.method, path: p, body });
  if (state.mode === 'old') return fail(res, 503, 'SERVICE_UNAVAILABLE', 'This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.');
  if (state.mode === 'hidden') return fail(res, 404, 'NOT_FOUND', 'Customer not found.');
  if (p === '/pipeline/service-packages') return ok(res, state.packages);
  if (p === `/pipeline/customers/${LEAD}/interests` && req.method === 'GET') return ok(res, state.interests);
  if (p === `/pipeline/customers/${LEAD}/pitches` && req.method === 'GET') return ok(res, state.pitches);
  let m = /^\/pipeline\/customers\/[^/]+\/interests\/([A-Z_]+)$/.exec(p);
  if (m && req.method === 'PATCH') {
    if (state.saveFail) return fail(res, state.saveFail.status, state.saveFail.code, state.saveFail.message);
    const i = state.interests.find(x => x.serviceCode === m[1]);
    const pk = body.packageId ? state.packages.find(x => x.id === body.packageId) : null;
    Object.assign(i, {
      status: body.status ?? i.status, statusFrom: 'SALES',
      packageId: body.packageId ?? null, packageName: pk ? pk.name : body.packageName ?? null,
      price: 'price' in body ? body.price : pk ? pk.defaultPrice : i.price,
      billingFrequency: 'billingFrequency' in body ? body.billingFrequency : pk ? pk.billingFrequency : i.billingFrequency,
      quantity: 'quantity' in body ? body.quantity : i.quantity, remarks: 'remarks' in body ? body.remarks : i.remarks,
      updatedAt: '2026-12-19T10:00:00+05:30', updatedBy: { id: 'u1', fullName: 'Member A' }
    });
    return ok(res, state.interests);
  }
  if (p === `/pipeline/customers/${LEAD}/pitches` && req.method === 'POST') {
    state.pitches.unshift({ id: `p${state.pitches.length + 1}`, pitchedAt: body.pitchedAt ?? '2026-12-19T11:00:00+05:30', serviceCode: body.serviceCode ?? null,
      serviceName: body.serviceCode ? 'AI CRM' : null, packageName: body.packageName ?? null, customerResponse: body.customerResponse ?? null,
      interestLevel: body.interestLevel ?? null, followUpAt: body.followUpAt ?? null, nextAction: body.nextAction ?? null,
      quotationStatus: body.quotationStatus ?? 'NOT_SENT', demoStatus: body.demoStatus ?? 'NOT_REQUIRED', author: { id: 'u1', fullName: 'Member A' } });
    return ok(res, state.pitches, 201);
  }
  return fail(res, 404, 'NOT_FOUND', 'no fake');
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => api(req, res, raw ? JSON.parse(raw) : undefined));
    return;
  }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const patches = () => state.calls.filter(c => c.method === 'PATCH');
const posts = () => state.calls.filter(c => c.method === 'POST');
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const open = async () => { await page.goto(base); await page.evaluate(id => window.mountInterest(id), LEAD); };

    state = fresh();
    await open();
    await page.getByTestId('interest-list').waitFor();
    const list = await page.getByTestId('interest-list').innerText();
    check(/AI CRM/.test(list) && /Starter Package/.test(list) && (list.match(/Interested/g) || []).length === 2 && /from the lead form/.test(list), `${label}: the services of the lead are listed as Interested, from the lead form`);
    check(/No pitch recorded yet/.test(await page.getByTestId('no-pitches').innerText()), `${label}: with no pitch the section says so`);

    // edit with a catalogue package
    await page.getByRole('button', { name: 'Edit the details of AI CRM' }).click();
    await page.getByLabel('Status').selectOption('QUOTED');
    await page.getByLabel('Package', { exact: true }).selectOption(PKG);
    await page.getByLabel('Remarks').fill('wants a demo');
    await page.getByRole('button', { name: 'Save details' }).click();
    await page.getByRole('status').filter({ hasText: 'Details saved.' }).waitFor();
    check(patches().length === 1 && patches()[0].path.endsWith('/interests/AI_CRM'), `${label}: one save for that service`);
    const sent = patches()[0].body;
    check(sent.status === 'QUOTED' && sent.packageId === PKG && sent.remarks === 'wants a demo' && !('packageName' in sent) && !('price' in sent) && !('billingFrequency' in sent) && !('ownerId' in sent),
      `${label}: a catalogue package is sent by id; the price and the billing frequency are left to the server`, sent);
    const row = await page.getByTestId('interest-AI_CRM').innerText();
    check(/Quoted/.test(row) && /Basic plan/.test(row) && /4,999/.test(row) && /Monthly/.test(row) && /wants a demo/.test(row) && /set by Sales/.test(row), `${label}: the row shows the status, package, price and billing the server filled`, row);

    // checks before anything is sent
    await page.getByRole('button', { name: 'Edit the details of Starter Package' }).click();
    await page.getByLabel('Quantity').fill('0');
    await page.getByRole('button', { name: 'Save details' }).click();
    check(/quantity must be between 1 and 100000/.test(await page.getByRole('alert').innerText()) && patches().length === 1, `${label}: a quantity of zero is refused on the screen, nothing is sent`);
    await page.getByLabel('Quantity').fill('');
    // a typed package
    await page.getByLabel('Package', { exact: true }).selectOption('OTHER');
    await page.getByLabel('Package name').fill('Custom starter');
    await page.getByLabel(/Price told/).fill('2500');
    await page.getByLabel('Billing').selectOption('YEARLY');
    await page.getByRole('button', { name: 'Save details' }).click();
    await page.getByTestId('interest-STARTER_PACKAGE').getByText('Custom starter').waitFor();
    const typed = patches()[1].body;
    check(typed.packageName === 'Custom starter' && typed.packageId === null && typed.price === 2500 && typed.billingFrequency === 'YEARLY', `${label}: a package that is not in the catalogue is sent by name with the price and billing`, typed);

    // cancel sends nothing; a refusal is shown as it is
    const before = patches().length;
    await page.getByRole('button', { name: 'Edit the details of AI CRM' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    check(patches().length === before && (await page.getByRole('button', { name: 'Save details' }).count()) === 0, `${label}: Cancel sends nothing and closes the form`);
    state.saveFail = { status: 409, code: 'CONFLICT', message: 'The status of a service follows Accounts and Support once the lead has been converted.' };
    await page.getByRole('button', { name: 'Edit the details of AI CRM' }).click();
    await page.getByLabel('Remarks').fill('changed');
    await page.getByRole('button', { name: 'Save details' }).click();
    await page.getByRole('alert').waitFor();
    check(/follows Accounts and Support/.test(await page.getByRole('alert').innerText()), `${label}: a refusal from the server is shown as it is`);
    state.saveFail = null;
    await page.getByRole('button', { name: 'Cancel' }).click();

    // a pitch
    await page.getByRole('button', { name: 'Record a pitch' }).click();
    await page.getByRole('button', { name: 'Save pitch' }).click();
    check(/what the customer said or what happens next/.test(await page.getByRole('alert').innerText()) && posts().length === 0, `${label}: an empty pitch is refused on the screen, nothing is sent`);
    await page.getByLabel('What did the customer say?').fill('Likes it, will ask the partner');
    await page.getByLabel('How interested is the customer?').selectOption('WARM');
    await page.getByLabel('Service pitched').selectOption('AI_CRM');
    await page.getByLabel('Quotation').selectOption('SENT');
    await page.getByLabel('Demo').selectOption('TO_BE_SCHEDULED');
    await page.getByLabel('Next action').fill('Call on Monday');
    await page.getByLabel('Follow up on').fill('2027-01-05T10:30');
    await page.getByRole('button', { name: 'Save pitch' }).click();
    await page.getByTestId('pitch-entry').waitFor();
    const pitch = posts()[0].body;
    check(posts().length === 1 && pitch.customerResponse === 'Likes it, will ask the partner' && pitch.interestLevel === 'WARM' && pitch.serviceCode === 'AI_CRM' && pitch.quotationStatus === 'SENT'
      && pitch.demoStatus === 'TO_BE_SCHEDULED' && pitch.nextAction === 'Call on Monday' && /^2027-01-05T0[45]:/.test(pitch.followUpAt) && !('pitchedAt' in pitch) && !('createdBy' in pitch) && !('ownerId' in pitch),
      `${label}: the pitch is sent as typed; the date is left to the server and no author is sent`, pitch);
    const entry = await page.getByTestId('pitch-entry').first().innerText();
    check(/Warm/.test(entry) && /Quotation sent/.test(entry) && /Demo to be scheduled/.test(entry) && /Likes it/.test(entry) && /Call on Monday/.test(entry) && /Member A/.test(entry), `${label}: the history shows the pitch with its author`, entry);
    await page.getByRole('button', { name: 'Record a pitch' }).click();
    await page.getByLabel('Next action').fill('Send the brochure');
    await page.getByRole('button', { name: 'Save pitch' }).click();
    await page.getByTestId('pitch-entry').nth(1).waitFor();
    check(/Send the brochure/.test(await page.getByTestId('pitch-entry').first().innerText()), `${label}: the newest pitch is first`);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);

    // an older database: a note, nothing else
    state = fresh(); state.mode = 'old';
    await open();
    await page.getByTestId('interest-needs-update').waitFor();
    check(/database update/.test(await page.getByTestId('interest-needs-update').innerText()) && (await page.getByRole('alert').count()) === 0, `${label}: before the migration is run the section says so and the page is not broken`);
    // a role that does not work the lead
    state = fresh(); state.mode = 'hidden';
    await open();
    await page.waitForTimeout(300);
    check((await page.locator('#root').innerText()).trim() === '', `${label}: a role that does not work the lead sees nothing`);
    await ctx.close();
  }
  console.log(`=== ${passed} LEAD INTEREST AND PITCH BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
