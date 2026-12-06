// Browser test of the developer tickets' reply targets (Phase 3c, 20270414000800): the clock on a row, every measure on the ticket, and the
// settings card (the Managing Director edits it, a developer reads it, anyone else sees nothing), at desktop and phone width. The API is a fake:
// who may read or change the targets, and every value, are checked by the database (supabase/tests/dev_ticket_sla_test.sql).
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the ticket reply target browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const stub = path.resolve('supabase/tests/ui/meetings_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/ticket_sla_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

// ---- the fake API
let mode = 'md'; // md | dev | none | error
const saves = [];
const targets = () => [
  { targetKey: 'URGENT', responseMinutes: 15, escalateAfterMinutes: 30, resolutionMinutes: null },
  { targetKey: 'HIGH', responseMinutes: 60, escalateAfterMinutes: 120, resolutionMinutes: null },
  { targetKey: 'MEDIUM', responseMinutes: 240, escalateAfterMinutes: 480, resolutionMinutes: null },
  { targetKey: 'LOW', responseMinutes: 540, escalateAfterMinutes: 1080, resolutionMinutes: null },
  { targetKey: 'FEATURE_REQUEST', responseMinutes: 1080, escalateAfterMinutes: 2160, resolutionMinutes: null }
];
let current = targets();
const settings = () => ({ coverageStart: '10:00', coverageEnd: '19:00', urgentAllDays: false, enabled: true, startedAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
  updatedByName: null, canEdit: mode === 'md', targets: current, summary: { open: 7, urgent: 1, untriaged: 2, pastReplyTarget: 3, escalated: 1 } });
const api = (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!req.url.startsWith('/api/v1/bugs/sla')) return send(404, { success: false, error: { code: 'NOT_FOUND', message: 'no fake' } });
  if (mode === 'error') return send(500, { success: false, error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
  if (req.method === 'PATCH') {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      saves.push(body);
      current = current.map(t => ({ ...t, ...(body.targets ?? []).find(x => x.targetKey === t.targetKey) }));
      send(200, { success: true, data: settings() });
    });
    return;
  }
  send(200, { success: true, data: mode === 'none' ? null : settings() });
};
const srv = createServer((req, res) => {
  if (req.url.startsWith('/api/v1/')) return api(req, res);
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 360, height: 780 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    // ---- the clock on a row
    await page.goto(base);
    await page.evaluate(() => window.mountBadges());
    await page.getByTestId('due').getByTestId('bug-row-sla').waitFor();
    check(await page.getByTestId('due').innerText() === 'Reply due in 40 min', `${label}: a running clock says how long is left`);
    check(await page.getByTestId('late').innerText() === 'No reply: 35 min past the target' && /rose/.test(await page.getByTestId('late').getByTestId('bug-row-sla').getAttribute('class')),
      `${label}: past the target it says by how much, in red`);
    check(await page.getByTestId('met').innerText() === 'Replied in 40 min', `${label}: a met target says how fast`);
    check(await page.getByTestId('old').getByTestId('bug-row-sla').count() === 0 && await page.getByTestId('before').getByTestId('bug-row-sla').count() === 0,
      `${label}: nothing for an old ticket or before the migration`);

    // ---- every measure on the ticket
    await page.goto(base);
    await page.evaluate(() => window.mountPanel(false));
    const panel = page.getByTestId('bug-sla');
    await panel.waitFor();
    const text = await panel.innerText();
    check(/High: a reply within 1 h of working time \(10:00 to 19:00, working days\)/.test(text) && /A target, not a promise/.test(text), `${label}: the ticket says its target and the hours that count`, text);
    check(/40 min of 1 h: met/.test(text) && /25 min in/.test(text) && /Waiting for the reporter\s*2 h/.test(text) && /Investigation\s*Not yet/.test(text),
      `${label}: the reply, when it was acknowledged, the time waiting for the reporter, no investigation yet`, text);
    check(!/Resolution/.test(text), `${label}: no resolution line without a resolution target (D6)`);
    await page.goto(base);
    await page.evaluate(() => window.mountPanel(true));
    await panel.waitFor();
    check(/Resolution\s*3 h of 10 h: running/.test(await panel.innerText()), `${label}: with a resolution target, how much of it is used`);

    // ---- the settings card: nothing for anyone else
    mode = 'none';
    await page.goto(base);
    await page.evaluate(() => window.mountCard());
    await page.waitForTimeout(400);
    check(await page.getByTestId('ticket-sla-card').count() === 0 && !(await page.getByText('Developer ticket reply targets').count()), `${label}: someone outside the team sees no card`);
    // a developer reads it
    mode = 'dev';
    await page.goto(base);
    await page.evaluate(() => window.mountCard());
    await page.getByTestId('ticket-sla-card').waitFor();
    const card = await page.getByTestId('ticket-sla-card').innerText();
    check(/15 min/.test(card) && /1 working day/.test(card) && /2 working days/.test(card) && /None yet/.test(card) && /Counted from 10:00 to 19:00/.test(card),
      `${label}: a developer reads the targets, in working time`, card);
    check(await page.locator('[data-testid="ticket-sla-card"] input').count() === 0 && await page.getByRole('button', { name: 'Save the targets' }).count() === 0,
      `${label}: and cannot change them`);
    check(/3\s*past the reply target/.test(await page.getByTestId('ticket-sla-summary').innerText()), `${label}: the counts`);
    // the Managing Director changes them
    mode = 'md';
    saves.length = 0;
    current = targets();
    await page.goto(base);
    await page.evaluate(() => window.mountCard());
    const reply = page.getByLabel('High: reply target in working minutes');
    await reply.waitFor();
    check(!/BUG-/.test(await page.getByTestId('ticket-sla-card').innerText()), `${label}: the Managing Director sees numbers, never a ticket (D8)`);
    await reply.fill('30');
    await page.getByLabel('High: tell the Managing Director after, in working minutes').fill('20');
    await page.getByRole('button', { name: 'Save the targets' }).click();
    await page.getByText(/escalation time cannot be shorter/).waitFor();
    check(saves.length === 0, `${label}: an escalation before the reply target is refused here first; nothing is sent`);
    await page.getByLabel('High: tell the Managing Director after, in working minutes').fill('90');
    await page.getByLabel('Low: resolution target in working minutes').fill('2700');
    await page.getByRole('button', { name: 'Save the targets' }).click();
    await page.getByText('The reply targets are saved.').waitFor();
    const sent = saves[0];
    const high = sent?.targets?.find(t => t.targetKey === 'HIGH');
    const low = sent?.targets?.find(t => t.targetKey === 'LOW');
    check(high?.responseMinutes === 30 && high?.escalateAfterMinutes === 90 && low?.resolutionMinutes === 2700 && sent.coverageStart === '10:00' && !('startedAt' in sent) && !('canEdit' in sent),
      `${label}: the changed targets are sent, as numbers, with nothing the database owns`, sent);
    // the server's error is shown with a way to try again
    mode = 'error';
    await page.goto(base);
    await page.evaluate(() => window.mountCard());
    await page.getByRole('button', { name: /retry|try again/i }).first().waitFor();
    check(true, `${label}: an error is shown with a way to try again`);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ${passed} TICKET REPLY TARGET BROWSER CHECKS PASSED ===`);
