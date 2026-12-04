// Browser test of Crocodial branches in Super Admin → Crocodial Integration (20270321000100): one Crocodial account with two branches serving
// M Pillar Sales and D Talk Corporation Sales; each department link chooses its branch by id; a mapping shows its branch and the last
// successful sync; the people offered for mapping into DTalk Sales are only the DTalk branch's Crocodial users.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { answerAppDialogs, appDialogs } from './ui/appDialogs.mjs';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Crocodial browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/crocodial_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API -----------------------------------------------------------------------------------------------------------------------
const MP = 'dddddddd-0000-4000-8000-000000000001', DT = 'dddddddd-0000-4000-8000-000000000002', CONN = 'cccccccc-0000-4000-8000-000000000001';
const now = new Date().toISOString();
const link = (id, dept, name, branch) => ({ id, connectionId: CONN, departmentId: dept, departmentName: name, division: 'SALES', enabled: true, stage: 'PILOT', updatedAt: now, mdDisabledAt: null,
  branchExternalId: branch, branchName: branch === 121 ? 'M pillar corporation' : branch === 300 ? 'DTalk' : null });
const emp = (id, name, branches) => ({ connectionId: CONN, externalId: id, name, isActive: true, branchIds: branches, lastSeenAt: now, missingSince: null, mappingStatus: null });
const o = {
  rollout: [{ departmentId: MP, departmentName: 'M Pillar', departmentSlug: 'mpillar', division: 'SALES', allowed: true, note: null, updatedAt: now },
            { departmentId: DT, departmentName: 'D Talk Corporation', departmentSlug: 'dtalk', division: 'SALES', allowed: true, note: null, updatedAt: now }],
  connections: [{ id: CONN, name: 'Crocodial account', externalAccountLabel: 'M pillar corporation', credentialRef: 'CROCODIAL_TOKEN_RESHMA', credentialConfigured: true, enabled: true,
                  health: 'OK', lastError: null, lastAttemptAt: now, lastSuccessAt: now, timezone: 'Asia/Kolkata', createdAt: now, updatedAt: now, managedBy: [], keySource: 'SERVER_SETTING' }],
  departmentLinks: [link('llllllll-0000-4000-8000-000000000001', MP, 'M Pillar', null), link('llllllll-0000-4000-8000-000000000002', DT, 'D Talk Corporation', null)],
  mappings: [{ id: 'mmmmmmmm-0000-4000-8000-000000000001', connectionId: CONN, externalEmployeeId: 9001, externalName: 'Divya', profileId: 'p1', profileName: 'Divya Sharma',
               departmentId: DT, departmentName: 'D Talk Corporation', division: 'SALES', roleSnapshot: { role: 'TEAM_HEAD', salesSubRole: null }, status: 'APPROVED',
               approvedByName: 'Root', approvedAt: now, effectiveFrom: now, endedAt: null, endReason: null, createdAt: now, live: true,
               branchExternalId: 300, branchName: 'DTalk', lastSyncAt: '2026-11-30T05:00:00Z' },
             // made before links had branches: no branch of its own (its Crocodial user is in branch 121)
             { id: 'mmmmmmmm-0000-4000-8000-000000000002', connectionId: CONN, externalEmployeeId: 371, externalName: 'Supriya Mpillar', profileId: 'p2', profileName: 'Supriya Parab',
               departmentId: MP, departmentName: 'M Pillar', division: 'SALES', roleSnapshot: { role: 'TEAM_MEMBER', salesSubRole: null }, status: 'APPROVED',
               approvedByName: 'Root', approvedAt: now, effectiveFrom: now, endedAt: null, endReason: null, createdAt: now, live: true,
               branchExternalId: null, branchName: null, lastSyncAt: '2026-11-30T05:00:00Z' }],
  externalEmployees: [emp(371, 'Supriya Mpillar', [121]), emp(9002, 'DT caller', [300]), emp(9003, 'DT associate', [300])],
  externalBranches: [{ connectionId: CONN, externalId: 121, name: 'M pillar corporation', status: 'active', missingSince: null },
                     { connectionId: CONN, externalId: 300, name: 'DTalk', status: 'active', missingSince: null }],
  audit: []
};
const calls = [];
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
function api(req, res, body) {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
  calls.push({ method: req.method, path: p, body });
  if (p === '/crocodial/admin') return ok(res, o);
  if (p === '/crocodial/sync') return ok(res, []);
  if (p === '/crocodial/connection-health') return ok(res, { server: { runtime: 'cloudflare:production', platform: 'cloudflare', environment: 'production', deployment: 'v', host: 'h' }, connections: [] });
  const b = p.match(/^\/crocodial\/department-links\/([^/]+)\/branch$/);
  if (b && req.method === 'PATCH') {
    const l = o.departmentLinks.find(x => x.id === b[1]);
    Object.assign(l, { branchExternalId: body.branchExternalId, branchName: body.branchExternalId === 300 ? 'DTalk' : body.branchExternalId === 121 ? 'M pillar corporation' : null });
    return ok(res, { id: l.id, branchExternalId: body.branchExternalId, mappedOutsideBranch: [] });
  }
  if (p === `/crocodial/connections/${CONN}/account`) return ok(res, { connectionId: CONN, name: 'Crocodial account', accountLabel: null, health: 'OK', enabled: true, lastError: null, lastSuccessAt: now, lastSyncAt: now, timezone: 'Asia/Kolkata',
    managersAvailable: false, counts: { branches: 2, mappedBranches: 1, unmappedBranches: 1, employees: 3, mappedEmployees: 1, unmappedEmployees: 2, leads: 10, calls: 20, unattributedLeads: 2, unattributedCalls: 5 },
    branches: [{ id: 121, name: 'M pillar corporation', status: 'active', missing: false, employees: 1, leads: 4, calls: 8, link: { departmentId: MP, departmentName: 'M Pillar', division: 'SALES', enabled: true, leadImport: 'OFF', viaEveryBranch: false } },
               { id: 300, name: 'DTalk', status: 'active', missing: false, employees: 2, leads: 6, calls: 12, link: null }],
    employees: [{ id: 371, name: 'Supriya Mpillar', isActive: true, missing: false, branchIds: [121], branchNames: ['M pillar corporation'], calls: 8, leads: 4, lastCallAt: now, mappingStatus: 'APPROVED', mappedTo: 'Supriya Sales', mappedDepartment: 'M Pillar' },
                { id: 9002, name: 'DT caller', isActive: true, missing: false, branchIds: [300], branchNames: ['DTalk'], calls: 12, leads: 6, lastCallAt: null, mappingStatus: null, mappedTo: null, mappedDepartment: null }],
    syncErrors: [{ resource: 'leads', error: 'Crocodial refused the request', at: now }], overlaps: [{ connectionId: 'x', name: 'Other', sharedEmployees: 1, sharedBranches: 1 }] });
  if (/\/mapping-candidates$/.test(p)) return ok(res, []);
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `No fake for ${req.method} ${p}` } }));
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) { let raw = ''; req.on('data', c => (raw += c)); req.on('end', () => api(req, res, raw ? JSON.parse(raw) : undefined)); return; }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await page.evaluate(() => window.mount());
  // Departments: one department + division at a time; the department with a link comes first, and choosing writes nothing
  const deptSel = page.getByTestId('croc-departments').getByLabel('Department', { exact: true });
  await deptSel.waitFor();
  const deptOpts = await deptSel.locator('option').allTextContents();
  check(deptOpts.join(' | ') === 'D Talk Corporation | M Pillar', 'the department list is the allowed / linked departments, by name', deptOpts);
  check(await deptSel.inputValue() === DT && await page.getByTestId('croc-departments').getByLabel('Division', { exact: true }).inputValue() === 'SALES', 'a linked department is shown first');
  const servedBy = page.getByTestId('croc-served-by');
  check(/Crocodial account/.test(await servedBy.innerText()) && /every branch/i.test(await servedBy.innerText()), 'it says which account serves it, and that the link names no branch yet', await servedBy.innerText());
  check(!(await page.getByTestId('croc-departments').getByLabel('Admin account', { exact: true }).count()), 'one account serves it: no account picker');
  // a link with no branch (older set-up): People lists every user of the account, and this department's mappings
  const rows = page.getByTestId('croc-person');
  check(await rows.count() === 4, 'every account user is listed while the link has no branch, plus the mapped person not in the user list', await rows.allInnerTexts());
  check(await rows.filter({ hasText: 'Supriya' }).getByText('Mapped to M Pillar Sales').isVisible(), 'someone mapped in another department says where');
  check(await rows.filter({ hasText: 'Divya' }).getByText('Approved · In effect').isVisible(), 'the approved mapping in effect says so');
  check(await rows.filter({ hasText: 'DT caller' }).getByText('Not mapped').isVisible() && !(await page.getByText(/no CRM account/i).count()), 'an unmapped user is "Not mapped", never "has no CRM account"');
  check(!calls.some(c => c.method !== 'GET'), 'choosing a department wrote nothing');

  // Settings: D Talk's link takes branch 300; M Pillar's link is not touched
  await page.getByTestId('croc-dept-settings').locator('button[aria-expanded]').click();
  const dtBranch = page.getByLabel('Crocodial branch of D Talk Corporation · Sales');
  const opts = await dtBranch.locator('option').allTextContents();
  check(opts.join(' | ') === 'Every branch (choose the one it serves…) | M pillar corporation (id 121) | DTalk (id 300)', 'the link offers the account\'s branches by id', opts);
  await dtBranch.selectOption('300');
  await page.getByText('D Talk Corporation · Sales now serves the branch DTalk.').waitFor();
  const patches = calls.filter(c => c.method === 'PATCH');
  check(patches.length === 1 && patches[0].path === '/crocodial/department-links/llllllll-0000-4000-8000-000000000002/branch' && patches[0].body.branchExternalId === 300,
    'choosing DTalk saves the branch id for that link only', patches);
  check(o.departmentLinks[0].branchExternalId === null, 'M Pillar\'s link keeps serving every branch');

  // now only the DTalk branch's people, and the mapping made in it
  await servedBy.getByText(/DTalk \(id 300\)/).waitFor();
  check(await rows.count() === 3 && !(await rows.filter({ hasText: 'Supriya' }).count()), 'People lists only the DTalk branch\'s users and the mapping made there', await rows.allInnerTexts());
  await rows.filter({ hasText: 'Divya' }).getByRole('button', { name: 'Manage' }).click();
  check(await page.getByTestId('croc-mapping').getByText(/branch DTalk \(id 300\)/).isVisible(), 'a mapping shows the Crocodial branch it came from');
  check(await page.getByTestId('croc-mapping-sync').first().textContent().then(t => /Last successful sync: .*2026/.test(t)), 'and the last successful sync');
  check(await page.getByLabel(/CRM employee \(D Talk Corporation Sales\)/).isVisible(), 'the CRM employee label names the department and division');
  const users = await page.getByLabel(/^Crocodial user/).locator('option').allTextContents();
  check(users.some(u => u.includes('DT caller')) && users.some(u => u.includes('DT associate')) && !users.some(u => u.includes('Supriya')),
    'only DTalk branch users are offered for mapping into DTalk Sales', users);
  await rows.filter({ hasText: 'DT caller' }).getByRole('button', { name: 'Map' }).click();
  check(await page.getByLabel(/^Crocodial user/).inputValue() === '9002', 'Map chooses that user in the form');
  check(!calls.some(c => /\/sync$/.test(c.path) && c.method === 'POST'), 'no sync was started');

  // switching department: nothing of D Talk is left (no open mapping, no chosen user)
  await deptSel.selectOption(MP);
  await page.getByLabel('CRM employee (M Pillar Sales)').waitFor();
  check(await page.getByTestId('croc-mapping').count() === 0 && await page.getByLabel(/^Crocodial user/).inputValue() === '' && !(await rows.filter({ hasText: 'Divya' }).count()),
    'no mapping or chosen user of the other department is left on screen');
  check(await rows.filter({ hasText: 'Supriya' }).getByText('Approved · In effect').isVisible(), 'M Pillar\'s link, as it was, still shows its own mapping');
  // Support is not allowed for M Pillar: the page says so and offers nothing
  await page.getByTestId('croc-departments').getByLabel('Division', { exact: true }).selectOption('SUPPORT');
  check(await page.getByTestId('croc-dept-not-allowed').isVisible() && !(await page.getByTestId('croc-dept-link-form').count()) && !(await page.getByTestId('croc-mapping-form').count()),
    'a division not allowed in Rollout says so and offers no link or mapping');
  await page.getByTestId('croc-departments').getByLabel('Division', { exact: true }).selectOption('SALES');
  // the account overview: loaded on request, shows the whole account and what is mapped, filters users, and never invents managers
  check(calls.every(c => !c.path.endsWith('/account')), 'the account overview is not read until it is opened');
  // the overview is in the account's Settings under Connection status
  await page.getByTestId('croc-connection').first().locator('button[aria-expanded]').first().click();
  await page.getByTestId('croc-settings').first().locator('button[aria-expanded]').click();
  await page.getByTestId('croc-account-open').click();
  await page.getByTestId('croc-account-counts').waitFor();
  check(/Branches not mapped\s*1/.test(await page.getByTestId('croc-account-counts').innerText().then(t => t.replace(/\n/g, ''))), 'the overview counts unmapped branches');
  check(await page.getByTestId('croc-account-branch').count() === 2 && await page.getByText('Not mapped').first().isVisible(), 'every branch of the account is listed, mapped or not');
  check(await page.getByTestId('croc-overlaps').isVisible() && await page.getByTestId('croc-no-managers').isVisible(), 'an overlap is reported and missing manager data is stated, not guessed');
  await page.getByLabel('Search users').fill('caller');
  check(await page.getByTestId('croc-account-employee').count() === 1, 'users can be searched');
  await page.getByLabel('Search users').fill('');
  await page.getByLabel('Filter by mapping').selectOption('MAPPED');
  check(await page.getByTestId('croc-account-employee').count() === 1, 'users can be filtered by mapping');
  // the M Pillar link gets its branch: the older mapping with no branch of its own shows under its user's branch
  await page.getByTestId('croc-dept-settings').locator('button[aria-expanded]').click();
  await page.getByLabel('Crocodial branch of M Pillar · Sales').selectOption('121');
  await page.getByText('M Pillar · Sales now serves the branch M pillar corporation.').waitFor();
  await servedBy.getByText(/M pillar corporation \(id 121\)/).waitFor();
  check(await rows.count() === 1 && await rows.filter({ hasText: 'Supriya' }).getByText('Approved · In effect').isVisible(), 'the older mapping without a branch shows under the branch its Crocodial user is in', await rows.allInnerTexts());
  check(await page.getByTestId('croc-mapping-form').count() === 1, 'and the mapping form is shown');
  check(errors.length === 0, 'no page errors', errors);
  await page.setViewportSize({ width: 390, height: 800 });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'at phone width nothing runs off the screen');
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL CROCODIAL BRANCH BROWSER TESTS PASSED (${passed}) ===`);
