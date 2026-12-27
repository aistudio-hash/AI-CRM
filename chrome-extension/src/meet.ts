import { CaptionTracker } from '../../shared/meetAssistant/captions';
import { captionLanguage } from '../../shared/meetAssistant/languages';
import type { MeetAppointment } from '../../shared/contracts';
import type { MeetEventKind } from '../../shared/meetAssistant/timeline';
import { captionRegion, captionRows, captionsOn, chooseLanguage, inCall, leaveButton, meetCode, micMuted, otherNames, others, turnCaptionsOn, voiceNames } from './meetDom';
import { get, put, type Appointments, type Auth, type Command, type EngineSetup, type EngineState, type End, type Method, type Message, type Run, type Sent, type StoredEvent } from './shared';
import { Panel } from './panel';

/**
 * In a Google Meet page. It does nothing unless the meeting's code is one of the person's own demos (compared here: the code of any other meeting is not
 * sent anywhere), collects captions only between "everyone agrees" and pause, stop or withdrawal, and writes all it collects to the browser's storage at once.
 */
const TICK = 1000, HEARTBEAT = 10_000, GONE = 6000;
const send = (m: Message) => { try { return chrome.runtime.sendMessage(m).catch(() => undefined); } catch { return Promise.resolve(undefined); } };
const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };

let demo: MeetAppointment | null = null;
let run: Run | null = null;
let tracker: CaptionTracker | null = null;
let observer: MutationObserver | null = null, observed: Element | null = null;
let looking = false, lookedAt = 0, code: string | null = null, left = false, goneSince = 0, saidAt = 0, lostAt = 0, triedCaptions = 0, peers: boolean | null = null, owner = true, busyLanguage = false;
let choices: MeetAppointment[] = [];
let tabId: number | null = null, me = '', controlled = '', controlledAt = 0, engine: EngineState | null = null;
/** Tells the hidden page what it may listen to. It stops by itself when this page falls silent. */
async function control(discard = false): Promise<boolean> {
  if (!run) return false;
  const names = voiceNames(otherNames(document), [me, run.ownName], others(document));
  const r = await chrome.runtime.sendMessage({ to: 'offscreen', type: 'CONTROL', demoId: run.demoId, discard, control: { capture: run.capture, muted: micMuted(document), language: run.language, others: names } }).catch(() => undefined) as { attached?: boolean; engine?: EngineState | null } | undefined;
  engine = r?.engine ?? engine;
  return !!r?.attached;
}

const event = (kind: MeetEventKind, at = new Date(), data?: StoredEvent['data']) => { const e: StoredEvent = { id: crypto.randomUUID(), kind, at: at.toISOString(), ...(data ? { data } : {}) }; return put(`ev|${demo!.demoId}|${e.id}`, e); };
const save = async () => { if (run) { run.aliveAt = Date.now(); run.seq = tracker?.nextSeq ?? run.seq; await put(`run|${run.demoId}`, run); } };
const over = (e: Omit<End, 'at'>) => put(`end|${demo!.demoId}`, { ...e, at: Date.now() } satisfies End);

const panel = new Panel({
  start: language => void start(language), pause: () => void pause(), resume: () => void resume(), stop: () => void stop(false), withdraw: () => void stop(true), language: l => void setLanguage(l), pick: id => { const d = choices.find(x => x.demoId === id); if (d) { choices = []; demo = d; } }
});

/** Which demo is this Meet? */
async function look(): Promise<void> {
  if (looking || !code || Date.now() - lookedAt < 20_000) return;
  looking = true; lookedAt = Date.now();
  try {
    if (!(await get<Auth>('auth'))) return;
    await send({ type: 'REFRESH' });
    const mine = ((await get<Appointments>('appointments'))?.demos ?? []).filter(d => d.code === code);
    const pressed = mine.filter(d => d.joinedFromCrmAt && Date.now() - Date.parse(d.joinedFromCrmAt) < 15 * 60_000);
    if (mine.length === 1) demo = mine[0]; else if (pressed.length === 1) demo = pressed[0]; else choices = mine;
  } finally { looking = false; }
}

async function joined(): Promise<void> {
  const old = await get<Run>(`run|${demo!.demoId}`), sent = await get<Sent>(`sent|${demo!.demoId}`);
  // the page was reloaded or closed without a word: the person was here until the last sign of life
  if (old?.inCall) { await event('LEFT', new Date(old.aliveAt)); if (old.capture === 'CAPTURING') await event('CAPTURE_OFF', new Date(old.aliveAt)); }
  await chrome.storage.local.remove(`end|${demo!.demoId}`);
  const same = !!old && old.startsAt === demo!.startsAt;
  run = {
    demoId: demo!.demoId, code: code!, clientName: demo!.clientName, businessName: demo!.businessName, startsAt: demo!.startsAt, inCall: true, joinedAt: new Date().toISOString(), before: same ? old!.before + (old!.inCall && old!.joinedAt ? (old!.aliveAt - Date.parse(old!.joinedAt)) / 1000 : 0) : 0,
    aliveAt: Date.now(), capture: same ? old!.capture : 'NOT_STARTED', captionsOn: false, consentAt: same ? old!.consentAt : null, language: same && old!.language ? old!.language : demo!.language, note: null, clientHere: false, seq: same ? old!.seq : 0, captions: same ? old!.captions : 0,
    method: same ? old!.method ?? 'CAPTIONS' : 'CAPTIONS', tabId, ownName: same ? old!.ownName ?? null : null
  };
  if (sent) await put(`sent|${demo!.demoId}`, { ...sent, done: false, awayAt: null } satisfies Sent);
  left = false; peers = null; tracker = null; lostAt = 0; triedCaptions = 0;
  await event('JOINED'); await save();
  // agreed to before the reconnection: it goes on. A speech engine that lost this tab needs one click, because Chrome asks for it
  if (run.capture === 'CAPTURING' && run.method === 'SPEECH' && !(await control())) { run.capture = 'PAUSED'; run.note = 'To go on, click the Amuwa icon at the top right of Chrome and press Resume.'; await save(); }
  else if (run.capture === 'CAPTURING') await collect();
  if (run?.method !== 'CAPTIONS' || (await get<EngineSetup>('engine'))?.status === 'READY') void chrome.runtime.sendMessage({ type: 'WARM' }).catch(() => undefined);
  void send({ type: 'POKE', demoId: run.demoId });
}
async function leftCall(reason: End['reason']): Promise<void> {
  if (!run) return;
  flush();
  if (run.method === 'SPEECH') { run.capture = run.capture === 'CAPTURING' ? 'STOPPED' : run.capture; await control(); if (run.capture === 'STOPPED') await event('CAPTURE_OFF'); }
  const r = run, now = new Date();
  r.before += r.joinedAt ? (now.getTime() - Date.parse(r.joinedAt)) / 1000 : 0; r.inCall = false; r.joinedAt = null; r.captionsOn = false;
  if (r.capture === 'CAPTURING') await event('CAPTURE_OFF', now);
  await event('LEFT', now); await save(); await over({ final: true, reason });
  observer?.disconnect(); observed = null; run = null; tracker = null;
  void send({ type: 'POKE', demoId: r.demoId });
  panel.ended();
}

/** The speech engine is allowed by the CRM and ready on this computer. */
const speechReady = async () => !!(await get<Appointments>('appointments'))?.speech && (await get<EngineSetup>('engine'))?.status === 'READY';

// ---- transcription
const rows = () => captionRows(document);
/** Begin (again) from here: what stands on the screen already is not collected. */
async function collect(): Promise<void> {
  if (!run) return;
  tracker = new CaptionTracker(run.seq, run.language, () => crypto.randomUUID()); tracker.baseline(rows());
  run.capture = 'CAPTURING'; run.note = null; lostAt = 0;
  await event('CAPTURE_ON'); await save();
  if (run.method === 'SPEECH') { tracker = null; await control(); return; }
  if (!captionsOn(document)) { triedCaptions = Date.now(); turnCaptionsOn(document); }
}
async function start(language: string | null, method: Method = 'CAPTIONS'): Promise<void> {
  if (!run || run.capture === 'CAPTURING') return;
  run.method = method;
  run.consentAt = new Date().toISOString();
  if (language) run.language = language;
  await event('CONSENT', new Date(), { language: run.language, method }); await collect();
  if (method === 'SPEECH') { void send({ type: 'POKE', demoId: run.demoId }); return; }
  for (let i = 0; i < 30 && !captionsOn(document); i++) await new Promise(r => setTimeout(r, 200));
  await applyLanguage(null);
  void send({ type: 'POKE', demoId: run?.demoId });
}
async function pause(): Promise<void> { if (run?.capture !== 'CAPTURING') return; flush(); run.capture = 'PAUSED'; if (run.method === 'SPEECH') await control(); await event('CAPTURE_OFF'); await save(); void send({ type: 'POKE', demoId: run.demoId }); }
async function resume(): Promise<void> { if (run?.capture === 'PAUSED') await collect(); }
async function stop(withdrawn: boolean): Promise<void> {
  if (!run || (run.capture !== 'CAPTURING' && run.capture !== 'PAUSED')) return;
  if (!withdrawn) flush();
  if (run.capture === 'CAPTURING') await event('CAPTURE_OFF');
  run.capture = 'STOPPED'; tracker = null;
  if (run.method === 'SPEECH') await control(withdrawn);
  if (withdrawn) { run.consentAt = null; await event('CONSENT_WITHDRAWN'); }
  await event('STOPPED'); await save(); await over({ final: false, reason: 'STOPPED' });
  void send({ type: 'POKE', demoId: run.demoId });
}
async function applyLanguage(from: string | null): Promise<void> {
  const l = captionLanguage(run?.language);
  if (!run || busyLanguage) return;
  busyLanguage = true;
  try {
    const ok = !!l && await chooseLanguage(document, l);
    if (!run) return;
    run.note = ok ? null : l ? `Choose ${l.meet} yourself: use the language list on the left of Google Meet's captions.${l.listed === false ? ` Google Meet may not offer ${l.label}; choose the nearest language.` : ''}` : 'Choose the language of the meeting yourself, in the list on the left of Google Meet\'s captions.';
    if (from !== null || run.language) await event('LANGUAGE', new Date(), { from, to: run.language, automatic: ok });
    await save();
  } finally { busyLanguage = false; }
}
async function setLanguage(language: string): Promise<void> {
  if (!run || !captionLanguage(language) || run.language === language) return;
  flush();
  const from = run.language ?? '';
  run.language = language; tracker?.setLanguage(language, rows()); await save();
  if (run.capture === 'CAPTURING' && run.method === 'CAPTIONS') await applyLanguage(from); else await event('LANGUAGE', new Date(), { from, to: language, automatic: false });
}
/** Takes what changed in the caption area and writes it down. */
function flush(): void {
  if (!run || !tracker || run.capture !== 'CAPTURING') return;
  const seen = rows(), changed = tracker.take(seen, new Date());
  if (peers !== true && others(document) === null && seen.some(r => !r.self && r.speaker)) { peers = true; run.clientHere = true; void event('PEER_JOINED'); }
  if (!changed.length) return;
  run.captions = tracker.nextSeq;
  void chrome.storage.local.set(Object.fromEntries(changed.map(l => [`cap|${run!.demoId}|${l.id}`, l]))).catch(() => { if (run) run.note = 'This browser has no room left to keep the transcript. Close other tabs and press Retry Sync.'; });
}
function watch(): void {
  const region = captionRegion(document);
  if (region === observed) return;
  observer?.disconnect(); observed = region;
  if (region) { observer = new MutationObserver(flush); observer.observe(region, { childList: true, subtree: true, characterData: true }); }
}

/** The state of the page, once a second. What is said is not waited for here: the observer sees it at once. */
async function tick(): Promise<void> {
  if (!alive()) { clearInterval(timer); observer?.disconnect(); panel.remove(); return; } // the extension was updated or removed
  const here = meetCode(location.pathname), call = inCall(document);
  if (here !== code) { if (run) await leftCall('MEETING_ENDED'); code = here; demo = null; choices = []; lookedAt = 0; }
  if (!code) { panel.remove(); return; }
  if (!demo) { await look(); if (!demo) { if (choices.length && call) panel.choose(choices); else panel.remove(); return; } }
  if (!run && call) {
    const o = await chrome.runtime.sendMessage({ type: 'OWNER', demoId: demo.demoId } satisfies Message).catch(() => ({ owner: true }));
    owner = o?.owner !== false; tabId = o?.tabId ?? null; me = (await get<Auth>('auth'))?.name ?? '';
    if (!owner) { panel.message('This demo is already open in another tab. Only that tab transcribes.'); return; }
    await joined();
  }
  if (!run) { if (!panel.closing) panel.remove(); return; }
  if (!call) {
    goneSince ||= Date.now();
    if (left || Date.now() - goneSince > GONE) await leftCall(left ? 'LEFT_CALL' : 'MEETING_ENDED');
    return;
  }
  goneSince = 0;
  const n = others(document);
  if (n !== null && peers === null) { await event('PRESENCE_KNOWN'); peers = false; }
  // alone in the meeting: the only name on the page is the person's own
  if (n === 0 && peers === false && !run.clientHere) { const alone = otherNames(document); if (alone.length === 1 && alone[0] !== run.ownName) { run.ownName = alone[0]; await save(); } }
  if (n !== null && n > 0 && peers !== true) { peers = true; run.clientHere = true; await event('PEER_JOINED'); }
  if (n === 0 && peers === true) { peers = false; run.clientHere = false; await event('PEER_LEFT'); }
  const on = captionsOn(document);
  run.captionsOn = on;
  if (run.method === 'SPEECH' && (run.capture === 'CAPTURING' || run.capture === 'PAUSED')) {
    // the microphone's state is passed on at once; otherwise a sign of life every few seconds
    const now = JSON.stringify([run.capture, micMuted(document), run.language, otherNames(document)]);
    if (now !== controlled || Date.now() - controlledAt > 5000) {
      controlled = now; controlledAt = Date.now();
      const there = await control();
      if (run.capture === 'CAPTURING') run.note = !there ? 'The meeting is not heard any more. Click the Amuwa icon at the top right of Chrome and press Resume.' : micMuted(document) === null ? 'Google Meet does not show whether your microphone is on, so only the client is written down.' : engine?.warning ?? null;
      if (!there && run.capture === 'CAPTURING') { run.capture = 'PAUSED'; await event('CAPTURE_OFF'); await save(); }
      run.captions = Math.max(run.captions, engine?.captured ?? 0);
    }
  }
  if (run.capture === 'CAPTURING' && run.method === 'CAPTIONS') {
    watch(); flush();
    if (!on && !lostAt && Date.now() - triedCaptions > 5000) { lostAt = Date.now(); await event('CAPTIONS_LOST'); run.note = 'No captions: nothing is being written down. Turn on captions in Google Meet (the CC button or the C key).'; await save(); }
    if (on && lostAt) { lostAt = 0; run.note = null; await event('CAPTIONS_BACK'); await save(); }
  }
  if (Date.now() - saidAt > HEARTBEAT) { saidAt = Date.now(); await save(); void send({ type: 'POKE', demoId: run.demoId }); }
  panel.show(run, (await get<Sent>(`sent|${run.demoId}`)) ?? null, await speechReady());
}

// "Leave call" was pressed: the difference between leaving and a connection that broke
document.addEventListener('click', e => { const b = leaveButton(document); if (b && e.composedPath().includes(b)) { flush(); left = true; } }, true);
window.addEventListener('pagehide', () => { flush(); void save(); });
let working = false;
const timer = setInterval(() => { if (working) return; working = true; tick().catch(() => undefined).finally(() => { working = false; }); }, TICK);
chrome.storage.onChanged.addListener(c => {
  const cmd = c.cmd?.newValue as Command | undefined;
  if (!cmd || !run || cmd.demoId !== run.demoId) return;
  if (cmd.action === 'START') void start(cmd.language ?? null, cmd.method); else if (cmd.action === 'PAUSE') void pause(); else if (cmd.action === 'RESUME') void resume();
  else if (cmd.action === 'STOP') void stop(false); else if (cmd.action === 'WITHDRAW') void stop(true); else if (cmd.language) void setLanguage(cmd.language);
});
// tells the background when this tab is closed, and keeps it awake during a meeting
const connect = () => { if (!alive()) return; const p = chrome.runtime.connect({ name: 'meet' }); p.onDisconnect.addListener(() => { void chrome.runtime?.lastError; setTimeout(connect, 1000); }); };
connect();
