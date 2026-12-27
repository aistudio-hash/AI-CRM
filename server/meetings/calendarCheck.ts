import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings } from '../automations/config.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { deleteEvent, eventState, googleConfig, GoogleAuthLostError, listEventMarks, watchCalendar, type GoogleConfig } from './google.js';
import { lost, TokenCache } from './worker.js';

/**
 * Compares the demos still to come with the Google calendars that hold them (docs/APPOINTO_SLOTS.md, migration 20270627000100).
 *
 *   - An event its organiser deleted cancels the demo, which frees the slot. Only Google's own "cancelled" counts (or "unknown" on the very account
 *     it was written to); the database decides, and never touches a demo that is completed or being held. No answer, no permission, an expired or
 *     missing connection: nothing changes, it is written down and asked again.
 *   - A second copy of a demo's event, or one a cancelled demo left behind, is removed (only events this CRM made; no e-mail goes out).
 *
 * It runs when Google says the calendar changed (a push channel, seconds), before free times are offered, and every five minutes as the safety net.
 */
export interface CalendarCheckSummary { calendars: number; released: number; removed: number; failed: number; skipped?: string }
interface Due { profileId: string; events: { meetingId: string; eventId: string; calendarId: string; startsAt: string; endsAt: string }[] }
type Cache = Pick<TokenCache, 'connection' | 'access'>;
const DAY = 86_400_000;
const AT_ONCE = 4;
const appUrl = () => (automationSettings().appUrl ?? 'https://crm.amuwacorporation.com').replace(/\/+$/, '');

/** One calendar. Throws nothing; answers what it changed. */
export async function checkCalendar(db: SupabaseClient, cache: Cache, d: Due, url = appUrl()): Promise<{ released: number; removed: number; error: string | null }> {
  const out = { released: 0, removed: 0, error: null as string | null };
  try {
    const c = await cache.connection(d.profileId);
    if (!c) out.error = 'Google Calendar is not connected.';
    else {
      const token = await cache.access(c);
      const until = Math.max(Date.now() + 62 * DAY, ...d.events.map(e => Date.parse(e.endsAt) + DAY));
      for (const calendarId of new Set([...d.events.map(e => e.calendarId), c.calendar_id || 'primary'])) {
        const marks = await listEventMarks(token, calendarId, new Date(Date.now() - DAY / 2), new Date(until));
        const live = new Set(marks.filter(m => !m.cancelled).map(m => m.eventId));
        for (const e of d.events.filter(x => x.calendarId === calendarId && !live.has(x.eventId))) {
          // not in the list: asked about by itself before anything is decided (it may only have been moved far away in Google)
          const { state } = await eventState(token, calendarId, e.eventId);
          if (state === 'LIVE') continue;
          const r = await db.rpc('demo_event_deleted', { p_meeting: e.meetingId, p_event: e.eventId, p_owner: d.profileId, p_proof: state });
          if (r.error) throw new Error(r.error.message);
          if (r.data === 'RELEASED') out.released++;
        }
        const ours = new Set(d.events.map(e => e.eventId));
        const extra = marks.filter(m => !m.cancelled && m.crmMeetingId && !ours.has(m.eventId)).map(m => ({ meetingId: m.crmMeetingId, eventId: m.eventId }));
        if (!extra.length) continue;
        const strays = await db.rpc('demo_calendar_strays', { p_owner: d.profileId, p_events: extra });
        for (const s of (strays.error ? [] : strays.data ?? []) as { eventId: string }[]) {
          const e = await eventState(token, calendarId, s.eventId);
          // made by this CRM, not by its other environment (both can write to the same person's calendar)
          if (e.state !== 'LIVE' || !e.description.includes(`${url}/?tab=meetings`)) continue;
          await deleteEvent(token, calendarId, s.eventId, fetch, { notify: false });
          out.removed++;
        }
      }
    }
  } catch (err) {
    if (err instanceof GoogleAuthLostError) await lost(db, d.profileId, err);
    out.error = (err as Error).message.slice(0, 300);
  }
  await db.rpc('demo_calendar_checked', { p_profile: d.profileId, p_error: out.error });
  return out;
}

/** The calendars that are due (or only these people's, when their last comparison is older than `maxAge` seconds). Never throws. */
export async function runCalendarCheck(o: { limit?: number; budgetMs?: number; people?: string[]; maxAge?: number; db?: SupabaseClient; cfg?: GoogleConfig | null; cache?: Cache } = {}): Promise<CalendarCheckSummary> {
  const sum: CalendarCheckSummary = { calendars: 0, released: 0, removed: 0, failed: 0 };
  const cfg = o.cfg ?? googleConfig(process.env, appUrl());
  if (!cfg || (!o.db && !hasServiceClient()) || o.people?.length === 0) return { ...sum, skipped: 'NOT_CONFIGURED' };
  try {
    const db = o.db ?? getServiceClient(), cache = o.cache ?? new TokenCache(db, cfg), deadline = Date.now() + (o.budgetMs ?? 12_000);
    // one group at a time: a calendar that is taken is always compared, and none is taken once the time is up
    for (let left = o.limit ?? 20; left > 0 && Date.now() < deadline; left -= AT_ONCE) {
      const r = await db.rpc('demo_calendar_due', { p_limit: Math.min(AT_ONCE, left), p_people: o.people ?? null, p_max_age: o.maxAge ?? 240 });
      if (r.error) return { ...sum, skipped: r.error.code === 'PGRST202' ? 'MIGRATION_NOT_RUN' : 'FAILED' };
      const due = (r.data ?? []) as Due[];
      for (const x of await Promise.all(due.map(d => checkCalendar(db, cache, d)))) {
        sum.calendars++; sum.released += x.released; sum.removed += x.removed; if (x.error) sum.failed++;
      }
      if (due.length < AT_ONCE) break;
    }
  } catch {
    sum.skipped = 'FAILED';
  }
  return sum;
}

/** Before free times are offered or booked: these people's calendars, if not compared within the last minute. Waits a few seconds at most. */
export async function freshCalendars(people: string[], after: () => Promise<unknown> = async () => undefined): Promise<void> {
  const run = runCalendarCheck({ people, maxAge: 60, limit: 12, budgetMs: 3_000 }).then(r => (r.released ? after() : undefined)).catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([run, new Promise<void>(done => { timer = setTimeout(done, 4_000); })]);
  clearTimeout(timer);
}

// ---------------------------------------------------------------------------
// Google's notifications
// ---------------------------------------------------------------------------
export const CALENDAR_CHANGES_PATH = '/integrations/google/calendar-changes';
/** What Google sends back with every notification of a channel: only this server can make it. */
export const channelToken = (channelId: string, cfg: Pick<GoogleConfig, 'tokenKey'>) => createHmac('sha256', `calendar-channel:${cfg.tokenKey}`).update(channelId).digest('base64url');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The person whose calendar changed, or null: a forged or unknown channel, or only Google's hello. */
export async function calendarChanged(h: { channel?: string; token?: string; state?: string }, db?: SupabaseClient, cfg = googleConfig(process.env, appUrl())): Promise<string | null> {
  if (!cfg || !h.channel || !UUID.test(h.channel) || !h.token) return null;
  const want = Buffer.from(channelToken(h.channel, cfg)), got = Buffer.from(h.token);
  if (want.length !== got.length || !timingSafeEqual(want, got) || h.state === 'sync') return null;
  const r = await (db ?? getServiceClient()).rpc('demo_calendar_changed', { p_channel: h.channel });
  return r.error ? null : (r.data as string | null);
}

/** Opens a notification channel for calendars that have none, or whose week ends. Google may refuse the address: the five-minute run goes on alone. */
export async function openChannels(o: { limit?: number; db?: SupabaseClient; cfg?: GoogleConfig | null; cache?: Cache; url?: string } = {}): Promise<{ opened: number; failed: number }> {
  const out = { opened: 0, failed: 0 };
  const cfg = o.cfg ?? googleConfig(process.env, appUrl()), url = o.url ?? appUrl();
  if (!cfg || !url.startsWith('https://') || (!o.db && !hasServiceClient())) return out;
  const db = o.db ?? getServiceClient(), cache = o.cache ?? new TokenCache(db, cfg);
  const r = await db.rpc('demo_calendar_channels_due', { p_limit: o.limit ?? 3 });
  for (const profile of (r.error ? [] : r.data ?? []) as string[]) {
    const id = randomUUID();
    const saved = (p: Record<string, unknown>) => db.rpc('demo_calendar_channel_saved', { p_profile: profile, p_channel: id, p_resource: null, p_expires: null, ...p });
    try {
      const c = await cache.connection(profile);
      if (!c) continue;
      const w = await watchCalendar(await cache.access(c), c.calendar_id || 'primary', { id, token: channelToken(id, cfg), address: `${url}/api/v1${CALENDAR_CHANGES_PATH}` });
      await saved({ p_resource: w.resourceId, p_expires: w.expiresAt });
      out.opened++;
    } catch (err) {
      await saved({ p_error: (err as Error).message.slice(0, 300) });
      out.failed++;
    }
  }
  return out;
}
