// Browser test of Delete CRM (migration 20270418000100) in HR > Team Members, at desktop and phone width: the red Delete CRM trigger beside Intern
// and Employee, the confirmation popup (the person's details from the server, the warning, the mandatory reason, Cancel / Confirm Delete), one
// request for a double click, the success notification, the person leaving the active list, the Deleted CRM Profiles tab and its columns, a server
// refusal shown in the popup, and nothing shown to a person the database does not allow. The API is a fake; the database tests prove the rules.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Delete CRM browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/delete_crm_profile_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub }));
    b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/delete_crm_profile_auth_stub.ts') }));
  } }]
});
const bundle = built.outputFiles[0].text;

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';
let calls; let members; let deleted; let refuse;
const reset = () => {
  calls = []; deleted = []; refuse = false;
  members = [
    { employeeKey: A, profileId: A, name: 'Riya Sen', email: 'riya@example.com', departmentId: 'd1', department: 'Wabastore', designation: 'Telecaller',
      joiningDate: '2026-08-20', memberType: 'EMPLOYEE', internshipStatus: null, completionDate: null, isSelf: false },
    { employeeKey: B, profileId: B, name: 'Payal Chinchghare', email: 'payal@example.com', departmentId: 'd2', department: 'HR', designation: 'HR Assistant',
      joiningDate: '2026-01-05', memberType: 'EMPLOYEE', internshipStatus: null, completionDate: null, isSelf: true },
    { employeeKey: C, profileId: C, name: 'Arjun Mehta', email: 'arjun@example.com', departmentId: 'd1', department: 'Wabastore', designation: 'Sales Executive',
      joiningDate: '2026-03-01', memberType: 'EMPLOYEE', internshipStatus: null, completionDate: null, isSelf: false }
  ];
};
const card = m => ({ id: m.profileId, name: m.name, employeeId: `EMP-${m.profileId.slice(0, 8).toUpperCase()}`, email: m.email, departmentId: m.departmentId,
  department: m.department, designation: m.designation, role: 'TEAM_MEMBER', status: 'ACTIVE' });
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
async function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  calls.push({ method: req.method, path: p, body, auth: req.headers.authorization });
  if (p === '/hr/internships/access') return ok(res, { allowed: true });
  if (p === '/crm-profiles/delete-access') {
    // the person the page was opened for: an authorised HR member, or one the database does not allow
    const who = u.searchParams.get('who');
    return ok(res, who === 'denied' ? { allowed: false, scope: null, departmentId: null } : { allowed: true, scope: 'ALL', departmentId: null });
  }
  if (p === '/hr/team-members') {
    return ok(res, { rows: members, total: members.length, page: 1, pageSize: 50, departments: [{ id: 'd1', name: 'Wabastore' }, { id: 'd2', name: 'HR' }],
      counts: { INTERN: 0, EMPLOYEE: members.length } });
  }
  const pre = p.match(/^\/crm-profiles\/([0-9a-f-]{36})\/delete-preview$/);
  if (pre) {
    const m = members.find(x => x.profileId === pre[1]);
    return m ? ok(res, { ...card(m), work: { customers: 1, verifications: 0, leadsOwned: 2, openTasks: 3, directReports: 0 } }) : fail(res, 404, 'NOT_FOUND', 'Employee not found.');
  }
  const del = p.match(/^\/crm-profiles\/([0-9a-f-]{36})\/delete$/);
  if (del && req.method === 'POST') {
    await new Promise(r => setTimeout(r, 400)); // long enough for a second click to arrive while the first is running
    if (refuse) return fail(res, 403, 'FORBIDDEN', 'This employee is outside your department.');
    const m = members.find(x => x.profileId === del[1]);
    if (!m) return fail(res, 409, 'CONFLICT', 'This CRM profile has already been deleted.');
    members = members.filter(x => x !== m);
    const at = '2026-12-08T06:45:00Z';
    deleted.unshift({ ...card(m), status: 'REVOKED', deletedAt: at, deletedBy: 'Payal Chinchghare', deletedById: B, reason: body.reason });
    return ok(res, { ...card(m), status: 'REVOKED', deletedAt: at, queued: 4 });
  }
  if (p === '/crm-profiles/deleted') {
    return ok(res, { rows: deleted, total: deleted.length, page: 1, pageSize: 50, departments: [{ id: 'd1', name: 'Wabastore' }, { id: 'd2', name: 'HR' }] });
  }
  fail(res, 404, 'NOT_FOUND', `no fake for ${req.method} ${p}`);
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => void api(req, res, raw ? JSON.parse(raw) : undefined));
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
    // the fake tells the two people apart by a query parameter the page never sends: route the access check per scenario
    let who = 'hr';
    await page.route('**/api/v1/crm-profiles/delete-access*', route => route.continue({ url: `${base}/api/v1/crm-profiles/delete-access?who=${who}` }));

    // ---- an authorised HR member
    reset();
    await page.goto(base);
    await page.evaluate(() => window.mountTeam('u-hr'));
    await page.getByTestId('team-member-table').waitFor();
    await page.getByTestId('tm-tabs').waitFor();
    const tabs = await page.getByTestId('tm-tabs').getByRole('tab').allInnerTexts();
    check(JSON.stringify(tabs.map(t => t.trim())) === JSON.stringify(['Active Employees', 'Deleted CRM Profiles']), `${label}: the two tabs`, tabs);
    const rowA = page.getByTestId(`tm-row-${A}`);
    const actions = await rowA.locator('td').last().locator('button').allInnerTexts();
    check(JSON.stringify(actions.map(t => t.trim())) === JSON.stringify(['Intern', 'Employee', 'Delete CRM']), `${label}: Delete CRM sits beside Intern and Employee`, actions);
    const delBtn = rowA.getByTestId('tm-delete-crm');
    check(/rose-600/.test(await delBtn.getAttribute('class') ?? '') && await delBtn.locator('svg').count() === 1, `${label}: the Delete CRM button is red with a delete icon`);
    check(await page.getByTestId(`tm-row-${B}`).getByTestId('tm-delete-crm').count() === 0, `${label}: no Delete CRM on the HR member's own record`);

    // Cancel deletes nothing
    await delBtn.click();
    let dlg = page.getByTestId('delete-crm-dialog');
    await dlg.getByTestId('delete-crm-details').waitFor();
    await dlg.getByTestId('delete-crm-cancel').click();
    await dlg.waitFor({ state: 'detached' });
    check(!calls.some(c => c.method === 'POST' && /\/delete$/.test(c.path)), `${label}: Cancel sends no deletion`);

    // the popup
    await delBtn.click();
    dlg = page.getByTestId('delete-crm-dialog');
    await dlg.getByTestId('delete-crm-details').waitFor();
    const details = await dlg.getByTestId('delete-crm-details').innerText();
    for (const [k, v] of [['Employee Name', 'Riya Sen'], ['Employee ID', 'EMP-11111111'], ['Email Address', 'riya@example.com'], ['Department', 'Wabastore'],
                          ['Designation', 'Telecaller'], ['Current Account Status', 'Active']]) {
      check(new RegExp(k, 'i').test(details) && details.includes(v), `${label}: the popup shows ${k}`, details);
    }
    check((await dlg.innerText()).includes("Are you sure you want to delete this employee's CRM profile? The employee will no longer be able to access the CRM."),
      `${label}: the warning message`);
    check(/4 open items/.test(await dlg.innerText()) && /2 leads/.test(await dlg.innerText()), `${label}: the popup says what waits for reassignment`);
    // the reason is mandatory
    await dlg.getByTestId('delete-crm-confirm').click();
    await dlg.getByText(/Enter the reason for deleting this CRM profile/).waitFor();
    check(!calls.some(c => c.method === 'POST' && /\/delete$/.test(c.path)), `${label}: without a reason nothing is sent`);
    await dlg.getByTestId('delete-crm-reason').fill('Resigned, last working day today');
    // a double click: one request, and the button shows the loading state
    await dlg.getByTestId('delete-crm-confirm').click();
    await dlg.getByTestId('delete-crm-confirm').click({ force: true, timeout: 1000 }).catch(() => {});
    check(/Deleting/.test(await dlg.getByTestId('delete-crm-confirm').innerText()) && await dlg.getByTestId('delete-crm-confirm').isDisabled(), `${label}: the loading state`);
    await page.getByText(/Riya Sen's CRM profile was deleted/).first().waitFor();
    check(calls.filter(c => c.method === 'POST' && c.path === `/crm-profiles/${A}/delete`).length === 1, `${label}: one request for a double click`);
    check(calls.find(c => c.method === 'POST' && c.path === `/crm-profiles/${A}/delete`).body.reason === 'Resigned, last working day today', `${label}: the reason is sent`);
    await dlg.waitFor({ state: 'detached' });
    await rowA.waitFor({ state: 'detached' });
    check(await page.getByTestId(`tm-row-${C}`).count() === 1, `${label}: the deleted person leaves the active list, the others stay`);

    // a refusal from the server stays in the popup
    refuse = true;
    await page.getByTestId(`tm-row-${C}`).getByTestId('tm-delete-crm').click();
    dlg = page.getByTestId('delete-crm-dialog');
    await dlg.getByTestId('delete-crm-details').waitFor();
    await dlg.getByTestId('delete-crm-reason').fill('Testing a refusal');
    await dlg.getByTestId('delete-crm-confirm').click();
    await dlg.getByText('This employee is outside your department.').first().waitFor();
    check(!(await dlg.getByTestId('delete-crm-confirm').isDisabled()), `${label}: after a refusal the popup stays open and can be tried again`);
    await dlg.getByTestId('delete-crm-cancel').click();
    check(await page.getByTestId(`tm-row-${C}`).count() === 1, `${label}: the refused person is still listed`);

    // Deleted CRM Profiles
    await page.getByTestId('tm-tab-deleted').click();
    await page.getByTestId('deleted-crm-table').waitFor();
    const heads = await page.getByTestId('deleted-crm-table').locator('thead th').allInnerTexts();
    check(JSON.stringify(heads.map(h => h.trim().toUpperCase())) === JSON.stringify(['EMPLOYEE NAME', 'EMPLOYEE ID', 'EMAIL ADDRESS', 'DEPARTMENT', 'DESIGNATION',
      'DELETED BY', 'DELETED DATE', 'DELETED TIME', 'REASON FOR DELETION', 'ACCOUNT STATUS']), `${label}: the Deleted CRM Profiles columns`, heads);
    const drow = await page.getByTestId(`deleted-crm-row-${A}`).innerText();
    check(/Riya Sen/.test(drow) && /Payal Chinchghare/.test(drow) && /08 Dec 2026/.test(drow) && /12:15\s?pm/i.test(drow) && /Resigned, last working day today/.test(drow) && /Deleted/.test(drow),
      `${label}: a deleted row: who, the date and time in India, the reason, the status`, drow);
    await page.getByRole('button', { name: 'Deletion details of Riya Sen' }).click();
    const det = page.getByTestId('deleted-crm-detail');
    await det.waitFor();
    check(/Resigned, last working day today/.test(await det.innerText()) && /IST/.test(await det.innerText()), `${label}: the deletion details`);
    await page.keyboard.press('Escape');
    await page.getByTestId('tm-tab-active').click();
    await page.getByTestId('team-member-table').waitFor();

    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 1, `${label}: no sideways page scrolling`, wide);

    // ---- a person the database does not allow: no tab, no button; Intern / Employee unchanged
    who = 'denied';
    reset();
    await page.goto(base);
    await page.evaluate(() => window.mountTeam('u-denied'));
    await page.getByTestId('team-member-table').waitFor();
    await page.waitForTimeout(200);
    check(await page.getByTestId('tm-tabs').count() === 0 && await page.getByTestId('tm-delete-crm').count() === 0, `${label}: not allowed: no Delete CRM and no Deleted CRM Profiles`);
    check(await page.getByTestId(`tm-row-${A}`).getByTestId('tm-set-INTERN').count() === 1, `${label}: not allowed: the Intern / Employee triggers are still there`);
    check(errors.length === 0, `${label}: no script errors and no browser dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} DELETE CRM PROFILE BROWSER CHECKS PASSED ===`);
