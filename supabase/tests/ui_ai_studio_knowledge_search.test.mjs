// Browser test of the AI Studio knowledge base in the CRM's search, Phase 10c (20270414003000, plan §26): a document found by search opens the
// Knowledge Base on that one document (read again from the server by its id), with "Show all documents"; a learning opens on the Learnings tab
// with its window open; a document that is gone says so; the page opened normally is as before. The API is a fake: what search finds, and for
// whom, is the database's (ai_studio_knowledge_search_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio knowledge search browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_knowledge_search_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = i => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const GONE = id(999);
const links = Array.from({ length: 12 }, (_, i) => ({ id: id(i + 1), title: i === 4 ? 'Quokka runbook' : `Guide ${i + 1}`, category: 'RUNBOOKS', url: null,
  repoPath: `docs/guide-${i + 1}.md`, description: null, projectId: null, project: null, seeded: true, createdBy: null, updatedAt: '2026-12-01T10:00:00Z', canChange: false }));
const learning = { id: id(501), title: 'Quokka cookie loop', projectId: null, project: null, taskId: null, taskKey: null, taskTitle: null,
  problem: 'The session cookie was lost.', createdBy: 'Asha', createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', version: 1, canChange: false };
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams) });
  const page = all => ({ total: all.length, offset: 0, items: all, nextOffset: null });
  if (req.method === 'GET' && p === '/ai-studio/knowledge/links') {
    const one = u.searchParams.get('id');
    return send(200, { success: true, data: page(one ? links.filter(l => l.id === one) : links) });
  }
  if (req.method === 'GET' && p === '/ai-studio/knowledge/learnings') return send(200, { success: true, data: page([learning]) });
  if (req.method === 'GET' && p === `/ai-studio/knowledge/learnings/${learning.id}`) {
    return send(200, { success: true, data: { ...learning, solution: 'Set SameSite=Lax on the cookie.', rootCause: null } });
  }
  send(404, { success: false, error: { code: 'NOT_FOUND', message: 'no fake' } });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const go = async (fn, ...args) => { await page.goto(origin); await page.evaluate(([f, a]) => window[f](...a), [fn, args]); };
    calls.length = 0;

    // the palette's words for the two groups
    await page.goto(origin);
    const kinds = await page.evaluate(() => window.kinds());
    check(kinds.doc === 'Knowledge base documents' && kinds.learning === 'Knowledge base learnings', `${label}: the two groups have names in the palette`);

    // a document
    await go('openFound', 'ai_studio_doc', links[4].id);
    await page.getByTestId('kb-found').waitFor();
    check(JSON.stringify(await page.evaluate(() => window.opened)) === JSON.stringify([{ kind: 'kb-link', id: links[4].id }]),
      `${label}: a document result asks AI Studio for that document`);
    check(await page.locator('[data-testid="kb-links"] li').count() === 1 && await page.getByRole('link', { name: /Quokka runbook/ }).isVisible(),
      `${label}: the Knowledge Base shows that one document`);
    check(calls.some(c => c.path === '/ai-studio/knowledge/links' && c.query.id === links[4].id), `${label}: read again from the server by its id (which checks it)`);
    check(await page.getByRole('tab', { name: 'Documents' }).getAttribute('aria-selected') === 'true', `${label}: on the Documents tab`);
    await page.getByRole('button', { name: 'Show all documents' }).click();
    await page.getByText('12 documents').waitFor();
    check(await page.getByTestId('kb-found').count() === 0 && await page.locator('[data-testid="kb-links"] li').count() === 12, `${label}: Show all documents lists them all`);

    // a document that is gone (archived, or no longer visible)
    await go('openFound', 'ai_studio_doc', GONE);
    await page.getByTestId('kb-empty').waitFor();
    check((await page.getByTestId('kb-empty').innerText()).includes('no longer in the knowledge base'), `${label}: a document that is gone says so`);

    // a learning
    await go('openFound', 'ai_studio_learning', learning.id);
    await page.getByTestId('kb-learning').getByText('Set SameSite=Lax on the cookie.').waitFor();
    check(JSON.stringify(await page.evaluate(() => window.opened)) === JSON.stringify([{ kind: 'kb-learning', id: learning.id }]),
      `${label}: a learning result asks AI Studio for that learning`);
    check(await page.getByRole('tab', { name: 'Learnings' }).getAttribute('aria-selected') === 'true', `${label}: on the Learnings tab, with the learning open`);

    // opened normally: as before (the request was used once)
    await go('mountKb');
    await page.getByText('12 documents').waitFor();
    check(await page.getByTestId('kb-found').count() === 0 && await page.getByTestId('kb-learning').count() === 0, `${label}: opened from the menu, the page is as before`);

    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    check(width <= viewport.width, `${label}: nothing wider than the screen`, width);
    check(errors.length === 0, `${label}: no script error`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO KNOWLEDGE SEARCH BROWSER CHECKS PASSED ===`);
