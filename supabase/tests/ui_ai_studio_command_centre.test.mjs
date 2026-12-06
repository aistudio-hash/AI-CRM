// Browser test of the Managing Director's command centre in AI Studio, Phase 9a (20270414002600, plan §24, D8): the department in
// numbers (tickets as numbers only), what waits for a decision, this week; the attention lists with their counts, opened a page at a time
// ("Show more"), each item opening its record (a task, a release's project, a report; a person opens nothing); before the migration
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
    check(/46 h of estimated work due by 19 Dec 2026, 28 h available/.test(await page.getByTestId('cc-items-OVER_CAPACITY').innerText())
      && await page.getByTestId('cc-items-OVER_CAPACITY').getByRole('button').count() === 0, `${label}: a person over capacity: the figures, nothing to open`);
    await overdueBtn.click();
    check(await page.getByTestId('cc-items-OVERDUE_HIGH').count() === 0 && await overdueBtn.getAttribute('aria-expanded') === 'false', `${label}: a list closes again`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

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
