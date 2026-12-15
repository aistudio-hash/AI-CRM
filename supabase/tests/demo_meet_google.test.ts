/**
 * Demo Meet link on the presenter's calendar (migration 20270430000100; no database, no network): a demo's client is never a Google guest
 * and Google never e-mails about a demo; the CRM e-mails the client and waits for the Meet link; a demo is organised by its presenter; an
 * event left on a previous presenter's calendar is removed without any e-mail. Run: npm run test:unit
 */
import { deleteEvent, eventBody, insertEvent, patchEvent, type CalendarMeeting } from '../../server/meetings/google.js';
import { renderMeetingEmail, type MailMeeting } from '../../server/meetings/mail.js';
import { beforeDemoMigration, legacyDemoEvent, mailDecision, missingFunction, organiserOf, removeStale, type ClaimedMail } from '../../server/meetings/worker.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
function fakeFetch(replies: { status: number; body: unknown }[]) {
  const calls: { url: string; method: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), method: String(init?.method) });
    const r = replies.shift() ?? { status: 200, body: { id: 'ev' } };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const demo: CalendarMeeting = {
  id: '11111111-1111-4111-8111-111111111111', reference: 'MTG-000099', title: 'Demo', description: null, kindLabel: 'Demo',
  startsAt: '2026-12-15T09:30:00Z', endsAt: '2026-12-15T10:15:00Z', timezone: 'Asia/Kolkata', mode: 'GOOGLE_MEET', location: 'Google Meet',
  meetLink: null, hostEmail: 'ba@amuwa.com', version: 2, sourceType: 'ba_demo',
  attendees: [
    { email: 'lead@example.com', name: 'Ravi', role: 'EXTERNAL', profileId: null },
    { email: 'tl@amuwa.com', name: 'Team Lead', role: 'REQUIRED', profileId: 'p1' }
  ]
};

// ---------------------------------------------------------------------------
// the Google event of a demo
// ---------------------------------------------------------------------------
const body = eventBody(demo, 'https://crm.example.com', true) as any;
check(JSON.stringify(body.attendees) === JSON.stringify([{ email: 'tl@amuwa.com', displayName: 'Team Lead' }]),
  'a demo\'s client is not a Google guest; colleagues still are', body.attendees);
check(body.conferenceData?.createRequest?.conferenceSolutionKey?.type === 'hangoutsMeet', 'the demo still gets a Google Meet link');
const other = eventBody({ ...demo, sourceType: null }, 'https://crm.example.com', true) as any;
check(other.attendees.length === 2 && other.attendees.some((a: any) => a.email === 'lead@example.com'), 'any other meeting keeps its guests outside the company');

// ---------------------------------------------------------------------------
// Google never e-mails about a demo
// ---------------------------------------------------------------------------
{
  const { f, calls } = fakeFetch([{ status: 200, body: { id: 'e1', hangoutLink: 'https://meet.google.com/abc-defg-hij' } }, { status: 200, body: { id: 'e1' } }, { status: 204, body: null }, { status: 204, body: null }]);
  const r = await insertEvent('at', 'primary', body, f, { notify: false });
  check(r.meetLink === 'https://meet.google.com/abc-defg-hij' && calls[0].url.includes('sendUpdates=none'), 'creating a demo event sends no Google e-mail and returns the Meet link');
  await patchEvent('at', 'primary', 'e1', body, f, { notify: false });
  check(calls[1].url.includes('sendUpdates=none'), 'changing it sends none');
  await deleteEvent('at', 'primary', 'e1', f, { notify: false });
  check(calls[2].method === 'DELETE' && calls[2].url.includes('sendUpdates=none'), 'removing it sends none');
  await deleteEvent('at', 'primary', 'e2', f);
  check(!calls[3].url.includes('sendUpdates=none') || process.env.APP_ENV === 'staging', 'other meetings keep Google\'s e-mails (outside the test site)');
}

// ---------------------------------------------------------------------------
// the demo is on its presenter's calendar
// ---------------------------------------------------------------------------
check(organiserOf({ googleOwnerId: null, createdBy: 'tc', hostId: 'ba', sourceType: 'ba_demo' }) === 'ba', 'a demo booked by a Telecaller is organised by the presenting BA');
check(organiserOf({ googleOwnerId: 'ba1', createdBy: 'tc', hostId: 'ba2', sourceType: 'ba_demo' }) === 'ba1', 'an existing event is changed where it is');
check(organiserOf({ googleOwnerId: null, createdBy: 'c', hostId: 'h', sourceType: null }) === 'c', 'any other meeting: the creator, as before');

// before migration 20270430000100 (its worker functions are missing) a demo is synced exactly as before: the booker's calendar, the
// client a Google guest; an event made before it stays where it is
check(missingFunction({ code: 'PGRST202' }) && missingFunction({ code: '42883' }) && !missingFunction({ code: '57014' }) && !missingFunction(null),
  'a missing worker function is recognised (and only that)');
const claimedDemo = { googleOwnerId: null, createdBy: 'tc', hostId: 'ba', sourceType: 'ba_demo', googleEventId: null } as any;
check(organiserOf(beforeDemoMigration(claimedDemo)) === 'tc' && beforeDemoMigration(claimedDemo).sourceType === null,
  'before the migration: the booker organises the demo, as before');
check(beforeDemoMigration({ ...claimedDemo, sourceType: 'manual' }).sourceType === 'manual', 'other meetings are untouched');
check(legacyDemoEvent({ sourceType: 'ba_demo', googleEventId: 'ev', googleOwnerId: 'tc', hostId: 'ba' }), 'an event already on the booker\'s calendar is an older one');
check(!legacyDemoEvent({ sourceType: 'ba_demo', googleEventId: 'ev', googleOwnerId: 'ba', hostId: 'ba' }) &&
      !legacyDemoEvent({ sourceType: 'ba_demo', googleEventId: null, googleOwnerId: null, hostId: 'ba' }),
  'an event on the presenter\'s calendar, or none yet, follows the new rule');

// ---------------------------------------------------------------------------
// the CRM e-mails the demo's client, and waits for the Meet link
// ---------------------------------------------------------------------------
const mailMeeting = (over: Record<string, unknown> = {}) => ({
  id: demo.id, reference: 'MTG-000099', title: 'Demo', description: null, hostName: 'Priya', hostEmail: 'ba@amuwa.com', startsAt: '2026-12-15T09:30:00Z',
  endsAt: '2026-12-15T10:15:00Z', timezone: 'Asia/Kolkata', mode: 'GOOGLE_MEET', location: 'Google Meet', meetLink: null, status: 'SCHEDULED',
  decisionNote: null, cancelReason: null, proposedStartsAt: null, proposedEndsAt: null, bookedVia: 'SYSTEM', version: 1, kind: 'DEMO',
  sourceType: 'ba_demo', googleSyncStatus: 'PENDING', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z', ...over
});
const mail = (kind: ClaimedMail['kind'], over: Record<string, unknown> = {}): ClaimedMail => ({
  id: 1, toEmail: 'lead@example.com', toName: 'Ravi', kind, meetingVersion: 1, toProfileId: null, organizerEmail: 'ba@amuwa.com', organizerName: 'Priya',
  meeting: mailMeeting(over) as any
});
const before = new Date('2026-12-14T10:00:00Z').getTime();
check(mailDecision(mail('CONFIRMED'), before) === 'DEFER', 'the confirmation waits while the presenter\'s calendar makes the Meet link');
check(mailDecision(mail('CONFIRMED', { meetLink: 'https://meet.google.com/abc-defg-hij', googleSyncStatus: 'SYNCED' }), before) === 'SEND',
  'it is sent once the link exists (Google sent nothing)');
check(mailDecision(mail('CONFIRMED', { googleSyncStatus: 'NOT_CONNECTED' }), before) === 'SEND',
  'a presenter without Google: the client is still told, the link follows from the BA');
check(mailDecision(mail('CONFIRMED'), new Date('2026-12-15T09:31:00Z').getTime()) === 'SEND', 'it never waits past the start of the demo');
check(mailDecision(mail('RESCHEDULED'), before) === 'DEFER' && mailDecision(mail('HOST_CHANGED'), before) === 'DEFER',
  'a new time or a new presenter waits for the new link too');
check(mailDecision(mail('CONFIRMED', { googleSyncStatus: 'FAILED', updatedAt: '2026-12-15T09:00:00Z' }), new Date('2026-12-15T09:10:00Z').getTime()) === 'DEFER',
  'a failed attempt still waits for the retry (a few minutes)');
check(mailDecision(mail('CONFIRMED', { googleSyncStatus: 'FAILED', updatedAt: '2026-12-15T08:00:00Z' }), new Date('2026-12-15T08:45:00Z').getTime()) === 'SEND',
  'a sync that keeps failing no longer holds the client\'s e-mail until the demo starts');
check(mailDecision(mail('CANCELLED', { googleSyncStatus: 'SYNCED' }), before) === 'SEND', 'a cancellation is sent at once');
check(mailDecision(mail('CONFIRMED', { mode: 'IN_PERSON', location: 'Pune office' }), before) === 'SEND', 'an in-person demo does not wait for a link');
check(mailDecision({ ...mail('CONFIRMED', { googleSyncStatus: 'SYNCED' }), toProfileId: 'p1', toEmail: 'tl@amuwa.com' }, before) === 'SKIP',
  'a colleague\'s copy follows the usual rule');
const changed = renderMeetingEmail('HOST_CHANGED', { ...(mailMeeting({ meetLink: 'https://meet.google.com/new-link-xyz' }) as unknown as MailMeeting) }, 'Ravi', null);
check(!/same link/.test(changed.html) && changed.html.includes('https://meet.google.com/new-link-xyz') && changed.html.includes('Priya'),
  'the new-presenter e-mail carries the new presenter and the new link (not "the same link")');
const noLink = renderMeetingEmail('CONFIRMED', mailMeeting() as unknown as MailMeeting, 'Ravi', null);
check(!/calendar invitation/.test(noLink.html), 'a demo e-mail never promises a Google invitation');

// ---------------------------------------------------------------------------
// an event left on a previous presenter's calendar
// ---------------------------------------------------------------------------
{
  const rpcs: { fn: string; args: any }[] = [];
  const db = { rpc: async (fn: string, args: any) => { rpcs.push({ fn, args }); return { data: null, error: null }; } } as any;
  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => { deleted.push(`${init.method} ${url}`); return new Response(null, { status: 204 }); }) as any;
  try {
    const cache = { connection: async (id: string) => (id === 'ba1' ? { profile_id: 'ba1', refresh_token_enc: 'x', calendar_id: 'primary', status: 'CONNECTED', google_email: 'ba1@x.com' } : null),
      access: async () => 'token' } as any;
    check(await removeStale(db, cache, { id: 7, ownerId: 'ba1', calendarId: 'primary', eventId: 'ev-old' }), 'the old event is removed');
    check(deleted.length === 1 && deleted[0].startsWith('DELETE') && deleted[0].includes('ev-old') && deleted[0].includes('sendUpdates=none'),
      'quietly: nobody is e-mailed', deleted);
    check(rpcs[0].fn === 'mtg_stale_done' && rpcs[0].args.p_id === 7 && rpcs[0].args.p_ok === true, 'and the removal is recorded');
    check(await removeStale(db, cache, { id: 8, ownerId: 'ba-gone', calendarId: 'primary', eventId: 'ev-x' }) && deleted.length === 1 && rpcs[1].args.p_ok === true,
      'a previous presenter who disconnected Google: nothing to remove, the row is closed');
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'Backend Error' } }), { status: 500 })) as any;
    check(!(await removeStale(db, cache, { id: 9, ownerId: 'ba1', calendarId: 'primary', eventId: 'ev-y' })) && rpcs[2].args.p_ok === false && rpcs[2].args.p_error,
      'a Google error is recorded and tried again later');
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ---------------------------------------------------------------------------
// an event Google made without a link yet says why; the worker run records the link and leaves a trace
// ---------------------------------------------------------------------------
{
  const { f } = fakeFetch([{ status: 200, body: { id: 'e9', conferenceData: { createRequest: { status: { statusCode: 'pending' } } } } }]);
  const r = await insertEvent('at', 'primary', body, f, { notify: false });
  check(r.meetLink === null && r.conferenceStatus === 'pending', 'an event made without its Meet link yet reports Google\'s conference state', r);
}
{
  const { encryptToken, googleConfig } = await import('../../server/meetings/google.js');
  const { runMeetingsDispatch } = await import('../../server/meetings/worker.js');
  const env = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', GOOGLE_TOKEN_KEY: 'k'.repeat(40) } as NodeJS.ProcessEnv;
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const cfg = googleConfig(env)!;
  const claimed = { ...demo, hostId: 'ba1', createdBy: 'tc1', googleOwnerId: 'ba1', status: 'SCHEDULED', googleEventId: null, googleCalendarId: null };
  const rpcs: { fn: string; args: any }[] = [];
  const db = {
    rpc: async (fn: string, args?: any) => {
      rpcs.push({ fn, args });
      if (fn === 'mtg_sync_claim') return { data: [claimed], error: null };
      if (fn === 'mtg_stale_claim' || fn === 'mtg_mail_claim') return { data: [], error: null };
      return { data: null, error: null };
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { profile_id: 'ba1', refresh_token_enc: encryptToken('rt', cfg), calendar_id: 'primary', status: 'CONNECTED', google_email: 'ba@amuwa.com' } }) }) }) })
  } as any;
  const urls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    if (String(url).includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
    return new Response(JSON.stringify({ id: 'ev-77', hangoutLink: 'https://meet.google.com/zzz-yyyy-xxx' }), { status: 200 });
  }) as unknown as typeof fetch;
  const lines: any[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => { try { lines.push(JSON.parse(String(a[0]))); } catch { /* not a trace line */ } };
  let summary;
  try {
    summary = await runMeetingsDispatch({ db, budgetMs: 5000 });
  } finally {
    console.log = realLog;
    globalThis.fetch = realFetch;
    for (const k of Object.keys(env)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
  const done = rpcs.find(r => r.fn === 'mtg_sync_done');
  check(summary.synced === 1 && done?.args.p_ok === true && done.args.p_meet_link === 'https://meet.google.com/zzz-yyyy-xxx' && done.args.p_owner === 'ba1',
    'the worker run creates the event on the BA\'s calendar and saves the Meet link Google returned', { summary, done });
  check(urls.some(u => u.includes('/calendars/primary/events?conferenceDataVersion=1&sendUpdates=none')), 'it asks Google for a Meet conference, without any Google e-mail to the client', urls);
  const trace = lines.find(l => l.msg === 'meeting google sync');
  check(trace && trace.ok === true && trace.hasMeetLink === true && trace.source === 'ba_demo' && trace.meeting === demo.id, 'and leaves a trace of the sync', lines);
  check(!JSON.stringify(lines).includes('meet.google.com') && !JSON.stringify(lines).includes('lead@example.com'), 'the trace has no Meet link and no guest address', lines);
}

console.log(`\n=== ${passed} DEMO MEET LINK (GOOGLE) CHECKS PASSED ===`);
