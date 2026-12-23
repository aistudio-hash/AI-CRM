/**
 * Demo meeting notes (server/meetings/smartNotes.ts, notesDocument.ts; shared/baDailyReport.ts; the Demo Meeting Summary of the performance PDF).
 * No database, no network: Google is a fake. Run: npm run test:unit
 */
import { inflateSync } from 'node:zlib';
import type { BaDailyFacts, DemoMeeting, PerfReport } from '../../shared/contracts.js';
import { composeBaDailyReport, firstWords } from '../../shared/baDailyReport.js';
import { countWords, perfPdfQuerySchema } from '../../shared/validation.js';
import { authorizeUrl, GOOGLE_NOTES_SCOPES, GoogleAuthLostError } from '../../server/meetings/google.js';
import { renderMeetingEmail } from '../../server/meetings/mail.js';
import { extractNotes, notesDocument } from '../../server/meetings/notesDocument.js';
import { enableAutoNotes, failure, fetchNotes, runDemoNotes } from '../../server/meetings/smartNotes.js';
import { performanceFileName, renderPerformancePdf } from '../../server/performance/reportPdf.js';
import { demoOutcome, demoReportText, notesPlaceholder } from '../../shared/baDemoReport.js';
import { demoReportFileName, renderDemoReportPdf } from '../../server/reports/demoReportPdf.js';
import { reportSubmitProblems } from '../../shared/validation.js';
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

// ---- a notes document as Gemini writes it -----------------------------------------------------------------------------------------------------
const p = (text: string, style = 'NORMAL_TEXT', bullet = false) => ({ paragraph: { elements: [{ textRun: { content: `${text}\n` } }], paragraphStyle: { namedStyleType: style }, ...(bullet ? { bullet: { listId: 'l' } } : {}) } });
const DOC = { tabs: [
  { tabProperties: { title: 'Notes' }, documentTab: { body: { content: [
    p('Dec 23, 2026', 'SUBTITLE'), p('Demo with DN Foods', 'HEADING_1'),
    { paragraph: { elements: [{ textRun: { content: 'Invited ' } }, { person: { personProperties: { name: 'Bina BA' } } }], paragraphStyle: { namedStyleType: 'NORMAL_TEXT' } } },
    p('Summary', 'HEADING_3'), p('Ravi Kumar needs an online menu for two outlets. The CRM was shown.'), p('Pricing', 'HEADING_4'), p('Pricing was explained.'),
    p('Details', 'HEADING_3'), p('Online orders: Ravi asked for WhatsApp ordering (00:12:31). Bina showed the panel.', 'NORMAL_TEXT', true), p('Timeline: Launch before Diwali.', 'NORMAL_TEXT', true),
    p('Suggested next steps', 'HEADING_3'), p('Bina BA will send the quotation.', 'NORMAL_TEXT', true), p('Schedule a follow-up call on Friday.', 'NORMAL_TEXT', true),
    p('You should review Gemini\'s notes to make sure they\'re accurate. Get tips and learn how Gemini takes notes')
  ] } } },
  { tabProperties: { title: 'Transcript' }, documentTab: { body: { content: [p('SECRET WORD FOR WORD')] } } }
] };
{
  const d = notesDocument(DOC), x = extractNotes(d.lines);
  check(d.text.includes('• Timeline: Launch before Diwali.') && d.text.includes('Invited Bina BA') && !d.text.includes('SECRET'), 'the original text is kept as written, with names, without the transcript tab', d.text);
  check(x.summary === 'Ravi Kumar needs an online menu for two outlets. The CRM was shown.\nPricing\nPricing was explained.', 'the summary is the document\'s Summary section, smaller headings included', x.summary);
  check(x.discussion === '• Online orders: Ravi asked for WhatsApp ordering. Bina showed the panel.\n• Timeline: Launch before Diwali.', 'discussion points are Details, without the time marks', x.discussion);
  check(x.actionItems === '• Bina BA will send the quotation.\n• Schedule a follow-up call on Friday.' && x.followUp === '• Schedule a follow-up call on Friday.', 'action items are the next steps; the follow-up is the one that names it; Gemini\'s footer is left out', x);
  check(x.requirements === '• Ravi Kumar needs an online menu for two outlets.\n• Online orders: Ravi asked for WhatsApp ordering.', 'requirements are the notes\' own sentences that state a need, word for word', x.requirements);
  const own = extractNotes(notesDocument({ body: { content: [p('Client requirements'), p('A till', 'NORMAL_TEXT', true), p('Action items:'), p('Call', 'NORMAL_TEXT', true)] } }).lines);
  check(own.requirements === '• A till' && own.actionItems === '• Call', 'a section named in plain text is found too, in a document without tabs', own);
  const plain = extractNotes(notesDocument({ body: { content: [p('We talked about the shop.')] } }).lines);
  check(plain.summary === 'We talked about the shop.' && plain.actionItems === null, 'a document without known headings gives its own opening text, nothing made up');
  const none = extractNotes(notesDocument({ body: { content: [p('Summary', 'HEADING_3'), p('A summary wasn\'t produced for this meeting because there wasn\'t enough conversation in a supported language.')] } }).lines);
  check(none.none?.includes('supported language') && none.summary === null, 'Gemini\'s "no summary" is never shown as a summary', none);
}

// ---- finding the meeting and its notes ----------------------------------------------------------------------------------------------------------
const job = { meetingCode: 'abc-defg-hij', startsAt: '2026-12-23T05:00:00.000Z', endsAt: '2026-12-23T05:30:00.000Z' };
const rec = (id: string, start: string, end?: string) => ({ name: `conferenceRecords/${id}`, startTime: `2026-12-23T${start}Z`, ...(end ? { endTime: `2026-12-23T${end}Z` } : {}) });
const meet = (records: unknown[], notes: Record<string, unknown[]>, doc: unknown = DOC) => google(u => {
  if (u.pathname === '/v2/conferenceRecords') return { body: { conferenceRecords: records } };
  const m = /^\/v2\/conferenceRecords\/(\w+)\/smartNotes$/.exec(u.pathname);
  if (m) return { body: { smartNotes: notes[m[1]] ?? [] } };
  if (u.host === 'docs.googleapis.com') return { body: doc };
  return { status: 404, body: { error: { message: 'no' } } };
});
const note = (id: string, doc: string, state = 'FILE_GENERATED') => ({ name: `conferenceRecords/x/smartNotes/${id}`, state, docsDestination: { document: doc, exportUri: 'https://evil.example/' } });
{
  const { f, calls } = meet([rec('r1', '05:02:00', '05:34:00')], { r1: [note('n1', 'documentAAAAAAAA')] });
  const r = await fetchNotes('tok', job, f);
  check(r.outcome === 'SYNCED' && r.durationSeconds === 1920 && r.actualStart === '2026-12-23T05:02:00.000Z' && r.conferenceRecordId === 'r1' && r.smartNoteId === 'n1' && r.documentId === 'documentAAAAAAAA', 'the notes, the ids and the real start and duration', r);
  check(r.documentUrl === 'https://docs.google.com/document/d/documentAAAAAAAA/edit', 'the link is built from the document id, never taken from the answer');
  const filter = calls[0].url.searchParams.get('filter');
  check(filter === 'space.meeting_code = "abc-defg-hij" AND start_time >= "2026-12-23T04:00:00.000Z" AND start_time <= "2026-12-23T17:30:00.000Z"', 'the meeting is found by its code and this demo\'s time', filter);
  check(calls.every(c => c.method === 'GET') && calls[2].url.searchParams.get('includeTabsContent') === 'true', 'reading only, with the document\'s tabs');
}
check((await fetchNotes('t', job, meet([], {}).f)).outcome === 'NOT_STARTED', 'no conference record: not started (whatever the clock says)');
check((await fetchNotes('t', job, meet([rec('r1', '05:02:00')], {}).f)).outcome === 'IN_PROGRESS', 'a record without an end: in progress');
{
  const waiting = await fetchNotes('t', job, meet([rec('r1', '05:02:00', '05:34:00')], {}).f);
  check(waiting.outcome === 'AWAITING' && waiting.durationSeconds === 1920, 'over, no notes yet: awaiting, with the real duration');
  check((await fetchNotes('t', job, meet([rec('r1', '05:02:00', '05:34:00')], { r1: [note('n1', '', 'ENDED')] }).f)).outcome === 'AWAITING', 'notes still being written: awaiting');
  const again = await fetchNotes('t', job, meet([rec('r2', '05:20:00', '05:40:00'), rec('r1', '05:00:00', '05:05:00')], { r1: [note('n1', 'documentAAAAAAAA')], r2: [note('n2', 'documentBBBBBBBB')] }).f);
  check(again.outcome === 'SYNCED' && again.durationSeconds === 1500 && again.documents?.length === 2 && again.documentId === 'documentBBBBBBBB' && again.actualEnd === '2026-12-23T05:40:00.000Z', 'left and joined again: both documents, the longer call first, the gap not counted', again);
  const no = await fetchNotes('t', job, meet([rec('r1', '05:02:00', '05:34:00')], { r1: [note('n1', 'documentAAAAAAAA')] }, { body: { content: [p('A summary wasn\'t produced for this meeting because there wasn\'t enough conversation in a supported language.')] } }).f);
  check(no.outcome === 'UNAVAILABLE' && no.error?.includes('supported language') && !no.text, 'no summary from Gemini: unavailable with Google\'s reason, no invented text', no);
}

// ---- refusals --------------------------------------------------------------------------------------------------------------------------------------
const refused = async (status: number, body: unknown) => fetchNotes('t', job, google(() => ({ status, body })).f).then(() => null, failure);
const why = (reason: string) => ({ error: { message: 'denied', details: [{ reason }] } });
{
  const scope = await refused(403, why('ACCESS_TOKEN_SCOPE_INSUFFICIENT')), off = await refused(403, why('SERVICE_DISABLED')), busy = await refused(503, {}), gone = await refused(404, {});
  check(scope?.outcome === 'PERMISSION' && scope.error?.includes('tick every permission'), 'a missing permission: Permission required, saying what to do', scope);
  check(off?.outcome === 'ERROR' && off.retry && off.error?.includes('enable the Google Meet API'), 'an API that is not switched on names the administrator\'s step', off);
  check(busy?.outcome === 'ERROR' && busy.retry && gone?.outcome === 'ERROR' && !gone.retry, 'Google busy is tried again, a final refusal is not');
  check(failure(new GoogleAuthLostError('x')).outcome === 'PERMISSION', 'access withdrawn at Google: Permission required');
}

// ---- automatic notes -----------------------------------------------------------------------------------------------------------------------------
{
  const { f, calls } = google((_u, i) => ({ body: i.method === 'PATCH' ? {} : { name: 'spaces/jQCFfuBOdN5z', config: {} } }));
  await enableAutoNotes('tok', 'abc-defg-hij', f);
  check(calls[1].method === 'PATCH' && calls[1].url.pathname === '/v2/spaces/jQCFfuBOdN5z' && calls[1].url.searchParams.get('updateMask') === 'config.artifactConfig.smartNotesConfig.autoSmartNotesGeneration'
    && JSON.stringify(calls[1].body) === '{"config":{"artifactConfig":{"smartNotesConfig":{"autoSmartNotesGeneration":"ON"}}}}', 'only the notes setting is changed: never recording or transcription', calls[1]?.body);
  const on = google(() => ({ body: { name: 'spaces/x', config: { artifactConfig: { smartNotesConfig: { autoSmartNotesGeneration: 'ON' } } } } }));
  await enableAutoNotes('tok', 'abc-defg-hij', on.f);
  check(on.calls.length === 1, 'already on: nothing is changed');
}

// ---- the run ---------------------------------------------------------------------------------------------------------------------------------------
{
  const sent: [string, any][] = [];
  const base = { demoId: 'd', ownerId: 'ba', ...job };
  const db = (claim: unknown) => ({ rpc: async (fn: string, a: any) => { sent.push([fn, a]); return fn === 'demo_notes_claim' ? claim : { data: 'OK', error: null }; } }) as any;
  const cache = { connection: async () => ({ profile_id: 'ba' }), access: async () => 'tok' } as any;
  const jobs = { data: [{ id: 'c', kind: 'CONFIGURE', ...base }, { id: 's', kind: 'SYNC', ...base }], error: null };
  const logs: string[] = []; const log = console.log; console.log = (m: string) => { logs.push(String(m)); };
  const r = await runDemoNotes({ db: db(jobs), cache, fetch: google((u, i) => u.pathname.startsWith('/v2/spaces') ? { body: i.method === 'PATCH' ? {} : { name: 'spaces/x' } } : u.pathname === '/v2/conferenceRecords' ? { status: 500, body: {} } : { body: {} }).f });
  console.log = log;
  check(r.configured === 1 && r.failed === 1 && sent.map(s => s[0]).join() === 'demo_notes_claim,demo_notes_configured,demo_notes_result', 'one failure never stops the others, and every result is stored', { r, sent });
  check(sent[2][1].p.outcome === 'ERROR' && sent[2][1].p.retry === true && sent[2][1].p_code === job.meetingCode, 'with the reason and the link it was for');
  check(!logs.join().includes(job.meetingCode), 'the logs name no link');
  check((await runDemoNotes({ db: db({ data: null, error: { code: 'PGRST202', message: 'x' } }), cache })).skipped === 'MIGRATION_NOT_RUN', 'before the migration is run nothing happens');
}

// ---- consent and the client's notice ----------------------------------------------------------------------------------------------------------------
{
  const cfg = { clientId: 'c', clientSecret: 's', tokenKey: 'k'.repeat(32), redirectUri: 'https://x.example/cb' };
  const scopes = (notes: boolean) => new URL(authorizeUrl(cfg, 'p', null, 'n', notes)).searchParams.get('scope')!.split(' ');
  check(GOOGLE_NOTES_SCOPES.every(s => scopes(true).includes(s)) && !GOOGLE_NOTES_SCOPES.some(s => scopes(false).includes(s)), 'the notes permissions are asked for only when a Business Associate allows notes');
  const m = { id: 'm', reference: 'R', title: 'Demo', description: null, hostName: 'Bina', hostEmail: null, startsAt: job.startsAt, endsAt: job.endsAt, timezone: 'Asia/Kolkata', mode: 'GOOGLE_MEET', location: null, meetLink: 'https://meet.google.com/abc-defg-hij',
    status: 'SCHEDULED', decisionNote: null, cancelReason: null, proposedStartsAt: null, proposedEndsAt: null, bookedVia: 'STAFF', version: 1, sourceType: 'ba_demo' };
  const has = (k: any, x = m as any, by?: string) => renderMeetingEmail(k, x, 'Ravi', null, by).text.includes('automatic written notes');
  check(has('CONFIRMED') && has('REMINDER_1H') && !has('CANCELLED') && !has('CONFIRMED', { ...m, sourceType: null }) && !has('CONFIRMED', { ...m, mode: 'IN_PERSON' }) && !has('CONFIRMED', m, 'Bina'),
    'the client of an online demo is told about note-taking in the confirmation and the reminders; nobody else is');
}

// ---- the daily report ---------------------------------------------------------------------------------------------------------------------------------
const demo = (i: number, o: Partial<DemoMeeting> = {}): DemoMeeting => ({ demoId: `d${i}`, contactId: 'c', leadId: 'l', clientName: `Client ${i}`, businessName: `Business ${i}`, service: 'CRM', scheduledStart: job.startsAt, scheduledEnd: job.endsAt, mode: 'ONLINE', demoStatus: 'COMPLETED',
  actualStart: job.startsAt, actualEnd: job.endsAt, durationSeconds: 1920, businessAssociate: { id: 'b1', name: 'Bina Associate' }, summary: 'They want an online menu.', requirements: '• Online orders', actionItems: '• Send the quotation\n• Call on Friday', followUp: null,
  nextFollowUp: null, quotation: null, source: 'GEMINI', edited: false, syncStatus: 'SYNCED', syncNote: null, lastSyncAt: null, nextCheckAt: null, autoNotes: 'ON', ...o });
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
  // ---- the Daily Demo Report (20270611000100)
  const figures = { demosScheduled: 4, demosConducted: 3, durationSeconds: 3240, demosMissed: 1, proposalsSent: 1, amountProposed: 25000, amountReceived: 5000, followUps: 2 };
  const long = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' ');
  const daily = { reportId: 'r', from: '2026-12-23', to: '2026-12-23', status: 'SUBMITTED', submittedAt: '2026-12-23T13:00:00Z', reviewComment: null, associate: { id: 'b1', name: 'QA Business Associate' }, asSent: true, summary: figures,
    demos: [demo(1, { discussion: 'Prices were discussed.', followUp: 'Call on Friday.' }), demo(2, { summary: null, requirements: null, actionItems: null, source: null, syncStatus: 'AWAITING_NOTES' }), { ...demo(3, { demoStatus: 'CANCELLED', summary: null, requirements: null, actionItems: null }), noShow: 'CLIENT' as const }, demo(4, { summary: long })] };
  const bytes = await renderDemoReportPdf(daily);
  if (process.env.SHOT_DIR) (await import('node:fs')).writeFileSync(`${process.env.SHOT_DIR}/demo-report.pdf`, bytes);
  const page = await textOf(bytes);
  for (const w of ['QA Business Associate', '54 min', 'Rs. 25,000', 'Rs. 5,000', 'Business 1', 'They want an online menu.', 'Prices were discussed.', 'Online orders', 'Call on Friday.', 'Awaiting Notes.', 'Missed: client did not', 'No meeting took place.', 'word0 ', 'word1499']) check(page.includes(w), `the daily report PDF has "${w}"`);
  check(demoReportFileName(daily) === 'Demo-Report-QA-Business-Associate-2026-12-23.pdf', 'its file name');
  check(demoOutcome(demo(1, { demoStatus: 'SCHEDULED' }), Date.parse(job.endsAt) + 1) === 'Outcome to record' && demoOutcome(demo(1, { demoStatus: 'SCHEDULED', actualEnd: null }), Date.parse(job.startsAt)) === 'Scheduled', 'a held demo without an outcome is never called completed');
  check(notesPlaceholder(demo(1, { syncStatus: 'NOTES_UNAVAILABLE', syncNote: 'In person.' })) === 'Notes unavailable. In person.', 'notes that will never come do not say awaited');
  for (const f of [null, facts(), facts({ demos: [demo(1)] })]) check(Object.keys(reportSubmitProblems(demoReportText(figures, f))).length === 0, 'the text written for the person is always long enough to submit');
  const D = '11111111-1111-4111-8111-111111111111';
  check(!perfPdfQuerySchema.safeParse({ from: '2026-12-17', to: '2026-12-23', scope: 'TEAM', departmentId: D }).success && perfPdfQuerySchema.safeParse({ from: '2026-12-17', to: '2026-12-23', scope: 'TEAM', departmentId: D, teamId: D }).success, 'a team PDF needs the team');
}
console.log(`=== DEMO MEETING NOTES TESTS PASSED (${passed}) ===`);
