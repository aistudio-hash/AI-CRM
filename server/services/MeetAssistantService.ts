import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MeetActivity, MeetAppointments, MeetEngine, MeetFinishResult, MeetSessionDetail, MeetSessionMaterial, MeetStartResult, MeetSyncResult } from '../../shared/contracts.js';
import { cleanTranscript, transcriptText } from '../../shared/meetAssistant/captions.js';
import { languageLabel } from '../../shared/meetAssistant/languages.js';
import { CATALOGUE } from '../../shared/meetAssistant/packs.js';
import { timeline, type IncompletePeriod, type IncompleteReason, type MeetTimeline } from '../../shared/meetAssistant/timeline.js';
import { summarises, summariseMeeting, type SummaryFlag } from '../../shared/meetingSummary/index.js';
import { meetActivityQuerySchema, meetEngineSchema, meetFinishSchema, meetJoinSchema, meetStartSchema, meetSyncSchema, MEETING_TRANSCRIPT_MAX, uuidSchema } from '../../shared/validation.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { unwrap } from '../repositories/base.js';

/**
 * Amuwa Meeting Assistant (docs/MEETING_ASSISTANT.md, migration 20270624000100): the CRM's side of the Chrome extension.
 *
 * The extension never holds a CRM login. It has its own key (only the hash is stored), which reaches the meet_ext_* functions and nothing else; each
 * of them acts as the key's owner and checks the demo, its Business Associate and its Meet code. The times, the cleaned transcript and the summary are worked
 * out here from the stored captions, never taken from the browser, and by the CRM's own code: nothing is sent to another service.
 */
const KEY_PREFIX = 'crmma_';
const KEY_PATTERN = /^crmma_[A-Za-z0-9_-]{43}$/;
export const meetKeyHash = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');
export function meetKeyFrom(header: string | undefined): string {
  const key = (header ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!KEY_PATTERN.test(key)) throw new AppError('UNAUTHENTICATED', 'This browser is not connected to the CRM. Open the CRM and sign in as a Business Associate.');
  return key;
}
/** Before the migration is run on a database, the functions do not exist there. */
const notReady = (e: { code?: string; message: string } | null) => !!e && (e.code === 'PGRST202' || /could not find the function/i.test(e.message));
async function rpc<T>(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await db.rpc(fn, args);
  if (notReady(r.error)) throw new AppError('SERVICE_UNAVAILABLE', 'The Meeting Assistant is not set up on this CRM yet: its database file has to be run first.');
  return unwrap(r) as T;
}

const clock = (at: string) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).format(new Date(at));
const WHY: Record<IncompleteReason, string> = {
  CAPTIONS_OFF: 'the transcription was not running', DISCONNECTED: 'the Business Associate was not connected', PAUSED: 'the transcription was paused',
  STARTED_LATE: 'the client was there, but the transcription had not started', STOPPED_EARLY: 'the meeting went on after the transcription was stopped',
  TOO_SLOW: 'the audio processing was too far behind', ENGINE_FAILED: 'the speech recognition was interrupted', AUDIO_LOST: 'the client\'s audio was not available'
};
const holeFlag = (p: IncompletePeriod): SummaryFlag => ({ kind: 'INCOMPLETE', message: `Nothing was captured from ${clock(p.from)} to ${clock(p.to)}: ${WHY[p.reason]}. What was said then is not in the summary.` });

type Finish = MeetTimeline & { final: boolean; reason: string; lastSeenAt: string | null; transcript: string | null; summaryLanguage: string; generated: { summary: string; engineVersion: string; details: unknown } | null; error?: string };
/** Everything the end of a meeting writes. `summarise` is the phase 1 engine; a failure of it loses nothing: the transcript stays and it is tried again. */
export function finishOf(m: MeetSessionMaterial, o: { final: boolean; reason: string; endAt?: string | null; engine?: MeetEngine | null }, summarise = summariseMeeting): Finish {
  const seen = timeline(m.events, m.lastSeenAt, o.endAt), t = { ...seen, incomplete: [...seen.incomplete, ...(o.engine?.gaps ?? [])].sort((a, b) => Date.parse(a.from) - Date.parse(b.from)) }, lines = cleanTranscript(m.captions, m.associateName);
  const base = { ...t, final: o.final, reason: o.reason, lastSeenAt: m.lastSeenAt, summaryLanguage: 'AUTO' };
  const transcript = transcriptText(lines).slice(0, MEETING_TRANSCRIPT_MAX);
  if (!transcript) return { ...base, transcript: null, generated: null };
  try {
    const { summary, engineVersion, ...details } = summarise({ transcript, clientName: m.clientName, businessName: m.businessName, associateName: m.associateName });
    const unread = [...new Set(m.captions.map(c => c.language).filter((l): l is string => !!l && !summarises(l)))];
    const flags: SummaryFlag[] = [...t.incomplete.map(holeFlag), ...unread.map((l): SummaryFlag => ({ kind: 'LANGUAGE', message: `The CRM cannot summarise ${languageLabel(l)} yet. The transcript is kept; write that part yourself.` })), ...details.flags];
    return { ...base, transcript, generated: { summary, engineVersion, details: { ...details, flags } } };
  } catch {
    return { ...base, transcript, generated: null, error: 'The summary could not be written. It is tried again automatically.' };
  }
}

/** The speech engine is a switch of the environment: on in testing, off everywhere else until MEET_SPEECH_ENGINE says "on". */
export const speechEngineAllowed = (env: NodeJS.ProcessEnv = process.env) => { const v = (env.MEET_SPEECH_ENGINE ?? '').trim().toLowerCase(); return v ? v === 'on' : env.CRM_ENVIRONMENT === 'staging'; };
/** null also before its migration is run: nothing else depends on it. */
const engineOf = async (db: SupabaseClient, fn: 'meet_engine_read' | 'meet_engine_get', session: string): Promise<MeetEngine | null> => { const r = await db.rpc(fn, { p_session: session }); return r.error ? null : r.data as MeetEngine | null; };

const service = () => { if (!hasServiceClient()) throw new AppError('SERVICE_UNAVAILABLE', 'The Meeting Assistant is not set up on the server.'); return getServiceClient(); };

/** The calls of the extension. */
export const meetExtension = {
  appointments: async (header: string | undefined, db = service()): Promise<MeetAppointments> => ({ ...await rpc<MeetAppointments>(db, 'meet_ext_appointments', { p_key_hash: meetKeyHash(meetKeyFrom(header)) }), speech: speechEngineAllowed(), packs: CATALOGUE }),
  engine(header: string | undefined, id: unknown, body: unknown, db = service()) {
    return rpc<MeetEngine>(db, 'meet_ext_engine', { p_key_hash: meetKeyHash(meetKeyFrom(header)), p_session: parse(uuidSchema, id), p: parse(meetEngineSchema, body) });
  },
  start(header: string | undefined, body: unknown, db = service()) {
    const b = parse(meetStartSchema, body);
    return rpc<MeetStartResult>(db, 'meet_ext_start', { p_key_hash: meetKeyHash(meetKeyFrom(header)), p_demo: b.demoId, p_code: b.code });
  },
  sync(header: string | undefined, id: unknown, body: unknown, db = service()) {
    return rpc<MeetSyncResult>(db, 'meet_ext_sync', { p_key_hash: meetKeyHash(meetKeyFrom(header)), p_session: parse(uuidSchema, id), p: parse(meetSyncSchema, body) });
  },
  /** The meeting ended (or only its transcription, `final: false`): sent once more it changes nothing. */
  async finish(header: string | undefined, id: unknown, body: unknown, db = service()): Promise<MeetFinishResult> {
    const hash = meetKeyHash(meetKeyFrom(header)), session = parse(uuidSchema, id), b = parse(meetFinishSchema, body);
    const m = await rpc<MeetSessionMaterial>(db, 'meet_ext_material', { p_key_hash: hash, p_session: session });
    return rpc<MeetFinishResult>(db, 'meet_ext_finish', { p_key_hash: hash, p_session: session, p: finishOf(m, { ...b, engine: await engineOf(db, 'meet_engine_read', session) }) });
  }
};

/** The signed-in Business Associate. */
export class MeetAssistantService {
  constructor(private readonly db: SupabaseClient) {}
  /** Connects this browser's extension. The key is returned once and never stored. */
  async connect(): Promise<{ key: string; profileId: string; name: string; expiresAt: string }> {
    const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const d = await rpc<{ profileId: string; name: string; expiresAt: string }>(this.db, 'meet_device_connect', { p_key_hash: meetKeyHash(key), p_label: 'Google Chrome' });
    return { key, profileId: d.profileId, name: d.name, expiresAt: d.expiresAt };
  }
  disconnect() { return rpc<{ revoked: number }>(this.db, 'meet_device_revoke', {}); }
  join(body: unknown) { return rpc<{ sessionId: string; demoId: string; code: string }>(this.db, 'meet_join_prepare', { p_demo: parse(meetJoinSchema, body).demoId }); }
  activity(query: unknown) { return rpc<MeetActivity>(this.db, 'meet_activity_list', { p: parse(meetActivityQuerySchema, query ?? {}) }); }
  async session(id: unknown): Promise<MeetSessionDetail> {
    const { captions, events, ...s } = await rpc<Omit<MeetSessionDetail, 'lines' | 'languageChanges' | 'engine'> & MeetSessionMaterial>(this.db, 'meet_session_get', { p_session: parse(uuidSchema, id) });
    return { ...s, engine: await engineOf(this.db, 'meet_engine_get', s.sessionId), captions, lines: cleanTranscript(captions, s.associateName), languageChanges: events.filter(e => e.kind === 'LANGUAGE').map(e => ({ at: e.at, from: (e.data?.from as string) ?? null, to: (e.data?.to as string) ?? null, also: (e.data?.also as string) ?? null })) };
  }
  /** "Retry": the stored captions are summarised again. A meeting that is still running is left alone. */
  async retry(id: unknown): Promise<MeetFinishResult> {
    const m = await rpc<MeetSessionMaterial>(this.db, 'meet_session_material', { p_session: parse(uuidSchema, id) });
    if (!m.finalised && m.lastSeenAt && Date.now() - Date.parse(m.lastSeenAt) < 5 * 60_000) throw new AppError('CONFLICT', 'This meeting is still running. Its summary is written when it ends.');
    return rpc<MeetFinishResult>(service(), 'meet_sessions_finish', { p_session: m.sessionId, p: finishOf(m, { final: true, reason: 'RETRY', engine: await engineOf(service(), 'meet_engine_read', m.sessionId) }) });
  }
}

/** Every five minutes: meetings that broke off and did not come back, and summaries that failed. One database call when nothing is due. Never throws. */
export async function runMeetSessions(db: SupabaseClient | null = hasServiceClient() ? getServiceClient() : null): Promise<{ finished: number; failed: number; skipped?: string }> {
  if (!db) return { finished: 0, failed: 0, skipped: 'NO_SERVICE_KEY' };
  const r = await db.rpc('meet_sessions_claim', { p_limit: 5 });
  if (r.error) return { finished: 0, failed: 0, skipped: notReady(r.error) ? 'MIGRATION_NOT_RUN' : 'FAILED' };
  let finished = 0, failed = 0;
  for (const m of (r.data ?? []) as (MeetSessionMaterial & { reason: string })[]) {
    const w = await db.rpc('meet_sessions_finish', { p_session: m.sessionId, p: finishOf(m, { final: true, reason: m.reason, engine: await engineOf(db, 'meet_engine_read', m.sessionId) }) });
    if (w.error) failed++; else finished++;
  }
  return { finished, failed };
}
