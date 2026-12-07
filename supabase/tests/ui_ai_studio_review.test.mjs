// Browser test of the code review section of AI Studio's task window (Phase 5a, 20270414001300): submitting the work (what a round must
// hold, the links as typed and marked as not verified, a request key that a retry keeps), deciding the latest round (comments needed to
// request changes or reject, a stale window refused), earlier rounds marked as no longer counting, and nothing shown for a type without
// review or before the migration. The API is a fake: who may submit and decide is the database's (supabase/tests/ai_studio_code_review_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio code review browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_review_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
const T = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const R1 = '11111111-1111-4111-8111-111111111111', R2 = '22222222-2222-4222-8222-222222222222';
let mode = 'assignee'; // assignee | reviewer | none | notype
let failNext = 0;
let stale = false;
let submitted = null;
const calls = [];
const round = (over) => ({ id: R1, kind: 'CODE', round: 1, current: true, submittedById: null, submittedByName: 'Asha', submittedAt: '2026-12-06T10:00:00Z',
  repositoryUrl: null, branch: null, prUrls: [], commitRef: null, summary: 'The login form is done.', filesSummary: null, decisions: null, limitations: null,
  evidenceSource: 'MANUAL', decision: 'PENDING', reviewerId: null, reviewerName: null, comments: null, decidedAt: null, supersededAt: null, ...over });
const reviews = () => {
  if (mode === 'notype') return { taskId: T, version: 4, devStage: 'IN_DEVELOPMENT', needsReview: false, canSubmit: false, canDecide: false, reviewers: [], rounds: [] };
  if (mode === 'reviewer') return { taskId: T, version: 4, devStage: 'CODE_REVIEW', needsReview: true, canSubmit: false, canDecide: true, reviewers: [{ id: 'r', name: 'Ravi' }],
    rounds: [round({ id: R2, round: 2, summary: 'The empty password case is handled.', branch: 'feature/login', commitRef: 'a1b2c3d',
      prUrls: ['https://github.com/example/crm/pull/7'], repositoryUrl: 'https://github.com/example/crm', limitations: 'None' }),
      round({ current: false, decision: 'APPROVED', reviewerName: 'Ravi', comments: 'Fine', decidedAt: '2026-12-06T11:00:00Z' })] };
  return { taskId: T, version: 4, devStage: submitted ? 'CODE_REVIEW' : 'IN_DEVELOPMENT', needsReview: true, canSubmit: true, canDecide: false, reviewers: [{ id: 'r', name: 'Ravi' }],
    rounds: submitted ? [round({ summary: submitted.summary, branch: submitted.branch ?? null, prUrls: submitted.prUrls ?? [] })] : [] };
};
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url, body });
    if (req.method === 'GET' && url === `/ai-studio/tasks/${T}/reviews`) return send(200, { success: true, data: mode === 'none' ? null : reviews() });
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/reviews`) {
      if (failNext > 0) { failNext--; return send(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'The server is busy. Try again.' } }); }
      submitted = body;
      return send(201, { success: true, data: { ...reviews(), duplicate: false } });
    }
    if (req.method === 'POST' && url.startsWith('/ai-studio/reviews/') && url.endsWith('/decision')) {
      if (stale) return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed this task while you were looking at it. Load the latest version and try again.' } });
      const r = reviews();
      r.rounds[0] = { ...r.rounds[0], decision: body.decision, comments: body.comments ?? null, reviewerName: 'Ravi', decidedAt: '2026-12-06T12:00:00Z' };
      return send(200, { success: true, data: { ...r, canDecide: false, devStage: body.decision === 'APPROVED' ? 'TESTING' : 'IN_DEVELOPMENT' } });
    }
    send(404, { success: false, error: { code: 'NOT_FOUND', message: 'Task not found.' } });
  });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const posts = (pred) => calls.filter(c => c.method === 'POST' && pred(c.url));
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (m) => {
      mode = m;
      await page.goto(base);
      await page.evaluate(() => window.mountReview());
      await page.waitForFunction(() => document.querySelector('[data-testid="task-review"]') || window.__settled, null, { timeout: 2000 }).catch(() => {});
    };
    calls.length = 0;
    submitted = null;

    // ---- the assignee submits the work
    await mount('assignee');
    const section = page.getByTestId('task-review');
    await section.waitFor();
    check((await page.getByTestId('review-status').innerText()).startsWith('Nothing is submitted for review yet.'), `${label}: nothing submitted yet`);
    await page.getByTestId('review-submit').click();
    const form = page.getByTestId('review-submit-form');
    await form.getByRole('button', { name: 'Submit for review' }).click();
    await page.waitForTimeout(100);
    check(posts(u => u.endsWith('/reviews')).length === 0 && await form.getByLabel('What was done').evaluate(e => !e.checkValidity()),
      `${label}: an empty summary is not sent (the field says it is needed)`);
    await form.getByLabel('What was done').fill('done');
    await form.getByRole('button', { name: 'Submit for review' }).click();
    await form.getByText('Say what was done (at least 10 characters).').waitFor();
    check(posts(u => u.endsWith('/reviews')).length === 0, `${label}: a summary under 10 characters is not sent, and says why`);
    await form.getByLabel('What was done').fill('The login form and its checks are done.');
    await form.getByLabel('Branch').fill('my branch');
    await form.getByRole('button', { name: 'Submit for review' }).click();
    await form.getByText('The branch name has no spaces.').waitFor();
    check(posts(u => u.endsWith('/reviews')).length === 0, `${label}: a branch with spaces is not sent`);
    await form.getByLabel('Branch').fill('feature/login');
    await form.getByLabel('Pull request links (one per line)').fill('https://github.com/example/crm/pull/7\nhttps://github.com/example/crm/pull/8');
    failNext = 1;
    await form.getByRole('button', { name: 'Submit for review' }).click();
    await form.getByText('The server is busy. Try again.').waitFor();
    check(await form.isVisible(), `${label}: a failed submission keeps the form`);
    await form.getByRole('button', { name: 'Submit for review' }).click();
    await page.getByText('The work is submitted for code review.').waitFor();
    const [s1, s2] = posts(u => u.endsWith('/reviews')).map(c => c.body);
    check(s2 && s1.clientRequestId === s2.clientRequestId && /^[A-Za-z0-9_-]{8,80}$/.test(s2.clientRequestId), `${label}: the retry carries the same request key`, [s1, s2]);
    check(s2.summary === 'The login form and its checks are done.' && s2.branch === 'feature/login' && s2.expectedVersion === 4
      && JSON.stringify(s2.prUrls) === '["https://github.com/example/crm/pull/7","https://github.com/example/crm/pull/8"]' && !('taskId' in s2) && !('repositoryUrl' in s2),
      `${label}: the round is sent with the version the window loaded, blank fields left out`, s2);
    check(await form.count() === 0 && await page.getByTestId('review-round').count() === 1, `${label}: the form closes; the round is listed`);
    check((await page.getByTestId('review-links').innerText()).includes('Entered by Asha, not verified'), `${label}: the links are marked as typed, not verified`);
    const link = page.getByTestId('review-links').getByRole('link').first();
    check(await link.getAttribute('target') === '_blank' && (await link.getAttribute('rel')).includes('noopener') && (await link.getAttribute('rel')).includes('nofollow'),
      `${label}: a link opens apart from the CRM`);
    check(await page.evaluate(() => window.changed) >= 1, `${label}: the task window is told to read the task again`);

    // ---- the reviewer decides
    calls.length = 0;
    stale = false;
    await mount('reviewer');
    await section.waitFor();
    check(await page.getByTestId('review-status').innerText() === 'Round 2 waits for review by Ravi.', `${label}: the round waits for the reviewer`);
    check(await page.getByTestId('review-submit').count() === 0, `${label}: the reviewer does not submit`);
    const rounds = page.getByTestId('review-round');
    check(await rounds.count() === 2 && (await rounds.nth(1).innerText()).includes('this approval no longer applies'), `${label}: an earlier approval is marked as no longer counting`);
    const decide = page.getByTestId('review-decide-form');
    await decide.getByRole('button', { name: 'Request changes' }).click();
    await decide.getByText('Say what needs to change (at least 3 characters).').waitFor();
    check(posts(u => u.endsWith('/decision')).length === 0, `${label}: changes without comments are not sent`);
    stale = true;
    await decide.getByLabel('Your review of round 2').fill('Check the empty password case');
    await decide.getByRole('button', { name: 'Request changes' }).click();
    await decide.getByText('Someone changed this task while you were looking at it.', { exact: false }).waitFor();
    check(await decide.isVisible(), `${label}: a stale window is told, and keeps the comments`);
    stale = false;
    await decide.getByRole('button', { name: 'Request changes' }).click();
    await page.getByText('Round 2: changes requested.').waitFor();
    const d = posts(u => u === `/ai-studio/reviews/${R2}/decision`).at(-1)?.body;
    check(d && d.decision === 'CHANGES_REQUESTED' && d.comments === 'Check the empty password case' && d.expectedVersion === 4 && !('reviewerId' in d),
      `${label}: the latest round is decided with the comments and the version`, d);
    check(await page.getByTestId('review-decide-form').count() === 0 && (await rounds.first().getByTestId('review-decision').innerText()) === 'Changes requested',
      `${label}: decided once; the round shows it`);
    await mount('reviewer');
    await page.getByTestId('review-decide-form').getByRole('button', { name: 'Approve' }).click();
    await page.getByText('Round 2 approved.').waitFor();
    check(posts(u => u.endsWith('/decision')).at(-1)?.body.decision === 'APPROVED' && !('comments' in posts(u => u.endsWith('/decision')).at(-1).body),
      `${label}: an approval needs no comment`);

    if (label === 'phone') check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the section fits the screen without scrolling sideways');

    // ---- Phase 11: a cancelled task's window (readOnly) shows the code review and offers nothing
    {
      const acts = '[data-testid="review-submit"], [data-testid="review-decide-form"], [data-testid="review-submit-form"]';
      let offered = 0;
      for (const m of ['assignee', 'reviewer']) {
        mode = m;
        await page.goto(base);
        await page.evaluate(() => window.mountReview());
        await page.getByTestId('task-review').waitFor();
        offered += await page.locator(acts).count();
        await page.goto(base);
        await page.evaluate(() => window.mountReview(true));
        await page.getByTestId('task-review').waitFor();
        check(await page.locator(acts).count() === 0, `${label}: read only (${m}): the code review is shown, nothing is offered`);
      }
      check(offered > 0, `${label}: (the same data offers something when the task is open)`);
    }

    // ---- nothing to show
    await mount('notype');
    await page.waitForTimeout(200);
    check(await page.getByTestId('task-review').count() === 0, `${label}: a type without code review shows no section`);
    await mount('none');
    await page.waitForTimeout(200);
    check(await page.getByTestId('task-review').count() === 0, `${label}: before the migration nothing is shown`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO CODE REVIEW BROWSER CHECKS PASSED ===`);
