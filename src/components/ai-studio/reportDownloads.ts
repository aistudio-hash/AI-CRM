import { AI_STUDIO_REPORT_STATUS_LABELS, type AiStudioReportDetail, type AiStudioReportSummary } from '../../../shared/contracts';
import { deadlineStatus, indiaDay } from './reportTasks';
import { aiStudioApi, type AiStudioReportsFilter } from '../../lib/api/aiStudio';

/**
 * AI Studio > Reports > Download: the reports of a period as a PDF with what people actually wrote (Work Completed, Work Pending, Additional Notes, word for word),
 * the submission dates and the task completion details, not only percentages. The reports come from the same list and detail calls as the screen, so the database
 * still decides which reports the caller may read (a Team Lead reads their team, the Department Head the department).
 */
export type ReportPdfKind = 'EMPLOYEE' | 'TEAM_LEAD' | 'TEAM';
export interface ReportPdfSelection { view: AiStudioReportsFilter['view']; authorId?: string; leadId?: string; from?: string; to?: string; projectId?: string }
export interface ReportPdfInput { kind: ReportPdfKind; title: string; periodLabel: string; reports: AiStudioReportDetail[]; teamName: string | null; leadName: string | null }

const PAGE = 100;
const MAX_REPORTS = 600;
const KIND_TITLE: Record<ReportPdfKind, string> = { EMPLOYEE: 'Individual Employee Report', TEAM_LEAD: "Team Lead's Individual Report", TEAM: 'Complete Team Report' };

/** Every submitted report of the selection (drafts never reach these lists), all pages, newest last; one report never appears twice. */
export async function loadReportsForPdf(sel: ReportPdfSelection): Promise<AiStudioReportDetail[]> {
  const seen = new Map<string, AiStudioReportSummary>();
  for (let page = 1; page <= 50; page++) {
    const r = await aiStudioApi.reports({ view: sel.view, authorId: sel.authorId, leadId: sel.leadId, projectId: sel.projectId, from: sel.from, to: sel.to, page, pageSize: PAGE });
    for (const x of r.items) if (x.status !== 'DRAFT') seen.set(x.id, x);
    if (page * PAGE >= r.total || r.items.length === 0) break;
    if (seen.size > MAX_REPORTS) throw new Error(`More than ${MAX_REPORTS} reports match. Choose a shorter period.`);
  }
  const list = [...seen.values()].sort((a, b) => a.authorName.localeCompare(b.authorName) || a.reportDate.localeCompare(b.reportDate));
  // the detail carries the written text; read a few at a time
  const out: AiStudioReportDetail[] = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await aiStudioApi.report(list[k].id); } }));
  return out;
}

// pdf-lib's standard fonts know Latin-1 only
const safe = (s: string | null | undefined) =>
  (s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/•/g, '-').replace(/…/g, '...').replace(/₹/g, 'Rs.')
    .replace(/\t/g, '    ').replace(/\r/g, '').replace(/[^\x20-\x7E\xA1-\xFF\n]/g, '');
const longDay = (ymd: string) => new Date(`${ymd.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const stamp = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST' : 'not recorded');

export const periodLabelOf = (from?: string, to?: string): string =>
  from && to ? (from === to ? longDay(from) : `${longDay(from)} to ${longDay(to)}`) : from ? `From ${longDay(from)}` : to ? `Up to ${longDay(to)}` : 'All submitted reports';

export async function buildReportsPdf(input: ReportPdfInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 48, BOTTOM = M + 24;
  const ink = rgb(0.1, 0.12, 0.16), muted = rgb(0.38, 0.42, 0.48), brand = rgb(0.11, 0.3, 0.75), line = rgb(0.82, 0.85, 0.9);
  let page = doc.addPage([W, H]);
  let y = H - M;
  const wrap = (text: string, font: typeof regular, size: number, width: number) => {
    const out: string[] = [];
    for (const para of safe(text).split('\n')) {
      let cur = '';
      for (const word of para.split(/ +/).filter(Boolean)) {
        const next = cur ? `${cur} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) { cur = next; continue; }
        if (cur) out.push(cur);
        let w = word;
        while (font.widthOfTextAtSize(w, size) > width) {
          let k = w.length - 1;
          while (k > 1 && font.widthOfTextAtSize(w.slice(0, k), size) > width) k--;
          out.push(w.slice(0, k)); w = w.slice(k);
        }
        cur = w;
      }
      out.push(cur);
    }
    return out;
  };
  const ensure = (h: number) => { if (y - h < BOTTOM) { page = doc.addPage([W, H]); y = H - M; } };
  const write = (text: string, o: { font?: typeof regular; size?: number; gap?: number; indent?: number; color?: ReturnType<typeof rgb> } = {}) => {
    const font = o.font ?? regular, size = o.size ?? 10, indent = o.indent ?? 0;
    for (const l of wrap(text, font, size, W - 2 * M - indent)) {
      ensure(size + 3);
      page.drawText(l, { x: M + indent, y: y - size, size, font, color: o.color ?? ink });
      y -= size + 3;
    }
    y -= o.gap ?? 4;
  };
  const rule = () => { ensure(8); page.drawLine({ start: { x: M, y: y - 2 }, end: { x: W - M, y: y - 2 }, thickness: 0.8, color: line }); y -= 10; };

  const { reports } = input;
  write('AMUWA CORPORATION', { font: bold, size: 18, gap: 2, color: brand });
  write(`AI STUDIO - ${input.title.toUpperCase()}`, { font: bold, size: 13, gap: 8 });
  if (input.teamName) write(`Team: ${input.teamName}`, { gap: 1 });
  if (input.leadName) write(`Team Lead: ${input.leadName}`, { gap: 1 });
  write(`Reporting period: ${input.periodLabel}`, { gap: 1 });
  write(`Reports included: ${reports.length}`, { gap: 1 });
  write(`Generated on: ${longDay(new Date().toISOString())}`, { gap: 8 });

  if (!reports.length) write('No submitted report was found for this selection and period.', { color: muted });

  // one block per person, their reports oldest first
  const byPerson = new Map<string, AiStudioReportDetail[]>();
  for (const r of reports) byPerson.set(r.authorId, [...(byPerson.get(r.authorId) ?? []), r]);
  for (const list of byPerson.values()) {
    list.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
    const first = list[0];
    ensure(90);
    rule();
    write(`Employee Name: ${first.authorName}`, { font: bold, size: 12, gap: 1 });
    write(`Designation: ${first.authorDesignation || (first.authorRole === 'LEAD' ? 'Team Lead' : 'Team Member')}   |   Team: ${first.teamName ?? input.teamName ?? 'Not recorded'}   |   Team Lead: ${first.authorRole === 'LEAD' ? 'Not applicable (Team Lead)' : first.leadName ?? 'Not assigned'}`, { size: 9.5, gap: 1, color: muted });
    write(`Reports in this period: ${list.length}`, { size: 9.5, gap: 6, color: muted });
    for (const r of list) {
      ensure(70);
      write(`Report date: ${longDay(r.reportDate)}`, { font: bold, size: 11, gap: 1, color: brand });
      write(`Submitted: ${stamp(r.submittedAt)}   |   Status: ${AI_STUDIO_REPORT_STATUS_LABELS[r.status] ?? r.status}`, { size: 8.5, gap: 4, color: muted });
      const field = (label: string, text: string | null | undefined, always: boolean) => {
        if (!always && !text?.trim()) return;
        ensure(28);
        write(label, { font: bold, size: 10, gap: 1, indent: 8 });
        write(text?.trim() ? text : 'Not provided.', { size: 10, gap: 5, indent: 8, color: text?.trim() ? ink : muted });
      };
      field('Work Completed', r.workCompleted, true);
      field('Work Pending', r.pendingWork, true);
      field('Progress Update', r.workDescription, false);
      field('Additional Notes', r.remarks, true);
      // an older report may carry these; shown only when written
      field('Challenges / Blockers', r.blockers, false);
      field('Work In Progress', r.workInProgress, false);
      // 20270620000100: the deadline, progress and status of the submission, and HR's reviews (sent only to the author and HR)
      const submitted = r.reportTasks ?? [];
      if (submitted.length) {
        ensure(28);
        write('Assigned tasks', { font: bold, size: 10, gap: 1, indent: 8 });
        const day = indiaDay(r.submittedAt ?? `${r.reportDate}T12:00:00Z`);
        for (const t of submitted) write(`- ${t.title}: ${t.dueDate ? `deadline ${longDay(t.dueDate)}, ` : ''}${deadlineStatus(t, day).toLowerCase()}`, { size: 9.5, gap: 1, indent: 14 });
        y -= 4;
      }
      for (const v of r.hrReviews ?? []) field(`HR review by ${v.reviewerName}, ${stamp(v.createdAt)}`, v.note, true);
      const tasks = r.reportTasks ? [] : r.work ?? [];
      if (tasks.length) {
        ensure(28);
        write('Task completion details', { font: bold, size: 10, gap: 1, indent: 8 });
        for (const t of tasks) {
          const state = t.status === 'COMPLETED' || t.completedAt ? 'Completed' : t.noUpdate ? 'No update on this day' : 'In progress';
          write(`- ${t.title}${t.projectName ? ` (${t.projectName})` : ''}: ${state}${t.dueDate ? `, due ${longDay(t.dueDate)}` : ''}`, { size: 9.5, gap: 1, indent: 14 });
        }
        y -= 4;
      }
      y -= 4;
    }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    p.drawLine({ start: { x: M, y: M }, end: { x: W - M, y: M }, thickness: 0.5, color: line });
    p.drawText(safe(`Amuwa Corporation - AI Studio - ${input.title}`), { x: M, y: M - 14, size: 8, font: regular, color: muted });
    p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, 8), y: M - 14, size: 8, font: regular, color: muted });
  });
  return doc.save();
}

/** `selections` are read and merged (a Team Lead's complete team is their members' reports and their own). */
export async function downloadReportsPdf(kind: ReportPdfKind, selections: ReportPdfSelection[], period: { from?: string; to?: string }, meta: { teamName: string | null; leadName: string | null; fileHint: string }): Promise<number> {
  const merged = new Map<string, AiStudioReportDetail>();
  for (const sel of selections) for (const r of await loadReportsForPdf(sel)) merged.set(r.id, r);
  let reports = [...merged.values()];
  // the Team Lead's own reports only (the team filter also returns their members')
  if (kind === 'TEAM_LEAD') { const lead = selections[0]?.authorId; if (lead) reports = reports.filter(r => r.authorId === lead); }
  const bytes = await buildReportsPdf({ kind, title: KIND_TITLE[kind], periodLabel: periodLabelOf(period.from, period.to), reports, teamName: meta.teamName ?? reports.find(r => r.teamName)?.teamName ?? null, leadName: meta.leadName });
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `AI-Studio-${KIND_TITLE[kind].replace(/[^A-Za-z]+/g, '-')}-${safe(meta.fileHint).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Reports'}-${period.from ?? 'all'}${period.to && period.to !== period.from ? `-to-${period.to}` : ''}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return reports.length;
}
