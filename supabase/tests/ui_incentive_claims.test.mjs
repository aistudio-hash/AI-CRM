// Browser test of Support and custom (MD-defined) incentives (20270314000100): the Sales | Support switch and the custom rule form for the MD,
// the CEO's Claims to decide (approve; reject needs a note), and (Task 6) Claim an incentive in the Wallet. The database is answered in the page.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the incentive claims browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/incentive_claims_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/incentive_claims_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const calls = async fn => page.evaluate(f => window.__calls.filter(c => c.fn === f), fn);

  // 1. the MD: switch to Support; only custom rules there; create one for a CEO
  await page.goto(base);
  await page.evaluate(() => window.mount('admin'));
  await page.getByRole('heading', { name: 'Incentive setup' }).waitFor();
  check((await calls('incentive_setup')).length === 1 && (await calls('incentive_setup_for')).length === 0,
    'the Sales view loads through incentive_setup (it exists before the migration runs, so Sales keeps working until then)');
  await page.getByRole('tab', { name: 'Support' }).click();
  await page.getByText('Upsell closed').first().waitFor();
  check(await page.getByText('An add-on sold to an existing client').first().isVisible(), 'a Support rule shows its description');
  await page.getByRole('button', { name: 'New rule' }).click();
  const forOptions = await page.getByLabel('For').locator('option').allTextContents();
  check(forOptions.length === 1 && forOptions[0] === 'Custom (MD-defined)', 'Support offers only custom incentives', forOptions);
  await page.getByLabel('Name').fill('Five-star review');
  await page.getByLabel('What counts (shown to staff)').fill('A 5-star Google review from a client you served');
  await page.getByLabel('Amount per approved claim for the CEO (₹)').fill('200');
  await page.getByLabel('CEO', { exact: true }).selectOption('oh');
  await page.getByRole('button', { name: 'Create rule' }).click();
  await page.getByText('Rule created.').waitFor();
  const created = (await calls('incentive_rule_create')).at(-1)?.args?.p;
  check(created && created.departmentFunction === 'SUPPORT' && created.eventType === 'CUSTOM' && created.scopeType === 'OPERATIONS_HEAD' && created.scopeValue === 'oh'
        && created.amount === 200 && created.description === 'A 5-star Google review from a client you served', 'the rule is sent as a Support custom rule for the CEO', created);
  await page.getByRole('tab', { name: 'Sales' }).click();
  await page.getByRole('button', { name: 'New rule' }).click();
  const salesFor = await page.getByLabel('For').locator('option').allTextContents();
  check(salesFor.includes('Sale paid') && salesFor.includes('Custom (MD-defined)'), 'Sales keeps its events and adds custom', salesFor);

  // 2. the CEO: the Support pass-down and the claims to decide
  await page.goto(base);
  await page.evaluate(() => window.mount('ceo'));
  await page.getByRole('tab', { name: 'Support' }).click();
  await page.getByText('Sana Support Head').waitFor();
  const claims = page.getByRole('region', { name: 'Claims to decide' });
  await claims.getByText('Mia Member').waitFor();
  check(await claims.getByText('Sold the CRM add-on to Neha Jewellers').isVisible(), 'the CEO sees the pending claim with its note');
  await claims.getByRole('button', { name: 'Reject' }).click();
  await claims.getByText('Add a note for the employee').waitFor();
  check((await calls('incentive_claim_decide')).length === 0, 'rejecting without a note sends nothing');
  await claims.getByRole('button', { name: 'Approve' }).click();
  const confirm = page.getByRole('dialog');
  await confirm.getByRole('button', { name: 'Approve' }).click();
  await page.waitForFunction(() => window.__calls.some(c => c.fn === 'incentive_claim_decide'));
  const decided = (await calls('incentive_claim_decide')).at(-1)?.args;
  check(decided && decided.p_claim === 'c1' && decided.p_approve === true, 'Approve sends the decision', decided);

  // 3. a Support head (fixed side, no switch, no claims)
  await page.goto(base);
  await page.evaluate(() => window.mount('member', 'SUPPORT'));
  await page.getByText('Sana Support Head').waitFor();
  check(await page.getByRole('tab', { name: 'Support' }).count() === 0, 'someone with a fixed side has no switch');
  check(await page.getByRole('region', { name: 'Claims to decide' }).count() === 0, 'and no claims to decide');
  check((await calls('incentive_setup_for')).at(-1)?.args?.p_function === 'SUPPORT', 'their side is loaded');

  // 4. a member claims an incentive (the Wallet's Claim an incentive)
  await page.goto(base);
  await page.evaluate(() => window.mountClaim());
  await page.getByText('Upsell closed').first().waitFor();
  check(await page.getByText(/₹50 per approved claim/).isVisible(), 'the claimable rule shows what the member gets');
  await page.getByRole('button', { name: 'Claim', exact: true }).click();
  await page.getByRole('button', { name: 'Send claim' }).click();
  await page.getByText('Describe what you did.').waitFor();
  check((await calls('incentive_claim_submit')).length === 0, 'an empty note sends nothing');
  await page.getByLabel('What you did').fill('Sold the WhatsApp add-on to Sharma Traders');
  await page.getByRole('button', { name: 'Send claim' }).click();
  await page.getByText('Claim sent. The CEO of your department decides.').waitFor();
  const sent = (await calls('incentive_claim_submit')).at(-1)?.args?.p;
  check(sent && sent.ruleId === 'r-sup' && sent.note === 'Sold the WhatsApp add-on to Sharma Traders' && /^\d{4}-\d{2}-\d{2}$/.test(sent.occurredOn),
    'the claim is sent with the rule, the note and the date', sent);
  const mine = page.getByRole('region', { name: 'My claims' });
  check(await mine.getByText('Waiting for the CEO').first().isVisible(), 'it shows as waiting');
  check(await mine.getByText('Approved').first().isVisible() && await mine.getByRole('button', { name: /Withdraw/ }).count() === 1,
    'an approved claim shows as approved and only the waiting one can be withdrawn');
  await mine.getByRole('button', { name: /Withdraw/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Withdraw' }).click();
  await page.waitForFunction(() => window.__calls.some(c => c.fn === 'incentive_claim_withdraw'));
  check((await calls('incentive_claim_withdraw')).at(-1)?.args?.p_claim === 'c-new', 'Withdraw sends the waiting claim');

  check(errors.length === 0, 'no error in the page', errors);
  for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(!overflow, `no sideways scroll at ${vp.width}px`);
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== INCENTIVE CLAIMS BROWSER TESTS PASSED (${passed}) ===`);
