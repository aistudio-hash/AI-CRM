// Browser test of HR > Team Members and the Internship Reviews Confirm column (migration 20270324000100), at desktop and phone width: the table,
// the Intern / Employee switch (with the in-app confirmation), the Completion Date / Email Status / Confirmation columns, the overdue highlight,
// Retry of a failed e-mail, and Confirm, which calls the server and shows the row as Confirmed after the list is loaded again. The API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Team Members browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/hr_team_members_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub }));
    b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/hr_team_members_auth_stub.ts') }));
  } }]
});
const bundle = built.outputFiles[0].text;

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
let calls; let members; let interns;
const reset = () => {
  calls = [];
  members = [
    { employeeKey: A, profileId: A, name: 'Riya Sen', email: 'riya@example.com', departmentId: 'd1', department: 'Wabastore', designation: 'Telecaller',
      joiningDate: '2026-08-20', memberType: 'EMPLOYEE', internshipStatus: null, completionDate: null, isSelf: false },
    { employeeKey: B, profileId: B, name: 'Payal Chinchghare', email: 'payal@example.com', departmentId: 'd2', department: 'HR', designation: 'HR Assistant',
      joiningDate: '2026-01-05', memberType: 'EMPLOYEE', internshipStatus: null, completionDate: null, isSelf: true }
  ];
  interns = [];
};
const internRow = () => ({
  employeeKey: A, cycleId: 'c1', profileId: A, name: 'Riya Sen', email: 'riya@example.com', departmentId: 'd1', department: 'Wabastore', designation: 'Telecaller',
  employmentType: 'INTERN', hrStatus: 'Intern', active: true, joiningDate: '2026-08-20', dueDate: '2026-11-20', originalDueDate: '2026-11-20', durationDays: 92,
  datesConfirmed: true, dueDateManual: false, internshipStatus: 'OVERDUE', reviewStatus: 'PENDING', reviewNotes: null, cycleStatus: 'PENDING', round: 1, completedOn: null,
  withdrawnAt: null, daysLeft: null, daysOverdue: 11, canConfirm: true, emailStatus: 'FAILED', emailKind: 'INTERNSHIP_OVERDUE', emailSentAt: '2026-11-21T04:00:00Z',
  emailFailed: 1, confirmedAt: null, confirmedBy: null, overdueDaysAtCompletion: null
});
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  const q = Object.fromEntries(u.searchParams);
  calls.push({ method: req.method, path: p, query: q, body });
  if (p === '/hr/internships/access') return ok(res, { allowed: true });
  if (p === '/hr/team-members') {
    const rows = members.filter(m => !q.memberType || m.memberType === q.memberType);
    return ok(res, { rows, total: rows.length, page: 1, pageSize: 50, departments: [{ id: 'd1', name: 'Wabastore' }, { id: 'd2', name: 'HR' }],
      counts: { INTERN: members.filter(m => m.memberType === 'INTERN').length, EMPLOYEE: members.filter(m => m.memberType === 'EMPLOYEE').length } });
  }
  if (p === '/hr/internships/type') {
    members = members.map(m => m.employeeKey === body.employeeKey ? { ...m, memberType: body.type, internshipStatus: body.type === 'INTERN' ? 'OVERDUE' : null, completionDate: body.type === 'INTERN' ? '2026-11-20' : null } : m);
    if (body.type === 'INTERN') interns = [internRow()]; else interns = [];
    return ok(res, { employeeKey: body.employeeKey, employmentType: body.type, hrStatus: body.type === 'INTERN' ? 'Intern' : 'Full-Time', internship: body.type === 'INTERN' ? interns[0] : null });
  }
  if (p === '/hr/internships') {
    const rows = interns.filter(r => !q.internshipStatus || r.internshipStatus === q.internshipStatus);
    const counts = {}; for (const r of interns) counts[r.internshipStatus] = (counts[r.internshipStatus] ?? 0) + 1;
    return ok(res, { today: '2026-12-01', rows, counts, departments: [{ id: 'd1', name: 'Wabastore' }] });
  }
  if (p === `/hr/internships/${A}/retry-email`) { interns = [{ ...interns[0], emailStatus: 'PENDING', emailFailed: 0 }]; return ok(res, interns[0]); }
  if (p === `/hr/internships/${A}/confirm`) {
    if (interns[0].internshipStatus === 'COMPLETED') return fail(res, 409, 'CONFLICT', 'This internship is already completed.');
    interns = [{ ...interns[0], internshipStatus: 'COMPLETED', cycleStatus: 'COMPLETED', reviewStatus: 'COMPLETED', daysOverdue: null, canConfirm: false, completedOn: '2026-11-20',
      confirmedAt: '2026-12-01T06:00:00Z', confirmedBy: 'Payal Chinchghare', overdueDaysAtCompletion: 11 }];
    return ok(res, interns[0]);
  }
  if (p === `/hr/internships/${A}`) {
    return ok(res, { ...interns[0], suggestedDueDate: '2026-11-20', defaultMonths: 3,
      history: [{ action: 'CONFIRMED', details: { completionDate: '2026-11-20', daysOverdue: 11 }, at: '2026-12-01T06:00:00Z', by: 'Payal Chinchghare' }],
      extensions: [], emails: [{ kind: 'INTERNSHIP_OVERDUE', to: 'riya@example.com', status: 'SENT', queuedAt: '2026-11-21T04:00:00Z', sentAt: '2026-11-21T04:00:00Z', error: null }] });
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

    // ---- Team Members
    reset();
    await page.goto(base);
    await page.evaluate(() => window.mountTeam());
    await page.getByTestId('team-member-table').waitFor();
    const heads = await page.getByTestId('team-member-table').locator('thead th').allInnerTexts();
    check(JSON.stringify(heads.map(h => h.trim().toUpperCase())) === JSON.stringify(['EMPLOYEE / INTERN NAME', 'DEPARTMENT', 'DESIGNATION', 'JOINING DATE', 'EMAIL ADDRESS', 'MEMBER TYPE', 'ACTION']),
      `${label}: the Team Members columns`, heads);
    const rowA = page.getByTestId(`tm-row-${A}`);
    check(/Riya Sen/.test(await rowA.innerText()) && /riya@example.com/.test(await rowA.innerText()) && /Employee/.test(await rowA.getByTestId('tm-type').innerText()),
      `${label}: a member with e-mail and member type Employee`);
    check(await rowA.getByTestId('tm-set-EMPLOYEE').isDisabled() && !(await rowA.getByTestId('tm-set-INTERN').isDisabled()), `${label}: the current type is selected, the other one can be chosen`);
    check(/Your own record/.test(await page.getByTestId(`tm-row-${B}`).innerText()), `${label}: HR cannot change their own type`);
    await rowA.getByTestId('tm-set-INTERN').click();
    await page.getByRole('dialog').filter({ hasText: 'Mark Riya Sen as an Intern?' }).getByRole('button', { name: 'Mark as Intern' }).click();
    await page.getByText(/is now an Intern and is in Internship Reviews/).first().waitFor();
    check(calls.some(c => c.path === '/hr/internships/type' && c.body?.employeeKey === A && c.body?.type === 'INTERN'), `${label}: Intern calls the server`);
    await rowA.getByTestId('tm-set-INTERN').and(page.locator('[aria-pressed="true"]')).waitFor();
    check(/Intern/.test(await rowA.getByTestId('tm-type').innerText()) && /Overdue/.test(await rowA.getByTestId('tm-type').innerText()), `${label}: the row shows Intern and its internship status`);

    // ---- Internship Reviews: the new columns, Retry and Confirm
    await page.goto(base);
    await page.evaluate(() => window.mountInterns());
    await page.getByTestId('intern-table').waitFor();
    const ih = await page.getByTestId('intern-table').locator('thead th').allInnerTexts();
    check(JSON.stringify(ih.map(h => h.trim().toUpperCase())) === JSON.stringify(['INTERN NAME', 'DEPARTMENT', 'JOINING DATE', 'COMPLETION DATE', 'INTERNSHIP STATUS', 'EMAIL STATUS', 'CONFIRMATION', 'ACTION']),
      `${label}: the Internship Reviews columns`, ih);
    const row = page.getByTestId(`intern-row-${A}`);
    check(/11 days overdue/.test(await row.innerText()) && /Overdue/.test(await row.getByTestId('intern-status').innerText()) && /rose/.test(await row.getAttribute('class') ?? ''),
      `${label}: the overdue row is highlighted with the days overdue`);
    check(/Failed/.test(await row.getByTestId('intern-email-status').innerText()), `${label}: Email Status Failed`);
    await row.getByRole('button', { name: /Send the failed e-mail/ }).click();
    await page.getByText('The failed e-mail is being sent again.').first().waitFor();
    check(/Pending/.test(await row.getByTestId('intern-email-status').innerText()), `${label}: after Retry: Pending`);
    await row.getByTestId('intern-confirm').click();
    const dlg = page.getByRole('dialog').filter({ hasText: 'Confirm that the internship of Riya Sen has been completed?' });
    check(/11 days overdue/.test(await dlg.innerText()), `${label}: the confirmation dialog names the dates and the days overdue`);
    await dlg.getByRole('button', { name: 'Confirm completion' }).click();
    await page.getByText('The internship of Riya Sen is confirmed as completed.').first().waitFor();
    check(calls.filter(c => c.path === `/hr/internships/${A}/confirm` && c.method === 'POST').length === 1, `${label}: Confirm is one server call`);
    check(calls.findLastIndex(c => c.path === '/hr/internships') > calls.findIndex(c => c.path === `/hr/internships/${A}/confirm`), `${label}: the list is loaded again from the server`);
    await row.getByTestId('intern-confirmation').getByText(/Confirmed/).waitFor();
    const after = await row.innerText();
    check(/Completed/.test(after) && !/overdue/i.test(after) && /by Payal Chinchghare/.test(after) && await row.getByTestId('intern-confirm').count() === 0,
      `${label}: Completed, no overdue status, confirmed by whom, no Confirm button`, after);
    // reload: the state comes from the server
    await page.goto(base);
    await page.evaluate(() => window.mountInterns());
    await page.getByTestId('intern-table').waitFor();
    check(/Completed/.test(await page.getByTestId(`intern-row-${A}`).innerText()) && !/overdue/i.test(await page.getByTestId(`intern-row-${A}`).innerText()), `${label}: still Completed after a reload`);
    await page.getByTestId(`intern-row-${A}`).getByRole('button', { name: /View the internship history/ }).click();
    await page.getByTestId('intern-panel').waitFor();
    await page.getByTestId('intern-history').waitFor();
    const panel = await page.getByTestId('intern-panel').innerText();
    check(/Completion confirmed/.test(panel) && /was 11 days overdue/.test(panel) && /Payal Chinchghare/.test(panel), `${label}: View History shows the confirmation`, panel);
    await page.keyboard.press('Escape');

    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 1, `${label}: no sideways page scrolling`, wide);
    check(errors.length === 0, `${label}: no script errors and no browser dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} HR TEAM MEMBERS BROWSER CHECKS PASSED ===`);
