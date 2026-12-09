// Browser test of "Change role / team" (Managing Director / CEO): demoting a Team Lead asks who their Team Members report to now, a Team
// Member's Team Lead and Sales role are chosen from the chosen team, and the request sent is exactly what the dialog shows. Real React
// component + the app's real stylesheet (npm run build first); the API is an in-page stand-in. Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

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
execFileSync('npx', ['esbuild', 'supabase/tests/ui/staff_placement_harness.tsx', '--bundle', '--format=iife', '--platform=browser', `--outfile=${out}`, '--define:import.meta.env={}', '--jsx=automatic', '--log-level=error'], { stdio: 'inherit' });
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

const apiScript = () => {
  const leads = {
    'b0000000-0000-4000-8000-000000000001': [{ id: 'a0000000-0000-4000-8000-000000000001', fullName: 'Lena Lead', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000001' }, { id: 'a0000000-0000-4000-8000-000000000002', fullName: 'Liam Lead', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000001' }],
    'b0000000-0000-4000-8000-000000000002': [{ id: 'a0000000-0000-4000-8000-000000000003', fullName: 'Sam Support', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000002' }]
  };
  window.__bodies = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const p = u.pathname.replace('/api/v1', '');
    if (p === '/users' && method === 'GET') { const items = leads[u.searchParams.get('teamId')] ?? []; return json({ items, total: items.length, page: 1, pageSize: 100 }); }
    const m = p.match(/^\/users\/([^/]+)\/placement$/);
    if (m && method === 'POST') {
      const body = JSON.parse(init.body);
      window.__bodies.push({ id: m[1], body });
      return json({ id: m[1], role: body.role, departmentId: 'c0000000-0000-4000-8000-000000000001', teamId: body.teamId ?? null, managerId: body.teamLeadId ?? null, salesSubRole: body.salesSubRole ?? null, defaultDashboard: null, membersMoved: 0, pendingReportsMoved: 0 });
    }
    // Meta Verifier / Technical Consultant: recorded in the same list, in call order
    const f = p.match(/^\/users\/([^/]+)\/(meta-verifier|technical-consultant)$/);
    if (f && method === 'POST') {
      window.__bodies.push({ id: f[1], flag: f[2], body: JSON.parse(init.body) });
      return json({ id: f[1] });
    }
    return json({ code: 'NOT_FOUND', message: 'Not found' }, 404);
  };
};

const open = async (who, vp = { width: 1280, height: 900 }) => {
  const page = await browser.newPage({ viewport: vp });
  page.on('pageerror', e => console.log('pageerror:', e.message.slice(0, 300)));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div>`);
  await page.evaluate(apiScript);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(v => window.mount(v), who);
  await page.waitForSelector('[data-testid="change-placement-dialog"]');
  return page;
};

try {
  { // demoting a Team Lead
    const page = await open('lead');
    check(await page.locator('[data-testid="placement-save"]').isDisabled(), 'nothing changed yet: Save is disabled');
    await page.locator('[data-testid="placement-role"]').selectOption('TEAM_MEMBER');
    await page.waitForSelector('[data-testid="placement-successor"] option[value="a0000000-0000-4000-8000-000000000002"]', { state: 'attached' });
    const successorOptions = await page.locator('[data-testid="placement-successor"] option').allInnerTexts();
    check(!successorOptions.some(t => /Lena/.test(t)), 'the Team Lead who leaves is not offered as their own successor', successorOptions);
    await page.waitForFunction(() => document.querySelector('[data-testid="placement-lead"]')?.value === 'a0000000-0000-4000-8000-000000000002');
    check(true, 'in a team with one other Team Lead, that Team Lead is chosen as "Reports to"');
    await page.locator('[data-testid="placement-save"]').click();
    await page.waitForSelector('[role="alert"]:has-text("report to now")');
    check(await page.evaluate(() => window.__bodies.length === 0), 'without a successor nothing is sent, and the dialog says why');
    await page.locator('[data-testid="placement-successor"]').selectOption('a0000000-0000-4000-8000-000000000002');
    await page.locator('[data-testid="placement-sales-role"]').selectOption('BUSINESS_ASSOCIATE');
    await page.locator('[data-testid="placement-save"]').click();
    await page.waitForFunction(() => window.__changed === true && window.__closed === true);
    const sent = await page.evaluate(() => window.__bodies[0]);
    check(sent.id === 'a0000000-0000-4000-8000-000000000001' && sent.body.role === 'TEAM_MEMBER' && sent.body.teamId === 'b0000000-0000-4000-8000-000000000001' && sent.body.teamLeadId === 'a0000000-0000-4000-8000-000000000002' && sent.body.successorLeadId === 'a0000000-0000-4000-8000-000000000002' && sent.body.salesSubRole === 'BUSINESS_ASSOCIATE',
      'the request carries the role, team, Team Lead, successor and Sales role', sent);
    await page.waitForSelector('[data-testid="toast-success"]');
    check(true, 'a success toast says what changed');
    await page.close();
  }
  { // a Team Member moved to the Support team, on a phone
    const page = await open('member', { width: 390, height: 844 });
    await page.locator('[data-testid="placement-team"]').selectOption('b0000000-0000-4000-8000-000000000002');
    await page.waitForFunction(() => document.querySelector('[data-testid="placement-lead"]')?.value === 'a0000000-0000-4000-8000-000000000003');
    check(await page.locator('[data-testid="placement-sales-role"]').count() === 0, 'no Sales role outside a Sales team');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'fits a phone screen without sideways scrolling');
    await page.locator('[data-testid="placement-role"]').selectOption('DEPARTMENT_HEAD');
    check(await page.locator('[data-testid="placement-team"]').count() === 0 && await page.locator('[data-testid="placement-lead"]').count() === 0, 'a Department Head has no team and no Team Lead');
    await page.locator('[data-testid="placement-save"]').click();
    await page.waitForFunction(() => window.__bodies.length === 1);
    const sent = await page.evaluate(() => window.__bodies[0].body);
    check(sent.role === 'DEPARTMENT_HEAD' && sent.departmentId === 'c0000000-0000-4000-8000-000000000001' && !sent.teamId && !sent.teamLeadId, 'a Department Head is placed in the department, with no team', sent);
    await page.close();
  }
  { // a Meta Verifier made Team Lead: the dialog says they stop being one, and which dashboard they open
    const page = await open('verifier');
    const roles = await page.locator('[data-testid="placement-role"] option').allInnerTexts();
    check(roles.some(t => /^Meta Verifier/.test(t)) && roles.some(t => /^Technical Consultant/.test(t)), 'Meta Verifier and Technical Consultant can be chosen', roles);
    check(await page.locator('[data-testid="placement-role"]').inputValue() === 'META_VERIFIER' && await page.locator('[data-testid="placement-save"]').isDisabled(),
      'a Meta Verifier starts as Meta Verifier, with nothing to save');
    check(/Now: Meta Verifier/.test(await page.locator('[data-testid="change-placement-dialog"]').innerText()), '"Now" names the Meta Verifier');
    await page.locator('[data-testid="placement-role"]').selectOption('TEAM_HEAD');
    await page.waitForSelector('[data-testid="placement-loses-position"]');
    check(/stops being a Meta Verifier/.test(await page.locator('[data-testid="placement-loses-position"]').innerText()), 'made Team Lead, the dialog warns they stop being a Meta Verifier');
    check(/Support Team Lead Dashboard/.test(await page.locator('[data-testid="placement-dashboard"]').innerText()), 'and shows the dashboard they will open');
    // back to Team Member: only the flag is removed, the placement is not sent again
    await page.locator('[data-testid="placement-role"]').selectOption('TEAM_MEMBER');
    check(/Support Team Member Dashboard/.test(await page.locator('[data-testid="placement-dashboard"]').innerText()), 'as a plain Team Member: the Support Team Member dashboard');
    await page.locator('[data-testid="placement-save"]').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await page.evaluate(() => window.__bodies);
    check(sent.length === 1 && sent[0].flag === 'meta-verifier' && sent[0].body.value === false, 'only the Meta Verifier flag is removed', sent);
    await page.close();
  }
  { // a Sales Team Member made Meta Verifier: only Support teams are offered; placement first, then the flag
    const page = await open('member');
    await page.locator('[data-testid="placement-role"]').selectOption('META_VERIFIER');
    const teamsOffered = await page.locator('[data-testid="placement-team"] option').allInnerTexts();
    check(!teamsOffered.some(t => /sales/i.test(t)) && teamsOffered.some(t => /support/i.test(t)), 'a Meta Verifier is placed only in a Support team', teamsOffered);
    await page.waitForFunction(() => document.querySelector('[data-testid="placement-team"]')?.value === 'b0000000-0000-4000-8000-000000000002');
    check(/Meta Verifier Dashboard/.test(await page.locator('[data-testid="placement-dashboard"]').innerText()), 'the dialog shows the Meta Verifier dashboard');
    await page.waitForFunction(() => document.querySelector('[data-testid="placement-lead"]')?.value === 'a0000000-0000-4000-8000-000000000003');
    await page.locator('[data-testid="placement-save"]').click();
    await page.waitForFunction(() => window.__closed === true);
    const sent = await page.evaluate(() => window.__bodies);
    check(sent.length === 2 && sent[0].body.role === 'TEAM_MEMBER' && sent[0].body.teamId === 'b0000000-0000-4000-8000-000000000002'
          && sent[1].flag === 'meta-verifier' && sent[1].body.value === true, 'moved to Support as a Team Member, then made Meta Verifier', sent);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`=== STAFF PLACEMENT BROWSER CHECKS PASSED (${passed}) ===`);
