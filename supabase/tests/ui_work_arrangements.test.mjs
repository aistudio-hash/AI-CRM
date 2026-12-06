// Browser test of Attendance > Work arrangements (migration 20270415000100): the totals and the "not configured" list, setting one
// person's arrangement (hybrid weekdays, the office not switched on yet), the form's checks, HR's own row, the Digitree suggestion and a bulk
// assignment (check first, then the same batch saved; refused people untick), history, removing an arrangement, the "database update not
// run yet" state, a refusal, and phone width.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the work arrangements browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/work_arrangements_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/work_arrangements_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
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
const open = async (cfg, opts = {}) => {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1280, height: 900 } });
  await ctx.route(u => !u.href.startsWith(base), r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
  await page.goto(base);
  await page.evaluate(c => window.mount(c), cfg);
  return { ctx, page };
};
const calls = (page, fn) => page.evaluate(f => window.__calls.filter(c => c.fn === f).map(c => c.args), fn);
const row = (page, name) => page.getByRole('listitem', { name });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

try {
  {
    const { ctx, page } = await open({ installed: true });
    await page.getByRole('heading', { name: 'Work arrangements' }).waitFor();
    const text = await page.locator('#root').innerText();
    check(/not used for Punch In \/ Punch Out\s+yet/.test(text) && /never marked absent/.test(text), 'the page says arrangements are not used for punches yet and nobody is marked absent');
    const totals = await page.getByLabel('Totals').innerText();
    check(/Employees\s+5/.test(totals) && /Configured\s+0/.test(totals) && /Not configured\s+5/.test(totals), 'totals: 5 employees, none configured (nobody is mapped automatically)', totals);
    check(await page.locator('#wa-filter').inputValue() === 'UNCONFIGURED', 'the list opens on "Not configured"');
    check(await row(page, 'Aarti Sales').getByText('Not configured').isVisible(), 'each person shows "Not configured"');
    // HR's own row
    const mine = row(page, 'Hema HR Assistant');
    check(await mine.getByText('Another HR member sets yours').isVisible() && await mine.getByRole('button', { name: /Set arrangement|Change/ }).count() === 0
      && await mine.getByRole('checkbox').isDisabled(), 'HR cannot set or select their own arrangement');

    // the form's checks: several offices without an extra office
    const aarti = row(page, 'Aarti Sales');
    await aarti.getByRole('button', { name: 'Set arrangement' }).click();
    await aarti.getByLabel(/Several offices/).check();
    await aarti.getByLabel('Main office').selectOption({ label: 'Amuwa Ulwe Head Office (ULWE) - not switched on yet' });
    await aarti.getByLabel(/^Reason/).fill('Works from Ulwe and visits Pune');
    await aarti.getByRole('button', { name: 'Save arrangement' }).click();
    check(await aarti.getByText('Choose at least one extra office, or use "one office".').isVisible(), 'the form explains a missing extra office before saving');
    check((await calls(page, 'attendance_policy_set')).length === 0, 'nothing is sent while the form has problems');
    // hybrid: Wednesday and Friday from home
    await aarti.getByLabel(/Hybrid \(office and home\)/).check();
    await aarti.getByLabel('Wednesday').check();
    await aarti.getByLabel('Friday').check();
    await aarti.getByRole('button', { name: 'Save arrangement' }).click();
    await page.getByLabel('Totals').getByText(/Configured\s*1/).waitFor();
    const sent = (await calls(page, 'attendance_policy_set'))[0];
    check(sent.p_profile === 'p1' && sent.p_arrangement === 'HYBRID' && sent.p_primary_office === 'o-ulwe' && JSON.stringify(sent.p_remote_days) === '[3,5]'
      && JSON.stringify(sent.p_extra_offices) === '[]' && sent.p_field_punch_out_allowed === false && sent.p_effective_from === '2026-12-07'
      && sent.p_reason === 'Works from Ulwe and visits Pune' && UUID.test(sent.p_request), 'the save sends hybrid, its office, Wednesday and Friday, today, the reason and a request id', sent);
    check(await row(page, 'Aarti Sales').count() === 0, 'the configured person leaves the "Not configured" list');
    await page.locator('#wa-filter').selectOption('ALL');
    await row(page, 'Aarti Sales').getByText(/Hybrid: ULWE; from home on Wednesday and Friday/).waitFor();
    check(await row(page, 'Aarti Sales').getByText(/Not checked yet: ULWE is not\s+confirmed and switched on/).isVisible(), 'an office that is not switched on is flagged: nobody is checked against it yet');
    // history
    await row(page, 'Aarti Sales').getByRole('button', { name: 'History' }).click();
    await row(page, 'Aarti Sales').getByText('Version 1').waitFor();
    check(/Set .* by Hema HR Assistant: Works from Ulwe and visits Pune/.test(await row(page, 'Aarti Sales').innerText()), 'the history shows the version, who set it and why');

    // the Digitree suggestion and a bulk assignment
    await page.getByRole('button', { name: /Show Digitree Infotech staff who are not configured/ }).click();
    await page.getByText(/Tick the people to include/).waitFor();
    check(await page.locator('#wa-dept').inputValue() === 'd-dig' && await page.locator('#wa-filter').inputValue() === 'UNCONFIGURED', 'the suggestion filters to Digitree staff who are not configured');
    await row(page, 'Deepak Tester').waitFor();
    check(!(await row(page, 'Bina Developer').getByRole('checkbox').isChecked()) && !(await row(page, 'Chetan Designer').getByRole('checkbox').isChecked()),
      'nobody is ticked by the suggestion');
    await page.evaluate(() => { window.__wa.refuse = ['p4']; });
    await page.getByLabel('Select all shown').check();
    await page.getByRole('heading', { name: 'Set the same arrangement for 3 people' }).waitFor();
    const bulk = page.getByRole('region', { name: /Set the same arrangement/ });
    check(await bulk.getByLabel(/One office/).isChecked() && (await bulk.getByLabel('Main office').inputValue()) === 'o-pune', 'the bulk form starts with "One office: Pune"');
    await bulk.getByLabel(/^Reason/).fill('Digitree team works from Pune');
    await bulk.getByRole('button', { name: 'Check' }).click();
    await bulk.getByText('Not found or not active.').waitFor();
    check((await calls(page, 'attendance_policies_bulk_set')).every(a => a.p_dry_run === true), 'Check is a dry run');
    check(await bulk.getByRole('button', { name: /^Save for/ }).count() === 0, 'with a refused person there is no Save (all or nothing)');
    await bulk.getByRole('button', { name: 'Untick the 1 who cannot be included' }).click();
    await page.getByRole('heading', { name: 'Set the same arrangement for 2 people' }).waitFor();
    check(!(await row(page, 'Deepak Tester').getByRole('checkbox').isChecked()), 'the refused person is unticked');
    await bulk.getByRole('button', { name: 'Check' }).click();
    await bulk.getByRole('button', { name: 'Save for 2 people' }).click();
    await page.getByText('Saved for 2 people.').waitFor();
    const b = await calls(page, 'attendance_policies_bulk_set');
    const dry = b[b.length - 2], real = b[b.length - 1];
    check(real.p_dry_run === false && real.p_batch === dry.p_batch && UUID.test(real.p_batch) && JSON.stringify([...real.p_profiles].sort()) === '["p2","p3"]'
      && real.p_arrangement === 'OFFICE' && real.p_primary_office === 'o-pune', 'the save sends the checked people with the same batch id as the check', real);
    check(await page.getByText('0 selected').isVisible(), 'the selection is cleared after saving');
    // Deepak's row is in the list before and after the reload, so wait for the saved people's rows to go, not for his to appear.
    const gone = await row(page, 'Bina Developer').waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false);
    check(gone && await row(page, 'Deepak Tester').count() === 1, 'the saved people leave the "Not configured" list');

    // removing an arrangement
    await page.locator('#wa-filter').selectOption('ALL');
    await page.locator('#wa-dept').selectOption('');
    const bina = row(page, 'Bina Developer');
    await bina.getByRole('button', { name: 'Change' }).click();
    const remove = bina.getByRole('button', { name: 'Remove the arrangement' });
    check(await remove.isDisabled(), 'removing needs a reason');
    await bina.getByLabel(/^Reason/).nth(1).fill('Moved to field work, to be set later');
    await remove.click();
    await bina.getByText('Not configured').waitFor();
    const clr = (await calls(page, 'attendance_policy_clear'))[0];
    check(clr.p_profile === 'p2' && clr.p_effective_from === '2026-12-07' && /Moved to field/.test(clr.p_reason), 'removing sends the person, the date and the reason', clr);
    // the search
    await page.locator('#wa-search').fill('chetan');
    await page.waitForFunction(() => window.__calls.some(c => c.fn === 'attendance_policies_list' && c.args.p_search === 'chetan'));
    await page.waitForFunction(() => !document.body.innerText.includes('Aarti Sales'));
    check(await row(page, 'Chetan Designer').isVisible(), 'search by name (sent to the database once typing pauses)');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ installed: false });
    await page.getByText(/Work arrangements are not available yet/).waitFor();
    check(/migration 20270415000100/.test(await page.locator('#root').innerText()), 'before the database update: a plain message naming the update');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ installed: true, forbidden: true });
    await page.getByText('Only company HR and the Managing Director can see or set work arrangements.').waitFor();
    check(await page.getByRole('button', { name: 'Try again' }).isVisible() && !/FORBIDDEN/.test(await page.locator('#root').innerText()),
      'a refusal shows the database message (without its code) and "Try again"');
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ installed: true }, { viewport: { width: 360, height: 780 } });
    await row(page, 'Aarti Sales').getByRole('button', { name: 'Set arrangement' }).click();
    await page.getByRole('radio', { name: /Hybrid/ }).check();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(overflow <= 0, 'no sideways scrolling at 360 px with the form open', overflow);
    await ctx.close();
  }
  check(errors.length === 0, 'no page errors and no browser dialogs', errors);
  console.log(`\nWORK ARRANGEMENTS BROWSER CHECKS PASSED (${passed})`);
} catch (e) {
  if (!process.exitCode) { console.error(e); process.exitCode = 1; }
} finally {
  await browser.close();
  srv.close();
}
