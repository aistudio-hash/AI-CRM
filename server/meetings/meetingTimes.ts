import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings } from '../automations/config.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { googleApiError, googleCall, googleConfig, GoogleApiError, GoogleAuthLostError } from './google.js';
import { lost, missingFunction, TokenCache } from './worker.js';

/**
 * When a Business Associate's demo really began and ended, from Google Meet's own record of the meeting (docs/DEMO_MEETING_NOTES.md; migrations
 * 20270608000100 and 20270701000100). Only the times: the notes come from the CRM's own summary engine, and nothing is asked of Gemini.
 *
 * It is the second source: the database asks for a demo only where the Meeting Assistant did not measure the meeting, and only of a Business Associate
 * who allowed the CRM to read their Meet records before. Read as the demo's organiser; the database decides what is due, when to look again and when to
 * give up (demo_notes_claim / demo_notes_result). No link or name is ever logged.
 */
const MEET = 'https://meet.googleapis.com/v2';
const HOUR = 3_600_000, QUARTER = 900_000;

/** CONFIGURE (switching Gemini's notes on) is only ever answered by a database without 20270701000100; it is not done any more. */
export interface TimesJob { id: string; kind: 'CONFIGURE' | 'SYNC'; demoId: string; ownerId: string; meetingCode: string; startsAt: string; endsAt: string }
export interface TimesResult {
  /** AWAITING: over, but somebody may still join again; UNAVAILABLE: settled (the database's word for "there is nothing more to fetch") */
  outcome: 'NOT_STARTED' | 'IN_PROGRESS' | 'AWAITING' | 'UNAVAILABLE' | 'PERMISSION' | 'ERROR';
  error?: string;
  retry?: boolean;
  actualStart?: string;
  actualEnd?: string;
  durationSeconds?: number;
  conferenceRecordId?: string;
}
export interface TimesRunSummary { measured: number; waiting: number; failed: number; skipped?: string; error?: string }

type Fetch = typeof fetch;
type Json = Record<string, any>;
const auth = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

/** Google's machine-readable reason of a refusal (SERVICE_DISABLED, ACCESS_TOKEN_SCOPE_INSUFFICIENT, ...). */
const reasonOf = (json: Json | null): string => (json?.error?.details as Json[] | undefined)?.find(d => typeof d?.reason === 'string')?.reason ?? '';
class TimesPermissionError extends Error {}

function refuse(status: number, json: Json | null, text: string, what: string): Error {
  const reason = reasonOf(json);
  if (reason === 'SERVICE_DISABLED') {
    return new GoogleApiError(`${what}: the API is not enabled in the CRM's Google Cloud project. The administrator must enable the Google Meet API.`, status, true);
  }
  if (status === 403) {
    return new TimesPermissionError(reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'
      ? 'Google says the CRM has no permission to read this meeting.'
      : `${what}: Google refused access. The meeting belongs to another Google account, or your Workspace administrator blocks the CRM.`);
  }
  return googleApiError(status, json, text, what);
}

async function get(url: string, token: string, what: string, f: Fetch): Promise<Json> {
  const r = await googleCall(f, url, { method: 'GET', ...auth(token) });
  if (r.status !== 200 || !r.json) throw refuse(r.status, r.json, r.text, what);
  return r.json as Json;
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
export async function fetchTimes(token: string, job: Pick<TimesJob, 'meetingCode' | 'startsAt' | 'endsAt'>, f: Fetch = fetch, now = Date.now()): Promise<TimesResult> {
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
  // left a moment ago: joined again on the same link, it is the same meeting
  return { outcome: now - new Date(held.actualEnd).getTime() < QUARTER ? 'AWAITING' : 'UNAVAILABLE', ...held };
}

/** A failed look-up, as the database records it. */
export function failure(err: unknown): TimesResult {
  const error = (err instanceof Error ? err.message : 'The meeting could not be read.').slice(0, 500);
  if (err instanceof TimesPermissionError || err instanceof GoogleAuthLostError) return { outcome: 'PERMISSION', error };
  return { outcome: 'ERROR', error, retry: err instanceof GoogleApiError ? err.retry : true };
}

/**
 * One run: what is due (at most `limit` meetings), or one demo. Each result is stored as soon as it is known, and a meeting that
 * was not reached stays due. Never throws; does nothing before the migration is run or while Google is not configured.
 */
export async function runMeetingTimes(opts: { db?: SupabaseClient; limit?: number; budgetMs?: number; demoId?: string; fetch?: Fetch; cache?: Pick<TokenCache, 'connection' | 'access'> } = {}): Promise<TimesRunSummary> {
  const sum: TimesRunSummary = { measured: 0, waiting: 0, failed: 0 };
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
    for (const job of (data ?? []) as TimesJob[]) {
      if (Date.now() > deadline) break;
      const run = async <T>(work: (token: string) => Promise<T>): Promise<T> => {
        const c = await cache.connection(job.ownerId);
        if (!c) throw new TimesPermissionError('The Google account is not connected any more.');
        try { return await work(await cache.access(c)); } catch (err) {
          if (err instanceof GoogleAuthLostError) await lost(db, job.ownerId, err);
          throw err;
        }
      };
      if (job.kind !== 'SYNC') continue;
      const result = await run(t => fetchTimes(t, job, f)).catch(failure);
      const saved = await db.rpc('demo_notes_result', { p_id: job.id, p_code: job.meetingCode, p: result });
      if (saved.error || result.outcome === 'ERROR' || result.outcome === 'PERMISSION') sum.failed++;
      else if (result.outcome === 'UNAVAILABLE') sum.measured++;
      else sum.waiting++;
      console.log(JSON.stringify({ level: saved.error ? 'error' : 'info', msg: 'demo meeting times', demo: job.demoId, outcome: result.outcome, stored: saved.error ? false : saved.data }));
    }
  } catch (err) {
    sum.error = (err instanceof Error ? err.message : 'failed').slice(0, 200);
  }
  return sum;
}
