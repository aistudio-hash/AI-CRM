// Browser test of AI Studio's project board (Phase 4b, 20270414001000): the columns and their counts, the filters sent as the query,
// moving a card with "Move to" (and the reason a move back needs), dragging on a wide screen (a drop the reader may not make changes
// nothing), one column at a time on a phone, "Show more", a move refused because the board was stale, and the board before the migration.
// The API is a fake: the cards, the moves each reader may make and every rule are the database's (supabase/tests/ai_studio_board_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio board browser test did not run'); process.exit(0); }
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
const C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222', C3 = '33333333-3333-4333-8333-333333333333';
const S1 = '44444444-4444-4444-8444-444444444444', ASHA = '55555555-5555-4555-8555-555555555555';
let mode = 'board'; // board | none | stale
const calls = [];
const card = (over) => ({ taskKey: null, devStage: 'ASSIGNED', status: 'ASSIGNED', priority: 'MEDIUM', taskType: 'FEATURE', progress: 0, dueDate: null, estimateHours: null,
  version: 1, stageChangedAt: null, reopenCount: 0, assigneeId: ASHA, assigneeName: 'Asha', sprintName: null, overdue: false, onHold: false, blocked: false, nextStages: [], ...over });
const col = (key, label, cards, count = cards.length, limit = 50) => ({ key, label, count, limit, cards });
const board = (limits) => ({
  projectId: P, projectName: 'CRM', projectStatus: 'ACTIVE', hidden: 1,
  people: [{ id: ASHA, name: 'Asha' }], sprints: [{ id: S1, name: 'Sprint 1', status: 'ACTIVE' }],
  filters: { sprint: null, assignee: null, type: null, priority: null, blocked: false, overdue: false },
  columns: [
    col('BACKLOG', 'Backlog', []),
    col('ASSIGNED', 'Assigned', [card({ id: C1, taskKey: 'CRM-0001', title: 'Login screen', version: 3, sprintName: 'Sprint 1',
      nextStages: [{ stage: 'PLANNING', back: false, needsNote: false }, { stage: 'IN_DEVELOPMENT', back: false, needsNote: false }] })], 2, limits.ASSIGNED ?? 1),
    col('IN_DEVELOPMENT', 'In development', [card({ id: C3, taskKey: 'CRM-0003', title: 'Monthly report', devStage: 'PLANNING', status: 'IN_PROGRESS', overdue: true, dueDate: '2026-12-01' })]),
    col('CODE_REVIEW', 'Code review', []),
    col('TESTING', 'Testing', [card({ id: C2, taskKey: 'CRM-0002', title: 'Search', devStage: 'TESTING', status: 'IN_PROGRESS', blocked: true, priority: 'HIGH', version: 7,
      nextStages: [{ stage: 'READY_FOR_RELEASE', back: false, needsNote: false }, { stage: 'IN_DEVELOPMENT', back: true, needsNote: true }] })]),
    col('RELEASE', 'Release', []),
    col('DONE', 'Done (14 days)', [])
  ]
});
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url, body });
    const [p, q = ''] = url.split('?');
    if (req.method === 'GET' && p === `/ai-studio/projects/${P}/board`) {
      if (mode === 'none') return send(200, { success: true, data: null });
      const limits = Object.fromEntries((new URLSearchParams(q).get('limits') ?? '').split(',').filter(Boolean).map(x => [x.split(':')[0], Number(x.split(':')[1])]));
      return send(200, { success: true, data: board(limits) });
    }
    if (req.method === 'POST' && p.endsWith('/move')) {
      if (mode === 'stale') return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed this task. Reload it and try again.' } });
      return send(200, { success: true, data: { id: p.split('/')[3] } });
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
const moves = () => calls.filter(c => c.method === 'POST' && c.url.endsWith('/move'));
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const phone = label === 'phone';
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    calls.length = 0;
    mode = 'board';
    await page.goto(base);
    await page.evaluate(() => window.mountBoard());
    const boardBox = page.getByTestId('project-board');
    await boardBox.getByTestId('board-column').first().waitFor({ state: 'attached' });
    const column = key => boardBox.locator(`[data-testid="board-column"][data-column="${key}"]`);
    check(await boardBox.getByTestId('board-column').count() === 7, `${label}: seven columns`);
    check(await page.getByTestId('board-summary').innerText() === '4 tasks on the board · 1 you cannot open', `${label}: the board counts its tasks and those the reader cannot open`);
    check(await column('ASSIGNED').getByTestId('board-count').innerText() === '2', `${label}: a column shows its full count`);

    // ---- one column at a time on a phone; all side by side on a wide screen
    if (phone) {
      check(await column('IN_DEVELOPMENT').isVisible() && !(await column('TESTING').isVisible()), 'phone: one column is shown, "In development" first');
      await page.getByTestId('board-phone-column').selectOption('TESTING');
      check(await column('TESTING').isVisible() && !(await column('IN_DEVELOPMENT').isVisible()), 'phone: the column chooser shows another');
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the board fits the screen without scrolling sideways');
    } else {
      check(await column('ASSIGNED').isVisible() && await column('TESTING').isVisible() && await page.getByTestId('board-phone-column').isHidden(), 'desktop: the columns side by side');
    }

    // ---- what a card says
    if (phone) await page.getByTestId('board-phone-column').selectOption('IN_DEVELOPMENT');
    const report = column('IN_DEVELOPMENT').getByTestId('board-card');
    const reportText = await report.innerText();
    check(reportText.includes('CRM-0003') && reportText.includes('Planning') && reportText.includes('Overdue') && reportText.includes('Asha'),
      `${label}: a card shows its ID, a folded stage, overdue and the assignee`, reportText);
    check(await report.getByTestId('board-move').count() === 0, `${label}: a card the reader may not move has no "Move to"`);

    // ---- moving with "Move to"
    if (phone) await page.getByTestId('board-phone-column').selectOption('ASSIGNED');
    const before = boardGets().length;
    await column('ASSIGNED').getByTestId('board-move').selectOption({ label: 'Move to In development' });
    await page.getByText('CRM-0001 moved.').waitFor();
    const m1 = last(c => c.method === 'POST' && c.url === `/ai-studio/tasks/${C1}/move`);
    check(m1?.body.stage === 'IN_DEVELOPMENT' && m1.body.expectedVersion === 3 && /^[A-Za-z0-9_-]{8,80}$/.test(m1.body.clientRequestId ?? '') && !('note' in m1.body && m1.body.note),
      `${label}: the move is sent with the version the board loaded and a request key`, m1);
    await page.waitForTimeout(150);
    check(boardGets().length > before, `${label}: the board is read again after a move`);

    // ---- a move back needs a reason
    if (phone) await page.getByTestId('board-phone-column').selectOption('TESTING');
    await column('TESTING').getByTestId('board-move').selectOption({ label: 'Send back to development' });
    const nf = page.getByTestId('board-note-form');
    await nf.waitFor();
    const n0 = moves().length;
    await nf.getByLabel('Reason').fill('no');
    await nf.getByRole('button', { name: 'Send back to development' }).click();
    check(moves().length === n0, `${label}: a reason shorter than 3 characters sends nothing`);
    await nf.getByLabel('Reason').fill('The search returns old results');
    await nf.getByRole('button', { name: 'Send back to development' }).click();
    await page.getByText('CRM-0002 moved.').waitFor();
    const m2 = last(c => c.method === 'POST' && c.url === `/ai-studio/tasks/${C2}/move`);
    check(m2?.body.stage === 'IN_DEVELOPMENT' && m2.body.note === 'The search returns old results' && m2.body.expectedVersion === 7, `${label}: sent back with the reason`, m2);
    check(await nf.count() === 0, `${label}: the reason form closes`);

    // ---- dragging on a wide screen
    if (!phone) {
      const n1 = moves().length;
      await column('ASSIGNED').getByTestId('board-card').dragTo(column('TESTING'));
      await page.getByText('CRM-0001 cannot go to Testing from here.', { exact: false }).waitFor();
      check(moves().length === n1, 'desktop: a drop the reader may not make sends nothing and says why');
      await column('ASSIGNED').getByTestId('board-card').dragTo(column('IN_DEVELOPMENT'));
      await page.getByText('CRM-0001 moved.').first().waitFor();
      check(moves().length === n1 + 1 && last(c => c.method === 'POST')?.body.stage === 'IN_DEVELOPMENT', 'desktop: a drop on "In development" starts the work');
    }

    // ---- a stale board
    mode = 'stale';
    if (phone) await page.getByTestId('board-phone-column').selectOption('ASSIGNED');
    const gets = boardGets().length;
    await column('ASSIGNED').getByTestId('board-move').selectOption({ label: 'Move to Planning' });
    await page.getByText('Someone changed this task. Reload it and try again.').waitFor();
    await page.waitForTimeout(150);
    check(boardGets().length > gets, `${label}: a refused move shows the database's message and reads the board again`);
    mode = 'board';

    // ---- "Show more"
    await column('ASSIGNED').getByTestId('board-more').click();
    await page.waitForTimeout(150);
    check(decodeURIComponent(boardGets().at(-1).url).includes('limits=ASSIGNED:51'), `${label}: "Show more" asks for that column's next cards`, boardGets().at(-1).url);

    // ---- filters
    await page.getByTestId('board-filter-sprint').selectOption('NONE');
    await page.getByTestId('board-filter-person').selectOption(ASHA);
    await page.getByTestId('board-filter-type').selectOption('BUG_FIX');
    await page.getByTestId('board-filter-priority').selectOption('HIGH');
    await page.getByTestId('board-filter-blocked').check();
    await page.getByTestId('board-filter-overdue').check();
    await page.waitForTimeout(150);
    const q = new URLSearchParams(boardGets().at(-1).url.split('?')[1] ?? '');
    check(q.get('sprint') === 'NONE' && q.get('assignee') === ASHA && q.get('type') === 'BUG_FIX' && q.get('priority') === 'HIGH' && q.get('blocked') === 'true'
      && q.get('overdue') === 'true' && !q.has('limits'), `${label}: the filters are sent as the query; a new filter starts the columns again`, boardGets().at(-1).url);
    await page.getByRole('button', { name: 'Clear 6 filters' }).click();
    await page.waitForTimeout(150);
    check(!boardGets().at(-1).url.includes('?'), `${label}: clearing the filters reads the whole board`);

    // ---- opening a card opens the task window
    if (phone) await page.getByTestId('board-phone-column').selectOption('TESTING');
    await column('TESTING').getByRole('button', { name: /CRM-0002/ }).click();
    await page.waitForTimeout(200);
    check(calls.some(c => c.method === 'GET' && c.url === `/ai-studio/tasks/${C2}`), `${label}: a card opens its task window`);
    await page.keyboard.press('Escape');

    // ---- before the migration
    mode = 'none';
    await page.goto(base);
    await page.evaluate(() => window.mountBoard());
    await page.getByTestId('board-unavailable').waitFor();
    check(await page.getByTestId('board-column').count() === 0, `${label}: before the migration the board says so and shows nothing`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO BOARD BROWSER CHECKS PASSED ===`);
