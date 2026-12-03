/**
 * Amuwa Design Studio weekly reports (20270328000100), no database: the schemas the screens and the API share, the PDF (logo, page breaks,
 * text that is wrapped, never cut off, characters the PDF font cannot draw), and the week presets. Run: npm run test:unit
 */
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { DswPerson, DswReport } from '../../shared/contracts.js';
import { dswForwardSchema, dswForwardsQuerySchema, dswReportQuerySchema, dswReviewSchema, dswWeekQuerySchema } from '../../shared/validation.js';
import { pdfSafe, renderWeeklyReportPdf, weeklyPdfName, wrapText } from '../../server/reports/weeklyPdf.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const id = '11111111-1111-4111-8111-111111111111';

// schemas
check(dswWeekQuerySchema.safeParse({ from: '2026-11-09', to: '2026-11-15' }).success, 'a week');
check(!dswWeekQuerySchema.safeParse({ from: '2026-11-15', to: '2026-11-09' }).success, 'a reversed range is refused');
check(!dswWeekQuerySchema.safeParse({ from: '2026-11-01', to: '2026-12-15' }).success, 'more than 31 days is refused');
check(dswWeekQuerySchema.safeParse({ from: '2026-11-01', to: '2026-12-01' }).success, '31 days are accepted');
check(!dswWeekQuerySchema.safeParse({ from: '2026-11-09', to: '2026-11-15', department: 'x' }).success, 'no department from the browser');
check(!dswReportQuerySchema.safeParse({ from: '2026-11-09', to: '2026-11-15', type: 'INDIVIDUAL' }).success, 'an individual report needs the employee');
check(dswReportQuerySchema.safeParse({ from: '2026-11-09', to: '2026-11-15', type: 'DEPARTMENT' }).success, 'a department report needs no subject');
const fwd = { type: 'TEAM', subjectId: id, from: '2026-11-09', to: '2026-11-15', targets: ['HR', 'SUPER_ADMIN'], requestId: id };
check(dswForwardSchema.safeParse(fwd).success, 'Send to Both');
check(!dswForwardSchema.safeParse({ ...fwd, targets: [] }).success, 'a forward needs a recipient');
check(!dswForwardSchema.safeParse({ ...fwd, targets: ['CEO'] }).success, 'only HR and the Superadmin');
check(!dswForwardSchema.safeParse({ ...fwd, requestId: undefined }).success, 'a forward carries its request id (a retry sends nothing twice)');
check(!dswForwardSchema.safeParse({ ...fwd, sentBy: id }).success, 'the sender is never taken from the browser');
check(dswForwardsQuerySchema.parse({ page: '2' }).page === 2 && !dswForwardsQuerySchema.safeParse({ reviewStatus: 'DONE' }).success, 'the list filters');
check(dswReviewSchema.safeParse({ reviewed: true }).success && !dswReviewSchema.safeParse({ reviewed: false }).success && !dswReviewSchema.safeParse({ reviewed: false, remarks: 'x'.repeat(2001) }).success,
  'a review: reviewed, or a remark (at most 2000 characters)');

// text for the PDF
check(pdfSafe('Diwali’s “hero” – banner • ₹500 ✓') === 'Diwali\'s "hero" - banner - Rs.500 ', 'typographic characters become plain ones; what the font cannot draw is left out', pdfSafe('Diwali’s “hero” – banner • ₹500 ✓'));
const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const lines = wrapText(`Short words ${'x'.repeat(300)} end`, font, 9.5, 200);
check(lines.length > 3 && lines.every(l => font.widthOfTextAtSize(l, 9.5) <= 200), 'every wrapped line fits the column (a long word is broken, not cut off)', lines.length);
check(wrapText('one\n\ntwo', font, 9.5, 200).join('|') === 'one||two', 'paragraphs are kept');

// a report with many people and long text: several pages, every page with the header
const person = (i: number): DswPerson => ({
  id: `p${i}`, name: `Person ${i}`, designation: 'Graphic Designer', kind: i === 0 ? 'TEAM_LEAD' : 'MEMBER', active: true, teamId: 't1', team: 'General', leadId: 'p0', lead: 'Person 0',
  expectedDays: 6, submittedDays: 2, missingDays: 4, missingDates: ['2026-11-11', '2026-11-12'], approved: 1, pendingApproval: 1, returned: 0, rejected: 0,
  submission: 'PARTIAL', approval: 'PENDING', approvalLevel: i === 0 ? 'DEPARTMENT_HEAD' : 'TEAM_LEAD', assignedTasks: ['Poster'], completedTasks: [],
  days: [0, 1].map(d => ({ reportId: `r${i}${d}`, date: `2026-11-1${d}`, status: 'SUBMITTED', approval: 'PENDING' as const, tlStatus: 'PENDING', dhStatus: null, reviewer: null, reviewComment: null,
    submittedAt: '2026-11-10T10:00:00Z', workCompleted: 'Designed the poster series. '.repeat(20), pendingWork: 'Colours', remarks: 'Note', assignedTasks: [], completedTasks: [] }))
});
const report: DswReport = {
  department: 'Amuwa Design Studio', departmentHeads: ['Mansi Wadekar'], periodStart: '2026-11-09', periodEnd: '2026-11-15', generatedAt: '2026-11-16T10:00:00Z',
  summary: { employees: 12, teamLeads: 1, members: 11, expected: 72, submitted: 24, missing: 48, pending: 12, approved: 12, returned: 0, assignedTasks: 12, completedTasks: 0, peopleWithoutReport: 0 },
  teams: [{ teamId: 't1', team: 'General', leads: ['Person 0'], people: 12, submitted: 24, missing: 48, approved: 12 }],
  people: Array.from({ length: 12 }, (_, i) => person(i))
};
const bytes = await renderWeeklyReportPdf(report, { reportType: 'DEPARTMENT', subjectName: 'Amuwa Design Studio', forwarded: { sentBy: 'Mansi Wadekar', sentAt: '2026-11-16T10:00:00Z', version: 1 } });
const back = await PDFDocument.load(bytes);
check(Buffer.from(bytes).subarray(0, 5).toString() === '%PDF-' && back.getPageCount() > 3, 'a long department report: several A4 pages', back.getPageCount());
check(back.getPages().every(p => Math.round(p.getWidth()) === 595 && Math.round(p.getHeight()) === 842), 'every page is A4');
check(back.getTitle()?.includes('Department weekly report') && back.getAuthor() === 'Amuwa Corporation', 'the document title and author');
const empty = await renderWeeklyReportPdf({ ...report, people: [], teams: [], summary: { ...report.summary, employees: 0 } }, { reportType: 'TEAM', subjectName: 'General' });
check((await PDFDocument.load(empty)).getPageCount() === 1, 'a report with nobody in it is one page that says so');
check(weeklyPdfName(report, 'TEAM', 'General Team') === 'Amuwa-Design-Studio-Weekly-Team-General-Team-2026-11-09.pdf', 'the file name', weeklyPdfName(report, 'TEAM', 'General Team'));
console.log(`${passed} Design Studio weekly report checks passed`);
