import { meetingLanguage } from '../../shared/meetAssistant/languages';
import type { MeetAppointment } from '../../shared/contracts';
import type { MeetEventKind } from '../../shared/meetAssistant/timeline';
import { inCall, leaveButton, meetCode, micMuted, otherNames, others, voiceNames } from './meetDom';
import { get, put, type Appointments, type Auth, type Command, type EngineState, type End, type Message, type Run, type Sent, type StoredEvent } from './shared';
import { Panel } from './panel';

/**
 * In a Google Meet page. It does nothing unless the meeting's code is one of the person's own demos (compared here: the code of any other meeting is not sent anywhere). It sees who is there and
 * whether the microphone is muted, and tells the hidden page when it may listen: only between "everyone agrees" and pause, stop or withdrawal. Google Meet's captions are neither needed nor read.
 */
const TICK = 1000, HEARTBEAT = 10_000, GONE = 6000;
const send = (m: Message) => { try { return chrome.runtime.sendMessage(m).catch(() => undefined); } catch { return Promise.resolve(undefined); } };
const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };

let demo: MeetAppointment | null = null;
let run: Run | null = null;
let looking = false, lookedAt = 0, code: string | null = null, left = false, goneSince = 0, saidAt = 0, peers: boolean | null = null, owner = true;
let choices: MeetAppointment[] = [];
let tabId: number | null = null, me = '', controlled = '', controlledAt = 0, engine: EngineState | null = null;
/** Tells the hidden page what it may listen to. It stops by itself when this page falls silent. */
async function control(discard = false): Promise<boolean> {
  if (!run) return false;
  const names = voiceNames(otherNames(document), [me, run.ownName], others(document));
  const r = await chrome.runtime.sendMessage({ to: 'offscreen', type: 'CONTROL', demoId: run.demoId, discard, control: { capture: run.capture, muted: micMuted(document), language: run.language, also: run.also ?? null, others: names } }).catch(() => undefined) as { attached?: boolean; engine?: EngineState | null } | undefined;
  engine = r?.engine ?? engine;
  return !!r?.attached;
}

const event = (kind: MeetEventKind, at = new Date(), data?: StoredEvent['data']) => { const e: StoredEvent = { id: crypto.randomUUID(), kind, at: at.toISOString(), ...(data ? { data } : {}) }; return put(`ev|${demo!.demoId}|${e.id}`, e); };
const save = async () => { if (run) { run.aliveAt = Date.now(); await put(`run|${run.demoId}`, run); } };
const over = (e: Omit<End, 'at'>) => put(`end|${demo!.demoId}`, { ...e, at: Date.now() } satisfies End);
/** The clock of the transcription. */
const hear = (on: boolean, at = Date.now()) => { if (!run) return; if (on) run.heardSince ??= new Date(at).toISOString(); else if (run.heardSince) { run.heard += Math.max(0, (at - Date.parse(run.heardSince)) / 1000); run.heardSince = null; } };

const panel = new Panel({
  pause: () => void pause(), resume: () => void resume(), stop: () => void stop(false), withdraw: () => void stop(true), language: l => void setLanguage(l), pick: id => { const d = choices.find(x => x.demoId === id); if (d) { choices = []; demo = d; } }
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
    aliveAt: Date.now(), capture: same ? old!.capture : 'NOT_STARTED', consentAt: same ? old!.consentAt : null, language: same && old!.language ? old!.language : demo!.language, also: same ? old!.also ?? null : null, note: null, clientHere: false, seq: same ? old!.seq : 0, captions: same ? old!.captions : 0,
    heard: same ? (old!.heard ?? 0) + (old!.heardSince ? Math.max(0, (old!.aliveAt - Date.parse(old!.heardSince)) / 1000) : 0) : 0, heardSince: null, tabId, ownName: same ? old!.ownName ?? null : null
  };
  if (sent) await put(`sent|${demo!.demoId}`, { ...sent, done: false, awayAt: null } satisfies Sent);
  left = false; peers = null;
  await event('JOINED'); await save();
  // agreed to before the reconnection: it goes on. When Chrome does not hand over the tab's sound any more, it needs one click
  if (run.capture === 'CAPTURING') { if (await control()) await collect(); else { run.capture = 'PAUSED'; run.note = 'To go on, click the Amuwa icon at the top right of Chrome and press Resume.'; await save(); } }
  void chrome.runtime.sendMessage({ type: 'WARM', language: run?.language }).catch(() => undefined);
  void send({ type: 'POKE', demoId: run?.demoId });
}
async function leftCall(reason: End['reason']): Promise<void> {
  if (!run) return;
  const was = run.capture; if (was === 'CAPTURING') run.capture = 'STOPPED';
  await control();
  const r = run, now = new Date();
  r.before += r.joinedAt ? (now.getTime() - Date.parse(r.joinedAt)) / 1000 : 0; r.inCall = false; r.joinedAt = null; hear(false);
  if (was === 'CAPTURING') await event('CAPTURE_OFF', now);
  await event('LEFT', now); await save(); await over({ final: true, reason });
  run = null;
  void send({ type: 'POKE', demoId: r.demoId });
  panel.ended();
}
const speechAllowed = async () => !!(await get<Appointments>('appointments'))?.speech;

// ---- transcription. It is started from the toolbar's icon, because Chrome hands over a tab's sound only after a click there
async function collect(): Promise<void> {
  if (!run) return;
  run.capture = 'CAPTURING'; run.note = null; hear(true);
  await event('CAPTURE_ON'); await save(); await control();
}
async function start(language: string | null, also: string | null): Promise<void> {
  if (!run || run.capture === 'CAPTURING') return;
  run.consentAt = new Date().toISOString();
  if (language) run.language = language;
  run.also = also && also !== run.language ? also : null;
  await event('CONSENT', new Date(), { language: run.language, method: 'SPEECH' }); await event('LANGUAGE', new Date(), { from: null, to: run.language, also: run.also, automatic: false }); await collect();
  void send({ type: 'POKE', demoId: run?.demoId });
}
async function pause(): Promise<void> { if (run?.capture !== 'CAPTURING') return; run.capture = 'PAUSED'; hear(false); await control(); await event('CAPTURE_OFF'); await save(); void send({ type: 'POKE', demoId: run?.demoId }); }
async function resume(): Promise<void> { if (run?.capture === 'PAUSED') await collect(); }
async function stop(withdrawn: boolean): Promise<void> {
  if (!run || (run.capture !== 'CAPTURING' && run.capture !== 'PAUSED')) return;
  if (run.capture === 'CAPTURING') await event('CAPTURE_OFF');
  run.capture = 'STOPPED'; hear(false);
  await control(withdrawn);
  if (withdrawn) { run.consentAt = null; await event('CONSENT_WITHDRAWN'); }
  await event('STOPPED'); await save(); await over({ final: false, reason: 'STOPPED' });
  void send({ type: 'POKE', demoId: run?.demoId });
}
/** What was written down before stays as it is; what is said from now on goes to the new language's engine. */
async function setLanguage(language: string, also?: string | null): Promise<void> {
  if (!run || !meetingLanguage(language)) return;
  const second = also === undefined ? run.also ?? null : also;
  if (run.language === language && (run.also ?? null) === second) return;
  const from = run.language ?? null;
  run.language = language; run.also = second && second !== language ? second : null; await save();
  await event('LANGUAGE', new Date(), { from, to: language, also: run.also, automatic: false }); await control();
  void chrome.runtime.sendMessage({ type: 'WARM', language }).catch(() => undefined);
}

/** The state of the page, once a second. */
async function tick(): Promise<void> {
  if (!alive()) { clearInterval(timer); panel.remove(); return; } // the extension was updated or removed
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
  if (run.capture === 'CAPTURING' || run.capture === 'PAUSED') {
    // the microphone's state is passed on at once; otherwise a sign of life every few seconds
    const now = JSON.stringify([run.capture, micMuted(document), run.language, run.also, otherNames(document)]);
    if (now !== controlled || Date.now() - controlledAt > 5000) {
      controlled = now; controlledAt = Date.now();
      const there = await control();
      if (run?.capture === 'CAPTURING') run.note = !there ? 'Client audio unavailable. Click the Amuwa icon at the top right of Chrome and press Resume.' : micMuted(document) === null ? 'Google Meet does not show whether your microphone is on, so only the client is written down.' : engine?.warning ?? null;
      if (!there && run?.capture === 'CAPTURING') { run.capture = 'PAUSED'; hear(false); await event('CAPTURE_OFF'); await save(); }
      if (run) run.captions = Math.max(run.captions, engine?.captured ?? 0);
    }
  }
  if (!run) return;
  if (Date.now() - saidAt > HEARTBEAT) { saidAt = Date.now(); await save(); void send({ type: 'POKE', demoId: run.demoId }); }
  panel.show(run, (await get<Sent>(`sent|${run.demoId}`)) ?? null, await speechAllowed(), engine);
}

// "Leave call" was pressed: the difference between leaving and a connection that broke
document.addEventListener('click', e => { const b = leaveButton(document); if (b && e.composedPath().includes(b)) left = true; }, true);
window.addEventListener('pagehide', () => { void save(); });
let working = false;
const timer = setInterval(() => { if (working) return; working = true; tick().catch(() => undefined).finally(() => { working = false; }); }, TICK);
chrome.storage.onChanged.addListener(c => {
  const cmd = c.cmd?.newValue as Command | undefined;
  if (!cmd || !run || cmd.demoId !== run.demoId) return;
  if (cmd.action === 'START') void start(cmd.language ?? null, cmd.also ?? null); else if (cmd.action === 'PAUSE') void pause(); else if (cmd.action === 'RESUME') void resume();
  else if (cmd.action === 'STOP') void stop(false); else if (cmd.action === 'WITHDRAW') void stop(true); else if (cmd.language) void setLanguage(cmd.language, cmd.also);
});
// tells the background when this tab is closed, and keeps it awake during a meeting
const connect = () => { if (!alive()) return; const p = chrome.runtime.connect({ name: 'meet' }); p.onDisconnect.addListener(() => { void chrome.runtime?.lastError; setTimeout(connect, 1000); }); };
connect();
