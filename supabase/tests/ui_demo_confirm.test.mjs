// Browser test of confirming an automatic booking (20270423000100): the Business Associate's Demo Schedule lists the demos booked for them
// automatically under "To confirm with the client", marks them, confirms one with a single request (a double tap sends one), shows the
// server's refusal in words, and fits a phone. The API is a stand-in with synthetic data.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { answerAppDialogs, appDialogs } from './ui/appDialogs.mjs';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo confirmation browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/income_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/demo_confirm_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API (the Business Associate's demos) ------------------------------------------------------------------------------------
const soon = h => new Date(Date.now() + h * 3600e3).toISOString();
let api;
const reset = () => {
  const base = { description: null, mode: 'ONLINE', location: 'Google Meet', meetingLink: null, assignedTo: 'ba1', assignee: 'Bina BA', internalNotes: null,
    status: 'SCHEDULED', rescheduleCount: 0, feedback: null, followUpNotes: null, authorisedPersonAttended: false, autoBooked: true, confirmedAt: null };
  api = { confirms: [], refuse: false, demos: [
    { ...base, id: 'held1', contactId: 'c1', title: 'Demo: WhatsApp API for Rao Traders', startsAt: soon(26), endsAt: soon(26.75), heldUntil: soon(25), client: 'Ravi Rao', company: 'Rao Traders' },
    { ...base, id: 'held2', contactId: 'c2', title: 'Demo: Website for Iyer Silks', startsAt: soon(50), endsAt: soon(50.75), heldUntil: soon(49), client: 'Meena Iyer', company: 'Iyer Silks' },
    { ...base, id: 'plain', contactId: 'c3', title: 'Demo: Website for Gupta Bakers', startsAt: soon(30), endsAt: soon(31), heldUntil: null, autoBooked: false, client: 'Anil Gupta', company: 'Gupta Bakers' }
  ] };
};
reset();
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  if (p === '/ba/demos') return ok(res, api.demos);
  const m = p.match(/^\/demo-pipeline\/demos\/([^/]+)\/confirm$/);
  if (m && req.method === 'POST') {
    api.confirms.push(m[1]);
    if (api.refuse) return fail(res, 409, 'CONFLICT', 'This demo can no longer be confirmed. Book a new time on Demos.');
    const d = api.demos.find(x => x.id === m[1]);
    // the server answers slowly: a second tap would arrive meanwhile
    return setTimeout(() => { d.heldUntil = null; d.confirmedAt = new Date().toISOString(); ok(res, { id: d.id, heldUntil: null, confirmedAt: d.confirmedAt }); }, 300);
  }
  return fail(res, 404, 'NOT_FOUND', 'no fake');
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return handle(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const errors = [];
try {
  for (const [label, width] of [['desktop', 1280], ['phone', 375]]) {
    reset();
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
    await page.goto(base);
    await page.evaluate(() => window.mountDemos());
    const box = page.getByTestId('demos-to-confirm');
    await box.waitFor();
    const text = await box.innerText();
    check(/To confirm with the client \(2\)/.test(text) && /Rao Traders/.test(text) && /Iyer Silks/.test(text) && !/Gupta Bakers/.test(text) && /confirm by/.test(text),
      `${label}: the automatic bookings wait under "To confirm with the client", with the deadline; the others do not`);
    check(await page.locator('text="To confirm" >> visible=true').count() >= 1, `${label}: a held demo is marked "To confirm" in the list (the table or the phone list)`);
    await box.getByRole('button', { name: 'Confirm the demo with Ravi Rao' }).dblclick();
    await page.getByText(/Confirmed: Ravi Rao gets the invitation and the meeting link now/).waitFor();
    check(JSON.stringify(api.confirms) === '["held1"]', `${label}: a double tap confirms once`, api.confirms);
    await page.waitForFunction(() => /To confirm with the client \(1\)/.test(document.querySelector('[data-testid="demos-to-confirm"]')?.textContent ?? ''));
    check(true, `${label}: the confirmed demo leaves the list to confirm`);
    // the server refuses (too late): its words are shown, nothing else changes
    api.refuse = true;
    await box.getByRole('button', { name: 'Confirm the demo with Meena Iyer' }).click();
    await page.getByText('This demo can no longer be confirmed. Book a new time on Demos.').waitFor();
    check(/To confirm with the client \(1\)/.test(await box.innerText()), `${label}: a refusal is shown in words and the demo stays`);
    // the demo's own window offers Confirm too
    api.refuse = false;
    await box.getByRole('button', { name: 'Open' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByText(/Booked automatically. Call the client/).waitFor();
    await dlg.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.getByText(/Confirmed: Meena Iyer gets the invitation/).waitFor();
    check(api.confirms.at(-1) === 'held2' && (await page.getByTestId('demos-to-confirm').count()) === 0, `${label}: confirmed from the demo's window; nothing left to confirm`);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: nothing scrolls sideways`,
      await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && e.getBoundingClientRect().width > 0).slice(0, 6).map(e => `${e.tagName}.${String(e.className).slice(0, 70)} → ${Math.round(e.getBoundingClientRect().right)}`)));
    check(errors.length === 0, `${label}: no page errors or native dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} DEMO CONFIRM BROWSER CHECKS PASSED ===`);
