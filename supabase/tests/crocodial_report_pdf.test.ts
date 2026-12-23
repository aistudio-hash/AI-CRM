/**
 * The PDF of a Crocodial activity report (server/crocodial/reportPdf.ts): a real PDF, one page group per department and side (Sales and Support
 * never merged), the table header repeated and the pages numbered when a report runs long, every required figure printed from the report it is
 * given (nothing recomputed), "not available" shown for an employee whose data was never read, India time, and names the standard fonts cannot draw
 * left out instead of breaking the file.
 */
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { crocDayText, crocDuration, crocEmployeeFileName, crocIstText, crocReportFileName, renderCrocodialEmployeeDailyPdf, renderCrocodialEmployeePdf, renderCrocodialReportPdf } from '../../server/crocodial/reportPdf.js';
import { crocCallStatus } from '../../shared/crocodialCallLabels.js';
import type { CrocHrCall, CrocHrEmployeeActivity, CrocHrEmployeeByDay, CrocReport, CrocReportPerson, CrocReportSection } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

/** The text drawn on each page (the standard fonts write text as hex strings in the page's content stream). */
async function pagesText(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map(page => {
    const contents = page.node.Contents();
    const streams = contents && 'asArray' in contents ? (contents as { asArray(): unknown[] }).asArray() : [contents];
    let text = '';
    for (const ref of streams) {
      const obj = doc.context.lookup(ref as never);
      if (!(obj instanceof PDFRawStream)) continue;
      const raw = Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1');
      for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) text += Buffer.from(m[1], 'hex').toString('latin1') + '\n';
    }
    return text;
  });
}
void PDFName;

const person = (i: number, dept: string, id: string, division: 'SALES' | 'SUPPORT', o: Partial<CrocReportPerson> = {}): CrocReportPerson => ({
  profileId: `p${i}`, name: `Person ${i}`, role: 'TEAM_MEMBER', designation: 'Team Member', roleDetail: null, teamName: `${dept} team`, timezone: 'Asia/Kolkata',
  departmentId: id, departmentName: dept, division, available: true, stale: false, lastSyncAt: '2026-12-12T07:15:00.000Z',
  calls: { made: 10 + i, connected: 6, notConnected: 3, unknownStatus: 1 + i, connectRate: 54.5, talkSeconds: 3725, uniqueNumbers: 8, incoming: 2, missed: 1 },
  followups: { scheduled: 4, completed: 3, pending: 1, overdue: 1, completionRate: 75 }, ...o
});
const section = (dept: string, id: string, division: 'SALES' | 'SUPPORT', people: CrocReportPerson[], totals: Partial<CrocReportSection['totals']> = {}): CrocReportSection => ({
  departmentId: id, departmentName: dept, division, connectedEmployees: people.length, unavailable: people.filter(p => !p.available).length, anyStale: people.some(p => p.stale),
  lastSyncAt: '2026-12-12T07:15:00.000Z', timezone: 'Asia/Kolkata', timezoneMixed: false, dataHash: 'f'.repeat(32), people, alreadySent: null,
  totals: { made: 111, connected: 66, notConnected: 33, unknownStatus: 12, connectRate: 59.5, talkSeconds: 40975, uniqueNumbers: 88, incoming: 5, missed: 2,
    followupsScheduled: 44, followupsCompleted: 33, followupsPending: 11, followupsOverdue: 7, ...totals }
});
const report = (sections: CrocReportSection[], o: Partial<CrocReport> = {}): CrocReport => ({
  from: '2026-12-06', to: '2026-12-12', timezone: 'Asia/Kolkata', generatedAt: '2026-12-12T08:35:00.000Z',
  filters: { departmentId: null, division: null, designation: null, profileId: null },
  caller: { id: 'c', name: 'Ravi Mehta', designation: 'OH', designationName: 'Operations Head' }, hasData: sections.length > 0, sections, ...o
});

// formatting ---------------------------------------------------------------------------------------------------------------------------------------
check(crocDuration(0) === '0s' && crocDuration(59) === '59s' && crocDuration(61) === '1m 01s' && crocDuration(3600) === '1h 00m 00s' && crocDuration(5130) === '1h 25m 30s', 'talk time is exact hours, minutes and seconds');
check(crocDayText('2026-12-06') === '06 Dec 2026' && crocDayText('2027-01-31T10:00:00Z') === '31 Jan 2027', 'a calendar day prints as DD Mon YYYY');
check(crocIstText('2026-12-12T08:35:00.000Z') === '12 Dec 2026, 14:05 IST', 'an instant prints in India time (UTC+5:30)');
check(crocIstText('2026-12-12T20:00:00.000Z') === '13 Dec 2026, 01:30 IST', 'and the date rolls over with it');
check(crocIstText(null) === 'Not available', 'a missing synchronisation time says so');
check(crocReportFileName({ from: '2026-12-06', to: '2026-12-12' }, { departmentName: 'M Pillar Corporation', division: 'SALES' }) === 'Crocodial-Activity-M-Pillar-Corporation-Sales-2026-12-06-to-2026-12-12.pdf'
  && crocReportFileName({ from: '2026-12-06', to: '2026-12-12' }) === 'Crocodial-Activity-Report-2026-12-06-to-2026-12-12.pdf'
  && !/[^A-Za-z0-9._-]/.test(crocReportFileName({ from: 'a', to: 'b' }, { departmentName: '../etc/passwd <x> Ünï', division: 'SUPPORT' })), 'file names carry letters, digits and hyphens only');

// one department, one side -------------------------------------------------------------------------------------------------------------------------
const one = report([section('M Pillar Corporation', 'd1', 'SALES', [person(1, 'M Pillar Corporation', 'd1', 'SALES'), person(2, 'M Pillar Corporation', 'd1', 'SALES', { name: 'Neha Sharma', designation: 'Team Lead', role: 'TEAM_HEAD', roleDetail: 'Telecaller' })])]);
const bytes1 = await renderCrocodialReportPdf(one);
check(Buffer.from(bytes1.subarray(0, 5)).toString('latin1') === '%PDF-', 'the result is a PDF');
const doc1 = await PDFDocument.load(bytes1);
check(doc1.getPageCount() === 1 && doc1.getTitle() === 'Crocodial Activity Report - 06 Dec 2026 to 12 Dec 2026' && doc1.getAuthor() === 'Amuwa Corporation', 'one short section is one page, titled and authored for Amuwa Corporation', [doc1.getPageCount(), doc1.getTitle(), doc1.getAuthor()]);
const t1 = (await pagesText(bytes1))[0];
for (const [want, label] of [
  ['Amuwa Corporation', 'the company'], ['Crocodial Activity Report', 'the report name'], ['M Pillar Corporation: Sales activity', 'the department and division'],
  ['06 Dec 2026 to 12 Dec 2026 (Asia/Kolkata)', 'the reporting period and its time zone'], ['Ravi Mehta (Operations Head (CEO))', 'who generated it, with the designation the CRM shows'],
  ['12 Dec 2026, 14:05 IST', 'when it was generated, in India time'], ['12 Dec 2026, 12:45 IST', 'the last data synchronisation date and time (India time)'],
  ['TOTAL OUTGOING CALLS', 'total outgoing calls'], ['CONNECTED CALLS', 'connected calls'], ['NOT CONNECTED', 'not connected calls'], ['UNIQUE NUMBERS CALLED', 'unique numbers'],
  ['CONNECTION %', 'connection percentage'], ['TOTAL TALK TIME', 'total talk time'], ['FOLLOW-UPS SCHEDULED', 'follow-up activity'], ['FOLLOW-UPS PENDING', 'pending follow-ups'], ['FOLLOW-UPS COMPLETED', 'completed follow-ups'],
  ['Employee-wise activity breakdown', 'the employee-wise breakdown'], ['Overall department activity summary', 'the department summary'], ['Neha Sharma', 'an employee name'], ['Team Lead / Telecaller', 'an employee designation'],
  ['Page 1 of 1', 'the page number'], ['Source: Crocodial (read-only)', 'the source']
] as const) check(t1.includes(want), `the PDF prints ${label}`, want);
check(t1.includes('111') && t1.includes('66') && t1.includes('59.5%') && t1.includes('11h 22m 55s') && t1.includes('88'), 'it prints the report\'s own figures (111 outgoing, 66 connected, 59.5 %, 11h 22m 55s talk time, 88 unique numbers)');
check(t1.includes('12 outgoing calls have no connected / not-connected status'), 'and says how many outgoing calls have no connected status, rather than hiding the gap');

// Sales and Support in one export: separate pages, no combined total ---------------------------------------------------------------------------------
const both = report([
  section('M Pillar Corporation', 'd1', 'SALES', [person(1, 'M Pillar Corporation', 'd1', 'SALES')], { made: 100 }),
  section('M Pillar Corporation', 'd1', 'SUPPORT', [person(2, 'M Pillar Corporation', 'd1', 'SUPPORT')], { made: 7 }),
  section('Digitree Infotech', 'd2', 'SALES', [person(3, 'Digitree Infotech', 'd2', 'SALES')], { made: 5 })
]);
const bothBytes = await renderCrocodialReportPdf(both);
const bothText = await pagesText(bothBytes);
check(bothText.length === 4, 'three sections are an overview page and one page each (4 pages)', bothText.length);
check(bothText[0].includes('Departments and divisions in this report') && /never added together/.test(bothText[0]), 'the first page is an overview that says the sections are never added together');
check(bothText[1].includes('M Pillar Corporation: Sales activity') && !bothText[1].includes('Support activity') && bothText[2].includes('M Pillar Corporation: Support activity') && bothText[3].includes('Digitree Infotech: Sales activity'),
  'each department and side is on its own page');
check(!bothText.some(p => p.includes('112') || p.includes('107')), 'no page shows a combined total of Sales and Support (100 + 7, nor 100 + 7 + 5)');
check(bothText.every((p, i) => p.includes(`Page ${i + 1} of 4`)), 'every page is numbered "Page n of 4"');

// a long report: pagination, repeated header, a total row ------------------------------------------------------------------------------------------
const many = report([section('Wabastore', 'd3', 'SUPPORT', Array.from({ length: 70 }, (_, i) => person(i, 'Wabastore', 'd3', 'SUPPORT')), { made: 777 })]);
const manyBytes = await renderCrocodialReportPdf(many);
const manyText = await pagesText(manyBytes);
check(manyText.length >= 4 && manyText.length <= 9, `70 employees run over several pages (${manyText.length})`, manyText.length);
check(manyText.slice(1).every(p => p.includes('Outgoing') && p.includes('Employee')), 'the table header repeats on every continuation page');
check(manyText.every((p, i) => p.includes(`Page ${i + 1} of ${manyText.length}`)), 'every page of the long report is numbered');
check(manyText[manyText.length - 1].includes('Department total (Support)') && manyText[manyText.length - 1].includes('777'), 'the last page has the department total');
const personNumbers = [...manyText.join('\n').matchAll(/Person (\d+)/g)].map(m => Number(m[1]));
check(new Set(personNumbers).size === 70, 'every one of the 70 employees is on exactly one page (none lost at a page break)', new Set(personNumbers).size);

// honest about missing and old data ------------------------------------------------------------------------------------------------------------------
const gaps = report([section('Digitree Infotech', 'd2', 'SALES', [
  person(1, 'Digitree Infotech', 'd2', 'SALES'),
  person(2, 'Digitree Infotech', 'd2', 'SALES', { name: 'Never Synced', available: false, calls: null, followups: null, lastSyncAt: null, stale: true }),
  person(3, 'Digitree Infotech', 'd2', 'SALES', { name: 'Old Data', stale: true, followups: null })
])]);
const gapText = (await pagesText(await renderCrocodialReportPdf(gaps))).join('\n');
check(gapText.includes('Not available: Crocodial data has not been read for this employee yet'), 'an employee whose data was never read is "Not available", not a row of zeros');
check(gapText.includes('1 of 3 employees has no synchronised Crocodial data yet'), 'the report says how many employees have no data');
check(gapText.includes('more than 24 hours old') && gapText.includes('Old Data *'), 'old data is flagged on the page and on the employee');
check(gapText.includes('N/A'), 'a follow-up figure that does not exist is N/A');
const none = await pagesText(await renderCrocodialReportPdf(report([])));
check(none.length === 1 && none[0].includes('There is no Crocodial activity to report for this selection'), 'an empty selection says so instead of printing zeros');

// the standard fonts cannot draw every character: the file must still be made -----------------------------------------------------------------------------
const odd = report([section('Whatsbox', 'd4', 'SALES', [person(1, 'Whatsbox', 'd4', 'SALES', { name: 'आशा Patil “Asha” – ₹', teamName: 'टीम' })])]);
const oddBytes = await renderCrocodialReportPdf(odd);
const oddText = (await pagesText(oddBytes)).join('\n');
check(Buffer.from(oddBytes.subarray(0, 5)).toString('latin1') === '%PDF-' && oddText.includes('Patil "Asha" - Rs.'), 'names with characters the PDF fonts cannot draw do not break the file (typographic characters are made plain)', oddText.slice(0, 80));

// the same report always gives the same file (so what HR was sent can be checked) ------------------------------------------------------------------------
const again = await renderCrocodialReportPdf(one);
check(Buffer.compare(Buffer.from(bytes1), Buffer.from(again)) === 0, 'the same report always gives the same bytes');


// one employee (HR's "Download PDF" against an employee) -------------------------------------------------------------------------------------------
check(crocCallStatus({ type: 'outgoing', connected: true }) === 'Connected' && crocCallStatus({ type: 'outgoing', connected: false }) === 'Not connected' && crocCallStatus({ type: 'outgoing', connected: null }) === 'Unknown'
  && crocCallStatus({ type: 'incoming', connected: true }) === 'Answered' && crocCallStatus({ type: 'missed', connected: false }) === 'Missed', 'a call is Connected / Not connected / Unknown (never "failed"), Answered, or Missed');
const call = (i: number, o: Partial<CrocHrCall> = {}): CrocHrCall => ({ callAt: new Date(Date.UTC(2026, 11, 12, 8, 35) - i * 60_000).toISOString(), type: 'outgoing', connected: i % 3 === 0 ? false : true,
  durationSeconds: i % 3 === 0 ? 0 : 65 + i, contactName: `Contact ${i}`, phone: `XXXXXX${String(1000 + i)}`, leadStatus: 'Interested', ...o });
const emp = (n: number, total = n, o: Partial<CrocHrEmployeeActivity> = {}): CrocHrEmployeeActivity => ({
  person: person(7, 'Wabastore', 'd3', 'SUPPORT', { name: 'Anita Shah', designation: 'Team Lead', role: 'TEAM_HEAD', roleDetail: 'Telecaller', lastActivityAt: '2026-12-12T08:35:00.000Z' }),
  from: '2026-12-06', to: '2026-12-12', timezone: 'Asia/Kolkata', generatedAt: '2026-12-12T08:40:00.000Z', caller: { id: 'h', name: 'Hema HR', designation: 'HR', designationName: 'HR' },
  calls: { total, offset: 0, limit: 5000, items: Array.from({ length: n }, (_, i) => call(i)) },
  followups: { total: 1, items: [{ scheduledAt: '2026-12-11T05:30:00.000Z', done: false, note: 'Call back about the price', leadName: 'Ravi Traders', overdue: true }] }, ...o });
const e1 = await renderCrocodialEmployeePdf(emp(4));
const et = (await pagesText(e1)).join('\n');
for (const [want, label] of [['Anita Shah: Crocodial activity', 'the employee'], ['Team Lead / Telecaller', 'the designation'], ['Wabastore', 'the department'], ['Support', 'the division'],
  ['06 Dec 2026 to 12 Dec 2026 (Asia/Kolkata)', 'the period'], ['Hema HR (HR)', 'who generated it'], ['12 Dec 2026, 14:05 IST', 'the latest activity time (India time)'], ['Call activity (4 calls, newest first)', 'the call log heading'],
  ['XXXXXX1000', 'a masked phone number'], ['1m 06s', 'a call duration'], ['Not connected', 'a call status'], ['Connected', 'another call status'], ['Contact 1', 'a contact'], ['Interested', 'the lead status'],
  ['Follow-ups scheduled in this period (1)', 'the follow-ups'], ['Call back about the price', 'a follow-up note'], ['Overdue', 'a follow-up status'], ['Page 1 of 1', 'the page number']] as const) check(et.includes(want), `the employee PDF prints ${label}`, want);
check(!/\+91|9811/.test(et), 'and never a full phone number');
check(crocEmployeeFileName({ from: '2026-12-06', to: '2026-12-12', person: { name: 'Anita Shah' } }) === 'Crocodial-Activity-Anita-Shah-2026-12-06-to-2026-12-12.pdf', 'the employee file is named after the employee and the period');
const longPdf = await renderCrocodialEmployeePdf(emp(120));
const longText = await pagesText(longPdf);
check(longText.length >= 3 && longText.every((p, i) => p.includes(`Page ${i + 1} of ${longText.length}`)), `a 120-call log runs over several numbered pages (${longText.length})`);
check(new Set([...longText.join('\n').matchAll(/Contact (\d+)\n/g)].map(m => m[1])).size === 120, 'every one of the 120 calls is on exactly one page');
check((await pagesText(await renderCrocodialEmployeePdf(emp(2, 9)))).join('\n').includes('Showing the newest 2 of 9 calls in this period'), 'a log cut short says how many calls there were');
const na = (await pagesText(await renderCrocodialEmployeePdf(emp(0, 0, { person: person(7, 'Wabastore', 'd3', 'SUPPORT', { name: 'Never Synced', available: false, calls: null, followups: null, lastSyncAt: null, lastActivityAt: null }) })))).join('\n');
check(na.includes('has not been read for this employee yet') && !na.includes('Call activity'), 'an employee never synced says so and shows no call log (not zeros)');

// HR's Weekly report PDF: a block per date, no individual call ---------------------------------------------------------------------------------------
{
  const c = (made: number, o: Record<string, number | null> = {}) => ({ made, connected: made - 1 < 0 ? 0 : made - 1, notConnected: made ? 1 : 0, unknownStatus: 0, connectRate: made ? 70.6 : null, talkSeconds: made * 90, uniqueNumbers: made, incoming: 1, missed: 2, ...o });
  const f = { scheduled: 6, completed: 4, pending: 2, overdue: 0, completionRate: 66.7 };
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  const w: CrocHrEmployeeByDay = {
    // a Sales employee without a job role keeps the card-per-date layout; Support has its own one-page table (below)
    person: person(7, 'Wabastore', 'd3', 'SALES', { name: 'Khushi', designation: 'Team Lead', role: 'TEAM_HEAD', roleDetail: null, calls: c(177, { uniqueNumbers: 140 }), followups: f }),
    from: '2026-12-14', to: '2026-12-20', timezone: 'Asia/Kolkata', generatedAt: '2026-12-21T05:00:00.000Z', caller: { id: 'h', name: 'Hema HR', designation: 'HR', designationName: 'HR' },
    days: [{ date: days[0], calls: c(92), followups: f }, { date: days[1], calls: c(85), followups: f }, { date: days[2], calls: c(0), followups: { ...f, scheduled: 0, completed: 0, pending: 0 } }]
  };
  const wb = await renderCrocodialEmployeeDailyPdf(w);
  const wt = (await pagesText(wb)).join('\n');
  for (const [want, label] of [['Khushi: weekly Crocodial activity', 'the employee'], ['14 Dec 2026 to 20 Dec 2026 (Asia/Kolkata)', 'the period'], ['Weekly summary', 'the weekly summary'], ['Day-by-day activity', 'the day-by-day heading'],
    ['Friday, 18 December 2026', 'the first date with its day name'], ['Saturday, 19 December 2026', 'the next date'], ['Sunday, 20 December 2026', 'a day without calls'], ['OUTGOING CALLS', 'the card'], ['CONNECTION %', 'the connection %'],
    ['70.6%', 'a day\'s connection %'], ['N/A', 'N/A for a day with no calls'], ['UNIQUE NUMBERS', 'unique numbers'], ['4 / 6', 'follow-ups completed / scheduled'], ['1 / 2', 'incoming / missed'], ['140', 'the week\'s own unique numbers']] as const)
    check(wt.includes(want), `the weekly PDF prints ${want} (${label})`);
  check(!wt.includes('Call activity') && !/XXXXXX\d{4}/.test(wt), 'and lists no individual call');
  check(Buffer.compare(Buffer.from(wb), Buffer.from(await renderCrocodialEmployeeDailyPdf(w))) === 0, 'the same data gives the same weekly file');
  check(crocEmployeeFileName({ from: '2026-12-14', to: '2026-12-20', person: { name: 'Khushi' } }, 'Weekly') === 'Crocodial-Weekly-Activity-Khushi-2026-12-14-to-2026-12-20.pdf', 'the weekly file is named as a weekly report');
  const na2 = (await pagesText(await renderCrocodialEmployeeDailyPdf({ ...w, person: person(7, 'Wabastore', 'd3', 'SUPPORT', { name: 'Never Synced', available: false, calls: null, followups: null, lastSyncAt: null, lastActivityAt: null }) }))).join('\n');
  check(na2.includes('has not been read for this employee yet') && !na2.includes('Friday, 18 December'), 'an employee never synced says so in the weekly PDF too (no zero days)');
}

// the Sales job role (20270602000100): Sales is listed by job role, not by Department Head / Team Lead / Team Member ------------------------------------
{
  const sales = report([section('M Pillar Corporation', 'd1', 'SALES', [
    person(1, 'M Pillar Corporation', 'd1', 'SALES', { name: 'Sushant Jadhav', designation: 'Team Lead', role: 'TEAM_HEAD', jobRole: 'SALES_EXECUTIVE' }),
    person(2, 'M Pillar Corporation', 'd1', 'SALES', { name: 'Dipali Gupta', designation: 'Team Member', role: 'TEAM_MEMBER', jobRole: 'BUSINESS_ASSOCIATE' }),
    person(3, 'M Pillar Corporation', 'd1', 'SALES', { name: 'Mayuri Patil', designation: 'Team Member', role: 'TEAM_MEMBER', jobRole: 'TELECALLER' })])],
    { filters: { departmentId: null, division: 'SALES', designation: null, profileId: null, jobRole: 'TELECALLER' } });
  const st = (await pagesText(await renderCrocodialReportPdf(sales))).join('\n');
  check(/Job Role/.test(st) && !/Designation\s+Outgoing/.test(st.replace(/\n/g, ' ')), 'a Sales table has a Job Role column, not Designation');
  for (const n of ['Telecaller', 'Business Associate', 'Sales Executive']) check(st.includes(n), `the Sales table lists the job role ${n}`);
  check(!st.includes('Team Lead') && !st.includes('Team Member'), 'and no hierarchy designation (a Team Lead who is a Sales Executive is a Sales Executive)');
  check(st.includes('Job Role: Telecaller'), 'the filter applied is printed as a Job Role');
  const sup = (await pagesText(await renderCrocodialReportPdf(report([section('Wabastore', 'd3', 'SUPPORT', [person(1, 'Wabastore', 'd3', 'SUPPORT', { name: 'Deepa Nair', designation: 'Team Member', role: 'TEAM_MEMBER', jobRole: null })])])))).join('\n');
  check(/Designation/.test(sup) && sup.includes('Team Member'), 'a Support table keeps the Designation column');
  const one = (await pagesText(await renderCrocodialEmployeePdf(emp(2, 2, { person: person(7, 'M Pillar Corporation', 'd1', 'SALES', { name: 'Sushant Jadhav', designation: 'Team Lead', role: 'TEAM_HEAD', jobRole: 'SALES_EXECUTIVE' }) })))).join('\n');
  check(/Job Role\s+Sales Executive/.test(one.replace(/\n/g, ' ')) && one.includes('Team Lead'), "an individual PDF prints the Job Role and keeps the hierarchy Designation");
}

// Support (20270603000100): the standard figures plus the Support parameters, in every PDF ---------------------------------------------------------------
{
  const LABELS = ['Total Outgoing Calls', 'Total Incoming Calls', 'Connected Calls', 'Not Connected Calls', 'Connection %', 'Total Call Duration', 'Unique Numbers', 'Customers Approached', 'Follow-ups', 'Missed Calls'];
  const flat = (t: string[]) => t.join('\n').replace(/\n/g, ' ').toLowerCase();
  const has = (t: string, l: string) => t.includes(l.toLowerCase());
  const sc = (made: number, cust: number | null | undefined) => ({ made, connected: Math.max(made - 1, 0), notConnected: made ? 1 : 0, unknownStatus: 0, connectRate: made ? 50 : null, talkSeconds: made * 60, uniqueNumbers: made + 30, incoming: 4, missed: 3, customersApproached: cust });
  const f = { scheduled: 5, completed: 2, pending: 3, overdue: 1, completionRate: 40 };
  const p1 = person(1, 'Wabastore', 'd3', 'SUPPORT', { name: 'Deepa Nair', calls: sc(12, 7), followups: f });
  const p2 = person(2, 'Wabastore', 'd3', 'SUPPORT', { name: 'Farah Khan', calls: sc(9, 5), followups: f });
  // the department: every parameter for each employee and the total (customers counted once across them: 10, not 12)
  const dept = report([section('Wabastore', 'd3', 'SUPPORT', [p1, p2], { made: 21, incoming: 8, missed: 6, customersApproached: 10 })]);
  const dt = await pagesText(await renderCrocodialReportPdf(dept));
  const dflat = flat(dt);
  for (const l of LABELS) check(has(dflat, l), `the Support department PDF prints ${l}`);
  check(dt.length === 1, 'a short Support department report is one page', dt.length);
  check(dflat.includes('deepa nair') && dflat.includes('farah khan') && dflat.includes('department total (support)'), 'with each Support employee and the department total');
  check(/\n10\n/.test(dt.join('\n')) && /\n7\n/.test(dt.join('\n')) && /\n5\n/.test(dt.join('\n')), 'customers approached per employee (7, 5) and the department\'s own total (10)');
  // the individual period PDF: the ten figures, and the detailed call history stays
  const one = flat(await pagesText(await renderCrocodialEmployeePdf(emp(3, 3, { person: p1 }))));
  for (const l of LABELS) check(has(one, l), `the Support individual PDF prints ${l}`);
  check(one.includes('call activity (3 calls'), 'and keeps the detailed call history');
  // the weekly PDF: ONE landscape A4 page, a row for each date and the week's own totals
  const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
  const wk: CrocHrEmployeeByDay = { person: p1, from: days[0], to: days[6], timezone: 'Asia/Kolkata', generatedAt: '2026-12-21T05:00:00.000Z', caller: { id: 'h', name: 'Hema HR', designation: 'HR', designationName: 'HR' },
    days: days.map((date, i) => ({ date, calls: i === 6 ? null : sc(i, i % 2), followups: f })) };
  const wb = await renderCrocodialEmployeeDailyPdf(wk);
  const doc = await PDFDocument.load(wb);
  const [pw, ph] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()];
  check(doc.getPageCount() === 1 && Math.round(pw) === 842 && Math.round(ph) === 595, 'the Support weekly PDF is a single landscape A4 page', [doc.getPageCount(), pw, ph]);
  const wt = flat(await pagesText(wb));
  for (const l of LABELS) check(has(wt, l), `the Support weekly PDF prints ${l}`);
  check(days.slice(0, 6).every(d => wt.includes(crocDayText(d).toLowerCase())) && wt.includes('weekly total') && wt.includes('no data for this date'), 'one row for each date, a date without data says so, and the weekly total');
  check(!/XXXXXX\d{4}/.test(wt), 'the weekly report lists no individual call');
  // never zero for unavailable data: before the migration (no figure) and for a day whose figure is null
  const before = flat(await pagesText(await renderCrocodialEmployeePdf(emp(0, 0, { person: { ...p1, calls: sc(12, undefined) } }))));
  check(/customers approached n\/a/.test(before), 'Customers Approached is N/A, never 0, while the database does not send it', before.slice(0, 600));
  // Sales is untouched: a Sales section keeps its own columns and has no Customers Approached
  const sales = flat(await pagesText(await renderCrocodialReportPdf(report([section('Wabastore', 'd3', 'SALES', [person(1, 'Wabastore', 'd3', 'SALES')])]))));
  check(!sales.includes('customers approached') && sales.includes('follow-ups scheduled'), 'a Sales department PDF is unchanged (no Support parameters)');
}

console.log(`=== CROCODIAL REPORT PDF TESTS PASSED (${passed}) ===`);
