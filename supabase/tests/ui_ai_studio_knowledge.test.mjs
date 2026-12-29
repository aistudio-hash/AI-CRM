// Browser test of the AI Studio knowledge base, Phase 10b (20270415002900, plan §26): documents searched, filtered and paged; a repository path opens
// on GitHub as a plain link; a link is checked before asking (a path or an address, never both), added, changed and removed only where the
// database says so; learnings listed, read in full, written once per request key, changed with their version; a done Large / Complex task or
// bug fix offers one. The API is a fake: who reads and changes what is decided by the database (ai_studio_knowledge_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio knowledge base browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_knowledge_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const P = '11111111-1111-4111-8111-111111111111';
const TASK = '22222222-2222-4222-8222-222222222222';
const mkLink = (i, extra = {}) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, title: `Guide ${String(i).padStart(2, '0')}`, category: 'GUIDES',
  url: null, repoPath: `docs/guide-${i}.md`, description: null, projectId: null, project: null, seeded: true, createdBy: null, updatedAt: '2026-12-01T10:00:00Z',
  canChange: false, ...extra });
let links;
let learnings;
const reset = () => {
  links = [mkLink(1, { title: 'Database guide', category: 'DATABASE', repoPath: 'docs/engineering/DATABASE_GUIDE.md', description: 'Migrations and functions' }),
    mkLink(2, { title: 'Staging login', category: 'RUNBOOKS', url: 'https://test.example.com/login', repoPath: null, project: 'CRM', projectId: P, seeded: false,
                createdBy: 'Asha', canChange: true }),
    ...Array.from({ length: 33 }, (_, i) => mkLink(i + 3))];
  learnings = [{ id: 'l1', title: 'Login loop on Safari', projectId: P, project: 'CRM', taskId: TASK, taskKey: 'CRM-0142', taskTitle: 'Fix the login',
    problem: 'Safari kept the old cookie.', createdBy: 'Asha', createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', version: 1, canChange: true }];
};
reset();
let mode = 'ok';
const calls = [];
const api = async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace('/api/v1', '');
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  calls.push({ method: req.method, path: p, body, query: Object.fromEntries(u.searchParams) });
  const page = (all, def) => {
    const off = Number(u.searchParams.get('offset') ?? 0), lim = Number(u.searchParams.get('limit') ?? def);
    return { total: all.length, offset: off, items: all.slice(off, off + lim), nextOffset: off + lim < all.length ? off + lim : null };
  };
  if (req.method === 'GET' && p === '/ai-studio/projects') return send(200, { success: true, data: [{ id: P, name: 'CRM' }] });
  if (req.method === 'GET' && p === '/ai-studio/knowledge/links') {
    if (mode === 'off') return send(200, { success: true, data: null });
    const q = (u.searchParams.get('q') ?? '').toLowerCase(), c = u.searchParams.get('category');
    return send(200, { success: true, data: page(links.filter(l => (!q || `${l.title} ${l.description ?? ''} ${l.repoPath ?? ''}`.toLowerCase().includes(q)) && (!c || l.category === c)), 30) });
  }
  if (req.method === 'POST' && p === '/ai-studio/knowledge/links') {
    if (mode === 'refuse') return send(404, { success: false, error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    links.unshift(mkLink(99, { ...body, url: body.url ?? null, repoPath: body.repoPath ?? null, seeded: false, canChange: true }));
    return send(200, { success: true, data: { id: links[0].id, created: true } });
  }
  const m = p.match(/^\/ai-studio\/knowledge\/links\/([^/]+)(\/archive)?$/);
  if (m && req.method === 'PATCH') { const l = links.find(x => x.id === m[1]); Object.assign(l, body); return send(200, { success: true, data: { id: l.id, created: false } }); }
  if (m && m[2] && req.method === 'POST') { links = links.filter(x => x.id !== m[1]); return send(200, { success: true, data: { id: m[1], archived: true } }); }
  if (req.method === 'GET' && p === '/ai-studio/knowledge/learnings') {
    const t = u.searchParams.get('taskId');
    return send(200, { success: true, data: page(learnings.filter(l => !t || l.taskId === t), 20) });
  }
  if (req.method === 'GET' && p === '/ai-studio/knowledge/learnings/l1') {
    return send(200, { success: true, data: { ...learnings[0], rootCause: 'The cookie had no SameSite.', solution: 'Set SameSite=Lax on the session cookie.' } });
  }
  if (req.method === 'POST' && p === '/ai-studio/knowledge/learnings') {
    if (mode === 'lost') { mode = 'ok'; return send(500, { success: false, error: { code: 'INTERNAL', message: 'The server did not answer. Try again.' } }); }
    learnings.unshift({ id: 'l2', title: body.title, projectId: P, project: 'CRM', taskId: body.taskId ?? null, taskKey: body.taskId ? 'CRM-0142' : null, taskTitle: null,
      problem: body.problem, createdBy: 'Me', createdAt: '2026-12-06T10:00:00Z', updatedAt: '2026-12-06T10:00:00Z', version: 1, canChange: true });
    return send(200, { success: true, data: { id: 'l2', duplicate: false, version: 1 } });
  }
  if (req.method === 'PATCH' && p === '/ai-studio/knowledge/learnings/l1') {
    if (body.version !== 1) return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed this learning since you opened it. Open it again.' } });
    return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed this learning since you opened it. Open it again.' } });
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
const posts = suffix => calls.filter(c => c.method !== 'GET' && c.path.endsWith(suffix));
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (fn, t) => { await page.goto(origin); await page.evaluate(([f, x]) => window[f](x), [fn, t]); };
    reset(); mode = 'ok'; calls.length = 0;

    // documents: listed, opened, searched, filtered, paged
    await mount('mountKb');
    await page.getByText('35 documents').waitFor();
    const db = page.getByRole('link', { name: /Database guide/ });
    check(await db.getAttribute('href') === 'https://github.com/aistudio-hash/AI-CRM/blob/main/docs/engineering/DATABASE_GUIDE.md'
      && await db.getAttribute('target') === '_blank' && (await db.getAttribute('rel')).includes('noopener'), `${label}: a repository path opens on GitHub in a new tab`);
    check(await page.getByRole('link', { name: /Staging login/ }).getAttribute('href') === 'https://test.example.com/login', `${label}: a web address opens as it is`);
    check(await page.getByRole('button', { name: 'Change Database guide' }).count() === 0 && await page.getByRole('button', { name: 'Change Staging login' }).count() === 1,
      `${label}: Change and Remove only where the database says so`);
    check(await page.locator('[data-testid="kb-links"] li').count() === 30, `${label}: 30 at a time`);
    await page.getByRole('button', { name: 'Show more' }).click();
    await page.getByRole('link', { name: /Guide 35/ }).waitFor();
    check(await page.locator('[data-testid="kb-links"] li').count() === 35 && await page.getByRole('button', { name: 'Show more' }).count() === 0, `${label}: Show more reads the rest`);
    await page.getByLabel('Search the documents').fill('migrations');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByText('1 document', { exact: true }).waitFor();
    check(calls.some(c => c.path === '/ai-studio/knowledge/links' && c.query.q === 'migrations'), `${label}: searched on the server`);
    await page.getByLabel('Search the documents').fill('');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByLabel('Category').selectOption('RUNBOOKS');
    // "1 document" can still be there from the search before: wait for the request with the category
    for (let i = 0; i < 200 && !calls.some(c => c.query.category === 'RUNBOOKS'); i++) await page.waitForTimeout(20);
    await page.getByText('1 document', { exact: true }).waitFor();
    check(calls.some(c => c.query.category === 'RUNBOOKS'), `${label}: filtered by category on the server`);
    await page.getByLabel('Category').selectOption('');

    // add a link: checked first
    await page.getByRole('button', { name: 'Add a link' }).click();
    const form = page.getByTestId('kb-link-form');
    await form.locator('#kb-title').fill('Our runbook');
    await form.getByLabel('Path from the top of the repository').fill('../secrets.env');
    await form.getByRole('button', { name: 'Add link' }).click();
    await page.getByText(/Write the path from the top of the repository/).waitFor();
    check(posts('/knowledge/links').length === 0, `${label}: a path out of the repository is refused before asking`);
    await form.getByLabel('A web address').check();
    await form.getByLabel('Web address', { exact: true }).fill('javascript:alert(1)');
    await form.getByRole('button', { name: 'Add link' }).click();
    await page.getByText(/The web address starts with http/).waitFor();
    check(posts('/knowledge/links').length === 0, `${label}: an address that is not http(s) is refused before asking`);
    await form.getByLabel('Web address', { exact: true }).fill('https://wiki.example.com/runbook');
    await form.getByLabel('Category', { exact: true }).selectOption('RUNBOOKS');
    await form.getByLabel(/Project \(optional/).selectOption(P);
    mode = 'refuse';
    await form.getByRole('button', { name: 'Add link' }).click();
    await page.getByText('Project not found.').waitFor();
    check(await page.getByTestId('kb-link-form').count() === 1, `${label}: the server's refusal is shown, the form kept`);
    mode = 'ok';
    await form.getByRole('button', { name: 'Add link' }).click();
    await page.getByRole('link', { name: /Our runbook/ }).waitFor();
    const added = posts('/knowledge/links').at(-1).body;
    check(JSON.stringify(added) === JSON.stringify({ title: 'Our runbook', category: 'RUNBOOKS', url: 'https://wiki.example.com/runbook', projectId: P }),
      `${label}: the address chosen is sent, not the path`, added);

    // change and remove
    await page.getByRole('button', { name: 'Change Staging login' }).click();
    await page.getByTestId('kb-link-form').getByLabel(/Description/).fill('Where the testers log in');
    await page.getByTestId('kb-link-form').getByRole('button', { name: 'Save' }).click();
    // the text also stands in the form that is being saved: wait for the list
    await page.getByTestId('kb-link-form').waitFor({ state: 'detached' });
    await page.getByText('Where the testers log in').waitFor();
    check(calls.some(c => c.method === 'PATCH' && c.path.endsWith(links.find(l => l.title === 'Staging login').id)), `${label}: a link is changed`);
    await page.getByRole('button', { name: 'Remove Staging login' }).click();
    // the CRM's own confirmation (not the browser's): nothing is removed until it is confirmed
    await page.getByTestId('confirm-dialog').waitFor();
    check(posts('/archive').length === 0 && await page.getByTestId('confirm-dialog').getByText(/kept, but no longer listed/).count() === 1, `${label}: Remove asks first, in the CRM's own dialog`);
    await page.getByTestId('confirm-dialog-confirm').click();
    await page.getByText('Link removed').waitFor();
    // the message shows before the list has been read again
    await page.getByRole('link', { name: /Staging login/ }).waitFor({ state: 'detached', timeout: 10000 }).catch(() => undefined);
    check(posts('/archive').length === 1 && await page.getByRole('link', { name: /Staging login/ }).count() === 0, `${label}: removed (archived) after a confirmation`);

    // learnings
    await page.getByRole('tab', { name: 'Learnings' }).click();
    await page.getByText('Login loop on Safari').waitFor();
    await page.getByText('Login loop on Safari').click();
    await page.getByText('The cookie had no SameSite.').waitFor();
    check(await page.getByTestId('kb-learning').getByText('Root cause').isVisible() && await page.getByTestId('kb-learning').getByText('Files').count() === 0,
      `${label}: a learning read in full, empty fields left out`);
    await page.getByRole('button', { name: 'Change' }).click();
    await page.getByTestId('kb-learning-form').getByRole('button', { name: 'Save learning' }).click();
    await page.getByText(/Someone changed this learning since you opened it/).waitFor();
    check(calls.some(c => c.method === 'PATCH' && c.path.endsWith('/learnings/l1') && c.body.version === 1 && c.body.taskId === TASK), `${label}: a change sends its version and task`);
    await page.getByTestId('kb-learning-form').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Write a learning' }).click();
    const lf = page.getByTestId('kb-learning-form');
    await lf.locator('#kl-title').fill('Slow builds');
    await lf.locator('#kl-problem').fill('short');
    await lf.getByRole('button', { name: 'Save learning' }).click();
    await page.getByText(/Describe the problem/).waitFor();
    check(posts('/knowledge/learnings').length === 0, `${label}: a learning is checked before asking`);
    await lf.locator('#kl-problem').fill('Builds took twenty minutes for everyone.');
    await lf.locator('#kl-solution').fill('Cache the dependencies between runs.');
    mode = 'lost';
    await lf.getByRole('button', { name: 'Save learning' }).click();
    await page.getByText('The server did not answer. Try again.').waitFor();
    await lf.getByRole('button', { name: 'Save learning' }).click();
    await page.getByText('Slow builds').waitFor();
    const lp = posts('/knowledge/learnings');
    check(lp.length === 2 && lp[0].body.clientRequestId && lp[0].body.clientRequestId === lp[1].body.clientRequestId, `${label}: a retry reuses the request key`);

    // the task window: offered for a done bug fix; nothing asked for an open task
    reset(); calls.length = 0;
    const task = { id: TASK, projectId: P, projectName: 'CRM', title: 'Fix the login', taskKey: 'CRM-0142', status: 'IN_PROGRESS', devStage: 'TESTING', taskType: 'BUG_FIX',
      complexity: 'SMALL', history: [] };
    await mount('mountTask', task);
    await page.waitForTimeout(100);
    check(await page.getByTestId('task-learnings').count() === 0 && !calls.some(c => c.path.includes('learnings')), `${label}: nothing for an open task, and no request`);
    learnings = [];
    await mount('mountTask', { ...task, status: 'COMPLETED', devStage: 'DONE' });
    await page.getByRole('button', { name: 'Write down what was learned' }).waitFor();
    check(await page.getByText(/Optional: a few lines/).isVisible(), `${label}: a done bug fix offers a learning (not required)`);
    await page.getByRole('button', { name: 'Write down what was learned' }).click();
    check(await page.getByText('On CRM-0142 · Fix the login').isVisible() && await page.getByTestId('kb-learning-form').getByLabel(/Project/).count() === 0,
      `${label}: written on the task (its project comes from it)`);
    await page.getByTestId('kb-learning-form').getByRole('button', { name: 'Cancel' }).click();
    await mount('mountTask', { ...task, status: 'COMPLETED', devStage: 'DONE', taskType: 'FEATURE', complexity: 'MEDIUM' });
    await page.waitForTimeout(150);
    check(await page.getByTestId('task-learnings').count() === 0, `${label}: not offered for a Medium feature without learnings`);

    // before the migration
    mode = 'off';
    await mount('mountKb');
    await page.getByTestId('kb-off').waitFor();
    check(true, `${label}: before the migration the page says so`);
    mode = 'ok';
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    check(width <= viewport.width, `${label}: nothing wider than the screen`, width);
    check(errors.length === 0, `${label}: no script error`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO KNOWLEDGE BROWSER CHECKS PASSED ===`);
