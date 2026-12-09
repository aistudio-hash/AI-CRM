// Sales Operations Head: leads by employee (20270423000200), with a stubbed API (page.route): the filter bar on the Lead List and on the My leads page
// (designation -> the names of that designation -> the person; the department dropdown only for a head of several departments), what is sent to the
// server, the status tabs and their counts together with the employee choice, the empty states, the fallback to the old pages when the options are
// not available (an older database), the choice kept in the browser tab, the department switch, and a phone width.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Operations Head lead filter browser test did not run'); process.exit(0); }
const stub = new URL('./ui/staff_forgot_stubs.ts', import.meta.url).pathname;
const authStub = new URL('./ui/oh_lead_filter_auth_stub.tsx', import.meta.url).pathname;
const built = await build({
  entryPoints: ['supabase/tests/ui/oh_lead_filter_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

// ---- the fake database: two Sales departments (A and B) of one Operations Head
const DEPTS = [{ id: 'dA', name: 'Sales North', slug: 'sales-north' }, { id: 'dB', name: 'Sales South', slug: 'sales-south' }];
const person = (id, name, designation, departmentId, team) => ({ id, name, designation, departmentId, team, subRole: null });
const PEOPLE = [
  person('dh-a', 'Devi Head', 'DEPARTMENT_HEAD', 'dA', null),
  person('tl-a', 'Tara Lead', 'TEAM_LEAD', 'dA', 'North Team 1'),
  person('tm-mia', 'Mia Member', 'TEAM_MEMBER', 'dA', 'North Team 1'),
  person('tm-max', 'Max Member', 'TEAM_MEMBER', 'dA', 'North Team 1'),
  person('tm-idle', 'Ivy Idle', 'TEAM_MEMBER', 'dA', 'North Team 1'),
  person('tl-b', 'Tom Lead', 'TEAM_LEAD', 'dB', 'South Team 1'),
  person('tm-nina', 'Nina Member', 'TEAM_MEMBER', 'dB', 'South Team 1')
];
const row = (n, o) => ({
  id: `lead-${n}`, leadCode: `LD-${1000 + n}`, kind: 'CUSTOMER', name: `Customer ${n}`, company: `Company ${n}`, phone: `+91 90000 000${n % 10}`, email: null, source: 'Crocodial',
  temperature: 'WARM', callStatus: null, assigneeId: null, assignee: null, team: null, assignedAt: '2026-11-20T05:00:00Z', lastContacted: null, followUp: null, converted: false, stage: 'LEAD', sheet: null, ...o
});
const OWNER = { oh1: 'Operations Head', 'dh-a': 'Devi Head', 'tl-a': 'Tara Lead', 'tm-mia': 'Mia Member', 'tm-max': 'Max Member', 'tl-b': 'Tom Lead', 'tm-nina': 'Nina Member' };
// [number, department, owner, temperature]
const LEADS = [
  [1, 'dA', 'oh1', 'HOT'], [2, 'dA', 'oh1', 'COLD'],
  [3, 'dA', 'dh-a', 'WARM'],
  [4, 'dA', 'tl-a', 'HOT'], [5, 'dA', 'tl-a', 'WARM'],
  [6, 'dA', 'tm-mia', 'HOT'], [7, 'dA', 'tm-mia', 'HOT'], [8, 'dA', 'tm-mia', 'COLD'],
  [9, 'dA', 'tm-max', 'WARM'],
  [10, 'dB', 'oh1', 'HOT'],
  [11, 'dB', 'tl-b', 'WARM'], [12, 'dB', 'tm-nina', 'HOT'], [13, 'dB', 'tm-nina', 'COLD']
].map(([n, dept, owner, temperature]) => ({ dept, ownerId: owner, ...row(n, { assigneeId: owner, assignee: OWNER[owner], temperature }) }));

function answer(q) {
  const dept = q.get('departmentId');
  const scope = q.get('scope') || 'ALL';
  const personId = q.get('personId');
  const inDept = LEADS.filter(l => l.dept === dept);
  const kindOf = id => PEOPLE.find(p => p.id === id)?.designation;
  const scoped = inDept.filter(l => scope === 'ALL' || (scope === 'MINE' ? l.ownerId === 'oh1' : personId ? l.ownerId === personId : kindOf(l.ownerId) === scope));
  const tab = f => scoped.filter(l => f === 'ALL' || (f === 'HOT' && l.temperature === 'HOT') || (f === 'WARM' && l.temperature === 'WARM') || (f === 'COLD' && l.temperature === 'COLD'));
  const items = tab(q.get('filter') || 'ALL');
  const search = (q.get('search') || '').toLowerCase();
  const shown = items.filter(l => !search || l.name.toLowerCase().includes(search));
  const counts = { all: scoped.length, hot: tab('HOT').length, warm: tab('WARM').length, cold: tab('COLD').length, unassigned: 0, assigned: scoped.length, followUp: 0, converted: 0 };
  const pageSize = Number(q.get('pageSize') || 20), page = Number(q.get('page') || 1);
  return { total: shown.length, page, pageSize, counts, items: shown.slice((page - 1) * pageSize, page * pageSize).map(({ dept: _d, ownerId: _o, ...r }) => r), scope: { departmentId: dept, scope, personId: personId || null } };
}

const ok = (data, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }) });
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }

/** options: what GET /sales-head/oh-lead-filter answers ('older' = the migration is not run yet: not found) */
async function open(mount, { options = 'two', viewport = { width: 1280, height: 1000 } } = {}) {
  const calls = [];
  const page = await browser.newPage({ viewport });
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.route('**/api/v1/**', async r => {
    const url = new URL(r.request().url());
    const p = url.pathname.replace('/api/v1', '');
    calls.push({ path: p, query: Object.fromEntries(url.searchParams) });
    if (p === '/sales-head/oh-lead-filter') {
      if (options === 'older') return r.fulfill(ok({ code: 'NOT_FOUND', message: 'Could not find the function' }, 404));
      if (options === 'one') return r.fulfill(ok({ activeDepartmentId: 'dA', departments: [DEPTS[0]], people: PEOPLE.filter(x => x.departmentId === 'dA') }));
      return r.fulfill(ok({ activeDepartmentId: 'dA', departments: DEPTS, people: PEOPLE }));
    }
    if (p === '/sales-head/oh-leads') return r.fulfill(ok(answer(url.searchParams)));
    if (p === '/sales-head/leads') {
      const items = LEADS.filter(l => l.dept === 'dA').map(({ dept: _d, ownerId: _o, ...x }) => x);
      return r.fulfill(ok({ total: items.length, page: 1, pageSize: 20, counts: { all: items.length, hot: 0, warm: 0, cold: 0, unassigned: 0, assigned: items.length, followUp: 0, converted: 0 }, items }));
    }
    if (p === '/sales-head/team-people') return r.fulfill(ok(PEOPLE.filter(x => x.departmentId === 'dA').map(x => ({ id: x.id, name: x.name, subRole: null, team: x.team, role: x.designation }))));
    if (p === '/pipeline/customers') return r.fulfill(ok({ items: [], page: 1, pageSize: 10, total: 0 }));
    if (p === '/pipeline/services' || p === '/lead-tags') return r.fulfill(ok([]));
    if (p === '/pipeline/leads/crocodial-statuses') return r.fulfill(ok([]));
    if (p === '/pipeline/leads/tag-counts') return r.fulfill(ok({}));
    return r.fulfill(ok({ code: 'NOT_FOUND', message: 'Not found.' }, 404));
  });
  await page.goto(base);
  await page.evaluate(fn => window[fn](), mount);
  return { page, calls };
}
const lastOh = calls => [...calls].reverse().find(c => c.path === '/sales-head/oh-leads')?.query || {};
const ohCalls = calls => calls.filter(c => c.path === '/sales-head/oh-leads').length;
const names = async page => (await page.locator('tbody tr td:nth-child(2) span.font-semibold').allInnerTexts()).sort();
const tabCount = async (page, label) => Number((await page.getByRole('tab', { name: new RegExp(`^${label}`) }).innerText()).replace(/\D+/g, ' ').trim().split(' ').pop());
const optionTexts = (page, id) => page.getByTestId(id).locator('option').allInnerTexts();
const waitFor = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 }).catch(async e => { console.error('TIMEOUT page text:', (await page.locator('body').innerText()).slice(0, 1500)); throw e; });

try {
  // ---- Lead List, a head of two departments
  {
    const { page, calls } = await open('mountDepartmentLeads');
    await page.getByTestId('oh-lead-filter').waitFor();
    await page.getByText('Customer 1', { exact: true }).first().waitFor();
    check(await page.getByTestId('oh-filter-department').count() === 1, 'a head of several departments gets the department dropdown');
    check(JSON.stringify(await optionTexts(page, 'oh-filter-department')) === JSON.stringify(['Sales North', 'Sales South']), 'the department names come from the database');
    check(JSON.stringify(await optionTexts(page, 'oh-filter-view')) === JSON.stringify(['My Leads', 'All Department Leads', 'Department Head', 'Team Lead', 'Team Member']), 'the employee view offers the five choices');
    check(await page.getByTestId('oh-filter-view').inputValue() === 'ALL', 'the Lead List starts on All Department Leads');
    check(await page.getByTestId('oh-filter-person').count() === 0, 'no name dropdown until a designation is chosen');
    let q = lastOh(calls);
    check(q.departmentId === 'dA' && q.scope === 'ALL' && !q.personId, 'All Department Leads asks for the open department and no person', q);
    check((await names(page)).length === 9, 'all nine leads of the department are listed', await names(page));
    check(await tabCount(page, 'All Leads') === 9 && await tabCount(page, 'Hot Leads') === 4, 'the tabs count the department');

    // designation -> names of that designation in this department only
    await page.getByTestId('oh-filter-view').selectOption('TEAM_MEMBER');
    await page.getByTestId('oh-filter-person').waitFor();
    check(JSON.stringify(await optionTexts(page, 'oh-filter-person')) === JSON.stringify(['All Team Members', 'Mia Member · North Team 1', 'Max Member · North Team 1', 'Ivy Idle · North Team 1']), 'the name dropdown lists the Team Members of the department (not the other department)', await optionTexts(page, 'oh-filter-person'));
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 4);
    q = lastOh(calls);
    check(q.scope === 'TEAM_MEMBER' && !q.personId, 'a designation alone asks for every person of that designation', q);
    check(await tabCount(page, 'All Leads') === 4, 'the counts follow the employee view', await tabCount(page, 'All Leads'));

    // a person
    await page.getByTestId('oh-filter-person').selectOption('tm-mia');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 3);
    q = lastOh(calls);
    check(q.scope === 'TEAM_MEMBER' && q.personId === 'tm-mia' && q.departmentId === 'dA', 'a person is asked for by id, with the designation and department', q);
    check(JSON.stringify(await names(page)) === JSON.stringify(['Customer 6', 'Customer 7', 'Customer 8']), 'only that person\'s leads are listed', await names(page));

    // the status tab works together with the person
    await page.getByRole('tab', { name: /^Hot Leads/ }).click();
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 2);
    q = lastOh(calls);
    check(q.filter === 'HOT' && q.personId === 'tm-mia' && q.scope === 'TEAM_MEMBER', 'the status tab and the employee choice are sent together', q);
    check(await tabCount(page, 'All Leads') === 3 && await tabCount(page, 'Hot Leads') === 2 && await tabCount(page, 'Cold Leads') === 1, 'the counts stay those of the chosen person while a status tab is open');

    // changing the designation clears the person and keeps the status tab
    await page.getByTestId('oh-filter-view').selectOption('TEAM_LEAD');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 1);
    q = lastOh(calls);
    check(q.scope === 'TEAM_LEAD' && !q.personId && q.filter === 'HOT', 'a new designation drops the person and keeps the status tab', q);
    check(JSON.stringify(await optionTexts(page, 'oh-filter-person')) === JSON.stringify(['All Team Leads', 'Tara Lead · North Team 1']), 'the Team Leads of the department are listed');

    // My Leads
    await page.getByTestId('oh-filter-view').selectOption('MINE');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 1);
    q = lastOh(calls);
    check(q.scope === 'MINE' && !q.personId, 'My Leads asks for the head\'s own leads', q);
    check(await page.getByTestId('oh-filter-person').count() === 0, 'My Leads has no name dropdown');

    // searching still works with the employee view
    await page.getByTestId('oh-filter-view').selectOption('ALL');
    await page.getByRole('tab', { name: /^All Leads/ }).click();
    await page.getByLabel('Search leads').fill('Customer 4');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 1);
    check(lastOh(calls).search === 'Customer 4' && lastOh(calls).scope === 'ALL', 'the search is sent with the employee view', lastOh(calls));
    await page.close();
  }

  // ---- the department dropdown switches the dashboard and clears the person
  {
    const { page, calls } = await open('mountDepartmentLeads');
    await page.getByTestId('oh-lead-filter').waitFor();
    await page.getByTestId('oh-filter-view').selectOption('TEAM_MEMBER');
    await page.getByTestId('oh-filter-person').selectOption('tm-max');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 1);
    await page.getByTestId('oh-filter-department').selectOption('dB');
    await waitFor(page, () => (window.__chosen || []).includes('dB'));
    check(true, 'choosing another department switches the dashboard to it (the header\'s switch)');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 2);
    const q = lastOh(calls);
    check(q.departmentId === 'dB' && q.scope === 'TEAM_MEMBER' && !q.personId, 'the other department keeps the designation and drops the person', q);
    check(JSON.stringify(await optionTexts(page, 'oh-filter-person')) === JSON.stringify(['All Team Members', 'Nina Member · South Team 1']), 'the names are those of the other department', await optionTexts(page, 'oh-filter-person'));
    check(JSON.stringify(await names(page)) === JSON.stringify(['Customer 12', 'Customer 13']), 'only the other department\'s leads are listed', await names(page));
    // the choice is kept in this browser tab: mounting again starts where the head left off
    await page.evaluate(() => window.mountDepartmentLeads());
    await page.getByTestId('oh-lead-filter').waitFor();
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 2);
    check(await page.getByTestId('oh-filter-view').inputValue() === 'TEAM_MEMBER' && await page.getByTestId('oh-filter-department').inputValue() === 'dB', 'the choice is kept when the page is opened again');
    await page.close();
  }

  // ---- empty states: a person without leads; a designation nobody holds
  {
    const { page } = await open('mountDepartmentLeads');
    await page.getByTestId('oh-lead-filter').waitFor();
    await page.getByTestId('oh-filter-view').selectOption('TEAM_MEMBER');
    await page.getByTestId('oh-filter-person').selectOption('tm-idle');
    await page.getByText('No leads for this selection').waitFor();
    check(true, 'a person without leads shows an empty state, not an error');
    check(await page.getByRole('alert').count() === 0, 'and no error banner');
    await page.getByTestId('oh-filter-department').selectOption('dB');
    await page.getByTestId('oh-filter-view').selectOption('DEPARTMENT_HEAD');
    await page.getByTestId('oh-filter-none').waitFor();
    check(/No active Department Head in this department/.test(await page.getByTestId('oh-filter-none').innerText()), 'a designation nobody holds in the department says so');
    await page.close();
  }

  // ---- a head of one department: no department dropdown
  {
    const { page } = await open('mountDepartmentLeads', { options: 'one' });
    await page.getByTestId('oh-lead-filter').waitFor();
    check(await page.getByTestId('oh-filter-department').count() === 0, 'a head of one department has no department dropdown');
    check(await page.getByTestId('oh-filter-view').count() === 1, 'but still the employee view');
    await page.close();
  }

  // ---- older database (the migration is not run): the page is what it always was
  {
    const { page, calls } = await open('mountDepartmentLeads', { options: 'older' });
    await page.getByText('Customer 1', { exact: true }).first().waitFor();
    check(await page.getByTestId('oh-lead-filter').count() === 0, 'without the migration the filter bar is not offered');
    check(calls.some(c => c.path === '/sales-head/leads') && ohCalls(calls) === 0, 'and the Lead List uses the existing endpoint');
    check(await page.getByLabel('Filter by assigned team member').count() === 1, 'with its old team member dropdown');
    await page.close();
  }

  // ---- My leads: the pipeline stays for My Leads; the other views list the leads
  {
    const { page, calls } = await open('mountMyLeads');
    await page.getByTestId('oh-lead-filter').waitFor();
    check(await page.getByTestId('oh-filter-view').inputValue() === 'MINE', 'My leads starts on My Leads');
    await page.getByRole('button', { name: /Add lead/i }).first().waitFor();
    check(ohCalls(calls) === 0, 'My Leads is the pipeline page: no employee list is asked for');
    await page.getByTestId('oh-filter-view').selectOption('TEAM_LEAD');
    await page.getByTestId('oh-filter-person').selectOption('tl-a');
    await waitFor(page, () => document.querySelectorAll('tbody tr').length === 2);
    const q = lastOh(calls);
    check(q.scope === 'TEAM_LEAD' && q.personId === 'tl-a' && q.departmentId === 'dA', 'another employee view lists that person\'s leads', q);
    check(await page.getByTestId('oh-lead-filter').count() === 1, 'the filter bar stays while the view changes');
    await page.getByTestId('oh-filter-view').selectOption('MINE');
    await page.getByRole('button', { name: /Add lead/i }).first().waitFor();
    check(true, 'My Leads brings the pipeline page (Add lead) back');
    await page.close();
  }

  // ---- phone width: nothing overflows and the controls are reachable
  {
    const { page } = await open('mountDepartmentLeads', { viewport: { width: 390, height: 800 } });
    await page.getByTestId('oh-lead-filter').waitFor();
    await page.getByTestId('oh-filter-view').selectOption('TEAM_MEMBER');
    await page.getByTestId('oh-filter-person').selectOption('tm-mia');
    await page.locator('ul li').getByText('Customer 6', { exact: true }).waitFor();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(over <= 1, 'no horizontal scrolling at a phone width', over);
    const box = await page.getByTestId('oh-filter-person').boundingBox();
    check(box && box.x >= 0 && box.x + box.width <= 390, 'the name dropdown fits the screen', box);
    await page.close();
  }
  console.log(`\n${passed} checks passed`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  srv.close();
}
if (!process.exitCode) console.log('=== OPERATIONS HEAD LEAD FILTER BROWSER TESTS PASSED ===');
