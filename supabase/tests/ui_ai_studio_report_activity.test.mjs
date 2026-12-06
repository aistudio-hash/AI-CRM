// Browser test of the daily report's work in AI Studio (Phase 7a, 20270414001900): each entry says what kind of work it is (a stage move with
// its stages, a review step, a test result, a blocker), a progress update reads as before, the summary counts the work by kind, and an
// answer from before the migration (no kinds) is drawn as before. Read-only: the data is what the database answers
// (supabase/tests/ai_studio_report_activity_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio report activity browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_report_activity_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = (n, hour, over) => ({ id: id(n), at: `2026-12-01T0${hour}:00:00Z`, status: 'IN_PROGRESS', progress: 40, note: null, ...over });
const task = (entries) => ({
  taskId: id(1), title: 'Sign in page', description: null, priority: 'MEDIUM', projectId: id(9), projectName: 'AI CRM', assignedById: id(8), assignedByName: 'AI Lead One',
  assignedAt: '2026-11-28T04:00:00Z', dueDate: null, crossTeam: false, entries, noUpdate: entries.length === 0, status: 'IN_PROGRESS', progress: 40, progressBefore: 20,
  completedAt: null, links: [], currentStatus: 'IN_PROGRESS', currentProgress: 40
});
const WITH_KINDS = [
  entry(11, 4, { kind: 'PROGRESS', note: 'The form and its checks are done.' }),
  entry(12, 5, { kind: 'STAGE', stageFrom: 'PLANNING', stageTo: 'IN_DEVELOPMENT' }),
  entry(13, 6, { kind: 'REVIEW', stageFrom: 'IN_DEVELOPMENT', stageTo: 'CODE_REVIEW', note: 'Submitted for code review (round 1).' }),
  entry(14, 7, { kind: 'TEST', note: 'Passed: a wrong password shows the error.' }),
  entry(15, 8, { kind: 'BLOCKER', note: 'Waiting for the SMS provider key.' })
];
const base = { projects: 1, tasks: 1, completed: 0, inProgress: 1, onHold: 0, crossTeam: 0, updates: 5, links: 0, withoutUpdate: 0 };

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (work, summary) => {
      await page.goto(origin);
      await page.evaluate(([w, s]) => window.mountWork(w, s), [work, summary]);
      await page.getByTestId('report-work').waitFor();
    };

    await mount([task(WITH_KINDS)], { ...base, byKind: { PROGRESS: 1, STAGE: 1, REVIEW: 1, TEST: 1, BLOCKER: 1 } });
    const kinds = await page.getByTestId('work-entry-kind').allInnerTexts();
    check(JSON.stringify(kinds) === JSON.stringify(['In progress · 40%', 'Stage moved · Planning → In development', 'Review · In development → Code review',
      'Test result', 'Blocker']), `${label}: each entry says what kind of work it is`, kinds);
    const text = await page.getByTestId('report-task').innerText();
    check(text.indexOf('The form and its checks are done.') < text.indexOf('Submitted for code review (round 1).')
      && text.indexOf('Submitted for code review (round 1).') < text.indexOf('Waiting for the SMS provider key.'), `${label}: in the order they were recorded, with their notes`);
    check(await page.getByTestId('report-summary-kinds').innerText() === 'Work updates: 1 progress update · 1 stage move · 1 review step · 1 test result · 1 blocker',
      `${label}: the summary counts the work by kind`);
    check(/Work updates\s*5/.test(await page.getByTestId('report-summary').innerText()), `${label}: and the total as before`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

    // only progress updates, and an answer from before the migration (no kinds): drawn as before
    await mount([task([entry(21, 4, { note: 'Old style update.', progress: 60 }), entry(22, 5, { kind: 'PROGRESS', status: 'ON_HOLD', progress: 60 })])],
      { ...base, updates: 2, byKind: { PROGRESS: 2 } });
    check(JSON.stringify(await page.getByTestId('work-entry-kind').allInnerTexts()) === JSON.stringify(['In progress · 60%', 'On hold · 60%']),
      `${label}: a progress update reads as before`);
    check(await page.getByTestId('report-summary-kinds').count() === 0, `${label}: only progress updates: no extra line`);
    await mount([task([entry(31, 4, { note: 'Before the migration.' })])], { ...base, updates: 1 });
    check(await page.getByTestId('report-summary-kinds').count() === 0 && (await page.getByTestId('work-entry-kind').innerText()) === 'In progress · 40%',
      `${label}: before the migration: as before`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO REPORT ACTIVITY BROWSER CHECKS PASSED ===`);
