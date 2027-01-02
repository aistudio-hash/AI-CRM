// Browser test of HR > AI Studio Performance (20270302000100) and the daily report's word counter. Real React components + the app's real stylesheet
// (npm run build first); the API is an in-page stand-in that follows the real contract. Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio HR browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the AI Studio HR browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const work = mkdtempSync(path.join(tmpdir(), 'aihr-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/ai_studio_hr_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /\/context\/(AuthContext|DepartmentContext)$/ }, () => ({ path: path.resolve('supabase/tests/ui/hr_designations_stubs.ts') }));
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts') }));
  } }]
});
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

const apiScript = (admin) => {
  window.__departments = [];
  window.__profile = { id: 'u1', fullName: admin ? 'Super Admin' : 'HR Viewer', role: admin ? 'SUPER_ADMIN' : 'TEAM_MEMBER', status: 'ACTIVE' };
  window.__posts = [];
  const task = (title, projectId, projectName, completed) => ({ taskId: title, title, projectId, projectName, status: completed ? 'COMPLETED' : 'IN_PROGRESS', progress: completed ? 100 : 40, completed, notes: ['Updated today'] });
  const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const report = (id, member, memberName, lead, leadName, tasks) => ({ id, reportDate: day, memberId: member, memberName, leadId: lead, leadName, teamName: `${leadName}'s team`, tasks,
    projectIds: [...new Set(tasks.map(t => t.projectId))], description: 'Built the onboarding screens and fixed the layout of the client dashboard on phones today.',
    workCompleted: 'Onboarding screens', pendingWork: 'Tests', blockers: null, remarks: 'Good progress', status: 'PENDING_DH_APPROVAL', approvalStatus: 'APPROVED', approvedBy: leadName,
    approvedAt: new Date().toISOString(), sentToHrAt: new Date().toISOString(), revision: 1, completedTasks: tasks.filter(t => t.completed).length, pendingTasks: tasks.filter(t => !t.completed).length });
  const perf = {
    from: day, to: day,
    teams: [
      { leadId: 'l1', leadName: 'Asha Lead', teamName: "Asha Lead's team", projects: [{ id: 'p1', name: 'AI CRM' }], members: [{ id: 'm1', name: 'Ravi Member', projects: [{ id: 'p1', name: 'AI CRM' }] }, { id: 'aaaaaaaa-0000-4000-8000-0000000000a2', name: 'Neha Member', projects: [{ id: 'p2', name: 'AIQR' }] }] },
      { leadId: 'l2', leadName: 'Vikram Lead', teamName: "Vikram Lead's team", projects: [{ id: 'p2', name: 'AIQR' }], members: [{ id: 'm3', name: 'Kiran Member', projects: [{ id: 'p2', name: 'AIQR' }] }] }
    ],
    projects: [
      { id: 'p1', name: 'AI CRM', status: 'ACTIVE', people: [{ id: 'l1', name: 'Asha Lead', role: 'LEAD', leadId: 'l1' }, { id: 'm1', name: 'Ravi Member', role: 'MEMBER', leadId: 'l1' }] },
      { id: 'p2', name: 'AIQR', status: 'ACTIVE', people: [{ id: 'l2', name: 'Vikram Lead', role: 'LEAD', leadId: 'l2' }, { id: 'aaaaaaaa-0000-4000-8000-0000000000a2', name: 'Neha Member', role: 'MEMBER', leadId: 'l1' }, { id: 'm3', name: 'Kiran Member', role: 'MEMBER', leadId: 'l2' }] }
    ],
    memberReports: [
      report('r1', 'm1', 'Ravi Member', 'l1', 'Asha Lead', [task('Onboarding screens', 'p1', 'AI CRM', true), task('Dashboard layout', 'p1', 'AI CRM', false)]),
      report('r2', 'm3', 'Kiran Member', 'l2', 'Vikram Lead', [task('QR studio', 'p2', 'AIQR', true)])
    ],
    leadReports: [{ id: 'lr1', reportDate: day, leadId: 'l1', leadName: 'Asha Lead', teamName: "Asha Lead's team", status: 'PENDING_DH_APPROVAL', sentToHrAt: new Date().toISOString(),
      description: 'Reviewed the team reports and planned the next sprint with the members of the team.', workCompleted: 'Sprint plan', pendingWork: null, blockers: null, remarks: 'On track',
      tasks: [task('Sprint plan', 'p1', 'AI CRM', true)], projectIds: ['p1'], teamMembers: 2, approvedMemberReports: 1, completedTasks: 1, pendingTasks: 1 }]
  };
  const access = () => ({ allowed: true, canManage: admin, viewers: admin ? window.__viewers : [], candidates: admin ? [{ id: 'h1', name: 'Simran HR', email: 's@x.example' }, { id: 'h2', name: 'Other HR', email: 'o@x.example' }] : [] });
  window.__viewers = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const p = u.pathname.replace('/api/v1', '');
    // HR's reports to the Super Admin (20270719000100), used by "Send to Super Admin"
    window.__sent = window.__sent ?? [];
    if (p === '/hr/md-reports/access') return json({ canSend: !!window.__canSend, canRead: false });
    if (p === '/hr/md-reports' && method === 'GET') return json({ total: window.__sent.length, unseen: 0, page: 1, pageSize: 20, rows: window.__sent });
    if (p === '/hr/md-reports/upload') { window.__upload = JSON.parse(init.body); return json({ provider: 'R2', upload: { url: 'https://r2.test/put', headers: {} }, attachment: { id: 'md1' } }, 201); }
    if (p === '/put' && method === 'PUT') { window.__put = (window.__put ?? 0) + 1; return new Response('', { status: 200 }); }
    if (p === '/hr/md-reports/md1/complete') { const row = { id: 'md1', title: window.__upload.title, note: window.__upload.note, kind: 'FILE', senderName: 'HR Viewer', sentAt: new Date().toISOString(), seenAt: null }; window.__sent = [row]; return json(row); }
    if (p === '/ai-studio/hr-performance/access') return json(access());
    if (p === '/ai-studio/hr-performance/viewers' && method === 'POST') {
      const b = JSON.parse(init.body); window.__posts.push(b);
      window.__viewers = b.allowed ? [...window.__viewers, { id: b.profileId, name: 'Simran HR', email: 's@x.example', active: true, grantedAt: new Date().toISOString() }] : window.__viewers.filter(v => v.id !== b.profileId);
      return json(access());
    }
    // Daily Report Reviews (20270620000100)
    if (p === '/ai-studio/hr-performance/tasks' && method === 'POST') { const b = JSON.parse(init.body); window.__posts.push(b); return json({ id: 't9', title: b.title, dueDate: b.dueDate, duplicate: false }, 201); }
    if (p === '/ai-studio/hr-performance/reports/r1/reviews' && method === 'POST') {
      const b = JSON.parse(init.body); window.__posts.push(b);
      window.__reviews.push({ id: `v${window.__reviews.length}`, reportId: 'r1', reviewerName: 'HR Viewer', note: b.note, createdAt: new Date().toISOString() });
      return json(window.__reviews, 201);
    }
    if (p === '/ai-studio/hr-performance') {
      window.__asked = [u.searchParams.get('from'), u.searchParams.get('to')];
      if (!window.__reviews) return json(perf);
      const at = n => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
      const due = { 'Onboarding screens': at(-3), 'Dashboard layout': at(-1), 'QR studio': null, 'Sprint plan': at(2) };
      const dated = r => ({ ...r, tasks: r.tasks.map(t => ({ ...t, dueDate: due[t.title], assignedAt: `${at(-6)}T05:00:00Z` })) });
      return json({ ...perf, memberReports: perf.memberReports.map(dated), leadReports: perf.leadReports.map(dated), reviews: window.__reviews, submittedAt: Object.fromEntries(['r1', 'r2', 'lr1'].map(k => [k, new Date().toISOString()])) });
    }
    // the AI Studio weekly report (20270308000100)
    const stats = { weekStart: day, weekEnd: day, team: "Asha Lead's team", members: [{ id: 'l1', name: 'Asha Lead', isLead: true, reportsSubmitted: 3, reportsApproved: 0, tasksCompleted: 1, tasksPending: 0, tasksOverdue: 0 },
      { id: 'm1', name: 'Ravi Member', isLead: false, reportsSubmitted: 5, reportsApproved: 4, tasksCompleted: 3, tasksPending: 1, tasksOverdue: 0 }],
      projects: [{ id: 'p1', name: 'AI CRM', tasksCompleted: 4, tasksPending: 1, people: 2 }], totals: { members: 1, reportsSubmitted: 8, reportsApproved: 4, tasksCompleted: 4, tasksPending: 1, projects: 1 } };
    window.__weekly = window.__weekly ?? null;
    const weeklyRow = () => ({ id: 'w1', leadId: 'l1', leadName: 'Asha Lead', team: "Asha Lead's team", weekStart: day, weekEnd: day, status: 'SUBMITTED', completedWork: 'Shipped the CRM login', pendingWork: 'Reports page',
      achievements: 'Live on time', challenges: 'API keys late', remarks: 'Good week', stats, revision: 1, submittedAt: new Date().toISOString(), reviewedBy: null, reviewedAt: null, reviewComment: null, updatedAt: new Date().toISOString(), events: [], ...(window.__weekly ?? {}) });
    if (p === '/ai-studio/weekly-reports/week') return json({ weekStart: u.searchParams.get('weekStart'), weekEnd: day, report: window.__weekly ? weeklyRow() : null, liveStats: stats });
    if (p === '/ai-studio/weekly-reports' && method === 'POST') { const b = JSON.parse(init.body); window.__posts.push(b); window.__weekly = { ...b, status: b.submit ? 'SUBMITTED' : 'DRAFT' }; return json(weeklyRow()); }
    if (p === '/ai-studio/weekly-reports' && method === 'GET') return json([weeklyRow()]);
    if (p === '/ai-studio/weekly-reports/w1/review' && method === 'POST') { const b = JSON.parse(init.body); window.__posts.push(b); window.__weekly = { status: 'ACKNOWLEDGED', reviewedBy: 'Super Admin', reviewComment: b.comment ?? null }; return json(weeklyRow()); }
    if (p === '/ai-studio/weekly-reports/w1') return json(weeklyRow());
    // the daily report form
    if (p === '/ai-studio/reports/context') return json({ role: 'MEMBER', today: day, hasReviewer: true, reviewer: 'Asha Lead', route: 'LEAD', projects: [], tasks: [] });
    if (p === '/ai-studio/daily-reports/options') return json({ date: day, existingReportId: null, tasks: [] });
    if (p === '/ai-studio/daily-reports' && method === 'POST') { const b = JSON.parse(init.body); window.__posts.push(b); return json({ id: 'new', status: 'PENDING_TL_APPROVAL', ...b }, 201); }
    return json([]);
  };
};
const open = async (mount, viewport = { width: 1280, height: 1000 }, admin = false, reviews = false, canSend = false) => {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><div id="root"></div></body></html>');
  await page.evaluate(apiScript, admin);
  await page.evaluate(v => { window.__canSend = v; }, canSend);
  if (reviews) await page.evaluate(() => { window.__reviews = []; });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(m => window[m](), mount);
  return page;
};
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

try {
  // ---- HR > AI Studio Performance
  let page = await open('mountHr');
  await page.waitForSelector('[data-testid="ai-studio-hr-performance"]');
  check(!(await page.isVisible('text=HR access (Super Admin)')), 'a named HR employee does not manage access');
  // All Reports (the default) is the review list, with HR's filters, View Report, Add Review and PDF
  await page.waitForSelector('[data-testid="review-row"]');
  await page.selectOption('select[aria-label="Team Lead or Team Member"]', 'Team Lead');
  check((await page.locator('[data-testid="review-row"]').count()) === 2, 'filtered to Team Leads');
  await page.selectOption('select[aria-label="Team Lead or Team Member"]', '');
  await page.selectOption('select[aria-label="Employee name"]', { label: 'Ravi Member' });
  check((await page.locator('[data-testid="review-row"]').count()) === 1, 'filtered by employee name');
  await page.getByRole('button', { name: /View Report of Ravi Member/ }).click();
  const viewed = await page.innerText('[data-testid="review-report"]');
  check(/Work Completed/.test(viewed) && /Work Pending/.test(viewed) && /Progress Update\s+Built the onboarding screens/.test(viewed) && /Good progress/.test(viewed) && !/\d%/.test(viewed), 'View Report shows every field and no percentage', viewed);
  await page.locator('[data-testid="review-report"]').getByRole('button', { name: 'Close' }).click();
  check(/Only the HR member named/.test(await page.innerText('[data-testid="send-to-super-admin"]')) && await page.getByRole('button', { name: 'Send to Super Admin' }).isDisabled(),
    'HR who is not the named sender cannot send to the Super Admin');
  await page.getByRole('tab', { name: 'Team Member Reports' }).click();
  await page.waitForSelector('[data-testid="hr-perf-counts"]');
  check(/2\s*Team Member reports/.test(await page.innerText('[data-testid="hr-perf-counts"]')), 'the period counts are shown');
  // B. Team Member Reports: Team -> Member -> Project -> report
  check((await page.locator('[data-testid="hr-member"]').count()) === 2, 'Team Member Reports: one entry per member with approved reports');
  await page.locator('[data-testid="hr-member"] summary', { hasText: 'Ravi Member' }).click();
  await page.locator('[data-testid="hr-member-report"] summary').first().click();
  const body = await page.innerText('[data-testid="hr-member-report"]');
  check(!/\d%/.test(body), 'no percentage in a member report');
  check(/Built the onboarding screens/.test(body) && /Onboarding screens/.test(body) && /Approved by Asha Lead/.test(body) && /Tests/.test(body), 'a report opens with its description, tasks, approval and pending work', body);
  await page.selectOption('select[aria-label="Team"]', 'l2');
  check((await page.locator('[data-testid="hr-member"]').count()) === 1 && /Kiran Member/.test(await page.innerText('[data-testid="ai-studio-hr-performance"]')), 'filtered by team');
  // A. Team Lead Reports
  await page.getByRole('tab', { name: 'Team Lead Reports' }).click().catch(async () => page.click('text=Team Lead Reports'));
  const leads = await page.innerText('[data-testid="hr-lead-reports"]');
  check(/Asha Lead's team/.test(leads) && /1 of 2 member reports approved/.test(leads), 'Team Lead Reports: the team, and the approved-only summary', leads);
  // C. Team-wise
  await page.click('text=Team-wise Performance');
  const team = await page.innerText('[data-testid="hr-team-summary"]');
  check(/2\s*Team members/.test(team) && /1\s*Approved reports/.test(team) && /1\s*Team Lead reports/.test(team), 'Team-wise: the chosen team\'s summary', team);
  // D. Project-wise
  await page.click('text=Project-wise Performance');
  await page.selectOption('[data-testid="hr-project-select"]', 'p2');
  const proj = await page.innerText('[data-testid="hr-project-summary"]');
  check(/Vikram Lead/.test(proj) && /Neha Member/.test(proj) && /Kiran Member/.test(proj), 'Project-wise: the Team Lead and the assigned members', proj);
  check(/QR studio/.test(await page.innerText('[data-testid="hr-project-history"]')) || (await page.locator('[data-testid="hr-project-history"] [data-testid="hr-member-report"]').count()) === 1, 'Project-wise: the project\'s history');
  await page.close();

  // Send to Super Admin: preview first, one PDF through HR's existing reports, never twice
  page = await open('mountHr', { width: 1280, height: 900 }, false, true, true);
  await page.waitForSelector('[data-testid="review-row"]');
  await page.getByRole('button', { name: 'Send to Super Admin' }).click();
  const preview = await page.innerText('[data-testid="send-preview"]');
  check(/Ravi Member · Asha Lead's team/.test(preview) && /Onboarding screens \(deadline/.test(preview) && /Progress Update/.test(preview) && !/\d%/.test(preview) && !(await page.evaluate(() => window.__upload)),
    'the selected reports are previewed with names, teams, dates, tasks and deadlines before anything is sent', preview);
  await page.click('[data-testid="confirm-send"]');
  await page.waitForSelector('text=Sent to Super Admin on');
  const up = await page.evaluate(() => ({ ...window.__upload, puts: window.__put }));
  check(up.mimeType === 'application/pdf' && /Ref AIS-[0-9a-f]{8}$/.test(up.note) && up.sizeBytes > 500 && up.puts === 1, 'one PDF is uploaded and sent', up);
  check(await page.getByRole('button', { name: 'Send to Super Admin' }).isDisabled(), 'the same reports cannot be sent a second time');
  await page.close();

  // ---- (20270308000100) Simran's side-panel section is "Daily Reports – AI Studio"
  page = await open('mountHr');
  await page.waitForSelector('[data-testid="ai-studio-hr-performance"]');
  check(await page.getByRole('heading', { name: 'Daily Reports – AI Studio' }).isVisible() && /view, review, download and send to the Super Admin/.test(await page.innerText('[data-testid="ai-studio-hr-performance"]')),
    'the section is "Daily Reports – AI Studio" and says what HR can do there');
  await page.close();

  // ---- the AI Studio weekly report: the Team Lead writes it for the Super Admin
  page = await open('mountWeeklyLead');
  await page.waitForSelector('[data-testid="ai-weekly-lead"] [data-testid="weekly-figures"]');
  const fig = await page.innerText('[data-testid="weekly-figures"]');
  check(/Ravi Member/.test(fig) && /AI CRM/.test(fig) && /Approved daily reports/i.test(fig), 'the Team Lead sees the week team-wise and project-wise', fig);
  await page.click('[data-testid="weekly-submit"]');
  await page.waitForSelector('text=Describe the work your team completed this week');
  check(await page.evaluate(() => window.__posts.length) === 0, 'nothing is sent without the completed work');
  await page.fill('#weekly-completedWork', 'Shipped the CRM login and the dashboard.');
  await page.fill('#weekly-achievements', 'Live on time');
  await page.fill('#weekly-challenges', 'API keys late');
  await page.click('[data-testid="weekly-submit"]');
  await page.waitForFunction(() => window.__posts.length === 1);
  const wk = await page.evaluate(() => window.__posts[0]);
  check(wk.submit === true && wk.completedWork.startsWith('Shipped') && wk.achievements === 'Live on time' && !('leadId' in wk) && !('receiver' in wk),
    'it is submitted with the week and the text only (the database decides who receives it)', wk);
  await page.waitForSelector('text=Submitted · with the Super Admin');
  check(true, 'the status says it is with the Super Admin');
  await page.close();
  // the Super Admin acknowledges it
  page = await open('mountWeeklyAdmin', { width: 1280, height: 1000 }, true);
  await page.waitForSelector('[data-testid="weekly-row"]');
  await page.click('[data-testid="weekly-row"]');
  await page.waitForSelector('[data-testid="weekly-dialog"]');
  const dlg = await page.innerText('[data-testid="weekly-dialog"]');
  check(/Shipped the CRM login/.test(dlg) && /Live on time/.test(dlg) && /API keys late/.test(dlg) && /AI CRM/.test(dlg), 'the Super Admin reads completed work, achievements, challenges and the figures', dlg);
  await page.click('[data-testid="weekly-return"]');
  await page.waitForSelector('text=Write what the Team Lead should change.');
  check(await page.evaluate(() => window.__posts.length) === 0, 'returning without a comment sends nothing');
  await page.click('[data-testid="weekly-acknowledge"]');
  await page.waitForFunction(() => window.__posts.length === 1);
  check((await page.evaluate(() => window.__posts[0])).decision === 'ACKNOWLEDGE', 'Acknowledge is sent');
  await page.close();

  // the Super Admin names who may open it
  page = await open('mountHr', { width: 1280, height: 1000 }, true);
  await page.waitForSelector('text=HR access (Super Admin)');
  await page.selectOption('[data-testid="hr-viewer-pick"]', 'h1');
  await page.click('text=Give access');
  await page.waitForFunction(() => window.__posts.length === 1);
  check(JSON.stringify(await page.evaluate(() => window.__posts[0])) === JSON.stringify({ profileId: 'h1', allowed: true }), 'the Super Admin gives Simran access (an id and a yes only)');
  await page.waitForSelector('[data-testid="hr-viewers"] >> text=Simran HR');
  check(true, 'the named HR employee is listed');
  await page.close();

  // phone widths: nothing scrolls sideways
  for (const width of [390, 320]) {
    page = await open('mountHr', { width, height: 800 });
    await page.waitForSelector('[data-testid="ai-studio-hr-performance"]');
    check(await fits(page), `${width}px: the page fits (tables scroll inside their card)`);
    await page.close();
  }

  // ---- the review list inside Daily Reports – AI Studio (20270620000100)
  const SHOTS = process.env.SHOTS_DIR;
  for (const width of [1280, 390, 320]) {
    page = await open('mountReviews', { width, height: 900 }, false, true);
    await page.waitForSelector('[data-testid="review-row"]');
    const rowOf = name => page.locator('[data-testid="review-row"]', { hasText: name }).first();
    check(await page.locator('[data-testid="review-row"]').count() === 5 && /Not submitted/.test(await rowOf('Neha Member').innerText()) && /Submitted/.test(await rowOf('Ravi Member').innerText())
      && /Overdue task/.test(await rowOf('Ravi Member').innerText()) && !/Overdue task/.test(await rowOf('Kiran Member').innerText()), `${width}px: every AI Studio employee with the report's status, and who has an overdue task`);
    check(await rowOf('Neha Member').getByRole('button', { name: /Add Review/ }).isDisabled() && await rowOf('Neha Member').getByRole('button', { name: /View Report/ }).isDisabled()
      && await rowOf('Neha Member').getByRole('button').count() === 2 && await page.getByRole('button', { name: /Assign/ }).count() === 0 && await page.getByRole('button', { name: 'Send to Super Admin' }).isVisible(),
      `${width}px: HR has View Report, Add Review and Send to Super Admin, no Assign; without a report there is nothing to view or review`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `hr-reviews-${width}.png`), fullPage: true });

    // View Report
    await rowOf('Ravi Member').getByRole('button', { name: /View Report/ }).click();
    const table = await page.innerText('[data-testid="report-task-table"]');
    check(/Assigned task\s+Deadline\s+Status/i.test(table) && /Dashboard layout[\s\S]*Overdue/.test(table) && !/\d%/.test(table) && /Assigned \d/.test(table),
      `${width}px: the report's tasks with assignment date, deadline and status, no percentage`, table);
    const view = await page.innerText('[data-testid="review-report"]');
    check(/Work Completed\s+Onboarding screens/.test(view) && /Work Pending\s+Tests/.test(view) && /Not reviewed yet/.test(view), `${width}px: what was completed and what is pending`, view);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `hr-report-${width}.png`) });

    // Add Review, from the report
    await page.locator('[data-testid="review-report"]').getByRole('button', { name: 'Add Review' }).click();
    await page.click('text=Save Review');
    check(/Write the review\./.test(await page.innerText('[role="dialog"]')) && await page.evaluate(() => window.__posts.length) === 0, `${width}px: an empty review is not sent`);
    await page.fill('#hr-review-note', 'Good work, please add the test results');
    await page.click('text=Save Review');
    await rowOf('Ravi Member').getByText('Reviewed', { exact: true }).waitFor();
    check(await page.evaluate(() => window.__posts[0].note) === 'Good work, please add the test results', `${width}px: the review is saved and the report shows as reviewed`);
    await rowOf('Ravi Member').getByRole('button', { name: /View Report/ }).click();
    check(/Good work, please add the test results[\s\S]*HR Viewer · /.test(await page.innerText('[data-testid="hr-review-list"]')), `${width}px: with the reviewer's name and the date`);
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="review-report"]').getByRole('button', { name: 'PDF' }).click()]);
    check(/^AI-Studio-Daily-Report-Ravi-Member-.*\.pdf$/.test(pdf.suggestedFilename()), `${width}px: the report downloads as a PDF`, pdf.suggestedFilename());
    await page.locator('[data-testid="review-report"]').getByRole('button', { name: 'Close' }).click();

    // filters
    const names = async () => (await page.locator('[data-testid="review-row"]').allInnerTexts()).map(t => t.split('\n')[0]).sort().join();
    await page.getByLabel('Team Lead', { exact: true }).selectOption('l2');
    check(await names() === 'Kiran Member,Vikram Lead', `${width}px: the Team Lead filter`, await names());
    await page.getByLabel('Team Lead', { exact: true }).selectOption('');
    await page.getByLabel('Review status').selectOption('pending');
    check(await names() === 'Asha Lead,Kiran Member', `${width}px: reports waiting for a review`, await names());
    await page.getByLabel('Review status').selectOption('');
    await page.getByLabel('Overdue tasks only').check();
    check(await names() === 'Ravi Member', `${width}px: overdue tasks only`, await names());
    await page.getByLabel('Overdue tasks only').uncheck();
    await page.getByLabel('Employee name').selectOption('m3');
    check(await names() === 'Kiran Member', `${width}px: one employee`, await names());
    await page.getByLabel('Period').selectOption('month');
    await page.waitForFunction(() => /-01$/.test(window.__asked[0]) && window.__asked[1] > window.__asked[0]);
    await page.getByLabel('Period').selectOption('custom');
    await page.getByLabel('From').fill('2026-01-05');
    await page.waitForFunction(() => window.__asked[0] === '2026-01-05');
    check(true, `${width}px: the month and custom dates are asked from the server`);
    check(await fits(page), `${width}px: no sideways scrolling`);
    await page.close();
  }
  // the Super Admin's page keeps Assign, and has no Send to Super Admin
  page = await open('mountReviewsAdmin', { width: 1280, height: 900 }, false, true);
  await page.waitForSelector('[data-testid="review-row"]');
  check(await page.getByRole('button', { name: 'Send to Super Admin' }).count() === 0, 'Super Admin: nothing to send to themselves');
  await page.locator('[data-testid="review-row"]', { hasText: 'Neha Member' }).first().getByRole('button', { name: /Assign/ }).click();
  await page.fill('#hr-assign-title', 'Update the profile page');
  await page.click('text=Assign Task');
  check(/Choose the deadline\./.test(await page.innerText('[role="dialog"]')) && await page.evaluate(() => window.__posts.length) === 0, `Super Admin: a task needs a deadline`, await page.innerText("[role=dialog]"));
  await page.fill('#hr-assign-due', '2099-01-01');
  await page.click('text=Assign Task');
  await page.waitForFunction(() => window.__posts.length === 1);
  const given = await page.evaluate(() => window.__posts[0]);
  check(given.assigneeId === 'aaaaaaaa-0000-4000-8000-0000000000a2' && given.title === 'Update the profile page' && given.dueDate === '2099-01-01', `Super Admin: the task goes to that employee`, given);
  await page.close();
  // before the migration: the reports are listed, the two new actions wait for it
  page = await open('mountReviews');
  await page.waitForSelector('[data-testid="review-row"]');
  check(/database update for this page/.test(await page.innerText('body')) && await page.getByRole('button', { name: /^Add Review/ }).first().isDisabled(),
    'before the migration the page lists the reports and says what is not on yet');
  await page.close();

  // ---- the Team Member's form (20270308000100, 20270312000100): Work Completed 10-150 (required) / Work Pending 100 / Additional Note 50, each with a live counter
  page = await open('mountForm');
  await page.waitForSelector('[data-testid="report-word-fields"]');
  const formText = await page.innerText('form[aria-label="Daily report"]').catch(() => page.innerText('body'));
  check(/Work Completed/.test(formText) && /Work Pending/.test(formText) && /Progress Update/.test(formText) && /Additional Note/.test(formText) && !/Daily work description/.test(formText)
    && !/Additional information/.test(formText) && !/Tomorrow/.test(formText) && !/Challenges/.test(formText), 'Work Completed, Work Pending, Progress Update and an optional note are asked', formText.slice(0, 600));
  await page.fill('#ai-dr-workCompleted', 'Worked on the onboarding screens');
  check((await page.innerText('[data-testid="report-count-workCompleted"]')) === '5 / 150 words', 'the counter counts words');
  await page.click('[data-testid="daily-submit"]');
  await page.waitForSelector('text=Write at least 10 words (5 more needed).');
  check(await page.evaluate(() => window.__posts.length) === 0, 'below 10 words in Work Completed nothing is sent, and the form says how many are needed');
  await page.fill('#ai-dr-workCompleted', 'Worked on the onboarding screens and fixed the two layout bugs');
  await page.fill('#ai-dr-pendingWork', Array.from({ length: 101 }, (_, i) => `w${i}`).join(' '));
  check((await page.innerText('[data-testid="report-count-pendingWork"]')) === '101 / 100 words' && /1 word over the limit/.test(await page.innerText('[data-testid="report-word-fields"]'))
    && await page.isDisabled('[data-testid="daily-submit"]'),
    'Work Pending over 100 words (20270401000100): the counter says so and Submit is disabled');
  await page.fill('#ai-dr-pendingWork', 'Tests for the screens');
  check(!(await page.isDisabled('[data-testid="daily-submit"]')), 'within the limits Submit is enabled (the description is no longer needed)');
  await page.click('[data-testid="daily-submit"]');
  await page.waitForFunction(() => window.__posts.length === 1);
  const sent = await page.evaluate(() => window.__posts[0]);
  check(sent.submit === true && sent.workCompleted === 'Worked on the onboarding screens and fixed the two layout bugs' && sent.pendingWork === 'Tests for the screens' && !('taskProgress' in sent), 'they are sent with the report, without a confirmation', sent);
  await page.close();
} finally {
  await browser.close();
}
console.log(`=== AI STUDIO HR BROWSER TESTS PASSED (${passed}) ===`);
