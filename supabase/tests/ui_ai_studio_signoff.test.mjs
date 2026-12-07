// Browser test of the sign-off section of AI Studio's task window (Phase 5d, 20270414001600): the definition of done item by item; the QA
// decision (remarks needed unless approving, the criteria as ticked, the database's refusal shown, a request key a retry keeps); the
// completion request (the summary started from the code review, the documentation and limitations answered); the approver's decision (the
// criteria for a type without QA, comments needed to ask for changes); a done task; nothing before the migration. The API is a fake: who
// may decide and whether the task is done is the database's (supabase/tests/ai_studio_signoff_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio sign-off browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_signoff_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
const T = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C1 = '33333333-3333-4333-8333-333333333333';
let mode = 'qa'; // qa | asker | approver | done | none
let failNext = 0;
const calls = [];
const check8 = (ok) => [
  { key: 'CODE_REVIEW', label: 'Code review approved', ok: true, detail: 'Round 2 approved.' },
  { key: 'TESTS', label: 'Required tests passed', ok: ok, detail: ok ? '2 of 2 required test cases passed or not applicable.' : '1 of 2 required test cases passed or not applicable.' },
  { key: 'QA', label: 'QA approved', ok: ok, detail: ok ? 'Approved by Kiran.' : 'No QA decision yet.' },
  { key: 'CRITERIA', label: 'Acceptance criteria met', ok: ok, detail: ok ? 'All 2 met.' : 'Marked by QA when it approves.' },
  { key: 'DEPLOYED', label: 'Deployed', ok: ok, detail: ok ? 'Marked deployed.' : 'Not marked deployed yet.' },
  { key: 'SUMMARY', label: 'Implementation summary', ok: false, detail: 'Given when the assignee asks for completion.' },
  { key: 'DOCUMENTATION', label: 'Documentation answered', ok: false, detail: 'Given when the assignee asks for completion.' },
  { key: 'LIMITATIONS', label: 'Known limitations answered', ok: false, detail: 'Given when the assignee asks for completion.' }];
const base = (over) => ({ taskId: T, version: 7, devStage: 'TESTING', lastStage: 'DEPLOYED', open: true, needsReview: true, needsQa: true, needsRelease: true,
  needsApproval: true, criteria: ['Sign in works', 'Errors are shown'], tests: { required: 2, settled: 1, results: 3 }, qaPeople: [{ id: 'q', name: 'Kiran' }],
  canDecideQa: false, canRequest: false, canDecideCompletion: false, codeSummary: 'The sign-in page and its checks are done.', checks: check8(false), rounds: [], ...over });
const request = (over) => ({ id: C1, kind: 'COMPLETION', round: 1, current: true, submittedById: 'm', submittedByName: 'Asha', submittedAt: '2026-12-06T10:00:00Z',
  summary: 'The findings are written in the wiki.', documentationUpdated: false, limitations: 'none', criteria: [], decision: 'PENDING', reviewerId: null,
  reviewerName: null, comments: null, decidedAt: null, supersededAt: null, ...over });
const signoff = () => {
  if (mode === 'qa') return base({ canDecideQa: true });
  if (mode === 'asker') return base({ devStage: 'DEPLOYED', canRequest: true, checks: check8(true) });
  if (mode === 'approver') return base({ devStage: 'IN_DEVELOPMENT', lastStage: 'IN_DEVELOPMENT', needsReview: false, needsQa: false, needsRelease: false,
    criteria: ['Findings written'], qaPeople: [], canDecideCompletion: true, codeSummary: null,
    checks: [{ key: 'CRITERIA', label: 'Acceptance criteria met', ok: false, detail: 'Marked by the approver when completing.' },
             { key: 'SUMMARY', label: 'Implementation summary', ok: true, detail: 'Given.' }, { key: 'DOCUMENTATION', label: 'Documentation answered', ok: true, detail: 'Not needed or not updated (stated).' },
             { key: 'LIMITATIONS', label: 'Known limitations answered', ok: true, detail: 'Given.' }],
    rounds: [request()] });
  if (mode === 'done') return base({ devStage: 'DONE', open: false, checks: check8(true).map(c => ({ ...c, ok: true })),
    rounds: [request({ decision: 'APPROVED', reviewerName: 'Lata', decidedAt: '2026-12-06T12:00:00Z', comments: 'Good work' }),
             { ...request({ id: 'q2', kind: 'QA', round: 2, submittedByName: 'Kiran', summary: null, documentationUpdated: null, limitations: null,
               criteria: [{ text: 'Sign in works', met: true }, { text: 'Errors are shown', met: true }], decision: 'APPROVED', reviewerName: 'Kiran' }) }] });
  return null;
};
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url, body });
    const busy = () => { failNext--; send(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'The server is busy. Try again.' } }); };
    if (req.method === 'GET' && url === `/ai-studio/tasks/${T}/signoff`) return send(200, { success: true, data: signoff() });
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/qa-decision`) {
      if (failNext > 0) return busy();
      if (body.decision === 'APPROVED') return send(422, { success: false, error: { code: 'VALIDATION_ERROR', message: '1 of 2 required test cases have not passed. Each needs a Passed or Not applicable result.' } });
      return send(201, { success: true, data: { ...base({ canDecideQa: body.decision !== 'REJECTED', devStage: body.decision === 'REJECTED' ? 'IN_DEVELOPMENT' : 'TESTING' }),
        rounds: [request({ id: 'q1', kind: 'QA', submittedByName: 'Kiran', summary: null, documentationUpdated: null, limitations: null, decision: body.decision,
          comments: body.comments ?? null, criteria: [] })], duplicate: false } });
    }
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/completion`) {
      if (failNext > 0) return busy();
      return send(201, { success: true, data: { ...base({ devStage: 'DEPLOYED', canRequest: true, checks: check8(true).map(c => ({ ...c, ok: true })) }),
        rounds: [request({ summary: body.summary, documentationUpdated: body.documentationUpdated, limitations: body.limitations })], duplicate: false } });
    }
    if (req.method === 'POST' && url === `/ai-studio/completions/${C1}/decision`) {
      if (body.decision === 'APPROVED' && !(body.criteria ?? []).every(Boolean)) {
        return send(422, { success: false, error: { code: 'VALIDATION_ERROR', message: 'Not done yet: Acceptance criteria met (0 of 1 marked met).' } });
      }
      return send(200, { success: true, data: { ...signoff(), devStage: body.decision === 'APPROVED' ? 'DONE' : 'IN_DEVELOPMENT', open: body.decision !== 'APPROVED',
        canDecideCompletion: false, rounds: [request({ decision: body.decision, reviewerName: 'Lata', comments: body.comments ?? null, decidedAt: '2026-12-06T12:00:00Z' })] } });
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
const origin = `http://127.0.0.1:${srv.address().port}`;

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
      await page.goto(origin);
      await page.evaluate(() => window.mountSignoff());
      await page.waitForFunction(() => document.querySelector('[data-testid="task-signoff"]'), null, { timeout: 2000 }).catch(() => {});
    };
    calls.length = 0;

    // ---- the QA reviewer
    await mount('qa');
    const section = page.getByTestId('task-signoff');
    await section.waitFor();
    check(await page.getByTestId('signoff-status').innerText() === 'In testing: record the QA decision when the tests are done.', `${label}: QA is asked to decide`);
    const items = page.getByTestId('signoff-check');
    check(await items.count() === 8 && await items.first().getAttribute('data-ok') === 'true' && await items.nth(1).getAttribute('data-ok') === 'false'
      && (await page.getByText('Definition of done · 1 of 8 met').count()) === 1, `${label}: the definition of done, item by item`);
    check((await items.nth(1).innerText()).includes('1 of 2 required test cases passed'), `${label}: each item says why`);
    check(await page.getByTestId('completion-ask').count() === 0 && await page.getByTestId('completion-decide-form').count() === 0, `${label}: QA neither asks nor signs off`);
    const qa = page.getByTestId('qa-form');
    check((await qa.innerText()).includes('1 of 2 required cases passed or not applicable · 3 results recorded'), `${label}: the tests so far`);
    await qa.getByRole('button', { name: 'More testing' }).click();
    await qa.getByText('Say what failed or what is still to test (at least 3 characters).').waitFor();
    check(posts(u => u.endsWith('/qa-decision')).length === 0, `${label}: more testing without remarks is not sent`);
    await qa.getByLabel('QA remarks').fill('Test the errors on a phone');
    failNext = 1;
    await qa.getByRole('button', { name: 'More testing' }).click();
    await qa.getByText('The server is busy. Try again.').waitFor();
    check(await qa.getByLabel('QA remarks').inputValue() === 'Test the errors on a phone', `${label}: a failure keeps the remarks`);
    await qa.getByRole('button', { name: 'More testing' }).click();
    await page.getByText('More testing asked for.').waitFor();
    const [q1, q2] = posts(u => u.endsWith('/qa-decision')).map(c => c.body);
    check(q2 && q1.clientRequestId === q2.clientRequestId && q2.decision === 'CHANGES_REQUESTED' && q2.comments === 'Test the errors on a phone' && q2.expectedVersion === 7
      && JSON.stringify(q2.criteria) === '[false,false]' && !('taskId' in q2), `${label}: the retry carries the same request key, the remarks and the version`, [q1, q2]);
    check((await page.getByTestId('signoff-round').first().innerText()).includes('More testing'), `${label}: the decision is listed`);
    await mount('qa');
    await page.getByTestId('qa-criteria').getByLabel('Sign in works').check();
    await page.getByTestId('qa-criteria').getByLabel('Errors are shown').check();
    await page.getByTestId('qa-form').getByRole('button', { name: 'Approve QA' }).click();
    await page.getByText('1 of 2 required test cases have not passed.', { exact: false }).waitFor();
    const qa3 = posts(u => u.endsWith('/qa-decision')).at(-1).body;
    check(qa3.decision === 'APPROVED' && JSON.stringify(qa3.criteria) === '[true,true]' && !('comments' in qa3), `${label}: approval sends the criteria as ticked, no remarks needed`, qa3);
    check(await page.getByTestId('qa-form').isVisible(), `${label}: the database's refusal is shown and the form stays`);

    // ---- the assignee asks for the completion
    await mount('asker');
    check(await page.getByTestId('signoff-status').innerText() === 'At its last stage: ask for the completion.', `${label}: the assignee is asked to ask`);
    check(await page.getByTestId('qa-form').count() === 0, `${label}: the assignee has no QA form`);
    await page.getByTestId('completion-ask').click();
    const form = page.getByTestId('completion-form');
    check(await form.getByLabel('Implementation summary').inputValue() === 'The sign-in page and its checks are done.', `${label}: the summary starts from the code review`);
    check(await page.getByTestId('completion-criteria').count() === 0, `${label}: the criteria are QA's for this type`);
    await form.getByLabel('Known limitations').fill('none');
    await form.getByRole('button', { name: 'Ask for the completion' }).click();
    await form.getByText('Say whether the documentation was updated.').waitFor();
    check(posts(u => u.endsWith('/completion')).length === 0, `${label}: the documentation must be answered`);
    await form.getByLabel('Yes').check();
    await form.getByLabel('Known limitations').fill('');
    await form.getByRole('button', { name: 'Ask for the completion' }).click();
    await page.waitForTimeout(100);
    check(posts(u => u.endsWith('/completion')).length === 0 && await form.getByLabel('Known limitations').evaluate(e => !e.checkValidity()),
      `${label}: the limitations must be named (the field says so)`);
    await form.getByLabel('Known limitations').fill('Tested on Chrome only');
    await form.getByRole('button', { name: 'Ask for the completion' }).click();
    await page.getByText('Asked for the completion.').waitFor();
    const a = posts(u => u.endsWith('/completion')).at(-1).body;
    check(a.summary === 'The sign-in page and its checks are done.' && a.documentationUpdated === true && a.limitations === 'Tested on Chrome only' && a.expectedVersion === 7
      && /^[A-Za-z0-9_-]{8,80}$/.test(a.clientRequestId) && !('criteria' in a), `${label}: the request is sent with the answers`, a);
    check(await page.getByTestId('completion-form').count() === 0 && (await page.getByTestId('signoff-round').first().innerText()).includes('Waiting for sign-off'),
      `${label}: the form closes; the request is listed`);
    check(await page.evaluate(() => window.changed) >= 1, `${label}: the task window is told to read the task again`);

    // ---- the approver of a type without QA
    await mount('approver');
    check(await page.getByTestId('signoff-status').innerText() === 'Asha asks you to sign it off.', `${label}: the approver is asked`);
    const dec = page.getByTestId('completion-decide-form');
    await dec.getByRole('button', { name: 'Ask for changes' }).click();
    await dec.getByText('Say what needs to change (at least 3 characters).').waitFor();
    check(posts(u => u.endsWith('/decision')).length === 0, `${label}: changes without comments are not sent`);
    await dec.getByRole('button', { name: 'Approve and complete' }).click();
    await dec.getByText('Not done yet: Acceptance criteria met', { exact: false }).waitFor();
    check(JSON.stringify(posts(u => u.endsWith('/decision')).at(-1).body.criteria) === '[false]', `${label}: an unticked criterion is sent as not met, and refused`);
    await page.getByTestId('decide-criteria').getByLabel('Findings written').check();
    await dec.getByRole('button', { name: 'Approve and complete' }).click();
    await page.getByText('Signed off: the task is done.').waitFor();
    const d = posts(u => u.endsWith('/decision')).at(-1).body;
    check(d.decision === 'APPROVED' && JSON.stringify(d.criteria) === '[true]' && d.expectedVersion === 7 && !('reviewerId' in d), `${label}: the approval with the criteria and the version`, d);
    check(await page.getByTestId('completion-decide-form').count() === 0, `${label}: decided once`);

    // ---- done, and nothing to show
    await mount('done');
    check((await page.getByTestId('signoff-status').innerText()).startsWith('Done:') && await page.getByTestId('qa-form').count() === 0
      && await page.getByTestId('completion-ask').count() === 0, `${label}: a done task shows its sign-off and no form`);
    const doneRounds = await page.getByTestId('signoff-round').allInnerTexts();
    check(doneRounds[0].includes('Signed off by Lata') && doneRounds[0].includes('Good work') && doneRounds[1].includes('✓ Sign in works'),
      `${label}: who signed it off, and the criteria QA marked`, doneRounds);
    if (label === 'phone') check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the section fits the screen without scrolling sideways');
    // ---- Phase 11: a cancelled task's window (readOnly) shows the sign-off and offers nothing
    {
      const acts = '[data-testid="qa-form"], [data-testid="completion-ask"], [data-testid="completion-form"], [data-testid="completion-decide-form"]';
      let offered = 0;
      for (const m of ['qa', 'asker', 'approver']) {
        mode = m;
        await page.goto(origin);
        await page.evaluate(() => window.mountSignoff());
        await page.getByTestId('task-signoff').waitFor();
        offered += await page.locator(acts).count();
        await page.goto(origin);
        await page.evaluate(() => window.mountSignoff(true));
        await page.getByTestId('task-signoff').waitFor();
        check(await page.locator(acts).count() === 0, `${label}: read only (${m}): the sign-off is shown, nothing is offered`);
      }
      check(offered > 0, `${label}: (the same data offers something when the task is open)`);
    }
    await mount('none');
    await page.waitForTimeout(200);
    check(await page.getByTestId('task-signoff').count() === 0, `${label}: before the migration nothing is shown`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO SIGN-OFF BROWSER CHECKS PASSED ===`);
