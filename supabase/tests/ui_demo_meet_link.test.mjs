// Browser test of the demo joining link (src/components/demo-pipeline/DemoMeetLink.tsx) on the Business Associate's Demo Management and the
// Telecaller's My Demos, against a fake API (20270430000100): a live online demo without a link says "Meet link pending" (to a Business
// Associate whose Google is not connected: "No Meet link yet: connect Google", which opens Meetings); a demo with a link shows "Join Google Meet"
// and "Copy Meeting Link"; an in-person demo says "In person"; the connect-Google banner shows only when Google is not connected.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo Meet link browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/demo_meet_link_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

const LINK = 'https://meet.google.com/abc-defg-hij';
// always in the future, so the demo is not already over (an over demo shows Outcome pending)
const at = new Date(Date.now() + 5 * 864e5).toISOString(), end = new Date(Date.now() + 5 * 864e5 + 45 * 6e4).toISOString();
const demo = (id, mode, meetingLink, status = 'SCHEDULED') => ({ id, title: 'Demo', status, startsAt: at, endsAt: end, mode, location: mode === 'IN_PERSON' ? 'Their office' : 'Google Meet', meetingLink, rescheduleCount: 0, noShow: null, feedback: null, followUpNotes: null, updatedAt: at });
const base_ = (id, name, d) => ({
  id, leadId: `lead-${id}`, clientName: name, businessName: null, phone: '+919800000001', email: null, location: null, businessCategory: null,
  requirements: null, callRemarks: null, handoverNote: null, interestedServices: [], leadTemperature: null, callStatus: null, stage: 'LEAD',
  demoRequired: true, demoStatus: 'DEMO_SCHEDULED', demoStatusChangedAt: at, demo: d, followUpDate: null,
  sourceTelecaller: { id: 'tc', name: 'Tara Caller' }, assignedBa: { id: 'ba', name: 'Bina BA' }, assignedAt: at, lastUpdated: at
});
const leads = [
  base_('c-1', 'Pending Lead', demo('d1', 'ONLINE', null)),
  base_('c-2', 'Linked Lead', demo('d2', 'ONLINE', LINK)),
  base_('c-3', 'Office Lead', demo('d3', 'IN_PERSON', null)),
  // a demo whose time is over while it is still Scheduled
  base_('c-4', 'Over Lead', { ...demo('d4', 'ONLINE', LINK), startsAt: new Date(Date.now() - 3 * 36e5).toISOString(), endsAt: new Date(Date.now() - 2 * 36e5).toISOString() })
];
const tcRows = leads.map(l => ({ id: l.id, leadId: l.leadId, clientName: l.clientName, businessName: null, phone: l.phone, email: null, leadTemperature: null, demoStatus: 'DEMO_SCHEDULED', demoStatusChangedAt: at, businessAssociate: { id: 'ba', name: 'Bina BA' }, demo: l.demo, followUpDate: null, lastUpdated: at }));
const metrics = { today: '2026-12-10', totalAssignedLeads: 3, hotLeads: 0, mediocreLeads: 0, coldLeads: 0, pendingDemos: 0, upcomingDemos: 3, todaysDemos: 0, completedDemos: 0, cancelledDemos: 0, pendingFollowUps: 0 };
const googleOf = connected => ({ configured: true, connected, status: connected ? 'CONNECTED' : 'NOT_CONNECTED', googleEmail: connected ? 'ba@example.test' : null, connectedAt: null, lastError: null });

const routeFor = connected => async route => {
  const p = new URL(route.request().url()).pathname.replace('/api/v1', '');
  const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  if (p === '/ba/assigned-leads') return ok({ total: 3, page: 1, pageSize: 20, demoStatusCounts: { DEMO_SCHEDULED: 3 }, items: leads });
  if (p === '/ba/metrics') return ok(metrics);
  if (p === '/meetings/google') return ok(googleOf(connected));
  if (p === '/telecaller/demos') return ok({ total: 3, page: 1, pageSize: 20, items: tcRows });
  if (p === '/telecaller/demo-metrics') return ok({ totalLeads: 3, myDemos: 3, demosRequired: 0, demosScheduled: 3, demosCompleted: 0, demosCancelled: 0 });
  if (p === '/demo-pipeline/scheduling-requests') return ok([]);
  return ok(null);
};

let failed = 0, passed = 0;
const check = (name, cond) => { if (cond) { passed++; console.log(`ok - ${name}`); } else { failed++; console.log(`FAIL - ${name}`); } };
const browser = await chromium.launch();
const rowOf = (page, scope, name) => page.locator(`${scope} tr`, { hasText: name });
try {
  // ---- the Business Associate, Google not connected
  {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.route('**/api/v1/**', routeFor(false));
    await page.goto(base); await page.evaluate(() => window.mount('ba'));
    const table = '[data-testid="assigned-leads-table"]';
    await rowOf(page, table, 'Linked Lead').waitFor();
    await page.getByTestId('demo-google-banner').waitFor();
    check('BA, not connected: the connect-Google banner shows', await page.getByTestId('demo-google-banner').isVisible());
    const pending = rowOf(page, table, 'Pending Lead');
    await pending.getByRole('button', { name: 'No Meet link yet: connect Google' }).waitFor();
    check('BA, not connected: a demo without a link says to connect Google', await pending.getByRole('button', { name: 'No Meet link yet: connect Google' }).isVisible());
    const linked = rowOf(page, table, 'Linked Lead');
    check('BA: a demo with a link shows Join Google Meet with that link', await linked.getByRole('link', { name: 'Join Google Meet' }).getAttribute('href') === LINK);
    check('BA: the link can be copied', await linked.getByRole('button', { name: 'Copy Meeting Link' }).isVisible());
    const office = rowOf(page, table, 'Office Lead');
    check('BA: an in-person demo says In person, never pending', (await office.innerText()).includes('In person') && !/pending|connect Google/i.test(await office.innerText()));
    check('BA: a demo whose time is over but not marked Done or No-show says Outcome pending', (await rowOf(page, table, 'Over Lead').innerText()).includes('Outcome pending')
      && !(await linked.innerText()).includes('Outcome pending'));
    await pending.getByRole('button', { name: 'No Meet link yet: connect Google' }).click();
    check('BA: "connect Google" opens Meetings', (await page.evaluate(() => window.opened.length)) === 1);
    await page.close();
  }
  // ---- the Business Associate, Google connected
  {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.route('**/api/v1/**', routeFor(true));
    await page.goto(base); await page.evaluate(() => window.mount('ba'));
    const table = '[data-testid="assigned-leads-table"]';
    await rowOf(page, table, 'Pending Lead').getByText('Meet link pending').waitFor();
    check('BA, connected: a demo without a link says Meet link pending', true);
    check('BA, connected: no banner', await page.getByTestId('demo-google-banner').count() === 0);
    await page.close();
  }
  // ---- the Telecaller
  {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.route('**/api/v1/**', routeFor(false));
    await page.goto(base); await page.evaluate(() => window.mount('telecaller'));
    const table = '[data-testid="my-demos-table"]';
    await rowOf(page, table, 'Linked Lead').waitFor();
    check('Telecaller: a demo without a link says Meet link pending (never "connect Google")', (await rowOf(page, table, 'Pending Lead').innerText()).includes('Meet link pending') && !/connect Google/.test(await rowOf(page, table, 'Pending Lead').innerText()));
    check('Telecaller: a demo with a link shows Join Google Meet with that link', await rowOf(page, table, 'Linked Lead').getByRole('link', { name: 'Join Google Meet' }).getAttribute('href') === LINK);
    check('Telecaller: an in-person demo says In person', (await rowOf(page, table, 'Office Lead').innerText()).includes('In person'));
    await page.close();
  }
} finally {
  await browser.close(); srv.close();
}
console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
