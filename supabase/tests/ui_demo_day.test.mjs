// Browser test of the Business Associate's "Today's demos" (src/components/demo-pipeline/DemoDayPanel.tsx) at phone width, against a fake
// API in the page: "Running long?" with Hand over / I'll make it, Start, End with the outcome (authorised person for the incentive),
// Client didn't join, Hand back with a reason; one request per tap; nothing scrolls sideways at 390 px.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo day browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/demo_day_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

// ---- the fake API
const calls = [];
const base0 = { contactId: 'c', title: 'Demo', endsAt: '2026-11-30T12:00:00Z', serviceCode: 'STARTER', service: 'Starter package', language: 'ta', clientTimezone: 'Asia/Dubai',
  clientLocalStart: 'x', businessAssociate: { id: 'ba', name: 'Bina' }, interpreter: null, bookedBy: { id: 'tc', name: 'Tara' }, meetingLink: 'https://meet.google.com/abc', startedAt: null, endedAt: null,
  noShow: null, createdAt: '2026-11-30T00:00:00Z', authorisedPersonAttended: false, overrunAnswer: null, handedBackFrom: null, next: null, canStart: false, canHandBack: false, running: false, overrunPrompted: false };
const past = new Date(Date.now() - 50 * 60000).toISOString(), soon = new Date(Date.now() + 8 * 60000).toISOString(), now2 = new Date(Date.now() - 2 * 60000).toISOString(), later = new Date(Date.now() + 3 * 3600000).toISOString();
let items = [
  { ...base0, id: 'run', startsAt: past, status: 'SCHEDULED', running: true, overrunPrompted: true, startedAt: past, next: { id: 'nxt', title: 'Next', startsAt: soon }, client: { id: 'l1', name: 'A', company: 'Alpha Traders' }, interpreter: { id: 'tc', name: 'Tara' } },
  { ...base0, id: 'nxt', startsAt: soon, status: 'SCHEDULED', canStart: true, canHandBack: true, client: { id: 'l2', name: 'B', company: 'Beta Foods' } },
  { ...base0, id: 'late', startsAt: now2, status: 'SCHEDULED', canStart: true, client: { id: 'l3', name: 'C', company: 'Gamma Silks' } },
  { ...base0, id: 'pm', startsAt: later, status: 'SCHEDULED', canHandBack: true, client: { id: 'l4', name: 'D', company: 'Delta Tours' } }
];
const nextDay = new Date(Date.now() + 2 * 86400000).toISOString();
const upcoming = [{ ...base0, id: 'soonday', startsAt: nextDay, status: 'SCHEDULED', canStart: true, canHandBack: true, client: { id: 'l5', name: 'E', company: 'Epsilon Labs' } }];
async function api(route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace('/api/v1', '');
  const body = req.postDataJSON?.() ?? null;
  if (req.method() !== 'GET') calls.push({ p, body });
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/demo-pipeline/day') return ok({ day: '2026-11-30', timezone: 'Asia/Kolkata', items, upcoming });
  const m = p.match(/^\/demo-pipeline\/demos\/([a-z0-9]+)\/(.+)$/);
  if (m) {
    await new Promise(r => setTimeout(r, 120));
    const [, id, action] = m;
    const it = [...items, ...upcoming].find(x => x.id === id);
    if (action === 'running-long') { it.overrunAnswer = body.answer; if (body.answer === 'HAND_OVER') items = items.filter(x => x.id !== 'nxt'); return ok({ ...it, nextHandedTo: body.answer === 'HAND_OVER' ? 'Asha' : null, lateNotice: false }); }
    if (action === 'start') { Object.assign(it, { running: true, canStart: false, canHandBack: false, startedAt: new Date().toISOString() }); return ok(it); }
    if (action === 'end') { Object.assign(it, { running: false, status: body.completed ? 'COMPLETED' : 'CANCELLED', endedAt: new Date().toISOString() }); return ok(it); }
    if (action === 'client-no-show') { Object.assign(it, { noShow: 'CLIENT', status: 'CANCELLED', canStart: false }); return ok(it); }
    if (action === 'hand-back') { items = items.filter(x => x.id !== id); return ok({ ...it, businessAssociate: { id: 'b2', name: 'Asha' } }); }
  }
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `unexpected ${p}` } }) });
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const noSideways = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(() => window.mount());
  await page.getByText('Alpha Traders', { exact: false }).first().waitFor();
  check(await page.getByRole('alert').filter({ hasText: 'Running long?' }).isVisible(), 'a demo running into the next one asks "Running long?"');
  check(await page.getByText(/Tara interprets/).isVisible(), 'the interpreter is shown');
  check(await noSideways(page), 'nothing scrolls sideways at 390 px');
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Hand over the next demo'); b.click(); b.click(); });
  await page.getByText('Your next demo now goes to Asha.').waitFor();
  check(calls.filter(c => c.p.endsWith('/running-long')).length === 1 && calls[0].body.answer === 'HAND_OVER', '"Hand over" sends one answer');
  check(!(await page.getByText('Beta Foods').count()), 'the handed-over demo leaves the day');
  await page.getByTestId('demo-late').getByRole('button', { name: 'Start demo' }).click();
  await page.getByText('Demo started.').waitFor();
  check(calls.some(c => c.p === '/demo-pipeline/demos/late/start'), 'Start demo');
  await page.getByTestId('demo-run').getByRole('button', { name: 'End demo' }).click();
  await page.getByLabel(/authorised person attended/).check();
  await page.getByLabel('Feedback').fill('Liked the catalogue');
  await page.getByRole('button', { name: 'End demo', exact: true }).last().click();
  await page.getByText('Demo completed.').waitFor();
  const end = calls.find(c => c.p === '/demo-pipeline/demos/run/end');
  check(end && end.body.completed === true && end.body.authorisedPersonAttended === true && end.body.feedback === 'Liked the catalogue', 'End demo sends the outcome and the authorised person', end);
  await page.getByTestId('demo-pm').getByRole('button', { name: 'Hand back' }).click();
  await page.getByLabel('Reason').fill('Doctor');
  await page.getByRole('button', { name: 'Hand back', exact: true }).last().click();
  await page.getByText('Handed over to Asha.').waitFor();
  check(calls.find(c => c.p === '/demo-pipeline/demos/pm/hand-back')?.body.reason === 'Doctor', 'Hand back with the reason; the new BA is named');
  // the coming days (20270622000100): Start asks first, then End
  const far = page.getByTestId('demo-upcoming').getByTestId('demo-soonday');
  check(await far.getByRole('button', { name: /Start demo/i }).isVisible(), 'a demo of a coming day has Start Demo');
  await far.getByRole('button', { name: /Start demo/i }).click();
  await page.getByText('Start this demo now?').waitFor();
  await page.getByRole('button', { name: 'Not yet' }).click();
  check(!calls.some(c => c.p.endsWith('/soonday/start')), 'starting long before the time asks first: "Not yet" starts nothing');
  await far.getByRole('button', { name: /Start demo/i }).click();
  await page.getByRole('button', { name: 'Start now' }).click();
  await far.getByRole('button', { name: 'End demo' }).waitFor();
  check(calls.filter(c => c.p.endsWith('/soonday/start')).length === 1, 'and "Start now" starts it once; End Demo appears');
  check(await noSideways(page), 'still no sideways scroll');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL DEMO DAY BROWSER TESTS PASSED (${passed}) ===`);
