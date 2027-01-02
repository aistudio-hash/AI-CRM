// Browser test of the AI Studio daily report, at desktop and phone widths (390 and 320 px): the simple form (20270620000100: tasks with their
// deadlines, Work Completed, Work Pending, each task's progress, one Submit, no pop-up; as before without the migration), the author's report with
// HR's review and the submission's figures, and the Department Head's reading of an older consolidated report.
// The API is a fake: what may be picked and seen is decided by the database (ai_studio_daily_reports_test.sql, ai_studio_simple_reports_test.sql).
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio daily report browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_daily_report_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// ---- the fake API ---------------------------------------------------------------------------------------------------------------------------------
const id = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DONE_NOTE = '1. Leads responding positively were still receiving follow-ups.\n2. Leads saying Stop still received messages.\n3. Silent leads kept getting messages after Day 21.\n4. Campaign failure alerts were required.';
const TASKS = {
  [id(1)]: { id: id(1), title: 'Blockers to be found', projectId: id(91), projectName: 'AI Website', status: 'COMPLETED', progress: 100, crossTeam: true, assignedByName: 'AI Lead Two', updatesOnDate: 1 },
  [id(2)]: { id: id(2), title: 'Website Development', projectId: id(92), projectName: 'AI CRM', status: 'IN_PROGRESS', progress: 80, crossTeam: false, assignedByName: 'AI Lead One', updatesOnDate: 2 },
  [id(3)]: { id: id(3), title: 'Not started yet', projectId: id(92), projectName: 'AI CRM', status: 'ASSIGNED', progress: 0, crossTeam: false, assignedByName: 'AI Lead One', updatesOnDate: 0 },
  [id(4)]: { id: id(4), title: 'No date task', projectId: id(92), projectName: 'AI CRM', status: 'IN_PROGRESS', progress: 10, crossTeam: false, assignedByName: 'AI Lead One', updatesOnDate: 0 }
};
const ENTRIES = {
  [id(1)]: [{ id: id(201), at: '2026-11-26T06:43:00Z', status: 'COMPLETED', progress: 100, note: DONE_NOTE }],
  [id(2)]: [{ id: id(202), at: '2026-11-26T04:30:00Z', status: 'IN_PROGRESS', progress: 60, note: 'Mobile responsiveness completed.' },
            { id: id(203), at: '2026-11-26T09:30:00Z', status: 'IN_PROGRESS', progress: 80, note: 'Supporting screenshot uploaded.' }],
  [id(3)]: []
};
const DUE = { [id(1)]: '2026-11-20', [id(2)]: '2026-11-25', [id(3)]: '2026-11-26', [id(4)]: null };
const LINKS = { [id(1)]: ['https://ai-crm.vercel.app/preview'], [id(2)]: ['https://github.com/amuwa/site/pull/1', 'javascript:alert(1)'], [id(3)]: [] };
let leadWithoutHead = false;
let migrated = true, withReview = false;
const work = ids => [...ids].sort((a, b) => TASKS[a].projectName.localeCompare(TASKS[b].projectName)).map(t => {
  const k = TASKS[t];
  const entries = ENTRIES[t];
  const last = entries[entries.length - 1];
  return {
    taskId: t, title: k.title, description: null, priority: 'MEDIUM', projectId: k.projectId, projectName: k.projectName, assignedById: id(99), assignedByName: k.assignedByName,
    assignedAt: '2026-11-23T04:00:00Z', dueDate: '2026-11-30', crossTeam: k.crossTeam, entries, noUpdate: entries.length === 0,
    status: last ? last.status : k.status, progress: last ? last.progress : k.progress, progressBefore: t === id(2) ? 50 : t === id(1) ? 40 : null,
    completedAt: last && last.status === 'COMPLETED' ? last.at : null, links: entries.length ? LINKS[t] : [], currentStatus: k.status, currentProgress: t === id(2) ? 100 : k.progress
  };
});
const summary = w => ({
  projects: new Set(w.map(x => x.projectId)).size, tasks: w.length, completed: w.filter(x => x.completedAt).length, inProgress: w.filter(x => !x.completedAt && x.status === 'IN_PROGRESS').length,
  onHold: 0, crossTeam: w.filter(x => x.crossTeam).length, updates: w.reduce((n, x) => n + x.entries.length, 0), links: new Set(w.flatMap(x => x.links).filter(l => /^https?:/.test(l))).size, withoutUpdate: w.filter(x => x.noUpdate).length
});
const calls = [];
let refuseOnce = false;
const REPORT_ID = id(500);
const reportDetail = () => {
  const w = work([id(1), id(2)]);
  return {
    id: REPORT_ID, authorId: id(7), authorName: 'AI Member 1A', authorRole: 'MEMBER', kind: 'DAILY', projectId: null, projectName: null, taskId: null, taskTitle: null,
    reportDate: '2026-11-26', status: 'PENDING_DH_APPROVAL', revision: 1, leadId: id(8), leadName: 'AI Lead One', teamName: 'AI Studio Team', submittedAt: '2026-11-26T13:00:00Z',
    approvedAt: null, updatedAt: '2026-11-26T13:00:00Z', counts: { projects: 2, tasks: 2, completed: 1, crossTeam: 1 }, hasBlockers: false,
    workCompleted: null, workInProgress: null, pendingWork: 'Write the tests', blockers: null, remarks: null, tomorrowPlan: 'Final testing', authorDesignation: 'Team Member',
    tlComment: null, tlReviewedAt: null, tlReviewerName: null, dhComment: null, dhReviewedAt: null, dhReviewerName: null,
    canEdit: false, canReview: true, canLeadEdit: false, reviewStage: 'DEPARTMENT_HEAD', frozen: true, work: w, summary: summary(w), history: [],
    ...(withReview ? { reportTasks: [{ taskId: id(2), title: 'Website Development', projectId: id(92), projectName: 'AI CRM', status: 'IN_PROGRESS', progress: 80, completed: false, notes: [], dueDate: '2026-11-25', assignedAt: '2026-11-20T05:00:00Z' }],
      hrReviews: [{ id: id(600), reportId: REPORT_ID, reviewerName: 'HR One', note: 'Please add the test results', createdAt: '2026-11-26T14:00:00Z' }] } : {})
  };
};
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const ok = data => send(200, { success: true, data });
  let body = '';
  for await (const c of req) body += c;
  const json = body ? JSON.parse(body) : null;
  const url = new URL(req.url, 'http://x');
  calls.push({ method: req.method, path: url.pathname, body: json });
  const p = url.pathname.replace('/api/v1', '');
  // a Team Lead with no Department Head in the department: the report goes straight to HR (20270506000100)
  if (p === '/ai-studio/reports/context' && leadWithoutHead) return ok({ role: 'LEAD', today: '2026-11-26', reviewer: null, hasReviewer: false, route: 'DIRECT', projects: [], tasks: [] });
  if (p === '/ai-studio/reports/context') return ok({ role: 'MEMBER', today: '2026-11-26', reviewer: 'AI Lead One', hasReviewer: true, route: 'TEAM_LEAD', projects: [], tasks: [] });
  if (p === '/ai-studio/daily-reports/options') return ok({ date: url.searchParams.get('date'), existingReportId: null,
    ...(migrated ? { progressInForm: true, tasks: Object.values(TASKS).map(t => ({ ...t, dueDate: DUE[t.id], assignedAt: '2026-11-20T05:00:00Z' })) } : { tasks: Object.values(TASKS) }) });
  if (p === '/ai-studio/daily-reports' && req.method === 'POST') {
    if (refuseOnce) { refuseOnce = false; return send(404, { success: false, error: { code: 'NOT_FOUND', message: 'Task not found.' } }); }
    return send(201, { success: true, data: { ...reportDetail(), status: 'PENDING_TL_APPROVAL' } });
  }
  if (p === `/ai-studio/reports/${REPORT_ID}`) return ok(reportDetail());
  if (/^\/ai-studio\/tasks\/[0-9a-f-]{36}\/reports$/.test(p)) return ok([]);
  if (/^\/ai-studio\/tasks\/[0-9a-f-]{36}$/.test(p)) {
    const t = TASKS[p.split('/').pop()];
    return ok({ id: t.id, projectId: t.projectId, projectName: t.projectName, title: t.title, description: null, priority: 'LOW', status: t.status, progress: t.progress, dueDate: null,
      assignedAt: '2026-11-23T04:00:00Z', startedAt: null, completedAt: null, assigneeId: id(7), assigneeName: 'AI Member 1A', assignedById: id(8), assignedByName: 'AI Lead One',
      lastUpdateNote: null, lastUpdateAt: null, completionNote: null, attachments: [], overdue: false, canUpdate: true, canEdit: false, history: [] });
  }
  send(404, { success: false, error: { code: 'NOT_FOUND', message: 'no fake' } });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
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
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone 390', { width: 390, height: 844 }], ['phone 320', { width: 320, height: 640 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', deviceScaleFactor: SHOTS ? 2 : 1 });
    // the fake API's "today" is 26 Nov 2026: the page's clock is pinned to it, so the test does not depend on the day it is run
    await ctx.clock.setFixedTime(new Date('2026-11-26T08:00:00Z'));
    const page = await ctx.newPage();
    const errors = [];
    let nativeDialogs = 0;
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { nativeDialogs++; void d.dismiss(); });
    calls.length = 0; refuseOnce = false;
    await page.goto(base);
    await page.evaluate(() => window.mountForm());

    // the simple report (20270620000100): everything on one page. The tasks, each with its own deadline
    await page.getByRole('list', { name: 'Your assigned tasks' }).waitFor();
    const row = t => page.getByRole('list', { name: 'Your assigned tasks' }).locator('li', { hasText: t }).innerText();
    check(/Deadline 25 Nov 2026/.test(await row('Website Development')) && /Overdue/.test(await row('Website Development')) && /Deadline 26 Nov 2026/.test(await row('Not started yet')) && /Due today/.test(await row('Not started yet'))
      && /Completed/.test(await row('Blockers to be found')) && /Deadline not set/.test(await row('No date task')), `${label}: every task shows its deadline and where it stands`);
    const formText = await page.locator('form').innerText();
    check(!/stage|review|test|deploy|release|sign-off|confirm|draft/i.test(formText.replace(/Not started yet/g, '')) && await page.getByTestId('daily-progress').count() === 0,
      `${label}: no stage, review, test, deployment, release or sign-off is asked, and no progress before a task is ticked`, formText);

    // nothing written: the message in the page, no request (Work Completed is required, 10 to 150 words)
    await page.getByRole('button', { name: 'Submit Report' }).click();
    await page.getByText('Write at least 10 words (10 more needed).').waitFor();
    check(!calls.some(c => c.method === 'POST') && await page.getByText('Write at least 10 words in Work Completed (now 0).').count() === 1, `${label}: an empty report is not sent, and Work Completed says what it needs`);

    for (const t of [/Blockers to be found/, /Website Development/, /Not started yet/]) await page.getByRole('checkbox', { name: t }).check();
    await page.getByLabel(/^Work Completed/).fill('Finished the website development and the leads report for the client');
    await page.getByLabel(/^Work Pending/).fill('Write the tests');
    await page.getByLabel('Progress Update', { exact: true }).fill('Website is ready for testing');
    await page.getByLabel(/^Additional Note/).fill('Client call tomorrow');
    check(await page.getByTestId('daily-progress').count() === 0 && await page.locator('input[type=number], input[type=range]').count() === 0, `${label}: no progress percentage is asked`);
    const order = await page.evaluate(() => ['#ai-dr-tasks', '#ai-dr-workCompleted', '#ai-dr-pendingWork', '#ai-dr-update', '#ai-dr-remarks', '[data-testid="daily-submit"]'].map(q => document.querySelector(q).getBoundingClientRect().top));
    check(order.every((y, i) => i === 0 || y > order[i - 1]), `${label}: task, Work Completed, Work Pending, Progress Update, Additional Note, Submit, in that order`, order);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `daily-report-form-${label.replace(' ', '-')}.png`), fullPage: true });

    // refused by the server: said in the page, nothing typed is lost
    refuseOnce = true;
    await page.getByRole('button', { name: 'Submit Report' }).click();
    await page.getByText('Task not found.').waitFor();
    check(await page.getByLabel(/^Work Pending/).inputValue() === 'Write the tests' && await page.getByLabel('Progress Update', { exact: true }).inputValue() === 'Website is ready for testing', `${label}: a refused report keeps what was typed`);
    await page.getByRole('button', { name: 'Submit Report' }).click();
    await page.waitForFunction(() => !!window.done);
    const post = calls.filter(c => c.method === 'POST').pop();
    check(JSON.stringify(post.body.taskIds) === JSON.stringify([id(1), id(2), id(3)]) && !('taskProgress' in post.body) && post.body.workDescription === 'Website is ready for testing' && post.body.remarks === 'Client call tomorrow'
      && post.body.workCompleted === 'Finished the website development and the leads report for the client' && post.body.pendingWork === 'Write the tests' && post.body.submit === true,
      `${label}: one click sends the tasks and the texts, and no percentage`, post.body);
    check(await page.getByRole('dialog').count() === 0 && !calls.some(c => c.path.endsWith('/preview')), `${label}: no pop-up and no preview on the way`);
    await page.getByTestId('toast-success').waitFor();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

    // before the migration: no deadline, no progress asked or sent, and the report still goes
    migrated = false;
    await page.goto(base);
    await page.evaluate(() => { window.done = null; window.mountForm(); });
    await page.getByRole('checkbox', { name: /Website Development/ }).check();
    await page.getByLabel(/^Work Completed/).fill('Finished the website development and the leads report for the client');
    check(await page.getByTestId('daily-progress').count() === 0 && !/Deadline/.test(await page.locator('form').innerText()), `${label}: before the migration no progress and no deadline is shown`);
    await page.getByRole('button', { name: 'Submit Report' }).click();
    await page.waitForFunction(() => !!window.done);
    check(!('taskProgress' in calls.filter(c => c.method === 'POST').pop().body), `${label}: and the report is sent as before`);
    migrated = true;

    // with no task at all, Progress Update is still there and the report goes
    await page.goto(base);
    await page.evaluate(() => { window.done = null; window.mountForm(); });
    await page.getByLabel(/^Work Completed/).fill('Finished the website development and the leads report for the client');
    await page.getByLabel('Progress Update', { exact: true }).fill('Research in progress');
    await page.getByRole('button', { name: 'Submit Report' }).click();
    await page.waitForFunction(() => !!window.done);
    const bare = calls.filter(c => c.method === 'POST').pop().body;
    check(bare.taskIds.length === 0 && bare.workDescription === 'Research in progress', `${label}: submitted without an assigned task`, bare);

    // the employee's report with HR's review (20270620000100): the submission's deadline and progress, and the review
    withReview = true;
    await page.goto(base);
    await page.evaluate(id => window.mountReport(id), REPORT_ID);
    await page.getByTestId('hr-review-list').waitFor();
    const mine = await page.getByRole('dialog').innerText();
    check(/Please add the test results/.test(mine) && /HR One/.test(mine) && /25 Nov 2026/.test(mine) && !/\d%/.test(mine) && /Overdue/.test(mine),
      `${label}: the author reads HR's review and the tasks with deadlines, no percentage`, mine);
    if (SHOTS && label !== 'phone 320') await page.screenshot({ path: path.join(SHOTS, `daily-report-own-${label.replace(' ', '-')}.png`) });
    withReview = false;

    // the Department Head opens the consolidated report of a day from before the migration
    await page.goto(base);
    await page.evaluate(id => window.mountReport(id), REPORT_ID);
    const dlg = page.getByRole('dialog');
    await dlg.getByTestId('report-summary').waitFor();
    const dlgText = await dlg.innerText();
    check(/AI Member 1A · Team Member · AI Studio Team/.test(dlgText) && /Project 1 · AI CRM/i.test(dlgText) && /Project 2 · AI Website/i.test(dlgText),
      `${label}: the reviewer sees who, their team, and the work project by project`, dlgText.slice(0, 400));
    check(!/\d%/.test(dlgText), `${label}: no percentage is shown in the report`, dlgText);
    check(/AI Member 1A's report/.test(dlgText) && /Write the tests/.test(dlgText) && /Final testing/.test(dlgText), `${label}: the employee's own fields are shown apart from the task work`);
    check(await dlg.getByRole('button', { name: 'Approve (final)' }).isVisible(), `${label}: the existing review buttons are there`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the report has no sideways scrolling`);
    // 12b. the report pop-up on a phone: it fits the visible screen, is the one scroll area (the layer and the page behind are locked), and its end is reachable
    const geo = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]'); const r = d.getBoundingClientRect(); const layer = d.parentElement;
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight, sw: d.scrollWidth, cw: d.clientWidth, layerScrolls: layer.scrollHeight > layer.clientHeight + 1, locked: document.body.style.overflow };
    });
    check(geo.top >= 0 && geo.bottom <= geo.vh && geo.left >= 0 && geo.right <= geo.vw, `${label}: the report pop-up fits the visible screen`, geo);
    check(geo.sw <= geo.cw, `${label}: nothing inside the report is wider than the pop-up`, geo);
    check(geo.locked === 'hidden' && !geo.layerScrolls, `${label}: the page behind is locked and the dimmed layer is not a second scroll area`, geo);
    await dlg.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const closeBox = await dlg.getByRole('button', { name: 'Close' }).last().boundingBox();
    check(closeBox && closeBox.y >= 0 && closeBox.y + closeBox.height <= geo.vh && closeBox.x + closeBox.width <= geo.vw, `${label}: scrolled to the end, the Close button is on screen`, closeBox);
    await dlg.evaluate(el => { el.scrollTop = 0; });
    if (SHOTS && label !== 'phone 320') await page.screenshot({ path: path.join(SHOTS, `daily-report-review-${label.replace(' ', '-')}.png`), fullPage: true });

    check(nativeDialogs === 0, `${label}: no browser alert or confirm`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  // a Team Lead's report goes straight to HR: with no Department Head to review it, Submit still works (and a Team Member's rule is unchanged)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Kolkata' });
    await ctx.clock.setFixedTime(new Date('2026-11-26T08:00:00Z'));
    const page = await ctx.newPage();
    leadWithoutHead = true;
    await page.goto(base);
    await page.evaluate(() => window.mountForm());
    await page.getByTestId('daily-submit').waitFor();
    await page.getByLabel(/^Work Completed/).fill('Reviewed the sprint board, fixed the login bug and met the design team about the new release plan.');
    await page.getByRole('list', { name: 'Your assigned tasks' }).waitFor();
    check(await page.getByTestId('daily-submit').isEnabled(), 'a Team Lead can submit with no Department Head to review it');
    leadWithoutHead = false;
    await ctx.close();
  }
  console.log(`=== ${passed} AI STUDIO DAILY REPORT BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
