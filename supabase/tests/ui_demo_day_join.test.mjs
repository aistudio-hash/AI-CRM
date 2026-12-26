// Browser test of the Business Associate's "Today's demos" joining flow (src/components/demo-pipeline/DemoDayPanel.tsx), against a fake API:
//   before the start   "Google Meet link available", Start Demo & Join, Join Google Meet, Copy Link, Client didn't join
//   Start Demo & Join  the demo becomes Running AND the real Meet link opens in a new tab (and only then; a refused start opens nothing)
//   running            Running, Rejoin Google Meet, Copy Link, End Demo
//   completed          Completed and the meeting's details
//   no link yet        "Meet link pending"; a failed Google sync is an error, not an endless "pending"; no Google connected says so; in person has none
//   a link that is not https is never made clickable.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo day join browser test did not run'); process.exit(0); }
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

const LINK = 'https://meet.google.com/abc-defg-hij';
const calls = [];
const common = { contactId: 'c', title: 'Demo', serviceCode: 'STARTER', service: 'Starter package', language: 'en', clientTimezone: 'Asia/Kolkata', clientLocalStart: 'x',
  businessAssociate: { id: 'ba', name: 'Bina' }, interpreter: null, bookedBy: { id: 'tc', name: 'Tara' }, startedAt: null, endedAt: null, noShow: null,
  createdAt: '2026-12-01T00:00:00Z', authorisedPersonAttended: false, overrunAnswer: null, handedBackFrom: null, next: null, canHandBack: false, overrunPrompted: false,
  running: false, canStart: false, mode: 'ONLINE', meetSync: 'SYNCED', meetingLink: LINK };
const startedAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
const minsFromNow = (m) => new Date(Date.now() + m * 60000).toISOString();
const client = (id, company) => ({ id, name: company, company });
const fresh = () => [
  { ...common, id: 'ready', status: 'SCHEDULED', startsAt: startedAgo(2), endsAt: minsFromNow(43), canStart: true, client: client('l1', 'Ready Traders') },
  { ...common, id: 'refuse', status: 'SCHEDULED', startsAt: startedAgo(1), endsAt: minsFromNow(44), canStart: true, client: client('l2', 'Refused Foods') },
  { ...common, id: 'run', status: 'SCHEDULED', startsAt: startedAgo(20), endsAt: minsFromNow(25), running: true, startedAt: startedAgo(19), client: client('l3', 'Running Silks') },
  { ...common, id: 'done', status: 'COMPLETED', startsAt: startedAgo(120), endsAt: startedAgo(75), startedAt: startedAgo(119), endedAt: startedAgo(78), client: client('l4', 'Done Tours') },
  { ...common, id: 'pend', status: 'SCHEDULED', startsAt: minsFromNow(60), endsAt: minsFromNow(105), meetingLink: null, meetSync: 'PENDING', client: client('l5', 'Pending Pharma') },
  { ...common, id: 'fail', status: 'SCHEDULED', startsAt: minsFromNow(90), endsAt: minsFromNow(135), meetingLink: null, meetSync: 'FAILED', client: client('l6', 'Failed Fabrics') },
  { ...common, id: 'nogoogle', status: 'SCHEDULED', startsAt: minsFromNow(120), endsAt: minsFromNow(165), meetingLink: null, meetSync: 'NOT_CONNECTED', client: client('l7', 'Unconnected Inc') },
  { ...common, id: 'office', status: 'SCHEDULED', startsAt: minsFromNow(150), endsAt: minsFromNow(195), mode: 'IN_PERSON', meetingLink: null, meetSync: 'SKIPPED', client: client('l8', 'Office Co') },
  { ...common, id: 'evil', status: 'SCHEDULED', startsAt: minsFromNow(180), endsAt: minsFromNow(225), meetingLink: 'javascript:alert(1)', client: client('l9', 'Evil Ltd') }
];
let items = fresh();
let failStart = new Set(['refuse']);
async function api(route) {
  const req = route.request();
  const p = new URL(req.url()).pathname.replace('/api/v1', '');
  if (req.method() !== 'GET') calls.push({ p, body: req.postDataJSON?.() ?? null });
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/demo-pipeline/day') return ok({ day: '2026-12-12', timezone: 'Asia/Kolkata', items });
  const m = p.match(/^\/demo-pipeline\/demos\/([a-z]+)\/(start|end)$/);
  if (m) {
    await new Promise(r => setTimeout(r, 150));
    const it = items.find(x => x.id === m[1]);
    if (m[2] === 'start') {
      if (failStart.has(it.id)) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'CONFLICT', message: 'This demo is cancelled.' } }) });
      Object.assign(it, { running: true, canStart: false, startedAt: new Date().toISOString() });
      return ok(it);
    }
    Object.assign(it, { running: false, status: 'COMPLETED', endedAt: new Date().toISOString() });
    return ok(it);
  }
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `unexpected ${p}` } }) });
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  // the real Google Meet is not reachable from the test: what matters is that a new tab is sent to exactly this address
  const meetHits = [];
  await context.route('https://meet.google.com/**', r => { meetHits.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Meet</title>meet' }); });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/v1/**', api);
  await page.goto(base);
  await page.evaluate(() => window.mount());
  const card = id => page.getByTestId(`demo-${id}`);
  await card('ready').waitFor();

  // ---- before the start
  const ready = card('ready');
  check(await ready.getByText('Google Meet link available').isVisible(), 'before the start: "Google Meet link available"');
  for (const name of ['Start Demo & Join', 'Join Google Meet', 'Copy Link', "Client didn't join"]) {
    check(await ready.getByRole(name === 'Join Google Meet' ? 'link' : 'button', { name }).first().isVisible(), `before the start: ${name}`);
  }
  check(await ready.getByRole('link', { name: 'Join Google Meet' }).getAttribute('href') === LINK, 'Join Google Meet points at the demo\'s own Meet link');

  // ---- Start Demo & Join: Running + the Meet opens in a new tab
  const [popup] = await Promise.all([context.waitForEvent('page'), ready.getByRole('button', { name: 'Start Demo & Join' }).click()]);
  await popup.waitForURL(LINK);
  check(popup.url() === LINK, 'Start Demo & Join opens the real Meet link in a new tab', popup.url());
  check(await popup.evaluate(() => window.opener === null), 'the new tab cannot reach back into the CRM (no opener)');
  await ready.getByText('Running', { exact: true }).waitFor();
  check(calls.filter(c => c.p === '/demo-pipeline/demos/ready/start').length === 1, 'the demo was started once');
  check(meetHits.length === 1 && meetHits[0] === LINK, 'exactly one visit to the Meet link', meetHits);
  for (const name of ['Rejoin Google Meet', 'Copy Link', 'End Demo']) {
    check(await ready.getByRole(name === 'Rejoin Google Meet' ? 'link' : 'button', { name }).first().isVisible(), `while running: ${name}`);
  }
  check(await ready.getByRole('button', { name: 'Start Demo & Join' }).count() === 0, 'while running: no Start Demo & Join any more');
  await popup.close();

  // ---- a refused start opens nothing and does not say Running
  const before = context.pages().length;
  await card('refuse').getByRole('button', { name: 'Start Demo & Join' }).click();
  await page.getByText('This demo is cancelled.').waitFor();
  await page.waitForTimeout(300);
  check(context.pages().length === before, 'a refused start leaves no extra tab open');
  check(await card('refuse').getByText('Running', { exact: true }).count() === 0, 'a refused start does not show Running');
  check(meetHits.length === 1, 'a refused start never visits the Meet link');

  // ---- a running demo: Copy Link, Rejoin, End
  await card('run').getByRole('button', { name: 'Copy Link' }).click();
  await card('run').getByText('Copied').waitFor();
  check(await page.evaluate(() => navigator.clipboard.readText()) === LINK, 'Copy Link copies the Meet link');
  const [again] = await Promise.all([context.waitForEvent('page'), card('run').getByRole('link', { name: 'Rejoin Google Meet' }).click()]);
  await again.waitForURL(LINK);
  check(again.url() === LINK, 'Rejoin Google Meet opens the link in a new tab (the demo is not started again)');
  check(!calls.some(c => c.p === '/demo-pipeline/demos/run/start'), 'Rejoin does not start the demo again');
  await again.close();

  // ---- completed: the status and the meeting's details
  const done = card('done');
  check(await done.getByText('Completed', { exact: true }).isVisible(), 'completed: the status');
  check(await done.getByText('Meeting details').isVisible() && (await done.textContent()).includes('meet.google.com/abc-defg-hij'), 'completed: the meeting details with the Meet link');
  check(await done.getByRole('button', { name: /Start Demo/ }).count() === 0 && await done.getByRole('button', { name: 'End Demo' }).count() === 0, 'completed: nothing to start or end');

  // ---- no link yet, and why
  check(await card('pend').getByText('Meet link pending').isVisible() && await card('pend').getByRole('link', { name: /Join Google Meet/ }).count() === 0, 'no link yet: "Meet link pending", nothing to join');
  check(await card('fail').getByRole('alert').filter({ hasText: 'Google could not create the Meet link' }).isVisible(), 'a failed Google sync is shown as an error, not as pending');
  check(await card('nogoogle').getByText(/connect your Google Calendar/i).isVisible(), 'Google not connected: says so');
  check(await card('office').getByText('In person').isVisible() && await card('office').getByText(/Meet link/).count() === 0, 'in person: no Meet link at all');

  // ---- never a clickable link that is not https
  check(await card('evil').locator('a[href^="javascript:"]').count() === 0, 'a link that is not https is never clickable');
  check(await card('evil').getByText('Meet link pending').isVisible(), 'a link that is not https counts as no link yet');
  check(errors.length === 0, 'no page errors', errors);

  // ---- 20270621000100: the Business Associate opens the Meet as the Google account the event is on (its host), and is told when someone
  // else hosts it. The copied link stays the plain one (it is the client's).
  const EMAIL = 'bina.ba@example.com';
  const HOSTED = `${LINK}?authuser=${encodeURIComponent(EMAIL)}`;
  items = [
    { ...common, id: 'own', status: 'SCHEDULED', startsAt: startedAgo(2), endsAt: minsFromNow(43), canStart: true, meetHost: 'PRESENTER', client: client('m1', 'Own Host Co') },
    { ...common, id: 'other', status: 'SCHEDULED', startsAt: minsFromNow(60), endsAt: minsFromNow(105), meetHost: 'OTHER', meetingLink: 'https://meet.google.com/old-tele-call', client: client('m2', 'Other Host Co') }
  ];
  failStart = new Set();
  const page2 = await context.newPage();
  page2.on('pageerror', e => errors.push(String(e)));
  let googleStatus = { configured: true, connected: true, status: 'CONNECTED', googleEmail: EMAIL, connectedAt: '2026-12-01T00:00:00Z', lastError: null };
  await page2.route('**/api/v1/**', route => new URL(route.request().url()).pathname === '/api/v1/meetings/google'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: googleStatus }) }) : api(route));
  await page2.goto(base);
  await page2.evaluate(() => window.mount());
  const own = page2.getByTestId('demo-own');
  await own.getByText(`it opens as ${EMAIL}`).waitFor();
  check(await own.getByText(`You host this Meet: it opens as ${EMAIL}.`).isVisible(), 'the BA is told they host the Meet, and with which Google account');
  check(await own.getByRole('link', { name: 'Join Google Meet' }).getAttribute('href') === HOSTED, 'Join Google Meet opens the Meet as the connected Google account (authuser)');
  await own.getByRole('button', { name: 'Copy Link' }).click();
  await own.getByText('Copied').waitFor();
  check(await page2.evaluate(() => navigator.clipboard.readText()) === LINK, 'Copy Link still copies the plain link (for the client)');
  const [hostTab] = await Promise.all([context.waitForEvent('page'), own.getByRole('button', { name: 'Start Demo & Join' }).click()]);
  await hostTab.waitForURL(HOSTED);
  check(hostTab.url() === HOSTED, 'Start Demo & Join opens the Meet as the connected Google account', hostTab.url());
  await hostTab.close();
  const other = page2.getByTestId('demo-other');
  check(await other.getByText(/another person's Google Calendar, so Google would ask you to wait for the host\. It is being moved to your calendar/).isVisible(),
    'a Meet hosted by someone else says so, and that it is being moved to the BA\'s calendar');
  await page2.close();

  googleStatus = { configured: true, connected: false, status: 'NOT_CONNECTED', googleEmail: null, connectedAt: null, lastError: null };
  const page3 = await context.newPage();
  page3.on('pageerror', e => errors.push(String(e)));
  await page3.route('**/api/v1/**', route => new URL(route.request().url()).pathname === '/api/v1/meetings/google'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: googleStatus }) }) : api(route));
  await page3.goto(base);
  await page3.evaluate(() => window.mount());
  await page3.getByTestId('demo-other').waitFor();
  check(await page3.getByTestId('demo-other').getByRole('button', { name: /Google will ask you to wait for the host\. Connect your Google Calendar/ }).isVisible(),
    'without Google connected: a clear warning with a way to connect');
  check(await page3.getByTestId('demo-own').getByRole('link', { name: 'Join Google Meet' }).getAttribute('href') === LINK, 'without Google connected the link is left as it is');
  check(errors.length === 0, 'no page errors on the host checks', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL DEMO DAY JOIN BROWSER TESTS PASSED (${passed}) ===`);
