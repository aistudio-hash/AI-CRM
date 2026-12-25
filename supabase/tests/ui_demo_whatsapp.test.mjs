// Browser test of the demo WhatsApp screens (src/components/demo-pipeline/DemoWhatsApp.tsx), against a fake API (20270430000200): the status
// chip for each state, "Send again" for the presenting BA on a failed message (never for the Telecaller), the e-mail shown as "not available"
// (never failed) when the client has no address, the phone masked, nothing shown when the caller may not see the demo, and the settings page
// saving with "Test run" shown in test mode.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo WhatsApp browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/demo_whatsapp_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

const at = '2026-12-11T10:00:00Z';
const msg = (status, over = {}) => ({ id: 'w-1', intent: 'ANNOUNCE', kind: 'BOOKED', status, recipient: '+91XXXXXX0001', startsAt: at, attempts: 1, detail: null, nextAttemptAt: null,
  acceptedAt: null, deliveredAt: null, failedAt: null, createdAt: at, updatedAt: at, canRetry: false, ...over });
const tpl = (name, approved = false) => ({ templateName: name, templateLanguage: 'en', templateApproved: approved });

let failed = 0, passed = 0;
const check = (name, cond) => { if (cond) { passed++; console.log(`ok - ${name}`); } else { failed++; console.log(`FAIL - ${name}`); } };
const browser = await chromium.launch();
async function open(what, handler) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const calls = [];
  await page.route('**/api/v1/**', async route => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace('/api/v1', '');
    calls.push({ method: req.method(), path: p, body: req.postData() });
    const r = await handler(req.method(), p, req.postData() ? JSON.parse(req.postData()) : null);
    return route.fulfill({ status: r.status ?? 200, contentType: 'application/json', body: JSON.stringify(r.status && r.status >= 400 ? { success: false, error: { code: 'FORBIDDEN', message: 'FORBIDDEN' } } : { success: true, data: r.data }) });
  });
  await page.goto(base); await page.evaluate(w => window.mount(w), what);
  return { page, calls };
}
try {
  // ---- each state's chip
  const texts = { PENDING: 'WhatsApp waiting to be sent', DRY_RUN: 'WhatsApp test run, not sent', ACCEPTED: 'WhatsApp sent', DELIVERED: 'WhatsApp delivered', READ: 'WhatsApp read', FAILED: 'WhatsApp failed', SKIPPED: 'WhatsApp skipped' };
  for (const [st, text] of Object.entries(texts)) {
    const { page } = await open('telecaller', () => ({ data: { whatsapp: msg(st), email: { status: 'NOT_AVAILABLE' } } }));
    await page.getByTestId('demo-messages').waitFor();
    check(`chip: ${st} reads "${text}"`, (await page.getByTestId('demo-messages').innerText()).includes(text));
    await page.close();
  }
  // ---- the Telecaller: failed, no Send again, e-mail not available, phone masked
  {
    const { page } = await open('telecaller', () => ({ data: { whatsapp: msg('FAILED', { detail: 'Provider unavailable', canRetry: false }), email: { status: 'NOT_AVAILABLE' } } }));
    await page.getByTestId('demo-messages').waitFor();
    const t = await page.getByTestId('demo-messages').innerText();
    check('Telecaller: no Send again', await page.getByRole('button', { name: 'Send again' }).count() === 0);
    check('a client without an e-mail address: "E-mail not available", never failed', t.includes('E-mail not available') && !/E-mail failed/.test(t));
    check('the phone is masked', t.includes('+91XXXXXX0001') && !/9855500001/.test(t));
    check('the reason of the failure is shown', t.includes('Provider unavailable'));
    await page.close();
  }
  // ---- the presenting BA: Send again
  {
    let retried = 0;
    const { page } = await open('ba', (m, p) => {
      if (m === 'POST' && p === '/ba/demos/d-1/whatsapp/retry') { retried++; return { data: { whatsapp: msg('PENDING'), email: { status: 'SENT', at } } }; }
      return { data: { whatsapp: msg('FAILED', { canRetry: true }), email: { status: 'SENT', at } } };
    });
    const b = page.getByRole('button', { name: 'Send again' });
    await b.waitFor();
    check('BA: Send again on a failed message', await b.isVisible());
    check('BA: the e-mail status is shown on its own', (await page.getByTestId('demo-messages').innerText()).includes('E-mail sent'));
    await b.click();
    await page.getByText('WhatsApp waiting to be sent').waitFor();
    check('BA: Send again re-queues it once, and the button goes', retried === 1 && await page.getByRole('button', { name: 'Send again' }).count() === 0);
    await page.close();
  }
  // ---- the booking event (20270625000100): its own line; "Send again" for the presenting BA only
  {
    const ev = (status, over = {}) => ({ id: 'e-1', type: 'DEMO_SCHEDULED', status, attempts: 1, lastAttemptAt: at, sentAt: null, httpStatus: null, error: null, nextAttemptAt: null, createdAt: at, canRetry: false, ...over });
    const all = bookingEvent => ({ whatsapp: null, email: { status: 'NOT_AVAILABLE' }, bookingEvent });
    let v = await open('telecaller', () => ({ data: all(ev('SENT', { sentAt: at })) }));
    await v.page.getByTestId('demo-booking-event').waitFor();
    check('booking event: no "No WhatsApp yet" beside it', !(await v.page.locator('#root').innerText()).includes('No WhatsApp yet'));
    check('booking event: "handed to WhatsApp", never "delivered"', /handed to WhatsApp/.test(await v.page.getByTestId('demo-booking-event').innerText()) && !/delivered/i.test(await v.page.locator('#root').innerText()));
    await v.page.close();
    v = await open('telecaller', () => ({ data: all(ev('PENDING', { attempts: 0 })) }));
    check('booking event: waiting is not shown as sent', /confirmation waiting/.test(await v.page.getByTestId('demo-booking-event').innerText()));
    await v.page.close();
    v = await open('telecaller', () => ({ data: all(ev('FAILED', { error: 'Refused (HTTP 400).' })) }));
    check('booking event: the Telecaller sees the reason, without Send again', (await v.page.getByTestId('demo-booking-event').innerText()).includes('Refused (HTTP 400).') && await v.page.getByRole('button').count() === 0);
    await v.page.close();
    v = await open('ba', (m, p) => ({ data: all(m === 'POST' && p === '/ba/demos/d-1/booking-event/retry' ? ev('SENT', { sentAt: at }) : ev('FAILED', { error: 'x', canRetry: true })) }));
    await v.page.getByRole('button', { name: 'Send the booking confirmation again' }).click();
    await v.page.getByText('Booking confirmation handed to WhatsApp').waitFor();
    check('booking event: the presenting BA sends it again once', v.calls.filter(c => c.method === 'POST').length === 1 && await v.page.getByRole('button').count() === 0);
    await v.page.close();
  }
  // ---- forbidden: nothing shown
  {
    const { page } = await open('ba', () => ({ status: 403 }));
    await page.waitForTimeout(400);
    check('a demo the caller may not see shows nothing', await page.getByTestId('demo-messages').count() === 0 && !(await page.locator('#root').innerText()).includes('WhatsApp'));
    await page.close();
  }
  // ---- settings
  {
    let saved = null;
    const settings = () => ({ enabled: saved?.enabled ?? false, booked: saved?.booked ?? tpl('demo_confirmation_ba'), rescheduled: saved?.rescheduled ?? tpl('amuwa_demo_rescheduled'),
      cancelled: saved?.cancelled ?? tpl('amuwa_demo_cancelled'), updatedAt: saved ? at : null, updatedBy: saved ? 'Root' : null,
      counts: { queued: 0, sent: 0, failed: 0, skipped: 0, dryRun: 2 }, delivery: { mode: 'dry_run', ready: false, note: 'The server is in test mode: messages are prepared and logged but NOT sent to clients.' } });
    const { page } = await open('settings', (m, p, body) => {
      if (m === 'POST' && p === '/sales/demo-whatsapp/settings') { saved = body; return { data: settings() }; }
      return { data: settings() };
    });
    await page.getByRole('heading', { name: 'Demo WhatsApp' }).waitFor();
    check('settings: the three templates are listed', await page.getByLabel(/Template name/).count() === 3 && await page.locator('#dwa-booked').inputValue() === 'demo_confirmation_ba');
    await page.getByText('Template submitted to Meta (booking_system)').first().click();
    check('settings: the approved booking text is shown', (await page.locator('#root').innerText()).includes('Your business demo with Amuwa Corporation is confirmed.'));
    await page.getByLabel('Send demo messages to clients on WhatsApp').check();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await page.getByText('Settings saved.').waitFor();
    check('settings: saved with the three templates, nothing approved', saved?.enabled === true && saved.booked.templateName === 'demo_confirmation_ba' && saved.booked.templateApproved === false && saved.cancelled.templateName === 'amuwa_demo_cancelled');
    check('settings: in test mode it says "Test run"', (await page.getByLabel('Sending status').innerText()).includes('Test run'));
    await page.close();
  }
} finally {
  await browser.close(); srv.close();
}
console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
