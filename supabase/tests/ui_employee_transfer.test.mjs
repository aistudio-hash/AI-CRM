// Browser test of the Super Admin's Employee transfer screen (20270503000250): the employee list with its filters and search, the Transfer form
// (the destination CEO, department, role, team and Team Lead; the CEO shown comes from the department, never typed), the summary that must be
// looked at (and is dropped when the form changes) before the confirmation and "Transfer employee" work, the blockers shown with their counts,
// the reason that is mandatory, what the request carries (no CEO typed by hand beyond the one the department shows, no status), a future date saved
// as Pending, the history with its filters and the cancellation of a Pending transfer, a refusal shown as it is, and the screen before its
// migration is run. Desktop and phone width. The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Employee transfer browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/employee_transfer_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API -----------------------------------------------------------------------------------------------------------------------
const id = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const CEO1 = { id: id(1), name: 'Ceo One' }, CEO2 = { id: id(2), name: 'Ceo Two' };
const DEPT_A = id(3), DEPT_B = id(4), DEPT_C = id(5);
const TEAM_A = id(6), TEAM_B = id(7), TEAM_B2 = id(8), TEAM_C = id(9);
const LEAD_B = { id: id('a'), name: 'Lead Bee' }, LEAD_B2 = { id: id('b'), name: 'Lead Bee Two' }, LEAD_C = { id: id('c'), name: 'Lead Cee' };
const EMP1 = id('d'), EMP2 = id('e'), EMP3 = id('f');
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const inDays = n => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const destinations = () => ({ departments: [
  { id: DEPT_A, name: 'Dept Alpha', ceo: CEO1, ceoSales: null, ceoSupport: null, teams: [{ id: TEAM_A, name: 'Alpha Team', division: 'GENERAL', ceo: CEO1, leads: [] }] },
  { id: DEPT_B, name: 'Dept Bravo', ceo: CEO1, ceoSales: CEO1, ceoSupport: CEO2, teams: [
    { id: TEAM_B, name: 'Bravo Sales', division: 'SALES', ceo: CEO1, leads: [LEAD_B] },
    { id: TEAM_B2, name: 'Bravo Support', division: 'SUPPORT', ceo: CEO2, leads: [LEAD_B, LEAD_B2] }] },
  { id: DEPT_C, name: 'Dept Charlie', ceo: CEO2, ceoSales: null, ceoSupport: null, teams: [{ id: TEAM_C, name: 'Charlie Team', division: 'GENERAL', ceo: CEO2, leads: [LEAD_C] }] }
] });
let state;
const person = (i, n, role, dept, deptId, team, teamId, ceo, extra = {}) => ({ id: i, employeeId: i.slice(0, 8).toUpperCase(), name: n, email: `${n.toLowerCase().replace(/ /g, '.')}@example.test`, role, status: 'ACTIVE',
  isCeo: false, departmentId: deptId, department: dept, teamId, team, division: null, ceo, departmentHead: null, teamLead: null, canTransfer: true, pendingTransfer: false, ...extra });
const fresh = () => ({
  calls: [], failDest: false, failCreate: null,
  employees: [
    person(EMP1, 'Emp Alice', 'TEAM_MEMBER', 'Dept Alpha', DEPT_A, 'Alpha Team', TEAM_A, CEO1),
    person(EMP2, 'Emp Bob', 'TEAM_HEAD', 'Dept Charlie', DEPT_C, 'Charlie Team', TEAM_C, CEO2, { teamLead: null }),
    person(EMP3, 'Emp Carl', 'TEAM_MEMBER', 'Dept Alpha', DEPT_A, 'Alpha Team', TEAM_A, CEO1, { pendingTransfer: true }),
    person(id('g'), 'Ceo One', 'TEAM_MEMBER', 'Dept Alpha', DEPT_A, null, null, null, { isCeo: true, canTransfer: false })
  ],
  blocked: new Set(),
  history: [
    { id: id('h'), profileId: EMP3, employeeName: 'Emp Carl', employeeEmail: 'emp.carl@example.test', status: 'PENDING', fromCeo: CEO1, toCeo: CEO2, fromDepartment: 'Dept Alpha', toDepartment: 'Dept Charlie',
      fromRole: 'TEAM_MEMBER', toRole: 'TEAM_MEMBER', fromTeam: 'Alpha Team', toTeam: 'Charlie Team', fromTeamLead: null, toTeamLead: LEAD_C, reason: 'Needed in Charlie', remarks: null,
      effectiveDate: inDays(5), initiatedBy: { id: id('s'), name: 'Super Admin' }, initiatedAt: new Date().toISOString(), decidedBy: null, decidedAt: null, statusReason: null, accessRevoked: null },
    { id: id('i'), profileId: EMP1, employeeName: 'Emp Dana', employeeEmail: 'emp.dana@example.test', status: 'COMPLETED', fromCeo: CEO2, toCeo: CEO1, fromDepartment: 'Dept Charlie', toDepartment: 'Dept Alpha',
      fromRole: 'TEAM_MEMBER', toRole: 'TEAM_MEMBER', fromTeam: 'Charlie Team', toTeam: 'Alpha Team', fromTeamLead: LEAD_C, toTeamLead: null, reason: 'Moved last week', remarks: 'Agreed with both heads',
      effectiveDate: inDays(-7), initiatedBy: { id: id('s'), name: 'Super Admin' }, initiatedAt: new Date(Date.now() - 7 * 86_400_000).toISOString(), decidedBy: { id: id('s'), name: 'Super Admin' }, decidedAt: new Date(Date.now() - 7 * 86_400_000).toISOString(), statusReason: null, accessRevoked: [{ departmentId: DEPT_C, division: 'GENERAL' }] }
  ]
});
state = fresh();
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
const impactOf = e => ({ customersOwned: state.blocked.has(e.id) ? 3 : 0, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: state.blocked.has(e.id) ? 2 : 0, openTasks: 4, directReports: e.role === 'TEAM_HEAD' ? 2 : 0, reportsToReview: 1, conversations: 5 });
const side = (e, ceo, deptName, deptId, role, team, lead) => ({ ceo, departmentId: deptId, department: deptName, role, teamId: team?.id ?? null, team: team?.name ?? null, division: team && team.division !== 'GENERAL' ? team.division : null,
  departmentHead: null, teamLead: lead, salesRole: null });
function plan(b) {
  const e = state.employees.find(x => x.id === b.profileId);
  const dest = destinations().departments.find(d => d.id === b.departmentId);
  const team = dest?.teams.find(t => t.id === b.teamId) ?? null;
  const errors = [];
  if (dest && dest.id === e.departmentId) errors.push('The destination department is the same as the current one.');
  if (b.effectiveDate < today()) errors.push('The effective date cannot be in the past.');
  if (b.role === 'TEAM_MEMBER' && team && team.leads.length > 0 && !b.teamLeadId && team.leads.length > 1) errors.push('Choose the Team Lead of the destination team.');
  const blockers = [];
  const im = impactOf(e);
  if (im.customersOwned) blockers.push({ kind: 'CUSTOMERS_OWNED', count: im.customersOwned, message: 'Customers owned by this person must be reassigned first.' });
  if (im.openTickets) blockers.push({ kind: 'OPEN_TICKETS', count: im.openTickets, message: 'Open tickets assigned to this person must be reassigned first.' });
  const lead = b.role === 'TEAM_MEMBER' ? (team?.leads.find(l => l.id === b.teamLeadId) ?? (team?.leads.length === 1 ? team.leads[0] : null)) : null;
  const applyNow = b.effectiveDate === today();
  return { ok: errors.length === 0 && blockers.length === 0, errors, warnings: team && team.leads.length === 0 && b.role === 'TEAM_MEMBER' ? ['The destination team has no Team Lead yet.'] : [], blockers, impact: im,
    effectiveDate: b.effectiveDate, applyNow, employee: { id: e.id, name: e.name, email: e.email, status: e.status },
    from: side(e, e.ceo, e.department, e.departmentId, e.role, e.teamId ? { id: e.teamId, name: e.team, division: 'GENERAL' } : null, e.teamLead),
    to: side(e, b.ceoId === CEO1.id ? CEO1 : b.ceoId === CEO2.id ? CEO2 : null, dest?.name ?? null, dest?.id ?? null, b.role, team, lead) };
}
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  state.calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body });
  if (p === '/employee-transfers/destinations') return state.failDest ? fail(res, 500, 'INTERNAL_ERROR', 'Could not find the function public.employee_transfer_destinations') : ok(res, destinations());
  if (p === '/employee-transfers/employees') {
    const q = Object.fromEntries(u.searchParams);
    let items = state.employees.filter(e => (!q.search || (e.name + e.email + e.employeeId).toLowerCase().includes(q.search.toLowerCase())) && (!q.ceoId || e.ceo?.id === q.ceoId)
      && (!q.departmentId || e.departmentId === q.departmentId) && (!q.role || e.role === q.role) && (!q.teamId || e.teamId === q.teamId) && (!q.status || e.status === q.status));
    return ok(res, { items, total: items.length, page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 20) });
  }
  if (p.startsWith('/employee-transfers/impact/')) { const e = state.employees.find(x => x.id === p.split('/').pop()); const i = impactOf(e); return ok(res, { employee: { id: e.id, name: e.name, role: e.role, status: e.status }, ...i, blocksTransfer: !!(i.customersOwned || i.openTickets) }); }
  if (p === '/employee-transfers/history') {
    const q = Object.fromEntries(u.searchParams);
    const items = state.history.filter(h => (!q.status || h.status === q.status) && (!q.search || (h.employeeName + h.employeeEmail + h.reason).toLowerCase().includes(q.search.toLowerCase())));
    return ok(res, { items, total: items.length, page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 20) });
  }
  if (p === '/employee-transfers/preview') return ok(res, plan(body));
  if (p === '/employee-transfers' && req.method === 'POST') {
    if (state.failCreate) return fail(res, 409, 'CONFLICT', state.failCreate);
    const pl = plan(body);
    const e = state.employees.find(x => x.id === body.profileId);
    if (!pl.ok) return fail(res, 422, 'VALIDATION_ERROR', 'The transfer is not allowed.');
    const status = pl.applyNow ? 'COMPLETED' : 'PENDING';
    if (pl.applyNow) { e.department = pl.to.department; e.departmentId = pl.to.departmentId; e.team = pl.to.team; e.teamId = pl.to.teamId; e.role = body.role; } else e.pendingTransfer = true;
    state.history.unshift({ id: id('j'), profileId: e.id, employeeName: e.name, employeeEmail: e.email, status, fromCeo: pl.from.ceo, toCeo: pl.to.ceo, fromDepartment: pl.from.department, toDepartment: pl.to.department,
      fromRole: pl.from.role, toRole: body.role, fromTeam: pl.from.team, toTeam: pl.to.team, fromTeamLead: null, toTeamLead: pl.to.teamLead, reason: body.reason, remarks: body.remarks ?? null,
      effectiveDate: body.effectiveDate, initiatedBy: { id: id('s'), name: 'Super Admin' }, initiatedAt: new Date().toISOString(), decidedBy: pl.applyNow ? { id: id('s'), name: 'Super Admin' } : null, decidedAt: pl.applyNow ? new Date().toISOString() : null, statusReason: null, accessRevoked: null });
    return ok(res, { id: id('j'), status, profileId: e.id, effectiveDate: body.effectiveDate });
  }
  if (/^\/employee-transfers\/[^/]+\/cancel$/.test(p)) {
    const h = state.history.find(x => x.id === p.split('/')[2]);
    h.status = 'CANCELLED'; h.decidedAt = new Date().toISOString(); h.decidedBy = { id: id('s'), name: 'Super Admin' }; h.statusReason = body?.note ?? null;
    const e = state.employees.find(x => x.id === h.profileId); if (e) e.pendingTransfer = false;
    return ok(res, { id: h.id, status: 'CANCELLED', profileId: h.profileId });
  }
  return fail(res, 404, 'NOT_FOUND', 'no fake');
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
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const creates = () => state.calls.filter(c => c.method === 'POST' && c.path === '/employee-transfers');
    const previews = () => state.calls.filter(c => c.path === '/employee-transfers/preview');

    state = fresh();
    await page.goto(base);
    await page.evaluate(() => window.mountTransfer());
    await page.getByTestId('et-row-emp.alice@example.test').waitFor();

    // the list
    const row = await page.getByTestId('et-row-emp.alice@example.test').innerText();
    check(/EMP ALICE/i.test(row) && /DDDDDDDD/.test(row) && /emp\.alice@example\.test/.test(row) && /Dept Alpha/.test(row) && /Team Member/.test(row) && /Alpha Team/.test(row) && /Ceo One/.test(row),
      `${label}: a row shows the employee, the ID, e-mail, CEO, department, role and team`);
    check(await page.getByRole('button', { name: 'Transfer Emp Carl' }).isDisabled() && await page.getByRole('button', { name: 'Transfer Ceo One' }).isDisabled() && await page.getByRole('button', { name: 'Transfer Emp Alice' }).isEnabled(),
      `${label}: Transfer is off for someone with a transfer pending and for a CEO, and on for the others`);
    check(/Transfer pending/.test(await page.getByTestId('et-row-emp.carl@example.test').innerText()), `${label}: a pending transfer is shown on the row`);

    // filters and search
    await page.getByLabel('Filter by role').selectOption('TEAM_HEAD');
    // Bob is on the list before the answer too: the answer is there when Alice has left it
    await page.getByTestId('et-row-emp.alice@example.test').waitFor({ state: 'detached' });
    await page.getByTestId('et-row-emp.bob@example.test').waitFor();
    check(state.calls.at(-1).query.role === 'TEAM_HEAD' && !(await page.getByTestId('et-row-emp.alice@example.test').count()), `${label}: the role filter is sent to the server and narrows the list`, state.calls.at(-1));
    await page.getByLabel('Filter by role').selectOption('');
    await page.getByLabel('Search employees').fill('alice');
    await page.getByTestId('et-row-emp.alice@example.test').waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-testid="et-row-emp.bob@example.test"]'));
    check(state.calls.some(c => c.path === '/employee-transfers/employees' && c.query.search === 'alice'), `${label}: search is sent to the server`);
    await page.getByLabel('Search employees').fill('');
    await page.getByTestId('et-row-emp.bob@example.test').waitFor();
    check(/page 1 of 1/.test(await page.getByTestId('et-count').innerText()), `${label}: the list shows its count and page`);

    // the form: nothing can be confirmed before a summary
    await page.getByRole('button', { name: 'Transfer Emp Alice' }).click();
    const form = page.getByTestId('et-form');
    await form.waitFor();
    check(await form.getByRole('button', { name: 'Show summary' }).isDisabled(), `${label}: the summary cannot be asked for before a destination is chosen`);
    check(!(await form.getByLabel('Destination department').locator('option', { hasText: 'Dept Alpha' }).count()), `${label}: the employee's own department is not offered as a destination`);
    await form.getByLabel('Destination CEO').selectOption(CEO2.id);
    check((await form.getByLabel('Destination department').locator('option').allInnerTexts()).join('|') === 'Choose a department|Dept Bravo|Dept Charlie', `${label}: the CEO filter narrows the departments`);
    await form.getByLabel('Destination department').selectOption(DEPT_C);
    await form.getByLabel(/^Destination team(?! Lead)/).selectOption(TEAM_C);
    check(/Ceo Two/.test(await page.getByTestId('et-derived-ceo').innerText()) && await form.getByLabel('Destination Team Lead').inputValue() === LEAD_C.id, `${label}: the CEO comes from the department and a single Team Lead is chosen for you`);
    await form.getByLabel(/^Reason/).fill('Needed in Charlie');
    await form.getByRole('button', { name: 'Show summary' }).click();
    await page.getByTestId('et-summary').waitFor();
    const sentPlan = previews().at(-1).body;
    check(sentPlan.profileId === EMP1 && sentPlan.role === 'TEAM_MEMBER' && sentPlan.departmentId === DEPT_C && sentPlan.teamId === TEAM_C && sentPlan.teamLeadId === LEAD_C.id && sentPlan.ceoId === CEO2.id
      && sentPlan.effectiveDate === today() && !('reason' in sentPlan) && !('confirm' in sentPlan), `${label}: the preview carries the placement only (no reason, no confirmation)`, sentPlan);
    check(/Dept Alpha/.test(await page.getByTestId('et-from').innerText()) && /Dept Charlie/.test(await page.getByTestId('et-to').innerText()) && /Lead Cee/.test(await page.getByTestId('et-to').innerText()),
      `${label}: the summary shows from and to`);
    check(/applied at once/.test(await page.getByTestId('et-when').innerText()), `${label}: a transfer dated today says it is applied at once`);
    check(/does not change customer ownership/.test(await page.getByTestId('et-impact').innerText()) && /4 open tasks/.test(await page.getByTestId('et-impact').innerText()), `${label}: the impact section says what does not move and counts the work`);
    const doIt = form.getByRole('button', { name: 'Transfer employee' });
    check(await doIt.isDisabled(), `${label}: Transfer employee is disabled until the confirmation is ticked`);
    await form.getByLabel(/I have checked this summary/).check();
    check(await doIt.isEnabled(), `${label}: after the confirmation (and a reason) it is enabled`);
    // a change to the form drops the summary
    await form.getByLabel(/^Remarks/).fill('x');
    check(await page.getByTestId('et-summary').count() === 1, `${label}: remarks do not drop the summary (they are not part of the placement)`);
    await form.getByLabel('Effective date').fill(inDays(3));
    check(!(await page.getByTestId('et-summary').count()), `${label}: changing the date drops the summary`);
    await form.getByLabel('Effective date').fill(today());

    // a refusal on save is shown as it is, nothing changes
    await form.getByRole('button', { name: 'Show summary' }).click();
    await page.getByTestId('et-summary').waitFor();
    await form.getByLabel(/I have checked this summary/).check();
    state.failCreate = 'This person already has a transfer pending.';
    await doIt.click();
    await page.getByRole('alert').getByText(/already has a transfer pending/).waitFor();
    check(await page.getByTestId('et-form').count() === 1 && state.employees[0].department === 'Dept Alpha', `${label}: a refused save keeps the form open and changes nothing`);
    state.failCreate = null;

    // save at once
    const before = creates().length;
    await doIt.click();
    await page.getByTestId('et-notice').waitFor();
    const sent = creates().at(-1).body;
    check(creates().length === before + 1 && sent.confirm === true && sent.reason === 'Needed in Charlie' && sent.profileId === EMP1 && sent.remarks === 'x' && !('status' in sent) && !('fromDepartmentId' in sent),
      `${label}: saving sends the placement, the reason, the remarks and the confirmation, and no status`, sent);
    check(/was transferred to Dept Charlie/.test(await page.getByTestId('et-notice').innerText()) && /Dept Charlie/.test(await page.getByTestId('et-row-emp.alice@example.test').innerText()),
      `${label}: the notice and the refreshed list show the new department`);

    // a future date is saved as Pending
    await page.getByRole('button', { name: 'Transfer Emp Bob' }).click();
    const f2 = page.getByTestId('et-form');
    await f2.getByLabel('Destination department').selectOption(DEPT_B);
    await f2.getByLabel('Destination role').selectOption('TEAM_MEMBER');
    await f2.getByLabel(/^Destination team(?! Lead)/).selectOption(TEAM_B2);
    check(await f2.getByLabel('Destination Team Lead').locator('option').allInnerTexts().then(t => t.join('|') === 'Choose the Team Lead|Lead Bee|Lead Bee Two'), `${label}: with two Team Leads in the team the form asks which`);
    await f2.getByLabel('Destination Team Lead').selectOption(LEAD_B2.id);
    check(/Ceo Two/.test(await page.getByTestId('et-derived-ceo').innerText()), `${label}: the CEO follows the team (Support side of the department)`);
    await f2.getByLabel('Effective date').fill(inDays(4));
    await f2.getByLabel(/^Reason/).fill('Planned move');
    await f2.getByRole('button', { name: 'Show summary' }).click();
    await page.getByTestId('et-summary').waitFor();
    check(/saved as Pending/.test(await page.getByTestId('et-when').innerText()), `${label}: a later date says it is saved as Pending and can be cancelled`);
    await f2.getByLabel(/I have checked this summary/).check();
    check(await f2.getByRole('button', { name: 'Schedule transfer' }).isEnabled(), `${label}: the button says Schedule transfer for a later date`);
    await f2.getByRole('button', { name: 'Schedule transfer' }).click();
    await page.getByTestId('et-notice').getByText(/scheduled for/).waitFor();
    check(/Transfer pending/.test(await page.getByTestId('et-row-emp.bob@example.test').innerText()), `${label}: the employee then shows a pending transfer`);

    // blockers
    state.blocked.add(EMP3); state.employees[2].pendingTransfer = false;
    await page.getByLabel('Search employees').fill('carl');
    await page.waitForFunction(() => !document.querySelector('[data-testid="et-row-emp.bob@example.test"]'));
    await page.getByRole('button', { name: 'Transfer Emp Carl' }).click();
    const f3 = page.getByTestId('et-form');
    await f3.getByLabel('Destination department').selectOption(DEPT_C);
    await f3.getByLabel(/^Destination team(?! Lead)/).selectOption(TEAM_C);
    await f3.getByLabel(/^Reason/).fill('Blocked one');
    await f3.getByRole('button', { name: 'Show summary' }).click();
    await page.getByTestId('et-blockers').waitFor();
    const bl = await page.getByTestId('et-blockers').innerText();
    check(/3/.test(bl) && /2/.test(bl) && /Customers owned/.test(bl) && /Open tickets/.test(bl), `${label}: customers and tickets that block the transfer are listed with their counts`);
    check(await f3.getByLabel(/I have checked this summary/).isDisabled() && await f3.getByRole('button', { name: 'Transfer employee' }).isDisabled(), `${label}: a blocked transfer cannot be confirmed`);
    await f3.getByLabel('Destination department').selectOption(DEPT_B);
    await f3.getByLabel(/^Destination team(?! Lead)/).selectOption(TEAM_B);
    await f3.getByLabel(/^Reason/).fill('');
    state.blocked.delete(EMP3);
    await f3.getByRole('button', { name: 'Show summary' }).click();
    await page.getByTestId('et-summary').waitFor();
    await f3.getByLabel(/I have checked this summary/).check();
    check(await f3.getByRole('button', { name: 'Transfer employee' }).isDisabled(), `${label}: without a reason the transfer cannot be saved`);
    await f3.getByLabel(/^Reason/).fill('ok');
    check(await f3.getByRole('button', { name: 'Transfer employee' }).isDisabled(), `${label}: a reason shorter than three characters is not enough`);
    await f3.getByRole('button', { name: 'Close' }).click();

    // the history
    await page.getByTestId('et-tab-history').click();
    await page.getByTestId(`et-hist-${id('h')}`).waitFor();
    const h1 = await page.getByTestId(`et-hist-${id('h')}`).innerText();
    check(/Emp Carl/.test(h1) && /Pending/.test(h1) && /Dept Alpha/.test(h1) && /Dept Charlie/.test(h1) && /Needed in Charlie/.test(h1) && /Super Admin/.test(h1), `${label}: a history row shows the employee, status, from, to, reason and who started it`);
    const h2 = await page.getByTestId(`et-hist-${id('i')}`).innerText();
    check(/Completed/.test(h2) && /Agreed with both heads/.test(h2) && /1 old access grant/.test(h2), `${label}: a completed row shows the remarks and the access that was revoked`);
    check(!(await page.getByRole('button', { name: 'Cancel the transfer of Emp Dana' }).count()), `${label}: only a Pending transfer can be cancelled`);
    await page.getByLabel('History status').selectOption('COMPLETED');
    await page.waitForFunction(() => !document.querySelector('[data-testid^="et-hist-hhhh"]'));
    check(state.calls.at(-1).query.status === 'COMPLETED', `${label}: the history status filter is sent to the server`);
    await page.getByLabel('History status').selectOption('');
    await page.getByTestId(`et-hist-${id('h')}`).waitFor();
    await page.getByRole('button', { name: 'Cancel the transfer of Emp Carl' }).click();
    await page.getByLabel(/^Note/).fill('Plans changed');
    await page.getByRole('button', { name: 'Cancel this transfer' }).click();
    await page.getByTestId('et-notice').getByText(/was cancelled/).waitFor();
    const cancelCall = state.calls.filter(c => /\/cancel$/.test(c.path)).at(-1);
    check(JSON.stringify(cancelCall.body) === JSON.stringify({ note: 'Plans changed' }), `${label}: cancelling sends the note only`, cancelCall?.body);
    check(/Cancelled/.test(await page.getByTestId(`et-hist-${id('h')}`).innerText()) && /Plans changed/.test(await page.getByTestId('et-status-reason').first().innerText()), `${label}: the row then shows Cancelled with the note`);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page (the tables scroll inside their own box)`);
    check(errors.length === 0, `${label}: no script errors`, errors);

    // before the migration is run
    state = fresh(); state.failDest = true;
    await page.goto(base);
    await page.evaluate(() => window.mountTransfer());
    await page.getByRole('alert').waitFor();
    check(/migration 20270503000250/.test(await page.getByTestId('employee-transfer').innerText()) && !(await page.getByTestId('et-employees').count()),
      `${label}: before the migration is run the screen says so and offers nothing to transfer`);
    await ctx.close();
  }
  console.log(`=== ${passed} EMPLOYEE TRANSFER BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
