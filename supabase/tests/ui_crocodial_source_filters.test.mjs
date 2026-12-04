// Crocodial Admin account -> Branch -> Division filters (20270402000100), with a stubbed API (page.route): the options are the real combinations the
// server returns, each level offers only what fits the levels above it, a selection that no longer fits is cleared, and the chosen account / branch /
// division reach the server (Calls: connectionId, branchId, division; Leads: crocConnectionId, crocBranchId) so the database filters before paging.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Crocodial source filter browser test did not run'); process.exit(0); }
const stub = new URL('./ui/staff_forgot_stubs.ts', import.meta.url).pathname;
const authStub = new URL('./ui/lead_upload_auth_stub.tsx', import.meta.url).pathname;
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_call_filters_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': JSON.stringify({}) }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: authStub })); } }]
});
const bundle = built.outputFiles[0].text;
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
const css = cssFile ? readFileSync(`dist/assets/${cssFile}`, 'utf8') : '';
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script>`);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const OPTIONS = [
  { connectionId: 'c-aarti', connection: 'Aarti Amuwa', branchId: 11, branch: 'Whatsbox', departmentId: 'd-wb', department: 'Whatsbox', division: 'SALES', people: 4 },
  { connectionId: 'c-ashwini', connection: 'Ashwini Rajput', branchId: 4861, branch: 'Whatsbox', departmentId: 'd-wb', department: 'Whatsbox', division: 'SUPPORT', people: 3 },
  { connectionId: 'c-ashwini', connection: 'Ashwini Rajput', branchId: 4859, branch: 'Digitree', departmentId: 'd-dg', department: 'Digitree Infotech', division: 'SUPPORT', people: 3 },
  { connectionId: 'c-ashwini', connection: 'Ashwini Rajput', branchId: 4844, branch: 'Wabastore', departmentId: 'd-ws', department: 'Wabastore', division: 'SUPPORT', people: 12 },
  { connectionId: 'c-sarika', connection: 'Digitree Infotech (Sarika)', branchId: 7001, branch: 'Dtalk', departmentId: 'd-dt', department: 'D Talk Corporation', division: 'SALES', people: 5 }
];
const ok = (data, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }) });
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
async function open(mount, options = OPTIONS) {
  const calls = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.route('**/api/v1/**', async r => {
    const url = new URL(r.request().url());
    const p = url.pathname.replace('/api/v1', '');
    calls.push({ path: p, query: Object.fromEntries(url.searchParams) });
    if (p === '/crocodial/filter-options') return r.fulfill(ok(options));
    if (p === '/lead-tags') return r.fulfill(ok([]));
    if (p === '/pipeline/services') return r.fulfill(ok([]));
    if (p === '/pipeline/leads/crocodial-statuses') return r.fulfill(ok([]));
    if (p === '/pipeline/customers') return r.fulfill(ok({ items: [], page: 1, pageSize: 10, total: 0 }));
    if (p === '/crocodial/calls') return r.fulfill(ok({ total: 0, from: url.searchParams.get('from'), to: url.searchParams.get('to'), items: [] }));
    return r.fulfill(ok({ code: 'NOT_FOUND', message: 'Not found.' }, 404));
  });
  await page.goto(base);
  await page.evaluate(fn => window[fn](), mount);
  return { page, calls };
}
const last = (calls, path) => [...calls].reverse().find(c => c.path === path)?.query || {};
const opts = async (page, label) => (await page.getByLabel(label, { exact: true }).locator('option').allInnerTexts());

try {
  // ---- Calls
  {
    const { page, calls } = await open('mountCalls');
    await page.getByTestId('croc-calls-count').waitFor();
    await page.getByLabel('Crocodial account', { exact: true }).waitFor();
    check(JSON.stringify(await opts(page, 'Crocodial account')) === JSON.stringify(['All Crocodial accounts', 'Aarti Amuwa', 'Ashwini Rajput', 'Digitree Infotech (Sarika)']), 'the accounts offered are the real ones from the server', await opts(page, 'Crocodial account'));
    check((await opts(page, 'Crocodial branch')).join() === 'All branches,Digitree,Dtalk,Wabastore,Whatsbox (#11),Whatsbox (#4861)' && (await opts(page, 'Division')).join() === 'Sales and Support,Sales,Support', 'with no account chosen every branch (same names told apart by id) and both divisions are offered', await opts(page, 'Crocodial branch'));
    await page.getByLabel('Crocodial account', { exact: true }).selectOption('c-ashwini');
    check((await opts(page, 'Crocodial branch')).join() === 'All branches,Digitree,Wabastore,Whatsbox', 'choosing Ashwini offers only her branches', await opts(page, 'Crocodial branch'));
    check((await opts(page, 'Division')).join() === 'Sales and Support,Support', 'and only the Support division');
    await page.getByLabel('Crocodial branch', { exact: true }).selectOption('4861');
    await page.waitForFunction(() => /Showing 0 matching calls/.test(document.querySelector('[data-testid="croc-calls-count"]')?.textContent || ''));
    let q = last(calls, '/crocodial/calls');
    check(q.connectionId === 'c-ashwini' && q.branchId === '4861' && !q.division, 'the account and the branch are sent to the server', q);
    await page.getByLabel('Division', { exact: true }).selectOption('SUPPORT');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="croc-calls"] [aria-label="Remove filter"], [data-testid="croc-calls"] button').length > 0);
    await page.waitForTimeout(300);
    q = last(calls, '/crocodial/calls');
    check(q.division === 'SUPPORT' && q.connectionId === 'c-ashwini' && q.branchId === '4861', 'the division joins them', q);
    // switching to another account clears the branch that does not belong to it, never silently keeping it
    await page.getByLabel('Crocodial account', { exact: true }).selectOption('c-sarika');
    await page.waitForTimeout(400);
    q = last(calls, '/crocodial/calls');
    check(q.connectionId === 'c-sarika' && !q.branchId && !q.division, 'a branch and a division that do not fit the new account are cleared', q);
    check((await opts(page, 'Crocodial branch')).join() === 'All branches,Dtalk' && (await opts(page, 'Division')).join() === 'Sales and Support,Sales', 'the Digitree Infotech account offers its Dtalk branch and Sales only');
    await page.close();
  }
  // ---- no Crocodial people: nothing is offered
  {
    const { page } = await open('mountCalls', []);
    await page.getByTestId('croc-calls-count').waitFor();
    await page.waitForTimeout(300);
    check(await page.getByLabel('Crocodial account', { exact: true }).count() === 0, 'a caller with no Crocodial people is offered no account filter');
    await page.close();
  }
  // ---- Leads: account and branch (the division is the Leads list's own filter)
  {
    const { page, calls } = await open('mountList');
    await page.getByTestId('leads-match-count').waitFor();
    await page.getByLabel('Crocodial account', { exact: true }).selectOption('c-aarti');
    await page.waitForTimeout(400);
    let q = last(calls, '/pipeline/customers');
    check(q.crocConnectionId === 'c-aarti' && !q.crocBranchId && await page.getByLabel('Division', { exact: true }).count() === 0, 'Leads send the Admin account to the server and have no second Division filter', q);
    check((await opts(page, 'Crocodial branch')).join() === 'All branches,Whatsbox', 'the Leads branch list follows the account');
    await page.getByLabel('Crocodial branch', { exact: true }).selectOption('11');
    await page.waitForTimeout(400);
    q = last(calls, '/pipeline/customers');
    check(q.crocConnectionId === 'c-aarti' && q.crocBranchId === '11', 'and the branch', q);
    await page.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== CROCODIAL SOURCE FILTER BROWSER TESTS PASSED (${passed}) ===`);
