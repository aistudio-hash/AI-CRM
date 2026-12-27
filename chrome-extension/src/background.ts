import type { ApiResponse, MeetAppointments, MeetFinishResult, MeetStartResult, MeetSyncResult } from '../../shared/contracts';
import type { MeetSync } from '../../shared/validation';
import { enginesFor, readCatalogue, TOO_SLOW_MS, type SpeechPack } from '../../shared/meetAssistant/packs';
import { MEETING_LANGUAGES } from '../../shared/meetAssistant/languages';
import { CRM_URL, get, put, type Appointments, type Auth, type EngineSetup, type EngineState, type End, type Message, type Packs, type PackState, type Routes, type Run, type Sent, type StoredCaption, type StoredEvent } from './shared';

/**
 * Sends what the Meet page wrote down. Chrome stops this script whenever it likes, so it keeps nothing in memory that matters: every run starts from the
 * storage, the CRM accepts everything twice, and an alarm starts it again every minute while something waits.
 */
const API = `${CRM_URL}/api/v1/integrations/meet-assistant`;
const SILENT = 90_000;
class Refused extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function call<T>(path: string, body?: unknown): Promise<T> {
  const auth = await get<Auth>('auth');
  if (!auth) throw new Refused('Open the CRM and sign in: this browser is not connected yet.', 401);
  let r: Response;
  try { r = await fetch(API + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'omit', headers: { authorization: `Bearer ${auth.key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(25_000) }); }
  catch { throw new Refused('No connection to the CRM. It is kept on this computer and tried again.', 0); }
  const j = await r.json().catch(() => null) as ApiResponse<T> | null;
  if (!j || !j.success) throw new Refused(j && !j.success ? j.error.message : `The CRM did not answer (${r.status}).`, r.status);
  return j.data;
}

let refreshing: Promise<void> | null = null;
/** The person's demos; asked for at most twice a minute. */
const refresh = (force = false) => refreshing ??= (async () => {
  const had = await get<Appointments>('appointments');
  if (!force && had && Date.now() - had.at < 30_000) return;
  try { const a = await call<MeetAppointments>('/appointments'); await put('appointments', { at: Date.now(), reconnectMinutes: a.reconnectMinutes, speech: a.speech === true, packs: a.packs, demos: a.demos } satisfies Appointments); await chrome.storage.local.remove('problem'); void prepare(); }
  catch (e) { await put('problem', (e as Error).message); if (e instanceof Refused && e.status === 403) await chrome.storage.local.remove('auth'); }
})().finally(() => { refreshing = null; });

const pending = async (demoId: string) => {
  const all = await chrome.storage.local.get(null);
  const of = <T>(kind: string) => Object.entries(all).filter(([k]) => k.startsWith(`${kind}|${demoId}|`)) as [string, T][];
  return { run: all[`run|${demoId}`] as Run | undefined, sent: all[`sent|${demoId}`] as Sent | undefined, end: all[`end|${demoId}`] as End | undefined, engine: all[`eng|${demoId}`] as EngineState | undefined, drained: all[`drained|${demoId}`] as number | undefined,
    events: of<StoredEvent>('ev').sort((a, b) => a[1].at.localeCompare(b[1].at)), captions: of<StoredCaption>('cap').sort((a, b) => a[1].seq - b[1].seq) };
};
const note = async (demoId: string, p: Partial<Sent>) => put(`sent|${demoId}`, { sessionId: null, state: 'WAITING', error: null, done: false, summaryStatus: null, awayAt: null, ...(await get<Sent>(`sent|${demoId}`)), at: Date.now(), ...p } satisfies Sent);

const engineReport = ({ at: _at, warning: _warning, maybe: _maybe, ...e }: EngineState) => ({ ...e, state: e.state === 'LOADING' ? 'LISTENING' : e.state, gaps: e.gaps.slice(-200), packs: (e.packs ?? []).slice(0, 10), diagnostics: (e.diagnostics ?? []).slice(-40) });

// ---- the hidden page of the speech engine
const offscreenThere = async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
let opening: Promise<void> | null = null;
const offscreen = () => opening ??= (async () => { if (!(await offscreenThere())) await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA', 'WORKERS'], justification: 'Turns the speech of a demo into text on this computer, after everyone agreed.' }); })().finally(() => { opening = null; });
const toEngine = async (m: object) => (await offscreenThere() ? chrome.runtime.sendMessage({ to: 'offscreen', ...m }).catch(() => undefined) : undefined);
const listening = async (demoId: string) => !!((await toEngine({ type: 'LIVE', demoId })) as { engine?: unknown } | undefined)?.engine;

// ---- language packs. The engine page downloads and tests them; what is known of them is written here, one after the other
const catalogue = async (): Promise<SpeechPack[]> => readCatalogue((await get<Appointments>('appointments'))?.packs).packs;
let writing: Promise<unknown> = Promise.resolve();
const inTurn = <T>(f: () => Promise<T>): Promise<T> => { const p = writing.then(f, f); writing = p.catch(() => undefined); return p; };
const EMPTY: PackState = { status: 'NONE', percent: 0, error: null, testMs: null, at: 0 };
const packState = (id: string, s: Partial<PackState>) => inTurn(async () => {
  const all = await get<Packs>('packs') ?? {}; await put('packs', { ...all, [id]: { ...EMPTY, ...all[id], ...s, at: Date.now() } } satisfies Packs);
  if (s.status === 'READY' && typeof s.testMs === 'number') { const e = await get<EngineSetup>('engine'), slow = (e?.slow ?? []).filter(x => x !== id); await put('engine', { mic: false, ...e, slow: s.testMs > TOO_SLOW_MS ? [...slow, id] : slow, at: Date.now() } satisfies EngineSetup); }
  if (s.status === 'READY' || s.status === 'NONE') void toEngine({ type: 'ROUTES', routes: await routes() });
});
/** For every language the engines that are on this computer, best first. */
async function routes(): Promise<Routes> {
  const [list, state, e] = [await catalogue(), await get<Packs>('packs') ?? {}, await get<EngineSetup>('engine')], ready = list.filter(p => state[p.id]?.status === 'READY'), ctx = { computer: e?.computer ?? null, slow: e?.slow, choice: e?.choice };
  return Object.fromEntries(MEETING_LANGUAGES.map(l => [l.code, enginesFor(l.code, ready, ctx)] as const).filter(x => x[1].length));
}
async function install(id: string): Promise<void> {
  const pack = (await catalogue()).find(p => p.id === id), s = (await get<Packs>('packs'))?.[id];
  if (!pack || ((s?.status === 'DOWNLOADING' || s?.status === 'PREPARING') && Date.now() - s.at < 60_000)) return;
  await packState(id, { status: 'DOWNLOADING', error: null }); await offscreen(); await toEngine({ type: 'INSTALL', pack });
}
/** The only engine of 1.1.x counts as a pack. A download that broke off with the browser is said to be interrupted; a pack whose files are gone is not ready any more. */
async function takeStock(): Promise<void> {
  const e = await get<EngineSetup>('engine'), list = await catalogue();
  if (e?.status === 'READY' && e.model && !(await get<Packs>('packs'))?.[e.model]) { await packState(e.model, { status: 'READY', percent: 100, testMs: e.testMs ?? null }); await inTurn(async () => { const { status: _s, model: _m, testMs: _t, ...keep } = (await get<EngineSetup>('engine'))!; await put('engine', keep); }); }
  const known = await get<Packs>('packs') ?? {}, mine = list.filter(p => known[p.id] && known[p.id].status !== 'NONE');
  if (!mine.length) return;
  await offscreen();
  const [there, b] = [await toEngine({ type: 'CHECK', packs: mine }) as Record<string, boolean> | undefined, await toEngine({ type: 'BUSY' }) as { busy: boolean } | undefined];
  for (const p of mine) {
    if (known[p.id].status === 'READY' && there && !there[p.id]) await packState(p.id, { status: 'NONE', percent: 0, testMs: null });
    if ((known[p.id].status === 'DOWNLOADING' || known[p.id].status === 'PREPARING') && !b?.busy) await packState(p.id, { status: 'FAILED', error: 'It was interrupted.' });
  }
}
/** The languages of the demos of the next day and a half, in advance: only small packs, and only after this computer was set up. A large one is always the person's own decision. `now`: a language chosen in a meeting. */
async function prepare(now?: string): Promise<void> {
  const [a, e] = [await get<Appointments>('appointments'), await get<EngineSetup>('engine')];
  if (!a?.speech || !e?.mic || !e.computer || e.auto === false) return;
  const list = await catalogue(), state = await get<Packs>('packs') ?? {}, ready = await routes();
  for (const l of now ? [now] : new Set(a.demos.filter(d => Date.parse(d.endsAt) > Date.now() && Date.parse(d.startsAt) < Date.now() + 36 * 3_600_000).map(d => d.language ?? 'hi'))) {
    if (ready[l]?.length) continue;
    const best = enginesFor(l, list, { computer: e.computer, slow: e.slow, choice: e.choice }).find(p => p.megabytes <= 120), s = best && state[best.id];
    if (best && (!s || s.status === 'NONE' || (s.status === 'FAILED' && Date.now() - s.at > 30 * 60_000))) await install(best.id);
  }
}
async function startSpeech(demoId: string, streamId: string): Promise<{ ok: boolean; error?: string }> {
  const [run, engine] = [await get<Run>(`run|${demoId}`), await get<EngineState>(`eng|${demoId}`)];
  if (!run?.inCall) return { ok: false, error: 'Join the demo in Google Meet first.' };
  await chrome.storage.local.remove(`drained|${demoId}`);
  await offscreen();
  return (await toEngine({ type: 'START', demoId, streamId, routes: await routes(), language: run.language, also: run.also ?? null, seq: run.seq + run.captions + 1, captured: run.captions, engine: engine?.packs ? engine : null })) as { ok: boolean; error?: string } ?? { ok: false, error: 'The speech engine did not answer. Try again.' };
}

const working = new Map<string, Promise<void>>(), again = new Set<string>();
function sync(demoId: string): Promise<void> {
  const w = working.get(demoId);
  if (w) { again.add(demoId); return w; }
  const p = work(demoId).finally(() => { working.delete(demoId); if (again.delete(demoId)) void sync(demoId); });
  working.set(demoId, p);
  return p;
}
async function work(demoId: string): Promise<void> {
  try {
    for (let round = 0; round < 200; round++) {
      const w = await pending(demoId);
      if (!w.run || (w.sent?.done && !w.events.length && !w.captions.length && !w.end)) return;
      // every new stay in the meeting opens the session again; the CRM finds the same one
      const opens = !w.sent?.sessionId || w.events.some(([, e]) => e.kind === 'JOINED');
      const sessionId = opens ? (await call<MeetStartResult>('/sessions', { demoId, code: w.run.code })).sessionId : w.sent!.sessionId!;
      if (opens) await note(demoId, { sessionId, done: false });
      const events = w.events.slice(0, 200), captions = w.captions.slice(0, 100), last = events.length === w.events.length && captions.length === w.captions.length;
      const body: MeetSync = {
        sentAt: new Date().toISOString(), seenAt: new Date(Math.min(Date.now(), w.run.aliveAt)).toISOString(), connected: w.run.inCall && !w.sent?.awayAt, language: w.run.language,
        transcriptStatus: w.run.capture === 'STOPPED' ? 'CAPTURED' : w.run.capture, events: events.map(([, e]) => e), captions: captions.map(([, c]) => c)
      };
      await call<MeetSyncResult>(`/sessions/${sessionId}/sync`, body);
      // confirmed: deleted here, except a caption that grew while it was under way
      const nowThere = await chrome.storage.local.get(captions.map(([k]) => k));
      await chrome.storage.local.remove([...events.map(([k]) => k), ...captions.filter(([k, c]) => (nowThere[k] as StoredCaption | undefined)?.version === c.version).map(([k]) => k)]);
      if (!last) continue;
      if (w.engine && w.engine.at !== w.sent?.engineAt) {
        // how the transcription went. A CRM that does not know it yet loses nothing of the meeting
        await call(`/sessions/${sessionId}/engine`, engineReport(w.engine)).catch(e => { if (!(e instanceof Refused) || e.status === 0) throw e; });
        await note(demoId, { engineAt: w.engine.at });
      }
      const end = await get<End>(`end|${demoId}`);
      // the last sentences are still being recognised: the end waits for them, not for ever
      if (end && w.engine && !(await get<number>(`drained|${demoId}`)) && Date.now() - end.at < 15 * 60_000 && await listening(demoId)) { await note(demoId, { state: 'WAITING', error: null }); return; }
      if (!end) { await note(demoId, { state: 'SAVED', error: null }); return; }
      // what came while the calls above were under way: the last sentences, and the engine's last report ("done"), which nothing would send after the end
      const late = await pending(demoId);
      if (late.captions.length || (late.engine && late.engine.at !== late.sent?.engineAt)) continue;
      const f = await call<MeetFinishResult>(`/sessions/${sessionId}/finish`, { final: end.final, reason: end.reason });
      if ((await get<End>(`end|${demoId}`))?.at === end.at) await chrome.storage.local.remove(`end|${demoId}`);
      await note(demoId, { state: 'SAVED', error: null, done: end.final, summaryStatus: f.summaryStatus ?? null });
      return;
    }
  } catch (e) { await note(demoId, { state: 'FAILED', error: (e as Error).message }); }
}

/** Every minute, and when a Meet tab closes: what is waiting is sent, a meeting that fell silent is noted as left, and closed after the reconnection time. */
async function round(closed = false): Promise<void> {
  const all = await chrome.storage.local.get(null), minutes = (all.appointments as Appointments | undefined)?.reconnectMinutes ?? 5;
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('run|')) continue;
    const r = v as Run, sent = all[`sent|${r.demoId}`] as Sent | undefined, silent = Date.now() - r.aliveAt;
    if (r.inCall && !sent?.awayAt && silent > (closed ? 12_000 : SILENT)) await note(r.demoId, { awayAt: r.aliveAt });
    const away = (await get<Sent>(`sent|${r.demoId}`))?.awayAt;
    if (r.inCall && away && Date.now() - away > minutes * 60_000 && !all[`end|${r.demoId}`]) {
      const fresh = await get<Run>(k);
      if (fresh && fresh.aliveAt === r.aliveAt) {
        const at = new Date(away).toISOString(), id = crypto.randomUUID();
        await chrome.storage.local.set({ [`ev|${r.demoId}|${id}`]: { id, kind: 'LEFT', at } satisfies StoredEvent, [k]: { ...r, inCall: false, joinedAt: null, before: r.before + (r.joinedAt ? (away - Date.parse(r.joinedAt)) / 1000 : 0) } satisfies Run, [`end|${r.demoId}`]: { final: true, reason: 'TAB_CLOSED', at: Date.now() } satisfies End });
      }
    }
    await sync(r.demoId);
    // finished and confirmed: only the names stay for a day, for the popup; never what was said
    const s = await get<Sent>(`sent|${r.demoId}`);
    if (s?.done && Date.now() - s.at > 86_400_000) await chrome.storage.local.remove([k, `sent|${r.demoId}`, `eng|${r.demoId}`, `drained|${r.demoId}`]);
  }
}
chrome.alarms.get('round').then(a => { if (!a) void chrome.alarms.create('round', { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener(() => void round().then(async () => {
  // nobody is in a demo and nothing is being recognised: the memory of the speech engine is given back
  const all = await chrome.storage.local.get(null), busy = Object.entries(all).some(([k, v]) => (k.startsWith('run|') && (v as Run).inCall) || k.startsWith('end|'));
  if (!busy && await offscreenThere() && !((await toEngine({ type: 'BUSY' })) as { busy?: boolean } | undefined)?.busy) await chrome.offscreen.closeDocument().catch(() => undefined);
}));
chrome.runtime.onStartup.addListener(() => { void round(); void takeStock().finally(() => get<Auth>('auth').then(a => (a ? refresh(true) : undefined))); });
// a new version may ask the CRM for more than the old one kept (the speech engine's switch): asked again at once, not at the next meeting
chrome.runtime.onInstalled.addListener(() => void takeStock().finally(() => get<Auth>('auth').then(a => (a ? refresh(true) : undefined))));
chrome.runtime.onConnect.addListener(p => { p.onDisconnect.addListener(() => { setTimeout(() => void round(true), 13_000); }); });
self.addEventListener('online', () => void round());

/** Two tabs of one demo in this browser would write everything twice: the first one that is alive keeps it. */
const owners = new Map<string, number>();
chrome.runtime.onMessage.addListener((m: Message, from, reply) => {
  const inExtension = from.id === chrome.runtime.id;
  if (!inExtension || (m as { to?: string }).to) return false;
  const x = m as unknown as { type: string; demoId: string; streamId: string; line: StoredCaption; engine: EngineState; id: string; state: Partial<PackState>; language: string };
  if (x.type === 'SPEECH_START') { startSpeech(x.demoId, x.streamId).then(reply, e => reply({ ok: false, error: String((e as Error)?.message ?? e) })); return true; }
  if (x.type === 'LINE') { put(`cap|${x.demoId}|${x.line.id}`, x.line).then(() => { reply({ ok: true }); void sync(x.demoId); }, () => reply({ ok: false })); return true; }
  if (x.type === 'ENGINE') { void put(`eng|${x.demoId}`, x.engine).then(() => reply({ ok: true })); return true; }
  if (x.type === 'DRAINED') { void put(`drained|${x.demoId}`, Date.now()).then(() => sync(x.demoId)).finally(() => reply({ ok: true })); return true; }
  if (x.type === 'WARM') { void routes().then(async r => { const pack = r[x.language || 'hinglish']?.[0]; if (pack) { if (!(await get<Appointments>('appointments'))?.speech) return; await offscreen(); await toEngine({ type: 'WARM', pack }); } else await prepare(x.language || 'hinglish'); }).finally(() => reply({ ok: true })); return true; }
  if (x.type === 'PACK') { void packState(x.id, x.state).finally(() => reply({ ok: true })); return true; }
  if (x.type === 'PACK_GET') { void install(x.id).finally(() => reply({ ok: true })); return true; }
  if (x.type === 'PACK_REMOVE') { void catalogue().then(async l => { const pack = l.find(p => p.id === x.id); if (pack) { await offscreen(); await toEngine({ type: 'REMOVE', pack }); } }).finally(() => reply({ ok: true })); return true; }
  if (x.type === 'PACK_CHECK') { void takeStock().then(() => prepare()).finally(() => reply({ ok: true })); return true; }
  if (x.type === 'RETRY_SPEECH') { void toEngine({ type: 'RETRY', demoId: x.demoId }).finally(() => reply({ ok: true })); return true; }
  if (m.type === 'OWNER' && m.demoId) {
    void get<Run>(`run|${m.demoId}`).then(r => { const o = owners.get(m.demoId!), mine = from.tab?.id ?? -1; const held = r?.inCall && Date.now() - r.aliveAt < 15_000 && o !== undefined && o !== mine; if (!held) owners.set(m.demoId!, mine); reply({ owner: !held, tabId: from.tab?.id ?? null }); });
    return true;
  }
  const job = m.type === 'REFRESH' ? refresh() : m.type === 'HELLO' || m.type === 'PAIRED' ? refresh(true).then(() => round()) : m.type === 'RETRY' ? refresh(true).then(() => round())
    : m.demoId ? note(m.demoId, { awayAt: null }).then(() => sync(m.demoId!)) : Promise.resolve();
  void job.finally(() => reply({ ok: true }));
  return true;
});
