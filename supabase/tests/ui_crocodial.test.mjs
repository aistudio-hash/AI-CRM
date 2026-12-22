// Browser test of Super Admin > Crocodial Integration (20270115000100): the rollout, a connection (the token is only a server setting's
// name), Test connection, linking M Pillar Sales, proposing a mapping with its checks, approving it, at desktop and phone width.
// The API is a fake in this test's server.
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
const MP = 'dddddddd-0000-4000-8000-000000000001';
const SACHIN = 'eeeeeeee-0000-4000-8000-000000000001';
const SUPPORT = 'eeeeeeee-0000-4000-8000-000000000002';
const now = new Date().toISOString();
const LE_KEY = 'Abc_def-0123456789Abc_def-0123456789Abc_wxyz';
let state;
const reset = () => {
  state = {
    o: { rollout: [{ departmentId: MP, departmentName: 'M Pillar', departmentSlug: 'mpillar', division: 'SALES', allowed: true, note: 'Crocodial pilot', updatedAt: now }],
      connections: [], departmentLinks: [], mappings: [], externalEmployees: [], externalBranches: [], audit: [],
      departments: [{ id: MP, name: 'M Pillar', slug: 'mpillar' }] },
    calls: [],
    synced: false,
    // (20270427000200) the "Lead edited" events link of the connection
    leadEvents: { active: false, last4: null, createdAt: null, lastReceivedAt: null, receivedCount: 0, lastEvent: null, pending: false, syncable: false }
  };
};
reset();
const ok = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const fail = (res, status, code, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code, message } })); };

function api(req, res, body) {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
  state.calls.push({ method: req.method, path: p, body, auth: req.headers.authorization || null, raw: req.url.replace(/^\/api\/v1\/users/, '') });
  const o = state.o;
  if (p === '/crocodial/admin') return ok(res, o);
  // Connection health (20270204000100): this page is answered by the Cloudflare Worker, which has the token; an old Vercel deployment does not
  if (p === '/crocodial/connection-health') return ok(res, { server: { runtime: 'cloudflare:production', platform: 'cloudflare', environment: 'production', deployment: 'v-42', host: 'crm.example.com' },
    connections: o.connections.map(c => ({ connection: c, syncable: c.enabled, refreshRequestedAt: null, lastManualSyncAt: null, lastSyncAt: c.lastSuccessAt, syncRunning: false, syncInProgress: false,
      lastSyncError: null, connectedPeople: 0, refreshesToday: 0, current: { nameValid: true, credentialDetected: true, credentialFormatValid: true },
      runtimes: [{ runtime: 'cloudflare:production', platform: 'cloudflare', environment: 'production', deployment: 'v-42', host: 'crm.example.com', credentialDetected: true, credentialFormatValid: true, context: 'PAGE', reportedAt: now },
                 { runtime: 'vercel:production', platform: 'vercel', environment: 'production', deployment: 'abc123', host: null, credentialDetected: false, credentialFormatValid: false, context: 'SYNC', reportedAt: now }] })) });
  if (p === '/crocodial/sync') return ok(res, o.connections.map(c => ({ connectionId: c.id, syncable: c.enabled, lastManualSyncAt: null,
    resources: state.synced ? [{ resource: 'call-logs', checkpoint: now, lastFullAt: now, running: false, inProgress: false, lastRunAt: now, lastOkAt: now, lastError: null, rowsLastRun: 18387, skippedLastRun: 0 }] : [],
    counts: { leads: 234, calls: state.synced ? 18387 : 0, followups: 0, remarks: 0, missing: 0 },
    unmatched: { calls: state.synced ? 5714 : 0, followups: 0, leads: 0 },
    unmatchedByUser: state.synced ? [{ externalId: 340, name: null, calls: 5714 }] : [], recentRuns: [] })));
  const sy = p.match(/^\/crocodial\/connections\/([^/]+)\/sync$/);
  if (sy) { state.synced = true; return ok(res, { connections: [{ connectionId: sy[1], health: 'OK', resources: [{ resource: 'call-logs', outcome: 'DONE', pages: 37, rows: 18387, skipped: 0 }] }], requests: 42, note: null }); }
  if (p === '/crocodial/connections') {
    if (!/^CROCODIAL_TOKEN_[A-Z0-9_]{1,40}$/.test(body.credentialRef)) return fail(res, 422, 'VALIDATION_ERROR', 'Enter the NAME of the server setting that holds the token, like CROCODIAL_TOKEN_RESHMA (never the token itself).');
    let c = o.connections.find(x => x.id === body.id);
    if (!c) { c = { id: 'cccccccc-0000-4000-8000-000000000001', health: 'UNKNOWN', lastError: null, lastAttemptAt: null, lastSuccessAt: null, timezone: null, createdAt: now, updatedAt: now, enabled: false }; o.connections.push(c); }
    Object.assign(c, { name: body.name, externalAccountLabel: body.externalAccountLabel, credentialRef: body.credentialRef, enabled: body.enabled ?? c.enabled, credentialConfigured: true });
    o.audit.unshift({ at: now, action: 'CROCODIAL_CONNECTION_CREATED', actorName: 'Root', entityId: c.id, metadata: {} });
    return ok(res, c);
  }
  // (20270503000200) removing a connection: like the database, refused while it is on or when the name typed is not its name
  const rm = p.match(/^\/crocodial\/connections\/([^/]+)\/remove$/);
  if (rm && req.method === 'POST') {
    const c = o.connections.find(x => x.id === rm[1]);
    if (c.enabled) return fail(res, 409, 'CONFLICT', 'Switch the connection off before removing it.');
    if ((body.confirmName ?? '').trim().toLowerCase() !== c.name.trim().toLowerCase()) return fail(res, 422, 'VALIDATION_ERROR', `Type the connection's name (${c.name}) to remove it.`);
    o.connections = o.connections.filter(x => x.id !== c.id);
    o.departmentLinks = o.departmentLinks.filter(x => x.connectionId !== c.id);
    return ok(res, o);
  }
  const t = p.match(/^\/crocodial\/connections\/([^/]+)\/test$/);
  if (t) {
    o.connections[0].health = 'OK'; o.connections[0].lastSuccessAt = now; o.connections[0].timezone = 'Asia/Kolkata';
    o.externalEmployees = [{ connectionId: t[1], externalId: 371, name: 'Supriya Mpillar', isActive: true, branchIds: [121], lastSeenAt: now, missingSince: null, mappingStatus: null },
                           { connectionId: t[1], externalId: 4138, name: 'sachin', isActive: true, branchIds: [121], lastSeenAt: now, missingSince: null, mappingStatus: null }];
    // the branches the account reported (a test reads them): the Super Admin chooses one, the rest of the page follows it
    o.externalBranches = [{ connectionId: t[1], externalId: 121, name: 'M pillar corporation', status: 'active', missingSince: null }];
    return ok(res, { ok: true, health: 'OK', message: 'Connected. 2 employees and 1 branches read.', employees: 2, branches: 1, timezone: 'Asia/Kolkata', requests: 2 });
  }
  // (20270501000400) unlinking one department: like the database, refused while the link is on; only that link goes
  const ul = p.match(/^\/crocodial\/department-links\/([^/]+)$/);
  if (ul && req.method === 'DELETE') {
    const l = o.departmentLinks.find(x => x.id === ul[1]);
    if (!l) return fail(res, 404, 'NOT_FOUND', 'Department link not found.');
    if (l.enabled) return fail(res, 409, 'CONFLICT', 'Switch the link off before unlinking it.');
    o.departmentLinks = o.departmentLinks.filter(x => x.id !== l.id);
    return ok(res, o);
  }
  const bl = p.match(/^\/crocodial\/department-links\/([^/]+)\/branch$/);
  if (bl && req.method === 'PATCH') {
    const l = o.departmentLinks.find(x => x.id === bl[1]);
    Object.assign(l, { branchExternalId: body.branchExternalId, branchName: 'M pillar corporation' });
    return ok(res, { id: l.id, branchExternalId: body.branchExternalId, mappedOutsideBranch: [] });
  }
  if (p === '/crocodial/department-links') {
    let l = o.departmentLinks.find(x => x.connectionId === body.connectionId && x.departmentId === body.departmentId);
    if (!l) { l = { id: 'llllllll-0000-4000-8000-000000000001', connectionId: body.connectionId, departmentId: body.departmentId, departmentName: 'M Pillar', division: body.division, stage: 'PILOT', updatedAt: now, branchExternalId: null }; o.departmentLinks.push(l); }
    l.enabled = body.enabled;
    return ok(res, l);
  }
  // like the real API: at most 100 a page
  // who can be mapped: the connection's mapping candidates for a linked department (the real server lists only people who can be mapped;
  // the fake also lists a Support person, so the check below is still seen to stop one)
  const mc = p.match(/^\/crocodial\/connections\/([^/]+)\/mapping-candidates$/);
  if (mc) {
    if (!o.departmentLinks.some(l => l.connectionId === mc[1] && l.departmentId === new URL(req.url, 'http://x').searchParams.get('departmentId'))) return fail(res, 422, 'VALIDATION_ERROR', "Link this connection to the department's Sales first.");
    return ok(res, [{ id: SACHIN, fullName: 'Sachin Kumar', email: 'sachin@amuwa.com', role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER', teamName: 'Sales' },
      { id: SUPPORT, fullName: 'Support Person', email: 'sp@amuwa.com', role: 'TEAM_MEMBER', salesSubRole: null, teamName: 'Support' }]);
  }
  if (p === '/crocodial/mappings/check') {
    const eligible = body.profileId === SACHIN;
    return ok(res, { profile: { profileId: body.profileId, name: eligible ? 'Sachin Kumar' : 'Support Person', status: 'ACTIVE', role: 'TEAM_MEMBER', salesSubRole: eligible ? 'TELECALLER' : null,
      departmentId: MP, departmentName: 'M Pillar', teamId: 't', teamName: eligible ? 'Sales' : 'Support', teamDivision: eligible ? 'SALES' : 'SUPPORT', active: true, inDepartment: true, inFunction: eligible, eligible },
      externalEmployee: { externalId: body.externalEmployeeId, name: body.externalEmployeeId === 4138 ? 'sachin' : 'Supriya Mpillar', isActive: true },
      externalAlreadyMapped: false, profileAlreadyMapped: false, departmentLinked: true });
  }
  if (p === '/crocodial/mappings') {
    const m = { id: 'mmmmmmmm-0000-4000-8000-000000000001', connectionId: body.connectionId, externalEmployeeId: body.externalEmployeeId, externalName: 'sachin', profileId: body.profileId,
      profileName: 'Sachin Kumar', departmentId: MP, departmentName: 'M Pillar', division: 'SALES', roleSnapshot: { role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER' }, status: 'PENDING',
      approvedByName: null, approvedAt: null, effectiveFrom: null, endedAt: null, endReason: null, createdAt: now, live: false,
      branchExternalId: 121, branchName: 'M pillar corporation' };   // the database records the link's branch on a proposal
    o.mappings.push(m);
    o.externalEmployees.find(e => e.externalId === body.externalEmployeeId).mappingStatus = 'PENDING';
    return ok(res, m);
  }
  const a = p.match(/^\/crocodial\/mappings\/([^/]+)\/approve$/);
  if (a) { const m = o.mappings.find(x => x.id === a[1]); Object.assign(m, { status: 'APPROVED', approvedByName: 'Root', approvedAt: now, effectiveFrom: now, live: true }); return ok(res, m); }
  const cf = p.match(/^\/crocodial\/mappings\/([^/]+)\/count-from$/);
  if (cf) {
    const m = o.mappings.find(x => x.id === cf[1]);
    m.effectiveFrom = body.from ? `${body.from}T00:00:00+05:30` : '2026-06-01T00:00:00+05:30';
    o.audit.unshift({ at: now, action: 'CROCODIAL_MAPPING_COUNT_FROM_SET', actorName: 'Root', entityId: m.id, metadata: {} });
    return ok(res, m);
  }
  const le = p.match(/^\/crocodial\/connections\/([^/]+)\/lead-events$/);
  if (le) {
    if (req.method === 'POST') Object.assign(state.leadEvents, { active: true, last4: LE_KEY.slice(-4), createdAt: now, lastReceivedAt: null, receivedCount: 0, lastEvent: null });
    if (req.method === 'DELETE') Object.assign(state.leadEvents, { active: false, last4: null, createdAt: null });
    const d = { connectionId: le[1], ...state.leadEvents };
    return ok(res, req.method === 'POST' ? { ...d, key: LE_KEY, path: '/integrations/crocodial/lead-events' } : d);
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `No fake for ${req.method} ${p}` } }));
}

const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => api(req, res, raw ? JSON.parse(raw) : undefined));
    return;
  }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const lastCall = (method, p) => [...state.calls].reverse().find(c => c.method === method && c.path === p);
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    reset();
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await answerAppDialogs(page);
    await page.goto(base);
    await page.evaluate(() => window.mount());
    await page.getByRole('heading', { name: 'Crocodial Integration' }).waitFor();
    check(await page.getByTestId('croc-rollout').getByText(/M Pillar · Sales/).isVisible() && await page.getByText('Allowed', { exact: true }).isVisible(), `${label}: the rollout shows M Pillar Sales only`);
    check(lastCall('GET', '/crocodial/admin').auth === 'Bearer test-token', `${label}: read with the signed-in session`);

    // a connection: a pasted token is refused, the setting name is kept
    await page.getByRole('button', { name: 'Add connection' }).click();
    await page.getByLabel('Connection name').fill('M Pillar');
    await page.getByLabel(/Crocodial account/).fill('M pillar corporation');
    await page.getByLabel(/Server setting that holds the token/).fill('rmd_abc-def');
    check(await page.getByLabel(/Server setting that holds the token/).inputValue() === 'RMD_ABCDEF', `${label}: the setting name field keeps only setting-name characters`);
    await page.getByRole('button', { name: 'Add connection' }).last().click();
    await page.getByRole('alert').getByText(/never the token itself/).waitFor();
    check(true, `${label}: a value that is not a CROCODIAL_TOKEN_ setting name is refused`);
    await page.getByLabel(/Server setting that holds the token/).fill('CROCODIAL_TOKEN_RESHMA');
    await page.getByRole('button', { name: 'Add connection' }).last().click();
    await page.getByTestId('croc-connection').waitFor();
    check(lastCall('POST', '/crocodial/connections').body.credentialRef === 'CROCODIAL_TOKEN_RESHMA', `${label}: the connection is saved with the setting name`);
    check(await page.getByText('(set on this server)').isVisible() && await page.getByText('Not tested yet').first().isVisible(), `${label}: it says this server has the setting, not tested yet`);

    // Test connection fills the Crocodial user list
    await page.getByTestId('croc-test').click();
    await page.getByTestId('croc-test-result').getByText(/Connected\. 2 employees/).waitFor();
    check(true, `${label}: Test connection reports what it read`);
    // Connection health: which server answered, the token detected there (yes / no, never the value), and a second server without it
    const health = page.getByTestId('croc-health');
    await health.getByTestId('croc-health-category').getByText(/Successful connection/).waitFor();
    check(await page.getByTestId('croc-health-server').getByText('Cloudflare (production)').isVisible() && await health.getByText('v-42').first().isVisible(),
      `${label}: connection health names the server and deployment that answered`);
    check(await health.getByTestId('croc-health-mismatch').getByText(/Vercel \(production\)/).isVisible(),
      `${label}: a second server without the token is pointed out`);
    check(!(await health.getByText(/test-token|Bearer/).count()), `${label}: no token value on the page`);
    // live updates (20270427000200): off; Create link shows the URL once with the steps; Check again reads the status; Turn off
    const le = page.getByTestId('croc-lead-events');
    await le.getByText(/Off: changes reach the CRM/).waitFor();
    await le.getByRole('button', { name: 'Create link' }).click();
    const made = le.getByTestId('croc-lead-events-created');
    await made.waitFor();
    check(await made.getByLabel('Paste this URL in Crocodial').inputValue() === `${base}/api/v1/integrations/crocodial/lead-events?key=${LE_KEY}`,
      `${label}: Create link shows the URL to paste in Crocodial`);
    check(await made.getByText(/Post Data/).first().isVisible() && await le.getByText(/•••• wxyz/).isVisible(), `${label}: with the steps, and the link's last 4 characters`);
    Object.assign(state.leadEvents, { lastReceivedAt: now, receivedCount: 1, lastEvent: 'leads.update' });
    await le.getByRole('button', { name: 'Check again' }).click();
    await le.getByText(/1 received/).waitFor();
    check(true, `${label}: Check again shows the event Crocodial sent`);
    await le.getByRole('button', { name: 'Turn off' }).click();
    await le.getByText(/Off: changes reach the CRM/).waitFor();
    check(lastCall('DELETE', `/crocodial/connections/${state.o.connections[0].id}/lead-events`) && !(await le.getByTestId('croc-lead-events-created').count()),
      `${label}: Turn off removes the link and hides the URL`);
    // the account's branch is the context: nothing is mapped to it yet, so nobody can be mapped; selecting it wrote nothing
    check(await page.getByTestId('croc-branch-unmapped').isVisible() && await page.getByTestId('croc-map-blocked').isVisible()
      && !state.calls.some(c => c.path === '/crocodial/department-links'), `${label}: a branch with no department mapped says so, disables mapping and wrote nothing`);
    // link M Pillar Sales to that branch (stays off), then map Sachin
    const linkForm = page.getByTestId('croc-link-form');
    await linkForm.getByLabel('CRM department').selectOption(MP);
    await linkForm.getByRole('button', { name: 'Link (stays off)' }).click();
    await page.getByText('Linked, off').waitFor();
    check(lastCall('POST', '/crocodial/department-links').body.enabled === false && lastCall('POST', '/crocodial/department-links').body.division === 'SALES', `${label}: linking does not switch the department on`);
    check(lastCall('PATCH', '/crocodial/department-links/llllllll-0000-4000-8000-000000000001/branch')?.body.branchExternalId === 121, `${label}: the link serves the selected branch by its id`);
    await page.getByLabel('Crocodial user').selectOption('4138');
    await page.getByLabel(/CRM employee/).selectOption(SUPPORT);
    await page.getByTestId('croc-mapping-check').getByText('✗ Not Sales', { exact: false }).waitFor();
    check(await page.getByRole('button', { name: /Propose mapping/ }).isDisabled(), `${label}: someone outside Sales cannot be proposed`);
    const candQ = [...state.calls].reverse().find(c => /\/mapping-candidates$/.test(c.path));
    check(candQ && new URL('http://x' + candQ.raw).searchParams.get('departmentId') === MP && !state.calls.some(c => c.path === '/users'),
      `${label}: the CRM employees come from the connection's mapping candidates for the department (not the users list)`, candQ);
    await page.getByLabel(/CRM employee/).selectOption(SACHIN);
    await page.getByTestId('croc-mapping-check').getByText(/✓ Sales/).waitFor();
    check(await page.getByText(/Names are not proof of identity/).isVisible(), `${label}: the check reminds that names are not proof`);
    await page.getByRole('button', { name: /Propose mapping/ }).click();
    // scoped to the mapping row: the selected branch's summary sentence can also say "waiting for approval", and an unscoped text match then hits two elements
    await page.getByTestId('croc-mapping').getByText('Waiting for approval').waitFor();
    check(lastCall('POST', '/crocodial/mappings').body.externalEmployeeId === 4138 && lastCall('POST', '/crocodial/mappings').body.profileId === SACHIN, `${label}: the mapping is proposed with the Crocodial id and the CRM employee`);
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByText(/Approved by Root/).waitFor();
    check(lastCall('POST', '/crocodial/mappings/mmmmmmmm-0000-4000-8000-000000000001/approve'), `${label}: Approve asks the server`);
    check(await page.getByTestId('croc-audit').isVisible(), `${label}: the history is listed`);

    // earlier activity: count from the first stored record, or from a chosen day (audited)
    await page.getByTestId('croc-count-from').getByRole('button', { name: 'Count all past activity' }).click();
    await page.getByText(/past activity now counts/).waitFor();
    const all = lastCall('POST', '/crocodial/mappings/mmmmmmmm-0000-4000-8000-000000000001/count-from');
    check(all && all.body.from === null, `${label}: "Count all past activity" asks the server to count from the first stored record`, all?.body);
    await page.getByTestId('croc-count-from').getByText(/1 Jun 2026/).waitFor(); // the toast comes before the card is reloaded
    check(await page.getByTestId('croc-count-from').getByText(/1 Jun 2026/).isVisible(), `${label}: the new start is shown`);
    check(await page.getByTestId('croc-audit').getByText(/activity start date changed · Root/).isVisible(), `${label}: and the change is in the history`);
    check(await page.getByTestId('croc-count-from').getByRole('button', { name: 'Use this date' }).isDisabled(), `${label}: a date must be chosen first`);
    await page.getByLabel("Count Sachin Kumar's activity from").fill('2026-09-01');
    await page.getByTestId('croc-count-from').getByRole('button', { name: 'Use this date' }).click();
    await page.getByText(/now counts from 2026-09-01/).waitFor();
    check(lastCall('POST', '/crocodial/mappings/mmmmmmmm-0000-4000-8000-000000000001/count-from').body.from === '2026-09-01', `${label}: or from a chosen day`);

    // sync: off until the connection is switched on; then Sync now, the counts and what is not attributed to anyone
    check(await page.getByText(/Not synced: the connection or its department is switched off/).isVisible() && await page.getByRole('button', { name: 'Sync now' }).isDisabled(),
      `${label}: a connection that is off is not synced`);
    await page.getByRole('button', { name: 'Switch on' }).first().click();
    await page.getByRole('button', { name: 'Sync now' }).and(page.locator(':not([disabled])')).waitFor();
    await page.getByRole('button', { name: 'Sync now' }).click();
    await page.getByText(/Sync: Call logs 18387 rows/).waitFor();
    check(lastCall('POST', `/crocodial/connections/${state.o.connections[0].id}/sync`), `${label}: Sync now asks the server`);
    check(await page.getByTestId('croc-sync').getByText(/18387 calls/).isVisible(), `${label}: what was stored is shown`);
    check(await page.getByTestId('croc-unmatched').getByText(/5714 calls/).first().isVisible() && await page.getByText(/id 340, not in the account’s user list/).isVisible(),
      `${label}: calls of an unmapped Crocodial user are shown as not attributed, never counted`);
    // (fix) a link left WITHOUT a branch (its branch step was refused half-way) is still offered: as a move of that one link to this branch,
    // never hidden and never a second link; and a branch that already serves a department in a division says so instead of failing half-way
    const WB = 'dddddddd-0000-4000-8000-00000000000b';
    state.o.rollout.push({ departmentId: WB, departmentName: 'Whatsbox', departmentSlug: 'whatsbox', division: 'SUPPORT', allowed: true, note: null, updatedAt: now });
    state.o.departmentLinks.push({ id: 'llllllll-0000-4000-8000-000000000002', connectionId: state.o.connections[0].id, departmentId: WB, departmentName: 'Whatsbox',
      division: 'SUPPORT', enabled: false, stage: 'PILOT', updatedAt: now, mdDisabledAt: null, branchExternalId: null });
    await page.getByRole('button', { name: 'Refresh' }).first().click();
    const lf = page.getByTestId('croc-link-form');
    await lf.getByLabel('Division').selectOption('SUPPORT');
    const opt = lf.getByLabel('CRM department').locator('option', { hasText: 'Whatsbox (linked: not tied to a branch)' });
    // Refresh reloads the overview asynchronously: wait for the reloaded list before counting (a missing option still fails the count)
    await opt.first().waitFor({ state: 'attached', timeout: 10000 }).catch(() => {});
    check(await opt.count() === 1, `${label}: a Support department linked without a branch is still listed, with where it is linked`);
    await lf.getByLabel('CRM department').selectOption(WB);
    const linkPosts = state.calls.filter(c => c.method === 'POST' && c.path === '/crocodial/department-links').length;
    await lf.getByRole('button', { name: 'Move to this branch' }).click();
    await page.getByText(/Whatsbox Support now serves/).waitFor();
    check(lastCall('PATCH', '/crocodial/department-links/llllllll-0000-4000-8000-000000000002/branch')?.body.branchExternalId === 121
      && state.calls.filter(c => c.method === 'POST' && c.path === '/crocodial/department-links').length === linkPosts,
      `${label}: choosing it moves that link to the branch, without creating another link`);
    await lf.getByLabel('Division').selectOption('SUPPORT');
    check(await lf.getByTestId('croc-link-served').getByText(/already serves Whatsbox · Support/).isVisible() && await lf.getByLabel('CRM department').isDisabled()
      && await lf.getByRole('button', { name: /Link \(stays off\)|Move to this branch/ }).isDisabled(),
      `${label}: a branch that already serves a Support department says so and offers no second one`);
    // Hide a connection: only that one leaves this person's list (kept in this browser), nothing is written, and Unhide brings it back
    const first = state.o.connections[0];
    state.o.connections.push({ ...first, id: 'cccccccc-0000-4000-8000-000000000002', name: 'Spare account', externalAccountLabel: null, enabled: true });
    await page.getByRole('button', { name: 'Refresh' }).first().click();
    const spare = page.getByTestId('croc-connection').filter({ hasText: 'Spare account' });
    await spare.waitFor();
    const writesBefore = state.calls.filter(c => c.method !== 'GET').length;
    await spare.getByTestId('croc-connection-menu').click();
    await page.getByRole('menuitem', { name: /Hide connection/ }).click();
    await spare.waitFor({ state: 'detached' });
    check(await page.getByTestId('croc-connection').filter({ hasText: first.name }).count() === 1 && await page.getByTestId('croc-connection').count() === 1
      && state.calls.filter(c => c.method !== 'GET').length === writesBefore && state.o.connections.find(c => c.name === 'Spare account').enabled,
      `${label}: Hide connection takes only that connection out of the list, writes nothing, and the connection stays on`);
    // the Connections list's own section (Connection health, higher on the page, has one too)
    const hiddenBox = page.getByTestId('croc-hidden-connections').last();
    await hiddenBox.getByRole('button', { name: /Hidden connections/ }).click();
    check(await hiddenBox.getByTestId('croc-hidden-connection').count() === 1 && await hiddenBox.getByText('Spare account').isVisible(),
      `${label}: Hidden connections lists it`);
    const healthBox = page.getByTestId('croc-health');
    check(await healthBox.getByTestId('croc-health-connection').count() === 1 && await healthBox.getByTestId('croc-health-connection').filter({ hasText: 'Spare account' }).count() === 0
      && await healthBox.getByTestId('croc-hidden-connections').getByText(/Hidden connections/).isVisible(),
      `${label}: the same setting hides it in Connection health too, which lists it as hidden`);
    await page.reload();
    await page.evaluate(() => window.mount());
    await page.getByRole('heading', { name: 'Crocodial Integration' }).waitFor();
    await page.getByTestId('croc-hidden-connections').last().waitFor();
    check(await page.getByTestId('croc-connection').filter({ hasText: 'Spare account' }).count() === 0 && await page.getByTestId('croc-connection').filter({ hasText: first.name }).count() === 1,
      `${label}: it stays hidden after the page is loaded again`);
    await page.getByTestId('croc-hidden-connections').last().getByRole('button', { name: /Hidden connections/ }).click();
    await page.getByTestId('croc-hidden-connections').last().getByTestId('croc-connection-unhide').click();
    await page.getByTestId('croc-connection').filter({ hasText: 'Spare account' }).waitFor();
    check(await page.getByTestId('croc-hidden-connections').count() === 0 && await page.getByTestId('croc-connection').count() === 2
      && await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('amuwa.crocodial.hiddenConnections.')).length) === 0,
      `${label}: Unhide brings it back and forgets the setting`);
    // and the other way round: hidden from Connection health, it leaves the Connections list too; Unhide there brings it back to both
    const hb = page.getByTestId('croc-health');
    await hb.getByTestId('croc-health-connection').filter({ hasText: 'Spare account' }).waitFor();
    await hb.getByTestId('croc-health-connection').filter({ hasText: 'Spare account' }).getByTestId('croc-connection-menu').click();
    await page.getByRole('menuitem', { name: /Hide connection/ }).click();
    await page.getByTestId('croc-connection').filter({ hasText: 'Spare account' }).waitFor({ state: 'detached' });
    check(await hb.getByTestId('croc-health-connection').count() === 1 && await hb.getByTestId('croc-health-connection').filter({ hasText: first.name }).count() === 1
      && await page.getByTestId('croc-connection').count() === 1 && state.calls.filter(c => c.method !== 'GET').length === writesBefore,
      `${label}: Hide connection in Connection health hides only that one, in both lists, and writes nothing`);
    await hb.getByTestId('croc-hidden-connections').getByRole('button', { name: /Hidden connections/ }).click();
    await hb.getByTestId('croc-connection-unhide').click();
    await page.getByTestId('croc-connection').filter({ hasText: 'Spare account' }).waitFor();
    check(await hb.getByTestId('croc-health-connection').count() === 2 && await page.getByTestId('croc-hidden-connections').count() === 0,
      `${label}: Unhide in Connection health brings it back to both lists`);
    // with two hidden, Unhide opens that card exactly where its entry was (above the other entry, inside Hidden connections), in both sections
    for (const n of [first.name, 'Spare account']) {
      await page.getByTestId('croc-connection').filter({ hasText: n }).getByTestId('croc-connection-menu').click();
      await page.getByRole('menuitem', { name: /Hide connection/ }).click();
      await page.getByTestId('croc-connection').filter({ hasText: n }).waitFor({ state: 'detached' });
    }
    for (const box of [page.getByTestId('croc-hidden-connections').last(), hb.getByTestId('croc-hidden-connections')]) {
      const toggle = box.getByRole('button', { name: /Hidden connections/ });
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    }
    const order = box => box.evaluate(el => [...el.querySelectorAll(':scope > ul > li')].map(li => `${li.dataset.testid}:${li.textContent.includes('Spare account') ? 'spare' : 'first'}`).join(','));
    const listBox = page.getByTestId('croc-hidden-connections').last();
    await listBox.getByTestId('croc-hidden-connection').filter({ hasText: first.name }).getByTestId('croc-connection-unhide').click();
    await listBox.getByTestId('croc-restored-connection').waitFor();
    check(await order(listBox) === 'croc-restored-connection:first,croc-hidden-connection:spare'
      && await order(hb.getByTestId('croc-hidden-connections')) === 'croc-restored-connection:first,croc-hidden-connection:spare'
      && await listBox.getByTestId('croc-hidden-count').textContent() === '1' && await hb.getByTestId('croc-hidden-count').textContent() === '1'
      && await listBox.getByTestId('croc-restored-connection').getByTestId('croc-connection').filter({ hasText: first.name }).count() === 1
      && await page.getByTestId('croc-connection').count() === 1
      && state.calls.filter(c => c.method !== 'GET').length === writesBefore,
      `${label}: Unhide puts the full card right where its entry was, in both sections, and the hidden count drops to 1`);
    await page.reload();
    await page.evaluate(() => window.mount());
    await page.getByRole('heading', { name: 'Crocodial Integration' }).waitFor();
    await page.getByTestId('croc-hidden-connections').last().waitFor();
    check(await page.getByTestId('croc-restored-connection').count() === 0 && await page.getByTestId('croc-connection').count() === 1
      && await page.getByTestId('croc-connection').filter({ hasText: first.name }).count() === 1 && await page.getByTestId('croc-hidden-count').last().textContent() === '1',
      `${label}: after a reload the unhidden one is in its usual place in the list and the other stays hidden`);
    await page.getByTestId('croc-hidden-connections').last().getByRole('button', { name: /Hidden connections/ }).click();
    await page.getByTestId('croc-hidden-connections').last().getByTestId('croc-connection-unhide').click();
    await page.getByTestId('croc-connection').filter({ hasText: 'Spare account' }).waitFor();
    state.o.connections = state.o.connections.filter(c => c.name !== 'Spare account');
    await page.getByRole('button', { name: 'Refresh' }).first().click();
    await page.getByTestId('croc-connection').filter({ hasText: 'Spare account' }).waitFor({ state: 'detached' });
    // (20270501000400) unlink a department mapped by mistake: confirmed first, only that link goes, and it can be linked again
    const wbRow = page.getByTestId('croc-link').filter({ hasText: 'Whatsbox · Support' });
    let onRowsLocked = true;
    for (const row of await page.getByTestId('croc-link').all()) {
      if (await row.getByText('Switch off').count()) onRowsLocked = onRowsLocked && await row.getByTestId('croc-link-remove').isDisabled();
    }
    check(await wbRow.getByTestId('croc-link-remove').isEnabled() && onRowsLocked, `${label}: each link has Unlink, available only while the link is off`);
    // this page answers the app's dialogs automatically (answerAppDialogs, above): the dialog's text is read from what it recorded
    const shownBefore = (await appDialogs(page)).length;
    await wbRow.getByTestId('croc-link-remove').click();
    await page.getByText(/Whatsbox · Support unlinked/).waitFor();
    await wbRow.waitFor({ state: 'detached' }); // the toast comes before the list is reloaded
    check(lastCall('DELETE', '/crocodial/department-links/llllllll-0000-4000-8000-000000000002') && await wbRow.count() === 0
      && state.o.departmentLinks.some(l => l.departmentName === 'M Pillar'), `${label}: confirming unlinks only that department; the other link stays`);
    const asked = (await appDialogs(page)).slice(shownBefore).join(' | ');
    check(/Unlink Whatsbox · Support\?/.test(asked) && /Kept: the CRM department, the Crocodial branch, the connection and its token/.test(asked)
      && /Kept: people mappings and their history, calls, leads, and every other department link/.test(asked), `${label}: Unlink asks first, saying what is removed and what is kept`);
    await lf.getByLabel('Division').selectOption('SUPPORT');
    const again = lf.getByLabel('CRM department').locator('option', { hasText: /^Whatsbox$/ });
    await again.first().waitFor({ state: 'attached', timeout: 10000 }).catch(() => {});
    check(await again.count() === 1 && await lf.getByLabel('CRM department').isEnabled(), `${label}: the unlinked department can be linked again, to the right branch`);
    // (20270503000200) remove the connection to set it up again: only once it is off, and only with its name typed
    const rmBox = page.getByTestId('croc-remove');
    check(await rmBox.getByRole('button', { name: 'Remove connection' }).isDisabled() && await rmBox.getByText(/Switch the connection off to remove it/).isVisible(),
      `${label}: a connection that is on cannot be removed`);
    await page.getByRole('button', { name: 'Switch off' }).first().click();
    await rmBox.getByRole('button', { name: 'Remove connection' }).and(page.locator(':not([disabled])')).waitFor();
    await rmBox.getByRole('button', { name: 'Remove connection' }).click();
    await rmBox.getByLabel(/Type M Pillar to confirm/).fill('M Pilla');
    check(await rmBox.getByRole('button', { name: 'Remove permanently' }).isDisabled() && !state.calls.some(c => /\/remove$/.test(c.path)),
      `${label}: the name must be typed before anything is asked`);
    await rmBox.getByLabel(/Type M Pillar to confirm/).fill('m pillar');
    await rmBox.getByRole('button', { name: 'Remove permanently' }).click();
    await page.getByText(/M Pillar was removed/).waitFor();
    await page.getByTestId('croc-connection').first().waitFor({ state: 'detached' }); // the toast comes before the list is reloaded
    check(lastCall('POST', `/crocodial/connections/cccccccc-0000-4000-8000-000000000001/remove`)?.body.confirmName === 'm pillar' && !(await page.getByTestId('croc-connection').count()),
      `${label}: Remove permanently asks the server with the typed name, and the connection is gone from the page`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: nothing runs off the screen`);
    await ctx.close();
  }
  console.log(`=== ${passed} CROCODIAL BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
  srv.close();
}
