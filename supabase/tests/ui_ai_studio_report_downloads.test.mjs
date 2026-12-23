// Browser test of AI Studio > Reports: the period choices (Daily / Weekly / Custom range) set the dates the list is filtered by, the Team Lead and employee
// filters narrow each other, and the three PDF buttons (Individual Employee, Team Lead, Complete Team) read the submitted reports of the selection with their
// written text and save a PDF. The API is a fake: who may read which report is decided by the database.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio report downloads browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_report_downloads_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L1 = id(1), L2 = id(2), M1 = id(3), M2 = id(4), M3 = id(5);
const person = (pid, fullName, role, leadId = null, leadName = null) => ({ id: pid, fullName, email: `${fullName}@x.test`, role, position: null, status: 'ACTIVE', leadId, leadName, createdAt: '2026-01-01', joiningDate: null, projects: [], openTasks: 0, completedTasks: 0 });
const PEOPLE = [person(L1, 'Meera Shah', 'TEAM_HEAD'), person(L2, 'Karan Rao', 'TEAM_HEAD'), person(M1, 'Asha Patil', 'TEAM_MEMBER', L1, 'Meera Shah'), person(M2, 'Ravi Kumar', 'TEAM_MEMBER', L1, 'Meera Shah'), person(M3, 'Divya Nair', 'TEAM_MEMBER', L2, 'Karan Rao')];
const summary = (rid, authorId, authorName, day, leadId, leadName, role = 'MEMBER') => ({ id: rid, authorId, authorName, authorRole: role, projectId: id(90), projectName: 'Site', taskId: null, taskTitle: null, reportDate: day, status: 'APPROVED', revision: 1,
  leadId, leadName, submittedAt: `${day}T12:00:00.000Z`, approvedAt: null, updatedAt: `${day}T12:00:00.000Z`, kind: 'DAILY', teamName: leadName === 'Meera Shah' ? 'Web Team' : 'App Team', counts: { tasks: 1, projects: 1, completed: 1, crossTeam: 0 } });
const ALL = [
  summary('r1', M1, 'Asha Patil', '2026-11-25', L1, 'Meera Shah'), summary('r2', M2, 'Ravi Kumar', '2026-11-25', L1, 'Meera Shah'), summary('r3', L1, 'Meera Shah', '2026-11-25', null, null, 'LEAD'),
  summary('r4', M3, 'Divya Nair', '2026-11-25', L2, 'Karan Rao'), summary('r5', M1, 'Asha Patil', '2026-11-26', L1, 'Meera Shah')
];
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(url.searchParams);
  calls.push({ path: p, q });
  if (p === '/ai-studio/reports') {
    let items = ALL;
    if (q.leadId) items = items.filter(r => r.leadId === q.leadId || r.authorId === q.leadId);
    if (q.authorId) items = items.filter(r => r.authorId === q.authorId);
    if (q.from) items = items.filter(r => r.reportDate >= q.from);
    if (q.to) items = items.filter(r => r.reportDate <= q.to);
    return send(200, { success: true, data: { items, total: items.length, page: 1, pageSize: Number(q.pageSize || 10), counts: {} } });
  }
  const m = p.match(/^\/ai-studio\/reports\/(r\d)$/);
  if (m) { const s = ALL.find(r => r.id === m[1]); return send(200, { success: true, data: { ...s, authorDesignation: 'Developer', workCompleted: `Built the page ${s.id}`, workInProgress: null, pendingWork: `Testing ${s.id}`, blockers: null, remarks: `Note ${s.id}`, tlComment: null, tlReviewedAt: null, dhComment: null, dhReviewedAt: null, work: [] } }); }
  send(404, { success: false, error: { code: 'NOT_FOUND', message: 'no fake' } });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const lastList = () => calls.filter(c => c.path === '/ai-studio/reports').at(-1)?.q;
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', acceptDownloads: true });
    await ctx.clock.setFixedTime(new Date('2026-11-26T08:00:00Z'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    calls.length = 0;
    await page.goto(origin);
    await page.evaluate(([pe]) => window.mountReports('department', pe, []), [PEOPLE]);
    await page.getByTestId('ai-report-period').waitFor();
    check(await page.getByRole('tab', { name: 'Daily', exact: true }).isVisible() && await page.getByRole('tab', { name: 'Weekly', exact: true }).isVisible() && await page.getByRole('tab', { name: 'Custom range', exact: true }).isVisible(), `${label}: Daily, Weekly and Custom range`);
    check(await page.getByLabel('Team Lead').isVisible() && await page.getByLabel('Employee').isVisible(), `${label}: the Team Lead and Employee filters stay`);
    check(await page.getByTestId('ai-pdf-employee').isDisabled() && await page.getByTestId('ai-pdf-lead').isDisabled() && await page.getByTestId('ai-pdf-team').isDisabled(), `${label}: with nobody chosen the three PDFs wait`);

    // Daily: that one day
    await page.getByRole('tab', { name: 'Daily', exact: true }).click();
    await page.waitForFunction(() => true);
    check(lastList().from === '2026-11-26' && lastList().to === '2026-11-26', `${label}: Daily asks for the chosen day`, lastList());
    await page.getByLabel('Report day').fill('2026-11-25');
    await page.waitForTimeout(150);
    check(lastList().from === '2026-11-25' && lastList().to === '2026-11-25', `${label}: another day`, lastList());
    // Weekly: Monday to Sunday around the day
    await page.getByRole('tab', { name: 'Weekly', exact: true }).click();
    await page.waitForTimeout(150);
    check(lastList().from === '2026-11-23' && lastList().to === '2026-11-29', `${label}: Weekly asks for Monday to Sunday of that week`, lastList());
    // Team Lead narrows the employees
    await page.getByLabel('Team Lead').selectOption({ label: 'Meera Shah' });
    await page.waitForTimeout(150);
    check((await page.getByLabel('Employee').locator('option').allInnerTexts()).join('|') === 'All employees|Meera Shah|Asha Patil|Ravi Kumar', `${label}: choosing a Team Lead offers only their team`, await page.getByLabel('Employee').locator('option').allInnerTexts());
    check(await page.getByTestId('ai-pdf-team').isEnabled() && await page.getByTestId('ai-pdf-lead').isEnabled() && await page.getByTestId('ai-pdf-employee').isDisabled(), `${label}: the team PDFs open; the individual one waits for an employee`);

    // Complete Team PDF
    calls.length = 0;
    const [dl1] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ai-pdf-team').click()]);
    const list1 = calls.filter(c => c.path === '/ai-studio/reports');
    check(list1.length >= 1 && list1[0].q.leadId === L1 && list1[0].q.from === '2026-11-23' && list1[0].q.to === '2026-11-29' && list1[0].q.pageSize === '100' && !('status' in list1[0].q), `${label}: Complete Team reads the Team Lead's team for the period, every status`, list1[0]?.q);
    check(calls.filter(c => /^\/ai-studio\/reports\/r\d$/.test(c.path)).length === 4, `${label}: and the full text of each of the four reports (members and the lead's own)`);
    check(/^AI-Studio-Complete-Team-Report-Meera-Shah-2026-11-23-to-2026-11-29\.pdf$/.test(dl1.suggestedFilename()), `${label}: the file is named after the team and the period`, dl1.suggestedFilename());
    // Team Lead PDF: only the lead's own
    calls.length = 0;
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ai-pdf-lead').click()]);
    check(calls.find(c => c.path === '/ai-studio/reports').q.authorId === L1 && calls.filter(c => /^\/ai-studio\/reports\/r\d$/.test(c.path)).length === 1, `${label}: Team Lead PDF reads only the lead's own report`);
    check(/Team-Lead-s-Individual-Report-Meera-Shah/.test(dl2.suggestedFilename()), `${label}: the Team Lead PDF is the lead's own report`, dl2.suggestedFilename());
    // Individual
    await page.getByLabel('Employee').selectOption({ label: 'Asha Patil' });
    await page.waitForTimeout(150);
    calls.length = 0;
    const [dl3] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ai-pdf-employee').click()]);
    const l3 = calls.find(c => c.path === '/ai-studio/reports').q;
    check(l3.authorId === M1 && /Individual-Employee-Report-Asha-Patil/.test(dl3.suggestedFilename()), `${label}: Individual Employee PDF for that employee`, [l3, dl3.suggestedFilename()]);
    const fits = await page.evaluate(() => ['ai-report-period', 'ai-report-downloads'].map(t => { const e = document.querySelector(`[data-testid="${t}"]`); return e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= window.innerWidth + 1; }));
    check(fits.every(Boolean), `${label}: the new period and download bars wrap inside the screen`, fits);
    // Custom range keeps working and Clear filters resets
    await page.getByRole('tab', { name: 'Custom range', exact: true }).click();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.waitForTimeout(150);
    check(!lastList().from && !lastList().to && !lastList().leadId && !lastList().authorId, `${label}: Clear filters removes the period and the people`, lastList());
    check(errors.length === 0, `${label}: no page errors`, errors);
    await ctx.close();
  }
} finally { await browser?.close(); srv.close(); }
console.log(`=== AI STUDIO REPORT DOWNLOADS BROWSER TESTS PASSED (${passed}) ===`);
