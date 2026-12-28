// Browser test of the test section of AI Studio's task window and the test templates card (Phase 5b, 20270414001400): writing the plan (a
// case by hand, from a template offered for the task's type first, from the acceptance criteria), recording a result (what each result
// asks for, the counts sent only as typed, the output as pasted, a request key that a retry keeps, never the source), every record labelled
// developer-submitted or verified by QA, removing a case (a reason for one that was run), what a contributor, the QA reviewer and a reader
// of a finished task are offered, nothing before the migration, and the Managing Director's templates. The API is a fake: who may do what
// is the database's (supabase/tests/ai_studio_test_cases_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio tests browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_tests_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
const T = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FEATURE_T = 'f0000000-0000-4000-8000-000000000001', BUG_T = 'f0000000-0000-4000-8000-000000000002';
let mode = 'assignee'; // assignee | helper | qa | closed | none
let tmode = 'md';     // md | member
let failNext = 0;
let cases = [];
let runs = [];
let removed = [];
let seq = 0;
const calls = [];
const uid = () => `c${String(++seq).padStart(7, '0')}-0000-4000-8000-000000000000`;
const newCase = (title, over = {}) => ({ id: uid(), position: cases.length, title, steps: null, expectedResult: null, required: true, source: 'MANUAL', templateName: null,
  createdByName: 'Asha', createdAt: '2026-12-06T10:00:00Z', result: 'NOT_TESTED', latestRunId: null, latestSource: null, latestRunAt: null, latestTesterName: null,
  runCount: 0, canEdit: true, canRemove: true, ...over });
const reset = () => {
  seq = 0; runs = []; removed = [];
  cases = [newCase('Run before', { runCount: 1, result: 'PASSED', latestSource: 'QA_VERIFIED', latestTesterName: 'Ravi', latestRunAt: '2026-12-06T09:00:00Z', canEdit: false })];
  runs = [{ id: 'r0', caseId: cases[0].id, caseTitle: 'Run before', result: 'PASSED', actualResult: null, environment: 'Test site', failureDetails: null, reason: null, notes: null,
    evidenceSource: 'QA_VERIFIED', command: null, suite: null, testsTotal: null, testsPassed: null, testsFailed: null, outputExcerpt: null, links: [], testerId: 'q', testerName: 'Ravi',
    runAt: '2026-12-06T09:00:00Z' }];
};
const me = () => (mode === 'qa' ? { name: 'Ravi', source: 'QA_VERIFIED' } : { name: mode === 'helper' ? 'Hari' : 'Asha', source: 'DEVELOPER_SUBMITTED' });
const summary = () => {
  const n = r => cases.filter(c => c.result === r).length;
  return { total: cases.length, required: cases.filter(c => c.required).length, passed: n('PASSED'), failed: n('FAILED'), blocked: n('BLOCKED'), notApplicable: n('NOT_APPLICABLE'),
    inProgress: n('IN_PROGRESS'), notTested: n('NOT_TESTED'), requiredOpen: cases.filter(c => c.required && !['PASSED', 'NOT_APPLICABLE'].includes(c.result)).length };
};
const tests = (extra = {}) => ({
  taskId: T, devStage: mode === 'closed' ? 'DONE' : 'TESTING', taskType: 'FEATURE', open: mode !== 'closed',
  canPlan: ['assignee', 'qa'].includes(mode), canRun: ['assignee', 'qa', 'helper'].includes(mode),
  qaPeople: [{ id: 'q', name: 'Ravi' }], iAmQa: mode === 'qa', hasCriteria: true, summary: summary(),
  cases: cases.map(c => ({ ...c, canEdit: ['assignee', 'qa'].includes(mode) && c.runCount === 0, canRemove: ['assignee', 'qa'].includes(mode) && (c.runCount === 0 || mode === 'qa') })),
  removedCases: removed, runCount: runs.length, runs: [...runs].reverse(), ...extra
});
const templates = () => ({ canEdit: tmode === 'md', templates: [
  { id: FEATURE_T, name: 'Feature development', taskTypes: ['FEATURE'], items: [{ title: 'Permissions tested', required: true }, { title: 'Mobile responsiveness tested', required: true }],
    active: true, version: 3, seeded: true, updatedAt: '2026-12-06T10:00:00Z', updatedByName: null },
  { id: BUG_T, name: 'Bug fix', taskTypes: ['BUG_FIX'], items: [{ title: 'Original issue reproduced', required: true }], active: true, version: 1, seeded: true, updatedAt: '2026-12-06T10:00:00Z', updatedByName: null }
] });
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const fail = () => { failNext--; send(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'The server is busy. Try again.' } }); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url, body });
    if (req.method === 'GET' && url === `/ai-studio/tasks/${T}/tests`) return send(200, { success: true, data: mode === 'none' ? null : tests() });
    if (req.method === 'GET' && url === '/ai-studio/test-templates') return send(200, { success: true, data: templates() });
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/test-cases`) {
      const c = newCase(body.title, { steps: body.steps ?? null, expectedResult: body.expectedResult ?? null, required: body.required ?? true });
      cases.push(c);
      return send(201, { success: true, data: tests({ caseId: c.id, duplicate: false }) });
    }
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/test-cases/from-template`) {
      const t = templates().templates.find(x => x.id === body.templateId);
      t.items.forEach(i => cases.push(newCase(i.title, { source: 'TEMPLATE', templateName: t.name })));
      return send(200, { success: true, data: tests({ added: t.items.length }) });
    }
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/test-cases/from-criteria`) {
      cases.push(newCase('A user signs in with a phone number', { source: 'ACCEPTANCE' }));
      return send(200, { success: true, data: tests({ added: 1 }) });
    }
    if (req.method === 'POST' && /^\/ai-studio\/test-cases\/[^/]+\/remove$/.test(url)) {
      const id = url.split('/')[3];
      const c = cases.find(x => x.id === id);
      cases = cases.filter(x => x.id !== id);
      removed.push({ id, title: c.title, removedAt: '2026-12-06T12:00:00Z', reason: body?.reason ?? null, removedByName: me().name });
      return send(200, { success: true, data: tests({ duplicate: false }) });
    }
    if (req.method === 'POST' && url === `/ai-studio/tasks/${T}/test-runs`) {
      if (failNext > 0) return fail();
      const c = cases.find(x => x.id === body.caseId) ?? null;
      const r = { id: `r${runs.length + 1}`, caseId: c?.id ?? null, caseTitle: c?.title ?? null, result: body.result, actualResult: body.actualResult ?? null,
        environment: body.environment ?? null, failureDetails: body.failureDetails ?? null, reason: body.reason ?? null, notes: body.notes ?? null, evidenceSource: me().source,
        command: body.command ?? null, suite: body.suite ?? null, testsTotal: body.testsTotal ?? null, testsPassed: body.testsPassed ?? null, testsFailed: body.testsFailed ?? null,
        outputExcerpt: body.outputExcerpt ?? null, links: body.links ?? [], testerId: 'me', testerName: me().name, runAt: '2026-12-06T12:00:00Z' };
      runs.push(r);
      if (c) Object.assign(c, { result: r.result, latestSource: r.evidenceSource, latestTesterName: r.testerName, latestRunAt: r.runAt, runCount: c.runCount + 1 });
      return send(201, { success: true, data: tests({ duplicate: false, runId: r.id }) });
    }
    if (req.method === 'POST' && url === '/ai-studio/test-templates') return send(201, { success: true, data: { ...templates().templates[0], id: 'new', ...body } });
    if (req.method === 'PATCH' && url.startsWith('/ai-studio/test-templates/')) return send(200, { success: true, data: templates().templates[0] });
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
// a result is chosen by its label, as a person does
// the radios are visually hidden inside their labels (the label is the pill): click the label that holds the radio
const pick = (form, name) => form.getByRole('radio', { name }).locator('xpath=..').click();
const posts = (pred) => calls.filter(c => c.method === 'POST' && pred(c.url));
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (m, fn = 'mountTests') => {
      mode = m;
      await page.goto(base);
      await page.evaluate(f => window[f](), fn);
      await page.waitForTimeout(150);
    };
    const caseItem = (title) => page.getByTestId('test-case').filter({ hasText: title });
    calls.length = 0;
    reset();

    // ---- the assignee writes the plan
    await mount('assignee');
    const section = page.getByTestId('task-tests');
    await section.waitFor();
    check((await page.getByTestId('test-qa').innerText()) === 'QA reviewer: Ravi', `${label}: the QA reviewer is named`);
    check((await page.getByTestId('test-summary').innerText()) === '1 of 1 passed', `${label}: where the tests stand`);
    check((await caseItem('Run before').innerText()).includes('Verified by QA · Ravi'), `${label}: a result says it was verified by QA, and by whom`);
    await page.getByTestId('test-add').click();
    const caseForm = page.getByTestId('test-case-form');
    await caseForm.getByLabel('Test case').fill('ab');
    await caseForm.getByRole('button', { name: 'Add the case' }).click();
    await caseForm.getByText('Give the test case a title (3 to 200 characters).').waitFor();
    check(posts(u => u.endsWith('/test-cases')).length === 0, `${label}: a short title is not sent, and says why`);
    await caseForm.getByLabel('Test case').fill('Login works');
    await caseForm.getByLabel('Steps').fill('Open the page and sign in');
    await caseForm.getByRole('button', { name: 'Add the case' }).click();
    await page.getByText('The test case is added.').waitFor();
    const added = posts(u => u.endsWith('/test-cases')).at(-1)?.body;
    check(added && added.title === 'Login works' && added.steps === 'Open the page and sign in' && added.required === true && !('expectedResult' in added) && !('taskId' in added),
      `${label}: the case is sent without blank fields or the task`, added);
    check(await caseItem('Login works').count() === 1 && await page.evaluate(() => window.changed) >= 1, `${label}: listed; the window is told`);

    const select = page.getByTestId('test-template');
    check(await select.locator('optgroup[label="For this type of task"] option').allInnerTexts().then(x => x.join() === 'Feature development')
      && await select.locator('optgroup[label="Other templates"] option').allInnerTexts().then(x => x.join() === 'Bug fix'), `${label}: the template for the task's type is offered first`);
    await select.selectOption(FEATURE_T);
    await page.getByTestId('test-template-apply').click();
    await page.getByText('2 cases added.').waitFor();
    check(posts(u => u.endsWith('/from-template')).at(-1)?.body.templateId === FEATURE_T, `${label}: the chosen template is applied`);
    check((await caseItem('Permissions tested').innerText()).includes('from "Feature development"'), `${label}: a case says where it came from`);
    await page.getByTestId('test-from-criteria').click();
    await page.getByText('1 case added from the acceptance criteria.').waitFor();
    check(posts(u => u.endsWith('/from-criteria')).length === 1, `${label}: the acceptance criteria become cases`);

    // ---- recording a result of a case
    await caseItem('Login works').getByTestId('test-record').click();
    const runForm = page.getByTestId('test-run-form');
    await runForm.getByRole('button', { name: 'Record the result' }).click();
    await runForm.getByText('Choose the result.').waitFor();
    await pick(runForm, 'Failed');
    await runForm.getByRole('button', { name: 'Record the result' }).click();
    await runForm.getByText('Say what failed (the failure details or the actual result).').waitFor();
    check(posts(u => u.endsWith('/test-runs')).length === 0, `${label}: a failure without what failed is not sent`);
    check((await runForm.innerText()).includes('Your result is marked "Developer-submitted".'), `${label}: the assignee is told how the result is labelled`);
    await runForm.getByLabel('What failed').fill('A wrong code also signs in');
    await runForm.getByLabel('Environment').fill('Local');
    failNext = 1;
    await runForm.getByRole('button', { name: 'Record the result' }).click();
    await runForm.getByText('The server is busy. Try again.').waitFor();
    check(await runForm.isVisible(), `${label}: a failed save keeps the form`);
    await runForm.getByRole('button', { name: 'Record the result' }).click();
    await page.getByText('Recorded: failed.').waitFor();
    const [r1, r2] = posts(u => u.endsWith('/test-runs')).map(c => c.body);
    check(r2 && r1.clientRequestId === r2.clientRequestId && /^[A-Za-z0-9_-]{8,80}$/.test(r2.clientRequestId), `${label}: the retry carries the same request key`, [r1, r2]);
    check(r2.result === 'FAILED' && r2.failureDetails === 'A wrong code also signs in' && r2.environment === 'Local' && r2.caseId === cases.find(c => c.title === 'Login works').id
      && !('evidenceSource' in r2) && !('testsTotal' in r2) && !('testerId' in r2), `${label}: the result is sent with its case, never its source or counts nobody typed`, r2);
    check((await caseItem('Login works').getByTestId('test-result').innerText()) === 'Failed'
      && (await caseItem('Login works').innerText()).includes('Developer-submitted · Asha'), `${label}: the case shows its latest result and who recorded it`);
    check((await page.getByText('A failed test goes back to development', { exact: false }).count()) === 1, `${label}: a failure says how it goes back to development`);
    await caseItem('Login works').getByRole('button', { name: 'History (1)' }).click();
    check(await caseItem('Login works').getByTestId('test-run').count() === 1, `${label}: the case's history lists its results`);

    // ---- a run of the whole task
    await page.getByTestId('test-record-task').click();
    const taskForm = page.getByTestId('test-run-form');
    check(await taskForm.getByRole('radio', { name: 'Not applicable' }).count() === 0, `${label}: "not applicable" is not offered for the whole task`);
    await pick(taskForm, 'Passed');
    await taskForm.getByLabel('Command').fill('npm run test:unit');
    await taskForm.getByLabel('Tests run').fill('ten');
    await taskForm.getByRole('button', { name: 'Record the result' }).click();
    await taskForm.getByText('The number of tests is a whole number from 0 to 1000000.').waitFor();
    check(posts(u => u.endsWith('/test-runs')).length === 2, `${label}: a count that is not a number is not sent`);
    await taskForm.getByLabel('Tests run').fill('120');
    await taskForm.getByLabel('Tests passed').fill('119');
    await taskForm.getByLabel('Relevant output').fill('  119 passed\n  1 skipped');
    await taskForm.getByRole('button', { name: 'Record the result' }).click();
    await page.getByText('Recorded: passed.').waitFor();
    const t = posts(u => u.endsWith('/test-runs')).at(-1)?.body;
    check(t && !('caseId' in t) && t.testsTotal === 120 && t.testsPassed === 119 && !('testsFailed' in t) && t.outputExcerpt === '  119 passed\n  1 skipped' && t.command === 'npm run test:unit',
      `${label}: only the counts typed are sent, and the output as pasted`, t);
    const taskRun = section.getByTestId('test-run').filter({ hasText: 'npm run test:unit' });
    check((await taskRun.innerText()).includes('120 total, 119 passed (as entered)') && (await taskRun.getByTestId('test-run-output').innerText()).includes('119 passed'),
      `${label}: the run shows the counts as entered and its output`);

    // ---- removing cases
    await caseItem('Permissions tested').getByRole('button', { name: 'Remove' }).click();
    await page.getByTestId('test-remove-form').getByRole('button', { name: 'Remove the case' }).click();
    await page.getByText('The case left the plan.', { exact: false }).waitFor();
    check(JSON.stringify(posts(u => u.endsWith('/remove')).at(-1)?.body) === '{}', `${label}: a case never run leaves without a reason`);
    check(await caseItem('Run before').getByRole('button', { name: 'Remove' }).count() === 0, `${label}: the assignee is not offered to remove a case that was run`);
    await page.getByRole('button', { name: 'Removed cases (1)' }).click();
    check((await page.getByTestId('test-removed').innerText()).includes('Permissions tested'), `${label}: a removed case stays readable`);

    if (label === 'phone') check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the section fits the screen without scrolling sideways');

    // ---- the QA reviewer
    await mount('qa');
    await caseItem('Run before').getByRole('button', { name: 'Remove' }).click();
    await page.getByTestId('test-remove-form').getByRole('button', { name: 'Remove the case' }).click();
    await page.getByText('Say why a case that was run leaves the plan (at least 3 characters).').waitFor();
    check(posts(u => u.endsWith('/remove')).length === 1, `${label}: a case that was run needs a reason`);
    await page.getByTestId('test-remove-form').getByLabel('Why it leaves the plan').fill('Covered by the security task');
    await page.getByTestId('test-remove-form').getByRole('button', { name: 'Remove the case' }).click();
    await page.getByText('The case left the plan.', { exact: false }).waitFor();
    check(posts(u => u.endsWith('/remove')).at(-1)?.body.reason === 'Covered by the security task', `${label}: the reason is sent`);
    await caseItem('Login works').getByTestId('test-record').click();
    check((await page.getByTestId('test-run-form').innerText()).includes('your result is marked "Verified by QA"'), `${label}: the QA reviewer is told the result is verified by QA`);
    await pick(page.getByTestId('test-run-form'), 'Not applicable');
    check(await page.getByTestId('test-run-form').getByLabel('Why it does not apply').count() === 1, `${label}: not applicable asks why`);
    await page.getByTestId('test-run-form').getByRole('button', { name: 'Cancel' }).click();

    // ---- a contributor, a finished task, before the migration
    await mount('helper');
    check(await page.getByTestId('test-add').count() === 0 && await page.getByTestId('test-template').count() === 0 && await page.getByTestId('test-record').count() > 0,
      `${label}: a contributor records results and does not write the plan`);
    await mount('closed');
    check(await page.getByTestId('test-record').count() === 0 && await page.getByTestId('test-add').count() === 0
      && (await section.innerText()).includes('finished or cancelled'), `${label}: a finished task is read only`);
    // ---- Phase 11: a cancelled task's window (readOnly) shows the tests and offers nothing
    {
      const acts = '[data-testid="test-add"], [data-testid="test-record"], [data-testid="test-record-task"], [data-testid="test-template"], [data-testid="test-from-criteria"], [data-testid="test-evidence-add"], [data-testid="task-tests"] button:text-is("Remove"), [data-testid="task-tests"] button:text-is("Edit")';
      let offered = 0;
      for (const m of ['assignee', 'qa']) {
        mode = m;
        await page.goto(base);
        await page.evaluate(() => window.mountTests());
        await page.getByTestId('task-tests').waitFor();
        offered += await page.locator(acts).count();
        await page.goto(base);
        await page.evaluate(() => window.mountTests(true));
        await page.getByTestId('task-tests').waitFor();
        await page.waitForTimeout(200);
        check(await page.locator(acts).count() === 0, `${label}: read only (${m}): the tests are shown, nothing is offered`, await page.locator(acts).evaluateAll(es => es.map(e => (e.getAttribute('data-testid') ?? '') + ':' + e.textContent.slice(0, 40))));
      }
      check(offered > 0, `${label}: (the same data offers something when the task is open)`);
    }
    await mount('none');
    check(await page.getByTestId('task-tests').count() === 0, `${label}: before the migration nothing is shown`);

    // ---- the templates
    tmode = 'md';
    await mount('assignee', 'mountTemplates');
    await page.getByTestId('test-template-row').first().waitFor();
    await page.getByTestId('test-template-new').click();
    const tForm = page.getByTestId('test-template-form');
    await tForm.getByLabel('Name').fill('Mobile checks');
    await tForm.getByLabel('Items', { exact: false }).fill('Works offline\nBack button (optional)\n');
    await tForm.getByLabel('UI / UX', { exact: true }).check();
    await tForm.getByRole('button', { name: 'Save the template' }).click();
    await page.getByText('The template is saved.').waitFor();
    const tb = posts(u => u === '/ai-studio/test-templates').at(-1)?.body;
    check(tb && tb.name === 'Mobile checks' && JSON.stringify(tb.items) === '[{"title":"Works offline","required":true},{"title":"Back button","required":false}]'
      && JSON.stringify(tb.taskTypes) === '["UI_UX"]' && tb.active === true, `${label}: a new template, an item marked optional`, tb);
    await page.getByTestId('test-template-row').first().getByRole('button', { name: 'Edit' }).click();
    await page.getByTestId('test-template-form').getByLabel('In use', { exact: false }).uncheck();
    await page.getByTestId('test-template-form').getByRole('button', { name: 'Save the template' }).click();
    await page.getByText('The template is saved.').first().waitFor();
    // the same message can still be there from the save before: wait for this save's request
    for (let i = 0; i < 200 && !calls.some(c => c.method === 'PATCH' && c.body?.active === false); i++) await page.waitForTimeout(20);
    const eb = calls.filter(c => c.method === 'PATCH').at(-1)?.body;
    check(eb && eb.active === false && eb.expectedVersion === 3, `${label}: switched off, with the version the card loaded`, eb);
    tmode = 'member';
    await mount('assignee', 'mountTemplates');
    await page.getByTestId('test-template-row').first().waitFor();
    check(await page.getByTestId('test-template-new').count() === 0 && await page.getByRole('button', { name: 'Edit' }).count() === 0,
      `${label}: the others read the templates and cannot change them`);
    await page.getByRole('button', { name: 'Feature development' }).click();
    check((await page.getByTestId('test-template-row').first().innerText()).includes('Mobile responsiveness tested'), `${label}: a template's items open`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO TESTS BROWSER CHECKS PASSED ===`);
