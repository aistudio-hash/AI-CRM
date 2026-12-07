// Browser test of the Managing Director's command centre in AI Studio, Phase 9a (20270415002600, plan §24, D8): the department in
// numbers (tickets as numbers only), what waits for a decision, this week; the attention lists with their counts, opened a page at a time
// ("Show more"), each item opening its record (a task, a release's project, a report, a person's view); the look-up, the project and person views (9b); before the migration
// (null) and an error. The API is a fake: what is counted and listed, and who may read it, is the database's (ai_studio_command_centre_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio command centre browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_command_centre_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const KINDS = ['OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY'];
const centre = () => ({
  today: '2026-12-06', weekStart: '2026-11-30',
  projects: { active: 6, onHold: 1 },
  tasks: { open: 34, byStage: { IN_DEVELOPMENT: 21, CODE_REVIEW: 5, TESTING: 4, READY_FOR_RELEASE: 2 }, overdue: 3, onHold: 2, unassigned: 1, blocked: 2 },
  tickets: { open: 14, urgent: 1, untriaged: 3, pastReplyTarget: 1, escalated: 0 },
  approvals: { codeReviews: 2, completions: 1, productionReleases: 1, reportsAwaitingFinal: 4 },
  week: { done: 12, due: 15, dueDone: 11, milestonesDue: 5, milestonesDone: 2, trend: [3, 5, 8, 9, 4, 12].map((done, i) => ({ weekStart: `2026-10-${26 + i}`, done })) },
  attention: KINDS.map(kind => ({ kind, count: kind === 'OVERDUE_HIGH' ? 25 : kind === 'RELEASE_APPROVAL' || kind === 'OVER_CAPACITY' ? 1 : 0 }))
});
const overdue = n => ({ kind: 'OVERDUE_HIGH', entity: 'task', id: `task-${n}`, taskKey: `CRM-${String(n).padStart(4, '0')}`, title: `Overdue work ${n} with a rather long title that must not push the page sideways on a phone`,
  priority: n % 2 ? 'URGENT' : 'HIGH', devStage: 'IN_DEVELOPMENT', dueDate: '2026-12-01', overdueDays: n, project: 'AI CRM', assignee: 'Asha Developer' });
let mode = 'ok';
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams) });
  if (p === '/ai-studio/command-centre') {
    if (mode === 'off') return send(200, { success: true, data: null });
    if (mode === 'error') return send(500, { success: false, error: { code: 'INTERNAL', message: 'The command centre could not be loaded. Try again.' } });
    return send(200, { success: true, data: centre() });
  }
  if (p === '/ai-studio/command-centre/attention') {
    const kind = u.searchParams.get('kind'); const offset = Number(u.searchParams.get('offset')); const limit = Number(u.searchParams.get('limit'));
    let all = [];
    if (kind === 'OVERDUE_HIGH') all = Array.from({ length: 25 }, (_, i) => overdue(i + 1));
    if (kind === 'RELEASE_APPROVAL') all = [{ kind, entity: 'release', id: 'rel-1', projectId: 'proj-1', project: 'AI CRM', version: '2.4', environment: 'PRODUCTION', plannedDate: '2026-12-10', since: '2026-12-01T00:00:00Z', responsible: 'Ravi Lead' }];
    if (kind === 'OVER_CAPACITY') all = [{ kind, entity: 'person', id: 'p-1', name: 'Asha Developer', role: 'TEAM_MEMBER', from: '2026-12-06', to: '2026-12-19', effortHours: 46, capacityHours: 28, dueInWindow: 5, leaveDays: 0 }];
    const items = all.slice(offset, offset + limit);
    return send(200, { success: true, data: { kind, total: all.length, offset, items, nextOffset: offset + limit < all.length ? offset + limit : null } });
  }
  // 20270415002700 (9b): the lists of the look-up and the two views
  if (p === '/ai-studio/projects') return send(200, { success: true, data: [{ id: 'proj-1', name: 'AI CRM', status: 'ACTIVE' }, { id: 'proj-2', name: 'Old site', status: 'ARCHIVED' }] });
  if (p === '/ai-studio/people') return send(200, { success: true, data: [{ id: 'p-1', fullName: 'Asha Developer', role: 'TEAM_MEMBER' }, { id: 'p-9', fullName: 'Root Admin', role: 'SUPER_ADMIN' }] });
  if (p === '/ai-studio/command-centre/projects/proj-1') return send(200, { success: true, data: {
    project: { id: 'proj-1', name: 'AI CRM', code: 'CRM', status: 'ACTIVE', priority: 'HIGH', description: null, businessObjective: 'One CRM for the group', startDate: '2026-09-01',
               deadlineAt: null, repositoryLinks: [{ label: 'Design notes', url: 'https://example.com/notes' }], owner: 'Root Admin', lead: 'Ravi Lead' },
    people: [{ id: 'l1', name: 'Ravi Lead', role: 'TEAM_HEAD' }, { id: 'p-1', name: 'Asha Developer', role: 'TEAM_MEMBER' }],
    tasks: { open: 9, completed: 20, cancelled: 1, overdue: 2, blocked: 1, waitingOnOthers: 1, byStage: { IN_DEVELOPMENT: 6, CODE_REVIEW: 3 } },
    overdue: [{ id: 'task-7', taskKey: 'CRM-0007', title: 'Fix login', priority: 'URGENT', devStage: 'IN_DEVELOPMENT', dueDate: '2026-12-01', assignee: 'Asha Developer' }],
    blocked: [{ id: 'task-8', taskKey: 'CRM-0008', title: 'Import', devStage: 'IN_DEVELOPMENT', since: '2026-12-01T05:00:00Z', category: 'ACCESS', assignee: null }],
    milestones: [{ id: 'm1', title: 'Beta', targetDate: '2026-12-01', status: 'OPEN', late: true }],
    releases: [{ id: 'r1', version: '2.4', environment: 'PRODUCTION', status: 'PLANNED', plannedDate: null, deployedAt: null }],
    tickets: { open: 3, urgent: 1 } } });
  if (p === '/ai-studio/command-centre/people/p-1') return send(200, { success: true, data: {
    person: { id: 'p-1', name: 'Asha Developer', role: 'TEAM_MEMBER', position: null, status: 'ACTIVE', lead: 'Ravi Lead' },
    projects: [{ id: 'proj-1', name: 'AI CRM', status: 'ACTIVE' }],
    tasks: { open: 12, overdue: 2, onHold: 0, blocked: 1, byStage: { IN_DEVELOPMENT: 10, TESTING: 2 } },
    openTasks: [{ id: 'task-7', taskKey: 'CRM-0007', title: 'Fix login', priority: 'URGENT', devStage: 'IN_DEVELOPMENT', dueDate: '2026-12-01', project: 'AI CRM', overdue: true }],
    last30Days: { completed: 7, codeReviews: 0, qaDecisions: 0, blockersRaised: 2, ticketUpdates: 5, dailyReports: { submitted: 20, approved: 18, returned: 1, pending: 1 }, weeklyReports: null },
    waitingForThem: { codeReviews: 0, reportsToReview: null },
    capacity: { open: 12, effortHours: 46, capacityHours: 28, dueInWindow: 5, leaveDays: 0, load: 'OVER', workingDays: 4 },
    performance: [{ id: 'pr1', periodStart: '2026-10-01', periodEnd: '2026-10-31', score: 78.5, rating: 4 }] } });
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
const lists = () => calls.filter(c => c.path === '/ai-studio/command-centre/attention');
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async () => { await page.goto(origin); await page.evaluate(() => window.mountCentre()); };

    mode = 'ok'; calls.length = 0;
    await mount();
    await page.getByTestId('cc-stats').waitFor();
    check(await page.getByTestId('cc-active-projects').innerText() === '6' && await page.getByTestId('cc-open-tasks').innerText() === '34'
      && await page.getByTestId('cc-overdue').innerText() === '3' && await page.getByTestId('cc-blocked').innerText() === '2', `${label}: the department in numbers`);
    const stages = await page.getByTestId('cc-stages').innerText();
    check(/In development\s*21/i.test(stages) && /Code review\s*5/i.test(stages) && /Backlog\s*0/i.test(stages), `${label}: open tasks by stage`, stages);
    const tickets = await page.getByTestId('cc-tickets').innerText();
    check(/Open\s*14/.test(tickets) && /Urgent\s*1/.test(tickets) && /Not triaged\s*3/.test(tickets) && !/BUG-/.test(await page.innerText('body')), `${label}: tickets as numbers only (D8)`, tickets);
    check(/Daily reports for your final approval\s*4/.test(await page.getByTestId('cc-approvals').innerText()), `${label}: what waits for a decision`);
    check(await page.getByTestId('cc-week-line').innerText() === '11 of 15 due this week done' && /2 of 5 done/.test(await page.getByTestId('cc-milestones').innerText())
      && /12 tasks completed in the week of/.test(await page.getByTestId('cc-trend').getAttribute('aria-label')), `${label}: this week and the trend (with words for a screen reader)`);
    check(lists().length === 0, `${label}: no list is read until it is opened`);

    // the attention lists: counts; an empty one cannot be opened
    check(await page.getByTestId('cc-count-OVERDUE_HIGH').innerText() === '25' && await page.getByTestId('cc-attention-BLOCKED').getByRole('button').isDisabled(), `${label}: each list's count; an empty list is not opened`);
    const overdueBtn = page.getByTestId('cc-attention-OVERDUE_HIGH').getByRole('button').first();
    await overdueBtn.click();
    await page.getByTestId('cc-items-OVERDUE_HIGH').waitFor();
    check(await overdueBtn.getAttribute('aria-expanded') === 'true' && await page.getByTestId('cc-items-OVERDUE_HIGH').getByTestId('cc-item').count() === 20
      && lists()[0].query.kind === 'OVERDUE_HIGH' && lists()[0].query.offset === '0' && lists()[0].query.limit === '20', `${label}: opened: the first 20 items`, lists());
    const firstItem = await page.getByTestId('cc-items-OVERDUE_HIGH').getByTestId('cc-item').first().innerText();
    check(/CRM-0001/.test(firstItem) && /Urgent, overdue by 1 day · Asha Developer · AI CRM/.test(firstItem), `${label}: what it is and why it is here`, firstItem);
    await page.getByTestId('cc-more-OVERDUE_HIGH').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=cc-items-OVERDUE_HIGH] [data-testid=cc-item]').length === 25);
    check(lists()[1].query.offset === '20' && await page.getByTestId('cc-more-OVERDUE_HIGH').count() === 0, `${label}: "Show more" reads the rest, then goes`);
    await page.getByTestId('cc-items-OVERDUE_HIGH').getByRole('button', { name: /CRM-0003/ }).click();
    check(JSON.stringify(await page.evaluate(() => window.opened.at(-1))) === JSON.stringify({ kind: 'task', id: 'task-3' }), `${label}: a task opens itself`);

    await page.getByTestId('cc-attention-RELEASE_APPROVAL').getByRole('button').first().click();
    await page.getByTestId('cc-items-RELEASE_APPROVAL').getByRole('button', { name: /AI CRM 2\.4/ }).click();
    check(JSON.stringify(await page.evaluate(() => window.opened.at(-1))) === JSON.stringify({ kind: 'releases', id: 'proj-1' }), `${label}: a release opens its project's releases`);
    await page.getByTestId('cc-attention-OVER_CAPACITY').getByRole('button').first().click();
    await page.getByTestId('cc-items-OVER_CAPACITY').waitFor();
    check(/46 h of estimated work due by 19 Dec 2026, 28 h available/.test(await page.getByTestId('cc-items-OVER_CAPACITY').innerText()), `${label}: a person over capacity: the figures`);
    // 9b: the person opens their view
    await page.getByTestId('cc-items-OVER_CAPACITY').getByRole('button', { name: /Asha Developer/ }).click();
    await page.getByTestId('cc-ps-capacity').waitFor();
    const pv = await page.getByTestId('cc-person-view').innerText();
    check(/Over capacity: 46 h of estimated work due, 28 h available/.test(pv) && /Ticket progress updates\s*5/.test(pv) && /20 submitted · 18 approved · 1 returned · 1 waiting/.test(pv)
      && /In development 10 · Testing 2/.test(pv) && /Team Lead: Ravi Lead/.test(await page.getByRole('dialog').innerText()) && /78\.5 · 4 of 5/.test(pv),
      `${label}: the person view: capacity, the last 30 days (tickets as a count), stages, Team Lead, approved performance`, pv);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the person view does not scroll sideways`);
    await page.getByTestId('cc-ps-tasks').getByRole('button', { name: /CRM-0007/ }).click();
    check(JSON.stringify(await page.evaluate(() => window.opened.at(-1))) === JSON.stringify({ kind: 'task', id: 'task-7' }), `${label}: a task in the person view opens itself`);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByTestId('cc-person-view').waitFor({ state: 'detached' });
    await overdueBtn.click();
    check(await page.getByTestId('cc-items-OVERDUE_HIGH').count() === 0 && await overdueBtn.getAttribute('aria-expanded') === 'false', `${label}: a list closes again`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

    // 9b: the look-up opens a project's view (the lists are read when first used; only Team Leads and Team Members are offered)
    check(!calls.some(c => c.path === '/ai-studio/projects'), `${label}: the look-up reads nothing until it is used`);
    await page.getByTestId('cc-pick-project').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=cc-pick-project] option').length === 3);
    if (label === 'desktop') await page.keyboard.press('Escape');
    check(await page.getByTestId('cc-pick-person').locator('option').count() === 2, `${label}: people: Team Leads and Team Members only`);
    await page.getByTestId('cc-pick-project').selectOption('proj-1');
    await page.getByTestId('cc-pv-facts').waitFor();
    const prv = await page.getByTestId('cc-project-view').innerText();
    check(/Open tickets\s*3 \(1 urgent\)/.test(prv) && /In development 6 · Code review 3 · 1 cancelled/.test(prv) && /Owner: Root Admin/.test(prv)
      && /Late, 01 Dec 2026/.test(prv) && /2\.4 · production/.test(prv) && /Ravi Lead \(Team Lead\), Asha Developer \(Team Member\)/.test(prv)
      && /Access since/.test(prv) && /No assignee/.test(prv), `${label}: the project view: tickets as numbers, stages, owner, milestones, releases, people, blocked`, prv);
    check(await page.getByTestId('cc-pv-links').getByRole('link', { name: 'Design notes' }).getAttribute('rel') === 'noopener noreferrer', `${label}: its links open safely`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the project view does not scroll sideways`);
    await page.getByTestId('cc-pv-overdue').getByRole('button', { name: /CRM-0007/ }).click();
    check(JSON.stringify(await page.evaluate(() => window.opened.at(-1))) === JSON.stringify({ kind: 'task', id: 'task-7' }), `${label}: a task in the project view opens itself`);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();

    // before the migration, an error
    mode = 'off';
    await mount();
    await page.getByTestId('command-centre-off').waitFor();
    check(true, `${label}: before the migration: not switched on yet`);
    mode = 'error';
    await mount();
    await page.getByRole('alert').filter({ hasText: 'could not be loaded' }).waitFor();
    mode = 'ok';
    await page.getByRole('button', { name: /try again|retry/i }).click();
    await page.getByTestId('cc-stats').waitFor();
    check(true, `${label}: an error offers a retry that works`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO COMMAND CENTRE BROWSER CHECKS PASSED ===`);
