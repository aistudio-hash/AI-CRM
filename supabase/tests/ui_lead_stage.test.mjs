// Browser test of the lead page's "Sales stage" section (20270529000100): the current stage, the stages it may move to, the checks before anything is sent
// (a reason when the lead is lost, a note for Other and for a reopening), what is sent, the history (newest first, automatic changes marked), a server refusal
// shown as it is, a converted customer (locked), the roles that do not work the lead (nothing shown) and an old database (a note). Desktop and phone width.
// The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the lead stage browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_stage_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const LEAD = '11111111-1111-4111-8111-111111111111';
const REASONS = [{ code: 'NOT_NOW', label: 'Not now' }, { code: 'PRICE_TOO_HIGH', label: 'Price is too high' }, { code: 'OTHER', label: 'Other' }];
const OPEN = ['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION'];
const fresh = () => ({
  calls: [], mode: 'ok', saveFail: null, stage: 'ASSIGNED', canChange: true,
  history: [{ id: 'h1', fromStage: null, toStage: 'ASSIGNED', changedAt: '2026-12-19T09:00:00+05:30', source: 'AUTO', reasonCode: null, reasonLabel: null, note: 'Demo booked', author: { id: 'u1', fullName: 'Member A' } }]
});
let state = fresh();
const info = () => ({
  stage: state.stage, lifecycleStage: state.stage === 'LOST' ? 'LOST' : state.stage === 'WON' ? 'CUSTOMER' : 'LEAD', canChange: state.canChange,
  next: !state.canChange ? [] : state.stage === 'LOST' ? OPEN : [...OPEN.filter(s => s !== state.stage), 'LOST'], lostReasons: REASONS, history: state.history
});
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res, body) {
  const p = new URL(req.url, 'http://x').pathname.replace('/api/v1', '');
  state.calls.push({ method: req.method, path: p, body });
  if (state.mode === 'old') return fail(res, 503, 'SERVICE_UNAVAILABLE', 'This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.');
  if (state.mode === 'hidden') return fail(res, 404, 'NOT_FOUND', 'Customer not found.');
  if (p === `/pipeline/customers/${LEAD}/stage` && req.method === 'GET') return ok(res, info());
  if (p === `/pipeline/customers/${LEAD}/stage` && req.method === 'POST') {
    if (state.saveFail) return fail(res, state.saveFail.status, state.saveFail.code, state.saveFail.message);
    const lost = REASONS.find(r => r.code === body.reasonCode);
    state.history.unshift({ id: `h${state.history.length + 1}`, fromStage: state.stage, toStage: body.stage, changedAt: '2026-12-19T11:00:00+05:30', source: 'SALES',
      reasonCode: body.reasonCode ?? null, reasonLabel: lost ? lost.label : null, note: body.note ?? null, author: { id: 'u1', fullName: 'Member A' } });
    state.stage = body.stage;
    return ok(res, info());
  }
  return fail(res, 404, 'NOT_FOUND', 'no fake');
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
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const posts = () => state.calls.filter(c => c.method === 'POST');
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.dismiss(); });
    const open = async () => { await page.goto(base); await page.evaluate(id => window.mountStage(id), LEAD); };

    state = fresh();
    await open();
    await page.getByTestId('stage-current').waitFor();
    check(/Assigned/.test(await page.getByTestId('stage-current').innerText()) && (await page.getByTestId('stage-entry').count()) === 1, `${label}: the current stage and the first history entry are shown`);
    const opts = await page.getByLabel('Move to').locator('option').allInnerTexts();
    check(opts.includes('Contacted') && opts.includes('Lost') && !opts.includes('Won') && !opts.includes('Assigned'), `${label}: the stage list holds the stages it may move to (never Won, never the current one)`, opts);

    // nothing chosen: nothing sent
    check(await page.getByRole('button', { name: 'Save stage' }).isDisabled(), `${label}: Save stage waits for a stage`);

    // a plain move with a note
    await page.getByLabel('Move to').selectOption('CONTACTED');
    await page.getByLabel('Note (optional)').fill('spoke to the owner');
    await page.getByRole('button', { name: 'Save stage' }).click();
    await page.getByRole('status').filter({ hasText: 'Stage saved.' }).waitFor();
    check(posts().length === 1 && posts()[0].body.stage === 'CONTACTED' && posts()[0].body.note === 'spoke to the owner' && posts()[0].body.reasonCode === null && !('ownerId' in posts()[0].body),
      `${label}: the stage and the note are sent, nothing else`, posts()[0]?.body);
    check(/Contacted/.test(await page.getByTestId('stage-current').innerText()), `${label}: the stage shown follows`);
    const first = await page.getByTestId('stage-entry').first().innerText();
    check(/Assigned → Contacted/.test(first) && /spoke to the owner/.test(first) && /Member A/.test(first) && (await page.getByTestId('stage-entry').count()) === 2, `${label}: the history has the new entry first, with its note and author`, first);
    const auto = await page.getByTestId('stage-entry').nth(1).innerText();
    check(/automatic/.test(auto) && /Demo booked/.test(auto), `${label}: an automatic change is marked as such, with what moved it`, auto);

    // lost: a reason first
    await page.getByLabel('Move to').selectOption('LOST');
    await page.getByRole('button', { name: 'Save stage' }).click();
    check(/Choose why the lead was lost/.test(await page.getByRole('alert').innerText()) && posts().length === 1, `${label}: lost without a reason is refused on the screen, nothing is sent`);
    await page.getByLabel('Why was the lead lost?').selectOption('OTHER');
    await page.getByRole('button', { name: 'Save stage' }).click();
    check(/Say why the lead was lost/.test(await page.getByRole('alert').innerText()) && posts().length === 1, `${label}: Other needs a few words`);
    await page.getByLabel('Say why').fill('closed the shop');
    await page.getByRole('button', { name: 'Save stage' }).click();
    await page.getByText('Reason: Other').waitFor();
    check(posts()[1].body.stage === 'LOST' && posts()[1].body.reasonCode === 'OTHER' && posts()[1].body.note === 'closed the shop', `${label}: lost is sent with its reason and note`, posts()[1]?.body);
    check(/Lost/.test(await page.getByTestId('stage-current').innerText()), `${label}: the lead shows as Lost`);

    // reopening needs a note
    const opts2 = await page.getByLabel('Move to').locator('option').allInnerTexts();
    check(!opts2.includes('Lost') && opts2.includes('Interested'), `${label}: a lost lead can only be reopened`, opts2);
    await page.getByLabel('Move to').selectOption('INTERESTED');
    await page.getByRole('button', { name: 'Save stage' }).click();
    check(/Say why the lead is being reopened/.test(await page.getByRole('alert').innerText()) && posts().length === 2, `${label}: reopening without a note is refused on the screen`);

    // a refusal from the server is shown as it is
    state.saveFail = { status: 409, code: 'CONFLICT', message: 'This lead is with Accounts for payment confirmation.' };
    await page.getByLabel('Why is it being reopened?').fill('they called back');
    await page.getByRole('button', { name: 'Save stage' }).click();
    await page.getByText('with Accounts for payment confirmation').waitFor();
    state.saveFail = null;
    await page.getByRole('button', { name: 'Save stage' }).click();
    await page.getByRole('status').filter({ hasText: 'Stage saved.' }).waitFor();
    check(/Interested/.test(await page.getByTestId('stage-current').innerText()) && posts().length === 4, `${label}: after the refusal the same form saves`);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page`);
    check(errors.length === 0, `${label}: no script errors and no native dialogs`, errors);

    // converted: locked
    state = fresh(); state.stage = 'WON'; state.canChange = false;
    await open();
    await page.getByTestId('stage-locked').waitFor();
    check(/follows Accounts and Support/.test(await page.getByTestId('stage-locked').innerText()) && (await page.getByRole('button', { name: 'Save stage' }).count()) === 0, `${label}: a converted customer cannot change stage`);
    // with Accounts for payment confirmation
    state = fresh(); state.canChange = false;
    await open();
    await page.getByTestId('stage-locked').waitFor();
    check(/with Accounts/.test(await page.getByTestId('stage-locked').innerText()), `${label}: with Accounts for payment confirmation the form is replaced by a note`);

    // an older database: a note, nothing else
    state = fresh(); state.mode = 'old';
    await open();
    await page.getByTestId('stage-needs-update').waitFor();
    check(/database update/.test(await page.getByTestId('stage-needs-update').innerText()) && (await page.getByRole('alert').count()) === 0, `${label}: before the migration is run the section says so and the page is not broken`);
    // a role that does not work the lead
    state = fresh(); state.mode = 'hidden';
    await open();
    await page.waitForTimeout(300);
    check((await page.locator('#root').innerText()).trim() === '', `${label}: a role that does not work the lead sees nothing`);
    await ctx.close();
  }
  console.log(`=== ${passed} LEAD STAGE BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
