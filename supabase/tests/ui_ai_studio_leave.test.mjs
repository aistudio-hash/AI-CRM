// Browser test of AI Studio > Leave Management (migration 20270508000200): the table shows the Team Lead, HR and Department Head statuses side by side,
// the filters go to the API, Approve / Reject act through the leave decision endpoint (a rejection needs a reason). The component is the real one; the API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio leave browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_leave_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const base = (id, name, extra) => ({
  id, employeeId: `e-${id}`, employeeName: name, departmentName: 'AI Studio', leaveType: 'FULL_DAY', startDate: '2027-03-10', endDate: '2027-03-12', halfDayShift: null, days: 3,
  reason: 'Family function', status: 'PENDING_DH_HR', createdAt: '2027-03-01T05:00:00Z', designation: 'Developer', canDecide: true, workflowVersion: 3,
  stages: ['TEAM_LEAD', 'DEPARTMENT_HEAD', 'HR'], currentStage: 'DH_HR',
  stageStatus: { TEAM_LEAD: 'APPROVED', DEPARTMENT_HEAD: 'PENDING', HR: 'APPROVED' },
  teamLead: { name: 'Shreya Lead', at: '2027-03-02T05:00:00Z', note: null }, hr: { name: 'Payal HR', at: '2027-03-02T06:00:00Z', note: 'ok' }, departmentHead: null,
  timeline: [{ stage: 'SUBMITTED', decision: 'SUBMITTED', at: '2027-03-01T05:00:00Z', note: null, by: name, onBehalf: null }], ...extra });
let items;
let calls = [];
const ok = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: u.pathname.replace('/api/v1', ''), query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : undefined });
      if (u.pathname.endsWith('/ai-studio/leave')) return ok(res, { items });
      if (/\/hr\/leave\/[^/]+\/decide$/.test(u.pathname) || u.pathname.includes('/leave/')) return ok(res, items[0]);
      res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: `no fake for ${req.method} ${u.pathname}` } }));
    });
    return;
  }
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const urlBase = `http://127.0.0.1:${srv.address().port}`;
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  items = [
    base('l1', 'Asha Dev'),
    base('l2', 'Ravi Lead', { status: 'APPROVED', canDecide: false, designation: 'Team Lead', stages: ['DEPARTMENT_HEAD', 'HR'], stageStatus: { TEAM_LEAD: 'NOT_REQUIRED', DEPARTMENT_HEAD: 'APPROVED', HR: 'APPROVED' } })
  ];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(urlBase);
  await page.evaluate(() => window.mountLeave());
  await page.getByTestId('leave-row').first().waitFor();
  // 1366x768: every column and button is on screen and only the table could scroll sideways, never the page
  const fit = await page.evaluate(() => {
    const t = document.querySelector('[data-testid="leave-table"]').parentElement;
    const r = (el) => el.getBoundingClientRect();
    const btns = [...document.querySelectorAll('[data-testid="leave-row"]:first-child button')].map(b => ({ w: r(b).width, h: r(b).height, right: r(b).right, left: r(b).left }));
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, table: t.scrollWidth - t.clientWidth, tableRight: r(t).right, rowH: r(document.querySelector('[data-testid="leave-row"]')).height, btns };
  });
  check(fit.page <= 0, 'no sideways scroll on the page at 1366x768', fit);
  check(fit.table <= 0 && fit.btns.length === 3 && fit.btns.every(b => b.right <= fit.tableRight), 'View Details, Approve and Reject are fully inside the table', fit);
  check(new Set(fit.btns.map(b => `${b.w}x${b.h}`)).size === 1, 'the three buttons are the same size', fit.btns);
  check(fit.rowH <= 56, 'compact rows', fit.rowH);
  const head = await page.locator('thead').innerText();
  check(['Employee', 'Leave', 'Dates', 'Team Lead', 'HR', 'Dept Head', 'Final', 'Actions'].every(h => head.includes(h)), 'the columns', head);
  const row1 = await page.getByTestId('leave-row').nth(0).innerText();
  check(/Asha Dev/.test(row1) && /Developer/.test(row1) && /Full day/.test(row1) && /3 days/.test(row1) && /10 Mar – 12 Mar 2027/.test(row1) && !/Super Admin and HR/.test(row1), 'employee, designation, type, days, short dates, a short final status', row1);
  const pills = await page.getByTestId('leave-row').nth(0).locator('td span').allInnerTexts();
  check(pills.filter(p => p === 'Approved').length === 2 && pills.includes('Pending'), 'Team Lead and HR approved, the Department Head step pending (separate statuses)', pills);
  check(await page.getByTestId('leave-row').nth(0).locator('td span[title*="Super Admin and HR"]').count() === 1, 'the long final status is the tooltip');
  const sum = await page.getByTestId('leave-summary').innerText();
  check(/Total Requests\s*2/.test(sum) && /Pending Approval\s*1/.test(sum) && /Approved\s*1/.test(sum) && /Rejected\s*0/.test(sum), 'the summary cards count the requests', sum);
  check(await page.getByTestId('leave-approve').count() === 1, 'Approve / Reject only where the Super Admin can decide');
  await page.getByRole('button', { name: /View Details/ }).first().click();
  const details = await page.getByTestId('leave-details').innerText();
  check(/Family function/.test(details) && /Payal HR/.test(details) && /Shreya Lead/.test(details) && /Pending Super Admin and HR Approval/.test(details), 'View Details drawer: reason, long status and who decided what', details);
  await page.keyboard.press('Escape');
  check(await page.getByTestId('leave-details').count() === 0, 'the drawer closes');
  // filters: name and dates go to the API, the status filters the list here, Clear Filters resets
  await page.getByLabel('Employee').fill('Asha');
  await page.waitForTimeout(300);
  const last = calls.filter(c => c.path === '/ai-studio/leave').pop();
  check(last.query.search === 'Asha', 'the name filter is sent', last);
  await page.getByLabel('From').fill('2027-03-01');
  await page.getByLabel('To').fill('2027-03-31');
  await page.waitForTimeout(300);
  const last2 = calls.filter(c => c.path === '/ai-studio/leave').pop();
  check(last2.query.from === '2027-03-01' && last2.query.to === '2027-03-31', 'the date range is sent', last2);
  await page.getByLabel('Status').selectOption('APPROVED');
  check(await page.getByTestId('leave-row').count() === 1 && /Ravi Lead/.test(await page.getByTestId('leave-row').first().innerText()), 'the status filter narrows the list');
  check(/Total Requests\s*2/.test(await page.getByTestId('leave-summary').innerText()), 'the cards still count every request');
  await page.getByRole('button', { name: 'Clear Filters' }).click();
  check(await page.getByLabel('Employee').inputValue() === '' && await page.getByLabel('Status').inputValue() === '', 'Clear Filters resets the filters');
  await page.getByTestId('leave-row').first().waitFor();
  await page.getByRole('button', { name: /Pending Approval/ }).click();
  check(await page.getByLabel('Status').inputValue() === 'PENDING' && await page.getByTestId('leave-row').count() === 1, 'a summary card filters by its status');
  await page.getByRole('button', { name: 'Clear Filters' }).click();
  // tablet and phone: cards, nothing cut off
  for (const [w, h] of [[820, 1100], [390, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.getByTestId('leave-cards').waitFor();
    const m = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth, over: [...document.querySelectorAll('[data-testid="leave-cards"] button')].filter(b => b.getBoundingClientRect().right > innerWidth).length }));
    check(m.page <= 0 && m.over === 0, `cards at ${w}px: no sideways scroll, buttons visible`, m);
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('leave-table').waitFor();
  // approve, reject
  calls = [];
  await page.getByTestId('leave-approve').click();
  await page.waitForTimeout(300);
  const dec = calls.find(c => c.method === 'POST');
  check(dec && /l1/.test(dec.path) && dec.body.decision === 'APPROVE', 'Approve decides the request', dec);
  await page.getByTestId('leave-reject').click();
  check(await page.getByRole('button', { name: 'Reject', exact: true }).last().isDisabled(), 'a rejection needs a reason (in the Reject drawer)');
  await page.getByLabel(/Reason for rejecting/).fill('Release week');
  calls = [];
  await page.getByRole('button', { name: 'Reject', exact: true }).last().click();
  await page.waitForTimeout(300);
  const rej = calls.find(c => c.method === 'POST');
  check(rej && rej.body.decision === 'REJECT' && rej.body.note === 'Release week', 'Reject sends the reason', rej);
  check(errors.length === 0, 'no page errors', errors);
  await ctx.close();
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== AI STUDIO LEAVE BROWSER TESTS PASSED (${passed}) ===`);
