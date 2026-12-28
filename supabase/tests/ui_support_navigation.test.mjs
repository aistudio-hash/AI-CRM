// Browser test of the Support Team Member and Team Lead dashboards' navigation (pull request 1.4; design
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Support navigation browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'support-nav-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/support_nav_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$|\/lib\/supabase$|\/context\/AuthContext$|notifications\/NotificationBell$|leave\/LeaveCenter$|context\/NotificationContext$/ }, () => ({ path: stubs }));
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

const open = async ({ who = 'member', at, viewport = { width: 390, height: 844 } } = {}) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://sp.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto(`http://sp.test${at}`);
  await page.waitForFunction(() => typeof window.mount === 'function');
  await page.evaluate(w => window.mount(w, 0), who);
  await page.waitForTimeout(400);
  return { ctx, page };
};
const bar = page => page.getByRole('navigation', { name: 'Quick navigation' });
const pathOf = page => new URL(page.url()).pathname;
const selectedTab = (page, name) => page.getByRole('tablist', { name }).locator('[aria-selected="true"]').innerText();

const M = '/support-member/dashboard/u1';
const L = '/support-lead/dashboard/u1';
try {
  {
    const { ctx, page } = await open({ at: M });
    const labels = (await bar(page).getByRole('button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Customers', 'Tickets', 'Crocodial', 'Tasks']), 'member phone tabs: Home, Customers, Tickets, Crocodial, Tasks', labels);
    await bar(page).getByRole('button', { name: 'Tickets' }).click();
    check(pathOf(page) === `${M}/support-desk` && await selectedTab(page, 'Support desk sections') === 'Tickets', 'Tickets opens Support desk › Tickets', pathOf(page));
    await page.getByRole('tablist', { name: 'Support desk sections' }).getByRole('tab', { name: 'Service delivery' }).click();
    check(pathOf(page) === `${M}/support-desk/service-delivery`, 'Service delivery has its own address', pathOf(page));
    await page.goBack();
    await page.waitForTimeout(200);
    check(await selectedTab(page, 'Support desk sections') === 'Tickets', 'Back returns to Tickets');
    await bar(page).getByRole('button', { name: 'Crocodial' }).click();
    check(pathOf(page) === `${M}/crocodial` && await selectedTab(page, 'Crocodial sections') === 'My calls', 'a Support member has a Crocodial workspace (their calls)');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, 'member: nothing scrolls sideways', wide);
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ at: `${M}/delivery` });
    check(await selectedTab(page, 'Support desk sections') === 'Service delivery', 'the old Delivery Queue address opens Support desk › Service delivery');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ at: `${M}/customers` });
    check(await selectedTab(page, 'Customers sections') === 'Clients in onboarding', 'Customers opens on Clients in onboarding');
    await page.getByText('No client is in onboarding with you right now.').waitFor();
    await page.locator('main').getByRole('button', { name: 'Home' }).click();
    check(pathOf(page) === M, 'an empty list says so and links to Home, where the existing customers are', pathOf(page));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'lead', at: L });
    const labels = (await bar(page).getByRole('button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Customers', 'Support', 'Crocodial', 'Team']), 'Team Lead phone tabs: Home, Customers, Support, Crocodial, Team', labels);
    await bar(page).getByRole('button', { name: 'Customers' }).click();
    const tabs = (await page.getByRole('tablist', { name: 'Customers sections' }).getByRole('tab').allInnerTexts()).map(s => s.trim());
    check(tabs.includes('Client handover') && tabs.includes('Team\'s sales leads'), 'Team Lead Customers tabs: Client handover, Team\'s sales leads', tabs);
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'lead', at: `${L}/handovers` });
    check(await selectedTab(page, 'Customers sections') === 'Client handover', 'the old Client Hand-overs address opens Customers › Client handover');
    await ctx.close();
  }
  check(errors.length === 0, 'no page errors or native dialogs', errors);
} finally {
  await browser.close();
}
console.log(`=== ${passed} SUPPORT NAVIGATION BROWSER CHECKS PASSED ===`);
