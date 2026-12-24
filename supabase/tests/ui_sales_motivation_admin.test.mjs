// Browser test of the Sales Motivation leaderboard and of the Super Admin's settings (20270613000100): the totals, the leaderboard with its periods, department
// and role filters and paging, the points history of one employee, top performers, department performance, achievements, the delivery status, the three scopes
// (company, department, team), an empty list and an error; and the settings (switch on and off with a confirmation, the limits, the targets, the points rules,
// a refusal for anybody but the Managing Director). Desktop and phone width. The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the sales motivation admin browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/sales_motivation_admin_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const ROLES = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'];
// twelve employees in two departments, ranked by points (Emp 1 has the most)
const PEOPLE = Array.from({ length: 12 }, (_, i) => ({
  profileId: `p${i + 1}`, name: `Emp ${i + 1}`, role: ROLES[i % 3], departmentId: i % 4 === 3 ? 'd2' : 'd1', department: i % 4 === 3 ? 'Beta Sales' : 'Alpha Sales',
  points: 120 - i * 10, calls: i % 3 === 0 ? 40 - i : 0, demos: i % 3 === 0 ? 0 : 5 - (i % 5), conversions: i % 4 === 0 ? 1 : 0, targetPercent: i % 2 === 0 ? 100 - i * 5 : null
}));
const fresh = () => ({ calls: [], mode: 'ok', scope: 'COMPANY', people: PEOPLE,
  settings: { enabled: false, quietStart: '21:00', quietEnd: '09:00', dailyCap: 4, cooldownMinutes: 60, pushEnabled: true, emailEnabled: false, successfulCallSeconds: 60, reminderTime: '17:30', summariesEnabled: true, morningTime: '10:00', updatedAt: '2026-12-23T10:00:00Z' },
  targets: [{ id: 't1', salesRole: 'SALES_EXECUTIVE', metric: 'DEMOS_COMPLETED', dailyValue: 3, monthlyValue: null, effectiveFrom: '2026-12-01', effectiveTo: null }],
  rules: [
    { code: 'DEMO_COMPLETED', name: 'Complete a demo', kind: 'DEMO_COMPLETED', salesRoles: ['BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'], threshold: 1, points: 5, maxAwardsPerDay: 50, active: true, description: 'A demo that really took place.', updatedAt: '2026-12-01T00:00:00Z' },
    { code: 'CONVERSION', name: 'Successful customer conversion', kind: 'CONVERSION', salesRoles: [...ROLES, 'BUSINESS_PARTNER'], threshold: 1, points: 30, maxAwardsPerDay: 20, active: true, description: null, updatedAt: '2026-12-01T00:00:00Z' }
  ] });
let state = fresh();
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
const body = req => new Promise(r => { let s = ''; req.on('data', c => { s += c; }); req.on('end', () => r(s ? JSON.parse(s) : {})); });
const filtered = q => state.people.filter(p => (!q.departmentId || p.departmentId === q.departmentId) && (!q.role || p.role === q.role));
async function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(u.searchParams);
  const b = ['POST', 'PATCH'].includes(req.method) ? await body(req) : null;
  state.calls.push({ method: req.method, path: p, q, body: b });
  if (state.mode === 'forbidden') return fail(res, 403, 'FORBIDDEN', 'Only the Managing Director can change the Sales Motivation settings.');
  if (p === '/sales-motivation/leaderboard') {
    const all = filtered(q); const page = Number(q.page ?? 1), size = Number(q.pageSize ?? 20);
    if (state.mode === 'error') return fail(res, 500, 'INTERNAL', 'The leaderboard could not be read.');
    return ok(res, { period: q.period ?? 'TODAY', from: q.from ?? '2026-12-23', to: q.to ?? '2026-12-23', scope: state.scope, total: all.length, page, pageSize: size,
      items: all.slice((page - 1) * size, page * size).map((r, i) => ({ ...r, rank: (page - 1) * size + i + 1 })) });
  }
  if (p === '/sales-motivation/overview') {
    const all = filtered(q); const depts = new Map();
    for (const r of all) { const d = depts.get(r.departmentId) ?? { departmentId: r.departmentId, department: r.department, employees: 0, points: 0, calls: 0, demos: 0, conversions: 0 }; d.employees++; d.points += r.points; d.calls += r.calls; d.demos += r.demos; d.conversions += r.conversions; depts.set(r.departmentId, d); }
    const sum = k => all.reduce((a, r) => a + r[k], 0);
    return ok(res, { period: q.period ?? 'MONTH', from: '2026-12-01', to: '2026-12-23', scope: state.scope,
      totals: { employees: all.length, points: sum('points'), calls: sum('calls'), demos: sum('demos'), conversions: sum('conversions'), withPoints: all.length },
      notices: { sent: 7, suppressed: 2, unread: 3 }, achievements: { today: 2, week: 5, month: 9 },
      achievementsByDay: [{ day: '2026-12-21', achievements: 1 }, { day: '2026-12-22', achievements: 3 }, { day: '2026-12-23', achievements: 2 }],
      departments: [...depts.values()], byRole: [], topPerformers: all.filter(r => r.points > 0).slice(0, 5).map(r => ({ profileId: r.profileId, name: r.name, role: r.role, department: r.department, points: r.points })) });
  }
  const m = p.match(/^\/sales-motivation\/employees\/([^/]+)\/points$/);
  if (m) {
    const r = state.people.find(x => x.profileId === m[1]);
    if (!r) return fail(res, 404, 'NOT_FOUND', 'That employee is not in your scope.');
    return ok(res, { profileId: r.profileId, name: r.name, role: r.role, department: r.department, sum: 25, total: 2, page: 1, pageSize: 5, items: [
      { id: 'h2', day: '2026-12-23', points: -5, ruleCode: 'DEMO_COMPLETED', ruleName: 'Complete a demo', reason: 'The demo was cancelled', reversal: true, createdAt: '2026-12-23T09:00:00Z' },
      { id: 'h1', day: '2026-12-22', points: 30, ruleCode: 'CONVERSION', ruleName: 'Customer conversion', reason: 'Customer conversion', reversal: false, createdAt: '2026-12-22T09:00:00Z' }] });
  }
  if (p === '/sales-motivation/deliveries') {
    const all = [
      { id: 'e1', profileId: 'p1', name: 'Emp 1', role: 'TELECALLER', kind: 'CALLS_80', category: 'TARGET', title: 'Almost there', day: '2026-12-23', points: 0, status: 'SENT', reason: null, occurredAt: '2026-12-23T10:00:00Z', readAt: null, push: { devices: 2, delivered: 1, waiting: 0, failed: 1 } },
      { id: 'e2', profileId: 'p2', name: 'Emp 2', role: 'BUSINESS_ASSOCIATE', kind: 'DEMO_GOAL', category: 'ACHIEVEMENT', title: 'Demo goal achieved', day: '2026-12-23', points: 25, status: 'SENT', reason: null, occurredAt: '2026-12-23T09:00:00Z', readAt: '2026-12-23T09:30:00Z', push: { devices: 0, delivered: 0, waiting: 0, failed: 0 } },
      { id: 'e3', profileId: 'p3', name: 'Emp 3', role: 'SALES_EXECUTIVE', kind: 'CALLS_50', category: 'TARGET', title: null, day: '2026-12-23', points: 0, status: 'SUPPRESSED', reason: 'QUIET_HOURS', occurredAt: '2026-12-23T22:00:00Z', readAt: null }
    ].filter(x => !q.status || q.status === 'ALL' || (q.status === 'SENT' ? x.status === 'SENT' : q.status === 'SUPPRESSED' ? x.status === 'SUPPRESSED' : x.status === 'SENT' && !x.readAt));
    return ok(res, { from: '2026-12-17', to: '2026-12-23', status: q.status ?? 'ALL', total: all.length, page: 1, pageSize: 10, items: all });
  }
  // the settings (the Managing Director)
  if (p === '/sales-motivation/settings' && req.method === 'GET') return ok(res, state.settings);
  if (p === '/sales-motivation/settings' && req.method === 'PATCH') {
    if (b.dailyCap > 20) return fail(res, 422, 'VALIDATION_ERROR', 'A setting has a value that is not allowed (the daily limit is 1 to 20).');
    state.settings = { ...state.settings, ...b }; return ok(res, state.settings);
  }
  if (p === '/sales-motivation/targets' && req.method === 'GET') return ok(res, state.targets);
  if (p === '/sales-motivation/targets' && req.method === 'POST') {
    state.targets = state.targets.filter(t => !(t.salesRole === b.salesRole && t.metric === b.metric));
    const t = { id: `t${state.targets.length + 9}`, salesRole: b.salesRole, metric: b.metric, dailyValue: b.dailyValue ?? null, monthlyValue: b.monthlyValue ?? null, effectiveFrom: '2026-12-23', effectiveTo: null };
    state.targets.push(t); return ok(res, t);
  }
  if (p === '/sales-motivation/targets/end' && req.method === 'POST') { state.targets = state.targets.filter(t => !(t.salesRole === b.salesRole && t.metric === b.metric)); return ok(res, { ended: true }); }
  if (p === '/sales-motivation/rules' && req.method === 'GET') return ok(res, state.rules);
  const rm = p.match(/^\/sales-motivation\/rules\/([A-Z_0-9]+)$/);
  if (rm && req.method === 'PATCH') { const r = state.rules.find(x => x.code === rm[1]); Object.assign(r, b); return ok(res, r); }
  return fail(res, 404, 'NOT_FOUND', 'no fake');
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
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
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const openBoard = async () => { await page.goto(base); await page.evaluate(() => window.mountBoard()); await page.getByTestId('after').waitFor(); };
    const openSettings = async () => { await page.goto(base); await page.evaluate(() => window.mountSettings()); await page.getByTestId('after').waitFor(); };
    const lastLeaderboard = () => state.calls.filter(c => c.path === '/sales-motivation/leaderboard').at(-1);
    const rows = () => page.getByTestId('board-table').locator('tbody tr[data-testid^="board-row-"]');

    // ---- the leaderboard (company scope) ----
    state = fresh();
    await openBoard();
    await page.getByTestId('board-table').waitFor();
    check(/Everybody in Sales/.test(await page.getByTestId('board-scope').innerText()), `${label}: the Managing Director's scope is named`);
    check(/not salary, wallet or incentive money/.test(await page.getByTestId('motivation-board').innerText()), `${label}: it says points are recognition, not money`);
    check(await page.getByTestId('total-employees').innerText() === '12' && await page.getByTestId('total-points').innerText() === '780', `${label}: the totals (12 employees, 780 points)`, await page.getByTestId('board-totals').innerText());
    check(await rows().count() === 10 && lastLeaderboard().q.pageSize === '10' && lastLeaderboard().q.period === 'TODAY', `${label}: ten rows to a page, today by default`);
    check(await rows().first().getAttribute('data-testid') === 'board-row-Emp 1' && await page.getByLabel('Rank 1').count() === 1, `${label}: the highest points first, with a medal`);
    check(await page.getByTestId('target-Emp 1').innerText() === '100%' && await page.getByTestId('target-Emp 2').innerText() === '–', `${label}: the target percentage, or a dash when there is no target`);
    const header = await page.getByTestId('board-table').locator('thead').innerText();
    check(/Employee/i.test(header) && /Role/i.test(header) && /Department/i.test(header) && /Points/i.test(header) && /Calls/i.test(header) && /Demos/i.test(header) && /Customers won/i.test(header) && /Target/i.test(header), `${label}: the columns the specification names`, header);
    check(!/@|\+91|salary/i.test(await page.getByTestId('board-table').innerText()), `${label}: nothing private on the board`);
    // paging
    await page.getByRole('button', { name: /next/i }).first().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 2);
    check(lastLeaderboard().q.page === '2', `${label}: the next page is asked from the server`);
    await page.getByRole('button', { name: /prev/i }).first().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 10);
    // periods
    await page.getByRole('tab', { name: 'This week' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 10);
    check(lastLeaderboard().q.period === 'WEEK' && state.calls.filter(c => c.path === '/sales-motivation/overview').at(-1).q.period === 'WEEK', `${label}: This week`);
    await page.getByRole('tab', { name: 'This month' }).click();
    await page.waitForTimeout(250);
    check(lastLeaderboard().q.period === 'MONTH', `${label}: This month`);
    await page.getByRole('tab', { name: 'Custom range' }).click();
    check(await page.getByText('Choose the first and the last day').count() === 1 && await page.getByRole('button', { name: 'Show' }).isDisabled(), `${label}: a custom range asks for both days first`);
    await page.getByLabel('From').fill('2026-12-01'); await page.getByLabel('To').fill('2026-12-15');
    await page.getByRole('button', { name: 'Show' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 10);
    check(lastLeaderboard().q.period === 'CUSTOM' && lastLeaderboard().q.from === '2026-12-01' && lastLeaderboard().q.to === '2026-12-15', `${label}: a custom range sends both days`, lastLeaderboard().q);
    await page.getByRole('tab', { name: 'Today' }).click();
    await page.waitForTimeout(150);
    // filters
    await page.getByRole('combobox', { name: 'Department filter' }).selectOption('d2');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 3);
    check(lastLeaderboard().q.departmentId === 'd2' && await page.getByTestId('total-employees').innerText() === '3', `${label}: the department filter`);
    await page.getByRole('combobox', { name: 'Role filter' }).selectOption('TELECALLER');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 1 || document.querySelector('[data-testid="board-table"]') === null);
    check(lastLeaderboard().q.role === 'TELECALLER' && lastLeaderboard().q.departmentId === 'd2', `${label}: and the role filter, together`, lastLeaderboard().q);
    await page.getByRole('combobox', { name: 'Department filter' }).selectOption('');
    await page.getByRole('combobox', { name: 'Role filter' }).selectOption('');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="board-row-"]').length === 10);
    check(await page.getByRole('combobox', { name: 'Department filter' }).locator('option').count() === 3, `${label}: the department list holds both departments`);
    // the points history
    await page.getByRole('button', { name: 'Points history of Emp 1', exact: true }).click();
    await page.getByTestId('board-history').waitFor();
    await page.waitForFunction(() => !/Loading points history/.test(document.querySelector('[data-testid="board-history"]')?.textContent ?? ''));
    const hist = await page.getByTestId('board-history').innerText();
    check(/Reversed: The demo was cancelled/.test(hist) && /-5/.test(hist) && /\+30/.test(hist), `${label}: an employee's points history, with a reversal`, hist);
    await page.getByRole('button', { name: 'Points history of Emp 1', exact: true }).click();
    check(await page.getByTestId('board-history').count() === 0, `${label}: and it closes`);
    // top performers, departments, achievements
    check(/1\. Emp 1/.test(await page.getByTestId('top-performers').innerText()) && await page.getByTestId('top-performers').locator('li').count() === 5, `${label}: five top performers`);
    check(/Alpha Sales/.test(await page.getByTestId('department-performance').innerText()) && /Beta Sales/.test(await page.getByTestId('department-performance').innerText()), `${label}: department-wise performance`);
    check(/Today 2/.test(await page.getByTestId('achievements').innerText()) && /This week 5/.test(await page.getByTestId('achievements').innerText()) && /This month 9/.test(await page.getByTestId('achievements').innerText()), `${label}: achievements today, this week and this month`);
    check(/7 sent, 2 held back, 3 unread/.test(await page.getByTestId('notice-counts').innerText()), `${label}: how many notices were sent, held back and unread`);
    // the delivery status
    await page.getByRole('button', { name: /Notice delivery status/ }).click();
    await page.getByTestId('deliveries').waitFor();
    await page.getByRole('list', { name: 'Notices' }).waitFor();
    const del = await page.getByTestId('deliveries').innerText();
    check(/Sent · unread/.test(del) && /Sent · read/.test(del) && /Held back: Quiet hours/.test(del), `${label}: sent, read, unread and held back (with the reason)`, del);
    check(/Push: 1 delivered, 1 failed/.test(del) && /Push: no device/.test(del) && (await page.getByTestId('push-status').count()) === 2, `${label}: the push outcome of each sent notice (and none for a held back one)`, del);
    await page.getByRole('tab', { name: 'Held back' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Notices"] li').length === 1);
    check(state.calls.filter(c => c.path === '/sales-motivation/deliveries').at(-1).q.status === 'SUPPRESSED', `${label}: the delivery filter is sent to the server`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);

    // ---- the other scopes, an empty list and an error ----
    state = fresh(); state.scope = 'DEPARTMENT'; state.people = PEOPLE.filter(p => p.departmentId === 'd1');
    await openBoard(); await page.getByTestId('board-table').waitFor();
    check(/Your department/.test(await page.getByTestId('board-scope').innerText()) && await page.getByRole('combobox', { name: 'Department filter' }).count() === 0, `${label}: a Department Head sees their department and has no department filter`);
    state = fresh(); state.scope = 'TEAM'; state.people = PEOPLE.slice(0, 3);
    await openBoard(); await page.getByTestId('board-table').waitFor();
    check(/Your team/.test(await page.getByTestId('board-scope').innerText()) && await rows().count() === 3, `${label}: a Team Lead sees their team`);
    state = fresh(); state.people = [];
    await openBoard(); await page.getByText('Nobody to show').waitFor();
    check(await page.getByTestId('board-table').count() === 0, `${label}: an empty list says so`);
    state = fresh(); state.mode = 'error';
    await openBoard(); await page.getByRole('alert').waitFor();
    check(/could not be read/.test(await page.getByRole('alert').innerText()), `${label}: an error is shown`);

    // ---- the settings ----
    state = fresh();
    await openSettings(); await page.getByTestId('motivation-settings').waitFor();
    await page.getByRole('switch', { name: 'Sales Motivation on' }).waitFor();
    check(await page.getByRole('switch', { name: 'Sales Motivation on' }).getAttribute('aria-checked') === 'false' && /Sales Motivation is off/.test(await page.getByTestId('motivation-settings').innerText()), `${label}: it starts switched off`);
    check(/Never sent|ever sent a motivation notice/.test(await page.getByTestId('motivation-settings').innerText()) || /Nobody in Support, Technical, Accounts or HR/.test(await page.getByTestId('motivation-settings').innerText()), `${label}: it says who is never sent a notice`);
    check(/E-mail notifications/.test(await page.getByTestId('motivation-settings').innerText()) && /Not available yet/.test(await page.getByTestId('motivation-settings').innerText()) && await page.getByRole('switch', { name: /e-?mail/i }).count() === 0, `${label}: e-mail is shown as not available, with no switch`);
    // switch on: cancel first
    await page.getByRole('switch', { name: 'Sales Motivation on' }).click();
    await page.getByRole('button', { name: 'Switch on' }).waitFor();
    await page.getByRole('button', { name: /Cancel/i }).click();
    await page.waitForTimeout(150);
    check(!state.calls.some(c => c.method === 'PATCH' && c.path === '/sales-motivation/settings'), `${label}: cancelling the confirmation changes nothing`);
    await page.getByRole('switch', { name: 'Sales Motivation on' }).click();
    await page.getByRole('button', { name: 'Switch on' }).click();
    await page.getByText('Sales Motivation is on', { exact: false }).first().waitFor();
    check(state.calls.some(c => c.method === 'PATCH' && c.body.enabled === true) && state.settings.enabled === true, `${label}: switched on after confirming`);
    // the limits
    await page.getByLabel('Notices a day, at most (1 to 20)').fill('6');
    await page.getByLabel('Minutes between two notices (0 to 1440)').fill('45');
    await page.getByLabel('Daily reminder time (India time, outside the quiet hours)').fill('18:00');
    await page.getByLabel(/^Morning message with today's target/).fill('09:45');
    await page.getByRole('switch', { name: 'Reminder and summaries' }).click();
    await page.getByRole('button', { name: /Save settings/ }).click();
    await page.getByText('Settings saved.').first().waitFor();
    const saved = state.calls.filter(c => c.method === 'PATCH' && c.path === '/sales-motivation/settings').at(-1).body;
    check(saved.dailyCap === 6 && saved.cooldownMinutes === 45 && saved.quietStart === '21:00' && saved.pushEnabled === true && !('emailEnabled' in saved) && !('enabled' in saved), `${label}: the limits are saved (and e-mail is never sent)`, saved);
    check(saved.morningTime === '09:45', `${label}: the time of the morning message is saved`, saved);
    check(saved.reminderTime === '18:00' && saved.summariesEnabled === false && state.settings.summariesEnabled === false, `${label}: the reminder time and the summaries switch are saved`, saved);
    await page.getByLabel('Notices a day, at most (1 to 20)').fill('50');
    await page.getByRole('button', { name: /Save settings/ }).click();
    await page.getByText(/daily limit is 1 to 20/).first().waitFor();
    check(state.settings.dailyCap === 6, `${label}: a daily limit of 50 is refused with the server's words, nothing changes`);
    // targets
    check(/Business Partner: not evaluated yet/.test(await page.getByRole('region', { name: 'Targets' }).innerText()) && /set in the Telecaller targets/.test(await page.getByRole('region', { name: 'Targets' }).innerText()), `${label}: the Business Partner is not evaluated and the call target lives elsewhere`);
    check(await page.getByRole('spinbutton', { name: 'Sales Executive Demos completed target' }).inputValue() === '3' && await page.getByRole('spinbutton', { name: 'Business Associate Demos completed target' }).inputValue() === '', `${label}: the open target is shown, a role with none is empty`);
    await page.getByRole('spinbutton', { name: 'Business Associate Demos completed target' }).fill('4');
    await page.getByRole('button', { name: 'Save Business Associate Demos completed target' }).click();
    await page.getByText(/target saved/).first().waitFor();
    const tcall = state.calls.filter(c => c.method === 'POST' && c.path === '/sales-motivation/targets').at(-1).body;
    check(tcall.salesRole === 'BUSINESS_ASSOCIATE' && tcall.metric === 'DEMOS_COMPLETED' && tcall.dailyValue === 4 && tcall.monthlyValue === null, `${label}: a daily target is saved for the role`, tcall);
    await page.getByRole('spinbutton', { name: 'Sales Executive Revenue won target' }).fill('250000');
    await page.getByRole('button', { name: 'Save Sales Executive Revenue won target' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('Sales Executive: revenue won target saved'));
    const rcall = state.calls.filter(c => c.method === 'POST' && c.path === '/sales-motivation/targets').at(-1).body;
    check(rcall.monthlyValue === 250000 && rcall.dailyValue === null, `${label}: a monthly target is saved as a monthly target`, rcall);
    const before = state.calls.length;
    await page.getByRole('spinbutton', { name: 'Telecaller Qualified leads target' }).fill('');
    await page.getByRole('button', { name: 'Save Telecaller Qualified leads target' }).click();
    await page.getByText('Enter a number above zero.').first().waitFor();
    check(state.calls.slice(before).every(c => c.method === 'GET'), `${label}: an empty target is refused in the form, nothing is sent`);
    await page.getByRole('button', { name: 'Remove Sales Executive Demos completed target' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByText('Target removed.').first().waitFor();
    check(state.calls.some(c => c.path === '/sales-motivation/targets/end' && c.body.salesRole === 'SALES_EXECUTIVE' && c.body.metric === 'DEMOS_COMPLETED') && state.targets.every(t => t.metric !== 'DEMOS_COMPLETED' || t.salesRole !== 'SALES_EXECUTIVE'), `${label}: a target is removed after confirming`);
    // rules
    check(await page.getByRole('spinbutton', { name: 'Complete a demo points' }).inputValue() === '5' && await page.getByRole('checkbox', { name: 'Complete a demo for Telecaller' }).isChecked() === false && await page.getByRole('checkbox', { name: 'Complete a demo for Business Associate' }).isChecked() === true, `${label}: the rules show their points and roles`);
    await page.getByRole('spinbutton', { name: 'Complete a demo points' }).fill('7');
    await page.getByRole('button', { name: 'Save Complete a demo' }).click();
    await page.getByText(/keep the value they were given/).first().waitFor();
    const rule = state.calls.filter(c => c.method === 'PATCH' && c.path === '/sales-motivation/rules/DEMO_COMPLETED').at(-1).body;
    check(rule.points === 7 && rule.threshold === 1 && rule.maxAwardsPerDay === 50 && rule.active === true && rule.salesRoles.length === 2, `${label}: a rule's points are saved`, rule);
    await page.getByRole('checkbox', { name: 'Complete a demo for Business Associate' }).uncheck();
    await page.getByRole('checkbox', { name: 'Complete a demo for Sales Executive' }).uncheck();
    check(await page.getByRole('button', { name: 'Save Complete a demo' }).isDisabled(), `${label}: a rule with no role cannot be saved`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the settings do not scroll sideways`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs (settings)`, errors);

    // anybody but the Managing Director
    state = fresh(); state.mode = 'forbidden';
    await openSettings(); await page.getByRole('alert').waitFor();
    check(/Only the Managing Director/.test(await page.getByRole('alert').innerText()) && await page.getByRole('switch').count() === 0, `${label}: anybody else is told it is the Managing Director's, and sees no setting`);
    await ctx.close();
  }
  console.log(`=== ${passed} SALES MOTIVATION ADMIN BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
