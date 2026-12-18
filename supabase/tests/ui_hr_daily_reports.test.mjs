// Browser test of HR > Reports > Daily Reports (Sales / Support side, Department dropdown, filters, rows, View Report, empty / loading / error states) and of HR's "Sync All Employee Data"
// (progress, last synced, success, the employees whose data could not be synchronised, the figures reloading). Desktop and phone width. The API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the HR daily reports browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/hr_daily_reports_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const now = new Date().toISOString();
const PEOPLE = {
  SALES: [{ id: 'h1', name: 'Hari Head', designation: 'DEPARTMENT_HEAD' }, { id: 'l1', name: 'Lata Lead', designation: 'TEAM_LEAD' }, { id: 'm1', name: 'Mohan Member', designation: 'MEMBER' }, { id: 'm2', name: 'Mira Member', designation: 'MEMBER' }],
  SUPPORT: [{ id: 's1', name: 'Sana Support', designation: 'MEMBER' }]
};
const LABEL = { DEPARTMENT_HEAD: 'Department Head', TEAM_LEAD: 'Team Lead', MEMBER: 'Team Member' };
const report = (p, i, day) => ({ id: `r-${p.id}-${i}`, employeeId: p.id, employeeName: p.name, designation: LABEL[p.designation], level: p.designation, departmentName: 'M Pillar Corporation', teamName: 'Sales Team',
  reportDate: day, status: i % 2 ? 'APPROVED' : 'SUBMITTED', submittedAt: now, workCompleted: p.id === 'm2' ? null : `Completed by ${p.name}`, workPending: `Pending of ${p.name}`, additionalNote: p.id === 'm1' ? 'Note of Mohan' : null });
let calls = [];
let state;
const reset = () => { calls = []; state = { fail: false, empty: false, slow: 0, partial: false, syncFail: false }; };
reset();
const today = new Date().toISOString().slice(0, 10);
function daily(q) {
  const div = q.get('division');
  let people = PEOPLE[div];
  if (q.get('designation')) people = people.filter(p => p.designation === q.get('designation'));
  if (q.get('employeeId')) people = people.filter(p => p.id === q.get('employeeId'));
  if (q.get('departmentId') === 'd2') people = [];
  let rows = state.empty ? [] : people.flatMap((p, i) => [report(p, i, today)]);
  if (div === 'SALES' && !q.get('employeeId') && !q.get('designation') && q.get('departmentId') !== 'd2' && !state.empty) rows = [...rows, ...Array.from({ length: 30 }, (_, i) => report(PEOPLE.SALES[2], 100 + i, today))];
  const page = Number(q.get('page') || 1), size = Number(q.get('pageSize') || 25);
  return { division: div, from: q.get('from'), to: q.get('to'), offset: (page - 1) * size, limit: size, hasMore: rows.length > page * size,
    departments: [{ id: 'd1', name: 'M Pillar Corporation' }, { id: 'd2', name: 'Digitree Infotech' }],
    people: people.map(p => ({ id: p.id, name: p.name, designation: p.designation, departmentName: 'M Pillar Corporation' })), reports: rows.slice((page - 1) * size, page * size) };
}
const req = (finished, st = 'UP_TO_DATE') => ({ id: 'req1', scope: 'HR', departmentId: null, people: 2, connections: 1, outcome: 'QUEUED', requestedAt: now, state: finished ? st : 'REFRESH_QUEUED', finished, lastSyncAt: finished ? now : null });
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const srv = createServer(async (rq, res) => {
  const u = new URL(rq.url, 'http://x');
  if (u.pathname.startsWith('/api/v1/')) {
    const p = u.pathname.replace(/^\/api\/v1/, '');
    let body = ''; for await (const c of rq) body += c;
    calls.push({ method: rq.method, path: p, query: Object.fromEntries(u.searchParams), body: body ? JSON.parse(body) : undefined });
    if (p === '/hr/daily-reports') {
      if (state.slow) await new Promise(r => setTimeout(r, state.slow));
      if (state.fail) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'Only HR can open the Sales and Support daily reports here.' } })); }
      return ok(res, daily(u.searchParams));
    }
    if (p === '/crocodial/refresh' && rq.method === 'POST') return ok(res, req(false));
    if (p === '/crocodial/refresh/req1') return ok(res, req(true, state.partial ? 'PARTIALLY_SYNCED' : 'UP_TO_DATE'));
    if (p === '/crocodial/hr/sync/req1') return ok(res, { ...req(true, state.partial ? 'PARTIALLY_SYNCED' : 'UP_TO_DATE'), employees: [
      { profileId: 'e1', name: 'Asha Sales', departmentName: 'M Pillar Corporation', state: 'UP_TO_DATE', lastSyncAt: now },
      { profileId: 'e2', name: 'Deepa Support', departmentName: 'M Pillar Corporation', state: state.partial ? 'SYNC_FAILED' : 'UP_TO_DATE', lastSyncAt: now }] });
    res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'no fake' } }));
  }
  if (u.pathname === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (u.pathname === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const last = p => calls.filter(c => c.path === p).at(-1);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 1000 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Europe/London' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const combo = name => page.getByRole('combobox', { name, exact: true });

    // ---- HR > Daily Reports > Sales ---------------------------------------------------------------------------------------------------------
    reset();
    await page.goto(base);
    await page.evaluate(() => window.mountDaily());
    await page.getByTestId('hr-daily-reports').waitFor();
    await page.getByTestId('hr-daily-row').first().waitFor();
    check(await page.getByRole('heading', { name: 'Daily Reports' }).isVisible() && await page.getByRole('button', { name: 'Sales', exact: true }).getAttribute('aria-pressed') === 'true', `${label}: the Daily Reports page opens on Sales`);
    check(await page.getByRole('button', { name: 'Sync Data' }).isVisible() && await page.getByTestId('croc-last-synced').count() === 0, `${label}: it has a Sync Data button (no "never synced" claim while the time is unknown)`);
    const q = last('/hr/daily-reports').query;
    check(q.division === 'SALES' && q.from && q.to && q.page === '1' && !q.designation && !q.employeeId, `${label}: it asks the API for Sales and the period`, q);
    check((await page.locator('thead th').allTextContents()).join('|') === 'Employee Name|Designation|Report Date|Status|Action', `${label}: the columns`);
    const rowText = await page.getByTestId('hr-daily-row').first().innerText();
    check(/Hari Head/.test(rowText) && /Department Head/.test(rowText) && /Submitted/.test(rowText) && /View Report/.test(rowText), `${label}: a row has the name, designation, date, status and View Report`, rowText);
    check(await page.getByTestId('hr-daily-row').count() === 25, `${label}: reports are paged (25)`);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length === 9);
    check(last('/hr/daily-reports').query.page === '2' && await page.getByTestId('hr-daily-row').count() === 9, `${label}: the next page`);
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length === 25);

    // View Report
    await page.getByRole('button', { name: /View report of Mohan Member/ }).first().click();
    const dlg = page.getByTestId('hr-daily-dialog');
    await dlg.waitFor();
    const t = await dlg.innerText();
    check(/work completed/i.test(t) && /Completed by Mohan Member/.test(t) && /work pending/i.test(t) && /Pending of Mohan Member/.test(t) && /additional notes/i.test(t) && /Note of Mohan/.test(t), `${label}: View Report shows Work Completed, Work Pending and Additional Notes`, t);
    await page.keyboard.press('Escape');
    check(await dlg.count() === 0, `${label}: Escape closes it`);
    await page.getByRole('button', { name: /View report of Mira Member/ }).first().click();
    check(/Nothing written/.test(await page.getByTestId('hr-daily-dialog').innerText()), `${label}: an empty part says so`);
    await page.getByRole('button', { name: 'Close' }).click();

    // filters
    check(JSON.stringify(await combo('Designation').locator('option').allTextContents()) === JSON.stringify(['All Designations', 'Department Head', 'Team Lead', 'Team Member']), `${label}: the designations`);
    await combo('Designation').selectOption({ label: 'Team Lead' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length === 1);
    check(last('/hr/daily-reports').query.designation === 'TEAM_LEAD' && /Lata Lead/.test(await page.getByTestId('hr-daily-row').first().innerText()), `${label}: the Designation filter`);
    check(JSON.stringify(await combo('Employee Name').locator('option').allTextContents()) === JSON.stringify(['All Employees', 'Lata Lead']), `${label}: Employee Name follows the designation`, await combo('Employee Name').locator('option').allTextContents());
    await combo('Designation').selectOption({ label: 'All Designations' });
    await combo('Employee Name').selectOption({ label: 'Mohan Member (Team Member)' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length === 1);
    check(last('/hr/daily-reports').query.employeeId === 'm1', `${label}: the Employee Name filter`);
    await page.getByRole('button', { name: 'Daily', exact: true }).click();
    await page.waitForFunction(() => true);
    await page.waitForTimeout(300);
    check(last('/hr/daily-reports').query.from === last('/hr/daily-reports').query.to, `${label}: Daily asks for one day`, last('/hr/daily-reports').query);
    await page.getByRole('button', { name: 'Custom', exact: true }).click();
    await page.getByLabel('From date').fill('2024-01-01');
    await page.getByLabel('To date').fill('2026-12-01');
    check(await page.getByRole('alert').filter({ hasText: 'one year' }).isVisible(), `${label}: a period over a year is refused on screen`);

    // the Department dropdown (the departments HR may read, for the side)
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length > 0);
    check(JSON.stringify(await combo('Department').locator('option').allTextContents()) === JSON.stringify(['All Departments', 'M Pillar Corporation', 'Digitree Infotech']), `${label}: the Department dropdown lists the departments`, await combo('Department').locator('option').allTextContents());
    await combo('Department').selectOption({ label: 'Digitree Infotech' });
    await page.getByTestId('hr-daily-empty').waitFor();
    check(last('/hr/daily-reports').query.departmentId === 'd2', `${label}: the Department filter asks the API for that department`, last('/hr/daily-reports').query);
    await combo('Department').selectOption({ label: 'All Departments' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length > 0);
    check(!last('/hr/daily-reports').query.departmentId, `${label}: All Departments sends no department`);

    // Sync Data on this page: the existing Crocodial refresh for everybody, then the list reloads
    calls.length = 0;
    await page.getByRole('button', { name: 'Sync Data' }).click();
    await page.getByTestId('hr-sync-result').waitFor({ timeout: 10_000 });
    check(last('/crocodial/refresh').body.scope === 'HR', `${label}: Sync Data asks for the HR scope (every employee)`, last('/crocodial/refresh').body);
    check(/Last synced: /.test(await page.getByTestId('croc-last-synced').innerText()), `${label}: and then shows when it was last synced`);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-daily-row"]').length > 0);
    check(calls.filter(c => c.path === '/hr/daily-reports').length >= 1, `${label}: the reports reload after the sync`);

    // Support is its own list
    await page.getByRole('button', { name: 'Support', exact: true }).click();
    await page.waitForFunction(() => /Sana Support/.test(document.querySelector('[data-testid="hr-daily-row"]')?.textContent ?? ''));
    check(last('/hr/daily-reports').query.division === 'SUPPORT' && /Sana Support/.test(await page.getByTestId('hr-daily-row').first().innerText()), `${label}: the Support page lists the Support people`);

    // states
    reset(); state.empty = true;
    await page.evaluate(() => window.mountDaily());
    await page.getByTestId('hr-daily-empty').waitFor();
    check(true, `${label}: no reports says so`);
    reset(); state.fail = true;
    await page.evaluate(() => window.mountDaily());
    await page.getByRole('alert').filter({ hasText: 'Only HR can open' }).waitFor();
    check(await page.getByTestId('hr-daily-row').count() === 0, `${label}: the database's refusal is shown and no rows`);
    reset(); state.slow = 600;
    await page.evaluate(() => window.mountDaily());
    check(await page.getByTestId('hr-daily-loading').isVisible(), `${label}: a loading indicator while the reports load`);
    await page.getByTestId('hr-daily-row').first().waitFor();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

    // ---- HR > Crocodial Activity > Sync All Employee Data -----------------------------------------------------------------------------------
    for (const partial of [false, true]) {
      reset(); state.partial = partial;
      await page.goto(base);
      await page.evaluate(() => window.mountSync());
      await page.getByTestId('hr-sync-all').waitFor();
      check(/Last synced: never/.test(await page.getByTestId('croc-last-synced').innerText()), `${label}: the last synced time is shown`);
      await page.getByRole('button', { name: 'Sync All Employee Data' }).click();
      await page.getByTestId('croc-refresh-message').filter({ hasText: /Waiting for the Crocodial read/ }).waitFor();
      check(last('/crocodial/refresh').body.scope === 'HR' && !last('/crocodial/refresh').body.departmentId, `${label}: it asks for the HR scope (every employee)`, last('/crocodial/refresh').body);
      check(await page.getByRole('button', { name: 'Sync All Employee Data' }).isDisabled(), `${label}: progress is shown and the button waits`);
      await page.getByTestId('hr-sync-result').waitFor({ timeout: 10_000 });
      const res = await page.getByTestId('hr-sync-result').innerText();
      if (!partial) {
        check(/All 2 connected employees synchronised/.test(res) && await page.getByTestId('hr-sync-failure').count() === 0, `${label}: success says all employees were synchronised`, res);
        check(/up to date/i.test(await page.getByTestId('croc-refresh-message').innerText()), `${label}: and the success message`);
      } else {
        check(/1 of 2 connected employees synchronised; 1 could not be/.test(res) && /Deepa Support/.test(await page.getByTestId('hr-sync-failure').first().innerText()) && /Sync failed/.test(res), `${label}: an employee whose data could not be read is named`, res);
      }
      check(await page.evaluate(() => window.completed) === 1, `${label}: the figures are reloaded once the read is over`);
      check(!/Last synced: never/.test(await page.getByTestId('croc-last-synced').innerText()), `${label}: the last synced time updates`);
    }
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== HR DAILY REPORTS AND SYNC BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser?.close(); srv.close(); }
