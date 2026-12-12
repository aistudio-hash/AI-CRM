// Browser test of the Team Tasks details panel: it scrolls by itself from the first detail to the last activity (mouse wheel and touch, on a computer, a short
// window, a phone and a phone held sideways), never sideways, and the page behind scrolls again as soon as it closes - however it closes, and even when another
// pop-up holds the page lock at the same time (the app also locks the page for any full-screen pop-up: overlayScrollLock.ts). The page is the real one,
// with the app's own page-lock watcher running.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { routeCompleted } from './ui/completedRoute.mjs';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the team tasks scroll test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/team_tasks_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/team_tasks_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }

const wait = ms => new Promise(r => setTimeout(r, ms));
const notFound = route => route.fulfill({ status: 404, contentType: 'application/json', body: '{"success":false,"error":{"code":"NOT_FOUND","message":"not here"}}' });

// a completed task with a very long history: 30 updates, each with long text and a long link without any space
const LONG = () => {
  const more = [];
  for (let i = 0; i < 30; i++) more.push({ id: 'x' + i, at: new Date(Date.now() - 3600e3 * (200 + i)).toISOString(), authorId: 'rut', authorName: 'Rutuja Turkewadkar', status: 'IN_PROGRESS', progress: 50,
    workCompleted: `Long update number ${i} ` + 'word '.repeat(40) + ' https://example.com/' + 'a'.repeat(140), remainingWork: 'rest', blockers: null, nextSteps: null, expectedCompletion: null, note: null });
  window.__state.more['t-rutuja'] = more;
  window.mount();
};
const open = async page => {
  // her task is completed, so it is in the Completed section
  await page.getByTestId('completed-section').locator('article[data-task-card="t-rutuja"]').getByRole('heading').first().click();
  await page.getByTestId('task-workspace').waitFor();
  await page.getByTestId('update-record').first().waitFor();
};
const bodyInfo = page => page.evaluate(() => {
  const b = document.querySelector('[data-testid="workspace-body"]'); const d = document.querySelector('[role="dialog"]').getBoundingClientRect(); const last = b.lastElementChild.getBoundingClientRect(); const br = b.getBoundingClientRect();
  return { top: Math.round(b.scrollTop), max: b.scrollHeight - b.clientHeight, sideways: b.scrollWidth > b.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
    dialogInView: d.top >= -1 && d.bottom <= innerHeight + 1 && d.left >= -1 && d.right <= innerWidth + 1, lastShown: last.bottom <= br.bottom + 2 && last.bottom > br.top, lock: document.body.style.overflow };
});
const settled = async (page, read) => { let a = await read(); for (let i = 0; i < 20; i++) { await wait(150); const b = await read(); if (b === a) return b; a = b; } return a; };
const bodyTop = page => page.evaluate(() => Math.round(document.querySelector('[data-testid="workspace-body"]').scrollTop));
const wheelToEnd = async page => {
  const box = await page.getByTestId('workspace-body').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  let last = -1;
  for (let i = 0; i < 80; i++) { await page.mouse.wheel(0, 2000); await wait(40); const t = await bodyTop(page); if (t === last) break; last = t; }
  return settled(page, () => bodyTop(page));
};
const swipeTo = async (page, cdp, x, yFrom, yTo) => {
  const touch = async (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', yFrom);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', yFrom + ((yTo - yFrom) * i) / 10); await wait(16); }
  await touch('touchEnd');
  await wait(100);
};

try {
  const errors = [];
  const newPage = async (ctx) => {
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    await page.route('**/api/v1/work-tasks/**', notFound);
    await routeCompleted(page);
    await page.goto(base);
    await page.evaluate(LONG);
    await page.getByRole('heading', { name: /Tasks you assigned/ }).waitFor();
    return page;
  };

  // ================= a computer with a short window (the details are taller than the window)
  const desk = await browser.newContext({ viewport: { width: 1280, height: 500 } });
  const page = await newPage(desk);
  check(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 100), 'the list behind is taller than the window (so the page itself can scroll)');
  const lockOf = () => page.evaluate(() => document.body.style.overflow);
  check(await lockOf() === '', 'before opening, the page is not locked');
  await open(page);
  let info = await bodyInfo(page);
  check(info.dialogInView, 'the details fit inside the window (top and bottom)', info);
  check(info.max > 1000 && info.top === 0, 'the content is far taller than the window and starts at the top', info);
  check(info.lock === 'hidden', 'the page behind is locked while the details are open', info);
  check(!info.sideways, 'nothing scrolls sideways (long links wrap)', info);
  const y0 = await page.evaluate(() => scrollY);
  const box = await page.getByTestId('workspace-body').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 700); await wait(250);
  check(await bodyTop(page) > 400, 'the mouse wheel scrolls the details', await bodyTop(page));
  check(await page.evaluate(() => scrollY) === y0, 'and not the page behind');
  const end = await wheelToEnd(page);
  info = await bodyInfo(page);
  check(Math.abs(end - info.max) <= 2, 'the wheel reaches the very end of the details', info);
  check(info.lastShown, 'the last block (the activity timeline) is fully on the screen at the end', info);
  check(await page.getByTestId('task-workspace').getByRole('button', { name: 'Close task' }).isVisible(), 'the header with the close button stays in view while scrolling');
  await page.mouse.wheel(0, -100000); await wait(300);
  check(await bodyTop(page) === 0, 'and it scrolls back to the top');

  // closing: every way gives the page back
  await page.keyboard.press('Escape'); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lockOf() === '', 'closed with Escape: the page is unlocked');
  await page.evaluate(() => scrollTo(0, 0)); await wait(100);
  const p0 = await page.evaluate(() => scrollY);
  await page.mouse.move(640, 250); await page.mouse.wheel(0, 300); await wait(300);
  check(await page.evaluate(() => scrollY) > p0, 'and the list scrolls with the wheel again');
  await page.evaluate(() => scrollTo(0, 0));
  await open(page); await page.getByRole('button', { name: 'Close task' }).click(); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lockOf() === '', 'closed with the close button: the page is unlocked');
  await open(page); await page.mouse.click(5, 250); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lockOf() === '', 'closed by clicking outside: the page is unlocked');
  for (let n = 1; n <= 3; n++) { await open(page); await wheelToEnd(page); await page.keyboard.press('Escape'); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150); }
  check(await lockOf() === '', 'opened, scrolled to the end and closed three times: the page is still unlocked');

  // another pop-up holds the page lock at the same time, in either order
  await page.evaluate(() => { window.__r1 = window.lockScroll(); });
  await open(page);
  await page.evaluate(() => window.__r1());
  await wait(100);
  check(await lockOf() === 'hidden', 'the other pop-up lets go first: the page stays locked while the details are open');
  await page.keyboard.press('Escape'); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lockOf() === '', 'then the details close: the page is unlocked (not left locked by the other pop-up)', await lockOf());
  await open(page);
  await page.evaluate(() => { window.__r2 = window.lockScroll(); });
  await page.keyboard.press('Escape'); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lockOf() === 'hidden', 'the details close first: the page stays locked while the other pop-up is still open');
  await page.evaluate(() => window.__r2());
  check(await lockOf() === '', 'the other pop-up closes: the page is unlocked');

  // a parent that passes a new function on every render does not unlock and relock the page, or lose the place (live changes reload the details)
  await open(page); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, 900); await wait(300);
  const here = await settled(page, () => bodyTop(page));
  for (let i = 0; i < 5; i++) { await page.evaluate(() => window.__emitChange()); await wait(450); }
  check(await bodyTop(page) === here, 'live changes arriving while scrolled keep the place', [here, await bodyTop(page)]);
  check(await lockOf() === 'hidden', 'and keep the page locked');
  await page.keyboard.press('Escape'); await page.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lockOf() === '', 'and it is unlocked on close');

  // ================= a phone (touch)
  const ph = await browser.newContext({ viewport: { width: 390, height: 600 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const pg = await newPage(ph);
  const cdp = await ph.newCDPSession(pg);
  await open(pg);
  info = await bodyInfo(pg);
  check(info.dialogInView && !info.sideways, 'phone: the details fill the screen and nothing scrolls sideways', info);
  await swipeTo(pg, cdp, 195, 500, 150);
  check(await settled(pg, () => bodyTop(pg)) > 150, 'phone: a swipe scrolls the details', await bodyTop(pg));
  let prev = -1;
  for (let i = 0; i < 120; i++) { await swipeTo(pg, cdp, 195, 520, 80); const t = await settled(pg, () => bodyTop(pg)); if (t === prev) break; prev = t; }
  info = await bodyInfo(pg);
  check(Math.abs(info.top - info.max) <= 2 && info.lastShown, 'phone: swiping reaches the last activity', info);
  check(!info.sideways, 'phone: still nothing sideways at the end', info);
  await pg.keyboard.press('Escape'); await pg.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await pg.evaluate(() => document.body.style.overflow) === '', 'phone: closed, the page is unlocked');
  await pg.evaluate(() => scrollTo(0, 0)); await wait(100);
  const s0 = await pg.evaluate(() => scrollY);
  await swipeTo(pg, cdp, 195, 450, 150);
  check(await settled(pg, () => pg.evaluate(() => Math.round(scrollY))) > s0, 'phone: and a swipe scrolls the list again');

  // ================= a phone held sideways (very little height)
  const land = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const lp = await newPage(land);
  const lcdp = await land.newCDPSession(lp);
  await open(lp);
  info = await bodyInfo(lp);
  check(info.dialogInView && !info.sideways && info.max > 1000, 'landscape phone: fits the screen, scrolls inside, nothing sideways', info);
  let lprev = -1;
  for (let i = 0; i < 160; i++) { await swipeTo(lp, lcdp, 400, 340, 60); const t = await settled(lp, () => bodyTop(lp)); if (t === lprev) break; lprev = t; }
  info = await bodyInfo(lp);
  check(Math.abs(info.top - info.max) <= 2 && info.lastShown, 'landscape phone: swiping reaches the last activity', info);
  await lp.keyboard.press('Escape'); await lp.getByTestId('task-workspace').waitFor({ state: 'detached' }); await wait(150);
  check(await lp.evaluate(() => document.body.style.overflow) === '', 'landscape phone: closed, the page is unlocked');

  check(errors.length === 0, 'no error in the page', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== TEAM TASKS SCROLL BROWSER TESTS PASSED (${passed}) ===`);
