// Browser test of the Sales "Pipeline board" (20270530000100): the summary cards, the Kanban columns (counts, cards, "Load more", which card opens a lead),
// the filters (what is sent, the board follows, Clear), the table (paging), the employee-wise and department-wise views (a click narrows the board), a board
// fixed to one department, an old database (a note), a role that may not see it (nothing) and a server error (a banner). Desktop and phone width. The API is
// a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the pipeline board browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/stage_board_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const STAGES = ['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST'];
const DEPT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEPT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';
let seq = 0;
const mk = (stage, owner, source, extra = {}) => {
  seq++;
  const ownerName = owner === M1 ? 'Member One' : 'Member Two';
  return { id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`, name: `Lead ${seq}`, company: `Co ${seq}`, lifecycleStage: stage === 'WON' ? 'ONBOARDING' : stage === 'LOST' ? 'LOST' : 'LEAD',
    stage, leadStatus: 'NEW', source, owner: { id: owner, fullName: ownerName }, department: owner === M1 ? 'Alpha' : 'Beta', departmentId: owner === M1 ? DEPT_A : DEPT_B,
    nextFollowUpAt: null, dealAmount: null, createdAt: '2026-12-18T09:00:00+05:30', stageChangedAt: '2026-12-19T09:00:00+05:30', services: ['AI_CRM'], ...extra };
};
const fresh = () => {
  seq = 0;
  const leads = [
    mk('NEW_LEAD', M2, 'Instagram'),
    ...Array.from({ length: 12 }, () => mk('ASSIGNED', M1, 'Instagram')),
    mk('CONTACTED', M1, 'Referral'),
    mk('INTERESTED', M2, 'Referral', { nextFollowUpAt: '2026-12-10T10:00:00+05:30' }),
    mk('QUOTATION_SENT', M1, 'Instagram'),
    mk('WON', M1, 'Referral'),
    mk('LOST', M2, 'Instagram')
  ];
  return { calls: [], mode: 'ok', leads };
};
let state = fresh();
const matches = (l, q) => (!q.source || l.source === q.source) && (!q.ownerId || l.owner.id === q.ownerId) && (!q.departmentId || l.departmentId === q.departmentId)
  && (!q.stage || l.stage === q.stage) && (!q.createdFrom || l.createdAt.slice(0, 10) >= q.createdFrom);
const overviewOf = q => {
  const rows = state.leads.filter(l => matches(l, q));
  const stages = {};
  for (const l of rows) stages[l.stage] = (stages[l.stage] || 0) + 1;
  const group = (keyOf, nameOf) => {
    const m = new Map();
    for (const l of rows) { const k = keyOf(l); const g = m.get(k) || { key: k, name: nameOf(l), total: 0, won: 0, lost: 0, stages: {} }; g.total++; if (l.stage === 'WON') g.won++; if (l.stage === 'LOST') g.lost++; g.stages[l.stage] = (g.stages[l.stage] || 0) + 1; m.set(k, g); }
    return [...m.values()].sort((a, b) => b.total - a.total);
  };
  return {
    total: rows.length, stages, followUpsDue: rows.filter(l => l.nextFollowUpAt && !['WON', 'LOST'].includes(l.stage)).length,
    byEmployee: group(l => l.owner.id, l => l.owner.fullName).map(g => ({ ownerId: g.key, fullName: g.name, total: g.total, won: g.won, lost: g.lost, followUpsDue: 0, stages: g.stages })),
    byDepartment: group(l => l.departmentId, l => l.department).map(g => ({ departmentId: g.key, name: g.name, total: g.total, won: g.won, lost: g.lost, stages: g.stages }))
  };
};
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(u.searchParams);
  state.calls.push({ method: req.method, path: p, q });
  if (p === '/pipeline/services') return ok(res, [{ code: 'AI_CRM', name: 'AI CRM', category: 'Messaging & AI' }]);
  if (p === '/pipeline/service-packages') return ok(res, []);
  if (state.mode === 'old') return fail(res, 503, 'SERVICE_UNAVAILABLE', 'This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.');
  if (state.mode === 'hidden') return fail(res, 404, 'NOT_FOUND', 'Not found.');
  if (state.mode === 'error') return fail(res, 500, 'INTERNAL', 'The pipeline could not be read.');
  if (p === '/pipeline/board/overview') return ok(res, overviewOf(q));
  if (p === '/pipeline/board/leads') {
    const rows = state.leads.filter(l => matches(l, q));
    const page = Number(q.page || 1), size = Number(q.pageSize || 25);
    return ok(res, { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, pageSize: size });
  }
  return fail(res, 404, 'NOT_FOUND', 'no fake');
}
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
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const calls = (path) => state.calls.filter(c => c.path === path);
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const open = async (dept) => { await page.goto(base); await page.evaluate(d => window.mountBoard(d), dept); };
    // on a phone the filters are folded behind "Show filters"
    const filters = async () => { const t = page.getByTestId('board-filters-toggle'); if (await t.isVisible() && (await t.getAttribute('aria-expanded')) === 'false') await t.click(); };
    const num = async id => Number((await page.getByTestId(id).innerText()).split('\n').pop());

    state = fresh();
    await open();
    await page.getByTestId('card-total').waitFor();
    check(await num('card-total') === 18 && await num('card-new') === 1 && await num('card-assigned') === 12 && await num('card-interested') === 1 && await num('card-quotation') === 1 && await num('card-won') === 1 && await num('card-lost') === 1 && await num('card-due') === 1,
      `${label}: the summary cards show the totals, the quotations, won, lost and the follow-ups due`);

    // kanban
    await page.getByTestId('column-ASSIGNED').getByTestId('board-card').first().waitFor();
    check(await page.getByTestId('column-count-ASSIGNED').innerText() === '12' && await page.getByTestId('column-ASSIGNED').getByTestId('board-card').count() === 10, `${label}: a column shows its count and the first ten cards`);
    await page.getByTestId('column-ASSIGNED').getByRole('button', { name: /Load more \(2\)/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="column-ASSIGNED"] [data-testid="board-card"]').length === 12);
    check((await page.getByTestId('column-ASSIGNED').getByRole('button', { name: /Load more/ }).count()) === 0, `${label}: Load more brings the rest and goes away`);
    check(await page.getByTestId('column-CONTACTED').getByTestId('board-card').count() === 1 && /No leads/.test(await page.getByTestId('column-DEMO_SCHEDULED').innerText()), `${label}: a stage with no leads says so`);
    // a lead opens, a customer (won) and a lost lead do not
    await page.getByTestId('column-CONTACTED').getByRole('button', { name: /Open Lead/ }).click();
    check(/^00000000-0000-4000-8000-/.test(await page.getByTestId('opened').innerText()), `${label}: a lead card opens the lead`);
    check(await page.getByTestId('column-WON').getByRole('button').count() === 0 && await page.getByTestId('column-LOST').getByRole('button').count() === 0, `${label}: a won or lost card is shown, not opened as a lead`);

    // filters
    await filters();
    await page.getByLabel('Filter by source').selectOption('Referral');
    await page.waitForFunction(() => document.querySelector('[data-testid="card-total"]')?.textContent?.endsWith('3'));
    check(calls('/pipeline/board/overview').some(c => c.q.source === 'Referral') && calls('/pipeline/board/leads').some(c => c.q.source === 'Referral' && c.q.stage === 'CONTACTED'), `${label}: the filter is sent with the overview and with every column`);
    check(await num('card-total') === 3 && await page.getByTestId('column-ASSIGNED').getByTestId('board-card').count() === 0, `${label}: the board follows the filter`);
    await filters();
    await page.getByLabel('Created from').fill('2026-12-19');
    await page.waitForFunction(() => document.querySelector('[data-testid="card-total"]')?.textContent?.endsWith('0'));
    check(calls('/pipeline/board/overview').some(c => c.q.createdFrom === '2026-12-19' && c.q.source === 'Referral'), `${label}: the filters combine and the date goes as typed`);
    await page.getByRole('button', { name: /Clear 2 filters/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="card-total"]')?.textContent?.endsWith('18'));
    check(true, `${label}: Clear brings everything back`);

    // table
    await page.getByRole('tab', { name: 'Table' }).click();
    await page.getByTestId('board-table').waitFor();
    check(await page.getByTestId('board-row').count() === 18 && /Lead 1/.test(await page.getByTestId('board-table').innerText()), `${label}: the table lists the leads`);
    await filters();
    await page.getByLabel('Filter by source').selectOption('Instagram');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="board-row"]').length === 15);
    check(calls('/pipeline/board/leads').some(c => c.q.source === 'Instagram' && !c.q.stage && c.q.pageSize === '25'), `${label}: the table asks for 25 at a time, with the filter and no stage`);
    await filters();
    await page.getByLabel('Filter by source').selectOption('');

    // employee-wise and department-wise
    await page.getByRole('tab', { name: 'Employee-wise' }).click();
    await page.getByTestId('group-employee').waitFor();
    const emp = await page.getByTestId('group-employee').innerText();
    check(await page.getByTestId('group-row').count() === 2 && /Member One/.test(emp) && /Member Two/.test(emp), `${label}: employee-wise: one row each with the counts per stage`, emp);
    await page.getByRole('button', { name: 'Member Two' }).click();
    await page.getByTestId('kanban').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="card-total"]')?.textContent?.endsWith('3'));
    check(calls('/pipeline/board/overview').some(c => c.q.ownerId === M2), `${label}: a click on an employee narrows the board to them`);
    await page.getByRole('button', { name: /Clear 1 filter$/ }).click();
    await page.getByRole('tab', { name: 'Department-wise' }).click();
    await page.getByTestId('group-department').waitFor();
    check(await page.getByTestId('group-row').count() === 2 && /Alpha/.test(await page.getByTestId('group-department').innerText()), `${label}: department-wise: one row per department`);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);

    // a board fixed to one department
    state = fresh();
    await open(DEPT_A);
    await page.getByTestId('card-total').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="card-total"]')?.textContent?.endsWith('15'));
    await filters();
    check(await page.getByLabel('Filter by department').count() === 0 && calls('/pipeline/board/overview').every(c => c.q.departmentId === DEPT_A), `${label}: a board of one department has no department filter and always asks for it`);

    // an older database: a note, nothing else
    state = fresh(); state.mode = 'old';
    await open();
    await page.getByTestId('board-needs-update').waitFor();
    check(/database update/.test(await page.getByTestId('board-needs-update').innerText()) && (await page.getByRole('alert').count()) === 0, `${label}: before the migration is run the board says so`);
    // a role that may not see it
    state = fresh(); state.mode = 'hidden';
    await open();
    await page.waitForTimeout(300);
    check((await page.locator('#root').innerText()).replace(/\n/g, '').trim() === '', `${label}: a role that may not see the board sees nothing`);
    // a server error
    state = fresh(); state.mode = 'error';
    await open();
    await page.getByRole('alert').waitFor();
    check(/could not be read/.test(await page.getByRole('alert').innerText()), `${label}: a server error is shown as a banner`);
    await ctx.close();
  }
  console.log(`=== ${passed} PIPELINE BOARD BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
