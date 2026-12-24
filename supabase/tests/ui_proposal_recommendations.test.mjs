// Browser test of the Business Associate's "Additional Recommended Services" (src/components/quotations/ProposalRecommendations.tsx) against a fake
// API, with the seeded catalogue's state (no standard price but the WhatsApp API Panel): each row shows the problem, the solution, the price state
// and the options; the BA's selling price, "include" and "request pricing" are sent as entered and nothing else (the database checks the owner and
// the price rule: supabase/tests/quotation_proposals_test.sql). A read-only viewer cannot change anything.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the recommended services browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const built = await build({ entryPoints: ['supabase/tests/ui/proposal_recommendations_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error', define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' } });
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(built.outputFiles[0].text); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error(`FAILED: ${label}`, extra ?? ''); process.exit(1); } passed++; console.log(`ok - ${label}`); };

const rec = (o) => ({ source: 'RESEARCH', benefit: null, plan: null, description: null, gstRate: 18, include: true, requestPrice: false, associatePrice: null, priceSource: null, ...o });
const list = () => [
  rec({ ref: 'AI_WEBSITE', challenge: 'Customers who search for the business find no page of its own', service: 'AI Website', product: 'SERVICE', standardPrice: null, price: null, status: 'REQUEST_PRICE' }),
  rec({ ref: 'WP-API-A01', challenge: 'No WhatsApp contact option on the website', service: 'WhatsApp API Panel', plan: 'Monthly', product: 'PACKAGE', standardPrice: 2000, price: 2000, status: 'PRICED', priceSource: 'STANDARD' }),
  rec({ ref: 'QPT_NONE', challenge: 'A problem with no catalogue product', service: 'Not sold by Amuwa', product: 'NONE', standardPrice: null, price: null, status: 'NO_PRODUCT' }),
  rec({ ref: 'AU-BK-J01', source: 'CATALOGUE', challenge: '', benefit: 'Customers book appointments on WhatsApp and get reminders.', service: 'Booking Automation', plan: 'Monthly', product: 'PACKAGE', standardPrice: null, price: null, status: 'REQUEST_PRICE' })
];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  const sent = [];
  await page.route('**/api/v1/proposals/**', route => {
    const req = route.request();
    const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
    if (req.method() === 'PATCH') {
      const items = req.postDataJSON().items; sent.push(items);
      const it = items.find(i => i.ref === 'AI_WEBSITE');
      return ok(list().map(r => (r.ref === 'AI_WEBSITE' ? { ...r, associatePrice: it.price, price: it.price, status: 'PRICED', priceSource: 'ASSOCIATE' } : r)));
    }
    return ok(list());
  });
  await page.goto(base);
  const sec = page.getByTestId('ba-recommendations');
  await sec.getByText('Additional Recommended Services').waitFor();
  check(await sec.getByText('Customers who search for the business find no page of its own').isVisible() && await sec.getByText('AI Website').isVisible()
    && await sec.getByText('Standard package price unavailable').first().isVisible(), 'each row shows the identified problem, the recommended solution and that no standard price exists');
  check(await sec.getByLabel('Optional selling price (₹)').first().isVisible() && await sec.getByText('Include as optional recommendation').first().isVisible()
    && await sec.getByText('Client must request pricing').first().isVisible(), 'the BA has the optional selling price, include and request-pricing options');
  check(await sec.getByText('Standard price ₹2,000').isVisible(), 'a service with a standard price shows it');
  check(await sec.getByText(/No Amuwa catalogue product/).isVisible() && await sec.getByText('Client sees the problem; no Amuwa product to add yet').isVisible(), 'a problem with no product is listed, with no price to enter');
  check(await sec.getByText('Growth opportunity').isVisible(), 'a catalogue suggestion is not labelled as a research problem');
  check((await sec.getByTestId('client-sees').allInnerTexts()).filter(x => x === 'Client sees Request Price').length === 2, 'unpriced services default to Request Price, never hidden');
  check(await sec.getByRole('button', { name: 'Save recommendations' }).isDisabled(), 'nothing to save before a change');
  await sec.getByLabel('Optional selling price (₹)').first().fill('15000');
  check((await sec.getByTestId('client-sees').first().innerText()) === 'Client sees ₹15,000 with + Add to Cart', 'the BA sees what the client will see for the price entered');
  const boxes = sec.getByRole('checkbox', { name: 'Include as optional recommendation' });
  await boxes.nth(3).uncheck();
  await sec.getByRole('button', { name: 'Save recommendations' }).click();
  await page.getByText(/Publish again to show these to the client/).waitFor();
  const items = sent[0] ?? [];
  check(items.length === 4 && items[0].ref === 'AI_WEBSITE' && items[0].price === 15000 && items[0].include === true && items[3].include === false
    && items.every(i => Object.keys(i).sort().join() === 'include,price,ref,requestPrice'), 'the save sends only the reference, the choice and the selling price', items);
  check(await page.evaluate(() => window.saved) === 1, 'the panel reloads the proposal preview after saving');
  check(errors.length === 0, 'no page errors', errors);
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'ba-additional-recommended-services.png'), fullPage: true });
  await page.goto(`${base}/?ro=1`);
  await sec.getByText('Additional Recommended Services').waitFor();
  check(await sec.getByRole('button', { name: 'Save recommendations' }).count() === 0 && await sec.getByLabel('Optional selling price (₹)').first().isDisabled(), 'someone who does not own the proposal cannot change it');
  await page.close();
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL RECOMMENDED SERVICES BROWSER TESTS PASSED (${passed}) ===`);
