// Browser test of the Sales stage card on a lead (docs/LEAD_SALES_STAGE.md): the real component in Chromium with the API answered in the page.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the lead stage browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const supa = path.resolve('supabase/tests/ui/lead_upload_supabase_stub.ts');
const auth = path.resolve('supabase/tests/ui/lead_upload_auth_stub.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_stage_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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
    await page.evaluate(() => window.mountStage());
    await page.getByTestId('lead-stage-card').waitFor();
    check((await page.getByTestId('lead-stage-current').textContent()) === 'Contacted', `${width}px: the current stage is shown`);
    check((await page.locator('ol[aria-label="Pipeline"] li').count()) === 11, `${width}px: all 11 stages are listed`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px: no sideways scrolling`);
    const options = await page.getByTestId('lead-stage-select').locator('option').allTextContents();
    check(!options.includes('Won') && options.includes('Lost') && !options.includes('Contacted'), `${width}px: Won is never offered, the current stage is not repeated`, options);
    check(await page.getByTestId('lead-stage-save').isDisabled(), `${width}px: Save is off until a stage is chosen`);
    await page.getByTestId('lead-stage-select').selectOption('LOST');
    check(await page.getByTestId('lead-stage-save').isDisabled(), `${width}px: Lost needs a reason first`);
    await page.getByTestId('lead-stage-reason').fill('Went with a competitor');
    await page.getByTestId('lead-stage-save').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=lead-stage-current]')?.textContent === 'Lost');
    const post = await page.evaluate(() => window.__calls.filter(c => c.method === 'POST'));
    check(post.length === 1 && post[0].body.stage === 'LOST' && post[0].body.reason === 'Went with a competitor', `${width}px: the stage and the reason are sent`, post);
    check((await page.locator('text=Lost because: Went with a competitor').count()) === 1, `${width}px: the loss reason is shown`);
    await page.locator('summary', { hasText: 'Stage history' }).click();
    check((await page.getByTestId('lead-stage-history').locator('li').count()) === 2, `${width}px: the history has both entries`);
    await page.evaluate(() => { window.__fail = true; });
    await page.getByTestId('lead-stage-select').selectOption('CONTACTED');
    await page.getByTestId('lead-stage-save').click();
    await page.getByText('This lead is with Accounts for payment confirmation.').first().waitFor();
    check(true, `${width}px: the server's refusal is shown`);
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(origin);
  await page.evaluate(() => { window.__locked = true; window.mountStage(); });
  await page.getByTestId('lead-stage-card').waitFor();
  check((await page.getByTestId('lead-stage-select').count()) === 0 && (await page.getByText('past the lead stage').count()) === 1, 'a customer past the lead stage cannot be moved: no control, with the reason');
  await ctx.close();
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} lead stage browser checks passed`);
