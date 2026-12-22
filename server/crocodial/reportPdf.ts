import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import type { CrocHrEmployeeActivity, CrocHrEmployeeByDay, CrocReport, CrocReportPerson, CrocReportSection, CrocReportTotals } from '../../shared/contracts.js';
import { CROC_CALL_TYPE, crocCallStatus } from '../../shared/crocodialCallLabels.js';
import { supportFigures, SUPPORT_FIGURES_NOTE } from '../../shared/crocodialSupport.js';
import { INVOICE_IMAGES } from '../invoices/assets.js';
import { pdfSafe, wrapText } from '../reports/weeklyPdf.js';

/**
 * The PDF of a Crocodial activity report (migration 20270502000100). Everything printed comes from the CrocReport the database built (the same
 * object the screen shows), so the PDF, the screen and the saved copy cannot disagree. Nothing is calculated here except formatting: no figure is
 * summed, averaged or invented (the one derived value, average talk time, is total talk time / connected calls, printed only when both exist).
 *
 * Layout: A4 landscape, the Amuwa Corporation logo and a header on every page, "Page n of N" and who generated the report in the footer. Each
 * department and side (Sales / Support) starts on its own page with its own summary: they are never added together. The employee table repeats
 * its header on every page, never splits a row, and right-aligns its numbers.
 */
export const A4: [number, number] = [841.89, 595.28];
export const M = 36;
export const W = A4[0] - 2 * M;
const TOP = A4[1] - 74;
const BOTTOM = 46;
export const INK = rgb(0.09, 0.11, 0.16), GREY = rgb(0.38, 0.42, 0.48), LINE = rgb(0.86, 0.88, 0.91), BAND = rgb(0.95, 0.96, 0.98);
export const BRAND = rgb(0.13, 0.25, 0.62), AMBER = rgb(0.65, 0.42, 0.02), RED = rgb(0.72, 0.11, 0.11), GREEN = rgb(0.02, 0.47, 0.34);
export const AMBER_BG = rgb(1, 0.97, 0.9);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');
/** "03 Dec 2026" from a YYYY-MM-DD day (a calendar day: no time zone applies). */
export const crocDayText = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${pad2(d)} ${MONTHS[m - 1]} ${y}`; };
/** An instant in India (the business time zone): "03 Dec 2026, 14:05 IST". */
export const crocIstText = (iso: string | null | undefined): string => {
  if (!iso) return 'Not available';
  const t = new Date(new Date(iso).getTime() + 330 * 60_000);
  return `${crocDayText(t.toISOString())}, ${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())} IST`;
};
/** Talk time as hours, minutes and seconds ("1h 25m 30s"); exact, never rounded to a decimal. */
export const crocDuration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}h ${pad2(m)}m ${pad2(r)}s` : m > 0 ? `${m}m ${pad2(r)}s` : `${r}s`;
};
const pct = (v: number | null | undefined) => (v === null || v === undefined ? 'N/A' : `${v.toFixed(1)}%`);
const DIVISION = { SALES: 'Sales', SUPPORT: 'Support' } as const;
/** The Operations Head is shown as "CEO" in this CRM (shared/roleNames.ts); both names are printed so nobody has to guess. */
const role = (d: string) => (d === 'Operations Head' ? 'Operations Head (CEO)' : d);
/** The Sales job role (20270602000100): what a Sales person is reported as, apart from the hierarchy designation. */
const JOB_ROLE = { TELECALLER: 'Telecaller', BUSINESS_ASSOCIATE: 'Business Associate', SALES_EXECUTIVE: 'Sales Executive' } as const;
const DESIGNATION_FILTER = { DEPARTMENT_HEAD: 'Department Head', TEAM_HEAD: 'Team Lead', TEAM_MEMBER: 'Team Member' } as const;

export class Writer {
  page!: PDFPage;
  y = TOP;
  readonly pages: PDFPage[] = [];
  sub = '';
  /** the small title under the company name in every page header (other reports reuse this writer) */
  title = 'Crocodial Activity Report';
  constructor(readonly doc: PDFDocument, readonly regular: PDFFont, readonly bold: PDFFont, readonly italic: PDFFont, readonly logo: PDFImage) {}

  /** A new page; its header carries the department and side it belongs to. */
  newPage(sub = this.sub) {
    this.sub = sub;
    this.page = this.doc.addPage(A4);
    this.pages.push(this.page);
    const p = this.page, h = 30, w = (this.logo.width / this.logo.height) * h;
    p.drawImage(this.logo, { x: M, y: A4[1] - M - h + 4, width: w, height: h });
    p.drawText('Amuwa Corporation', { x: M + w + 10, y: A4[1] - M - 8, size: 14, font: this.bold, color: BRAND });
    p.drawText(this.title, { x: M + w + 10, y: A4[1] - M - 22, size: 9.5, font: this.regular, color: GREY });
    const sub2 = pdfSafe(sub);
    p.drawText(sub2, { x: A4[0] - M - this.bold.widthOfTextAtSize(sub2, 10), y: A4[1] - M - 8, size: 10, font: this.bold, color: INK });
    p.drawLine({ start: { x: M, y: A4[1] - M - 32 }, end: { x: A4[0] - M, y: A4[1] - M - 32 }, thickness: 1, color: LINE });
    this.y = TOP;
  }
  ensure(h: number) { if (this.y - h < BOTTOM) this.newPage(); }
  gap(h: number) { this.y -= h; }
  text(s: string, o: { size?: number; font?: PDFFont; color?: RGB; x?: number; width?: number; lead?: number } = {}) {
    const size = o.size ?? 9.5, font = o.font ?? this.regular, x = o.x ?? M, lead = o.lead ?? size * 1.38;
    for (const line of wrapText(s, font, size, o.width ?? W - (x - M))) {
      this.ensure(lead);
      this.page.drawText(line, { x, y: this.y - size, size, font, color: o.color ?? INK });
      this.y -= lead;
    }
  }
  heading(s: string, size = 12) {
    this.ensure(size * 2.4 + 40);   // never the last line of a page
    this.gap(8);
    this.page.drawText(pdfSafe(s), { x: M, y: this.y - size, size, font: this.bold, color: INK });
    this.y -= size * 1.45;
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.8, color: LINE });
    this.gap(7);
  }
  /** A box of text on a tinted background (a notice). */
  notice(s: string, color: RGB, bg: RGB) {
    const size = 9, lead = size * 1.4, lines = wrapText(s, this.regular, size, W - 16), h = lines.length * lead + 10;
    this.ensure(h + 4);
    this.page.drawRectangle({ x: M, y: this.y - h, width: W, height: h, color: bg, borderColor: color, borderWidth: 0.6 });
    lines.forEach((l, i) => this.page.drawText(l, { x: M + 8, y: this.y - 5 - size - i * lead, size, font: this.regular, color }));
    this.y -= h + 5;
  }
  /** Label / value pairs in two columns. */
  facts(pairs: [string, string][]) {
    const colW = W / 2, size = 9.5, lead = size * 1.45, lw = 142;
    for (let i = 0; i < pairs.length; i += 2) {
      const row = pairs.slice(i, i + 2).map(([l, v]) => ({ l, lines: wrapText(v || '-', this.regular, size, colW - lw - 12) }));
      const rows = Math.max(...row.map(r => r.lines.length));
      this.ensure(rows * lead);
      row.forEach((r, c) => {
        const x = M + c * colW;
        this.page.drawText(pdfSafe(r.l), { x, y: this.y - size, size, font: this.bold, color: GREY });
        r.lines.forEach((line, j) => this.page.drawText(line, { x: x + lw, y: this.y - size - j * lead, size, font: this.regular, color: INK }));
      });
      this.y -= rows * lead;
    }
  }
  /** A row of figure cards: a label over a big value. */
  cards(items: { label: string; value: string; hint?: string; color?: RGB }[]) {
    const gap = 8, n = items.length, cw = (W - gap * (n - 1)) / n, h = 46;
    this.ensure(h + 6);
    items.forEach((it, i) => {
      const x = M + i * (cw + gap);
      this.page.drawRectangle({ x, y: this.y - h, width: cw, height: h, color: BAND, borderColor: LINE, borderWidth: 0.6 });
      this.page.drawText(pdfSafe(it.label), { x: x + 7, y: this.y - 14, size: 7.5, font: this.bold, color: GREY });
      this.page.drawText(pdfSafe(it.value), { x: x + 7, y: this.y - 32, size: 15, font: this.bold, color: it.color ?? INK });
      if (it.hint) this.page.drawText(pdfSafe(it.hint), { x: x + 7, y: this.y - 42, size: 7, font: this.regular, color: GREY });
    });
    this.y -= h + 6;
  }
  /**
   * A table with a header repeated on every page. Cells wrap; a row never splits across pages. `align` per column; a row may carry one
   * `span` (a message across the columns from `from` to the end, used for "not available") and may be bold (a total).
   */
  table(cols: { label: string; width: number; align?: 'l' | 'r' }[], rows: { cells: string[]; bold?: boolean; span?: { from: number; text: string }; band?: boolean; color?: RGB; sub?: (string | undefined)[] }[]) {
    const size = 8.3, lead = size * 1.32, padX = 4, padY = 4;
    const xs: number[] = []; cols.reduce((x, c) => { xs.push(x); return x + c.width; }, M);
    const drawHeader = () => {
      const lines = cols.map(c => wrapText(c.label, this.bold, size, c.width - 2 * padX)), h = Math.max(...lines.map(l => l.length)) * lead + 2 * padY;
      this.ensure(h + 30);
      this.page.drawRectangle({ x: M, y: this.y - h, width: W, height: h, color: BRAND });
      lines.forEach((ls, i) => ls.forEach((line, j) => {
        const tw = this.bold.widthOfTextAtSize(line, size);
        this.page.drawText(line, { x: cols[i].align === 'r' ? xs[i] + cols[i].width - padX - tw : xs[i] + padX, y: this.y - padY - size - j * lead, size, font: this.bold, color: rgb(1, 1, 1) });
      }));
      this.y -= h;
    };
    drawHeader();
    rows.forEach((r, idx) => {
      const font = r.bold ? this.bold : this.regular;
      const spanFrom = r.span?.from ?? cols.length;
      const wrapped = cols.map((c, i) => (i < spanFrom ? wrapText(r.cells[i] ?? '', font, size, c.width - 2 * padX) : []));
      const spanW = r.span ? cols.slice(spanFrom).reduce((s, c) => s + c.width, 0) - 2 * padX : 0;
      const spanLines = r.span ? wrapText(r.span.text, this.italic, size, spanW) : [];
      const subLines = cols.map((c, i) => (r.sub?.[i] ? wrapText(r.sub[i]!, this.regular, size - 1, c.width - 2 * padX) : []));
      const h = Math.max(1, ...wrapped.map((l, i) => l.length + subLines[i].length), spanLines.length) * lead + 2 * padY;
      if (this.y - h < BOTTOM) { this.newPage(); drawHeader(); }
      if (r.band || (idx % 2 === 1 && !r.bold)) this.page.drawRectangle({ x: M, y: this.y - h, width: W, height: h, color: r.bold ? BAND : rgb(0.985, 0.988, 0.994) });
      wrapped.forEach((ls, i) => {
        ls.forEach((line, j) => {
          const tw = font.widthOfTextAtSize(line, size);
          this.page.drawText(line, { x: cols[i].align === 'r' ? xs[i] + cols[i].width - padX - tw : xs[i] + padX, y: this.y - padY - size - j * lead, size, font, color: r.color ?? INK });
        });
        subLines[i].forEach((line, j) => this.page.drawText(line, { x: xs[i] + padX, y: this.y - padY - size - (ls.length + j) * lead, size: size - 1, font: this.regular, color: GREY }));
      });
      spanLines.forEach((line, j) => this.page.drawText(line, { x: xs[spanFrom] + padX, y: this.y - padY - size - j * lead, size, font: this.italic, color: AMBER }));
      this.y -= h;
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: r.bold ? 0.9 : 0.4, color: LINE });
    });
    this.gap(6);
  }
}

function cardsFor(t: CrocReportTotals) {
  return {
    calls: [
      { label: 'TOTAL OUTGOING CALLS', value: String(t.made) },
      { label: 'CONNECTED CALLS', value: String(t.connected), color: GREEN },
      { label: 'NOT CONNECTED', value: String(t.notConnected), color: t.notConnected ? RED : INK },
      { label: 'CONNECTION %', value: pct(t.connectRate), hint: 'connected / outgoing' },
      { label: 'UNIQUE NUMBERS CALLED', value: String(t.uniqueNumbers), hint: 'each number once' },
      { label: 'TOTAL TALK TIME', value: crocDuration(t.talkSeconds), hint: 'connected outgoing calls' }
    ],
    followups: [
      { label: 'FOLLOW-UPS SCHEDULED', value: String(t.followupsScheduled), hint: 'due in the period' },
      { label: 'FOLLOW-UPS COMPLETED', value: String(t.followupsCompleted), color: GREEN },
      { label: 'FOLLOW-UPS PENDING', value: String(t.followupsPending), color: t.followupsPending ? AMBER : INK },
      { label: 'OVERDUE FOLLOW-UPS', value: String(t.followupsOverdue), color: t.followupsOverdue ? RED : INK, hint: 'as of the report date' },
      { label: 'AVG TALK / CALL', value: t.connected > 0 ? crocDuration(t.talkSeconds / t.connected) : 'N/A' },
      { label: 'INCOMING / MISSED CALLS', value: `${t.incoming} / ${t.missed}`, hint: 'not in the outgoing figures' }
    ]
  };
}

// ---- Support (20270603000100): the standard figures plus the Support parameters, from shared/crocodialSupport.ts (the screen reads the same list) ----
type Calls = NonNullable<CrocReportPerson['calls']>;
const totalsAsCalls = (t: CrocReportTotals): Calls => ({ ...t });
const totalsFollowups = (t: CrocReportTotals): CrocReportPerson['followups'] => ({ scheduled: t.followupsScheduled, completed: t.followupsCompleted, pending: t.followupsPending, overdue: t.followupsOverdue, completionRate: null });
/** Two rows of five cards: the ten Support figures. */
function supportCards(w: Writer, c: Calls, f: CrocReportPerson['followups']) {
  const items = supportFigures(c, f).map(x => ({ label: x.label.toUpperCase(), value: x.value, hint: x.hint, color: x.value === 'N/A' ? AMBER : INK }));
  w.cards(items.slice(0, 5));
  w.cards(items.slice(5));
}
/** The columns of a Support table: a first column, then the ten figures. */
function supportCols(first: { label: string; width: number }[]) {
  const fixed = first.reduce((n, x) => n + x.width, 0), each = (W - fixed) / 10;
  return [...first, ...supportFigures({ made: 0, connected: 0, notConnected: 0, unknownStatus: 0, connectRate: null, talkSeconds: 0, uniqueNumbers: 0, incoming: 0, missed: 0 }, null)
    .map(x => ({ label: x.label, width: each, align: 'r' as const }))];
}
const supportCells = (c: Calls, f: CrocReportPerson['followups']) => supportFigures(c, f).map(x => x.value);

const personRow = (p: CrocReportPerson, i: number) => {
  const c = p.calls, f = p.followups;
  const detail = p.roleDetail && p.roleDetail !== p.designation ? ` / ${p.roleDetail}` : '';
  // Sales is listed by job role (Telecaller / Business Associate / Sales Executive), never by Department Head / Team Lead / Team Member
  const roleCell = p.division === 'SALES' && p.jobRole ? JOB_ROLE[p.jobRole] : `${role(p.designation)}${detail}`;
  const base = [String(i + 1), `${p.name}${p.available && p.stale ? ' *' : ''}`, roleCell];
  if (!p.available || !c) return { cells: base, span: { from: 3, text: 'Not available: Crocodial data has not been read for this employee yet (not counted in the totals).' }, sub: [undefined, p.teamName ?? undefined] };
  return {
    cells: [...base, String(c.made), String(c.connected), String(c.notConnected), pct(c.connectRate), String(c.uniqueNumbers), crocDuration(c.talkSeconds),
      f ? String(f.scheduled) : 'N/A', f ? String(f.completed) : 'N/A', f ? String(f.pending) : 'N/A'],
    sub: [undefined, p.teamName ?? undefined]
  };
};

function drawSection(w: Writer, r: CrocReport, s: CrocReportSection) {
  w.newPage(`${s.departmentName} - ${DIVISION[s.division]}`);
  w.text(`${s.departmentName}: ${DIVISION[s.division]} activity`, { size: 17, font: w.bold });
  w.gap(5);
  const f = r.filters;
  const filters = [f.designation ? `Designation: ${DESIGNATION_FILTER[f.designation]}` : null, f.jobRole ? `Job Role: ${JOB_ROLE[f.jobRole]}` : null, f.profileId && s.people.length === 1 ? `Employee: ${s.people[0].name}` : null]
    .filter(Boolean).join('; ');
  const shown = s.people.length, withData = shown - s.unavailable;
  w.facts([
    ['Department', s.departmentName],
    ['Division', DIVISION[s.division]],
    ['Reporting period', `${crocDayText(r.from)} to ${crocDayText(r.to)} (${r.timezone})`],
    ['Filters applied', filters || 'None (all employees)'],
    ['Employees in this report', `${shown}${s.unavailable ? ` (${withData} with data, ${s.unavailable} not available)` : ''}`],
    ['Last data synchronisation', s.lastSyncAt ? `${crocIstText(s.lastSyncAt)} (oldest of the employees)` : 'Not available (nothing synchronised yet)'],
    ['Report generated by', `${r.caller.name} (${role(r.caller.designationName)})`],
    ['Report generated on', crocIstText(r.generatedAt)]
  ]);
  w.gap(6);
  if (s.unavailable > 0) w.notice(`${s.unavailable} of ${shown} employee${shown === 1 ? '' : 's'} ${s.unavailable === 1 ? 'has' : 'have'} no synchronised Crocodial data yet. They are listed as "Not available", are never shown as zero and are not part of the totals below.`, AMBER, AMBER_BG);
  if (s.anyStale) w.notice('Some of this data is more than 24 hours old (marked * in the table). The figures show Crocodial as of its last synchronisation, not live.', AMBER, AMBER_BG);
  if (s.timezoneMixed) w.notice('The employees belong to Crocodial accounts with different time zones; each employee\'s days were counted in their own account\'s time zone.', AMBER, AMBER_BG);

  w.heading('Overall department activity summary');
  const c = cardsFor(s.totals);
  if (s.division === 'SUPPORT') {
    supportCards(w, totalsAsCalls(s.totals), totalsFollowups(s.totals));
  } else {
    w.cards(c.calls);
    w.cards(c.followups);
  }
  if (s.totals.unknownStatus > 0) w.text(`${s.totals.unknownStatus} outgoing call${s.totals.unknownStatus === 1 ? ' has' : 's have'} no connected / not-connected status in Crocodial: counted in total outgoing calls, in neither of the other two.`, { size: 8.5, color: GREY });

  w.heading('Employee-wise activity breakdown');
  const cols = [
    { label: '#', width: 22 }, { label: 'Employee', width: 150 }, { label: s.division === 'SALES' ? 'Job Role' : 'Designation', width: 112 },
    { label: 'Outgoing calls', width: 54, align: 'r' as const }, { label: 'Connected', width: 56, align: 'r' as const }, { label: 'Not connected', width: 58, align: 'r' as const },
    { label: 'Connection %', width: 66, align: 'r' as const }, { label: 'Unique numbers', width: 58, align: 'r' as const }, { label: 'Talk time', width: 72, align: 'r' as const },
    { label: 'Follow-ups scheduled', width: 58, align: 'r' as const }, { label: 'Follow-ups completed', width: 58, align: 'r' as const }, { label: 'Follow-ups pending', width: 56, align: 'r' as const }
  ];
  // the columns fill the page exactly
  const scale = W / cols.reduce((n, x) => n + x.width, 0);
  cols.forEach(x => { x.width *= scale; });
  const rows: Parameters<Writer['table']>[1] = s.people.map((p, i) => personRow(p, i));
  const t = s.totals;
  rows.push({
    cells: ['', `Department total (${DIVISION[s.division]})`, `${withData} employee${withData === 1 ? '' : 's'} with data`, String(t.made), String(t.connected), String(t.notConnected), pct(t.connectRate),
      String(t.uniqueNumbers), crocDuration(t.talkSeconds), String(t.followupsScheduled), String(t.followupsCompleted), String(t.followupsPending)],
    bold: true
  });
  if (s.division === 'SUPPORT') {
    const first = [{ label: '#', width: 16 }, { label: 'Employee', width: 124 }, { label: 'Designation', width: 62 }];
    const srows: Parameters<Writer['table']>[1] = s.people.map((p, i) => {
      const base = [String(i + 1), `${p.name}${p.available && p.stale ? ' *' : ''}`, role(p.designation)];
      return !p.available || !p.calls
        ? { cells: base, span: { from: 3, text: 'Not available: Crocodial data has not been read for this employee yet (not counted in the totals).' }, sub: [undefined, p.teamName ?? undefined] }
        : { cells: [...base, ...supportCells(p.calls, p.followups)], sub: [undefined, p.teamName ?? undefined] };
    });
    srows.push({ cells: ['', `Department total (${DIVISION[s.division]})`, `${withData} with data`, ...supportCells(totalsAsCalls(t), totalsFollowups(t))], bold: true });
    w.table(supportCols(first), srows);
  } else w.table(cols, rows);
  w.ensure(72);   // the heading and its notes stay together
  w.text('How to read this report', { size: 9, font: w.bold, color: GREY });
  for (const note of s.division === 'SUPPORT' ? [SUPPORT_FIGURES_NOTE.replace('Weekly totals are counted over the whole period, not added up from the days. ', 'In the total a customer or number two employees reached counts once. '),
    'Source: Crocodial (read-only), as last synchronised into the CRM. Sales and Support are reported separately and never added together.'] : [
    'Outgoing calls are the calls the employee made; connected / not connected are as Crocodial marked them. Connection % = connected / outgoing. Talk time is the duration of connected outgoing calls.',
    'Unique numbers counts each phone number once (last 10 digits); in the total a number two employees called counts once. Follow-ups are counted by scheduled date inside the period; overdue ones are not done and past their date when the report was generated.',
    'Source: Crocodial (read-only), as last synchronised into the CRM. Sales and Support are reported separately and never added together.'
  ]) w.text(note, { size: 8, color: GREY, lead: 11 });
}

/** The footer of every page, with the page count now that it is known. */
export function addFooters(pages: PDFPage[], regular: PDFFont, bold: PDFFont, text: string) {
  const stamp = pdfSafe(text);
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 34 }, end: { x: A4[0] - M, y: 34 }, thickness: 0.6, color: LINE });
    p.drawText(stamp, { x: M, y: 22, size: 7.5, font: regular, color: GREY });
    const pn = `Page ${i + 1} of ${pages.length}`;
    p.drawText(pn, { x: A4[0] - M - regular.widthOfTextAtSize(pn, 8), y: 22, size: 8, font: bold, color: GREY });
  });
}

/** The PDF of the given report: one department / side per section, each starting on its own page. */
export async function renderCrocodialReportPdf(r: CrocReport): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const when = new Date(r.generatedAt);
  doc.setTitle(`Crocodial Activity Report - ${crocDayText(r.from)} to ${crocDayText(r.to)}`);
  doc.setAuthor('Amuwa Corporation');
  doc.setCreator('Amuwa AI CRM');
  doc.setSubject('Crocodial activity (read-only source)');
  doc.setCreationDate(when);
  doc.setModificationDate(when);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  // a copy: a small Buffer lives in a shared pool and pdf-lib reads `.buffer` from offset 0
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64')));
  const w = new Writer(doc, regular, bold, italic, logo);

  if (r.sections.length === 0) {
    w.newPage('No data');
    w.text('Crocodial Activity Report', { size: 17, font: bold });
    w.gap(6);
    w.text(`Reporting period: ${crocDayText(r.from)} to ${crocDayText(r.to)} (${r.timezone})`);
    w.gap(6);
    w.notice('There is no Crocodial activity to report for this selection: no connected employee matched the department, division, designation and employee filters.', AMBER, AMBER_BG);
  } else {
    if (r.sections.length > 1) {
      // an overview of the sections, each with its own figures (no combined total across departments or divisions)
      w.newPage('Overview');
      w.text('Crocodial Activity Report', { size: 17, font: bold });
      w.gap(5);
      w.facts([
        ['Reporting period', `${crocDayText(r.from)} to ${crocDayText(r.to)} (${r.timezone})`],
        ['Report generated by', `${r.caller.name} (${role(r.caller.designationName)})`],
        ['Report generated on', crocIstText(r.generatedAt)],
        ['Sections', `${r.sections.length} (one per department and division)`]
      ]);
      w.gap(6);
      w.heading('Departments and divisions in this report');
      const oc = [{ label: 'Department', width: 190 }, { label: 'Division', width: 70 }, { label: 'Employees', width: 64, align: 'r' as const }, { label: 'Outgoing calls', width: 76, align: 'r' as const },
        { label: 'Connected', width: 68, align: 'r' as const }, { label: 'Connection %', width: 74, align: 'r' as const }, { label: 'Talk time', width: 84, align: 'r' as const }, { label: 'Last synchronisation', width: 160 }];
      const sc = W / oc.reduce((n, x) => n + x.width, 0);
      oc.forEach(x => { x.width *= sc; });
      w.table(oc, r.sections.map(s => ({ cells: [s.departmentName, DIVISION[s.division], String(s.people.length), String(s.totals.made), String(s.totals.connected), pct(s.totals.connectRate),
        crocDuration(s.totals.talkSeconds), s.lastSyncAt ? crocIstText(s.lastSyncAt) : 'Not available'] })));
      w.text('Each department and division is reported on its own page with its own totals. Sales and Support are never added together, and nothing is totalled across departments.', { size: 8.5, color: GREY });
    }
    r.sections.forEach(s => drawSection(w, r, s));
  }

  addFooters(w.pages, regular, bold, `Generated by ${r.caller.name} (${role(r.caller.designationName)}) on ${crocIstText(r.generatedAt)}  |  Source: Crocodial (read-only)  |  Confidential: for HR and management`);
  return doc.save();
}

/** "Crocodial-Activity-M-Pillar-Sales-2026-12-06-to-2026-12-12.pdf" (letters, digits and hyphens only). */
export function crocReportFileName(r: Pick<CrocReport, 'from' | 'to'>, s?: Pick<CrocReportSection, 'departmentName' | 'division'>): string {
  const slug = (x: string) => x.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'Report';
  return `Crocodial-Activity-${s ? `${slug(s.departmentName)}-${DIVISION[s.division]}-` : 'Report-'}${r.from}-to-${r.to}.pdf`;
}

// ---- One employee (HR's "Download PDF" against an employee, 20270503000100) ----------------------------------------------------------------------
/** The PDF of one employee: details, the figures of the period, every call listed (type, duration, status), and the follow-ups. */
export async function renderCrocodialEmployeePdf(d: CrocHrEmployeeActivity): Promise<Uint8Array> {
  const p = d.person;
  const doc = await PDFDocument.create();
  const when = new Date(d.generatedAt);
  doc.setTitle(`Crocodial Activity - ${pdfSafe(p.name)} - ${crocDayText(d.from)} to ${crocDayText(d.to)}`);
  doc.setAuthor('Amuwa Corporation');
  doc.setCreator('Amuwa AI CRM');
  doc.setSubject('Crocodial activity (read-only source)');
  doc.setCreationDate(when);
  doc.setModificationDate(when);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64')));
  const w = new Writer(doc, regular, bold, italic, logo);

  w.newPage(`${p.departmentName} - ${DIVISION[p.division]}`);
  w.text(`${p.name}: Crocodial activity`, { size: 17, font: bold });
  w.gap(5);
  const detail = p.roleDetail && p.roleDetail !== p.designation ? ` / ${p.roleDetail}` : '';
  w.facts([
    ['Employee', p.name],
    ...(p.jobRole ? [['Job Role', JOB_ROLE[p.jobRole]] as [string, string]] : []),
    ['Designation', `${role(p.designation)}${detail}`],
    ['Department', p.departmentName],
    ['Division', DIVISION[p.division]],
    ['Team', p.teamName ?? '-'],
    ['Reporting period', `${crocDayText(d.from)} to ${crocDayText(d.to)} (${d.timezone})`],
    ['Last data synchronisation', p.lastSyncAt ? crocIstText(p.lastSyncAt) : 'Not available (nothing synchronised yet)'],
    ['Latest activity in the period', p.lastActivityAt ? crocIstText(p.lastActivityAt) : 'No calls in this period'],
    ['Report generated by', `${d.caller.name} (${role(d.caller.designationName)})`],
    ['Report generated on', crocIstText(d.generatedAt)]
  ]);
  w.gap(6);
  if (!p.available || !p.calls) {
    w.notice('Crocodial data has not been read for this employee yet, so there is no activity to show. Nothing is counted as zero.', AMBER, AMBER_BG);
  } else {
    if (p.stale) w.notice('This data is more than 24 hours old. The figures show Crocodial as of its last synchronisation, not live.', AMBER, AMBER_BG);
    const f = p.followups;
    const totals: CrocReportTotals = { ...p.calls, followupsScheduled: f?.scheduled ?? 0, followupsCompleted: f?.completed ?? 0, followupsPending: f?.pending ?? 0, followupsOverdue: f?.overdue ?? 0 };
    w.heading('Activity summary');
    const c = cardsFor(totals);
    if (p.division === 'SUPPORT') supportCards(w, p.calls, p.followups);
    else {
      w.cards(c.calls);
      w.cards(c.followups);
    }
    if (p.calls.unknownStatus > 0) w.text(`${p.calls.unknownStatus} outgoing call${p.calls.unknownStatus === 1 ? ' has' : 's have'} no connected / not-connected status in Crocodial: counted in total outgoing calls, in neither of the other two.`, { size: 8.5, color: GREY });

    w.heading(`Call activity (${d.calls.total} call${d.calls.total === 1 ? '' : 's'}, newest first)`);
    if (d.calls.total > d.calls.items.length) w.notice(`Showing the newest ${d.calls.items.length} of ${d.calls.total} calls in this period.`, AMBER, AMBER_BG);
    if (d.calls.items.length === 0) {
      w.text('No calls in this period.', { color: GREY });
    } else {
      const cols = [{ label: '#', width: 30 }, { label: 'Date and time (IST)', width: 130 }, { label: 'Type', width: 62 }, { label: 'Contact', width: 150 }, { label: 'Phone', width: 84 },
        { label: 'Lead status', width: 96 }, { label: 'Duration', width: 70, align: 'r' as const }, { label: 'Status', width: 90 }];
      const sc = W / cols.reduce((n, x) => n + x.width, 0);
      cols.forEach(x => { x.width *= sc; });
      w.table(cols, d.calls.items.map((x, i) => ({
        cells: [String(d.calls.offset + i + 1), crocIstText(x.callAt), CROC_CALL_TYPE[x.type] ?? x.type, x.contactName ?? '-', x.phone ?? '-', x.leadStatus ?? '-',
          x.durationSeconds === null ? '-' : crocDuration(x.durationSeconds), crocCallStatus(x)]
      })));
    }
    w.heading(`Follow-ups scheduled in this period (${d.followups.total})`);
    if (d.followups.items.length === 0) {
      w.text('No follow-ups were scheduled in this period.', { color: GREY });
    } else {
      const cols = [{ label: 'Scheduled for (IST)', width: 130 }, { label: 'Lead', width: 170 }, { label: 'Note', width: 350 }, { label: 'Status', width: 90 }];
      const sc = W / cols.reduce((n, x) => n + x.width, 0);
      cols.forEach(x => { x.width *= sc; });
      w.table(cols, d.followups.items.map(x => ({ cells: [crocIstText(x.scheduledAt), x.leadName ?? '-', x.note ?? '-', x.done ? 'Completed' : x.overdue ? 'Overdue' : 'Pending'] })));
      if (d.followups.total > d.followups.items.length) w.text(`Showing the newest ${d.followups.items.length} of ${d.followups.total} follow-ups.`, { size: 8.5, color: GREY });
    }
  }
  w.text('Source: Crocodial (read-only), as last synchronised into the CRM. Phone numbers show their last four digits only. Times are India time.', { size: 8, color: GREY, lead: 11 });
  addFooters(w.pages, regular, bold, `Generated by ${d.caller.name} (${role(d.caller.designationName)}) on ${crocIstText(d.generatedAt)}  |  Source: Crocodial (read-only)  |  Confidential: for HR and management`);
  return doc.save();
}

/** "Crocodial-Activity-Anita-Shah-2026-12-06-to-2026-12-12.pdf" ("Crocodial-Weekly-Activity-..." for the day-by-day report) */
export function crocEmployeeFileName(d: Pick<CrocHrEmployeeActivity, 'from' | 'to'> & { person: Pick<CrocReportPerson, 'name'> }, kind: 'Weekly' | '' = ''): string {
  const slug = d.person.name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'Employee';
  return `Crocodial-${kind ? `${kind}-` : ''}Activity-${slug}-${d.from}-to-${d.to}.pdf`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Friday, 18 December 2026" */
export const crocLongDay = (ymd: string): string => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${d} ${FULL_MONTHS[m - 1]} ${y}`;
};
/** The eight figures of one day (or of the whole period), in the order of the Crocodial Activity card. */
export function crocDayCards(c: NonNullable<CrocReportPerson['calls']>, f: CrocReportPerson['followups']) {
  return {
    first: [
      { label: 'OUTGOING CALLS', value: String(c.made) },
      { label: 'CONNECTED', value: String(c.connected), color: GREEN },
      { label: 'NOT CONNECTED', value: String(c.notConnected), color: c.notConnected ? RED : INK },
      { label: 'CONNECTION %', value: pct(c.connectRate) }
    ],
    second: [
      { label: 'TALK TIME', value: crocDuration(c.talkSeconds) },
      { label: 'UNIQUE NUMBERS', value: String(c.uniqueNumbers) },
      { label: 'FOLLOW-UPS', value: f ? `${f.completed} / ${f.scheduled}` : 'N/A', hint: 'completed / scheduled' },
      { label: 'INCOMING / MISSED', value: `${c.incoming} / ${c.missed}` }
    ]
  };
}

/**
 * HR's Weekly report for one employee: the details, the figures of the whole period (counted over the period), then one consolidated block for every date of
 * the period. No individual call is listed: the day-by-day report is a summary (the Daily view and the single-period PDF list the calls).
 */
export async function renderCrocodialEmployeeDailyPdf(d: CrocHrEmployeeByDay): Promise<Uint8Array> {
  const p = d.person;
  const doc = await PDFDocument.create();
  const when = new Date(d.generatedAt);
  doc.setTitle(`Crocodial Weekly Activity - ${pdfSafe(p.name)} - ${crocDayText(d.from)} to ${crocDayText(d.to)}`);
  doc.setAuthor('Amuwa Corporation');
  doc.setCreator('Amuwa AI CRM');
  doc.setSubject('Crocodial activity (read-only source)');
  doc.setCreationDate(when);
  doc.setModificationDate(when);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64')));
  const w = new Writer(doc, regular, bold, italic, logo);

  w.newPage(`${p.departmentName} - ${DIVISION[p.division]}`);
  w.text(`${p.name}: weekly Crocodial activity`, { size: 17, font: bold });
  w.gap(5);
  const detail = p.roleDetail && p.roleDetail !== p.designation ? ` / ${p.roleDetail}` : '';
  w.facts([
    ['Employee', p.name],
    ...(p.jobRole ? [['Job Role', JOB_ROLE[p.jobRole]] as [string, string]] : []),
    ['Designation', `${role(p.designation)}${detail}`],
    ['Department', p.departmentName],
    ['Division', DIVISION[p.division]],
    ['Team', p.teamName ?? '-'],
    ['Reporting period', `${crocDayText(d.from)} to ${crocDayText(d.to)} (${d.timezone})`],
    ['Last data synchronisation', p.lastSyncAt ? crocIstText(p.lastSyncAt) : 'Not available (nothing synchronised yet)'],
    ['Report generated by', `${d.caller.name} (${role(d.caller.designationName)})`],
    ['Report generated on', crocIstText(d.generatedAt)]
  ]);
  w.gap(6);
  if (!p.available || !p.calls) {
    w.notice('Crocodial data has not been read for this employee yet, so there is no activity to show. Nothing is counted as zero.', AMBER, AMBER_BG);
  } else {
    if (p.stale) w.notice('This data is more than 24 hours old. The figures show Crocodial as of its last synchronisation, not live.', AMBER, AMBER_BG);
    if (p.division === 'SUPPORT') {
      // Support: ONE landscape A4 page, a row for each date and the period's own totals (counted over the period, not added up from the days)
      w.heading('Date by date');
      const rows: Parameters<Writer['table']>[1] = d.days.map(x => (x.calls
        ? { cells: [crocDayText(x.date), ...supportCells(x.calls, x.followups)] }
        : { cells: [crocDayText(x.date)], span: { from: 1, text: 'No data for this date.' } }));
      rows.push({ cells: ['Weekly Total', ...supportCells(p.calls, p.followups)], bold: true });
      w.table(supportCols([{ label: 'Date', width: 82 }]), rows);
      w.text(SUPPORT_FIGURES_NOTE, { size: 7.5, color: GREY, lead: 10 });
      addFooters(w.pages, regular, bold, `Generated by ${d.caller.name} (${role(d.caller.designationName)}) on ${crocIstText(d.generatedAt)}  |  Source: Crocodial (read-only)  |  Confidential: for HR and management`);
      return doc.save();
    }
    w.heading('Weekly summary');
    const t = crocDayCards(p.calls, p.followups);
    w.cards(t.first);
    w.cards(t.second);
    w.text('The weekly connection % and unique numbers are counted over the whole period, not added up from the days.', { size: 8.5, color: GREY });
    w.gap(4);
    w.heading('Day-by-day activity');
    for (const day of d.days) {
      w.ensure(170);   // a date's heading and both rows of its cards stay on one page
      w.heading(crocLongDay(day.date), 10.5);
      if (!day.calls) { w.text('No data for this date.', { color: GREY }); continue; }
      const c = crocDayCards(day.calls, day.followups);
      w.cards(c.first);
      w.cards(c.second);
    }
  }
  w.text('Source: Crocodial (read-only), as last synchronised into the CRM. Individual calls are not listed in the weekly report. Times are India time.', { size: 8, color: GREY, lead: 11 });
  addFooters(w.pages, regular, bold, `Generated by ${d.caller.name} (${role(d.caller.designationName)}) on ${crocIstText(d.generatedAt)}  |  Source: Crocodial (read-only)  |  Confidential: for HR and management`);
  return doc.save();
}
