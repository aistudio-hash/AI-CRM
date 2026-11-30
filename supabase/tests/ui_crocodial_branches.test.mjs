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
  connections: [{ id: CONN, name: 'Crocodial account', externalAccountLabel: 'M pillar corporation', credentialRef: 'CROCODIAL_TOKEN_MPILLAR', credentialConfigured: true, enabled: true,
                  health: 'OK', lastError: null, lastAttemptAt: now, lastSuccessAt: now, timezone: 'Asia/Kolkata', createdAt: now, updatedAt: now, managedBy: [], keySource: 'SERVER_SETTING' }],
  departmentLinks: [link('llllllll-0000-4000-8000-000000000001', MP, 'M Pillar', null), link('llllllll-0000-4000-8000-000000000002', DT, 'D Talk Corporation', null)],
  mappings: [{ id: 'mmmmmmmm-0000-4000-8000-000000000001', connectionId: CONN, externalEmployeeId: 9001, externalName: 'Divya', profileId: 'p1', profileName: 'Divya Sharma',
               departmentId: DT, departmentName: 'D Talk Corporation', division: 'SALES', roleSnapshot: { role: 'TEAM_HEAD', salesSubRole: null }, status: 'APPROVED',
               approvedByName: 'Root', approvedAt: now, effectiveFrom: now, endedAt: null, endReason: null, createdAt: now, live: true,
               branchExternalId: 300, branchName: 'DTalk', lastSyncAt: '2026-11-30T05:00:00Z' }],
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
  const dtBranch = page.getByLabel('Crocodial branch of D Talk Corporation Sales');
  await dtBranch.waitFor();
  const opts = await dtBranch.locator('option').allTextContents();
  check(opts.join(' | ') === 'Every branch | M pillar corporation (id 121) | DTalk (id 300)', 'each department link offers the account\'s branches by id', opts);
  check(await page.getByLabel('Crocodial branch of M Pillar Sales').inputValue() === '', 'M Pillar\'s link starts at every branch (as before)');
  await dtBranch.selectOption('300');
  await page.getByText('D Talk Corporation Sales now serves the branch DTalk.').waitFor();
  const call = calls.find(c => c.method === 'PATCH' && c.path === '/crocodial/department-links/llllllll-0000-4000-8000-000000000002/branch');
  check(call && call.body.branchExternalId === 300, 'choosing DTalk saves the branch id for that link', call);
  check(await page.getByText('branch DTalk (id 300)').isVisible(), 'a mapping shows the Crocodial branch it came from');
  check(await page.getByTestId('croc-mapping-sync').first().textContent().then(t => /Last successful sync: .*2026/.test(t)), 'and the last successful sync');
  await page.getByLabel('Map people of').selectOption({ label: 'D Talk Corporation Sales' });
  const users = await page.getByLabel('Crocodial user').locator('option').allTextContents();
  check(users.some(u => u.includes('DT caller')) && users.some(u => u.includes('DT associate')) && !users.some(u => u.includes('Supriya')),
    'only DTalk branch users are offered for mapping into DTalk Sales', users);
  check(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL CROCODIAL BRANCH BROWSER TESTS PASSED (${passed}) ===`);
