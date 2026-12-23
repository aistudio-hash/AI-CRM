// Browser test of HR > Employee Performance: the filters (Employee Name > Job Role > Department; every employee listed, the three job roles always,
// an employee's job role and department filled in, another job role chosen for one report), View Report with the figures of each
// designation, N/A for a figure that is not available (never 0), the department's revenue counted once, and the three PDF downloads, each asking the
// API for exactly what it names. At desktop and phone width. The API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Employee Performance browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/employee_performance_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const now = new Date().toISOString();
const WB = 'bbbbbbbb-0000-4000-8000-000000000001', SUP = 'bbbbbbbb-0000-4000-8000-000000000002';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
const PEOPLE = [
  { id: 't1', name: 'Asha Telecaller', departmentId: WB, designation: 'TELECALLER' }, { id: 't2', name: 'Ravi Unmapped', departmentId: WB, designation: 'TELECALLER' },
  { id: 'b1', name: 'Bina Associate', departmentId: WB, designation: 'BUSINESS_ASSOCIATE' }, { id: 's1', name: 'Sunil Executive', departmentId: WB, designation: 'SALES_EXECUTIVE' },
  { id: 't3', name: 'Tara Support', departmentId: SUP, designation: 'TELECALLER' },
  // 20270526000100: someone with no designation and no department is still listed
  { id: 'n1', name: 'Nina NoRole', departmentId: null, designation: null }
];
const M = {
  TELECALLER: { calls: 120, callSeconds: 5400, hotLeads: 7, demosScheduled: 4, demosAttempted: 3 },
  BUSINESS_ASSOCIATE: { connectedCalls: 60, leads: 25, callSeconds: 7300, demosGiven: 9, proposalsSent: 6, followUps: 31, amountProposed: 450000, amountReceived: 125000 },
  SALES_EXECUTIVE: { uniqueVisits: 40, demos: 5, shopsCovered: 33, proposalsSent: 3, amountProposed: 90000, amountReceived: 25000 }
};
const DEPT = { [WB]: 'Wabastore', [SUP]: 'Support Desk' };
let calls = [];
let state;
const reset = () => { state = { empty: false, fail: false, crocFail: false }; calls = []; };
reset();
const emp = p => ({ profileId: p.id, name: p.name, designation: p.designation, departmentId: p.departmentId, departmentName: DEPT[p.departmentId] ?? 'No department', teamName: 'Team One',
  metrics: p.id === 't2' ? { ...M.TELECALLER, calls: null, callSeconds: null, hotLeads: null } : M[p.designation] });
function report(q) {
  // one chosen employee is reported as reportAs (or their own designation); without an employee, the people of that designation
  let list = PEOPLE.map(p => q.get('profileId') === p.id && q.get('reportAs') ? { ...p, designation: q.get('reportAs') } : p)
    .filter(p => (!q.get('departmentId') || p.departmentId === q.get('departmentId')) && (!q.get('designation') || p.designation === q.get('designation')) && (!q.get('profileId') || p.id === q.get('profileId')));
  const missingRole = list.some(p => !p.designation);
  list = list.filter(p => p.designation);
  if (state.empty) list = [];
  const sections = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'].flatMap(d => [...new Set(list.map(p => p.departmentId))].map(dep => {
    const employees = list.filter(p => p.designation === d && p.departmentId === dep).map(emp);
    if (!employees.length) return null;
    const totals = {}, unavailable = {};
    for (const k of Object.keys(M[d])) { const vals = employees.map(e => e.metrics[k]).filter(v => v !== null); totals[k] = vals.length ? vals.reduce((a, b) => a + b, 0) : null; unavailable[k] = employees.length - vals.length; }
    return { departmentId: dep, departmentName: DEPT[dep] ?? 'No department', designation: d, employeeCount: employees.length, employees, totals, unavailable };
  })).filter(Boolean);
  return { from: q.get('from'), to: q.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, filters: {}, caller: { id: 'hr', name: 'Hema HR' }, hasData: sections.length > 0, sections,
    departments: [{ departmentId: WB, departmentName: 'Wabastore', once: { proposalsSent: 8, amountProposed: 500000, amountReceived: 140000 } }] };
}
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const srv = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/v1/')) {
    const p = u.pathname.replace(/^\/api\/v1/, '');
    calls.push({ path: p, query: Object.fromEntries(u.searchParams) });
    if (p === '/employee-performance/options') return ok(res, { departments: [{ id: SUP, name: 'Support Desk' }, { id: WB, name: 'Wabastore' }], employees: PEOPLE });
    if (p === '/employee-performance/report') { if (state.fail) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'You cannot open this report.' } })); } return ok(res, report(u.searchParams)); }
    if (p === '/crocodial/hr/employee') {
      if (state.crocFail) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'no' } })); }
      return ok(res, { person: { profileId: u.searchParams.get('profileId'), calls: { made: 40, connected: 30, notConnected: 10, unknownStatus: 0, connectRate: 75, talkSeconds: 7260, uniqueNumbers: 33, incoming: 3, missed: 2 } } });
    }
    if (p === '/employee-performance/daily') {
      const one = PEOPLE.find(x => x.id === u.searchParams.get('profileId'));
      const role = u.searchParams.get('reportAs') || one?.designation;
      if (!one || !role) return ok(res, { from: u.searchParams.get('from'), to: u.searchParams.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, caller: { id: 'hr', name: 'Hema HR' }, hasData: false, missingRole: !role, employee: null, days: [] });
      const e = emp({ ...one, designation: role });
      const days = []; for (let t = Date.parse(`${u.searchParams.get('from')}T00:00:00Z`), i = 0; t <= Date.parse(`${u.searchParams.get('to')}T00:00:00Z`); t += 86400000, i++) days.push({ date: new Date(t).toISOString().slice(0, 10), metrics: Object.fromEntries(Object.entries(e.metrics).map(([k, v]) => [k, v === null ? null : i % 2 ? 0 : Math.round(v / 4)])) });
      return ok(res, { from: u.searchParams.get('from'), to: u.searchParams.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, caller: { id: 'hr', name: 'Hema HR' }, hasData: true, employee: e, days });
    }
    if (p === '/employee-performance/pdf') return ok(res, { fileName: `Employee-Performance-${u.searchParams.get('scope')}.pdf`, contentBase64: PDF.toString('base64') });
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
const lastCall = p => calls.filter(c => c.path === p).at(-1);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 1000 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Europe/London', acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    reset();
    await page.goto(base);
    await page.evaluate(() => window.mountHr());
    await page.getByTestId('hr-employee-performance').waitFor();
    const field = name => page.getByRole('combobox', { name, exact: true });
    const opts = async name => (await field(name).locator('option').allTextContents());
    await page.getByTestId('perf-pick').waitFor();
    check(await page.getByRole('heading', { name: 'Employee Performance' }).isVisible(), `${label}: the page is "Employee Performance"`);
    check(JSON.stringify(await opts('Department')) === JSON.stringify(['Select department', 'Support Desk', 'Wabastore']), `${label}: the departments come from the API`, await opts('Department'));
    const order = await page.getByRole('search', { name: 'Filter employees' }).getByRole('combobox').evaluateAll(els => els.map(e => e.closest('label')?.firstChild?.textContent?.trim()));
    check(JSON.stringify(order) === JSON.stringify(['Employee Name', 'Job Role', 'Department']), `${label}: the filters are Employee Name, Job Role, Department, in that order`, order);
    check(JSON.stringify(await opts('Job Role')) === JSON.stringify(['All Job Roles', 'Telecaller', 'Business Associate', 'Sales Executive']), `${label}: Job Role always has the three roles`, await opts('Job Role'));
    check(JSON.stringify(await opts('Employee Name')) === JSON.stringify(['All Employees', 'Asha Telecaller (Telecaller)', 'Bina Associate (Business Associate)', 'Nina NoRole (No job role)', 'Ravi Unmapped (Telecaller)', 'Sunil Executive (Sales Executive)', 'Tara Support (Telecaller)']),
      `${label}: Employee Name lists every employee, the one without a job role or department too`, await opts('Employee Name'));
    check(await page.getByTestId('perf-view').isDisabled(), `${label}: View Report waits for an employee or a department`);
    await field('Department').selectOption({ label: 'Support Desk' });
    check(JSON.stringify(await opts('Job Role')) === JSON.stringify(['All Job Roles', 'Telecaller', 'Business Associate', 'Sales Executive']), `${label}: a department does not hide a job role`, await opts('Job Role'));
    await field('Employee Name').selectOption({ label: 'Sunil Executive (Sales Executive)' });
    check(await field('Job Role').inputValue() === 'SALES_EXECUTIVE' && await field('Department').inputValue() === WB && await field('Department').isDisabled(), `${label}: choosing an employee fills in their job role and department`);
    await field('Employee Name').selectOption({ label: 'All Employees' });
    await field('Job Role').selectOption({ label: 'All Job Roles' });
    await field('Department').selectOption({ label: 'Wabastore' });

    // the complete department
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-report').waitFor();
    check(JSON.stringify(Object.keys(lastCall('/employee-performance/report').query).sort()) === JSON.stringify(['departmentId', 'from', 'to']), `${label}: View Report asks for the department and the period`, lastCall('/employee-performance/report').query);
    const sec = d => page.getByTestId(`perf-section-${d}`);
    check(await sec('telecaller').isVisible() && await sec('business_associate').isVisible() && await sec('sales_executive').isVisible(), `${label}: Telecaller, Business Associate and Sales Executive are shown apart`);
    const heads = async d => (await sec(d).locator('thead th').allTextContents()).join('|');
    check(await heads('telecaller') === 'Employee|Total Calls|Total Call Duration|Total Hot Leads|Total Demos Scheduled|Total Demos Attempted', `${label}: the Telecaller parameters`, await heads('telecaller'));
    check(await heads('business_associate') === 'Employee|Total Connected Calls|Total Leads|Total Call Duration|Total Demos Given|Total Proposals Sent|Total Daily Follow-ups|Total Amount Proposed|Total Amount Received', `${label}: the Business Associate parameters`);
    check(await heads('sales_executive') === 'Employee|Total Unique Visits|Total Demos|Total Shops Covered|Total Proposals Sent|Total Amount Proposed|Total Amount Received', `${label}: the Sales Executive parameters`);
    check(!/Positive/i.test(await page.getByTestId('hr-employee-performance').innerText()), `${label}: there is no "Positive Leads"`);
    const unmapped = sec('telecaller').getByTestId('perf-employee-row').filter({ hasText: 'Ravi Unmapped' });
    check((await unmapped.locator('td').allTextContents()).slice(1, 4).join('|') === 'N/A|N/A|N/A', `${label}: a figure that could not be read shows N/A, not 0`, await unmapped.locator('td').allTextContents());
    check((await sec('telecaller').getByTestId('perf-total-row').locator('td').allTextContents()).join('|') === 'Total|120|1h 30m|7|8|6', `${label}: the total row leaves the unreadable out`, await sec('telecaller').getByTestId('perf-total-row').locator('td').allTextContents());
    check(/Total Calls \(1 of 2\)/.test(await sec('telecaller').innerText()), `${label}: and says how many people it left out`);
    check(/Rs\. 4,50,000/.test(await sec('business_associate').innerText()) && /Rs\. 1,25,000/.test(await sec('business_associate').innerText()), `${label}: amounts are in rupees`);
    check(/counted once/.test(await page.getByTestId('perf-once').innerText()) && /Rs\. 1,40,000/.test(await page.getByTestId('perf-once').innerText()), `${label}: department revenue is shown counted once`);

    // a picture of the screen, only when asked for (PERF_SHOT_DIR=some/folder): the fake API's sample employees, never real data
    if (process.env.PERF_SHOT_DIR && label === 'desktop') await page.getByTestId('hr-employee-performance').screenshot({ path: path.join(process.env.PERF_SHOT_DIR, 'employee-performance-by-role.png') });
    // downloads
    const download = async name => { const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]); return dl.suggestedFilename(); };
    check(await page.getByRole('button', { name: 'Download Individual PDF' }).isDisabled() && await page.getByRole('button', { name: 'Download Designation-wise PDF' }).isDisabled(), `${label}: the individual and designation PDFs wait for their choice`);
    check(await download('Download Complete Department PDF') === 'Employee-Performance-DEPARTMENT.pdf', `${label}: the complete department PDF downloads`);
    let q = lastCall('/employee-performance/pdf').query;
    check(q.scope === 'DEPARTMENT' && q.departmentId === WB && !q.designation && !q.profileId, `${label}: and names the department only`, q);
    await field('Job Role').selectOption({ label: 'Business Associate' });
    check(await download('Download Designation-wise PDF') === 'Employee-Performance-DESIGNATION.pdf', `${label}: the designation-wise PDF downloads`);
    q = lastCall('/employee-performance/pdf').query;
    check(q.scope === 'DESIGNATION' && q.departmentId === WB && q.designation === 'BUSINESS_ASSOCIATE' && !q.profileId, `${label}: and names the department and designation`, q);
    await field('Employee Name').selectOption({ label: 'Bina Associate (Business Associate)' });
    check(await download('Download Individual PDF') === 'Employee-Performance-INDIVIDUAL.pdf', `${label}: the individual PDF downloads`);
    q = lastCall('/employee-performance/pdf').query;
    check(q.scope === 'INDIVIDUAL' && q.profileId === 'b1' && !q.departmentId && !q.designation && !q.reportAs, `${label}: and names the employee only`, q);

    // one designation, one person
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-report').waitFor();
    // HR's Weekly report of one employee is date by date (one row for each date) instead of a single row
    check(await page.getByTestId('perf-daily-row').count() === 7 && await page.getByTestId('perf-employee-row').count() === 0 && await page.getByTestId('perf-once').count() === 0, `${label}: View Report for one employee shows that employee, date by date in the Weekly report`);

    // the call summary of the daily report: Business Associate and Telecaller have it, a Sales Executive does not, and a reader who may not read Crocodial gets none
    const cs = page.getByTestId('perf-call-summary');
    await cs.getByText('Customers Approached', { exact: true }).waitFor();
    const csText = (await cs.innerText()).replace(/\s+/g, ' ');
    check(/Total Calls 45/i.test(csText) && /Call Duration 2h 01m/i.test(csText) && /Incoming 3/i.test(csText) && /Outgoing 40/i.test(csText) && /Customers Approached 33/i.test(csText), `${label}: a Business Associate's call summary: Total Calls, Call Duration, Incoming, Outgoing, Customers Approached`, csText);
    check(lastCall('/crocodial/hr/employee').query.profileId === 'b1' && lastCall('/crocodial/hr/employee').query.from === lastCall('/employee-performance/report').query.from, `${label}: read for that employee and the period on screen`);
    await field('Employee Name').selectOption({ label: 'Sunil Executive (Sales Executive)' });
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-report').waitFor();
    await page.getByText('Total Unique Visits').first().waitFor();
    check(await page.getByTestId('perf-call-summary').count() === 0, `${label}: a Sales Executive has no call summary`);
    state.crocFail = true;
    await field('Employee Name').selectOption({ label: 'Asha Telecaller (Telecaller)' });
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-report').waitFor();
    await page.waitForTimeout(300);
    check(await page.getByTestId('perf-call-summary').count() === 0 && await page.getByTestId('perf-daily-row').count() === 7, `${label}: a reader who may not read Crocodial activity gets the report without the call summary`);
    state.crocFail = false;

    // an employee with no job role: listed, and reported as the job role HR chooses (for this report only)
    await field('Employee Name').selectOption({ label: 'Nina NoRole (No job role)' });
    check(await field('Job Role').inputValue() === '' && JSON.stringify(await opts('Department')) === JSON.stringify(['No department']) && await page.getByTestId('perf-view').isDisabled()
      && /No job role is recorded/.test(await page.getByTestId('perf-chosen-note').innerText()), `${label}: no job role recorded: HR is asked to choose one`);
    await field('Job Role').selectOption({ label: 'Telecaller' });
    check(/Reported as Telecaller for this report only/.test(await page.getByTestId('perf-chosen-note').innerText()), `${label}: the chosen job role is for this report only`);
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-report').waitFor();
    q = lastCall('/employee-performance/report').query;
    check(q.profileId === 'n1' && q.reportAs === 'TELECALLER' && !q.departmentId && !q.designation, `${label}: the report asks for the employee as that job role`, q);
    await page.getByTestId('perf-daily-table').waitFor();
    check(/Nina NoRole/.test(await page.getByTestId('perf-report').innerText()) && /total hot leads/i.test(await page.getByTestId('perf-daily-table').innerText()), `${label}: with the Telecaller parameters`);
    await download('Download Individual PDF');
    q = lastCall('/employee-performance/pdf').query;
    check(q.scope === 'INDIVIDUAL' && q.profileId === 'n1' && q.reportAs === 'TELECALLER', `${label}: the individual PDF follows the chosen job role`, q);
    await field('Job Role').selectOption({ label: 'Sales Executive' });
    await field('Employee Name').selectOption({ label: 'Asha Telecaller (Telecaller)' });
    check(await field('Job Role').inputValue() === 'TELECALLER', `${label}: another employee brings their own job role back`);

    // the period is a real range
    await page.getByRole('button', { name: 'Custom', exact: true }).click();
    await page.getByLabel('From date').fill('2026-01-01');
    await page.getByLabel('To date').fill('2026-12-01');
    check(await page.getByRole('alert').filter({ hasText: '93 days' }).isVisible() && await page.getByTestId('perf-view').isDisabled(), `${label}: a period over 93 days is refused on screen`);

    // opt-in pictures (PERF_SHOT_DIR): the Daily report of one employee of each job role, from the fake API's sample employees
    if (process.env.PERF_SHOT_DIR && label === 'desktop') {
      state.empty = false; state.fail = false;
      await page.getByRole('button', { name: 'Daily', exact: true }).click();
      for (const [who, file] of [['Asha Telecaller (Telecaller)', 'telecaller'], ['Bina Associate (Business Associate)', 'business-associate'], ['Sunil Executive (Sales Executive)', 'sales-executive']]) {
        await field('Employee Name').selectOption({ label: who });
        await page.getByTestId('perf-view').click();
        await page.getByTestId('perf-report').waitFor();
        await page.waitForTimeout(150);
        await page.getByTestId('hr-employee-performance').screenshot({ path: path.join(process.env.PERF_SHOT_DIR, `daily-${file}.png`) });
      }
      await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    }

    // HR's Weekly report of ONE employee is date by date, with the parameters of their job role only; the PDF asks for the single-page layout
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    const ROLE_LABELS = { 'Asha Telecaller (Telecaller)': ['Total Calls', 'Total Call Duration', 'Total Hot Leads', 'Total Demos Scheduled', 'Total Demos Attempted'],
      'Bina Associate (Business Associate)': ['Total Connected Calls', 'Total Leads', 'Total Call Duration', 'Total Demos Given', 'Total Proposals Sent', 'Total Daily Follow-ups', 'Total Amount Proposed', 'Total Amount Received'],
      'Sunil Executive (Sales Executive)': ['Total Unique Visits', 'Total Demos', 'Total Shops Covered', 'Total Proposals Sent', 'Total Amount Proposed', 'Total Amount Received'] };
    state.crocFail = false;
    const seen = [];
    for (const [who, labels] of Object.entries(ROLE_LABELS)) {
      await field('Employee Name').selectOption({ label: who });
      await page.getByTestId('perf-view').click();
      await page.getByTestId('perf-daily-table').waitFor();
      const heads = (await page.getByTestId('perf-daily-table').locator('thead th').allTextContents()).map(x => x.trim());
      seen.push(heads.join('|'));
      check(heads.join('|') === ['Date', ...labels].join('|'), `${label}: ${who}: the Weekly table has exactly the parameters of that job role`, heads);
      check(await page.getByTestId('perf-daily-row').count() === 7 && /Weekly Total/.test(await page.getByTestId('perf-daily-total').innerText()), `${label}: ${who}: a row for each of the seven dates and the weekly total`);
      check(await page.getByTestId('perf-employee-row').count() === 0, `${label}: ${who}: and not the one-row-per-employee table`);
    }
    check(new Set(seen).size === 3, `${label}: the three job roles do not get the same report`, seen);
    await page.getByRole('button', { name: /Download Individual PDF/ }).click();
    await page.waitForFunction(() => true);
    await page.waitForTimeout(300);
    check(lastCall('/employee-performance/pdf').query.layout === 'weekly' && lastCall('/employee-performance/pdf').query.scope === 'INDIVIDUAL', `${label}: the individual PDF of a weekly report asks for the date-by-date landscape layout`, lastCall('/employee-performance/pdf').query);
    await page.getByRole('button', { name: 'Monthly', exact: true }).click();
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-report').waitFor();
    check(await page.getByTestId('perf-daily-table').count() === 0, `${label}: Monthly keeps the one-row table (the date-by-date table is for the Weekly report)`);
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();

    // the other states
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    await field('Employee Name').selectOption({ label: 'All Employees' });
    await field('Job Role').selectOption({ label: 'All Job Roles' });
    await field('Department').selectOption({ label: 'Wabastore' });
    state.empty = true;
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-empty').waitFor();
    check(true, `${label}: nobody matching says so`);
    state.empty = false; state.fail = true;
    await page.getByTestId('perf-view').click();
    await page.getByRole('alert').filter({ hasText: 'cannot open this report' }).waitFor();
    check(await page.getByTestId('perf-employee-row').count() === 0, `${label}: the database's refusal is shown and no figures`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the page does not scroll sideways (the tables scroll in their boxes)`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== EMPLOYEE PERFORMANCE BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser?.close(); srv.close(); }
