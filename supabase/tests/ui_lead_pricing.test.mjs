// Browser test of the Pitch & Pricing tab of a lead (docs/LEAD_PITCH_PRICING.md): the real customer pop-up in Chromium with the API answered in the page.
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
    await page.getByRole('tab', { name: 'Pitch & Pricing' }).click();
    await page.getByTestId('pitch-pricing').waitFor();
    check((await page.getByTestId('pitch-empty').count()) === 1 && (await page.getByTestId('price-empty').count()) === 1, `${width}px: a new lead says nothing was pitched or priced`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px: no sideways scrolling`);

    // --- a pitch
    check(await page.getByTestId('pitch-save').isDisabled(), `${width}px: Record is disabled until a product is chosen`);
    await page.getByTestId('pitch-service').selectOption('AI_CALLING');
    await page.getByTestId('pitch-package').selectOption('P1');
    await page.getByTestId('pitch-stage').selectOption('DECLINED');
    check(await page.getByTestId('pitch-save').isDisabled(), `${width}px: a decline needs the reason before it can be recorded`);
    await page.getByTestId('pitch-stage').selectOption('PITCHED');
    await page.getByTestId('pitch-notes').fill('Showed the monthly plan');
    await page.evaluate(() => { window.__calls.length = 0; });
    await page.getByTestId('pitch-save').click();
    await page.getByTestId('pitch-latest').waitFor();
    const pp = await page.evaluate(() => window.__calls.filter(c => c.method === 'POST' && c.path.endsWith('/pitches')));
    check(pp.length === 1 && pp[0].body.serviceCode === 'AI_CALLING' && pp[0].body.packageId === 'P1' && pp[0].body.stage === 'PITCHED' && !('ownerId' in pp[0].body), `${width}px: the pitch sends only product, package, stage and notes`, pp);
    check((await page.getByTestId('pitch-latest').textContent()).includes('AI Calling: Pitched') && (await page.getByTestId('pitch-list').getByRole('listitem').count()) === 1, `${width}px: the pitch is listed and the product shows "Pitched"`);
    check((await page.getByTestId('pitch-notes').inputValue()) === '', `${width}px: the form is cleared after saving`);
    // a refusal keeps the form and shows the server's message
    await page.evaluate(() => { window.__failPitch = true; });
    await page.getByTestId('pitch-service').selectOption('AI_CALLING');
    await page.getByTestId('pitch-notes').fill('Again');
    await page.getByTestId('pitch-save').click();
    await page.getByText('This was just recorded.').waitFor();
    check((await page.getByTestId('pitch-notes').inputValue()) === 'Again', `${width}px: a refused pitch shows the message and keeps what was typed`);
    await page.evaluate(() => { window.__failPitch = false; });

    // --- a price: only package, quantity, discount and GST are sent
    check(await page.getByTestId('price-preview').isDisabled(), `${width}px: Work out the price is disabled until a package is chosen`);
    const options = await page.getByTestId('price-package-0').locator('option').allTextContents();
    check(options.length === 3 && !options.some(o => o.includes('Unpriced')), `${width}px: a package with no confirmed price is not offered`, options);
    await page.getByTestId('price-package-0').selectOption('P1');
    await page.getByTestId('price-qty-0').fill('2');
    await page.evaluate(() => { window.__calls.length = 0; });
    await page.getByTestId('price-preview').click();
    await page.getByTestId('price-preview-totals').waitFor();
    const pv = await page.evaluate(() => window.__calls.filter(c => c.path.endsWith('/prices/preview')));
    check(pv.length === 1 && JSON.stringify(Object.keys(pv[0].body.items[0]).sort()) === JSON.stringify(['discountPct', 'packageId', 'quantity'].filter(k => k in pv[0].body.items[0]).sort()) && pv[0].body.gstApplicable === true, `${width}px: the preview sends only package, quantity and GST (no price or total)`, pv);
    const tot = await page.getByTestId('price-preview-totals').textContent();
    check(tot.includes('2,360') && !tot.includes('approval'), `${width}px: the totals shown are the answer's (2 x 1,000 + 18 % = 2,360), no approval needed`, tot);
    await page.getByTestId('price-save').click();
    await page.getByTestId('price-version-1').waitFor();
    check((await page.getByTestId('price-version-1').textContent()).includes('Current') && (await page.getByTestId('price-totals-1').textContent()).includes('2,360'), `${width}px: version 1 is saved and current`);
    check((await page.getByTestId('price-preview-result').count()) === 0 && (await page.getByTestId('price-package-0').inputValue()) === '', `${width}px: the form is cleared after saving`);

    // --- a new version needs the reason and a discount shows the approval note
    await page.getByTestId('price-package-0').selectOption('P2');
    await page.getByTestId('price-disc-0').fill('10');
    await page.getByTestId('price-preview').click();
    await page.getByTestId('price-preview-totals').waitFor();
    check((await page.getByTestId('price-preview-totals').textContent()).includes('approval'), `${width}px: a discount shows that it needs approval on the quotation`);
    check(await page.getByTestId('price-save').isDisabled(), `${width}px: a second version cannot be saved without the reason`);
    await page.getByTestId('price-reason').fill('Customer asked for annual');
    await page.getByTestId('price-save').click();
    await page.getByTestId('price-version-2').waitFor();
    check((await page.getByTestId('price-version-1').textContent()).includes('Superseded') && (await page.getByTestId('price-version-2').textContent()).includes('Customer asked for annual')
      && (await page.getByTestId('price-version-2').textContent()).includes('Was Rs 2,360'), `${width}px: version 2 is current, version 1 superseded, with the previous total and the reason`);
    // a refusal
    await page.evaluate(() => { window.__failPrice = true; });
    await page.getByTestId('price-package-0').selectOption('P1');
    await page.getByTestId('price-preview').click();
    await page.getByText('One of these packages has no confirmed price yet.').waitFor();
    check(true, `${width}px: a refused price shows the server's message`);
    await ctx.close();
  }
  // a role that may not open the price list sees the pitch but no prices
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(origin);
  await page.evaluate(() => { window.__noPrices = true; window.mountWorkspace(); });
  await page.getByRole('tab', { name: 'Pitch & Pricing' }).click();
  await page.getByTestId('pitch-section').waitFor();
  check((await page.getByTestId('price-closed').count()) === 1 && (await page.getByTestId('price-form').count()) === 0 && (await page.getByTestId('pitch-form').count()) === 1, 'without access to the price list: the pitch form, no prices');
  await ctx.close();
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} pitch & pricing browser checks passed`);
