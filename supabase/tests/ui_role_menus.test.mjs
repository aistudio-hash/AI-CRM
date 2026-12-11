// Browser test of project 4's remaining role menus (docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the
// owner): each dashboard's desktop workspaces, its five phone tabs, and pages opened through a workspace and its tabs. The real dashboards;
// the API and sign-in are fakes (supabase/tests/ui/role_menus_harness.tsx).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the role menus browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'role-menus-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/role_menus_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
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
const open = async (which, viewport) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  // (the stand-in database answers every direct query with nothing: the payout count's reader then fails on null; not a menu matter)
  page.on('pageerror', e => { if (!/reading 'requested'/.test(e.message)) errors.push(`${which}: ${e.message}`); });
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://rm.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto('http://rm.test/');
  await page.waitForFunction(() => typeof window.mount === 'function');
  await page.evaluate(w => { localStorage.clear(); window.mount(w); }, which);
  await page.waitForTimeout(400);
  return { ctx, page };
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const bar = page => page.getByRole('navigation', { name: 'Quick navigation' });
const barLabels = async page => (await bar(page).getByRole('button').allInnerTexts()).map(t => t.replace(/\s+\d+$/, '').trim());
const selectedTab = (page, name) => page.getByRole('tablist', { name }).locator('[aria-selected="true"]').innerText();
/** One dashboard: the desktop workspaces it must show, its phone tabs, and a [workspace, tab] it must open. */
async function menuOf(which, { workspaces, phone, open: [ws, tab, first] }) {
  let { ctx, page } = await open(which, DESKTOP);
  const nav = page.getByRole('navigation').first();
  for (const name of workspaces) check(await nav.getByRole('button', { name, exact: true }).first().isVisible(), `${which}: the menu has ${name}`);
  await nav.getByRole('button', { name: ws, exact: true }).first().click();
  check(await selectedTab(page, `${ws} sections`) === first, `${which}: ${ws} opens on ${first}`);
  await page.getByRole('tablist', { name: `${ws} sections` }).getByRole('tab', { name: tab, exact: true }).click();
  check(await selectedTab(page, `${ws} sections`) === tab, `${which}: the ${tab} tab opens`);
  await ctx.close();
  ({ ctx, page } = await open(which, PHONE));
  await bar(page).waitFor();
  const labels = await barLabels(page);
  check(JSON.stringify(labels) === JSON.stringify(phone), `${which}: phone tabs ${phone.join(', ')}`, labels);
  await bar(page).getByRole('button', { name: new RegExp(`^${ws}`) }).first().click().catch(() => undefined);
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${which}: nothing scrolls sideways on a phone`);
  await ctx.close();
}

try {
  await menuOf('accounts', { workspaces: ['Home', 'Payments', 'Finance', 'Reports', 'Notifications', 'Chat', 'Raise an issue'],
    phone: ['Home', 'Payments', 'Finance', 'Reports', 'Me'], open: ['Payments', 'Monthly plans', 'Confirmation'] });
  await menuOf('consultant', { workspaces: ['Customers', 'Client portal', 'Daily reports', 'Chat', 'Notifications', 'Raise an issue'],
    phone: ['Customers', 'Documents', 'Reports', 'Chat', 'Me'], open: ['Customers', 'Follow-ups', 'Customers'] });
  await menuOf('verifier', { workspaces: ['Customers', 'Client portal'], phone: ['Customers', 'Documents', 'Reports', 'Chat', 'Me'], open: ['Customers', 'Verification', 'Customers'] });
  {
    // the Recruiter keeps the desktop menu and gets five phone tabs
    const { ctx, page } = await open('recruiter', PHONE);
    await bar(page).waitFor();
    const labels = await barLabels(page);
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Calls', 'Candidates', 'Interviews', 'Reports']), 'recruiter: phone tabs Home, Calls, Candidates, Interviews, Reports', labels);
    await bar(page).getByRole('button', { name: /^Interviews/ }).click();
    check(new URL(page.url()).pathname.endsWith('/interviews'), 'recruiter: Interviews opens its own address', page.url());
    await ctx.close();
  }
  await menuOf('super-admin', { workspaces: ['Home', 'Company', 'Money and reports', 'Appointo', 'AI Studio', 'Automations', 'Governance', 'Communication'],
    phone: ['Home', 'Company', 'Reports', 'Automations', 'Help'], open: ['Automations', 'Lead tags', 'Lead WhatsApp'] });
  // the General team member and Team Lead keep their desktop menus and get five phone tabs
  for (const [which, more] of [['general-member', 'Customers'], ['general-lead', 'Customers']]) {
    const { ctx, page } = await open(which, PHONE);
    await bar(page).waitFor();
    const labels = await barLabels(page);
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Leads', 'Customers', 'Tasks', 'Me']), `${which}: phone tabs Home, Leads, Customers, Tasks, Me`, labels);
    await bar(page).getByRole('button', { name: new RegExp(`^${more}`) }).click();
    // the tab is marked once its page has opened: wait for it (at most 5 s), then check
    await bar(page).locator('[aria-current="page"]', { hasText: more }).first().waitFor({ timeout: 5000 }).catch(() => {});
    check(await bar(page).getByRole('button', { name: new RegExp(`^${more}`) }).getAttribute('aria-current') === 'page', `${which}: ${more} opens and is marked`);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${which}: nothing scrolls sideways on a phone`);
    await ctx.close();
  }
  check(errors.length === 0, 'no page errors or native dialogs', errors);
} finally {
  await browser.close();
}
console.log(`=== ${passed} ROLE MENUS BROWSER CHECKS PASSED ===`);
