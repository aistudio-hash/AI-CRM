// Browser test of the work summaries in AI Studio, Phase 7d (20270415002200): a Team Member reads their own; a Team Lead chooses
// themselves, their team, a member or a project; the period defaults to the last seven days and is checked before asking; a team's summary
// is a table per person; a project's has no reports or tickets; an empty period and an answer from before the migration (null) say so; an
// error offers a retry. The API is a fake: who may read whose summary is decided by the database (ai_studio_work_summaries_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio work summaries browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_work_summaries_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `dddddddd-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEOPLE = [
  { id: id(1), fullName: 'AI Lead One', role: 'TEAM_HEAD', status: 'ACTIVE' },
  { id: id(2), fullName: 'Asha Member', role: 'TEAM_MEMBER', status: 'ACTIVE' },
  { id: id(3), fullName: 'Ravi Member', role: 'TEAM_MEMBER', status: 'ACTIVE' }
];
const PROJECTS = [{ id: id(10), name: 'AI CRM', mine: true }, { id: id(11), name: 'Other', mine: false }];
const reports = (submitted, approved, waiting = 0) => ({ submitted, approved, waiting, returned: 0, rejected: 0, days: submitted });
const row = (p, entries, extra = {}) => ({ profileId: p.id, name: p.fullName, entries, byKind: entries ? { PROGRESS: entries - 1, STAGE: 1 } : {}, tasksWorked: entries ? 2 : 0,
  helpedTasks: entries ? 1 : 0, completed: entries ? 1 : 0, reports: reports(entries ? 3 : 0, entries ? 2 : 0, entries ? 1 : 0), ticketUpdates: entries ? 4 : 0, tickets: entries ? 2 : 0, ...extra });
let mode = 'ok';
const calls = [];
const answer = q => {
  const { scope, id: sid, from, to } = q;
  if (mode === 'off') return null;
  const empty = mode === 'empty';
  if (scope === 'PERSON') {
    const p = PEOPLE.find(x => x.id === sid) ?? PEOPLE[1];
    const r = row(p, empty ? 0 : 5);
    return { scope, id: p.id, title: p.fullName, from, to, people: [r],
      totals: { people: 1, entries: r.entries, completed: r.completed, tasksWorked: r.tasksWorked, byKind: r.byKind, approvedReports: r.reports.approved, ticketUpdates: r.ticketUpdates } };
  }
  const project = scope === 'PROJECT';
  const rows = PEOPLE.map((p, i) => row(p, empty ? 0 : [3, 5, 0][i], project ? { reports: null, ticketUpdates: null, tickets: null } : {}));
  return { scope, id: sid ?? id(1), title: project ? 'AI CRM' : 'AI Lead One', from, to, people: rows,
    totals: { people: 3, entries: empty ? 0 : 8, completed: empty ? 0 : 2, tasksWorked: empty ? 0 : 3, byKind: empty ? {} : { PROGRESS: 6, STAGE: 2 },
              approvedReports: project ? null : empty ? 0 : 4, ticketUpdates: project ? null : empty ? 0 : 8 } };
};
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(url.searchParams);
  calls.push({ path: p, q });
  if (p === '/ai-studio/work-summaries') {
    if (mode === 'error') return send(500, { success: false, error: { code: 'INTERNAL', message: 'The summary could not be loaded. Try again.' } });
    return send(200, { success: true, data: answer(q) });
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
const last = () => calls.filter(c => c.path === '/ai-studio/work-summaries').at(-1)?.q;
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    await ctx.clock.setFixedTime(new Date('2026-11-26T08:00:00Z'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (role, people = PEOPLE, projects = PROJECTS) => {
      await page.goto(origin);
      await page.evaluate(([r, pe, pr]) => window.mountSummaries(r, pe, pr), [role, people, projects]);
    };

    // a Team Member: their own, the last seven days
    mode = 'ok'; calls.length = 0;
    await mount('MEMBER', [], PROJECTS);
    await page.getByTestId('summary-view').waitFor();
    check(JSON.stringify(last()) === JSON.stringify({ scope: 'PERSON', from: '2026-11-20', to: '2026-11-26' }), `${label}: a Team Member asks for their own, the last seven days`, last());
    check(await page.getByLabel('Summary of').locator('option').count() === 1, `${label}: and is offered nothing else`);
    const person = await page.getByTestId('summary-person-reports').innerText();
    check(/3 reports/.test(person) && /2 of 3 reports approved, 1 waiting/.test(person) && /helped on 1 task of other people/.test(person) && /4 ticket updates on 2 tickets/.test(person),
      `${label}: their reports, the tasks they helped on and their ticket counts`, person);
    check(await page.getByTestId('summary-table').count() === 0 && (await page.getByTestId('summary-kinds').innerText()) === 'Work updates: 4 progress updates · 1 stage move', `${label}: no table for one person; the kinds of work`);

    // a Team Lead: their team, then a project
    calls.length = 0;
    await mount('LEAD');
    await page.getByTestId('summary-view').waitFor();
    const options = await page.getByLabel('Summary of').locator('option').allInnerTexts();
    check(options.join('|') === 'My work|My team|Asha Member|Ravi Member|AI CRM', `${label}: a Team Lead: themselves, their team, their members, their projects`, options);
    await page.getByLabel('Summary of').selectOption({ label: 'My team' });
    await page.getByTestId('summary-table').waitFor();
    check(last().scope === 'TEAM' && !('id' in last()), `${label}: their team, without an id (the database knows whose)`, last());
    const rows = await page.getByTestId('summary-row').allInnerTexts();
    check(rows.length === 3 && /Asha Member/.test(rows[1]) && /2 of 3 reports approved/.test(rows[1]), `${label}: a row per person with their reports`, rows);
    const totals = await page.getByTestId('summary-totals').innerText();
    check(/People\s*3/.test(totals) && /Approved reports\s*4/.test(totals) && /Ticket updates\s*8/.test(totals), `${label}: the totals`, totals);
    await page.getByLabel('Summary of').selectOption({ label: 'AI CRM' });
    await page.waitForFunction(() => document.querySelector('[data-testid=summary-title]')?.textContent?.startsWith('AI CRM'));
    check(last().scope === 'PROJECT' && last().id === id(10), `${label}: a project by its id`, last());
    const head = await page.getByTestId('summary-table').locator('thead').innerText();
    const ptotals = await page.getByTestId('summary-totals').innerText();
    check(!/Reports|Ticket/.test(head) && !/Approved reports|Ticket updates/.test(ptotals), `${label}: a project's summary has no reports and no tickets`, head);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling of the page (the table scrolls in its box)`);

    // the period: checked before asking
    const before = calls.length;
    await page.getByLabel('From').fill('2026-11-27');
    await page.getByTestId('summary-period-error').waitFor();
    check(await page.getByTestId('summary-period-error').innerText() === 'The period must start on or before its end.' && calls.length === before,
      `${label}: a start after the end is said, and nothing is asked`);
    await page.getByLabel('From').fill('2026-08-01');
    check(await page.getByTestId('summary-period-error').innerText() === 'A summary covers at most 93 days.', `${label}: at most 93 days`);
    await page.getByLabel('From').fill('2026-11-01');
    await page.getByTestId('summary-view').waitFor();
    check(last().from === '2026-11-01' && last().to === '2026-11-26' && await page.getByTestId('summary-period-error').count() === 0, `${label}: a valid period is asked for`, last());

    // the Department Head: teams, people and projects
    await mount('HEAD');
    await page.getByTestId('summary-view').waitFor();
    const groups = await page.getByLabel('Summary of').locator('optgroup').evaluateAll(gs => gs.map(g => g.getAttribute('label')));
    check(groups.join() === 'Teams,People,Projects' && last().scope === 'TEAM' && last().id === id(1), `${label}: the Department Head starts with a team`, groups);

    // empty, not switched on, an error
    mode = 'empty';
    await mount('LEAD');
    await page.getByTestId('summary-empty').waitFor();
    check(await page.getByTestId('summary-empty').innerText() === 'No work was recorded in this period.', `${label}: an empty period says so`);
    mode = 'off';
    await mount('MEMBER', [], []);
    await page.getByTestId('summary-off').waitFor();
    check(await page.getByTestId('summary-view').count() === 0, `${label}: before the migration: not switched on yet`);
    mode = 'error';
    await mount('MEMBER', [], []);
    await page.getByRole('alert').filter({ hasText: 'could not be loaded' }).waitFor();
    mode = 'ok';
    await page.getByRole('button', { name: /try again|retry/i }).click();
    await page.getByTestId('summary-view').waitFor();
    check(true, `${label}: an error offers a retry that works`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO WORK SUMMARIES BROWSER CHECKS PASSED ===`);
