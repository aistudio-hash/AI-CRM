// Browser test of the Crocodial Leads page, "Demos to assign" and the owner-login tools (20270325000100..300): the leads page sends its
// filters and sort to the server and shows the status chips, the table on a desktop and cards on a phone; the Team Lead assigns a demo
// (Business Associate, time, Telecaller change needs a reason); the Super Admin adds a user found in records and moves a mapping after a
// before / after preview.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { answerAppDialogs } from './ui/appDialogs.mjs';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Crocodial leads / demos browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/crocodial_leads_demos_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const now = new Date().toISOString();
const CONN = 'cccccccc-0000-4000-8000-000000000001', MP = 'dddddddd-0000-4000-8000-000000000001';
const SUP = 'aaaaaaaa-0000-4000-8000-000000000002', TC = 'aaaaaaaa-0000-4000-8000-000000000003', TC2 = 'aaaaaaaa-0000-4000-8000-000000000004', BA = 'aaaaaaaa-0000-4000-8000-000000000005';
const REQ = 'rrrrrrrr-0000-4000-8000-000000000001', MAP = 'mmmmmmmm-0000-4000-8000-000000000001';
const lead = (id, name, status, calls) => ({ id, connectionId: CONN, name, company: `${name} Co`, city: 'Pune', email: null, status, source: null, phone: 'XXXXXX00' + id,
  called: calls > 0, calls, remarkCount: 1, latestRemark: id === 1 ? 'Call back Monday' : null, products: 'CRM', dealValue: 5000 * id, importBatch: id === 2 ? 'B-17' : null,
  nextFollowupAt: null, followUpDue: false, lastActivityAt: now, createdAt: now, owner: { id: SUP, name: 'Supriya Parab' }, crocodialOwner: 'Owner', ownerFromCreator: false });
const leadsAnswer = q => ({ enabled: true, scope: q.scope ?? 'TEAM', scopes: ['MINE', 'TEAM'], total: 2, all: 2,
  statusCounts: [{ status: 'Interested', count: 1 }, { status: 'New', count: 1 }], importBatches: ['B-17'], products: ['CRM'],
  owners: [{ id: SUP, name: 'Supriya Parab' }, { id: TC, name: 'Telecaller' }], page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort, dir: q.dir,
  lastSyncAt: now, items: [lead(1, 'Asha', 'Interested', 2), lead(2, 'Bharat', 'New', 0)] });
const request = { id: REQ, connectionId: CONN, leadId: 10, status: 'OPEN', seenAt: now, backlog: true,
  lead: { name: 'Demo Client', company: 'Demo Co', city: null, email: null, products: 'CRM', phone: 'XXXXXX0010', crocodialStatus: 'Demo Scheduled' },
  latestRemark: 'Wants a demo on Friday', department: { id: MP, name: 'M Pillar' }, telecaller: { id: TC, name: 'Telecaller' }, telecallerCrocodialId: 900,
  creditedTelecaller: { id: TC, name: 'Telecaller' }, overrideReason: null, routedTo: null, demo: null, customerId: null, assignedAt: null, closedAt: null,
  closeReason: null, crocodialNotUpdated: false, crocodialUpdatedAt: null, canAct: true };
const overview = {
  rollout: [{ departmentId: MP, departmentName: 'M Pillar', departmentSlug: 'mpillar', division: 'SALES', allowed: true, note: null, updatedAt: now }],
  connections: [{ id: CONN, name: 'M Pillar', externalAccountLabel: 'M pillar corporation', credentialRef: 'CROCODIAL_TOKEN_MPILLAR', credentialConfigured: true, enabled: true,
    health: 'OK', lastError: null, lastAttemptAt: now, lastSuccessAt: now, timezone: 'Asia/Kolkata', createdAt: now, updatedAt: now, managedBy: [], keySource: 'SERVER_SETTING', leadOwnerFallback: false }],
  departmentLinks: [{ id: 'llllllll-0000-4000-8000-000000000001', connectionId: CONN, departmentId: MP, departmentName: 'M Pillar', division: 'SALES', enabled: true, stage: 'PILOT',
    updatedAt: now, mdDisabledAt: null, branchExternalId: null, branchName: null }],
  mappings: [{ id: MAP, connectionId: CONN, externalEmployeeId: 371, externalName: 'Someone Else', profileId: SUP, profileName: 'Supriya Parab', departmentId: MP, departmentName: 'M Pillar',
    division: 'SALES', roleSnapshot: { role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER' }, status: 'APPROVED', approvedByName: 'Root', approvedAt: now, effectiveFrom: '2026-11-01T00:00:00Z',
    endedAt: null, endReason: null, createdAt: now, live: true, branchExternalId: null, branchName: null, lastSyncAt: now }],
  externalEmployees: [{ connectionId: CONN, externalId: 371, name: 'Someone Else', isActive: true, branchIds: [], lastSeenAt: now, missingSince: null, mappingStatus: 'APPROVED' }],
  externalBranches: [], audit: []
};
const counts = (c, l) => ({ calls: c, connectedCalls: Math.floor(c / 2), followups: 0, remarks: 1, leads: l });
let unlistedAdded = false;
const calls = [];
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
function api(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  const q = Object.fromEntries(u.searchParams);
  calls.push({ method: req.method, path: p, body, q });
  if (p === '/crocodial/leads-v2') return ok(res, leadsAnswer(q));
  if (p === '/crocodial/demo-requests') return ok(res, { counts: { open: 1, assigned: 0, closed: 0, notUpdated: 2, all: 3 }, total: 1, page: 1, pageSize: 25, items: q.tab === 'OPEN' || !q.tab ? [request] : [] });
  if (p === `/crocodial/demo-requests/${REQ}/options`) return ok(res, { businessAssociates: [{ id: BA, name: 'Associate', teamName: 'Sales' }], telecallers: [{ id: TC, name: 'Telecaller' }, { id: TC2, name: 'Telecaller Two' }], services: [] });
  if (p === `/crocodial/demo-requests/${REQ}/assign`) return ok(res, { ...request, status: 'ASSIGNED' });
  if (p === '/crocodial/admin') return ok(res, overview);
  if (p === '/crocodial/sync') return ok(res, []);
  if (p === '/crocodial/connection-health') return ok(res, { server: { runtime: 'x', platform: 'x', environment: 'x', deployment: 'v', host: 'h' }, connections: [] });
  if (/\/mapping-candidates$/.test(p)) return ok(res, []);
  if (p === `/crocodial/connections/${CONN}/unlisted-users` && req.method === 'GET') return ok(res, [{ externalId: 340, name: 'Owner', added: unlistedAdded, counts: counts(52, 52), mapping: null }]);
  if (p === `/crocodial/connections/${CONN}/unlisted-users`) {
    unlistedAdded = true;
    overview.externalEmployees.push({ connectionId: CONN, externalId: 340, name: 'Owner', isActive: true, branchIds: [], lastSeenAt: now, missingSince: null, mappingStatus: null });
    return ok(res, { added: true });
  }
  if (p === `/crocodial/connections/${CONN}/demo-statuses`) return ok(res, { connectionId: CONN, mapped: [], seen: [{ status: 'demo scheduled', count: 3 }, { status: 'new', count: 40 }] });
  if (p === `/crocodial/mappings/${MAP}/move`) return ok(res, { mappingId: MAP, person: { id: SUP, name: 'Supriya Parab' }, period: { from: '2026-11-01T00:00:00Z', to: now },
    fromUser: { externalId: 371, name: 'Someone Else', counts: counts(4, 1) }, toUser: { externalId: 340, name: 'Owner', unlisted: true, counts: counts(52, 52) },
    personBefore: counts(4, 1), personAfter: counts(52, 52), weeksToRecalculate: 2, applied: !!body?.apply });
  if (/\/crocodial\/connections\/[^/]+\/reconcile$/.test(p)) return ok(res, null);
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
const SHOTS = process.env.CROC_SHOTS; // a folder: screenshots of each screen for review
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const last = (path, method) => [...calls].reverse().find(c => c.path === path && (!method || c.method === method));
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  // ---- the leads page, desktop
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await page.evaluate(() => window.mount('leads'));
  await page.getByTestId('croc-leads-v2-table').waitFor();
  check(await page.getByTestId('croc-lead-v2-row').count() === 2, 'the leads are listed in a table');
  check(last('/crocodial/leads-v2').q.scope === 'TEAM', 'a Team Lead starts on "My team"');
  await page.getByRole('button', { name: /^Interested/ }).click();
  await page.waitForFunction(() => true);
  await page.waitForTimeout(150);
  check(last('/crocodial/leads-v2').q.status === 'Interested', 'a status chip filters by that status');
  await page.getByLabel('Called').selectOption('NOT_CALLED');
  await page.getByLabel('Source').selectOption('IMPORT');
  await page.waitForTimeout(150);
  const q = last('/crocodial/leads-v2').q;
  check(q.called === 'NOT_CALLED' && q.source === 'IMPORT' && q.page === '1', 'called and source filters are sent, back to page 1', q);
  await page.getByRole('button', { name: 'Sort by Deal value' }).click();
  await page.waitForTimeout(150);
  check(last('/crocodial/leads-v2').q.sort === 'dealValue' && last('/crocodial/leads-v2').q.dir === 'desc', 'a column header sorts');
  await page.getByPlaceholder('Search name, phone, company or e-mail').fill('asha');
  await page.waitForTimeout(500);
  check(last('/crocodial/leads-v2').q.search === 'asha', 'search is sent after a short pause');
  await page.getByRole('button', { name: 'My team' }).waitFor();
  await shot(page, 'leads-desktop');
  await page.getByTestId('croc-lead-v2-row').first().click();
  await page.getByTestId('croc-lead-detail').getByText('Call back Monday').waitFor();
  check(true, 'a row opens the lead with its latest remark');
  await page.keyboard.press('Escape');

  // ---- the leads page, phone
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  phone.on('pageerror', e => errors.push(String(e)));
  await phone.goto(base);
  await phone.evaluate(() => window.mount('leads'));
  await phone.getByTestId('croc-leads-v2-cards').waitFor();
  check(await phone.getByTestId('croc-leads-v2-cards').locator('li').count() === 2 && !(await phone.getByTestId('croc-leads-v2-table').isVisible()), 'on a phone the leads are cards, not a table');
  check(!(await phone.getByTestId('croc-leads-filters').isVisible()), 'the filters are behind a button on a phone');
  await phone.getByRole('button', { name: /Filters/ }).click();
  check(await phone.getByTestId('croc-leads-filters').isVisible(), 'and open with it');
  await shot(phone, 'leads-phone');
  const width = await phone.evaluate(() => document.documentElement.scrollWidth);
  check(width <= 390, 'no sideways scrolling on a phone', width);

  // ---- demos to assign
  const tl = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  tl.on('pageerror', e => errors.push(String(e)));
  await tl.goto(base);
  await tl.evaluate(() => window.mount('demos'));
  await tl.getByTestId('croc-demo-request').waitFor();
  check(await tl.getByText('Wants a demo on Friday').isVisible(), 'a request shows the lead, the Telecaller and the latest remark');
  check(await tl.getByTestId('croc-demo-not-updated').isVisible(), 'the Team Lead sees how many finished demos are not updated in Crocodial');
  await tl.getByRole('button', { name: 'Assign' }).click();
  const dlg = tl.getByTestId('croc-demo-assign');
  await dlg.getByLabel('Business Associate', { exact: true }).selectOption(BA);
  await dlg.getByLabel('Telecaller credited').selectOption(TC2);
  await dlg.getByRole('button', { name: 'Schedule demo' }).click();
  await tl.waitForTimeout(200);
  check(await dlg.getByLabel(/Why another Telecaller/).isVisible() && await dlg.getByLabel(/Why another Telecaller/).evaluate(el => !el.checkValidity()), 'changing the Telecaller asks why (required)');
  check(!last(`/crocodial/demo-requests/${REQ}/assign`), 'nothing is sent without the reason');
  await dlg.getByLabel(/Why another Telecaller/).fill('She booked it on the owner login');
  await shot(tl, 'demo-assign');
  await dlg.getByRole('button', { name: 'Schedule demo' }).click();
  await tl.getByText('Demo scheduled. The Business Associate and the Telecaller are told.').waitFor();
  const a = last(`/crocodial/demo-requests/${REQ}/assign`).body;
  check(a.businessAssociate === BA && a.telecaller === TC2 && a.overrideReason === 'She booked it on the owner login' && !isNaN(Date.parse(a.startsAt)), 'the assignment is sent with the reason', a);

  // ---- the Super Admin: a user found in records, moving a mapping with history
  const sa = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  sa.on('pageerror', e => errors.push(String(e)));
  await answerAppDialogs(sa);
  await sa.goto(base);
  await sa.evaluate(() => window.mount('admin'));
  const owner = sa.getByTestId('croc-unlisted-user');
  await owner.waitFor();
  check(/Owner.*340/.test(await owner.textContent()) && /52 calls/.test(await owner.textContent()), 'the owner login is listed with its records');
  await owner.getByRole('button', { name: 'Add to the list' }).click();
  await sa.getByText('In the list').waitFor();
  check(last(`/crocodial/connections/${CONN}/unlisted-users`, 'POST')?.body?.externalEmployeeId === 340, 'it is added to the list (after confirming)');
  check(await sa.getByLabel('Demo step for demo scheduled').isVisible(), 'the statuses seen on leads can be mapped to demo steps');
  await sa.getByRole('button', { name: 'Move' }).click();
  const mv = sa.getByTestId('croc-move-mapping');
  await mv.getByLabel('Move to').selectOption('340');
  await mv.getByText('Weeks of telecaller performance recalculated: 2.').waitFor();
  check(await mv.locator('tbody tr').first().textContent() === 'Calls452', 'the preview shows her calls before and after', await mv.locator('tbody tr').first().textContent());
  check(!last(`/crocodial/mappings/${MAP}/move`).body.apply, 'the preview changes nothing');
  await mv.getByLabel('Why (recorded)').fill('371 is someone else');
  await shot(sa, 'move-preview');
  await mv.getByRole('button', { name: 'Move with history' }).click();
  await sa.getByText("Supriya Parab's mapping moved to Crocodial user 340, with its history.").waitFor();
  check(last(`/crocodial/mappings/${MAP}/move`).body.apply === true && last(`/crocodial/mappings/${MAP}/move`).body.reason === '371 is someone else', 'the move is applied with the reason');
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL CROCODIAL LEADS AND DEMOS BROWSER TESTS PASSED (${passed}) ===`);
