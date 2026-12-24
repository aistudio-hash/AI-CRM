import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings } from '../automations/config.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { extractNotes, notesDocument, type ExtractedNotes } from './notesDocument.js';
import { googleApiError, googleCall, googleConfig, GoogleApiError, GoogleAuthLostError } from './google.js';
import { lost, missingFunction, TokenCache } from './worker.js';

/**
 * Gemini's meeting notes ("smart notes") of the Business Associates' demos (docs/DEMO_MEETING_NOTES.md; migration 20270608000100).
 *
 *   1. CONFIGURE  before the demo: automatic note-taking is switched on for its Google Meet (only the notes: recording and transcription are
 *                 left as the organiser has them);
 *   2. SYNC       after it: the conference record of the meeting (Google's own proof that it took place, with its real start and end), its smart
 *                 notes, and the Google document they are in.
 *
 * Everything is read as the demo's organiser (the Business Associate, with their own Google connection). No AI is called: the sections are read
 * out of the document as Gemini wrote them. The database decides what is due, when to look again and when to give up (demo_notes_claim /
 * demo_notes_result); this module only asks Google. No note, link or name is ever logged.
 */
const MEET = 'https://meet.googleapis.com/v2';
const DOCS = 'https://docs.googleapis.com/v1/documents';
const HOUR = 3_600_000;

export interface NotesJob { id: string; kind: 'CONFIGURE' | 'SYNC'; demoId: string; ownerId: string; meetingCode: string; startsAt: string; endsAt: string }
export interface NotesFile { conferenceRecordId: string; smartNoteId: string; documentId: string; url: string | null }
export interface NotesResult {
  outcome: 'NOT_STARTED' | 'IN_PROGRESS' | 'AWAITING' | 'SYNCED' | 'UNAVAILABLE' | 'PERMISSION' | 'ERROR';
  error?: string;
  retry?: boolean;
  actualStart?: string;
  actualEnd?: string;
  durationSeconds?: number;
  conferenceRecordId?: string;
  smartNoteId?: string;
  documentId?: string;
  documentUrl?: string | null;
  documents?: NotesFile[];
  text?: string;
  extracted?: ExtractedNotes;
}
export interface NotesRunSummary { configured: number; synced: number; waiting: number; failed: number; skipped?: string; error?: string }

type Fetch = typeof fetch;
type Json = Record<string, any>;
const auth = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

/** Google's machine-readable reason of a refusal (SERVICE_DISABLED, ACCESS_TOKEN_SCOPE_INSUFFICIENT, ...). */
const reasonOf = (json: Json | null): string => (json?.error?.details as Json[] | undefined)?.find(d => typeof d?.reason === 'string')?.reason ?? '';
class NotesPermissionError extends Error {}

function refuse(status: number, json: Json | null, text: string, what: string): Error {
  const reason = reasonOf(json);
  if (reason === 'SERVICE_DISABLED') {
    return new GoogleApiError(`${what}: the API is not enabled in the CRM's Google Cloud project. The administrator must enable the Google Meet API and the Google Docs API.`, status, true);
  }
  if (status === 403) {
    return new NotesPermissionError(reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'
      ? 'Google says the CRM has no permission to read meeting notes. Allow meeting notes again and tick every permission.'
      : `${what}: Google refused access. The meeting or its notes belong to another Google account, or your Workspace administrator blocks the CRM.`);
  }
  return googleApiError(status, json, text, what);
}

async function get(url: string, token: string, what: string, f: Fetch): Promise<Json> {
  const r = await googleCall(f, url, { method: 'GET', ...auth(token) });
  if (r.status !== 200 || !r.json) throw refuse(r.status, r.json, r.text, what);
  return r.json as Json;
}

/**
 * Switches automatic note-taking on for a meeting made by Google Calendar. The meeting code only finds the space; the change needs its own name.
 * The mask names the notes setting alone, so recording and transcription are never changed.
 */
export async function enableAutoNotes(token: string, meetingCode: string, f: Fetch = fetch): Promise<void> {
  const space = await get(`${MEET}/spaces/${encodeURIComponent(meetingCode)}`, token, 'Google Meet could not find the meeting', f);
  if (!/^spaces\/[\w-]+$/.test(String(space.name))) throw new GoogleApiError('Google Meet did not name the meeting space.', 200, true);
  if (space.config?.artifactConfig?.smartNotesConfig?.autoSmartNotesGeneration === 'ON') return;
  const r = await googleCall(f, `${MEET}/${space.name}?updateMask=config.artifactConfig.smartNotesConfig.autoSmartNotesGeneration`, {
    method: 'PATCH',
    headers: { ...auth(token).headers, 'content-type': 'application/json' },
    body: JSON.stringify({ config: { artifactConfig: { smartNotesConfig: { autoSmartNotesGeneration: 'ON' } } } })
  });
  if (r.status !== 200) throw refuse(r.status, r.json, r.text, 'Google Meet could not switch on automatic notes');
}

const last = (name: unknown) => String(name ?? '').split('/').pop() ?? '';

/** Every page of a list, bounded (a demo has one or two conferences; ten pages would be a fault). */
async function listAll(url: string, key: string, token: string, what: string, f: Fetch): Promise<Json[]> {
  const out: Json[] = [];
  let page = '';
  for (let i = 0; i < 5; i++) {
    const json = await get(`${url}${url.includes('?') ? '&' : '?'}pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, token, what, f);
    out.push(...((json[key] as Json[] | undefined) ?? []));
    page = String(json.nextPageToken ?? '');
    if (!page) break;
  }
  return out;
}

/** What Google has of one demo's meeting. Throws only for refusals and network trouble. */
export async function fetchNotes(token: string, job: Pick<NotesJob, 'meetingCode' | 'startsAt' | 'endsAt'>, f: Fetch = fetch): Promise<NotesResult> {
  if (!/^[a-z]+-[a-z]+-[a-z]+$/.test(job.meetingCode)) return { outcome: 'ERROR', retry: false, error: 'The demo has no valid Google Meet link.' };
  // the same link stays on a moved demo: only a conference around THIS time is this demo's
  const from = new Date(new Date(job.startsAt).getTime() - HOUR).toISOString();
  const to = new Date(new Date(job.endsAt).getTime() + 12 * HOUR).toISOString();
  const filter = `space.meeting_code = "${job.meetingCode}" AND start_time >= "${from}" AND start_time <= "${to}"`;
  const records = (await listAll(`${MEET}/conferenceRecords?filter=${encodeURIComponent(filter)}`, 'conferenceRecords', token, 'Google Meet could not list the meeting', f))
    .filter(r => /^conferenceRecords\/[\w-]+$/.test(String(r.name)) && r.startTime)
    .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
  if (!records.length) return { outcome: 'NOT_STARTED' };
  const actualStart = new Date(records[0].startTime).toISOString();
  if (records.some(r => !r.endTime)) return { outcome: 'IN_PROGRESS', actualStart, conferenceRecordId: last(records[0].name) };

  const seconds = (r: Json) => Math.max(0, Math.round((new Date(r.endTime).getTime() - new Date(r.startTime).getTime()) / 1000));
  const longest = [...records].sort((a, b) => seconds(b) - seconds(a))[0];
  const held = {
    actualStart,
    actualEnd: new Date(Math.max(...records.map(r => new Date(r.endTime).getTime()))).toISOString(),
    // left and joined again: the time spent in the meeting, without the gap
    durationSeconds: records.reduce((n, r) => n + seconds(r), 0),
    conferenceRecordId: last(longest.name)
  };
  const files: NotesFile[] = [];
  for (const r of records) {
    const notes = await listAll(`${MEET}/${r.name}/smartNotes`, 'smartNotes', token, 'Google Meet could not list the meeting notes', f);
    // Gemini is still writing one of them: all are read together, later
    if (notes.some(n => n.state !== 'FILE_GENERATED')) return { outcome: 'AWAITING', ...held };
    for (const n of notes) {
      const documentId = last(n.docsDestination?.document);
      if (!/^[\w-]{10,200}$/.test(documentId)) continue;
      files.push({ conferenceRecordId: last(r.name), smartNoteId: last(n.name), documentId, url: `https://docs.google.com/document/d/${documentId}/edit` });
    }
  }
  if (!files.length) return { outcome: 'AWAITING', ...held };

  const docs = [];
  for (const file of files) docs.push(notesDocument(await get(`${DOCS}/${encodeURIComponent(file.documentId)}?includeTabsContent=true`, token, 'Google Docs could not open the meeting notes', f)));
  const text = docs.map(d => d.text).filter(Boolean).join('\n\n----------\n\n');
  const extracted = extractNotes(docs.flatMap(d => d.lines));
  if (extracted.none || !text.trim()) {
    return { outcome: 'UNAVAILABLE', ...held, error: extracted.none ? `Gemini wrote no summary: "${extracted.none}"`.slice(0, 400) : 'Gemini\'s notes document is empty.' };
  }
  const main = files.find(x => x.conferenceRecordId === held.conferenceRecordId) ?? files[0];
  return { outcome: 'SYNCED', ...held, conferenceRecordId: main.conferenceRecordId, smartNoteId: main.smartNoteId, documentId: main.documentId, documentUrl: main.url, documents: files, text, extracted };
}

/** A failed look-up, as the database records it. */
export function failure(err: unknown): NotesResult {
  const error = (err instanceof Error ? err.message : 'The meeting notes could not be read.').slice(0, 500);
  if (err instanceof NotesPermissionError || err instanceof GoogleAuthLostError) return { outcome: 'PERMISSION', error };
  return { outcome: 'ERROR', error, retry: err instanceof GoogleApiError ? err.retry : true };
}

/**
 * One run: what is due (at most `limit` meetings), or one demo ("Sync again"). Each result is stored as soon as it is known, and a meeting that
 * was not reached stays due. Never throws; does nothing before the migration is run or while Google is not configured.
 */
export async function runDemoNotes(opts: { db?: SupabaseClient; limit?: number; budgetMs?: number; demoId?: string; fetch?: Fetch; cache?: Pick<TokenCache, 'connection' | 'access'> } = {}): Promise<NotesRunSummary> {
  const sum: NotesRunSummary = { configured: 0, synced: 0, waiting: 0, failed: 0 };
  if (!opts.db && !hasServiceClient()) return { ...sum, skipped: 'NO_SERVICE_KEY' };
  const cfg = googleConfig(process.env, automationSettings().appUrl ?? undefined);
  if (!cfg && !opts.cache) return { ...sum, skipped: 'GOOGLE_NOT_CONFIGURED' };
  const db = opts.db ?? getServiceClient();
  const cache = opts.cache ?? new TokenCache(db, cfg!);
  const f = opts.fetch ?? fetch;
  const deadline = Date.now() + (opts.budgetMs ?? 15_000);
  try {
    const { data, error } = await db.rpc('demo_notes_claim', { p_limit: opts.limit ?? 6, p_demo: opts.demoId ?? null });
    if (error) return { ...sum, ...(missingFunction(error) ? { skipped: 'MIGRATION_NOT_RUN' } : { error: error.message.slice(0, 200) }) };
    for (const job of (data ?? []) as NotesJob[]) {
      if (Date.now() > deadline) break;
      const run = async <T>(work: (token: string) => Promise<T>): Promise<T> => {
        const c = await cache.connection(job.ownerId);
        if (!c) throw new NotesPermissionError('Connect your Google account again to fetch the meeting notes.');
        try { return await work(await cache.access(c)); } catch (err) {
          if (err instanceof GoogleAuthLostError) await lost(db, job.ownerId, err);
          throw err;
        }
      };
      if (job.kind === 'CONFIGURE') {
        const err = await run(t => enableAutoNotes(t, job.meetingCode, f)).then(() => null, e => failure(e));
        await db.rpc('demo_notes_configured', { p_id: job.id, p_code: job.meetingCode, p_ok: !err, p_error: err?.error ?? null, p_final: !!err && err.outcome === 'ERROR' && !err.retry });
        if (err) sum.failed++; else sum.configured++;
        console.log(JSON.stringify({ level: 'info', msg: 'demo auto notes', demo: job.demoId, ok: !err, outcome: err?.outcome ?? 'ON' }));
        continue;
      }
      const result = await run(t => fetchNotes(t, job, f)).catch(failure);
      const saved = await db.rpc('demo_notes_result', { p_id: job.id, p_code: job.meetingCode, p: result });
      if (saved.error || result.outcome === 'ERROR' || result.outcome === 'PERMISSION') sum.failed++;
      else if (result.outcome === 'SYNCED') sum.synced++;
      else sum.waiting++;
      console.log(JSON.stringify({ level: saved.error ? 'error' : 'info', msg: 'demo notes sync', demo: job.demoId, outcome: result.outcome, stored: saved.error ? false : saved.data }));
    }
  } catch (err) {
    sum.error = (err instanceof Error ? err.message : 'failed').slice(0, 200);
  }
  return sum;
}
