// Browser test of the one customer sheet and the Support-side head as Relationship Manager (design 2026-12-10, 5.2 / 5.3): the Import Customers
// page offers only the Add Customer template; an old-format file is read with a notice; the Google Sheet sync page names the one sheet; the Add
// Customer form offers a Support-side Department Head themselves, and nobody else gets that choice.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the customer sheet browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const built = await build({
  entryPoints: ['supabase/tests/ui/customer_sheet_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/customer_sheet_stubs.ts') }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/chat_extras_auth_stub.ts') }));
  } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const OLD_NOTICE = 'This is the old customer sheet. It was read, but next time use the one-row-per-customer sheet (Download template).';
const HEAD = { id: '00000000-0000-4000-8000-0000000000d1', fullName: 'Asha Head', email: 'asha.head@amuwa.com', role: 'DEPARTMENT_HEAD', status: 'ACTIVE', headDivision: 'SUPPORT', department: { id: 'd1', name: 'Wabastore', slug: 'wabastore' } };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
async function open(which, profile = HEAD) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await page.evaluate(([w, p]) => { window.__profile = p; window.mount(w); }, [which, profile]);
  await page.waitForTimeout(400);
  return { page, errors };
}
try {
  {
    const { page, errors } = await open('import');
    const links = await page.locator('a[download]').evaluateAll(as => as.map(a => a.getAttribute('href')));
    check(links.length === 1 && links[0] === '/templates/Customer_Upload_Template.xlsx', 'Import Customers offers one template: the Add Customer sheet', links);
    check(errors.length === 0, 'import page: no script errors', errors);
    await page.close();
  }
  {
    const { page } = await open('old');
    check(await page.getByText(OLD_NOTICE).isVisible(), 'an old-format file is read, with the notice');
    await page.close();
    const n = await open('new');
    check(await n.page.getByText(OLD_NOTICE).count() === 0, 'the one sheet has no notice');
    await n.page.close();
  }
  {
    const { page } = await open('sync');
    check(/Add Customer sheet \(one row per customer\)/.test(await page.textContent('body')), 'the Google Sheet sync page names the one sheet');
    check(!/one-sheet template/i.test(await page.textContent('body')), 'and no longer the old one-sheet template');
    await page.close();
  }
  {
    const { page, errors } = await open('form');
    const select = page.getByLabel(/Relationship Manager|Assign|Looked after/i).first();
    const options = await select.locator('option').evaluateAll(os => os.map(o => ({ v: o.value, t: o.textContent })));
    check(options.some(o => o.v === HEAD.id && /, Department Head \(me\)$/.test((o.t || '').trim()) && !/\(me\).*\(me\)/.test(o.t || '')), 'Add Customer: a Support-side head can choose themselves', options);
    check(errors.length === 0, 'form: no script errors', errors);
    await page.close();
    for (const side of [null, 'SALES']) {
      const o = await open('form', { ...HEAD, headDivision: side });
      const opts = await o.page.getByLabel(/Relationship Manager|Assign|Looked after/i).first().locator('option').evaluateAll(os => os.map(x => x.value));
      check(!opts.includes(HEAD.id), `Add Customer: a head whose side is ${side ?? 'not set'} cannot choose themselves`, opts);
      await o.page.close();
    }
  }
  console.log(`${passed} checks passed`);
} finally {
  await browser.close();
  srv.close();
}
