// Browser test of AI Studio's backlog on the project board (Phase 4d, 20270414001200, D13): an item nobody has ("Not assigned", no "Move to"),
// adding one (no person asked for, a request key, the same key on a retry), giving it to a person (only the people the database offers, with
// the version the board loaded, a stale board refused), the "Not assigned" filter, and a reader who may do neither. The API is a fake: who may
// add, give and see is the database's (supabase/tests/ai_studio_backlog_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio backlog browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_board_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B1 = '11111111-1111-4111-8111-111111111111', C1 = '22222222-2222-4222-8222-222222222222';
const ASHA = '55555555-5555-4555-8555-555555555555', RAVI = '66666666-6666-4666-8666-666666666666';
let mode = 'lead'; // lead (may add and give) | member (may do neither) | addfail | stale
let addFailures = 0;
const calls = [];
const card = (over) => ({ taskKey: null, devStage: 'ASSIGNED', status: 'ASSIGNED', priority: 'MEDIUM', taskType: 'FEATURE', progress: 0, dueDate: null, estimateHours: null,
  version: 1, stageChangedAt: null, reopenCount: 0, assigneeId: ASHA, assigneeName: 'Asha', sprintName: null, overdue: false, onHold: false, blocked: false, nextStages: [], ...over });
const col = (key, label, cards) => ({ key, label, count: cards.length, limit: 50, cards });
const board = () => {
  const lead = mode !== 'member';
  return {
    projectId: P, projectName: 'CRM', projectStatus: 'ACTIVE', hidden: 0, canAddBacklog: lead, unassigned: 1,
    people: [{ id: ASHA, name: 'Asha' }], sprints: [],
    filters: { sprint: null, assignee: null, type: null, priority: null, blocked: false, overdue: false },
    columns: [
      col('BACKLOG', 'Backlog', [card({ id: B1, taskKey: 'CRM-0009', title: 'Export to Excel', devStage: 'BACKLOG', assigneeId: null, assigneeName: null, version: 4, canAssign: lead })]),
      col('ASSIGNED', 'Assigned', [card({ id: C1, taskKey: 'CRM-0001', title: 'Login screen', canAssign: false })]),
      col('IN_DEVELOPMENT', 'In development', []), col('CODE_REVIEW', 'Code review', []), col('TESTING', 'Testing', []),
      col('RELEASE', 'Release', []), col('DONE', 'Done (14 days)', [])
    ]
  };
};
const person = (over) => ({ avatarUrl: null, designation: 'Developer', role: 'TEAM_MEMBER', primaryLeadId: null, primaryLeadName: 'Ravi', team: "Ravi's team", myTeam: true,
  onProject: true, assignmentType: 'SAME_TEAM', eligible: true, reason: null, workload: { active: 2, highPriority: 0, dueToday: 0, overdue: 0, crossTeam: 0 },
  onLeaveToday: false, punchedInToday: true, ...over });
const assignees = { projectId: P, projectName: 'CRM', managesProject: true, canAssignCrossTeam: false, people: [
  person({ id: ASHA, fullName: 'Asha' }),
  person({ id: RAVI, fullName: 'Ravi', role: 'TEAM_HEAD', eligible: false, reason: 'Not on this project' })
] };
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url, body });
    const [p] = url.split('?');
    if (req.method === 'GET' && p === `/ai-studio/projects/${P}/board`) return send(200, { success: true, data: board() });
    if (req.method === 'GET' && p === `/ai-studio/projects/${P}/assignees`) return send(200, { success: true, data: assignees });
    if (req.method === 'POST' && p === `/ai-studio/projects/${P}/backlog`) {
      if (mode === 'addfail' && addFailures++ === 0) return send(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'The server is busy. Try again.' } });
      return send(201, { success: true, data: { id: '77777777-7777-4777-8777-777777777777', taskKey: 'CRM-0010', title: body.title, assigneeId: null, assigneeName: null } });
    }
    if (req.method === 'POST' && p === `/ai-studio/tasks/${B1}/assign`) {
      if (mode === 'stale') return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed this task. Reload it and try again.' } });
      return send(200, { success: true, data: { id: B1, taskKey: 'CRM-0009', title: 'Export to Excel', assigneeId: body.assigneeId, assigneeName: 'Asha' } });
    }
    send(404, { success: false, error: { code: 'NOT_FOUND', message: 'Task not found.' } });
  });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const last = (pred) => [...calls].reverse().find(pred);
const boardGets = () => calls.filter(c => c.method === 'GET' && c.url.startsWith(`/ai-studio/projects/${P}/board`));
const adds = () => calls.filter(c => c.method === 'POST' && c.url === `/ai-studio/projects/${P}/backlog`);
const gives = () => calls.filter(c => c.method === 'POST' && c.url === `/ai-studio/tasks/${B1}/assign`);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const phone = label === 'phone';
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async () => {
      await page.goto(base);
      await page.evaluate(() => window.mountBoard());
      await page.getByTestId('project-board').getByTestId('board-column').first().waitFor({ state: 'attached' });
      if (phone) await page.getByTestId('board-phone-column').selectOption('BACKLOG');
    };
    const column = key => page.getByTestId('project-board').locator(`[data-testid="board-column"][data-column="${key}"]`);
    calls.length = 0;
    mode = 'lead';
    await mount();

    // ---- an item nobody has
    const item = column('BACKLOG').getByTestId('board-card');
    check(await item.getByTestId('board-unassigned').innerText() === 'Not assigned', `${label}: an item nobody has says "Not assigned"`);
    check(await item.getByTestId('board-assign').isVisible(), `${label}: a Team Lead may give it to someone`);
    check(await item.getByTestId('board-move').count() === 0, `${label}: it has no "Move to": it leaves the backlog by being given`);
    if (phone) await page.getByTestId('board-phone-column').selectOption('ASSIGNED');
    check(await column('ASSIGNED').getByTestId('board-assign').count() === 0, `${label}: a task someone has is not given again here`);
    if (phone) await page.getByTestId('board-phone-column').selectOption('BACKLOG');

    // ---- adding to the backlog
    await column('BACKLOG').getByTestId('board-add-backlog').click();
    const form = page.getByTestId('backlog-add-form');
    await form.waitFor();
    check(await form.getByText('Assign to', { exact: false }).count() === 0 && await form.getByTestId('assignee-list').count() === 0, `${label}: the backlog form asks for nobody`);
    await form.getByRole('button', { name: 'Add to the backlog' }).click();
    await page.waitForTimeout(100);
    check(adds().length === 0, `${label}: an item without a title is not sent`);
    await form.getByLabel('Title').fill('Bulk import of leads');
    await form.getByLabel('Priority').selectOption('HIGH');
    await form.getByLabel('Estimate (hours)').fill('6');
    await form.getByLabel('Description').fill('CSV with up to 5,000 rows');
    const gets0 = boardGets().length;
    await form.getByRole('button', { name: 'Add to the backlog' }).click();
    await page.getByText('CRM-0010 is in the backlog.').waitFor();
    const a1 = adds().at(-1);
    check(a1 && a1.body.title === 'Bulk import of leads' && a1.body.priority === 'HIGH' && a1.body.estimateHours === 6 && a1.body.description === 'CSV with up to 5,000 rows'
      && /^[A-Za-z0-9_-]{8,80}$/.test(a1.body.clientRequestId ?? '') && !('assigneeId' in a1.body) && !('projectId' in a1.body),
      `${label}: the item is sent with a request key, without a person or a project in the body`, a1);
    check(await form.count() === 0, `${label}: the form closes`);
    await page.waitForTimeout(150);
    check(boardGets().length > gets0, `${label}: the board is read again`);

    // ---- a retry after a failure sends the same request key (one item, not two)
    mode = 'addfail';
    addFailures = 0;
    await column('BACKLOG').getByTestId('board-add-backlog').click();
    await form.waitFor();
    await form.getByLabel('Title').fill('Dark mode');
    await form.getByRole('button', { name: 'Add to the backlog' }).click();
    await form.getByText('The server is busy. Try again.').waitFor();
    check(await form.isVisible(), `${label}: a failed add keeps the form and shows the server's message`);
    await form.getByRole('button', { name: 'Add to the backlog' }).click();
    await page.getByText('CRM-0010 is in the backlog.').first().waitFor();
    const [f1, f2] = adds().slice(-2);
    check(f1.body.clientRequestId === f2.body.clientRequestId && f1.body.title === 'Dark mode', `${label}: the retry carries the same request key`, [f1.body, f2.body]);
    mode = 'lead';

    // ---- giving the item to a person
    await column('BACKLOG').getByTestId('board-assign').click();
    const give = page.getByTestId('backlog-assign-form');
    await give.waitFor();
    await give.getByTestId('assignee-option').first().waitFor();
    check(await give.getByRole('button', { name: 'Give the task' }).isDisabled(), `${label}: nothing is given before a person is chosen`);
    check(await give.getByRole('radio').nth(1).isDisabled(), `${label}: a person the database does not offer cannot be chosen`);
    await give.getByRole('radio').first().check();
    await give.getByRole('button', { name: 'Give the task' }).click();
    await page.getByText('CRM-0009 is given to Asha.').waitFor();
    const g1 = gives().at(-1);
    check(g1 && g1.body.assigneeId === ASHA && g1.body.expectedVersion === 4, `${label}: given with the version the board loaded`, g1);
    check(await give.count() === 0, `${label}: the dialog closes`);

    // ---- a stale board: the database's refusal is shown and nothing else happens
    mode = 'stale';
    await column('BACKLOG').getByTestId('board-assign').click();
    await give.waitFor();
    await give.getByTestId('assignee-option').first().waitFor();
    await give.getByRole('radio').first().check();
    await give.getByRole('button', { name: 'Give the task' }).click();
    await give.getByText('Someone changed this task. Reload it and try again.').waitFor();
    check(await give.isVisible(), `${label}: a refused give keeps the dialog with the database's message`);
    await give.getByRole('button', { name: 'Cancel' }).click();
    mode = 'lead';

    // ---- the person filter
    await page.getByTestId('board-filter-person').selectOption('NONE');
    await page.waitForTimeout(150);
    check(new URLSearchParams(boardGets().at(-1).url.split('?')[1] ?? '').get('assignee') === 'NONE', `${label}: "Not assigned" filters the board to the backlog's items`, boardGets().at(-1).url);

    if (phone) check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the board fits the screen without scrolling sideways');

    // ---- a reader who may do neither
    mode = 'member';
    await mount();
    check(await column('BACKLOG').getByTestId('board-add-backlog').count() === 0, `${label}: a Team Member is not offered "Add to the backlog"`);
    check(await column('BACKLOG').getByTestId('board-assign').count() === 0, `${label}: nor "Give to…"`);
    mode = 'lead';

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO BACKLOG BROWSER CHECKS PASSED ===`);
