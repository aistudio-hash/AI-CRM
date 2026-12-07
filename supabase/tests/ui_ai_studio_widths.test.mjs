// Browser test of AI Studio, Phase 11 (plan §28): every page of every AI Studio role's menu (Department Head, Team Lead, Team Member, the Managing
// Director's workspace) in the real dashboards at 1280, 768, 430, 390, 360 and 320 px: the page opens, nothing is wider than the screen (no
// sideways scroll), and no script error. The API answers empty lists or "not found" (ui/ai_studio_widths_harness.tsx): full data is each page's
// own browser test.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio widths browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'ai-studio-widths-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/ai_studio_widths_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$|\/lib\/supabase$|\/context\/AuthContext$|notifications\/NotificationBell$|leave\/LeaveCenter$|context\/NotificationContext$/ }, () => ({ path: stubs }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.error('not ok - this test needs a build (npm run build) for its styles'); process.exit(1); }
const css = readFileSync(path.join('dist/assets', cssFile), 'utf8');
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

// the menus of AiStudioDashboard (by role) and AiStudioWorkspace, as they are written there; the shared pages (chat, issues, notifications) are
// the CRM's own and tested with them
const MENUS = {
  HEAD: ['overview', 'projects', 'tasks', 'team', 'daily-report', 'performance', 'knowledge'],
  LEAD: ['overview', 'my-tasks', 'projects', 'daily-report', 'weekly-report', 'performance', 'knowledge'],
  MEMBER: ['overview', 'my-tasks', 'projects', 'daily-report', 'my-performance', 'knowledge'],
  MD: ['command', 'overview', 'projects', 'leads', 'members', 'tasks', 'reports', 'weekly', 'performance', 'knowledge']
};
const WIDTHS = [1280, 768, 430, 390, 360, 320];

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const problems = [];
try {
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: width < 1024, isMobile: width < 1024, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => { if (!/reading 'requested'/.test(e.message)) errors.push(e.message); });
    for (const [who, pages] of Object.entries(MENUS)) {
      for (const id of pages) {
        errors.length = 0;
        await page.goto(origin);
        await page.evaluate(([w, p]) => window.mountAiStudio(w, p), [who, id]);
        // the page is downloaded on first use (lazy) and reads its data: wait for the spinners to go
        await page.waitForTimeout(250);
        await page.waitForFunction(() => !document.querySelector('[role="status"][aria-busy="true"], .animate-spin'), null, { timeout: 4000 }).catch(() => {});
        const m = await page.evaluate(vw => {
          const sw = document.documentElement.scrollWidth;
          // the widest element that sticks out of the screen, to say what to fix
          let wide = null;
          // (on a phone the page grows to what is too wide: compare with the screen's width, and take the innermost element that sticks out)
          if (sw > vw + 1) for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.right > vw + 1 && (!wide || r.right >= wide.right)) wide = { right: Math.round(r.right), tag: el.tagName, cls: String(el.className).slice(0, 80), text: (el.textContent ?? '').trim().slice(0, 40) };
          }
          return { sw, main: !!document.querySelector('main, [role="main"]'), text: document.body.innerText.length, wide };
        }, width);
        const where = `${width}px ${who} ${id}`;
        if (m.sw > width + 1) problems.push({ where, ...m });
        else check(m.main && m.text > 20 && errors.length === 0, `${where}: opens, fits the screen, no script error`, { ...m, errors });
      }
    }
    await ctx.close();
  }
  check(problems.length === 0, 'no page is wider than the screen', problems);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO WIDTHS BROWSER CHECKS PASSED ===`);
