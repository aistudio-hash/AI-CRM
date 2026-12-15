import type { AiStudioHrTask } from '../../../shared/contracts';

/** One AI Studio daily report as HR downloads it (20270506000100). Built in the browser from the report HR already loaded: no extra access. */
export interface HrReportPdfInput {
  name: string; role: 'Team Lead' | 'Team Member'; team: string; reportDate: string; status: string;
  workCompleted: string | null; pendingWork: string | null; remarks: string | null; tasks: AiStudioHrTask[];
}

// pdf-lib's standard fonts know Latin-1 only
const safe = (s: string | null | undefined) =>
  (s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/•/g, '-').replace(/…/g, '...').replace(/₹/g, 'Rs.')
    .replace(/\t/g, ' ').replace(/\r/g, '').replace(/[^\x20-\x7E\xA1-\xFF\n]/g, '');

export async function downloadHrReportPdf(r: HrReportPdfInput): Promise<void> {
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
  write('AI Studio Daily Report', bold, 16, 8);
  write(`${r.name} (${r.role}) - ${r.team}`, regular, 11);
  write(`Report date: ${r.reportDate}   Status: ${r.status}`, regular, 10, 12);
  const section = (title: string, body: string | null) => { write(title, bold, 12, 2); write(body?.trim() ? body : 'Not provided.', regular, 10, 10); };
  section('Work Completed', r.workCompleted);
  section('Work Pending', r.pendingWork);
  section('Additional Notes', r.remarks);
  if (r.tasks.length) {
    write('Tasks', bold, 12, 2);
    for (const t of r.tasks) write(`- ${t.title}${t.projectName ? ` (${t.projectName})` : ''}: ${t.completed ? 'Completed' : t.progress != null ? `${t.progress}%` : 'Pending'}`, regular, 10, 2);
  }
  const bytes = await doc.save();
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `AI-Studio-Daily-Report-${safe(r.name).replace(/[^A-Za-z0-9]+/g, '-')}-${r.reportDate}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
