// Browser test of the Managing Director's Sales performance settings (stage 3): the targets of a role for everybody and for one department, how many points can
// count, the weights (live total, 100 or nothing is sent), the rating limits, the history, a refusal by the server, an error with a retry, and anybody but the
// Managing Director. Desktop and phone width. The API is a fake that follows the database functions of migration 20270618000100. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Sales performance settings browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/sales_performance_settings_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const D1 = '11111111-1111-4111-8111-111111111111', D2 = '22222222-2222-4222-8222-222222222222';
const target = (id, salesRole, metric, departmentId, daily, weekly, monthly, extra = {}) => ({ id, salesRole, metric, departmentId, departmentName: departmentId === D1 ? 'Alpha Sales' : departmentId === D2 ? 'Beta Sales' : null, daily, weekly, monthly, effectiveFrom: '2026-12-01', effectiveTo: null, setBy: 'MD One', ...extra });
const fresh = () => ({ calls: [], mode: 'ok',
  policy: { id: 'p1', weights: { leadContact: 15, followUps: 10, demos: 15, pitches: 10, conversions: 25, revenue: 25 }, ratings: { outstanding: 90, excellent: 75, good: 60, needsImprovement: 40 }, minCoverage: 50, effectiveFrom: '2000-01-01', effectiveTo: null, setBy: null },
  policyHistory: [], targets: [target('t1', 'BUSINESS_ASSOCIATE', 'REVENUE', null, null, null, 200000), target('t2', 'BUSINESS_ASSOCIATE', 'CONVERSIONS', null, null, 2, 8)],
  ended: [target('t0', 'BUSINESS_ASSOCIATE', 'REVENUE', D1, null, null, 150000, { effectiveFrom: '2026-10-01', effectiveTo: '2026-11-30' })] });
let state = fresh();
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
const body = req => new Promise(r => { let s = ''; req.on('data', c => { s += c; }); req.on('end', () => r(s ? JSON.parse(s) : {})); });
const view = history => ({ policy: state.policy, policyHistory: history ? state.policyHistory : [], targets: history ? [...state.targets, ...state.ended] : state.targets, departments: [{ id: D1, name: 'Alpha Sales' }, { id: D2, name: 'Beta Sales' }] });
async function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(u.searchParams);
  const b = ['POST', 'PATCH'].includes(req.method) ? await body(req) : null;
  state.calls.push({ method: req.method, path: p, q, body: b });
  if (state.mode === 'forbidden') return fail(res, 403, 'FORBIDDEN', 'Only the Managing Director can see or change the Sales performance settings.');
  if (state.mode === 'error') return fail(res, 500, 'INTERNAL', 'The settings could not be read.');
  if (p === '/sales-performance/settings' && req.method === 'GET') return ok(res, view(q.history === 'true'));
  if (p === '/sales-performance/settings' && req.method === 'PATCH') {
    if (state.mode === 'refuse') return fail(res, 422, 'VALIDATION_ERROR', 'The database refused these weights.');
    state.policyHistory.unshift({ ...state.policy, effectiveTo: '2026-12-23' });
    state.policy = { ...state.policy, id: 'p2', ...b, effectiveFrom: '2026-12-24', setBy: 'MD One' }; return ok(res, view(false));
  }
  if (p === '/sales-performance/targets' && req.method === 'POST') {
    state.targets = state.targets.filter(t => !(t.salesRole === b.salesRole && t.metric === b.metric && t.departmentId === b.departmentId));
    state.targets.push(target(`n${state.calls.length}`, b.salesRole, b.metric, b.departmentId, b.daily, b.weekly, b.monthly)); return ok(res, view(false));
  }
  const m = p.match(/^\/sales-performance\/targets\/([^/]+)\/end$/);
  if (m && req.method === 'POST') { state.targets = state.targets.filter(t => t.id !== m[1]); return ok(res, view(false)); }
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
    const open = async () => { await page.goto(base); await page.evaluate(() => window.mountSettings()); await page.getByTestId('after').waitFor(); };
    const field = name => page.getByRole('spinbutton', { name, exact: true });
    const lastWrite = () => state.calls.filter(c => c.method !== 'GET').at(-1);
    const writes = () => state.calls.filter(c => c.method !== 'GET').length;
    const count = () => page.getByTestId('points-that-count').innerText();
    const says = text => page.waitForFunction(x => document.body.innerText.includes(x), text);

    state = fresh();
    await open(); await field('Leads contacted per day').waitFor();
    // targets
    check(/Up to 25 of 100 points can count for a Telecaller\./.test(await count()) && /Below 50 points there is no rating/.test(await count()), `${label}: a Telecaller without targets: lead contact (by calls) and follow-ups only, and no rating`, await count());
    await page.getByLabel('Sales role').selectOption('BUSINESS_ASSOCIATE');
    check(await field('Verified revenue (₹) per month').inputValue() === '200000' && await field('Customers won per week').inputValue() === '2' && await field('Customers won per month').inputValue() === '8' && await field('Demos completed per month').inputValue() === '', `${label}: the targets of the chosen role are shown, an empty field where there is none`);
    check(/Up to 60 of 100/.test(await count()) && /Without a target: Lead contact, Demos, Pitches and quotations\./.test(await count()) && !/no rating/.test(await count()), `${label}: how many points can count, and what is missing`, await count());
    await field('Quotations sent per week').fill('9'); await field('Follow-ups weight').fill('11');
    await field('Demos completed per day').fill('2'); await field('Demos completed per month').fill('40');
    await page.getByRole('button', { name: 'Save Demos completed' }).click(); await says('Business Associate: Demos completed saved.');
    check(JSON.stringify(lastWrite().body) === JSON.stringify({ salesRole: 'BUSINESS_ASSOCIATE', metric: 'DEMOS_COMPLETED', departmentId: null, daily: 2, weekly: null, monthly: 40 }), `${label}: a target is saved for the role, an empty period as "no number"`, lastWrite());
    check(/Up to 75 of 100/.test(await count()), `${label}: the points that can count follow at once`, await count());
    check(await field('Quotations sent per week').inputValue() === '9' && await field('Follow-ups weight').inputValue() === '11', `${label}: numbers typed in another row or in the weights are still there after a save`);
    await page.getByRole('button', { name: 'Undo changes' }).click();
    // one department
    await page.getByLabel('Department').selectOption({ label: 'Beta Sales' });
    check(await field('Verified revenue (₹) per month').inputValue() === '' && await field('Verified revenue (₹) per month').getAttribute('placeholder') === '2,00,000' && /Follows the target of all departments/.test(await page.getByTestId('performance-target-REVENUE').innerText())
      && await page.getByRole('button', { name: 'Remove Verified revenue (₹)' }).count() === 0, `${label}: a department without its own number shows the general one, and has nothing to remove`);
    check(/Up to 75 of 100 points can count for a Business Associate in Beta Sales/.test(await count()), `${label}: and it counts for the department`, await count());
    await field('Verified revenue (₹) per month').fill('500000');
    await page.getByRole('button', { name: 'Save Verified revenue (₹)' }).click(); await says('Business Associate, Beta Sales: Verified revenue (₹) saved.');
    check(lastWrite().body.departmentId === D2 && lastWrite().body.monthly === 500000 && state.targets.some(t => t.id === 't1'), `${label}: a department's number is saved for that department only`, lastWrite());
    await page.getByRole('button', { name: 'Remove Verified revenue (₹)' }).click();
    check(/Beta Sales will follow the target of all departments/.test(await page.getByRole('alertdialog').innerText()), `${label}: removing it says what counts then`);
    const removed = state.targets.find(t => t.departmentId === D2).id;
    await page.getByRole('button', { name: 'Remove', exact: true }).click(); await says('Target removed.');
    check(lastWrite().path === `/sales-performance/targets/${removed}/end`, `${label}: the department's target is ended, not the general one`, lastWrite());
    let n = writes();
    await page.getByRole('button', { name: 'Save Leads pitched' }).click(); await says('Enter a daily, a weekly or a monthly target.');
    await field('Leads pitched per day').fill('1.5'); await page.getByRole('button', { name: 'Save Leads pitched' }).click(); await says('A target is a whole number.');
    await field('Leads pitched per day').fill('0'); await page.getByRole('button', { name: 'Save Leads pitched' }).click(); await says('A target is at least 1.');
    check(writes() === n, `${label}: an empty, a broken or a zero target is refused in the form, nothing is sent`);

    // weights and ratings
    const save = page.getByRole('button', { name: 'Save weights and ratings' });
    check(/Together: 100 of 100/.test(await page.getByTestId('weights-total').innerText()) && /values the system started with/.test(await page.getByRole('region', { name: 'Weights and ratings' }).innerText()), `${label}: the weights in force`);
    await field('Demos weight').fill('20');
    check(/Together: 105 of 100\. The six weights must add up to 100/.test(await page.getByTestId('weights-total').innerText()) && await save.isDisabled(), `${label}: a total that is not 100 is shown at once and cannot be saved`);
    await page.getByRole('button', { name: 'Undo changes' }).click();
    check(await field('Demos weight').inputValue() === '15' && await save.isEnabled(), `${label}: the change can be undone`);
    await field('Good from').fill('80'); await save.click(); await says('Each rating limit must be lower than the one above it');
    check(writes() === n, `${label}: rating limits in the wrong order are not sent`);
    await field('Good from').fill('65'); await field('Demos weight').fill('17.5'); await field('Pitches and quotations weight').fill('7.5');
    await save.click();
    check(/current week and month are rated with them/.test(await page.getByRole('dialog').innerText()), `${label}: before saving it says from when the change counts`);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    check(writes() === n, `${label}: cancelled: nothing is sent`);
    state.mode = 'refuse'; await save.click(); await page.getByRole('button', { name: 'Change', exact: true }).click(); await says('The database refused these weights.');
    check(await field('Demos weight').inputValue() === '17.5', `${label}: a refusal shows the server's words and keeps what was typed`);
    state.mode = 'ok'; await page.getByRole('button', { name: 'Show history' }).click();
    check(await (async () => { await says('None yet. The weights have not been changed.'); return true; })(), `${label}: the history says when there is none`);
    check(/1 Oct 2026 to 30 Nov 2026: Business Associate, Alpha Sales, Verified revenue \(₹\): 1,50,000 per month\. Set by MD One/.test(await page.getByRole('region', { name: 'History' }).innerText()), `${label}: an ended target with its dates and who set it`, await page.getByRole('region', { name: 'History' }).innerText());
    await save.click(); await page.getByRole('button', { name: 'Change', exact: true }).click(); await says('Weights and rating limits saved.');
    const w = lastWrite().body;
    check(lastWrite().method === 'PATCH' && w.weights.demos === 17.5 && w.weights.pitches === 7.5 && w.weights.revenue === 25 && w.ratings.good === 65 && w.minCoverage === 50 && Object.keys(w).length === 3, `${label}: the weights and limits are saved together`, w);
    await says('Demos 15, Pitches and quotations 10');
    check(/In force since 24 Dec 2026, set by MD One/.test(await page.getByRole('region', { name: 'Weights and ratings' }).innerText()), `${label}: the old ones move to the history, the new ones say who set them`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the page does not scroll sideways`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sales_performance_${label}.png`, fullPage: true });

    // an error, and anybody but the Managing Director
    state = fresh(); state.mode = 'error';
    await open(); await page.getByRole('alert').waitFor(); state.mode = 'ok';
    await page.getByRole('button', { name: /retry|try again/i }).click(); await field('Leads contacted per day').waitFor();
    check(true, `${label}: after an error it can be tried again`);
    state = fresh(); state.mode = 'forbidden';
    await open(); await page.getByRole('alert').waitFor();
    check(/Only the Managing Director/.test(await page.getByRole('alert').innerText()) && await page.getByRole('spinbutton').count() === 0 && await page.getByRole('button', { name: /retry|try again/i }).count() === 0, `${label}: anybody else is told it is the Managing Director's, and sees no number`);
    await ctx.close();
  }
  console.log(`=== ${passed} SALES PERFORMANCE SETTINGS BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
