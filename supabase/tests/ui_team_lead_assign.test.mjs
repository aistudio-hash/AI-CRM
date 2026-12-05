// Browser test of the Sales Team Lead's Assign Lead (20270403000200), at desktop and phone width: Team Customers > Leads has an Assign
// button; its dropdown starts with "Assign to Myself" and then the Team Lead's own members (the database's list); choosing Myself sends only
// the lead and the signed-in Team Lead's id, says so in a success message and reloads the list; a refusal is shown in the dialog in plain
// words; Potential has no Assign column, and without the database list (an older database) there is none either. The page is the real
// component; the API and the database functions are fakes.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Team Lead assign browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/team_lead_assign_supabase_stub.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/team_lead_assign_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const ME = { id: 'tl1', name: 'Tara Lead' };
const lead = (id, name, owner) => ({ id, name, company: `${name} Traders`, owner: { id: owner.id, fullName: owner.name }, ownerId: owner.id, services: ['AI_CALLING'], nextFollowUpAt: null,
  dealAmount: null, paymentStatus: null, lifecycleStage: 'LEAD', leadStatus: 'NEW' });
let leads;
let calls = [];
let withList = true;
let refuseNext = false;
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  calls.push({ kind: 'api', path: p, stage: u.searchParams.get('stage') });
  if (p === '/pipeline/customers') {
    const items = u.searchParams.get('stage') === 'LEAD' && !u.searchParams.get('accounts') ? leads : [];
    return ok(res, { items, page: 1, pageSize: 20, total: items.length });
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `no fake for ${p}` } }));
}
function rpc(fn, args, res) {
  calls.push({ kind: 'rpc', fn, args });
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (fn === 'sales_team_lead_lead_assignees') {
    if (!withList) return send(404, { message: 'Could not find the function public.sales_team_lead_lead_assignees' });
    return send(200, [{ id: ME.id, name: ME.name, role: 'Myself', kind: 'SELF', openLeads: 3 }, { id: 'm1', name: 'Mona Member', role: 'Team Member', kind: 'TEAM_MEMBER', openLeads: 7 }]);
  }
  if (fn === 'sales_team_lead_assign_lead') {
    if (refuseNext) { refuseNext = false; return send(400, { message: 'CONFLICT: The lead is already assigned to this person.' }); }
    const l = leads.find(x => x.id === args.p_customer);
    const to = args.p_assignee === ME.id ? ME : { id: 'm1', name: 'Mona Member' };
    l.owner = { id: to.id, fullName: to.name }; l.ownerId = to.id;
    return send(200, { customerId: l.id, assignee: to.name, self: to.id === ME.id });
  }
  send(404, { message: `no fake for ${fn}` });
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return api(req, res);
  if (req.url.startsWith('/rpc/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => rpc(req.url.slice(5), raw ? JSON.parse(raw) : {}, res));
    return;
  }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };

let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
    leads = [lead('c1', 'Ravi', { id: 'm1', name: 'Mona Member' }), lead('c2', 'Sita', { id: 'm1', name: 'Mona Member' })];
    calls = []; withList = true;

    await page.goto(base);
    await page.evaluate(() => window.mount());
    await page.getByRole('button', { name: 'Assign lead Ravi Traders' }).waitFor();
    await page.getByRole('button', { name: 'Assign lead Ravi Traders' }).click();
    const opts = await page.locator('#tl-lead-assign option').evaluateAll(os => os.map(o => ({ v: o.value, t: o.textContent })));
    check(opts[0].v === '' && opts[1].v === 'tl1' && /^Assign to Myself/.test(opts[1].t) && opts[2].v === 'm1', `${label}: Assign to Myself is the first choice, then the members`, opts);
    // a refusal is shown in the dialog, in plain words, and nothing is shown as assigned
    refuseNext = true;
    await page.locator('#tl-lead-assign').selectOption('tl1');
    await page.getByRole('button', { name: 'Assign lead', exact: true }).click();
    await page.getByRole('dialog').getByText(/already assigned to this person/).waitFor();
    check(await page.getByTestId('toast-success').count() === 0, `${label}: a refusal shows the reason and no success`);
    await page.getByRole('button', { name: 'Assign lead', exact: true }).click();
    await page.getByTestId('toast-success').getByText('Ravi Traders is now assigned to you, in My Leads.').waitFor();
    const sent = calls.filter(c => c.kind === 'rpc' && c.fn === 'sales_team_lead_assign_lead').at(-1);
    check(sent && sent.args.p_customer === 'c1' && sent.args.p_assignee === 'tl1' && Object.keys(sent.args).length === 2, `${label}: only the lead and the signed-in Team Lead are sent`, sent?.args);
    await page.getByText('Tara Lead').first().waitFor();
    check(calls.filter(c => c.kind === 'api' && c.path === '/pipeline/customers').length >= 2, `${label}: the list is reloaded at once and shows the new owner`);
    // Potential: no Assign column
    await page.getByRole('tab', { name: 'Potential' }).click();
    await page.getByText('Nobody is at this stage yet.').waitFor();
    check(await page.getByRole('button', { name: /^Assign lead/ }).count() === 0, `${label}: Potential has no Assign column`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 1, `${label}: no sideways scrolling`, wide);
    // an older database (no list): the page works as before, with no Assign column
    withList = false;
    await page.goto(base);
    await page.evaluate(() => window.mount());
    await page.getByText('Sita Traders').waitFor();
    check(await page.getByRole('button', { name: /^Assign lead/ }).count() === 0, `${label}: without the database list there is no Assign column`);
    check(errors.length === 0, `${label}: no script errors and no browser dialogs`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} TEAM LEAD ASSIGN BROWSER CHECKS PASSED ===`);
