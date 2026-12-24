// Browser test of the Sales Motivation section of the Notification Center (20270609000200): nothing for a person who is not eligible or when the system is off
// or the migration is not run, the points cards, the progress cards (with and without a target), the notices with their filters, reading one and reading all,
// paging, the points history with a reversal, and a server error. Desktop and phone width. The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the sales motivation browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const notifStub = path.resolve('supabase/tests/ui/sales_motivation_notifications_stub.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/sales_motivation_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub }));
    b.onResolve({ filter: /context\/NotificationContext$/ }, () => ({ path: notifStub }));
  } }]
});
const bundle = built.outputFiles[0].text;

const ME = {
  eligible: true, enabled: true, role: 'BUSINESS_ASSOCIATE', day: '2026-12-23',
  points: { today: 35, week: 60, month: 120, total: 480 },
  unread: { all: 3, achievements: 2, targets: 1, reminders: 0 },
  progress: [
    { metric: 'DEMOS_COMPLETED', label: 'Demos completed', period: 'TODAY', current: 2, target: 4, percent: 50 },
    { metric: 'FOLLOW_UPS', label: 'Follow-ups done', period: 'TODAY', current: 1, target: null, percent: null },
    { metric: 'REVENUE', label: 'Revenue won', period: 'MONTH', current: 125000, target: 100000, percent: 125 }
  ]
};
const mk = (i, category, title, points, read) => ({ id: `n${i}`, kind: 'X', category, metric: null, title, body: `${title} body`, points, day: '2026-12-23', quiet: false, readAt: read ? '2026-12-23T10:00:00Z' : null, createdAt: `2026-12-23T${String(11 - i).padStart(2, '0')}:00:00Z` });
const fresh = () => ({
  calls: [], mode: 'ok',
  notices: [mk(1, 'ACHIEVEMENT', 'Demo goal achieved', 30, false), mk(2, 'ACHIEVEMENT', 'Demo completed', 5, false), mk(3, 'TARGET', 'Almost there', 0, false),
            mk(4, 'REMINDER', 'Follow-ups pending', 0, true), mk(5, 'ACHIEVEMENT', 'Qualified lead', 5, true), mk(6, 'TARGET', 'Great start', 0, true), mk(7, 'REMINDER', 'Evening reminder', 0, true)]
});
let state = fresh();
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(u.searchParams);
  state.calls.push({ method: req.method, path: p, q });
  if (p === '/sales-motivation/me') {
    if (state.mode === 'off') return ok(res, { eligible: true, enabled: false, role: 'BUSINESS_ASSOCIATE' });
    if (state.mode === 'ineligible') return ok(res, { eligible: false, enabled: true, role: null });
    if (state.mode === 'old') return ok(res, { eligible: false, enabled: false, role: null });
    if (state.mode === 'me-error') return fail(res, 500, 'INTERNAL', 'x');
    const unread = state.notices.filter(n => !n.readAt);
    return ok(res, { ...ME, unread: { all: unread.length, achievements: unread.filter(n => n.category === 'ACHIEVEMENT').length, targets: unread.filter(n => n.category === 'TARGET').length, reminders: unread.filter(n => n.category === 'REMINDER').length } });
  }
  if (p === '/sales-motivation/me/notices' && req.method === 'GET') {
    if (state.mode === 'error') return fail(res, 500, 'INTERNAL', 'The notifications could not be read.');
    const f = q.filter ?? 'ALL';
    const all = state.notices.filter(n => f === 'ALL' || (f === 'UNREAD' ? !n.readAt : n.category === f));
    const page = Number(q.page ?? 1), size = Number(q.pageSize ?? 10);
    return ok(res, { items: all.slice((page - 1) * size, page * size), total: all.length, page, pageSize: size });
  }
  if (p === '/sales-motivation/me/notices/read-all' && req.method === 'POST') { const n = state.notices.filter(x => !x.readAt).length; state.notices.forEach(x => { x.readAt ??= 'now'; }); return ok(res, { updated: n }); }
  const m = p.match(/^\/sales-motivation\/me\/notices\/([^/]+)\/read$/);
  if (m && req.method === 'PATCH') { const n = state.notices.find(x => x.id === m[1]); if (!n) return fail(res, 404, 'NOT_FOUND', 'Notification not found.'); const was = !n.readAt; n.readAt ??= 'now'; return ok(res, { updated: was ? 1 : 0 }); }
  if (p === '/sales-motivation/me/points') {
    const rows = [
      { id: 'p3', day: '2026-12-23', points: -5, reason: 'The demo was cancelled', rule: 'DEMO_COMPLETED', ruleName: 'Complete a demo', reversal: true, createdAt: '2026-12-23T09:00:00Z' },
      { id: 'p2', day: '2026-12-23', points: 30, reason: 'Customer conversion', rule: 'CONVERSION', ruleName: 'Customer conversion', reversal: false, createdAt: '2026-12-23T08:00:00Z' },
      { id: 'p1', day: '2026-12-22', points: 5, reason: 'Demo completed', rule: 'DEMO_COMPLETED', ruleName: 'Complete a demo', reversal: false, createdAt: '2026-12-22T08:00:00Z' }
    ];
    const page = Number(q.page ?? 1), size = Number(q.pageSize ?? 10);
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
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const open = async () => { await page.goto(base); await page.evaluate(() => window.mountMotivation()); await page.getByTestId('after').waitFor(); };
    const section = () => page.getByTestId('sales-motivation');
    const tab = name => page.getByRole('tab', { name });
    const titles = async () => page.getByRole('list', { name: 'Motivation notifications' }).getByRole('button').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));

    // nothing for the ones it is not for
    for (const mode of ['ineligible', 'off', 'old', 'me-error']) {
      state = fresh(); state.mode = mode;
      await open(); await page.waitForTimeout(300);
      check(await section().count() === 0, `${label}: nothing is shown (${mode})`);
      check(state.calls.every(c => c.path === '/sales-motivation/me'), `${label}: and no other call is made (${mode})`, state.calls);
    }

    state = fresh();
    await open();
    await section().waitFor();
    check(await page.getByTestId('points-today').innerText() === '35' && await page.getByTestId('points-this-week').innerText() === '60'
          && await page.getByTestId('points-this-month').innerText() === '120' && await page.getByTestId('points-total').innerText() === '480', `${label}: the points: today, this week, this month and in total`);
    check(/not salary, wallet or incentive money/.test(await section().innerText()), `${label}: it says points are recognition, not money`);
    const prog = await page.getByTestId('motivation-progress').innerText();
    check(/Demos completed/.test(prog) && /2\s*\/\s*4/.test(prog) && /Follow-ups done/.test(prog) && /No target set/.test(prog) && /1,25,000/.test(prog), `${label}: progress with its targets; a metric with no target says so`, prog);
    check(await page.getByRole('progressbar', { name: /Demos completed: 50% of the target/ }).getAttribute('aria-valuenow') === '50'
          && await page.getByRole('progressbar', { name: /Revenue won/ }).getAttribute('aria-valuenow') === '100'
          && await page.getByRole('progressbar').count() === 2, `${label}: a bar for each target (capped at 100%), none without a target`);
    await page.getByRole('list', { name: 'Motivation notifications' }).waitFor();
    check((await titles()).length === 5 && (await titles())[0] === 'Unread: Demo goal achieved', `${label}: the notices, newest first, five to a page`, await titles());
    check(/\+30 points/.test(await page.getByRole('list', { name: 'Motivation notifications' }).innerText()) && /Achievement/.test(await page.getByTestId('motivation-kind').first().innerText()), `${label}: points and kind on a notice`);

    // filters
    await tab(/^Achievements/).click(); await page.waitForFunction(() => document.querySelectorAll('[aria-label="Motivation notifications"] li').length === 3);
    check((await titles()).every(t => /Demo goal achieved|Demo completed|Qualified lead/.test(t)) && state.calls.at(-1).q.filter === 'ACHIEVEMENT', `${label}: Achievements`, await titles());
    await tab(/^Targets/).click(); await page.waitForFunction(() => document.querySelectorAll('[aria-label="Motivation notifications"] li').length === 2);
    check(state.calls.at(-1).q.filter === 'TARGET', `${label}: Targets`);
    await tab(/^Reminders/).click(); await page.waitForFunction(() => document.querySelectorAll('[aria-label="Motivation notifications"] li').length === 2);
    check(state.calls.at(-1).q.filter === 'REMINDER', `${label}: Reminders`);
    await tab(/^Unread/).click(); await page.waitForFunction(() => document.querySelectorAll('[aria-label="Motivation notifications"] li').length === 3);
    check(await tab(/^Unread \(3\)/).count() === 1, `${label}: the unread tab carries the count`);
    // reading one
    await page.getByRole('button', { name: 'Unread: Almost there' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Motivation notifications"] li').length === 3);
    check(state.calls.some(c => c.method === 'PATCH' && c.path === '/sales-motivation/me/notices/n3/read'), `${label}: clicking an unread notice marks it read`);
    await page.getByRole('tab', { name: /^Unread \(2\)/ }).waitFor();
    check(await page.getByRole('tab', { name: /^Unread \(2\)/ }).count() === 1, `${label}: the unread count goes down`);
    // read all
    await page.getByRole('button', { name: /Mark motivation notices read/ }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('Mark motivation notices read'));
    check(state.calls.some(c => c.method === 'POST' && c.path === '/sales-motivation/me/notices/read-all') && state.notices.every(n => n.readAt), `${label}: mark all read`);
    check(await page.getByText('No unread motivation notifications').count() === 1, `${label}: an empty unread list says so`);
    // paging
    await tab(/^All/).click(); await page.getByRole('list', { name: 'Motivation notifications' }).waitFor();
    await page.getByRole('button', { name: /next/i }).first().click();
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Motivation notifications"] li').length === 2);
    check(state.calls.at(-1).q.page === '2' && state.calls.at(-1).q.pageSize === '5', `${label}: the next page is asked from the server`);

    // the points history
    await page.getByRole('button', { name: /Points history/ }).click();
    await page.getByRole('list', { name: 'Points history' }).waitFor();
    const hist = await page.getByTestId('points-history').innerText();
    check(/Reversed: Complete a demo/.test(hist) && /-5/.test(hist) && /\+30/.test(hist) && /The demo was cancelled/.test(hist), `${label}: the points history, with a reversal`, hist);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);

    await ctx.close();
  }
  // an error in the notice list is shown, the rest stays
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  state = fresh(); state.mode = 'error';
  await page.goto(base); await page.evaluate(() => window.mountMotivation());
  await page.getByRole('alert').waitFor();
  check(/could not be read/.test(await page.getByRole('alert').innerText()) && await page.getByTestId('points-total').innerText() === '480', 'an error reading the notices is shown and the points stay');
  await ctx.close();
  console.log(`=== ${passed} SALES MOTIVATION BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
