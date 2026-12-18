// Browser test of the Completed section of Team Tasks (20270523000100): a finished task is listed with who did it, for whom, when and with what
// remarks; the search, the filters, the sort and the pages are answered by the database (the test answers the API the way the database does: it
// filters, sorts and pages the in-page state); opening a task shows its details and history; a task completed (or reopened) elsewhere appears (or
// leaves) without a reload; an older database says so; and the layout holds at phone width. No API or database is used: both are answered in the page.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the team tasks browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/team_tasks_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/team_tasks_completed_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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
const countCalls = (page, fn) => page.evaluate(f => window.__calls.filter(c => c.fn === f).length, fn);
const wait = ms => new Promise(r => setTimeout(r, ms));
const MGMT_ALL = { canDirect: true, canComment: true, canRequestChanges: true, canReopen: false, canChangeDueDate: true, activity: [], reports: [] };
const json = (route, data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, error: { code: 'NOT_FOUND', message: 'not here' } }) });

const day = n => { const d = new Date(); d.setDate(d.getDate() + n); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const mk = (i, over = {}) => ({
  id: `c${i}`, parentId: null, title: `Completed job ${String(i).padStart(2, '0')}`, priority: 'MEDIUM', status: 'COMPLETED', progress: 100, assigneeId: 'u1', assigneeName: 'Rutuja Turkewadkar',
  assignedById: 'boss', assignedByName: 'Ashwini rajput', departmentId: 'd1', department: 'D Talk Corporation', team: 'Support', dueDate: day(-1),
  completedAt: new Date(Date.now() - i * 3600e3).toISOString(), completedLate: false, latestRemark: `Final remarks ${i}`, reopenCount: 0, ...over
});

try {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const requests = [];
  let unavailable = false;
  // the "database": it filters, sorts and pages what the page holds, the way work_tasks_completed does
  await page.route('**/api/v1/work-tasks/completed**', async route => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    if (unavailable) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'not yet' } }) });
    const q = Object.fromEntries(url.searchParams);
    let rows = await page.evaluate(() => window.__completed);
    const s = (q.search ?? '').toLowerCase();
    if (s) rows = rows.filter(r => r.title.toLowerCase().includes(s) || (r.assigneeName ?? '').toLowerCase().includes(s));
    if (q.department) rows = rows.filter(r => r.departmentId === q.department);
    if (q.priority) rows = rows.filter(r => r.priority === q.priority);
    if (q.from) rows = rows.filter(r => r.completedAt.slice(0, 10) >= q.from);
    if (q.to) rows = rows.filter(r => r.completedAt.slice(0, 10) <= q.to);
    rows = [...rows].sort((a, b) => (q.sort === 'OLDEST' ? 1 : -1) * (a.completedAt < b.completedAt ? -1 : 1));
    const pageNo = Number(q.page ?? 1); const size = Number(q.pageSize ?? 10);
    return json(route, { total: rows.length, page: pageNo, pageSize: size, rows: rows.slice((pageNo - 1) * size, pageNo * size),
      departments: [{ id: 'd1', name: 'D Talk Corporation' }, { id: 'd2', name: 'Digitree Infotech' }] });
  });
  await page.goto(base);
  const rows = [
    ...Array.from({ length: 17 }, (_, i) => mk(i + 1)),
    mk(18, { id: 't-rutuja', title: 'Urgent refund audit', priority: 'URGENT', assigneeId: 'u2', assigneeName: 'Mia Member', departmentId: 'd2', department: 'Digitree Infotech', completedAt: new Date(Date.now() - 40 * 86400e3).toISOString(), completedLate: true, reopenCount: 2 })
  ];
  await page.evaluate(r => { window.__completed = r; }, rows);
  await page.evaluate(() => window.mount());
  const list = page.getByTestId('completed-task');
  await list.first().waitFor();

  // ================= the list
  check(await list.count() === 10, 'the first page holds 10 completed tasks');
  check((await page.getByTestId('completed-count').innerText()).includes('18'), 'the count says how many there are', await page.getByTestId('completed-count').innerText());
  const first = await list.first().innerText();
  check(first.includes('Completed job 01') && first.includes('Rutuja Turkewadkar') && first.includes('D Talk Corporation') && first.includes('Ashwini rajput') && first.includes('100%') && first.includes('Final remarks 1') && /medium/i.test(first),
    'a card shows the title, the employee, the department, who delegated it, the final progress, the remarks and the priority', first);
  check(/Completed on/i.test(first) && /Original deadline/i.test(first), 'and the original deadline and the completion date and time');
  check((await list.first().getByTestId('completed-at').innerText()).length > 8, 'the completion date has a time');
  check(await page.getByTestId('completed-page').innerText() === 'Page 1 of 2' && await page.getByTestId('completed-prev').isDisabled(), 'two pages; Previous is off on the first');

  // ================= pages
  await page.getByTestId('completed-next').click();
  await page.getByText('Page 2 of 2').waitFor();
  // the label changes at once; the previous page's cards stay until the next page is read
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 8);
  check(await list.count() === 8 && await page.getByTestId('completed-next').isDisabled(), 'the second page holds the other eight; Next is off on the last');
  check(requests.at(-1).includes('page=2'), 'the page is asked of the database', requests.at(-1));
  await page.getByTestId('completed-prev').click();
  await page.getByText('Page 1 of 2').waitFor();

  // ================= search, filters and sort (all answered by the database)
  await page.getByTestId('completed-search').fill('refund');
  await page.getByText('Urgent refund audit').waitFor();
  check(await list.count() === 1, 'search by the task title');
  check(requests.at(-1).includes('search=refund') && requests.at(-1).includes('page=1'), 'the search goes to the database, from page 1', requests.at(-1));
  await page.getByTestId('completed-search').fill('mia');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 1);
  check((await list.first().innerText()).includes('Urgent refund audit'), 'search by the employee name');
  await page.getByTestId('completed-search').fill('zzzz');
  await page.getByText('No completed task matches').waitFor();
  check(true, 'no match says so');
  await page.getByTestId('completed-clear').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 10);
  check(await page.getByTestId('completed-search').inputValue() === '', 'clear filters brings the list back');
  await page.getByTestId('completed-department').selectOption({ label: 'Digitree Infotech' });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 1);
  check((await list.first().innerText()).includes('Urgent refund audit'), 'filter by department');
  await page.getByTestId('completed-department').selectOption({ index: 0 });
  await page.getByTestId('completed-priority').selectOption('URGENT');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 1);
  check(requests.at(-1).includes('priority=URGENT'), 'filter by priority');
  await page.getByTestId('completed-priority').selectOption({ index: 0 });
  await page.getByTestId('completed-from').fill(day(-3));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 10 && !document.body.textContent.includes('Urgent refund audit'));
  check(requests.at(-1).includes(`from=${day(-3)}`), 'filter by completion date: from');
  await page.getByTestId('completed-to').fill(day(-3));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 0);
  check(true, 'a range with nothing in it is an empty list');
  await page.getByTestId('completed-clear').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 10);
  await page.getByTestId('completed-sort').selectOption('OLDEST');
  await page.waitForFunction(() => document.querySelector('[data-testid="completed-task"]')?.textContent?.includes('Urgent refund audit'));
  check(requests.at(-1).includes('sort=OLDEST'), 'sort: oldest first');
  await page.getByTestId('completed-sort').selectOption('LATEST');
  await page.waitForFunction(() => document.querySelector('[data-testid="completed-task"]')?.textContent?.includes('Completed job 01'));
  check(true, 'sort: latest completed first (the default)');
  const late = page.getByTestId('completed-task').filter({ hasText: 'Completed late' });
  check(await late.count() === 0, 'a task completed on time is not marked late');

  // ================= live: a task completed elsewhere appears, a reopened one leaves, without a reload
  await page.getByTestId('completed-search').fill('Brand new');
  await page.getByText('No completed task matches').waitFor();
  await page.evaluate(() => { window.__completed.push({ ...window.__completed[0], id: 'cnew', title: 'Brand new finish', completedAt: new Date().toISOString(), latestRemark: 'Just done' }); window.__emitChange(); });
  await page.getByText('Brand new finish').waitFor();
  check(await list.count() === 1, 'a task its employee has just completed shows up in the Completed section by itself');
  await page.evaluate(() => { window.__completed = window.__completed.filter(r => r.id !== 'cnew'); window.__emitChange(); });
  await page.getByText('No completed task matches').waitFor();
  check(true, 'a reopened task leaves the Completed section by itself');
  await page.getByTestId('completed-clear').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 10);

  // ================= a click opens the details
  await page.getByTestId('completed-search').fill('refund');
  await page.getByText('Urgent refund audit').waitFor();
  const reopened = list.first();
  check((await reopened.innerText()).includes('Reopened 2') && (await reopened.innerText()).includes('Completed late'), 'a reopened task says so, and one finished after its deadline is marked late', await reopened.innerText());
  await reopened.getByRole('heading').click();
  await page.getByTestId('task-workspace').waitFor();
  check(await page.getByTestId('task-workspace').isVisible(), 'a click on a completed task opens its details and history');
  await page.keyboard.press('Escape');

  // ================= an older database (the migration is not run yet)
  unavailable = true;
  await page.getByTestId('completed-search').fill('');
  await page.getByTestId('completed-unavailable').waitFor();
  check((await page.getByTestId('completed-unavailable').innerText()).length > 20, 'before the migration the section says it is not available yet, and does not crash');
  unavailable = false;
  await page.evaluate(() => window.__emitChange());

  // ================= phone width
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="completed-task"]').length === 10);
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'the list has no sideways scroll at 390px');
  check(errors.length === 0, 'no error in the page', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== TEAM TASKS COMPLETED BROWSER TESTS PASSED (${passed}) ===`);
