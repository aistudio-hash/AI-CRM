// Browser test of the Sales Department Head / CEO dashboard's new menu (pull request 1.3): five phone tabs, the Lead assignment workspace
// (Lead Assign and Sheet Upload are one Import leads tab), workspace tabs keeping each page's own address, an old address still opening its
// page, the CEO's Home opening on the Operations Dashboard. The real dashboard; the API and sign-in are fakes.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Sales Head navigation browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'sh-nav-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/sh_nav_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$|\/lib\/supabase$|\/context\/AuthContext$|notifications\/NotificationBell$|leave\/LeaveCenter$/ }, () => ({ path: stubs }));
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
const BASE = '/sales-head/dashboard/u1';
const open = async ({ who = 'dh', at = BASE, viewport = { width: 390, height: 844 } } = {}) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://sh.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto(`http://sh.test${at}`);
  await page.waitForFunction(() => typeof window.mount === 'function');
  await page.evaluate(w => window.mount(w, 0), who);
  await page.waitForTimeout(500);
  return { ctx, page };
};
const bar = page => page.getByRole('navigation', { name: 'Quick navigation' });
const pathOf = page => new URL(page.url()).pathname;
const selectedTab = (page, name) => page.getByRole('tablist', { name }).locator('[aria-selected="true"]').innerText();

try {
  {
    const { ctx, page } = await open();
    const labels = (await bar(page).getByRole('button').allInnerTexts()).map(s => s.trim());
    // (the Crocodial capabilities cannot be read from this fake server: like today, a manager then keeps the Crocodial entry)
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Leads', 'Assign', 'Crocodial', 'Team']), 'Department Head: phone tabs Home, Leads, Assign, Crocodial, Team', labels);
    await bar(page).getByRole('button', { name: 'Assign' }).click();
    check(pathOf(page) === `${BASE}/sheet-upload` && await selectedTab(page, 'Lead assignment sections') === 'Import leads', 'Assign opens Lead assignment › Import leads (its address is unchanged)', pathOf(page));
    await page.getByRole('tablist', { name: 'Lead assignment sections' }).getByRole('tab', { name: 'Calling lists' }).click();
    check(pathOf(page) === `${BASE}/telecaller-sheets`, 'Calling lists keeps the Telecaller Sheets address', pathOf(page));
    await page.goBack();
    await page.waitForTimeout(200);
    check(await selectedTab(page, 'Lead assignment sections') === 'Import leads', 'Back returns to the previous tab');
    await bar(page).getByRole('button', { name: 'Team' }).click();
    check(pathOf(page) === `${BASE}/team` && await selectedTab(page, 'Team sections') === 'Members and access', 'Team opens Members and access');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, 'nothing scrolls sideways', wide);
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ at: `${BASE}/leads/assign` });
    check(await selectedTab(page, 'Lead assignment sections') === 'Import leads', 'the old Lead Assign address opens under Lead assignment › Import leads');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'ceo', viewport: { width: 1280, height: 900 } });
    check(await selectedTab(page, 'Home sections') === 'Operations', 'CEO: Home opens on the Operations Dashboard');
    const menu = await page.getByRole('navigation', { name: 'Sales CEO navigation pages' }).innerText();
    check(/Crocodial/.test(menu) && /Lead assignment/.test(menu) && /Reports and income/.test(menu) && /Sales settings/.test(menu), 'CEO desktop menu: Crocodial (Integration), Lead assignment, Reports and income, Sales settings', menu);
    await ctx.close();
  }
  // (the stand-in database answers the Operations Dashboard's attendance call with nothing; a real one always returns its figures)
  const real = errors.filter(e => !/reading 'serverTime'/.test(e));
  check(real.length === 0, 'no page errors or native dialogs', real);
} finally {
  await browser.close();
}
console.log(`=== ${passed} SALES HEAD NAVIGATION BROWSER CHECKS PASSED ===`);
