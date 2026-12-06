// Browser test of cancelling a task in AI Studio, Phase 8a (20270414002300, D14): the reason is checked before asking; the request carries
// the reason, the task's version and one request key that a retry reuses; the server's refusal is shown as it is; the banner of a cancelled
// task says when, by whom and why; Restore is offered only when the database says so, and sends the optional note. The API is a fake: who may
// cancel or restore, and when, is decided by the database (ai_studio_cancelled_tasks_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio cancel task browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_cancel_task_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const TASK_ID = 'eeeeeeee-0000-4000-8000-000000000001';
const task = (extra = {}) => ({ id: TASK_ID, title: 'Export the leads', status: 'IN_PROGRESS', devStage: 'IN_DEVELOPMENT', version: 7, assigneeName: 'Asha Member',
  canCancel: true, canRestore: false, cancelled: null, history: [], ...extra });
let mode = 'ok';
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const p = new URL(req.url, 'http://x').pathname.replace('/api/v1', '');
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  calls.push({ method: req.method, path: p, body });
  if (req.method === 'POST' && p === `/ai-studio/tasks/${TASK_ID}/cancel`) {
    if (mode === 'conflict') return send(409, { success: false, error: { code: 'CONFLICT', message: 'This task has 1 open subtask. Complete or cancel them first.' } });
    if (mode === 'lost') { mode = 'ok'; return send(500, { success: false, error: { code: 'INTERNAL', message: 'The server did not answer. Try again.' } }); }
    return send(200, { success: true, data: { ...task(), status: 'CANCELLED', devStage: 'CANCELLED' } });
  }
  if (req.method === 'POST' && p === `/ai-studio/tasks/${TASK_ID}/restore`) {
    return send(200, { success: true, data: { ...task(), title: 'Export the leads' } });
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
const posts = what => calls.filter(c => c.method === 'POST' && c.path.endsWith(`/${what}`));
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (fn, t) => { await page.goto(origin); await page.evaluate(([f, x]) => window[f](x), [fn, t]); };
    const reason = () => page.getByLabel(/Why is it cancelled/);
    const submit = () => page.getByTestId('cancel-task-submit');

    // the reason is checked before asking
    mode = 'ok'; calls.length = 0;
    await mount('mountCancel', task());
    await page.getByTestId('cancel-task-form').waitFor();
    check(/Asha Member is told/.test(await page.getByTestId('cancel-task-form').innerText()), `${label}: the form says who is told and that the history stays`);
    await submit().click();
    await page.getByText('Say why the task is cancelled (3 to 1000 characters).').waitFor();
    await reason().fill('  no ');
    await submit().click();
    check(posts('cancel').length === 0, `${label}: an empty or too short reason is said, and nothing is sent`);

    // a refusal from the database is shown as it is
    mode = 'conflict';
    await reason().fill('The client dropped the export.');
    await submit().click();
    await page.getByText('This task has 1 open subtask. Complete or cancel them first.').waitFor();
    check(await page.evaluate(() => window.done ?? 0) === 0 && await submit().isEnabled(), `${label}: a refusal is shown; the form stays to try again`);

    // a lost answer: the retry carries the same request key
    mode = 'lost';
    await submit().click();
    await page.getByText('The server did not answer. Try again.').waitFor();
    await submit().click();
    await page.waitForFunction(() => (window.done ?? 0) === 1);
    const sent = posts('cancel').map(c => c.body);
    check(sent.length === 3 && sent.every(b => b.reason === 'The client dropped the export.' && b.expectedVersion === 7)
      && sent[1].clientRequestId === sent[2].clientRequestId && /^[A-Za-z0-9_-]{8,80}$/.test(sent[2].clientRequestId),
      `${label}: the reason (trimmed), the version and one request key for the retries`, sent);
    check(Object.keys(sent[2]).sort().join() === 'clientRequestId,expectedVersion,reason', `${label}: nothing else is sent (no role, no id in the body)`, sent[2]);
    await page.goto(origin);
    await page.evaluate(t => window.mountCancel(t), task());
    await page.getByRole('button', { name: 'Keep the task' }).click();
    check(await page.evaluate(() => window.kept ?? 0) === 1, `${label}: "Keep the task" closes the form`);

    // the banner of a cancelled task
    const cancelled = task({ status: 'CANCELLED', devStage: 'CANCELLED', canCancel: false, canRestore: true,
      cancelled: { at: '2026-12-05T06:30:00Z', reason: 'The client dropped the export.', byName: 'AI Lead One' } });
    calls.length = 0;
    await mount('mountBanner', cancelled);
    await page.getByTestId('task-cancelled').waitFor();
    const banner = await page.getByTestId('task-cancelled').innerText();
    check(/Cancelled on 0?5 Dec 2026, 12:00 pm by AI Lead One/i.test(banner) && /The client dropped the export\./.test(banner) && /until it is restored/.test(banner),
      `${label}: when, by whom and why, and that it cannot be changed`, banner);
    await page.getByTestId('task-restore').click();
    await page.getByLabel(/Note/).fill('The client wants it after all.');
    await page.getByTestId('restore-task-submit').click();
    await page.waitForFunction(() => (window.done ?? 0) >= 1);
    const restore = posts('restore').map(c => c.body);
    check(restore.length === 1 && restore[0].note === 'The client wants it after all.' && restore[0].expectedVersion === 7, `${label}: Restore sends the note and the version`, restore);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

    // somebody who may not restore it reads the banner without the button
    await mount('mountBanner', { ...cancelled, canRestore: false, cancelled: { ...cancelled.cancelled, byName: null } });
    await page.getByTestId('task-cancelled').waitFor();
    check(await page.getByTestId('task-restore').count() === 0 && !/ by /.test(await page.getByTestId('task-cancelled').locator('p').first().innerText()),
      `${label}: no Restore without the right; no name when the canceller is unknown`);
    // a task that is not cancelled shows no banner
    await mount('mountBanner', task());
    await page.waitForTimeout(50);
    check(await page.getByTestId('task-cancelled').count() === 0, `${label}: no banner for a task that is not cancelled`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO CANCEL TASK BROWSER CHECKS PASSED ===`);
