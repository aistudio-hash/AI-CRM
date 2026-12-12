// Browser test of the Super Admin's Sales-to-Support mapping screen (20270501000500): the departments and their staffing, "Change" with a preview
// that must be looked at (and is dropped when the form changes) before "Save mapping" works, what the request carries (no person, no role),
// a start in the past that blocks saving, the history, a refusal shown as it is, and the screen before its migration is run. Desktop and phone
// width. The API is a fake. Synthetic department names only.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Support mapping browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/support_mapping_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API -----------------------------------------------------------------------------------------------------------------------
const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222';
const P1 = '33333333-3333-4333-8333-333333333333', P2 = '44444444-4444-4444-8444-444444444444';
const ago = new Date(Date.now() - 3 * 86_400_000).toISOString();
let state;
const staffing = (dh, tl, tm, tc) => ({ departmentHead: dh, departmentHeads: dh ? 1 : 0, teamLeads: tl, teamMembers: tm, consultants: tc });
const fresh = () => ({
  calls: [], failOverview: false, failSave: null,
  sales: [
    { id: S1, name: 'Sales One', slug: 'sales-one', current: null, pending: null, history: [], routedAway: 0, servedByItself: 4 },
    { id: S2, name: 'Sales Two', slug: 'sales-two', routedAway: 2, servedByItself: 1,
      current: { mappingId: 'm1', version: 1, supportDepartmentId: P1, supportDepartmentName: 'Support One', effectiveFrom: ago, reason: 'Served by Support One', setBy: 'Admin', setAt: ago },
      pending: null,
      history: [{ mappingId: 'm1', version: 1, supportDepartmentId: P1, supportDepartmentName: 'Support One', effectiveFrom: ago, reason: 'Served by Support One', setBy: 'Admin', setAt: ago, started: true }] }
  ],
  support: [
    { id: P1, name: 'Support One', slug: 'support-one', staffing: staffing('Head One', 1, 2, 1), servedFromOthers: 2 },
    { id: P2, name: 'Support Two', slug: 'support-two', staffing: staffing(null, 0, 1, 0), servedFromOthers: 0 }
  ]
});
state = fresh();
const overview = () => ({ asOf: new Date().toISOString(), salesDepartments: state.sales, supportDepartments: state.support });
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };
function preview(b) {
  const sales = state.sales.find(s => s.id === b.salesDepartmentId);
  const nowId = sales.current?.supportDepartmentId ?? sales.id;
  const target = state.support.find(s => s.id === b.supportDepartmentId);
  const afterId = target?.id ?? sales.id;
  const st = target ? target.staffing : staffing('Own Head', 1, 1, 1);
  const past = b.effectiveFrom && new Date(b.effectiveFrom).getTime() < Date.now() - 60_000;
  const problems = past ? ['The start cannot be in the past. A mapping only applies to customers whose payment Accounts confirms from then on.'] : [];
  const warnings = [];
  if (st.departmentHeads === 0) warnings.push('This Support department has no active Department Head. The notice for a new customer goes to its Team Leads and Technical Consultants, else to the Support Operations Head, else to the Super Admins.');
  if (st.teamLeads === 0) warnings.push('This Support department has no active Team Lead: its Department Head passes each customer to a Team Member or takes it.');
  const unchanged = afterId === nowId;
  return { salesDepartment: { id: sales.id, name: sales.name }, servingNow: { id: nowId, name: nowId === sales.id ? sales.name : 'Support One', own: nowId === sales.id },
    servingAfter: { id: afterId, name: target?.name ?? sales.name, own: afterId === sales.id }, effectiveFrom: b.effectiveFrom ?? new Date().toISOString(), unchanged,
    pendingChangeReplaced: false, existingCustomersKept: sales.routedAway + sales.servedByItself, staffing: st,
    receivesVia: st.teamLeads > 0 ? 'TEAM_LEAD' : st.departmentHeads > 0 ? 'DEPARTMENT_HEAD' : 'NOBODY', problems, warnings, canSave: problems.length === 0 && !unchanged };
}
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  state.calls.push({ method: req.method, path: p, body });
  if (p === '/support-allocation/mapping' && req.method === 'GET') {
    return state.failOverview ? fail(res, 500, 'INTERNAL_ERROR', 'Could not find the function public.support_mapping_overview') : ok(res, overview());
  }
  if (p === '/support-allocation/mapping/preview') return ok(res, preview(body));
  if (p === '/support-allocation/mapping' && req.method === 'POST') {
    if (state.failSave) return fail(res, 400, 'VALIDATION_ERROR', state.failSave);
    const sales = state.sales.find(s => s.id === body.salesDepartmentId);
    const target = state.support.find(s => s.id === body.supportDepartmentId);
    const version = sales.history.length + 1;
    const row = { mappingId: `m${version}-${sales.slug}`, version, supportDepartmentId: target?.id ?? null, supportDepartmentName: target?.name ?? null,
      effectiveFrom: body.effectiveFrom ?? new Date().toISOString(), reason: body.reason, setBy: 'Admin', setAt: new Date().toISOString(), started: true };
    sales.history = [row, ...sales.history];
    sales.current = row;
    return ok(res, { unchanged: false, cancelledPending: 0, overview: overview() });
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
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const posts = () => state.calls.filter(c => c.method === 'POST' && c.path === '/support-allocation/mapping');
    const previews = () => state.calls.filter(c => c.path === '/support-allocation/mapping/preview');

    state = fresh();
    await page.goto(base);
    await page.evaluate(() => window.mountMapping());
    await page.getByTestId('sm-row-sales-one').waitFor();
    check(await page.getByTestId('sm-current-sales-one').innerText() === 'Its own department' && await page.getByTestId('sm-current-sales-two').innerText() === 'Support One',
      `${label}: each Sales department shows who serves it now (its own department when unmapped)`);
    check(await page.getByTestId('sm-support-support-two').getByText('None').count() === 2 && (await page.getByTestId('sm-support-support-one').innerText()).includes('Head One'),
      `${label}: the Support departments show their staffing, and what is missing`);

    // the preview must be looked at before saving
    await page.getByTestId('sm-row-sales-one').getByRole('button', { name: 'Change' }).click();
    const form = page.getByTestId('sm-form');
    await form.waitFor();
    check(await form.getByRole('button', { name: 'Save mapping' }).isDisabled(), `${label}: Save mapping is disabled before a preview`);
    check(await form.getByLabel(/Support department for Sales One/).locator('option').allInnerTexts().then(t => t.join('|') === 'Its own department (no mapping)|Support One|Support Two'),
      `${label}: the choices are its own department and the Support departments (never a Sales-only department)`);
    await form.getByLabel(/Support department for Sales One/).selectOption(P2);
    await form.getByLabel(/Reason/).fill('Sales One is served by Support Two');
    check(await form.getByRole('button', { name: 'Save mapping' }).isDisabled(), `${label}: a reason alone does not enable saving`);
    await form.getByRole('button', { name: 'Preview' }).click();
    await page.getByTestId('sm-preview').waitFor();
    check(JSON.stringify(previews().at(-1).body) === JSON.stringify({ salesDepartmentId: S1, supportDepartmentId: P2, effectiveFrom: null }), `${label}: the preview request names the two departments only`, previews().at(-1)?.body);
    const w = await page.getByTestId('sm-warnings').innerText();
    check(/no active Department Head/.test(w) && /no active Team Lead/.test(w), `${label}: the warnings about missing Department Head and Team Lead are shown`);
    check(/Nobody there can take a customer yet/.test(await page.getByTestId('sm-preview').innerText()) && /Nobody is moved/.test(await page.getByTestId('sm-preview').innerText()), `${label}: the preview says nobody is moved`);
    check(await form.getByRole('button', { name: 'Save mapping' }).isEnabled(), `${label}: after the preview, with a reason, saving is enabled`);
    await form.getByLabel(/Support department for Sales One/).selectOption(P1);
    check(!(await page.getByTestId('sm-preview').count()) && await form.getByRole('button', { name: 'Save mapping' }).isDisabled(), `${label}: changing the form drops the old preview and disables saving`);

    // a start in the past blocks saving
    await form.getByLabel('From a date and time').check();
    await form.getByLabel('Start date and time').fill('2020-01-01T10:00');
    await form.getByRole('button', { name: 'Preview' }).click();
    await page.getByTestId('sm-problems').waitFor();
    check(/cannot be in the past/.test(await page.getByTestId('sm-problems').innerText()) && await form.getByRole('button', { name: 'Save mapping' }).isDisabled(),
      `${label}: a start in the past is shown as a problem and blocks saving`);
    check(/^2020-01-01T/.test(previews().at(-1).body.effectiveFrom ?? ''), `${label}: the chosen time is sent as a date-time`, previews().at(-1)?.body);

    // save from now
    await form.getByLabel('From now').check();
    await form.getByLabel(/Support department for Sales One/).selectOption(P2);
    await form.getByRole('button', { name: 'Preview' }).click();
    await page.getByTestId('sm-preview').waitFor();
    const before = posts().length;
    await form.getByRole('button', { name: 'Save mapping' }).click();
    await page.getByTestId('sm-notice').waitFor();
    const sent = posts().at(-1).body;
    check(posts().length === before + 1 && JSON.stringify(sent) === JSON.stringify({ salesDepartmentId: S1, supportDepartmentId: P2, effectiveFrom: null, reason: 'Sales One is served by Support Two' }),
      `${label}: saving sends the departments, the start and the reason, and nothing else (no person, no role)`, sent);
    check(/Sales One is served by Support Two/.test(await page.getByTestId('sm-notice').innerText()) && await page.getByTestId('sm-current-sales-one').innerText() === 'Support Two',
      `${label}: the notice and the refreshed list show the new mapping`);

    // history
    await page.getByTestId('sm-row-sales-one').getByRole('button', { name: 'History' }).click();
    check(/Sales One is served by Support Two/.test(await page.getByTestId('sm-history-sales-one').innerText()), `${label}: the history lists the version with its reason`);
    await page.getByTestId('sm-row-sales-two').getByRole('button', { name: 'History' }).click();
    check(/Served by Support One/.test(await page.getByTestId('sm-history-sales-two').innerText()), `${label}: another department's history`);

    // a refusal is shown as it is
    state.failSave = 'The start must be later than the current mapping\'s start.';
    await page.getByTestId('sm-row-sales-two').getByRole('button', { name: 'Change' }).click();
    const f2 = page.getByTestId('sm-form');
    await f2.getByLabel(/Support department for Sales Two/).selectOption(P2);
    await f2.getByLabel(/Reason/).fill('Move to Support Two');
    await f2.getByRole('button', { name: 'Preview' }).click();
    await page.getByTestId('sm-preview').waitFor();
    await f2.getByRole('button', { name: 'Save mapping' }).click();
    await page.getByRole('alert').getByText(/start must be later/).waitFor();
    check(await page.getByTestId('sm-current-sales-two').innerText() === 'Support One', `${label}: a refused save changes nothing on the screen`);

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no horizontal scrolling of the page`);
    check(errors.length === 0, `${label}: no script errors`, errors);

    // before the migration is run
    state = fresh(); state.failOverview = true;
    await page.goto(base);
    await page.evaluate(() => window.mountMapping());
    await page.getByRole('alert').waitFor();
    check(/migration 20270501000500/.test(await page.getByTestId('support-mapping').innerText()) && !(await page.getByTestId('sm-row-sales-one').count()),
      `${label}: before the migration is run the screen says so and offers nothing to change`);
    await ctx.close();
  }
  console.log(`=== ${passed} SUPPORT MAPPING BROWSER CHECKS PASSED ===`);
} finally { await browser.close(); srv.close(); }
