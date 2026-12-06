// Browser test of AI Studio Phase 1b: the Team Member's / Team Lead's Home (next up and its reason, the counts, the lists, the daily report and ticket
// cards, the Team Lead's team strip, the fallback to the earlier Overview on a database without migration 20270411000200) and the shell's opt-in
// bottom tab bar on phones (five items, the current page marked, More opens the menu, hidden on desktop and while typing, absent when not asked for).
// The API is a fake (supabase/tests/ui/ai_studio_home_harness.tsx): the numbers themselves are the database's (ai_studio_home_test.sql).
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio Home browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'ai-home-ui-'));
const out = path.join(work, 'app.js');
await build({
  entryPoints: ['supabase/tests/ui/ai_studio_home_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/meeting_presence_supabase_stub.ts') }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/chat_extras_auth_stub.ts') }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
const css = cssFile ? readFileSync(path.join('dist/assets', cssFile), 'utf8') : '';
if (!css) { console.log('SKIPPED - build the app first (npm run build): the bottom tab bar is checked with the real styles'); process.exit(0); }

let passed = 0;
const errors = [];
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const newPage = async viewport => {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http://home.test/**', route => route.fulfill({ status: 200, contentType: 'text/html',
    body: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body><div id="root"></div></body></html>' }));
  await page.goto('http://home.test/');
  await page.addScriptTag({ content: bundle });
  return page;
};
const mount = async (page, mode, noTabs = false) => { await page.evaluate(([m, n]) => window.mount(m, n), [mode, noTabs]); await page.waitForTimeout(150); };
const tabBar = page => page.locator('nav[aria-label="Quick navigation"]');
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

try {
  // ---------------------------------------------------------------- desktop: the Home of a Team Member
  const desk = await newPage({ width: 1280, height: 900 });
  await mount(desk, 'member');
  await desk.waitForSelector('[data-testid="home-next-up"]');
  const next = await desk.locator('[data-testid="home-next-up"]').innerText();
  check(/Fix the login redirect/.test(next) && /Overdue by 1 day/.test(next), 'next up shows the task and why it was chosen', next);
  check(/Good (morning|afternoon|evening), Mohan/.test(await desk.locator('h1').first().innerText()), 'the greeting uses the first name');
  check((await desk.locator('[data-testid="home-overdue"]').innerText()).includes('2') && (await desk.locator('[data-testid="home-done"]').innerText()).includes('5'), 'the counts are shown');
  check(await desk.locator('[data-testid="home-overdue"]').getAttribute('aria-pressed') === 'true', 'the overdue list is shown first');
  check((await desk.getByText('Export button spacing').count()) === 1, 'with its tasks');
  await desk.locator('[data-testid="home-due-today"]').click();
  check((await desk.getByText('Write the release note').count()) === 1 && (await desk.getByText('Export button spacing').count()) === 0, 'Due today switches the list in place');
  await desk.locator('[data-testid="home-on-hold"]').click();
  check((await desk.getByText('Payment webhook retry').count()) === 1 && (await desk.getByText('No deadline').count()) === 1, 'On hold too (a task without a deadline says so)');
  await desk.locator('[data-testid="home-in-progress"]').click();
  await desk.locator('[data-testid="home-not-started"]').click();
  check(JSON.stringify(await desk.evaluate(() => window.__went)) === JSON.stringify(['my-tasks:IN_PROGRESS', 'my-tasks:ASSIGNED']), 'In progress and Not started open My Tasks on that status',
    await desk.evaluate(() => window.__went));
  check(/Not written yet/.test(await desk.locator('[data-testid="home-report-today"]').innerText()) && (await desk.getByText('1 returned to you').count()) === 1, 'the daily report card: today not written, one returned');
  check(/2 open, 1 waiting for your answer/.test(await desk.locator('[data-testid="home-tickets"]').innerText()), 'the tickets card');
  check((await desk.getByText('My team').count()) === 0, 'a Team Member has no team strip');
  await desk.getByRole('button', { name: "Write today's report" }).click();
  check((await desk.evaluate(() => window.__went)).at(-1) === 'daily-report', 'the report card opens Daily Report');
  await desk.locator('[data-testid="home-overdue"]').click();
  await desk.getByRole('button', { name: /Export button spacing/ }).click();
  await desk.getByRole('dialog').waitFor();
  check((await desk.getByRole('dialog').innerText()).includes('Export button spacing'), 'a task in a list opens in its window');
  await desk.keyboard.press('Escape');
  check(!(await tabBar(desk).isVisible()), 'on a desktop the bottom tab bar is not shown');

  // ---------------------------------------------------------------- a Team Lead
  await mount(desk, 'lead');
  await desk.waitForSelector('[data-testid="home-team-overdue"]');
  check((await desk.locator('[data-testid="home-team-overdue"]').innerText()).includes('4') && (await desk.locator('[data-testid="home-team-reports"]').innerText()).includes('2'), "the Team Lead's team strip: overdue team tasks and reports waiting");
  check((await desk.getByText('Not written').count()) >= 1, "and last week's weekly report, not written");
  await desk.locator('[data-testid="home-team-reports"]').click();
  check((await desk.evaluate(() => window.__went)).at(-1) === 'daily-report', 'reports waiting open Daily Report');

  // ---------------------------------------------------------------- a database without the migration: the earlier Overview
  await mount(desk, 'old-database');
  await desk.waitForSelector('[data-testid="old-overview"]');
  check((await desk.locator('[data-testid="home-next-up"]').count()) === 0, 'before migration 20270411000200 the earlier Overview is shown');

  // ---------------------------------------------------------------- phone: the bottom tab bar
  for (const width of [390, 320]) {
    const phone = await newPage({ width, height: 800 });
    await mount(phone, 'lead');
    await phone.waitForSelector('[data-testid="home-next-up"]');
    check(await tabBar(phone).isVisible(), `${width}px: the bottom tab bar is shown`);
    const labels = (await tabBar(phone).locator('button').allInnerTexts()).map(t => t.replace(/\d+/g, '').trim());
    check(labels.join('|') === 'Home|Tasks|Projects|Reports|More', `${width}px: five items, More last`, labels);
    check(await phone.locator('[data-testid="bottom-tab-overview"]').getAttribute('aria-current') === 'page', `${width}px: Home is marked as the current page`);
    check((await phone.locator('[data-testid="bottom-tab-daily-report"]').innerText()).includes('2'), `${width}px: a badge shows on Reports`);
    const box = await tabBar(phone).boundingBox();
    check(box && Math.abs(box.y + box.height - 800) < 2, `${width}px: it sits at the bottom of the screen`, box);
    const smallest = await tabBar(phone).locator('button').evaluateAll(bs => Math.min(...bs.map(b => b.getBoundingClientRect().height)));
    check(smallest >= 44, `${width}px: every item is at least 44px tall`, smallest);
    check(await noSideScroll(phone), `${width}px: no sideways scrolling`);
    // the last card is not hidden behind the bar
    await phone.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const lastBottom = await phone.evaluate(() => { const m = document.querySelector('main'); const kids = m ? [...m.querySelectorAll('section')] : []; return kids.length ? kids[kids.length - 1].getBoundingClientRect().bottom : 0; });
    check(lastBottom <= box.y + 1, `${width}px: the end of the page stays above the bar`, { lastBottom, bar: box.y });
    await phone.locator('[data-testid="bottom-tab-my-tasks"]').click();
    await phone.waitForSelector('[data-testid="other-page"]');
    check(await phone.locator('[data-testid="bottom-tab-my-tasks"]').getAttribute('aria-current') === 'page', `${width}px: a tab opens its page and is marked`);
    await phone.locator('[data-testid="bottom-tab-more"]').click();
    await phone.waitForTimeout(300);
    check(await phone.locator('[data-testid="bottom-tab-more"]').getAttribute('aria-current') === 'page' || await phone.getByRole('navigation', { name: /AI Studio navigation pages/ }).isVisible(),
      `${width}px: More opens the menu`);
    await phone.keyboard.press('Escape');
    await phone.waitForTimeout(200);
    await phone.getByLabel('A field').focus();
    await phone.waitForTimeout(100);
    check((await tabBar(phone).count()) === 0, `${width}px: the bar hides while typing`);
    await phone.getByLabel('A field').blur();
    await phone.waitForTimeout(100);
    check(await tabBar(phone).isVisible(), `${width}px: and comes back after`);
    await phone.close();
  }
  const plain = await newPage({ width: 390, height: 800 });
  await mount(plain, 'member', true);
  await plain.waitForSelector('[data-testid="home-next-up"]');
  check((await tabBar(plain).count()) === 0, 'a dashboard that does not ask for bottom tabs has none (every other dashboard is unchanged)');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
}
console.log(`=== ${passed} AI STUDIO HOME BROWSER CHECKS PASSED ===`);
