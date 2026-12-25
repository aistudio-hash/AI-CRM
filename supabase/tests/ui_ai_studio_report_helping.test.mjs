// Browser test of the daily report in AI Studio, Phase 7b (20270415002000): the form offers a task of someone else the person recorded work on
// that day, marked "Helping" with whose task it is; a report's work shows it the same way and its summary says how many tasks the person helped
// on; an answer from before the migration (no "helping") is drawn as before. The API is a fake: what may be picked, and which entries are the
// person's, is decided by the database (supabase/tests/ai_studio_report_helping_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio report helping browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_report_helping_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;
let withHelping = true;
const OPTIONS = () => [
  { id: id(1), title: 'Sign in page', projectId: id(91), projectName: 'AI CRM', status: 'IN_PROGRESS', progress: 40, crossTeam: false, assignedByName: 'AI Lead One', updatesOnDate: 1,
    ...(withHelping ? { helping: false, assigneeName: 'AI Member 1A' } : {}) },
  { id: id(2), title: 'Search page', projectId: id(91), projectName: 'AI CRM', status: 'IN_PROGRESS', progress: 60, crossTeam: false, assignedByName: 'AI Lead One', updatesOnDate: 2,
    ...(withHelping ? { helping: true, assigneeName: 'AI Member 2B' } : {}) }
];
const api = async (req, res) => {
  const ok = data => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
  for await (const _ of req) { /* drain */ }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace('/api/v1', '');
  if (p === '/ai-studio/reports/context') return ok({ role: 'MEMBER', today: '2026-11-26', reviewer: 'AI Lead One', hasReviewer: true, route: 'TEAM_LEAD', projects: [], tasks: [] });
  if (p === '/ai-studio/daily-reports/options') return ok({ date: url.searchParams.get('date'), existingReportId: null, progressInForm: withHelping, tasks: OPTIONS() });
  res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'no fake' } }));
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

const entry = (n, hour, over) => ({ id: id(n), at: `2026-11-26T0${hour}:00:00Z`, status: 'IN_PROGRESS', progress: 40, note: null, ...over });
const task = (n, title, entries, over) => ({
  taskId: id(n), title, description: null, priority: 'MEDIUM', projectId: id(91), projectName: 'AI CRM', assignedById: id(8), assignedByName: 'AI Lead One',
  assignedAt: '2026-11-23T04:00:00Z', dueDate: null, crossTeam: false, entries, noUpdate: entries.length === 0, status: 'IN_PROGRESS', progress: 40, progressBefore: 20,
  completedAt: null, links: [], currentStatus: 'IN_PROGRESS', currentProgress: 40, ...over
});
const OWN = task(1, 'Sign in page', [entry(11, 4, { kind: 'PROGRESS', note: 'The form is done.' })], { helping: false, assigneeName: 'AI Member 1A' });
const HELPED = task(2, 'Search page', [entry(12, 5, { kind: 'CONTRIBUTION', note: 'Wrote the ranking query.' }), entry(13, 6, { kind: 'TEST', note: 'Passed: an empty search shows a hint.' })],
  { helping: true, assigneeName: 'AI Member 2B', status: 'COMPLETED', progress: 100 });
const base = { projects: 1, tasks: 2, completed: 0, inProgress: 1, onHold: 0, crossTeam: 0, updates: 3, links: 0, withoutUpdate: 0, byKind: { PROGRESS: 1, CONTRIBUTION: 1, TEST: 1 } };

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    await ctx.clock.setFixedTime(new Date('2026-11-26T08:00:00Z'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    // the form: the helped task is offered with whose it is; the own one is not marked
    withHelping = true;
    await page.goto(origin);
    await page.evaluate(() => window.mountForm());
    await page.getByText('Search page').waitFor();
    const badges = await page.getByTestId('option-helping').allInnerTexts();
    check(JSON.stringify(badges) === JSON.stringify(["Helping · AI Member 2B's task"]), `${label}: the form marks the task of someone else, with whose it is`, badges);
    await page.getByRole('checkbox', { name: /Search page/ }).check();
    check(await page.getByTestId('daily-progress').locator('input').count() === 0, `${label}: the progress of somebody else's task cannot be moved`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the form has no sideways scrolling`);

    // before the migration: no "helping" in the answer, nothing marked
    withHelping = false;
    await page.goto(origin);
    await page.evaluate(() => window.mountForm());
    await page.getByText('Search page').waitFor();
    check(await page.getByTestId('option-helping').count() === 0, `${label}: an answer from before the migration marks nothing`);

    // a report's work: the helped task is marked; it is not shown as completed by the person; the summary says it
    await page.goto(origin);
    await page.evaluate(([w, s]) => window.mountWork(w, s), [[OWN, HELPED], { ...base, helping: 1 }]);
    await page.getByTestId('report-work').waitFor();
    check(await page.getByTestId('report-task-helping').innerText() === "Helping · AI Member 2B's task", `${label}: the report marks the helped task`);
    const helpedText = await page.getByTestId('report-task').nth(1).innerText();
    check(!/Completed \d/.test(helpedText) && (await page.getByTestId('completion-details').count()) === 0, `${label}: it shows no completion of the person's`);
    check(JSON.stringify(await page.getByTestId('report-task').nth(1).getByTestId('work-entry-kind').allInnerTexts()) === JSON.stringify(['Contribution', 'Test result']),
      `${label}: with the person's own entries, each with its kind`);
    check(await page.getByTestId('report-summary-helping').innerText() === 'Helped on 1 task of other people (not counted as completed or in progress)',
      `${label}: the summary says how many tasks the person helped on`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the report has no sideways scrolling`);

    // before the migration: drawn as before
    const { helping: _h, assigneeName: _a, ...oldOwn } = OWN;
    await page.goto(origin);
    await page.evaluate(([w, s]) => window.mountWork(w, s), [[oldOwn], { ...base, tasks: 1, updates: 1, byKind: { PROGRESS: 1 } }]);
    await page.getByTestId('report-work').waitFor();
    check(await page.getByTestId('report-task-helping').count() === 0 && await page.getByTestId('report-summary-helping').count() === 0,
      `${label}: a report from before the migration is drawn as before`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO REPORT HELPING BROWSER CHECKS PASSED ===`);
