// Browser test of My availability and the demo dashboard of a Business Associate (src/components/business-associate/MyAvailabilityPage.tsx,
// DemoBoardPage.tsx; migration 20270419000100), against a fake API in the page: the week shows working hours, a booked demo, a break and
// leave in their colours; Day and Month views ask for their own period; a block is added with a 30-minute length in the Business
// Associate's time zone; a refusal from the database (a booked demo in that time) is shown and nothing is claimed; removing asks first;
// the working hours editor sends the periods; the demo dashboard filters with its cards, shows the lead's source, temperature and why the
// demo was given, and its actions open the right pages; nothing scrolls sideways at 390 px.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the availability browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/task_hierarchy_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ba_availability_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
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

// ---- the fake API. "Today" in the page is Wednesday 9 December 2026 (Asia/Kolkata).
const calls = [];
let refuseNextBlock = true;
const block = { id: 'b-1', kind: 'BREAK', recurring: true, startsAt: null, endsAt: null, weekday: 3, startTime: '13:00', endTime: '14:00', validFrom: null, validUntil: null, note: 'Lunch', updatedAt: '2026-12-01T00:00:00Z' };
const availability = q => ({
  baId: 'ba', name: 'Bina BA', timezone: 'Asia/Kolkata', editable: true, from: q.from, to: q.to, defaultHours: false,
  weekly: [1, 2, 3, 4, 5].map(weekday => ({ weekday, start: '10:00', end: '18:00' })),
  blocks: [block],
  demos: [{ id: 'd-1', startsAt: '2026-12-09T05:30:00Z', endsAt: '2026-12-09T06:15:00Z', status: 'SCHEDULED', title: 'Demo', client: 'Gupta Sweets', contactId: 'c-1' }],
  meetings: [], leave: [{ start: '2026-12-11', end: '2026-12-11' }], holidays: [], demoMinutes: [45]
});
const item = (over = {}) => ({
  id: 'd-1', contactId: 'c-1', leadId: 'lead-1', startsAt: '2026-12-09T05:30:00Z', endsAt: '2026-12-09T06:15:00Z', status: 'SCHEDULED', lifecycle: 'SCHEDULED', demoStatus: 'DEMO_SCHEDULED',
  mode: 'ONLINE', location: 'Google Meet', language: 'hi', service: 'Starter package', meetingLink: 'https://meet.example.test/abc', rescheduleCount: 0, startedAt: null, endedAt: null, feedback: null,
  client: { name: 'Ravi Gupta', company: 'Gupta Sweets', phone: '+919800000001', category: 'Sweets', temperature: 'HOT', callStatus: 'Interested', nextFollowUpAt: null, stage: 'LEAD', language: 'hi' },
  requirements: 'Wants online ordering', origin: { kind: 'TELECALLER', label: 'Telecaller – Crocodial', by: { id: 'tc', name: 'Tara' } }, fieldVisit: null,
  crocodial: { calls: 4, connected: 3, talkSeconds: 600, lastCallAt: '2026-12-08T10:00:00Z', externalStatus: 'Demo Ready' },
  allocationReason: 'Bina BA was chosen: same department; speaks Hindi (native); fewest demos this week.', ...over
});
let coming = null; // the first demo moved to a coming day, for Start and End
const board = q => {
  const all = [item(coming ?? {}), item({ id: 'd-2', contactId: 'c-2', leadId: 'lead-2', client: { ...item().client, name: 'Asha', company: 'Asha Textiles', temperature: 'COLD' },
    origin: { kind: 'FIELD_VISIT', label: 'Sales Executive – Field Visit', by: { id: 'se', name: 'Sam' } }, crocodial: null, meetingLink: null,
    fieldVisit: { count: 1, lastAt: '2026-12-07T09:00:00Z', lastOutcome: 'Interested', lastNotes: 'Owner asked for a demo' } })];
  const items = q.filter === 'FIELD_VISIT' ? all.filter(i => i.origin.kind === 'FIELD_VISIT') : all;
  return { filter: q.filter ?? 'ALL', page: 1, pageSize: 20, total: items.length, items,
    cards: { total: 2, today: 1, upcoming: 2, completed: 0, pending: 0, rescheduled: 0, cancelled: 0, converted: 0, telecaller: 1, fieldVisit: 1, hot: 1, warm: 0, cold: 1 } };
};
async function api(route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(u.searchParams);
  calls.push({ m: req.method(), p, q, body: req.postDataJSON?.() ?? null });
  const ok = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
  const fail = (status, code, message) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code, message } }) });
  if (p === '/demo-pipeline/availability' && req.method() === 'GET') return ok(availability(q));
  if (p === '/demo-pipeline/availability/weekly') return ok(availability({ from: '2026-12-09', to: '2026-12-15' }));
  if (p === '/demo-pipeline/availability/blocks' && req.method() === 'POST') {
    if (refuseNextBlock) { refuseNextBlock = false; return fail(409, 'CONFLICT', 'A booked demo falls in this time. Move or cancel the demo first.'); }
    return ok({ ...block, id: 'b-2', recurring: false, kind: 'BLOCKED', weekday: null, startTime: null, endTime: null, startsAt: req.postDataJSON().startsAt, endsAt: req.postDataJSON().endsAt }, 201);
  }
  if (p === '/demo-pipeline/availability/blocks/b-1' && req.method() === 'DELETE') return ok({ id: 'b-1', removed: true });
  if (p === '/demo-pipeline/board') return ok(board(q));
  if (p === '/demo-pipeline/demos/d-1/start') { coming = { ...coming, startedAt: new Date().toISOString(), lifecycle: 'IN_PROGRESS' }; return ok({ id: 'd-1', running: true }); }
  if (p === '/demo-pipeline/demos/d-1/end') { coming = { ...coming, endedAt: new Date().toISOString(), status: 'COMPLETED', lifecycle: 'COMPLETED' }; return ok({ id: 'd-1', running: false }); }
  if (p === '/demo-pipeline/contacts/c-1/crocodial') return ok({ linked: true, externalLeadId: 7, externalStatus: 'Demo Ready', lastSyncAt: '2026-12-08T10:05:00Z',
    calls: { total: 4, connected: 3, missed: 1, talkSeconds: 600, lastCallAt: '2026-12-08T10:00:00Z' },
    callHistory: [{ at: '2026-12-08T10:00:00Z', type: 'Outbound', connected: true, seconds: 300, by: 'Tara', byMe: false }, { at: '2026-12-08T11:00:00Z', type: 'Outbound', connected: false, seconds: 0, by: 'Bina BA', byMe: true }],
    remarks: [], followups: [] });
  return fail(404, 'NOT_FOUND', `unexpected ${p}`);
}

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
const noSideways = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const nativeDialogs = [];
try {
  // ---- My availability, desktop
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Kolkata' });
    await ctx.addInitScript(() => { const fixed = Date.parse('2026-12-09T04:00:00Z'); const RealDate = Date; const off = fixed - RealDate.now();
      globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + off])); } static now() { return RealDate.now() + off; } }; });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { nativeDialogs.push(d.type()); void d.dismiss(); });
    await page.route('**/api/v1/**', api);
    await page.goto(base);
    await page.evaluate(() => window.mount('availability'));
    await page.getByRole('heading', { name: 'My availability' }).waitFor();
    await page.getByText('Demo · Gupta Sweets').waitFor();
    const first = calls.find(c => c.p === '/demo-pipeline/availability');
    check(first.q.from === '2026-12-07' && first.q.to === '2026-12-13', 'the week view asks for Monday to Sunday of this week', first.q);
    check(await page.getByText('Break (every Wednesday) · Lunch').first().isVisible(), 'the weekly break shows on Wednesday');
    check(await page.getByText('Approved leave').count() === 1, 'the day of leave is marked');
    check(await page.getByText(/^Available$/).count() >= 4, 'working hours show as available', await page.getByText(/^Available$/).count());
    check(await page.getByText('Your demos last 45 minutes.', { exact: false }).isVisible(), 'the demo length is shown');

    await page.getByRole('button', { name: 'month' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('December 2026'));
    const month = calls.filter(c => c.p === '/demo-pipeline/availability').pop();
    check(month.q.from === '2026-12-01' && month.q.to === '2026-12-31', 'the month view asks for the whole month', month.q);
    check(await page.getByText('1 demo').count() === 1, 'the month shows the day with a demo');
    await page.getByRole('button', { name: /Wednesday 9 December: open the day/ }).click();
    await page.waitForFunction(() => /Wednesday,? 9 December 2026/.test(document.body.innerText));
    const day = calls.filter(c => c.p === '/demo-pipeline/availability').pop();
    check(day.q.from === '2026-12-09' && day.q.to === '2026-12-09', 'a day of the month opens the day view', day.q);
    await page.getByText('Demo · Gupta Sweets').first().click();
    check((await page.evaluate(() => window.nav)).some(n => n.page === 'demos'), 'a booked demo opens the Demos page (moved or cancelled there)');

    const y = async l => (await l.boundingBox()).y;
    check(Math.abs(await y(page.getByRole('button', { name: /at 11:00 am$/ })) - await y(page.getByTitle(/^Demo · Gupta Sweets/))) < 3 && Math.abs(await y(page.getByText('11:00 am', { exact: true })) - await y(page.getByTitle(/^Demo · Gupta Sweets/))) < 12,
      'an entry stands at its own hour, and the hour labels beside it');

    // add a 30-minute block: refused first (a demo is booked then), then saved
    await page.getByRole('button', { name: 'Add time', exact: true }).click();
    await page.locator('#avail-date').fill('2026-12-10');
    await page.locator('#avail-start').fill('11:00');
    await page.locator('#avail-len').selectOption('30');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('A booked demo falls in this time').waitFor();
    check(await page.getByRole('heading', { name: 'Add availability or blocked time' }).isVisible(), 'a refusal keeps the dialog open and says why');
    check(!(await page.getByText('That time is no longer offered').count()), 'nothing is claimed as saved');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Saved. That time is no longer offered for demos.').waitFor();
    const posts = calls.filter(c => c.p === '/demo-pipeline/availability/blocks' && c.m === 'POST');
    check(posts.length === 2 && posts[1].body.startsAt === '2026-12-10T05:30:00.000Z' && posts[1].body.endsAt === '2026-12-10T06:00:00.000Z' && posts[1].body.kind === 'BLOCKED' && posts[1].body.recurring === false,
      'the block is sent as 11:00-11:30 in Asia/Kolkata', posts[1]?.body);

    // remove asks first (the CRM's own dialog, not the browser's)
    await page.getByRole('button', { name: 'Release', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Release', exact: true }).click();
    await page.getByText(/^Released\./).waitFor();
    check(calls.some(c => c.m === 'DELETE' && c.p === '/demo-pipeline/availability/blocks/b-1'), 'releasing a blocked time asks, then deletes it');

    // several days away: one entry a day, the whole day
    await page.getByRole('button', { name: 'Add time', exact: true }).click();
    await page.locator('#avail-date').fill('2026-12-20');
    await page.locator('#avail-last').fill('2026-12-22');
    await page.locator('#avail-len').selectOption('day');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Saved. That time is no longer offered for demos.').waitFor();
    const away = calls.filter(c => c.p === '/demo-pipeline/availability/blocks' && c.m === 'POST').slice(-3).map(c => c.body);
    check(away.map(b => b.startsAt).join() === '2026-12-19T18:30:00.000Z,2026-12-20T18:30:00.000Z,2026-12-21T18:30:00.000Z' && away[2].endsAt === '2026-12-22T18:30:00.000Z', 'three days away are three whole-day entries, a Sunday among them', away);
    // additional hours, after midnight's end of the usual day
    await page.getByRole('button', { name: 'Add time', exact: true }).click();
    await page.locator('#avail-kind').selectOption('EXTRA');
    await page.locator('#avail-date').fill('2026-12-13');
    await page.locator('#avail-start').fill('20:00');
    await page.locator('#avail-len').selectOption('custom');
    await page.locator('#avail-end').fill('00:00');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Extra hours saved.', { exact: false }).waitFor();
    const extra = calls.filter(c => c.p === '/demo-pipeline/availability/blocks' && c.m === 'POST').pop().body;
    check(extra.kind === 'EXTRA' && extra.startsAt === '2026-12-13T14:30:00.000Z' && extra.endsAt === '2026-12-13T18:30:00.000Z', 'extra hours on a Sunday evening, until midnight', extra);

    // working hours
    await page.getByRole('button', { name: 'Working hours' }).click();
    await page.getByRole('heading', { name: 'Weekly working hours' }).waitFor();
    const row = d => page.getByTestId(`day-${d}`);
    check(!(await page.getByLabel('Sunday available').isChecked()) && await row(0).getByText('Not available').isVisible(), 'Sunday is off until they switch it on');
    await page.getByLabel('Friday available').uncheck();
    await page.getByLabel('Monday start', { exact: true }).fill('06:30');
    await page.getByLabel('Monday end', { exact: true }).fill('12:00');
    await row(1).getByRole('button', { name: 'Add Time Range' }).click();
    await page.getByLabel('Monday start 2').fill('11:00');
    await page.getByLabel('Monday end 2').fill('00:00');
    await page.getByRole('button', { name: 'Save hours' }).click();
    await page.getByText('Monday: two time ranges overlap.').waitFor();
    check(!calls.some(c => c.p === '/demo-pipeline/availability/weekly'), 'overlapping ranges are not sent');
    await page.getByLabel('Monday start 2').fill('17:00');
    await row(1).getByRole('button', { name: 'Apply to Multiple Days' }).click();
    await page.getByRole('group', { name: 'Apply Monday to other days' }).getByLabel('Sunday').check();
    await page.getByRole('group', { name: 'Apply Monday to other days' }).getByLabel('Tuesday').check();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/hours.png` });
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.getByRole('button', { name: 'Save hours' }).click();
    await page.getByText('Working hours saved.').waitFor();
    const weekly = calls.find(c => c.p === '/demo-pipeline/availability/weekly');
    const of = d => weekly.body.hours.filter(h => h.weekday === d).map(h => `${h.start}-${h.end}`).join();
    check(weekly.m === 'PATCH' && !of(5) && of(3) === '10:00-18:00', 'the hours are sent without Friday, Wednesday as it was', weekly.body);
    check([1, 2, 0].every(d => of(d) === '06:30-12:00,17:00-24:00'), 'two ranges a day, before 10 and until midnight, applied to Tuesday and Sunday', weekly.body);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/availability.png` });
    check(errors.length === 0, 'no page errors on My availability', errors);
    await ctx.close();
  }

  // ---- My availability and the demo dashboard on a phone
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => { nativeDialogs.push(d.type()); void d.dismiss(); });
    await page.route('**/api/v1/**', api);
    await page.goto(base);
    await page.evaluate(() => window.mount('availability'));
    await page.getByRole('heading', { name: 'My availability' }).waitFor();
    check(await noSideways(page), 'My availability does not scroll the page sideways at 390 px (the week scrolls inside its card)');
    await page.reload();
    await page.evaluate(() => window.mount('board'));
    await page.getByText('Gupta Sweets').first().waitFor();
    check(await page.getByText('Telecaller – Crocodial · Tara').isVisible() && await page.getByText('Sales Executive – Field Visit · Sam').isVisible(), 'each demo shows where the lead came from and who found it');
    check(await page.getByText('Hot', { exact: true }).isVisible() && await page.getByText('Cold', { exact: true }).isVisible(), 'the lead temperature is shown');
    check(await page.getByText(/speaks Hindi \(native\)/).first().isVisible(), 'why the demo was given to this Business Associate is shown');
    check(await page.getByText('Owner asked for a demo').isVisible(), 'the field-visit notes are shown');
    check(await noSideways(page), 'the demo dashboard does not scroll sideways at 390 px');
    const firstBoard = calls.find(c => c.p === '/demo-pipeline/board');
    check(firstBoard.q.filter === 'ALL', 'the dashboard opens on all demos (never an empty list beside full cards)', firstBoard.q);
    await page.getByRole('button', { name: /From field visits/ }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('Telecaller – Crocodial · Tara'));
    check(calls.filter(c => c.p === '/demo-pipeline/board').pop().q.filter === 'FIELD_VISIT', 'a card filters the list (the filter only reads)');
    await page.getByRole('button', { name: /All demos/ }).click();
    await page.getByText('Telecaller – Crocodial · Tara').waitFor();
    await page.getByRole('button', { name: 'Call history' }).first().click();
    await page.getByText('by you').waitFor();
    check(await page.getByText('by Tara').isVisible(), 'call history shows the Telecaller\'s calls and the Business Associate\'s own, apart');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Business research' }).first().click();
    await page.getByRole('button', { name: 'Manage' }).first().click();
    const nav = await page.evaluate(() => window.nav);
    check(nav.some(n => n.page === 'research' && n.target.contactId === 'c-1') && nav.some(n => n.page === 'demos' && n.target.contactId === 'c-1'), 'Business research and Manage open those pages for the client', nav);
    check(await page.getByRole('link', { name: 'Join' }).count() === 1, 'Join is offered only where there is a meeting link');
    // Start and End on the dashboard (20270622000100): whatever the demo's time
    check(await page.getByRole('button', { name: /^Start Demo/ }).count() === 0, 'a demo whose time is over has no Start on the dashboard');
    coming = { startsAt: new Date(Date.now() + 3 * 86400000).toISOString(), endsAt: new Date(Date.now() + 3 * 86400000 + 2700000).toISOString() };
    await page.reload();
    await page.evaluate(() => window.mount('board'));
    await page.getByRole('button', { name: /^Start Demo/ }).first().waitFor();
    const starts = await page.getByRole('button', { name: /^Start Demo/ }).count();
    check(starts >= 1, 'a demo still to come has Start Demo on the dashboard', starts);
    await page.getByRole('button', { name: /^Start Demo/ }).first().click();
    await page.getByRole('button', { name: 'Start now' }).click();
    await page.getByText('Demo started.').waitFor();
    check(calls.filter(c => /\/demos\/[^/]+\/start$/.test(c.p)).length === 1, 'Start is sent once');
    await page.getByRole('button', { name: 'End Demo' }).first().click();
    await page.getByLabel('Feedback').fill('Wants 200 cards');
    await page.getByRole('button', { name: 'End demo', exact: true }).last().click();
    await page.getByText('Demo completed.').waitFor();
    check(calls.find(c => /\/demos\/[^/]+\/end$/.test(c.p))?.body?.feedback === 'Wants 200 cards', 'End Demo sends the outcome');
    check(await noSideways(page), 'the dashboard with the new buttons does not scroll sideways at 390 px');
    check(errors.length === 0, 'no page errors on the phone', errors);
    await ctx.close();
  }
  check(nativeDialogs.length === 0, 'no native browser dialogs', nativeDialogs);
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} BA AVAILABILITY BROWSER CHECKS PASSED ===`);
