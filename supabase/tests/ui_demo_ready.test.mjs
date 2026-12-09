// Browser test of Crocodial Integration > "Demo Ready → Business Associate" (20270413000100): the panel starts Off, lists the statuses seen,
// refuses On without a status, asks before switching On, sends exactly the mode and statuses, shows the latest changes in plain words, and
// says so when the database update is not installed. Real component in Chromium; the API is answered in the page.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Demo Ready browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'demo-ready-ui-'));
execFileSync('npx', ['esbuild', 'supabase/tests/ui/demo_ready_harness.tsx', '--bundle', '--format=iife', '--platform=browser', `--outfile=${path.join(work, 'app.js')}`,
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
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); server.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 740 }]]) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
    await page.goto(origin);
    await page.evaluate(() => window.mountPanel());
    const panel = page.getByTestId('croc-demo-ready');
    check(await page.evaluate(() => window.__calls.length) === 0, `${label}: nothing is loaded until the panel is opened`);
    await panel.getByRole('button', { name: /Demo Ready → Business Associate/ }).click();
    const handover = panel.getByRole('group', { name: 'Hand-over' });
    await handover.getByRole('radio', { name: /^Off/ }).waitFor();
    check(await handover.getByRole('radio', { name: /^Off/ }).isChecked(), `${label}: it starts Off`);
    check(await panel.getByRole('checkbox', { name: 'demo ready' }).isVisible() && await panel.getByRole('checkbox', { name: 'interested' }).isVisible(), `${label}: the statuses seen on the account can be chosen`);
    const text = await panel.innerText();
    check(/Gupta Sweets/.test(text) && /Preview: would hand it to Biz One/.test(text) && /Crocodial lead 7001/.test(text) && /Not a Telecaller’s or Business Associate’s lead/.test(text) && /Rao Traders/.test(text) && /Business Associate’s own lead/.test(text) && /Biz One's own lead: Demo required on their Demos board/.test(text), `${label}: the latest changes say what happened, in plain words`, text);

    await handover.getByRole('radio', { name: /^On/ }).check();
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    await panel.getByText('Choose at least one Crocodial status that means Demo Ready.').waitFor();
    check(!(await page.evaluate(() => window.__calls.some(c => c.method === 'POST'))), `${label}: On without a status is refused before anything is sent`);

    await panel.getByRole('checkbox', { name: 'demo ready' }).check();
    await panel.getByLabel('Another status').fill('Ready For Demo');
    await panel.getByRole('button', { name: 'Add' }).click();
    check(await panel.getByRole('checkbox', { name: 'ready for demo' }).isChecked(), `${label}: a typed status is added, in lower case, and chosen`);
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Switch the Demo Ready hand-over on?').waitFor();
    check(!(await page.evaluate(() => window.__calls.some(c => c.method === 'POST'))), `${label}: switching On asks first`);
    await dialog.getByRole('button', { name: 'Switch on' }).click();
    await panel.getByText('Demo Ready hand-over: On.').waitFor();
    const post = await page.evaluate(() => window.__calls.find(c => c.method === 'POST'));
    check(post.body.mode === 'ON' && JSON.stringify(post.body.statuses) === '["demo ready","ready for demo"]' && Object.keys(post.body).length === 2, `${label}: exactly the mode and the statuses are sent`, post.body);
    check(/On since/.test(await panel.innerText()) && /The MD/.test(await panel.innerText()), `${label}: it says since when and who changed it`);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: nothing scrolls sideways`);

    // automatic booking (20270423000100)
    const auto = panel.getByTestId('croc-autobook');
    const autoMode = auto.getByRole('group', { name: 'Automatic booking' });
    check(await autoMode.getByRole('radio', { name: /^Off/ }).isChecked(), `${label}: automatic booking starts Off`);
    check(/Booking: Booked, waiting for confirmation/.test(await panel.innerText()) && /Last 30 days: 2 booked/.test(await auto.innerText()),
      `${label}: each lead says how its booking went, and the counts are shown`);
    await autoMode.getByRole('radio', { name: /^On/ }).check();
    await auto.getByLabel('Book at least').selectOption('60');
    await auto.getByLabel('Release if not confirmed').selectOption('60');
    await auto.getByTestId('autobook-save').click();
    await auto.getByText(/Book at least 30 minutes earlier than the confirmation deadline/).waitFor();
    check(!(await page.evaluate(() => window.__calls.some(c => c.path.endsWith('/autobook')))), `${label}: a deadline too close to the booking is refused before anything is sent`);
    await auto.getByLabel('Book at least').selectOption('120');
    await auto.getByLabel(/Default product/).selectOption('WA_API');
    await auto.getByLabel(/Default language/).selectOption('hi');
    await auto.getByTestId('autobook-save').click();
    const adialog = page.getByRole('dialog');
    await adialog.getByText('Switch automatic booking on?').waitFor();
    check(/released if not confirmed 1 hour before the start/i.test(await adialog.innerText()) && /WhatsApp API/.test(await adialog.innerText()), `${label}: switching it on says what will happen first`);
    await adialog.getByRole('button', { name: 'Switch on' }).click();
    await auto.getByText('Automatic booking: On.').waitFor();
    const apost = await page.evaluate(() => window.__calls.find(c => c.path.endsWith('/autobook')));
    check(JSON.stringify(apost.body) === JSON.stringify({ mode: 'ON', serviceCode: 'WA_API', language: 'hi', leadMinutes: 120, confirmMinutes: 60 }),
      `${label}: exactly the mode, product, language and times are sent`, apost.body);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: still nothing scrolls sideways`);

    // the automatic booking's database update not run yet: the hand-over still works, the booking says it is not installed
    await page.goto(origin);
    await page.evaluate(() => { window.__noAutobook = true; window.mountPanel(); });
    await page.getByRole('button', { name: /Demo Ready → Business Associate/ }).click();
    await page.getByTestId('autobook-missing').waitFor();
    check(await page.getByRole('group', { name: 'Hand-over' }).getByRole('radio').count() === 3, `${label}: before the booking update, the hand-over is unchanged and booking says it is not installed`);
    await page.evaluate(() => { window.__noAutobook = false; });

    // the database update not run yet
    await page.goto(origin);
    await page.evaluate(() => { window.__missing = true; window.mountPanel(); });
    await page.getByRole('button', { name: /Demo Ready → Business Associate/ }).click();
    await page.getByText(/Not installed yet/).waitFor();
    check(await page.getByRole('radio').count() === 0, `${label}: before the migration it says it is not installed, and offers nothing to change`);
    check(errors.length === 0, `${label}: no page errors or native dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`=== ${passed} DEMO READY BROWSER CHECKS PASSED ===`);
