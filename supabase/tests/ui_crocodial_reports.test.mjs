// Browser test of the Crocodial activity screens: the Operations / Department Head's filters, live report and Export PDF (there is no Send to HR any
// more), and HR's Crocodial Activity page: direct employee activity (Daily / Weekly / Monthly / Custom, department, designation and name filters, Sales and
// Support apart, View Activity, employee and department PDFs) and the archive of reports sent earlier, at desktop and phone width. The API is a fake.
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
  state = { hrForbidden: false, submit: true, read: true, empty: false, allSent: false, noData: false, slow: 0, submitFails: null, calls: [], reports: [], filtersFail: false, listFails: false, forbidden: false };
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
  // the Sales job role is kept apart from the hierarchy: the Team Lead is a Sales Executive, the members are a Business Associate and a Telecaller (20270602000100)
  const jobRole = q.get('jobRole');
  let salesPeople = [person('p1', 'Anita Shah', 'Team Lead', 'TEAM_HEAD', 1, { jobRole: 'SALES_EXECUTIVE' }), person('p2', 'Bharat Joshi', 'Team Member', 'TEAM_MEMBER', 2, { jobRole: 'BUSINESS_ASSOCIATE' }),
    person('p3', 'Chetan Rao', 'Team Member', 'TEAM_MEMBER', 0, { jobRole: 'TELECALLER', available: false, calls: null, followups: null, lastSyncAt: null, stale: true }), person('p4', 'Old Data', 'Team Member', 'TEAM_MEMBER', 1, { jobRole: 'BUSINESS_ASSOCIATE', stale: true })];
  let supportPeople = [person('p5', 'Deepa Nair', 'Team Member', 'TEAM_MEMBER', 3, { division: 'SUPPORT', jobRole: null })];
  // Support's Customers Approached (20270603000100): the period has it; the days of the fake Weekly answer do not (N/A, never 0)
  supportPeople[0].calls = { ...supportPeople[0].calls, incoming: 5, missed: 2, customersApproached: 4 };
  if (jobRole) { salesPeople = salesPeople.filter(p => p.jobRole === jobRole); supportPeople = supportPeople.filter(p => p.jobRole === jobRole); }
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
const hrPerson = (p, i) => ({ ...p, lastActivityAt: p.available ? new Date(Date.UTC(2026, 11, 12, 8, 35 - i)).toISOString() : null });
function hrActivity(q) {
  const r = reportFor(q);
  let k = 0;
  r.caller = { id: 'hr', name: 'Hema HR', designation: 'HR', designationName: 'HR' };
  if (q.get('departmentId') && q.get('departmentId') !== MP) { r.sections = []; r.hasData = false; }
  r.sections = r.sections.map(s => ({ ...s, people: s.people.map(p => hrPerson(p, k++)) }));
  return r;
}
const CALLS = Array.from({ length: 60 }, (_, i) => ({ callAt: new Date(Date.UTC(2026, 11, 12, 8, 35) - i * 600_000).toISOString(), type: i % 10 === 9 ? 'missed' : i % 7 === 6 ? 'incoming' : 'outgoing',
  connected: i % 4 === 3 ? null : i % 3 !== 0, durationSeconds: i % 3 === 0 ? 0 : 65 + i, contactName: `Contact ${i}`, phone: `XXXXXX${1000 + i}`, leadStatus: 'Interested' }));
function hrEmployee(q) {
  const r = hrActivity(new URLSearchParams({ from: q.get('from'), to: q.get('to') }));
  const person = r.sections.flatMap(s => s.people).find(p => p.profileId === q.get('profileId'));
  if (!person) return null;
  const page = Number(q.get('page') || 1), size = Number(q.get('pageSize') || 50);
  return { person, from: q.get('from'), to: q.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, caller: r.caller,
    calls: { total: person.available ? CALLS.length : 0, offset: (page - 1) * size, limit: size, items: person.available ? CALLS.slice((page - 1) * size, page * size) : [] },
    followups: { total: 1, items: [{ scheduledAt: '2026-12-11T05:30:00.000Z', done: false, note: 'Call back', leadName: 'Ravi Traders', overdue: true }] } };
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
const PM = {
  TELECALLER: { calls: 120, callSeconds: 5400, hotLeads: 7, demosScheduled: 4, demosAttempted: 3 },
  BUSINESS_ASSOCIATE: { connectedCalls: 60, leads: 25, callSeconds: 7300, demosGiven: 9, proposalsSent: 6, followUps: 31, amountProposed: 450000, amountReceived: 125000 },
  SALES_EXECUTIVE: { uniqueVisits: 40, demos: 5, shopsCovered: 33, proposalsSent: 3, amountProposed: 90000, amountReceived: 25000 }
};
const perfOf = id => { const p = hrActivity(new URLSearchParams({ from: '2026-12-01', to: '2026-12-01' })).sections.flatMap(x => x.people).find(x => x.profileId === id);
  return p && p.jobRole ? { profileId: id, name: p.name, designation: p.jobRole, departmentId: MP, departmentName: 'M Pillar Corporation', teamName: 'Team A', metrics: PM[p.jobRole] } : null; };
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
  if (p === '/crocodial/hr/options') return state.hrForbidden ? err(res, 'FORBIDDEN', 403, 'You cannot open Crocodial activity.') : ok(res, { departments: [{ id: MP, name: 'M Pillar Corporation', divisions: ['SALES', 'SUPPORT'] }, { id: DG, name: 'Digitree Infotech', divisions: ['SALES'] }] });
  if (p === '/crocodial/hr/activity') return state.hrForbidden ? err(res, 'FORBIDDEN', 403, 'You cannot open Crocodial activity.') : ok(res, hrActivity(q));
  if (p === '/crocodial/hr/employee') { const e = hrEmployee(q); return e ? ok(res, e) : err(res, 'NOT_FOUND', 404, 'Employee not found.'); }
  if (p === '/crocodial/hr/employee/daily') {
    const e = hrEmployee(q);
    if (!e) return err(res, 'NOT_FOUND', 404, 'Employee not found.');
    const days = []; for (let t = Date.parse(q.get('from')); t <= Date.parse(q.get('to')); t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
    const c = n => ({ made: n, connected: n, notConnected: 0, unknownStatus: 0, connectRate: n ? 100 : null, talkSeconds: n * 60, uniqueNumbers: n, incoming: 0, missed: 0 });
    return ok(res, { person: { ...e.person, calls: { ...e.person.calls, uniqueNumbers: 5 } }, from: e.from, to: e.to, timezone: e.timezone, generatedAt: e.generatedAt, caller: e.caller,
      days: days.map((d, i) => ({ date: d, calls: c(i === days.length - 1 ? 0 : 2), followups: { scheduled: 2, completed: 1, pending: 1, overdue: 0, completionRate: 50 } })) });
  }
  if (p === '/crocodial/hr/pdf') return ok(res, { fileName: q.get('departmentId') ? 'Crocodial-Activity-M-Pillar-Corporation-Sales-2026-12-12-to-2026-12-12.pdf' : 'Crocodial-Activity-Report-2026-12-12-to-2026-12-12.pdf', contentBase64: PDF.toString('base64') });
  if (p === '/crocodial/hr/employee/pdf') return ok(res, { fileName: 'Crocodial-Activity-Anita-Shah-2026-12-12-to-2026-12-12.pdf', contentBase64: PDF.toString('base64') });
  // the Employee Performance report: the figures of the employee's JOB ROLE only (the same functions HR > Employee Performance reads)
  if (p === '/employee-performance/report' || p === '/employee-performance/daily') {
    const e = perfOf(q.get('profileId'));
    if (p === '/employee-performance/daily') {
      const days = []; for (let t = Date.parse(q.get('from')), i = 0; t <= Date.parse(q.get('to')); t += 86400000, i++) days.push({ date: new Date(t).toISOString().slice(0, 10), metrics: i % 2 ? Object.fromEntries(Object.keys(PM[e.designation]).map(k => [k, 0])) : PM[e.designation] });
      return ok(res, { from: q.get('from'), to: q.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, caller: { id: 'hr', name: 'Hema HR' }, hasData: true, employee: e, days });
    }
    return ok(res, { from: q.get('from'), to: q.get('to'), timezone: 'Asia/Kolkata', generatedAt: now, filters: {}, caller: { id: 'hr', name: 'Hema HR' }, hasData: !!e, departments: [],
      sections: e ? [{ departmentId: MP, departmentName: e.departmentName, designation: e.designation, employeeCount: 1, employees: [e], totals: e.metrics, unavailable: {} }] : [] });
  }
  if (p === '/employee-performance/pdf') return ok(res, { fileName: `Employee-Performance-${q.get('scope')}.pdf`, contentBase64: PDF.toString('base64') });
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
    check(await panel.getByTestId('croc-export-pdf').isVisible() && await panel.getByTestId('croc-send-hr').count() === 0 && await page.getByText('Send to HR').count() === 0, `${label}: Export PDF is on the dashboard and there is no Send to HR`);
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

    // empty state
    reset(); state.empty = true;
    await page.goto(base); await page.evaluate(() => window.mountHead());
    await page.getByTestId('croc-report-empty').waitFor();
    check(await page.getByTestId('croc-export-pdf').isDisabled(), `${label}: with nobody to report on, Export PDF is off and it says why`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the dashboard does not scroll sideways`);

    // ---- HR's Crocodial Activity ------------------------------------------------------------------------------------------------------------
    reset();
    await page.goto(base); await page.evaluate(() => window.mountHr());
    await page.getByTestId('hr-side-sales').waitFor();
    check(await page.getByRole('heading', { name: 'Crocodial Activity' }).isVisible(), `${label}: HR's page is "Crocodial Activity"`);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const hrq = () => last('GET', '/crocodial/hr/activity').query;
    check(hrq().from === today && hrq().to === today && await page.getByTestId('hr-side-support').isVisible(), `${label}: HR sees employees directly (today), Sales and Support in separate sections`);
    const hrSales = page.getByTestId('hr-side-sales');
    check(await hrSales.getByRole('heading', { name: /M Pillar Corporation/ }).isVisible(), `${label}: department by department`);
    check((await hrSales.locator('thead th').allTextContents()).slice(0, 5).join('|') === 'Employee Name|Department|Job Role|Activity Date|Actions', `${label}: the columns are Employee Name, Department, Job Role, Activity Date, Actions`);
    const anita = hrSales.getByTestId('hr-employee-row').filter({ hasText: 'Anita Shah' });
    check(/M Pillar Corporation/.test(await anita.innerText()) && /Sales Executive/.test(await anita.getByTestId('hr-job-role').innerText()) && /12 Dec 2026/.test(await anita.innerText()), `${label}: name, department, JOB ROLE (a Team Lead who is a Sales Executive) and the activity date (India date)`, await anita.innerText());
    const roleOf = async n => (await hrSales.getByTestId('hr-employee-row').filter({ hasText: n }).getByTestId('hr-job-role').innerText()).split('\n')[0].trim();
    check(await roleOf('Anita Shah') === 'Sales Executive' && await roleOf('Bharat Joshi') === 'Business Associate' && await roleOf('Chetan Rao') === 'Telecaller', `${label}: the table lists the operational job role of each Sales employee`);
    check(await page.getByRole('combobox', { name: /^Designation/ }).count() === 0, `${label}: there is no hierarchy Designation dropdown for Sales`);
    const jobSel = page.getByRole('combobox', { name: /^Job Role/ });
    const jobOpts = await jobSel.evaluate(el => [...el.querySelectorAll('option')].map(o => o.textContent));
    check(jobOpts.join('|') === 'All Job Roles|Telecaller|Business Associate|Sales Executive' && !jobOpts.some(o => /Department Head|Team Lead|Team Member/.test(o)), `${label}: the Job Role dropdown: All Job Roles, Telecaller, Business Associate, Sales Executive (no Department Head / Team Lead / Team Member)`, jobOpts);
    check(/Not synced yet/.test(await hrSales.getByTestId('hr-employee-row').filter({ hasText: 'Chetan Rao' }).innerText()), `${label}: someone never synced is "Not synced yet", not a made-up date`);
    check(await anita.getByRole('button', { name: /View activity of Anita Shah/ }).isVisible() && await anita.getByRole('button', { name: /Download PDF of Anita Shah/ }).isVisible(), `${label}: View Activity and Download PDF against each employee`);
    // periods: weekly / monthly / previous / custom
    await page.getByRole('button', { name: 'Weekly' }).click();
    await page.waitForFunction(() => /–|to/.test(document.querySelector('[data-testid="hr-period-label"]')?.textContent ?? ''));
    await page.waitForTimeout(300);
    check(hrq().from !== hrq().to && (new Date(hrq().to) - new Date(hrq().from)) / 86400000 === 6 && new Date(`${hrq().from}T00:00:00Z`).getUTCDay() === 1, `${label}: Weekly asks for Monday to Sunday`, hrq());
    await page.getByRole('button', { name: 'Monthly' }).click();
    await page.waitForTimeout(400);
    check(hrq().from.endsWith('-01') && Number(hrq().to.slice(8)) >= 28, `${label}: Monthly asks for the whole month`, hrq());
    const monthNow = hrq().from;
    await page.getByRole('button', { name: 'Previous period' }).click();
    await page.waitForFunction(m => document.querySelector('[data-testid="hr-period-label"]') !== null && true, monthNow);
    await page.waitForTimeout(400);
    check(hrq().to < monthNow && hrq().from.endsWith('-01'), `${label}: Previous goes back a month (history stays reachable)`, hrq());
    await page.getByRole('button', { name: 'Custom' }).click();
    await page.getByLabel('From date').fill('2026-11-01');
    await page.getByLabel('To date').fill('2026-11-20');
    await page.waitForTimeout(500);
    check(hrq().from === '2026-11-01' && hrq().to === '2026-11-20', `${label}: Custom asks for the chosen dates`, hrq());
    await page.getByRole('button', { name: 'Daily' }).click();
    await page.waitForTimeout(400);
    // filters
    const deptSel = page.getByRole('combobox', { name: /^Department/ });
    const groups = await deptSel.evaluate(el => [...el.querySelectorAll('optgroup')].map(g => `${g.label}: ${[...g.querySelectorAll('option')].map(o => o.textContent).join(', ')}`));
    check(groups.join(' | ') === 'Sales: M Pillar Corporation, Digitree Infotech | Support: M Pillar Corporation', `${label}: the Department dropdown lists Sales and Support departments separately, by their CRM names`, groups);
    await deptSel.selectOption(`${MP}|SALES`);
    await page.waitForTimeout(400);
    check(hrq().departmentId === MP && hrq().division === 'SALES' && await page.getByTestId('hr-side-support').count() === 0, `${label}: choosing a department shows only that department's employees`, hrq());
    const [dlDept] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download Department Report' }).click()]);
    const dpq = last('GET', '/employee-performance/pdf').query;
    check(/Employee-Performance-DEPARTMENT/.test(dlDept.suggestedFilename()) && dpq.departmentId === MP && dpq.scope === 'DEPARTMENT' && !dpq.profileId, `${label}: Download Department Report for Sales is the role-wise report (each job role in its own section)`, dpq);
    await page.getByRole('combobox', { name: /^Job Role/ }).selectOption('SALES_EXECUTIVE');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-employee-row"]').length === 1);
    check(hrq().jobRole === 'SALES_EXECUTIVE' && !hrq().designation && /Anita Shah/.test(await page.getByTestId('hr-employee-row').first().innerText()), `${label}: the Job Role filter asks for that job role (not a designation) and lists the Team Lead who is a Sales Executive`, hrq());
    await page.getByRole('combobox', { name: /^Job Role/ }).selectOption('');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-employee-row"]').length > 1);
    check(!hrq().jobRole, `${label}: All Job Roles sends no job-role filter`, hrq());
    // opt-in screenshots (CROC_SHOT_DIR=<dir>): the filter bar with the Job Role dropdown open, and the table; synthetic names and figures only
    if (process.env.CROC_SHOT_DIR && label.startsWith('desktop')) {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(process.env.CROC_SHOT_DIR, { recursive: true });
      await page.locator('label:has-text("Job Role") select').evaluate(el => { el.size = 4; el.style.height = '92px'; el.style.position = 'relative'; el.style.zIndex = '5'; });
      await page.getByTestId('hr-employee-activity').screenshot({ path: `${process.env.CROC_SHOT_DIR}/crocodial-activity-job-role.png` });
      await page.locator('label:has-text("Job Role") select').evaluate(el => { el.removeAttribute('size'); el.style.height = ''; });
    }
    // Support keeps the designation filter
    await deptSel.selectOption(`${MP}|SUPPORT`);
    await page.getByRole('combobox', { name: /^Designation/ }).waitFor();
    check(await page.getByRole('combobox', { name: /^Job Role/ }).count() === 0, `${label}: a Support department is filtered by designation, not by job role`);
    await page.getByRole('combobox', { name: /^Designation/ }).selectOption('TEAM_MEMBER');
    await page.waitForTimeout(400);
    check(hrq().designation === 'TEAM_MEMBER' && !hrq().jobRole, `${label}: the Support designation filter`, hrq());
    await page.getByRole('combobox', { name: /^Designation/ }).selectOption('');
    await deptSel.selectOption('');
    await page.waitForTimeout(400);
    const hrBefore = calledWith('GET', '/crocodial/hr/activity').length;
    const picker = page.getByRole('combobox', { name: 'Employee Name' });
    await picker.fill('bhar');
    const lb = page.getByRole('listbox');
    check(await lb.getByRole('option').count() === 2 && /All Employees/.test(await lb.getByRole('option').first().innerText()), `${label}: the Employee Name dropdown is searchable and starts with All Employees`);
    await lb.getByRole('option', { name: 'Bharat Joshi' }).click();
    await page.waitForTimeout(200);
    check(await page.getByTestId('hr-employee-row').count() === 1 && /Bharat Joshi/.test(await page.getByTestId('hr-employee-row').innerText()) && calledWith('GET', '/crocodial/hr/activity').length === hrBefore, `${label}: the employee-name filter narrows the list at once, without asking again`);
    await picker.fill('zzz');
    check(/No employee matches/.test(await page.getByRole('listbox').innerText()), `${label}: a name with no match says so`);
    await picker.fill('');
    await lb.getByRole('option', { name: 'All Employees' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-employee-row"]').length > 1);
    check(true, `${label}: All Employees brings everyone back`);
    // View Activity of a Sales Executive: the Sales Executive figures only, not the generic call figures
    const crocBefore = calledWith('GET', '/crocodial/hr/employee').length;
    await anita.getByRole('button', { name: /View activity of Anita Shah/ }).click();
    const seDlg = page.getByTestId('hr-employee-panel');
    await seDlg.getByTestId('perf-role-figures').waitFor();
    const seTxt = (await seDlg.getByTestId('perf-role-figures').innerText()).replace(/\s+/g, ' ');
    check(['Total Unique Visits', 'Total Demos', 'Total Shops Covered', 'Total Proposals Sent', 'Total Amount Proposed', 'Total Amount Received'].every(l => new RegExp(l, 'i').test(seTxt))
      && !/Total Calls|Connected Calls|Hot Leads|Outgoing|Connection %|Talk time/i.test(seTxt) && await seDlg.getByTestId('hr-employee-stats').count() === 0 && await seDlg.getByTestId('hr-employee-calls').count() === 0
      && calledWith('GET', '/crocodial/hr/employee').length === crocBefore, `${label}: View Activity of a Sales Executive shows the Sales Executive parameters only (no call figures, no call log)`, seTxt);
    check(last('GET', '/employee-performance/report').query.profileId === 'p1', `${label}: read through the Employee Performance report`);
    if (process.env.CROC_SHOT_DIR && label.startsWith('desktop')) await seDlg.screenshot({ path: `${process.env.CROC_SHOT_DIR}/activity-sales-executive.png` });
    await seDlg.getByRole('button', { name: 'Back to all employees' }).click();
    await seDlg.waitFor({ state: 'detached' });
    // View Activity of a Business Associate: the Business Associate figures, and the call log under them
    const bharat = hrSales.getByTestId('hr-employee-row').filter({ hasText: 'Bharat Joshi' });
    await bharat.getByRole('button', { name: /View activity of Bharat Joshi/ }).click();
    const dlg = page.getByTestId('hr-employee-panel');
    await dlg.getByTestId('hr-employee-calls').waitFor();
    const baTxt = (await dlg.getByTestId('perf-role-figures').innerText()).replace(/\s+/g, ' ');
    check(['Total Connected Calls', 'Total Leads', 'Total Call Duration', 'Total Demos Given', 'Total Proposals Sent', 'Total Daily Follow-ups', 'Total Amount Proposed', 'Total Amount Received'].every(l => new RegExp(l, 'i').test(baTxt))
      && !/Hot Leads|Unique Visits|Shops Covered|Outgoing|Connection %/i.test(baTxt) && await dlg.getByTestId('hr-employee-stats').count() === 0, `${label}: View Activity of a Business Associate shows the Business Associate parameters only`, baTxt);
    if (process.env.CROC_SHOT_DIR && label.startsWith('desktop')) await dlg.screenshot({ path: `${process.env.CROC_SHOT_DIR}/activity-business-associate.png` });
    const eq = last('GET', '/crocodial/hr/employee').query;
    check(eq.profileId === 'p2' && eq.from === hrq().from && eq.to === hrq().to, `${label}: View Activity asks for that employee and the period on screen`, eq);
    const callsTxt = await dlg.getByTestId('hr-employee-calls').innerText();
    check((await dlg.getByTestId('hr-employee-calls').locator('thead th').allTextContents()).join('|') === 'Date and time|Type|Contact|Phone|Lead status|Duration|Status' && /XXXXXX1000/.test(callsTxt) && /1m 06s/.test(callsTxt)
      && /Connected/.test(callsTxt) && /Not connected/.test(callsTxt) && /Unknown/.test(callsTxt) && /Missed/.test(callsTxt) && /Incoming/.test(callsTxt) && /IST/.test(callsTxt), `${label}: every call with its time (India), type, masked number, duration and status`);
    check(await dlg.getByText('Page 1 of 2').isVisible() && await dlg.getByText('Calls (60)').isVisible(), `${label}: the call log pages and says how many calls there are`);
    await dlg.getByRole('button', { name: 'Next' }).click();
    await dlg.getByText('Page 2 of 2').waitFor();
    check(last('GET', '/crocodial/hr/employee').query.page === '2', `${label}: the next page is asked for`);
    check(await dlg.getByText('Follow-ups scheduled in this period (1)').isVisible() && /Call back/.test(await dlg.innerText()), `${label}: follow-ups are listed`);
    const [dlE] = await Promise.all([page.waitForEvent('download'), dlg.getByTestId('hr-employee-pdf').click()]);
    check(/^Employee-Performance-INDIVIDUAL\.pdf$/.test(dlE.suggestedFilename()) && last('GET', '/employee-performance/pdf').query.profileId === 'p2' && last('GET', '/employee-performance/pdf').query.scope === 'INDIVIDUAL', `${label}: Download PDF in the employee's panel saves that employee's role-specific PDF`);
    await dlg.getByRole('button', { name: 'Back to all employees' }).click();
    await dlg.waitFor({ state: 'detached' });
    // the Weekly view: a table with one row for each date and only the parameters of the employee's job role, the week's own totals, no individual call, and the single-page weekly PDF
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-employee-row"]').length > 0);
    const ROLE_LABELS = { 'Anita Shah': ['Total Unique Visits', 'Total Demos', 'Total Shops Covered', 'Total Proposals Sent', 'Total Amount Proposed', 'Total Amount Received'],
      'Bharat Joshi': ['Total Connected Calls', 'Total Leads', 'Total Call Duration', 'Total Demos Given', 'Total Proposals Sent', 'Total Daily Follow-ups', 'Total Amount Proposed', 'Total Amount Received'],
      'Chetan Rao': ['Total Calls', 'Total Call Duration', 'Total Hot Leads', 'Total Demos Scheduled', 'Total Demos Attempted'] };
    const headSets = [];
    for (const [who, labels] of Object.entries(ROLE_LABELS)) {
      await page.locator('[data-testid="hr-employee-row"]').filter({ hasText: who }).getByRole('button', { name: new RegExp(`View activity of ${who}`) }).click();
      const wk = page.getByTestId('hr-employee-panel');
      await wk.getByTestId('perf-daily-table').waitFor();
      const heads = (await wk.getByTestId('perf-daily-table').locator('thead th').allTextContents()).map(x => x.trim().toLowerCase());
      headSets.push(heads.join('|'));
      check(heads.join('|') === ['Date', ...labels].map(x => x.toLowerCase()).join('|'), `${label}: the Weekly report of ${who} has the date and exactly their job role's parameters`, heads);
      check(await wk.getByTestId('perf-daily-row').count() === 7 && await wk.getByTestId('perf-daily-total').count() === 1 && /Weekly Total/.test(await wk.getByTestId('perf-daily-total').innerText()), `${label}: ${who}: a row for each of the seven dates and the weekly total`);
      const wq = last('GET', '/employee-performance/daily').query;
      check(wq.profileId === calledWith('GET', '/employee-performance/daily').at(-1).query.profileId && (Date.parse(wq.to) - Date.parse(wq.from)) / 86400000 === 6, `${label}: ${who}: the week is asked for date by date`, wq);
      check(await wk.getByTestId('hr-employee-calls').count() === 0 && await wk.getByTestId('hr-week-days').count() === 0 && !/XXXXXX|Outgoing calls|Connection %/i.test(await wk.innerText()), `${label}: ${who}: no individual call and no generic call cards in the Weekly view`);
      const [dlW] = await Promise.all([page.waitForEvent('download'), wk.getByTestId('hr-employee-pdf').click()]);
      const pq = last('GET', '/employee-performance/pdf').query;
      check(/Weekly PDF/.test(await wk.getByTestId('hr-employee-pdf').innerText()) && pq.layout === 'weekly' && pq.scope === 'INDIVIDUAL' && pq.profileId === wq.profileId && dlW.suggestedFilename().endsWith('.pdf'), `${label}: ${who}: the Weekly PDF is the single-page role report`, pq);
      if (process.env.CROC_SHOT_DIR && label.startsWith('desktop')) await wk.screenshot({ path: `${process.env.CROC_SHOT_DIR}/weekly-${who.split(' ')[0].toLowerCase()}.png` });
      await wk.getByRole('button', { name: 'Back to all employees' }).click();
      await wk.waitFor({ state: 'detached' });
    }
    check(new Set(headSets).size === 3, `${label}: the three job roles get three different Weekly reports`);
    // a Support employee: the standard Crocodial figures plus the Support parameters, date by date with the week's own totals
    const SUPPORT_LABELS = ['Total Outgoing Calls', 'Total Incoming Calls', 'Connected Calls', 'Not Connected Calls', 'Connection %', 'Total Call Duration', 'Unique Numbers', 'Customers Approached', 'Follow-ups', 'Missed Calls'];
    {
      await page.locator('[data-testid="hr-employee-row"]').filter({ hasText: 'Deepa Nair' }).getByRole('button', { name: /View activity of Deepa Nair/ }).click();
      const sw = page.getByTestId('hr-employee-panel');
      await sw.getByTestId('hr-support-week').waitFor();
      const heads = (await sw.getByTestId('hr-support-week').locator('thead th').allTextContents()).map(x => x.trim());
      check(heads.join('|') === ['Date', ...SUPPORT_LABELS].join('|'), `${label}: the Support Weekly report has the date and the Support parameters`, heads);
      check(await sw.getByTestId('hr-support-week-row').count() === 7 && /Weekly Total/.test(await sw.getByTestId('hr-support-week-total').innerText()), `${label}: Support: a row for each of the seven dates and the weekly total`);
      const tot = (await sw.getByTestId('hr-support-week-total').locator('td').allTextContents()).map(x => x.trim());
      check(tot[1] === '30' && tot[2] === '5' && tot[8] === '4' && tot[10] === '2', `${label}: Support: the weekly total is the period's own figures (30 outgoing, 5 incoming, 4 customers approached, 2 missed)`, tot);
      const day = (await sw.getByTestId('hr-support-week-row').first().locator('td').allTextContents()).map(x => x.trim());
      check(day[8] === 'N/A', `${label}: Support: a date whose Customers Approached is not available says N/A, never 0`, day);
      check(await sw.getByTestId('perf-daily-table').count() === 0 && await sw.getByTestId('hr-employee-calls').count() === 0, `${label}: Support: no job-role table and no individual call in the Weekly view`);
      const [dlS] = await Promise.all([page.waitForEvent('download'), sw.getByTestId('hr-employee-pdf').click()]);
      const sq = last('GET', '/crocodial/hr/employee/pdf').query;
      check(sq.profileId === 'p5' && sq.layout === 'daily' && dlS.suggestedFilename().endsWith('.pdf'), `${label}: Support: the Weekly PDF is the Crocodial weekly report of that employee`, sq);
      if (process.env.CROC_SHOT_DIR && label.startsWith('desktop')) await sw.screenshot({ path: `${process.env.CROC_SHOT_DIR}/weekly-support.png` });
      await sw.getByRole('button', { name: 'Back to all employees' }).click();
      await sw.waitFor({ state: 'detached' });
    }
    await page.getByRole('button', { name: 'Daily', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="hr-employee-row"]').length > 0);
    {
      // Support, Daily: the ten figures as cards, and the detailed call history under them
      await page.locator('[data-testid="hr-employee-row"]').filter({ hasText: 'Deepa Nair' }).getByRole('button', { name: /View activity of Deepa Nair/ }).click();
      const sd = page.getByTestId('hr-employee-panel');
      await sd.getByTestId('hr-support-figures').waitFor();
      const txt = await sd.getByTestId('hr-support-figures').innerText();
      check(SUPPORT_LABELS.every(l => txt.toLowerCase().includes(l.toLowerCase())) && /Customers Approached\s*4/i.test(txt) && /Missed Calls\s*2/i.test(txt), `${label}: Support Daily view shows every Support parameter`, txt);
      check(await sd.getByTestId('hr-employee-stats').count() === 0 && await sd.getByTestId('hr-employee-calls').isVisible(), `${label}: Support: no duplicate generic cards, and the call history is kept`);
      if (process.env.CROC_SHOT_DIR && label.startsWith('desktop')) await sd.screenshot({ path: `${process.env.CROC_SHOT_DIR}/daily-support.png` });
      await sd.getByRole('button', { name: 'Back to all employees' }).click();
      await sd.waitFor({ state: 'detached' });
    }
    // PDFs from the list
    const [dlR] = await Promise.all([page.waitForEvent('download'), anita.getByRole('button', { name: /Download PDF of Anita Shah/ }).click()]);
    check(/^Employee-Performance-INDIVIDUAL/.test(dlR.suggestedFilename()) && last('GET', '/employee-performance/pdf').query.from === hrq().from && last('GET', '/employee-performance/pdf').query.profileId === 'p1', `${label}: Download PDF against a Sales employee is the role-specific report`);
    const [dlD] = await Promise.all([page.waitForEvent('download'), hrSales.getByRole('button', { name: /M Pillar Corporation Sales department PDF/ }).click()]);
    const dq = last('GET', '/employee-performance/pdf').query;
    check(/Employee-Performance-DEPARTMENT/.test(dlD.suggestedFilename()) && dq.departmentId === MP && dq.scope === 'DEPARTMENT', `${label}: a Sales department PDF is the role-wise report`, dq);
    const [dlC] = await Promise.all([page.waitForEvent('download'), page.getByTestId('hr-consolidated-pdf').click()]);
    const cq = last('GET', '/crocodial/hr/pdf').query;
    check(/^Crocodial-Activity-Report-/.test(dlC.suggestedFilename()) && !cq.departmentId && !cq.division, `${label}: the all-departments report for everything in view`, cq);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the page does not scroll sideways`);
    // refused
    reset(); state.hrForbidden = true;
    await page.goto(base); await page.evaluate(() => window.mountHr());
    await page.getByRole('alert').first().waitFor();
    check(/cannot open Crocodial activity/.test(await page.getByRole('alert').first().innerText()) && await page.getByTestId('hr-employee-row').count() === 0, `${label}: someone not allowed gets the refusal and no rows`);

    // ---- the archive: reports sent before HR could read the activity directly ---------------------------------------------------------------
    reset();
    const archive = async () => { await page.goto(base); await page.evaluate(() => window.mountHr()); await page.getByRole('tab', { name: /Sent reports/ }).click(); };
    await archive();
    await page.getByTestId('croc-reports-sales').waitFor();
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
    await archive();
    await page.getByTestId('croc-reports-empty').waitFor();
    check(/No Crocodial activity reports have been submitted yet/.test(await page.getByTestId('croc-reports-empty').innerText()), `${label}: nothing submitted yet says so`);
    reset(); state.listFails = true;
    await archive();
    await page.getByRole('alert').waitFor();
    check(/Try again/.test(await page.getByRole('alert').innerText()), `${label}: a failure shows an error with a retry`);
    state.listFails = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByTestId('croc-reports-sales').waitFor();
    check(true, `${label}: and Try again reloads the list`);
    reset(); state.forbidden = true;
    await archive();
    await page.getByRole('alert').waitFor();
    check(/cannot open Crocodial activity reports/.test(await page.getByRole('alert').innerText()) && await page.getByTestId('croc-report-row').count() === 0, `${label}: someone not allowed gets the database's refusal and no rows`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== CROCODIAL REPORTS BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser?.close(); srv.close(); }
