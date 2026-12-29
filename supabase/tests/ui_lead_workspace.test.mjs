// Browser test of the lead workspace (tabs and contact history) (docs/LEAD_WORKSPACE.md): the real customer pop-up in Chromium with the API answered in the page.
// Skipped, loudly, when Playwright / Chromium are missing.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the lead workspace browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const supa = path.resolve('supabase/tests/ui/lead_upload_supabase_stub.ts');
const auth = path.resolve('supabase/tests/ui/lead_upload_auth_stub.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_workspace_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: supa }));
    b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: auth }));
  } }]
});
const bundle = built.outputFiles[0].text;
const server = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script>`);
});
await new Promise(r => server.listen(0, r));
const origin = `http://localhost:${server.address().port}`;
let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e).split('\n')[0]); server.close(); process.exit(0); }
try {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => console.error('page error:', e.message));
    await page.goto(origin);
    await page.evaluate(() => window.mountWorkspace());
    await page.getByTestId('workspace-tabs').waitFor();
    const names = await page.getByRole('tab').allTextContents();
    check(names.join('|') === 'Overview|Customer|Contact History|Pricing|Demo|Quotations|Timeline', `${width}px: a lead opens as seven tabs`, names);
    check(await page.getByTestId('stage-current').count() === 1, `${width}px: Overview shows the sales stage`);
    check((await page.getByText('First call went well').count()) === 1, `${width}px: Overview shows the last conversation`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px: no sideways scrolling`);
    // keyboard: arrow keys move between tabs
    await page.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    check((await page.getByRole('tab', { name: 'Customer' }).getAttribute('aria-selected')) === 'true', `${width}px: the arrow key moves to the next tab`);
    await page.getByRole('tab', { name: 'Contact History' }).click();
    await page.getByTestId('contact-history').waitFor();
    check((await page.getByTestId('contact-count').textContent()) === '0' && (await page.getByTestId('contact-last').textContent()) === 'Never', `${width}px: a new lead shows 0 contacts and "Never"`);
    check((await page.getByTestId('contact-empty').count()) === 1, `${width}px: the empty history says so`);
    check(await page.getByTestId('contact-save').isDisabled(), `${width}px: Save is off until the form is filled`);
    await page.getByTestId('contact-outcome').selectOption('CONNECTED');
    await page.getByTestId('contact-summary').fill('Explained AI Calling');
    check(!(await page.getByTestId('contact-save').isDisabled()), `${width}px: Save is on once an outcome and a note are given`);
    await page.getByTestId('contact-objections').fill('Price');
    await page.getByTestId('contact-save').click();
    await page.getByTestId('contact-list').waitFor();
    const post = await page.evaluate(() => window.__calls.filter(c => c.method === 'POST' && c.path.endsWith('/interactions')));
    check(post.length === 1 && post[0].body.channel === 'CALL' && post[0].body.outcome === 'CONNECTED' && post[0].body.summary === 'Explained AI Calling' && post[0].body.objections === 'Price' && post[0].body.requirements === undefined,
      `${width}px: the contact is sent, empty optional fields are left out`, post);
    check((await page.getByTestId('contact-count').textContent()) === '1' && (await page.getByTestId('contact-list').locator('li').count()) === 1, `${width}px: the count and the list update`);
    check((await page.getByTestId('contact-summary').inputValue()) === '', `${width}px: the form is cleared`);
    await page.evaluate(() => { window.__fail = true; });
    await page.getByTestId('contact-outcome').selectOption('CALL_BACK_LATER');
    await page.getByTestId('contact-summary').fill('Asked to call back');
    await page.getByTestId('contact-save').click();
    await page.getByText('The next action must be in the future.').first().waitFor();
    check(true, `${width}px: the server's refusal is shown and the typed note is kept`);
    check((await page.getByTestId('contact-summary').inputValue()) === 'Asked to call back', `${width}px: the note is still there to correct`);
    // --- the Demo and Quotations tabs only show what the demo pipeline and the quotation list already hold
    await page.getByRole('tab', { name: 'Demo' }).click();
    await page.getByTestId('demo-section').waitFor();
    check((await page.getByTestId('demo-lifecycle').textContent()).trim() === 'scheduled' && (await page.getByText('Meera Rao').count()) === 1, `${width}px: the Demo tab shows the demo and its Business Associate`);
    await page.getByRole('tab', { name: 'Quotations' }).click();
    await page.getByTestId('quotes-section').waitFor();
    check((await page.getByTestId('quote-row').count()) === 2 && (await page.getByText('Waiting for approval').count()) === 1, `${width}px: the Quotations tab lists the lead's quotations and the one waiting for approval`);
    const reads = await page.evaluate(() => window.__calls.filter(c => c.method !== 'GET' && (c.path.includes('/quotations') || c.path.includes('/demo-pipeline'))));
    check(reads.length === 0, `${width}px: the two tabs only read`, reads);
    await page.evaluate(() => { window.__noDemo = true; });
    await page.getByRole('tab', { name: 'Demo' }).click();
    await page.getByTestId('demo-empty').waitFor();
    check(true, `${width}px: a lead with no demo says so`);
    await page.getByRole('tab', { name: 'Timeline' }).click();
    check((await page.getByText('Lead created').count()) >= 1, `${width}px: Timeline lists the activity`);
    await page.getByRole('tab', { name: 'Customer' }).click();
    check((await page.getByText('ravi@example.com').count()) === 1, `${width}px: Customer tab shows the details`);
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(origin);
  await page.evaluate(() => { window.__customer = true; window.mountWorkspace(); });
  await page.getByText('Ravi Patel').first().waitFor();
  check((await page.getByRole('tab').count()) === 0 && (await page.getByTestId('stage-current').count()) === 0, 'a customer (not a lead) keeps the single page, with no tabs and no sales stage');
  await ctx.close();
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} lead workspace browser checks passed`);
