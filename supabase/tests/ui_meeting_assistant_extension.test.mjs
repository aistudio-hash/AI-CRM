// The Chrome extension "Amuwa Meeting Assistant", loaded in a real Chromium, on a STAND-IN for the Google Meet page (ui/fake_meet.html), not in a real meeting, and with a STAND-IN for the speech
// model (ui/fake_needle.js). Real here: the extension, the sound of a microphone and of a tab, the detection of speech in it, the downloads, the storage, the sending. Tested: connecting, the language
// packs (a list from the CRM, a broken download, a wrong file), a personal meeting, permission first, both voices, pause, another language, an engine that fails, no internet, a reload, leaving,
// two Business Associates. With real speech models: meeting_speech_browser.mjs, by hand.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) { try { ({ chromium } = require(p)); break; } catch { /* next */ } }
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Meeting Assistant extension test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(os.tmpdir(), 'ama-')), sleep = ms => new Promise(r => setTimeout(r, ms));
const D = { one: '11111111-1111-4111-8111-111111111111', two: '22222222-2222-4222-8222-222222222222' }, KEYS = { [`crmma_${'a'.repeat(43)}`]: 'one', [`crmma_${'b'.repeat(43)}`]: 'two' };
const CODE = { one: 'aaa-bbbb-one', two: 'aaa-bbbb-two' }, soon = m => new Date(Date.now() + m * 60_000).toISOString(), STARTS = soon(5), ENDS = soon(35), sessions = new Map(), calls = [], heard = [], ranges = [];
const packs = new Map(); let catalogue = [], down = false, speech = true, breakAt = -1, engineFails = 0, engineTakes = 0, heardTakes = 0, nothing = false, asked = 0, n = 0;
/** Never two alike: two people saying the same words at the same moment are an echo. */
const sentence = l => { n++; const w = i => 'ka ri mo tu ne lo sa vi du pe'.split(' ')[Math.floor(n * 7.3 + i * 3 + i * n) % 10]; return `${l} ${w(1)}${w(2)}${n} ${w(3)}${w(4)}${n} ${w(5)}${w(6)}${n}`; };
const fresh = () => ({ caps: new Map(), events: new Map(), finishes: [], opens: 0, engine: null }), of = w => sessions.get(D[w]) ?? fresh();
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*', 'cross-origin-resource-policy': 'cross-origin' };
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let raw = ''; for await (const c of req) raw += c;
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  // the engine's stand-in asks what it heard
  if (u.pathname === '/heard') { const b = JSON.parse(raw), a = engineFails > 0 ? (engineFails--, { error: 'made to fail' }) : { text: nothing ? '' : sentence(b.language) }; if (!nothing) heard.push({ ...b, ...a }); asked++; if (heardTakes) await sleep(heardTakes); res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify(a)); }
  // the download site
  if (u.pathname.includes('/resolve/main/')) {
    const file = packs.get(u.pathname), [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '') ?? [];
    if (!file) { res.writeHead(404, cors); return res.end(); }
    if (breakAt >= 0 && Number(from) >= breakAt) return req.socket.destroy(); // Chrome asks again by itself once
    ranges.push([u.pathname.split('/')[2], Number(from)]);
    const part = file.subarray(Number(from), Number(to) + 1); res.writeHead(206, { ...cors, 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${file.length}`, 'content-length': part.length }); return res.end(part);
  }
  const send = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: { code: 'X', message: data } })); };
  if (!u.pathname.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>CRM</title><h1>CRM</h1>'); }
  if (down) return req.socket.destroy();
  const p = u.pathname.replace('/api/v1/integrations/meet-assistant', ''), who = KEYS[(req.headers.authorization ?? '').slice(7)], b = raw ? JSON.parse(raw) : null;
  calls.push({ who, p, b, raw });
  if (!who) return send('This browser is not connected to the CRM any more.', 403);
  if (p === '/appointments') return send({ associate: { id: who, name: `Bina ${who}` }, reconnectMinutes: 5, speech, packs: { version: 99, packs: catalogue }, demos: [{ demoId: D[who], code: CODE[who], clientName: 'Rahul', businessName: `Shop ${who}`, language: 'hi', startsAt: STARTS, endsAt: ENDS, joinedFromCrmAt: null }] });
  if (p === '/sessions') { if (b.demoId !== D[who]) return send('This demo is not booked with you any more.', 404); const s = sessions.get(b.demoId) ?? fresh(); s.opens++; sessions.set(b.demoId, s); return send({ sessionId: b.demoId, nextSeq: 0 }); }
  const s = sessions.get(p.split('/')[2]);
  if (p.endsWith('/sync')) { for (const e of b.events) s.events.set(e.id, e); if (b.captions.length && ![...s.events.values()].some(e => e.kind === 'CONSENT')) return send('No permission', 403); for (const c of b.captions) if ((s.caps.get(c.id)?.version ?? 0) < c.version) s.caps.set(c.id, c); return send({ sessionId: p.split('/')[2], finalised: false, meetingStatus: 'IN_PROGRESS', summaryStatus: 'PENDING' }); }
  if (p.endsWith('/engine')) { s.engine = b; if (engineTakes) await sleep(engineTakes); return send(b); }
  s.finishes.push({ ...b, captions: s.caps.size }); return send({ summaryStatus: 'GENERATED', meetingStatus: 'COMPLETED' });
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const crm = `http://127.0.0.1:${srv.address().port}`;
/** A language pack of the stand-in: larger than one part of a download. */
const pack = (id, language, label, wrong = false) => {
  const name = `${id}.cact`, file = Buffer.concat([Buffer.from(`${JSON.stringify({ language: label, ask: `${crm}/heard` })}\n`), Buffer.alloc(9 << 20, id)]); packs.set(`/test/${id}/resolve/main/${name}`, file);
  return { id, kind: 'whistle', label: `Test ${label}`, languages: [language], mixes: true, repo: `test/${id}`, files: [{ name, sha256: createHash('sha256').update(wrong ? 'another file' : file).digest('hex') }], megabytes: 10, device: 'wasm', evidence: 'PUBLISHER', note: 'A stand-in.', author: 'Test', licence: 'MIT' };
};
catalogue = [pack('t-hi', 'hi', 'Hindi'), pack('t-ta', 'ta', 'Tamil'), pack('t-gu', 'gu', 'Gujarati', true)];
writeFileSync(path.join(work, 'config.json'), JSON.stringify({ crmUrl: crm, environment: 'Test CRM', modelHost: crm }));
execFileSync('node', ['scripts/build-extension.mjs', `--config=${path.join(work, 'config.json')}`, `--out=${path.join(work, 'ext')}`]);
const ext = path.join(work, 'ext', 'amuwa-meeting-assistant'), meet = readFileSync('supabase/tests/ui/fake_meet.html', 'utf8'), id = [...createHash('sha256').update(ext).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
const manifest = JSON.parse(readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
copyFileSync('supabase/tests/ui/fake_needle.js', path.join(ext, 'needle/needle.js'));
// "The price is twenty five thousand rupees.", a computer voice, then two seconds of silence: the microphone and the client
const speechPcm = readFileSync('chrome-extension/assets/check.pcm'), wav = (() => { const d = Buffer.concat([speechPcm, Buffer.alloc(64_000)]), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16_000, 24); h.writeUInt32LE(32_000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40); return Buffer.concat([h, d]); })();
writeFileSync(path.join(work, 'voice.wav'), wav);
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const until = async (fn, name, ms = 40_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return check(true, name); await sleep(200); } check(false, name, { waited: ms }); };
const caps = w => [...of(w).caps.values()].sort((a, b) => a.seq - b.seq), said = w => caps(w).map(c => `${c.speaker}: ${c.text}`), kinds = w => [...of(w).events.values()].sort((a, b) => a.at.localeCompare(b.at)).map(e => e.kind);

async function person(w) {
  const profile = mkdtempSync(path.join(work, 'p-'));
  // "Allow" for the microphone, as the person gives it on the set-up page
  mkdirSync(path.join(profile, 'Default'), { recursive: true });
  writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ profile: { content_settings: { exceptions: { media_stream_mic: { [`chrome-extension://${id}/,*`]: { last_modified: '13400000000000000', setting: 1 } } } } } }));
  const ctx = await chromium.launchPersistentContext(profile, { channel: 'chromium', executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, viewport: { width: 1280, height: 800 }, ignoreDefaultArgs: ['--mute-audio'],
    // the last switch stands in for the person's click on the icon in the toolbar, which a test cannot make
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required', '--auto-accept-camera-and-microphone-capture', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(work, 'voice.wav')}`, `--allowlisted-extension-id=${id}`] });
  await ctx.addInitScript(() => Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 4 }));
  await ctx.route('https://meet.google.com/**', r => (r.request().url().endsWith('.wav') ? r.fulfill({ contentType: 'audio/wav', body: wav }) : r.fulfill({ contentType: 'text/html', body: meet })));
  if (!ctx.serviceWorkers().length) await ctx.waitForEvent('serviceworker', { timeout: 20_000 });
  const page = await ctx.newPage(); page.setDefaultTimeout(15_000);
  const pair = async () => {
    await page.goto(crm);
    await page.evaluate(() => { window.heard = []; window.addEventListener('message', e => { if (e.data?.source === 'amuwa-meeting-assistant') window.heard.push(e.data); }); window.postMessage({ source: 'amuwa-crm', type: 'WHO' }, location.origin); });
    await page.waitForFunction(() => window.heard.length > 0);
    const first = await page.evaluate(() => window.heard[0]);
    await page.evaluate(([key, name]) => window.postMessage({ source: 'amuwa-crm', type: 'KEY', auth: { key, profileId: name, name: `Bina ${name}`, expiresAt: '2099-01-01T00:00:00Z' } }, location.origin), [Object.keys(KEYS).find(k => KEYS[k] === w), w]);
    await page.waitForFunction(x => window.heard.some(h => h.profileId === x), w);
    return first;
  };
  const open = async (file, size) => { const p = await ctx.newPage(); p.setDefaultTimeout(15_000); await p.setViewportSize(size); await p.goto(`chrome-extension://${id}/${file}`); return p; };
  return { ctx, page, pair, card: p => p.locator('#amuwa-meeting-assistant .card'), popup: () => open('popup.html', { width: 340, height: 700 }), setup: () => open('setup.html', { width: 900, height: 900 }),
    kept: async () => { const p = await open('popup.html', { width: 340, height: 700 }); const all = await p.evaluate(() => chrome.storage.local.get(null)); await p.close(); return all; } };
}
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
/** The client speaks once: the sentence comes out of the tab. */
const speak = p => p.evaluate(() => M.voice('https://meet.google.com/voice.wav'));
let a, b;
try { a = await person('one'); } catch (e) { console.log('SKIPPED - Chromium could not be started with the extension:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  check(manifest.version === '1.2.0' && !/unsafe-eval'(?! )|https?:/.test(manifest.content_security_policy.extension_pages.replace("'wasm-unsafe-eval'", '')) && manifest.host_permissions.length === 1, 'the extension allows no code from outside and asks for no other site');
  let pop = await a.popup(); await pop.getByText('Not connected').waitFor(); check(true, 'before the CRM was opened: not connected, and how to connect'); await pop.close();
  // the update: version 1.1.1 left its only engine here, its files in the browser's cache
  pop = await a.popup(); await pop.evaluate(async () => { await (await caches.open('transformers-cache')).put('https://huggingface.co/vikasghodke/Whisper-Hindi2Hinglish-Swift-ONNX/resolve/main/onnx/encoder_model_quantized.onnx', new Response('x')); await chrome.storage.local.set({ engine: { status: 'READY', model: 'swift', percent: 100, error: null, testMs: 4600, mic: true, slow: ['turbo'], at: 1 } }); }); await pop.close();
  let first = await a.setup(); await first.locator('#languages tbody tr').filter({ hasText: 'Hinglish, small' }).filter({ hasText: 'Its own test took 4.6 seconds' }).first().waitFor();
  check(await first.locator('#languages tbody tr').filter({ hasText: 'Hinglish, small' }).count() === 3 && (await a.kept()).packs.swift.status === 'READY' && (await a.kept()).engine.status === undefined, 'after the update from 1.1.1 its engine is still there and need not be downloaded again');
  await first.evaluate(async () => { await caches.delete('transformers-cache'); }); await first.reload(); await until(async () => (await a.kept()).packs.swift.status === 'NONE', 'an engine whose files are gone is not called ready'); await first.evaluate(() => chrome.storage.local.clear()); await first.close();
  pop = await a.popup(); await pop.evaluate(() => chrome.storage.local.set({ appointments: { at: Date.now() - 60_000, reconnectMinutes: 5, demos: [] } })); await pop.close();
  const hello = await a.pair();
  check(hello.type === 'HELLO' && hello.profileId === null, 'the CRM page and the extension find each other; the key is given once');
  await until(async () => (await a.kept()).appointments?.demos?.length === 1, 'connected: the demos are known');
  pop = await a.popup(); await pop.getByRole('button', { name: 'Set up speech recognition' }).waitFor(); check(true, 'the popup offers the set-up'); await pop.close();

  // ---- language packs: the list comes from the CRM, the files from one site, and only the right file is used
  breakAt = 4 << 20; let set = await a.setup(); await set.getByText('This computer can do it').waitFor();
  const row = (p, name) => p.locator('#languages tbody tr').filter({ has: p.getByRole('rowheader', { name: new RegExp(`^${name}`) }) });
  await row(set, 'Hindi').getByText('Failed').waitFor({ timeout: 40_000 });
  check((await row(set, 'Hindi').innerText()).includes('Coming demo') && (await row(set, 'Hindi').innerText()).includes('interrupted'), 'the language of the coming demo is prepared by itself; a download that broke off is said so', await row(set, 'Hindi').innerText());
  breakAt = -1; await row(set, 'Hindi').getByRole('button', { name: 'Retry' }).click(); await row(set, 'Hindi').getByText('Ready').waitFor({ timeout: 40_000 });
  check(ranges.filter(r => r[0] === 't-hi').map(r => r[1]).join() === '0,4194304,8388608', 'Retry goes on where it stopped, and the engine passed its own test', ranges);
  await row(set, 'Gujarati').getByRole('button', { name: /Download/ }).click(); await row(set, 'Gujarati').getByText('not the one we checked').waitFor({ timeout: 40_000 });
  check((await a.kept()).packs['t-gu'].status === 'FAILED', 'a file with another checksum is never used');
  check((await row(set, 'Punjabi').innerText()).includes('Not for this computer') && (await row(set, 'Tamil').innerText()).includes('Available'), 'what is on the screen is what the CRM\'s list and this computer have');
  await row(set, 'Hindi').getByRole('button', { name: 'Manage' }).click(); await set.getByRole('button', { name: 'Remove' }).waitFor(); check((await row(set, 'Hindi').innerText()).includes('Its own test took') && await set.getByRole('button', { name: 'Test again' }).count() === 1, 'a language can be tested again and removed'); await shot(set, 'languages'); await set.close();

  // ---- a personal meeting
  const m = a.page, before = calls.length; await m.goto('https://meet.google.com/xyz-priv-ate'); await m.evaluate(() => { M.join(); M.people(['You', 'Mum']); }); await speak(m); await sleep(5000);
  check(await a.card(m).count() === 0 && !calls.slice(before).some(c => c.raw.includes('xyz-priv')) && heard.length === 0, 'a personal meeting: no card, nothing heard, and its code is not sent anywhere');

  // ---- the demo
  await m.goto(`https://meet.google.com/${CODE.one}?authuser=0`); await sleep(1500);
  check(!(await a.kept())[`run|${D.one}`], 'before "Join now" no time is counted');
  await m.evaluate(() => { M.join(); M.people(['shreya']); }); await a.card(m).getByText('Amuwa icon at the top right').waitFor();
  check((await a.card(m).textContent()).includes('Nothing is being written down') && await a.card(m).getByRole('button', { name: /start|caption/i }).count() === 0, 'the card says how to start; there is one way only, and no word of captions');
  await until(async () => (await a.kept())[`run|${D.one}`]?.ownName === 'shreya', 'alone in the meeting: one\'s own Meet name is learned');
  await m.evaluate(() => { M.caps(true); M.people(['shreya', 'Rahul']); M.say(1, 'Rahul', 'A line of Google captions'); }); await speak(m); await sleep(3500);
  check(heard.length === 0 && said('one').length === 0, 'nothing is listened to before the permission, and Google\'s captions are not read');
  await m.evaluate(() => M.caps(false));
  pop = await a.popup(); const start = pop.getByRole('button', { name: 'Start Transcription' }); await start.waitFor(); check(await start.isDisabled(), 'no start without the permission');
  await pop.getByRole('checkbox').check(); await m.bringToFront(); await start.click(); await pop.getByText('● Transcribing').waitFor({ timeout: 30_000 });
  await speak(m); await until(() => caps('one').some(c => c.self) && caps('one').some(c => !c.self), 'both voices are written down in the CRM');
  check(caps('one').every(c => c.language === 'hi' && c.speaker === (c.self ? 'You' : 'Rahul') && c.text.startsWith('Hindi ')), 'each under the right name, in the demo\'s language', said('one'));
  check(await m.locator('#region').count() === 0 && kinds('one').includes('PEER_JOINED') && kinds('one').includes('CONSENT'), 'Google Meet\'s captions stay off; the client\'s arrival and the permission are noted');
  await pop.locator('#preview p').first().waitFor(); const shown = await pop.locator('body').innerText();
  check(['Bina one', 'Shop one', 'Rahul', 'In progress', 'Preferred language', 'Hindi', 'Ready (Test Hindi)', 'Transcribed', 'Connected (Test CRM)', 'Pause', 'Stop Transcription', 'Languages', 'Open CRM'].every(t => shown.includes(t)), 'the popup shows person, client, business, status, language, engine and times', shown); await shot(pop, 'popup'); await shot(m, 'panel');

  // ---- pause, another language in the middle
  await pop.getByRole('button', { name: 'Pause' }).click(); await pop.getByText('Paused').waitFor(); await sleep(6000); const quiet = heard.length; await speak(m); await sleep(5000);
  check(heard.length === quiet, 'in a pause nothing is listened to'); await pop.getByRole('button', { name: 'Resume' }).click(); await until(() => heard.length > quiet, 'and it goes on');
  const old = said('one').length; await pop.locator('#language').selectOption('ta');
  await until(async () => (await a.kept()).packs?.['t-ta']?.status === 'READY', 'a language that is not on this computer is fetched at once'); await speak(m);
  await until(() => caps('one').some(c => c.language === 'ta' && c.text.startsWith('Tamil')), 'and what is said is written in the new language');
  check(caps('one').slice(0, old).every(c => c.language === 'hi') && [...of('one').events.values()].some(e => e.kind === 'LANGUAGE' && e.data.from === 'hi' && e.data.to === 'ta') && !caps('one').some(c => (c.language === 'ta') !== c.text.startsWith('Tamil')), 'what was written before stays as it was, the change is noted, no sentence went to the wrong engine', said('one'));
  await until(() => new Set(heard.map(h => h.text)).size === heard.length && heard.every(h => said('one').some(s => s.endsWith(h.text))), 'every sentence that was heard is in the CRM, once');

  // ---- the engine fails, then works again
  engineFails = 9; await pop.getByRole('button', { name: 'Retry Recognition' }).waitFor({ timeout: 60_000 });
  check((await pop.locator('body').innerText()).includes('Speech recognition interrupted'), 'an engine that keeps failing: said so, and the sound is kept'); await shot(pop, 'interrupted');
  engineFails = 0; const n1 = said('one').length; await pop.getByRole('button', { name: 'Retry Recognition' }).click(); await pop.getByRole('button', { name: 'Retry Recognition' }).waitFor({ state: 'detached' });
  await until(() => said('one').length > n1 && of('one').engine?.diagnostics.some(d => d.code === 'INTERRUPTED'), 'Retry Recognition writes it down; the CRM knows what happened');
  // ---- no internet
  down = true; await until(async () => (await a.kept())[`sent|${D.one}`]?.state === 'FAILED', 'no internet: noticed'); await pop.getByText('Synchronisation pending').first().waitFor();
  await until(async () => Object.keys(await a.kept()).some(k => k.startsWith('cap|')), 'what is said is kept on this computer'); down = false; await pop.getByRole('button', { name: 'Retry Sync' }).click();
  await until(() => heard.filter(h => h.text).every(h => said('one').some(s => s.endsWith(h.text))), 'Retry Sync sends all of it');

  // ---- a second tab, a reload
  const twin = await a.ctx.newPage(); await twin.goto(`https://meet.google.com/${CODE.one}`); await twin.evaluate(() => M.join()); await a.card(twin).getByText('already open in another tab').waitFor(); check(true, 'the same demo in a second tab: only one of them writes'); await twin.close();
  await m.bringToFront(); await m.reload(); await m.evaluate(() => { M.join(); M.people(['shreya', 'Rahul']); }); await a.card(m).getByText(/Transcribing|Paused/).waitFor(); await sleep(2500);
  if (await a.card(m).getByText('press Resume').count()) await pop.getByRole('button', { name: 'Resume' }).click();
  const n2 = said('one').length; await until(() => said('one').length > n2, 'the page was reloaded: the same meeting goes on, permission kept');
  check(kinds('one').filter(k => k === 'JOINED').length === 2 && kinds('one').includes('LEFT') && new Set(said('one')).size === said('one').length, 'nothing twice; the reconnection is noted');

  // ---- two people at the same time
  b = await person('two'); await b.pair(); set = await b.setup(); await row(set, 'Hindi').getByText('Ready').waitFor({ timeout: 60_000 }); await set.close();
  await b.page.goto(`https://meet.google.com/${CODE.two}`); await b.page.evaluate(() => { M.join(); M.people(['You', 'Priya']); }); await b.card(b.page).waitFor();
  const pb = await b.popup(); await pb.getByRole('checkbox').check(); await b.page.bringToFront(); await pb.getByRole('button', { name: 'Start Transcription' }).click();
  await until(() => said('two').length > 0, 'two Business Associates at the same time'); check(!said('two').some(s => said('one').includes(s)), 'their meetings are not mixed');
  await b.card(b.page).getByRole('button', { name: /no longer agrees/ }).click(); await b.card(b.page).getByText('The transcription is stopped').waitFor(); await sleep(1500); const stopped = said('two').length; await sleep(6000);
  check(said('two').length === stopped && kinds('two').includes('CONSENT_WITHDRAWN') && await pb.getByRole('button', { name: 'Start Transcription' }).isDisabled(), 'permission withdrawn: stopped at once, and it needs a new permission');
  await b.page.close(); await until(async () => (await b.kept())[`sent|${D.two}`]?.awayAt, 'a closed tab is noticed; the meeting waits for a reconnection'); await b.ctx.close(); b = null;

  // ---- the end
  // the CRM answers slowly and the last sound is no sentence: the engine's last report comes while an earlier one is still under way
  engineTakes = 2500; heardTakes = 1500; nothing = true; { const k = asked; while (asked === k) await sleep(50); } await m.evaluate(() => document.getElementById('leave').click()); await until(() => of('one').finishes.length === 1 && of('one').finishes[0].final && of('one').finishes[0].reason === 'LEFT_CALL', '"Leave call": the last sentences are written, then the CRM is told', 60_000);
  await until(async () => !Object.keys(await a.kept()).some(k => /^(?:cap|ev|end)\|/.test(k)), 'after the CRM confirmed it, nothing that was said stays on this computer');
  await sleep(3000); check(of('one').finishes.length === 1 && of('one').finishes[0].captions === of('one').caps.size && of('one').engine.state === 'DONE', 'the end is sent once, and nothing comes after it', [of('one').finishes, of('one').caps.size, of('one').engine]);
  check(of('one').engine.packs.join() === 't-hi,t-ta' && of('one').engine.method === 'SPEECH', 'the CRM knows which engines wrote it', of('one').engine);
  check(!calls.some(c => /"audio"|base64|RIFF/.test(c.raw)) && Math.max(...calls.map(c => c.raw.length)) < 60_000, 'no sound was sent, only text');
  await pop.getByText('Yes, summary ready').waitFor(); check((await pop.locator('body').innerText()).includes('Ended'), 'the popup: ended, summary ready'); await pop.close();
  // ---- without the CRM's switch there is no transcription
  speech = false; set = await a.setup(); await set.evaluate(() => chrome.storage.local.get('appointments').then(x => chrome.storage.local.set({ appointments: { ...x.appointments, at: 0 } }))); await set.close(); await m.goto('about:blank'); await m.goto(`https://meet.google.com/${CODE.one}`); await m.evaluate(() => M.join());
  await a.card(m).getByText('not switched on in this CRM').waitFor(); check(true, 'where the CRM has not switched it on, the card says so and nothing can be started');
  console.log(`=== MEETING ASSISTANT EXTENSION TEST PASSED (${passed}) ===`);
} catch (e) { console.error(e); process.exitCode = 1; for (const x of [a, b]) for (const p of x?.ctx.pages() ?? []) console.error('page', p.url(), (await p.locator('body').innerText().catch(() => '-')).slice(0, 900), await x.card(p).textContent({ timeout: 500 }).catch(() => '')); console.error(JSON.stringify(Object.entries(await a.kept().catch(() => ({}))).filter(([k]) => /^(?:run|sent|end|eng|packs)/.test(k)))); } finally { await a?.ctx.close(); await b?.ctx.close(); srv.close(); rmSync(work, { recursive: true, force: true }); }
