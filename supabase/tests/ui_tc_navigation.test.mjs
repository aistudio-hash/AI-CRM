// Browser test of the Telecaller dashboard's navigation (pull request 1.2; design
// docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md Appendix A): the five phone tabs, Calling lists and My leads with
// their own addresses, Field visits and Crocodial as workspaces with tabs, old addresses landing on the new places, a demo notification
// opening Demos, and no Crocodial request on Home. The real dashboard; the API and sign-in are fakes.
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Telecaller navigation browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'tc-nav-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/tc_nav_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$|\/lib\/supabase$|\/context\/AuthContext$|notifications\/NotificationBell$|notifications\/NotificationsPage$|leave\/LeaveCenter$/ }, () => ({ path: stubs }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.error('not ok - this test needs a build (npm run build) for its styles'); process.exit(1); }
const css = readFileSync(path.join('dist/assets', cssFile), 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const errors = [];
const BASE = '/telecaller/dashboard/u1';
const open = async ({ at = BASE, viewport = { width: 390, height: 844 } } = {}) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://tc.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto(`http://tc.test${at}`);
  await page.waitForFunction(() => typeof window.mount === 'function');
  await page.evaluate(() => window.mount('tc', 0));
  await page.waitForTimeout(400);
  return { ctx, page };
};
const bar = page => page.getByRole('navigation', { name: 'Quick navigation' });
const pathOf = page => new URL(page.url()).pathname;
const selectedTab = (page, name) => page.getByRole('tablist', { name }).locator('[aria-selected="true"]').innerText();

try {
  {
    const { ctx, page } = await open();
    const labels = (await bar(page).getByRole('button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Calling', 'Leads', 'Appointo', 'Crocodial']), 'phone tabs: Home, Calling, Leads, Appointo, Crocodial', labels);
    const calls = await page.evaluate(() => window.__calls.slice());
    check(!calls.some(c => c.startsWith('/crocodial/')), 'Home asks nothing of Crocodial (it moved to its own workspace)', calls);
    await bar(page).getByRole('button', { name: 'Calling' }).click();
    check(pathOf(page) === `${BASE}/calling-lists`, 'Calling opens Calling lists', pathOf(page));
    await bar(page).getByRole('button', { name: 'Leads' }).click();
    check(pathOf(page) === `${BASE}/my-leads`, 'Leads opens My leads', pathOf(page));
    await bar(page).getByRole('button', { name: 'Crocodial' }).click();
    check(await selectedTab(page, 'Crocodial sections') === 'My calls', 'Crocodial opens on My calls');
    await page.getByRole('tablist', { name: 'Crocodial sections' }).getByRole('tab', { name: 'Crocodial leads' }).click();
    check(pathOf(page) === `${BASE}/crocodial/leads`, 'Crocodial › My leads has its own address', pathOf(page));
    await page.goBack();
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/crocodial` && await selectedTab(page, 'Crocodial sections') === 'My calls', 'Back returns to the previous tab');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('crm:open-sync', { detail: { audience: 'telecaller', page: 'demos', leadId: 'l1' } })));
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/demos`, 'a demo notification opens Appointo', pathOf(page));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, 'nothing scrolls sideways', wide);
    await ctx.close();
  }
  {
    // a tapped Sales Motivation push: the CRM opened on /?open=notifications (stage 6) shows the Notification Center
    const { ctx, page } = await open({ at: `${BASE}?open=notifications` });
    check(pathOf(page) === `${BASE}/notifications` && await page.getByTestId('notifications-page').count() === 1, 'a tapped motivation push opens the Notification Center', pathOf(page));
    await ctx.close();
  }
  {
    // ... and with the CRM already open, the service worker's message does the same
    const { ctx, page } = await open();
    check(pathOf(page) === BASE, 'the Telecaller starts on Home', pathOf(page));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('crm:open-notification-center')));
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/notifications`, 'a tapped push while the CRM is open opens the Notification Center', pathOf(page));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ at: `${BASE}/field-visit-my-visits` });
    check(await selectedTab(page, 'Field visits sections') === 'My visits', 'the old My Field Visits address opens Field visits › My visits');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ at: `${BASE}/tasks`, viewport: { width: 1280, height: 900 } });
    check(pathOf(page) === `${BASE}/tasks`, 'the old Tasks address is kept as typed');
    const menu = await page.getByRole('navigation', { name: 'Telecaller navigation pages' }).innerText();
    check(/Calling lists/.test(menu) && /My leads/.test(menu) && /My performance/.test(menu) && /Field visits/.test(menu) && !/\bTasks\b/.test(menu), 'desktop menu: the new names, no "Tasks"', menu);
    check(await page.getByRole('navigation', { name: 'Telecaller navigation pages' }).getByRole('button', { name: /Calling lists/ }).getAttribute('aria-current') === 'page', 'the old Tasks address opens Calling lists');
    await ctx.close();
  }
  // ---- My performance: the score first, the calls beside it (Sales performance stage 5)
  {
    const { ctx, page } = await open({ viewport: { width: 1280, height: 900 } });
    await page.getByRole('navigation', { name: 'Telecaller navigation pages' }).getByRole('button', { name: /My performance/ }).click();
    await page.getByTestId('my-sales-performance').waitFor();
    check(pathOf(page) === `${BASE}/my-performance` && await selectedTab(page, 'My performance sections') === 'My score', 'My performance opens on My score', pathOf(page));
    await page.getByRole('tab', { name: 'My calls' }).click(); await page.getByTestId('my-call-performance').waitFor();
    check(pathOf(page) === `${BASE}/my-performance/calls` && await page.getByTestId('my-sales-performance').count() === 0, 'My call performance is its second tab', pathOf(page));
    await ctx.close();
  }
  check(errors.length === 0, 'no page errors or native dialogs', errors);
} finally {
  await browser.close();
}
console.log(`=== ${passed} TELECALLER NAVIGATION BROWSER CHECKS PASSED ===`);
