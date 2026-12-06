// Browser test of the daily report in AI Studio, Phase 7c (20270414002100): the person's ticket updates of the day join the report by
// themselves. With no task picked the form still fetches them, shows them, lists them in the confirmation and sends their identifiers
// as the entries shown; a developer reads each update's reference, status and note; any other reader only the counts; an answer from
// before the migration (no "ticketUpdatesOnDate", no "tickets") is drawn as before. The API is a fake: what a reader gets is decided by the
// database (supabase/tests/ai_studio_report_tickets_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio report tickets browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_report_tickets_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ENTRIES = [
  { id: id(11), at: '2026-11-26T04:30:00Z', reference: 'BUG-2026-00012', note: 'Found the rounding step that drops the discount.', statusFrom: 'PENDING', statusTo: 'IN_PROGRESS', progress: 30 },
  { id: id(12), at: '2026-11-26T06:30:00Z', reference: 'BUG-2026-00012', note: 'Fixed the total and added a test.', statusFrom: 'IN_PROGRESS', statusTo: 'TESTING', progress: 90 },
  { id: id(13), at: '2026-11-26T08:30:00Z', reference: 'BUG-2026-00015', note: 'Reproduced with 101 rows.', statusFrom: 'IN_PROGRESS', statusTo: 'IN_PROGRESS', progress: 20 }
];
const TICKETS = { updates: 3, tickets: 2, visible: true, entries: ENTRIES };
let migrated = true;
const calls = [];
const api = async (req, res) => {
  const ok = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data })); };
  let body = '';
  for await (const c of req) body += c;
  const json = body ? JSON.parse(body) : null;
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace('/api/v1', '');
  calls.push({ method: req.method, path: p, body: json });
  if (p === '/ai-studio/reports/context') return ok({ role: 'MEMBER', today: '2026-11-26', reviewer: 'AI Lead One', hasReviewer: true, route: 'TEAM_LEAD', projects: [], tasks: [] });
  if (p === '/ai-studio/daily-reports/options') return ok({ date: url.searchParams.get('date'), existingReportId: null, tasks: [], ...(migrated ? { ticketUpdatesOnDate: 3 } : {}) });
  if (p === '/ai-studio/daily-reports/preview') {
    const summary = { projects: 0, tasks: 0, completed: 0, inProgress: 0, onHold: 0, crossTeam: 0, updates: 0, links: 0, withoutUpdate: 0, byKind: {} };
    return ok({ date: json.reportDate, work: [], summary, updateIds: ENTRIES.map(e => e.id), tickets: TICKETS });
  }
  if (p === '/ai-studio/daily-reports' && req.method === 'POST') return ok({ id: id(500), status: 'PENDING_TL_APPROVAL' }, 201);
  res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'no fake' } }));
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return void api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    await ctx.clock.setFixedTime(new Date('2026-11-26T08:00:00Z'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    // the form, no task: the ticket work is fetched and shown
    migrated = true; calls.length = 0;
    await page.goto(origin);
    await page.evaluate(() => window.mountForm());
    await page.getByTestId('report-tickets').waitFor();
    check(await page.getByTestId('report-tickets-count').innerText() === '3 ticket updates on 2 tickets', `${label}: the form shows the ticket work of the day without a task picked`);
    const lines = await page.getByTestId('report-ticket-entry').allInnerTexts();
    check(lines.length === 3 && /BUG-2026-00012 · Pending → In progress/.test(lines[0]) && /Fixed the total and added a test\./.test(lines[1])
      && /BUG-2026-00015 · In progress/.test(lines[2]) && !/→/.test(lines[2]), `${label}: each update with its reference, status and note`, lines);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: no sideways scrolling`);
    await page.getByLabel(/^Work Completed/).fill('Fixed the invoice total and checked the discount line on two tickets today');
    await page.getByRole('button', { name: 'Submit Daily Report' }).click();
    const confirm = page.getByTestId('confirm-dialog');
    await confirm.waitFor();
    check(/3 ticket updates on 2 tickets/.test(await confirm.innerText()), `${label}: the confirmation lists the ticket work`);
    await page.getByTestId('confirm-dialog-confirm').click();
    await page.waitForTimeout(300);
    const sent = calls.find(c => c.method === 'POST' && c.path === '/ai-studio/daily-reports');
    check(sent && JSON.stringify(sent.body.expectedUpdateIds) === JSON.stringify(ENTRIES.map(e => e.id)) && sent.body.taskIds.length === 0
      && !JSON.stringify(sent.body).includes('BUG-2026'), `${label}: the submission sends the identifiers shown, never ticket text`, sent?.body);

    // before the migration: no ticket count, nothing fetched for an empty choice
    migrated = false; calls.length = 0;
    await page.goto(origin);
    await page.evaluate(() => window.mountForm());
    await page.getByText(/You have no task open/).waitFor();
    await page.waitForTimeout(400);
    check(await page.getByTestId('report-tickets').count() === 0 && !calls.some(c => c.path === '/ai-studio/daily-reports/preview'),
      `${label}: before the migration the form is as before`);

    // a reader outside the Developers team: the counts only
    await page.goto(origin);
    await page.evaluate(t => window.mountTickets(t), { updates: 4, tickets: 2, visible: false, entries: [] });
    await page.getByTestId('report-tickets').waitFor();
    check(await page.getByTestId('report-tickets-count').innerText() === '4 ticket updates on 2 tickets'
      && await page.getByTestId('report-tickets-private').innerText() === 'The ticket details are for the Developers team only.'
      && await page.getByTestId('report-ticket-entry').count() === 0, `${label}: anyone else reads the counts only`);
    // no ticket work, or an older report: nothing drawn
    await page.goto(origin);
    await page.evaluate(() => window.mountTickets({ updates: 0, tickets: 0, visible: true, entries: [] }));
    await page.waitForTimeout(200);
    check(await page.getByTestId('report-tickets').count() === 0, `${label}: no ticket work: nothing drawn`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO REPORT TICKETS BROWSER CHECKS PASSED ===`);
