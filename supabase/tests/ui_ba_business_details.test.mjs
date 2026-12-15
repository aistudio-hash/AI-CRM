// Browser test of the Business Associate's View Lead (src/components/business-associate/AssignedLeadsPage.tsx, migration 20270502000200): a Business
// Details section shows everything the Telecaller / Sales Executive gave at booking (customer, contact, business, category, area, city, website,
// Instagram, requirements), a View Business Research button opens the existing Business Research page for that lead, a lead from before the
// migration still reads well, only http(s) links are clickable, and nothing scrolls sideways at 390 px.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Business Associate business details browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ba_actions_menu_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

const baseLead = (id, name) => ({
  id, leadId: `lead-${id}`, clientName: name, businessName: null, phone: '+919866600001', email: null, location: null, businessCategory: null,
  requirements: null, callRemarks: null, handoverNote: null, interestedServices: [], leadTemperature: null, callStatus: null, stage: 'LEAD',
  demoRequired: true, demoStatus: 'DEMO_REQUIRED', demoStatusChangedAt: '2026-12-10T10:51:00Z', demo: null, followUpDate: null,
  sourceTelecaller: { id: 'tc', name: 'Tara Caller' }, assignedBa: { id: 'ba', name: 'Bina BA' }, assignedAt: '2026-12-10T10:51:00Z', lastUpdated: '2026-12-10T10:51:00Z'
});
const leads = [
  { ...baseLead('c-1', 'Patil'), businessName: 'Patil Traders', location: 'Koregaon Park, Pune', businessCategory: 'Restaurant / Food', city: 'Pune', address: 'Koregaon Park',
    website: 'https://patil.example.com', instagram: 'https://instagram.com/patiltraders', requirements: 'WhatsApp API for orders', email: 'patil@example.com' },
  { ...baseLead('c-2', 'Older'), businessName: 'Kale Dairy', location: 'Satara', businessCategory: 'Retail', requirements: 'Menu on WhatsApp' },
  { ...baseLead('c-3', 'Sneaky'), businessName: 'Sneaky Co', website: 'javascript:alert(1)', instagram: 'not-a-link', city: 'Pune', businessCategory: 'Retail' }
];
const metrics = { today: '2026-12-10', totalAssignedLeads: 3, hotLeads: 0, mediocreLeads: 0, coldLeads: 0, pendingDemos: 0, upcomingDemos: 0, todaysDemos: 0, completedDemos: 0, cancelledDemos: 0, pendingFollowUps: 0 };
async function api(route) {
  const p = new URL(route.request().url()).pathname.replace('/api/v1', '');
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/ba/assigned-leads') return ok({ total: 3, page: 1, pageSize: 20, demoStatusCounts: { DEMO_REQUIRED: 3 }, items: leads });
  if (p === '/ba/metrics') return ok(metrics);
  return ok(null);
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
async function openLead(page, name) {
  await page.setViewportSize({ width: 1366, height: 900 }); // the table (not the phone cards) has the actions menu
  const btn = page.locator('[data-testid="assigned-leads-table"]').getByRole('button', { name: `Actions for ${name}` });
  await btn.waitFor(); await btn.scrollIntoViewIfNeeded(); await btn.click();
  await page.getByRole('menu', { name: `Actions for ${name}` }).getByRole('menuitem', { name: 'Quick look', exact: true }).click();
  return page.getByRole('dialog');
}
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base); await page.evaluate(() => window.mount());

  // ---- a lead with everything the booking form collected
  let dlg = await openLead(page, 'Patil');
  const sec = dlg.getByTestId('ba-business-details');
  check(await sec.isVisible(), 'View Lead has a Business Details section');
  const text = await sec.innerText();
  for (const v of ['Patil', '+919866600001', 'Patil Traders', 'Restaurant / Food', 'Koregaon Park', 'Pune', 'patil.example.com', 'instagram.com/patiltraders', 'WhatsApp API for orders']) check(text.includes(v), `it shows what the Telecaller gave: ${v}`, text);
  for (const k of ['Customer name', 'Contact number', 'Business name', 'Business category', 'Area / address', 'City', 'Website', 'Instagram', 'Customer requirements']) check(text.includes(k), `it names each detail: ${k}`);
  check(await sec.getByRole('link', { name: /patil\.example\.com/ }).getAttribute('href') === 'https://patil.example.com' && await sec.getByRole('link', { name: /instagram\.com\/patiltraders/ }).getAttribute('href') === 'https://instagram.com/patiltraders', 'the website and Instagram open the client\'s own pages');
  for (const k of ['Lead qualification', 'Assigned Business Associate', 'Source Telecaller', 'Demo status']) check((await dlg.innerText()).includes(k), `View Lead keeps: ${k}`);
  await page.setViewportSize({ width: 390, height: 900 });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1) && await dlg.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'nothing scrolls sideways at 390 px');
  await page.setViewportSize({ width: 1366, height: 900 });
  await dlg.getByRole('button', { name: 'View Business Research' }).click();
  const nav = await page.evaluate(() => window.nav);
  check(nav.length === 1 && nav[0].page === 'research' && nav[0].target.contactId === 'c-1', 'View Business Research opens the existing research page for this lead', nav);
  await page.keyboard.press('Escape');

  // ---- a lead from before the migration
  dlg = await openLead(page, 'Older');
  const old = await dlg.getByTestId('ba-business-details').innerText();
  check(old.includes('Kale Dairy') && old.includes('Satara') && old.includes('Retail') && old.includes('Menu on WhatsApp'), 'a lead without the new fields still shows what it has', old);
  check(/Website[\s\S]*Not given/.test(old) && /Instagram[\s\S]*Not given/.test(old), 'and says "Not given" for the website and Instagram');
  await page.keyboard.press('Escape');

  // ---- only http(s) links are clickable
  dlg = await openLead(page, 'Sneaky');
  const sneaky = dlg.getByTestId('ba-business-details');
  check(await sneaky.locator('a[href^="javascript:"]').count() === 0 && (await sneaky.innerText()).includes('javascript:alert(1)'), 'an unsafe website is shown as text, never a link');
  check(await sneaky.locator('a[href="not-a-link"]').count() === 0, 'and so is an Instagram value that is not a link');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL BUSINESS ASSOCIATE BUSINESS DETAILS BROWSER TESTS PASSED (${passed}) ===`);
