// Browser test of "Change role / team" (Managing Director / CEO): demoting a Team Lead asks who their Team Members report to now, the job role offered is that
// of the chosen position and team, a promotion keeps it, and the requests sent are exactly what the dialog shows; and of the staff list it is opened from. Real
// React components + the app's real stylesheet (npm run build first); the API is an in-page stand-in. Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the staff placement browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the staff placement browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const work = mkdtempSync(path.join(tmpdir(), 'sp-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/staff_placement_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /\/context\/(AuthContext|DepartmentContext)$/ }, () => ({ path: path.resolve('supabase/tests/ui/hr_designations_stubs.ts') }));
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts') }));
  } }]
});
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

const SALES = 'b0000000-0000-4000-8000-000000000001', SUPPORT = 'b0000000-0000-4000-8000-000000000002', LIAM = 'a0000000-0000-4000-8000-000000000002', SAM = 'a0000000-0000-4000-8000-000000000003';
const apiScript = () => {
  const leads = {
    'b0000000-0000-4000-8000-000000000001': [{ id: 'a0000000-0000-4000-8000-000000000001', fullName: 'Lena Lead', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000001' }, { id: 'a0000000-0000-4000-8000-000000000002', fullName: 'Liam Lead', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000001' }],
    'b0000000-0000-4000-8000-000000000002': [{ id: 'a0000000-0000-4000-8000-000000000003', fullName: 'Sam Support', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000002' }]
  };
  window.__profile = { id: 'md', fullName: 'Managing Director', email: 'md@example.com', role: 'SUPER_ADMIN', status: 'ACTIVE', departmentId: null, teamId: null, department: null, team: null };
  window.__bodies = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  const list = items => json({ items, total: items.length, page: 1, pageSize: 100 });
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const p = u.pathname.replace('/api/v1', '');
    const placed = Object.values(window.__people).filter(x => x.departmentId === window.__shown && 'jobRole' in x);
    if (p === '/users' && method === 'GET') return list(u.searchParams.get('teamId') ? leads[u.searchParams.get('teamId')] ?? [] : u.searchParams.get('role') === 'DEPARTMENT_HEAD' ? [] : placed);
    if (p === '/users/department-heads') return json([{ profile: window.__people.sharedHead, access: [] }]);
    if (p === '/teams') return json(window.__teams);
    if (p === '/reassignment-queue') return json([]);
    const [, id, call] = p.match(/^\/users\/([^/]+)\/(placement|job-role|meta-verifier|technical-consultant)$/) ?? [];
    if (!call || method !== 'POST') return json({ code: 'NOT_FOUND', message: 'Not found' }, 404);
    // every request in call order; a saved change is also made to the person, for the next time the list loads
    const body = JSON.parse(init.body);
    window.__bodies.push({ id, call, body });
    const key = Object.keys(window.__people).find(k => window.__people[k].id === id);
    if (call === 'job-role') {
      if (window.__refuseJobRole) return json({ code: 'SERVICE_UNAVAILABLE', message: 'This feature needs a database update that has not been applied yet.' }, 503);
      window.__people[key] = { ...window.__people[key], jobRole: body.role };
      return json({ id, jobRole: body.role, changed: true });
    }
    if (call !== 'placement') return json({ id });
    const was = window.__people[key];
    // the database keeps the job role of a Sales Team Member who is promoted
    const kept = was.role === 'TEAM_MEMBER' && body.role !== 'TEAM_MEMBER' && was.team?.division === 'SALES' ? { jobRole: was.salesSubRole ?? 'SALES_EXECUTIVE' } : {};
    window.__people[key] = { ...was, role: body.role, teamId: body.teamId ?? null, team: (window.__teams ?? []).find(t => t.id === body.teamId) ?? null, managerId: body.teamLeadId ?? null, salesSubRole: body.salesSubRole ?? null, ...kept };
    return json({ id, role: body.role, departmentId: 'c0000000-0000-4000-8000-000000000001', teamId: body.teamId ?? null, managerId: body.teamLeadId ?? null, salesSubRole: body.salesSubRole ?? null, defaultDashboard: null, membersMoved: 0, pendingReportsMoved: 0 });
  };
};

const newPage = async (vp = { width: 1280, height: 900 }) => {
  const page = await browser.newPage({ viewport: vp, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  page.on('pageerror', e => { console.log('pageerror:', e.message.slice(0, 300)); process.exitCode = 1; });
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div>`);
  await page.evaluate(apiScript);
  await page.addScriptTag({ content: bundle });
  return page;
};
const open = async (who, { viewport, divisions, slug, before } = {}) => {
  const page = await newPage(viewport);
  if (before) await page.evaluate(before);
  await page.evaluate(([v, d, s]) => window.mount(v, d ?? undefined, s ?? undefined), [who, divisions ?? null, slug ?? null]);
  await page.waitForSelector('[data-testid="change-placement-dialog"]');
  return page;
};
const at = (page, id) => page.locator(`[data-testid="${id}"]`);
const optionsOf = async (page, id) => (await at(page, id).locator('option').allInnerTexts()).join(', ');
const sentBy = page => page.evaluate(() => window.__bodies);
/** SHOTS=<folder> also keeps pictures of the dialog and the list, to look at. */
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
const LEAD_JOB_ROLES = 'Not assigned, Business Associate, Telecaller, Sales Executive';

try {
  { // demoting a Team Lead
    const page = await open('lead');
    check(await at(page, 'placement-save').isDisabled(), 'nothing changed yet: Save is disabled');
    check(await optionsOf(page, 'placement-role') === 'Team Member, Team Lead, Department Head', 'the new role is a position only', await optionsOf(page, 'placement-role'));
    check(/Now: Team Lead · Not assigned · Sales · Alpha/.test(await at(page, 'change-placement-dialog').innerText()), '"Now" names the position, the job role, the team and the department');
    await at(page, 'placement-role').selectOption('TEAM_MEMBER');
    await page.waitForSelector(`[data-testid="placement-successor"] option[value="${LIAM}"]`, { state: 'attached' });
    const successorOptions = await at(page, 'placement-successor').locator('option').allInnerTexts();
    check(!successorOptions.some(t => /Lena/.test(t)), 'the Team Lead who leaves is not offered as their own successor', successorOptions);
    await page.waitForFunction(id => document.querySelector('[data-testid="placement-lead"]')?.value === id, LIAM);
    check(true, 'in a team with one other Team Lead, that Team Lead is chosen as "Reports to"');
    await at(page, 'placement-save').click();
    await page.waitForSelector('[role="alert"]:has-text("report to now")');
    check((await sentBy(page)).length === 0, 'without a successor nothing is sent, and the dialog says why');
    await at(page, 'placement-successor').selectOption(LIAM);
    check(await optionsOf(page, 'placement-job-role') === 'Sales Executive, Telecaller, Business Associate, Influencer, Visit Sales, Business Partner', 'a Team Member of a Sales team can have any of the six Sales roles', await optionsOf(page, 'placement-job-role'));
    await at(page, 'placement-job-role').selectOption('BUSINESS_ASSOCIATE');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__changed === true && window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].id === 'a0000000-0000-4000-8000-000000000001' && sent[0].body.role === 'TEAM_MEMBER' && sent[0].body.teamId === SALES && sent[0].body.teamLeadId === LIAM && sent[0].body.successorLeadId === LIAM && sent[0].body.salesSubRole === 'BUSINESS_ASSOCIATE',
      'one request carries the role, team, Team Lead, successor and Sales role', sent);
    await page.waitForSelector('[data-testid="toast-success"]:has-text("Business Associate")');
    check(true, 'a success toast says what changed');
    await page.close();
  }
  { // a promotion keeps the job role: the database does that, so it also works while the database update is missing
    const page = await open('associate', { before: () => { window.__refuseJobRole = true; } });
    await at(page, 'placement-role').selectOption('TEAM_HEAD');
    check(await optionsOf(page, 'placement-job-role') === LEAD_JOB_ROLES && await at(page, 'placement-job-role').inputValue() === 'BUSINESS_ASSOCIATE', 'a Business Associate made Team Lead: the box opens on Business Associate', await optionsOf(page, 'placement-job-role'));
    await shot(page, 'promotion');
    await at(page, 'placement-save').click();
    await page.waitForSelector('[data-testid="toast-success"], [role="alert"]');
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].call === 'placement' && sent[0].body.role === 'TEAM_HEAD' && !sent[0].body.salesSubRole && await page.evaluate(() => window.__closed === true), 'left as it is, only the promotion is sent, and it succeeds', sent);
    check(!/job role/.test(await at(page, 'toast-success').innerText()), 'the toast names no job role: it was not changed', await at(page, 'toast-success').innerText());
    await page.close();
  }
  { // a promotion with another job role: placement first, then the job role, both with the note
    const page = await open('associate');
    await at(page, 'placement-role').selectOption('TEAM_HEAD');
    await at(page, 'placement-job-role').selectOption('SALES_EXECUTIVE');
    await page.fill('input[placeholder^="e.g. Promoted"]', ' Field visits from now on ');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 2 && sent[0].call === 'placement' && sent[1].call === 'job-role' && sent[1].body.role === 'SALES_EXECUTIVE', 'made Team Lead, then the job role that was picked is saved', sent);
    check(sent.every(s => s.body.note === 'Field visits from now on'), 'the note goes with both', sent);
    await page.waitForSelector('[data-testid="toast-success"]:has-text("(job role: Sales Executive)")');
    check(true, 'and the toast names the new job role');
    await page.close();
  }
  { // an Influencer has nothing a Team Lead can keep
    const page = await open('influencer');
    await at(page, 'placement-role').selectOption('TEAM_HEAD');
    check(await at(page, 'placement-job-role').inputValue() === 'NOT_ASSIGNED', 'an Influencer made Team Lead: Not assigned');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].call === 'placement', 'and only the placement is sent', sent);
    await page.close();
  }
  { // a Department Head's job role alone
    const page = await open('salesHead');
    check(await optionsOf(page, 'placement-job-role') === LEAD_JOB_ROLES && await at(page, 'placement-job-role').inputValue() === 'NOT_ASSIGNED' && await at(page, 'placement-save').isDisabled(), 'a Sales Department Head opens on Not assigned, with nothing to save');
    await at(page, 'placement-job-role').selectOption('BUSINESS_ASSOCIATE');
    check(await at(page, 'placement-dashboard').count() === 0, 'their dashboard does not change, so the dialog does not announce one');
    await page.fill('input[placeholder^="e.g. Promoted"]', 'Agreed with HR');
    await shot(page, 'department-head');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true && window.__changed === true);
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].call === 'job-role' && sent[0].id === 'a0000000-0000-4000-8000-000000000008' && sent[0].body.role === 'BUSINESS_ASSOCIATE', 'only the job role is sent: the placement stays untouched', sent);
    check(sent[0].body.note === 'Agreed with HR', 'with the note that was typed', sent);
    await page.waitForSelector('[data-testid="toast-success"]:has-text("job role is now Business Associate")');
    check(true, 'and the toast says exactly that');
    await page.close();
  }
  for (const [divisions, where] of [[['SALES', 'SUPPORT'], 'where there is a Sales team'], [['SUPPORT'], 'they already have, also where there is no Sales team']]) { // and back to "Not assigned"
    const page = await open('openHead', { divisions });
    check(await optionsOf(page, 'placement-job-role') === LEAD_JOB_ROLES && await at(page, 'placement-job-role').inputValue() === 'TELECALLER', `a Department Head with no side set shows the job role ${where}`);
    await at(page, 'placement-job-role').selectOption('NOT_ASSIGNED');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].call === 'job-role' && sent[0].body.role === null, 'Not assigned takes the job role away', sent);
    await page.close();
  }
  { // nobody else has a job role
    for (const [who, options, label] of [['supportHead', {}, 'the head of the Support side'], ['supportLead', {}, 'a Support Team Lead'], ['officeHead', { divisions: ['GENERAL'], slug: 'office' }, 'the head of a department without Sales'],
      ['studioHead', { divisions: ['SALES', 'SUPPORT', 'GENERAL'], slug: 'designstudio' }, 'the head of Amuwa Design Studio, although it still has an old Sales team'], ['olderLead', {}, 'a Team Lead on a database without job roles']]) {
      const page = await open(who, options);
      check(await at(page, 'placement-job-role').count() === 0 && !/Not assigned|Telecaller/.test(await at(page, 'change-placement-dialog').innerText()), `no job role for ${label}`);
      await page.close();
    }
    const page = await open('olderAssociate');
    check(await at(page, 'placement-job-role').inputValue() === 'BUSINESS_ASSOCIATE', 'on that database a Team Member still has their Sales role');
    await at(page, 'placement-role').selectOption('TEAM_HEAD');
    check(await at(page, 'placement-job-role').count() === 0, 'and a promotion there offers no job role');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].call === 'placement', 'so only the placement is sent, as before', sent);
    await page.close();
  }
  { // a Team Member moved to the Support team, on a phone
    const page = await open('member', { viewport: { width: 390, height: 844 } });
    await at(page, 'placement-job-role').selectOption('TELECALLER');
    await at(page, 'placement-team').selectOption(SUPPORT);
    await page.waitForFunction(id => document.querySelector('[data-testid="placement-lead"]')?.value === id, SAM);
    check(await optionsOf(page, 'placement-job-role') === 'Support Team Member, Technical Consultant, Meta Verifier' && await at(page, 'placement-job-role').inputValue() === 'SUPPORT_MEMBER', 'in a Support team: a regular member, or one of the two Support positions', await optionsOf(page, 'placement-job-role'));
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'fits a phone screen without sideways scrolling');
    await shot(page, 'phone');
    await at(page, 'placement-team').selectOption(SALES);
    check(await at(page, 'placement-job-role').inputValue() === 'TELECALLER', 'back in the Sales team, the job role chosen first is still there');
    await at(page, 'placement-role').selectOption('DEPARTMENT_HEAD');
    check(await at(page, 'placement-team').count() === 0 && await at(page, 'placement-lead').count() === 0, 'a Department Head has no team and no Team Lead');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const [placement, job] = await sentBy(page);
    check(placement.body.role === 'DEPARTMENT_HEAD' && placement.body.departmentId === 'c0000000-0000-4000-8000-000000000001' && !placement.body.teamId && !placement.body.teamLeadId && !placement.body.salesSubRole, 'a Department Head is placed in the department, with no team', placement);
    check(job.call === 'job-role' && job.body.role === 'TELECALLER', 'and gets the job role on the screen', job);
    await page.close();
  }
  { // a Meta Verifier made Team Lead: the dialog says they stop being one, and which dashboard they open
    const page = await open('verifier');
    check(await at(page, 'placement-role').inputValue() === 'TEAM_MEMBER' && await at(page, 'placement-job-role').inputValue() === 'META_VERIFIER' && await at(page, 'placement-save').isDisabled(),
      'a Meta Verifier is a Team Member with the job role Meta Verifier, with nothing to save');
    check(/Now: Team Member · Meta Verifier · Support/.test(await at(page, 'change-placement-dialog').innerText()), '"Now" names the Meta Verifier');
    await at(page, 'placement-role').selectOption('TEAM_HEAD');
    await page.waitForSelector('[data-testid="placement-loses-position"]');
    check(/stops being a Meta Verifier/.test(await at(page, 'placement-loses-position').innerText()) && await at(page, 'placement-job-role').count() === 0, 'made Team Lead, the dialog warns they stop being a Meta Verifier');
    check(/Support Team Lead Dashboard/.test(await at(page, 'placement-dashboard').innerText()), 'and shows the dashboard they will open');
    // back to Team Member: only the flag is removed, the placement is not sent again
    await at(page, 'placement-role').selectOption('TEAM_MEMBER');
    check(await at(page, 'placement-job-role').inputValue() === 'META_VERIFIER' && await at(page, 'placement-save').isDisabled(), 'back to Team Member: still a Meta Verifier, nothing to save');
    await at(page, 'placement-job-role').selectOption('SUPPORT_MEMBER');
    check(/Support Team Member Dashboard/.test(await at(page, 'placement-dashboard').innerText()), 'as a plain Team Member: the Support Team Member dashboard');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 1 && sent[0].call === 'meta-verifier' && sent[0].body.value === false, 'only the Meta Verifier flag is removed', sent);
    await page.close();
  }
  { // a Meta Verifier moved to a Sales team: said as well, although they stay a Team Member
    const page = await open('verifier');
    check(await at(page, 'placement-loses-position').count() === 0, 'nothing chosen yet: no warning');
    await at(page, 'placement-team').selectOption(SALES);
    await page.waitForSelector('[data-testid="placement-loses-position"]');
    check(/stops being a Meta Verifier: only a Team Member of a Support team can be one/.test(await at(page, 'placement-loses-position').innerText()), 'moved to a Sales team, the dialog warns they stop being a Meta Verifier');
    await at(page, 'placement-job-role').selectOption('BUSINESS_ASSOCIATE');
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 2 && sent[0].call === 'placement' && sent[0].body.teamId === SALES && sent[0].body.salesSubRole === 'BUSINESS_ASSOCIATE'
          && sent[1].call === 'meta-verifier' && sent[1].body.value === false, 'moved as a Business Associate, then the Meta Verifier flag is removed', sent);
    await page.close();
  }
  { // a Sales Team Member made Meta Verifier: placement first, then the flag
    const page = await open('member');
    await at(page, 'placement-team').selectOption(SUPPORT);
    await at(page, 'placement-job-role').selectOption('META_VERIFIER');
    check(/Meta Verifier Dashboard/.test(await at(page, 'placement-dashboard').innerText()), 'the dialog shows the Meta Verifier dashboard');
    await page.waitForFunction(id => document.querySelector('[data-testid="placement-lead"]')?.value === id, SAM);
    await at(page, 'placement-save').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await sentBy(page);
    check(sent.length === 2 && sent[0].body.role === 'TEAM_MEMBER' && sent[0].body.teamId === SUPPORT && !sent[0].body.salesSubRole
          && sent[1].call === 'meta-verifier' && sent[1].body.value === true, 'moved to Support as a Team Member, then made Meta Verifier', sent);
    await page.close();
  }
  { // the staff list the dialog is opened from
    const page = await newPage();
    await page.evaluate(() => window.mountList());
    const row = name => page.locator('tr', { hasText: name });
    const openFor = async name => { await row(name).locator('[data-testid="change-placement"]').click(); await page.waitForSelector('[data-testid="change-placement-dialog"]'); };
    await row('Lena Lead').waitFor();
    await row('Shan Shared').waitFor();
    const text = async name => (await row(name).locator('td').nth(1).innerText()).replace(/\s+/g, ' ');
    check(/Team Lead Sales · Job role not assigned/.test(await text('Lena Lead')), 'the list says that a Sales Team Lead has no job role', await text('Lena Lead'));
    check(/Job role not assigned/.test(await text('Hana Head')) && /Telecaller/.test(await text('Omar Open')), 'and shows that of the Department Heads', [await text('Hana Head'), await text('Omar Open')]);
    check(!/Job role|Telecaller/.test(await text('Sam Support') + await text('Uma Head')) && /Sales · Business Associate/.test(await text('Bela Associate')), 'Support has none; a Team Member keeps showing their Sales role');
    await shot(page, 'list');

    await openFor('Shan Shared');
    await at(page, 'placement-job-role').selectOption('BUSINESS_ASSOCIATE');
    await at(page, 'placement-save').click();
    await row('Shan Shared').filter({ hasText: 'Business Associate' }).waitFor();
    check(await at(page, 'change-placement-dialog').count() === 0, 'after saving, the list shows the new job role, also for a head who only works in this department');

    // the position is saved and the job role refused (an older database): said, and saving again sends only what is left
    await page.evaluate(() => { window.__refuseJobRole = true; window.__bodies.length = 0; });
    await openFor('Bela Associate');
    await at(page, 'placement-role').selectOption('TEAM_HEAD');
    await at(page, 'placement-job-role').selectOption('TELECALLER');
    await at(page, 'placement-save').click();
    await page.waitForSelector('[role="alert"]:has-text("The role and team were saved, but: This feature needs a database update")');
    await page.waitForSelector('[data-testid="change-placement-dialog"]:has-text("Now: Team Lead · Business Associate")');
    check(await at(page, 'placement-job-role').inputValue() === 'TELECALLER', 'a refused job role: the dialog says that the role and team were saved, and stays open on what was chosen');
    await page.evaluate(() => { window.__refuseJobRole = false; });
    await at(page, 'placement-save').click();
    await row('Bela Associate').filter({ hasText: 'Team Lead' }).filter({ hasText: 'Telecaller' }).waitFor();
    const calls = (await sentBy(page)).map(b => b.call).join(', ');
    check(calls === 'placement, job-role, job-role' && await at(page, 'change-placement-dialog').count() === 0, 'saving again sends only the job role, not the placement a second time', calls);
    await page.close();
  }
  { // International: one team for Sales and Support, so its head can have a job role, but the list does not ask for one
    const page = await newPage();
    await page.evaluate(() => { window.__people.sharedHead.headDivision = null; window.mountList('international', ['GENERAL']); });
    const row = page.locator('tr', { hasText: 'Ira Abroad' });
    await row.waitFor();
    await page.locator('tr', { hasText: 'Shan Shared' }).filter({ hasText: 'Job role not assigned' }).waitFor();
    check(true, 'the head of another department who works there too is still listed as "not assigned"');
    check(!/Job role/.test(await row.innerText()), 'the list does not call the head of International "not assigned"', await row.innerText());
    await row.locator('[data-testid="change-placement"]').click();
    check(await optionsOf(page, 'placement-job-role') === LEAD_JOB_ROLES && await at(page, 'placement-job-role').inputValue() === 'NOT_ASSIGNED', 'but they can be given a job role');
    await at(page, 'placement-job-role').selectOption('BUSINESS_ASSOCIATE');
    await at(page, 'placement-save').click();
    await row.filter({ hasText: 'Business Associate' }).waitFor();
    check((await sentBy(page)).map(b => b.call).join(', ') === 'job-role', 'which the list then shows');
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`=== STAFF PLACEMENT BROWSER CHECKS PASSED (${passed}) ===`);
