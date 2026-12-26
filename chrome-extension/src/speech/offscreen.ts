import type { CaptionLine } from '../../../shared/meetAssistant/captions';
import type { EngineGap, EngineState, LiveView, SpeechControl, SpeechStart } from '../shared';
import { model, whisperLanguage } from './models';
import { FRAME, RATE, type Piece } from './segmenter';
import { believable, isEcho, withoutOverlap, type Heard } from './text';

/**
 * The hidden page that listens during a demo. Two channels, never mixed: the microphone (the Business Associate) and the Google Meet tab (everybody else). It works only while the Meet
 * page says so, and stays silent when that page says nothing: not in a pause, not after a stop, and not the microphone while it is muted in Meet or that cannot be seen.
 * Sound lives in memory until its text is made, at most QUEUE_SECONDS of it, and is never written, sent or stored.
 */
type Channel = 'mic' | 'tab';
const QUEUE_SECONDS = 600, SLOW_SECONDS = 30, FRESH = 90_000, DRAIN_MS = 12 * 60_000;
interface Item { channel: Channel; piece: Piece; language: string; tried: number }
interface Job {
  demoId: string; control: SpeechControl; controlAt: number; seq: number; engine: EngineState; queue: Item[]; working: Item | null; stopped: number | null; discard: boolean;
  lines: CaptionLine[]; preview: { self: boolean; text: string }[]; count: number; heard: Record<Channel, Heard[]>; cut: Record<Channel, string>; level: Record<Channel, number>; spoke: Record<Channel, number>; startedAt: number; close: (() => void)[];
}
const base = chrome.runtime.getURL('');
let job: Job | null = null;
let vad: Worker | null = null, asr: Worker | null = null, asrModel = '', asrReady: Promise<void> | null = null;
let flushId = 0, textId = 0;
const flushed = new Map<number, () => void>(), waiting = new Map<number, (r: { text?: string; error?: string; ms: number }) => void>();
const tell = (m: object) => chrome.runtime.sendMessage(m).catch(() => undefined);

function loadAsr(model: string): Promise<void> {
  if (asrReady && asrModel === model) return asrReady;
  asr?.terminate(); asrModel = model;
  const w = asr = new Worker(`${base}asr.js`, { type: 'module' });
  asrReady = new Promise((ok, no) => {
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'READY') ok(); else if (m.type === 'FAILED') { asrReady = null; no(new Error(m.message)); }
      else if (m.type === 'TEXT') { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    };
    w.onerror = () => { asrReady = null; no(new Error('The speech engine stopped.')); for (const f of waiting.values()) f({ error: 'The speech engine stopped.', ms: 0 }); waiting.clear(); };
    w.postMessage({ type: 'LOAD', model, base, onlyCached: true });
  });
  return asrReady;
}
const loadVad = (): Promise<void> => new Promise((ok, no) => {
  if (vad) return ok();
  const w = new Worker(`${base}vad.js`, { type: 'module' });
  w.onmessage = e => {
    const m = e.data;
    if (m.type === 'READY') { vad = w; ok(); } else if (m.type === 'ERROR') { no(new Error(m.message)); if (job) job.engine.warning = 'The speech detector failed.'; }
    else if (m.type === 'SPEECH' && job) job.spoke[m.channel as Channel] = Date.now();
    else if (m.type === 'PIECE') arrived(m.channel, m.piece); else if (m.type === 'FLUSHED') { flushed.get(m.id)?.(); flushed.delete(m.id); }
  };
  w.postMessage({ type: 'INIT', base });
});
const flushChannel = (channel: Channel, keep: boolean) => new Promise<void>(ok => { if (!vad) return ok(); const id = ++flushId; flushed.set(id, ok); vad.postMessage({ type: 'FLUSH', channel, at: Date.now(), keep, id }); setTimeout(ok, 3000); });

const gap = (j: Job, from: number, to: number, reason: EngineGap['reason']) => { const last = j.engine.gaps.at(-1); if (last && last.reason === reason && from - Date.parse(last.to) < 3000) last.to = new Date(to).toISOString(); else j.engine.gaps.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), reason }); };
const queued = (j: Job) => [...j.queue, ...(j.working ? [j.working] : [])].reduce((n, i) => n + i.piece.audio.length / RATE, 0);

function arrived(channel: Channel, piece: Piece): void {
  const j = job;
  if (!j || j.discard) return;
  j.engine[channel === 'mic' ? 'micSpeechMs' : 'tabSpeechMs'] += piece.speechMs;
  if (queued(j) + piece.audio.length / RATE > QUEUE_SECONDS) { gap(j, piece.startedAt, piece.endedAt, 'TOO_SLOW'); return; }
  j.queue.push({ channel, piece, language: j.control.language ?? 'hi', tried: 0 });
  void next(j);
}
async function next(j: Job): Promise<void> {
  if (j.working || !j.queue.length) return;
  // the client first where the two overlap: what the microphone heard of the client is then known as an echo
  let i = 0;
  if (j.queue[0].channel === 'mic') { const t = j.queue.findIndex(x => x.channel === 'tab' && x.piece.startedAt <= j.queue[0].piece.endedAt); if (t > 0) i = t; }
  const item = j.working = j.queue.splice(i, 1)[0], { piece, channel } = item, self = channel === 'mic';
  const r = await new Promise<{ text?: string; error?: string; ms: number }>(ok => {
    const id = ++textId; waiting.set(id, ok);
    loadAsr(asrModel).then(() => { const copy = piece.audio.slice(); asr!.postMessage({ type: 'TEXT', id, audio: copy, language: whisperLanguage(item.language, model(asrModel)) }, [copy.buffer]); }, e => { waiting.delete(id); ok({ error: String(e?.message ?? e), ms: 0 }); });
  });
  j.working = null;
  if (j.discard) return void finished(j);
  if (r.error) {
    if (item.tried++ < 1) j.queue.unshift(item); else { gap(j, piece.startedAt, piece.endedAt, 'ENGINE_FAILED'); j.engine.warning = `Speech recognition failed: ${r.error}`; }
  } else {
    j.engine.processedMs += r.ms; j.engine.audioMs += (piece.audio.length / RATE) * 1000;
    let text = believable(r.text ?? '', piece.speechMs);
    const before = j.cut[channel];
    j.cut[channel] = piece.cut ? r.text ?? '' : '';
    if (text && before) text = withoutOverlap(before, text) || null;
    if (!text) j.engine.unclear++;
    else {
      const h: Heard = { self, text, startedAt: piece.startedAt, endedAt: piece.endedAt };
      if (self && isEcho(h, j.heard.tab)) j.engine.echoes++;
      else {
        j.heard[channel] = [...j.heard[channel].slice(-20), h];
        const names = j.control.others;
        j.lines.push({ id: crypto.randomUUID(), seq: j.seq++, version: 1, speaker: self ? 'You' : names.length === 1 ? names[0] : names.length > 1 ? 'Participants' : 'Client', speakerId: null, self, text, language: item.language, startedAt: new Date(piece.startedAt).toISOString(), endedAt: new Date(piece.endedAt).toISOString() });
        j.count++; j.preview = [...j.preview.slice(-4), { self, text }];
        await deliver(j);
      }
    }
  }
  if (!finished(j)) void next(j);
}
/** To the storage of the extension, from where it is sent like everything else. Kept here until that is confirmed. */
let delivering = false;
async function deliver(j: Job): Promise<void> {
  if (delivering) return; delivering = true;
  try { while (j.lines.length) { const l = j.lines[0], r = await tell({ type: 'LINE', demoId: j.demoId, line: l }) as { ok?: boolean } | undefined; if (!r?.ok) break; j.lines.shift(); } } finally { delivering = false; }
}
function finished(j: Job): boolean {
  if (j.stopped === null || j.working || (j.queue.length && !j.discard)) return false;
  if (j.lines.length && !j.discard) { setTimeout(() => void deliver(j).then(() => finished(j)), 1000); return false; }
  j.queue = [];
  j.engine.state = 'DONE'; report(j);
  void tell({ type: 'DRAINED', demoId: j.demoId });
  if (job === j) job = null;
  return true;
}
function report(j: Job): void { j.engine.at = Date.now(); j.engine.captured = j.count; void tell({ type: 'ENGINE', demoId: j.demoId, engine: j.engine }); }

const collecting = (j: Job) => j.stopped === null && j.control.capture === 'CAPTURING' && Date.now() - j.controlAt < FRESH;
async function listen(j: Job, channel: Channel, stream: MediaStream): Promise<() => void> {
  const ctx = new AudioContext({ sampleRate: RATE });
  await ctx.audioWorklet.addModule(`${base}assets/pcm-worklet.js`);
  const from = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'pcm', { numberOfOutputs: 0 });
  let was = false;
  node.port.onmessage = e => {
    const audio = e.data as Float32Array<ArrayBuffer>, on = collecting(j) && (channel === 'tab' || j.control.muted === false);
    let sum = 0; for (const v of audio) sum += v * v;
    j.level[channel] = Math.max(Math.sqrt(sum / FRAME), j.level[channel] * 0.9);
    if (on) vad?.postMessage({ type: 'FRAME', channel, audio, at: Date.now() }, [audio.buffer]); else if (was) void flushChannel(channel, !j.discard);
    was = on;
  };
  from.connect(node); await ctx.resume();
  return () => { node.port.onmessage = null; from.disconnect(); void ctx.close(); };
}
async function microphone(j: Job): Promise<void> {
  let stop: (() => void) | null = null, stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const open = async () => {
    stop?.(); stream?.getTracks().forEach(t => t.stop()); stop = null;
    if (j.stopped !== null) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      stream.getAudioTracks()[0].onended = () => { clearTimeout(timer); timer = setTimeout(() => void open(), 500); };
      stop = await listen(j, 'mic', stream); j.engine.mic = 'ON';
    } catch (e) { j.engine.mic = (e as Error).name === 'NotAllowedError' ? 'NOT_ALLOWED' : 'UNAVAILABLE'; }
  };
  await open();
  // earphones plugged in or taken out in the middle of the meeting
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => void open(), 800); };
  navigator.mediaDevices.addEventListener('devicechange', changed);
  j.close.push(() => { clearTimeout(timer); navigator.mediaDevices.removeEventListener('devicechange', changed); stop?.(); stream?.getTracks().forEach(t => t.stop()); });
}

async function start(m: SpeechStart): Promise<{ ok: boolean; error?: string; mic?: string }> {
  if (job && job.stopped === null) { if (job.demoId !== m.demoId) return { ok: false, error: 'Another demo is being transcribed in this browser.' }; end(job, false); }
  if (job) return { ok: false, error: 'The last part is still being written down. Try again in a moment.' };
  // the tab's sound first: its permission is only valid for a few seconds after the click
  let tab: MediaStream;
  try { tab = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: m.streamId } } } as never); }
  catch (e) { console.warn('tab sound', (e as Error).name, (e as Error).message); return { ok: false, error: 'The sound of the Google Meet tab could not be opened. Open the Meet tab, click the Amuwa icon there and try again.' }; }
  // Chrome stops playing a tab that is captured: it is played here, so that the client is still heard
  const play = new AudioContext(); play.createMediaStreamSource(tab).connect(play.destination); void play.resume();
  const silence = () => { tab.getTracks().forEach(t => t.stop()); void play.close(); };
  try { await Promise.all([loadVad(), loadAsr(m.model)]); } catch (e) { silence(); return { ok: false, error: `The speech engine could not be started: ${(e as Error).message}` }; }
  const now = Date.now(), j: Job = job = {
    demoId: m.demoId, control: { capture: 'CAPTURING', muted: null, language: m.language, others: [] }, controlAt: now, seq: m.seq, queue: [], working: null, stopped: null, discard: false, lines: [], preview: [], count: m.captured, startedAt: now,
    heard: { mic: [], tab: [] }, cut: { mic: '', tab: '' }, level: { mic: 0, tab: 0 }, spoke: { mic: 0, tab: 0 }, close: [silence],
    engine: { ...(m.engine ?? { gaps: [], micSpeechMs: 0, tabSpeechMs: 0, processedMs: 0, audioMs: 0, unclear: 0, echoes: 0 }), method: 'SPEECH', model: m.model, state: 'LISTENING', mic: 'ON', tab: 'ON', warning: null, waitingSeconds: 0, captured: m.captured, at: now }
  };
  tab.getAudioTracks()[0].onended = () => { if (job === j && j.stopped === null) { j.engine.tab = 'LOST'; j.lostAt ??= Date.now(); report(j); } };
  j.close.push(await listen(j, 'tab', tab)); await microphone(j);
  const every = setInterval(() => {
    const w = queued(j); j.engine.waitingSeconds = Math.round(w); j.engine.state = w > SLOW_SECONDS ? 'BEHIND' : 'LISTENING';
    j.engine.warning = j.engine.tab === 'LOST' ? 'The client is not heard any more. Click the Amuwa icon in this tab and press Resume.' : j.engine.mic !== 'ON' ? 'Your microphone cannot be used: only the client is written down.'
      : w > SLOW_SECONDS ? `This computer is ${Math.round(w)} seconds behind. Nothing is lost yet: it goes on after the meeting.` : collecting(j) && now + 60_000 < Date.now() && Date.now() - Math.max(j.spoke.mic, j.spoke.tab, now) > 60_000 ? 'Nobody was heard for a minute.' : j.engine.warning?.startsWith('Speech recognition failed') ? j.engine.warning : null;
    void deliver(j); if (Date.now() - j.engine.at > 4500) report(j);
  }, 1000);
  j.close.push(() => clearInterval(every));
  report(j);
  return { ok: true, mic: j.engine.mic };
}
function end(j: Job, discard: boolean): void {
  if (j.stopped !== null) return;
  j.discard = discard; if (discard) { j.queue = []; j.lines = []; }
  void Promise.all([flushChannel('mic', !discard), flushChannel('tab', !discard)]).then(() => {
    j.stopped = Date.now(); j.level = { mic: 0, tab: 0 }; j.close.forEach(f => f()); j.engine.state = 'FINISHING'; j.engine.warning = null;
    if (j.lostAt && !discard) gap(j, j.lostAt, Date.now(), 'AUDIO_LOST');
    if (!finished(j)) { report(j); void next(j); }
    // a computer that cannot finish in time: what is left is named as missing
    setTimeout(() => { if (job !== j) return; for (const i of [...j.queue, ...(j.working ? [j.working] : [])]) gap(j, i.piece.startedAt, i.piece.endedAt, 'TOO_SLOW'); j.queue = []; j.working = null; finished(j); }, DRAIN_MS);
  });
  // from this moment nothing is taken in
  j.control = { ...j.control, capture: 'STOPPED' };
}
interface Job { lostAt?: number }

chrome.runtime.onMessage.addListener((m: { to?: string; type: string; demoId?: string } & Record<string, unknown>, from, reply) => {
  if (m.to !== 'offscreen' || from.id !== chrome.runtime.id) return false;
  if (m.type === 'START') { start(m as unknown as SpeechStart).then(reply, e => reply({ ok: false, error: String(e?.message ?? e) })); return true; }
  if (m.type === 'WARM') { void loadAsr(String(m.model)).catch(() => undefined); void loadVad().catch(() => undefined); reply({ ok: true }); return false; }
  const j = job && job.demoId === m.demoId ? job : null;
  if (m.type === 'CONTROL') {
    if (j && j.stopped === null) {
      const c = m.control as SpeechControl;
      if (c.capture === 'STOPPED') end(j, !!m.discard); else { j.control = c; j.controlAt = Date.now(); }
    }
    reply({ attached: !!j && j.stopped === null && j.engine.tab === 'ON', engine: j?.engine ?? null }); return false;
  }
  if (m.type === 'LIVE') {
    const heard = (c: Channel) => (j ? Math.min(1, j.level[c] * 8) : 0);
    reply({ attached: !!j && j.stopped === null && j.engine.tab === 'ON', engine: j?.engine ?? null, mic: heard('mic'), tab: heard('tab'), micSpeech: !!j && Date.now() - j.spoke.mic < 700, tabSpeech: !!j && Date.now() - j.spoke.tab < 700, muted: j?.control.muted ?? null, preview: j?.preview ?? [], count: j?.count ?? 0 } satisfies LiveView); return false;
  }
  return false;
});
