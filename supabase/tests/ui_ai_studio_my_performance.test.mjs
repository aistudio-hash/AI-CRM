// Browser test of My Performance in AI Studio, Phase 8c (20270415002500, D12): a Team Member reads their approved records (score, rating,
// remarks, figures), acknowledges one, asks for a correction with remarks (checked before sending; the version is sent), sees their answer
// and a record changed after it; nothing yet, before the migration (null), the server's refusal and an error are each said. The API is a
// fake: whose records are shown and who may answer is decided by the database (ai_studio_my_performance_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio My Performance browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_my_performance_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `abababab-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rec = (n, start, end, extra = {}) => ({ id: id(n), version: 1, periodStart: start, periodEnd: end, score: 78.5, rating: 4, remarks: 'Good month.', reviewedByName: 'AI Lead One',
  reviewedAt: '2026-11-03T06:00:00Z', parts: [{ key: 'completion', label: 'Task completion', weight: 35, value: 80 }, { key: 'consistency', label: 'Reporting consistency', weight: 15, value: null }],
  tasks: { total: 5, completed: 4 }, reports: { submitted: 20, approved: 18 }, answer: null, earlierAnswers: 0, ...extra });
let records = [];
let mode = 'ok';
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const p = new URL(req.url, 'http://x').pathname.replace('/api/v1', '');
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  calls.push({ method: req.method, path: p, body });
  if (p === '/ai-studio/my-performance' && req.method === 'GET') {
    if (mode === 'off') return send(200, { success: true, data: null });
    if (mode === 'error') return send(500, { success: false, error: { code: 'INTERNAL', message: 'Your records could not be loaded. Try again.' } });
    return send(200, { success: true, data: { records } });
  }
  const m = p.match(/^\/ai-studio\/my-performance\/([^/]+)\/answer$/);
  if (m && req.method === 'POST') {
    if (mode === 'stale') return send(409, { success: false, error: { code: 'CONFLICT', message: 'The record was changed since you read it. Reload it and read it again.' } });
    const r = records.find(x => x.id === m[1]);
    r.answer = { decision: body.decision, remarks: body.remarks ?? null, at: '2026-12-06T06:00:00Z' };
    return send(200, { success: true, data: { recordId: r.id, version: r.version, ...r.answer, duplicate: false } });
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
const answers = () => calls.filter(c => c.method === 'POST');
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async () => { await page.goto(origin); await page.evaluate(() => window.mountMine()); };
    const card = i => page.getByTestId('my-performance-record').nth(i);

    // two approved records
    mode = 'ok'; calls.length = 0;
    records = [rec(1, '2026-10-01', '2026-10-31'), rec(2, '2026-09-01', '2026-09-30', { score: 70, rating: 3, remarks: 'Steady.' })];
    await mount();
    await card(1).waitFor();
    const first = await card(0).innerText();
    check(/01 Oct 2026 to 31 Oct 2026/.test(first) && /78\.5/.test(first) && /4 of 5 · Exceeds expectations/.test(first) && /Good month\./.test(first) && /AI Lead One/.test(first),
      `${label}: the period, the score, the rating, the remarks and the reviewer`, first);
    check(/Task completion \(35\): 80/.test(first) && /Reporting consistency \(15\): no data/.test(first) && /Waiting for your answer\./.test(first),
      `${label}: the figures ("no data", not zero) and that an answer is waiting`, first);

    // acknowledge the first
    await card(0).getByTestId('my-performance-ack').click();
    await page.waitForFunction(() => /You acknowledged it/.test(document.querySelector('[data-testid=my-performance-record]')?.textContent ?? ''));
    check(JSON.stringify(answers()[0].body) === JSON.stringify({ decision: 'ACKNOWLEDGED', remarks: null, version: 1 }), `${label}: acknowledged, with the version read`, answers()[0].body);
    check(await card(0).getByTestId('my-performance-ack').count() === 0, `${label}: answered once: the buttons go`);

    // ask for a correction on the second: checked before sending
    await card(1).getByTestId('my-performance-ask').click();
    await card(1).getByLabel(/What should be corrected/).fill('short');
    await card(1).getByTestId('my-performance-send').click();
    await card(1).getByText('Say what should be corrected (10 to 2000 characters).').waitFor();
    check(answers().length === 1, `${label}: too short a request is said, and nothing is sent`);
    await card(1).getByLabel(/What should be corrected/).fill('  Two tasks were moved to me late.  ');
    await card(1).getByTestId('my-performance-send').click();
    await page.waitForFunction(() => /You asked for a correction/.test(document.querySelectorAll('[data-testid=my-performance-record]')[1]?.textContent ?? ''));
    check(answers()[1].body.decision === 'CORRECTION_REQUESTED' && answers()[1].body.remarks === 'Two tasks were moved to me late.', `${label}: the request, trimmed`, answers()[1].body);
    check(/Your remarks: Two tasks were moved to me late\./.test(await card(1).innerText()), `${label}: the member's own remarks are shown`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);

    // a record changed after the answer; a refusal from the server
    records = [rec(3, '2026-08-01', '2026-08-31', { version: 2, earlierAnswers: 1 })];
    mode = 'stale';
    await mount();
    await card(0).waitFor();
    check(/Your reviewer changed this record after your answer/.test(await card(0).innerText()), `${label}: changed after the answer: asked again`);
    await card(0).getByTestId('my-performance-ack').click();
    await page.getByText('The record was changed since you read it. Reload it and read it again.').waitFor();
    check(answers().at(-1).body.version === 2, `${label}: the server's refusal is shown; the version read was sent`);

    // nothing yet, before the migration, an error
    mode = 'ok'; records = [];
    await mount();
    await page.getByTestId('my-performance-empty').waitFor();
    check(true, `${label}: no approved record yet says so`);
    mode = 'off';
    await mount();
    await page.getByTestId('my-performance-off').waitFor();
    check(true, `${label}: before the migration: not switched on yet`);
    mode = 'error';
    await mount();
    await page.getByRole('alert').filter({ hasText: 'could not be loaded' }).waitFor();
    mode = 'ok';
    await page.getByRole('button', { name: /try again|retry/i }).click();
    await page.getByTestId('my-performance-empty').waitFor();
    check(true, `${label}: an error offers a retry that works`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO MY PERFORMANCE BROWSER CHECKS PASSED ===`);
