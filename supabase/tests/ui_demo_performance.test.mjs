// Browser test of Demo performance (src/components/demo-pipeline/DemoPerformancePage.tsx) at phone width, against a fake API in the page:
// the headline metric and the week's status, ranks within the peer group, "Not evaluated" for someone with nothing to count, the week
// picker, the BA tab, the language gap tab (only when allowed) with the CSV download; nothing outside the table scrolls sideways at 390 px.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo performance browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/demo_performance_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

// ---- the fake API
const calls = [];
const row = (id, name, group, headline, rank, size, extra = {}) => ({ profileId: id, name, department: 'Wabastore', departmentId: 'd', language: 'hi', country: 'IN', peerGroup: group,
  booked: 3, due: 3, held: 2, completed: headline ?? 0, clientNoShows: 1, baNoShows: 0, showRate: 66.7, sales: 1, demoToSale: 50, calls: 240, runningLong: null, handBacks: null,
  headline, evaluated: headline !== null, peerRank: rank, peerSize: size, ...extra });
let firstWeek = null;
async function api(route) {
  const u = new URL(route.request().url());
  const p = u.pathname.replace('/api/v1', '');
  calls.push({ p, q: Object.fromEntries(u.searchParams) });
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/demo-pipeline/performance') {
    const role = u.searchParams.get('role');
    const week = u.searchParams.get('week');
    // a week before the one the page opened on is past, so final (a fixed date here went stale as the calendar moved on)
    firstWeek ??= week;
    return ok({ role, weekStart: week, weekEnd: week, status: firstWeek && week < firstWeek ? 'FINAL' : 'PRELIMINARY', headlineMetric: 'DEMOS_COMPLETED', saleWindowDays: 30, total: 3,
      rows: role === 'BA' ? [row('b1', 'Bina BA', 'HI · IN', 4, 1, 1, { runningLong: 2, handBacks: 1, booked: null, calls: null })]
                          : [row('t1', 'Tara Hindi', 'HI · IN', 2, 1, 2), row('t3', 'Tej Hindi', 'HI · IN', 1, 2, 2), row('t2', 'Tamil New', 'TA · IN', null, null, 0)] });
  }
  if (p === '/demo-pipeline/language-gap') return ok({ from: '2026-11-03', to: '2026-11-30', previousFrom: '2026-10-06', previousTo: '2026-11-02', total: 1,
    rows: [{ language: 'ml', country: 'IN', interpretedDemos: 4, interpretedBefore: 1, unmetRequests: 7, unmetBefore: 9, leadsWaiting: 12, baSpeakers: 0, need: 23 }] });
  if (p === '/demo-pipeline/language-gap/export') return ok({ fileName: 'language-gap.csv', csv: 'Language\r\nml\r\n' });
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `unexpected ${p}` } }) });
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const pageWide = page => page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('.overflow-x-auto')).length === 0);
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(() => window.mount(false));
  await page.getByText('Tara Hindi').waitFor();
  check(await page.getByText('Headline:').isVisible() && await page.getByText('Demos completed successfully').first().isVisible(), 'the MD\'s headline metric is named');
  check(await page.getByText('1 of 2').isVisible() && await page.getByText('2 of 2').isVisible(), 'ranked within the same language and country');
  check(await page.getByRole('row', { name: /Tamil New/ }).getByText('Not evaluated').isVisible(), 'someone with nothing to count is not evaluated');
  check(!(await page.getByRole('tab', { name: 'Language gap' }).count()), 'no gap report tab unless allowed');
  check(await pageWide(page), 'only the table scrolls sideways at 390 px');
  const first = calls.filter(c => c.p === '/demo-pipeline/performance').pop().q.week;
  await page.getByRole('button', { name: 'Previous week' }).click();
  await page.getByText('Final', { exact: true }).waitFor();
  const prev = calls.filter(c => c.p === '/demo-pipeline/performance').pop().q.week;
  check(new Date(first) - new Date(prev) === 7 * 86400000, 'the week picker asks for the week before; a past week is final', { first, prev });
  await page.getByRole('tab', { name: 'Business Associates' }).click();
  await page.getByText('Bina BA').waitFor();
  check(await page.getByRole('columnheader', { name: 'Ran long' }).isVisible() && await page.getByRole('columnheader', { name: 'Handed back' }).isVisible(), 'the BA tab shows running long and hand-backs');
  await page.reload();
  await page.evaluate(() => window.mount(true));
  await page.getByRole('tab', { name: 'Language gap' }).click();
  await page.getByText('Malayalam').waitFor();
  check(await page.getByText('▲ 1').isVisible() && await page.getByText('▼ 9').isVisible(), 'the gap report compares with the period before');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click()]);
  check(dl.suggestedFilename() === 'language-gap.csv', 'the CSV downloads');
  check(await pageWide(page), 'the gap report fits at 390 px (only the table scrolls)');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL DEMO PERFORMANCE BROWSER TESTS PASSED (${passed}) ===`);
