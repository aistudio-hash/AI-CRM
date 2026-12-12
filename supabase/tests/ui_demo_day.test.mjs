// Browser test of the Business Associate's "Today's demos" (src/components/demo-pipeline/DemoDayPanel.tsx) at phone width, against a fake
// API in the page: "Running long?" with Hand over / I'll make it, Start, End with the outcome (authorised person for the incentive),
// Client didn't join, Hand back with a reason; one request per tap; nothing scrolls sideways at 390 px. The Google Meet buttons: before the start
// "Google Meet link available", Start Demo & Join (starts the demo and opens the Meet in a new tab), Join Google Meet; while running Rejoin
// Google Meet, Copy Link and End Demo; a demo without a link keeps a plain Start demo; a completed demo shows when it started and ended.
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
  { ...base0, id: 'pm', startsAt: later, status: 'SCHEDULED', canHandBack: true, client: { id: 'l4', name: 'D', company: 'Delta Tours' } },
  { ...base0, id: 'nolink', startsAt: now2, status: 'SCHEDULED', canStart: true, meetingLink: null, client: { id: 'l5', name: 'E', company: 'Epsilon Cafe' } },
  { ...base0, id: 'done', startsAt: past, status: 'COMPLETED', startedAt: past, endedAt: new Date(Date.now() - 10 * 60000).toISOString(), client: { id: 'l6', name: 'F', company: 'Zeta Jewels' } }
];
async function api(route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace('/api/v1', '');
  const body = req.postDataJSON?.() ?? null;
  if (req.method() !== 'GET') calls.push({ p, body });
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/demo-pipeline/day') return ok({ day: '2026-11-30', timezone: 'Asia/Kolkata', items });
  const m = p.match(/^\/demo-pipeline\/demos\/([a-z0-9]+)\/(.+)$/);
  if (m) {
    await new Promise(r => setTimeout(r, 120));
    const [, id, action] = m;
    const it = items.find(x => x.id === id);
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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('https://meet.google.com/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Meet</title>' }));
  const page = await ctx.newPage();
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
  // ---- the Google Meet buttons before the start
  const late = page.getByTestId('demo-late');
  check(await late.getByText('Google Meet link available').isVisible(), 'a demo with its link says "Google Meet link available"');
  check(await late.getByRole('link', { name: 'Join Google Meet' }).getAttribute('href') === 'https://meet.google.com/abc', 'Join Google Meet opens the demo\'s own link');
  check(await late.getByRole('button', { name: "Client didn't join" }).isVisible(), "Client didn't join is offered from the start time");
  const startJoin = late.getByRole('link', { name: 'Start Demo & Join' });
  check(await startJoin.getAttribute('href') === 'https://meet.google.com/abc' && await startJoin.getAttribute('target') === '_blank', 'Start Demo & Join is a link to the Meet in a new tab (no popup blocker)');
  check(!(await late.getByRole('button', { name: 'Start demo', exact: true }).count()), 'no separate plain Start demo when the link is there');
  const popup = page.waitForEvent('popup');
  await startJoin.click();
  const meet = await popup;
  check(meet.url().startsWith('https://meet.google.com/abc'), 'the Google Meet opens in a new tab', meet.url());
  await meet.close();
  await page.getByText('Demo started.').waitFor();
  check(calls.filter(c => c.p === '/demo-pipeline/demos/late/start').length === 1, 'Start Demo & Join starts the demo once');
  // ---- while it runs
  await late.getByText('Running').waitFor();
  check(await late.getByRole('link', { name: 'Rejoin Google Meet' }).getAttribute('href') === 'https://meet.google.com/abc', 'Rejoin Google Meet while running');
  check(!(await late.getByRole('link', { name: 'Start Demo & Join' }).count()) && !(await late.getByRole('link', { name: 'Join Google Meet', exact: true }).count()), 'no Start / Join once running');
  await late.getByRole('button', { name: 'Copy Link' }).click();
  await late.getByText('Copied').waitFor();
  check(await page.evaluate(() => navigator.clipboard.readText()) === 'https://meet.google.com/abc', 'Copy Link copies the Meet link');
  check(await late.getByRole('button', { name: 'End Demo' }).isVisible(), 'End Demo while running');
  // ---- no link yet: the plain Start stays, and it says so
  const nolink = page.getByTestId('demo-nolink');
  check(await nolink.getByText('No Google Meet link yet').isVisible(), 'a demo without a link says so');
  check(await nolink.getByRole('button', { name: 'Start demo', exact: true }).isVisible() && !(await nolink.getByRole('link', { name: /Join/ }).count()), 'without a link: plain Start demo, no Join');
  // ---- completed
  const done = page.getByTestId('demo-done');
  check(await done.getByText('Completed').first().isVisible() && await done.getByText(/Started .+ ended .+\(40 min\)/).isVisible(), 'a completed demo shows when it started and ended', await done.innerText());
  check(!(await done.getByRole('link', { name: /Join|Rejoin/ }).count()), 'a completed demo has no Join');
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
  check(await noSideways(page), 'still no sideways scroll');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL DEMO DAY BROWSER TESTS PASSED (${passed}) ===`);
