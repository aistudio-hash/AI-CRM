// Browser test of Team tasks: the Operations Head's "Tasks you assigned" list and what opens from a card. Clicking a delegated task opens its workspace
// with the complete information, the live progress, every employee update with what it changed, the completion details and the giver's actions; the
// list has search, filters and sorting; the screen follows an employee's update without a reload; a manager who did not give the task has no actions;
// and everything works at phone width.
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
const authStub = path.resolve('supabase/tests/ui/team_tasks_auth_stub.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/team_tasks_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: authStub })); } }]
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

const day = off => { const d = new Date(); d.setDate(d.getDate() + off); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const iso = min => new Date(Date.now() + min * 60_000).toISOString();
const node = o => ({
  id: o.id, parentId: null, title: o.title, description: o.description ?? null, assignmentNote: null, priority: o.priority ?? 'MEDIUM', status: o.status ?? 'ASSIGNED', progress: o.progress ?? 0,
  function: 'SUPPORT', handling: null, assignee: { id: `a-${o.id}`, name: o.who, role: o.role ?? 'DEPARTMENT_HEAD' }, assignedBy: { id: 'ceo', name: 'Ashwini rajput' },
  department: o.department ?? 'Wabastore', team: null, assignedAt: o.assignedAt ?? iso(-3000), dueDate: o.due ?? null, completedAt: o.completedAt ?? null,
  latestUpdate: o.latest ?? null, children: o.children ?? []
});
const upd = (id, status, progress, minAgo, extra = {}) => ({ id, at: iso(-minAgo), authorId: 'emp', authorName: extra.author ?? 'Janvi Wari', status, progress, workCompleted: extra.done ?? null, remainingWork: extra.left ?? null,
  blockers: extra.blockers ?? null, nextSteps: extra.next ?? null, expectedCompletion: extra.expected ?? null, note: extra.done ?? null, requestId: null });
const detail = o => ({
  task: {
    id: o.id, parentId: null, title: o.title, description: o.description ?? 'Share the list of new customers with the sales team.', priority: o.priority ?? 'MEDIUM', status: o.status, progress: o.progress,
    dueDate: o.due ?? null, createdAt: iso(-3000), completedAt: o.completedAt ?? null, lastUpdateAt: o.updates?.[0]?.at ?? null, lastUpdateNote: o.updates?.[0]?.workCompleted ?? null, assignmentNote: null, handling: null,
    startedAt: o.updates?.length ? o.updates[o.updates.length - 1].at : null,
    overdue: o.status !== 'COMPLETED' && !!o.due && o.due < day(0), blocked: o.status === 'BLOCKED',
    assignee: { id: `a-${o.id}`, name: o.who, role: 'TEAM_HEAD', designation: o.designation ?? 'Support Team Lead', managementLevel: o.level ?? 'Team Lead', team: 'Support A', department: o.department ?? 'Wabastore' },
    assignedBy: { id: 'ceo', name: 'Ashwini rajput', designation: 'Chief Executive Officer', managementLevel: 'CEO' }, customer: null
  },
  updates: o.updates ?? [], requests: [], notes: o.notes ?? [], canUpdate: false, canRequest: o.canDirect && o.status !== 'COMPLETED', canManage: true, canDirect: !!o.canDirect,
  timeline: [
    { kind: 'TASK_CREATED', at: iso(-3000), actorName: 'Ashwini rajput', note: null, data: {} },
    { kind: 'TASK_ASSIGNED', at: iso(-3000), actorName: 'Ashwini rajput', note: null, data: { assignee: o.who } },
    ...(o.updates ?? []).slice().reverse().map(u => ({ kind: 'PROGRESS_UPDATE', at: u.at, actorName: u.authorName, note: u.workCompleted, data: { status: u.status, progress: u.progress, statusChangedFrom: null } }))
  ]
});

// the four tasks the Operations Head gave
const t1Updates = [
  upd('u3', 'IN_PROGRESS', 75, 60, { done: 'Frontend integration completed', left: 'Testing is still pending', next: 'Run the full test' }),
  upd('u2', 'IN_PROGRESS', 50, 240, { done: 'Backend implementation completed' }),
  upd('u1', 'IN_PROGRESS', 25, 600, { done: 'Started working on the customer list' })
];
const T1 = { id: 't1', title: 'Share new customer list', who: 'Janvi Wari', priority: 'HIGH', status: 'IN_PROGRESS', progress: 75, due: day(-2), updates: t1Updates, canDirect: true };
const T2 = {
  id: 't2', title: 'Daily report', who: 'Rutuja Turkewadkar', role: 'DEPARTMENT_HEAD', designation: 'Department Head', level: 'Department Head', priority: 'MEDIUM', status: 'COMPLETED', progress: 100, due: day(-2), completedAt: iso(-30),
  updates: [
    upd('c2', 'COMPLETED', 100, 30, { author: 'Rutuja Turkewadkar', done: 'Report finished, shared at https://docs.example.com/report-7', next: 'Reviewed by the team', left: 'Nothing left' }),
    upd('c1', 'IN_PROGRESS', 60, 400, { author: 'Rutuja Turkewadkar', done: 'Collected the numbers from every team' })
  ],
  notes: [{ id: 1, kind: 'COMMENT', body: 'Thanks, reading it now', at: iso(-20), authorId: 'ceo', authorName: 'Ashwini rajput', data: {} }], canDirect: true
};
const T3 = { id: 't3', title: 'Digitree onboarding call', who: 'Aakanksha Bhavsar', department: 'Digitree', priority: 'LOW', status: 'ASSIGNED', progress: 0, due: null, updates: [], canDirect: true };
const T4 = { id: 't4', title: 'Plan the campaign', who: 'Karan Mehta', department: 'D Talk', priority: 'URGENT', status: 'IN_PROGRESS', progress: 80, due: day(5), updates: [upd('k1', 'IN_PROGRESS', 80, 90, { done: 'Plan drafted for approval' })], canDirect: false };
const ALL = [T1, T2, T3, T4];
const nodeOf = t => node({ ...t, latest: t.updates?.[0] ? { note: t.updates[0].workCompleted, at: t.updates[0].at } : null, completedAt: t.completedAt ?? null });
const install = async page => page.evaluate(({ nodes, details }) => {
  const s = window.__state;
  s.ops = nodes; s.detail = Object.fromEntries(details.map(d => [d.task.id, d])); window.__calls.length = 0;
}, { nodes: ALL.map(nodeOf), details: ALL.map(detail) });
const calls = (page, fn) => page.evaluate(f => window.__calls.filter(c => c.fn === f).length, fn);
const cards = page => page.locator('[data-testid="ops-task-card"]');

try {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const apiCalls = [];
  const lastPost = () => apiCalls.filter(c => c.method === 'POST').at(-1);
  await page.route('**/api/v1/**', async route => {
    const req = route.request();
    apiCalls.push({ method: req.method(), url: new URL(req.url()).pathname, body: req.postData() ? JSON.parse(req.postData()) : null });
    const fail = page.__fail;
    if (fail && req.method() === 'POST') { page.__fail = null; return route.fulfill({ status: fail.status, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'ERR', message: fail.message } }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { id: 9, taskId: 't1', kind: 'COMMENT', at: new Date().toISOString() } }) });
  });

  // ================= the list
  await page.goto(base);
  await page.evaluate(() => { window.__state.ops = []; });
  await page.evaluate(() => window.mountOps());
  await page.waitForTimeout(100);
  await install(page);
  await page.evaluate(() => window.__realtime.forEach(cb => cb()));
  await page.getByText('Tasks you assigned (4)').waitFor({ timeout: 6000 });
  check(await cards(page).count() === 4, 'the Operations Head sees the four tasks they gave, as cards');
  check(await page.locator('[data-task-card]').count() === 4 && await page.getByRole('button', { name: /View details of Share new customer list/ }).isVisible(), 'every card says that details are available and is clickable');
  check(await page.getByTestId('node-overdue').count() === 1 && await page.locator('[data-task-card="t1"]').getByTestId('node-overdue').isVisible(), 'only the overdue task is marked Overdue on its card (the completed one past its deadline is not)');

  // ================= filters, search and sorting
  const search = page.getByTestId('ops-search');
  await search.fill('rutuja');
  check(await cards(page).count() === 1 && await page.getByText('Tasks you assigned (1 of 4)').isVisible(), 'search by the employee\'s name');
  await search.fill('digitree onboarding');
  check(await cards(page).count() === 1, 'search by task title');
  await search.fill('');
  await page.getByTestId('ops-status').selectOption('COMPLETED');
  check(await cards(page).count() === 1, 'filter by status: Completed');
  await page.getByTestId('ops-status').selectOption('OVERDUE');
  check(await cards(page).count() === 1, 'filter by status: Overdue (calculated from the deadline: the completed task is not overdue)');
  await page.getByTestId('ops-status').selectOption('');
  await page.getByTestId('ops-department').selectOption('D Talk');
  check(await cards(page).count() === 1, 'filter by department');
  await page.getByTestId('ops-department').selectOption('');
  await page.getByTestId('ops-priority').selectOption('URGENT');
  check(await cards(page).count() === 1, 'filter by priority');
  await page.getByTestId('ops-priority').selectOption('');
  await page.getByTestId('ops-deadline').selectOption('NONE');
  check(await cards(page).count() === 1, 'filter by deadline: none set');
  await page.getByTestId('ops-deadline').selectOption('WEEK');
  check(await cards(page).count() === 1, 'filter by deadline: the next 7 days');
  await page.getByTestId('ops-clear').click();
  check(await cards(page).count() === 4 && await page.getByTestId('ops-clear').count() === 0, 'clearing the filters brings every task back');
  await page.getByTestId('ops-sort').selectOption('PROGRESS');
  check((await cards(page).first().innerText()).includes('Daily report'), 'sort by progress: the 100% task first');
  await page.getByTestId('ops-sort').selectOption('OVERDUE');
  check((await cards(page).first().innerText()).includes('Share new customer list'), 'sort by overdue: the overdue task first');
  await page.getByTestId('ops-sort').selectOption('LATEST_UPDATE');
  check((await cards(page).first().innerText()).includes('Daily report') && (await cards(page).last().innerText()).includes('Digitree onboarding call'), 'sort by latest update: the newest update first, a task with no update last');
  await search.fill('nothing like this');
  check(await page.getByText('No task matches').isVisible(), 'no match: the list says so');
  await search.fill('');
  await page.getByTestId('ops-sort').selectOption('NEWEST');

  // ================= click a task: the complete details
  await page.locator('[data-task-card="t1"]').getByText('Share new customer list').click();
  const dlg = page.getByRole('dialog', { name: 'Share new customer list' });
  await dlg.waitFor();
  check(await calls(page, 'work_task_details') >= 1 && await page.evaluate(() => window.__calls.filter(c => c.fn === 'work_task_details').at(-1).args.p_task) === 't1', 'clicking the card opens that task\'s details (the database is asked for exactly that task)');
  check(await dlg.getByText('Janvi Wari').first().isVisible() && await dlg.getByText(/Support Team Lead/).first().isVisible(), 'the employee\'s name and designation');
  check(await dlg.getByText('Management level').isVisible() && await dlg.getByText('Team Lead', { exact: true }).first().isVisible(), 'the management level');
  check(await dlg.getByText('Delegated by').isVisible() && await dlg.getByText(/Chief Executive Officer/).first().isVisible(), 'who delegated the task');
  check(await dlg.getByText('Share the list of new customers with the sales team.').isVisible(), 'the description');
  for (const label of ['Department', 'Team', 'Priority', 'Assigned', 'Start date', 'Deadline', 'Status', 'Latest update']) check(await dlg.locator('dt', { hasText: new RegExp(`^${label}$`) }).count() >= 1, `the overview shows ${label}`);
  check(await dlg.getByTestId('task-timing').innerText() === 'Overdue by 2 days', 'the task is flagged as overdue, by how many days');
  check(await dlg.getByRole('progressbar').first().getAttribute('aria-valuenow') === '75' && (await dlg.getByText('75%').count()) >= 1, 'the progress is 75%, read from the database');
  check(await dlg.getByTestId('remaining-work').getByText('Testing is still pending').isVisible(), 'what remains is shown');
  check(await dlg.getByText('Updates submitted').locator('xpath=following-sibling::dd').innerText() === '3', 'the number of updates');

  // ================= every update, with what it changed
  const recs = dlg.getByTestId('update-record');
  check(await recs.count() === 3, 'all three updates are in the history');
  check((await recs.nth(0).innerText()).includes('Started working on the customer list') && (await recs.nth(2).innerText()).includes('Frontend integration completed'), 'in chronological order, oldest first');
  check((await recs.nth(2).innerText()).toLowerCase().includes('latest') && !(await recs.nth(0).innerText()).toLowerCase().includes('latest'), 'the latest update is clearly marked');
  check((await recs.nth(0).getByTestId('update-change').innerText()).replace(/\s+/g, ' ') === 'Status: Pending → In progress Progress: 0% → 25%', 'the first update shows Pending 0% -> In progress 25%');
  check((await recs.nth(1).getByTestId('update-change').innerText()).replace(/\s+/g, ' ') === 'Status: In progress → In progress Progress: 25% → 50%', 'the next shows the previous and the new progress');
  check((await recs.nth(2).getByTestId('update-change').innerText()).includes('50% → 75%'), 'and the last 50% -> 75%');
  check(await recs.nth(0).getByText('Janvi Wari').isVisible(), 'each update shows who wrote it');
  await dlg.getByRole('button', { name: /Oldest first|Newest first/ }).click();
  check((await dlg.getByTestId('update-record').nth(0).innerText()).includes('Frontend integration completed'), 'the order can be flipped to newest first');

  // ================= the giver's actions
  check(await dlg.getByTestId('mgr-comment').isVisible() && await dlg.getByTestId('mgr-feedback').isVisible() && await dlg.getByTestId('mgr-changes').isVisible()
    && await dlg.getByTestId('mgr-deadline').isVisible() && await dlg.getByTestId('view-history').isVisible() && await dlg.getByLabel('Task actions').getByRole('button', { name: 'Request update' }).isVisible(),
    'the giver can add a comment, send feedback, request changes, change the deadline, request an update and view the history');
  check(await dlg.getByTestId('mgr-reopen').count() === 0, 'an open task has no Reopen');
  await dlg.getByTestId('mgr-comment').click();
  await dlg.getByTestId('mgr-text').fill('ok');
  await dlg.getByTestId('mgr-submit').click();
  check(await dlg.getByRole('alert').getByText(/at least 5 characters/).isVisible() && apiCalls.filter(c => c.method === 'POST').length === 0, 'a too-short comment is refused on the screen, nothing is sent');
  await dlg.getByTestId('mgr-text').fill('Please add the phone numbers too');
  await dlg.getByTestId('mgr-submit').click();
  await dlg.getByText('Comment added.').waitFor();
  const sent = lastPost();
  check(sent.method === 'POST' && sent.url === '/api/v1/work-tasks/t1/notes' && sent.body.kind === 'COMMENT' && sent.body.body === 'Please add the phone numbers too' && Object.keys(sent.body).sort().join() === 'body,kind',
    'the comment is sent to the API with only its kind and text (nobody\'s id or role)', sent);
  check(await page.evaluate(() => window.__calls.filter(c => c.fn === 'work_task_details').length) >= 2 && await calls(page, 'operations_tasks') >= 2, 'the details and the list reload after the action');
  await dlg.getByTestId('mgr-changes').click();
  await dlg.getByTestId('mgr-text').fill('Add the company name to every row');
  page.__fail = { status: 403, message: 'Only the person who gave this task can comment on it or ask for changes.' };
  await dlg.getByTestId('mgr-submit').click();
  await dlg.getByRole('alert').getByText(/Only the person who gave this task/).waitFor();
  check(await dlg.getByTestId('mgr-text').inputValue() === 'Add the company name to every row', 'a refusal from the server is shown and the text is kept');
  await dlg.getByTestId('mgr-submit').click();
  await dlg.getByText('Changes requested. The employee has been told.').waitFor();
  check(lastPost().body.kind === 'CHANGES_REQUESTED', 'request changes is sent as CHANGES_REQUESTED');
  await dlg.getByTestId('mgr-deadline').click();
  check(await dlg.getByTestId('mgr-date').isVisible(), 'change deadline asks for a date');
  await dlg.getByTestId('mgr-date').fill(day(9));
  await dlg.getByTestId('mgr-text').fill('The customer asked for more time');
  await dlg.getByTestId('mgr-submit').click();
  await dlg.getByText('Deadline changed. The employee has been told.').waitFor();
  check(lastPost().url === '/api/v1/work-tasks/t1/deadline' && lastPost().body.dueDate === day(9) && lastPost().body.reason === 'The customer asked for more time', 'the new deadline and the reason are sent');

  // ================= it follows the employee's update, without a reload
  await page.evaluate(({ update, nodeId }) => {
    const s = window.__state;
    const d = s.detail[nodeId];
    d.updates = [update, ...d.updates];
    d.task.progress = 90; d.task.lastUpdateAt = update.at;
    const n = s.ops.find(x => x.id === nodeId); n.progress = 90; n.latestUpdate = { note: update.workCompleted, at: update.at };
    window.__realtime.forEach(cb => cb());
  }, { update: upd('u4', 'IN_PROGRESS', 90, 0, { done: 'Testing finished, final checks left' }), nodeId: 't1' });
  await dlg.getByText('Testing finished, final checks left').first().waitFor({ timeout: 6000 });
  check(await dlg.getByTestId('update-record').count() === 4 && await dlg.getByRole('progressbar').first().getAttribute('aria-valuenow') === '90', 'an employee\'s new update appears in the open details, with the new progress, without a reload');
  check((await dlg.getByTestId('update-record').nth(1).innerText()).includes('Frontend integration completed') && (await dlg.getByTestId('update-record').nth(3).innerText()).includes('Started working on the customer list'), 'and the earlier updates are all still there (newest first now)');
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'detached' });
  await page.locator('[data-task-card="t1"]').getByText('90%').waitFor({ timeout: 6000 });
  check(true, 'the card behind shows 90% too');

  // ================= a completed task: completion details
  await page.locator('[data-task-card="t2"]').getByText('Daily report').click();
  const done = page.getByRole('dialog', { name: 'Daily report' });
  await done.waitFor();
  const comp = done.getByTestId('completion-details');
  const compText = (await comp.innerText()).toLowerCase();
  check(await comp.isVisible() && compText.includes('completed on') && compText.includes('100%') && compText.includes('completed 2 days late'), 'completion date, final progress and that it was finished late');
  check(await done.getByText('Report finished, shared at').first().isVisible() && await done.getByText('Reviewed by the team').first().isVisible(), 'the completion description and the final remarks');
  const link = done.locator('a[href="https://docs.example.com/report-7"]').first();
  check(await link.isVisible() && await link.getAttribute('rel') === 'noopener noreferrer' && await link.getAttribute('target') === '_blank', 'a deliverable shared as a link is clickable and opens safely');
  check(await done.getByTestId('update-record').count() === 2, 'the complete progress history is there too');
  check(await done.getByText('Thanks, reading it now').isVisible(), 'the giver\'s earlier comment is shown');
  check(await done.getByTestId('mgr-reopen').isVisible() && await done.getByTestId('mgr-changes').count() === 0 && await done.getByTestId('mgr-deadline').count() === 0, 'a completed task offers Reopen, not request changes or a new deadline');
  await done.getByTestId('mgr-reopen').click();
  await done.getByTestId('mgr-text').fill('short');
  await done.getByTestId('mgr-submit').click();
  check(await done.getByRole('alert').getByText(/at least 10 characters/).isVisible(), 'a reopen needs a real reason');
  await done.getByTestId('mgr-text').fill('The report misses the Friday numbers');
  await done.getByTestId('mgr-submit').click();
  await done.getByText(/Task reopened/).waitFor();
  check(lastPost().url === '/api/v1/work-tasks/t2/reopen' && lastPost().body.reason === 'The report misses the Friday numbers', 'reopen is sent with its reason');
  await page.keyboard.press('Escape');

  // ================= a task the signed-in manager did not give: read only
  await page.locator('[data-task-card="t4"]').getByText('Plan the campaign').click();
  const ro = page.getByRole('dialog', { name: 'Plan the campaign' });
  await ro.waitFor();
  check(await ro.getByTestId('mgr-comment').count() === 0 && await ro.getByTestId('mgr-feedback').count() === 0 && await ro.getByTestId('mgr-changes').count() === 0 && await ro.getByTestId('mgr-deadline').count() === 0 && await ro.getByTestId('mgr-reopen').count() === 0,
    'a manager who did not give the task sees it but has none of the giver\'s actions');
  check(await ro.getByTestId('view-history').isVisible() && await ro.getByTestId('update-record').count() === 1, 'they can still view its complete work history');
  await page.keyboard.press('Escape');

  // ================= a task nobody has started
  await page.locator('[data-task-card="t3"]').getByText('Digitree onboarding call').click();
  const fresh = page.getByRole('dialog', { name: 'Digitree onboarding call' });
  await fresh.waitFor();
  check(await fresh.getByText('Not started yet').first().isVisible() && await fresh.getByText('No work update has been submitted yet.').isVisible() && await fresh.getByText('No deadline').count() >= 0, 'a task with no update says so: not started, no updates, no invented progress');
  await page.keyboard.press('Escape');

  // ================= keyboard: Enter on a focused card opens it
  await page.locator('[data-task-card="t3"]').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Digitree onboarding call' }).waitFor();
  await page.keyboard.press('Escape');

  // ================= phone width
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForTimeout(150);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'the list has no sideways scroll at 390px');
  check(await page.getByTestId('ops-search').isVisible() && await page.getByTestId('ops-sort').isVisible(), 'search and sorting are usable at 390px');
  await page.locator('[data-task-card="t1"]').getByText('Share new customer list').click();
  const phone = page.getByRole('dialog', { name: 'Share new customer list' });
  await phone.waitFor();
  const box = await phone.boundingBox();
  check(box.width >= 389 && box.x <= 1, 'the workspace fills the phone screen');
  check(await page.evaluate(() => { const b = document.querySelector('[data-testid="workspace-body"]'); return b.scrollWidth <= b.clientWidth + 1; }), 'the details have no sideways scroll at 390px');
  check(await phone.getByTestId('mgr-comment').isVisible() && await phone.getByTestId('update-record').first().isVisible(), 'the actions and the history are reachable on a phone');
  await phone.getByTestId('mgr-comment').click();
  check(await phone.getByTestId('mgr-text').isVisible() && await phone.getByTestId('mgr-submit').isVisible(), 'the comment form fits on a phone');
  await page.keyboard.press('Escape');

  check(errors.length === 0, 'no script errors in the page', errors);
  console.log(`=== TEAM TASKS DETAIL BROWSER TESTS PASSED (${passed}) ===`);
} finally {
  await browser.close();
  srv.close();
}
