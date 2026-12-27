// The speech engine of the extension in a real Chromium: download, its own test, a live microphone and a live tab, both written down here, no captions. By hand, not in CI: it needs a
// speech model and two recordings (docs/MEETING_SPEECH.md §6). The Google Meet page is a stand-in (ui/fake_meet.html).
//   MODEL_DIR=<the files of the engine: a whisper folder in the transformers.js layout, or the files named in packs.ts> ENGINE=<id in packs.ts> LANGUAGE=<code> BA_WAV=... CLIENT_WAV=... node supabase/tests/meeting_speech_browser.mjs
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
let chromium; for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) { try { ({ chromium } = require(p)); break; } catch { /* next */ } }
const { MODEL_DIR, BA_WAV, CLIENT_WAV, SHOTS, LANGUAGE = 'en', SECONDS = '60', ENGINE = 'small' } = process.env;
if (!chromium || !MODEL_DIR || !BA_WAV || !CLIENT_WAV) { console.log('Set MODEL_DIR, BA_WAV and CLIENT_WAV.'); process.exit(2); }
const work = mkdtempSync(path.join(os.tmpdir(), 'spx-')), sleep = ms => new Promise(r => setTimeout(r, ms)), DEMO = '11111111-1111-4111-8111-111111111111', KEY = `crmma_${'a'.repeat(43)}`, CODE = 'aaa-bbbb-one';
const start = new Date(Date.now() + 300_000).toISOString(), caps = new Map(), events = [], finishes = [], raws = []; let engine = null, downloads = 0;
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*', 'cross-origin-resource-policy': 'cross-origin' };
  if (req.method === 'OPTIONS') { res.writeHead(204, h); return res.end(); }
  const file = u.pathname.includes('/resolve/') ? path.join(MODEL_DIR, u.pathname.split('/resolve/main/')[1]) : u.pathname === '/client.wav' ? CLIENT_WAV : null;
  if (file) { if (!existsSync(file)) { res.writeHead(404, h); return res.end(); } if (/\.(?:onnx|cact)$/.test(file) && req.method === 'GET') downloads++;
    const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '');
    if (range) { const size = statSync(file).size, from = Number(range[1]), to = Math.min(size - 1, Number(range[2])); res.writeHead(206, { ...h, 'content-range': `bytes ${from}-${to}/${size}`, 'content-length': to - from + 1 }); return createReadStream(file, { start: from, end: to }).pipe(res); }
    res.writeHead(200, { ...h, 'content-length': statSync(file).size, 'content-type': file.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream' }); return req.method === 'HEAD' ? res.end() : createReadStream(file).pipe(res); }
  if (!u.pathname.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>CRM</title>'); }
  let raw = ''; for await (const c of req) raw += c; raws.push(raw);
  const b = raw ? JSON.parse(raw) : null, p = u.pathname.replace('/api/v1/integrations/meet-assistant', ''), send = d => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: true, data: d })); };
  if (p === '/appointments') return send({ associate: { id: 'b1', name: 'Bina Associate' }, reconnectMinutes: 5, speech: true, demos: [{ demoId: DEMO, code: CODE, clientName: 'Rahul', businessName: 'Galezo Dhaba', language: LANGUAGE, startsAt: start, endsAt: start, joinedFromCrmAt: null }] });
  if (p === '/sessions') return send({ sessionId: DEMO });
  if (p.endsWith('/sync')) { events.push(...b.events); for (const c of b.captions) caps.set(c.id, c); return send({ finalised: false }); }
  if (p.endsWith('/engine')) { engine = b; return send(b); }
  finishes.push({ ...b, captions: caps.size }); send({ summaryStatus: 'GENERATED' });
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const crm = `http://127.0.0.1:${srv.address().port}`;
writeFileSync(path.join(work, 'c.json'), JSON.stringify({ crmUrl: crm, environment: 'Test CRM', modelHost: crm }));
execFileSync('node', ['scripts/build-extension.mjs', `--config=${work}/c.json`, `--out=${work}/ext`]);
const ext = path.join(work, 'ext', 'amuwa-meeting-assistant'), id = [...createHash('sha256').update(ext).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
let passed = 0; const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); throw new Error(name); } passed++; console.log('ok -', name); };
const until = async (fn, name, ms = 30_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return check(true, name); await sleep(250); } check(false, name); };
// "Allow" for the microphone, as the person gives it on the set-up page
mkdirSync(path.join(work, 'profile', 'Default'), { recursive: true });
writeFileSync(path.join(work, 'profile', 'Default', 'Preferences'), JSON.stringify({ profile: { content_settings: { exceptions: { media_stream_mic: { [`chrome-extension://${id}/,*`]: { last_modified: '13400000000000000', setting: 1 } } } } } }));
const ctx = await chromium.launchPersistentContext(path.join(work, 'profile'), { channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 }, ignoreDefaultArgs: ['--mute-audio'],
  // the last switch stands in for the person's click on the icon in the toolbar, which a test cannot make
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required', '--auto-accept-camera-and-microphone-capture', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${BA_WAV}%noloop`, `--allowlisted-extension-id=${id}`, ...(process.env.CHROME_ARGS ?? '').split(' ').filter(Boolean)] });
const log = []; ctx.on('console', m => log.push(m.text())); ctx.on('weberror', e => log.push(String(e.error())));
try {
  // the test machine has two processor cores; the check of the computer is tested on its own
  await ctx.addInitScript(() => Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 }));
  await ctx.route('https://meet.google.com/**', r => r.request().url().endsWith('.wav') ? r.fulfill({ contentType: 'audio/wav', body: readFileSync(CLIENT_WAV) }) : r.fulfill({ contentType: 'text/html', body: readFileSync('supabase/tests/ui/fake_meet.html', 'utf8') }));
  if (!ctx.serviceWorkers().length) await ctx.waitForEvent('serviceworker');
  const crmPage = await ctx.newPage(); await crmPage.goto(crm); await sleep(500); await crmPage.evaluate(key => window.postMessage({ source: 'amuwa-crm', type: 'KEY', auth: { key, profileId: 'b1', name: 'Bina Associate', expiresAt: '2099-01-01T00:00:00Z' } }, location.origin), KEY);
  const set = await ctx.newPage(); await set.goto(`chrome-extension://${id}/setup.html`); await set.getByText('This computer can do it').waitFor();
  console.log('  ', await set.locator('#computer').textContent()); check(await set.evaluate(() => crossOriginIsolated), 'the engine may use several processor cores');
  if (await set.locator('#allow').isVisible()) { await set.locator('#allow').click(); await sleep(1500); console.log('   microphone:', await set.locator('#mic').textContent()); }
  // the engine of this test is chosen for the language of the demo, whatever this machine would be recommended
  await set.evaluate(([l, id]) => chrome.storage.local.get('engine').then(x => chrome.storage.local.set({ engine: { ...x.engine, auto: false, choice: { [l]: id } } })), [LANGUAGE, ENGINE]); await set.reload();
  const label = await set.evaluate(l => ({ en: 'English', hi: 'Hindi', hinglish: 'Hinglish', mr: 'Marathi', gu: 'Gujarati', ml: 'Malayalam', bn: 'Bengali', ur: 'Urdu', pa: 'Punjabi', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', or: 'Odia', as: 'Assamese' }[l]), LANGUAGE), row = set.locator('#languages tbody tr').filter({ has: set.getByRole('rowheader', { name: new RegExp(`^${label}`) }) });
  await row.getByRole('button', { name: /^Download/ }).click(); const t1 = Date.now();
  await row.getByText(/Ready|Failed/).first().waitFor({ timeout: 600_000 }); console.log(`   ${Math.round((Date.now() - t1) / 1000)} s:`, (await row.innerText()).replace(/\s+/g, ' ')); check((await row.innerText()).includes('Ready'), 'downloaded, and it passed its own test'); if (SHOTS) await set.screenshot({ path: `${SHOTS}/setup.png` });
  const had = downloads; await set.reload(); await row.getByText('Ready').waitFor(); await set.close();
  const meet = await ctx.newPage(); await meet.goto(`https://meet.google.com/${CODE}`); await meet.evaluate(() => { M.join(); M.people(['shreya']); });
  // the person's name in Meet is not the one in the CRM: it is learned while nobody else is there
  await sleep(3500); await meet.evaluate(() => M.people(['shreya', 'Rahul']));
  await meet.getByText('Amuwa icon at the top right').waitFor(); check(true, 'the card says how to start');
  const pop = await ctx.newPage(); await pop.setViewportSize({ width: 340, height: 640 }); await pop.goto(`chrome-extension://${id}/popup.html`); await pop.getByRole('checkbox').check();
  await meet.bringToFront(); await pop.getByRole('button', { name: 'Start Transcription' }).click();
  await pop.getByText(/● Transcribing|Speech engine loading|could not|again/).first().waitFor({ timeout: 60_000 }); const s = await pop.locator('body').innerText(); check(/● Transcribing|Speech engine loading/.test(s), 'started from the popup', s);
  console.log('   client voice:', await meet.evaluate(u => M.voice(u), 'https://meet.google.com/client.wav')); const t0 = Date.now();
  if (process.env.DEBUG) { await sleep(6000); for (let i = 0; i < 4; i++) { console.log('   live', JSON.stringify(await pop.evaluate(d => chrome.runtime.sendMessage({ to: 'offscreen', type: 'LIVE', demoId: d }), DEMO)).slice(0, 400)); await sleep(1500); } console.log('   mic here', await pop.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(s => 'ok ' + s.getAudioTracks()[0].label, e => e.name + ' ' + e.message))); console.log(await pop.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).map(d => d.kind + ':' + d.label).join('|'))); }
  let both = [false, false], mem = 0;
  while (Date.now() - t0 < Number(SECONDS) * 1000) { const [m, t] = [await pop.locator('#micText').textContent().catch(() => ''), await pop.locator('#tabText').textContent().catch(() => '')]; both = [both[0] || m === 'Speaking', both[1] || t === 'Speaking']; if (SHOTS && Date.now() - t0 > 25_000 && !mem) { mem = 1; await pop.screenshot({ path: `${SHOTS}/speech-popup.png` }); await meet.screenshot({ path: `${SHOTS}/speech-panel.png` }); } await sleep(300); }
  check(both[0] && both[1], 'the two bars show both people speaking', both);
  check(downloads === had, 'the engine came from this computer, not from the internet again', [had, downloads]);
  const heard = () => [...caps.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  check(!(await meet.locator('#region').count()), 'Google Meet\'s captions were off all the time');
  const mine = heard().filter(c => c.self), theirs = heard().filter(c => !c.self);
  check(mine.length > 0 && theirs.length > 0 && theirs.every(c => c.speaker === 'Rahul'), 'both people are written down, each under their own name', heard().map(c => `${c.speaker}: ${c.text}`));
  // muted in Meet
  await meet.evaluate(() => M.mic(false)); await until(async () => (await pop.locator('#micText').textContent()) === 'Muted', 'muted in Meet: the microphone is not listened to');
  await meet.evaluate(() => document.getElementById('leave').click()); await until(() => finishes.some(f => f.final), 'after "Leave call" the last sentences are finished, then the CRM is told', 120_000);
  check(engine.state === 'DONE' && engine.method === 'SPEECH' && engine.mic === 'ON' && engine.tab === 'ON', 'the CRM knows how it was transcribed', engine);
  check(finishes.length === 1 && finishes[0].captions === caps.size, 'nothing arrived after the end');
  check(!raws.some(r => /"audio"|base64|RIFF/.test(r)) && Math.max(...raws.map(r => r.length)) < 60_000, 'no sound was sent, only text');
  console.log(heard().map(c => `   ${new Date(c.startedAt).toISOString().slice(14, 19)} ${c.speaker}: ${c.text}`).join('\n')); console.log('  ', JSON.stringify(engine));
  console.log(`=== MEETING SPEECH IN THE BROWSER PASSED (${passed}) ===`);
} catch (e) { console.error(e); console.error(log.slice(-15).join('\n')); for (const p of ctx.pages()) console.error(p.url(), (await p.locator('body').innerText().catch(() => '')).slice(0, 500)); process.exitCode = 1; } finally { await ctx.close(); srv.close(); rmSync(work, { recursive: true, force: true }); }
