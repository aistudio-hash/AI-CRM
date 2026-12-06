// Browser test of the phone tab bar of DashboardShell and of WorkspaceTabs (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md
// §5.1): five tabs with icon and label below 1024 px, the active one marked, a tap opens the workspace; the last row of a long page stays
// above the bar; the bar leaves while the on-screen keyboard is open or a dialog is open; no bar on a desktop or on a dashboard that has
// none; nothing scrolls sideways at 320 px; the tabs inside a workspace fit a phone and follow the arrow keys. Real shell, faked API.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the tab bar browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'tabbar-ui-'));
const out = path.join(work, 'app.js');
await build({
  entryPoints: ['supabase/tests/ui/tab_bar_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/notice_board_supabase_stub.ts') }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/chat_extras_auth_stub.ts') }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.error('not ok - the tab bar test needs a build (npm run build) for its styles'); process.exit(1); }
const css = readFileSync(path.join('dist/assets', cssFile), 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const errors = [];
const open = async (viewport, withBar = true) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://tb.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto('http://tb.test/');
  await page.evaluate(b => window.mount(b), withBar);
  await page.getByTestId('current').waitFor();
  return { ctx, page };
};
const bar = page => page.getByRole('navigation', { name: 'Quick navigation' });

try {
  // ---- a phone
  {
    const { ctx, page } = await open({ width: 360, height: 740 });
    const nav = bar(page);
    await nav.waitFor();
    const labels = await nav.getByRole('button').allInnerTexts();
    check(JSON.stringify(labels.map(s => s.trim())) === JSON.stringify(['Home', 'Leads', 'Demos', 'Crocodial', 'Tasks']), 'phone: five tabs with their labels', labels);
    check(await nav.locator('svg').count() >= 5, 'phone: each tab has an icon');
    check(await nav.getByRole('button', { name: 'Home' }).getAttribute('aria-current') === 'page', 'phone: the open workspace is marked');
    const sizes = await nav.getByRole('button').evaluateAll(bs => bs.map(b => b.getBoundingClientRect().height));
    check(sizes.every(h => h >= 44), 'phone: every tab is at least 44 px tall', sizes);
    await nav.getByRole('button', { name: 'Demos' }).click();
    check(await page.getByTestId('current').innerText() === 'demos' && await nav.getByRole('button', { name: 'Demos' }).getAttribute('aria-current') === 'page', 'phone: a tap opens the workspace and marks it');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = await page.getByTestId('last-row').boundingBox();
    const barBox = await nav.boundingBox();
    check(last && barBox && last.y + last.height <= barBox.y + 1, 'phone: the last row of a long page ends above the bar', { last, barBox });
    // the keyboard: a text field focused on a touch screen
    await page.locator('#name').focus();
    await page.waitForTimeout(150);
    check(!(await nav.isVisible()), 'phone: the bar leaves while the keyboard is open');
    const save = await page.locator('#save').boundingBox();
    check(save && save.y + save.height <= 740, 'phone: the form\'s button is not covered', save);
    await page.locator('#name').blur();
    await page.waitForTimeout(150);
    check(await nav.isVisible(), 'phone: it comes back when the keyboard closes');
    await page.getByRole('button', { name: 'Open dialog' }).click();
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(150);
    check(!(await nav.isVisible()), 'phone: the bar is not shown over a dialog');
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await page.waitForTimeout(150);
    check(await nav.isVisible(), 'phone: it comes back when the dialog closes');
    // the tabs inside a workspace
    const tabs = page.getByRole('tablist', { name: 'Demos' });
    check(await tabs.getByRole('tab').count() === 4, 'phone: the workspace tabs are shown');
    await tabs.getByRole('tab', { name: 'To schedule' }).focus();
    await page.keyboard.press('ArrowRight');
    check(await tabs.getByRole('tab', { name: 'Scheduled' }).getAttribute('aria-selected') === 'true', 'phone: the arrow key moves to the next tab');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, 'phone: nothing scrolls sideways at 360 px', wide);
    await ctx.close();
  }
  // ---- the narrowest phone
  {
    const { ctx, page } = await open({ width: 320, height: 640 });
    await bar(page).waitFor();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, '320 px: nothing scrolls sideways', wide);
    await ctx.close();
  }
  // ---- a desktop: no bar
  {
    const { ctx, page } = await open({ width: 1280, height: 900 });
    await page.waitForTimeout(150);
    check(!(await bar(page).isVisible()), 'desktop: no phone bar');
    await ctx.close();
  }
  // ---- a dashboard without phone tabs is unchanged
  {
    const { ctx, page } = await open({ width: 360, height: 740 }, false);
    await page.waitForTimeout(150);
    check(await bar(page).count() === 0, 'a dashboard that has no phone tabs shows no bar');
    await ctx.close();
  }
  check(errors.length === 0, 'no page errors or native dialogs', errors);
} finally {
  await browser.close();
}
console.log(`=== ${passed} TAB BAR BROWSER CHECKS PASSED ===`);
