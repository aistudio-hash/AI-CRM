// Browser test of AI Studio's workload card (Phase 4c, 20270414001100): the people the reader may see with their load, open work, capacity and
// next deadlines; the window; the Managing Director's hours of a day; nothing before the migration; an error with a way to try again; at desktop
// and phone width. The API is a fake: whom the reader sees and every number are the database's (supabase/tests/ai_studio_workload_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the workload browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_workload_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
let mode = 'md'; // md | member | none | error
let hoursPerDay = 7;
const saves = [];
const queries = [];
const person = over => ({
  id: '11111111-1111-4111-8111-111111111111', name: 'Asha Rao', role: 'TEAM_MEMBER', self: false, team: "Ravi's team",
  open: 4, stages: { ASSIGNED: 3, IN_DEVELOPMENT: 1 }, overdue: 1, onHold: 0, blocked: 1, undated: 1, remainingHours: 30,
  dueInWindow: 3, unestimated: 0, estimatedShare: 100, effortHours: 80, effortHighHours: 80, workingDays: 10, leaveDays: 0.5, capacityHours: 66.5,
  load: 'OVER', nextDeadlines: [
    { id: 'a1', taskKey: 'CRM-0007', title: 'Fix the invoice export', dueDate: '2026-12-03', devStage: 'IN_DEVELOPMENT', overdue: true },
    { id: 'a2', taskKey: 'CRM-0009', title: 'Login screen', dueDate: '2026-12-10', devStage: 'ASSIGNED', overdue: false }
  ], ...over
});
const capacity = (from, to) => ({
  from: from ?? '2026-12-07', to: to ?? '2026-12-20', hoursPerDay, canEditSettings: mode === 'md',
  people: mode === 'member'
    ? [person({ id: '2', name: 'Kiran', self: true, load: 'UNKNOWN', estimatedShare: 50, dueInWindow: 2, unestimated: 1, effortHours: 4, effortHighHours: 8, nextDeadlines: [] })]
    : [person({ id: '3', name: 'Ravi', role: 'TEAM_HEAD', team: null, load: 'NONE', dueInWindow: 0, open: 0, overdue: 0, blocked: 0, undated: 0, effortHours: 0, effortHighHours: 0, nextDeadlines: [] }),
       person(),
       person({ id: '4', name: 'Meera', load: 'MAYBE_OVER', overdue: 0, blocked: 0, undated: 0, unestimated: 1, effortHours: 60, effortHighHours: 80, nextDeadlines: [] }),
       person({ id: '5', name: 'Dev', load: 'OK', overdue: 0, blocked: 0, undated: 0, effortHours: 20, effortHighHours: 20, nextDeadlines: [] })]
});
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/v1/ai-studio/workload')) return send(404, { success: false, error: { code: 'NOT_FOUND', message: 'no fake' } });
  if (mode === 'error') return send(500, { success: false, error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
  if (req.method === 'PATCH') {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      saves.push({ path: url.pathname, body });
      hoursPerDay = body.hoursPerDay;
      send(200, { success: true, data: { hoursPerDay } });
    });
    return;
  }
  queries.push(Object.fromEntries(url.searchParams));
  send(200, { success: true, data: mode === 'none' ? null : capacity(url.searchParams.get('from'), url.searchParams.get('to')) });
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
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    // ---- before the migration (or a reader the database refuses an answer to): no card
    mode = 'none';
    await page.goto(base);
    await page.evaluate(() => window.mountWorkload());
    await page.waitForTimeout(400);
    check(await page.getByText('Workload and capacity').count() === 0, `${label}: nothing is shown before the migration`);

    // ---- the Managing Director: everyone, the load in words, the hours of a day
    mode = 'md';
    hoursPerDay = 7;
    queries.length = 0;
    saves.length = 0;
    await page.goto(base);
    await page.evaluate(() => window.mountWorkload());
    await page.getByTestId('workload-card').waitFor();
    check(queries.length >= 1 && days(queries[0].from, queries[0].to) === 13 && /^\d{4}-\d{2}-\d{2}$/.test(queries[0].from), `${label}: two weeks from today by default`, queries[0]);
    check(await page.getByTestId('workload-person').count() === 4, `${label}: one row per person the database lists`);
    check(/4 people: 1 over capacity, 1 may be over\./.test(await page.getByTestId('workload-summary').innerText()), `${label}: the summary`);
    const asha = page.getByTestId('workload-person').filter({ hasText: 'Asha Rao' });
    const ashaText = await asha.innerText();
    check(await asha.getAttribute('data-load') === 'OVER' && /Over capacity/.test(ashaText) && /80 h of estimated work is due, more than the 66.5 h available/.test(ashaText),
      `${label}: over capacity, and why`, ashaText);
    check(/4 open tasks · 1 overdue · 1 blocked · 1 without a due date/.test(ashaText) && /66.5 h: 10 working days left, half a day on leave, 7 h a day/.test(ashaText),
      `${label}: the open work and the capacity with leave`, ashaText);
    check(/Ravi's team/.test(ashaText), `${label}: the member's team`);
    check(await asha.getByTestId('workload-deadline').count() === 2 && /Overdue since/.test(await asha.getByTestId('workload-deadline').first().innerText())
      && /CRM-0007/.test(ashaText), `${label}: the next deadlines, the overdue one marked`);
    check(/rose/.test(await asha.getByTestId('workload-load').getAttribute('class')), `${label}: over capacity in red`);
    const meera = await page.getByTestId('workload-person').filter({ hasText: 'Meera' }).innerText();
    check(/May be over/.test(meera) && /60 h to 80 h \(1 task without an estimate\)/.test(meera) && /could be 80 h/.test(meera), `${label}: may be over, the effort as a range`, meera);
    check(/Nothing due/.test(await page.getByTestId('workload-person').filter({ hasText: 'Ravi' }).first().innerText()), `${label}: nothing due, nothing judged`);
    // the window
    await page.getByTestId('workload-window').selectOption('4W');
    await page.waitForFunction(() => document.querySelector('[data-testid="workload-summary"]'));
    await page.waitForTimeout(300);
    const last = queries[queries.length - 1];
    check(days(last.from, last.to) === 27, `${label}: four weeks asks for 28 days`, last);
    // the hours of a working day
    const hours = page.getByLabel('Hours of a working day');
    check(await hours.inputValue() === '7' && await page.getByRole('button', { name: 'Save the hours' }).isDisabled(), `${label}: the hours shown; nothing to save yet`);
    await hours.fill('7.25');
    await page.getByRole('button', { name: 'Save the hours' }).click();
    await page.getByText('Give the hours in half hours.').waitFor();
    check(saves.length === 0, `${label}: a quarter hour is refused here first; nothing is sent`);
    await hours.fill('7.5');
    await page.getByRole('button', { name: 'Save the hours' }).click();
    await page.getByText('The hours of a working day are saved.').waitFor();
    check(saves.length === 1 && saves[0].path === '/api/v1/ai-studio/workload/settings' && JSON.stringify(saves[0].body) === '{"hoursPerDay":7.5}', `${label}: the hours are sent as a number`, saves);
    await page.waitForFunction(() => /7\.5 h a day/.test(document.querySelector('[data-testid="workload-card"]')?.textContent ?? ''));
    check(true, `${label}: the card reloads with the new hours`);
    if (label === 'phone') {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      check(wide, `${label}: nothing runs off the side of the screen`);
    }

    // ---- a Team Member: themselves, no settings
    mode = 'member';
    await page.goto(base);
    await page.evaluate(() => window.mountWorkload());
    await page.getByTestId('workload-card').waitFor();
    const me = await page.getByTestId('workload-card').innerText();
    check(await page.getByTestId('workload-person').count() === 1 && /Kiran\s*\(you\)/.test(me), `${label}: a Team Member sees themselves`, me);
    check(/Not enough estimates/.test(me) && /Only 50% of the 2 tasks due carry an estimate/.test(me), `${label}: not judged without enough estimates`, me);
    check(await page.getByTestId('workload-settings').count() === 0 && /A working day counts 7.5 hours \(set by the Managing Director\)/.test(me),
      `${label}: they read the hours of a day, and cannot change them`);

    // ---- the server's error, with a way to try again
    mode = 'error';
    await page.goto(base);
    await page.evaluate(() => window.mountWorkload());
    await page.getByRole('button', { name: /retry|try again/i }).first().waitFor();
    check(true, `${label}: an error is shown with a way to try again`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO WORKLOAD BROWSER CHECKS PASSED ===`);
