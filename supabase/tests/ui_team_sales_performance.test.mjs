// Browser test of the managers' Sales performance screen (stage 6): the people with their scores, whom to show, filters, order and pages; the comparison of departments,
// teams and roles; the targets in force; one person's report; its versions and the Managing Director's correction; and what is said when there is nobody, when the
// migration has not been run, or when the server fails. Desktop and phone width. The API is a fake that answers like the database functions of migrations
// 20270629000100 and 20270630000100. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Sales performance (managers) browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts'), auth = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/team_sales_performance_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: auth }));
  } }]
});
const bundle = built.outputFiles[0].text;

const NOW = '2026-12-23T06:30:00Z', TODAY = '2026-12-23';      // Wednesday, 12:00 in India
const KEYS = ['LEAD_CONTACT', 'FOLLOW_UPS', 'DEMOS', 'PITCHES', 'CONVERSIONS', 'REVENUE'];
const score = (s, rating, coverage = 85) => ({ score: s, rating, coverage, activity: { points: 29, of: coverage > 50 ? 35 : 0 }, result: { points: 35, of: 50 } });
const FIG = { leadsHandled: 60, leadsContacted: 48, callsMade: 210, followUpsDue: 20, followUpsDone: 14, followUpsOnTime: 11, followUpsOverdue: 4, demosScheduled: 9, demosCompleted: 6, leadsPitched: 18, quotationsSent: 10,
  conversions: 3, conversionRate: 5, quotationValue: 900000, approvedSalesValue: 400000, verifiedSalesValue: 250000, amountCollected: 130000, amountReversed: 10000, verifiedRevenue: 120000 };
const D = { a: { id: '11111111-1111-4111-8111-111111111111', name: 'Alpha Sales' }, b: { id: '22222222-2222-4222-8222-222222222222', name: 'Beta Sales' } };
const T = { one: { id: '33333333-3333-4333-8333-333333333333', name: 'Team One', departmentId: D.a.id }, two: { id: '44444444-4444-4444-8444-444444444444', name: 'Team Two', departmentId: D.b.id } };
const cats = below => KEYS.map(key => ({ key, group: KEYS.indexOf(key) < 4 ? 'ACTIVITY' : 'RESULT', weight: 10, applicable: true, reason: null, points: 7,
  items: [{ metric: { LEAD_CONTACT: 'LEADS_CONTACTED', DEMOS: 'DEMOS_COMPLETED', PITCHES: 'QUOTATIONS' }[key] ?? key, actual: below.includes(key) ? 5 : 10, target: 10, fullTarget: 10, basis: 'PERIOD', percent: below.includes(key) ? 50 : 100 }] }));
const person = (n, name, salesRole, team, s, below, figures = {}, extra = {}) => ({ employee: { id: `5555555${n}-5555-4555-8555-555555555555`, name, salesRole, departmentId: team.departmentId, departmentName: team === T.one ? D.a.name : D.b.name, teamId: team.id, teamName: team.name },
  categories: cats(below), figures: { ...FIG, ...figures }, report: null, below, ...s, ...extra });
const ALL = [person(1, 'Asha One', 'BUSINESS_ASSOCIATE', T.one, score(91.5, 'OUTSTANDING'), [], { followUpsOverdue: 0 }), person(2, 'Binod Two', 'TELECALLER', T.one, score(62, 'GOOD'), ['DEMOS', 'REVENUE'], { followUpsDue: null }),
  person(3, 'Chitra Three', 'BUSINESS_ASSOCIATE', T.two, score(35, 'REQUIRES_ATTENTION'), ['CONVERSIONS']), person(4, 'Dev Four', 'SALES_EXECUTIVE', T.two, score(null, 'NOT_ENOUGH_DATA', 10), [], { conversions: 0, conversionRate: null, verifiedRevenue: 0 })];
const group = (people, x) => ({ people: people.length, rated: people.filter(p => p.score !== null).length, averageScore: x.avg, belowTarget: people.filter(p => p.below.length).length,
  targets: people.length ? { DEMOS: { met: people.filter(p => !p.below.includes('DEMOS')).length, of: people.length }, REVENUE: { met: 1, of: 2 } } : {}, conversions: x.won, amountCollected: x.rev, amountReversed: 0, verifiedRevenue: x.rev });
function overview(q) {
  const inScope = ALL.filter(p => (!q.departmentId || p.employee.departmentId === q.departmentId) && (!q.teamId || p.employee.teamId === q.teamId) && (!q.role || p.employee.salesRole === q.role));
  const listed = inScope.filter(p => q.show === 'ALL' || p.rating === q.show || (q.show === 'BELOW_TARGET' && p.below.length));
  const many = state.mode === 'many', page = Number(q.page), over = q.day === '2026-11-01';
  const items = (many ? Array.from({ length: page === 2 ? 5 : 25 }, (_, i) => person(i % 10, `Person ${(page - 1) * 25 + i + 1}`, 'TELECALLER', T.one, score(80, 'EXCELLENT'), [])) : listed).map(p => (over ? { ...p, report: { id: `r-${p.employee.name}`, version: p.employee.name === 'Asha One' && state.corrected ? 2 : 1, correctedAt: null } } : p));
  const by = (key, value) => inScope.filter(p => p.employee[key] === value);
  const team = state.mode === 'lead';
  return { period: { kind: q.kind, from: over ? '2026-11-01' : q.from ?? '2026-12-01', to: over ? '2026-11-30' : q.to ?? '2026-12-31', until: over ? '2026-11-30' : TODAY, complete: over, timezone: 'Asia/Kolkata' }, generatedAt: NOW, stored: over, failed: state.mode === 'failed' ? 2 : 0,
    scope: team ? 'TEAM' : 'COMPANY', canCorrect: !team, page, pageSize: 25, total: many ? 30 : items.length, items: state.mode === 'empty' ? [] : items,
    totals: { ...group(state.mode === 'empty' ? [] : inScope, { avg: 62.83, won: 7, rev: 340000 }), amountReversed: 10000, ratings: Object.fromEntries(['OUTSTANDING', 'GOOD', 'REQUIRES_ATTENTION', 'NOT_ENOUGH_DATA'].map(r => [r, inScope.filter(p => p.rating === r).length])) },
    departments: state.mode === 'empty' ? [] : Object.values(D).filter(d => by('departmentId', d.id).length).map(d => ({ departmentId: d.id, departmentName: d.name, ...group(by('departmentId', d.id), { avg: d === D.a ? 76.75 : 35, won: 4, rev: 200000 }) })),
    teams: state.mode === 'empty' ? [] : Object.values(T).filter(t => by('teamId', t.id).length).map(t => ({ teamId: t.id, teamName: t.name, departmentId: t.departmentId, departmentName: 'Dept', ...group(by('teamId', t.id), { avg: 50, won: 4, rev: 200000 }) })),
    roles: state.mode === 'empty' ? [] : ['BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'TELECALLER'].filter(r => by('salesRole', r).length).map(r => ({ salesRole: r, ...group(by('salesRole', r), { avg: r === 'SALES_EXECUTIVE' ? null : 60, won: 3, rev: 120000 }) })),
    options: team ? { departments: [], teams: [] } : { departments: Object.values(D), teams: Object.values(T) } };
}
const target = (salesRole, metric, monthly, dep = null) => ({ salesRole, metric, departmentId: dep?.id ?? null, departmentName: dep?.name ?? null, daily: null, weekly: 5, monthly, effectiveFrom: '2026-12-01' });
const POLICY = { weights: { leadContact: 15, followUps: 10, demos: 15, pitches: 10, conversions: 25, revenue: 25 }, ratings: { outstanding: 90, excellent: 75, good: 60, needsImprovement: 40 }, minCoverage: 50, effectiveFrom: '2026-01-01' };
function personReport(p, q) {
  const over = q.day === '2026-11-01' || q.kind === 'STORED';
  const fixed = state.corrected && over;
  return { evaluated: true, period: { kind: q.kind === 'STORED' ? 'MONTH' : q.kind, from: over ? '2026-11-01' : '2026-12-01', to: over ? '2026-11-30' : '2026-12-31', until: over ? '2026-11-30' : TODAY, complete: over, timezone: 'Asia/Kolkata' }, generatedAt: NOW,
    report: over ? { id: fixed ? 'rep2' : 'rep1', version: fixed ? 2 : 1, correction: fixed ? { reason: state.corrected, at: NOW, by: 'Root One' } : null } : null, employee: p.employee, categories: p.categories, figures: fixed ? { ...p.figures, demosCompleted: 8 } : p.figures, policy: POLICY,
    score: fixed ? 95 : p.score, rating: p.rating, coverage: 85, activity: p.activity, result: p.result, previous: { from: '2026-10-01', to: '2026-10-31', figures: null, ...score(null, 'NOT_ENOUGH_DATA', 0) }, change: null };
}
let state = { calls: [], mode: 'ok', corrected: null };
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
async function api(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname.replace('/api/v1/sales-performance', ''), q = Object.fromEntries(u.searchParams);
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  state.calls.push({ method: req.method, path: p, q, body });
  if (state.mode === 'notready') return fail(res, 422, 'VALIDATION_ERROR', 'The Sales performance reports are not set up in the database yet. Ask the administrator to run the pending migrations.');
  if (state.mode === 'error') return fail(res, 500, 'INTERNAL', 'The scores could not be read.');
  if (p === '/overview') return ok(res, overview(q));
  if (p === '/targets') return ok(res, { policy: POLICY, canEdit: state.mode !== 'lead', departments: Object.values(D), targets: [target('BUSINESS_ASSOCIATE', 'REVENUE', 400000, D.b), target('BUSINESS_ASSOCIATE', 'REVENUE', 100000), target('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', 20)] });
  const m = p.match(/^\/people\/([^/]+)(\/history)?$/);
  if (m) {
    const x = ALL.find(a => a.employee.id === m[1]);
    if (m[2]) return ok(res, { kind: q.kind, page: 1, pageSize: 12, total: 1, items: q.kind === 'MONTH' ? [{ id: 'rep1', from: '2026-11-01', to: '2026-11-30', version: 1, correctedAt: null, conversions: 3, verifiedRevenue: 120000, ...score(70, 'GOOD') }] : [] });
    return ok(res, personReport(x, q));
  }
  const report = { ...personReport(ALL[0], { kind: 'STORED' }), versions: [...(state.corrected ? [{ id: 'rep2', version: 2, current: true, score: 95, rating: 'OUTSTANDING', createdAt: NOW, reason: state.corrected, by: 'Root One' }] : []),
    { id: 'rep1', version: 1, current: !state.corrected, score: 91.5, rating: 'OUTSTANDING', createdAt: '2026-12-01T00:30:00Z', reason: null, by: null }] };
  if (/^\/reports\/rep[12]$/.test(p)) return ok(res, report);
  if (/^\/reports\/rep[12]\/correct$/.test(p) && req.method === 'POST') {
    if (body.preview) return ok(res, state.mode === 'nochange' ? { changed: false, before: report, after: report } : { changed: true, before: report, after: { ...report, score: 95, figures: { ...report.figures, demosCompleted: 8 } } });
    state.corrected = body.reason;
    return ok(res, report);
  }
  return fail(res, 404, 'NOT_FOUND', 'no fake for ' + p);
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    // the browser stands in another time zone: "today" is the day in India all the same
    const ctx = await browser.newContext({ viewport, timezoneId: 'America/Los_Angeles', deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const open = async (mode = 'ok') => { state = { calls: [], mode, corrected: null }; await page.goto(base); await page.evaluate(() => window.mountTeam()); await page.getByTestId('after').waitFor(); };
    const text = id => page.getByTestId(id).innerText();
    const flat = async id => (await text(id)).replace(/\s+/g, ' ').trim();
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${label}-team-${name}.png`), fullPage: true }); };
    const last = () => state.calls.filter(c => c.path === '/overview').at(-1).q;
    // the request that is wanted has been sent and answered, and the page has drawn the answer (busy is set a moment after a request leaves: two frames later it is)
    const settled = async want => {
      for (let i = 0; i < 200 && !want(last()); i++) await page.waitForTimeout(20);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.locator('[aria-busy=false]').waitFor();
      return want(last());
    };
    const names = () => page.getByTestId('people').locator('tbody th button').allInnerTexts();
    const tab = name => page.getByRole('tab', { name, exact: true }).click();

    // the people
    await open(); await page.getByTestId('people').waitFor();
    check(JSON.stringify(last()) === JSON.stringify({ kind: 'MONTH', show: 'ALL', sort: 'SCORE', page: '1', pageSize: '25' }) && await text('period') === 'December 2026' && /until 23 Dec 2026/.test(await text('state')), `${label}: this month, everybody one may see; the page names no scope`, last());
    check(/Everybody in Sales/.test(await text('team-sales-performance')), `${label}: it says whose scores these are`);
    check(/62\.83/.test(await text('tile-score')) && /3 of 4 people/.test(await text('tile-score')) && /^Below a target\s+2/.test(await text('tile-below')) && /7/.test(await text('tile-won')) && /₹3,40,000/.test(await text('tile-revenue')) && /₹10,000 of reversals/.test(await text('tile-revenue')), `${label}: the totals`, await text('tile-revenue'));
    const asha = await flat('person-Asha One');
    check(/^1 Asha One Business Associate · Team One · Alpha Sales 91\.5 Outstanding None 29 of 35 35 of 50 14 of 20 0 9 6 3 5% ₹1,20,000$/.test(asha), `${label}: a line with score, follow-ups, demos, customers, conversion rate, revenue`, asha);
    const binod = await flat('person-Binod Two'), dev = await flat('person-Dev Four');
    check(/^2 /.test(binod) && /Good Demos, Verified revenue 29/.test(binod) && / 14 4 /.test(binod), `${label}: what is below target, in words; follow-ups due that are not known are not invented`, binod);
    check(/^Dev Four/.test(dev) && /– Not enough data None –/.test(dev), `${label}: no place in the ranking and no score without a rating`, dev);
    check(await wide() <= 0, `${label}: the page does not scroll sideways`, await wide());
    await shot('people');
    // whom to show, filters, order
    check(/Below a target 2/.test(await flat('show-BELOW_TARGET')) && await page.getByTestId('show-EXCELLENT').count() === 0, `${label}: how many are below a target; no choice for a rating nobody has`);
    await page.getByTestId('show-BELOW_TARGET').click(); check(await settled(q => q.show === 'BELOW_TARGET') && JSON.stringify(await names()) === '["Binod Two","Chitra Three"]' && /3 of 4 people/.test(await text('tile-score')), `${label}: the people below a target; the totals stay`, await names());
    check(/^Binod/.test(await flat('person-Binod Two')), `${label}: no place among only some of the people`);
    await page.getByLabel('Department').selectOption({ label: 'Beta Sales' }); check(await settled(q => q.departmentId === '22222222-2222-4222-8222-222222222222') && JSON.stringify(await names()) === '["Chitra Three"]', `${label}: one department`);
    check((await page.getByLabel('Team').locator('option').allInnerTexts()).join() === 'All teams,Team Two', `${label}: and only its teams to choose from`);
    await page.getByLabel('Role').selectOption('TELECALLER'); await settled(q => q.role === 'TELECALLER');
    check(/Nobody to show/.test(await page.getByRole('region', { name: 'People' }).innerText()), `${label}: nobody matches`);
    await page.getByLabel('Order').selectOption('LOWEST'); await page.getByRole('button', { name: 'Clear filters' }).click(); check(await settled(q => !q.role && !q.departmentId && q.show === 'ALL' && q.sort === 'LOWEST') && (await names()).length === 4, `${label}: cleared, in the chosen order`);
    // periods
    await page.getByRole('button', { name: 'Week', exact: true }).click(); check(await settled(q => q.kind === 'WEEK' && !q.day), `${label}: this week`);
    await page.getByRole('button', { name: 'Day', exact: true }).click(); check(await settled(q => q.kind === 'DAY') && await page.getByRole('button', { name: 'The day after' }).isDisabled(), `${label}: today, and no further`);
    await page.getByRole('button', { name: 'Other dates' }).click(); await page.getByLabel('First day').fill('2026-12-01'); await page.getByLabel('Last day').fill('2026-12-20'); await page.getByRole('button', { name: 'Show', exact: true }).click();
    check(await settled(q => q.kind === 'CUSTOM' && q.from === '2026-12-01' && q.to === '2026-12-20'), `${label}: chosen dates`);

    // the comparison: the same answer, read once
    await open(); await page.getByTestId('people').waitFor();
    await tab('Compare'); await page.getByTestId('compare-teams').waitFor();
    check(state.calls.length === 1, `${label}: comparing asks for nothing new`, state.calls.length);
    check(/Alpha Sales 76\.75 2 1 4 ₹2,00,000 1 of 2 1 of 2/.test(await flat('compare-departments')) && /Beta Sales 35/.test(await flat('compare-departments')), `${label}: departments: average score, people, below target, customers, revenue, targets reached`, await flat('compare-departments'));
    check(/Team One/.test(await text('compare-teams')) && /Sales Executive – 1 0/.test(await flat('compare-roles')), `${label}: teams and roles; no average without a rating`, await flat('compare-roles'));
    check(/3 of 4/.test(await text('met-DEMOS')) && await page.getByTestId('met-DEMOS').getByRole('progressbar').getAttribute('aria-valuenow') === '75', `${label}: how many reach the target of a part`);
    check(await page.getByTestId('compare-teams').getByRole('columnheader', { name: 'People who reach their target' }).count() === 1, `${label}: money won and people who reach the revenue target are told apart`);
    check(await wide() <= 0, `${label}: compared without scrolling the page sideways`, await wide());
    await shot('compare');
    await page.getByRole('button', { name: 'Team Two' }).click(); await page.getByTestId('people').waitFor(); check(await settled(q => q.teamId === '44444444-4444-4444-8444-444444444444') && (await names()).length === 2 && await page.getByLabel('Team').inputValue() === '44444444-4444-4444-8444-444444444444', `${label}: a team opens its people`);

    // the targets
    await tab('Targets'); await page.getByTestId('targets-BUSINESS_ASSOCIATE').waitFor();
    const t = await flat('targets-BUSINESS_ASSOCIATE');
    check(/Demos completed – 5 20 Verified revenue – ₹5 ₹1,00,000 Verified revenue Beta Sales only – ₹5 ₹4,00,000/.test(t), `${label}: a role's targets, those of a department below`, t);
    check(/No target is set for this role/.test(await page.getByRole('region', { name: 'Sales Executive' }).innerText()) && /Automations, Sales performance settings/.test(await text('targets')) && /Verified revenue 25/.test(await flat('weights')) && await page.getByTestId('targets').locator('input').count() === 0, `${label}: read only; the Managing Director is told where to change them`);
    await shot('targets');

    // one person, from a month that is over
    await open(); await page.getByTestId('people').waitFor(); await page.getByRole('button', { name: 'The month before' }).click(); await settled(q => q.day === '2026-11-01');
    check(await text('state') === 'Final reports', `${label}: a month that is over shows its stored reports`);
    await page.getByRole('button', { name: 'Asha One' }).click();
    const dialog = page.getByRole('dialog', { name: 'Asha One' }); await dialog.getByTestId('versions').waitFor();
    check(await dialog.getByTestId('period').innerText() === 'November 2026' && state.calls.some(c => c.path === '/people/55555551-5555-4555-8555-555555555555' && c.q.day === '2026-11-01'), `${label}: the report opens on the period of the list`);
    check(/points that apply in these days/.test(await dialog.getByTestId('coverage').innerText()) && !/apply to you/.test(await dialog.innerText()), `${label}: it does not speak to the manager as the employee`);
    check(/Made automatically/.test(await dialog.getByTestId('versions').innerText()) && !state.calls.some(c => c.method === 'POST'), `${label}: its version; nothing is written by looking`);
    check(await wide() <= 0 && await dialog.evaluate(d => d.scrollWidth - d.clientWidth) <= 0, `${label}: the report fits`, await dialog.evaluate(d => d.scrollWidth - d.clientWidth));
    await shot('person');
    // the correction: first what would change, then a reason
    await dialog.getByRole('button', { name: 'Calculate again' }).click(); await dialog.getByTestId('correction-form').waitFor();
    check(/6 8/.test((await dialog.getByTestId('changed-demosCompleted').innerText()).replace(/\s+/g, ' ')) && /91\.5/.test(await dialog.getByTestId('correction-form').innerText()) && /95/.test(await dialog.getByTestId('correction-form').innerText()) && JSON.stringify(state.calls.at(-1).body) === '{"preview":true}', `${label}: what would change, before anything is stored`);
    const store = dialog.getByRole('button', { name: 'Store the corrected report' });
    check(await store.isDisabled() && await dialog.getByTestId('correction-form').locator('input').count() === 0, `${label}: not without a reason, and no field for a figure or a score`);
    await dialog.getByLabel(/Why is it corrected/).fill('  Two demos were closed late '); await dialog.getByTestId('correction-form').scrollIntoViewIfNeeded(); await shot('correction'); await store.click();
    await dialog.getByTestId('corrected').waitFor(); await dialog.getByTestId('versions').getByText('2 (in force)').waitFor();
    check(JSON.stringify(state.calls.find(c => c.method === 'POST' && !c.body.preview).body) === '{"reason":"Two demos were closed late"}' && /corrected on 23 Dec 2026 by Root One: Two demos were closed late/.test(await dialog.getByTestId('corrected').innerText()), `${label}: stored with the reason only; the report says so`, await dialog.getByTestId('corrected').innerText());
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    await page.getByTestId('person-Asha One').getByText('corrected').waitFor(); check(true, `${label}: Escape closes it, and the list was read again`);

    // a report that would stay the same; a Team Lead
    await open('nochange'); await page.getByTestId('people').waitFor(); await page.getByRole('button', { name: 'The month before' }).click(); await settled(q => q.day === '2026-11-01'); await page.getByRole('button', { name: 'Asha One' }).click();
    await page.getByRole('button', { name: 'Calculate again' }).click(); await page.getByTestId('no-change').waitFor(); check(await page.getByTestId('correction-form').count() === 0, `${label}: nothing to correct`);
    await open('lead'); await page.getByTestId('people').waitFor();
    check(/Your team/.test(await text('team-sales-performance')) && await page.getByLabel('Department').count() === 0 && await page.getByLabel('Team').count() === 0, `${label}: a Team Lead has no department or team to choose`);
    await page.getByRole('button', { name: 'The month before' }).click(); await settled(q => q.day === '2026-11-01'); await page.getByRole('button', { name: 'Asha One' }).click(); await page.getByTestId('versions').waitFor();
    check(await page.getByTestId('correction').count() === 0, `${label}: and cannot correct a report`);
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await tab('Targets'); await page.getByTestId('targets-BUSINESS_ASSOCIATE').waitFor(); check(/Only the Managing Director can change them/.test(await text('targets')), `${label}: nor change a target`);

    // the report sent to HR: its notice opens the page on that week, also when the page is open already and shows something else
    state = { calls: [], mode: 'ok', corrected: null }; await page.goto(base); await page.evaluate(() => { window.openSalesReport({ kind: 'WEEK', from: '2026-12-14' }); window.mountTeam(); }); await page.getByTestId('people').waitFor();
    check(state.calls.filter(c => c.path === '/overview').length === 1 && last().kind === 'WEEK' && last().day === '2026-12-14' && /14 Dec/.test(await text('period')) && /20 Dec/.test(await text('period')), `${label}: the notice opens the page on that week`, await text('period'));
    await tab('Targets'); await page.evaluate(() => window.openSalesReport({ kind: 'MONTH', from: '2026-11-01' })); check(await settled(q => q.kind === 'MONTH' && q.day === '2026-11-01') && await text('period') === 'November 2026' && await page.getByTestId('people').count() === 1, `${label}: and a page that is open changes to the month of the next notice`);
    await page.evaluate(() => window.openSalesReport(null)); check(await text('period') === 'November 2026', `${label}: a notice without a period changes nothing`);

    // pages, nobody, failures
    await open('many'); await page.getByTestId('people').waitFor(); check(/1–25 of 30/.test(await page.getByRole('region', { name: 'People' }).innerText()), `${label}: a long list comes in pages`);
    await page.getByRole('button', { name: 'Next page' }).click(); await settled(q => q.page === '2'); check(/^26 Person 26/.test(await flat('person-Person 26')), `${label}: the second page goes on counting`);
    await open('empty'); await page.getByText('Nobody to show').waitFor(); await tab('Compare'); check(/Nothing to compare/.test(await text('team-sales-performance')), `${label}: nobody at all`);
    await open('failed'); await page.getByTestId('failed').waitFor(); check(/reports of 2 people could not be made/.test(await text('failed')), `${label}: reports that are missing are not hidden`);
    await open('notready'); await page.getByRole('alert').waitFor(); check(/not set up in the database yet/.test(await page.getByRole('alert').innerText()), `${label}: before the migration: it says so`);
    await open('error'); await page.getByRole('alert').waitFor(); state.mode = 'ok'; await page.getByRole('button', { name: 'Retry' }).click(); await page.getByTestId('people').waitFor(); check((await names()).length === 4, `${label}: a failure can be tried again`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== ${passed} TEAM SALES PERFORMANCE BROWSER CHECKS PASSED ===`);
} catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); srv.close(); }
