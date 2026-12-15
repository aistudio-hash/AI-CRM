// Browser test of the Super Admin's "Reassign work" dialog (migration 20270504000200): opened from the employee list (off for a CEO and for someone who is not active) and from
// the blockers of a transfer; the customers and tickets of the person with their counts and the first items; one colleague per kind of work, never chosen for you; the summary
// that says where each kind goes (a colleague, or the Reassignment Required queue); the reason and the confirmation (dropped when a choice changes); what the request carries
// (the chosen colleagues, the reason and the confirmation only, never a role, a department or a status); the result with what moved, what waits in the queue and whether a
// transfer is still blocked; a refusal shown as it is; the dialog before its migration is run; no colleague available; nothing to reassign; a person who is not active.
// Desktop and phone width. The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Reassign work browser test did not run'); process.exit(0); }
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
const CEO1 = { id: id(1), name: 'Ceo One' };
const DEPT_A = id(3), DEPT_B = id(4);
const TEAM_A = id(6), TEAM_B = id(7);
const EMP1 = id('d'), EMP2 = id('e'), EMP3 = id('f'), EMP4 = id('g');
const COL1 = { id: id('a'), name: 'Colleague Ann', role: 'TEAM_MEMBER' }, COL2 = { id: id('b'), name: 'Colleague Ben', role: 'TEAM_HEAD' };
const KINDS = ['customersOwned', 'customersAsMember', 'customersAsLead', 'customersAsVerifier', 'openTickets'];
const FIELD = { toOwnerId: 'customersOwned', toMemberId: 'customersAsMember', toLeadId: 'customersAsLead', toVerifierId: 'customersAsVerifier', toTicketAssigneeId: 'openTickets' };
const destinations = () => ({ departments: [
  { id: DEPT_A, name: 'Dept Alpha', ceo: CEO1, ceoSales: null, ceoSupport: null, teams: [{ id: TEAM_A, name: 'Alpha Team', division: 'GENERAL', ceo: CEO1, leads: [] }] },
  { id: DEPT_B, name: 'Dept Bravo', ceo: CEO1, ceoSales: null, ceoSupport: null, teams: [{ id: TEAM_B, name: 'Bravo Team', division: 'GENERAL', ceo: CEO1, leads: [] }] }
] });
let state;
const person = (i, n, role, extra = {}) => ({ id: i, employeeId: i.slice(0, 8).toUpperCase(), name: n, email: `${n.toLowerCase().replace(/ /g, '.')}@example.test`, role, status: 'ACTIVE', isCeo: false,
  departmentId: DEPT_A, department: 'Dept Alpha', teamId: TEAM_A, team: 'Alpha Team', division: null, ceo: CEO1, departmentHead: null, teamLead: null, canTransfer: true, pendingTransfer: false, ...extra });
const fresh = () => ({
  calls: [], failImpact: false, failSave: null, candidates: [COL1, COL2], refuse: new Set(), waiting: 0,
  employees: [
    person(EMP1, 'Emp Alice', 'TEAM_MEMBER'),
    person(EMP2, 'Emp Bob', 'TEAM_MEMBER', { status: 'SUSPENDED', canTransfer: false }),
    person(EMP3, 'Emp Carl', 'TEAM_MEMBER'),
    person(EMP4, 'Ceo One', 'TEAM_MEMBER', { isCeo: true, canTransfer: false })
  ],
  // what each person holds
  held: { [EMP1]: { customersOwned: 12, customersAsMember: 2, customersAsLead: 0, customersAsVerifier: 1, openTickets: 3 }, [EMP2]: { customersOwned: 1, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: 0 },
    [EMP3]: { customersOwned: 0, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: 0 } }
});
state = fresh();
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
const impactOf = pid => {
  const e = state.employees.find(x => x.id === pid);
  const counts = { ...state.held[pid] };
  const items = Object.fromEntries(KINDS.map(k => [k, Array.from({ length: Math.min(counts[k], 100) }, (_, i) => ({ id: `${pid.slice(0, 8)}-${k}-${i}`, label: `${k === 'openTickets' ? 'Ticket' : 'Customer'} ${i + 1}` }))]));
  return { employee: { id: e.id, name: e.name, role: e.role, status: e.status, department: e.department, team: e.team }, counts, items, waitingInQueue: state.waiting,
    candidates: state.candidates.filter(c => c.id !== pid), canReassign: e.status === 'ACTIVE' };
};
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  state.calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body });
  if (p === '/employee-transfers/destinations') return ok(res, destinations());
  if (p === '/employee-transfers/employees') return ok(res, { items: state.employees, total: state.employees.length, page: 1, pageSize: 20 });
  if (p === '/employee-transfers/history') return ok(res, { items: [], total: 0, page: 1, pageSize: 20 });
  if (p.startsWith('/employee-transfers/impact/')) return ok(res, { employee: { id: EMP1, name: 'Emp Alice', role: 'TEAM_MEMBER', status: 'ACTIVE' }, customersOwned: 12, customersAsMember: 2, customersAsLead: 0, customersAsVerifier: 1, openTickets: 3, openTasks: 0, directReports: 0, reportsToReview: 0, conversations: 0, blocksTransfer: true });
  if (p === '/employee-transfers/preview') {
    const held = state.held[body.profileId]; const n = KINDS.reduce((s, k) => s + held[k], 0);
    return ok(res, { ok: n === 0, errors: [], warnings: [], blockers: n ? [{ kind: 'CUSTOMERS_OWNED', count: held.customersOwned, message: 'Customers owned by this person must be reassigned first.' }] : [],
      impact: { customersOwned: held.customersOwned, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: held.openTickets, openTasks: 0, directReports: 0, reportsToReview: 0, conversations: 0 },
      effectiveDate: body.effectiveDate, applyNow: true, employee: { id: body.profileId, name: 'Emp Alice', email: 'x@example.test', status: 'ACTIVE' },
      from: { ceo: CEO1, departmentId: DEPT_A, department: 'Dept Alpha', role: 'TEAM_MEMBER', teamId: TEAM_A, team: 'Alpha Team', division: null, departmentHead: null, teamLead: null, salesRole: null },
      to: { ceo: CEO1, departmentId: DEPT_B, department: 'Dept Bravo', role: 'TEAM_MEMBER', teamId: TEAM_B, team: 'Bravo Team', division: null, departmentHead: null, teamLead: null, salesRole: null } });
  }
  if (p.startsWith('/employee-transfers/work/') && req.method === 'GET') return state.failImpact ? fail(res, 500, 'INTERNAL_ERROR', 'Could not find the function public.employee_reassign_work_impact') : ok(res, impactOf(p.split('/').pop()));
  if (/^\/employee-transfers\/work\/[^/]+\/reassign$/.test(p)) {
    if (state.failSave) return fail(res, 409, 'CONFLICT', state.failSave);
    const pid = p.split('/')[3];
    const held = state.held[pid];
    const moved = { owner: 0, member: 0, lead: 0, verifier: 0, tickets: 0 };
    const key = { customersOwned: 'owner', customersAsMember: 'member', customersAsLead: 'lead', customersAsVerifier: 'verifier', openTickets: 'tickets' };
    let queued = 0;
    for (const [field, kind] of Object.entries(FIELD)) {
      if (!held[kind]) continue;
      if (body[field] && !state.refuse.has(kind)) { moved[key[kind]] = held[kind]; held[kind] = 0; } else queued += held[kind];
    }
    state.waiting += queued;
    return ok(res, { moved, queued, remaining: { ...held }, stillBlocks: KINDS.some(k => held[k] > 0) });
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
    const saves = () => state.calls.filter(c => c.method === 'POST' && /\/work\/[^/]+\/reassign$/.test(c.path));
    const noOverflow = async name => check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: ${name}: no horizontal scrolling of the page`);

    state = fresh();
    await page.goto(base);
    await page.evaluate(() => window.mountTransfer());
    await page.getByTestId('et-row-emp.alice@example.test').waitFor();

    // the entry points
    check(await page.getByRole('button', { name: 'Reassign work of Emp Alice' }).isEnabled() && await page.getByRole('button', { name: 'Reassign work of Emp Bob' }).isDisabled() && await page.getByRole('button', { name: 'Reassign work of Ceo One' }).isDisabled(),
      `${label}: Reassign work is on for an active employee and off for someone who is not active and for a CEO`);

    // the dialog
    await page.getByRole('button', { name: 'Reassign work of Emp Alice' }).click();
    const dlg = page.getByTestId('rw-dialog');
    await dlg.getByTestId('rw-form').waitFor();
    check(state.calls.some(c => c.method === 'GET' && c.path === `/employee-transfers/work/${EMP1}`), `${label}: opening it asks the server for the work of this person`);
    check(/Reassign work of Emp Alice/.test(await page.getByRole('dialog').innerText()), `${label}: the dialog names the person`);
    const counts = await Promise.all(['customersOwned', 'customersAsMember', 'customersAsVerifier', 'openTickets'].map(k => dlg.getByTestId(`rw-count-${k}`).innerText()));
    check(counts.join(',') === '12,2,1,3' && !(await dlg.getByTestId('rw-kind-customersAsLead').count()), `${label}: each kind the person holds is shown with its count, and a kind with none is not`, counts);
    await dlg.getByTestId('rw-kind-customersOwned').locator('summary').click();
    check(/Customer 1/.test(await dlg.getByTestId('rw-kind-customersOwned').innerText()) && /Show the 12/.test(await dlg.getByTestId('rw-kind-customersOwned').innerText()), `${label}: the items can be opened to see which customers`);
    const owner = dlg.getByLabel('New person for: Customers owned');
    check(await owner.inputValue() === '' && (await owner.locator('option').allInnerTexts()).join('|') === 'Nobody: send to the Reassignment Required queue|Colleague Ann · Team Member|Colleague Ben · Team Lead',
      `${label}: nobody is chosen for you, and the colleagues are listed with their role`);
    check(/Nobody|Reassignment Required queue/.test(await dlg.getByTestId('rw-summary').innerText()) && /12 customers owned → the Reassignment Required queue/.test(await dlg.getByTestId('rw-summary').innerText()), `${label}: the summary says that work with nobody chosen goes to the queue`);
    const submit = dlg.getByRole('button', { name: 'Reassign work' });
    check(await submit.isDisabled() && await dlg.getByLabel(/I have checked this summary/).isDisabled(), `${label}: nothing can be confirmed before a reason is written`);
    await noOverflow('the dialog');

    // choices, reason, confirmation
    await owner.selectOption(COL1.id);
    await dlg.getByLabel('New person for: Open tickets').selectOption(COL2.id);
    check(/12 customers owned → Colleague Ann/.test(await dlg.getByTestId('rw-summary').innerText()) && /3 open tickets → Colleague Ben/.test(await dlg.getByTestId('rw-summary').innerText())
      && /2 customers as support team member → the Reassignment Required queue/.test(await dlg.getByTestId('rw-summary').innerText()), `${label}: the summary follows the choices`, await dlg.getByTestId('rw-summary').innerText());
    await dlg.getByLabel(/^Reason/).fill('ok');
    check(await dlg.getByLabel(/I have checked this summary/).isDisabled(), `${label}: a reason shorter than three characters is not enough`);
    await dlg.getByLabel(/^Reason/).fill('Moving to another department');
    await dlg.getByLabel(/I have checked this summary/).check();
    check(await submit.isEnabled(), `${label}: with a reason and the confirmation it can be saved`);
    await dlg.getByLabel('New person for: Customers as Support Team Member').selectOption(COL2.id);
    check(await submit.isDisabled() && !(await dlg.getByLabel(/I have checked this summary/).isChecked()), `${label}: changing a choice drops the confirmation, the summary has to be looked at again`);
    await dlg.getByLabel('New person for: Customers as Support Team Member').selectOption('');
    await dlg.getByLabel(/I have checked this summary/).check();

    // a refusal is shown as it is and nothing is reset
    state.failSave = 'This person is no longer active.';
    await submit.click();
    await dlg.getByRole('alert').getByText(/no longer active/).waitFor();
    check(await dlg.getByTestId('rw-form').count() === 1 && await owner.inputValue() === COL1.id && await dlg.getByLabel(/^Reason/).inputValue() === 'Moving to another department', `${label}: a refused save shows the message and keeps the form as it was`);
    state.failSave = null;

    // save: Ben cannot take the tickets (the database refuses them), nobody for member, verifier
    state.refuse.add('openTickets');
    await submit.click();
    await dlg.getByTestId('rw-result').waitFor();
    const sent = saves().at(-1).body;
    check(saves().length === 2 && sent.toOwnerId === COL1.id && sent.toTicketAssigneeId === COL2.id && sent.reason === 'Moving to another department' && sent.confirm === true
      && !('toMemberId' in sent) && !('toVerifierId' in sent) && !('toLeadId' in sent) && Object.keys(sent).sort().join() === 'confirm,reason,toOwnerId,toTicketAssigneeId', `${label}: the request carries only the chosen colleagues, the reason and the confirmation`, sent);
    check(saves().at(-1).path === `/employee-transfers/work/${EMP1}/reassign`, `${label}: it goes to the route of this person`);
    const res = await dlg.getByTestId('rw-result').innerText();
    check(/12 customers given a new owner/.test(res) && /0 open tickets assigned/.test(res) && /6 waiting in the Reassignment Required queue/.test(res) && /stay with Emp Alice/.test(res), `${label}: the result says what moved and what waits in the queue`, res);
    check(/still holds work, so a transfer stays blocked/.test(await dlg.getByTestId('rw-still').innerText()), `${label}: the result says a transfer is still blocked`);
    check(/Emp Alice: 12 items reassigned, 6 waiting in the Reassignment Required queue/.test(await page.getByTestId('et-notice').innerText()), `${label}: the screen behind shows a notice`);
    check(await dlg.getByTestId('rw-count-customersOwned').count() === 0 && /6 items are of this person already waiting/.test(await dlg.getByTestId('rw-waiting').innerText()), `${label}: the dialog reloads: what moved is gone from the counts and the waiting items are shown`);
    check(await dlg.getByLabel(/^Reason/).inputValue() === '' && !(await dlg.getByLabel(/I have checked this summary/).isChecked()), `${label}: after a save the reason and the confirmation are cleared for the next round`);
    await noOverflow('after the result');
    await dlg.getByRole('button', { name: 'Close' }).click();
    check(await page.getByTestId('rw-dialog').count() === 0, `${label}: Close closes the dialog`);

    // everything moved: the transfer can go ahead
    state.held[EMP1] = { customersOwned: 2, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: 0 }; state.waiting = 0;
    await page.getByRole('button', { name: 'Reassign work of Emp Alice' }).click();
    await dlg.getByTestId('rw-form').waitFor();
    await dlg.getByLabel('New person for: Customers owned').selectOption(COL1.id);
    await dlg.getByLabel(/^Reason/).fill('Handing over');
    await dlg.getByLabel(/I have checked this summary/).check();
    await dlg.getByRole('button', { name: 'Reassign work' }).click();
    await dlg.getByTestId('rw-result').waitFor();
    check(/holds no customers or open tickets any more: the transfer can go ahead/.test(await dlg.getByTestId('rw-still').innerText()) && await dlg.getByTestId('rw-queued').count() === 0 && await dlg.getByTestId('rw-empty').count() === 1,
      `${label}: when nothing is left the result says the transfer can go ahead and the queue line is not shown`);
    await dlg.getByRole('button', { name: 'Close' }).click();

    // a person with nothing to reassign
    await page.getByRole('button', { name: 'Reassign work of Emp Carl' }).click();
    await dlg.getByTestId('rw-empty').waitFor();
    check(/nothing to reassign/.test(await dlg.getByTestId('rw-empty').innerText()) && await dlg.getByTestId('rw-form').count() === 0, `${label}: someone with no customers or tickets sees that there is nothing to reassign, and no form`);
    await page.keyboard.press('Escape');
    check(await page.getByTestId('rw-dialog').count() === 0, `${label}: Escape closes the dialog`);

    // no colleague available: everything goes to the queue
    state.candidates = []; state.held[EMP1] = { customersOwned: 4, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: 0 };
    await page.getByRole('button', { name: 'Reassign work of Emp Alice' }).click();
    await dlg.getByTestId('rw-no-candidates').waitFor();
    check(await dlg.getByLabel('New person for: Customers owned').isDisabled() && /No active colleague is available/.test(await dlg.getByTestId('rw-no-candidates').innerText()), `${label}: with no colleague available the choice is off and the dialog says everything goes to the queue`);
    await page.keyboard.press('Escape');
    state.candidates = [COL1, COL2];

    // from the blockers of a transfer
    state.held[EMP1] = { customersOwned: 5, customersAsMember: 0, customersAsLead: 0, customersAsVerifier: 0, openTickets: 1 };
    await page.getByRole('button', { name: 'Transfer Emp Alice' }).click();
    const f = page.getByTestId('et-form');
    await f.getByLabel('Destination department').selectOption(DEPT_B);
    await f.getByLabel(/^Destination team(?! Lead)/).selectOption(TEAM_B);
    await f.getByLabel(/^Reason/).fill('Move');
    await f.getByRole('button', { name: 'Show summary' }).click();
    await page.getByTestId('et-blockers').waitFor();
    await page.getByTestId('et-reassign').click();
    await dlg.getByTestId('rw-form').waitFor();
    check(await page.getByTestId('et-form').count() === 0 && /Reassign work of Emp Alice/.test(await page.getByRole('dialog').innerText()), `${label}: the Reassign work button in the blockers of a transfer opens this dialog for the same person`);
    await page.keyboard.press('Escape');

    check(errors.length === 0, `${label}: no script errors`, errors);

    // before the migration is run
    state = fresh(); state.failImpact = true;
    await page.goto(base);
    await page.evaluate(() => window.mountTransfer());
    await page.getByRole('button', { name: 'Reassign work of Emp Alice' }).click();
    await page.getByRole('dialog').getByRole('alert').waitFor();
    check(/migration 20270504000200/.test(await page.getByRole('dialog').innerText()) && await page.getByTestId('rw-form').count() === 0, `${label}: before the migration is run the dialog says so and offers nothing to save`);
    state.failImpact = false;
    await page.getByRole('dialog').getByRole('button', { name: 'Retry' }).click();
    await page.getByTestId('rw-form').waitFor();
    check(true, `${label}: Retry loads the work once the migration is run`);
    await ctx.close();
  }
  console.log(`=== ${passed} EMPLOYEE REASSIGN WORK BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
