// Browser test of "Unknown" on the task screens (migration 20270509000100): an Operations Head reads the task they gave a Department Head of ANOTHER department,
// but that head's profile is outside what `profiles` lists for them, so the Team Tasks / Reports rows read "Unknown". The real useWorkTasks hook and the real Task
// Reports page run over a fake database client (supabase/tests/ui/task_management_stubs.ts). Proves: the people on the tasks are named from work_task_people();
// `people` (what pickers offer) does NOT gain them; a person is never listed twice; and before the migration is run the page still works and names
// everybody `profiles` lists. Real React, real Chromium.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the task names browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_management_stubs.ts');
const authStub = path.resolve('supabase/tests/ui/task_management_auth_stub.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/task_names_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: authStub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const errors = [];

// what the Operations Head's `profiles` lists (row-level security): a Team Lead and a Team Member of the active department, not the other heads
const PROFILES = [
  { id: 'krupa', full_name: 'Krupa Gurunath Rajpurkar', role: 'TEAM_HEAD', team_id: 't1', department_id: 'd1', status: 'ACTIVE', position: 'Team Lead' },
  { id: 'renuka', full_name: 'Renuka Parche', role: 'TEAM_MEMBER', team_id: 't1', department_id: 'd1', status: 'ACTIVE', position: 'Designer' }
];
// the people on the tasks that profiles did not list: two Department Heads of other departments (one also listed by profiles, to prove no duplicates)
const NAMED = [
  { id: 'aakanksha', full_name: 'Aakanksha Bhavsar', role: 'DEPARTMENT_HEAD', team_id: null, department_id: 'd2', status: 'ACTIVE', position: 'Department Head' },
  { id: 'bina', full_name: 'Bina Shah', role: 'DEPARTMENT_HEAD', team_id: null, department_id: 'd3', status: 'ACTIVE', position: 'Department Head' },
  { id: 'krupa', full_name: 'Krupa Gurunath Rajpurkar', role: 'TEAM_HEAD', team_id: 't1', department_id: 'd1', status: 'ACTIVE', position: 'Team Lead' }
];
let n = 0;
const row = (assignee, by, parent) => ({ id: `w${++n}`, department_id: 'd1', team_id: null, parent_id: parent, customer_id: null, title: `Task ${n}`, description: null, priority: 'MEDIUM', due_date: '2099-01-01',
  assigned_by: by, assignee_id: assignee, status: 'IN_PROGRESS', progress: 20, last_update_note: null, last_update_at: null, completed_at: null, created_at: new Date().toISOString(), assignment_note: null, division: null, handling: null });
const TASKS = [row('aakanksha', 'oh', null), row('aakanksha', 'oh', null), row('bina', 'oh', null), row('krupa', 'oh', null), row('renuka', 'krupa', 'w4')];

const open = async ({ named, namedMissing }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.evaluate(({ profiles, tasks, named, namedMissing }) => {
    window.__tables.profiles.push(...profiles); window.__tables.work_tasks.push(...tasks);
    window.__named = named; window.__state.namedMissing = namedMissing;
    window.mount();
  }, { profiles: PROFILES, tasks: TASKS, named, namedMissing });
  await page.getByRole('heading', { name: 'Reports' }).waitFor();
  return page;
};
const ids = async (page, id) => (await page.getByTestId(id).innerText()).split(',').filter(Boolean);

try {
  // ============================================================ the migration is run: everybody on the tasks is named
  let page = await open({ named: NAMED, namedMissing: false });
  let body = await page.locator('body').innerText();
  check(body.includes('Aakanksha Bhavsar') && body.includes('Bina Shah'), 'the heads of other departments are named in the Reports table');
  check(body.includes('Krupa Gurunath Rajpurkar') && body.includes('Renuka Parche'), 'the people profiles lists are named as before');
  check(!body.includes('Unknown'), 'no row says Unknown', body.slice(0, 400));
  check(await page.getByRole('button', { name: 'View report of Aakanksha Bhavsar' }).count() === 1, 'View Report opens for a named head (the button carries the real name)');
  check((await ids(page, 'people-ids')).join() === 'krupa,renuka', 'the list pickers use (people) did not gain the heads of other departments', await ids(page, 'people-ids'));
  const dir = await ids(page, 'directory-ids');
  check(dir.length === 4 && new Set(dir).size === 4 && ['krupa', 'renuka', 'aakanksha', 'bina'].every(x => dir.includes(x)), 'the directory is people plus the named ones, each once', dir);
  check(await page.evaluate(() => window.__calls.filter(c => c.fn === 'work_task_people').length) >= 1, 'one call to work_task_people() asks for them');
  // the avatar initials come from the real name
  check((await page.locator('table').first().innerText()).includes('Aakanksha Bhavsar') || (await page.locator('table').nth(1).innerText()).includes('Aakanksha Bhavsar'), 'the head is in a table row');
  await page.close();

  // ============================================================ the migration is not run yet: the page works, as before
  page = await open({ named: [], namedMissing: true });
  body = await page.locator('body').innerText();
  check(body.includes('Krupa Gurunath Rajpurkar') && body.includes('Renuka Parche'), 'before the migration: the people profiles lists are still named');
  check(body.includes('Unknown'), 'before the migration: the others still read Unknown (the migration is what names them)');
  check((await ids(page, 'directory-ids')).join() === 'krupa,renuka', 'before the migration: the directory is just people');
  check(await page.getByRole('alert').count() === 0, 'and no error is shown for the missing function');
  await page.close();

  check(errors.length === 0, 'no page error', errors);
  console.log(`=== ${passed} TASK NAMES CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
