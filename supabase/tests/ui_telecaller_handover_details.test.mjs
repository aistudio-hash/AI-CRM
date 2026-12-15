// Browser test of the Telecaller's hand-over details (migration 20270425000100) at phone width, against a fake API in the page: the lead form
// takes the city and type of business, an older lead's edit does not clear them, Convert sends the website, Instagram link and requirements
// after the hand-over, "Client details" on a converted lead says what reached the Business Associate, and nothing scrolls sideways at 390 px.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the hand-over details browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const auth = path.resolve('supabase/tests/ui/lead_upload_auth_stub.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/telecaller_handover_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub }));
    b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: auth }));
  } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

let calls = [];
const saved = { id: 'lead-1', name: 'Gupta', company: 'Gupta Sweets', services: ['AI_QR'], serviceNames: 'AI QR', converted: null };
async function api(route) {
  const req = route.request();
  const p = new URL(req.url()).pathname.replace('/api/v1', '');
  calls.push({ m: req.method(), p, body: req.postDataJSON?.() ?? null });
  const ok = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/pipeline/services') return ok([{ code: 'AI_QR', name: 'AI QR', category: 'Messaging & AI' }]);
  if (p === '/telecaller/leads' && req.method() === 'GET') return ok({ total: 1, page: 1, pageSize: 20, sources: [], items: [{ ...saved, phone: '9811000001', leadSource: 'Cold call', leadTemperature: 'HOT',
    callStatus: 'INTERESTED', followUpDate: null, createdAt: '2026-12-01T10:00:00Z', city: 'Pune', businessCategory: 'Restaurant / Food',
    converted: { contactId: 'c-1', convertedAt: '2026-12-01T10:00:00Z', businessAssociate: 'Bina BA' } }] });
  if (p === '/telecaller/leads' || p === '/telecaller/leads/lead-1') return ok(saved, req.method() === 'POST' ? 201 : 200);
  if (p === '/telecaller/ba-assignees') return ok([{ id: 'ba', name: 'Bina BA', departmentId: 'd', openContacts: 2 }]);
  if (p === '/telecaller/leads/lead-1/convert') return ok({ contactId: 'c-1', assignedTo: 'ba', assigneeName: 'Bina BA' }, 201);
  if (p === '/telecaller/leads/lead-1/handover-details') return ok({ contactId: 'c-1', saved: ['instagram', 'requirements'], kept: ['website'] });
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `unexpected ${p}` } }) });
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const noSideways = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const errors = [];
async function open(which) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => { errors.push(`native dialog: ${d.message()}`); d.dismiss(); });
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(w => { window.__profile = { id: 'tc', fullName: 'Tara', role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER' }; window.mount(w); }, which);
  calls = [];
  return page;
}
try {
  // ---- Add lead: city and type of business
  let page = await open('add');
  await page.getByRole('button', { name: 'AI QR' }).waitFor();
  check(await page.getByLabel('City').isVisible() && await page.getByLabel('Type of Business').isVisible(), 'the lead form has City and Type of Business');
  await page.getByLabel('Customer Name').fill('Gupta');
  await page.getByLabel('Company / Business Name').fill('Gupta Sweets');
  await page.getByLabel('Phone Number').fill('9811000001');
  await page.getByLabel('City').fill('Pune');
  await page.getByLabel('Type of Business').selectOption('Restaurant / Food');
  await page.getByRole('button', { name: 'AI QR' }).click();
  await page.getByRole('radio', { name: /Hot/ }).click();
  check(await noSideways(page), 'the lead form does not scroll sideways at 390 px');
  await page.getByRole('button', { name: 'Add Lead' }).click();
  await page.waitForFunction(() => window.saved === true);
  let post = calls.find(c => c.m === 'POST' && c.p === '/telecaller/leads');
  check(post?.body.city === 'Pune' && post.body.businessCategory === 'Restaurant / Food', 'a new lead is sent with its city and type of business', post);
  await page.close();

  // ---- an older lead (no city in the answer): saving without touching them does not send them
  page = await open('edit-old');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForFunction(() => window.saved === true);
  const patch = calls.find(c => c.m === 'PATCH');
  check(patch && !('city' in patch.body) && !('businessCategory' in patch.body), 'an untouched city and type of business are not sent (nothing is cleared)', patch);
  await page.close();

  // ---- Convert with the details
  page = await open('convert');
  await page.getByRole('button', { name: 'Convert Gupta to a contact' }).click();
  await page.getByLabel('Website (optional)').fill('not a site');
  await page.getByRole('button', { name: 'Convert to contact' }).click();
  await page.getByText('Enter the website, for example https://example.com.').waitFor();
  check(!calls.some(c => c.p.endsWith('/convert')), 'a wrong website is caught before the lead is converted');
  await page.getByLabel('Website (optional)').fill('guptasweets.in');
  await page.getByLabel('Instagram (optional)').fill('@gupta.sweets');
  await page.getByLabel('What the client needs (optional)').fill('Online orders');
  check(await noSideways(page), 'the Convert dialog does not scroll sideways at 390 px');
  await page.getByRole('button', { name: 'Convert to contact' }).dblclick();
  await page.waitForFunction(() => window.done === true);
  const conv = calls.filter(c => c.p.endsWith('/convert'));
  const det = calls.filter(c => c.p.endsWith('/handover-details'));
  check(conv.length === 1 && det.length === 1 && calls.indexOf(conv[0]) < calls.indexOf(det[0]), 'a double tap converts once, then sends the details once', calls);
  check(det[0].body.website === 'https://guptasweets.in' && det[0].body.instagram === 'https://instagram.com/gupta.sweets' && det[0].body.requirements === 'Online orders', 'the details are sent as full links', det[0].body);
  await page.close();

  // ---- Client details on a converted lead
  page = await open('converted');
  await page.getByRole('button', { name: 'Add client details for Gupta' }).first().waitFor();
  check(await page.getByText('In Appointo').count() > 0 && await page.getByRole('button', { name: 'Book a demo for Gupta' }).count() === 0
    && await page.getByRole('button', { name: /Demo required/ }).count() === 0, 'a lead already with the Business Associate shows In Appointo, without Demo required or Book demo');
  await page.getByRole('button', { name: 'Add client details for Gupta' }).first().click();
  await page.getByRole('button', { name: 'Send to Business Associate' }).click();
  await page.getByText('Add the website, the Instagram link or the client\'s requirements.').waitFor();
  check(calls.length === 0, 'an empty form is not sent');
  await page.getByLabel('Instagram (optional)').fill('instagram.com/gupta');
  await page.getByLabel('What the client needs (optional)').fill('A catalogue');
  await page.getByRole('button', { name: 'Send to Business Associate' }).click();
  const status = page.getByRole('status');
  await status.waitFor();
  const text = await status.innerText();
  check(/Sent the Instagram link, the requirements/.test(text) && /already has a different website; theirs was kept/.test(text), 'the Telecaller reads what reached the Business Associate and what was kept', text);
  check(await noSideways(page), 'the Client details dialog does not scroll sideways at 390 px');
  await page.close();

  // ---- the Leads list on a phone: a handed-over lead has Client details, and the buttons wrap instead of pushing the page sideways
  page = await open('list');
  const card = page.locator('ul li').filter({ hasText: 'Gupta Sweets' });   // the phone layout (the table is hidden below xl)
  await card.getByRole('button', { name: 'Add client details for Gupta' }).waitFor();
  check(await noSideways(page), 'the Leads list with a handed-over lead does not scroll sideways at 390 px');
  await card.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByText('Type of business').waitFor();
  check(await page.getByText('Restaurant / Food').first().isVisible(), 'the lead\'s details show its city and type of business');
  await page.close();

  check(errors.length === 0, 'no page errors or native dialogs', errors);
  console.log(`=== ${passed} TELECALLER HAND-OVER DETAILS BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
