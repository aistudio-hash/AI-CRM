// Browser test of Meeting activity (20270624000100): cards, periods, filters, the details of a meeting, search in the transcript, editing, regenerating and reviewing,
// what is missing or failed, connecting the Chrome extension from the page. Desktop and phone width. The API is a fake.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) { try { ({ chromium } = require(p)); break; } catch { /* next */ } }
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Meeting activity browser test did not run'); process.exit(0); }
const css = existsSync('dist/assets') ? readdirSync('dist/assets').filter(f => f.endsWith('.css')).map(f => readFileSync(path.join('dist/assets', f), 'utf8')).join('\n') : '';
const at = f => path.resolve('supabase/tests/ui', f);
const bundle = (await build({ entryPoints: [at('meeting_activity_harness.tsx')], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error', define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: at('meetings_stubs.ts') }));
    b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: 'auth', namespace: 'stub' }));
    b.onLoad({ filter: /^auth$/, namespace: 'stub' }, () => ({ contents: 'const v = { profile: { id: "b1", fullName: "Bina Associate" } }; export const useAuth = () => v;', loader: 'ts' }));
  } }] })).outputFiles[0].text;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), T = (h, m) => new Date(Date.parse(`${today}T00:00:00+05:30`) + (h * 60 + m) * 60_000).toISOString();
const item = (n, o) => ({ demoId: `d${n}`, sessionId: `s${n}`, summaryId: `t${n}`, clientName: 'Rahul', businessName: 'ABC Jewellers', scheduledStart: T(11, 0), scheduledEnd: T(11, 30), joinedAt: T(11, 2), endedAt: T(11, 35), seconds: 1980, language: 'hi', meetingStatus: 'COMPLETED', transcriptStatus: 'SYNCHRONISED', summaryStatus: 'GENERATED', ...o });
let calls, sum, failed, refuse;
const reset = () => { calls = []; failed = true; refuse = null; sum = { id: 't1', transcript: 'x', generatedSummary: 'The meeting with Rahul covered WhatsApp API.\n\nThe client asked for a quotation.', editedSummary: null, reviewStatus: 'DRAFT', details: { flags: [{ kind: 'INCOMPLETE', message: 'Nothing was captured from 11:10 am to 11:14 am.' }], evidence: [], corrections: [] } }; };
const items = () => [item(1, { transcriptStatus: 'PARTIAL', summaryStatus: 'REVIEW_REQUIRED' }), item(2, { clientName: 'Priya', businessName: 'XYZ Restaurant', summaryId: null, summaryStatus: 'FAILED' }), item(3, { clientName: 'Amit', businessName: null, sessionId: null, summaryId: null, seconds: null, meetingStatus: 'COMPLETED', transcriptStatus: 'NOT_STARTED', summaryStatus: 'NOT_CAPTURED' })];
const captions = [{ id: 'c1', seq: 0, speaker: 'You', self: true, text: 'Namaste Rahul ji', language: 'hi', startedAt: T(11, 5), endedAt: T(11, 5) }, { id: 'c2', seq: 1, speaker: 'Rahul', self: false, text: 'Mujhe WhatsApp API chahiye', language: 'hi', startedAt: T(11, 6), endedAt: T(11, 6) }];
const session = n => ({ sessionId: `s${n}`, demoId: `d${n}`, clientName: 'Rahul', businessName: 'ABC Jewellers', associateName: 'Bina Associate', language: 'hi', preferredLanguage: 'hi', joinedAt: T(11, 2), lastSeenAt: T(11, 35), consentAt: T(11, 5), summaryId: n === 1 ? 't1' : failed ? null : 't1', finalised: true, captions,
  lines: captions.map(c => ({ id: c.id, speaker: c.self ? 'Bina Associate' : c.speaker, self: c.self, text: c.text, at: c.startedAt, language: 'hi' })), languageChanges: [{ at: T(11, 5), from: null, to: 'hi', also: null }, { at: T(11, 20), from: 'hi', to: 'ta', also: 'hi' }], scheduledStart: T(11, 0), scheduledEnd: T(11, 30), endedAt: T(11, 35), endReason: 'LEFT_CALL', clientJoinedAt: T(11, 5), connectedSeconds: 1980, waitingSeconds: 180,
  interactionSeconds: n === 1 ? 1800 : null, disconnectedSeconds: 0, captureSeconds: 1700, rejoins: 0, incomplete: n === 1 ? [{ from: T(11, 10), to: T(11, 14), reason: 'CAPTIONS_OFF' }] : [], consentWithdrawnAt: null, meetingStatus: 'COMPLETED', transcriptStatus: n === 1 ? 'PARTIAL' : 'SYNCHRONISED', summaryStatus: n === 1 ? 'GENERATED' : failed ? 'FAILED' : 'GENERATED', summaryError: failed && n === 2 ? 'The summary could not be written.' : null, nextFollowUp: today, engine: n === 1 ? { method: 'SPEECH', model: 'turbo-f16', state: 'DONE', mic: 'ON', tab: 'ON', micSpeechMs: 600000, tabSpeechMs: 700000, audioMs: 1, processedMs: 1, unclear: 2, echoes: 1, gaps: [], packs: ['turbo-f16', 'shruti-ta', 'later-pack'], unsure: 3, diagnostics: [{ at: T(11, 12), code: 'DELAYED', detail: '40 seconds behind' }, { at: T(11, 14), code: 'RECOVERED' }] } : null });
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), send = (d, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(s < 400 ? { success: true, data: d } : { success: false, error: { code: 'X', message: d } })); };
  if (u.pathname.startsWith('/api/v1/')) {
    let raw = ''; for await (const c of req) raw += c;
    const p = u.pathname.slice(7), b = raw ? JSON.parse(raw) : null, q = Object.fromEntries(u.searchParams); calls.push({ m: req.method, p, b, q });
    if (refuse) { const m = refuse; refuse = null; return send(m, 503); }
    if (p === '/meeting-assistant/device') return req.method === 'DELETE' ? send({ revoked: 1 }) : send({ key: `crmma_${'k'.repeat(43)}`, profileId: 'b1', name: 'Bina Associate', expiresAt: '2099-01-01T00:00:00Z' }, 201);
    if (p === '/meeting-assistant/join') return send({ sessionId: 's1' });
    if (p === '/meeting-assistant/activity') { const all = items().filter(i => (!q.client || i.clientName.toLowerCase().includes(q.client.toLowerCase())) && (!q.meetingStatus || i.meetingStatus === q.meetingStatus)); return send({ from: q.from, to: q.to, page: 1, pageSize: 20, total: all.length, connected: false, cards: { scheduledToday: 3, completed: 2, missed: 1, totalSeconds: 3960, averageSeconds: 1980, pendingSummaries: 1 }, items: all }); }
    if (p.endsWith('/retry')) { failed = false; return send({ summaryId: 't1' }); }
    if (p.startsWith('/meeting-assistant/sessions/')) return send(session(Number(p.at(-1))));
    if (p === '/meeting-summaries/t1/regenerate') { sum = { ...sum, generatedSummary: 'Second text.' }; return send(sum); }
    if (p === '/meeting-summaries/t1') { if (req.method === 'PATCH') { if ('editedSummary' in b) sum = { ...sum, editedSummary: b.editedSummary, reviewStatus: 'DRAFT' }; if ('reviewed' in b) sum = { ...sum, reviewStatus: b.reviewed ? 'REVIEWED' : 'DRAFT' }; } return send(sum); }
    return send(p === '/demo-notes' || p === '/meeting-summaries' ? { total: 0, page: 1, pageSize: 10, items: [] } : 'no fake', p === '/demo-notes' || p === '/meeting-summaries' ? 200 : 404);
  }
  if (u.pathname === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (u.pathname === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    reset();
    const ctx = await browser.newContext({ viewport, timezoneId: 'America/New_York' }), page = await ctx.newPage(); page.setDefaultTimeout(10_000);
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    const button = name => page.getByRole('button', { name, exact: true }), body = () => page.locator('body').innerText();
    const shot = n => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}-${label}.png`, fullPage: true });
    await page.goto(`http://127.0.0.1:${srv.address().port}`); await page.evaluate(() => window.mount());
    await page.getByText('ABC Jewellers').filter({ visible: true }).first().waitFor();
    check(calls.find(c => c.p === '/meeting-assistant/activity').q.from === today, `${label}: opens on today`);
    check(await page.getByTestId('card-today').innerText() === '3' && await page.getByTestId('card-total').innerText() === '1 h 6 min' && await page.getByTestId('card-average').innerText() === '33 min' && await page.getByTestId('card-pending').innerText() === '1', `${label}: the six cards`);
    let t = await body();
    check(['Rahul', 'Priya', 'XYZ Restaurant', 'Partial', 'Review required', 'Failed', 'Not captured', 'Not available', '11:00', '33 min'].every(x => t.toLowerCase().includes(x.toLowerCase())), `${label}: the meetings, in India time on a computer of another time zone`, t);
    check(await page.getByTestId('assistant-off').isVisible() && t.includes('Load unpacked'), `${label}: without the extension, how to install it`);
    await shot('activity');
    await page.getByLabel('Client name').fill('pri'); await page.waitForFunction(() => !document.body.innerText.includes('ABC Jewellers')); check(calls.at(-1).q.client === 'pri', `${label}: the client filter is asked of the server`);
    await page.getByLabel('Client name').fill(''); await page.getByLabel('Meeting status').selectOption('MISSED'); await page.getByText('No meetings in this period.').waitFor(); await page.getByLabel('Meeting status').selectOption('');
    await page.getByText('This month').click(); await page.waitForTimeout(400); check(calls.at(-1).q.from === `${today.slice(0, 7)}-01` && calls.at(-1).q.to.startsWith(today.slice(0, 7)), `${label}: a month`);
    await page.getByText('Custom', { exact: true }).click(); await page.getByLabel('From').fill('2026-11-01'); await page.getByLabel('To').fill('2026-10-01'); await page.getByText('The last day is before the first day.').waitFor(); await page.getByLabel('To').fill('2026-11-30'); await page.getByText('The last day is before').waitFor({ state: 'detached' });
    check(calls.at(-1).q.to === '2026-11-30', `${label}: a period of one's own, and a wrong one is said`);

    await page.getByRole('button', { name: 'View the meeting with Rahul' }).filter({ visible: true }).click(); await page.getByTestId('summary-text').waitFor(); t = await body();
    check(['Your time in the meeting', '33 min', '3 min', '30 min', 'Hindi', 'Confirmed at', 'Speech recognition', '2 unclear, 3 not sure', 'Whisper Large V3 Turbo, Shruti Tamil, later-pack', 'Tamil and Hindi from 11:20', 'Bina Associate', 'Mujhe WhatsApp API chahiye', 'Please check'].every(x => t.includes(x)) && (await page.getByTestId('incomplete').innerText()).includes('Transcription was not running') && !t.includes('Google Meet showed no captions'), `${label}: the details, with what is missing`, t);
    await page.getByText('Speech engine messages (2)').click(); check((await page.getByTestId('diagnostics').innerText()).includes('40 seconds behind'), `${label}: what the speech engine reported, with its time`);
    await shot('details');
    await page.getByPlaceholder('Search the transcript').fill('whatsapp'); await page.waitForFunction(() => !document.querySelector('ol[aria-label="Transcript"]').innerText.includes('Namaste')); await page.getByPlaceholder('Search the transcript').fill('');
    await page.getByLabel('As it was recognised').check(); check((await page.locator('ol[aria-label="Transcript"]').innerText()).includes('You'), `${label}: search, and the sentences as they were recognised`);
    await button('Edit').click(); await page.getByLabel('Your version of the summary').fill('My own words.'); await button('Save changes').click(); await page.getByText('Edited by you').waitFor();
    check(sum.editedSummary === 'My own words.' && sum.generatedSummary.startsWith('The meeting') && await page.getByText('The generated text').isVisible(), `${label}: the edited and the generated text are both kept`);
    await button('Mark as reviewed').click(); await page.getByText('Reviewed', { exact: true }).waitFor();
    await button('Regenerate').click(); await button('Generate again').click(); await page.getByText('The summary was generated again.').waitFor();
    check(sum.editedSummary === 'My own words.' && (await page.getByTestId('summary-text').innerText()) === 'My own words.', `${label}: generating again asks first and never replaces the person's words`);
    await button('Edit').click(); await page.getByLabel('Your version of the summary').fill('Half'); await button('Back to meetings').click(); await button('Stay').click(); check(await page.getByLabel('Your version of the summary').inputValue() === 'Half', `${label}: unsaved changes are not lost by accident`);
    await button('Cancel').click(); await button('Back to meetings').click();
    await page.getByRole('button', { name: 'View the meeting with Priya' }).filter({ visible: true }).click(); await page.getByText('The summary could not be written.').waitFor(); check((await body()).includes('Not available'), `${label}: what could not be verified is "Not available"`);
    await button('Try again').click(); await page.getByTestId('summary-text').waitFor(); check(true, `${label}: a failed summary is tried again`);
    sum = { ...sum, generatedSummary: null, editedSummary: null }; await button('Back to meetings').click(); await page.getByRole('button', { name: 'View the meeting with Rahul' }).filter({ visible: true }).click(); await page.getByText('Insufficient transcript data — Review required').waitFor(); check(true, `${label}: too little was said: "Insufficient transcript data — Review required"`);
    await button('Back to meetings').click();

    // the extension says hello
    refuse = 'The Meeting Assistant is not set up on this CRM yet.';
    await page.evaluate(() => { window.got = []; window.addEventListener('message', e => { if (e.data?.source === 'amuwa-crm') window.got.push(e.data); }); window.hello = p => window.postMessage({ source: 'amuwa-meeting-assistant', type: 'HELLO', version: '1.0.0', profileId: p, expiresAt: p ? '2099-01-01T00:00:00Z' : null }, location.origin); window.hello(null); });
    await page.getByText('not set up on this CRM yet').waitFor(); check(true, `${label}: the extension is there but the CRM refused: said, with Connect`);
    await page.evaluate(() => window.hello(null)); await page.waitForFunction(() => window.got.some(m => m.type === 'KEY' && m.auth.key.startsWith('crmma_')));
    await page.evaluate(() => window.hello('b1')); await page.getByTestId('assistant-on').waitFor(); check(true, `${label}: the key is asked for and handed over once, then "connected"`);
    const keys = calls.filter(c => c.p === '/meeting-assistant/device').length; await page.evaluate(() => window.hello('b1')); await page.waitForTimeout(300); check(calls.filter(c => c.p === '/meeting-assistant/device').length === keys, `${label}: no new key on every visit`);
    await page.evaluate(() => window.join('d1')); await page.waitForFunction(() => window.got.some(m => m.type === 'JOIN')); check(calls.some(c => c.p === '/meeting-assistant/join' && c.b.demoId === 'd1'), `${label}: Join Google Meet names the appointment`);
    await button('Disconnect').click(); await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click(); await page.waitForFunction(() => window.got.some(m => m.type === 'DISCONNECTED')); check(calls.some(c => c.m === 'DELETE'), `${label}: disconnected on request`);
    await page.getByText('Paste a transcript').click(); await page.getByLabel(/Original meeting transcript/).waitFor(); check(true, `${label}: the phase 1 page is still there`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: no sideways scrolling`); check(!errors.length, `${label}: no errors on the page`, errors);
    await ctx.close();
  }
  console.log(`=== MEETING ACTIVITY BROWSER TEST PASSED (${passed}) ===`);
} catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); srv.close(); }
