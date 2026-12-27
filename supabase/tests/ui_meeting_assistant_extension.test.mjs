// The Chrome extension "Amuwa Meeting Assistant", loaded in a real Chromium, on a STAND-IN for the Google Meet page (ui/fake_meet.html), not in a real meeting:
// connecting from the CRM, finding the demo, permission first, captions that grow, pause, language, no captions, no internet, reload, closed tab, leaving,
// a personal meeting, two tabs, two Business Associates, the popup. The CRM is a fake; with E2E_API / E2E_KEY_1 / E2E_KEY_2 the calls go to a real API instead.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) { try { ({ chromium } = require(p)); break; } catch { /* next */ } }
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Meeting Assistant extension test did not run'); process.exit(0); }
const real = process.env.E2E_API, work = mkdtempSync(path.join(os.tmpdir(), 'ama-')), sleep = ms => new Promise(r => setTimeout(r, ms));
const D = JSON.parse(process.env.E2E_DEMOS ?? '{"one":"11111111-1111-4111-8111-111111111111","two":"22222222-2222-4222-8222-222222222222"}');
const KEYS = { [process.env.E2E_KEY_1 ?? `crmma_${'a'.repeat(43)}`]: 'one', [process.env.E2E_KEY_2 ?? `crmma_${'b'.repeat(43)}`]: 'two' };
const CODE = { one: 'aaa-bbbb-one', two: 'aaa-bbbb-two' }, soon = m => new Date(Date.now() + m * 60_000).toISOString();
const STARTS = soon(5), ENDS = soon(35), sessions = new Map(), calls = [];
let down = false, speech = false;
/** With a real API: what was sent to it, kept here too. */
const note = (who, p, b) => { const s = who && sessions.get(D[who]); if (!s || !b) return; for (const e of b.events ?? []) s.events.set(e.id, e); for (const c of b.captions ?? []) if ((s.caps.get(c.id)?.version ?? 0) < c.version) s.caps.set(c.id, c); if (p.endsWith('/finish')) s.finishes.push(b); if (p === '/sessions') s.opens++; };
const fake = { caps: s => [...s.caps.values()].sort((a, b) => a.seq - b.seq), of: w => sessions.get(D[w]) ?? { caps: new Map(), events: new Map(), finishes: [], opens: 0 } };
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let raw = ''; for await (const c of req) raw += c;
  const send = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: { code: 'X', message: data } })); };
  if (!u.pathname.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>CRM</title><h1>CRM</h1>'); }
  if (down) return req.socket.destroy();
  const p = u.pathname.replace('/api/v1/integrations/meet-assistant', ''), who = KEYS[(req.headers.authorization ?? '').slice(7)], b = raw ? JSON.parse(raw) : null;
  calls.push({ who, p, b, raw });
  if (real) { note(who, p, b); const r = await fetch(real + u.pathname, { method: req.method, headers: { authorization: req.headers.authorization, 'content-type': 'application/json' }, body: raw || undefined }), t = await r.text(); if (!r.ok) console.log('   API', r.status, t.slice(0, 200)); res.writeHead(r.status, { 'content-type': 'application/json' }); return res.end(t); }
  if (!who) return send('This browser is not connected to the CRM any more.', 403);
  if (p === '/appointments') return send({ associate: { id: who, name: `Bina ${who}` }, reconnectMinutes: 5, speech, demos: [{ demoId: D[who], code: CODE[who], clientName: 'Rahul', businessName: `Shop ${who}`, language: 'hi', startsAt: STARTS, endsAt: ENDS, joinedFromCrmAt: null }] });
  if (p === '/sessions') { if (b.demoId !== D[who]) return send('This demo is not booked with you any more.', 404); const s = sessions.get(b.demoId) ?? { caps: new Map(), events: new Map(), finishes: [], opens: 0 }; s.opens++; sessions.set(b.demoId, s); return send({ sessionId: b.demoId, nextSeq: 0 }); }
  const s = sessions.get(p.split('/')[2]);
  if (p.endsWith('/sync')) { for (const e of b.events) s.events.set(e.id, e); if (b.captions.length && ![...s.events.values()].some(e => e.kind === 'CONSENT')) return send('No permission', 403); for (const c of b.captions) if ((s.caps.get(c.id)?.version ?? 0) < c.version) s.caps.set(c.id, c); return send({ sessionId: p.split('/')[2], finalised: false, meetingStatus: 'IN_PROGRESS', summaryStatus: 'PENDING' }); }
  s.finishes.push(b); return send({ summaryStatus: 'GENERATED', meetingStatus: 'COMPLETED' });
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const crm = `http://127.0.0.1:${srv.address().port}`;
writeFileSync(path.join(work, 'config.json'), JSON.stringify({ crmUrl: crm, environment: 'Test CRM' }));
execFileSync('node', ['scripts/build-extension.mjs', `--config=${path.join(work, 'config.json')}`, `--out=${path.join(work, 'ext')}`]);
const ext = path.join(work, 'ext', 'amuwa-meeting-assistant'), meet = readFileSync('supabase/tests/ui/fake_meet.html', 'utf8');
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
const until = async (fn, name, ms = 25_000) => { const t = Date.now(); let last; while (Date.now() - t < ms) { last = await fn(); if (last) return check(true, name); await sleep(200); } check(false, name, { waited: ms }); };
const said = w => fake.caps(fake.of(w)).map(c => `${c.speaker}: ${c.text}`), kinds = w => [...fake.of(w).events.values()].sort((a, b) => a.at.localeCompare(b.at)).map(e => e.kind);
if (real) for (const w of ['one', 'two']) sessions.set(D[w], { caps: new Map(), events: new Map(), finishes: [], opens: 0 });

async function person(w) {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(work, 'p-')), { channel: 'chromium', executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`], viewport: { width: 1280, height: 800 } });
  await ctx.route('https://meet.google.com/**', r => r.fulfill({ contentType: 'text/html', body: meet }));
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 20_000 }), id = new URL(sw.url()).host;
  const page = await ctx.newPage(); page.setDefaultTimeout(10_000);
  const pair = async () => {
    await page.goto(crm);
    await page.evaluate(() => { window.heard = []; window.addEventListener('message', e => { if (e.data?.source === 'amuwa-meeting-assistant') window.heard.push(e.data); }); window.postMessage({ source: 'amuwa-crm', type: 'WHO' }, location.origin); });
    await page.waitForFunction(() => window.heard.length > 0);
    const first = await page.evaluate(() => window.heard[0]);
    await page.evaluate(([key, name]) => window.postMessage({ source: 'amuwa-crm', type: 'KEY', auth: { key, profileId: name, name: `Bina ${name}`, expiresAt: '2099-01-01T00:00:00Z' } }, location.origin), [Object.keys(KEYS).find(k => KEYS[k] === w), w]);
    await page.waitForFunction(n => window.heard.some(h => h.profileId === n), w);
    return first;
  };
  return { ctx, id, page, pair, card: p => p.locator('#amuwa-meeting-assistant .card'), kept: async () => { const p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/popup.html`); const all = await p.evaluate(() => chrome.storage.local.get(null)); await p.close(); return all; },
    popup: async () => { const p = await ctx.newPage(); await p.setViewportSize({ width: 320, height: 560 }); await p.goto(`chrome-extension://${id}/popup.html`); return p; } };
}
let a, b;
try { a = await person('one'); } catch (e) { console.log('SKIPPED - Chromium could not be started with the extension:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  let pop = await a.popup();
  await pop.getByText('Not connected').waitFor(); check(true, 'before the CRM was opened: not connected, and how to connect'); await pop.close();
  const hello = await a.pair();
  check(hello.type === 'HELLO' && hello.profileId === null, 'the CRM page and the extension find each other; the key is given once');
  await until(async () => Array.isArray((await a.kept()).appointments?.demos), 'connected: the demos are known');

  // ---- a personal meeting
  const m = a.page, before = calls.length; await m.goto('https://meet.google.com/xyz-priv-ate'); await m.evaluate(() => { M.join(); M.people(['You', 'Mum']); M.caps(true); M.say(1, 'Mum', 'This is private'); });
  await sleep(5000);
  check(await a.card(m).count() === 0 && !JSON.stringify(await a.kept()).includes('private') && !calls.slice(before).some(c => c.raw.includes('xyz-priv')), 'a personal meeting: no card, nothing kept, and its code is not sent anywhere');

  // ---- the demo
  await m.goto(`https://meet.google.com/${CODE.one}?authuser=0`); await sleep(1500);
  check(!(await a.kept())[`run|${D.one}`], 'before "Join now" no time is counted');
  await m.evaluate(() => M.join()); await a.card(m).waitFor();
  check((await a.card(m).textContent()).includes('Nothing is being written down') && await a.card(m).getByRole('button', { name: 'Start transcription' }).isDisabled(), 'in the demo: the question for permission, and no start without it');
  await m.evaluate(() => { M.caps(true); M.people(['You', 'Rahul']); M.say(1, 'Rahul', 'Said before anyone agreed'); }); await sleep(2500);
  check(!Object.keys(await a.kept()).some(k => k.startsWith('cap|')) && said('one').length === 0, 'captions on the screen are not collected before the permission');
  await m.evaluate(() => M.caps(false));
  await a.card(m).getByRole('checkbox').check(); await a.card(m).getByRole('button', { name: 'Start transcription' }).click();
  await a.card(m).getByText('Transcribing').waitFor(); await m.locator('#region').waitFor({ state: 'attached' });
  check(true, 'captions are switched on by the extension, and a red sign shows it');
  await until(() => m.evaluate(() => M.lang === 'Hindi'), 'the demo\'s language is chosen in Meet');
  for (const t of ['We provide', 'We provide WhatsApp', 'We provide WhatsApp automation', 'We provide WhatsApp automation for businesses.']) { await m.evaluate(x => M.say(2, 'You', x), t); await sleep(120); }
  await m.evaluate(() => M.say(3, 'Rahul', 'हमें वेबसाइट चाहिए, बजट ₹25,000 है।')); await m.evaluate(() => M.say(4, 'You', 'Good.')); await m.evaluate(() => M.say(5, 'Rahul', 'Yes.')); await m.evaluate(() => M.say(6, 'You', 'Fine.')); await m.evaluate(() => M.say(7, 'Rahul', 'Yes.'));
  const want = ['You: We provide WhatsApp automation for businesses.', 'Rahul: हमें वेबसाइट चाहिए, बजट ₹25,000 है।', 'You: Good.', 'Rahul: Yes.', 'You: Fine.', 'Rahul: Yes.'];
  await until(() => said('one').join('|') === want.join('|'), 'in the CRM: each sentence once, both "Yes.", the names and the amount as Meet showed them');
  check(fake.caps(fake.of('one'))[0].self === true && kinds('one').includes('PEER_JOINED'), 'who is the Business Associate and that the client came is known');

  // ---- pause, language
  await a.card(m).getByRole('button', { name: 'Pause' }).click(); await a.card(m).getByText('Paused').waitFor();
  await m.evaluate(() => M.say(8, 'Rahul', 'Off the record')); await sleep(1500);
  await a.card(m).getByRole('button', { name: 'Resume' }).click(); await a.card(m).getByText('Transcribing').waitFor(); await sleep(300);
  await m.evaluate(() => M.say(9, 'Rahul', 'Back again now'));
  await a.card(m).getByRole('combobox').selectOption('mr');
  await until(() => m.evaluate(() => M.lang === 'Marathi (India)'), 'the language is changed during the meeting');
  await m.evaluate(() => M.say(10, 'Rahul', 'आम्हाला किंमत सांगा'));
  await until(() => said('one').includes('Rahul: आम्हाला किंमत सांगा'), 'it goes on in the new language');
  check(!said('one').join().includes('Off the record') && said('one').includes('Rahul: Back again now') && want.every(w => said('one').includes(w)) && fake.caps(fake.of('one')).at(-1).language === 'mr' && kinds('one').includes('LANGUAGE'), 'what was said in the pause is missing, everything before is still there, the change is noted');
  pop = await a.popup(); await pop.getByText('● Transcribing').waitFor();
  const shown = await pop.locator('body').textContent();
  check(['Bina one', 'Shop one', 'Rahul', 'In progress', 'Marathi', 'Connected (Test CRM)', 'Pause Transcription', 'Stop Transcription', 'Open CRM'].every(t => shown.includes(t)) && /\d\d:\d\d/.test(shown), 'the popup shows the person, client, business, status, language and duration', shown);
  if (process.env.SHOTS) { await pop.screenshot({ path: `${process.env.SHOTS}/popup.png` }); await m.screenshot({ path: `${process.env.SHOTS}/panel.png` }); }
  await pop.close();

  // ---- captions disappear, the internet goes
  await m.evaluate(() => { M.broken = true; M.caps(false); });
  await a.card(m).getByRole('alert').waitFor(); check((await a.card(m).textContent()).includes('nothing is being written down'), 'captions gone: a clear warning');
  await m.evaluate(() => { M.broken = false; M.caps(true); }); await a.card(m).getByRole('alert').waitFor({ state: 'detached' });
  await until(() => kinds('one').includes('CAPTIONS_LOST') && kinds('one').includes('CAPTIONS_BACK'), 'the gap is noted with its times');
  down = true; await m.evaluate(() => M.say(20, 'Rahul', 'Said without internet'));
  await until(async () => (await a.kept())[`sent|${D.one}`]?.state === 'FAILED', 'no internet: said so');
  check(Object.entries(await a.kept()).some(([k, v]) => k.startsWith('cap|') && v.text === 'Said without internet'), 'and what was said is kept on this computer');
  pop = await a.popup(); await pop.getByRole('button', { name: 'Retry Sync' }).waitFor(); down = false; await pop.getByRole('button', { name: 'Retry Sync' }).click();
  await until(() => said('one').includes('Rahul: Said without internet'), 'Retry Sync sends it'); await pop.close();
  await until(async () => !Object.keys(await a.kept()).some(k => k.startsWith('cap|')), 'after the CRM confirmed it, nothing that was said stays on this computer');

  // ---- a second tab, a reload
  const twin = await a.ctx.newPage(); await twin.goto(`https://meet.google.com/${CODE.one}`); await twin.evaluate(() => M.join()); await a.card(twin).getByText('already open in another tab').waitFor(); check(true, 'the same demo in a second tab: only one of them writes'); await twin.close();
  await m.reload(); await m.evaluate(() => { M.join(); M.people(['You', 'Rahul']); }); await a.card(m).getByText('Transcribing').waitFor();
  await m.locator('#region').waitFor({ state: 'attached' }); await m.evaluate(() => M.say(30, 'Rahul', 'After the reload'));
  await until(() => said('one').includes('Rahul: After the reload'), 'the page was reloaded: the same meeting goes on, permission kept');
  check(new Set(said('one').filter(x => x !== 'Rahul: Yes.')).size === said('one').filter(x => x !== 'Rahul: Yes.').length && kinds('one').filter(k => k === 'JOINED').length === 2 && kinds('one').includes('LEFT'), 'nothing twice; the reconnection is noted', said('one'));

  // ---- two people at the same time
  b = await person('two'); await b.pair(); await b.page.goto(`https://meet.google.com/${CODE.two}`); await b.page.evaluate(() => { M.join(); M.people(['You', 'Priya']); });
  await b.card(b.page).getByRole('checkbox').check(); await b.card(b.page).getByRole('button', { name: 'Start transcription' }).click(); await b.page.locator('#region').waitFor({ state: 'attached' });
  await Promise.all([b.page.evaluate(() => M.say(1, 'Priya', 'We run a restaurant in Pune')), m.evaluate(() => M.say(31, 'Rahul', 'Please send the quotation tomorrow'))]);
  await until(() => said('two').includes('Priya: We run a restaurant in Pune') && said('one').includes('Rahul: Please send the quotation tomorrow'), 'two Business Associates at the same time');
  check(said('two').length === 1 && !said('one').join().includes('restaurant'), 'their meetings are not mixed');

  // ---- the end
  await m.evaluate(() => { M.say(32, 'You', 'Thank you, I will send it.'); document.getElementById('leave').click(); });
  await until(() => fake.of('one').finishes.length === 1 && fake.of('one').finishes[0].final && fake.of('one').finishes[0].reason === 'LEFT_CALL', '"Leave call": the CRM is told at once');
  await until(async () => said('one').at(-1) === 'You: Thank you, I will send it.' && !Object.keys(await a.kept()).some(k => /^(?:cap|ev|end)\|/.test(k)), 'the last words are there, nothing waits any more');
  await sleep(3000); check(fake.of('one').finishes.length === 1, 'the end is sent once');
  pop = await a.popup(); await pop.getByText('Yes, summary ready').waitFor(); check((await pop.locator('body').textContent()).includes('Ended'), 'the popup: ended, summary ready'); await pop.close();
  // someone no longer agrees
  await b.card(b.page).getByRole('button', { name: /no longer agrees/ }).click(); await b.card(b.page).getByText('The transcription is stopped').waitFor();
  await b.page.evaluate(() => M.say(5, 'Priya', 'Said after no')); await sleep(2500);
  check(!said('two').join().includes('Said after no') && kinds('two').includes('CONSENT_WITHDRAWN') && await b.card(b.page).getByRole('button', { name: 'Start again' }).isDisabled(), 'permission withdrawn: stopped at once, and it needs a new permission');
  await b.page.close();
  await until(async () => { const p = await b.kept(); return p[`sent|${D.two}`]?.awayAt; }, 'a closed tab is noticed; the meeting waits for a reconnection');
  // ---- the speech engine: what a person meets before and at the start (its recognition: meeting_speech_browser.mjs)
  if (!real) {
    await a.page.goto('about:blank');
    const c = await person('one'); await c.ctx.addInitScript(() => Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 })); await c.pair();
    const store = async v => { const p = await c.ctx.newPage(); await p.goto(`chrome-extension://${c.id}/setup.html`); await p.getByText('This computer').first().waitFor(); await p.evaluate(x => chrome.storage.local.set(x), v); return p; };
    // as an older version left it: nothing is known of the speech engine
    const old = await store({ appointments: { at: Date.now() - 60_000, reconnectMinutes: 5, demos: [] } }); await old.close(); speech = true;
    pop = await c.popup(); await pop.getByRole('button', { name: 'Set up speech recognition' }).waitFor(); check(true, 'after an update the popup offers the set-up without a new connection'); await pop.close();
    const ready = { status: 'READY', model: 'turbo-f16', percent: 100, error: null, testMs: 23_100, mic: true, slow: ['turbo-f16'], at: Date.now() };
    const set = await store({ engine: ready }); await set.reload(); await set.getByText('too slow for a live meeting').waitFor();
    check((await set.locator('#engine').textContent()).includes('Choose "Hinglish, small (trial)"') && (await set.locator('#model').innerText()).includes('Hinglish, small (trial), about 105 MB (recommended)'), 'too slow in its own test: said so, and the smaller engine is recommended', await set.locator('body').innerText()); await set.close();
    const g = c.page; await g.goto(`https://meet.google.com/${CODE.one}`); await g.evaluate(() => { M.join(); M.people(['shreya']); });
    await c.card(g).getByText('Amuwa icon at the top right').waitFor();
    check(await c.card(g).getByRole('button', { name: /^Start/ }).count() === 0 && await c.card(g).getByRole('checkbox').count() === 0, 'the speech engine is ready: the card has no Start button of its own');
    if (process.env.SHOTS) await g.screenshot({ path: `${process.env.SHOTS}/card-new.png` });
    await until(async () => (await c.kept())[`run|${D.one}`]?.ownName === 'shreya', 'alone in the meeting: one\'s own Meet name is learned');
    await g.evaluate(() => M.people(['shreya', 'Rahul'])); await sleep(2500); check((await c.kept())[`run|${D.one}`].ownName === 'shreya', 'and it stays when the client comes');
    await c.card(g).getByRole('button', { name: /captions instead/ }).click(); check(await c.card(g).getByRole('button', { name: /^Start/ }).isDisabled(), 'captions can still be chosen, and need the permission');
    await c.card(g).getByRole('button', { name: 'Use the speech engine instead' }).click(); check(await c.card(g).getByRole('button', { name: /^Start/ }).count() === 0, 'and back');
    await c.ctx.close();
  }
  console.log(`=== MEETING ASSISTANT EXTENSION TEST PASSED (${passed}) ===`);
} catch (e) { console.error(e); process.exitCode = 1; for (const x of [a, b]) for (const p of x?.ctx.pages() ?? []) console.error('page', p.url(), await x.card(p).textContent({ timeout: 500 }).catch(() => '-')); console.error(JSON.stringify(Object.entries(await a.kept()).filter(([k]) => /^(?:run|sent|end)/.test(k)))); } finally { await a?.ctx.close(); await b?.ctx.close(); srv.close(); rmSync(work, { recursive: true, force: true }); }
