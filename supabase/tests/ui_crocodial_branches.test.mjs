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
  // the Crocodial branch is the context: the picker lists every branch of the account by name and id, and what each one is mapped to
  const picker = page.getByTestId('croc-branch-select');
  await picker.waitFor();
  const pickerOpts = await picker.locator('option').allTextContents();
  check(pickerOpts.join(' | ') === 'Not tied to a branch (serves every branch) | M pillar corporation (id 121) · not mapped | DTalk (id 300) · not mapped', 'the picker lists the account\'s branches by name and id, with what each is mapped to', pickerOpts);
  check(await picker.inputValue() === 'NONE', 'the links made before branches existed show under "not tied to a branch": M Pillar is as it was');
  await page.getByLabel('Find a Crocodial branch').fill('dtalk');
  const narrowed = (await picker.locator('option').allTextContents()).join(' | ');
  check(narrowed.includes('DTalk') && !narrowed.includes('M pillar'), 'the branch list can be searched by name', narrowed);
  await page.getByLabel('Find a Crocodial branch').fill('300');
  check((await picker.locator('option').allTextContents()).join(' | ').includes('DTalk'), 'or by id');
  await page.getByLabel('Find a Crocodial branch').fill('');
  check(!calls.some(c => c.method !== 'GET'), 'choosing and searching branches wrote nothing');

  // D Talk's link takes branch 300 (the second action); M Pillar's link is not touched
  const dtBranch = page.getByLabel('Crocodial branch of D Talk Corporation · Sales');
  const opts = await dtBranch.locator('option').allTextContents();
  check(opts.join(' | ') === 'Choose the branch it serves… | M pillar corporation (id 121) | DTalk (id 300)', 'each link not tied to a branch offers the account\'s branches by id', opts);
  await dtBranch.selectOption('300');
  await page.getByText('D Talk Corporation · Sales now serves the branch DTalk.').waitFor();
  const patches = calls.filter(c => c.method === 'PATCH');
  check(patches.length === 1 && patches[0].path === '/crocodial/department-links/llllllll-0000-4000-8000-000000000002/branch' && patches[0].body.branchExternalId === 300,
    'choosing DTalk saves the branch id for that link only', patches);
  check(o.departmentLinks[0].branchExternalId === null, 'M Pillar\'s link keeps serving every branch');

  // switching to the DTalk branch shows its department, its people and its mapping; nothing of the other branch
  await picker.selectOption('300');
  check(await page.getByTestId('croc-link').count() === 1 && await page.getByTestId('croc-link').getByText('D Talk Corporation · Sales').isVisible(), 'the selected branch shows its mapped department');
  check(await page.getByTestId('croc-mapping').getByText(/branch DTalk \(id 300\)/).isVisible(), 'a mapping shows the Crocodial branch it came from');
  check(await page.getByTestId('croc-mapping-sync').first().textContent().then(t => /Last successful sync: .*2026/.test(t)), 'and the last successful sync');
  check(await page.getByLabel(/CRM employee \(D Talk Corporation Sales\)/).isVisible(), 'the CRM employee label names the branch\'s department and division');
  const users = await page.getByLabel(/^Crocodial user/).locator('option').allTextContents();
  check(users.some(u => u.includes('DT caller')) && users.some(u => u.includes('DT associate')) && !users.some(u => u.includes('Supriya')),
    'only DTalk branch users are offered for mapping into DTalk Sales', users);
  check(await page.getByTestId('croc-branch-sync').getByText(/Branch DTalk \(id 300\): 2 users/).isVisible(), 'the branch\'s own figures are shown, and choosing it started no sync');
  check(!calls.some(c => /\/sync$/.test(c.path) && c.method === 'POST'), 'no sync was started by choosing a branch');
  // switching back: no DTalk person or label is left behind
  await picker.selectOption('121');
  check(await page.getByTestId('croc-branch-unmapped').isVisible() && await page.getByTestId('croc-map-blocked').isVisible(), 'a branch with no department says so and mapping is disabled');
  check(await page.getByTestId('croc-mapping').count() === 0 && await page.getByTestId('croc-mapping-form').count() === 0, 'no mapping or employee list of the other branch is left on screen');
  await picker.selectOption('NONE');
  const mpUsers = await page.getByLabel(/^Crocodial user/).locator('option').allTextContents();
  check(mpUsers.some(u => u.includes('Supriya')) && await page.getByLabel(/CRM employee \(M Pillar Sales\)/).isVisible(), 'M Pillar\'s link, as it was, still maps from its own screen', mpUsers);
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
  // the M Pillar link gets its branch while the screen is on "not tied to a branch": the screen moves to that branch (it used to stay on "not tied"
  // while the list showed the branch, so picking it did nothing), and the older mapping with no branch of its own shows under its user's branch
  await picker.selectOption('NONE');
  await page.getByLabel('Crocodial branch of M Pillar · Sales').selectOption('121');
  await page.getByText('M Pillar · Sales now serves the branch M pillar corporation.').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="croc-branch-select"]')?.value === '121');
  check(await picker.inputValue() === '121' && !(await picker.locator('option').allTextContents()).some(t => t.startsWith('Not tied')), 'once every link names a branch, the screen is on that branch');
  check(await page.getByTestId('croc-link').getByText('M Pillar · Sales').isVisible() && await page.getByTestId('croc-mapping-form').count() === 1, 'its department and the mapping form are shown');
  check(await page.getByTestId('croc-mapping').filter({ hasText: 'Supriya Parab' }).count() === 1, 'the older mapping without a branch shows under the branch its Crocodial user is in');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL CROCODIAL BRANCH BROWSER TESTS PASSED (${passed}) ===`);
