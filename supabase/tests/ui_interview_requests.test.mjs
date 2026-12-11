// Browser test of the CRM side of "interview times, back and forth": the waiting proposals at the top of Interview Management, and what HR can do with each
// (accept with a place, suggest another time, decline with a reason, withdraw their own), plus HR proposing a time from a candidate's profile.
// Real React components + the app's real stylesheet (npm run build first); the API is an in-page stand-in that follows the real contract.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the interview requests browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the interview requests browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const stubs = path.resolve('supabase/tests/ui/hr_designations_stubs.ts');
const supa = path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts');
const work = mkdtempSync(path.join(tmpdir(), 'ir-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/interview_requests_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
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

// Times are relative to today so the test never goes stale
const at = days => { const d = new Date(Date.now() + days * 86400e3); d.setUTCHours(6, 0, 0, 0); return d.toISOString(); };
const localInput = days => { const d = new Date(at(days)); const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };

const apiScript = ({ mode, times }) => {
  window.__posts = [];
  window.__profile = { id: 'hr1', fullName: 'Hema HR', email: 'hr@x.example', role: 'TEAM_MEMBER', status: 'ACTIVE', departmentId: null, teamId: null, department: null, team: null };
  window.__departments = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  const base = { applicationId: 'app-1', round: 'HR', location: null, mode: null, reason: null, respondedAt: null, interviewId: null, createdAt: times[0], status: 'PENDING' };
  let items = mode === 'empty' ? [] : [
    { ...base, id: 'p-cand', side: 'CANDIDATE', startsAt: times[1], note: 'After my exam please', awaiting: 'HR', candidate: 'Riya Candidate', vacancy: 'Telecaller' },
    { ...base, id: 'p-hr', applicationId: 'app-2', side: 'HR', startsAt: times[2], round: 'HR', location: 'Office', note: null, awaiting: 'CANDIDATE', candidate: 'Omar Candidate', vacancy: 'Sales Executive' }
  ];
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const p = u.pathname.replace('/api/v1', '');
    if (p === '/recruiter/interviews') return json({ items: [] });
    if (p === '/recruiter/interview-requests') { if (mode === 'error') return json({ code: 'INTERNAL', message: 'The interview times could not be loaded.' }, 500); return json({ items }); }
    let m = p.match(/^\/recruiter\/interview-proposals\/([^/]+)\/reply$/);
    if (m && method === 'POST') {
      const body = JSON.parse(init.body); window.__posts.push({ id: m[1], body });
      if (body.action === 'DECLINE' && (body.note || '').length < 3) return json({ code: 'VALIDATION_ERROR', message: 'Write why.' }, 422);
      if (body.action === 'COUNTER' && mode === 'refuse') return json({ code: 'VALIDATION_ERROR', message: 'Interviews run Monday to Saturday between 10:00 and 18:00 India time.' }, 422);
      items = items.filter(i => i.id !== m[1]);
      return json({ ...base, id: m[1] });
    }
    m = p.match(/^\/recruiter\/applications\/([^/]+)\/interview-proposals$/);
    if (m && method === 'POST') { window.__posts.push({ app: m[1], body: JSON.parse(init.body) }); return json({ ...base, id: 'p-new' }); }
    return json([]);
  };
};
const open = async (mode, mount = 'mountInterviews') => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><div id="root"></div></body></html>');
  await page.evaluate(apiScript, { mode, times: [at(0), at(5), at(6)] });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(m => window[m](), mount);
  return page;
};
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 });
const REQ = '[data-testid="interview-requests"]';

{
  const page = await open('list');
  await page.waitForSelector(REQ);
  const text = await page.innerText(REQ);
  check(/Interview requests \(2\)/.test(text) && /Riya Candidate/.test(text) && /Omar Candidate/.test(text), 'both waiting times are listed with the candidate names');
  check(/Proposed by the candidate/.test(text) && /After my exam please/.test(text) && /Waiting for you to answer/.test(text), 'the candidate\'s proposal shows its note and says HR must answer');
  check(/Proposed by HR/.test(text) && /Waiting for the candidate to answer/.test(text), 'HR\'s own proposal says it waits for the candidate');
  const rows = await page.$$eval(`${REQ} li`, ls => ls.map(l => [...l.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => t !== l.querySelector('button')?.textContent.trim())));
  check(JSON.stringify(rows[0]) === JSON.stringify(['Accept', 'Suggest another time', 'Decline']), 'for the candidate\'s proposal HR can accept, suggest another time or decline', rows[0]);
  check(JSON.stringify(rows[1]) === JSON.stringify(['Withdraw']), 'for HR\'s own proposal HR can only withdraw', rows[1]);
  // Accept needs the place
  await page.click(`${REQ} li:first-child >> text=Accept`);
  await page.waitForSelector('form[aria-label="Accept this time"]');
  await page.fill('form[aria-label="Accept this time"] input[placeholder]', '');
  await page.click('form[aria-label="Accept this time"] button[type="submit"]');
  check(await page.evaluate(() => window.__posts.length) === 0, 'accepting without a place sends nothing');
  await page.fill('form[aria-label="Accept this time"] input[placeholder]', 'Office, 2nd floor');
  await page.click('form[aria-label="Accept this time"] button[type="submit"]');
  await wait(page, () => window.__posts.length === 1);
  const sent = await page.evaluate(() => window.__posts[0]);
  check(sent.id === 'p-cand' && sent.body.action === 'ACCEPT' && sent.body.location === 'Office, 2nd floor' && sent.body.round === 'HR', 'accepting sends the answer with the place and round', sent);
  await wait(page, () => !/Riya Candidate/.test(document.querySelector('[data-testid="interview-requests"]')?.textContent ?? ''));
  check(await page.evaluate(() => window.__changed) >= 1, 'the dashboard is told something changed');
  check(/Interview requests \(1\)/.test(await page.innerText(REQ)) && !/Riya Candidate/.test(await page.innerText(REQ)), 'the answered request leaves the list');
  // withdraw
  await page.click(`${REQ} >> text=Withdraw`);
  await page.waitForSelector('form[aria-label="Withdraw this time"]');
  await page.click('form[aria-label="Withdraw this time"] button[type="submit"]');
  await wait(page, () => window.__posts.length === 2);
  check((await page.evaluate(() => window.__posts[1])).body.action === 'WITHDRAW', 'withdrawing sends WITHDRAW');
  await wait(page, () => !!document.querySelector('[data-testid="interview-requests-empty"]'));
  check(/No interview times waiting/.test(await page.innerText('[data-testid="interview-requests-empty"]')), 'with none left the page says so');
  await page.close();
}
{
  const page = await open('list');
  await page.waitForSelector(REQ);
  await page.click(`${REQ} li:first-child >> text=Suggest another time`);
  await page.waitForSelector('form[aria-label="Suggest another time"]');
  await page.fill('form[aria-label="Suggest another time"] input[type="datetime-local"]', localInput(7));
  await page.fill('form[aria-label="Suggest another time"] textarea', 'Mornings suit us better');
  await page.click('form[aria-label="Suggest another time"] button[type="submit"]');
  await wait(page, () => window.__posts.length === 1);
  const b = (await page.evaluate(() => window.__posts[0])).body;
  check(b.action === 'COUNTER' && /^\d{4}-\d\d-\d\dT.*Z$/.test(b.startsAt) && b.note === 'Mornings suit us better', 'suggesting another time sends the new time as an ISO instant and the note', b);
  await page.close();
}
{
  const page = await open('list');
  await page.waitForSelector(REQ);
  await page.click(`${REQ} li:first-child >> text=Decline`);
  await page.waitForSelector('form[aria-label="Decline this time"]');
  await page.fill('form[aria-label="Decline this time"] textarea', 'ab');
  await page.click('form[aria-label="Decline this time"] button[type="submit"]');
  await page.waitForSelector('form[aria-label="Decline this time"] [role="alert"]');
  check(await page.evaluate(() => window.__posts.length) === 0, 'a decline reason shorter than 3 characters is refused before sending');
  await page.fill('form[aria-label="Decline this time"] textarea', 'We have no one free that day');
  await page.click('form[aria-label="Decline this time"] button[type="submit"]');
  await wait(page, () => window.__posts.length === 1);
  check((await page.evaluate(() => window.__posts[0])).body.note === 'We have no one free that day', 'a decline with a reason is sent');
  await page.close();
}
{
  // the server's refusal is shown in the form and the form stays open
  const page = await open('refuse');
  await page.waitForSelector(REQ);
  await page.click(`${REQ} li:first-child >> text=Suggest another time`);
  await page.fill('form[aria-label="Suggest another time"] input[type="datetime-local"]', localInput(7));
  await page.click('form[aria-label="Suggest another time"] button[type="submit"]');
  await page.waitForSelector('form[aria-label="Suggest another time"] [role="alert"]');
  check(/Monday to Saturday/.test(await page.innerText('form[aria-label="Suggest another time"] [role="alert"]')), 'a refused time shows the server\'s reason');
  check(await page.isVisible('form[aria-label="Suggest another time"]'), 'and the form stays open');
  await page.close();
}
{
  const page = await open('empty');
  await page.waitForSelector('[data-testid="interview-requests-empty"]');
  check(/No interview times waiting/.test(await page.innerText('[data-testid="interview-requests-empty"]')), 'with nothing waiting the page says so');
  await page.close();
}
{
  const page = await open('error');
  await page.waitForSelector(`${REQ} [role="alert"]`);
  check(/could not be loaded/.test(await page.innerText(`${REQ} [role="alert"]`)), 'a failed load shows its message');
  await page.close();
}
{
  // HR proposes a time from a candidate's profile
  const page = await open('list', 'mountPropose');
  await page.waitForSelector('form[aria-label="Propose an interview time"]');
  const F = 'form[aria-label="Propose an interview time"]';
  await page.click(`${F} button[type="submit"]`);
  check(await page.evaluate(() => window.__posts.length) === 0, 'proposing without a time and place sends nothing');
  await page.fill(`${F} input[type="datetime-local"]`, localInput(8));
  await page.fill(`${F} input[placeholder]`, 'Google Meet link');
  await page.click(`${F} button[type="submit"]`);
  await wait(page, () => window.__posts.length === 1);
  const s = await page.evaluate(() => window.__posts[0]);
  check(s.app === 'app-9' && s.body.round === 'HR' && s.body.location === 'Google Meet link' && /Z$/.test(s.body.startsAt), 'HR\'s proposal goes to the candidate\'s application with round, time and place', s);
  await wait(page, () => window.__done === true);
  check(true, 'the form reports it is done');
  await page.close();
}
await browser.close();
console.log(`=== ${passed} checks passed ===\n=== INTERVIEW REQUESTS BROWSER TESTS PASSED ===`);
