// Browser test of the Actions menu on Demo Management / Assigned Leads (src/components/business-associate/AssignedLeadsPage.tsx), against a
// fake API: with one lead in the table and a short window (the case reported on the test site, where the table's scroll box cut the menu
// off), the whole menu is visible and every item can be clicked; it opens above the button when there is no room below; Escape and a click
// outside close it; an item opens its dialog; on a phone the card's menu stays on the screen.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the actions menu browser test did not run'); process.exit(0); }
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

const lead = {
  id: 'c-1', leadId: 'lead-1', clientName: 'Siya Test', businessName: null, phone: '+919800000001', email: null, location: null, businessCategory: null,
  requirements: null, callRemarks: null, handoverNote: null, interestedServices: [], leadTemperature: null, callStatus: null, stage: 'LEAD',
  demoRequired: true, demoStatus: 'DEMO_REQUIRED', demoStatusChangedAt: '2026-12-10T10:51:00Z', demo: null, followUpDate: null,
  sourceTelecaller: { id: 'tc', name: 'Tara Caller' }, assignedBa: { id: 'ba', name: 'Bina BA' }, assignedAt: '2026-12-10T10:51:00Z', lastUpdated: '2026-12-10T10:51:00Z'
};
const metrics = { today: '2026-12-10', totalAssignedLeads: 22, hotLeads: 1, mediocreLeads: 18, coldLeads: 0, pendingDemos: 1, upcomingDemos: 2, todaysDemos: 1, completedDemos: 0, cancelledDemos: 0, pendingFollowUps: 0 };
async function api(route) {
  const p = new URL(route.request().url()).pathname.replace('/api/v1', '');
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/ba/assigned-leads') return ok({ total: 1, page: 1, pageSize: 20, demoStatusCounts: { DEMO_REQUIRED: 1 }, items: [lead] });
  if (p === '/ba/metrics') return ok(metrics);
  return ok(null);
}

let failed = 0, passed = 0;
const check = (name, cond) => { if (cond) { passed++; console.log(`ok - ${name}`); } else { failed++; console.log(`FAIL - ${name}`); } };
const browser = await chromium.launch();
const ITEMS = ['Open client', 'Business Research', 'Quick look', 'Contact Client', 'Schedule Demo', 'Schedule Follow-up'];
// every item is inside the window and is what a click at its centre would hit (nothing covers or clips it)
const allClickable = page => page.evaluate(names => {
  const menu = document.querySelector('[data-testid="ba-actions-menu"]');
  if (!menu) return 'no menu';
  const m = menu.getBoundingClientRect();
  if (m.top < 0 || m.left < 0 || m.bottom > innerHeight || m.right > innerWidth) return `menu outside the window ${JSON.stringify(m)}`;
  for (const el of menu.querySelectorAll('[role="menuitem"]')) {
    if (!names.includes(el.textContent) && !el.textContent.startsWith('Mark')) continue;
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!el.contains(hit)) return `${el.textContent} is covered`;
  }
  return 'ok';
}, ITEMS);
try {
  // ---- a computer with a short window: one lead in the table, as on the test site
  const page = await browser.newPage({ viewport: { width: 1366, height: 640 } });
  await page.route('**/api/v1/**', api);
  await page.goto(base); await page.evaluate(() => window.mount());
  const btn = page.locator('[data-testid="assigned-leads-table"]').getByRole('button', { name: 'Actions for Siya Test' });
  await btn.waitFor();
  await btn.scrollIntoViewIfNeeded();
  // keep the button near the bottom of the window (the cards above the table are gone), so the menu has no room below it
  const bb = await btn.boundingBox();
  await page.setViewportSize({ width: 1366, height: Math.min(640, Math.ceil(bb.y + bb.height + 60)) });
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  const menu = page.getByRole('menu', { name: 'Actions for Siya Test' });
  await menu.waitFor();
  check('one menu opens', await page.getByRole('menu').count() === 1);
  check('the menu is not inside the table scroll box', await menu.evaluate(el => !el.closest('.overflow-x-auto')));
  for (const n of ITEMS) check(`the menu lists ${n}`, await menu.getByRole('menuitem', { name: n, exact: true }).count() === 1);
  check('no status is set by hand any more (Demo Pending, Proposed, Confirmed, Follow-up Required)',
    await menu.getByRole('menuitem', { name: /^Mark (Demo Pending|Demo Proposed|Demo Confirmed|Follow-up Required)$/ }).count() === 0);
  check('the whole menu is on screen and every item can be clicked', (await allClickable(page)) === 'ok');
  const b = await btn.boundingBox(), m = await menu.boundingBox();
  const roomBelow = page.viewportSize().height - (b.y + b.height);
  check('the menu sits next to its button', Math.abs(m.y - (b.y + b.height)) < 12 || Math.abs(m.y + m.height - b.y) < 12);
  if (roomBelow < m.height) check('with no room below, the menu opens above the button', m.y + m.height <= b.y + 1);
  check('the button says the menu is open', await btn.getAttribute('aria-expanded') === 'true');
  await page.keyboard.press('Escape');
  check('Escape closes the menu', await page.getByRole('menu').count() === 0);
  check('focus returns to the button', await btn.evaluate(el => el === document.activeElement));
  await btn.click(); await menu.waitFor();
  await page.mouse.click(5, 5);
  check('a click outside closes the menu', await page.getByRole('menu').count() === 0);
  await btn.click(); await menu.waitFor();
  await btn.click();
  check('the button closes its own menu', await page.getByRole('menu').count() === 0);
  await btn.click();
  await menu.getByRole('menuitem', { name: 'Schedule Follow-up' }).click();
  check('Schedule Follow-up opens its dialog and closes the menu', await page.getByRole('dialog').count() === 1 && await page.getByRole('menu').count() === 0);
  const statuses = await page.locator('#al-demo option').allInnerTexts();
  check('the demo status choices are exactly Demo Ready, Demo Scheduled and Demo Done', JSON.stringify(statuses.map(t => t.replace(/ \(\d+\)$/, ''))) === JSON.stringify(['All demo statuses', 'Demo Ready', 'Demo Scheduled', 'Demo Done']));
  await page.close();

  // ---- a phone: the card's button, and the menu stays on the screen
  const phone = await browser.newPage({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });
  await phone.route('**/api/v1/**', api);
  await phone.goto(base); await phone.evaluate(() => window.mount());
  const pbtn = phone.locator('ul').getByRole('button', { name: 'Actions for Siya Test' });
  await pbtn.waitFor();
  await pbtn.scrollIntoViewIfNeeded();
  await pbtn.click();
  await phone.getByRole('menu', { name: 'Actions for Siya Test' }).waitFor();
  check('phone: one menu opens', await phone.getByRole('menu').count() === 1);
  check('phone: the whole menu is on screen and every item can be clicked', (await allClickable(phone)) === 'ok');
  check('phone: nothing scrolls sideways', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.close();
} finally {
  await browser.close(); srv.close();
}
console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
