/**
 * Demo meeting notes (server/meetings/meetingTimes.ts, when a demo really took place; shared/baDailyReport.ts; the Demo Meeting Summary of the performance PDF).
 * No database, no network: Google is a fake. Run: npm run test:unit
 */
import { inflateSync } from 'node:zlib';
import type { BaDailyFacts, DemoMeeting, PerfReport } from '../../shared/contracts.js';
import { composeBaDailyReport, firstWords } from '../../shared/baDailyReport.js';
import { countWords, perfPdfQuerySchema } from '../../shared/validation.js';
import { authorizeUrl, GoogleAuthLostError } from '../../server/meetings/google.js';
import { renderMeetingEmail } from '../../server/meetings/mail.js';
import { failure, fetchTimes, runMeetingTimes } from '../../server/meetings/meetingTimes.js';
import { performanceFileName, renderPerformancePdf } from '../../server/performance/reportPdf.js';
import { teamReport } from '../../server/performance/teamReport.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
type Reply = { status?: number; body: unknown };
function google(route: (url: URL, init: RequestInit) => Reply) {
  const calls: { method: string; url: URL; body: any }[] = [];
  const f = (async (u: string, init: RequestInit) => {
    const url = new URL(String(u));
    calls.push({ method: String(init.method), url, body: init.body ? JSON.parse(String(init.body)) : null });
    const r = route(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

// ---- when the meeting took place ------------------------------------------------------------------------------------------------------------------
const job = { meetingCode: 'abc-defg-hij', startsAt: '2026-12-23T05:00:00.000Z', endsAt: '2026-12-23T05:30:00.000Z' };
const rec = (id: string, start: string, end?: string) => ({ name: `conferenceRecords/${id}`, startTime: `2026-12-23T${start}Z`, ...(end ? { endTime: `2026-12-23T${end}Z` } : {}) });
const meet = (records: unknown[]) => google(() => ({ body: { conferenceRecords: records } }));
{
  const { f, calls } = meet([rec('r1', '05:02:00', '05:34:00')]);
  const r = await fetchTimes('tok', job, f);
  check(r.outcome === 'UNAVAILABLE' && r.durationSeconds === 1920 && r.actualStart === '2026-12-23T05:02:00.000Z' && r.actualEnd === '2026-12-23T05:34:00.000Z' && r.conferenceRecordId === 'r1', 'the real start, end and duration', r);
  const filter = calls[0].url.searchParams.get('filter');
  check(filter === 'space.meeting_code = "abc-defg-hij" AND start_time >= "2026-12-23T04:00:00.000Z" AND start_time <= "2026-12-23T17:30:00.000Z"', 'the meeting is found by its code and this demo\'s time', filter);
  check(calls.length === 1 && calls[0].method === 'GET' && calls[0].url.pathname === '/v2/conferenceRecords', 'one question, and never for Gemini\'s notes or a document', calls);
}
check((await fetchTimes('t', job, meet([]).f)).outcome === 'NOT_STARTED', 'no conference record: not started (whatever the clock says)');
check((await fetchTimes('t', job, meet([rec('r1', '05:02:00')]).f)).outcome === 'IN_PROGRESS', 'a record without an end: in progress');
{
  const justLeft = await fetchTimes('t', job, meet([rec('r1', '05:02:00', '05:06:00')]).f, Date.parse('2026-12-23T05:10:00Z'));
  check(justLeft.outcome === 'AWAITING' && justLeft.durationSeconds === 240, 'left four minutes ago: looked at again, they may come back', justLeft);
  const again = await fetchTimes('t', job, meet([rec('r2', '05:20:00', '05:40:00'), rec('r1', '05:00:00', '05:05:00')]).f);
  check(again.outcome === 'UNAVAILABLE' && again.durationSeconds === 1500 && again.actualEnd === '2026-12-23T05:40:00.000Z', 'left and joined again: the gap is not counted', again);
}

// ---- refusals --------------------------------------------------------------------------------------------------------------------------------------
const refused = async (status: number, body: unknown) => fetchTimes('t', job, google(() => ({ status, body })).f).then(() => null, failure);
const why = (reason: string) => ({ error: { message: 'denied', details: [{ reason }] } });
{
  const scope = await refused(403, why('ACCESS_TOKEN_SCOPE_INSUFFICIENT')), off = await refused(403, why('SERVICE_DISABLED')), busy = await refused(503, {}), gone = await refused(404, {});
  check(scope?.outcome === 'PERMISSION' && !!scope.error, 'a missing permission is told apart from a failure', scope);
  check(off?.outcome === 'ERROR' && off.retry && off.error?.includes('enable the Google Meet API'), 'an API that is not switched on names the administrator\'s step', off);
  check(busy?.outcome === 'ERROR' && busy.retry && gone?.outcome === 'ERROR' && !gone.retry, 'Google busy is tried again, a final refusal is not');
  check(failure(new GoogleAuthLostError('x')).outcome === 'PERMISSION', 'access withdrawn at Google: Permission required');
}

// ---- the run ---------------------------------------------------------------------------------------------------------------------------------------
{
  const sent: [string, any][] = [];
  const base = { demoId: 'd', ownerId: 'ba', ...job };
  const db = (claim: unknown) => ({ rpc: async (fn: string, a: any) => { sent.push([fn, a]); return fn === 'demo_notes_claim' ? claim : { data: 'OK', error: null }; } }) as any;
  const cache = { connection: async () => ({ profile_id: 'ba' }), access: async () => 'tok' } as any;
  const jobs = { data: [{ id: 'c', kind: 'CONFIGURE', ...base }, { id: 's', kind: 'SYNC', ...base }], error: null };
  const logs: string[] = []; const log = console.log; console.log = (m: string) => { logs.push(String(m)); };
  const net = google(() => ({ status: 500, body: {} }));
  const r = await runMeetingTimes({ db: db(jobs), cache, fetch: net.f });
  console.log = log;
  check(r.failed === 1 && sent.map(s => s[0]).join() === 'demo_notes_claim,demo_notes_result' && net.calls.every(c => c.method === 'GET' && c.url.pathname === '/v2/conferenceRecords'), 'automatic Gemini notes are never switched on, not even when an older database asks for it; every result is stored', { r, sent });
  check(sent[1][1].p.outcome === 'ERROR' && sent[1][1].p.retry === true && sent[1][1].p_code === job.meetingCode, 'with the reason and the link it was for');
  check(!logs.join().includes(job.meetingCode), 'the logs name no link');
  check((await runMeetingTimes({ db: db({ data: null, error: { code: 'PGRST202', message: 'x' } }), cache })).skipped === 'MIGRATION_NOT_RUN', 'before the migration is run nothing happens');
}

// ---- consent and the client's notice ----------------------------------------------------------------------------------------------------------------
{
  const cfg = { clientId: 'c', clientSecret: 's', tokenKey: 'k'.repeat(32), redirectUri: 'https://x.example/cb' };
  const scope = new URL(authorizeUrl(cfg, 'p', null, 'n')).searchParams.get('scope')!;
  check(scope.includes('calendar.events') && !/documents|meetings\.space/.test(scope), 'Google is asked for the calendar only: no meeting notes, no documents', scope);
  const m = { id: 'm', reference: 'R', title: 'Demo', description: null, hostName: 'Bina', hostEmail: null, startsAt: job.startsAt, endsAt: job.endsAt, timezone: 'Asia/Kolkata', mode: 'GOOGLE_MEET', location: null, meetLink: 'https://meet.google.com/abc-defg-hij',
    status: 'SCHEDULED', decisionNote: null, cancelReason: null, proposedStartsAt: null, proposedEndsAt: null, bookedVia: 'STAFF', version: 1, sourceType: 'ba_demo' };
  const has = (k: any, x = m as any, by?: string) => renderMeetingEmail(k, x, 'Ravi', null, by).text.includes('automatic written notes');
  check(has('CONFIRMED') && has('REMINDER_1H') && !has('CANCELLED') && !has('CONFIRMED', { ...m, sourceType: null }) && !has('CONFIRMED', { ...m, mode: 'IN_PERSON' }) && !has('CONFIRMED', m, 'Bina'),
    'the client of an online demo is told about note-taking in the confirmation and the reminders; nobody else is');
  check(!/google meet may|gemini/i.test(renderMeetingEmail('CONFIRMED', m as any, 'Ravi', null).text), 'and not that Google takes them');
}

// ---- the daily report ---------------------------------------------------------------------------------------------------------------------------------
const demo = (i: number, o: Partial<DemoMeeting> = {}): DemoMeeting => ({ demoId: `d${i}`, contactId: 'c', leadId: 'l', clientName: `Client ${i}`, businessName: `Business ${i}`, service: 'CRM', scheduledStart: job.startsAt, scheduledEnd: job.endsAt, mode: 'ONLINE', demoStatus: 'COMPLETED',
  actualStart: job.startsAt, actualEnd: job.endsAt, durationSeconds: 1920, businessAssociate: { id: 'b1', name: 'Bina Associate' }, summary: 'They want an online menu.', requirements: '• Online orders', actionItems: '• Send the quotation\n• Call on Friday', followUp: null,
  nextFollowUp: null, quotation: null, source: 'AMUWA', edited: false, syncStatus: 'SYNCED', syncNote: null, lastSyncAt: null, nextCheckAt: null, autoNotes: 'ON', ...o });
const facts = (o: Partial<BaDailyFacts> = {}): BaDailyFacts => ({ date: '2026-12-23', demos: [], outcomeToRecord: [], quotationsPrepared: [], quotationsSent: [], followUpsDone: [], quotationsToPrepare: [], quotationsToSend: [], followUps: [], negotiations: [], ...o });
{
  const r = composeBaDailyReport(facts({ demos: [demo(1)], quotationsSent: ['Beta'], followUpsDone: ['Gamma'], quotationsToPrepare: ['Business 1'], followUps: [{ client: 'Beta', date: '2026-12-26' }], outcomeToRecord: ['Delta'], negotiations: ['Zed'] }));
  check(r.workCompleted === 'Completed 1 demo (CRM).\nBusiness 1 (32 min): They want an online menu. Requirements: Online orders\nQuotations sent: 1 (Beta).\nFollow-ups completed: 1 (Gamma).', 'Work Completed: demos, each client with their requirements, quotations, follow-ups', r.workCompleted);
  check(r.pendingWork === 'Demo outcome to record: Delta.\nQuotations to prepare: Business 1.\nClient requirements open: Business 1.\nNegotiations open: Zed.\nFollow-ups scheduled: Beta on 26 Dec.\nNext steps, Business 1: Send the quotation; Call on Friday', 'Work Pending: what is open, then the next steps', r.pendingWork);
  const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
  for (const n of [1, 3, 8, 30]) {
    const big = composeBaDailyReport(facts({ demos: Array.from({ length: n }, (_, i) => demo(i, { summary: words, requirements: words, actionItems: words })), quotationsPrepared: Array(9).fill('A very long business name indeed'), followUpsDone: ['X'], quotationsToPrepare: Array.from({ length: 9 }, (_, i) => `Shop number ${i}`) }));
    check(countWords(big.workCompleted) <= 150 && countWords(big.pendingWork) <= 100 && big.workCompleted.startsWith(`Completed ${n} demo`), `${n} long meetings stay within 150 and 100 words (${countWords(big.workCompleted)}, ${countWords(big.pendingWork)})`);
    if (n <= 8) check(Array.from({ length: n }, (_, i) => `Business ${i}`).every(b => big.workCompleted.includes(b)), `and all ${n} clients are named`);
  }
  const empty = composeBaDailyReport(facts());
  check(empty.workCompleted === '' && empty.pendingWork === '', 'a day without records writes nothing');
  check(composeBaDailyReport(facts({ demos: [demo(1, { summary: null, requirements: null, actionItems: null })] })).workCompleted.includes('meeting notes not available yet'), 'a demo without notes says so');
  check(firstWords('a b c.', 2) === 'a b...' && firstWords('a b', 5) === 'a b', 'a cut text shows that it was cut');
}

// ---- the performance report ---------------------------------------------------------------------------------------------------------------------------
{
  const emp = (id: string, team: string, leads: number | null) => ({ profileId: id, name: `Person ${id}`, designation: 'BUSINESS_ASSOCIATE' as const, departmentId: 'd1', departmentName: 'Wabastore', teamName: team,
    metrics: { connectedCalls: null, leads, callSeconds: 0, demosGiven: 1, proposalsSent: 1, followUps: 1, amountProposed: 1000, amountReceived: 10 } });
  const report: PerfReport = { from: '2026-12-17', to: '2026-12-23', timezone: 'Asia/Kolkata', generatedAt: '2026-12-23T08:00:00Z', filters: { departmentId: null, designation: null, profileId: null }, caller: { id: 'h', name: 'Hema' }, hasData: true,
    sections: [{ departmentId: 'd1', departmentName: 'Wabastore', designation: 'BUSINESS_ASSOCIATE', employeeCount: 3, employees: [emp('b1', 'One', 5), emp('b2', 'Two', 7), emp('b3', 'One', null)], totals: { ...emp('x', '', 12).metrics }, unavailable: { leads: 1 } }],
    departments: [{ departmentId: 'd1', departmentName: 'Wabastore', once: { proposalsSent: 3, amountProposed: 3000, amountReceived: 30 } }],
    demoMeetings: { total: 2, items: [demo(1, { quotation: { quotationNo: 'Q-7', status: 'SENT', sentAt: job.startsAt } }), demo(2, { businessAssociate: { id: 'b2', name: 'Other' }, summary: null, requirements: null, actionItems: null })] } } as PerfReport;
  const t = teamReport(report, ['b1', 'b3'], 'One');
  check(t.sections[0].employeeCount === 2 && t.sections[0].totals.leads === 5 && t.sections[0].unavailable.leads === 1 && t.sections[0].totals.connectedCalls === null && t.demoMeetings?.items.length === 1 && t.departments.length === 0,
    'a team report adds up that team only; what nobody has stays not available', t.sections[0]);
  check(!teamReport(report, [], 'None').hasData, 'a team without visible people has no report');
  check(performanceFileName(t, 'TEAM') === 'Employee-Performance-Wabastore-One-2026-12-17-to-2026-12-23.pdf', 'the team file name');
  const textOf = async (b: Uint8Array) => {
    const s = Buffer.from(b).toString('latin1'); let out = '';
    for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) { try { out += inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { /* an image */ } }
    return [...out.matchAll(/<([0-9A-Fa-f]+)> Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
  };
  const full = await textOf(await renderPerformancePdf(report, 'DEPARTMENT'));
  for (const w of ['Demo Meeting Summary', 'Business 1 (Client 1)', '32 min', 'Q-7: Sent', 'They want an online menu.', 'Online orders', 'Send the quotation', 'No meeting notes are available for this demo.', 'Not prepared']) check(full.includes(w), `the department PDF prints "${w}"`);
  const team = await textOf(await renderPerformancePdf(t, 'TEAM'));
  check(team.includes('Business 1') && !team.includes('Business 2') && !team.includes('Person b2'), 'the team PDF holds nobody else\'s figures or meetings');
  check(!(await textOf(await renderPerformancePdf({ ...report, demoMeetings: undefined }, 'DEPARTMENT'))).includes('Demo Meeting Summary'), 'before the migration the PDF is as it was');
  const D = '11111111-1111-4111-8111-111111111111';
  check(!perfPdfQuerySchema.safeParse({ from: '2026-12-17', to: '2026-12-23', scope: 'TEAM', departmentId: D }).success && perfPdfQuerySchema.safeParse({ from: '2026-12-17', to: '2026-12-23', scope: 'TEAM', departmentId: D, teamId: D }).success, 'a team PDF needs the team');
}
console.log(`=== DEMO MEETING NOTES TESTS PASSED (${passed}) ===`);
