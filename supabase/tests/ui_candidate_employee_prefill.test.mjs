// Browser test of "Add Team Member from a selected candidate": the candidate's screen asks for the Employee Requests form, which starts from the
// application (name, e-mail, phone, joining date, department) and shows a banner; HR checks and completes the rest; what is sent is the ordinary
// employee request. Also: Clear, a refused read shows its message with the form left empty, and a request made before the form is on screen waits for it.
// Real React component + the app's real stylesheet (npm run build first); the API is an in-page stand-in that follows the real contract.
// Skipped, loudly, when Playwright, Chromium or dist/ are missing.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the candidate prefill browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the candidate prefill browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const stubs = path.resolve('supabase/tests/ui/hr_designations_stubs.ts');
const supa = path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts');
const work = mkdtempSync(path.join(tmpdir(), 'cpf-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/candidate_prefill_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /\/context\/(AuthContext|DepartmentContext)$/ }, () => ({ path: stubs }));
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: supa }));
  } }]
});
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

const HR = '22222222-2222-4222-8222-222222222222';
// 30 days ahead, whatever today is: the form accepts a joining date up to a year ahead, so a fixed date would go stale
const JOIN = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
const apiScript = ({ hrDbId, join }) => {
  const U = { wabastore: '11111111-1111-4111-8111-111111111111', hr: hrDbId, accounts: '33333333-3333-4333-8333-333333333333' };
  const dep = (id, name) => ({ id, dbId: U[id], name, description: '', category: 'x', facetOf: null, facetDivision: null });
  window.__departments = [dep('wabastore', 'Wabastore'), dep('hr', 'HR Department'), dep('accounts', 'Accounts')];
  window.__profile = { id: 'hr1', fullName: 'Hema HR', email: 'hr@x.example', role: 'TEAM_MEMBER', status: 'ACTIVE', departmentId: hrDbId, teamId: null, department: null, team: null };
  window.__posts = [];
  window.__reads = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  const GOOD = '11111111-1111-4111-8111-aaaaaaaaaaaa';
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const p = u.pathname.replace('/api/v1', '');
    const m = p.match(/^\/hr\/recruitment\/careers\/applications\/([^/]+)\/employee-prefill$/);
    if (m && method === 'GET') {
      window.__reads.push(m[1]);
      if (m[1] === GOOD) return json({ applicationId: GOOD, stage: 'SELECTED', fullName: 'Riya Candidate', email: 'riya.candidate@example.com', contactNumber: '98476 50355', designation: 'Telecaller', departmentId: hrDbId, department: 'HR Department', joiningDate: join, offerStatus: 'ACCEPTED' });
      return json({ code: 'VALIDATION_ERROR', message: 'Only a selected candidate can be added as a team member.' }, 422);
    }
    if (p === '/employee-requests' && method === 'POST') { const body = JSON.parse(init.body); window.__posts.push(body); return json({ id: 'r1', status: 'PENDING', requestedRole: body.role, requestedDepartmentId: body.departmentId ?? null, fullName: body.fullName, email: body.email }, 201); }
    if (p === '/teams') return json([]);
    return json([]);
  };
};
const GOOD = '11111111-1111-4111-8111-aaaaaaaaaaaa';
const open = async (mountFirst = true) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><div id="root"></div></body></html>');
  await page.evaluate(apiScript, { hrDbId: HR, join: JOIN });
  await page.addScriptTag({ content: bundle });
  if (mountFirst) { await page.evaluate(() => window.mountRequest()); await page.waitForSelector('form[aria-label="Employee request"]'); }
  return page;
};
const NAME = 'label:has-text("Full name") input';
const CONTACT = 'label:has-text("Contact number") input';
const EMERGENCY = 'label:has-text("Emergency contact") input';

{
  const page = await open();
  check(await page.inputValue(NAME) === '' && !(await page.isVisible('[data-testid="employee-prefill-banner"]')), 'the form opens empty, with no banner, when nothing was asked for');
  await page.evaluate((id) => window.requestFromCandidate(id), GOOD);
  await page.waitForSelector('[data-testid="employee-prefill-banner"]');
  check(await page.inputValue(NAME) === 'Riya Candidate', 'the candidate\'s name fills the form');
  check(await page.inputValue('input[type="email"]') === 'riya.candidate@example.com', 'and their e-mail');
  check(await page.inputValue(CONTACT) === '9847650355', 'and their phone, without spaces');
  const dates = await page.$$('input[type="date"]');
  check(await dates[0].inputValue() === JOIN, 'and the joining date of their offer');
  check(await dates[1].inputValue() === '', 'the birth date, which an application does not hold, stays empty for HR');
  const banner = await page.innerText('[data-testid="employee-prefill-banner"]');
  check(/Riya Candidate/.test(banner) && /selected as Telecaller/.test(banner) && /HR Department/.test(banner) && /Check every field/.test(banner), 'the banner names the candidate, the position and says to check every field', banner);
  check((await page.$eval('select[required]', s => s.value)) === HR, 'the department of the position is selected');
  // HR completes the rest and sends: it is the ordinary employee request
  await dates[1].fill('1995-05-05');
  await page.selectOption('select:has(option:text("A+"))', 'B+');
  await page.fill(EMERGENCY, '+91 98765 43211');
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => window.__posts.length === 1, null, { timeout: 5000 }).catch(async () => { console.error('form state:', await page.evaluate(() => ({ alert: document.querySelector('[role=alert]')?.textContent }))); });
  const sent = await page.evaluate(() => window.__posts[0]);
  check(sent && sent.fullName === 'Riya Candidate' && sent.email === 'riya.candidate@example.com' && sent.details.joiningDate === JOIN && sent.details.contactNumber === '+919847650355' && sent.departmentId === HR && sent.role === 'TEAM_MEMBER',
    'what is sent is the ordinary employee request, with the candidate\'s details', sent);
  check(await page.evaluate(() => window.__reads.length) === 1, 'the candidate was read once (not on every key press)');
  // the form clears when the answer arrives, a moment after the request is recorded: wait for it instead of reading it at once (slower machines)
  await page.waitForFunction(() => !document.querySelector('[data-testid="employee-prefill-banner"]'), null, { timeout: 5000 });
  check(await page.inputValue(NAME) === '' && !(await page.isVisible('[data-testid="employee-prefill-banner"]')), 'after sending, the form and the banner are cleared');
  await page.close();
}
{
  const page = await open();
  await page.evaluate((id) => window.requestFromCandidate(id), GOOD);
  await page.waitForSelector('[data-testid="employee-prefill-banner"]');
  await page.click('[data-testid="employee-prefill-clear"]');
  check(await page.inputValue(NAME) === '' && await page.inputValue('input[type="email"]') === '' && !(await page.isVisible('[data-testid="employee-prefill-banner"]')), 'Clear empties the form and removes the banner');
  await page.close();
}
{
  const page = await open();
  await page.evaluate(() => window.requestFromCandidate('22222222-2222-4222-8222-bbbbbbbbbbbb'));
  await page.waitForSelector('[data-testid="employee-prefill-error"]');
  check(/Only a selected candidate/.test(await page.innerText('[data-testid="employee-prefill-error"]')), 'when the application cannot be read, HR sees the reason');
  check(await page.inputValue(NAME) === '' && !(await page.isVisible('[data-testid="employee-prefill-banner"]')), 'and the form stays empty, with no banner');
  await page.close();
}
{
  // the request is made before the Employee Requests page is on screen (the HR dashboard switches tab first): it waits and is used once
  const page = await open(false);
  await page.evaluate((id) => window.requestFromCandidate(id), GOOD);
  await page.evaluate(() => window.mountRequest());
  await page.waitForSelector('[data-testid="employee-prefill-banner"]');
  check(await page.inputValue(NAME) === 'Riya Candidate', 'a request made before the form is on screen waits for it');
  check(await page.evaluate(() => window.__reads.length) === 1, 'and is read once');
  await page.close();
}
await browser.close();
console.log(`=== ${passed} checks passed ===\n=== CANDIDATE EMPLOYEE PREFILL BROWSER TESTS PASSED ===`);
