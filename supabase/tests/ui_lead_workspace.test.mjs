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
const NINE = 'Overview|Customer Information|Contact History|Product Pitch|Packages & Pricing|Demos|Follow-ups|Quotations|Activity Timeline';
let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e).split('\n')[0]); server.close(); process.exit(0); }
try {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', e => console.error('page error:', e.message));
    await page.goto(origin);
    await page.evaluate(() => window.mountWorkspace());
    await page.getByTestId('workspace-tabs').waitFor();
    const names = await page.getByRole('tab').allTextContents();
    check(names.join('|') === NINE, `${width}px: a lead opens as the nine tabs`, names);
    check(await page.getByTestId('stage-current').count() === 1, `${width}px: Overview shows the sales stage`);
    check((await page.getByText('First call went well').count()) === 1, `${width}px: Overview shows the last conversation`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px: no sideways scrolling`);
    // keyboard: arrow keys move between tabs
    await page.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    check((await page.getByRole('tab', { name: 'Customer Information' }).getAttribute('aria-selected')) === 'true', `${width}px: the arrow key moves to the next tab`);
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
    await page.getByRole('tab', { name: 'Demos' }).click();
    await page.getByTestId('demo-section').waitFor();
    check((await page.getByTestId('demo-lifecycle').textContent()).trim() === 'scheduled' && (await page.getByText('Meera Rao').count()) === 1, `${width}px: the Demo tab shows the demo and its Business Associate`);
    await page.getByRole('tab', { name: 'Quotations' }).click();
    await page.getByTestId('quotes-section').waitFor();
    check((await page.getByTestId('quote-row').count()) === 2 && (await page.getByText('Waiting for approval').count()) === 1, `${width}px: the Quotations tab lists the lead's quotations and the one waiting for approval`);
    const reads = await page.evaluate(() => window.__calls.filter(c => c.method !== 'GET' && (c.path.includes('/quotations') || c.path.includes('/demo-pipeline'))));
    check(reads.length === 0, `${width}px: the two tabs only read`, reads);
    await page.evaluate(() => { window.__noDemo = true; });
    await page.getByRole('tab', { name: 'Demos' }).click();
    await page.getByTestId('demo-empty').waitFor();
    check(true, `${width}px: a lead with no demo says so`);
    await page.getByRole('tab', { name: 'Activity Timeline' }).click();
    check((await page.getByText('Lead created').count()) >= 1 && (await page.getByText(/· Asha Sales ·/).count()) >= 1, `${width}px: Activity Timeline lists the activity`);
    await page.getByRole('tab', { name: 'Customer Information' }).click();
    check((await page.getByText('ravi@example.com').count()) === 1, `${width}px: Customer Information shows the details`);
    await ctx.close();
  }
  // --- the same workspace on both screens: the pop-up of the heads and the salesperson's own lead page
  for (const mount of ['mountWorkspace', 'mountEdit']) for (const width of [1280, 390]) {
    const at = `${mount === 'mountEdit' ? 'lead page' : 'pop-up'} ${width}px`;
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', e => console.error('page error:', e.message));
    const tab = name => page.getByRole('tab', { name, exact: true });
    const selected = async name => (await tab(name).getAttribute('aria-selected')) === 'true';
    const focused = id => page.waitForFunction(t => document.activeElement?.getAttribute('data-testid') === t || document.activeElement?.id === t, id, { timeout: 5000 });
    const sent = (method, end) => page.evaluate(([m, e]) => window.__calls.filter(c => c.method === m && c.path.endsWith(e)), [method, end]);
    await page.goto(origin);
    await page.evaluate(m => window[m](), mount);
    await page.getByTestId('workspace-tabs').waitFor();
    check((await page.getByRole('tab').allTextContents()).join('|') === NINE, `${at}: the nine tabs`);
    await page.getByTestId('lead-summary').getByText('Assigned', { exact: true }).waitFor();
    const facts = (await page.getByTestId('lead-summary').innerText()).replace(/\s+/g, ' ');
    check(['Ravi Traders', 'Ravi Patel', '9829012345', 'Asha Sales', 'Sales Automation', 'Assigned', 'Referral', 'Next follow-up -'].every(x => facts.includes(x)), `${at}: the eight facts are at the top`, facts);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${at}: no sideways scrolling`);
    check((await page.getByTestId('lead-actions').getByRole('link').allInnerTexts()).map(t => t.trim()).join() === 'Call,WhatsApp' && (await page.getByTestId('lead-actions').getByRole('button').count()) === 7, `${at}: call, WhatsApp and the seven actions`);

    await page.getByTestId('act-interaction').click();
    await focused('contact-channel');
    check(await selected('Contact History'), `${at}: "Add interaction" opens the contact form, ready to type`);
    await page.getByTestId('contact-summary').fill('Half a note');

    await page.getByTestId('act-pitch').click();
    await page.getByRole('form', { name: 'Record a pitch' }).waitFor();
    check(await selected('Product Pitch'), `${at}: "Pitch product" opens the pitch form`);
    await page.fill('#pitch-response', 'Wants a demo first');
    await page.fill('#pitch-next', 'Send the brochure');
    await page.fill('#pitch-follow', '2099-02-01T11:00');
    await page.getByRole('button', { name: 'Save pitch' }).click();
    await page.getByTestId('pitch-entry').waitFor();
    check((await sent('POST', '/pitches')).length === 1 && (await page.getByText('Wants a demo first').count()) === 1, `${at}: the pitch is saved and listed`);

    await tab('Contact History').click();
    check((await page.getByTestId('contact-summary').inputValue()) === 'Half a note', `${at}: a half-written note is still there after looking at another tab`);

    await page.getByTestId('act-price').click();
    await focused('price-package-0');
    check(await selected('Packages & Pricing'), `${at}: "Add package & price" opens the price form`);

    await page.getByTestId('act-followup').click();
    await focused('followup-at');
    check(await tab('Follow-ups').evaluate(t => { const b = t.parentElement.getBoundingClientRect(); const r = t.getBoundingClientRect(); return r.left >= b.left - 1 && r.right <= b.right + 1; }), `${at}: the opened tab is slid into view`);
    check((await page.getByTestId('followup-next').innerText()).includes('Not planned'), `${at}: a lead without a follow-up says so`);
    await page.getByTestId('followup-list').waitFor();
    check(/Send the brochure/.test(await page.getByTestId('followup-list').innerText()) && /Pitch/.test(await page.getByTestId('followup-list').innerText()), `${at}: Follow-ups lists what was noted with the pitch`);
    await page.getByTestId('followup-at').evaluate(e => e.removeAttribute('min'));
    await page.getByTestId('followup-at').fill('2020-01-01T10:00');
    await page.getByTestId('followup-save').click();
    await page.getByText('Choose a date and time in the future.').waitFor();
    check((await sent('PATCH', '/pipeline/leads/L1')).length === 0, `${at}: a past date is refused and nothing is sent`);
    await page.getByTestId('followup-at').fill('2099-01-05T10:30');
    await page.getByTestId('followup-save').click();
    await page.getByTestId('followup-clear').waitFor();
    const p1 = (await sent('PATCH', '/pipeline/leads/L1')).at(-1);
    check(Object.keys(p1.body).join() === 'nextFollowUpAt' && new Date(p1.body.nextFollowUpAt).getFullYear() === 2099, `${at}: only the follow-up date is sent`, p1);
    check(/05 Jan/.test(await page.getByTestId('lead-summary').innerText()) && /Planned/.test(await page.getByTestId('followup-next').innerText()), `${at}: the new date shows at the top and on the tab`);
    await page.getByTestId('followup-clear').click();
    await page.getByTestId('followup-next').getByText('Not planned').waitFor();
    check((await sent('PATCH', '/pipeline/leads/L1')).at(-1).body.nextFollowUpAt === null, `${at}: the date can be removed`);

    await page.getByTestId('act-stage').click();
    await focused('stage-next');
    check(await selected('Overview'), `${at}: "Update stage" goes to the sales stage`);

    await page.getByTestId('act-demo').click();
    const booking = page.getByRole('dialog', { name: /demo/i }).last();
    await booking.waitFor();
    check(await selected('Demos'), `${at}: "Schedule demo" opens the CRM's booking window`);
    await page.keyboard.press('Escape');
    await booking.waitFor({ state: 'detached' });
    check((await page.evaluate(() => window.__closed)) === undefined && (await page.getByTestId('workspace-tabs').count()) === 1, `${at}: Escape closes the booking window only`);

    await page.getByTestId('act-quotation').click();
    const editor = page.getByTestId('lead-quotation-editor');
    await editor.locator('#qt-client').waitFor();
    await page.waitForFunction(() => /Ravi Patel/.test(document.querySelector('#qt-client')?.selectedOptions[0]?.textContent ?? ''));
    check(true, `${at}: "Create quotation" opens the quotation editor with this lead chosen`);
    await page.keyboard.press('Escape');
    check((await page.evaluate(() => window.__closed)) === undefined && (await editor.count()) === 1, `${at}: Escape does not throw the quotation away`);
    await page.evaluate(() => { window.__stage = 'QUOTATION_SENT'; }); // what the database does when the quotation is sent (20270710000100)
    await editor.getByRole('button', { name: 'Back to the lead' }).click();
    await editor.waitFor({ state: 'detached' });
    check(await selected('Quotations') && (await sent('POST', '/quotations')).length === 0, `${at}: back on the lead, nothing was saved by opening it`);
    await page.getByTestId('lead-summary').getByText('Quotation sent').waitFor();
    check(true, `${at}: the header follows the stage that sending the quotation moved`);
    await page.evaluate(() => { delete window.__stage; });
    await ctx.close();
  }

  // --- the salesperson's page: what is typed on one tab is kept, and "Save changes" works from any tab
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(origin);
    await page.evaluate(() => window.mountEdit());
    await page.getByTestId('workspace-tabs').waitFor();
    check((await page.getByTestId('lead-unsaved').count()) === 0, 'lead page: nothing to save when it opens');
    await page.getByRole('tab', { name: 'Customer Information' }).click();
    await page.fill('#edit-city', 'Vadodara');
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    check((await page.getByTestId('lead-unsaved').count()) === 1, 'lead page: an edit not saved yet is said on every tab');
    await page.getByTestId('followup-at').fill('2099-01-05T10:30');
    await page.getByTestId('followup-save').click();
    await page.getByTestId('followup-clear').waitFor();
    await page.getByRole('tab', { name: 'Customer Information' }).click();
    check((await page.inputValue('#edit-city')) === 'Vadodara' && (await page.inputValue('#edit-nextFollowUpAt')) === '2099-01-05T10:30', 'lead page: saving a follow-up keeps the typed city and brings the new date into the form');
    await page.evaluate(() => { window.__failLead = true; });
    await page.getByRole('tab', { name: 'Activity Timeline' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Enter a valid mobile number.').waitFor();
    check((await page.getByRole('tab', { name: 'Customer Information' }).getAttribute('aria-selected')) === 'true', 'lead page: a refused field opens the tab it is on');
    await page.evaluate(() => { window.__failLead = false; });
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Changes saved.').waitFor();
    const last = await page.evaluate(() => window.__calls.filter(c => c.method === 'PATCH').at(-1).body);
    check((await page.locator('#edit-state').count()) === 0, 'lead page: on a database without the state, the website and the second number, the fields are left out');
    check(last.city === 'Vadodara' && !('nextFollowUpAt' in last), 'lead page: only the edit is sent', last);
    check((await page.getByTestId('lead-unsaved').count()) === 0, 'lead page: saved');
    await ctx.close();
  }

  // --- roles and states: what is not open says so, nothing is hidden by accident
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(origin);
    await page.evaluate(() => { window.__noPitch = true; window.__demoClosed = true; window.__lead = { paymentWorkflow: 'PENDING_PAYMENT_CONFIRMATION' }; window.mountWorkspace(); });
    await page.getByTestId('workspace-tabs').waitFor();
    check(await page.getByTestId('act-interaction').isDisabled() && await page.getByTestId('act-followup').isDisabled() && await page.getByTestId('act-stage').isDisabled() && await page.getByTestId('act-price').isEnabled(),
      'with Accounts: the actions the database refuses are off');
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    await page.getByTestId('followup-missing').waitFor();
    check((await page.getByTestId('followup-save').count()) === 0, 'with Accounts: no follow-up form, and an unreadable part of the list is said');
    await page.getByRole('tab', { name: 'Product Pitch' }).click();
    await page.getByTestId('pitch-hidden').waitFor();
    await page.getByTestId('act-demo').click();
    await page.getByTestId('demo-closed').waitFor();
    check((await page.getByTestId('demo-book').count()) === 0 && (await page.getByRole('dialog').count()) === 1, 'a role that may not book demos sees the reason and no booking window');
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
