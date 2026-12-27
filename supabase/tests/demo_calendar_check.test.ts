/**
 * The demos' Google calendars (20270627000100, docs/APPOINTO_SLOTS.md; no database, no network: a stand-in for Google and for the database's
 * functions). What counts as a deletion and what never does, a completed demo's event made free, no second event, copies removed, the signed
 * notification channel, and free times worked out after the check. Run: npm run test:unit
 */
import { calendarChanged, channelToken, checkCalendar, freshCalendars, openChannels, runCalendarCheck } from '../../server/meetings/calendarCheck.js';
import { GoogleAuthLostError, listEventMarks, type GoogleConfig } from '../../server/meetings/google.js';
import { syncOne } from '../../server/meetings/worker.js';
import { DemoPipelineService } from '../../server/services/DemoPipelineService.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
type Ev = { id: string; status?: string; crm?: string; description?: string; body?: Record<string, unknown> };
/** Google Calendar, as far as the CRM uses it. `down` answers every call with that status (0: no answer at all). */
function google(events: Ev[], o: { down?: number; gone?: string[]; watch?: number } = {}) {
  const calls: { m: string; url: string; body: any }[] = [];
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input), m = init?.method ?? 'GET', body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ m, url, body });
    const out = (status: number, json: unknown) => new Response(status === 204 ? null : JSON.stringify(json), { status });
    if (o.down === 0) throw new Error('network');
    if (o.down) return out(o.down, { error: { message: `down ${o.down}` } });
    if (url.endsWith('/events/watch')) return o.watch ? out(o.watch, { error: { message: 'WebHook callback must be HTTPS' } }) : out(200, { resourceId: 'res-1', expiration: String(Date.now() + 6e8) });
    const id = /\/events\/([^/?]+)\?/.exec(url)?.[1];
    if (id) {
      if (o.gone?.includes(id)) return out(404, { error: { message: 'Not Found' } });
      const e = events.find(x => x.id === id);
      if (m === 'GET') return e ? out(200, { id, status: e.status ?? 'confirmed', description: e.description }) : out(404, { error: { message: 'Not Found' } });
      if (m === 'DELETE') { if (e) e.status = 'cancelled'; return out(204, null); }
      if (!e || e.status === 'cancelled') return out(404, { error: { message: 'Not Found' } });
      e.body = body;
      return out(200, { id, status: 'confirmed', hangoutLink: 'https://meet.google.com/abc-defg-hij' });
    }
    if (m === 'POST') { events.push({ id: `new-${events.length}`, body }); return out(200, { id: `new-${events.length - 1}`, hangoutLink: 'https://meet.google.com/new-link-abc' }); }
    return out(200, { items: events.map(e => ({ id: e.id, status: e.status ?? 'confirmed', ...(e.crm ? { extendedProperties: { private: { crmMeetingId: e.crm } } } : {}) })) });
  }) as typeof fetch;
  return calls;
}
function database(answers: Record<string, unknown | ((a: any) => unknown)> = {}) {
  const calls: { fn: string; a: any }[] = [];
  const db = { rpc: async (fn: string, a: any) => {
    calls.push({ fn, a });
    const v = answers[fn];
    const data = typeof v === 'function' ? (v as (a: any) => unknown)(a) : v;
    return data instanceof Error ? { data: null, error: { code: 'PGRST202', message: data.message } } : { data: data ?? null, error: null };
  } };
  return { db: db as never, calls, of: (fn: string) => calls.filter(c => c.fn === fn).map(c => c.a) };
}
const cache = (over: Record<string, unknown> = {}) => ({ connection: async (p: string) => ({ profile_id: p, refresh_token_enc: '', calendar_id: 'primary', status: 'CONNECTED', google_email: null }), access: async () => 'at', ...over }) as never;
const cfg: GoogleConfig = { clientId: 'c', clientSecret: 's', tokenKey: 'k'.repeat(40), redirectUri: 'https://crm.example.com/cb' };
const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const due = (...ids: string[]) => ({ profileId: 'ba', events: ids.map(id => ({ meetingId: `m-${id}`, eventId: id, calendarId: 'primary', startsAt: at(48), endsAt: at(49) })) });
const URL_ = 'https://test.example.com';

console.log('--- deleted in Google Calendar');
{
  const calls = google([{ id: 'a' }, { id: 'b', status: 'cancelled' }]);
  const d = database({ demo_event_deleted: 'RELEASED' });
  const r = await checkCalendar(d.db, cache(), due('a', 'b'), URL_);
  check(r.released === 1 && d.of('demo_event_deleted').length === 1 && d.of('demo_event_deleted')[0].p_event === 'b' && d.of('demo_event_deleted')[0].p_proof === 'CANCELLED' && d.of('demo_event_deleted')[0].p_owner === 'ba',
    'the event its organiser deleted is reported with Google\'s own word for it; the one still there is not', d.calls);
  check(calls.filter(c => c.m !== 'GET').length === 0, 'the check writes nothing to Google');
  check(/fields=items%28id%2Cstatus%2CextendedProperties%2Fprivate%2FcrmMeetingId%29/.test(calls[0].url) && !/summary|attendees/.test(calls[0].url), 'only ids, states and the CRM\'s own mark are read, never titles or guests', calls[0].url);
}
for (const [what, down] of [['no answer from Google', 0], ['a Google error', 503], ['too many calls', 429], ['no permission', 403]] as const) {
  google([], { down });
  const d = database({ demo_event_deleted: 'RELEASED' });
  const r = await checkCalendar(d.db, cache(), due('a'), URL_);
  check(r.released === 0 && !d.of('demo_event_deleted').length && !!d.of('demo_calendar_checked')[0].p_error && !d.of('mtg_connection_broken').length, `${what}: no demo is touched, it is written down`, d.calls);
}
{
  google([], { down: 401 });
  const d = database();
  await checkCalendar(d.db, cache(), due('a'), URL_);
  check(!d.of('demo_event_deleted').length && d.of('mtg_connection_broken').length === 1, 'access that ended: no demo is touched, the person is asked to connect again');
  const e = database();
  await checkCalendar(e.db, cache({ access: async () => { throw new GoogleAuthLostError('expired'); } }), due('a'), URL_);
  check(!e.of('demo_event_deleted').length, 'nor when the stored access has expired');
  const f = database();
  const r = await checkCalendar(f.db, cache({ connection: async () => null }), due('a'), URL_);
  check(r.error === 'Google Calendar is not connected.' && !f.of('demo_event_deleted').length, 'nor when the calendar was disconnected');
}
{
  google([{ id: 'other' }]);
  const d = database({ demo_event_deleted: 'UNCONFIRMED' });
  const r = await checkCalendar(d.db, cache(), due('a'), URL_);
  check(r.released === 0 && d.of('demo_event_deleted')[0].p_proof === 'MISSING', 'unknown to this account: the database is told so and decides (another Google account proves nothing)');
}

console.log('--- second copies');
{
  const events: Ev[] = [{ id: 'a', crm: 'm-a' }, { id: 'copy', crm: 'm-a', description: `Demo\n\nBooked through the Amuwa CRM: ${URL_}/?tab=meetings` }, { id: 'live', crm: 'm-a', description: 'Booked through the Amuwa CRM: https://crm.example.com/?tab=meetings' }, { id: 'private' }];
  const calls = google(events);
  const d = database({ demo_calendar_strays: (a: any) => a.p_events });
  const r = await checkCalendar(d.db, cache(), due('a'), URL_);
  check(JSON.stringify(d.of('demo_calendar_strays')[0].p_events.map((e: any) => e.eventId)) === '["copy","live"]', 'only events with the CRM\'s mark that are not the demo\'s own are asked about');
  check(r.removed === 1 && events[1].status === 'cancelled' && !events[2].status && !events[3].status && calls.filter(c => c.m === 'DELETE').every(c => c.url.includes('sendUpdates=none')), 'this CRM\'s copy is removed without an e-mail; the live CRM\'s event in the same calendar stays');
}

console.log('--- the run');
{
  google([{ id: 'x', status: 'cancelled' }]);
  let left = [due('x'), { ...due('x'), profileId: 'ba2' }];
  const d = database({ demo_calendar_due: () => { const v = left; left = []; return v; }, demo_event_deleted: 'RELEASED' });
  const r = await runCalendarCheck({ db: d.db, cfg, cache: cache() });
  check(r.calendars === 2 && r.released === 2 && !r.skipped, 'every calendar that is due', r);
  const old = database({ demo_calendar_due: new Error('Could not find the function') });
  check((await runCalendarCheck({ db: old.db, cfg, cache: cache() })).skipped === 'MIGRATION_NOT_RUN', 'before the migration it does nothing');
  check((await runCalendarCheck({ db: d.db, cfg: null })).skipped === 'NOT_CONFIGURED' && (await runCalendarCheck({ db: d.db, cfg, people: [] })).skipped === 'NOT_CONFIGURED', 'without Google or without people, nothing is asked');
  await freshCalendars([]);
}

console.log('--- the sync of a changed demo');
const meeting = (over: Record<string, unknown> = {}) => ({ id: 'm1', reference: 'MTG-1', title: 'Demo', description: null, kindLabel: 'Demo', startsAt: '2026-12-27T05:05:00Z', endsAt: '2026-12-27T05:20:00Z', timezone: 'Asia/Kolkata', mode: 'GOOGLE_MEET',
  location: 'Google Meet', meetLink: 'https://meet.google.com/abc-defg-hij', hostEmail: 'ba@example.com', hostId: 'ba', createdBy: 'tc', googleOwnerId: 'ba', status: 'COMPLETED', googleEventId: 'a', googleCalendarId: 'primary', version: 4, attendees: [], sourceType: 'ba_demo', ...over }) as never;
{
  const events: Ev[] = [{ id: 'a' }];
  const calls = google(events);
  const d = database();
  check(await syncOne(d.db, cache(), meeting(), true) && events.length === 1, 'a completed demo: its event is changed, none is made');
  const b = events[0].body as any;
  check(b.transparency === 'transparent' && b.start.dateTime === '2026-12-27T05:05:00Z' && b.reminders.useDefault === false && b.reminders.overrides.length === 0 && calls[0].url.includes('sendUpdates=none'), 'it stands where the demo was held, free, without reminders and without an e-mail', b);
  check(!('conferenceData' in b) && !('attendees' in b) && !('summary' in b) && !('organizer' in b), 'its Meet, its guests and its organiser are not touched');
}
{
  const events: Ev[] = [{ id: 'a', status: 'cancelled' }];
  google(events);
  const d = database();
  check(await syncOne(d.db, cache(), meeting(), true) && events.length === 1 && d.of('mtg_sync_done')[0].p_ok === true && !d.of('demo_event_deleted').length, 'deleted by hand after the demo was completed: it stays deleted, and the demo is not touched');
  check(await syncOne(d.db, cache(), meeting({ googleEventId: null }), true) && events.length === 1, 'a completed demo without an event gets none');
}
{
  const events: Ev[] = [{ id: 'a', status: 'cancelled' }];
  google(events);
  const d = database({ demo_event_deleted: 'RELEASED' });
  check(await syncOne(d.db, cache(), meeting({ status: 'SCHEDULED' }), true) && events.length === 1, 'a demo still to come whose event was deleted: no second event is made');
  const moved = database({ demo_event_deleted: 'RECREATE' });
  check(await syncOne(moved.db, cache(), meeting({ status: 'SCHEDULED' }), true) && events.length === 2, 'moved in the CRM meanwhile: its new time gets an event');
  const old = database({ demo_event_deleted: new Error('Could not find the function') });
  check(await syncOne(old.db, cache(), meeting({ status: 'SCHEDULED' }), true) && events.length === 3, 'before the migration, as it was');
  google(events, { down: 503 });
  const down = database();
  check(!(await syncOne(down.db, cache(), meeting({ status: 'SCHEDULED' }), true)) && down.of('mtg_sync_done')[0].p_ok === false && !down.of('demo_event_deleted').length, 'Google fails: the demo is kept and tried again');
}

console.log('--- Google\'s notifications');
{
  const calls = google([]);
  const d = database({ demo_calendar_channels_due: ['ba'] });
  check((await openChannels({ db: d.db, cfg, cache: cache(), url: URL_ })).opened === 1 && calls[0].body.address === `${URL_}/api/v1/integrations/google/calendar-changes` && calls[0].body.type === 'web_hook', 'a channel is opened to this CRM', calls[0].body);
  const saved = d.of('demo_calendar_channel_saved')[0];
  check(saved.p_resource === 'res-1' && saved.p_channel === calls[0].body.id && !saved.p_error && calls[0].body.token === channelToken(saved.p_channel, cfg), 'and remembered, with a token only this server can make');
  const h = { channel: saved.p_channel, token: calls[0].body.token, state: 'exists' };
  const c = database({ demo_calendar_changed: 'ba' });
  check(await calendarChanged(h, c.db, cfg) === 'ba', 'a real message names the calendar');
  check(await calendarChanged({ ...h, token: 'x' }, c.db, cfg) === null && await calendarChanged({ ...h, channel: 'not-a-uuid' }, c.db, cfg) === null && await calendarChanged({}, c.db, cfg) === null && c.calls.length === 1, 'a forged one is ignored before the database is asked');
  check(await calendarChanged({ ...h, state: 'sync' }, c.db, cfg) === null, 'Google\'s hello starts nothing');
  google([], { watch: 401 });
  const refused = database({ demo_calendar_channels_due: ['ba'] });
  check((await openChannels({ db: refused.db, cfg, cache: cache(), url: URL_ })).failed === 1 && /did not open/.test(refused.of('demo_calendar_channel_saved')[0].p_error) && !refused.of('mtg_connection_broken').length, 'a refused address never counts as a lost Google connection');
  check((await openChannels({ db: refused.db, cfg, cache: cache(), url: 'http://localhost' })).failed === 0, 'nothing is asked for an address Google cannot reach');
  let page = 0;
  globalThis.fetch = (async () => new Response(JSON.stringify(page++ ? { items: [{ id: 'z' }] } : { items: [{ id: 'y' }], nextPageToken: 'p2' }), { status: 200 })) as never;
  check((await listEventMarks('at', 'primary', new Date(), new Date())).length === 2, 'a long calendar is read to its last page');
}

console.log('--- free times');
{
  const order: string[] = [];
  const asked: any[] = [];
  const slot = (s: string) => ({ start: s });
  const repo = { candidates: async () => ['b1', 'b2'], logLanguageRequest: async () => undefined,
    slots: async (_l: string, i: any) => { order.push('slots'); asked.push(i); return { slots: i.to ? [] : [slot('2026-12-30T10:00:00Z')], durationMinutes: 45, clientTimezone: 'Asia/Kolkata', reason: i.to ? 'Nobody is free.' : null }; },
    book: async (_l: string, i: any) => { asked.push(i); return { id: 'd' }; } };
  const svc = new DemoPipelineService(repo as never, async () => ({ b1: [] }), async () => undefined, async () => undefined, async ids => { await new Promise(r => setTimeout(r, 20)); order.push(`fresh:${ids.join(',')}`); });
  const lead = '11111111-1111-4111-8111-111111111111', q = { serviceCode: 'STARTER', clientTimezone: 'Asia/Kolkata' };
  const r = await svc.slots(lead, { ...q, from: '2026-12-28', to: '2026-12-28', baId: '22222222-2222-4222-8222-222222222222' });
  check(order[0] === 'fresh:b1,b2' && order[1] === 'slots', 'the calendars are compared before the free times are worked out', order);
  check(r.reason === 'Nobody is free.' && r.alternatives?.[0].start === '2026-12-30T10:00:00Z' && asked[1].from === null && asked[1].to === null, 'nobody free on that day: the next free times are offered', r);
  check(!('ba' in asked[0]) && !JSON.stringify(asked).includes('22222222'), 'a Business Associate sent by an older screen is not used');
  await svc.book(lead, { ...q, startsAt: '2026-12-30T10:00:00Z', idempotencyKey: 'key-12345678', baId: '22222222-2222-4222-8222-222222222222' });
  check(order.filter(x => x.startsWith('fresh')).length === 3 && !JSON.stringify(asked[2]).includes('22222222'), 'and compared again when the booking is confirmed');
}
console.log(`=== DEMO CALENDAR CHECK TESTS PASSED (${passed}) ===`);
process.exit(0);
