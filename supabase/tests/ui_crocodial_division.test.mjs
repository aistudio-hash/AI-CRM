// Browser test of the branch rollout and the Sales / Support division in Super Admin → Crocodial Integration (20270330000100): the Super Admin allows
// Wabastar Sales and Support, links the Waba Store branch to each (off), and maps people. Checks that the Division dropdown drives the CRM employee
// label and list, that switching clears the earlier selection, that a late answer for an earlier selection is ignored, and that M Pillar is untouched.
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
const MP = 'dddddddd-0000-4000-8000-000000000001', WB = 'dddddddd-0000-4000-8000-000000000003', CONN = 'cccccccc-0000-4000-8000-000000000001', CONN2 = 'cccccccc-0000-4000-8000-000000000002';
const SELLER = 'eeeeeeee-0000-4000-8000-000000000001', HELPER = 'eeeeeeee-0000-4000-8000-000000000002';
const now = new Date().toISOString();
const emp = (id, name, branches) => ({ connectionId: CONN, externalId: id, name, isActive: true, branchIds: branches, lastSeenAt: now, missingSince: null, mappingStatus: null });
const o = {
  rollout: [{ departmentId: MP, departmentName: 'M Pillar', departmentSlug: 'mpillar', division: 'SALES', allowed: true, note: 'Crocodial pilot', updatedAt: now }],
  departments: [{ id: MP, name: 'M Pillar', slug: 'mpillar' }, { id: WB, name: 'Wabastar', slug: 'wabastar' }],
  connections: [{ id: CONN, name: 'AARTI account', externalAccountLabel: 'Aarti', credentialRef: 'CROCODIAL_TOKEN_AARTI', credentialConfigured: true, enabled: true,
                  health: 'OK', lastError: null, lastAttemptAt: now, lastSuccessAt: now, timezone: 'Asia/Kolkata', createdAt: now, updatedAt: now, managedBy: [], keySource: 'SERVER_SETTING' },
                { id: CONN2, name: 'ASHWINI account', externalAccountLabel: 'Ashwini', credentialRef: 'CROCODIAL_TOKEN_ASHWINI', credentialConfigured: true, enabled: true,
                  health: 'OK', lastError: null, lastAttemptAt: now, lastSuccessAt: now, timezone: 'Asia/Kolkata', createdAt: now, updatedAt: now, managedBy: [], keySource: 'SERVER_SETTING' }],
  departmentLinks: [{ id: 'llllllll-0000-4000-8000-000000000001', connectionId: CONN, departmentId: MP, departmentName: 'M Pillar', division: 'SALES', enabled: true, stage: 'PILOT', updatedAt: now,
                      mdDisabledAt: null, branchExternalId: 121, branchName: 'M pillar corporation' },
                    // a second Admin account serving the same department + division (its own branch)
                    { id: 'llllllll-0000-4000-8000-000000000009', connectionId: CONN2, departmentId: MP, departmentName: 'M Pillar', division: 'SALES', enabled: false, stage: 'PILOT', updatedAt: now,
                      mdDisabledAt: null, branchExternalId: 900, branchName: 'Ashwini branch' }],
  mappings: [],
  externalEmployees: [emp(371, 'Supriya Mpillar', [121]), emp(5001, 'WB seller', [4446]), emp(5002, 'WB helper', [4446]), emp(5003, 'Other branch user', [121]),
                      { ...emp(6001, 'Ashwini caller', [900]), connectionId: CONN2 }],
  externalBranches: [{ connectionId: CONN, externalId: 121, name: 'M pillar corporation', status: 'active', missingSince: null },
                     { connectionId: CONN, externalId: 4446, name: 'Waba Store', status: 'active', missingSince: null },
                     { connectionId: CONN2, externalId: 900, name: 'Ashwini branch', status: 'active', missingSince: null }],
  audit: []
};
const calls = [];
let slowSales = false;
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
let linkSeq = 10;
function api(req, res, body) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/^\/api\/v1/, '');
  calls.push({ method: req.method, path: p, body, query: Object.fromEntries(url.searchParams) });
  if (p === '/crocodial/admin') return ok(res, o);
  if (p === '/crocodial/sync') return ok(res, []);
  if (p === '/crocodial/connection-health') return ok(res, { server: { runtime: 'cloudflare:production', platform: 'cloudflare', environment: 'production', deployment: 'v', host: 'h' }, connections: [] });
  if (p === '/crocodial/rollout' && req.method === 'POST') {
    const r = o.rollout.find(x => x.departmentId === body.departmentId && x.division === body.division);
    if (r) r.allowed = body.allowed;
    else o.rollout.push({ departmentId: body.departmentId, departmentName: o.departments.find(d => d.id === body.departmentId).name, departmentSlug: 'x', division: body.division, allowed: body.allowed, note: null, updatedAt: now });
    return ok(res, o);
  }
  if (p === '/crocodial/department-links' && req.method === 'POST') {
    let l = o.departmentLinks.find(x => x.departmentId === body.departmentId && x.division === body.division);
    if (!l) {
      l = { id: `llllllll-0000-4000-8000-0000000000${linkSeq++}`, connectionId: body.connectionId, departmentId: body.departmentId, departmentName: o.departments.find(d => d.id === body.departmentId).name,
            division: body.division, enabled: false, stage: 'PILOT', updatedAt: now, mdDisabledAt: null, branchExternalId: null, branchName: null };
      o.departmentLinks.push(l);
    }
    l.enabled = body.enabled;
    return ok(res, l);
  }
  const b = p.match(/^\/crocodial\/department-links\/([^/]+)\/branch$/);
  if (b && req.method === 'PATCH') {
    const l = o.departmentLinks.find(x => x.id === b[1]);
    Object.assign(l, { branchExternalId: body.branchExternalId, branchName: o.externalBranches.find(x => x.externalId === body.branchExternalId)?.name ?? null });
    return ok(res, { id: l.id, branchExternalId: body.branchExternalId, mappedOutsideBranch: [] });
  }
  if (/\/mapping-candidates$/.test(p)) {
    const list = url.searchParams.get('division') === 'SUPPORT' ? [{ id: HELPER, fullName: 'Helper Support', email: 'h@x.com', role: 'TEAM_MEMBER', salesSubRole: null, teamName: 'Support' }]
      : [{ id: SELLER, fullName: 'Seller Sales', email: 's@x.com', role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER', teamName: 'Sales' }];
    // the answer for Sales is slow in one scenario, to show a late answer for an earlier selection is ignored
    if (slowSales && url.searchParams.get('division') === 'SALES') return setTimeout(() => ok(res, list), 700);
    return ok(res, list);
  }
  if (p === '/crocodial/mappings/check') {
    const eligible = (body.division === 'SUPPORT') === (body.profileId === HELPER);
    return ok(res, { profile: { profileId: body.profileId, name: body.profileId === HELPER ? 'Helper Support' : 'Seller Sales', status: 'ACTIVE', role: 'TEAM_MEMBER', salesSubRole: null,
      departmentId: WB, departmentName: 'Wabastar', teamId: 't', teamName: body.profileId === HELPER ? 'Support' : 'Sales', teamDivision: body.profileId === HELPER ? 'SUPPORT' : 'SALES', active: true,
      inDepartment: true, inFunction: eligible, eligible }, externalEmployee: { externalId: body.externalEmployeeId, name: 'x', isActive: true }, externalAlreadyMapped: false, profileAlreadyMapped: false, departmentLinked: true });
  }
  if (p === '/crocodial/mappings' && req.method === 'POST') {
    const m = { id: 'mmmmmmmm-0000-4000-8000-000000000001', connectionId: body.connectionId, externalEmployeeId: body.externalEmployeeId, externalName: 'WB helper', profileId: body.profileId,
      profileName: 'Helper Support', departmentId: body.departmentId, departmentName: 'Wabastar', division: body.division, roleSnapshot: { role: 'TEAM_MEMBER' }, status: 'PENDING', approvedByName: null,
      approvedAt: null, effectiveFrom: null, endedAt: null, endReason: null, createdAt: now, live: false, branchExternalId: 4446, branchName: 'Waba Store' };
    o.mappings.push(m);
    o.externalEmployees.find(e => e.externalId === body.externalEmployeeId).mappingStatus = 'PENDING';
    return ok(res, m);
  }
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
  const deptSel = page.getByTestId('croc-departments').getByLabel('Department', { exact: true });
  await deptSel.waitFor();
  const divSel = page.getByTestId('croc-departments').getByLabel('Division', { exact: true });
  const last = (m, p) => [...calls].reverse().find(c => c.method === m && c.path === p);
  const rows = page.getByTestId('croc-person');

  // 1. the rollout is not tied to M Pillar: any department and division can be allowed, one row each, and nothing else changes
  await page.getByTestId('croc-rollout-section').locator('button[aria-expanded]').click();
  check(await page.getByTestId('croc-rollout').getByText('M Pillar · Sales').isVisible(), 'M Pillar Sales is still allowed, as it was');
  const roForm = page.getByTestId('croc-rollout-form');
  await roForm.getByLabel('CRM department').selectOption(WB);
  check((await roForm.getByLabel('Division').locator('option').allTextContents()).join('|') === 'Sales|Support', 'the Division is a dropdown with Sales and Support');
  await roForm.getByLabel('Division').selectOption('SUPPORT');
  await roForm.getByRole('button', { name: 'Allow Crocodial' }).click();
  await page.getByTestId('croc-rollout').getByText('Wabastar · Support').waitFor();
  check(JSON.stringify(last('POST', '/crocodial/rollout').body) === JSON.stringify({ departmentId: WB, division: 'SUPPORT', allowed: true }), 'Support is allowed only because the Super Admin chose it', last('POST', '/crocodial/rollout'));
  check(!o.rollout.some(r => r.departmentId === WB && r.division === 'SALES'), 'allowing Support did not allow Wabastar Sales');
  await roForm.getByLabel('Division').selectOption('SALES');
  await roForm.getByRole('button', { name: 'Allow Crocodial' }).click();
  await page.getByTestId('croc-rollout').getByText('Wabastar · Sales').waitFor();
  check(o.departmentLinks.length === 2 && !calls.some(c => c.path === '/crocodial/department-links'), 'allowing a rollout linked nothing and switched nothing on');

  // 2. a department served by two Admin accounts: the account picker switches People to that account only
  check(await deptSel.inputValue() === MP, 'the linked department is shown first');
  const acct = page.getByTestId('croc-departments').getByLabel('Admin account', { exact: true });
  check((await acct.locator('option').allTextContents()).join('|') === 'AARTI account|ASHWINI account', 'both accounts serving M Pillar Sales are offered');
  check(await rows.count() === 2 && await rows.filter({ hasText: 'Supriya' }).count() === 1 && !(await rows.filter({ hasText: 'Ashwini caller' }).count()), 'AARTI\'s branch users only', await rows.allInnerTexts());
  await acct.selectOption(CONN2);
  await page.getByTestId('croc-served-by').getByText(/Ashwini branch \(id 900\)/).waitFor();
  check(await rows.count() === 1 && await rows.filter({ hasText: 'Ashwini caller' }).count() === 1, 'switching the account shows only its people', await rows.allInnerTexts());
  await acct.selectOption(CONN);

  // 3. link Waba Store to Wabastar Sales and to Wabastar Support: two links, off, one branch; choosing a department wrote nothing
  const writes = () => calls.filter(c => c.method !== 'GET').length;
  const before = writes();
  await deptSel.selectOption(WB);
  const lf = page.getByTestId('croc-dept-link-form');
  check(await lf.isVisible() && writes() === before && await page.getByTestId('croc-mapping-form').count() === 0, 'an allowed department with no link offers the link form, no employee list, and wrote nothing');
  await lf.getByLabel('Admin account').selectOption(CONN);
  await lf.getByLabel('Crocodial branch').selectOption('4446');
  await lf.getByRole('button', { name: 'Link (stays off)' }).click();
  await page.getByTestId('croc-served-by').getByText('Linked, off').waitFor();
  await divSel.selectOption('SUPPORT');
  await lf.getByLabel('Admin account').selectOption(CONN);
  await lf.getByLabel('Crocodial branch').selectOption('4446');
  await lf.getByRole('button', { name: 'Link (stays off)' }).click();
  await page.getByTestId('croc-served-by').getByText('Linked, off').waitFor();
  const posts = calls.filter(c => c.method === 'POST' && c.path === '/crocodial/department-links');
  check(posts.length === 2 && posts[0].body.division === 'SALES' && posts[1].body.division === 'SUPPORT' && posts.every(c => c.body.enabled === false && c.body.departmentId === WB && c.body.connectionId === CONN), 'both links are created off, each with its division', posts.map(c => c.body));
  const patches = calls.filter(c => c.method === 'PATCH');
  check(patches.length === 2 && patches.every(c => c.body.branchExternalId === 4446), 'and both serve the Waba Store branch by its id', patches.map(c => c.body));
  check(o.departmentLinks.find(l => l.departmentId === MP).branchExternalId === 121 && o.departmentLinks.find(l => l.departmentId === MP).enabled, 'M Pillar\'s link (branch and switch) is untouched');

  // 4. the Division picker drives the CRM employee label and list
  await divSel.selectOption('SALES');
  await page.getByLabel('CRM employee (Wabastar Sales)').waitFor();
  const salesQ = last('GET', '/crocodial/connections/' + CONN + '/mapping-candidates');
  check(salesQ.query.departmentId === WB && salesQ.query.division === 'SALES', 'the list is asked for by department id and division, never by name', salesQ.query);
  check((await page.getByLabel(/^CRM employee/).locator('option').allTextContents()).join('|').includes('Seller Sales'), 'the Sales employees are listed');
  const waba = (await page.getByLabel(/^Crocodial user/).locator('option').allTextContents()).join('|');
  check(waba.includes('WB seller') && waba.includes('WB helper') && !waba.includes('Supriya') && !waba.includes('Other branch'), 'the Crocodial users are the link\'s branch\'s only', waba);
  check(!(await rows.filter({ hasText: 'Supriya' }).count()) && await rows.count() === 2, 'People lists only the Waba Store users');
  await page.getByLabel(/^Crocodial user/).selectOption('5001');
  await page.getByLabel(/^CRM employee/).selectOption(SELLER);
  await page.getByTestId('croc-mapping-check').waitFor();
  // switching to Support clears both selections and the check, and loads the Support list
  await divSel.selectOption('SUPPORT');
  await page.getByLabel('CRM employee (Wabastar Support)').waitFor();
  check(await page.getByTestId('croc-mapping-form').getAttribute('data-division') === 'SUPPORT', 'the mapping form is for Support');
  check(await page.getByLabel(/^Crocodial user/).inputValue() === '' && await page.getByLabel(/^CRM employee/).inputValue() === '' && await page.getByTestId('croc-mapping-check').count() === 0,
    'switching the division clears the Crocodial user, the CRM employee and the check');
  check(await page.getByRole('button', { name: /Propose mapping/ }).isDisabled(), 'Propose mapping stays disabled until both are chosen again');
  const supOpts = (await page.getByLabel(/^CRM employee/).locator('option').allTextContents()).join('|');
  check(supOpts.includes('Helper Support') && !supOpts.includes('Seller Sales'), 'Support lists the Support employees and no Sales employee', supOpts);
  check(last('GET', '/crocodial/connections/' + CONN + '/mapping-candidates').query.division === 'SUPPORT', 'the Support list is asked for with the Support division');
  await rows.filter({ hasText: 'WB helper' }).getByRole('button', { name: 'Map' }).click();
  check(await page.getByLabel(/^Crocodial user/).inputValue() === '5002', 'Map chooses that Crocodial user');
  await page.getByLabel(/^CRM employee/).selectOption(HELPER);
  await page.getByTestId('croc-mapping-check').getByText('✓ Support').waitFor();
  await page.getByRole('button', { name: /Propose mapping/ }).click();
  await page.getByTestId('croc-mapping').waitFor();
  const prop = last('POST', '/crocodial/mappings').body;
  check(prop.division === 'SUPPORT' && prop.departmentId === WB && prop.externalEmployeeId === 5002 && prop.profileId === HELPER, 'the proposal carries the division, department, Crocodial id and CRM employee', prop);
  check(await page.getByTestId('croc-mapping').getByText(/Wabastar Support/).isVisible() && await page.getByTestId('croc-mapping').getByText(/branch Waba Store \(id 4446\)/).isVisible(), 'the pending mapping opens in its row with its department, division and branch');
  check(await rows.filter({ hasText: 'WB helper' }).getByText('Pending').isVisible(), 'its row says Pending');

  // 5. a late answer for an earlier selection never shows: Sales is slow, Support is chosen before it arrives
  slowSales = true;
  await divSel.selectOption('SALES');
  await divSel.selectOption('SUPPORT');
  await page.waitForTimeout(1000);
  const finalOpts = (await page.getByLabel(/^CRM employee/).locator('option').allTextContents()).join('|');
  check(await page.getByLabel('CRM employee (Wabastar Support)').isVisible() && finalOpts.includes('Helper Support') && !finalOpts.includes('Seller Sales'),
    'a slow answer for the earlier (Sales) selection does not replace the Support list', finalOpts);
  slowSales = false;

  // 6. changing department clears a Map choice; back on M Pillar nothing of Wabastar is left, and Support (not allowed) offers nothing
  await divSel.selectOption('SALES');
  await rows.filter({ hasText: 'WB seller' }).getByRole('button', { name: 'Map' }).click();
  check(await page.getByLabel(/^Crocodial user/).inputValue() === '5001', 'Map chose WB seller');
  await deptSel.selectOption(MP);
  await page.getByLabel('CRM employee (M Pillar Sales)').waitFor();
  check(await page.getByLabel(/^Crocodial user/).inputValue() === '' && await page.getByTestId('croc-mapping').count() === 0 && !(await rows.filter({ hasText: /WB / }).count()),
    'M Pillar shows no Wabastar person, mapping or chosen user');
  await divSel.selectOption('SUPPORT');
  check(await page.getByTestId('croc-dept-not-allowed').getByText(/Not allowed in Rollout/).isVisible() && await page.getByTestId('croc-mapping-form').count() === 0,
    'a division not allowed in Rollout offers no employees and says what to do');
  check(errors.length === 0, 'no page errors', errors);
  // phone width: nothing runs off the screen
  await page.setViewportSize({ width: 390, height: 800 });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'at phone width nothing runs off the screen');
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL CROCODIAL DIVISION BROWSER TESTS PASSED (${passed}) ===`);
