// Browser test of the Managing Director's Sales API screen (20270518000100): the integrations with what the other team may read, the empty and error
// states, creating one (departments with a Sales team only, at least one ticked, the key shown ONCE and never listed again), editing, disabling and
// enabling, a new key (the old one named as stopped), the recent requests, a refusal shown as it is, and no horizontal scrolling. Desktop and phone
// width. The API is a fake. Synthetic names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Sales API browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/sales_automation_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const DEPT_A = id(1), DEPT_B = id(2), DEPT_SUP = id(3);
const KEY_NEW = 'sak_' + 'N'.repeat(43), KEY_ROT = 'sak_' + 'R'.repeat(43);
const destinations = () => ({ departments: [
  { id: DEPT_A, name: 'Dept Alpha', ceo: null, ceoSales: null, ceoSupport: null, teams: [{ id: id(4), name: 'Alpha Sales', division: 'SALES', ceo: null, leads: [] }] },
  { id: DEPT_B, name: 'Dept Bravo', ceo: null, ceoSales: null, ceoSupport: null, teams: [{ id: id(5), name: 'Bravo Sales', division: 'SALES', ceo: null, leads: [] }] },
  { id: DEPT_SUP, name: 'Dept Support Only', ceo: null, ceoSales: null, ceoSupport: null, teams: [{ id: id(6), name: 'Support', division: 'SUPPORT', ceo: null, leads: [] }] }
] });
const integ = (n, name, extra = {}) => ({ id: id(n), name, status: 'ACTIVE', key_hint: 'ab12', rate_limit_per_minute: 120, share_employee_email: false, expires_at: null, created_at: '2026-12-01T10:00:00+05:30',
  updated_at: '2026-12-01T10:00:00+05:30', key_rotated_at: null, last_used_at: '2026-12-10T09:30:00+05:30', departments: [{ department_id: DEPT_A, department_name: 'Dept Alpha' }], ...extra });
let state;
const fresh = () => ({ calls: [], integrations: [integ(7, 'Sales Automation', { allow_lead_upload: false })], failList: null, failCreate: null });
state = fresh();
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  state.calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body });
  if (p === '/employee-transfers/destinations') return ok(res, destinations());
  if (p === '/sales-automation/integrations' && req.method === 'GET') return state.failList ? fail(res, state.failList.status, state.failList.code, state.failList.message) : ok(res, state.integrations);
  if (p === '/sales-automation/integrations' && req.method === 'POST') {
    if (state.failCreate) return fail(res, 422, 'VALIDATION_ERROR', state.failCreate);
    const made = integ(8, body.name, { key_hint: 'NNNN', rate_limit_per_minute: body.rateLimitPerMinute, share_employee_email: body.shareEmployeeEmail, expires_at: body.expiresAt ?? null, last_used_at: null,
      departments: body.departmentIds.map(d => ({ department_id: d, department_name: d === DEPT_A ? 'Dept Alpha' : 'Dept Bravo' })) });
    state.integrations.push(made);
    return ok(res, { integration: made, key: KEY_NEW });
  }
  const m = /^\/sales-automation\/integrations\/([^/]+)(\/rotate-key|\/audit|\/lead-upload)?$/.exec(p);
  if (m) {
    const i = state.integrations.find(x => x.id === m[1]);
    if (!i) return fail(res, 404, 'NOT_FOUND', 'Integration not found.');
    if (m[2] === '/audit') return ok(res, [
      { at: '2026-12-10T09:30:00+05:30', action: 'READ', endpoint: 'leads', rows: 50, detail: { filters: ['department_id', 'lead_status'] }, request_id: 'r1', ip: null },
      { at: '2026-12-10T09:31:00+05:30', action: 'SYNC', endpoint: 'leads_sync', rows: 12, detail: { filters: [] }, request_id: 'r2', ip: null }]);
    if (m[2] === '/lead-upload') { i.allow_lead_upload = body.allow; return ok(res, i); }
    if (m[2] === '/rotate-key') { i.key_hint = 'RRRR'; i.key_rotated_at = '2026-12-17T10:00:00+05:30'; return ok(res, { integration: i, key: KEY_ROT }); }
    if (req.method === 'PATCH') {
      if (body.status) i.status = body.status;
      if (body.name) i.name = body.name;
      if (body.departmentIds) i.departments = body.departmentIds.map(d => ({ department_id: d, department_name: d === DEPT_A ? 'Dept Alpha' : 'Dept Bravo' }));
      if (body.rateLimitPerMinute) i.rate_limit_per_minute = body.rateLimitPerMinute;
      if (body.shareEmployeeEmail !== undefined) i.share_employee_email = body.shareEmployeeEmail;
      return ok(res, i);
    }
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
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const posts = () => state.calls.filter(c => c.method === 'POST' && c.path === '/sales-automation/integrations');

    state = fresh();
    await page.goto(base);
    await page.evaluate(() => window.mountSalesApi());
    const card = page.getByTestId('sa-card-Sales Automation');
    await card.waitFor();

    // what the card shows
    const text = await card.innerText();
    check(/Active/.test(text) && /Dept Alpha/.test(text) && /sak_…ab12/.test(text) && /120 requests a minute/.test(text) && /Not shared/.test(text) && /10 Dec 2026/.test(text),
      `${label}: a card shows the status, the departments, the key's last four characters, the limit, e-mail sharing and the last use`, text);
    check(!/sak_[A-Za-z0-9_-]{43}/.test(await page.getByTestId('sales-automation').innerText()), `${label}: a full key is never listed`);
    check((await page.getByTestId('sa-base-url').innerText()).endsWith('/api/v1/sales-automation'), `${label}: the base URL to give the other team is shown`);

    // creating: validation, the departments offered, the key once
    await page.getByRole('button', { name: 'New integration' }).click();
    const form = page.getByTestId('sa-form');
    const offered = await page.getByTestId('sa-departments').innerText();
    check(/Dept Alpha/.test(offered) && /Dept Bravo/.test(offered) && !/Support Only/.test(offered), `${label}: only departments with a Sales team are offered`, offered);
    await form.locator('#sa-name').fill('Second integration');
    await form.getByRole('button', { name: 'Create integration' }).click();
    check(/Choose at least one department/.test(await form.innerText()) && posts().length === 0, `${label}: a department is required before anything is sent`);
    await form.getByLabel('Dept Bravo').check();
    await form.locator('#sa-rate').fill('5');
    await form.getByRole('button', { name: 'Create integration' }).click();
    check(/from 10 to 1200/.test(await form.innerText()) && posts().length === 0, `${label}: the request limit is checked (10 to 1200)`);
    await form.locator('#sa-rate').fill('60');
    await form.getByLabel(/Share employees' e-mail/).check();
    state.failCreate = 'Choose at least one department that has a Sales team.';
    await form.getByRole('button', { name: 'Create integration' }).click();
    await page.getByRole('alert').getByText(/has a Sales team/).waitFor();
    check(posts().length === 1 && (await form.isVisible()), `${label}: a refusal is shown as it is and the form stays open`);
    state.failCreate = null;
    await form.getByRole('button', { name: 'Create integration' }).click();
    const keyDialog = page.getByTestId('sa-key-dialog');
    await keyDialog.waitFor();
    const sent = posts().at(-1).body;
    check(sent.name === 'Second integration' && JSON.stringify(sent.departmentIds) === JSON.stringify([DEPT_B]) && sent.rateLimitPerMinute === 60 && sent.shareEmployeeEmail === true && !('status' in sent) && !('key' in sent),
      `${label}: the request carries the name, departments, limit and e-mail setting, nothing else`, sent);
    check(await page.getByTestId('sa-key-value').inputValue() === KEY_NEW && /only once/.test(await keyDialog.innerText()), `${label}: the key is shown, with the warning that it is shown once`);
    await page.keyboard.press('Escape');
    check(await keyDialog.isVisible(), `${label}: Escape does not close the key by accident`);
    await keyDialog.getByRole('button', { name: 'Copy key' }).click();
    await page.getByText('Key copied.').waitFor();
    check(await page.evaluate(() => navigator.clipboard.readText()) === KEY_NEW, `${label}: Copy key puts the key on the clipboard`);
    await keyDialog.getByRole('button', { name: 'I have saved the key' }).click();
    await page.getByTestId('sa-card-Second integration').waitFor();
    check(!/sak_[A-Za-z0-9_-]{43}/.test(await page.getByTestId('sales-automation').innerText()) && /sak_…NNNN/.test(await page.getByTestId('sa-card-Second integration').innerText()),
      `${label}: afterwards only the last four characters are shown, never the key`);

    // editing
    await page.getByRole('button', { name: 'Edit Second integration' }).click();
    await page.getByLabel('Dept Alpha').check();
    await page.locator('#sa-rate').fill('90');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Integration saved.').waitFor();
    const patch = state.calls.filter(c => c.method === 'PATCH').at(-1);
    check(patch.body.rateLimitPerMinute === 90 && patch.body.departmentIds.length === 2 && patch.body.expiresAt === null, `${label}: saving sends the changed settings`, patch.body);
    check(/90 requests a minute/.test(await page.getByTestId('sa-card-Second integration').innerText()), `${label}: the card shows the saved limit`);

    // disable / enable
    await page.getByRole('button', { name: 'Disable Sales Automation' }).click();
    await page.getByRole('button', { name: 'Disable', exact: true }).last().click();
    await page.getByTestId('sa-card-Sales Automation').getByText('Disabled').first().waitFor();
    check(state.calls.filter(c => c.method === 'PATCH').at(-1).body.status === 'DISABLED', `${label}: Disable asks first, then sends the status`);
    await page.getByRole('button', { name: 'Enable Sales Automation' }).click();
    await page.getByRole('button', { name: 'Enable', exact: true }).last().click();
    await page.getByTestId('sa-card-Sales Automation').getByText('Active').first().waitFor();

    // a new key
    await page.getByRole('button', { name: 'Make a new key for Sales Automation' }).click();
    await page.getByRole('button', { name: 'Make new key' }).click();
    await page.getByTestId('sa-key-dialog').waitFor();
    check(await page.getByTestId('sa-key-value').inputValue() === KEY_ROT && /old key has stopped working/.test(await page.getByRole('dialog').last().innerText()), `${label}: a new key is shown once and says the old one has stopped`);
    await page.getByRole('button', { name: 'I have saved the key' }).click();
    check(/sak_…RRRR/.test(await page.getByTestId('sa-card-Sales Automation').innerText()), `${label}: the card then shows the new last four characters`);

    // lead upload: off for every key, switched on here only after a warning
    const luCard = page.getByTestId('sa-card-Sales Automation');
    check(/Off: read only/.test(await luCard.innerText()), `${label}: a key shows that lead upload is off`);
    await page.getByRole('button', { name: 'Allow lead upload for Sales Automation' }).click();
    check(/ADD leads/.test(await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().innerText()), `${label}: switching lead upload on first warns that the key can add leads`);
    await page.getByRole('button', { name: 'Cancel' }).last().click();
    check(!state.calls.some(c => c.path.endsWith('/lead-upload')), `${label}: cancelling sends nothing`);
    await page.getByRole('button', { name: 'Allow lead upload for Sales Automation' }).click();
    await page.getByRole('button', { name: 'Allow lead upload', exact: true }).last().click();
    await luCard.getByText('On: this key can add leads').waitFor();
    const toggle = state.calls.filter(c => c.path.endsWith('/lead-upload')).at(-1);
    check(toggle.method === 'PATCH' && toggle.body.allow === true && Object.keys(toggle.body).join() === 'allow', `${label}: the switch sends only allow: true`, toggle);
    await page.getByRole('button', { name: 'Stop lead upload for Sales Automation' }).click();
    await page.getByRole('button', { name: 'Stop lead upload', exact: true }).last().click();
    await luCard.getByText('Off: read only').waitFor();
    check(state.calls.filter(c => c.path.endsWith('/lead-upload')).at(-1).body.allow === false, `${label}: and it can be switched off again`);

    // recent requests
    await page.getByRole('button', { name: 'Recent requests of Sales Automation' }).click();
    const audit = page.getByTestId('sa-audit');
    await audit.getByText('leads_sync').waitFor();
    const at = await audit.innerText();
    check(/READ · leads/.test(at) && /department_id, lead_status/.test(at) && !/sak_/.test(at), `${label}: the recent requests list what was asked, with the names of the filters only`, at);
    await audit.getByRole('button', { name: 'Close' }).click();

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page`);
    check(errors.length === 0, `${label}: no script errors`, errors);

    // empty, refused and failing
    state = fresh(); state.integrations = [];
    await page.goto(base); await page.evaluate(() => window.mountSalesApi());
    await page.getByTestId('sa-empty').waitFor();
    check(/No integrations yet/.test(await page.getByTestId('sa-empty').innerText()), `${label}: with none, the screen says so`);
    state = fresh(); state.integrations = [integ(9, 'Legacy server')];
    await page.goto(base); await page.evaluate(() => window.mountSalesApi());
    await page.getByTestId('sa-card-Legacy server').waitFor();
    check(!/Lead upload/.test(await page.getByTestId('sa-card-Legacy server').innerText()) && !(await page.getByRole('button', { name: /lead upload/i }).count()), `${label}: before the migration is run the switch is not offered`);
    state = fresh(); state.failList = { status: 403, code: 'FORBIDDEN', message: 'FORBIDDEN: Only the Managing Director manages Sales Automation integrations.' };
    await page.goto(base); await page.evaluate(() => window.mountSalesApi());
    await page.getByRole('alert').waitFor();
    check(/Only the Managing Director/.test(await page.getByRole('alert').innerText()) && await page.getByRole('button', { name: 'New integration' }).isDisabled() && !(await page.getByTestId('sa-list').count()),
      `${label}: someone who may not manage them is told so and offered nothing`);
    state = fresh(); state.failList = { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.' };
    await page.goto(base); await page.evaluate(() => window.mountSalesApi());
    await page.getByRole('alert').waitFor();
    check(/database update/.test(await page.getByRole('alert').innerText()) && await page.getByRole('button', { name: 'Retry' }).isVisible(), `${label}: before the migration is run the screen says so and offers Retry`);
    state.failList = null;
    await page.getByRole('button', { name: 'Retry' }).click();
    await page.getByTestId('sa-card-Sales Automation').waitFor();
    check(true, `${label}: Retry loads the integrations once the migration is run`);
    await ctx.close();
  }
  console.log(`=== ${passed} SALES API SCREEN BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
