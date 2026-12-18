import type { EmployeeDailyReport, EmployeeDailyReports } from '../../../../shared/contracts';
import { workReportsApi } from '../../../lib/api/workReports';
import { formatClock, formatDay, OFFICE_TZ } from '../../../lib/officeTime';
import { summarize, type Person, type WorkTask, type WorkTaskData } from '../../../lib/workTasks';

/**
 * Task Reports > Download PDF: the task statistics on screen, followed by the complete written daily-report history (Work Completed, Work Pending,
 * Additional Note, word for word) of every Team Lead and Team Member, team by team. The reports come from the same database function as View Report
 * (employee_daily_reports), read page by page until there are no more, so the database still decides whose reports the caller may read.
 */

type Stats = ReturnType<typeof summarize>;
export interface TeamReportPdfInput {
  data: WorkTaskData;
  /** The tasks of the period on screen (for the counts) */
  tasks: WorkTask[];
  /** The period on screen: both left out = all time */
  from?: string;
  to?: string;
  periodLabel: string;
  overall: Stats;
}

interface PersonReports { person: Person; info: EmployeeDailyReports['employee'] | null; reports: EmployeeDailyReport[]; stats: Stats; error: string | null }

const PAGE = 100;

/** Every report of one person in the period, all pages; one report never appears twice. */
async function allReports(id: string, from?: string, to?: string): Promise<{ info: EmployeeDailyReports['employee']; reports: EmployeeDailyReport[] }> {
  const seen = new Map<string, EmployeeDailyReport>();
  let info: EmployeeDailyReports['employee'] | null = null;
  for (let offset = 0; offset <= 100000; offset += PAGE) {
    const r = await workReportsApi.employeeDaily(id, { from, to, limit: PAGE, offset });
    info = r.employee;
    for (const x of r.reports) if (!seen.has(x.id)) seen.set(x.id, x);
    if (!r.hasMore || r.reports.length === 0) break;
  }
  // oldest first: the history reads from the first submission to today
  const reports = [...seen.values()].sort((a, b) => a.reportDate.localeCompare(b.reportDate) || (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''));
  return { info: info!, reports };
}

/** Runs the loaders a few at a time: the department's people at once would be one burst of requests. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// pdf-lib's standard fonts know Latin-1 only
const safe = (s: string | null | undefined) =>
  (s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/•/g, '-').replace(/…/g, '...').replace(/₹/g, 'Rs.')
    .replace(/\t/g, '    ').replace(/\r/g, '').replace(/[^\x20-\x7E\xA1-\xFF\n]/g, '');

const longDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const roleLabel = (p: Person, info: EmployeeDailyReports['employee'] | null) =>
  info?.designation || p.position || (p.role === 'TEAM_HEAD' ? 'Team Lead' : 'Team Member');

export async function downloadTeamReportPdf(input: TeamReportPdfInput): Promise<void> {
  const { data, tasks, from, to, periodLabel, overall } = input;
  const statsOf = (id: string) => summarize(tasks.filter(t => t.assigneeId === id));
  const head = data.people.find(p => p.role === 'DEPARTMENT_HEAD') ?? null;
  const staff = data.people.filter(p => (p.role === 'TEAM_HEAD' || p.role === 'TEAM_MEMBER') && (!head?.departmentId || p.departmentId === head.departmentId));
  // also anyone on the tasks of the period who is not in the department list (kept, never dropped)
  for (const t of tasks) if (!staff.some(p => p.id === t.assigneeId)) {
    const p = data.directory.find(d => d.id === t.assigneeId);
    if (p && (p.role === 'TEAM_HEAD' || p.role === 'TEAM_MEMBER')) staff.push(p);
  }

  const loaded: PersonReports[] = await pool(staff, 4, async person => {
    try { const r = await allReports(person.id, from, to); return { person, info: r.info, reports: r.reports, stats: statsOf(person.id), error: null }; }
    catch (e) { return { person, info: null, reports: [], stats: statsOf(person.id), error: e instanceof Error ? e.message : 'Could not be read.' }; }
  });

  // the hierarchy as the database has it: a team, its Team Lead(s), then its members
  const teamName = (id: string | null) => (id ? data.teams.find(t => t.id === id)?.name ?? loaded.find(l => l.person.teamId === id)?.info?.team ?? 'Team' : 'No team');
  const teamIds = [...new Set(loaded.map(l => l.person.teamId))];
  const groups = teamIds.map(id => {
    const ofTeam = loaded.filter(l => l.person.teamId === id).sort((a, b) => a.person.fullName.localeCompare(b.person.fullName));
    const leads = ofTeam.filter(l => l.person.role === 'TEAM_HEAD');
    const members = ofTeam.filter(l => l.person.role !== 'TEAM_HEAD');
    return { id, name: teamName(id), leads, members };
  }).sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : (a.leads[0]?.person.fullName ?? a.name).localeCompare(b.leads[0]?.person.fullName ?? b.name)));

  const allDays = loaded.flatMap(l => l.reports.map(r => r.reportDate)).sort();
  const department = loaded.find(l => l.info?.department)?.info?.department ?? 'Department';
  const nowIso = new Date().toISOString();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: OFFICE_TZ });
  const periodText = from || to
    ? `${longDay(from ?? allDays[0] ?? today)} to ${longDay(to ?? today)} (${periodLabel})`
    : allDays.length ? `${longDay(allDays[0])} (first submission) to ${longDay(today)} (All time)` : `All time, up to ${longDay(today)}`;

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
        // a single word wider than the line is cut into pieces, never drawn past the margin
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
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const ensure = (h: number) => { if (y - h < BOTTOM) newPage(); };
  const write = (text: string, o: { font?: typeof regular; size?: number; gap?: number; indent?: number; color?: ReturnType<typeof rgb> } = {}) => {
    const font = o.font ?? regular, size = o.size ?? 10, indent = o.indent ?? 0;
    for (const l of wrap(text, font, size, W - 2 * M - indent)) {
      ensure(size + 3);
      page.drawText(l, { x: M + indent, y: y - size, size, font, color: o.color ?? ink });
      y -= size + 3;
    }
    y -= o.gap ?? 4;
  };
  const rule = (color = line, thickness = 0.8) => { ensure(8); page.drawLine({ start: { x: M, y: y - 2 }, end: { x: W - M, y: y - 2 }, thickness, color }); y -= 10; };
  const band = (text: string, size: number) => {
    ensure(size + 16);
    page.drawRectangle({ x: M, y: y - size - 10, width: W - 2 * M, height: size + 12, color: brand });
    page.drawText(safe(text).slice(0, 90), { x: M + 8, y: y - size - 4, size, font: bold, color: rgb(1, 1, 1) });
    y -= size + 18;
  };
  const statsLine = (s: Stats) => `Task completion: ${s.pct}%   Assigned: ${s.total}   Completed: ${s.completed}   Pending: ${s.open}   Not completed: ${s.notCompleted}   Overdue: ${s.overdue}`;

  // Cover and summary (the statistics the screen shows)
  write('AMUWA CORPORATION', { font: bold, size: 18, gap: 2, color: brand });
  write(`${department.toUpperCase()} - DETAILED WORK REPORT`, { font: bold, size: 13, gap: 8 });
  write(`Department Head: ${head?.fullName ?? 'Not recorded'}`, { size: 10, gap: 1 });
  write(`Reporting Period: ${periodText}`, { size: 10, gap: 1 });
  write(`Generated On: ${longDay(today)}, ${formatClock(nowIso)}`, { size: 10, gap: 8 });
  rule(brand, 1.2);
  write('Task summary', { font: bold, size: 12, gap: 2 });
  write(statsLine(overall), { size: 10, gap: 6 });
  for (const g of groups) for (const l of [...g.leads, ...g.members]) {
    write(`${l.person.fullName} (${l.person.role === 'TEAM_HEAD' ? 'Team Lead' : 'Team Member'}, ${g.name}): ${l.stats.pct}% - ${l.stats.completed}/${l.stats.total} completed, ${l.stats.open} pending, ${l.stats.overdue} overdue, ${l.reports.length} daily report(s)`, { size: 9, gap: 1, color: muted });
  }
  y -= 6;

  const personBlock = (l: PersonReports, teamLabel: string, leadName: string) => {
    ensure(70);
    rule();
    write(`Employee Name: ${l.info?.name ?? l.person.fullName}`, { font: bold, size: 12, gap: 1 });
    write(`Designation: ${roleLabel(l.person, l.info)}   |   Team: ${teamLabel}   |   Reporting Team Lead: ${leadName}`, { size: 9.5, gap: 1, color: muted });
    write(statsLine(l.stats), { size: 9.5, gap: 1, color: muted });
    write(`Daily reports submitted in this period: ${l.reports.length}`, { size: 9.5, gap: 6, color: muted });
    if (l.error) { write(`The daily reports could not be read: ${l.error}`, { size: 10, color: rgb(0.75, 0.1, 0.1) }); return; }
    if (!l.reports.length) { write('No daily report submitted in this period.', { size: 10, color: muted, gap: 8 }); return; }
    for (const r of l.reports) {
      ensure(60);
      write(`Date - ${longDay(r.reportDate)}`, { font: bold, size: 11, gap: 1, color: brand });
      const meta = [`Submitted ${r.submittedAt ? `${formatDay(new Date(r.submittedAt).toLocaleDateString('en-CA', { timeZone: OFFICE_TZ }))} ${formatClock(r.submittedAt)}` : 'time not recorded'}`];
      if (r.lastEditedAt) meta.push(`edited ${formatClock(r.lastEditedAt)} (latest text)`);
      if (r.assignedTaskCount === 0) meta.push('written without an assigned task');
      if (r.status === 'REVISION_REQUIRED') meta.push('sent back for correction');
      if (r.status === 'REJECTED') meta.push('not accepted');
      write(meta.join(' | '), { size: 8.5, gap: 4, color: muted });
      const field = (label: string, text: string | null, always: boolean) => {
        if (!always && !text?.trim()) return;
        ensure(28);
        write(label, { font: bold, size: 10, gap: 1, indent: 8 });
        write(text?.trim() ? text : 'Not provided.', { size: 10, gap: 5, indent: 8, color: text?.trim() ? ink : muted });
      };
      field('Work Completed', r.workCompleted, true);
      field('Work Pending', r.workPending, true);
      field('Additional Notes', r.additionalNote, false);
      y -= 4;
    }
  };

  for (const g of groups) {
    const leadNames = g.leads.map(l => l.person.fullName).join(', ') || 'Not assigned';
    newPage();
    band(g.id === null ? 'Without a team' : `Team Lead: ${leadNames}  -  ${g.name}`, 12);
    for (const l of g.leads) personBlock(l, g.name, 'Department Head' + (head ? ` (${head.fullName})` : ''));
    if (g.members.length) { y -= 4; write(`Team Members of ${g.name}`, { font: bold, size: 11.5, gap: 4 }); }
    for (const l of g.members) personBlock(l, g.name, leadNames);
  }
  if (!groups.length) write('There are no Team Leads or Team Members in this department.', { size: 10, color: muted });

  // page numbers on every page
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    p.drawLine({ start: { x: M, y: M }, end: { x: W - M, y: M }, thickness: 0.5, color: line });
    p.drawText(safe(`Amuwa Corporation - ${department} - Detailed Work Report`), { x: M, y: M - 14, size: 8, font: regular, color: muted });
    p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, 8), y: M - 14, size: 8, font: regular, color: muted });
  });

  const bytes = await doc.save();
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safe(department).replace(/[^A-Za-z0-9]+/g, '-')}-Detailed-Work-Report-${today}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
