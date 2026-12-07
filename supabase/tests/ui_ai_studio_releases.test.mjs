// Browser test of a project's releases in AI Studio (Phase 6a, 20270415001700): the list with what each reader may do; creating a release
// (the version and environment needed, a request key, the person responsible); adding and removing a task with the version loaded; the
// approval offered only to the approver; recording a deployment (a failure needs its note, the time typed in India time); the history; a
// hidden task counted, never named; a refusal from the database shown; nothing before the migration. The API is a fake: who may do what is
// the database's (supabase/tests/ai_studio_releases_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Studio releases browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ai_studio_releases_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
const P = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = '11111111-1111-4111-8111-111111111111';
const T1 = '22222222-2222-4222-8222-222222222222';
const T2 = '33333333-3333-4333-8333-333333333333';
const RV = '44444444-4444-4444-8444-444444444444';
let mode = 'lead'; // lead | member | none
let failNext = 0;
const calls = [];
let rel;
const fresh = () => ({
  id: R1, projectId: P, version: '1.4.0', environment: 'PRODUCTION', status: 'PLANNED', notes: 'Sign-in and search', plannedDate: '2026-12-20',
  knownLimitations: null, rollbackReference: null, responsible: { id: RV, name: 'Ravi' }, approvedByName: null, approvedAt: null, deployedByName: null, deployedAt: null,
  verifiedByName: null, verifiedAt: null, createdByName: 'Lata', createdAt: '2026-12-06T10:00:00Z', rowVersion: 3,
  items: [{ taskId: T1, taskKey: 'CRM-0001', title: 'Sign in', devStage: 'READY_FOR_RELEASE', addedAt: '2026-12-06T10:00:00Z', addedByName: 'Lata' }],
  hiddenItems: 1, events: [{ kind: 'CREATED', statusFrom: null, statusTo: 'PLANNED', note: null, taskKey: null, actorName: 'Lata', at: '2026-12-06T10:00:00Z' }],
  canEdit: true, canChangeItems: true, canApprove: true, canRecord: true
});
const view = () => {
  if (mode === 'none') return null;
  const r = mode === 'member' ? { ...rel, canEdit: false, canChangeItems: false, canApprove: false, canRecord: false } : rel;
  return { projectId: P, projectName: 'AI CRM', canCreate: mode === 'lead', releases: [r],
    candidates: mode === 'lead' ? [{ taskId: T1, taskKey: 'CRM-0001', title: 'Sign in', devStage: 'READY_FOR_RELEASE' }, { taskId: T2, taskKey: 'CRM-0002', title: 'Search', devStage: 'READY_FOR_RELEASE' }] : [],
    people: mode === 'lead' ? [{ id: RV, name: 'Ravi' }, { id: 'l', name: 'Lata' }] : [] };
};
const next = { APPROVED: 'APPROVED', ATTEMPTED: 'DEPLOYING', SUCCEEDED: 'DEPLOYED', FAILED: 'FAILED', VERIFIED: 'VERIFIED', ROLLED_BACK: 'ROLLED_BACK', VERIFICATION_PENDING: 'DEPLOYED' };
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url, body });
    if (req.method === 'GET' && url === `/ai-studio/projects/${P}/releases`) return send(200, { success: true, data: view() });
    if (req.method === 'POST' && url === '/ai-studio/releases') {
      if (body.version === '1.4.0') return send(409, { success: false, error: { code: 'CONFLICT', message: 'This project already has a release 1.4.0.' } });
      return send(201, { success: true, data: { ...fresh(), id: 'new', version: body.version, duplicate: false } });
    }
    if (req.method === 'POST' && url === `/ai-studio/releases/${R1}/items`) {
      rel = { ...rel, rowVersion: rel.rowVersion + 1, items: [...rel.items, { taskId: body.taskId, taskKey: 'CRM-0002', title: 'Search', devStage: 'READY_FOR_RELEASE', addedAt: '2026-12-06T11:00:00Z', addedByName: 'Lata' }] };
      return send(200, { success: true, data: rel });
    }
    if (req.method === 'POST' && url === `/ai-studio/releases/${R1}/items/remove`) {
      rel = { ...rel, rowVersion: rel.rowVersion + 1, items: rel.items.filter(i => i.taskId !== body.taskId) };
      return send(200, { success: true, data: rel });
    }
    if (req.method === 'POST' && url === `/ai-studio/releases/${R1}/events`) {
      if (failNext > 0) { failNext--; return send(409, { success: false, error: { code: 'CONFLICT', message: 'Someone changed this release. Reload it and try again.' } }); }
      rel = { ...rel, rowVersion: rel.rowVersion + 1, status: next[body.event],
        approvedByName: body.event === 'APPROVED' ? 'Lata' : rel.approvedByName,
        deployedAt: body.event === 'SUCCEEDED' ? (body.deployedAt ?? '2026-12-06T12:00:00Z') : rel.deployedAt, deployedByName: body.event === 'SUCCEEDED' ? 'Ravi' : rel.deployedByName,
        events: [{ kind: body.event, statusFrom: rel.status, statusTo: next[body.event], note: body.note ?? null, taskKey: null, actorName: 'Lata', at: '2026-12-06T12:00:00Z' }, ...rel.events] };
      return send(200, { success: true, data: rel });
    }
    send(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const posts = (pred) => calls.filter(c => c.method === 'POST' && pred(c.url));
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const mount = async (m) => {
      mode = m;
      await page.goto(origin);
      await page.evaluate(() => window.mountReleases());
      await page.getByTestId('project-releases').waitFor();
    };
    calls.length = 0;
    rel = fresh();

    // ---- the project's lead: everything offered
    await mount('lead');
    const card = page.getByTestId('release');
    await card.waitFor();
    check(await page.getByTestId('release-status').innerText() === 'Planned' && await page.getByTestId('release-next').innerText() === 'Waits for your approval.',
      `${label}: where it stands, for the approver`);
    check(await page.getByTestId('release-items-summary').innerText() === '2 tasks (1 you cannot open)' && await page.getByTestId('release-item').count() === 1,
      `${label}: a task the reader may not open is counted, never named`);
    check((await page.getByText('Typed in by people: nothing here is read from a deployment system.').count()) === 1, `${label}: the records say they are typed in`);

    // a new release: the version and the environment are needed; a refusal is shown
    await page.getByRole('button', { name: 'New release' }).click();
    const form = page.getByTestId('release-form');
    await form.getByRole('button', { name: 'Save the release' }).click();
    await form.getByText('Enter the release version (up to 60 characters).').waitFor();
    await form.getByLabel('Version').fill('1.4.0');
    await form.getByRole('button', { name: 'Save the release' }).click();
    await form.getByText('Choose the environment: Development, Testing, Staging or Production.').waitFor();
    check(posts(u => u === '/ai-studio/releases').length === 0, `${label}: an incomplete release is not sent`);
    await form.getByLabel('Environment').selectOption('STAGING');
    await form.getByRole('button', { name: 'Save the release' }).click();
    await form.getByText('This project already has a release 1.4.0.').waitFor();
    await form.getByLabel('Version').fill('1.5.0');
    await form.getByLabel('Responsible').selectOption(RV);
    await form.getByRole('button', { name: 'Save the release' }).click();
    await form.waitFor({ state: 'detached' });
    const made = posts(u => u === '/ai-studio/releases');
    check(made.length === 2 && made[1].body.projectId === P && made[1].body.environment === 'STAGING' && made[1].body.responsibleId === RV
      && made[1].body.clientRequestId && made[1].body.clientRequestId === made[0].body.clientRequestId && !('status' in made[1].body),
      `${label}: the release sent with its project, the person responsible and one request key`, made.map(m => m.body));

    // tasks: add one with the version loaded, remove one
    await card.getByLabel('Task to add to release 1.4.0').selectOption(T2);
    await card.getByRole('button', { name: 'Add' }).click();
    await page.getByTestId('release-item').nth(1).waitFor();
    const add = posts(u => u.endsWith('/items')).at(-1).body;
    check(add.taskId === T2 && add.expectedVersion === 3, `${label}: a task added with the version loaded`, add);
    check(await card.getByLabel('Task to add to release 1.4.0').count() === 0 && (await card.innerText()).includes('No other task you can open is ready for release.'),
      `${label}: nothing more to add`);
    await card.getByRole('button', { name: 'Remove CRM-0001 from the release' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="release-item"]').length === 1);
    check(posts(u => u.endsWith('/items/remove')).at(-1).body.taskId === T1, `${label}: a task removed`);

    // the approval, then the deployment
    await card.getByRole('button', { name: 'Approve' }).click();
    const ev = page.getByTestId('release-event-form');
    failNext = 1;
    await ev.getByRole('button', { name: 'Record: Approve' }).click();
    await ev.getByText('Someone changed this release. Reload it and try again.').waitFor();
    await ev.getByRole('button', { name: 'Record: Approve' }).click();
    await ev.waitFor({ state: 'detached' });
    await page.getByTestId('release-status').getByText('Approved').waitFor();
    const approvals = posts(u => u.endsWith('/events'));
    check(approvals.length === 2 && approvals[1].body.event === 'APPROVED' && approvals[0].body.clientRequestId === approvals[1].body.clientRequestId,
      `${label}: the approval retried with the same request key`, approvals.map(a => a.body));
    await card.getByRole('button', { name: 'Deployment started' }).click();
    check(await page.getByTestId('release-event-form').getByTestId('release-event-effect').count() === 0, `${label}: starting a deployment moves no task`);
    await page.getByTestId('release-event-form').getByRole('button', { name: 'Record: Deployment started' }).click();
    await page.getByTestId('release-status').getByText('Deploying').waitFor();
    check(await card.getByRole('button', { name: 'Deployed' }).count() === 1 && await card.getByRole('button', { name: 'Failed' }).count() === 1
      && await card.getByRole('button', { name: 'Rolled back' }).count() === 1, `${label}: deploying: how it went`);
    await card.getByRole('button', { name: 'Failed' }).click();
    await page.getByTestId('release-event-form').getByRole('button', { name: 'Record: Failed' }).click();
    await page.getByTestId('release-event-form').getByText('Say what happened (at least 5 characters).').waitFor();
    await page.getByTestId('release-event-form').getByRole('button', { name: 'Cancel' }).click();
    await card.getByRole('button', { name: 'Deployed' }).click();
    // 20270415001800: a Production release says what it does to its tasks before it is recorded
    check((await page.getByTestId('release-event-effect').textContent()) === 'Its tasks waiting in Ready for release are marked Deployed.',
      `${label}: deployed to Production: its tasks are marked Deployed, said first`);
    await page.getByTestId('release-event-form').getByLabel('Deployed at (India time; blank: now)').fill('2026-12-06T10:30');
    await page.getByTestId('release-event-form').getByRole('button', { name: 'Record: Deployed' }).click();
    await page.getByTestId('release-status').getByText('Deployed').waitFor();
    const done = posts(u => u.endsWith('/events')).at(-1).body;
    check(done.event === 'SUCCEEDED' && done.deployedAt === '2026-12-06T10:30:00+05:30' && done.expectedVersion > 3, `${label}: deployed, the time in India time`, done);
    check(await card.getByRole('button', { name: 'Verified' }).count() === 1, `${label}: then verified is offered`);
    await card.getByRole('button', { name: /Show the history/ }).click();
    const history = await page.getByTestId('release-history').innerText();
    check(history.includes('Deployed · Lata') && history.includes('Approved') && history.includes('Created · Lata'), `${label}: the history`, history);

    // ---- a member on the project: reads, does nothing
    rel = fresh();
    await mount('member');
    await card.waitFor();
    check(await page.getByRole('button', { name: 'New release' }).count() === 0 && await page.getByTestId('release-actions').count() === 0
      && await card.getByRole('button', { name: /Edit release/ }).count() === 0 && await card.getByRole('button', { name: /Remove/ }).count() === 0,
      `${label}: a reader who may not record is offered nothing`);
    check(await page.getByTestId('release-next').innerText() === "Waits for the project's lead to approve it.", `${label}: and is told who it waits for`);
    if (label === 'phone') check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the releases fit the screen without scrolling sideways');

    // ---- before the migration
    await mount('none');
    await page.getByTestId('releases-unavailable').waitFor();
    check(await page.getByTestId('release').count() === 0, `${label}: before the migration: not switched on`);

    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} AI STUDIO RELEASES BROWSER CHECKS PASSED ===`);
