// Browser test of the draft scorecard in AI Studio, Phase 8b (20270414002400, D7): the performance page keeps its records and gains a
// "Scorecard (draft)" tab that says it changes nothing; the draft's weights and what each counts; the Managing Director changes the draft
// (the total is shown, the same checks as the server, the revision is sent); a Team Lead cannot; the side by side table: current and draft
// score, "No data" (never zero), the evidence; a team and a period (checked before asking); before the migration (null); an error retried.
// The API is a fake: who may change or read is decided by the database (ai_studio_scorecard_draft_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio scorecard browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_scorecard_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `ffffffff-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CATS = [
  { key: 'delivery', label: 'Delivery', counts: 'Tasks completed on or before their deadline' },
  { key: 'quality', label: 'Implementation quality', counts: 'Code review approved in the first round; tasks never reopened' },
  { key: 'testing', label: 'Testing and reliability', counts: 'QA approved in the first round' },
  { key: 'ownership', label: 'Ownership', counts: 'Review feedback followed up with a new round' },
  { key: 'team', label: 'Team contribution', counts: 'Reviews, QA and work on other people\'s tasks' },
  { key: 'documentation', label: 'Documentation and reporting', counts: 'Daily reports approved; reporting consistency' }
];
let weights = { delivery: 25, quality: 25, testing: 20, ownership: 10, team: 10, documentation: 10 };
let revision = 1;
const policy = () => ({ id: id(90), version: 1, status: 'DRAFT', weights, rubric: { teamTargetPer30Days: 8 }, note: 'The brief\'s weights.', revision,
  updatedAt: '2026-12-01T05:00:00Z', updatedByName: 'Managing Director', approvedAt: null, effectiveFrom: null });
const evidence = { delivery: { onTime: 1, completedWithDeadline: 2 }, quality: { firstRoundApprovals: 1, codeApprovals: 2, neverReopened: 2, completed: 3 },
  testing: { firstRoundQa: 1, qaApprovals: 1 }, ownership: { followedUp: 1, changesRequested: 1 }, team: { reviews: 1, helpedTasks: 0, target: 7.7 },
  documentation: { approvalPct: null, consistencyPct: 0, approved: 0, submitted: 0 } };
const row = (n, name, lead, current, draft, values) => ({ profileId: id(n), name, leadName: lead, currentScore: current, draftScore: draft, values, evidence });
const ROWS = [
  row(1, 'Asha Member', 'AI Lead One', 60, 62.4, { delivery: 50, quality: 58.4, testing: 100, ownership: 100, team: 13, documentation: 0 }),
  row(2, 'Ravi Member', 'AI Lead Two', null, null, { delivery: null, quality: null, testing: null, ownership: null, team: null, documentation: null })
];
const PEOPLE = [{ id: id(10), fullName: 'AI Lead One', role: 'TEAM_HEAD', status: 'ACTIVE' }, { id: id(11), fullName: 'AI Lead Two', role: 'TEAM_HEAD', status: 'ACTIVE' },
  { id: id(1), fullName: 'Asha Member', role: 'TEAM_MEMBER', status: 'ACTIVE' }];
let mode = 'ok';
let canEdit = true;
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace('/api/v1', '');
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  const q = Object.fromEntries(url.searchParams);
  calls.push({ method: req.method, path: p, q, body });
  if (p === '/ai-studio/scorecard' && req.method === 'GET') {
    if (mode === 'off') return send(200, { success: true, data: null });
    return send(200, { success: true, data: { categories: CATS, canEdit, policies: [policy()] } });
  }
  if (p === '/ai-studio/scorecard/draft' && req.method === 'PATCH') {
    if (body.expectedRevision !== revision) return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed the draft in the meantime. Reload it and try again.' } });
    weights = body.weights; revision += 1;
    return send(200, { success: true, data: policy() });
  }
  if (p === '/ai-studio/scorecard/preview') {
    if (mode === 'error') return send(500, { success: false, error: { code: 'INTERNAL', message: 'The scores could not be worked out. Try again.' } });
    const people = mode === 'empty' ? [] : q.leadId === id(11) ? [ROWS[1]] : ROWS;
    return send(200, { success: true, data: { from: q.from, to: q.to, policy: policy(), categories: CATS, people } });
  }
  if (p === '/ai-studio/people') return send(200, { success: true, data: PEOPLE });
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
const previews = () => calls.filter(c => c.path === '/ai-studio/scorecard/preview');
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    await ctx.clock.setFixedTime(new Date('2026-12-06T08:00:00Z'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async role => {
      await page.goto(origin);
      await page.evaluate(r => window.mountScorecard(r), role);
    };
    const openTab = async () => { await page.getByTestId('perf-view-scorecard').click(); };

    // the Managing Director: the records stay; the tab says it changes nothing
    mode = 'ok'; canEdit = true; calls.length = 0; weights = { delivery: 25, quality: 25, testing: 20, ownership: 10, team: 10, documentation: 10 }; revision = 1;
    await mount('ADMIN');
    check(await page.getByTestId('records').isVisible() && calls.length === 0, `${label}: the performance records first, the scorecard not asked for yet`);
    await openTab();
    await page.getByTestId('scorecard-table').waitFor();
    check(/A draft for comparison only/.test(await page.getByTestId('scorecard-notice').innerText()) && /do not set pay or discipline/.test(await page.getByTestId('scorecard-notice').innerText()),
      `${label}: it says it is a draft that changes no record, and not for pay or discipline`);
    const w = await page.getByTestId('scorecard-weights').innerText();
    check(/Delivery\s*25/.test(w) && /Testing and reliability\s*20/.test(w) && /target 8 per 30 days/.test(w), `${label}: the draft's weights and what each counts`, w);
    check(previews()[0].q.from === '2026-11-07' && previews()[0].q.to === '2026-12-06' && !('leadId' in previews()[0].q), `${label}: the last 30 days, every member`, previews()[0]);

    // the side by side table
    const rows = await page.getByTestId('scorecard-row').allInnerTexts();
    check(rows.length === 2 && /Asha Member/.test(rows[0]) && /AI Lead One's team/.test(rows[0]) && /60/.test(rows[0]) && /62\.4/.test(rows[0]) && /\+2\.4/.test(rows[0]),
      `${label}: the current and the draft score, and the difference`, rows[0]);
    check((rows[1].match(/No data/g) ?? []).length === 8, `${label}: no data is "No data", never zero`, rows[1]);
    await page.getByTestId('scorecard-evidence-toggle').first().click();
    const ev = await page.getByTestId('scorecard-evidence').innerText();
    check(/1 of 2 completed on time/.test(ev) && /2 of 3 completed tasks never reopened/.test(ev) && /target 7\.7/.test(ev), `${label}: the evidence of each category`, ev);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling of the page (the table scrolls in its box)`);

    // a team, a period
    await page.getByLabel('Team').selectOption({ label: "AI Lead Two's team" });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=scorecard-row]').length === 1);
    check(previews().at(-1).q.leadId === id(11), `${label}: one Team Lead's members`, previews().at(-1));
    const before = previews().length;
    await page.getByLabel('From').fill('2026-08-01');
    await page.getByTestId('scorecard-period-error').waitFor();
    check(await page.getByTestId('scorecard-period-error').innerText() === 'A preview covers at most 93 days.' && previews().length === before, `${label}: at most 93 days, said before asking`);
    await page.getByLabel('From').fill('2026-12-01');
    await page.getByTestId('scorecard-table').waitFor();
    check(previews().at(-1).q.from === '2026-12-01', `${label}: a valid period is asked for`);

    // the Managing Director changes the draft
    await page.getByTestId('scorecard-edit').click();
    await page.locator('#sc-w-delivery').fill('35');
    check(await page.getByTestId('scorecard-total').innerText() === 'Total 110 of 100', `${label}: the total as it is typed`);
    await page.getByTestId('scorecard-save').click();
    await page.getByText('The weights must add up to 100.').waitFor();
    check(!calls.some(c => c.method === 'PATCH'), `${label}: a total that is not 100 is said, and nothing is sent`);
    await page.locator('#sc-w-quality').fill('15');
    await page.locator('#sc-target').fill('6');
    await page.getByTestId('scorecard-save').click();
    await page.getByTestId('scorecard-edit').waitFor();
    const sent = calls.find(c => c.method === 'PATCH').body;
    check(sent.weights.delivery === 35 && sent.weights.quality === 15 && sent.teamTarget === 6 && sent.expectedRevision === 1 && Object.keys(sent).sort().join() === 'expectedRevision,note,teamTarget,weights',
      `${label}: the weights as numbers, the target, the note and the revision; nothing else`, sent);
    check(/Delivery\s*35/.test(await page.getByTestId('scorecard-weights').innerText()), `${label}: the saved draft is shown`);
    // a stale revision: the server's words
    revision = 5;
    await page.getByTestId('scorecard-edit').click();
    await page.getByTestId('scorecard-save').click();
    await page.getByText('Someone changed the draft in the meantime. Reload it and try again.').waitFor();
    check(true, `${label}: someone else's change in the meantime is said`);

    // a Team Lead: reads, does not change; no team choice
    canEdit = false; calls.length = 0;
    await mount('LEAD');
    await openTab();
    await page.getByTestId('scorecard-table').waitFor();
    check(await page.getByTestId('scorecard-edit').count() === 0 && await page.getByLabel('Team').count() === 0 && !calls.some(c => c.path === '/ai-studio/people'),
      `${label}: a Team Lead reads the draft, cannot change it, and has no team to choose`);

    // empty, before the migration, an error
    mode = 'empty';
    await mount('HEAD'); await openTab();
    await page.getByTestId('scorecard-empty').waitFor();
    check(true, `${label}: nobody to show says so`);
    mode = 'off';
    await mount('HEAD'); await openTab();
    await page.getByTestId('scorecard-off').waitFor();
    check(await page.getByTestId('scorecard-preview').count() === 0, `${label}: before the migration: not switched on yet`);
    mode = 'error';
    await mount('HEAD'); await openTab();
    await page.getByRole('alert').filter({ hasText: 'could not be worked out' }).waitFor();
    mode = 'ok';
    await page.getByRole('button', { name: /try again|retry/i }).click();
    await page.getByTestId('scorecard-table').waitFor();
    check(true, `${label}: an error offers a retry that works`);
    await page.getByTestId('perf-view-records').click();
    check(await page.getByTestId('records').isVisible(), `${label}: back to the performance records`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO SCORECARD BROWSER CHECKS PASSED ===`);
