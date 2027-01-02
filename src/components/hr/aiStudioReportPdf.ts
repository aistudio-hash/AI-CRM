import type { AiStudioHrReview, AiStudioHrTask } from '../../../shared/contracts';
import { deadlineStatus, indiaDay } from '../ai-studio/reportTasks';
import { dateText, dateTimeText } from '../ai-studio/ui';

/** One AI Studio daily report as HR downloads it (20270506000100). Built in the browser from the report HR already loaded: no extra access. */
export interface HrReportPdfInput {
  name: string; role: 'Team Lead' | 'Team Member'; team: string; reportDate: string; status: string;
  workCompleted: string | null; pendingWork: string | null; progressUpdate?: string | null; remarks: string | null; tasks: AiStudioHrTask[];
  /** 20270620000100 */
  submittedAt?: string | null; reviews?: AiStudioHrReview[];
}

// pdf-lib's standard fonts know Latin-1 only
const safe = (s: string | null | undefined) =>
  (s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/•/g, '-').replace(/…/g, '...').replace(/₹/g, 'Rs.')
    .replace(/\t/g, ' ').replace(/\r/g, '').replace(/[^\x20-\x7E\xA1-\xFF\n]/g, '');

/** One report, or every report of HR's current list (each starts on its own page). */
export async function buildHrReportPdf(reports: HrReportPdfInput[], cover?: { title: string; lines: string[] }): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 50, width = W - 2 * M;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const wrap = (text: string, font: typeof regular, size: number) => {
    const out: string[] = [];
    for (const para of safe(text).split('\n')) {
      let line = '';
      for (const word of para.split(/ +/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width || !line) line = next; else { out.push(line); line = word; }
      }
      out.push(line);
    }
    return out;
  };
  const write = (text: string, font = regular, size = 10, gap = 4) => {
    for (const line of wrap(text, font, size)) {
      if (y < M + size) { page = doc.addPage([W, H]); y = H - M; }
      page.drawText(line, { x: M, y: y - size, size, font, color: rgb(0.1, 0.12, 0.16), maxWidth: width });
      y -= size + 3;
    }
    y -= gap;
  };
  if (cover) { write(cover.title, bold, 16, 10); for (const line of cover.lines) write(line, regular, 11, 2); }
  for (const [n, r] of reports.entries()) {
  if (n > 0 || cover) { page = doc.addPage([W, H]); y = H - M; }
  write('AI Studio Daily Report', bold, 16, 8);
  write(`${r.name} (${r.role}) - ${r.team}`, regular, 11);
  write(`Report date: ${dateText(r.reportDate)}   Status: ${r.status}`, regular, 10, r.submittedAt ? 2 : 12);
  if (r.submittedAt) write(`Submitted: ${dateTimeText(r.submittedAt)}`, regular, 10, 12);
  const section = (title: string, body: string | null) => { write(title, bold, 12, 2); write(body?.trim() ? body : 'Not provided.', regular, 10, 10); };
  section('Work Completed', r.workCompleted);
  section('Work Pending', r.pendingWork);
  section('Progress Update', r.progressUpdate ?? null);
  if (r.remarks?.trim()) section('Additional Notes', r.remarks);
  if (r.tasks.length) {
    write('Tasks', bold, 12, 2);
    const day = indiaDay(r.submittedAt ?? `${r.reportDate}T12:00:00Z`);
    for (const t of r.tasks) {
      write(`- ${t.title}${t.completed ? ': Completed' : ''}`, regular, 10, 0);
      // (absent before migration 20270620000100: the deadline is not known here)
      if (t.dueDate !== undefined) write(`   Assigned ${t.assignedAt ? dateText(indiaDay(t.assignedAt)) : 'not recorded'}, deadline ${t.dueDate ? dateText(t.dueDate) : 'not set'}, ${deadlineStatus(t, day).toLowerCase()}`, regular, 9, 4);
    }
    y -= 8;
  }
  if (r.reviews?.length) {
    write('HR review', bold, 12, 2);
    for (const v of r.reviews) { write(v.note, regular, 10, 0); write(`${v.reviewerName}, ${dateTimeText(v.createdAt)}`, regular, 9, 6); }
  }
  }
  return doc.save();
}

export async function downloadHrReportPdf(input: HrReportPdfInput | HrReportPdfInput[], fileHint?: string): Promise<void> {
  const reports = Array.isArray(input) ? input : [input];
  const bytes = await buildHrReportPdf(reports);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `AI-Studio-Daily-Report-${safe(fileHint ?? `${reports[0].name}-${reports[0].reportDate}`).replace(/[^A-Za-z0-9]+/g, '-')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
