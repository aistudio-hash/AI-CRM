// Browser test of the Crocodial page on every Sales and Support dashboard (design 2026-12-04, 5.5): a person who is not connected is told so
// in one line (never a blank page or zeros); a connected person sees their own activity; a manager sees the team; a failed request says so
// with Try again.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Crocodial page browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/crocodial_section_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API -----------------------------------------------------------------------------------------------------------------------
const now = new Date().toISOString();
const SACHIN = '11111111-1111-4111-8111-111111111111';
let state;
const reset = () => { state = { empty: false, head: false, self: false, calls: [] }; };
reset();
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const person = (id, name, team, made, conn, extra = {}) => ({ profileId: id, name, role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER', teamId: 't1', teamName: team,
  departmentId: 'd', departmentName: 'M Pillar', available: true, stale: false, lastSyncAt: now,
  calls: { made, connected: conn, notConnected: made - conn, connectRate: made ? Math.round(1000 * conn / made) / 10 : null, talkSeconds: conn * 60, incoming: 0, missed: 0, uniqueLeads: made, uniqueNumbers: made },
  followups: { scheduled: 2, completed: 1, completionRate: 50, overdue: 1 }, demos: { scheduled: 1, completed: 1, cancelled: 0, upcoming: 0 }, ...extra });
function team(q) {
  if (state.empty) return { connectedEmployees: 0, label: 'Crocodial Pilot — 0 connected employees', stage: 'PILOT', from: null, to: null, oldestSyncAt: null, anyStale: false, unavailable: 0,
    note: 'Totals cover only the connected employees listed here, not the whole department.', people: [], totals: null, teams: [], daily: [] };
  return { connectedEmployees: 3, label: 'Crocodial Pilot — 3 connected employees', stage: 'PILOT', from: q.get('from'), to: q.get('to'), oldestSyncAt: now, anyStale: false, unavailable: 1,
    note: 'Totals cover only the connected employees listed here, not the whole department.',
    people: [person(SACHIN, 'Sachin', 'Sales', 19, 8), person('22222222-2222-4222-8222-222222222222', 'Supriya', 'Sales', 954, 534),
             { ...person('33333333-3333-4333-8333-333333333333', 'New Person', 'Sales', 0, 0), available: false, calls: null, followups: null },
             ...(state.head ? [person('44444444-4444-4444-8444-444444444444', 'Supriya Head', null, 10, 5, { role: 'DEPARTMENT_HEAD', salesSubRole: null, teamId: null })] : [])],
    totals: { made: 973, connected: 542, notConnected: 400, connectRate: 55.7, talkSeconds: 542 * 60, uniqueLeads: 973, uniqueNumbers: 700, followupsScheduled: 4, followupsCompleted: 2, followupsOverdue: 2, demosScheduled: 3, demosCompleted: 3 },
    teams: [{ teamId: 't1', teamName: 'Sales', people: 3, made: 973, connected: 542 }, ...(state.head ? [{ teamId: null, teamName: null, people: 1, made: 10, connected: 5 }] : [])],
    daily: [{ day: '2026-11-18', made: 500, connected: 300 }, { day: '2026-11-19', made: 473, connected: 242 }] };
}
const activity = q => ({ enabled: true, available: true, stale: false, lastSyncAt: now, timezone: 'Asia/Kolkata', from: q.get('from'), to: q.get('to'),
  person: { id: q.get('profileId'), name: 'Sachin', role: 'TEAM_MEMBER', salesSubRole: 'TELECALLER' }, demos: { scheduled: 0, completed: 0, cancelled: 0, upcoming: 0 },
  calls: { made: 19, connected: 8, connectRate: 42.1, talkSeconds: 424, incoming: 11, missed: 11, uniqueLeads: 3 }, followups: { scheduled: 0, completed: 0, completionRate: null, overdue: 0 },
  leads: { assigned: 0, neverCalled: 0, followUpDue: 0 }, remarks: 1, daily: [], recentCalls: [], upcomingFollowups: [] });
const LEADS = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: i === 0 ? 'Ravi Patel' : `Lead ${i + 1}`, company: i === 0 ? 'Ravi Traders' : null, city: 'Surat',
  status: 'Interested', source: 'Ads', phone: `XXXXXX${String(1000 + i)}`, called: i % 3 !== 0, dialerOutcome: null, remarkCount: 0,
  nextFollowupAt: i === 0 ? '2026-11-18T10:00:00+05:30' : null, followUpDue: i === 0, lastInteractionAt: now, createdAt: now, calls: i === 0 ? 2 : 0 }));
function leads(q) {
  if (!state.self) return { enabled: false, reason: 'NOT_ENABLED' };
  const f = q.get('filter') || 'ALL', s = (q.get('search') || '').toLowerCase(), page = Number(q.get('page') || 1), size = Number(q.get('pageSize') || 25);
  const hit = LEADS.filter(l => (f === 'ALL' || (f === 'NEVER_CALLED' && !l.called) || (f === 'FOLLOW_UP_DUE' && l.followUpDue)) && (!s || l.name.toLowerCase().includes(s)));
  return { enabled: true, person: { id: 'me', name: 'Sachin' }, counts: { all: 30, neverCalled: LEADS.filter(l => !l.called).length, followUpDue: 1 }, total: hit.length,
    page, pageSize: size, lastSyncAt: now, items: hit.slice((page - 1) * size, page * size) };
}
// what the database says about the signed-in person
const caps = (kind, selfState, eligible) => ({ kind, active: true, rollout: true, eligible, enabledDepartments: [], self: { state: selfState, lastSyncAt: null },
  team: kind === 'EMPLOYEE' ? null : { people: 3 }, departments: [], all: null, recent: null });
function api(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/api\/v1/, '');
  state.calls.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams) });
  if (p === '/crocodial/refresh-capabilities') {
    if (state.capsDown) { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'INTERNAL', message: 'Something went wrong.' } })); }
    return ok(res, state.caps);
  }
  if (p === '/crocodial/team-activity') return ok(res, team(u.searchParams));
  if (p === '/crocodial/activity') return ok(res, activity(u.searchParams));
  if (p === '/crocodial/leads') return ok(res, leads(u.searchParams));
  if (p === '/crocodial/me') {
    if (state.capsDown) { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ success: false, error: { code: 'INTERNAL', message: 'Something went wrong.' } })); }
    return ok(res, state.self ? { enabled: true, connectionName: 'M Pillar', externalName: 'Supriya', departmentName: 'M Pillar', lastSuccessAt: now, health: 'OK', timezone: 'Asia/Kolkata' } : { enabled: false });
  }
  res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'no fake' } }));
}
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const NOT_CONNECTED = "Your Crocodial account isn't connected yet. Ask your administrator.";
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
async function open(setup) {
  reset();
  setup();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base);
  await page.evaluate(() => window.mount());
  await page.getByRole('heading', { name: 'Crocodial', exact: true }).waitFor();
  return { page, ctx, errors };
}
try {
  {
    const { page, ctx, errors } = await open(() => { state.caps = caps('EMPLOYEE', 'NOT_MAPPED', false); });
    await page.getByTestId('croc-section-not-connected').waitFor();
    check((await page.getByTestId('croc-section-not-connected').textContent()).includes(NOT_CONNECTED), 'not connected: told so in one line');
    check(!(await page.getByTestId('crocodial-activity').count()) && !(await page.getByText('Team Crocodial Activity').count()), 'not connected: no figures, no zeros');
    check(errors.length === 0, 'not connected: no script errors', errors);
    await ctx.close();
  }
  {
    const { page, ctx, errors } = await open(() => { state.caps = caps('EMPLOYEE', 'CONNECTED', false); state.self = true; });
    await page.getByTestId('crocodial-activity').waitFor();
    check(await page.getByRole('heading', { name: /My Crocodial Activity/ }).isVisible(), 'connected: their own activity');
    check(!(await page.getByTestId('croc-section-not-connected').count()), 'connected: no "not connected" line');
    check(!(await page.getByText('Team Crocodial Activity').count()), 'an employee sees no team view');
    check(errors.length === 0, 'connected: no script errors', errors);
    await ctx.close();
  }
  {
    const { page, ctx, errors } = await open(() => { state.caps = caps('TEAM_LEAD', 'NOT_MAPPED', true); });
    await page.getByText('Team Crocodial Activity').first().waitFor();
    check(state.calls.some(c => c.path === '/crocodial/team-activity'), 'manager: the team view is read (the database decides who is in it)');
    check(!(await page.getByTestId('croc-section-not-connected').count()), 'manager with a team: no "not connected" line');
    check(errors.length === 0, 'manager: no script errors', errors);
    await ctx.close();
  }
  {
    const { page, ctx, errors } = await open(() => { state.capsDown = true; });
    const alert = page.getByRole('alert');
    await alert.waitFor();
    check(await alert.getByRole('button', { name: 'Try again' }).isVisible(), 'a failed request: the error and Try again');
    check(!(await page.getByTestId('croc-section-not-connected').count()), 'a failed request is not shown as "not connected"');
    state.capsDown = false; state.caps = caps('EMPLOYEE', 'CONNECTED', false); state.self = true;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await page.getByTestId('crocodial-activity').waitFor();
    check(true, 'Try again after the server recovers shows the activity');
    check(errors.length === 0, 'failed request: no script errors', errors);
    await ctx.close();
  }
  console.log(`${passed} checks passed`);
} finally {
  await browser.close();
  srv.close();
}
