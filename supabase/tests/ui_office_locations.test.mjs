// Browser test of Attendance > Offices (migration 20270411000100): an HR assistant who may only look and test, the HR Department Head
// confirming a pin by map review and switching the office on, a pin captured on site from five readings (the person who set it may not
// confirm it), the "database update not run yet" state, a refusal from the database, and phone width.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the offices browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/office_locations_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/office_locations_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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
const ULWE = { latitude: 18.975002, longitude: 73.028838 };
const errors = [];
const open = async (cfg, opts = {}) => {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1280, height: 900 }, permissions: opts.denied ? [] : ['geolocation'], geolocation: opts.geolocation ?? { ...ULWE, accuracy: 15 } });
  // the map preview is an OpenStreetMap frame: not loaded in the test
  await ctx.route(u => !u.href.startsWith(base), r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await page.evaluate(c => window.mount(c), cfg);
  return { ctx, page };
};
const calls = (page, fn) => page.evaluate(f => window.__calls.filter(c => c.fn === f).map(c => c.args), fn);
const card = (page, name) => page.getByRole('article', { name: new RegExp(name) });

try {
  // 1. an HR assistant: sees both offices, cannot change them, may test a location
  {
    const { ctx, page } = await open({ me: 'hra', canManage: false, installed: true }, { geolocation: { latitude: 18.9755, longitude: 73.0290, accuracy: 12 } });
    await page.getByRole('heading', { name: 'Office locations' }).waitFor();
    const text = await page.locator('#root').innerText();
    check(/not used for Punch In \/ Punch Out yet/.test(text) && /office check: off/.test(text), 'the page says offices are not used for punches yet (office check off)');
    check(await card(page, 'Amuwa Ulwe Head Office').isVisible() && await card(page, 'Digitree Pune Office').isVisible(), 'both offices are listed');
    const ulwe = card(page, 'Amuwa Ulwe Head Office');
    const ulweText = await ulwe.innerText();
    check(/Pin waiting for confirmation/.test(ulweText) && /\bOff\b/.test(ulweText) && /from a public listing/.test(ulweText) && /18\.975002, 73\.028838/.test(ulweText),
      'Ulwe: pin waiting for confirmation, switched off, from a public listing', ulweText);
    check(/Radius: 100 m; accuracy accepted up to 50 m/.test(ulweText), 'the radius (100 m) and the accepted accuracy (50 m) are shown');
    check(await page.getByRole('button', { name: 'Add office' }).count() === 0, 'no "Add office" for a person who cannot change offices');
    for (const b of ['Edit details', 'Move the pin', 'Confirm the pin', 'Switch on']) check(await ulwe.getByRole('button', { name: b, exact: true }).count() === 0, `no "${b}" button for the HR assistant`);
    await ulwe.getByRole('button', { name: 'Test my location', exact: true }).click();
    await ulwe.getByRole('button', { name: 'Test my location here' }).click();
    await ulwe.getByText(/about \d+ m from the pin/).waitFor();
    const result = await ulwe.getByText(/about \d+ m from the pin/).innerText();
    check(/^Within the office radius/.test(result), 'a reading about 60 m away with 12 m accuracy is inside the radius', result);
    const sent = (await calls(page, 'office_location_test'))[0];
    check(sent && sent.p_office === 'id-ULWE' && Math.abs(sent.p_lat - 18.9755) < 1e-6 && sent.p_accuracy === 12, 'the test sends the reading to the database, which works out the distance', sent);
    check((await calls(page, 'office_location_set_pin')).length + (await calls(page, 'office_location_verify')).length === 0, 'testing saves nothing');
    await ulwe.getByRole('button', { name: 'History', exact: true }).click();
    await ulwe.getByText('No changes recorded.').waitFor();
    check(true, 'the history opens for an HR assistant');
    await ctx.close();
  }

  // 2. the HR Department Head: confirms the seeded Ulwe pin by map review and switches the office on with a reason
  {
    const { ctx, page } = await open({ me: 'hrh', canManage: true, installed: true });
    const ulwe = card(page, 'Amuwa Ulwe Head Office');
    await ulwe.waitFor();
    await ulwe.getByRole('button', { name: 'Switch on', exact: true }).click();
    check(await ulwe.getByText('Confirm the pin before switching this office on.').isVisible(), 'an unconfirmed office cannot be switched on (the screen says why)');
    check(await ulwe.getByRole('button', { name: 'Switch the office on' }).count() === 0, 'no switch-on button while the pin is unconfirmed');
    await ulwe.getByRole('button', { name: 'Confirm the pin', exact: true }).click();
    const confirmBtn = ulwe.getByRole('button', { name: 'Confirm the pin (map review)' });
    check(await confirmBtn.isDisabled(), 'map review needs a note before it can be confirmed');
    await ulwe.getByLabel(/How you checked it/).fill('Pin sits on Shagun Insignia, Sector 19, matching the address');
    await confirmBtn.click();
    await ulwe.getByText('Pin confirmed', { exact: true }).waitFor();
    const v = (await calls(page, 'office_location_verify'))[0];
    check(v.p_office === 'id-ULWE' && v.p_method === 'MAP_REVIEW' && v.p_lat === null && /Shagun Insignia/.test(v.p_note), 'map review sends the note and no position', v);
    check(/Confirmed: .* by Harish HR Head by map review/.test(await ulwe.innerText()), 'the card says who confirmed it and how');
    check(await ulwe.getByRole('button', { name: 'Confirm the pin', exact: true }).count() === 0, 'a confirmed pin has no "Confirm the pin" button');
    await ulwe.getByRole('button', { name: 'Switch on', exact: true }).click();
    const on = ulwe.getByRole('button', { name: 'Switch the office on' });
    check(await on.isDisabled(), 'switching on needs a reason');
    await ulwe.getByLabel(/Reason/).fill('Pin confirmed, start shadow checks');
    await on.click();
    await ulwe.getByRole('button', { name: 'Switch off', exact: true }).waitFor();
    const act = (await calls(page, 'office_location_set_active'))[0];
    check(act.p_active === true && act.p_reason === 'Pin confirmed, start shadow checks', 'switch-on sends the reason', act);
    check(/\bOn\b/.test(await ulwe.locator('header').innerText()), 'the office shows as on');
    await ulwe.getByRole('button', { name: 'History', exact: true }).click();
    await ulwe.getByText('Switched on').waitFor();
    check(await ulwe.getByText('Pin confirmed').count() >= 1, 'the history lists the confirmation and the switch-on');
    await ctx.close();
  }

  // 3. a pin captured on site from five readings; the person who set it is told someone else must confirm it
  {
    const { ctx, page } = await open({ me: 'hrh', canManage: true, installed: true }, { geolocation: { latitude: 18.703450, longitude: 73.686200, accuracy: 9 } });
    const pune = card(page, 'Digitree Pune Office');
    await pune.waitFor();
    await pune.getByRole('button', { name: 'Move the pin', exact: true }).click();
    await pune.getByRole('button', { name: 'Capture current location' }).click();
    // five readings arrive about two seconds apart (the screen keeps one every two seconds)
    for (let i = 1; i <= 5; i++) {
      await page.waitForTimeout(2150);
      await ctx.setGeolocation({ latitude: 18.703450 + i * 0.000002, longitude: 73.686200 - i * 0.000002, accuracy: i === 3 ? 35 : 8 + i });
    }
    await pune.getByRole('button', { name: 'Save this pin' }).waitFor({ timeout: 20000 });
    const ptext = await pune.innerText();
    check(/Reading 5: accuracy/.test(ptext), 'five readings are listed', ptext);
    check(/\(not used\)/.test(ptext), 'a reading above 20 m is shown as not used');
    check(/Pin from [34] readings: 18\.7034\d+, 73\.6861\d+/.test(ptext) && /m from the current pin/.test(ptext), 'the combined pin and its distance from the current pin are shown', ptext);
    await pune.getByRole('button', { name: 'Save this pin' }).click();
    await pune.getByText(/captured on site/).waitFor();
    const pin = (await calls(page, 'office_location_set_pin'))[0];
    check(pin.p_method === 'ON_SITE_CAPTURE' && pin.p_accuracy <= 20 && Math.abs(pin.p_lat - 18.70345) < 0.0001, 'the on-site pin is sent with its method and accuracy', pin);
    const after = await pune.innerText();
    check(/Pin waiting for confirmation/.test(after) && /captured on site/.test(after) && /by Harish HR Head/.test(after), 'the new pin waits for confirmation and names who set it', after);
    await pune.getByRole('button', { name: 'Confirm the pin', exact: true }).click();
    check(await pune.getByText(/You set this pin, so another authorised person/).isVisible(), 'the person who set the pin is asked to get someone else to confirm it');
    check(await pune.getByRole('button', { name: /Confirm the pin \(map review\)|Confirm the pin with this reading/ }).count() === 0, 'and has no confirm button');
    await ctx.close();
  }

  // 4. the database update has not been run yet
  {
    const { ctx, page } = await open({ me: 'hrh', canManage: true, installed: false });
    await page.getByText(/Office locations are not available yet/).waitFor();
    check(/migration 20270411000100/.test(await page.locator('#root').innerText()), 'before the database update: a plain message naming the update, not an error');
    await ctx.close();
  }

  // 5. the database refuses (for example a recruiter opening the page): its message is shown with a retry
  {
    const { ctx, page } = await open({ me: 'rec', canManage: false, installed: true, forbidden: true });
    await page.getByText('Only HR and the Managing Director can see office locations.').waitFor();
    check(await page.getByRole('button', { name: 'Try again' }).isVisible(), 'a refusal shows the database message and "Try again"');
    check(!/FORBIDDEN/.test(await page.locator('#root').innerText()), 'the error code prefix is not shown');
    await ctx.close();
  }

  // 6. location blocked in the browser: a clear instruction, nothing sent
  {
    const { ctx, page } = await open({ me: 'hra', canManage: false, installed: true }, { denied: true });
    const ulwe = card(page, 'Amuwa Ulwe Head Office');
    await ulwe.waitFor();
    await ulwe.getByRole('button', { name: 'Test my location', exact: true }).click();
    await ulwe.getByRole('button', { name: 'Test my location here' }).click();
    await ulwe.getByText(/Location permission is blocked/).waitFor({ timeout: 25000 });
    check((await calls(page, 'office_location_test')).length === 0, 'location blocked: the screen explains how to allow it and sends nothing');
    await ctx.close();
  }

  // 7. phone width
  {
    const { ctx, page } = await open({ me: 'hrh', canManage: true, installed: true }, { viewport: { width: 360, height: 780 } });
    const ulwe = card(page, 'Amuwa Ulwe Head Office');
    await ulwe.waitFor();
    await ulwe.getByRole('button', { name: 'Confirm the pin', exact: true }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(overflow <= 0, 'no sideways scrolling at 360 px with a panel open', overflow);
    await ctx.close();
  }

  check(errors.length === 0, 'no page errors', errors);
  console.log(`\nOFFICE LOCATIONS BROWSER CHECKS PASSED (${passed})`);
} catch (e) {
  if (!process.exitCode) { console.error(e); process.exitCode = 1; }
} finally {
  await browser.close();
  srv.close();
}
