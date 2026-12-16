// Browser test of HR's Talent Pool page: the members (interests and hobbies shown, no phone or e-mail), the search, paging, opening a resume, and the
// empty and error states. Real React component + the app's real stylesheet (npm run build first); the API is an in-page stand-in that follows the
// real contract. Skipped, loudly, when Playwright, Chromium or dist/ are missing.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the talent pool browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the talent pool browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const stubs = path.resolve('supabase/tests/ui/hr_designations_stubs.ts');
const supa = path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts');
const work = mkdtempSync(path.join(tmpdir(), 'tp-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/talent_pool_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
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


const member = (i, over = {}) => ({ id: `m${i}`, name: `Candidate ${i}`, city: 'Navi Mumbai', education: 'Graduate, B.Com', experience: 'Fresher', skills: 'Canva, Excel',
  interests: 'graphic design', hobbies: 'cricket', jobType: 'FULL_TIME', kinds: [], joinedAt: '2026-12-10T10:00:00Z', resumeId: i === 1 ? 'f1' : null, alerts: i === 1 ? 2 : 0, ...over });
const apiScript = ({ mode }) => {
  window.__gets = []; window.__opened = [];
  window.__profile = { id: 'hr1', fullName: 'Hema HR', email: 'hr@x.example', role: 'TEAM_MEMBER', status: 'ACTIVE', departmentId: null, teamId: null, department: null, team: null };
  window.__departments = [];
  window.open = (u) => { window.__opened.push(u); return null; };
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url) => {
    const u = new URL(url, 'http://localhost');
    const p = u.pathname.replace('/api/v1', '');
    if (p === '/recruiter/talent-pool') {
      window.__gets.push(u.search);
      if (mode === 'error') return json({ code: 'FORBIDDEN', message: 'Recruitment is for HR Recruiters and HR Assistants.' }, 403);
      const q = u.searchParams.get('q') || '';
      const pageNo = Number(u.searchParams.get('page') || '1');
      if (mode === 'empty' || q === 'nobody') return json({ items: [], total: 0, page: pageNo });
      const all = window.__members;
      const base = q ? all.filter((m) => JSON.stringify(m).toLowerCase().includes(q.toLowerCase())) : all;
      const kind = u.searchParams.get('kind') || '';
      const hit = !kind ? base : kind === 'NONE' ? base.filter((m) => (m.kinds || []).length === 0) : base.filter((m) => (m.kinds || []).includes(kind));
      const kindCounts = { NONE: base.filter((m) => (m.kinds || []).length === 0).length };
      for (const k of ['SALES', 'MARKETING', 'TECH', 'SUPPORT', 'DESIGN', 'ACCOUNTS', 'HR', 'OTHER']) kindCounts[k] = base.filter((m) => (m.kinds || []).includes(k)).length;
      // mode 'old': a database that has not run the kinds migration answers with neither kinds nor counts
      if (mode === 'old') return json({ items: hit.slice((pageNo - 1) * 20, pageNo * 20).map(({ kinds, ...rest }) => rest), total: hit.length, page: pageNo });
      return json({ items: hit.slice((pageNo - 1) * 20, pageNo * 20), total: hit.length, page: pageNo, kindCounts });
    }
    if (p === '/recruiter/talent-pool/resumes/f1/url') return json({ url: 'https://storage.example/signed/f1.pdf' });
    return json([]);
  };
};
const open = async (mode, members) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><div id="root"></div></body></html>');
  await page.evaluate((m) => { window.__members = m; }, members);
  await page.evaluate(apiScript, { mode });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mountTalent());
  return page;
};
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 });
const MEMBERS = [member(1, { kinds: ['SALES', 'TECH'] }), member(2, { name: 'Ravi Kumar', skills: 'Tally', interests: 'accounts', hobbies: 'chess', jobType: 'ANY' })];

{
  const page = await open('list', MEMBERS);
  await page.waitForSelector('[data-testid="talent-total"]');
  const text = await page.innerText('body');
  check(/2 candidates in the pool/.test(text) && /Candidate 1/.test(text) && /Ravi Kumar/.test(text), 'the members are listed with the total');
  check(/graphic design/.test(text) && /cricket/.test(text) && /Interests/.test(text) && /Hobbies/.test(text), 'interests and hobbies are shown');
  check(!/@/.test(text) && !/\+91|\d{10}/.test(text), 'no e-mail or phone number appears in the list');
  check(/2 new-role e-mails sent/.test(text) && /No resume yet/.test(text), 'the alerts sent and the missing resume are shown');
  await page.click('text=Open resume');
  await wait(page, () => window.__opened.length === 1);
  check((await page.evaluate(() => window.__opened[0])) === 'https://storage.example/signed/f1.pdf', 'Open resume opens the short-lived link from the server');
  await page.fill('#tp-search', 'chess');
  await page.click('button[type=submit]');
  await wait(page, () => /1 candidate in the pool/.test(document.body.innerText));
  check((await page.evaluate(() => window.__gets.at(-1))).includes('q=chess') && /Ravi Kumar/.test(await page.innerText('body')) && !/Candidate 1/.test(await page.innerText('body')), 'the search goes to the server and narrows the list');
  await page.click('text=Clear');
  await wait(page, () => /2 candidates in the pool/.test(document.body.innerText));
  check(true, 'Clear shows everyone again');
  await page.fill('#tp-search', 'nobody');
  await page.click('button[type=submit]');
  await wait(page, () => /Nobody in the pool matches that search/.test(document.body.innerText));
  check(true, 'a search with no result says so');
  await page.close();
}
{
  // kinds of work: filter buttons with counts, each member's kinds, the filter goes to the server
  const page = await open('list', MEMBERS);
  await page.waitForSelector('[data-testid="talent-kinds"]');
  const bar = await page.innerText('[data-testid="talent-kinds"]');
  check(/Sales \(1\)/.test(bar) && /Tech \(1\)/.test(bar) && /Design \(0\)/.test(bar) && /Not chosen \(1\)/.test(bar) && /^All/.test(bar), 'the filter buttons show how many members each kind has');
  const kinds = await page.locator('[data-testid="talent-member-kinds"]').allInnerTexts();
  check(kinds.length === 2 && kinds[0] === 'Sales, Tech' && kinds[1] === 'Not chosen', 'each member shows the kinds chosen, or Not chosen');
  await page.click('[data-kind="SALES"]');
  await wait(page, () => /1 candidate in the pool/.test(document.body.innerText));
  check((await page.evaluate(() => window.__gets.at(-1))).includes('kind=SALES') && /Candidate 1/.test(await page.innerText('body')) && !/Ravi Kumar/.test(await page.innerText('body')), 'choosing Sales asks the server for Sales and narrows the list');
  check((await page.getAttribute('[data-kind="SALES"]', 'aria-pressed')) === 'true' && (await page.getAttribute('[data-kind="ALL"]', 'aria-pressed')) === 'false', 'the chosen button is marked pressed');
  await page.click('[data-kind="NONE"]');
  await wait(page, () => /Ravi Kumar/.test(document.body.innerText) && !/Candidate 1/.test(document.body.innerText));
  check((await page.evaluate(() => window.__gets.at(-1))).includes('kind=NONE'), 'Not chosen shows the members who chose nothing');
  await page.click('[data-kind="DESIGN"]');
  await wait(page, () => /Nobody in the pool chose that kind of work/.test(document.body.innerText));
  check(/Try another kind of work/.test(await page.innerText('body')), 'a kind nobody chose says so and offers a way out');
  await page.click('[data-kind="ALL"]');
  await wait(page, () => /2 candidates in the pool/.test(document.body.innerText));
  check(!(await page.evaluate(() => window.__gets.at(-1))).includes('kind='), 'All asks for everyone again');
  await page.close();
}
{
  // a database without the kinds migration: no filter buttons and no Kind of work line, the list works as before
  const page = await open('old', MEMBERS);
  await page.waitForSelector('[data-testid="talent-total"]');
  const text = await page.innerText('body');
  check((await page.locator('[data-testid="talent-kinds"]').count()) === 0 && !/Kind of work/.test(text) && /2 candidates in the pool/.test(text), 'before the migration there are no kind buttons and the list still works');
  await page.close();
}
{
  const page = await open('list', Array.from({ length: 25 }, (_, i) => member(i + 1)));
  await page.waitForSelector('[data-testid="talent-total"]');
  check(/Page 1 of 2/.test(await page.innerText('body')) && (await page.locator('li').count()) === 20, 'a long pool comes in pages of 20');
  await page.click('text=Next');
  // the page number changes at once; wait for page 2's members to arrive
  await wait(page, () => /Page 2 of 2/.test(document.body.innerText) && document.querySelectorAll('li').length === 5);
  check((await page.locator('li').count()) === 5 && (await page.evaluate(() => window.__gets.at(-1))).includes('page=2'), 'Next asks the server for page 2');
  await page.close();
}
{
  const page = await open('empty', []);
  await page.waitForFunction(() => /The talent pool is empty/.test(document.body.innerText), null, { timeout: 5000 });
  check(true, 'an empty pool says so');
  await page.close();
}
{
  const page = await open('error', []);
  await page.waitForSelector('[role="alert"]');
  check(/HR Recruiters and HR Assistants/.test(await page.innerText('[role="alert"]')), 'a refusal shows its message');
  await page.close();
}
await browser.close();
console.log(`=== ${passed} checks passed ===\n=== TALENT POOL BROWSER TESTS PASSED ===`);
