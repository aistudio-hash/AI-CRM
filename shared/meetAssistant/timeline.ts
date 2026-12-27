/** The real times of a meeting, from what the extension saw. What was not seen is null: a time is never taken from the calendar and never guessed. */
export type MeetEventKind = 'JOINED' | 'LEFT' | 'PEER_JOINED' | 'PEER_LEFT' | 'PRESENCE_KNOWN' | 'CONSENT' | 'CONSENT_WITHDRAWN' | 'CAPTURE_ON' | 'CAPTURE_OFF' | 'CAPTIONS_LOST' | 'CAPTIONS_BACK' | 'LANGUAGE' | 'STOPPED';
export const MEET_EVENT_KINDS = ['JOINED', 'LEFT', 'PEER_JOINED', 'PEER_LEFT', 'PRESENCE_KNOWN', 'CONSENT', 'CONSENT_WITHDRAWN', 'CAPTURE_ON', 'CAPTURE_OFF', 'CAPTIONS_LOST', 'CAPTIONS_BACK', 'LANGUAGE', 'STOPPED'] as const;
export interface MeetEvent { kind: MeetEventKind; at: string; data?: Record<string, unknown> }
/** CAPTIONS_OFF: nothing was transcribed although everybody agreed (in version 1.0.0: Google Meet showed no captions). */
export type IncompleteReason = 'CAPTIONS_OFF' | 'DISCONNECTED' | 'PAUSED' | 'STARTED_LATE' | 'STOPPED_EARLY' | 'TOO_SLOW' | 'ENGINE_FAILED' | 'AUDIO_LOST';
export interface IncompletePeriod { from: string; to: string; reason: IncompleteReason }
export interface MeetTimeline {
  joinedAt: string | null; endedAt: string | null; clientJoinedAt: string | null; presenceKnown: boolean;
  connectedSeconds: number; waitingSeconds: number | null; interactionSeconds: number | null; disconnectedSeconds: number; captureSeconds: number;
  rejoins: number; incomplete: IncompletePeriod[]; consented: boolean;
}
type Span = [number, number];
const sum = (s: Span[]) => Math.round(s.reduce((n, [a, b]) => n + b - a, 0) / 1000);
const overlap = (x: Span[], y: Span[]): Span[] => x.flatMap(([a, b]) => y.map(([c, d]): Span => [Math.max(a, c), Math.min(b, d)])).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
const iso = (t: number) => new Date(t).toISOString();
/** Shorter gaps are not worth a remark. */
const SMALL = 10_000, LATE = 60_000;

export function timeline(events: MeetEvent[], lastSeenAt: string | null, endAt?: string | null): MeetTimeline {
  const ev = events.map(e => ({ ...e, t: Date.parse(e.at) })).sort((a, b) => a.t - b.t);
  const seen = Math.max(endAt ? Date.parse(endAt) : 0, !endAt && lastSeenAt ? Date.parse(lastSeenAt) : 0, ...(endAt ? [] : ev.filter(e => e.kind !== 'LEFT').map(e => e.t)), 0);
  const spans = (on: MeetEventKind[], off: MeetEventKind[]): Span[] => {
    const out: Span[] = []; let from: number | null = null;
    for (const e of ev) {
      if (on.includes(e.kind)) from ??= e.t;
      else if (off.includes(e.kind) && from !== null) { if (e.t > from) out.push([from, e.t]); from = null; }
    }
    if (from !== null && seen > from) out.push([from, seen]);
    return out;
  };
  const connected = spans(['JOINED'], ['LEFT']);
  const peers = overlap(spans(['PEER_JOINED'], ['PEER_LEFT', 'LEFT']), connected), capture = overlap(spans(['CAPTURE_ON'], ['CAPTURE_OFF', 'LEFT']), connected);
  const lost = overlap(spans(['CAPTIONS_LOST'], ['CAPTIONS_BACK', 'CAPTURE_OFF', 'LEFT']), connected);
  const first = connected[0]?.[0] ?? null, last = connected[connected.length - 1]?.[1] ?? null;
  const clientAt = ev.find(e => e.kind === 'PEER_JOINED')?.t ?? null, presenceKnown = clientAt !== null || ev.some(e => e.kind === 'PRESENCE_KNOWN');
  const consentAt = ev.find(e => e.kind === 'CONSENT')?.t ?? null;
  const gaps = connected.slice(1).map((c, i): Span => [connected[i][1], c[0]]);
  const incomplete: IncompletePeriod[] = [];
  const add = (reason: IncompleteReason, [a, b]: Span, min = SMALL) => { if (b - a >= min) incomplete.push({ from: iso(a), to: iso(b), reason }); };
  if (consentAt !== null && last !== null) {
    for (const s of lost) add('CAPTIONS_OFF', s);
    for (const g of gaps) if (g[1] > consentAt) add('DISCONNECTED', g);
    const start = capture[0]?.[0] ?? null;
    if (clientAt !== null && start !== null) add('STARTED_LATE', [clientAt, start], LATE);
    // capture that ended while everybody was still there, and either went on later (a pause) or did not
    for (let i = 0; i < capture.length; i++) {
      const to = capture[i][1], next = capture[i + 1]?.[0] ?? last;
      for (const g of overlap([[to, next]], connected)) add(capture[i + 1] ? 'PAUSED' : 'STOPPED_EARLY', g);
    }
    if (!capture.length) add('CAPTIONS_OFF', [consentAt, last]);
  }
  const before = clientAt === null ? connected : overlap(connected, [[0, clientAt]]);
  return {
    joinedAt: first === null ? null : iso(first), endedAt: last === null ? null : iso(last), clientJoinedAt: clientAt === null ? null : iso(clientAt), presenceKnown,
    connectedSeconds: sum(connected), waitingSeconds: presenceKnown ? sum(before) : null, interactionSeconds: presenceKnown ? sum(peers) : null, disconnectedSeconds: sum(gaps), captureSeconds: sum(capture),
    rejoins: Math.max(0, connected.length - 1), incomplete: incomplete.sort((a, b) => a.from.localeCompare(b.from)), consented: consentAt !== null
  };
}
