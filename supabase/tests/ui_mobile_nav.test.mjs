// Browser test of the phone bottom bar and the explained More menu (design 2026-12-04, 5.4 Part A): five buttons (the role's four pages +
// More), More lists the whole current menu with one line on each item, choosing from it opens the page like the side menu does, the bar
// never covers the end of a page, and from 1024 px (desktop) it is gone and the side menu is unchanged.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the bottom bar browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
if (!css) { console.log('SKIPPED - run npm run build first (the bar is hidden by Tailwind classes, so the test needs the built CSS)'); process.exit(0); }
const built = await build({
  entryPoints: ['supabase/tests/ui/mobile_nav_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/notice_board_supabase_stub.ts') }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/chat_extras_auth_stub.ts') }));
    b.onResolve({ filter: /context\/NotificationContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/department_head_notifications_stub.tsx') }));
  } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.__profile={id:"00000000-0000-4000-8000-0000000000e1",fullName:"Priya Caller",role:"TEAM_MEMBER"}</script><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const which = process.argv[2] || 'all';
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }

async function open(mode, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await page.evaluate(m => window.mount(m), mode);
  return { page, ctx, errors };
}
const bar = page => page.getByTestId('mobile-bottom-bar');

async function phoneChecks(mode) {
  const { page, ctx, errors } = await open(mode, { width: 390, height: 844 });
  await bar(page).waitFor({ timeout: 10000 }).catch(() => undefined);
  check(await bar(page).isVisible(), `${typeof mode === 'string' ? mode : 'member'}: the bar is shown on a phone`, errors);
  const labels = (await bar(page).getByRole('button').allTextContents()).map(s => s.trim());
  // alone, the menu has no Attendance (the shell adds it), so the fourth slot is filled from the menu in order
  const expected = mode === 'shell' ? 'Home|Leads|Crocodial|Attendance|More' : 'Home|Leads|Crocodial|My Demos|More';
  check(labels.join('|') === expected, `${mode}: five buttons, the Telecaller's four pages and More`, labels);
  await bar(page).getByRole('button', { name: 'Leads' }).click();
  check(await page.getByTestId('current-page').textContent() === 'leads', `${mode}: a bar button opens its page`);
  check(await bar(page).getByRole('button', { name: 'Leads' }).getAttribute('aria-current') === 'page', `${mode}: the open page is marked`);
  for (const b of await bar(page).getByRole('button').all()) {
    const box = await b.boundingBox();
    check(box.height >= 44 && box.width >= 44, `${mode}: touch target at least 44 px`, box);
  }

  await bar(page).getByRole('button', { name: 'More' }).click();
  const sheet = page.getByTestId('more-sheet');
  await sheet.waitFor();
  const wanted = mode === 'shell'
    ? ['Home', 'Leads', 'My Demos', 'Add Lead', 'My Field Visits', 'My Call Performance', 'Crocodial', 'Tasks', 'Attendance', 'Meetings', 'Notice Board', 'Wallet']
    : ['Home', 'Leads', 'My Demos', 'Add Lead', 'My Field Visits', 'My Call Performance', 'Crocodial', 'Tasks'];
  for (const name of wanted) check(await sheet.getByRole('button', { name: new RegExp(`^${name}\\b`) }).count() >= 1, `${mode}: More lists ${name}`);
  check(await sheet.getByText('Leads that showed real interest').count() === 0 && await sheet.getByText('People who may buy: call them and follow up.').isVisible(),
    `${mode}: each item has its one line`);
  check(await sheet.getByText('Field Visit', { exact: true }).isVisible(), `${mode}: a parent's sub-pages are listed under its name`);
  if (mode === 'shell') check(await sheet.getByText('Punch in when you start and punch out when you finish.').isVisible(), 'shell: the shared entries are explained too');

  await sheet.getByRole('button', { name: /^Tasks\b/ }).click();
  check(await sheet.count() === 0, `${mode}: choosing from More closes it`);
  check(await page.getByTestId('current-page').textContent() === 'tasks', `${mode}: and opens the page`);
  check(await bar(page).getByRole('button', { name: 'More' }).getAttribute('aria-current') === 'page', `${mode}: More is marked while a page outside the bar is open`);
  if (mode === 'shell') {
    await bar(page).getByRole('button', { name: 'More' }).click();
    await page.getByTestId('more-sheet').getByRole('button', { name: /^Notice Board\b/ }).click();
    await page.getByRole('heading', { name: /Notice Board/ }).first().waitFor({ timeout: 5000 });
    check(true, 'shell: the Notice Board opens from More like from the side menu');
    await bar(page).getByRole('button', { name: 'Home' }).click();
  }

  await page.getByTestId('page-end').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const end = await page.getByTestId('page-end').boundingBox();
  const top = (await bar(page).boundingBox()).y;
  check(end.y + end.height <= top + 1, `${mode}: the bar does not cover the end of the page`, { end, top });
  if (mode === 'shell') {
    // a page's own sticky Save bar stays above the bottom bar while the page scrolls
    await page.evaluate(() => window.scrollTo(0, 200));
    const save = await page.getByTestId('sticky-save').boundingBox();
    check(save.y + save.height <= top + 1, 'shell: a page\'s sticky Save bar is not hidden under the bottom bar', { save, top });
    // the full-height Chat page: the composer is above the bar without scrolling
    await bar(page).getByRole('button', { name: 'More' }).click();
    await page.getByTestId('more-sheet').getByRole('button', { name: /^Chat\b/ }).click();
    await page.getByTestId('composer').waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    const composer = await page.getByTestId('composer').boundingBox();
    const top2 = (await bar(page).boundingBox()).y;
    check(composer.y + composer.height <= top2 + 1, 'shell: the Chat composer is not under the bottom bar', { composer, top2 });
    check(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), 'shell: the Chat page fits the screen (no page scroll)');
  }
  check(errors.length === 0, `${mode}: no script errors`, errors);
  await ctx.close();
}

async function desktopChecks(mode) {
  const { page, ctx, errors } = await open(mode, { width: 1280, height: 800 });
  await page.getByTestId('current-page').waitFor();
  check(await bar(page).count() === 0, `${mode} desktop: no bottom bar in the page at all (the side menu is the one menu)`);
  if (mode === 'shell') {
    const side = page.locator('#app-sidebar');
    for (const name of ['Attendance', 'Home', 'Leads', 'Tasks']) check(await side.getByRole('button', { name: new RegExp(`^${name}`) }).first().isVisible(), `shell desktop: the side menu still has ${name}`);
    check(await side.getByRole('button', { name: /^Attendance/ }).first().getAttribute('title') === 'Punch in when you start and punch out when you finish.',
      'shell desktop: the side menu explains an item on hover');
  }
  check(errors.length === 0, `${mode} desktop: no script errors`, errors);
  await ctx.close();
}

// the Sales Team Member layout draws its own menu: the bar is the Sales member's (Home, the first Leads step, Attendance) and More has it all
async function memberChecks() {
  const { page, ctx, errors } = await open('member', { width: 390, height: 844 });
  await bar(page).waitFor({ timeout: 10000 }).catch(() => undefined);
  check(await bar(page).isVisible(), `${typeof mode === 'string' ? mode : 'member'}: the bar is shown on a phone`, errors);
  const labels = (await bar(page).getByRole('button').allTextContents()).map(s => s.trim());
  // the Team Member layout is for people outside Sales and Support: their first pages and Attendance, no Crocodial
  check(labels.join('|') === 'Home|My Leads|My Customers|Attendance|More', 'member: their own first pages and Attendance', labels);
  await bar(page).getByRole('button', { name: 'Leads' }).click();
  check(await page.getByTestId('current-page').textContent() === 'leads', 'member: Leads opens the first step of My Leads');
  await bar(page).getByRole('button', { name: 'More' }).click();
  const sheet = page.getByTestId('more-sheet');
  check(await sheet.getByRole('button', { name: /^Crocodial\b/ }).count() === 0, 'member: no Crocodial entry outside Sales and Support');
  for (const name of ['Potential', 'Customer onboarding', 'My Customers', 'Notice Board', 'Settings']) check(await sheet.getByRole('button', { name: new RegExp(`^${name}\\b`) }).count() >= 1, `member: More lists ${name}`);
  await sheet.getByRole('button', { name: /^My Customers\b/ }).click();
  check(await page.getByTestId('current-page').textContent() === 'customers', 'member: choosing from More opens the page');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByTestId('page-end').scrollIntoViewIfNeeded();
  const end = await page.getByTestId('page-end').boundingBox();
  const top = (await bar(page).boundingBox()).y;
  check(end.y + end.height <= top + 1, 'member: the bar does not cover the end of the page', { end, top });
  check(errors.length === 0, 'member: no script errors', errors);
  await ctx.close();
}

try {
  if (which === 'all' || which === 'alone') { await phoneChecks('alone'); await desktopChecks('alone'); }
  if (which === 'all' || which === 'shell') { await phoneChecks('shell'); await desktopChecks('shell'); }
  if (which === 'all' || which === 'member') await memberChecks();
  if (which === 'all' || which === 'shell-default') {
    // a dashboard that names no bottom-bar pages: its own first pages, then Attendance (not four of the shell's shared entries)
    const { page, ctx } = await open('shell-default', { width: 390, height: 844 });
    await bar(page).waitFor();
    const labels = (await bar(page).getByRole('button').allTextContents()).map(s => s.trim());
    check(labels.join('|') === 'Home|Leads|My Demos|Attendance|More', 'no choice: the dashboard\'s own first three pages and Attendance', labels);
    await ctx.close();
  }
  console.log(`${passed} checks passed`);
} finally {
  await browser.close();
  srv.close();
}
