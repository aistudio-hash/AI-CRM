// Browser test of DashboardShell's page padding (Meetings opened as an overlay while the dashboard page is Chat): the Chat page fills the area (no
// padding), but Meetings, Attendance and the other overlays always get the normal page padding. Real shell, faked API.
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the shell overlay padding browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'shelloverlay-ui-'));
const out = path.join(work, 'app.js');
await build({
  entryPoints: ['supabase/tests/ui/shell_overlay_padding_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/notice_board_supabase_stub.ts') }));
    b.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: path.resolve('supabase/tests/ui/chat_extras_auth_stub.ts') }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.error('not ok - the shell overlay padding test needs a build (npm run build) for its styles'); process.exit(1); }
const css = readFileSync(path.join('dist/assets', cssFile), 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const errors = [];

const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on('pageerror', e => errors.push(e.message));
await page.route('http://so.test/**', route => {
  const u = new URL(route.request().url());
  if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
  if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
  return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
});
await page.goto('http://so.test/');
await page.evaluate(() => window.mount());
await page.getByTestId('current').waitFor();
const padLeft = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('main')).paddingLeft));

check((await page.getByTestId('current').textContent()) === 'chat', 'the dashboard starts on the Chat page');
check((await padLeft()) === 0, 'the Chat page fills the content area (no padding)', await padLeft());

await page.getByRole('button', { name: /^Meetings$/ }).first().click();
await page.getByRole('heading', { name: 'Meetings' }).waitFor({ timeout: 15000 });
const withOverlay = await padLeft();
check(withOverlay >= 16, 'Meetings opened over the Chat page has the normal page padding', withOverlay);
const heading = await page.getByRole('heading', { name: 'Meetings' }).boundingBox();
check(heading && heading.x >= 16, 'the Meetings title does not touch the left edge of the content area', heading);

await page.getByRole('button', { name: /^Home$/ }).first().click();
await page.getByText('home', { exact: true }).waitFor();
check((await padLeft()) >= 16, 'a normal page keeps its padding', await padLeft());
await page.getByRole('button', { name: /^Chat$/ }).first().click();
await page.getByText('chat', { exact: true }).waitFor();
check((await padLeft()) === 0, 'going back to Chat fills the area again', await padLeft());

check(errors.length === 0, 'no page errors', errors);
await browser.close();
console.log(`=== ${passed} SHELL OVERLAY PADDING CHECKS PASSED ===`);
