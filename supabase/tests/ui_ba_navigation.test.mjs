// Browser test of the Sales dashboard's new navigation (Business Associate and Sales Executive; design
// docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.3): the five phone tabs of each role, the Demos workspace and
// its tabs with their own addresses, Back between tabs, a Sales Executive without hand-overs never reaching Demos (by menu or by address),
// one who held a hand-over finding them, old addresses and a hand-over notification landing on the new tabs, and global search finding a
// tab. The real dashboard; the API and sign-in are fakes.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Sales dashboard navigation browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'ba-nav-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/ba_nav_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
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
const BASE = '/business-associate/dashboard/u1';
const open = async ({ who, held = 0, at = BASE, viewport = { width: 390, height: 844 } }) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://ba.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto(`http://ba.test${at}`);
  await page.evaluate(([w, h]) => window.mount(w, h), [who, held]);
  await page.waitForTimeout(400);
  return { ctx, page };
};
const bar = page => page.getByRole('navigation', { name: 'Quick navigation' });
const pathOf = page => new URL(page.url()).pathname;
const tabsOf = async (page, name) => (await page.getByRole('tablist', { name }).getByRole('tab').allInnerTexts()).map(s => s.trim());
const selectedTab = (page, name) => page.getByRole('tablist', { name }).locator('[aria-selected="true"]').innerText();

try {
  // ---- a Business Associate on a phone
  {
    const { ctx, page } = await open({ who: 'ba' });
    const labels = (await bar(page).getByRole('button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Leads', 'Appointo', 'Crocodial', 'Tasks']), 'BA: phone tabs Home, Leads, Appointo, Crocodial, Tasks', labels);
    await bar(page).getByRole('button', { name: 'Appointo' }).click();
    await page.getByRole('tablist', { name: 'Appointo sections' }).waitFor();
    check(pathOf(page) === `${BASE}/demos`, 'BA: Appointo keeps the Demos address', pathOf(page));
    check(JSON.stringify(await tabsOf(page, 'Appointo sections')) === JSON.stringify(['To schedule', 'Upcoming', 'History', 'Meeting notes', 'Dashboard', 'My availability']), 'BA: the Appointo tabs (the handed-over leads are Sales pipeline › My clients)');
    check(await selectedTab(page, 'Appointo sections') === 'To schedule', 'BA: Appointo opens on To schedule');
    await page.getByRole('tablist', { name: 'Appointo sections' }).getByRole('tab', { name: 'Upcoming', exact: true }).click();
    check(pathOf(page) === `${BASE}/demos/scheduled`, 'BA: a tab has its own address', pathOf(page));
    await page.goBack();
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/demos` && await selectedTab(page, 'Appointo sections') === 'To schedule', 'BA: Back returns to the previous tab');
    check(await bar(page).getByRole('button', { name: 'Appointo' }).getAttribute('aria-current') === 'page', 'BA: the Appointo phone tab stays marked');
    // a hand-over notification opens the client in Sales pipeline › My clients
    await page.evaluate(() => window.openSync({ audience: 'ba', page: 'assigned-leads', contactId: 'c1' }));
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/pipeline` && await selectedTab(page, 'Sales pipeline sections') === 'My clients', 'BA: a hand-over notification opens Sales pipeline › My clients', pathOf(page));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, 'BA: nothing scrolls sideways', wide);
    await ctx.close();
  }
  // ---- a tapped Sales Motivation push (stage 6): opened from the address, and with the CRM already open
  for (const who of ['ba', 'se']) {
    {
      const { ctx, page } = await open({ who, at: `${BASE}?open=notifications` });
      check(pathOf(page) === `${BASE}/notifications`, `${who.toUpperCase()}: a tapped motivation push opens the Notification Center`, pathOf(page));
      await ctx.close();
    }
    {
      const { ctx, page } = await open({ who });
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('crm:open-notification-center')));
      await page.waitForTimeout(200);
      check(pathOf(page) === `${BASE}/notifications`, `${who.toUpperCase()}: a tapped push while the CRM is open opens the Notification Center`, pathOf(page));
      await ctx.close();
    }
  }
  // ---- Sales pipeline opens on My clients; the Next step button takes the Business Associate where that step is done
  {
    const { ctx, page } = await open({ who: 'ba', at: `${BASE}/pipeline` });
    check(await selectedTab(page, 'Sales pipeline sections') === 'My clients', 'BA: Sales pipeline opens on My clients');
    const step = page.getByRole('button', { name: 'Mark demo done: Ravi Sweets' }).first();
    await step.waitFor();
    await step.click();
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/demos` && await selectedTab(page, 'Appointo sections') === 'To schedule', 'BA: Mark demo done opens Appointo › To schedule (its Actions menu marks the demo done)', pathOf(page));
    await ctx.close();
  }
  // ---- Customer follow-ups points to the handed-over clients' follow-ups (Sales pipeline › My clients › Follow-up required)
  {
    const { ctx, page } = await open({ who: 'ba', at: `${BASE}/follow-ups` });
    const note = page.getByTestId('ba-client-follow-ups');
    await note.waitFor();
    await note.getByRole('button', { name: 'Open client follow-ups' }).click();
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/pipeline` && await selectedTab(page, 'Sales pipeline sections') === 'My clients', 'BA: Customer follow-ups links to the handed-over clients\' follow-ups in My clients', pathOf(page));
    await ctx.close();
  }
  // ---- old addresses
  {
    const { ctx, page } = await open({ who: 'ba', at: `${BASE}/demo-schedule` });
    check(await selectedTab(page, 'Appointo sections') === 'Upcoming', 'old Demo Schedule address opens Appointo › Upcoming');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'ba', at: `${BASE}/availability` });
    check(await selectedTab(page, 'Appointo sections') === 'My availability', 'the old My availability address opens Appointo › My availability');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'se', at: `${BASE}/field-visit-all-leads` });
    check(await selectedTab(page, 'Field visits sections') === 'Overview', 'old All Leads (field visit) address opens Field visits › Overview');
    await ctx.close();
  }
  // ---- a Sales Executive who never held a hand-over
  {
    const { ctx, page } = await open({ who: 'se', held: 0, at: `${BASE}/demo-management` });
    const labels = (await bar(page).getByRole('button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Visits', 'Add lead', 'Crocodial', 'Tasks']), 'Sales Executive: phone tabs Home, Visits, Add lead, Crocodial, Tasks', labels);
    check(pathOf(page) === BASE && !(await page.getByRole('tablist', { name: 'Appointo sections' }).count()), 'Sales Executive: a Business Associate demo address opens Home', pathOf(page));
    await bar(page).getByRole('button', { name: 'Visits' }).click();
    check(pathOf(page) === `${BASE}/field-visits`, 'Sales Executive: Visits opens Field visits', pathOf(page));
    await bar(page).getByRole('button', { name: 'Add lead' }).click();
    check(pathOf(page) === `${BASE}/add-lead` && await bar(page).getByRole('button', { name: 'Add lead' }).getAttribute('aria-current') === 'page', 'Sales Executive: Add lead opens the form and is marked', pathOf(page));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'se', held: 0, viewport: { width: 1280, height: 900 } });
    const menu = await page.getByRole('navigation', { name: 'Sales navigation pages' }).innerText();
    check(!/\bDemos\b/.test(menu) && /Appointo/.test(menu) && /Field visits/.test(menu) && /Sales pipeline/.test(menu) && /Customer follow-ups/.test(menu), 'Sales Executive desktop menu: Appointo (My appointments), no Demos; the new names', menu);
    await ctx.close();
  }
  // ---- Appointo V1: a Sales Executive's My appointments (the demos of the leads they added)
  {
    const { ctx, page } = await open({ who: 'se', held: 0, viewport: { width: 1280, height: 900 }, at: `${BASE}/demos` });
    await page.getByTestId('my-appointments').waitFor();
    const row = await page.getByTestId('my-appointment-row').first().innerText();
    check(/Field Lead One/.test(row) && /Presenter: Bina BA/.test(row) && /Client's Business Associate: Ravi BA/.test(row), 'Sales Executive: /demos opens My appointments with the presenter and the client\'s BA', row);
    check(await page.getByRole('link', { name: /meeting link for Field Lead One/ }).getAttribute('href') === 'https://meet.google.com/abc-defg-hij', 'and the meeting link');
    const calls = await page.evaluate(() => window.__calls.slice());
    check(calls.some(c => c.startsWith('/field-visits/my-added-leads') && c.includes('status=DEMO')), 'it asks only for the leads with a demo', calls);
    await ctx.close();
  }
  // ---- a Sales Executive who still holds a hand-over
  {
    const { ctx, page } = await open({ who: 'se', held: 1, at: `${BASE}/assigned-leads` });
    await page.getByRole('tablist', { name: 'Appointo sections' }).waitFor();
    check(await selectedTab(page, 'Appointo sections') === 'All handovers', 'Sales Executive who held a hand-over: the old Assigned Leads address opens Appointo › All handovers');
    check((await tabsOf(page, 'Appointo sections')).includes('Project scope'), 'and their Project scope is under Appointo');
    check((await tabsOf(page, 'Appointo sections')).includes('My appointments'), 'and their My appointments');
    await ctx.close();
  }
  // ---- Home's "Today" (pull request 1.5)
  {
    const { ctx, page } = await open({ who: 'se', held: 0 });
    await page.getByRole('region', { name: 'Today' }).getByRole('button', { name: 'Add a lead' }).click();
    check(pathOf(page) === `${BASE}/add-lead`, 'Sales Executive Home: Add a lead opens the form', pathOf(page));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ who: 'ba' });
    await page.getByRole('region', { name: 'Today' }).getByRole('button', { name: /Waiting for a demo slot/ }).click();
    check(pathOf(page) === `${BASE}/demos` && await selectedTab(page, 'Appointo sections') === 'To schedule', 'Business Associate Home: Waiting for a demo slot opens Appointo › To schedule', pathOf(page));
    await ctx.close();
  }
  // ---- search finds a tab; the request count on opening Home
  {
    const { ctx, page } = await open({ who: 'ba', viewport: { width: 1280, height: 900 } });
    const calls = await page.evaluate(() => window.__calls.slice());
    console.log(`  (requests while opening Home as a Business Associate: ${calls.length}: ${[...new Set(calls)].join(', ')})`);
    check(calls.filter(c => c === '/ba/metrics').length === 1, 'opening Home asks /ba/metrics once', calls);
    await page.keyboard.press('Control+k');
    await page.getByTestId('command-palette').waitFor();
    await page.keyboard.type('Upcoming');
    await page.getByRole('option', { name: /Upcoming/ }).first().click();
    await page.waitForTimeout(200);
    check(pathOf(page) === `${BASE}/demos/scheduled`, 'global search finds Appointo › Upcoming and opens it', pathOf(page));
    await ctx.close();
  }
  // ---- My performance (Sales performance stage 5)
  for (const who of ['ba', 'se']) {
    const { ctx, page } = await open({ who, at: `${BASE}/my-performance` });
    await page.getByTestId('my-sales-performance').waitFor();
    check(pathOf(page) === `${BASE}/my-performance` && await page.getByRole('heading', { name: 'My performance' }).count() === 1, `${who === 'ba' ? 'Business Associate' : 'Sales Executive'}: My performance opens by its address`, pathOf(page));
    await ctx.close();
  }
  check(errors.length === 0, 'no page errors or native dialogs', errors);
} finally {
  await browser.close();
}
console.log(`=== ${passed} SALES DASHBOARD NAVIGATION BROWSER CHECKS PASSED ===`);
