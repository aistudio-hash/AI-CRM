// Browser test of AI Studio's milestones and sprints (Phase 4a, 20270414000900): the plan of a project (the planner adds and changes
// milestones and sprints, starts and closes a sprint; a member reads it; before the migration nothing is offered) and a task's place in
// the plan, at desktop and phone width. The API is a fake: who may plan, and every rule, are checked by the database
// (supabase/tests/ai_studio_milestones_sprints_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio plan browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_plan_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222';
const M1 = '33333333-3333-4333-8333-333333333333', M2 = '44444444-4444-4444-8444-444444444444';
let mode = 'lead'; // lead | member | none
const calls = [];
const stats = (over = {}) => ({ total: 4, done: 1, cancelled: 1, overdue: 1, blocked: 1, hidden: 1, progress: 45, estimatedShare: 100, hoursProgress: 50, estimateHours: 12, doneHours: 6,
  items: [
    { id: T, taskKey: 'CRM-0007', title: 'Build the login screen', status: 'IN_PROGRESS', devStage: 'IN_DEVELOPMENT', progress: 40, dueDate: '2026-12-10', assigneeName: 'Asha', projectName: 'CRM', cancelled: false },
    { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', taskKey: 'CRM-0008', title: 'Old idea', status: 'ASSIGNED', devStage: 'CANCELLED', progress: 0, dueDate: null, assigneeName: 'Ravi', projectName: 'CRM', cancelled: true }
  ], ...over });
const empty = { total: 0, done: 0, cancelled: 0, overdue: 0, blocked: 0, hidden: 0, progress: 0, estimatedShare: null, hoursProgress: null, estimateHours: 0, doneHours: 0, items: [] };
const plan = () => ({
  projectId: P, projectName: 'CRM', projectStatus: 'ACTIVE', lead: { id: 'l', name: 'Lead One' }, canPlan: mode === 'lead', unplanned: 3,
  people: mode === 'lead' ? [{ id: '55555555-5555-4555-8555-555555555555', name: 'Asha', role: 'TEAM_MEMBER' }] : [],
  sprints: [
    { id: S1, projectId: P, name: 'Sprint 1', goal: 'Ship the login', startDate: '2026-12-01', endDate: '2026-12-14', status: 'ACTIVE', capacityHours: 10, retroNotes: null,
      summary: null, startedAt: '2026-12-01T04:00:00Z', closedAt: null, closedByName: null, version: 3, daysLeft: 8, pastEnd: false, carriedIn: 1, tasks: stats() },
    { id: S2, projectId: P, name: 'Sprint 2', goal: null, startDate: '2026-12-15', endDate: '2026-12-28', status: 'PLANNED', capacityHours: null, retroNotes: null,
      summary: null, startedAt: null, closedAt: null, closedByName: null, version: 1, daysLeft: null, pastEnd: false, carriedIn: 0, tasks: empty },
    { id: '66666666-6666-4666-8666-666666666666', projectId: P, name: 'Sprint 0', goal: null, startDate: '2026-11-17', endDate: '2026-11-30', status: 'CLOSED', capacityHours: 40,
      retroNotes: 'Estimates were low', summary: { total: 3, done: 1, cancelled: 1, carried: 2, carriedIn: 0, blocked: 0, committedHours: 12, doneHours: 6, capacityHours: 40, progress: 50,
      movedTo: { id: S1, name: 'Sprint 1' }, closedOn: '2026-11-30' }, startedAt: null, closedAt: '2026-11-30T12:00:00Z', closedByName: 'Lead One', version: 4, daysLeft: null,
      pastEnd: false, carriedIn: 0, tasks: empty }
  ],
  milestones: [
    { id: M1, projectId: P, title: 'Design done', description: null, targetDate: '2026-12-01', responsible: { id: 'x', name: 'Asha' }, criteria: 'Screens approved',
      dependsOnId: null, dependsOnTitle: null, dependsOnStatus: null, position: 1, status: 'OPEN', doneAt: null, doneByName: null, overrideReason: null, version: 2, late: true, tasks: stats({ hoursProgress: null, estimatedShare: 50 }) },
    { id: M2, projectId: P, title: 'Launch', description: null, targetDate: '2027-01-15', responsible: null, criteria: null, dependsOnId: M1, dependsOnTitle: 'Design done',
      dependsOnStatus: 'OPEN', position: 2, status: 'OPEN', doneAt: null, doneByName: null, overrideReason: null, version: 1, late: false, tasks: empty }
  ]
});
const taskPlan = () => mode === 'none' ? null : ({
  taskId: T, milestone: { id: M1, title: 'Design done', status: 'OPEN', targetDate: '2026-12-01' }, sprint: { id: S1, name: 'Sprint 1', status: 'ACTIVE', startDate: '2026-12-01', endDate: '2026-12-14' },
  carriedOverFrom: 'Sprint 0', canPlan: mode === 'lead',
  milestones: mode === 'lead' ? [{ id: M1, title: 'Design done', targetDate: '2026-12-01' }, { id: M2, title: 'Launch', targetDate: '2027-01-15' }] : [],
  sprints: mode === 'lead' ? [{ id: S1, name: 'Sprint 1', status: 'ACTIVE', startDate: '2026-12-01', endDate: '2026-12-14' }, { id: S2, name: 'Sprint 2', status: 'PLANNED', startDate: '2026-12-15', endDate: '2026-12-28' }] : []
});
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    if (req.method !== 'GET') calls.push({ method: req.method, url, body });
    if (req.method === 'GET' && url === `/ai-studio/projects/${P}/plan`) return send(200, { success: true, data: mode === 'none' ? null : plan() });
    if (url === `/ai-studio/tasks/${T}/plan`) {
      if (req.method === 'GET') return send(200, { success: true, data: taskPlan() });
      return send(200, { success: true, data: { ...taskPlan(), sprint: body.sprintId ? { id: S2, name: 'Sprint 2', status: 'PLANNED', startDate: '2026-12-15', endDate: '2026-12-28' } : null } });
    }
    if (req.method !== 'GET') return send(url.endsWith('/milestones') || url.endsWith('/sprints') ? 201 : 200, { success: true, data: {} });
    send(404, { success: false, error: { code: 'NOT_FOUND', message: 'no fake' } });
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
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    calls.length = 0;

    // ---- the planner
    mode = 'lead';
    await page.goto(base);
    await page.evaluate(() => window.mountPlan());
    const planBox = page.getByTestId('project-plan');
    await planBox.getByTestId('plan-sprint').first().waitFor();
    const sprints = planBox.getByTestId('plan-sprint');
    check(await sprints.count() === 3 && (await sprints.first().innerText()).includes('Sprint 1') && (await sprints.first().innerText()).includes('Running'),
      `${label}: the sprints are listed, the running one first`);
    const first = await sprints.first().innerText();
    check(first.includes('8 days left') && first.includes('1 of 4 tasks done') && first.includes('1 blocked · 1 you cannot open') && first.includes('1 carried in'),
      `${label}: the running sprint's days left and counts (tasks the reader cannot open are counted, never named)`, first);
    check(first.includes('12 h committed of 10 h capacity: more than the capacity'), `${label}: more work than capacity is flagged`, first);
    check((await sprints.nth(2).getByTestId('sprint-summary').innerText()).includes('2 carried over to Sprint 1'), `${label}: a closed sprint shows its frozen numbers`);
    check(await page.getByTestId('plan-unplanned').innerText() === '3 open tasks are in no sprint.', `${label}: the open tasks in no sprint are counted`);
    await sprints.first().getByRole('button', { name: /Show the tasks/ }).click();
    check(await sprints.first().getByText('Build the login screen').isVisible() && await sprints.first().getByText('Old idea').isVisible(), `${label}: the tasks of a sprint open on demand`);
    check(await sprints.nth(1).getByRole('button', { name: 'Start' }).isDisabled(), `${label}: a planned sprint cannot start while another runs`);
    const ms = planBox.getByTestId('plan-milestone');
    const m1 = await ms.first().innerText();
    check(m1.includes('Late · was due') && m1.includes('Responsible: Asha') && m1.includes('Done means: Screens approved') && m1.includes('only 50% of the tasks have an estimate'),
      `${label}: a late milestone, who is responsible, what done means and why progress is by task count`, m1);
    check((await ms.nth(1).innerText()).includes('waits for Design done (not done)'), `${label}: a milestone that waits for another says so`);

    // adding a milestone: the project comes from the address
    await page.getByRole('button', { name: 'Add milestone' }).click();
    const mf = page.getByTestId('milestone-form');
    await mf.getByLabel('Title').fill('Beta');
    await mf.getByLabel('Responsible (optional)').selectOption({ label: 'Asha' });
    await mf.getByLabel('Waits for (optional)').selectOption({ label: 'Launch' });
    await mf.getByRole('button', { name: 'Save the milestone' }).click();
    await page.getByText('The milestone is added.').waitFor();
    const added = last(c => c.url === `/ai-studio/projects/${P}/milestones`);
    check(added?.method === 'POST' && added.body.title === 'Beta' && added.body.responsibleId === '55555555-5555-4555-8555-555555555555' && added.body.dependsOnId === M2
      && !('projectId' in added.body) && added.body.position === 3, `${label}: a new milestone is sent with its person and what it waits for, never the project in the body`, added);

    // marking it done with tasks open needs a reason
    await ms.first().getByRole('button', { name: 'Mark done' }).click();
    const sf = page.getByTestId('milestone-status-form');
    check((await sf.getByTestId('milestone-override').innerText()).includes('3 of its tasks are not finished'), `${label}: the open tasks are named as a count before marking it done`);
    await sf.getByLabel(/Why it is done anyway/).fill('soon');
    await sf.getByRole('button', { name: 'Mark the milestone done' }).click();
    await sf.getByText('Write why it is done anyway (at least 10 characters).').waitFor();
    check(!calls.some(c => c.url.endsWith('/status')), `${label}: a short reason is refused here first; nothing is sent`);
    await sf.getByLabel(/Why it is done anyway/).fill('The client approved the design');
    await sf.getByRole('button', { name: 'Mark the milestone done' }).click();
    await page.getByText('The milestone is done.').waitFor();
    const done = last(c => c.url === `/ai-studio/milestones/${M1}/status`);
    check(done?.body.status === 'DONE' && done.body.version === 2 && done.body.reason === 'The client approved the design', `${label}: done with the reason and the version loaded`, done);

    // a sprint of more than 8 weeks is refused here first
    await page.getByRole('button', { name: 'Add sprint' }).click();
    const spf = page.getByTestId('sprint-form');
    // the day after Sprint 2 ends (2026-12-28), or today when that is later
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const start = today > '2026-12-29' ? today : '2026-12-29';
    const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    check(await spf.getByLabel('Name').inputValue() === 'Sprint 4' && await spf.getByLabel('Starts').inputValue() === start, `${label}: a new sprint is named and dated after the last open one`);
    await spf.getByLabel('Ends').fill(plus(start, 60));
    await spf.getByRole('button', { name: 'Save the sprint' }).click();
    await spf.getByText('A sprint lasts at most 8 weeks.', { exact: true }).waitFor();
    check(!calls.some(c => c.url.endsWith('/sprints')), `${label}: nothing is sent for a sprint too long`);
    await spf.getByLabel('Ends').fill(plus(start, 13));
    await spf.getByLabel('Capacity in hours (optional)').fill('60');
    await spf.getByRole('button', { name: 'Save the sprint' }).click();
    await page.getByText('The sprint is added.').waitFor();
    const sp = last(c => c.url === `/ai-studio/projects/${P}/sprints`);
    check(sp?.body.startDate === start && sp.body.endDate === plus(start, 13) && sp.body.capacityHours === 60 && !('version' in sp.body && sp.body.version), `${label}: the sprint is sent with its dates and capacity`, sp);

    // closing the running sprint: the unfinished tasks go to the next planned sprint
    await sprints.first().getByRole('button', { name: 'Close' }).click();
    const cf = page.getByTestId('sprint-close-form');
    check(await cf.getByLabel(/unfinished tasks move to/).inputValue() === S2, `${label}: the unfinished tasks go to the next planned sprint by default`);
    await cf.getByLabel('Retrospective notes (optional)').fill('Fewer meetings');
    await cf.getByRole('button', { name: 'Close the sprint' }).click();
    await page.getByText('The sprint is closed.').waitFor();
    const closed = last(c => c.url === `/ai-studio/sprints/${S1}/close`);
    check(closed?.body.version === 3 && closed.body.nextSprintId === S2 && closed.body.retroNotes === 'Fewer meetings', `${label}: the close carries the version, where the tasks go and the notes`, closed);

    // ---- a member reads the plan
    mode = 'member';
    await page.goto(base);
    await page.evaluate(() => window.mountPlan());
    await page.getByTestId('plan-sprint').first().waitFor();
    check(await page.getByRole('button', { name: 'Add milestone' }).count() === 0 && await page.getByRole('button', { name: 'Close' }).count() === 0
      && await page.getByRole('button', { name: 'Mark done' }).count() === 0, `${label}: a member reads the plan with nothing to change`);
    const width = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    check(width, `${label}: the plan fits the screen without scrolling sideways`);

    // ---- before the migration
    mode = 'none';
    await page.goto(base);
    await page.evaluate(() => window.mountPlan());
    await page.getByTestId('plan-unavailable').waitFor();
    check(await page.getByRole('button', { name: 'Add sprint' }).count() === 0, `${label}: before the migration the plan says so and offers nothing`);

    // ---- the task window
    mode = 'lead';
    await page.goto(base);
    await page.evaluate(() => window.mountTaskPlan());
    await page.getByTestId('task-plan').waitFor();
    check(await page.getByTestId('task-plan-sprint').inputValue() === S1 && await page.getByTestId('task-plan-milestone').inputValue() === M1
      && (await page.getByTestId('task-plan').innerText()).includes('Carried over from Sprint 0'), `${label}: the planner sees the task's milestone and sprint as choices`);
    await page.getByTestId('task-plan-sprint').selectOption(S2);
    await page.getByText('The plan is saved.').waitFor();
    const moved = last(c => c.url === `/ai-studio/tasks/${T}/plan`);
    check(moved?.method === 'PATCH' && JSON.stringify(moved.body) === JSON.stringify({ sprintId: S2 }), `${label}: only the changed sprint is sent`, moved);
    mode = 'member';
    await page.goto(base);
    await page.evaluate(() => window.mountTaskPlan());
    await page.getByTestId('task-plan').waitFor();
    const ro = await page.getByTestId('task-plan').innerText();
    check(await page.getByTestId('task-plan-sprint').count() === 0 && ro.includes('Design done') && ro.includes('Sprint 1'), `${label}: the assignee reads where the task is`, ro);
    // ---- Phase 11: a cancelled task's window (readOnly) shows the plan and offers nothing
    {
      const acts = '[data-testid="task-plan-sprint"], [data-testid="task-plan-milestone"]';
      let offered = 0;
      for (const m of ['lead']) {
        mode = m;
        await page.goto(base);
        await page.evaluate(() => window.mountTaskPlan());
        await page.getByTestId('task-plan').waitFor();
        offered += await page.locator(acts).count();
        await page.goto(base);
        await page.evaluate(() => window.mountTaskPlan(true));
        await page.getByTestId('task-plan').waitFor();
        check(await page.locator(acts).count() === 0, `${label}: read only (${m}): the plan is shown, nothing is offered`);
      }
      check(offered > 0, `${label}: (the same data offers something when the task is open)`);
    }
    mode = 'none';
    await page.goto(base);
    await page.evaluate(() => window.mountTaskPlan());
    await page.getByTestId('task-window').waitFor();
    await page.waitForTimeout(300);
    check(await page.getByTestId('task-plan').count() === 0, `${label}: before the migration the task window shows nothing new`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO PLAN BROWSER CHECKS PASSED ===`);
