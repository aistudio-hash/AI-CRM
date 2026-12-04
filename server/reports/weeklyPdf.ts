import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import type { DswApproval, DswPerson, DswReport, DswReportType, DswSubmission } from '../../shared/contracts.js';
import { INVOICE_IMAGES } from '../invoices/assets.js';

/**
 * The PDF of an Amuwa Design Studio weekly report (individual, team or department; migration 20270328000100). Everything printed comes from the
 * report built by the database from the daily reports (or the copy saved when it was forwarded). A4 portrait, the Amuwa Corporation logo and a
 * header on every page, page numbers, text wrapped to the column (long words broken), and a block never split in the middle of a line.
 */
export interface WeeklyPdfMeta {
  reportType: DswReportType;
  subjectName: string;
  /** when it was forwarded: who sent it and when (null for a live download) */
  forwarded?: { sentBy: string; sentAt: string; version: number } | null;
}

const A4: [number, number] = [595.28, 841.89];
const M = 44;                       // page margin
const W = A4[0] - 2 * M;            // text width
const TOP = A4[1] - 92;             // first line under the header
const BOTTOM = 56;                  // last line above the footer
const INK = rgb(0.09, 0.11, 0.16), GREY = rgb(0.38, 0.42, 0.48), LINE = rgb(0.86, 0.88, 0.91), BAND = rgb(0.95, 0.96, 0.98);
const BRAND = rgb(0.13, 0.25, 0.62);
const TONE: Record<string, RGB> = { green: rgb(0.02, 0.47, 0.34), amber: rgb(0.65, 0.42, 0.02), red: rgb(0.72, 0.11, 0.11), grey: GREY };

const TYPE_LABEL: Record<DswReportType, string> = { INDIVIDUAL: 'Individual weekly report', TEAM: 'Team weekly report', DEPARTMENT: 'Department weekly report' };
const APPROVAL_LABEL: Record<DswApproval, string> = {
  APPROVED: 'Approved', PENDING: 'Pending approval', RETURNED: 'Returned for correction', REJECTED: 'Rejected', MIXED: 'Partly approved', NOT_SUBMITTED: 'No report submitted'
};
const DAY_APPROVAL: Record<string, string> = { APPROVED: 'Approved', PENDING: 'Pending approval', RETURNED: 'Returned for correction', REJECTED: 'Rejected' };
const SUBMISSION_LABEL: Record<DswSubmission, string> = { SUBMITTED: 'All reports submitted', PARTIAL: 'Some reports missing', MISSING: 'No report submitted', NOT_EXPECTED: 'No report expected' };
const tone = (a: string) => (a === 'APPROVED' ? TONE.green : a === 'PENDING' || a === 'MIXED' ? TONE.amber : a === 'RETURNED' || a === 'REJECTED' || a === 'NOT_SUBMITTED' || a === 'MISSING' ? TONE.red : TONE.grey);

// The standard fonts draw WinAnsi only: typographic characters become their plain forms, anything else that cannot be drawn is left out.
const MAP: Record<string, string> = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '•': '-', '…': '...', '₹': 'Rs.', ' ': ' ', '\t': ' ' };
export const pdfSafe = (s: string | null | undefined): string =>
  (s ?? '').replace(/[‘’“”–—•…₹ \t]/g, c => MAP[c] ?? '').replace(/[^\x20-\x7E\xA1-\xFF\n]/g, '').replace(/\r/g, '');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`; };
const weekday = (iso: string) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()];
/** A time in India (the business time zone), e.g. "03 Dec 2026, 14:05 IST". */
const istText = (iso: string) => {
  const t = new Date(new Date(iso).getTime() + 330 * 60_000);
  return `${dayText(t.toISOString())}, ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')} IST`;
};

/** Splits text into lines that fit `width` at `size` (paragraphs kept; a word longer than the line is broken). */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfSafe(text).split('\n')) {
    const words = para.split(/ +/).filter(Boolean);
    if (words.length === 0) { out.push(''); continue; }
    let line = '';
    for (let word of words) {
      while (font.widthOfTextAtSize(word, size) > width) {
        // break an overlong word (a link, a code) at the widest piece that fits
        let n = word.length - 1;
        while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width) n--;
        if (line) { out.push(line); line = ''; }
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}

class Writer {
  page!: PDFPage;
  y = TOP;
  readonly pages: PDFPage[] = [];
  constructor(readonly doc: PDFDocument, readonly regular: PDFFont, readonly bold: PDFFont, readonly logo: PDFImage, readonly title: string, readonly sub: string) {
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage(A4);
    this.pages.push(this.page);
    const p = this.page;
    // the header of every page: the logo, the company, the report and the week
    const h = 34, w = (this.logo.width / this.logo.height) * h;
    p.drawImage(this.logo, { x: M, y: A4[1] - M - h + 6, width: w, height: h });
    p.drawText('Amuwa Corporation', { x: M + w + 10, y: A4[1] - M - 8, size: 14, font: this.bold, color: BRAND });
    p.drawText(pdfSafe(this.title), { x: M + w + 10, y: A4[1] - M - 24, size: 9.5, font: this.regular, color: GREY });
    const sub = pdfSafe(this.sub);
    p.drawText(sub, { x: A4[0] - M - this.regular.widthOfTextAtSize(sub, 9), y: A4[1] - M - 8, size: 9, font: this.regular, color: GREY });
    p.drawLine({ start: { x: M, y: A4[1] - M - 36 }, end: { x: A4[0] - M, y: A4[1] - M - 36 }, thickness: 1, color: LINE });
    this.y = TOP;
  }
  /** Room for `h` points on this page, or a new page. */
  ensure(h: number) { if (this.y - h < BOTTOM) this.newPage(); }
  gap(h: number) { this.y -= h; }
  text(s: string, opts: { size?: number; bold?: boolean; color?: RGB; x?: number; width?: number; lead?: number } = {}) {
    const size = opts.size ?? 9.5, font = opts.bold ? this.bold : this.regular, x = opts.x ?? M, lead = opts.lead ?? size * 1.38;
    for (const line of wrapText(s, font, size, opts.width ?? W - (x - M))) {
      this.ensure(lead);
      this.page.drawText(line, { x, y: this.y - size, size, font, color: opts.color ?? INK });
      this.y -= lead;
    }
  }
  /** A label and its text, the text wrapped under the label's column. */
  field(label: string, value: string, opts: { color?: RGB; labelWidth?: number; x?: number } = {}) {
    const x = opts.x ?? M, lw = opts.labelWidth ?? 138, size = 9.5, lead = size * 1.38;
    const lines = wrapText(value || '-', this.regular, size, W - (x - M) - lw);
    lines.forEach((line, i) => {
      this.ensure(lead);
      if (i === 0) this.page.drawText(pdfSafe(label), { x, y: this.y - size, size, font: this.bold, color: GREY });
      this.page.drawText(line, { x: x + lw, y: this.y - size, size, font: this.regular, color: opts.color ?? INK });
      this.y -= lead;
    });
  }
  heading(s: string, size = 12.5) {
    this.ensure(size * 2.6 + 30);   // a heading is never the last line of a page
    this.gap(6);
    this.page.drawText(pdfSafe(s), { x: M, y: this.y - size, size, font: this.bold, color: INK });
    this.y -= size * 1.5;
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.8, color: LINE });
    this.gap(8);
  }
  /** A small table: a header row and rows of cells (each cell wraps; a row never splits across pages). */
  table(cols: { label: string; width: number }[], rows: { cells: string[]; colors?: (RGB | undefined)[] }[]) {
    const size = 8.5, lead = size * 1.35, pad = 4;
    const drawHeader = () => {
      this.ensure(lead + 2 * pad + lead);
      let x = M;
      this.page.drawRectangle({ x: M, y: this.y - lead - 2 * pad, width: W, height: lead + 2 * pad, color: BAND });
      for (const c of cols) { this.page.drawText(pdfSafe(c.label), { x: x + pad, y: this.y - pad - size, size, font: this.bold, color: GREY }); x += c.width; }
      this.y -= lead + 2 * pad;
    };
    drawHeader();
    for (const r of rows) {
      const wrapped = r.cells.map((c, i) => wrapText(c || '-', this.regular, size, cols[i].width - 2 * pad));
      const h = Math.max(...wrapped.map(l => l.length)) * lead + 2 * pad;
      if (this.y - h < BOTTOM) { this.newPage(); drawHeader(); }
      let x = M;
      wrapped.forEach((lines, i) => {
        lines.forEach((line, j) => this.page.drawText(line, { x: x + pad, y: this.y - pad - size - j * lead, size, font: this.regular, color: r.colors?.[i] ?? INK }));
        x += cols[i].width;
      });
      this.y -= h;
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.5, color: LINE });
    }
    this.gap(6);
  }
}

function personBlock(w: Writer, p: DswPerson) {
  w.ensure(90);
  w.gap(4);
  w.page.drawRectangle({ x: M, y: w.y - 20, width: W, height: 20, color: BAND });
  w.page.drawText(pdfSafe(`${p.name}${p.designation ? ` - ${p.designation}` : ''}`), { x: M + 6, y: w.y - 14, size: 10.5, font: w.bold, color: INK });
  const role = p.kind === 'TEAM_LEAD' ? 'Team Lead' : 'Team Member';
  w.page.drawText(role, { x: A4[0] - M - 6 - w.regular.widthOfTextAtSize(role, 9), y: w.y - 14, size: 9, font: w.regular, color: GREY });
  w.gap(26);
  w.field('Team', p.team);
  if (p.kind === 'MEMBER') w.field('Reporting Team Lead', p.lead ?? 'No Team Lead assigned');
  w.field('Reports', `${p.submittedDays} submitted of ${p.expectedDays} expected - ${SUBMISSION_LABEL[p.submission]}${p.active ? '' : ' (no longer active)'}`, { color: p.submission === 'SUBMITTED' || p.submission === 'NOT_EXPECTED' ? INK : TONE.red });
  if (p.missingDates.length) w.field('Missing reports', p.missingDates.map(d => `${weekday(d)} ${dayText(d)}`).join(', '), { color: TONE.red });
  w.field(p.approvalLevel === 'TEAM_LEAD' ? 'Team Lead approval' : 'Department Head approval',
    `${APPROVAL_LABEL[p.approval]} (${p.approved} approved, ${p.pendingApproval} pending, ${p.returned} returned, ${p.rejected} rejected)`, { color: tone(p.approval) });
  w.field('Tasks', `${p.assignedTasks.length} assigned, ${p.completedTasks.length} completed`);
  if (p.assignedTasks.length) w.field('Assigned tasks', p.assignedTasks.join('; '));
  if (p.completedTasks.length) w.field('Completed tasks', p.completedTasks.join('; '));
  for (const d of p.days) {
    w.ensure(60);
    w.gap(4);
    w.text(`${weekday(d.date)}, ${dayText(d.date)} - ${DAY_APPROVAL[d.approval] ?? d.approval}${d.reviewer && d.approval !== 'PENDING' ? ` by ${d.reviewer}` : ''}`, { bold: true, size: 9.5, color: tone(d.approval) });
    w.field('Work Completed', d.workCompleted ?? '-', { x: M + 10, labelWidth: 110 });
    w.field('Work Pending', d.pendingWork ?? '-', { x: M + 10, labelWidth: 110 });
    w.field('Additional Note', d.remarks ?? '-', { x: M + 10, labelWidth: 110 });
    if (d.reviewComment && d.approval !== 'APPROVED') w.field('Reviewer remarks', d.reviewComment, { x: M + 10, labelWidth: 110, color: TONE.red });
  }
  if (p.days.length === 0) w.text('No daily report was submitted in this period.', { color: TONE.red, size: 9.5 });
  w.gap(8);
}

export async function renderWeeklyReportPdf(r: DswReport, meta: WeeklyPdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const period = `${dayText(r.periodStart)} to ${dayText(r.periodEnd)}`;
  doc.setTitle(`${TYPE_LABEL[meta.reportType]} - ${pdfSafe(meta.subjectName)} - ${period}`);
  doc.setAuthor('Amuwa Corporation');
  doc.setCreator('Amuwa AI CRM');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const star = INVOICE_IMAGES.star;
  // a copy: a small Buffer lives in a shared pool and pdf-lib reads `.buffer` from offset 0
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(star.base64, 'base64')));
  const w = new Writer(doc, regular, bold, logo, `${TYPE_LABEL[meta.reportType]} - ${r.department}`, period);

  // the cover block
  w.text(TYPE_LABEL[meta.reportType], { size: 17, bold: true });
  w.gap(4);
  w.field('Department', r.department);
  w.field('Department Head', r.departmentHeads.join(', ') || '-');
  w.field('Reporting week', period);
  w.field(meta.reportType === 'INDIVIDUAL' ? 'Employee' : meta.reportType === 'TEAM' ? 'Team' : 'Covers', meta.reportType === 'DEPARTMENT' ? 'Every Team Lead and Team Member' : meta.subjectName);
  if (meta.forwarded) w.field('Forwarded', `by ${meta.forwarded.sentBy} on ${istText(meta.forwarded.sentAt)} (version ${meta.forwarded.version})`);
  w.field('Generated', istText(new Date().toISOString()));
  w.field('Source', 'The daily reports submitted in the CRM; a missing report is shown as missing, never as work done.');

  // the summary
  const s = r.summary;
  w.heading('Summary');
  w.table(
    [{ label: 'Employees', width: 62 }, { label: 'Expected', width: 58 }, { label: 'Submitted', width: 62 }, { label: 'Missing', width: 56 },
     { label: 'Pending', width: 56 }, { label: 'Approved', width: 58 }, { label: 'Returned', width: 58 }, { label: 'Tasks done / assigned', width: W - 410 }],
    [{ cells: [String(s.employees), String(s.expected), String(s.submitted), String(s.missing), String(s.pending), String(s.approved), String(s.returned), `${s.completedTasks} / ${s.assignedTasks}`],
       colors: [undefined, undefined, undefined, s.missing ? TONE.red : undefined, s.pending ? TONE.amber : undefined, TONE.green, s.returned ? TONE.red : undefined, undefined] }]
  );

  // team by team: the team's figures, then each person
  for (const t of r.teams) {
    const people = r.people.filter(p => (p.teamId ?? null) === (t.teamId ?? null));
    if (people.length === 0) continue;
    w.heading(`Team: ${t.team}${t.leads.length ? ` - Team Lead: ${t.leads.join(', ')}` : ''}`);
    if (meta.reportType !== 'INDIVIDUAL') {
      w.table(
        [{ label: 'Employee', width: 150 }, { label: 'Designation', width: 105 }, { label: 'Reports', width: 62 }, { label: 'Missing', width: 52 }, { label: 'Approval', width: W - 369 }],
        people.map(p => ({
          cells: [`${p.name}${p.kind === 'TEAM_LEAD' ? ' (Team Lead)' : ''}`, p.designation ?? '-', `${p.submittedDays} / ${p.expectedDays}`, String(p.missingDays), APPROVAL_LABEL[p.approval]],
          colors: [undefined, undefined, undefined, p.missingDays ? TONE.red : undefined, tone(p.approval)]
        }))
      );
    }
    for (const p of people) personBlock(w, p);
  }
  if (r.people.length === 0) w.text('Nobody of this department reported or was expected to report in this period.', { color: GREY });

  // the footer of every page: page x of y, and where it came from
  w.pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 40 }, end: { x: A4[0] - M, y: 40 }, thickness: 0.6, color: LINE });
    p.drawText(pdfSafe(`Amuwa Corporation - ${r.department} - ${period}`), { x: M, y: 28, size: 8, font: regular, color: GREY });
    const n = `Page ${i + 1} of ${w.pages.length}`;
    p.drawText(n, { x: A4[0] - M - regular.widthOfTextAtSize(n, 8), y: 28, size: 8, font: regular, color: GREY });
  });
  return doc.save();
}

/** A file name such as "Amuwa-Design-Studio-Weekly-Department-2026-11-09.pdf". */
export const weeklyPdfName = (r: Pick<DswReport, 'department' | 'periodStart'>, type: DswReportType, subject: string) =>
  `${`${r.department}-Weekly-${type === 'DEPARTMENT' ? 'Department' : type === 'TEAM' ? `Team-${subject}` : subject}-${r.periodStart}`.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').slice(0, 120)}.pdf`;
