// Browser test of the Business Research workspace's input card (src/components/business-associate/ResearchInputsCard.tsx, migration 20270502000200):
// before the research is started the Business Associate sees the business details it will use (business, category, city, area, website,
// Instagram) prefilled from what the Telecaller / Sales Executive gave, can complete what is missing (only the client's own Business Associate),
// an alternate presenter only reads, and NOTHING here ever starts a research (it runs once per client and is paid): opening the page, saving
// details and the new card make no research request.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the research inputs browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ba_research_inputs_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

const contact = (id, over = {}) => ({
  id, leadId: `lead-${id}`, name: 'Patil', company: 'Patil Traders', phone: '+919866600001', email: null, leadSource: null, telecaller: 'Tara Caller', telecallerId: 'tc',
  assignedAt: '2026-12-10T10:00:00Z', businessAssociate: 'Bina BA', assignedTo: 'ba', stage: 'NEW', stageChangedAt: '2026-12-10T10:00:00Z', nextFollowUp: null, leadTemperature: null,
  category: 'Restaurant / Food', location: 'Koregaon Park', lastContactedAt: null, researchedAt: null, converted: false, quotation: null, nextDemo: null, lastDemo: null, scope: null,
  address: 'Koregaon Park', notes: null, callStatus: null, handoverNote: null, services: [], requirements: 'WhatsApp API for orders', profile: { website: 'https://patil.example.com' },
  events: [], quotations: [], demos: [], scopes: [],
  city: 'Pune', businessCategory: 'Restaurant / Food', instagram: 'https://instagram.com/patiltraders', ...over
});
const contacts = {
  'c-full': contact('c-full'),
  'c-gaps': contact('c-gaps', { city: null, businessCategory: null, category: null, address: null, instagram: null, profile: {} }),
  'c-presenter': contact('c-presenter', { city: null, instagram: null, presenterOnly: true }),
  'c-old': (() => { const c = contact('c-old'); delete c.city; delete c.businessCategory; delete c.instagram; return c; })()
};
let calls = [];
async function api(route) {
  const req = route.request();
  const p = new URL(req.url()).pathname.replace('/api/v1', '');
  const body = req.postDataJSON?.() ?? null;
  if (req.method() !== 'GET') calls.push({ m: req.method(), p, body });
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  let m = p.match(/^\/ba\/contacts\/([a-z-]+)$/);
  if (m && contacts[m[1]]) return ok(contacts[m[1]]);
  if (/\/research-job$/.test(p) && req.method() === 'GET') return ok({ job: null, report: null });
  m = p.match(/^\/demo-pipeline\/leads\/(lead-[a-z-]+)\/business-details$/);
  if (m) {
    const id = m[1].replace('lead-', '');
    if (body.city) contacts[id].city = body.city;
    if (body.category) { contacts[id].businessCategory = body.category; contacts[id].category = body.category; }
    if (body.instagram) contacts[id].instagram = body.instagram;
    return ok({ saved: Object.keys(body), kept: [], contact: true });
  }
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `unexpected ${p}` } }) });
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const researchRequests = () => calls.filter(c => /research-job/.test(c.p));
async function open(id) {
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  page.errs = []; page.on('pageerror', e => page.errs.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base); await page.evaluate(i => window.mount(i), id);
  await page.getByTestId('research-inputs').waitFor();
  return page;
}
try {
  // ---- everything the Telecaller gave is there, prefilled, before the research is started
  calls = [];
  let page = await open('c-full');
  let card = page.getByTestId('research-inputs');
  const text = await card.innerText();
  for (const [k, v] of [['Business', 'Patil Traders'], ['Category', 'Restaurant / Food'], ['City', 'Pune'], ['Area / address', 'Koregaon Park'], ['Website', 'patil.example.com'], ['Instagram', 'instagram.com/patiltraders']]) check(text.includes(k) && text.includes(v), `the research input shows ${k}: ${v}`, text);
  check(await card.locator('input, select, textarea').count() === 0, 'nothing is asked again when nothing is missing');
  check(await page.getByRole('button', { name: /Generate Full Business Research/ }).isVisible(), 'the existing Generate button is still how research starts');
  check(researchRequests().length === 0, 'opening the page starts no research', calls);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing scrolls sideways at 390 px');
  await page.close();

  // ---- what is missing can be completed by the client's own Business Associate; research is not started by it
  calls = [];
  page = await open('c-gaps');
  card = page.getByTestId('research-inputs');
  check(await card.getByText(/category and city/i).isVisible(), 'it warns that the research looks the business up by its category and city');
  for (const l of ['Business category', 'City', 'Area / address', 'Instagram']) check(await card.getByLabel(l, { exact: false }).count() === 1, `a missing detail can be completed: ${l}`);
  await card.getByLabel('Business category').selectOption('Retail');
  await card.getByLabel('City').fill('Satara');
  await card.getByRole('button', { name: 'Save details' }).click();
  await card.getByText('Satara').waitFor();
  const saved = calls.filter(c => /business-details$/.test(c.p));
  check(saved.length === 1 && saved[0].p === '/demo-pipeline/leads/lead-c-gaps/business-details' && saved[0].body.city === 'Satara' && saved[0].body.category === 'Retail', 'saving sends only what was completed, through the booking form\'s own function', saved);
  check(researchRequests().length === 0, 'saving details starts no research', calls);
  check(await card.getByLabel('City', { exact: false }).count() === 0, 'once saved, the city is shown and no longer asked');
  check(page.errs.length === 0, 'no page errors', page.errs);
  await page.close();

  // ---- an alternate presenter only reads
  calls = [];
  page = await open('c-presenter');
  card = page.getByTestId('research-inputs');
  check(await card.locator('input, select, textarea, button').count() === 0 && /client's Business Associate/i.test(await card.innerText()), 'a presenter sees the details read-only and is told who completes them');
  await page.close();

  // ---- a database without the migration
  page = await open('c-old');
  check((await page.getByTestId('research-inputs').innerText()).includes('Patil Traders'), 'before the migration the card still shows the business and the website');
  await page.close();
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL RESEARCH INPUTS BROWSER TESTS PASSED (${passed}) ===`);
