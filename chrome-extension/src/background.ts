import type { ApiResponse, MeetAppointments, MeetFinishResult, MeetStartResult, MeetSyncResult } from '../../shared/contracts';
import type { MeetSync } from '../../shared/validation';
import { CRM_URL, get, put, type Appointments, type Auth, type End, type Message, type Run, type Sent, type StoredCaption, type StoredEvent } from './shared';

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
  try { const a = await call<MeetAppointments>('/appointments'); await put('appointments', { at: Date.now(), reconnectMinutes: a.reconnectMinutes, demos: a.demos } satisfies Appointments); await chrome.storage.local.remove('problem'); }
  catch (e) { await put('problem', (e as Error).message); if (e instanceof Refused && e.status === 403) await chrome.storage.local.remove('auth'); }
})().finally(() => { refreshing = null; });

const pending = async (demoId: string) => {
  const all = await chrome.storage.local.get(null);
  const of = <T>(kind: string) => Object.entries(all).filter(([k]) => k.startsWith(`${kind}|${demoId}|`)) as [string, T][];
  return { run: all[`run|${demoId}`] as Run | undefined, sent: all[`sent|${demoId}`] as Sent | undefined, end: all[`end|${demoId}`] as End | undefined,
    events: of<StoredEvent>('ev').sort((a, b) => a[1].at.localeCompare(b[1].at)), captions: of<StoredCaption>('cap').sort((a, b) => a[1].seq - b[1].seq) };
};
const note = async (demoId: string, p: Partial<Sent>) => put(`sent|${demoId}`, { sessionId: null, state: 'WAITING', error: null, done: false, summaryStatus: null, awayAt: null, ...(await get<Sent>(`sent|${demoId}`)), at: Date.now(), ...p } satisfies Sent);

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
      const end = await get<End>(`end|${demoId}`);
      if (!end) { await note(demoId, { state: 'SAVED', error: null }); return; }
      if ((await pending(demoId)).captions.length) continue;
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
    if (s?.done && Date.now() - s.at > 86_400_000) await chrome.storage.local.remove([k, `sent|${r.demoId}`]);
  }
}
chrome.alarms.get('round').then(a => { if (!a) void chrome.alarms.create('round', { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener(() => void round());
chrome.runtime.onStartup.addListener(() => void round());
chrome.runtime.onConnect.addListener(p => { p.onDisconnect.addListener(() => { setTimeout(() => void round(true), 13_000); }); });
self.addEventListener('online', () => void round());

/** Two tabs of one demo in this browser would write everything twice: the first one that is alive keeps it. */
const owners = new Map<string, number>();
chrome.runtime.onMessage.addListener((m: Message, from, reply) => {
  const inExtension = from.id === chrome.runtime.id;
  if (!inExtension) return false;
  if (m.type === 'OWNER' && m.demoId) {
    void get<Run>(`run|${m.demoId}`).then(r => { const o = owners.get(m.demoId!), mine = from.tab?.id ?? -1; const held = r?.inCall && Date.now() - r.aliveAt < 15_000 && o !== undefined && o !== mine; if (!held) owners.set(m.demoId!, mine); reply({ owner: !held }); });
    return true;
  }
  const job = m.type === 'REFRESH' ? refresh() : m.type === 'HELLO' || m.type === 'PAIRED' ? refresh(true).then(() => round()) : m.type === 'RETRY' ? refresh(true).then(() => round())
    : m.demoId ? note(m.demoId, { awayAt: null }).then(() => sync(m.demoId!)) : Promise.resolve();
  void job.finally(() => reply({ ok: true }));
  return true;
});
