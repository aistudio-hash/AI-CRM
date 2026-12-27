// Browser test of My performance (stage 5): the running day, week and month; the score with its rating and how much of it applies; target against achievement, also for
// parts that are left out; follow-ups, funnel and the six kinds of money; the period before; the chart of the stored reports; other dates; a corrected report; and what a
// person sees without a score, before the migrations are run, or when the server fails. Desktop and phone width. The API is a fake that answers like the database
// functions of migrations 20270619000100 and 20270629000100. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the My performance browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts'), auth = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/my_sales_performance_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: auth }));
  } }]
});
const bundle = built.outputFiles[0].text;

const NOW = '2026-12-23T06:30:00Z', TODAY = '2026-12-23';      // Wednesday, 12:00 in India
const item = (metric, actual, target, fullTarget = target, basis = 'PERIOD') => ({ metric, actual, target, fullTarget, basis, percent: target > 0 && actual !== null ? Math.round(actual * 1000 / target) / 10 : null });
const cat = (key, group, weight, items, points, reason = null) => ({ key, group, weight, items, applicable: reason === null, reason, points: reason === null ? points : null });
const FIG = { leadsHandled: 60, leadsAssigned: 30, leadsContacted: 48, leadsPendingContact: 5, contactRate: 83.3, callsMade: 210, callsConnected: 140, talkSeconds: 19800, followUpsDue: 20, followUpsDone: 14,
  followUpsOnTime: 11, followUpsOverdue: 4, followUpRate: 70, demosScheduled: 9, demosCompleted: 6, demosMissed: 1, demoConversionRate: 33.3, productsPitched: 25, leadsPitched: 18, quotationsSent: 10, conversions: 3,
  leadsLost: 2, conversionRate: 5, quotationValue: 900000, approvedSalesValue: 400000, verifiedSalesValue: 250000, amountCollected: 130000, amountReversed: 10000, verifiedRevenue: 120000 };
const BEFORE = { ...FIG, leadsContacted: 40, followUpsOverdue: 1, conversions: 4, callsMade: null, conversionRate: 7.5, verifiedRevenue: 150000 };
const score = (s, rating, coverage, a, ao, p, po) => ({ score: s, rating, coverage, activity: { points: a, of: ao }, result: { points: p, of: po } });
const until = to => (to < TODAY ? to : TODAY);
const report = (kind, from, to, extra = {}) => ({ evaluated: true, period: { kind, from, to, until: until(to), complete: to < TODAY, timezone: 'Asia/Kolkata' }, generatedAt: NOW, report: null,
  employee: { id: 'u1', name: 'Asha One', salesRole: 'BUSINESS_ASSOCIATE', departmentId: 'd1', departmentName: 'Alpha Sales', teamId: 't1', teamName: 'Team One' },
  categories: [cat('LEAD_CONTACT', 'ACTIVITY', 15, [item('LEADS_CONTACTED', 48, 40, 52)], 15), cat('FOLLOW_UPS', 'ACTIVITY', 10, [item('FOLLOW_UPS', 14, 20, null)], 7),
    cat('DEMOS', 'ACTIVITY', 15, [item('DEMOS_COMPLETED', 6, null, null)], null, 'NO_TARGET'), cat('PITCHES', 'ACTIVITY', 10, [item('LEADS_PITCHED', 18, 20), item('QUOTATIONS', 10, 20)], 7),
    cat('CONVERSIONS', 'RESULT', 25, [item('CONVERSIONS', 3, 5, 6)], 15), cat('REVENUE', 'RESULT', 25, [item('REVENUE', 120000, 150000, 200000)], 20)],
  figures: FIG, policy: { weights: {}, ratings: { outstanding: 90, excellent: 75, good: 60, needsImprovement: 40 }, minCoverage: 50 }, ...score(75.29, 'EXCELLENT', 85, 29, 35, 35, 50),
  previous: { from: '2026-11-01', to: '2026-11-30', figures: BEFORE, ...score(70.29, 'GOOD', 85, 30, 35, 29.75, 50) }, change: { points: 5, percent: 7.1 }, ...extra });
const DAY = report('DAY', TODAY, TODAY, { ...score(30, 'NOT_ENOUGH_DATA', 40, 12, 40, 0, 0), previous: { from: '2026-12-22', to: '2026-12-22', figures: BEFORE, ...score(null, 'NOT_ENOUGH_DATA', 0, 0, 0, 0, 0) }, change: null,
  categories: [cat('LEAD_CONTACT', 'ACTIVITY', 15, [item('CALLS', null, null, null)], null, 'SOURCE_UNAVAILABLE'), cat('FOLLOW_UPS', 'ACTIVITY', 10, [item('FOLLOW_UPS', 0, 0, null)], null, 'NOTHING_DUE'),
    cat('REVENUE', 'RESULT', 25, [item('REVENUE', 120000, 150000, 200000, 'MONTH_TO_DATE')], 20)] });
const MONTHS = [['2026-11-01', '2026-11-30', 70.29, 'GOOD', 2], ['2026-10-01', '2026-10-31', 42, 'NEEDS_IMPROVEMENT', 1], ['2026-09-01', '2026-09-30', 20, 'NOT_ENOUGH_DATA', 1]];
const past = (rows) => rows.map(([from, to, s, rating, version], i) => ({ id: `r${i}`, from, to, version, correctedAt: version > 1 ? '2026-12-05T06:00:00Z' : null, salesRole: 'BUSINESS_ASSOCIATE', departmentName: 'Alpha Sales', teamName: 'Team One',
  conversions: 4, verifiedRevenue: 150000, ...score(s, rating, 85, 30, 35, 29.75, 50) }));
let state = { calls: [], mode: 'ok' };
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname.replace('/api/v1', ''), q = Object.fromEntries(u.searchParams);
  state.calls.push({ path: p, q });
  if (p === '/sales-performance/me/history') {
    if (state.mode === 'stage2') return ok(res, null);
    const items = q.kind === 'MONTH' && state.mode !== 'new' ? past(MONTHS) : [];
    return ok(res, { employee: { id: 'u1', name: 'Asha One' }, kind: q.kind, page: 1, pageSize: 12, total: items.length, items });
  }
  if (p !== '/sales-performance/me') return fail(res, 404, 'NOT_FOUND', 'no fake');
  if (state.mode === 'notready') return fail(res, 422, 'VALIDATION_ERROR', 'The Sales performance score is not set up in the database yet. Ask the administrator to run the pending migrations.');
  if (state.mode === 'none') return ok(res, { evaluated: false, period: { kind: q.kind, from: TODAY, to: TODAY, until: TODAY, complete: false, timezone: 'Asia/Kolkata' }, employee: { id: 'u1', name: 'Asha One' } });
  if (state.mode === 'error' && q.kind === 'MONTH') return fail(res, 500, 'INTERNAL', 'The report could not be read.');
  if (q.kind === 'CUSTOM') return ok(res, report('CUSTOM', q.from, q.to));
  if (q.kind === 'DAY') return ok(res, DAY);
  if (q.kind === 'WEEK') return ok(res, report('WEEK', '2026-12-21', '2026-12-27', score(88, 'EXCELLENT', 100, 40, 50, 48, 50)));
  if (q.day === '2026-11-01') return ok(res, report('MONTH', '2026-11-01', '2026-11-30', { ...score(70.29, 'GOOD', 85, 30, 35, 29.75, 50), report: { id: 'r0', version: 2, current: true, createdAt: '2026-12-05T06:00:00Z', correction: { reason: 'A payment was entered twice', at: '2026-12-05T06:00:00Z', by: 'Head One' } } }));
  return ok(res, report('MONTH', '2026-12-01', '2026-12-31'));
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
    const open = async (mode = 'ok') => { state = { calls: [], mode }; await page.goto(base); await page.evaluate(() => window.mountMine()); await page.getByTestId('after').waitFor(); };
    const text = id => page.getByTestId(id).innerText();
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${label}-${name}.png`), fullPage: true }); };

    await open(); await page.getByTestId('score').waitFor(); await page.getByTestId('trend').waitFor(); await page.waitForFunction(() => /88/.test(document.querySelector('[data-testid=now-WEEK]').innerText));
    check(/75\.29\s*\/ 100/.test(await text('score')) && /Excellent/.test(await text('score')) && /29 of 35 points/.test(await text('score')) && /35 of 50 points/.test(await text('score')), `${label}: the score, its rating, activity and result`, await text('score'));
    check(/85 of 100 points that apply/.test(await text('coverage')) && /scaled to 100/.test(await text('coverage')), `${label}: how much of the score applies`, await text('coverage'));
    check(/5 points better \(\+7\.1%\) than\s+November 2026/.test(await text('change')), `${label}: compared with the month before`, await text('change'));
    check(/Not enough data/.test(await text('now-DAY')) && /Excellent/.test(await text('now-WEEK')) && /75\.29/.test(await text('now-MONTH')), `${label}: today, this week and this month at a glance`);
    check(await text('period') === 'December 2026' && /until 23 Dec 2026/.test(await text('state')), `${label}: the month in India, and until when it counts`, await text('period'));
    // no request names a person; each period is read once
    check(state.calls.every(c => Object.keys(c.q).every(k => ['kind', 'day', 'from', 'to', 'page', 'pageSize'].includes(k))) && state.calls.length === 4, `${label}: four requests, none names a person`, state.calls);
    // target against achievement
    const line = await text('item-LEADS_CONTACTED');
    check(/48 of 40/.test(line) && /120%/.test(line) && /Target reached/.test(line) && /52 for the whole month/.test(line), `${label}: the target until today, the achievement above 100%, and the whole month`, line);
    check(await page.getByTestId('item-LEADS_CONTACTED').getByRole('progressbar').getAttribute('aria-valuenow') === '100', `${label}: the bar stops at 100`);
    check(/₹1,20,000 of ₹1,50,000/.test((await text('item-REVENUE')).replace(/\s+/g, ' ')), `${label}: revenue in rupees`, await text('item-REVENUE'));
    const demos = await text('category-DEMOS');
    check(/Not counted/.test(demos) && /No target is set for it\. It is left out of the score\./.test(demos) && /6/.test(demos) && await page.getByTestId('category-DEMOS').getByRole('progressbar').count() === 0, `${label}: a part without a target says so, and still shows what was done`, demos);
    check(await page.getByTestId('category-PITCHES').getByRole('progressbar').count() === 2, `${label}: pitches and quotations are two targets of one part`);
    // follow-ups, funnel, money
    check(/6$/.test(await text('pending')) && /4$/.test(await text('overdue')), `${label}: pending and overdue follow-ups`);
    const funnel = (await text('funnel')).replace(/\s+/g, ' ');
    check(/Leads worked on 60 Contacted 48 Pitched 18 Demo completed 6 Quotation sent 10 Customer won 3/.test(funnel), `${label}: the funnel`, funnel);
    const cash = (await text('money')).replace(/\s+/g, ' ');
    check(['₹9,00,000', '₹4,00,000', '₹2,50,000', '₹1,30,000', '₹10,000', '₹1,20,000'].every(x => cash.includes(x)), `${label}: quoted, sent, verified, collected, reversed and net are six numbers`, cash);
    // the period before
    const row = async name => (await page.getByTestId('comparison').locator('tr', { hasText: name }).innerText()).replace(/\s+/g, ' ');
    check(/48 40 \+8/.test(await row('Leads contacted')) && /4 1 \+3/.test(await row('Follow-ups overdue')) && /210 – –/.test(await row('Calls attempted')), `${label}: this month beside the last; what is not known is not zero`, await row('Calls attempted'));
    check(/text-rose/.test(await page.getByTestId('comparison').locator('tr', { hasText: 'Follow-ups overdue' }).locator('td').last().getAttribute('class')), `${label}: more overdue follow-ups are not good news`);
    check(/not over yet/.test(await page.getByRole('region', { name: 'Compared with the period before' }).innerText()), `${label}: it says that a running month stands beside a whole one`);
    // the chart
    const cols = page.getByTestId('trend').getByRole('button');
    check(await cols.count() === 3 && /September 2026: 20 of 100, Not enough data/.test(await cols.first().getAttribute('aria-label')) && /November 2026: 70\.29 of 100, Good/.test(await cols.last().getAttribute('aria-label')), `${label}: the stored months, the oldest first`);
    check(await cols.last().evaluate(b => { const r = b.firstElementChild.getBoundingClientRect(), h = b.getBoundingClientRect(); return Math.abs(r.height / h.height - 0.7029) < 0.02 && r.width <= 24; }), `${label}: a column is as high as its score`);
    await page.getByText('Show as a table').click();
    check(/November 2026 \(corrected\)/.test(await text('history')) && /₹1,50,000/.test(await text('history')), `${label}: the same as a table`);
    check(await wide() <= 0, `${label}: the page does not scroll sideways`, await wide());
    await shot('month');
    await cols.last().click(); await page.getByTestId('corrected').waitFor();
    check(await text('period') === 'November 2026' && /corrected on 5 Dec 2026 by Head One: A payment was entered twice/.test(await text('corrected')) && /over/.test(await text('state')), `${label}: a column opens its report; a correction says who, when and why`, await text('corrected'));
    check(!/not over yet/.test(await page.getByRole('region', { name: 'Compared with the period before' }).innerText()), `${label}: a month that is over needs no such warning`);
    await page.getByRole('button', { name: 'The month after' }).click();
    check(await text('period') === 'December 2026' && await page.getByRole('button', { name: 'The month after' }).isDisabled(), `${label}: forward to the running month and no further`);
    // the day: parts measured against the month, and what cannot be read
    await page.getByTestId('now-DAY').click(); await page.getByTestId('category-LEAD_CONTACT').getByText('Not counted').waitFor();
    check(await text('period') === 'Wed, 23 Dec, 2026' || /23 Dec 2026/.test(await text('period')), `${label}: the day`, await text('period'));
    check(/could not be read from Crocodial/.test(await text('category-LEAD_CONTACT')) && /No follow-up was due/.test(await text('category-FOLLOW_UPS')) && /month so far/.test(await text('item-REVENUE')), `${label}: calls that cannot be read, nothing due, and revenue against the month`);
    check(/Below 50 points there is no rating/.test(await text('coverage')) && /Nothing in it applies/.test(await text('score')) && await page.getByTestId('change').count() === 0, `${label}: too little for a rating, and nothing to compare with`, await text('coverage'));
    check(/first day is over/.test(await text('trend-empty')), `${label}: no stored days yet`);
    await shot('day');
    // other dates
    let n = state.calls.length;
    await page.getByRole('button', { name: /Other dates/ }).click();
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    check(/Choose both dates/.test(await page.getByRole('form').getByRole('alert').innerText()), `${label}: both dates are needed`);
    await page.getByLabel('First day').fill('2026-08-01'); await page.getByLabel('Last day').fill('2026-12-20'); await page.getByRole('button', { name: 'Show', exact: true }).click();
    check(/At most 93 days/.test(await page.getByRole('form').getByRole('alert').innerText()) && state.calls.length === n, `${label}: too long is refused in the form, nothing is sent`);
    await page.getByLabel('First day').fill('2026-12-01'); await page.getByRole('button', { name: 'Show', exact: true }).click(); await page.waitForFunction(() => /1 Dec 2026 – 20 Dec 2026/.test(document.querySelector('[data-testid=period]').innerText)); await page.getByTestId('score').waitFor();
    check(state.calls.some(c => c.q.kind === 'CUSTOM' && c.q.from === '2026-12-01' && c.q.to === '2026-12-20'), `${label}: the chosen dates are shown`);
    n = state.calls.length;
    await page.getByRole('button', { name: 'Refresh' }).click(); await page.getByTestId('score').waitFor(); await page.getByTestId('trend').waitFor();
    check(state.calls.length === n + 5, `${label}: Refresh reads everything again`, state.calls.length - n);

    // when there is nothing to show
    await open('new'); await page.getByTestId('trend-empty').waitFor(); check(/first month is over/.test(await text('trend-empty')), `${label}: no history yet`);
    await open('stage2'); await page.getByTestId('trend-off').waitFor(); check(await page.getByTestId('score').count() === 1, `${label}: without stored reports the score is there all the same`);
    await open('notready'); await page.getByRole('alert').waitFor(); check(/not set up in the database yet/.test(await page.getByRole('alert').innerText()) && await page.getByTestId('score').count() === 0, `${label}: before the migrations: it says so`);
    await open('none'); await page.getByTestId('not-evaluated').waitFor(); check(await page.getByTestId('score').count() === 0, `${label}: a role without a score`);
    await open('error'); await page.getByRole('alert').waitFor(); check(/could not be read/.test(await page.getByRole('alert').innerText()) && /88/.test(await text('now-WEEK')), `${label}: one period fails, the others are there`);
    state.mode = 'ok'; await page.getByRole('button', { name: 'Retry' }).click(); await page.getByTestId('score').waitFor(); check(/75\.29/.test(await text('score')), `${label}: and can be tried again`);

    // a Sales role without a dashboard
    const pending = async role => { state = { calls: [], mode: 'ok' }; await page.goto(base); await page.evaluate(r => window.mountPending(r), role); await page.getByTestId('after').waitFor(); };
    await pending('BUSINESS_PARTNER'); await page.getByTestId('score').waitFor();
    check(/Business Partner dashboard is not set up yet/.test(await page.getByRole('status').first().innerText()) && await page.getByRole('button', { name: 'Sign out' }).count() === 1 && await wide() <= 0, `${label}: a Business Partner finds their score on their page`);
    await shot('partner');
    await pending('INFLUENCER');
    check(/Influencer dashboard is not set up yet/.test(await page.locator('body').innerText()) && await page.getByTestId('my-sales-performance').count() === 0 && state.calls.length === 0, `${label}: an Influencer, who is not evaluated, sees the notice only`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== ${passed} MY PERFORMANCE BROWSER CHECKS PASSED ===`);
} catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); srv.close(); }
