// Browser test of the handover in AI Studio, Phase 10a (20270415002800, plan §25): the prompt is made from the task in the browser, is editable and
// copied, and asks nothing of the server; the handover is checked before asking, sends only what was written and one request key that a retry
// reuses, and shows the server's refusal as it is; the history shows a handover's fields. The API is a fake: who may leave a handover is decided
// by the database (ai_studio_handover_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio handover browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_handover_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const TASK_ID = 'eeeeeeee-0000-4000-8000-000000000010';
const task = (extra = {}) => ({ id: TASK_ID, projectId: 'p1', projectName: 'CRM', title: 'Export the leads', description: 'Export the lead list as CSV.', priority: 'HIGH',
  status: 'IN_PROGRESS', progress: 30, dueDate: '2026-12-10', taskKey: 'CRM-0142', taskType: 'FEATURE', devStage: 'IN_DEVELOPMENT', version: 3,
  acceptanceCriteria: [{ text: 'A CSV with every visible column' }], tech: { branch: 'feature/export' }, checklist: [], blockers: [], people: [],
  canWorkOn: true, history: [], ...extra });
let mode = 'ok';
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const p = new URL(req.url, 'http://x').pathname.replace('/api/v1', '');
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  calls.push({ method: req.method, path: p, body });
  if (req.method === 'POST' && p === `/ai-studio/tasks/${TASK_ID}/handover`) {
    if (mode === 'forbidden') return send(403, { success: false, error: { code: 'FORBIDDEN', message: 'Only the people working on this task leave a handover on it.' } });
    if (mode === 'lost') { mode = 'ok'; return send(500, { success: false, error: { code: 'INTERNAL', message: 'The server did not answer. Try again.' } }); }
    return send(200, { success: true, data: { id: 'u1', duplicate: false } });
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
const posts = () => calls.filter(c => c.method === 'POST' && c.path.endsWith('/handover'));
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (fn, t) => { await page.goto(origin); await page.evaluate(([f, x]) => window[f](x), [fn, t]); };

    // shown only to the people working on an open task
    for (const t of [task({ canWorkOn: false }), task({ status: 'COMPLETED' }), task({ status: 'CANCELLED' })]) {
      await mount('mountHandover', t);
      await page.waitForTimeout(50);
      check(await page.getByTestId('task-handover').count() === 0, `${label}: nothing for someone not working on it, or a closed task (${t.status}, canWorkOn ${t.canWorkOn})`);
    }

    // the prompt: made here, editable, copied, reset
    calls.length = 0;
    await mount('mountHandover', task());
    await page.getByRole('button', { name: 'Prompt from this task' }).click();
    const box = page.getByLabel('Prompt for the AI agent');
    const text = await box.inputValue();
    check(text.startsWith('# Task CRM-0142 · Export the leads') && text.includes('1. A CSV with every visible column') && text.includes("CLAUDE.md and AGENTS.md"),
      `${label}: the prompt from the task, with the repository's rules`);
    check(await page.getByText(/nothing is sent to an AI service/).isVisible() && await page.getByText(/You stay responsible for what is merged/).isVisible(),
      `${label}: it says nothing is sent anywhere and who is responsible`);
    await box.fill('My own prompt');
    await page.getByRole('button', { name: 'Copy prompt' }).click();
    await page.getByText('Prompt copied').waitFor();
    check(await page.evaluate(() => navigator.clipboard.readText()) === 'My own prompt', `${label}: the edited prompt is copied`);
    await page.getByRole('button', { name: 'Reset' }).click();
    check((await box.inputValue()) === text, `${label}: reset to the task's prompt`);
    check(calls.length === 0, `${label}: no request for the prompt`);

    // the handover: checked here first
    await page.getByRole('button', { name: 'Leave a handover' }).click();
    check(await page.getByTestId('task-prompt').count() === 0, `${label}: one panel at a time`);
    await page.getByLabel('Summary of the session').fill('short');
    await page.getByRole('button', { name: 'Save handover' }).click();
    await page.getByText(/Write a summary of the session/).waitFor();
    check(posts().length === 0, `${label}: a summary too short is refused before asking`);
    await page.getByLabel('Summary of the session').fill('The export button is in place.');
    await page.getByRole('button', { name: 'Save handover' }).click();
    await page.getByText(/Write the exact next step/).waitFor();
    check(posts().length === 0, `${label}: the next step is required`);
    await page.getByLabel('The exact next step').fill('Finish the CSV escaping.');
    await page.getByLabel(/Links, one per line/).fill('javascript:alert(1)');
    await page.getByRole('button', { name: 'Save handover' }).click();
    await page.getByText(/Each link starts with http/).waitFor();
    check(posts().length === 0, `${label}: a link that is not http(s) is refused`);

    // sent; a lost answer is retried with the same key
    await page.getByLabel(/Links, one per line/).fill('https://example.com/pr/12\n');
    await page.getByLabel('Tests run and their results (optional)').fill('npm run typecheck: passed');
    await page.getByLabel('AI tool or agent used (optional)').fill('Claude Code');
    mode = 'lost';
    await page.getByRole('button', { name: 'Save handover' }).click();
    await page.getByText('The server did not answer. Try again.').waitFor();
    await page.getByRole('button', { name: 'Save handover' }).click();
    await page.getByText('Handover saved').waitFor();
    const sent = posts();
    check(sent.length === 2 && sent[0].body.clientRequestId && sent[0].body.clientRequestId === sent[1].body.clientRequestId, `${label}: a retry reuses the request key`);
    check(JSON.stringify(Object.keys(sent[1].body).sort()) === JSON.stringify(['agent', 'clientRequestId', 'links', 'nextStep', 'summary', 'tests'])
      && sent[1].body.links.length === 1 && sent[1].body.summary === 'The export button is in place.', `${label}: only the fields written are sent`, sent[1].body);
    check(await page.evaluate(() => window.changed) >= 1 && await page.getByTestId('task-handover-form').count() === 0, `${label}: the form closes and the task reloads`);

    // the server's refusal as it is
    mode = 'forbidden';
    await page.getByRole('button', { name: 'Leave a handover' }).click();
    await page.getByLabel('Summary of the session').fill('Another session summary.');
    await page.getByLabel('The exact next step').fill('Go on.');
    await page.getByRole('button', { name: 'Save handover' }).click();
    await page.getByText('Only the people working on this task leave a handover on it.').waitFor();
    check(await page.getByTestId('task-handover-form').count() === 1, `${label}: a refusal keeps the form open with the server's words`);
    mode = 'ok';

    // a handover in the history
    await mount('mountDetails', { summary: 'S', agent: 'Codex', done: 'Button', nextStep: 'Escape quotes', links: ['https://x.example/1'] });
    const dl = page.getByTestId('handover-details');
    await dl.waitFor();
    check((await dl.innerText()).replace(/\s+/g, ' ').trim() === 'AI tool or agent used Codex Done Button The exact next step Escape quotes Links https://x.example/1',
      `${label}: the history shows the handover's fields`, await dl.innerText());
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    check(width <= viewport.width, `${label}: nothing wider than the screen`, width);
    check(errors.length === 0, `${label}: no script error`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO HANDOVER BROWSER CHECKS PASSED ===`);
