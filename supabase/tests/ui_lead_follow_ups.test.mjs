// Browser test of the follow-ups (the lead's tab and the list), the three new lead fields and "Packages and prices" (docs/LEAD_FOLLOW_UPS.md): the real screens in Chromium with the API answered in the page.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the follow-ups browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const supa = path.resolve('supabase/tests/ui/lead_upload_supabase_stub.ts');
const auth = path.resolve('supabase/tests/ui/lead_upload_auth_stub.tsx');
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_follow_ups_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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
const SHOTS = process.env.SHOTS_DIR;
try {
  for (const width of [1280, 390]) {
    const at = `${width}px`;
    // a zone that is not the server's: what is typed is the person's own clock
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin);
    const sent = (method, end) => page.evaluate(([m, e]) => window.__calls.filter(c => c.method === m && c.path.endsWith(e)), [method, end]);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${width}.png`), fullPage: true }); };
    const local = days => page.evaluate(d => { const x = new Date(Date.now() + d * 86_400_000); x.setHours(10, 30, 0, 0); return { typed: new Date(x.getTime() - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 16), iso: x.toISOString() }; }, days);

    // ---- the tab of a lead
    await page.evaluate(() => window.mountLead());
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    await page.getByTestId('followup-planner').waitFor();
    const planned = page.getByTestId('fu-planned');
    check((await planned.count()) === 1 && /Overdue/.test(await planned.innerText()) && /Demo/.test(await planned.innerText()) && /Show the calling bot/.test(await planned.innerText()), `${at}: a planned follow-up shows its state, purpose and notes`);
    check(await page.getByTestId('fu-new-save').isDisabled(), `${at}: nothing is planned without a date`);
    const d3 = await local(3);
    await page.getByTestId('fu-new-at').fill(d3.typed);
    await page.getByTestId('fu-new-purpose').selectOption('QUOTATION');
    await page.getByTestId('fu-new-notes').fill('Send the price');
    await page.getByTestId('fu-new-save').click();
    await planned.nth(1).waitFor();
    let c = await sent('POST', '/follow-ups');
    check(c.length === 1 && c[0].body.dueAt === d3.iso && c[0].body.purpose === 'QUOTATION' && c[0].body.notes === 'Send the price', `${at}: a follow-up is planned at the time that was typed, with its time zone`, c);
    check((await page.getByTestId('fu-new-at').inputValue()) === '', `${at}: the form is empty again`);

    await planned.first().getByTestId('fu-result').click();
    check(await page.getByTestId('fu-close-save').isDisabled(), `${at}: a result needs what happened and the notes`);
    await page.getByTestId('fu-close-outcome').selectOption('CONNECTED');
    await page.getByTestId('fu-close-summary').fill('Wants the yearly plan');
    await page.getByTestId('fu-next-notes').fill('Yearly price');
    check(await page.getByTestId('fu-close-save').isDisabled(), `${at}: notes for the next follow-up without its date are not lost silently`);
    const d1 = await local(1);
    await page.getByTestId('fu-next-at').fill(d1.typed);
    await page.getByTestId('fu-next-purpose').selectOption('PRICE');
    await shot('result');
    check(await fits(), `${at}: no sideways scrolling`);
    await page.evaluate(() => { window.__fail = 'This follow-up is already closed.'; });
    await page.getByTestId('fu-close-save').click();
    await page.getByText('This follow-up is already closed.').first().waitFor();
    check((await page.getByTestId('fu-close-summary').inputValue()) === 'Wants the yearly plan', `${at}: a refusal says why and keeps what was typed`);
    await page.evaluate(() => { window.__fail = null; });
    await page.getByTestId('fu-close-save').click();
    await page.getByTestId('fu-closed').waitFor();
    c = await sent('POST', '/f1/close');
    check(c.length === 2 && c[1].body.outcome === 'CONNECTED' && c[1].body.channel === 'CALL' && c[1].body.next.dueAt === d1.iso && c[1].body.next.purpose === 'PRICE', `${at}: the result and the next follow-up go together`, c);
    check(/Done/.test(await page.getByTestId('fu-closed').innerText()) && /Wants the yearly plan/.test(await page.getByTestId('fu-closed').innerText()) && /Price discussion/.test(await planned.first().innerText()), `${at}: the closed one keeps its result, the next one is on top`);
    await page.waitForFunction(iso => (document.querySelector('[data-testid="lead-summary"]')?.textContent ?? '').includes(new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })), d1.iso);
    check(true, `${at}: the top of the lead shows the new date`);

    await planned.first().getByTestId('fu-change').click();
    await page.getByTestId('fu-edit-notes').fill('Yearly price, 10 % off');
    await page.getByTestId('fu-edit-save').click();
    await page.getByText('Yearly price, 10 % off').waitFor();
    c = await sent('PATCH', '/f3');
    check(c.length === 1 && c[0].body.dueAt === d1.iso && c[0].body.notes === 'Yearly price, 10 % off', `${at}: a planned follow-up can be changed`, c);
    await planned.first().getByTestId('fu-cancel').click();
    await page.getByTestId('fu-cancel-reason').fill('Bought already');
    await page.getByTestId('fu-cancel-save').click();
    await page.getByTestId('fu-closed').nth(1).waitFor();
    check(/Cancelled/.test(await page.getByTestId('fu-closed').allInnerTexts().then(x => x.join())) && (await planned.count()) === 1, `${at}: "Not needed" closes it with the reason`);
    await shot('tab');

    // ---- a second number, the website and the state
    await page.getByRole('tab', { name: 'Customer Information' }).click();
    check((await page.locator('#edit-state').inputValue()) === 'Gujarat', `${at}: the lead form shows the saved state`);
    await page.locator('#edit-alternatePhone').fill('0261 2345678');
    await page.locator('#edit-website').fill('www.example.com');
    await page.getByRole('button', { name: 'Save changes' }).first().click();
    await page.waitForFunction(() => window.__calls.some(x => x.method === 'PATCH' && x.path === '/pipeline/leads/L1'));
    c = await sent('PATCH', '/pipeline/leads/L1');
    check(c.length === 1 && JSON.stringify(c[0].body) === JSON.stringify({ alternatePhone: '0261 2345678', website: 'www.example.com' }), `${at}: only the changed fields are sent`, c);

    // ---- read only
    await page.evaluate(() => { window.__readOnly = true; window.mountLead(); });
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    await page.getByTestId('fu-locked').waitFor();
    check((await page.getByTestId('fu-result').count()) === 0 && (await page.getByTestId('fu-new-form').count()) === 0, `${at}: somebody who may not change the lead only reads`);
    await page.evaluate(() => { window.__readOnly = false; });

    // ---- the list over all leads
    await page.evaluate(() => window.mountLeads());
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    await page.getByTestId('fuv-empty').waitFor();
    check(/today/.test(await page.getByTestId('fuv-empty').innerText()) && /1/.test(await page.getByTestId('fuv-upcoming').innerText()), `${at}: the list opens on today, with the counts of the other days`);
    await page.getByTestId('fuv-upcoming').click();
    await page.getByTestId('fuv-row').waitFor();
    check(/Ravi Traders/.test(await page.getByTestId('fuv-row').innerText()) && /Asha Sales/.test(await page.getByTestId('fuv-row').innerText()) && /Quotation/.test(await page.getByTestId('fuv-row').innerText()), `${at}: a row says who, when and what for`);
    await page.getByTestId('fuv-owner').selectOption('u1');
    await page.waitForFunction(() => window.__calls.some(x => x.path === '/pipeline/follow-ups' && /ownerId=u1/.test(x.query)));
    check(await fits(), `${at}: the list fits`);
    await page.getByTestId('fuv-result').click();
    await page.getByTestId('fu-close-outcome').selectOption('NO_ANSWER');
    await page.getByTestId('fu-close-summary').fill('Rang twice');
    await shot('list');
    await page.getByTestId('fu-close-save').click();
    await page.getByTestId('fuv-empty').waitFor();
    await page.getByTestId('fuv-closed').click();
    await page.getByTestId('fuv-row').first().waitFor();
    check((await page.getByTestId('fuv-row').allInnerTexts()).some(x => /Not reached/.test(x) && /Rang twice/.test(x)), `${at}: a result can be added from the list, and is under Closed`);
    await page.getByTestId('fuv-open').first().click();
    await page.getByTestId('workspace-tabs').waitFor();
    check(true, `${at}: a row opens the lead`);

    // ---- the same list next to the leads page of a Team Lead or a Department Head
    await page.evaluate(() => window.mountManager());
    check(await page.getByText('The team list').isVisible(), `${at}: the manager's own list of leads opens first, unchanged`);
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    await page.getByTestId('fuv-closed').click();
    await page.getByTestId('fuv-row').first().waitFor();
    const lists = () => page.evaluate(() => window.__calls.filter(x => x.path === '/pipeline/follow-ups').length);
    await page.getByTestId('fuv-open').first().click();
    await page.getByRole('dialog').getByTestId('workspace-tabs').waitFor();
    const read = await lists();
    await page.keyboard.press('Escape');
    await page.waitForFunction(n => window.__calls.filter(x => x.path === '/pipeline/follow-ups').length === n + 1, read);
    check((await page.getByRole('dialog').count()) === 0 && (await page.getByTestId('fuv-closed').getAttribute('aria-pressed')) === 'true' && await fits(), `${at}: the lead opens over the list; closing it reads the list again and keeps the filter`);

    await page.getByRole('tab', { name: 'Reports' }).click();
    await page.getByTestId('report-tab-activity').waitFor();
    await page.getByTestId('report-table').getByText('Asha Sales').waitFor();
    check(await fits(), `${at}: a Team Lead and a Department Head have the Sales reports next to their leads`);

    // ---- the reminder of a follow-up opens the lead, on whatever screen the person is
    const due = { type: 'LEAD_FOLLOW_UP_DUE', entityType: 'customer', entityId: 'L1' };
    await page.evaluate(() => window.mountHost(true));
    await page.getByText('Another screen').waitFor();
    await page.waitForTimeout(50);
    check((await page.getByRole('dialog').count()) === 0 && await page.evaluate(n => window.openNotification(n), due), `${at}: a reminder is about a lead that can be opened`);
    await page.getByRole('dialog').getByTestId('workspace-tabs').waitFor();
    await shot('reminder');
    check(await page.getByRole('dialog').getByText('Ravi Traders').first().isVisible() && await fits(), `${at}: the lead opens over the screen`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    check(await page.getByText('Another screen').isVisible(), `${at}: closing it goes back to the screen`);
    await page.evaluate(() => window.mountHost(false));
    await page.waitForTimeout(50);
    await page.evaluate(n => window.openNotification(n), due);
    await page.waitForTimeout(150);
    check((await page.getByRole('dialog').count()) === 0, `${at}: nothing opens for somebody who is signed out`);

    // ---- Add Lead
    await page.evaluate(() => window.mountAdd());
    await page.locator('#lead-name').waitFor();
    check((await page.locator('#lead-state').count()) === 1 && (await page.locator('#lead-alternatePhone').count()) === 1 && (await page.locator('#lead-website').count()) === 1, `${at}: Add Lead has the three fields`);

    // ---- packages and prices
    await page.evaluate(() => window.mountPackages());
    await page.getByTestId('pkg-add').click();
    await page.getByTestId('pkg-serviceName').fill('Review Bot');
    await page.getByTestId('pkg-price').fill('-5');
    await page.getByTestId('pkg-save').click();
    await page.getByText('Enter the price.').waitFor();
    check((await sent('POST', '/catalog/packages')).length === 0, `${at}: a wrong price is stopped in the form`);
    await page.getByTestId('pkg-price').fill('1500');
    await page.getByTestId('pkg-serviceCode').selectOption('AI_CALLING');
    await page.getByTestId('pkg-save').click();
    await page.getByText('Review Bot (PKG-NEW) added.').waitFor();
    c = await sent('POST', '/catalog/packages');
    check(c.length === 1 && c[0].body.price === 1500 && c[0].body.plan === 'MONTHLY' && c[0].body.gstRate === 18 && c[0].body.serviceCode === 'AI_CALLING' && c[0].body.packageId === undefined && c[0].body.reason === undefined, `${at}: a package is added with its price, GST and service`, c);
    await page.getByRole('button', { name: 'Change P1' }).click();
    check((await page.getByTestId('pkg-reason').count()) === 0, `${at}: the reason is asked only when the price changes`);
    await page.getByTestId('pkg-price').fill('1200');
    await page.getByTestId('pkg-reason').fill('New year price');
    await page.getByTestId('pkg-serviceCode').selectOption('AI_CALLING');
    check(/Link the 1 other package/.test(await page.getByTestId('pkg-form').innerText()), `${at}: linking a service offers the other plans of the same name`);
    await shot('package');
    check(await fits(), `${at}: the form fits`);
    await page.getByTestId('pkg-save').click();
    await page.getByText('The service was also set for 1 other package').waitFor();
    c = await sent('PATCH', '/P1/details');
    check(c.length === 1 && JSON.stringify(Object.keys(c[0].body).sort()) === JSON.stringify(['price', 'reason', 'sameService', 'serviceCode']) && c[0].body.price === 1200, `${at}: only what changed is sent`, c);
    await page.getByRole('button', { name: 'Price history of P1' }).click();
    await page.getByTestId('pkg-history').getByText('New year price').waitFor();
    const h = await page.getByTestId('pkg-history').innerText();
    check(/₹1,000 → ₹1,200/.test(h) && /Managing Director/.test(h) && !/GST/.test(h), `${at}: the history says from what to what, who and why`, h);
    await page.getByTestId('pkg-search').fill('smart');
    check((await page.locator('tbody tr').count()) === 1, `${at}: the list can be searched`);
    check(errors.length === 0, `${at}: no page errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} follow-ups and packages browser checks passed`);
