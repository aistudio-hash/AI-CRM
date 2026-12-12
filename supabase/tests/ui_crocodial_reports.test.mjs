// Browser test of the Crocodial activity reports (migration 20270502000100): the Operations / Department Head's filters, live report, Export PDF and
// Send to HR (confirmation, one request per click, no double send, duplicate and error messages, history, View / Download), and HR's Crocodial
// Activity page (the columns, Sales and Support apart, filters, search, paging, empty / error / not-allowed, View in the CRM, Download), at desktop
// and phone width. The API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Crocodial reports browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/crocodial_reports_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API -----------------------------------------------------------------------------------------------------------------------
const now = new Date().toISOString();
const MP = 'aaaaaaaa-0000-4000-8000-000000000001', DG = 'aaaaaaaa-0000-4000-8000-000000000002';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
let state;
const reset = () => {
  state = { submit: true, read: true, empty: false, allSent: false, noData: false, slow: 0, submitFails: null, calls: [], reports: [], filtersFail: false, listFails: false, forbidden: false };
  state.reports = [
    { id: 'r1', departmentId: MP, department: 'M Pillar Corporation', division: 'SALES', periodStart: '2026-12-06', periodEnd: '2026-12-12', periodPreset: 'Last 7 Days', designationFilter: null, employeeFilterId: null, employeeFilterName: null,
      submittedById: 'u1', submittedBy: 'Ravi Mehta', submittedDesignation: 'DH', submittedAt: '2026-12-12T08:35:00.000Z', lastSyncAt: now, fileName: 'Crocodial-Activity-M-Pillar-Corporation-Sales-2026-12-06-to-2026-12-12.pdf', fileSize: 20000, summary: { totals: {}, employees: 2, unavailable: 0 } },
    { id: 'r2', departmentId: MP, department: 'M Pillar Corporation', division: 'SUPPORT', periodStart: '2026-12-06', periodEnd: '2026-12-12', periodPreset: 'Last 7 Days', designationFilter: null, employeeFilterId: null, employeeFilterName: null,
      submittedById: 'u1', submittedBy: 'Ravi Mehta', submittedDesignation: 'DH', submittedAt: '2026-12-12T08:36:00.000Z', lastSyncAt: now, fileName: 'Crocodial-Activity-M-Pillar-Corporation-Support-2026-12-06-to-2026-12-12.pdf', fileSize: 20000, summary: { totals: {}, employees: 1, unavailable: 0 } },
    { id: 'r3', departmentId: DG, department: 'Digitree Infotech', division: 'SALES', periodStart: '2026-12-01', periodEnd: '2026-12-05', periodPreset: 'Custom range', designationFilter: null, employeeFilterId: null, employeeFilterName: null,
      submittedById: 'u2', submittedBy: 'Priya Rao', submittedDesignation: 'OH', submittedAt: '2026-12-05T18:45:00.000Z', lastSyncAt: now, fileName: 'Crocodial-Activity-Digitree-Infotech-Sales-2026-12-01-to-2026-12-05.pdf', fileSize: 20000, summary: { totals: {}, employees: 3, unavailable: 1 } }
  ];
};
reset();
const ok = (res, data, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const err = (res, code, status, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
const calls = { made: 0, connected: 0, notConnected: 0, unknownStatus: 0, connectRate: null, talkSeconds: 0, uniqueNumbers: 0, incoming: 0, missed: 0 };
const person = (id, name, designation, role, n, o = {}) => ({ profileId: id, name, role, designation, roleDetail: null, teamName: 'Team A', timezone: 'Asia/Kolkata', departmentId: MP, departmentName: 'M Pillar Corporation', division: 'SALES',
  available: true, stale: false, lastSyncAt: now, calls: { ...calls, made: 10 * n, connected: 6 * n, notConnected: 4 * n, connectRate: 60, talkSeconds: 3725 * n, uniqueNumbers: 8 * n }, followups: { scheduled: 3, completed: 2, pending: 1, overdue: 1, completionRate: 66.7 }, ...o });
const total = (ps) => { const ok = ps.filter(p => p.available); const s = f => ok.reduce((n, p) => n + f(p), 0);
  return { made: s(p => p.calls.made), connected: s(p => p.calls.connected), notConnected: s(p => p.calls.notConnected), unknownStatus: 0, connectRate: 60, talkSeconds: s(p => p.calls.talkSeconds), uniqueNumbers: s(p => p.calls.uniqueNumbers),
    incoming: 0, missed: 0, followupsScheduled: s(() => 3), followupsCompleted: s(() => 2), followupsPending: s(() => 1), followupsOverdue: s(() => 1) }; };
function reportFor(q) {
  const division = q.get('division'), designation = q.get('designation'), profile = q.get('profileId');
  if (state.empty) return { from: q.get('from'), to: q.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, filters: {}, caller: { id: 'h', name: 'Ravi Mehta', designation: 'DH', designationName: 'Department Head' }, hasData: false, sections: [] };
  let salesPeople = [person('p1', 'Anita Shah', 'Team Lead', 'TEAM_HEAD', 1), person('p2', 'Bharat Joshi', 'Team Member', 'TEAM_MEMBER', 2),
    person('p3', 'Chetan Rao', 'Team Member', 'TEAM_MEMBER', 0, { available: false, calls: null, followups: null, lastSyncAt: null, stale: true }), person('p4', 'Old Data', 'Team Member', 'TEAM_MEMBER', 1, { stale: true })];
  let supportPeople = [person('p5', 'Deepa Nair', 'Team Member', 'TEAM_MEMBER', 3, { division: 'SUPPORT' })];
  if (designation) { salesPeople = salesPeople.filter(p => p.role === designation); supportPeople = supportPeople.filter(p => p.role === designation); }
  if (profile) { salesPeople = salesPeople.filter(p => p.profileId === profile); supportPeople = supportPeople.filter(p => p.profileId === profile); }
  const sec = (name, id, div, people, hash) => ({ departmentId: id, departmentName: name, division: div, connectedEmployees: people.length, unavailable: people.filter(p => !p.available).length,
    anyStale: people.some(p => p.stale), lastSyncAt: now, timezone: 'Asia/Kolkata', timezoneMixed: false, dataHash: hash, totals: total(people), people,
    alreadySent: state.allSent ? { id: 'old', sentAt: '2026-12-12T07:00:00.000Z' } : null });
  const sections = [];
  if (!division || division === 'SALES') if (salesPeople.length) sections.push(sec('M Pillar Corporation', MP, 'SALES', salesPeople, 'a'.repeat(32)));
  if (!division || division === 'SUPPORT') if (supportPeople.length) sections.push(sec('M Pillar Corporation', MP, 'SUPPORT', supportPeople, 'b'.repeat(32)));
  if (state.noData) for (const s of sections) { s.people = s.people.map(p => ({ ...p, available: false, calls: null, followups: null })); s.unavailable = s.people.length; s.totals = total([]); }
  return { from: q.get('from'), to: q.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, filters: {}, caller: { id: 'h', name: 'Ravi Mehta', designation: 'DH', designationName: 'Department Head' }, hasData: sections.length > 0, sections };
}
function list(q) {
  if (state.listFails) return null;
  let items = state.reports.slice();
  if (q.get('mine') === 'true') items = items.filter(r => r.submittedById === 'u1');
  if (q.get('division')) items = items.filter(r => r.division === q.get('division'));
  if (q.get('departmentId')) items = items.filter(r => r.departmentId === q.get('departmentId'));
  if (q.get('submittedBy')) items = items.filter(r => r.submittedById === q.get('submittedBy'));
  if (q.get('from')) items = items.filter(r => r.periodEnd >= q.get('from'));
  if (q.get('to')) items = items.filter(r => r.periodStart <= q.get('to'));
  if (q.get('q')) items = items.filter(r => `${r.department} ${r.submittedBy} ${r.division} ${r.fileName}`.toLowerCase().includes(q.get('q').toLowerCase()));
  const size = Number(q.get('pageSize') || 25), page = Number(q.get('page') || 1);
  return { total: items.length, page, pageSize: size, items: items.slice((page - 1) * size, page * size) };
}
async function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  state.calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body });
  const q = u.searchParams;
  if (p === '/crocodial/report/access') return ok(res, { submit: state.submit, read: state.read, scope: state.read ? 'ALL' : null });
  if (p === '/crocodial/team-activity') return ok(res, { connectedEmployees: 0, label: 'Crocodial Pilot — 0 connected employees', stage: 'PILOT', from: q.get('from'), to: q.get('to'), oldestSyncAt: null, anyStale: false, unavailable: 0, note: '', people: [], totals: null, teams: [], daily: [] });
  if (p === '/crocodial/team-leads') return ok(res, { connectedEmployees: 0, totals: {}, statuses: [] });
  if (p === '/crocodial/refresh-capabilities') return ok(res, { kind: 'DEPARTMENT_HEAD', active: false, departments: [], self: { state: 'NOT_CONNECTED' } });
  if (p === '/crocodial/me') return ok(res, { enabled: false });
  if (p === '/crocodial/report/options') return ok(res, { departments: [{ id: MP, name: 'M Pillar Corporation', divisions: ['SALES', 'SUPPORT'] }], employees: [
    { id: 'p1', name: 'Anita Shah', designation: 'Team Lead', role: 'TEAM_HEAD', departmentId: MP, division: 'SALES' }, { id: 'p2', name: 'Bharat Joshi', designation: 'Team Member', role: 'TEAM_MEMBER', departmentId: MP, division: 'SALES' },
    { id: 'p5', name: 'Deepa Nair', designation: 'Team Member', role: 'TEAM_MEMBER', departmentId: MP, division: 'SUPPORT' }] });
  if (p === '/crocodial/report/preview') return ok(res, reportFor(q));
  if (p === '/crocodial/report/pdf') return ok(res, { fileName: 'Crocodial-Activity-Report-2026-12-06-to-2026-12-12.pdf', contentBase64: PDF.toString('base64') });
  if (req.method === 'POST' && p === '/crocodial/report/submit') {
    if (state.slow) await new Promise(r => setTimeout(r, state.slow));
    if (state.submitFails) return err(res, 'CONFLICT', 409, state.submitFails);
    const r = reportFor(new URLSearchParams({ from: body.from, to: body.to }));
    const sent = r.sections.filter(s => !s.alreadySent).map((s, i) => ({ ...state.reports[0], id: `new${state.reports.length + i}`, division: s.division, submittedAt: now, submittedById: 'u1' }));
    state.reports.unshift(...sent);
    state.allSent = true;
    return ok(res, { sent, skipped: [], failed: [], notified: sent.length * 2 }, 201);
  }
  if (p === '/crocodial/reports/filters') return state.filtersFail ? err(res, 'FORBIDDEN', 403, 'You cannot open Crocodial activity reports.') : ok(res, { departments: [{ id: DG, name: 'Digitree Infotech' }, { id: MP, name: 'M Pillar Corporation' }], submitters: [{ id: 'u1', name: 'Ravi Mehta' }, { id: 'u2', name: 'Priya Rao' }] });
  if (p === '/crocodial/reports') { if (state.forbidden) return err(res, 'FORBIDDEN', 403, 'You cannot open Crocodial activity reports.'); const l = list(q); return l ? ok(res, l) : err(res, 'INTERNAL', 500, 'Something went wrong.'); }
  const m = /^\/crocodial\/reports\/([^/]+)\/file$/.exec(p);
  if (m) { const r = state.reports.find(x => x.id === m[1]); return r ? ok(res, { fileName: r.fileName, contentBase64: PDF.toString('base64'), report: r }) : err(res, 'NOT_FOUND', 404, 'Report not found.'); }
  res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'no fake' } }));
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) { let raw = ''; req.on('data', c => (raw += c)); req.on('end', () => void api(req, res, raw ? JSON.parse(raw) : undefined)); return; }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let confirmBox = () => null;
const calledWith = (method, p) => state.calls.filter(c => c.method === method && c.path === p);
const last = (method, p) => calledWith(method, p).at(-1);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 1000 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Europe/London', acceptDownloads: true });   // a browser in another time zone: times must still read in India time
    const page = await ctx.newPage();
    confirmBox = () => page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: /Send (this report )?to HR/ });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    // ---- someone who may not send sees no report tools ----------------------------------------------------------------------------------
    reset(); state.submit = false;
    await page.goto(base);
    await page.evaluate(() => window.mountHead());
    await page.getByTestId('crocodial-team').waitFor();
    await page.waitForTimeout(400);
    check(await page.getByTestId('croc-report-panel').count() === 0 && calledWith('GET', '/crocodial/report/preview').length === 0 && !(await page.getByText('Send to HR').count()), `${label}: a Team Lead / anyone who may not send sees no report tools, and nothing is requested`);

    // ---- the head's report ------------------------------------------------------------------------------------------------------------------
    reset();
    await page.goto(base);
    await page.evaluate(() => window.mountHead());
    const panel = page.getByTestId('croc-report-panel');
    const fl = name => panel.getByRole('combobox', { name: new RegExp(`^${name}`) });
    await panel.waitFor();
    await page.getByTestId('croc-report-section').first().waitFor();
    check(await panel.getByTestId('croc-export-pdf').isVisible() && await panel.getByTestId('croc-send-hr').isVisible(), `${label}: Export PDF and Send to HR are on the dashboard`);
    const sections = panel.getByTestId('croc-report-section');
    check(await sections.count() === 2 && /M Pillar Corporation\s*·\s*Sales/.test(await sections.nth(0).innerText()) && /M Pillar Corporation\s*·\s*Support/.test(await sections.nth(1).innerText()), `${label}: Sales and Support are separate sections`);
    const first = await sections.nth(0).innerText();
    for (const want of ['TOTAL OUTGOING CALLS', 'CONNECTED CALLS', 'NOT CONNECTED', 'CONNECTION %', 'UNIQUE NUMBERS CALLED', 'TOTAL TALK TIME', 'FOLLOW-UPS SCHEDULED', 'FOLLOW-UPS COMPLETED', 'FOLLOW-UPS PENDING']) check(first.toUpperCase().includes(want), `${label}: the section shows ${want.toLowerCase()}`);
    check(/last synchronised .*IST/.test(first), `${label}: the last synchronisation time is shown in India time`);
    check(/1 of 4 employees has no synchronised Crocodial data yet/.test(first) && /more than 24 hours old/.test(first), `${label}: unavailable and old data are called out`);
    check(await sections.nth(0).getByTestId('croc-report-person').filter({ hasText: 'Chetan Rao' }).getByText(/Not available: Crocodial data has not been read/).isVisible(), `${label}: an employee never synced is "not available", not zero`);
    check((await sections.nth(0).locator('thead th').allTextContents()).join('|') === 'Employee|Designation|Outgoing|Connected|Not connected|Connection %|Unique numbers|Talk time|Follow-ups scheduled|Completed|Pending', `${label}: the employee table has every required column`);
    check(/Sales total · 3 employees with data/.test(await sections.nth(0).getByTestId('croc-report-total').innerText()), `${label}: a total row for the section`);
    check(await sections.nth(0).getByText('Team Lead', { exact: true }).first().isVisible(), `${label}: designations are shown`);
    const pv = last('GET', '/crocodial/report/preview').query;
    check(pv.from && pv.to && !pv.division && !pv.designation, `${label}: the report is read for the dashboard's own period, with no filter`, pv);

    // filters: department / division / designation / employee (each waits for ITS request, so an earlier answer is never mistaken for it)
    const previewWith = (frag) => page.waitForResponse(r => r.url().includes('/crocodial/report/preview') && r.url().includes(frag));
    const settle = () => page.waitForTimeout(120);
    let [r0] = await Promise.all([previewWith('division=SUPPORT'), fl('Division').selectOption('SUPPORT')]);
    await settle();
    check(await sections.count() === 1 && /Support/.test(await sections.first().innerText()), `${label}: the Division filter asks for Support only`);
    [r0] = await Promise.all([previewWith('designation=TEAM_HEAD'), (async () => { await fl('Division').selectOption(''); await fl('Designation').selectOption('TEAM_HEAD'); })()]);
    await settle();
    check(await page.getByTestId('croc-report-person').count() === 1 && /Anita Shah/.test(await page.getByTestId('croc-report-person').first().innerText()), `${label}: the Designation filter asks for Team Leads only`);
    [r0] = await Promise.all([page.waitForResponse(r => r.url().includes('/crocodial/report/preview') && !r.url().includes('designation=')), fl('Designation').selectOption('')]);
    await settle();
    const empOptions = await fl('Employee').locator('option').allTextContents();
    check(empOptions.length === 4 && empOptions[1] === 'Anita Shah (Team Lead)', `${label}: the Employee filter lists the people`, empOptions);
    await fl('Division').selectOption('SUPPORT');
    await settle();
    check((await fl('Employee').locator('option').allTextContents()).join('|') === 'All employees|Deepa Nair (Team Member)', `${label}: and narrows to the chosen division`);
    [r0] = await Promise.all([previewWith('profileId=p5'), fl('Employee').selectOption('p5')]);
    await settle();
    check(await page.getByTestId('croc-report-person').count() === 1 && /Deepa Nair/.test(await page.getByTestId('croc-report-person').first().innerText()), `${label}: the Employee filter asks for that person`);
    await fl('Division').selectOption('SALES');
    await page.waitForFunction(() => document.querySelector('[aria-label="Report filters"] select:nth-of-type(1)') !== null);
    await page.waitForTimeout(500);
    check(await fl('Employee').inputValue() === '', `${label}: a chosen employee who no longer fits the filters is dropped`);
    await fl('Division').selectOption('');
    await fl('Employee').selectOption('');
    await page.waitForTimeout(500);

    // the dashboard's own period buttons drive the report
    await page.getByRole('button', { name: 'Last 30 days' }).click();
    await page.waitForFunction(() => { const t = document.querySelector('[data-testid="croc-report-panel"]')?.textContent ?? ''; return /Last 30 days/.test(t); });
    await page.waitForTimeout(500);
    const pv30 = last('GET', '/crocodial/report/preview').query;
    check((new Date(pv30.to) - new Date(pv30.from)) / 86400000 === 29, `${label}: the report follows the period buttons (last 30 days)`, pv30);

    // Export PDF
    const [dl] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('croc-export-pdf').click()]);
    check(dl.suggestedFilename() === 'Crocodial-Activity-Report-2026-12-06-to-2026-12-12.pdf', `${label}: Export PDF downloads the PDF the server drew`, dl.suggestedFilename());
    const ex = last('GET', '/crocodial/report/pdf').query;
    check(ex.from === pv30.from && ex.to === pv30.to && !ex.division, `${label}: for the same filters and period as the screen`, ex);

    // Send to HR: confirm first, one request, no double send
    state.slow = 400;
    await panel.getByTestId('croc-send-hr').click();
    const dialog = confirmBox();
    await dialog.waitFor();
    const dtext = await dialog.innerText();
    check(/Send this report to HR\?/.test(dtext) && /2 separate reports/.test(dtext) && /Sales: \d+ outgoing calls/.test(dtext) && /Support: \d+ outgoing calls/.test(dtext) && /Last 30 days/.test(dtext), `${label}: it asks first, saying HR gets one report per department and side`, dtext);
    check(calledWith('POST', '/crocodial/report/submit').length === 0, `${label}: nothing is sent before the person confirms`);
    const confirm = dialog.getByRole('button', { name: 'Send to HR' });
    await confirm.click();
    await confirm.click({ timeout: 300 }).catch(() => undefined);   // an impatient second click
    await page.getByTestId('croc-send-result').waitFor();
    check(calledWith('POST', '/crocodial/report/submit').length === 1, `${label}: a double click sends one request`, calledWith('POST', '/crocodial/report/submit').length);
    const sub = last('POST', '/crocodial/report/submit').body;
    check(/^[0-9a-f-]{36}$/.test(sub.requestId) && sub.preset === 'Last 30 days' && sub.from === pv30.from && !('departmentId' in sub), `${label}: the request carries a request id, the period and its label`, sub);
    const result = await page.getByTestId('croc-send-result').innerText();
    check(/2 reports sent to HR/.test(result) && /4 notifications delivered/.test(result) && /Sent: M Pillar Corporation, Sales/.test(result) && /Sent: M Pillar Corporation, Support/.test(result), `${label}: a confirmation says what was sent and that HR was notified`, result);
    check(await page.getByText('The report was sent to HR', { exact: false }).count() + await page.getByText('reports were sent to HR').count() >= 1, `${label}: a success message is shown`);
    // duplicates: after sending, the same report is marked, and cannot be sent again
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-already-sent"]').length === 2);
    check(await panel.getByTestId('croc-send-hr').isDisabled(), `${label}: the report just sent is marked "already sent" and Send to HR is disabled`);
    check(/Already sent to HR on .* IST/.test(await panel.getByTestId('croc-already-sent').first().innerText()), `${label}: with the date it was sent, in India time`);
    state.slow = 0;

    // history
    await panel.getByTestId('croc-history-toggle').click();
    await panel.getByTestId('croc-reports-table').waitFor();
    check((await panel.getByTestId('croc-reports-table').locator('thead th').allTextContents()).join('|') === 'Department|Division|Reporting Period|Submitted By|Designation|Submitted On|Actions', `${label}: the history has the same columns as HR's list`);
    check(last('GET', '/crocodial/reports').query.mine === 'true', `${label}: and is the sender's own`);
    // View inside the CRM
    await panel.getByRole('button', { name: /View the M Pillar Corporation Sales report/ }).first().click();
    const viewer = page.getByTestId('croc-report-dialog');
    await viewer.waitFor();
    await page.getByTestId('croc-report-frame').waitFor();
    check((await page.getByTestId('croc-report-frame').getAttribute('src')).startsWith('blob:'), `${label}: View opens the PDF inside the CRM (from a blob, not a public link)`);
    const fileCalls = state.calls.filter(c => /\/crocodial\/reports\/[^/]+\/file$/.test(c.path));
    check(fileCalls.length >= 1 && fileCalls.at(-1).query.action === 'VIEW', `${label}: opening is asked as a view`, fileCalls.at(-1));
    const [dl2] = await Promise.all([page.waitForEvent('download'), viewer.getByRole('button', { name: 'Download' }).click()]);
    check(/^Crocodial-Activity-.*\.pdf$/.test(dl2.suggestedFilename()) && state.calls.filter(c => /\/file$/.test(c.path)).at(-1).query.action === 'DOWNLOAD', `${label}: the viewer's Download saves the file (asked as a download)`);
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });
    check(true, `${label}: Escape closes the viewer`);

    // errors and empty states
    reset();
    state.submitFails = 'This report was already sent to HR on 12 Dec 2026 14:05 and nothing has changed since.';
    await page.goto(base); await page.evaluate(() => window.mountHead());
    await page.getByTestId('croc-report-section').first().waitFor();
    await page.getByTestId('croc-send-hr').click();
    await confirmBox().getByRole('button', { name: 'Send to HR' }).click();
    await confirmBox().getByText(/already sent to HR on 12 Dec 2026/).waitFor();
    check(await page.getByTestId('croc-send-result').count() === 0, `${label}: a refused send shows the server's message and no success`);
    await confirmBox().getByRole('button', { name: /Cancel|Close/ }).first().click();
    reset(); state.empty = true;
    await page.goto(base); await page.evaluate(() => window.mountHead());
    await page.getByTestId('croc-report-empty').waitFor();
    check(await page.getByTestId('croc-export-pdf').isDisabled() && await page.getByTestId('croc-send-hr').isDisabled(), `${label}: with nobody to report on, Export PDF and Send to HR are off and it says why`);
    reset(); state.noData = true;
    await page.goto(base); await page.evaluate(() => window.mountHead());
    await page.getByTestId('croc-report-section').first().waitFor();
    check(await page.getByTestId('croc-send-hr').isDisabled() && /No Crocodial data has been read/.test(await page.getByTestId('croc-send-hr').getAttribute('title')), `${label}: when nobody's data was ever read there is nothing to send, and the button says so`);
    reset(); state.allSent = true;
    await page.goto(base); await page.evaluate(() => window.mountHead());
    await page.getByTestId('croc-already-sent').first().waitFor();
    check(await page.getByTestId('croc-send-hr').isDisabled() && /already sent to HR/.test(await page.getByTestId('croc-send-hr').getAttribute('title')), `${label}: an already sent report cannot be sent again`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the dashboard does not scroll sideways`);

    // ---- HR's Crocodial Activity ------------------------------------------------------------------------------------------------------------
    reset();
    await page.goto(base); await page.evaluate(() => window.mountHr());
    await page.getByTestId('croc-reports-sales').waitFor();
    check(await page.getByRole('heading', { name: 'Crocodial Activity' }).isVisible(), `${label}: HR's page is "Crocodial Activity"`);
    const sales = page.getByTestId('croc-reports-sales'), support = page.getByTestId('croc-reports-support');
    check(await sales.getByTestId('croc-report-row').count() === 2 && await support.getByTestId('croc-report-row').count() === 1, `${label}: Sales and Support reports are in separate sections (2 and 1)`);
    check((await sales.locator('thead th').first().locator('xpath=ancestor::tr').innerText()).replace(/\s+/g, '|').length > 0 && (await sales.locator('thead th').allTextContents()).join('|').includes('Department|Division|Reporting Period|Submitted By|Designation|Submitted On|Actions'), `${label}: the columns are Department, Division, Reporting Period, Submitted By, Designation, Submitted On, Actions`);
    check(await sales.getByRole('heading', { name: 'Digitree Infotech' }).isVisible() && await sales.getByRole('heading', { name: 'M Pillar Corporation' }).isVisible(), `${label}: within a side, by department`);
    const row = sales.getByTestId('croc-report-row').filter({ hasText: 'M Pillar Corporation' }).first();
    const rowText = await row.innerText();
    check(/Sales/.test(rowText) && /06 Dec 2026 to 12 Dec 2026/.test(rowText) && /Ravi Mehta/.test(rowText) && /DH/.test(rowText) && /12 Dec 2026, 02:05 pm IST/.test(rowText), `${label}: department, side, period, sender, DH and the time of sending in India time (a browser in London still reads 14:05 IST)`, rowText);
    check(/OH/.test(await sales.getByTestId('croc-report-row').filter({ hasText: 'Digitree' }).innerText()), `${label}: an Operations Head's report is marked OH`);
    check(await row.getByRole('button', { name: /^View/ }).isVisible() && await row.getByRole('button', { name: /^Download/ }).isVisible(), `${label}: View and Download on each report`);
    await row.getByRole('button', { name: /^View/ }).click();
    await page.getByTestId('croc-report-frame').waitFor();
    check((await page.getByTestId('croc-report-frame').getAttribute('src')).startsWith('blob:') && last('GET', '/crocodial/reports/r1/file').query.action === 'VIEW', `${label}: View opens the PDF in the CRM`);
    await page.getByRole('button', { name: 'Close' }).click();
    const [dl3] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', { name: /^Download/ }).click()]);
    check(dl3.suggestedFilename().startsWith('Crocodial-Activity-M-Pillar') && last('GET', '/crocodial/reports/r1/file').query.action === 'DOWNLOAD', `${label}: Download saves the stored PDF`);
    // filters
    await page.getByLabel('Division').selectOption('SUPPORT');
    await page.waitForFunction(() => !document.querySelector('[data-testid="croc-reports-sales"]'));
    check(last('GET', '/crocodial/reports').query.division === 'SUPPORT' && await page.getByTestId('croc-reports-support').getByTestId('croc-report-row').count() === 1, `${label}: filter by Sales / Support`);
    await page.getByLabel('Division').selectOption('');
    await page.getByLabel('Department').selectOption(DG);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-report-row"]').length === 1);
    check(last('GET', '/crocodial/reports').query.departmentId === DG, `${label}: filter by department`);
    await page.getByLabel('Department').selectOption('');
    await page.getByLabel('Submitted by').selectOption('u2');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-report-row"]').length === 1);
    check(last('GET', '/crocodial/reports').query.submittedBy === 'u2', `${label}: filter by the employee who submitted`);
    await page.getByLabel('Submitted by').selectOption('');
    await page.getByLabel('Reporting period from').fill('2026-12-10');
    await page.getByLabel('to', { exact: true }).fill('2026-12-12');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-report-row"]').length === 2);
    const lq = last('GET', '/crocodial/reports').query;
    check(lq.from === '2026-12-10' && lq.to === '2026-12-12', `${label}: filter by reporting period`, lq);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-report-row"]').length === 3);
    const before = calledWith('GET', '/crocodial/reports').length;
    await page.getByPlaceholder(/Department, sender/).pressSequentially('digi', { delay: 30 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-report-row"]').length === 1);
    check(last('GET', '/crocodial/reports').query.q === 'digi' && calledWith('GET', '/crocodial/reports').length - before <= 2, `${label}: search waits for a pause in typing (not a request per letter)`, calledWith('GET', '/crocodial/reports').length - before);
    await page.getByPlaceholder(/Department, sender/).fill('zzz');
    await page.getByTestId('croc-reports-empty').waitFor();
    check(/No reports match these filters/.test(await page.getByTestId('croc-reports-empty').innerText()), `${label}: a search with no result says so`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: HR's page does not scroll sideways (the tables scroll in their boxes)`);

    // the other states
    reset(); state.reports = [];
    await page.goto(base); await page.evaluate(() => window.mountHr());
    await page.getByTestId('croc-reports-empty').waitFor();
    check(/No Crocodial activity reports have been submitted yet/.test(await page.getByTestId('croc-reports-empty').innerText()), `${label}: nothing submitted yet says so`);
    reset(); state.listFails = true;
    await page.goto(base); await page.evaluate(() => window.mountHr());
    await page.getByRole('alert').waitFor();
    check(/Try again/.test(await page.getByRole('alert').innerText()), `${label}: a failure shows an error with a retry`);
    state.listFails = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByTestId('croc-reports-sales').waitFor();
    check(true, `${label}: and Try again reloads the list`);
    reset(); state.forbidden = true;
    await page.goto(base); await page.evaluate(() => window.mountHr());
    await page.getByRole('alert').waitFor();
    check(/cannot open Crocodial activity reports/.test(await page.getByRole('alert').innerText()) && await page.getByTestId('croc-report-row').count() === 0, `${label}: someone not allowed gets the database's refusal and no rows`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== CROCODIAL REPORTS BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser?.close(); srv.close(); }
