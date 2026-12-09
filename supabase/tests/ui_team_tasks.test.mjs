// Browser test of Team Tasks for the CEO (20270416000100): the "Tasks you assigned" cards open the task's details; the details show the task, the live
// progress, every update with what it replaced, the completion details and the delegation chain; the person who delegated the task can comment, send
// feedback, request changes, reopen and move the due date (and nobody else sees those buttons); the list searches, filters, sorts and follows live changes;
// at desktop and phone width. The database is answered in the page and the API by the test.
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
const countCalls = (page, fn) => page.evaluate(f => window.__calls.filter(c => c.fn === f).length, fn);
const wait = ms => new Promise(r => setTimeout(r, ms));
const MGMT_ALL = { canDirect: true, canComment: true, canRequestChanges: true, canReopen: false, canChangeDueDate: true, activity: [], reports: [] };
const json = (route, data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, error: { code: 'NOT_FOUND', message: 'not here' } }) });

try {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const posts = [];
  await page.route('**/api/v1/work-tasks/**', async route => {
    const req = route.request();
    const parts = new URL(req.url()).pathname.split('/'); // /api/v1/work-tasks/:id/:what
    const id = parts[4]; const what = parts[5];
    const st = await page.evaluate(() => window.__state.management);
    if (req.method() === 'GET' && what === 'management') return st[id] ? json(route, st[id]) : json(route, null, 404);
    if (req.method() === 'GET') return json(route, { taskId: id, title: 'x', status: 'IN_PROGRESS', assigneeName: null, canDelete: false, reason: null, subtasks: 0, updates: 0, dailyReports: 0 });
    const body = JSON.parse(req.postData() ?? '{}');
    posts.push({ id, what, body });
    // the database records it: the activity now holds the new entry
    await page.evaluate(([i, w, b]) => {
      const m = window.__state.management[i];
      const entry = w === 'notes' ? { kind: b.kind, note: b.body, data: {} } : w === 'reopen' ? { kind: 'REOPENED', note: b.reason, data: { fromStatus: 'COMPLETED', fromProgress: 100, toStatus: 'IN_PROGRESS', toProgress: 99 } } : { kind: 'DUE_DATE_CHANGED', note: b.reason ?? null, data: { from: null, to: b.dueDate } };
      m.activity.push({ id: m.activity.length + 1, at: new Date().toISOString(), actorId: 'ceo', actorName: 'Ashwini rajput', ...entry });
      if (w === 'reopen') {
        m.canReopen = false;
        // the database moves the task back to the active work: in progress, below 100%, no completion date (its updates stay)
        const t = window.__state.tasks.find(x => x.id === i);
        if (t) { t.status = 'IN_PROGRESS'; t.progress = 99; t.completedAt = null; }
        window.__emitChange();
      }
    }, [id, what, body]);
    return json(route, { id: 1, kind: body.kind ?? 'X', duplicate: false, taskId: id, status: 'IN_PROGRESS', progress: 99, dueDate: body.dueDate });
  });
  // the Completed section: the database answers a page of the completed tasks (here: from the in-page state)
  await page.route('**/api/v1/work-tasks/completed**', async route => {
    const rows = await page.evaluate(() => window.__state.tasks.filter(t => t.status === 'COMPLETED').map(t => ({
      id: t.id, parentId: t.parentId ?? null, title: t.title, priority: t.priority, status: 'COMPLETED', progress: t.progress, assigneeId: t.assignee.id, assigneeName: t.assignee.name,
      assignedById: t.assignedBy.id, assignedByName: t.assignedBy.name, departmentId: 'd', department: t.department, team: t.team, dueDate: t.dueDate, completedAt: t.completedAt,
      completedLate: !!t.dueDate && t.completedAt.slice(0, 10) > t.dueDate, latestRemark: t.latestUpdate?.note ?? null, reopenCount: 0 })));
    return json(route, { total: rows.length, page: 1, pageSize: 15, rows, departments: [] });
  });
  await page.goto(base);
  await page.evaluate(() => { window.__state.management['t-aak'] = { canDirect: true, canComment: true, canRequestChanges: true, canReopen: false, canChangeDueDate: true, activity: [], reports: [] }; });
  await page.evaluate(() => window.mount());
  await page.getByRole('heading', { name: 'Tasks you assigned (2)' }).waitFor();

  // ================= the list
  const cards = () => page.getByTestId('active-list').locator('article[data-task-card]');
  check(await cards().count() === 2, 'the CEO sees the two tasks they gave out that are still open (the finished one is in the Completed section)');
  check((await cards().first().innerText()).includes('View details'), 'each card says that its details can be opened');
  check(await cards().first().getAttribute('tabindex') === '0' && await cards().first().getAttribute('title') === 'Open task details', 'a card can be reached with the keyboard and says what a click does');
  const aak = page.locator('article[data-task-card="t-aak"]');
  check(/overdue/i.test(await aak.innerText()) && await page.getByTestId('ops-overdue').count() === 1, 'the one past its due date and not completed is marked Overdue (a completed one is not)');
  check((await aak.innerText()).includes('1 person below') && (await aak.getByTestId('ops-last-activity').innerText()).includes('Last activity 30 min ago'), 'the card shows the last activity anywhere in the chain (the member updated 30 minutes ago)');

  const names = async () => (await cards().evaluateAll(els => els.map(e => e.getAttribute('data-task-card')))).join();
  check(await names() === 't-aak,t-janvi', 'sorted by latest update by default: the chain with the newest activity first', await names());
  await page.getByTestId('ops-search').fill('janvi');
  check(await names() === 't-janvi', 'search by employee name');
  await page.getByTestId('ops-search').fill('rutuja');
  check(await cards().count() === 0, 'a finished task is not found in the Active list');
  await page.getByTestId('ops-search').fill('customer list');
  check(await names() === 't-janvi', 'search by task title');
  await page.getByTestId('ops-search').fill('mia');
  check(await names() === 't-aak', 'search also finds the people below');
  await page.getByTestId('ops-search').fill('zzz');
  check(await page.getByText('No task matches').isVisible() && (await page.getByTestId('ops-count').innerText()).includes('Showing 0 of 2'), 'no match says so');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  check(await cards().count() === 2 && await page.getByTestId('ops-search').inputValue() === '', 'clear filters brings everything back');
  check(await page.getByTestId('ops-status').locator('option[value="COMPLETED"]').count() === 0, 'Completed is not a status of the Active list');
  await page.getByTestId('ops-status').selectOption('OVERDUE');
  check(await names() === 't-aak', 'filter by status: Overdue');
  await page.getByTestId('ops-status').selectOption('ALL');
  await page.getByTestId('ops-department').selectOption('Digitree Infotech');
  check(await names() === 't-aak', 'filter by department');
  await page.getByTestId('ops-department').selectOption('ALL');
  await page.getByTestId('ops-priority').selectOption('HIGH');
  check(await names() === 't-janvi', 'filter by priority');
  await page.getByTestId('ops-priority').selectOption('ALL');
  await page.getByTestId('ops-deadline').selectOption('TODAY');
  check(await names() === 't-janvi', 'filter by deadline: due today');
  await page.getByTestId('ops-deadline').selectOption('OVERDUE');
  check(await names() === 't-aak', 'filter by deadline: overdue');
  await page.getByTestId('ops-deadline').selectOption('ALL');
  await page.getByTestId('ops-sort').selectOption('PROGRESS_HIGH');
  check(await names() === 't-aak,t-janvi', 'sort by progress, highest first');
  await page.getByTestId('ops-sort').selectOption('PROGRESS_LOW');
  check(await names() === 't-janvi,t-aak', 'sort by progress, lowest first');
  await page.getByTestId('ops-sort').selectOption('OVERDUE_FIRST');
  check((await names()).startsWith('t-aak'), 'sort overdue first');
  await page.getByTestId('ops-sort').selectOption('LATEST_UPDATE');

  // ================= a click opens the details (Rutuja: completed, four updates; her task is in the Completed section)
  const dialog = page.getByTestId('task-workspace');
  await page.getByTestId('completed-section').locator('article[data-task-card="t-rutuja"]').getByRole('heading').first().click();
  await dialog.waitFor();
  check(await countCalls(page, 'work_task_details') === 1, 'clicking a task opens its details, loaded from the database');
  const text = await dialog.innerText();
  check(text.includes('Rutuja Turkewadkar') && text.includes('Department Head') && text.includes('Details of daily report'), 'the assigned employee, their designation and level, and the description');
  check(text.includes('D Talk Corporation') && text.includes('Ashwini rajput') && /medium/i.test(text), 'the department, who delegated it and the priority');
  check(/assigned/i.test(text) && /work started/i.test(text) && /due date/i.test(text) && /completed/i.test(text), 'assigned, work started, due and completion dates are all there');
  check((await dialog.getByRole('progressbar').first().getAttribute('aria-valuenow')) === '100' && text.includes('100%'), 'the progress is what the database holds (100%)');
  check((await dialog.getByTestId('deadline-state').innerText()) === 'Completed 2 days late', 'completed after its due date is called completed late (by how much), not overdue', await dialog.getByTestId('deadline-state').innerText());
  check(/updates submitted\s*4/i.test(text), 'the number of updates is 4');
  const records = dialog.getByTestId('update-record');
  check(await records.count() === 4, 'every update is listed');
  check((await records.first().innerText()).includes('Started working') && (await records.last().innerText()).includes('Sent the final report'), 'oldest first, the latest last');
  check(/latest/i.test(await records.last().innerText()) && !/latest/i.test(await records.first().innerText()), 'the latest update is marked');
  const changes = await dialog.getByTestId('update-change').allInnerTexts();
  check(changes[0].includes('Pending → In progress') && changes[0].includes('0% → 25%'), 'the first update shows what it replaced: Pending, 0% → In progress, 25%', changes[0]);
  check(changes[1].includes('25% → 50%') && changes[2].includes('50% → 75%') && changes[3].includes('In progress → Completed') && changes[3].includes('75% → 100%'), 'each update shows the previous and the new progress and status', changes);
  const link = records.last().locator('a[href="https://example.com/final-report.pdf"]');
  check(await link.count() === 1 && await link.getAttribute('rel') === 'noopener noreferrer nofollow' && await link.getAttribute('target') === '_blank', 'a link written in an update opens safely in a new tab');
  const completion = dialog.getByTestId('completion-details');
  const done = await dialog.getByRole('region', { name: 'Completion details' }).innerText();
  check(await completion.count() === 1 && done.includes('Rutuja Turkewadkar') && done.includes('100%') && done.includes('Sent the final report') && done.includes('Nothing left to do'), 'completion details: who, final progress, the work completed and the final remarks', done);
  check(await dialog.getByRole('region', { name: 'Completion details' }).locator('a[href="https://example.com/final-report.pdf"]').count() >= 1, 'the deliverable link is listed with the completion');
  check(await dialog.getByRole('region', { name: 'Manage this task' }).count() === 0, 'no management panel while the server has not said the CEO may act (before the migration)');
  check(await dialog.getByRole('region', { name: 'Activity timeline' }).isVisible(), 'the activity timeline is there');
  await page.keyboard.press('Escape');
  check(await dialog.count() === 0, 'Escape closes the details and returns to the list');

  // ================= the manager's actions (Aakanksha: in progress, delayed, a member below)
  await page.locator('article[data-task-card="t-aak"]').getByRole('heading').or(page.locator('article[data-task-card="t-aak"]').getByText('Delegated by')).first().click();
  await dialog.waitFor();
  check((await dialog.getByTestId('deadline-state').innerText()).startsWith('Delayed · 3 days past the due date'), 'a task past its due date shows how late it is');
  check((await dialog.getByRole('region', { name: 'Progress' }).innerText()).includes('Two reports left'), 'the remaining work is the one the employee reported');
  const manage = dialog.getByRole('region', { name: 'Manage this task' });
  await manage.waitFor();
  check(await manage.getByTestId('manage-reopen').count() === 0, 'an unfinished task cannot be reopened');
  check(await dialog.getByRole('region', { name: 'Who has this task' }).isVisible() && await dialog.getByTestId('chain-node').count() === 2, 'the delegation chain is listed: Aakanksha and Mia');
  await manage.getByTestId('manage-note').click();
  await manage.getByTestId('manage-note-send').click();
  check((await manage.getByRole('alert').innerText()).includes('at least 3'), 'an empty message is refused in the form');
  await manage.getByRole('radio', { name: 'Request changes' }).click();
  await manage.getByTestId('manage-note-body').fill('Please add the pending refunds to the report');
  await manage.getByTestId('manage-note-send').click();
  await dialog.getByRole('region', { name: 'Comments and feedback (1)' }).waitFor();
  check(posts.length === 1 && posts[0].what === 'notes' && posts[0].id === 't-aak' && JSON.stringify(posts[0].body) === JSON.stringify({ kind: 'CHANGES_REQUESTED', body: 'Please add the pending refunds to the report' }), 'the request for changes is sent with the kind and the text only (no author, no role)', posts[0]);
  check((await dialog.getByRole('region', { name: 'Comments and feedback (1)' }).innerText()).includes('Ashwini rajput') && (await dialog.getByRole('region', { name: 'Activity timeline' }).innerText()).includes('Changes requested'), 'it appears in the comments and in the activity timeline');
  check((await dialog.innerText()).includes('The employee has been told'), 'the manager is told the employee was notified');
  await manage.getByTestId('manage-due').click();
  const newDate = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 6); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
  await manage.getByTestId('manage-due-date').fill(newDate);
  await manage.getByTestId('manage-due-save').click();
  await dialog.getByText('Due date changed').first().waitFor();
  check(posts.length === 2 && posts[1].what === 'due-date' && posts[1].body.dueDate === newDate, 'a new due date is sent', posts[1]);
  check(await dialog.locator('[data-testid="activity-note"]').count() === 1, 'the due date change is in the timeline, not among the comments');

  // ================= the chain: open Mia, come back
  await dialog.getByTestId('chain-node').nth(1).click();
  await dialog.getByTestId('chain-back').waitFor();
  check((await dialog.innerText()).includes('Mia Member') && (await dialog.innerText()).includes('Called ten customers'), 'opening a person in the chain shows their own task and updates');
  check(await dialog.getByRole('region', { name: 'Manage this task' }).count() === 0, 'and the CEO has no management panel on it until the server says so for that task');
  await dialog.getByTestId('chain-back').click();
  await dialog.getByRole('region', { name: 'Who has this task' }).waitFor();
  await page.keyboard.press('Escape');

  // ================= reopen on a finished task
  await page.evaluate(() => { window.__state.management['t-rutuja'] = { canDirect: true, canComment: true, canRequestChanges: false, canReopen: true, canChangeDueDate: false, activity: [], reports: [
    { id: 'r1', reportDate: '2030-01-01', progress: 100, status: 'APPROVED', reviewedByName: 'Tara Lead', reviewedAt: null, reviewRemarks: 'Looks right' }] }; });
  await page.getByTestId('completed-section').locator('article[data-task-card="t-rutuja"]').getByRole('heading').first().click();
  const m2 = dialog.getByRole('region', { name: 'Manage this task' });
  await m2.waitFor();
  check(await m2.getByTestId('manage-due').count() === 0 && await m2.getByTestId('manage-reopen').isVisible(), 'a completed task offers reopening, not a new due date');
  check((await dialog.getByTestId('completion-approval').innerText()).includes('1 approved') && await dialog.getByTestId('report-approvals').isVisible(), 'the existing approval status of its daily reports is shown');
  await m2.getByTestId('manage-note').click();
  check(await m2.getByRole('radio', { name: 'Request changes' }).isDisabled(), 'asking for changes on a completed task is not offered (reopen instead)');
  await m2.getByTestId('manage-reopen').click();
  await m2.getByTestId('manage-reopen-reason').fill('no');
  await m2.getByTestId('manage-reopen-save').click();
  check((await m2.getByRole('alert').innerText()).includes('at least 5'), 'a reopening needs a reason');
  await m2.getByTestId('manage-reopen-reason').fill('The refund cases are wrong');
  await m2.getByTestId('manage-reopen-save').click();
  await dialog.getByText('Task reopened').first().waitFor();
  check(posts.length === 3 && posts[2].what === 'reopen' && posts[2].body.reason === 'The refund cases are wrong' && posts[2].body.progress === null, 'the reopening is sent with its reason', posts[2]);
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="active-list"] article[data-task-card="t-rutuja"]').waitFor();
  check(await cards().count() === 3 && await page.getByTestId('completed-section').locator('article[data-task-card="t-rutuja"]').count() === 0,
    'the reopened task is back in the Active list and has left the Completed section, without a reload');

  // ================= someone who may not direct the task, and a server that cannot say
  await page.evaluate(() => { window.__state.management['t-janvi'] = { canDirect: false, canComment: false, canRequestChanges: false, canReopen: false, canChangeDueDate: false, activity: [], reports: [] }; });
  await page.locator('article[data-task-card="t-janvi"]').getByText('Delegated by Ashwini rajput').click();
  await dialog.waitFor();
  await dialog.getByRole('region', { name: 'Task overview' }).waitFor();
  await wait(150);
  check(await dialog.getByRole('region', { name: 'Manage this task' }).count() === 0 && await dialog.getByTestId('manage-panel').count() === 0, 'a person the database says may not direct the task sees no actions at all');
  check((await dialog.getByTestId('deadline-state').innerText()) === 'On track · 0 days left' || (await dialog.getByTestId('deadline-state').innerText()) === 'Due today', 'a task due today is not delayed');
  check(await dialog.getByText('No work update has been submitted yet.').isVisible(), 'a task nobody has updated says so');
  await page.keyboard.press('Escape');

  // ================= live: an employee updates, the open details and the list follow, without a reload
  await page.locator('article[data-task-card="t-aak"]').getByText('Delegated by Ashwini rajput').click();
  await dialog.waitFor();
  await dialog.getByRole('region', { name: 'Progress' }).waitFor();
  const before = await countCalls(page, 'work_task_details');
  const beforeList = await countCalls(page, 'operations_tasks_active');
  // the employee sends an update: the task row and the history change in the database, then Realtime tells every open page
  await page.evaluate(() => {
    const s = window.__state;
    const n = s.tasks.find(t => t.id === 't-aak');
    n.progress = 85; n.latestUpdate = { note: 'Only one report left', at: new Date().toISOString() };
    s.more['t-aak'] = [{ id: 'a2', at: new Date().toISOString(), authorId: 'aak', authorName: 'Aakanksha Bhavsar', status: 'IN_PROGRESS', progress: 85, workCompleted: 'Only one report left', remainingWork: 'One report', blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null }];
  });
  await page.evaluate(() => { window.__emitChange(); window.__emitChange(); window.__emitChange(); });
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent?.includes('85%'));
  check((await dialog.getByRole('progressbar').first().getAttribute('aria-valuenow')) === '85', 'the open details show the new progress without a reload');
  check(/updates submitted\s*2/i.test(await dialog.innerText()) && (await dialog.getByTestId('update-change').last().innerText()).includes('60% → 85%'), 'the new update is in the history, with the progress it replaced');
  await wait(400);
  check(await countCalls(page, 'work_task_details') === before + 1, 'a burst of three live changes reloads the details once', await countCalls(page, 'work_task_details') - before);
  check(await countCalls(page, 'operations_tasks_active') === beforeList + 1, 'and the list once (no duplicate downloads)', await countCalls(page, 'operations_tasks_active') - beforeList);
  await page.keyboard.press('Escape');
  check((await page.locator('article[data-task-card="t-aak"]').innerText()).includes('85%'), 'the card behind shows the new progress too');

  // ================= phone width
  await page.setViewportSize({ width: 390, height: 844 });
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'the list has no sideways scroll at 390px');
  await page.locator('[data-testid="active-list"] article[data-task-card="t-rutuja"]').getByText('Delegated by Ashwini rajput').click();
  await dialog.waitFor();
  const box = await dialog.boundingBox();
  check(box.width >= 389 && box.height >= 843, 'the details fill the phone screen', box);
  check(!(await page.evaluate(() => { const d = document.querySelector('[role="dialog"]'); return d.scrollWidth > d.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth + 1; })), 'with no sideways scroll inside it either');
  check(await dialog.getByRole('button', { name: 'Close task' }).isVisible(), 'and a close button');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 900 });
  check(errors.length === 0, 'no error in the page', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== TEAM TASKS BROWSER TESTS PASSED (${passed}) ===`);
