/**
 * AI Studio > Reports > the three PDF downloads (src/components/ai-studio/reportDownloads.ts): every submitted report of the selection is read (all pages, drafts
 * never), merged without duplicates, and the PDF holds the words people wrote (Work Completed, Work Pending, Additional Notes), the submission dates, the
 * employee, designation, team and Team Lead, the period and the task completion details, not only percentages.
 */
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { aiStudioApi } from '../../src/lib/api/aiStudio';
import { buildReportsPdf, loadReportsForPdf, periodLabelOf, downloadReportsPdf } from '../../src/components/ai-studio/reportDownloads';
import type { AiStudioReportDetail, AiStudioReportSummary } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
async function pagesText(bytes: Uint8Array): Promise<string> {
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
  }).join('\n');
}
void PDFName;

const summary = (i: number, o: Partial<AiStudioReportSummary> = {}): AiStudioReportSummary => ({
  id: `r${i}`, authorId: i % 2 ? 'm1' : 'm2', authorName: i % 2 ? 'Asha Patil' : 'Ravi Kumar', authorRole: 'MEMBER', projectId: 'p', projectName: 'Site', taskId: null, taskTitle: null,
  reportDate: `2026-12-${String(10 + i).padStart(2, '0')}`, status: 'APPROVED', revision: 1, leadId: 'l1', leadName: 'Meera Shah', submittedAt: `2026-12-${String(10 + i).padStart(2, '0')}T12:30:00.000Z`,
  approvedAt: null, updatedAt: '2026-12-20T00:00:00.000Z', teamName: 'Web Team', ...o
});
const detail = (s: AiStudioReportSummary): AiStudioReportDetail => ({
  ...s, authorDesignation: s.authorId === 'm1' ? 'Frontend Developer' : 'Backend Developer',
  workCompleted: `Completed the checkout page ${s.id}`, workInProgress: null, pendingWork: `Payment gateway testing ${s.id}`, blockers: null, remarks: `Note for ${s.id}: client call at 4pm`,
  tlComment: null, tlReviewedAt: null, dhComment: null, dhReviewedAt: null,
  work: [{ taskId: 't1', title: 'Checkout page', projectName: 'Site', status: 'COMPLETED', progress: 100, completedAt: '2026-12-12T10:00:00.000Z', noUpdate: false, dueDate: '2026-12-13' }]
} as unknown as AiStudioReportDetail);

// the loader: all pages, no drafts, no duplicates, details fetched -------------------------------------------------------------------------------------
const all = Array.from({ length: 5 }, (_, i) => summary(i + 1));
const seenFilters: unknown[] = [];
(aiStudioApi as any).reports = async (f: any) => { seenFilters.push(f); const items = f.page === 1 ? [...all.slice(0, 3), summary(9, { status: 'DRAFT' })] : f.page === 2 ? [...all.slice(3), all[0]] : []; return { items, total: 205, page: f.page, pageSize: f.pageSize, counts: {} }; };
(aiStudioApi as any).report = async (id: string) => detail(all.find(r => r.id === id)!);
const got = await loadReportsForPdf({ view: 'department', leadId: 'l1', from: '2026-12-10', to: '2026-12-20' });
check(got.length === 5 && new Set(got.map(r => r.id)).size === 5, 'every page is read and a report seen twice is kept once', got.map(r => r.id));
check(!got.some(r => r.id === 'r9'), 'a draft is never included');
check((seenFilters[0] as any).leadId === 'l1' && (seenFilters[0] as any).from === '2026-12-10' && (seenFilters[0] as any).to === '2026-12-20' && (seenFilters[0] as any).pageSize === 100, 'the Team Lead and the dates are passed to the same list the screen uses');
check(got.every(r => typeof r.workCompleted === 'string'), 'the full report (with its text) is read for each one');
check(got[0].authorName <= got[got.length - 1].authorName, 'sorted by employee');

// periods -----------------------------------------------------------------------------------------------------------------------------------------------
check(periodLabelOf('2026-12-14', '2026-12-14') === '14 December 2026' && periodLabelOf('2026-12-14', '2026-12-20') === '14 December 2026 to 20 December 2026' && periodLabelOf() === 'All submitted reports', 'the period is printed as a day, a range, or all');

// the PDF ------------------------------------------------------------------------------------------------------------------------------------------------
const bytes = await buildReportsPdf({ kind: 'TEAM', title: 'Complete Team Report', periodLabel: periodLabelOf('2026-12-10', '2026-12-20'), reports: got, teamName: 'Web Team', leadName: 'Meera Shah' });
const text = await pagesText(bytes);
for (const [want, label] of [['COMPLETE TEAM REPORT', 'the report type'], ['Team: Web Team', 'the team'], ['Team Lead: Meera Shah', 'the Team Lead'], ['10 December 2026 to 20 December 2026', 'the period'],
  ['Employee Name: Asha Patil', 'an employee'], ['Frontend Developer', 'the designation'], ['Work Completed', 'Work Completed'], ['Completed the checkout page r1', 'the written Work Completed'], ['Work Pending', 'Work Pending'],
  ['Payment gateway testing r2', 'the written Work Pending'], ['Additional Notes', 'Additional Notes'], ['Note for r3: client call at 4pm', 'the written note'], ['Submitted: ', 'the submission date'],
  ['Task completion details', 'the task details'], ['Checkout page (Site): Completed', 'a task'], ['Page 1 of', 'page numbers']] as const) check(text.includes(want), `the PDF prints ${want} (${label})`);
const none = await pagesText(await buildReportsPdf({ kind: 'EMPLOYEE', title: 'Individual Employee Report', periodLabel: 'x', reports: [], teamName: null, leadName: null }));
check(none.includes('No submitted report was found'), 'an empty selection says so');
const long = await buildReportsPdf({ kind: 'TEAM', title: 'Complete Team Report', periodLabel: 'x', teamName: null, leadName: null, reports: Array.from({ length: 40 }, (_, i) => detail(summary(i + 1, { id: `L${i}`, reportDate: '2026-12-11' }))) });
check((await PDFDocument.load(long)).getPageCount() > 3, 'a long period runs over several pages');
const odd = await buildReportsPdf({ kind: 'EMPLOYEE', title: 'Individual Employee Report', periodLabel: 'x', teamName: null, leadName: null, reports: [{ ...detail(all[0]), workCompleted: 'आशा “quoted” – ₹500 ' + 'x'.repeat(400) }] });
check(Buffer.from(odd.subarray(0, 5)).toString('latin1') === '%PDF-', 'characters the PDF fonts cannot draw do not break the file');

// the Team Lead PDF keeps the lead's own reports only; the complete team merges the team and the lead's own ----------------------------------------------------
const lead = (i: number) => summary(i, { id: `ld${i}`, authorId: 'l1', authorName: 'Meera Shah', authorRole: 'LEAD', leadId: null });
(aiStudioApi as any).reports = async (f: any) => ({ items: f.view === 'mine' ? [lead(1)] : f.authorId === 'l1' ? [lead(1), summary(2)] : [summary(2)], total: 1, page: 1, pageSize: 100, counts: {} });
(aiStudioApi as any).report = async (id: string) => detail(id.startsWith('ld') ? lead(1) : summary(2));
(globalThis as any).document = { createElement: () => ({ click() {}, remove() {}, set href(_v: string) {}, set download(v: string) { (globalThis as any).__file = v; } }), body: { appendChild() {} } };
(URL as any).createObjectURL = () => 'blob:x'; (URL as any).revokeObjectURL = () => {};
const n1 = await downloadReportsPdf('TEAM_LEAD', [{ view: 'department', authorId: 'l1' }], { from: '2026-12-10', to: '2026-12-20' }, { teamName: null, leadName: 'Meera Shah', fileHint: 'Meera Shah' });
check(n1 === 1 && /Team-Lead-s-Individual-Report-Meera-Shah-2026-12-10-to-2026-12-20\.pdf$/.test((globalThis as any).__file), 'the Team Lead PDF holds only the lead\'s own reports and is named after them', (globalThis as any).__file);
const n2 = await downloadReportsPdf('TEAM', [{ view: 'team' }, { view: 'mine' }], {}, { teamName: null, leadName: null, fileHint: 'My team' });
check(n2 === 2, 'a Team Lead\'s complete team is their members\' reports plus their own');

console.log(`=== AI STUDIO REPORT DOWNLOADS TESTS PASSED (${passed}) ===`);
