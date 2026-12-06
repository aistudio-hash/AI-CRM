// Browser test of the quick field Add Lead and Field visits › Leads I added (project 2, migration 20270412000100): real React components in
// real Chromium, the browser's own geolocation (Playwright emulation, granted and refused), the API answered in the page
// (supabase/tests/ui/quick_lead_harness.tsx) so the test checks exactly what is sent. Skipped, loudly, without Playwright / Chromium.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the quick lead browser test did not run'); process.exit(0); }

const work = mkdtempSync(path.join(tmpdir(), 'quick-lead-ui-'));
execFileSync('npx', ['esbuild', 'supabase/tests/ui/quick_lead_harness.tsx', '--bundle', '--format=iife', '--platform=browser', `--outfile=${path.join(work, 'app.js')}`,
  '--define:import.meta.env={}', '--jsx=automatic', '--log-level=error'], { stdio: 'inherit' });
const appBundle = readFileSync(path.join(work, 'app.js'));
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
const appCss = cssFile ? readFileSync(path.join('dist/assets', cssFile)) : Buffer.from('');
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x').pathname;
  if (url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(appBundle); }
  if (url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(appCss); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const calls = page => page.evaluate(() => window.__calls);
const leadCalls = async page => (await calls(page)).filter(c => c.path === '/field-visits/quick-leads');

let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); server.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 740 }]]) {
    // ---- location allowed
    const ctx = await browser.newContext({ viewport, geolocation: { latitude: 18.5204, longitude: 73.8567, accuracy: 12 }, permissions: ['geolocation'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
    await page.goto(origin);
    await page.evaluate(() => window.mountQuick());
    const form = page.getByTestId('quick-lead-form');
    await form.waitFor();
    await page.getByText(/Location captured/).waitFor();
    check(true, `${label}: the location is read automatically when the form opens`);
    check(await page.locator('#quick-more').isHidden() && await page.getByRole('button', { name: 'More details' }).getAttribute('aria-expanded') === 'false', `${label}: More details starts closed`);

    await page.getByRole('button', { name: 'Save lead' }).click();
    await page.getByText('Customer name is required.').waitFor();
    check(await page.getByText('Business name is required.').isVisible() && await page.getByText('Add a photo of the visiting card or the shop banner.').isVisible(),
      `${label}: name, business, mobile and the photo are required`);
    check((await leadCalls(page)).length === 0, `${label}: nothing is sent while something required is missing`);

    await page.getByLabel('Customer name').fill('Ramesh Gupta');
    await page.getByLabel('Business name').fill('Gupta Sweets');
    await page.getByLabel('Mobile number').fill('9811234567');
    await page.getByLabel('Photo of the visiting card or shop banner').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await page.getByText('The photo must be a PNG, JPEG or WebP image.').waitFor();
    check(!(await calls(page)).some(c => c.path === '/field-visits/lead-photos'), `${label}: a PDF is refused before anything is uploaded`);
    await page.getByLabel('Photo of the visiting card or shop banner').setInputFiles({ name: 'card.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await page.getByRole('button', { name: 'Take again' }).waitFor();
    const order = (await calls(page)).map(c => `${c.method} ${c.path}`).filter(x => /lead-photos|fake-storage/.test(x));
    check(JSON.stringify(order) === JSON.stringify(['POST /field-visits/lead-photos', 'PUT /fake-storage', 'POST /field-visits/lead-photos/00000000-0000-4000-8000-000000000001/complete']),
      `${label}: the photo is booked, uploaded to storage, then confirmed`, order);
    check(await page.getByRole('button', { name: 'Fill from photo' }).isVisible() && await page.getByAltText('The card or banner photo').isVisible(), `${label}: the photo is shown and can fill the form`);

    // a failed send keeps the request id: the retry cannot make a second lead
    await page.evaluate(() => { window.__failNextLead = true; });
    await page.getByRole('button', { name: 'Save lead' }).click();
    await page.getByText('The server is busy. Please try again.').waitFor();
    check(await page.evaluate(() => window.__saved) === 0, `${label}: a failed send does not close the form`);
    // a double tap: two clicks in the same moment, before React has re-drawn the button as busy
    await page.evaluate(() => { const b = document.querySelector('[data-testid="quick-lead-form"] button[type="submit"]'); b.click(); b.click(); });
    await page.waitForFunction(() => window.__saved === 1);
    await page.waitForTimeout(500);
    const sent = await leadCalls(page);
    check(sent.length === 2, `${label}: one failed send and one retry, the double tap sent nothing more`, sent.length);
    check(sent[0].body.clientRequestId === sent[1].body.clientRequestId && /^[0-9a-f-]{36}$/.test(sent[1].body.clientRequestId), `${label}: the retry uses the same request id`);
    const b = sent[1].body;
    check(b.name === 'Ramesh Gupta' && b.company === 'Gupta Sweets' && b.phone === '9811234567' && b.photoId === '00000000-0000-4000-8000-000000000001'
      && b.location.status === 'CAPTURED' && Math.abs(b.location.latitude - 18.5204) < 1e-6 && b.location.accuracyM === 12 && !('leadSource' in b) && !('services' in b),
      `${label}: the lead carries the photo and the position, and no source or service the browser chose`, b);
    await page.getByTestId('toast-success').getByText(/Lead added/).waitFor();
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: nothing scrolls sideways`);
    check(errors.length === 0, `${label}: no page errors or native dialogs`, errors);
    await ctx.close();

    // ---- location refused: the lead still saves, marked with the reason
    const ctx2 = await browser.newContext({ viewport, permissions: [] });
    const p2 = await ctx2.newPage();
    await p2.goto(origin);
    await p2.evaluate(() => window.mountQuick());
    await p2.getByText(/Location not available/).waitFor();
    check(await p2.getByRole('button', { name: 'Try again' }).isVisible(), `${label}: a refused location says so and offers Try again`);
    await p2.getByRole('button', { name: 'More details' }).click();
    check(await p2.getByLabel('WhatsApp number').isVisible() && await p2.getByRole('button', { name: 'More details' }).getAttribute('aria-expanded') === 'true', `${label}: More details opens`);
    await p2.getByLabel('Interested service').selectOption('AI_CALLING');
    await p2.getByLabel('Customer name').fill('Sita');
    await p2.getByLabel('Business name').fill('Sita Stores');
    await p2.getByLabel('Mobile number').fill('9811234568');
    await p2.getByLabel('Photo of the visiting card or shop banner').setInputFiles({ name: 'banner.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await p2.getByRole('button', { name: 'Take again' }).waitFor();
    await p2.getByRole('button', { name: 'Save lead' }).click();
    await p2.waitForFunction(() => window.__saved === 1);
    const b2 = (await leadCalls(p2))[0].body;
    check(b2.location.status === 'UNAVAILABLE' && b2.location.reason.length > 0 && JSON.stringify(b2.services) === JSON.stringify(['AI_CALLING']),
      `${label}: without a location the lead is sent marked "not available" with the reason, and the chosen service`, b2);

    // ---- Leads I added
    await p2.evaluate(() => {
      window.__added = [
        { leadId: 'l1', name: 'Sita', company: 'Sita Stores', phone: '9811234568', status: 'PENDING', createdAt: '2027-04-12T05:00:00Z', assignedTo: null, assignedAt: null, stage: 'LEAD', hasPhoto: true, location: 'UNAVAILABLE' },
        { leadId: 'l2', name: 'Ramesh Gupta', company: 'Gupta Sweets', phone: '9811234567', status: 'ASSIGNED', createdAt: '2027-04-11T05:00:00Z', assignedTo: 'Tele One', assignedAt: '2027-04-11T08:00:00Z', stage: 'LEAD', hasPhoto: true, location: 'CAPTURED' }
      ];
      window.__calls.length = 0;
    });
    await p2.goto(origin);
    await p2.evaluate(() => {
      window.__added = [
        { leadId: 'l1', name: 'Sita', company: 'Sita Stores', phone: '9811234568', status: 'PENDING', createdAt: '2027-04-12T05:00:00Z', assignedTo: null, assignedAt: null, stage: 'LEAD', hasPhoto: true, location: 'UNAVAILABLE' },
        { leadId: 'l2', name: 'Ramesh Gupta', company: 'Gupta Sweets', phone: '9811234567', status: 'ASSIGNED', createdAt: '2027-04-11T05:00:00Z', assignedTo: 'Tele One', assignedAt: '2027-04-11T08:00:00Z', stage: 'LEAD', hasPhoto: true, location: 'CAPTURED' }
      ];
      window.mountAdded();
    });
    await p2.getByTestId('fv-added-row').first().waitFor();
    check(await p2.getByTestId('fv-added-row').count() === 2, `${label}: Leads I added lists the captured leads`);
    const text = await p2.getByTestId('fv-added').innerText();
    check(/Waiting for assignment/.test(text) && /Assigned to Tele One/.test(text) && /location not available/.test(text), `${label}: each row says whether it is assigned, and to whom`, text);
    await p2.getByRole('button', { name: 'Waiting', exact: true }).click();
    await p2.waitForFunction(() => window.__calls.some(c => c.path === '/field-visits/my-added-leads' && c.query.includes('status=PENDING')));
    await p2.waitForFunction(() => document.querySelectorAll('[data-testid="fv-added-row"]').length === 1);
    check(await p2.getByRole('button', { name: 'Waiting', exact: true }).getAttribute('aria-pressed') === 'true', `${label}: Waiting shows only the leads waiting for assignment`);
    await p2.getByRole('button', { name: 'Add a lead' }).click();
    check(await p2.evaluate(() => window.__nav) === 'fv-add', `${label}: Add a lead opens the form`);
    await p2.evaluate(() => { window.__added = []; });
    await p2.getByRole('button', { name: 'Assigned', exact: true }).click();
    await p2.getByText('None of your leads is assigned yet').waitFor();
    check(true, `${label}: an empty filter says so`);
    check(!(await p2.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: Leads I added does not scroll sideways`);
    // Field visits › Overview has the Add lead button (the menus have no Add Lead entry any more; design §5.3)
    await p2.goto(origin);
    await p2.evaluate(() => { window.__nav = null; window.mountOverview(); });
    await p2.getByTestId('fv-add-lead').click();
    check(await p2.evaluate(() => window.__nav) === 'fv-add', `${label}: Overview's Add lead opens the Add lead form`);
    await ctx2.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`=== ${passed} QUICK FIELD LEAD BROWSER CHECKS PASSED ===`);
