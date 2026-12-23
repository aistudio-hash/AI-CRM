// Browser test of HR's Partner Requests page: the list with a number to tap, the status filter and search, recording a call, and the empty, refused and
// failed-save states. Real React component + the app's real stylesheet (npm run build first); the API is an in-page stand-in that follows the real
// contract. Skipped, loudly, when Playwright, Chromium or dist/ are missing.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the partner requests browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the partner requests browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const stubs = path.resolve('supabase/tests/ui/hr_designations_stubs.ts');
const supa = path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts');
const work = mkdtempSync(path.join(tmpdir(), 'pr-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/partner_requests_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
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


const apiScript = ({ mode }) => {
  window.__gets = []; window.__patches = [];
  window.__profile = { id: 'hr1', fullName: 'Hema HR', email: 'hr@x.example', role: 'TEAM_MEMBER', status: 'ACTIVE', departmentId: null, teamId: null, department: null, team: null };
  window.__departments = [];
  const row = (id, over) => ({ id, name: 'Asha Patil', mobile: '9876543210', email: 'asha@x.example', city: 'Pune', who: 'AGENCY', way: 'REFER', status: 'NEW', note: '', createdAt: '2026-12-23T06:00:00Z', handledAt: null, handledBy: null, ...over });
  window.__rows = [row('p1', {}), row('p2', { name: 'Ravi Kumar', mobile: '9123456780', email: null, city: '', who: null, way: null, status: 'CALLED', note: 'Call on Monday', handledAt: '2026-12-22T06:00:00Z', handledBy: 'Hema HR' })];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const p = u.pathname.replace('/api/v1', '');
    if (p === '/recruiter/partner-requests') {
      window.__gets.push(u.search);
      if (mode === 'refused') return json({ code: 'FORBIDDEN', message: 'Partner requests are for the HR team.' }, 403);
      const rows = mode === 'empty' ? [] : window.__rows.filter((r) => JSON.stringify(r).toLowerCase().includes((u.searchParams.get('q') || '').toLowerCase()));
      const st = u.searchParams.get('status') || '';
      const counts = { NEW: 0, CALLED: 0, AGREED: 0, CLOSED: 0 };
      for (const r of rows) counts[r.status]++;
      const items = rows.filter((r) => !st || r.status === st);
      return json({ items, total: items.length, page: 1, counts });
    }
    if (p.startsWith('/recruiter/partner-requests/') && init.method === 'PATCH') {
      const body = JSON.parse(init.body);
      window.__patches.push({ id: p.split('/').pop(), ...body });
      if (mode === 'conflict') return json({ code: 'CONFLICT', message: 'This person has sent a newer request. Use that one.' }, 409);
      const r = window.__rows.find((x) => x.id === p.split('/').pop());
      Object.assign(r, body, { handledAt: '2026-12-23T07:00:00Z', handledBy: 'Hema HR' });
      return json(r);
    }
    return json([]);
  };
};
const open = async (mode, width = 1280) => {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><div id="root"></div></body></html>');
  await page.evaluate(apiScript, { mode });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mountPartners());
  return page;
};
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 });
{
  const page = await open('list');
  await page.waitForSelector('text=Asha Patil');
  const text = await page.innerText('body');
  check(/Agency or freelancer/.test(text) && /Refer businesses/.test(text) && /Pune/.test(text) && /Ravi Kumar/.test(text) && /City not given/.test(text), 'each request shows who they are, the city and what they want');
  check((await page.getAttribute('a[href^="tel:"]', 'href')) === 'tel:+919876543210', 'the mobile number can be tapped to call');
  check(/All \(2\)/.test(text) && /New \(1\)/.test(text) && /Called \(1\)/.test(text) && /Not going ahead \(0\)/.test(text), 'the status buttons show how many there are');
  const card = page.locator('li', { hasText: 'Asha Patil' });
  check(await card.getByRole('button', { name: 'Save' }).isDisabled(), 'Save waits until something changed');
  await card.getByLabel('Status').selectOption('CALLED');
  check(/Saving e-mails the partner/.test(await card.innerText()), 'before saving a new status HR is told the partner gets an e-mail');
  await card.getByLabel('Note').fill('Wants the terms by e-mail');
  await card.getByRole('button', { name: 'Save' }).click();
  await wait(page, () => /Called \(2\)/.test(document.body.innerText));
  check(JSON.stringify(await page.evaluate(() => window.__patches)) === JSON.stringify([{ id: 'p1', status: 'CALLED', note: 'Wants the terms by e-mail' }]), 'the call and the note are saved once');
  check(/by Hema HR/.test(await card.innerText()), 'the card says who changed it');
  await page.click('[data-status="AGREED"]');
  await wait(page, () => /No partner request matches/.test(document.body.innerText));
  check((await page.evaluate(() => window.__gets.at(-1))).includes('status=AGREED'), 'the status filter goes to the server, and an empty answer says so');
  await page.click('[data-status="ALL"]');
  await page.fill('#pr-search', 'ravi');
  await page.click('button[type=submit]');
  await wait(page, () => /Ravi Kumar/.test(document.body.innerText) && !/Asha Patil/.test(document.body.innerText));
  check(true, 'the search narrows the list');
  await page.close();
}
{
  const page = await open('conflict');
  const card = page.locator('li', { hasText: 'Asha Patil' });
  await card.getByLabel('Note').fill('Typed text');
  await card.getByRole('button', { name: 'Save' }).click();
  await page.waitForSelector('text=newer request');
  check((await card.getByLabel('Note').inputValue()) === 'Typed text', 'a refused save shows why and keeps what was typed');
  await page.close();
}
{
  const page = await open('empty');
  await page.waitForSelector('text=No partner requests yet');
  check(true, 'an empty list explains where requests come from');
  await page.close();
}
{
  const page = await open('refused');
  await page.waitForSelector('text=Partner requests are for the HR team');
  check(true, 'a refusal shows the server\'s message');
  await page.close();
}
{
  const page = await open('list', 360);
  await page.waitForSelector('text=Asha Patil');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'a phone screen does not scroll sideways');
  await page.close();
}
await browser.close();
console.log(`=== ${passed} PARTNER REQUESTS BROWSER CHECKS PASSED ===`);
