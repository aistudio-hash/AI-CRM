// Browser test: the Sales Executive's Leads list (LeadsView with `appointo`) has "Send to Appointo" next to Edit; it opens the Telecaller's
// demo booking form (BookDemoDialog, Assign mode) with the business details (business name editable, never the customer name); the list is
// unchanged without `appointo` (other roles). The booking itself is the existing demo_book, unchanged.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) { try { ({ chromium } = require(p)); break; } catch { /* next */ } }
if (!chromium) { console.log('SKIPPED - Playwright is not installed'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({ entryPoints: ['supabase/tests/ui/se_send_to_appointo_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' }, plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/auth_stub_se.tsx') })); } }] });
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
const lead = { id: 'lead-se', lifecycleStage: 'LEAD', leadStatus: 'NEW', name: 'Ravi Kumar', company: 'Ravi Kumar', phone: '+919866600009', whatsapp: null, email: null, city: null, address: null,
  businessCategory: null, leadSource: 'Field visit', services: [], createdAt: '2026-12-10T10:00:00Z', updatedAt: '2026-12-10T10:00:00Z', nextFollowUpAt: null, paymentWorkflow: 'NONE' };
const calls = [];
async function api(route) {
  const p = new URL(route.request().url()).pathname.replace('/api/v1', '');
  calls.push(p);
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/pipeline/customers') return ok({ items: [lead], total: 1, page: 1, pageSize: 20 });
  if (p === '/demo-pipeline/leads/lead-se') return ok({ lead: { id: 'lead-se', name: 'Ravi Kumar', company: 'Ravi Kumar', phone: '+919866600009', language: null, country: 'IN', timezone: 'Asia/Kolkata' },
    business: { name: null, category: null, city: null, address: null, email: null, website: null, instagram: null, hasContact: false },
    services: [], products: [{ serviceCode: 'STARTER', name: 'Starter package', durationMinutes: 45, bufferMinutes: 15, configured: true }], existingBa: null, upcoming: [] });
  if (/business-associates$/.test(p)) return ok({ items: [], reason: null });
  if (p === '/demo-pipeline/appointo/status') return ok({ enabled: true, items: [] }); // #542's status line under the row: nothing sent yet
  if (p.startsWith('/lead-scope') || p.includes('counts')) return ok({});
  return ok([]);
}
let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const browser = await chromium.launch();
try {
  let page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base); await page.evaluate(() => window.mount(true));
  const btn = page.getByRole('button', { name: 'Send Ravi Kumar to Appointo' });
  await btn.waitFor();
  check(await page.getByRole('button', { name: 'Edit lead Ravi Kumar' }).isVisible(), 'Send to Appointo sits next to the existing Edit button');
  await btn.click();
  await page.getByText('Assign Business Associate').first().waitFor();
  const sec = page.getByTestId('business-details');
  check(await sec.isVisible(), 'it opens the same booking form as the Telecaller, with Business details');
  check((await sec.innerText()).includes('Ravi Kumar') && (await sec.innerText()).includes('9866600009'), 'customer name and number are fetched');
  check(await sec.getByLabel('Business name').inputValue() === '' && await sec.getByLabel('Business name').isEditable(), 'business name is editable and never the customer name');
  for (const l of ['Business category', 'City', 'Area / address', 'Website', 'Instagram', 'Customer requirements']) check(await sec.getByLabel(l, { exact: false }).count() === 1, `the form asks: ${l}`);
  check(await page.locator('#bd-svc').isVisible() && await page.locator('#bd-tz').isVisible(), 'product, language, time zone and scheduling are the existing ones');
  check(errs.length === 0, 'no page errors', errs);
  await page.close();
  page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.route('**/api/v1/**', api);
  await page.goto(base); await page.evaluate(() => window.mount(false));
  await page.getByRole('button', { name: 'Edit lead Ravi Kumar' }).waitFor();
  check(await page.getByRole('button', { name: /to Appointo/ }).count() === 0, 'other roles\' lead lists are unchanged');
} finally { await browser.close(); srv.close(); }
console.log(`=== ALL SALES EXECUTIVE SEND TO APPOINTO BROWSER TESTS PASSED (${passed}) ===`);
