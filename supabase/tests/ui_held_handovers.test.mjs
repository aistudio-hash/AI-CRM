// Browser test of the "Hand-overs held by Sales Executives" panel (migration 20270411000200): a manager sees the open hand-overs a Sales
// Executive still holds and moves each one to a Business Associate with the Reassign dialog; the panel stays out of the way when there is
// nothing to show or the server cannot answer (the migration not run yet); a Team Lead whose team has no Business Associate is told what to do.
// The panel is the real component; the API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the held hand-overs browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/held_handovers_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const ROW = (id, lead, holder) => ({ contactId: id, leadId: `l-${id}`, leadName: lead, company: `${lead} Co`, holderId: `h-${holder}`, holderName: holder, stage: 'NEW',
  demoStatus: id === 'c1' ? 'DEMO_REQUIRED' : null, nextDemoAt: id === 'c2' ? '2027-04-20T06:30:00Z' : null, assignedAt: '2027-04-01T05:00:00Z' });
let held = [];
let heldStatus = 200;
let assignees = [];
let calls = [];
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
function api(req, res, body) {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
  calls.push({ method: req.method, path: p, body });
  if (p === '/ba/held-by-sales-executives') {
    if (heldStatus !== 200) { res.writeHead(heldStatus, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } })); }
    return ok(res, held);
  }
  if (p === '/telecaller/ba-assignees') return ok(res, assignees);
  const m = p.match(/^\/ba\/contacts\/([^/]+)\/reassign$/);
  if (m && req.method === 'POST') { held = held.filter(h => h.contactId !== m[1]); return ok(res, { contactId: m[1], assignedTo: body.assigneeId }); }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `no fake for ${req.method} ${p}` } }));
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => api(req, res, raw ? JSON.parse(raw) : undefined));
    return;
  }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };

let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 740 }]]) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });

    // ---- two held hand-overs; the Department Head moves one to a Business Associate
    held = [ROW('c1', 'Sharma Sweets', 'Sales Exec One'), ROW('c2', 'Gupta Store', 'Sales Exec Two')];
    heldStatus = 200; assignees = [{ id: 'ba1', name: 'Biz One', departmentId: 'd1', openContacts: 3 }]; calls = [];
    await page.goto(base);
    await page.evaluate(() => window.mountHeld(false));
    const region = page.getByRole('region', { name: /Hand-overs held by Sales Executives/ });
    await region.waitFor();
    check(/\(2\)/.test(await region.getByRole('heading').innerText()), `${label}: the heading counts the held hand-overs`);
    const text = await region.innerText();
    check(/Sharma Sweets/.test(text) && /Sales Exec One/.test(text) && /Gupta Store/.test(text), `${label}: each row names the lead and who holds it`, text);
    check(await region.getByRole('button', { name: /Reassign/ }).count() === 2, `${label}: one Reassign button per row`);
    await region.getByRole('button', { name: 'Reassign Sharma Sweets' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Move' }).click();
    check(await dialog.getByText('Choose a Business Associate.').isVisible(), `${label}: a Business Associate must be chosen`);
    check(!calls.some(c => c.path.endsWith('/reassign')), `${label}: nothing is sent without a choice`);
    await dialog.getByLabel('Business Associate').selectOption('ba1');
    await dialog.getByLabel(/Reason/).fill('Sales Executives no longer give demos');
    await dialog.getByRole('button', { name: 'Move' }).click();
    await page.getByTestId('toast-success').getByText('Moved to Biz One.').waitFor();
    const sent = calls.find(c => c.path === '/ba/contacts/c1/reassign');
    check(sent && sent.body.assigneeId === 'ba1' && sent.body.reason === 'Sales Executives no longer give demos', `${label}: the move sends the contact, the person and the reason`, sent?.body);
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    check(!(await region.innerText()).includes('Sharma Sweets') && /\(1\)/.test(await region.getByRole('heading').innerText()), `${label}: the moved row leaves the list`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(!wide, `${label}: nothing scrolls sideways`);

    // ---- nothing held: the panel shows nothing
    held = []; await page.goto(base); await page.evaluate(() => window.mountHeld(false));
    await page.waitForTimeout(300);
    check(await page.getByRole('region', { name: /Hand-overs held/ }).count() === 0, `${label}: with nothing held the panel is not shown`);

    // ---- the server does not know the endpoint (migration not run yet): nothing shown, no error banner
    heldStatus = 404; await page.goto(base); await page.evaluate(() => window.mountHeld(false));
    await page.waitForTimeout(300);
    check(await page.getByRole('region', { name: /Hand-overs held/ }).count() === 0 && await page.getByRole('alert').count() === 0, `${label}: an unknown endpoint shows nothing and no error`);
    heldStatus = 500; await page.goto(base); await page.evaluate(() => window.mountHeld(false));
    await page.waitForTimeout(300);
    check(await page.getByRole('region', { name: /Hand-overs held/ }).count() === 0, `${label}: a server error shows nothing either`);

    // ---- a Team Lead whose team has no Business Associate
    heldStatus = 200; held = [ROW('c3', 'Patel Hardware', 'Sales Exec Three')]; assignees = [];
    await page.goto(base); await page.evaluate(() => window.mountHeld(true));
    await page.getByRole('button', { name: 'Reassign Patel Hardware' }).click();
    const d2 = page.getByRole('dialog');
    await d2.getByText('Your team has no Business Associate. Ask the Department Head to move this hand-over.').waitFor();
    check(await d2.getByRole('button', { name: 'Move' }).count() === 0, `${label}: a Team Lead with nobody to offer gets the explanation and no Move button`);

    check(errors.length === 0, `${label}: no page errors or native dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} HELD HAND-OVERS BROWSER CHECKS PASSED ===`);
