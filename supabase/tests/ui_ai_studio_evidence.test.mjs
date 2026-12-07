// Browser test of the evidence files of a test result in AI Studio's task window (Phase 5c, 20270414001500): the files listed under their
// result with who added them, "Add evidence" only on the results the database says the reader recorded, the upload (booked, sent to the
// signed link with its type, completed, the list read again), a wrong type or a file that is not what its name says refused before any
// upload, a failed completion given up, opening a file through its short-lived link, and nothing at all on a database without the migration.
// The API is a fake: who may do what is the database's (supabase/tests/ai_studio_test_evidence_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio evidence browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_tests_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API: one task with a result of the reader's (r1) and one of the QA reviewer's (r0)
const T = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const run = (id, testerName, source) => ({ id, caseId: null, caseTitle: null, result: 'PASSED', actualResult: null, environment: null, failureDetails: null, reason: null,
  notes: null, evidenceSource: source, command: null, suite: 'unit', testsTotal: null, testsPassed: null, testsFailed: null, outputExcerpt: null, links: [], testerId: id,
  testerName, runAt: '2026-12-06T09:00:00Z' });
const tests = () => ({ taskId: T, devStage: 'TESTING', taskType: 'FEATURE', open: true, canPlan: true, canRun: true, qaPeople: [{ id: 'q', name: 'Ravi' }], iAmQa: false,
  hasCriteria: false, summary: { total: 0, required: 0, passed: 0, failed: 0, blocked: 0, notApplicable: 0, inProgress: 0, notTested: 0, requiredOpen: 0 },
  cases: [], removedCases: [], runCount: 2, runs: [run('r1', 'Asha', 'DEVELOPER_SUBMITTED'), run('r0', 'Ravi', 'QA_VERIFIED')] });
let mode = 'on'; // on | old (no migration)
let files = [];
let failComplete = 0;
let calls = [];
let stored = null;
const reset = () => {
  files = [{ id: 'e0', runId: 'r0', name: 'qa-screenshot.png', mime: 'image/png', size: 348160, uploadedByName: 'Ravi', uploadedAt: '2026-12-06T09:05:00Z' }];
  calls = []; failComplete = 0; stored = null;
};
let base = '';
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const url = req.url.replace('/api/v1', '');
    if (req.url.startsWith('/upload/')) {
      stored = { type: req.headers['content-type'], size: raw.length };
      calls.push({ method: req.method, url: req.url, type: req.headers['content-type'] });
      res.writeHead(200); return res.end();
    }
    const body = raw.length ? JSON.parse(raw.toString()) : null;
    calls.push({ method: req.method, url, body });
    if (req.method === 'GET' && url === `/ai-studio/tasks/${T}/tests`) return send(200, { success: true, data: tests() });
    if (req.method === 'GET' && url === `/ai-studio/tasks/${T}/test-evidence`) {
      return send(200, { success: true, data: mode === 'old' ? null : { files, canAddTo: ['r1'] } });
    }
    if (req.method === 'POST' && url === '/ai-studio/test-runs/r1/evidence') {
      return send(201, { success: true, data: { attachment: { id: 'e1', name: body.fileName, mime: body.mimeType, size: body.sizeBytes }, bucket: 'ai-studio-evidence',
        path: `${T}/e1/${body.fileName}`, provider: 'R2', token: '', upload: { url: `${base}/upload/e1`, headers: {} } } });
    }
    if (req.method === 'POST' && url === '/ai-studio/test-evidence/e1/complete') {
      if (failComplete > 0) { failComplete--; return send(422, { success: false, error: { code: 'VALIDATION_ERROR', message: 'The file content does not match its type. Upload the original screenshot, PDF or text file.' } }); }
      files.push({ id: 'e1', runId: 'r1', name: 'login-fixed.pdf', mime: 'application/pdf', size: stored?.size ?? 0, uploadedByName: 'Asha', uploadedAt: '2026-12-06T12:00:00Z' });
      return send(200, { success: true, data: { id: 'e1', runId: 'r1', name: 'login-fixed.pdf', mime: 'application/pdf', size: stored?.size ?? 0 } });
    }
    if (req.method === 'POST' && url === '/ai-studio/test-evidence/e1/abort') return send(200, { success: true, data: null });
    if (req.method === 'GET' && url.startsWith('/ai-studio/test-evidence/e0/url')) {
      return send(200, { success: true, data: { url: `${base}/signed/e0`, expiresInSeconds: 120, fileName: 'qa-screenshot.png' } });
    }
    send(404, { success: false, error: { code: 'NOT_FOUND', message: 'not in this test' } });
  });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/') || req.url.startsWith('/upload/')) return api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const errors = [];
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    reset(); mode = 'on';
    const page = await browser.newPage({ viewport });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.evaluate(() => { window.opened = []; window.open = u => { window.opened.push(u); return null; }; window.mountTests(); });
    await page.getByTestId('task-tests').waitFor();
    await page.getByText('qa-screenshot.png').waitFor();
    const runs = page.getByTestId('test-run');
    check(await runs.count() === 2, `${label}: both results are shown`);
    const mine = runs.filter({ hasText: 'Asha' });
    const theirs = runs.filter({ hasText: 'Ravi' });
    check((await theirs.getByTestId('test-evidence').innerText()).includes('340 KB · Ravi'), `${label}: a file is listed under its result, with its size and who added it`);
    check(await theirs.getByTestId('test-evidence-add').count() === 0 && await mine.getByTestId('test-evidence-add').count() === 1,
      `${label}: "Add evidence" only on the reader's own result`);

    // a type that is not evidence: refused before anything is sent
    const before = calls.length;
    await mine.getByTestId('test-evidence-file').setInputFiles({ name: 'tool.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
    await mine.getByRole('alert').waitFor();
    check(/screenshot/.test(await mine.getByRole('alert').innerText()) && calls.length === before, `${label}: a wrong type is refused before any upload`);
    // a page called .png: refused too
    await mine.getByTestId('test-evidence-file').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<html>') });
    await page.waitForFunction(() => /not a real PNG/.test(document.querySelector('[role="alert"]')?.textContent ?? ''));
    check(calls.length === before, `${label}: a file that is not what its name says is refused before any upload`);

    // a completion the server refuses: the upload is given up
    failComplete = 1;
    await mine.getByTestId('test-evidence-file').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction(() => /does not match its type/.test(document.querySelector('[role="alert"]')?.textContent ?? ''));
    check(calls.some(c => c.url === '/ai-studio/test-evidence/e1/abort'), `${label}: a refused file is given up`);

    // a log is not a file here (it is pasted into the result)
    await mine.getByTestId('test-evidence-file').setInputFiles({ name: 'unit-run.log', mimeType: 'text/plain', buffer: Buffer.from('ok - 1\n') });
    await page.waitForFunction(() => /Paste a log/.test(document.querySelector('[role="alert"]')?.textContent ?? ''));
    check(!calls.some(c => c.url === '/ai-studio/test-runs/r1/evidence' && c.body?.mimeType === 'text/plain'), `${label}: a text log is not uploaded`);

    // a PDF
    calls = [];
    await mine.getByTestId('test-evidence-file').setInputFiles({ name: 'login-fixed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    await mine.getByText('login-fixed.pdf').waitFor();
    const begin = calls.find(c => c.url === '/ai-studio/test-runs/r1/evidence');
    check(begin && JSON.stringify(begin.body) === JSON.stringify({ fileName: 'login-fixed.pdf', mimeType: 'application/pdf', sizeBytes: 15 }),
      `${label}: the upload is booked for the result in the address, with the name, type and size only`, begin);
    check(calls.some(c => c.url === '/upload/e1' && c.method === 'PUT' && c.type === 'application/pdf') && stored?.size === 15, `${label}: the file goes to its signed link with its type`);
    const order = calls.map(c => c.url);
    check(order.indexOf('/upload/e1') < order.indexOf('/ai-studio/test-evidence/e1/complete')
      && order.lastIndexOf(`/ai-studio/tasks/${T}/test-evidence`) > order.indexOf('/ai-studio/test-evidence/e1/complete'),
      `${label}: then completed, and the list read again`, order);
    check(await mine.getByRole('alert').count() === 0, `${label}: no error left`);

    // opening a file
    await theirs.getByRole('button', { name: 'Open qa-screenshot.png' }).click();
    await page.waitForFunction(() => window.opened.length === 1);
    check((await page.evaluate(() => window.opened[0])).endsWith('/signed/e0') && calls.some(c => c.url === '/ai-studio/test-evidence/e0/url?action=view'),
      `${label}: a file opens through its short-lived link`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${label}: nothing scrolls sideways`);
    await page.close();
  }

  // a database without the migration: the tests are shown, no evidence
  reset(); mode = 'old';
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.evaluate(() => window.mountTests());
  await page.getByTestId('task-tests').waitFor();
  await page.waitForTimeout(300);
  check(await page.getByTestId('test-run').count() === 2 && await page.getByTestId('test-evidence').count() === 0, 'before the migration: the results, and no evidence');
  check(errors.length === 0, 'no script errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO EVIDENCE BROWSER CHECKS PASSED ===`);
