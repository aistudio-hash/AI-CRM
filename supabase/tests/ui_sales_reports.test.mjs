// Browser test of the Sales "Reports" tab (20270606000100): the ten reports (what each shows, what is sent), the filters (sent with the report, only those a
// report uses, Clear), a role that may not see a report (a note), an empty report (a note, no rate), a slow answer that must not replace a later one, a report
// fixed to one department, an old database (a note), a role that may not see the tab (nothing) and a server error (a banner). Desktop and phone width. The API is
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the pipeline reports browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/sales_reports_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const DEPT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEPT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';
const T = (total, open, won, lost, wonAmount) => ({ total, open, won, lost, wonAmount, conversionPct: total ? Math.round(1000 * won / total) / 10 : null, winRatePct: won + lost ? Math.round(1000 * won / (won + lost)) / 10 : null });
// what the fake answers for each report (the Instagram filter gives a smaller conversion report, so a test can see the report follow the filters)
const reportOf = (name, q, mode) => {
  const restricted = (mode === 'member' && (name === 'conversion-ceo' || name === 'imports'));
  if (restricted) return { report: name === 'imports' ? 'IMPORTS' : 'CONVERSION_CEO', restricted: true, rows: [], totals: name === 'imports' ? { imports: 0, rows: 0, created: 0, duplicates: 0, invalid: 0, failed: 0 } : T(0, 0, 0, 0, 0) };
  if (mode === 'empty') {
    if (name.startsWith('conversion')) return { report: 'CONVERSION_EMPLOYEE', restricted: false, rows: [], totals: T(0, 0, 0, 0, 0) };
  }
  switch (name) {
    case 'conversion-employee': {
      const ig = q.source === 'Instagram';
      return { report: 'CONVERSION_EMPLOYEE', restricted: false, totals: ig ? T(4, 1, 1, 2, 10000) : T(7, 3, 2, 2, 15000),
        rows: ig ? [{ key: M2, name: 'Member Two', ...T(1, 0, 1, 0, 10000) }, { key: M1, name: 'Member One', ...T(3, 1, 0, 2, 0) }]
                 : [{ key: M1, name: 'Member One', ...T(4, 2, 0, 2, 0) }, { key: M2, name: 'Member Two', ...T(3, 1, 2, 0, 15000) }] };
    }
    case 'activity': {
      const one = { key: M1, name: 'Member One', team: 'Alpha Team', uploaded: 5, assigned: 6, contacted: 4, calls: 9, pitched: 3, demosScheduled: 2, demosCompleted: 1, quotations: 1, won: 1, lost: 1, conversionPct: 16.7, revenue: 11800 };
      const two = { ...one, key: M2, name: 'Member Two', uploaded: 0, contacted: 1, calls: 0, lost: 0, conversionPct: null };
      const rows = q.ownerId ? [one] : [one, two];
      return { report: 'ACTIVITY', restricted: false, from: q.createdFrom ?? '2026-12-01', to: q.createdTo ?? '2026-12-30', rows,
        totals: { uploaded: 5, assigned: 12, contacted: q.ownerId ? 4 : 5, calls: 9, pitched: 6, demosScheduled: 3, demosCompleted: 2, quotations: 2, won: 1, lost: 1, revenue: 11800 } };
    }
    case 'conversion-department':
      return { report: 'CONVERSION_DEPARTMENT', restricted: false, totals: T(7, 3, 2, 2, 15000), rows: [{ key: DEPT_A, name: 'Alpha Sales', ...T(7, 3, 2, 2, 15000) }] };
    case 'conversion-ceo':
      return { report: 'CONVERSION_CEO', restricted: false, totals: T(8, 3, 2, 3, 15000),
        rows: [{ key: 'c0000000-0000-4000-8000-000000000001', name: 'Chief One', departments: ['Alpha Sales'], ...T(7, 3, 2, 2, 15000) }, { key: null, name: 'No CEO assigned', departments: null, ...T(1, 0, 0, 1, 0) }] };
    case 'services':
      return { report: 'SERVICES', restricted: false, leadsWithInterest: 7, rows: [{ serviceCode: 'AI_CRM', name: 'AI CRM', leads: 5, interested: 2, quoted: 3, won: 2, lost: 1, conversionPct: 40 }, { serviceCode: 'STARTER_PACKAGE', name: 'Starter package', leads: 3, interested: 3, quoted: 0, won: 0, lost: 1, conversionPct: 0 }] };
    case 'packages':
      return { report: 'PACKAGES', restricted: false, rows: [{ serviceCode: 'AI_CRM', serviceName: 'AI CRM', packageId: 'p1', packageName: 'Growth plan', leads: 2, quoted: 2, wonLeads: 2, quotedValue: 13000, wonValue: 13000 },
        { serviceCode: 'AI_CRM', serviceName: 'AI CRM', packageId: null, packageName: 'No package chosen', leads: 3, quoted: 1, wonLeads: 0, quotedValue: 1000, wonValue: 0 }] };
    case 'follow-ups':
      return { report: 'FOLLOW_UPS', restricted: false, totals: { planned: 4, completed: 1, missed: 1, upcoming: 1, closed: 1, completionPct: 50 },
        rows: [{ key: M1, name: 'Member One', planned: 3, completed: 1, missed: 1, upcoming: 0, closed: 1, completionPct: 50 }, { key: M2, name: 'Member Two', planned: 1, completed: 0, missed: 0, upcoming: 1, closed: 0, completionPct: null }] };
    case 'lost-reasons':
      return { report: 'LOST', restricted: false, total: 2, rows: [{ code: 'PRICE_TOO_HIGH', label: 'Price is too high', count: 1, pct: 50 }, { code: null, label: 'Not recorded', count: 1, pct: 50 }] };
    case 'sources':
      return { report: 'SOURCES', restricted: false, rows: [{ source: 'Instagram', total: 4, open: 1, won: 1, lost: 2, wonAmount: 10000, conversionPct: 25, winRatePct: 33.3 }, { source: 'Referral', total: 3, open: 2, won: 1, lost: 0, wonAmount: 5000, conversionPct: 33.3, winRatePct: 100 }] };
    case 'imports':
      return { report: 'IMPORTS', restricted: false, totals: { imports: 60, rows: 600, created: 500, duplicates: 60, invalid: 30, failed: 10 },
        rows: [{ id: 'i1', createdAt: '2026-12-19T10:00:00+05:30', completedAt: '2026-12-19T10:00:05+05:30', fileName: 'December leads', status: 'COMPLETED', integration: 'Sheet key', department: 'Alpha Sales', totalRows: 10, created: 7, duplicates: 2, invalid: 1, failed: 0 }] };
    default: return null;
  }
};
let state;
const fresh = () => ({ calls: [], mode: 'ok' });
state = fresh();
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(u.searchParams);
  state.calls.push({ method: req.method, path: p, q });
  if (p === '/pipeline/services') return ok(res, [{ code: 'AI_CRM', name: 'AI CRM', category: 'Messaging & AI' }]);
  if (state.mode === 'old') return fail(res, 503, 'SERVICE_UNAVAILABLE', 'This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.');
  if (state.mode === 'hidden') return fail(res, 404, 'NOT_FOUND', 'Not found.');
  if (state.mode === 'error') return fail(res, 500, 'INTERNAL', 'The report could not be read.');
  if (p === '/pipeline/board/overview') {
    return ok(res, { total: 7, stages: {}, followUpsDue: 0,
      byEmployee: [{ ownerId: M1, fullName: 'Member One', total: 4, won: 0, lost: 2, followUpsDue: 0, stages: {} }, { ownerId: M2, fullName: 'Member Two', total: 3, won: 2, lost: 0, followUpsDue: 0, stages: {} }],
      byDepartment: [{ departmentId: DEPT_A, name: 'Alpha Sales', total: 7, won: 2, lost: 2, stages: {} }, { departmentId: DEPT_B, name: 'Beta Sales', total: 1, won: 0, lost: 1, stages: {} }] });
  }
  const m = p.match(/^\/pipeline\/reports\/([a-z-]+)$/);
  if (m) {
    const data = reportOf(m[1], q, state.mode);
    if (!data || (state.mode === 'before' && m[1] === 'activity')) return fail(res, 422, 'VALIDATION_ERROR', 'Choose one of the reports in the list.');
    // the Services report answers slowly: a later report must not be replaced by it
    if (m[1] === 'services' && state.slow) return setTimeout(() => ok(res, data), 600);
    return ok(res, data);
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
const reportCalls = name => state.calls.filter(c => c.path === `/pipeline/reports/${name}`);
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const open = async (dept) => { await page.goto(base); await page.evaluate(d => window.mountReports(d), dept); };
    // on a phone the filters are folded behind "Show filters"
    const filters = async () => { const t = page.getByTestId('report-filters-toggle'); if (await t.isVisible() && (await t.getAttribute('aria-expanded')) === 'false') await t.click(); };
    const tab = async id => { await page.getByTestId(`report-tab-${id}`).click(); };
    const table = () => page.getByTestId('report-table');
    const stat = async id => (await page.getByTestId(id).innerText()).split('\n').pop();

    state = fresh();
    await open();
    await table().waitFor();
    check(reportCalls('conversion-employee').length >= 1 && await stat('rep-total') === '7' && await stat('rep-won') === '2' && await stat('rep-conversion') === '28.6%' && await stat('rep-winrate') === '50%' && /15,000/.test(await stat('rep-wonvalue')),
      `${label}: it opens on employee-wise conversion: leads, open, won, lost, both rates and the won value`);
    const t1 = await table().innerText();
    check(await page.getByTestId('report-table-row').count() === 2 && /Member One/.test(t1) && /Member Two/.test(t1) && /66\.7%/.test(t1) && /0%/.test(t1), `${label}: one row per employee, with each one's conversion`, t1);
    check(/Conversion is won of all leads/.test(await page.getByTestId('report-hint').innerText()), `${label}: the report says what it counts`);

    await tab('activity'); await table().getByText('Alpha Team').first().waitFor();
    const work = await table().innerText();
    check(await page.getByTestId('report-table-row').count() === 2 && await stat('rep-uploaded') === '5' && await stat('rep-contacted') === '5' && await stat('rep-calls') === '9' && await stat('rep-pitched') === '6' && await stat('rep-demos') === '3'
      && await stat('rep-demos-done') === '2' && await stat('rep-quotations') === '2' && await stat('rep-won') === '1' && await stat('rep-lost') === '1' && /11,800/.test(await stat('rep-revenue')) && /16\.7%/.test(work) && /—/.test(work),
      `${label}: work done: the totals count a shared sale once; a row per employee, a dash where there is no rate`, work);
    check(/1 Dec 2026 to 30 Dec 2026/.test(await page.getByTestId('rep-period').innerText()), `${label}: work done: the period it covers is written`);
    await filters();
    check(await page.getByLabel('Filter by source').count() === 0 && await page.getByLabel('Filter by service').count() === 0 && await page.getByLabel('Filter by employee').count() === 1, `${label}: work done: only the filters it uses`);
    await page.getByLabel('From', { exact: true }).fill('2026-11-01');
    await page.getByLabel('Filter by employee').selectOption(M1);
    await page.waitForFunction(() => /1 Nov 2026/.test(document.querySelector('[data-testid="rep-period"]')?.textContent || '') && document.querySelectorAll('[data-testid="report-table-row"]').length === 1);
    check(reportCalls('activity').some(c => c.q.createdFrom === '2026-11-01' && c.q.ownerId === M1), `${label}: work done: the period and the employee are sent`);
    await page.getByRole('button', { name: /Clear 2 filters/ }).click();
    await tab('conversion-department'); await table().getByText('Alpha Sales').first().waitFor();
    check(reportCalls('conversion-department').length === 1 && /Alpha Sales/.test(await table().innerText()), `${label}: department-wise conversion`);
    await tab('conversion-ceo'); await table().getByText('Chief One').first().waitFor();
    const ceo = await table().innerText();
    check(/Chief One/.test(ceo) && /Alpha Sales/.test(ceo) && /No CEO assigned/.test(ceo), `${label}: CEO-wise: the CEO, the departments under them and the leads no CEO covers`, ceo);
    await tab('services'); await table().getByText('Starter package').first().waitFor();
    check(await stat('rep-total') === '7' && /AI CRM/.test(await table().innerText()) && /40%/.test(await table().innerText()), `${label}: service-wise interest: the leads, interested, quoted, won and lost per service`);
    await tab('packages'); await table().getByText('Growth plan').first().waitFor();
    const pk = await table().innerText();
    check(/13,000/.test(pk) && /No package chosen/.test(pk) && /1,000/.test(pk), `${label}: package-wise sales: quoted and sold value, and the interests with no package`, pk);
    await tab('follow-ups'); await page.getByTestId('rep-completion').waitFor();
    check(await stat('rep-planned') === '4' && await stat('rep-completed') === '1' && await stat('rep-missed') === '1' && await stat('rep-upcoming') === '1' && await stat('rep-closed') === '1' && await stat('rep-completion') === '50%', `${label}: follow-up completion: planned, completed, missed, upcoming, closed and the rate`);
    check(/—/.test(await table().innerText()), `${label}: no rate where nothing is due yet (a dash, not 0 %)`);
    await tab('lost-reasons'); await table().getByText('Price is too high').first().waitFor();
    check(await stat('rep-total') === '2' && /Not recorded/.test(await table().innerText()), `${label}: lost reasons, with the ones with no reason recorded`);
    await tab('sources'); await table().getByText('Referral').first().waitFor();
    check(/Instagram/.test(await table().innerText()) && /33\.3%/.test(await table().innerText()), `${label}: lead sources with their rates`);
    await tab('imports'); await table().getByText('December leads').first().waitFor();
    check(await stat('rep-imports') === '60' && await stat('rep-created') === '500' && /newest 1 of 60/.test(await page.locator('#root').innerText()), `${label}: Sheets imports: the totals cover all, the list says it shows the newest`);

    // filters: what each report uses, what is sent, Clear
    await tab('sources');
    await table().getByText('Referral').first().waitFor();
    await filters();
    check(await page.getByLabel('Filter by source').count() === 1 && await page.getByLabel('Follow-up from').count() === 0, `${label}: the follow-up dates are only on the follow-up report`);
    await tab('conversion-employee'); await table().waitFor();
    await filters();
    await page.getByLabel('Filter by source').selectOption('Instagram');
    await page.waitForFunction(() => document.querySelector('[data-testid="rep-total"]')?.textContent?.endsWith('4'));
    check(reportCalls('conversion-employee').some(c => c.q.source === 'Instagram'), `${label}: a filter is sent with the report and the report follows it`);
    await filters();
    await page.getByLabel('Created from').fill('2026-12-01');
    await page.getByLabel('Filter by employee').selectOption(M1);
    await page.waitForFunction(() => true);
    check(await page.getByLabel('Filter by department').count() === 1 && reportCalls('conversion-employee').some(c => c.q.source === 'Instagram' && c.q.createdFrom === '2026-12-01' && c.q.ownerId === M1), `${label}: the filters combine (source, date, employee); a department filter is offered`);
    await page.getByRole('button', { name: /Clear 3 filters/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="rep-total"]')?.textContent?.endsWith('7'));
    check(true, `${label}: Clear brings everything back`);
    await tab('follow-ups'); await page.getByTestId('rep-completion').waitFor();
    await filters();
    await page.getByLabel('Follow-up from').fill('2026-12-20');
    await page.waitForFunction(() => true);
    check(reportCalls('follow-ups').some(c => c.q.followUpFrom === '2026-12-20'), `${label}: the follow-up dates go with the follow-up report`);
    await tab('imports'); await table().getByText('December leads').first().waitFor();
    await filters();
    check(await page.getByLabel('Filter by source').count() === 0 && await page.getByLabel('Filter by employee').count() === 0 && /Imported from/.test(await page.locator('#root').innerText()), `${label}: the import report offers only the department and the dates`);
    check(reportCalls('imports').every(c => !c.q.followUpFrom), `${label}: a filter that belongs to another report is not sent to this one`);

    // a slow answer must not replace a later one
    state = fresh(); state.slow = true;
    await open();
    await table().waitFor();
    await tab('services');
    await tab('sources');
    await table().getByText('Referral').first().waitFor();
    await page.waitForTimeout(900);
    check(/Instagram/.test(await table().innerText()) && !/Starter package/.test(await table().innerText()), `${label}: a slow report does not replace the one chosen after it`);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page (a table scrolls inside itself)`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);

    // a role that may not see a report: a note, no rows
    state = fresh(); state.mode = 'member';
    await open();
    await table().waitFor();
    await tab('conversion-ceo');
    await page.getByTestId('report-restricted').waitFor();
    check(/Managing Director/.test(await page.getByTestId('report-restricted').innerText()), `${label}: the CEO view says who it is for`);
    await tab('imports');
    await page.waitForFunction(() => /Department Heads/.test(document.querySelector('[data-testid="report-restricted"]')?.textContent || ''));
    check(true, `${label}: the import history says who it is for`);
    // an empty report
    state = fresh(); state.mode = 'empty';
    await open();
    await page.getByTestId('report-table-empty').waitFor();
    check(await stat('rep-total') === '0' && await stat('rep-conversion') === '—', `${label}: no leads: a note, and no rate (a dash)`);
    // a report of one department
    state = fresh();
    await open(DEPT_A);
    await table().waitFor();
    await filters();
    check(await page.getByLabel('Filter by department').count() === 0 && state.calls.filter(c => c.path.startsWith('/pipeline/')  && c.path !== '/pipeline/services').every(c => c.q.departmentId === DEPT_A), `${label}: reports of one department have no department filter and always ask for it`);
    // an older database
    state = fresh(); state.mode = 'old';
    await open();
    await page.getByTestId('reports-needs-update').waitFor();
    check(/database update/.test(await page.getByTestId('reports-needs-update').innerText()) && (await page.getByRole('alert').count()) === 0, `${label}: before the migration is run the reports say so`);
    // a database that has the older reports only
    state = fresh(); state.mode = 'before';
    await open();
    await table().waitFor();
    await tab('activity');
    await page.getByRole('alert').waitFor();
    check(/database update/.test(await page.getByRole('alert').innerText()), `${label}: before the new migration only "Work done" says it needs a database update`);
    await tab('sources'); await table().getByText('Referral').first().waitFor();
    check(await page.getByRole('alert').count() === 0, `${label}: the other reports still work`);
    // a role that may not see the tab
    state = fresh(); state.mode = 'hidden';
    await open();
    await page.waitForTimeout(300);
    check((await page.locator('#root').innerText()).replace(/\n/g, '').trim() === '', `${label}: a role that may not see the reports sees nothing`);
    // a server error
    state = fresh(); state.mode = 'error';
    await open();
    await page.getByRole('alert').waitFor();
    check(/could not be read/.test(await page.getByRole('alert').innerText()), `${label}: a server error is shown as a banner`);
    await ctx.close();
  }
  console.log(`=== ${passed} PIPELINE REPORTS BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
