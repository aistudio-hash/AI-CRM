// Browser test of the confirmation / internship review screens (docs/hr-dashboard-upgrade.md), at desktop and phone width: HR's Employee
// Confirmations (HR-only since 20270321000100: no Department Head / CEO columns, a Confirm column whose button confirms in the database), a review
// page with HR's approval and decision, the Internship Reviews list that keeps its three reports, and the Department Head's internship queue and
// evaluation form (draft, submit). The components are the real ones; the API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the HR reviews browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/hr_reviews_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const ID = '11111111-1111-1111-1111-111111111111';
const person = (id, name) => ({ id, name, active: true });
const baseRow = () => ({
  id: ID, cycleType: 'PROBATION', profileId: 'p1', employeeName: 'Asha Verma', employeeCode: 'EMP-0042', departmentId: 'd1', department: 'Wabastore',
  designation: 'Telecaller', employmentType: 'Full-Time', joiningDate: '2026-09-14', periodMonths: 6, originalEnd: '2027-03-14', dueDate: '2027-03-14', daysLeft: 4,
  round: 1, status: 'PENDING', overall: 'OVERDUE', reviewStarted: true, configIssue: null,
  dh: { reviewer: null, status: 'NOT_STARTED' }, ceo: { reviewer: null, status: 'NOT_STARTED' },
  hr: { reviewer: person('r1', 'Payal HR'), status: 'NOT_STARTED' }, decision: null, decidedAt: null, holdNextReview: null, extensionCount: 0,
  confirmedAt: null, confirmedBy: null, confirmedDaysLate: null
});
// the Department Head's internship review (their queue lists internships only)
const internRow = () => ({ ...baseRow(), cycleType: 'INTERNSHIP', periodMonths: 3, overall: 'IN_REVIEW', dh: { reviewer: person('h1', 'Ravi Head'), status: 'NOT_STARTED' },
  ceo: { reviewer: person('c1', 'Kiran CEO'), status: 'NOT_STARTED' } });
let mode = 'hr';
let canConfirmFlag = true;
let extendFails = false;
let calls = [];
let selfConfirm = false;
let everybody = false; // the answer after 20270716000100: HR's own row and the employees without a record
let row;
let evals;
function detail() {
  return {
    ...row, myRole: mode === 'hr' ? 'HR' : 'DH', isHr: mode === 'hr', canDecide: mode === 'hr' && (row.status === 'PENDING' || row.status === 'ON_HOLD'), canDecideException: mode === 'hr',
    canReassign: mode === 'hr',
    employee: { name: row.employeeName, code: row.employeeCode, email: null, department: row.department, designation: row.designation, employmentType: row.employmentType,
      joiningDate: row.joiningDate, periodMonths: 6, originalEnd: row.originalEnd, currentEnd: row.dueDate, team: 'Sales', salesSubRole: 'TELECALLER' },
    attendance: { from: '2026-09-14', to: '2027-03-10', workingDays: 120, presentDays: 112, halfDays: 2, absentDays: 3, approvedLeaveDays: 5, lateArrivals: 7, earlyDepartures: 1,
      missingPunchOut: 1, discrepancies: 1, netMinutes: 51000, breakMinutes: 4800 },
    work: null, evaluations: evals, extensions: [], decisions: [], assignments: [], reminders: [{ kind: 'REVIEW_FIRST', to: 'Ravi Head', role: 'DH', status: 'FAILED', error: 'SMTP error 550', sentAt: null, sendAfter: '2027-03-04T04:30:00Z' }],
    meetings: [], confirmationEmail: null, hrPeople: [{ id: 'h1', name: 'Ravi Head', role: 'DEPARTMENT_HEAD' }, { id: 'h2', name: 'Meena Head', role: 'DEPARTMENT_HEAD' }]
  };
}
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body });
  if (p === '/hr/reviews' && req.method === 'GET') {
    const q = Object.fromEntries(u.searchParams);
    const open = row.status === 'PENDING' || row.status === 'ON_HOLD';
    const rows = q.pendingRole === 'DH' || (q.window === 'UPCOMING' && row.status === 'PENDING') || (q.window === 'OVERDUE' && row.overall !== 'OVERDUE')
      || (q.pendingRole === 'HR' && !open) ? [] : [row];
    // the cards are computed from the row like the database does: a confirmed row leaves Overdue / Pending and joins Confirmed
    const isOverdue = row.overall === 'OVERDUE', isConfirmed = row.status === 'CONFIRMING' || row.status === 'APPROVED';
    return ok(res, { today: '2027-03-10', canManage: true, canConfirm: canConfirmFlag, departments: [{ id: 'd1', name: 'Wabastore' }],
      rows: everybody ? [...rows, { ...baseRow(), id: '22222222-2222-2222-2222-222222222222', profileId: 'me', employeeName: 'Payal HR', self: true, canSelfConfirm: selfConfirm }] : rows,
      ...(everybody ? { withoutRecord: [
        { employeeKey: 'k1', profileId: 'k1', employeeName: 'Old Timer', employeeCode: 'EMP-0001', departmentId: 'd1', department: 'Wabastore', designation: 'Telecaller', employmentType: null, joiningDate: '2024-02-06', sixMonths: '2024-08-06', self: false, reason: 'JOINED_EARLIER' },
        { employeeKey: 'k2', profileId: 'k2', employeeName: 'No Date', employeeCode: 'EMP-0002', departmentId: 'd1', department: 'Wabastore', designation: null, employmentType: null, joiningDate: null, sixMonths: null, self: false, reason: 'NO_JOINING_DATE' }] } : {}),
      cards: { ...(everybody ? { withoutRecord: 2 } : {}), upcoming: 3, due10: 2, due4: 1, pendingDh: 0, pendingCeo: 1, pendingHr: isOverdue ? 1 : 0, overdue: isOverdue ? 1 : 0, confirmed: 5 + (isConfirmed ? 1 : 0), extended: 1, internshipsUpcoming: 0, configIssues: 0 } });
  }
  if (p === '/hr/reviews/mine') return ok(res, { today: '2027-03-10', rows: [{ ...row, myRole: 'DH', myStatus: evals.find(e => e.role === 'DH')?.status ?? 'NOT_STARTED', attendance: detail().attendance }] });
  if (p === `/hr/reviews/${ID}` && req.method === 'GET') return ok(res, detail());
  if (p === `/hr/reviews/${ID}/evaluation`) {
    const e = { id: 'e-dh', round: 1, role: 'DH', reviewer: person('h1', 'Ravi Head'), status: body.submit ? 'SUBMITTED' : 'DRAFT', ratings: body.ratings, answers: body.answers,
      recommendation: body.recommendation, submittedAt: body.submit ? '2027-03-10T06:00:00Z' : null, version: body.submit ? 1 : 0, returnedReason: null, returnedAt: null, returnedBy: null, updatedAt: '2027-03-10T06:00:00Z', versions: body.submit ? 1 : 0 };
    evals = [e, ...evals.filter(x => x.role !== 'DH')];
    row = { ...row, dh: { ...row.dh, status: e.status } };
    return ok(res, detail());
  }
  if (p === `/hr/reviews/${ID}/confirm` && req.method === 'POST') {
    if (row.status === 'CONFIRMING') return ok(res, { ...detail(), duplicate: true });
    row = { ...row, status: 'CONFIRMING', overall: 'CONFIRMING', decision: 'CONFIRM', hr: { ...row.hr, status: 'CONFIRMED' }, confirmedAt: '2027-03-18T06:00:00Z',
      confirmedBy: person('r1', 'Payal HR'), confirmedDaysLate: 4 };
    return ok(res, detail());
  }
  if (p === `/hr/reviews/${ID}/extend` && req.method === 'POST') {
    if (extendFails) return fail(res, 409, 'CONFLICT', 'The probation end date changed to 20 Mar 2027 since you opened this. Reload the page and try again.');
    if (!(row.status === 'PENDING' || row.status === 'ON_HOLD')) return fail(res, 409, 'CONFLICT', 'This employee is already confirmed, so the probation can no longer be extended.');
    const end = new Date(Date.UTC(2027, 2, 14 + (body.days ?? 0)));
    const dueDate = body.newDate ?? end.toISOString().slice(0, 10);
    const left = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse('2027-03-10T00:00:00Z')) / 86400000);
    row = { ...row, dueDate, daysLeft: left, round: row.round + 1, extensionCount: row.extensionCount + 1, status: 'PENDING', reviewStarted: false, overall: left < 0 ? 'OVERDUE' : 'UPCOMING' };
    return ok(res, { ...detail(), duplicate: false, notice: 'E-mails are in dry-run mode on the server, so the extension e-mail was not really sent.' });
  }
  if (p === `/hr/reviews/${ID}/decide`) {
    row = { ...row, status: 'ON_HOLD', overall: 'ON_HOLD', decision: 'HOLD' };
    return ok(res, detail());
  }
  fail(res, 404, 'NOT_FOUND', `no fake for ${req.method} ${p}`);
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => api(req, res, raw ? JSON.parse(raw) : undefined));
    return;
  }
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
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });

    // ---- everybody is on the page (20270716000100)
    mode = 'hr'; canConfirmFlag = true; everybody = true; row = { ...baseRow(), daysLeft: -4 }; evals = [];
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    const everyone = page.getByTestId(label === 'desktop' ? 'review-table' : 'review-list-mobile');
    await everyone.waitFor();
    check(await everyone.getByTestId('without-record').count() === 2, `${label}: employees without a record are listed`);
    check(/Six months completed; no confirmation recorded/.test(await everyone.innerText()) && /Joining date missing/.test(await everyone.innerText()), `${label}: with the reason`);
    check(await everyone.getByTestId('own-confirmation').count() === 1 && await everyone.getByTestId('confirm-employee').count() === 1 && await everyone.getByTestId('extend-employee').count() === 1,
      `${label}: HR's own row is shown without Confirm and Extend`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${label}.png`, fullPage: true });
    await page.getByRole('button', { name: /No confirmation record/ }).click();
    await page.waitForTimeout(100);
    check(calls.at(-1)?.query.status === 'NO_RECORD', `${label}: the card filters them on the server`, calls.at(-1));
    selfConfirm = true;
    await page.getByRole('button', { name: /No confirmation record/ }).click();
    await everyone.getByRole('button', { name: 'Confirm Payal HR' }).click();
    await page.getByText('Confirm your own employment?').waitFor();
    check(await everyone.getByTestId('extend-employee').count() === 1, `${label}: a named HR member confirms herself after a warning, and still cannot extend herself`);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    selfConfirm = false;
    everybody = false;

    // ---- HR: Employee Confirmations (HR only)
    mode = 'hr'; canConfirmFlag = true; calls = []; row = { ...baseRow(), daysLeft: -4 }; evals = [];
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await page.getByTestId('review-cards').waitFor();
    const cards = await page.getByTestId('review-cards').innerText();
    check(/Due within 4 days\s*1/.test(cards), `${label}: the summary cards show the counts`);
    check(await page.getByTestId('card-pending-dh').count() === 0 && await page.getByTestId('card-pending-ceo').count() === 0 && !/Pending CEO reviews/.test(cards),
      `${label}: no Department Head / CEO cards on Employee Confirmations`);
    await page.getByRole('button', { name: /Upcoming confirmations/ }).click();
    await page.getByText('No confirmations match these filters.').waitFor();
    check(calls.some(c => c.path === '/hr/reviews' && c.query.window === 'UPCOMING' && c.query.type === 'PROBATION'), `${label}: a card filters the list on the server`, calls.at(-1));
    await page.getByRole('button', { name: /Upcoming confirmations/ }).click();
    if (label === 'desktop') {
      await page.getByTestId('review-table').waitFor();
      const heads = await page.getByTestId('review-table').locator('thead th').allInnerTexts();
      check(JSON.stringify(heads.map(h => h.trim())) === JSON.stringify(['Employee', 'Department', 'Designation', 'Type', 'Joining Date', 'Confirmation Date', 'Remaining', 'Status', 'Extend', 'Confirm']),
        `${label}: the columns are Employee ... Remaining, Status, Extend, Confirm (Extend right before Confirm; no HR, Department Head or CEO column)`, heads);
      check(/4 days overdue/.test(await page.getByTestId('review-table').innerText()), `${label}: the overdue row says how late it is`);
    } else {
      await page.getByTestId('review-list-mobile').waitFor();
      const m = await page.getByTestId('review-list-mobile').innerText();
      check(!/DH|CEO|\bHR\b/.test(m) && /Overdue/.test(m), `${label}: the phone card has no HR / Department Head / CEO line, only the status`, m);
    }
    // Confirm: the in-app confirmation, then the request; the row turns Confirmed
    const list = page.getByTestId(label === 'desktop' ? 'review-table' : 'review-list-mobile');
    check(/Overdue\s*1/.test(await page.getByTestId('review-cards').innerText()) && /Pending HR decisions\s*1/.test(await page.getByTestId('review-cards').innerText()),
      `${label}: before confirming, the Overdue and Pending cards count the employee`);
    await list.getByTestId('confirm-employee').click();
    const dlg = page.getByRole('dialog').filter({ hasText: 'Are you sure you want to confirm this employee?' });
    check(/4 days overdue/.test(await dlg.innerText()) && /joining date and the confirmation due date stay as they are/.test(await dlg.innerText()) && /Asha Verma/.test(await dlg.innerText()),
      `${label}: the Confirm dialog asks "Are you sure...", names the employee, shows how overdue, and says the dates do not change`);
    // Cancel sends nothing
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await dlg.waitFor({ state: 'detached' });
    check(calls.filter(c => c.path === `/hr/reviews/${ID}/confirm`).length === 0 && await list.getByTestId('confirm-employee').count() === 1, `${label}: Cancel sends no request and keeps the Confirm button`);
    await list.getByTestId('confirm-employee').click();
    await dlg.getByRole('button', { name: 'Confirm Employee' }).click();
    await page.getByText('Asha Verma is confirmed.').first().waitFor();
    check(calls.filter(c => c.path === `/hr/reviews/${ID}/confirm` && c.method === 'POST').length === 1, `${label}: one confirm request is sent`);
    await list.getByTestId('confirmed-label').waitFor();
    const after = await list.innerText();
    check(/Confirmed/.test(after) && /Completed/.test(after) && /4 days late/.test(after) && /Payal HR/.test(after) && !/overdue/i.test(after) && await page.getByTestId('confirm-employee').count() === 0,
      `${label}: the row shows Confirmed, Remaining "Completed" (with who / when / how late), no overdue days and no Confirm button`, after);
    check(await list.getByTestId('confirmed-label').isDisabled() && /Confirmed ✓/.test(await list.getByTestId('confirmed-label').innerText()), `${label}: the Confirm button is replaced by a disabled "Confirmed ✓"`);
    const cardsAfter = await page.getByTestId('review-cards').innerText();
    check(/Overdue\s*0/.test(cardsAfter) && /Pending HR decisions\s*0/.test(cardsAfter) && /Confirmed\s*6/.test(cardsAfter), `${label}: the Overdue and Pending cards drop and Confirmed rises, without a page refresh`, cardsAfter);
    check(calls.filter(c => c.path === '/hr/reviews').length >= 3, `${label}: the list was reloaded from the server after confirming`);
    await page.getByRole('button', { name: /^Overdue/ }).click();
    await page.getByText('No confirmations match these filters.').waitFor();
    check(true, `${label}: the confirmed employee is gone from the Overdue filter`);
    await page.getByRole('button', { name: /^Overdue/ }).click();
    await page.getByTestId(label === 'desktop' ? 'review-table' : 'review-list-mobile').waitFor();

    // an employee who is not due yet: no Confirm button, "Not yet due"
    row = { ...baseRow(), daysLeft: 19, overall: 'UPCOMING', reviewStarted: false, hr: { reviewer: null, status: 'NOT_STARTED' } };
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await page.getByTestId(label === 'desktop' ? 'review-table' : 'review-list-mobile').waitFor();
    check(await list.getByTestId('confirm-employee').count() === 0 && /Not yet due/.test(await list.getByTestId('not-yet-due').innerText()), `${label}: an upcoming employee (19 days) shows "Not yet due", no Confirm button`);
    // five days left: Pending, with a Confirm button
    row = { ...baseRow(), daysLeft: 5, overall: 'AWAITING_HR_DECISION' };
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await list.getByTestId('confirm-employee').waitFor();
    check(/Pending/.test(await page.getByTestId(label === 'desktop' ? 'review-table' : 'review-list-mobile').innerText()), `${label}: a pending employee (5 days) shows Pending and a Confirm button`);
    // a viewer who may not confirm gets no button
    canConfirmFlag = false;
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await page.getByTestId(label === 'desktop' ? 'review-table' : 'review-list-mobile').waitFor();
    check(await page.getByTestId('confirm-employee').count() === 0, `${label}: someone who is not authorized to confirm sees no Confirm button`);
    check(await page.getByTestId('confirm-no-access').count() > 0 && await page.getByTestId('confirm-no-access').first().innerText() === 'No access', `${label}: and the Confirm column says "No access" instead of a bare dash`);
    canConfirmFlag = true;

    // ---- Extend (20270423000300): a column before Confirm, a modal with the duration choices, the revised date, a reason; the row then shows "Probation Extended"
    extendFails = false; canConfirmFlag = true; calls = [];
    row = { ...baseRow(), daysLeft: 4, overall: 'AWAITING_HR_DECISION' };
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await list.getByTestId('extend-employee').waitFor();
    check(await list.getByTestId('extend-employee').count() === 1 && await list.getByTestId('confirm-employee').count() === 1, `${label}: an unconfirmed employee has both an Extend and a Confirm button`);
    await list.getByTestId('extend-employee').click();
    const modal = page.getByTestId('extend-modal');
    await modal.waitFor();
    const mt = await modal.innerText();
    check(/Asha Verma/.test(mt) && /EMP-0042/.test(mt) && /14 Sept? 2026|14 Sep 2026/.test(mt) && /14 Mar 2027/.test(mt), `${label}: the modal shows the employee, joining date and current end date`, mt);
    const opts = await modal.getByTestId('extend-duration').locator('option').allInnerTexts();
    check(JSON.stringify(opts) === JSON.stringify(['15 days', '30 days', '60 days', '90 days', 'Custom date']), `${label}: the duration choices are 15/30/60/90 days and a custom date`, opts);
    check(/13 Apr 2027/.test(await modal.getByTestId('extend-revised-end').innerText()), `${label}: the revised end date is calculated (14 Mar + 30 days = 13 Apr 2027)`);
    await modal.getByTestId('extend-duration').selectOption('60');
    check(/13 May 2027/.test(await modal.getByTestId('extend-revised-end').innerText()), `${label}: it follows the chosen duration (60 days = 13 May 2027)`);
    check(await modal.getByTestId('extend-confirm').isDisabled(), `${label}: Confirm Extension stays disabled until a reason is given`);
    await modal.getByTestId('extend-reason').fill('abc');
    check(await modal.getByTestId('extend-confirm').isDisabled(), `${label}: a too-short reason is not enough`);
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await modal.waitFor({ state: 'detached' });
    check(calls.filter(c => c.path.endsWith('/extend')).length === 0, `${label}: Cancel sends nothing`);
    // a failure keeps the modal open and shows the server's message
    extendFails = true;
    await list.getByTestId('extend-employee').click();
    await modal.waitFor();
    await modal.getByTestId('extend-reason').fill('Targets not met; agreed a plan');
    await modal.getByTestId('extend-confirm').click();
    await modal.getByTestId('extend-error').waitFor();
    check(/changed to 20 Mar 2027/.test(await modal.getByTestId('extend-error').innerText()) && await modal.getByTestId('extend-confirm').isEnabled(), `${label}: a refused extension keeps the modal open with the server's message`);
    extendFails = false;
    await modal.getByTestId('extend-duration').selectOption('custom');
    check(await modal.getByTestId('extend-confirm').isDisabled(), `${label}: a custom extension needs a date`);
    await modal.getByTestId('extend-custom-date').fill('2027-03-05');
    check(await modal.getByTestId('extend-confirm').isDisabled(), `${label}: a date before the current end is not accepted`);
    await modal.getByTestId('extend-custom-date').fill('2027-04-30');
    check(/30 Apr 2027/.test(await modal.getByTestId('extend-revised-end').innerText()), `${label}: a custom date is shown as the revised end date`);
    await modal.getByTestId('extend-confirm').click();
    await modal.waitFor({ state: 'detached' });
    const ext = calls.filter(c => c.path === `/hr/reviews/${ID}/extend` && c.method === 'POST').at(-1);
    check(ext.body.newDate === '2027-04-30' && ext.body.expectedEnd === '2027-03-14' && ext.body.days === undefined && /Targets not met/.test(ext.body.reason), `${label}: the request carries the date, the reason and the end date the screen showed`, ext.body);
    await page.getByText(/Asha Verma's probation is extended to 30 Apr 2027/).first().waitFor();
    const afterExt = await list.innerText();
    check(/30 Apr 2027/.test(afterExt) && /Probation Extended/.test(afterExt) && (label === 'phone' || /was 14 Mar 2027/.test(afterExt)) && !/overdue/i.test(afterExt), `${label}: the row shows the revised date, "Probation Extended" and no overdue mark`, afterExt);
    check(await list.getByTestId('confirm-employee').count() === 1, `${label}: the employee stays eligible for Confirm after an extension`);
    check(calls.filter(c => c.path === '/hr/reviews').length >= 2, `${label}: the list was reloaded from the server after extending`);
    // a viewer who may not confirm cannot extend either
    canConfirmFlag = false;
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await list.getByTestId('extend-no-access').first().waitFor();
    check(await page.getByTestId('extend-employee').count() === 0, `${label}: an unauthorized viewer sees no Extend button ("No access")`);
    canConfirmFlag = true;
    // a confirmed employee has no Extend
    row = { ...baseRow(), status: 'CONFIRMING', overall: 'CONFIRMING', confirmedAt: '2027-03-18T06:00:00Z', confirmedBy: person('r1', 'Payal HR'), confirmedDaysLate: 4 };
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    await list.getByTestId('confirmed-label').waitFor();
    check(await page.getByTestId('extend-employee').count() === 0, `${label}: a confirmed employee cannot be extended`);

    // the review page: HR's approval only, and HR's decision
    row = { ...baseRow(), daysLeft: 4, overall: 'AWAITING_HR_DECISION' };
    await page.goto(base);
    await page.evaluate(() => window.mountHr('PROBATION'));
    const openBtn = label === 'phone' ? page.getByTestId('review-list-mobile').getByRole('button').first() : page.getByRole('button', { name: 'Asha Verma, view details' });
    await openBtn.click();
    await page.getByTestId('review-detail').waitFor();
    const reports = await page.getByTestId('review-reports').innerText();
    check(/approved by HR only/.test(reports) && /Payal HR/.test(reports) && !/Kiran CEO|Ravi Head/.test(reports), `${label}: the review page shows HR's approval only`, reports);
    check(/112/.test(await page.getByTestId('review-attendance').innerText()), `${label}: the attendance summary is shown`);
    check(/No task records for this period/.test(await page.getByTestId('review-detail').innerText()), `${label}: missing task data is not shown as zero`);
    check(/some failed/.test(await page.getByTestId('review-history').innerText()), `${label}: a failed reminder is flagged in the history`);
    check(!/Both management reports are required/.test(await page.getByTestId('decision-form').innerText()), `${label}: the decision does not wait for management reports`);
    await page.getByTestId('decision-select').selectOption('HOLD');
    await page.getByTestId('decision-reason').fill('Waiting for the project result');
    await page.locator('input[type="date"]').last().fill('2027-04-01');
    await page.getByRole('button', { name: 'Record decision' }).click();
    await page.getByRole('dialog').filter({ hasText: 'Keep decision on hold' }).getByRole('button', { name: 'Keep decision on hold' }).click();
    await page.getByText('Decision recorded: Keep decision on hold.').first().waitFor();
    const hold = calls.filter(c => c.path.endsWith('/decide')).at(-1);
    check(hold.body.decision === 'HOLD' && hold.body.nextReviewDate === '2027-04-01', `${label}: on hold sends the next review date`, hold.body);
    check(/On hold/.test(await page.getByTestId('review-detail').innerText()), `${label}: the review now shows "On hold" (and can still be decided later)`);
    const wideHr = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wideHr <= 1, `${label}: no sideways scrolling (HR)`, wideHr);

    // ---- HR: Internship Reviews keep the Department Head / CEO reports
    row = internRow(); evals = [];
    await page.goto(base);
    await page.evaluate(() => window.mountHr('INTERNSHIP'));
    await page.getByTestId('card-pending-dh').waitFor();
    if (label === 'desktop') {
      const iheads = await page.getByTestId('review-table').locator('thead th').allInnerTexts();
      check(iheads.includes('Department Head') && iheads.includes('CEO') && !iheads.includes('Confirm'), `${label}: Internship Reviews still show the Department Head and CEO columns`, iheads);
    }

    // ---- the Department Head
    mode = 'dh'; calls = []; row = internRow(); evals = [];
    await page.goto(base);
    await page.evaluate(() => window.mountMine());
    await page.getByTestId('my-reviews').waitFor();
    check(/112\/120 days present/.test(await page.getByTestId('my-reviews').innerText()), `${label}: the queue shows the attendance line`);
    await page.getByRole('button', { name: 'Submit review' }).click();
    await page.getByTestId('review-form').waitFor();
    await page.locator('#rate-calling').selectOption('4');
    await page.locator('#rate-work_quality').selectOption('na');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByText('Draft saved. It is not submitted yet.').first().waitFor();
    check(calls.some(c => c.path.endsWith('/evaluation') && c.body.submit === false && c.body.ratings.calling === 4 && c.body.ratings.work_quality === null && c.body.role === 'DH'),
      `${label}: a draft is saved with the ratings ("not applicable" is null)`);
    await page.getByRole('radio', { name: 'Successfully complete internship', exact: true }).check();
    await page.getByRole('button', { name: 'Submit evaluation' }).click();
    await page.getByRole('dialog').filter({ hasText: 'Submit your Department Head evaluation?' }).getByRole('button', { name: 'Submit evaluation' }).click();
    await page.getByText('Evaluation submitted to HR.').first().waitFor();
    check(calls.some(c => c.path.endsWith('/evaluation') && c.body.submit === true && c.body.recommendation === 'COMPLETE'), `${label}: submitting sends the recommendation`);
    check(await page.getByTestId('review-form').count() === 0, `${label}: after submitting the form is closed (no silent change)`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 1, `${label}: no sideways scrolling`, wide);
    check(errors.length === 0, `${label}: no script errors and no browser dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} HR REVIEW BROWSER CHECKS PASSED ===`);
