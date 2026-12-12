/**
 * The PDF of a Crocodial activity report (server/crocodial/reportPdf.ts): a real PDF, one page group per department and side (Sales and Support
 * never merged), the table header repeated and the pages numbered when a report runs long, every required figure printed from the report it is
 * given (nothing recomputed), "not available" shown for an employee whose data was never read, India time, and names the standard fonts cannot draw
 * left out instead of breaking the file.
 */
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { crocDayText, crocDuration, crocIstText, crocReportFileName, renderCrocodialReportPdf } from '../../server/crocodial/reportPdf.js';
import type { CrocReport, CrocReportPerson, CrocReportSection } from '../../shared/contracts.js';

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

console.log(`=== CROCODIAL REPORT PDF TESTS PASSED (${passed}) ===`);
