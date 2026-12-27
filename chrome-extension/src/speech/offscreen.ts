import type { CaptionLine } from '../../../shared/meetAssistant/captions';
import { meetingLanguage } from '../../../shared/meetAssistant/languages';
import type { SpeechPack } from '../../../shared/meetAssistant/packs';
import type { DiagnosticCode, EngineGap, EngineState, LiveView, PackState, Routes, SpeechControl, SpeechStart } from '../shared';
import { Engines, type Answer } from './engines';
import { FRAME, RATE, type Piece } from './segmenter';
import { download, installed, remove } from './store';
import { believable, isEcho, withoutOverlap, type Heard } from './text';

/**
 * The hidden page that listens during a demo and keeps the language packs. Two channels, never mixed: the microphone (the Business Associate) and the Google Meet tab (everybody else). It listens only
 * while the Meet page says so, and stays silent when that page says nothing: not in a pause, not after a stop, and not the microphone while it is muted in Meet or that cannot be seen.
 * Sound lives in memory until its text is made, at most QUEUE_SECONDS of it, and is never written, sent or stored.
 */
type Channel = 'mic' | 'tab';
const QUEUE_SECONDS = 600, SLOW_SECONDS = 30, FRESH = 90_000, DRAIN_MS = 12 * 60_000, UNSURE = 0.4;
interface Item { channel: Channel; piece: Piece; language: string; also: string | null; tried: number }
interface Job {
  demoId: string; control: SpeechControl; controlAt: number; seq: number; engine: EngineState; queue: Item[]; working: Item | null; /** could not be recognised: kept for "Retry recognition" */ failed: Item[]; stopped: number | null; discard: boolean;
  lines: CaptionLine[]; preview: { self: boolean; text: string }[]; count: number; heard: Record<Channel, Heard[]>; cut: Record<Channel, { raw: string; line: CaptionLine } | null>; level: Record<Channel, number>; spoke: Record<Channel, number>;
  startedAt: number; close: (() => void)[]; lostAt?: number; other: { script: string; n: number };
}
const base = chrome.runtime.getURL('');
const engines = new Engines(base);
let job: Job | null = null, vad: Worker | null = null, routes: Routes = {}, flushId = 0;
const flushed = new Map<number, () => void>();
const tell = (m: object) => chrome.runtime.sendMessage(m).catch(() => undefined);

const loadVad = (): Promise<void> => new Promise((ok, no) => {
  if (vad) return ok();
  const w = new Worker(`${base}vad.js`, { type: 'module' });
  w.onmessage = e => {
    const m = e.data;
    if (m.type === 'READY') { vad = w; ok(); } else if (m.type === 'ERROR') { no(new Error(m.message)); if (job) noteDown(job, 'INTERRUPTED', 'The speech detector failed.'); }
    else if (m.type === 'SPEECH' && job) job.spoke[m.channel as Channel] = Date.now();
    else if (m.type === 'PIECE') arrived(m.channel, m.piece); else if (m.type === 'FLUSHED') { flushed.get(m.id)?.(); flushed.delete(m.id); }
  };
  w.postMessage({ type: 'INIT', base });
});
const flushChannel = (channel: Channel, keep: boolean) => new Promise<void>(ok => { if (!vad) return ok(); const id = ++flushId; flushed.set(id, ok); vad.postMessage({ type: 'FLUSH', channel, at: Date.now(), keep, id }); setTimeout(ok, 3000); });

const gap = (j: Job, from: number, to: number, reason: EngineGap['reason']) => { const last = j.engine.gaps.at(-1); if (last && last.reason === reason && from - Date.parse(last.to) < 3000) last.to = new Date(to).toISOString(); else j.engine.gaps.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), reason }); };
const seconds = (items: Item[]) => items.reduce((n, i) => n + i.piece.audio.length / RATE, 0);
const queued = (j: Job) => seconds(j.queue) + (j.working ? seconds([j.working]) : 0);
/** What went wrong, and when: once when it begins, for the CRM. Never what was said. */
function noteDown(j: Job, code: DiagnosticCode, detail?: string): void {
  const d = j.engine.diagnostics, last = d.at(-1);
  if (last?.code === code && Date.now() - Date.parse(last.at) < 60_000) return;
  d.push({ at: new Date().toISOString(), code, ...(detail ? { detail: detail.slice(0, 160) } : {}) }); if (d.length > 40) d.splice(0, d.length - 40);
}

function arrived(channel: Channel, piece: Piece): void {
  const j = job;
  if (!j || j.discard) return;
  j.engine[channel === 'mic' ? 'micSpeechMs' : 'tabSpeechMs'] += piece.speechMs;
  // never thrown away in silence: a period without room for its sound is named as missing
  if (queued(j) + seconds(j.failed) + piece.audio.length / RATE > QUEUE_SECONDS) {
    if (j.failed.length) { const f = j.failed.shift()!; gap(j, f.piece.startedAt, f.piece.endedAt, 'ENGINE_FAILED'); } else { gap(j, piece.startedAt, piece.endedAt, 'TOO_SLOW'); return; }
  }
  j.queue.push({ channel, piece, language: j.control.language ?? 'hinglish', also: j.control.also ?? null, tried: 0 });
  void next(j);
}
type Heard2 = { answer: Answer; language: string; pack: SpeechPack };
/**
 * One piece of speech to text. The language's own engine first; after an error the same engine is started again, then the next one that is on this computer. With a second language chosen for the
 * meeting both are asked, and the surer answer is taken, but only when both give a figure of the same kind.
 */
async function recognise(i: Item): Promise<Heard2> {
  const one = async (language: string): Promise<Heard2> => {
    const list = routes[language] ?? [];
    if (!list.length) throw new Error(`${meetingLanguage(language)?.label ?? 'This language'} is not on this computer yet.`);
    let why: unknown;
    for (const pack of i.tried ? list : list.slice(0, 1)) try { return { answer: await engines.text(pack, i.piece.audio, language), language, pack }; } catch (e) { why = e; }
    throw why;
  };
  const first = await one(i.language);
  if (!i.also || i.also === i.language || first.answer.confidence === null) return first;
  const second = await one(i.also).catch(() => null);
  return second && second.pack.kind === first.pack.kind && second.answer.confidence !== null && second.answer.text.trim() && second.answer.confidence > first.answer.confidence + 0.03 ? { ...second, answer: { ...second.answer, ms: second.answer.ms + first.answer.ms } } : first;
}
async function next(j: Job): Promise<void> {
  if (j.working || !j.queue.length) return;
  // a language whose pack is still on its way: its sound waits here, in its order
  if (!(routes[j.queue[0].language] ?? []).length && j.stopped === null) { noteDown(j, 'LANGUAGE_MISSING', meetingLanguage(j.queue[0].language)?.label); return; }
  // the client first where the two overlap: what the microphone heard of the client is then known as an echo
  let i = 0;
  if (j.queue[0].channel === 'mic') { const t = j.queue.findIndex(x => x.channel === 'tab' && x.piece.startedAt <= j.queue[0].piece.endedAt); if (t > 0) i = t; }
  const item = j.working = j.queue.splice(i, 1)[0], { piece, channel } = item, self = channel === 'mic';
  const r = await recognise(item).catch((e: unknown) => String((e as Error)?.message ?? e));
  j.working = null;
  if (j.discard) return void finished(j);
  if (typeof r === 'string') {
    noteDown(j, 'INTERRUPTED', r);
    if (item.tried++ < 2) j.queue.unshift(item); else j.failed.push(item);
  } else {
    if (item.tried) noteDown(j, 'RECOVERED');
    const e = j.engine, raw = r.answer.text; e.processedMs += r.answer.ms; e.audioMs += (piece.audio.length / RATE) * 1000; e.model = r.pack.id;
    if (!e.packs.includes(r.pack.id)) e.packs.push(r.pack.id);
    let text = believable(raw, piece.speechMs);
    const before = j.cut[channel]; j.cut[channel] = null;
    if (text && before) text = withoutOverlap(before.raw, text) || null;
    if (!text) e.unclear++;
    else {
      const h: Heard = { self, text, startedAt: piece.startedAt, endedAt: piece.endedAt };
      if (self && isEcho(h, j.heard.tab)) e.echoes++;
      else {
        if (r.answer.confidence !== null && r.answer.confidence < UNSURE) e.unsure++;
        otherLanguage(j, r);
        j.heard[channel] = [...j.heard[channel].slice(-20), h];
        const names = j.control.others, endedAt = new Date(piece.endedAt).toISOString();
        let line: CaptionLine;
        if (before && before.line.language === r.language) {
          // a sentence that was cut because it was long goes on in its own line
          line = { ...before.line, version: before.line.version + 1, text: `${before.line.text} ${text}`, endedAt };
          j.preview = [...j.preview.slice(0, -1), { self, text: line.text }];
        } else {
          line = { id: crypto.randomUUID(), seq: j.seq++, version: 1, speaker: self ? 'You' : names.length === 1 ? names[0] : names.length > 1 ? 'Participants' : 'Client', speakerId: null, self, text, language: r.language, startedAt: new Date(piece.startedAt).toISOString(), endedAt };
          j.count++; j.preview = [...j.preview.slice(-5), { self, text }];
        }
        if (piece.cut) j.cut[channel] = { raw, line };
        j.lines.push(line); await deliver(j);
      }
    }
  }
  if (!finished(j)) void next(j);
}
/** Three sentences in a row that this engine would rather write in other letters: the person is asked. The language is never changed without them: a wrong guess would spoil the rest of the meeting. */
function otherLanguage(j: Job, r: Heard2): void {
  const own = meetingLanguage(r.language)?.script, heard = r.answer.heardScript;
  if (!heard) return;
  const near = heard === own || heard === 'LATIN' || own === 'LATIN' || (own === 'DEVANAGARI' && heard === 'ARABIC') || (own === 'ARABIC' && heard === 'DEVANAGARI');
  j.other = near ? { script: '', n: 0 } : { script: heard, n: j.other.script === heard ? j.other.n + 1 : 1 };
  const maybe = j.other.n >= 3 ? ({ GUJARATI: 'gu', GURMUKHI: 'pa', BENGALI: 'bn', ODIA: 'or', TAMIL: 'ta', TELUGU: 'te', KANNADA: 'kn', MALAYALAM: 'ml', DEVANAGARI: 'hi', ARABIC: 'ur' } as Record<string, string>)[heard] ?? null : null;
  if (maybe && j.engine.maybe !== maybe) noteDown(j, 'OTHER_LANGUAGE', meetingLanguage(maybe)?.label);
  j.engine.maybe = maybe;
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
  for (const f of j.discard ? [] : j.failed) gap(j, f.piece.startedAt, f.piece.endedAt, 'ENGINE_FAILED');
  j.queue = []; j.failed = [];
  j.engine.state = 'DONE'; report(j);
  void tell({ type: 'DRAINED', demoId: j.demoId });
  if (job === j) job = null;
  return true;
}
function report(j: Job): void { j.engine.at = Date.now(); j.engine.captured = j.count; j.engine.failed = j.failed.length; void tell({ type: 'ENGINE', demoId: j.demoId, engine: j.engine }); }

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
    } catch (e) { j.engine.mic = (e as Error).name === 'NotAllowedError' ? 'NOT_ALLOWED' : 'UNAVAILABLE'; noteDown(j, 'MIC_UNAVAILABLE'); }
  };
  await open();
  // earphones plugged in or taken out in the middle of the meeting
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => void open(), 800); };
  navigator.mediaDevices.addEventListener('devicechange', changed);
  j.close.push(() => { clearTimeout(timer); navigator.mediaDevices.removeEventListener('devicechange', changed); stop?.(); stream?.getTracks().forEach(t => t.stop()); });
}

const label = (l: string | null | undefined) => meetingLanguage(l)?.label ?? 'This language';
function warning(j: Job, w: number): string | null {
  const e = j.engine;
  if (e.tab === 'LOST') return 'Client audio unavailable. Click the Amuwa icon in the Meet tab and press Resume.';
  if (e.mic !== 'ON') return `Microphone audio unavailable${e.mic === 'NOT_ALLOWED' ? ': it is not allowed' : ''}. Only the client is written down.`;
  if (j.queue.length && !(routes[j.queue[0].language] ?? []).length) return `Language model unavailable: ${label(j.queue[0].language)} is not on this computer yet. What is said waits until it is, up to ten minutes.`;
  if (j.failed.length) return `Speech recognition interrupted: ${j.failed.length} ${j.failed.length === 1 ? 'part is' : 'parts are'} waiting. Press Retry recognition.`;
  if (w > SLOW_SECONDS) return `Audio processing delayed: ${Math.round(w)} seconds behind. Nothing is lost yet, it goes on after the meeting.`;
  if (e.maybe) return `This sounds like ${label(e.maybe)}. If it is, change the language.`;
  if (collecting(j) && Date.now() - Math.max(j.spoke.mic, j.spoke.tab, j.startedAt) > 60_000) return 'No speech detected for a minute.';
  return null;
}
async function start(m: SpeechStart): Promise<{ ok: boolean; error?: string }> {
  if (job && job.stopped === null) { if (job.demoId !== m.demoId) return { ok: false, error: 'Another demo is being transcribed in this browser.' }; end(job, false); }
  if (job) return { ok: false, error: 'The last part is still being written down. Try again in a moment.' };
  routes = m.routes;
  const pack = routes[m.language ?? 'hinglish']?.[0];
  if (!pack) return { ok: false, error: `${label(m.language)} is not on this computer yet. Download it first.` };
  // the tab's sound first: its permission is only valid for a few seconds after the click
  let tab: MediaStream;
  try { tab = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: m.streamId } } } as never); }
  catch (e) { console.warn('tab sound', (e as Error).name, (e as Error).message); return { ok: false, error: 'The sound of the Google Meet tab could not be opened. Open the Meet tab, click the Amuwa icon there and try again.' }; }
  // Chrome stops playing a tab that is captured: it is played here, so that the client is still heard
  const play = new AudioContext(); play.createMediaStreamSource(tab).connect(play.destination); void play.resume();
  const silence = () => { tab.getTracks().forEach(t => t.stop()); void play.close(); };
  try { await loadVad(); } catch (e) { silence(); return { ok: false, error: `The speech detector could not be started: ${(e as Error).message}` }; }
  const now = Date.now(), old = m.engine, j: Job = job = {
    demoId: m.demoId, control: { capture: 'CAPTURING', muted: null, language: m.language, also: m.also, others: [] }, controlAt: now, seq: m.seq, queue: [], working: null, failed: [], stopped: null, discard: false, lines: [], preview: [], count: m.captured, startedAt: now,
    heard: { mic: [], tab: [] }, cut: { mic: null, tab: null }, level: { mic: 0, tab: 0 }, spoke: { mic: 0, tab: 0 }, close: [silence], other: { script: '', n: 0 },
    engine: { gaps: old?.gaps ?? [], micSpeechMs: old?.micSpeechMs ?? 0, tabSpeechMs: old?.tabSpeechMs ?? 0, processedMs: old?.processedMs ?? 0, audioMs: old?.audioMs ?? 0, unclear: old?.unclear ?? 0, echoes: old?.echoes ?? 0, packs: old?.packs ?? [], unsure: old?.unsure ?? 0,
      diagnostics: old?.diagnostics ?? [], method: 'SPEECH', model: pack.id, state: 'LOADING', mic: 'ON', tab: 'ON', warning: null, waitingSeconds: 0, captured: m.captured, failed: 0, maybe: null, at: now }
  };
  // the sound is taken from the first moment; what is said while the engine is loading waits for it
  let loading = true;
  void engines.load(pack).then(() => { loading = false; }, e => { loading = false; noteDown(j, 'INTERRUPTED', (e as Error).message); });
  tab.getAudioTracks()[0].onended = () => { if (job === j && j.stopped === null) { j.engine.tab = 'LOST'; j.lostAt ??= Date.now(); noteDown(j, 'CLIENT_UNAVAILABLE'); report(j); } };
  j.close.push(await listen(j, 'tab', tab)); await microphone(j);
  let slow = false;
  const every = setInterval(() => {
    const w = queued(j); j.engine.waitingSeconds = Math.round(w); j.engine.state = loading ? 'LOADING' : w > SLOW_SECONDS ? 'BEHIND' : 'LISTENING';
    if (w > SLOW_SECONDS && !slow) noteDown(j, 'DELAYED', `${Math.round(w)} seconds behind`); slow = w > SLOW_SECONDS;
    j.engine.warning = warning(j, w);
    void deliver(j); void next(j); if (Date.now() - j.engine.at > 4500) report(j);
  }, 1000);
  j.close.push(() => clearInterval(every));
  report(j);
  return { ok: true };
}
function end(j: Job, discard: boolean): void {
  if (j.stopped !== null) return;
  j.discard = discard; if (discard) { j.queue = []; j.lines = []; j.failed = []; }
  void Promise.all([flushChannel('mic', !discard), flushChannel('tab', !discard)]).then(() => {
    if (!discard && !j.engine.micSpeechMs && !j.engine.tabSpeechMs) noteDown(j, 'NO_SPEECH');
    j.stopped = Date.now(); j.level = { mic: 0, tab: 0 }; j.close.forEach(f => f()); j.engine.state = 'FINISHING'; j.engine.warning = null;
    if (j.lostAt && !discard) gap(j, j.lostAt, Date.now(), 'AUDIO_LOST');
    // one more try for the parts that failed
    j.queue.push(...j.failed.splice(0).map(f => ({ ...f, tried: 1 })));
    if (!finished(j)) { report(j); void next(j); }
    // a computer that cannot finish in time: what is left is named as missing
    setTimeout(() => { if (job !== j) return; for (const i of [...j.queue, ...(j.working ? [j.working] : [])]) gap(j, i.piece.startedAt, i.piece.endedAt, 'TOO_SLOW'); j.queue = []; j.working = null; finished(j); }, DRAIN_MS);
  });
  // from this moment nothing is taken in
  j.control = { ...j.control, capture: 'STOPPED' };
}

// ---- language packs: one download after the other, each with the engine's own test before it counts as ready
let installs = Promise.resolve();
const wanted = new Set<string>();
const state = (id: string, s: Partial<PackState>) => tell({ type: 'PACK', id, state: s });
async function install(p: SpeechPack): Promise<void> {
  let said = -1;
  const percent = (n: number) => { if (n !== said) { said = n; void state(p.id, { status: 'DOWNLOADING', percent: n }); } };
  try {
    percent(0);
    if (p.kind !== 'whisper') await download(p, percent);
    void state(p.id, { status: 'PREPARING', percent: 100 });
    const testMs = await engines.load(p, false, m => { if (m.type === 'PROGRESS') percent(Math.min(99, Math.floor((m.loaded / m.total) * 100))); else if (m.type === 'PREPARING') void state(p.id, { status: 'PREPARING', percent: 100 }); });
    await state(p.id, { status: 'READY', percent: 100, error: null, testMs });
  } catch (e) {
    const why = String((e as Error)?.message ?? e);
    await state(p.id, { status: 'FAILED', error: /failed to fetch|networkerror|load failed/i.test(why) ? 'There was no connection to the download. Nothing is lost: Retry goes on with the parts that are here.' : why });
  } finally { wanted.delete(p.id); }
}

chrome.runtime.onMessage.addListener((m: { to?: string; type: string; demoId?: string } & Record<string, unknown>, from, reply) => {
  if (m.to !== 'offscreen' || from.id !== chrome.runtime.id) return false;
  const pack = m.pack as SpeechPack | undefined;
  if (m.type === 'START') { start(m as unknown as SpeechStart).then(reply, e => reply({ ok: false, error: String(e?.message ?? e) })); return true; }
  if (m.type === 'ROUTES') { routes = m.routes as Routes; if (job) void next(job); reply({ ok: true }); return false; }
  if (m.type === 'WARM') { if (!job && pack) void engines.load(pack).catch(() => undefined); void loadVad().catch(() => undefined); reply({ ok: true }); return false; }
  if (m.type === 'INSTALL' && pack) { if (!wanted.has(pack.id)) { wanted.add(pack.id); installs = installs.then(() => install(pack)); } reply({ ok: true }); return false; }
  if (m.type === 'REMOVE' && pack) { engines.stop(pack.id); remove(pack).then(() => state(pack.id, { status: 'NONE', percent: 0, error: null, testMs: null })).then(() => reply({ ok: true }), () => reply({ ok: false })); return true; }
  if (m.type === 'CHECK') { void Promise.all((m.packs as SpeechPack[]).map(async p => [p.id, await installed(p).catch(() => false)] as const)).then(x => reply(Object.fromEntries(x))); return true; }
  if (m.type === 'BUSY') { reply({ busy: !!job || wanted.size > 0 || engines.busy }); return false; }
  const j = job && job.demoId === m.demoId ? job : null;
  if (m.type === 'RETRY') { if (j) { engines.stop(); j.queue.unshift(...j.failed.splice(0).map(f => ({ ...f, tried: 0 }))); void next(j); } reply({ ok: !!j }); return false; }
  if (m.type === 'CONTROL') {
    if (j && j.stopped === null) {
      const c = m.control as SpeechControl;
      if (c.capture === 'STOPPED') end(j, !!m.discard); else { if (c.language !== j.control.language) { j.engine.maybe = null; j.other = { script: '', n: 0 }; } j.control = c; j.controlAt = Date.now(); }
    }
    reply({ attached: !!j && j.stopped === null && j.engine.tab === 'ON', engine: j?.engine ?? null }); return false;
  }
  if (m.type === 'LIVE') {
    const heard = (c: Channel) => (j ? Math.min(1, j.level[c] * 8) : 0);
    reply({ attached: !!j && j.stopped === null && j.engine.tab === 'ON', engine: j?.engine ?? null, mic: heard('mic'), tab: heard('tab'), micSpeech: !!j && Date.now() - j.spoke.mic < 700, tabSpeech: !!j && Date.now() - j.spoke.tab < 700, muted: j?.control.muted ?? null, preview: j?.preview ?? [], count: j?.count ?? 0 } satisfies LiveView); return false;
  }
  return false;
});
