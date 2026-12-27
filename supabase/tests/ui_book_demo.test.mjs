// Browser test of Book demo (src/components/demo-pipeline/BookDemo.tsx) and My Demos at phone width, against a fake API in the page: the
// client's time zone is guessed from the phone, the free times are shown in the client's time with "You interpret" when nobody speaks the
// language, a double tap books once (one request, one key), a time just taken shows fresh times, and nothing scrolls sideways at 390 px.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Book demo browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/book_demo_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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
let wide = false; // a whole day of times, from the morning to the night (20270627000100)
let taken = true; // the first booking attempt finds the time just taken
const slot = (h, interp) => ({ start: `2026-12-02T${h}:00:00.000Z`, end: `2026-12-02T${h}:45:00.000Z`, localStart: `2026-12-02T${h}:00`, localLabel: `Wed 02 Dec, ${h}:00`, needsInterpreter: interp });
const demo = { id: 'd-1', contactId: 'c-1', title: 'Demo', startsAt: '2026-12-02T06:00:00Z', endsAt: '2026-12-02T06:45:00Z', status: 'SCHEDULED', serviceCode: 'STARTER', service: 'Starter package',
  language: 'ta', clientTimezone: 'Asia/Dubai', clientLocalStart: 'Wed 02 Dec 2026, 10:00 AM', businessAssociate: { id: 'ba', name: 'Bina BA' }, interpreter: { id: 'tc', name: 'You' },
  bookedBy: { id: 'tc', name: 'Tara' }, client: { id: 'lead-1', name: 'Gupta', company: 'Gupta Sweets' }, meetingLink: null, startedAt: null, endedAt: null, noShow: null, createdAt: '2026-11-29T10:00:00Z' };
async function api(route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace('/api/v1', '');
  calls.push({ m: req.method(), p, q: Object.fromEntries(u.searchParams), body: req.postDataJSON?.() ?? null });
  const ok = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/demo-pipeline/leads/lead-1') return ok({ lead: { id: 'lead-1', name: 'Gupta', company: 'Gupta Sweets', phone: '+971 50 123 4567', language: null, country: null, timezone: null },
    services: ['STARTER'], products: [{ serviceCode: 'STARTER', name: 'Starter package', durationMinutes: 45, bufferMinutes: 15, configured: true }], existingBa: null, upcoming: [] });
  if (p === '/demo-pipeline/leads/lead-1/slots' && wide) return ok(u.searchParams.get('to')
    ? { slots: [], durationMinutes: 45, clientTimezone: 'Asia/Dubai', reason: 'No Business Associate is free in this period.', alternatives: [slot('21', false)] }
    : { slots: Array.from({ length: 18 }, (_, i) => slot(String(i + 6).padStart(2, '0'), false)), durationMinutes: 45, clientTimezone: 'Asia/Dubai', reason: null });
  if (p === '/demo-pipeline/leads/lead-1/slots') return ok({ slots: taken ? [slot('06', true), slot('07', true)] : [slot('08', true)], durationMinutes: 45, clientTimezone: u.searchParams.get('clientTimezone'), reason: null });
  if (p === '/demo-pipeline/leads/lead-1/book') {
    await new Promise(r => setTimeout(r, 150));
    if (taken) { taken = false; return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'CONFLICT', message: 'That time was just taken. Choose another time.' } }) }); }
    return ok(demo, 201);
  }
  // My Demos reads the lead's synchronised demo status (20270327000100), not only the demos this telecaller booked
  if (p === '/telecaller/demos') return ok({ total: 1, page: 1, pageSize: 20, items: [{ id: 'c-1', leadId: 'lead-1', clientName: 'Gupta', businessName: 'Gupta Sweets', phone: '+971501234567', email: null, leadTemperature: 'HOT',
    demoStatus: 'DEMO_SCHEDULED', demoStatusChangedAt: '2026-11-29T10:00:00Z', businessAssociate: { id: 'ba', name: 'Bina BA' }, followUpDate: null, lastUpdated: '2026-11-29T10:00:00Z',
    demo: { id: 'd-1', title: 'Demo', status: 'SCHEDULED', startsAt: '2026-12-02T06:00:00Z', endsAt: '2026-12-02T06:45:00Z', mode: 'ONLINE', location: 'Google Meet', meetingLink: null, rescheduleCount: 0, noShow: null, feedback: null,
      followUpNotes: null, updatedAt: '2026-11-29T10:00:00Z', service: 'Starter package', language: 'ta', clientLocalStart: 'Wed 02 Dec 2026, 10:00 AM', youInterpret: true },
    department: { id: 'dep', name: 'Wabastore' }, crocodial: { status: 'demo ready', lastRemark: 'Wants the menu', demoReadyAt: '2026-11-29T09:00:00Z' }, demoReadyAt: '2026-11-29T09:00:00Z', assignmentStatus: 'ASSIGNED', handoverNote: null },
    // Appointo workspace (20270426000300): a Demo Ready lead nobody is assigned to yet
    { id: 'c-2', leadId: 'lead-1', clientName: 'Kale', businessName: 'Kale Dairy', phone: '+919800000002', email: null, leadTemperature: 'WARM', demoStatus: 'DEMO_REQUIRED', demoStatusChangedAt: '2026-11-30T10:00:00Z',
      businessAssociate: null, followUpDate: null, lastUpdated: '2026-11-30T10:00:00Z', demo: null, department: { id: 'dep', name: 'Wabastore' },
      crocodial: { status: 'demo ready', lastRemark: 'Call after 4 pm, owner decides', demoReadyAt: '2026-11-30T09:00:00Z' }, demoReadyAt: '2026-11-30T09:00:00Z', assignmentStatus: 'PENDING_ASSIGNMENT', handoverNote: 'Wants a demo' }],
    businessAssociates: [{ id: 'ba', name: 'Bina BA' }], filtersApplied: true });
  if (p === '/telecaller/demos/appointo-metrics') return ok({ demoReady: 2, pendingAssignment: 1, assigned: 1, scheduled: 1, completed: 0, cancelled: 0 });
  // Appointo (20270423000200): leads marked Scheduled in Crocodial that the sync could not book on its own
  if (p === '/demo-pipeline/scheduling-requests') return ok([
    { id: 2, leadId: 'lead-1', leadName: 'Gupta', company: 'Gupta Sweets', status: 'scheduled', outcome: 'PENDING_DETAILS', observedAt: '2026-11-29T10:00:00Z', missing: ['TIME'],
      detail: 'Pending scheduling details', requestedAt: null, serviceCode: 'STARTER', language: null, timezone: 'Asia/Kolkata', alternatives: [] },
    { id: 1, leadId: 'lead-2', leadName: 'Rao', company: 'Rao Textiles', status: 'scheduled', outcome: 'SLOT_UNAVAILABLE', observedAt: '2026-11-29T09:00:00Z', missing: [],
      detail: 'Not free', requestedAt: '2026-12-02T06:00:00Z', serviceCode: 'STARTER', language: 'hi', timezone: 'Asia/Kolkata', alternatives: [slot('07', false), slot('08', false)] }]);
  if (p === '/telecaller/demo-metrics') return ok({ totalLeads: 3, myDemos: 1, demosRequired: 0, demosScheduled: 1, demosCompleted: 0, demosCancelled: 0 });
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
  await page.evaluate(() => window.mount('book'));
  await page.getByRole('button', { name: 'Book a demo for Gupta Sweets' }).click();
  await page.getByLabel("Client's time zone").waitFor();
  await page.waitForFunction(() => document.querySelector('#bd-svc')?.value === 'STARTER');
  check(await page.locator('#bd-tz').inputValue() === 'Asia/Dubai', 'the client\'s time zone is guessed from the phone number (+971)');
  check(await page.locator('#bd-svc').inputValue() === 'STARTER', 'the product the client asked for is chosen');
  await page.locator('#bd-lang').selectOption('ta');
  await page.getByRole('button', { name: 'Find free times' }).click();
  await page.getByText('Wed 02 Dec, 06:00').waitFor();
  const q = calls.find(c => c.p.endsWith('/slots'));
  check(q.q.clientTimezone === 'Asia/Dubai' && q.q.language === 'ta' && q.q.serviceCode === 'STARTER', 'the times are asked for in the client\'s time zone and language', q.q);
  check(await page.getByText('You interpret').first().isVisible(), 'nobody speaks Tamil: the telecaller sees they interpret');
  check(await noSideways(page), 'the dialog does not scroll sideways at 390 px');
  await page.getByText('Wed 02 Dec, 06:00').click();
  // Appointo V1: nobody speaks the language, so the booker confirms they will interpret before the button works
  check(await page.getByRole('button', { name: 'Book demo', exact: true }).isDisabled(), 'Book demo waits for the interpreter confirmation');
  await page.getByTestId('demo-interpret-confirm').check();
  // two taps in the same instant (before React re-renders the button as busy)
  await page.evaluate(() => { const b = [...document.querySelectorAll('[role="dialog"] button, dialog button')].find(x => x.textContent.trim() === 'Book demo') ?? [...document.querySelectorAll('button')].filter(x => x.textContent.trim() === 'Book demo').pop(); b.click(); b.click(); });
  await page.getByText(/just taken/).waitFor();
  check(calls.filter(c => c.p.endsWith('/book')).length === 1, 'a double tap sends one booking');
  await page.getByText('Wed 02 Dec, 08:00').waitFor();
  check(!(await page.getByText('Wed 02 Dec, 06:00').count()), 'a time just taken shows fresh times');
  await page.getByText('Wed 02 Dec, 08:00').click();
  check(!(await page.getByTestId('demo-interpret-confirm').isChecked()), 'a new time asks for the confirmation again');
  await page.getByTestId('demo-interpret-confirm').check();
  await page.getByRole('button', { name: 'Book demo', exact: true }).click();
  await page.getByTestId('demo-booked').waitFor();
  const books = calls.filter(c => c.p.endsWith('/book'));
  check(books.length === 2 && books[0].body.idempotencyKey !== books[1].body.idempotencyKey && books[1].body.startsAt === "2026-12-02T08:00:00.000Z" && books.every(x => x.body.interpreterConfirmed === true), 'the new booking has its own key and the new time, and says the booker interprets', books.map(b => b.body));
  check(/Bina BA/.test(await page.getByTestId('demo-booked').innerText()) && /interpreter/.test(await page.getByTestId('demo-booked').innerText()), 'the telecaller sees the BA and that they interpret');
  await page.reload();
  await page.evaluate(() => window.mount('mine'));
  await page.getByText('Gupta Sweets · Starter package').waitFor();
  check(await page.getByText(/you interpret/).isVisible(), 'My Demos lists the booking in the client\'s time');
  check(await noSideways(page), 'My Demos does not scroll sideways at 390 px');
  // the Scheduled leads the sync could not book: what is missing, the free times, and Book now opens the usual booking
  await page.getByTestId('scheduling-requests').waitFor();
  const req = await page.getByTestId('scheduling-requests').innerText();
  check(/Waiting for the date and time/.test(req), 'a Scheduled lead without a time says what is missing', req);
  check(/is not free/.test(req) && /Wed 02 Dec, 07:00 · Wed 02 Dec, 08:00/.test(req), 'a time that was not free shows the next free times', req);
  check(await noSideways(page), 'the Scheduled requests do not scroll sideways at 390 px');
  await page.getByRole('button', { name: 'Book the demo for Gupta Sweets' }).click();
  await page.getByLabel("Client's time zone").waitFor();
  check(calls.some(c => c.p === '/demo-pipeline/leads/lead-1'), 'Book now opens the usual booking for that lead');
  // Appointo workspace: the six cards, the Assign form pre-filled with the last Crocodial remark, and the note the Business Associate receives
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.reload();
  await page.evaluate(() => window.mount('mine'));
  // on a phone the counts fold behind "Show counts" (PhoneFold) so the demo list comes first
  await page.getByTestId('my-demos-counts-toggle').click();
  await page.getByTestId('tc-appointo-metrics').waitFor();
  check(/Pending Assignment/.test(await page.getByTestId('tc-appointo-metrics').innerText()), 'the Appointo cards replace the older cards');
  await page.getByRole('button', { name: 'Assign a Business Associate for Kale Dairy' }).click();
  await page.getByRole('heading', { name: 'Assign Business Associate' }).waitFor();
  await page.waitForFunction(() => document.querySelector('#bd-svc')?.value === 'STARTER');
  check(await page.locator('#bd-remarks').inputValue() === 'Call after 4 pm, owner decides', 'the Telecaller remarks are pre-filled from the last Crocodial remark');
  check(/Gupta Sweets/.test(await page.getByTestId('assign-lead-summary').innerText()), 'the form shows the customer, business and contact');
  await page.locator('#bd-req').fill('Online ordering for two outlets');
  await page.locator('#bd-note').fill('Prefers Hindi');
  await page.getByRole('button', { name: 'Find free times' }).click();
  await page.locator('[role="radiogroup"] label', { hasText: 'Wed 02 Dec, 08:00' }).click();   // the same time is also listed by the Scheduled requests behind the dialog
  await page.getByTestId('demo-interpret-confirm').check();
  check(await noSideways(page), 'the Assign form does not scroll sideways at 390 px');
  const before = calls.filter(c => c.p.endsWith('/book')).length;
  await page.getByRole('button', { name: 'Send to Business Associate' }).click();
  await page.getByTestId('demo-booked').waitFor();
  const sent = calls.filter(c => c.p.endsWith('/book')).slice(before);
  check(sent.length === 1 && sent[0].body.note === 'Customer requirements: Online ordering for two outlets\nTelecaller remarks: Call after 4 pm, owner decides\nAdditional notes: Prefers Hindi',
    'Send to Business Associate books once, with the requirements, remarks and notes', sent.map(c => c.body));
  // a whole day of times: narrowed to a part of the day; nobody free on the days asked for: the next free times; the booker never picks the Business Associate
  wide = true;
  await page.reload();
  await page.evaluate(() => window.mount('book'));
  await page.getByRole('button', { name: 'Book a demo for Gupta Sweets' }).click();
  await page.waitForFunction(() => document.querySelector('#bd-svc')?.value === 'STARTER');
  check(await page.locator('#bd-ba').count() === 0 && !calls.some(c => c.p.endsWith('/business-associates')), 'there is no Business Associate to choose');
  await page.getByRole('button', { name: 'Find free times' }).click();
  await page.getByText('Wed 02 Dec, 06:00').waitFor();
  check(await page.getByTestId('demo-slots').locator('label').count() === 18 && await page.getByText('Wed 02 Dec, 23:00').count() === 1, 'early and late times are offered, not only 10 to 6');
  await page.getByRole('group', { name: 'Part of the day' }).getByRole('button', { name: 'Evening', exact: true }).click();
  check((await page.getByTestId('demo-slots').innerText()).match(/\d\d:00/g).join() === '17:00,18:00,19:00,20:00', 'and narrowed to the evening', await page.getByTestId('demo-slots').innerText());
  check(await noSideways(page), 'the long list does not scroll sideways at 390 px');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/slots.png` });
  await page.locator('#bd-to').fill('2030-01-01');
  await page.getByRole('button', { name: 'Find free times' }).click();
  await page.getByText('No Business Associate is free in this period.').waitFor();
  await page.getByText('Wed 02 Dec, 21:00').click();
  await page.getByRole('button', { name: 'Book demo', exact: true }).click();
  await page.getByTestId('demo-booked').waitFor();
  const alt = calls.filter(c => c.p.endsWith('/book')).pop().body;
  check(alt.startsAt === '2026-12-02T21:00:00.000Z' && !('baId' in alt), 'one of the next free times is booked, without a Business Associate in the request', alt);
  // the full table at desktop width
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.reload();
  await page.evaluate(() => window.mount('mine'));
  await page.getByTestId('my-demos-table').waitFor();
  const head = await page.getByTestId('my-demos-table').locator('thead').innerText();
  check(['Lead ID', 'Department', 'Call status', 'Demo Ready date', 'Call remarks', 'Assignment status', 'Demo status', 'Action'].every(h => head.toLowerCase().includes(h.toLowerCase())), 'the table has the Appointo columns', head);
  const kale = await page.locator('tbody tr', { hasText: 'Kale Dairy' }).first().innerText();
  check(/Pending assignment/.test(kale) && /Wabastore/.test(kale) && /demo ready/.test(kale), 'a Demo Ready lead shows Pending assignment, its department and the Crocodial status', kale);
  // on a laptop the table scrolls sideways, but Assign Business Associate stays on screen (pinned Action column)
  await page.setViewportSize({ width: 1280, height: 800 });
  const assignBox = await page.getByRole('button', { name: 'Assign a Business Associate for Kale Dairy' }).boundingBox();
  check(assignBox !== null && assignBox.x >= 0 && assignBox.x + assignBox.width <= 1280, 'at 1280 px the Assign Business Associate button is visible without scrolling', assignBox);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByRole('button', { name: 'View details of Kale Dairy' }).click();
  check(/Wants a demo/.test(await page.getByTestId('my-demo-details').innerText()), 'View details shows the hand-over note');
  await page.locator('#md-assign').selectOption('PENDING_ASSIGNMENT');
  await new Promise(r => setTimeout(r, 300));
  check(calls.some(c => c.p === '/telecaller/demos' && c.q.assignment === 'PENDING_ASSIGNMENT'), 'the assignment filter is sent to the server');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL BOOK DEMO BROWSER TESTS PASSED (${passed}) ===`);
