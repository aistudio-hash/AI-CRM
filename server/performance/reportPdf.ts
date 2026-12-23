import { PDFDocument, StandardFonts, type RGB } from 'pdf-lib';
import type { CrocReportCalls, DemoMeeting, PerfDaily, PerfEmployee, PerfReport, PerfSection } from '../../shared/contracts.js';
import { callSummaryItems, CALL_SUMMARY_NOTE, formatPerf, PERF_DESIGNATION_LABEL, PERF_METRICS, type PerfDesignation, type PerfMetricDef } from '../../shared/performanceMetrics.js';
import { addFooters, AMBER, AMBER_BG, BAND, BRAND, crocDayText, crocIstText, GREEN, GREY, INK, M, W, Writer } from '../crocodial/reportPdf.js';
import { INVOICE_IMAGES } from '../invoices/assets.js';
import { pdfSafe } from '../reports/weeklyPdf.js';

/**
 * The PDFs of the Employee Performance reports (migration 20270507000100): one employee, one designation of a department, or the complete department.
 * Everything printed comes from the PerfReport the database built as the signed-in person (the same object the screen shows), so a download can never
 * show more than the screen may and the two cannot differ. Nothing is calculated here except formatting and the bar lengths: a figure that is not
 * available prints "N/A" (never 0) and draws no bar.
 */
export type PerfPdfScope = 'INDIVIDUAL' | 'DESIGNATION' | 'TEAM' | 'DEPARTMENT';

const DATE_RULES = 'Date rules: calls, demos and visits by their own date; leads by assignment date; Hot leads by the latest Crocodial update (Crocodial keeps the current status only); '
  + 'proposals by sent date (a revised or re-sent proposal counts once); payments by Accounts verification date (only verified payments are Amount Received). All days are India time.';
const SE_NOTE = 'A lead found by a Sales Executive stays credited to that Sales Executive when it is transferred to a Business Associate through Appointo.';
const ONCE_NOTE = 'Department proposals and revenue are counted once: a proposal or payment credited to both a Business Associate and a Sales Executive is a single amount in the department figure, so it is not double counted.';
const CAP = 15;

const label = (d: PerfDesignation) => PERF_DESIGNATION_LABEL[d];
const val = (m: PerfMetricDef, v: number | null | undefined) => formatPerf(m.kind, v);
const slug = (x: string) => x.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'Report';
const metric = (d: PerfDesignation, key: string) => PERF_METRICS[d].find(m => m.key === key)!;

/** Horizontal bars on one scale. Missing figures say N/A and draw no bar. */
function bars(w: Writer, title: string, items: { name: string; value: number | null; text: string }[], color: RGB) {
  if (items.length === 0) return;
  const rowH = 15, nameW = 150, valW = 80, trackW = W - nameW - valW - 10;
  w.heading(title, 10.5);
  const max = Math.max(0, ...items.map(i => i.value ?? 0));
  for (const it of items) {
    w.ensure(rowH + 2);
    const y = w.y;
    w.page.drawText(pdfSafe(it.name).slice(0, 34), { x: M, y: y - 10, size: 8.5, font: w.regular, color: INK });
    w.page.drawRectangle({ x: M + nameW, y: y - 12, width: trackW, height: 9, color: BAND });
    if (it.value !== null && max > 0 && it.value > 0) w.page.drawRectangle({ x: M + nameW, y: y - 12, width: Math.max(2, (it.value / max) * trackW), height: 9, color });
    w.page.drawText(pdfSafe(it.text), { x: M + nameW + trackW + 8, y: y - 10, size: 8.5, font: w.bold, color: it.value === null ? AMBER : INK });
    w.y -= rowH;
  }
  w.gap(4);
}

/** The route a person's work takes, as bars of their own figures (each on the same scale), plus money proposed against money received. */
function individualCharts(w: Writer, e: PerfEmployee) {
  const d = e.designation, m = (k: string) => metric(d, k), v = (k: string) => e.metrics[k] ?? null;
  const flow: Record<PerfDesignation, string[]> = {
    TELECALLER: ['calls', 'hotLeads', 'demosScheduled', 'demosAttempted'],
    BUSINESS_ASSOCIATE: ['leads', 'demosGiven', 'proposalsSent'],
    SALES_EXECUTIVE: ['shopsCovered', 'uniqueVisits', 'demos', 'proposalsSent']
  };
  bars(w, 'Activity summary', flow[d].map(k => ({ name: m(k).label.replace('Total ', ''), value: v(k), text: val(m(k), v(k)) })), BRAND);
  if (d !== 'TELECALLER') {
    bars(w, 'Amount proposed and amount received', ['amountProposed', 'amountReceived'].map(k => ({ name: m(k).label.replace('Total ', ''), value: v(k), text: val(m(k), v(k)) })), GREEN);
  }
}

function individualPage(w: Writer, r: PerfReport, e: PerfEmployee, calls?: CrocReportCalls | null) {
  const d = e.designation;
  w.newPage(`${e.name}  |  ${label(d)}`);
  w.text('Employee Performance Report', { size: 17, font: w.bold });
  w.gap(5);
  w.facts([
    ['Employee name', e.name], ['Department', e.departmentName],
    ['Designation', label(d)], ['Team', e.teamName ?? '-'],
    ['Date range', `${crocDayText(r.from)} to ${crocDayText(r.to)} (${r.timezone})`], ['Report generated on', crocIstText(r.generatedAt)]
  ]);
  w.gap(6);
  w.heading(`${label(d)} performance`);
  const defs = PERF_METRICS[d], per = 4;
  for (let i = 0; i < defs.length; i += per) {
    const chunk = defs.slice(i, i + per);
    // a short last row keeps its cards the width of the others
    w.cards([...chunk.map(m => ({ label: m.label.toUpperCase(), value: val(m, e.metrics[m.key]), color: e.metrics[m.key] == null ? AMBER : INK })),
      ...Array.from({ length: per - chunk.length }, () => ({ label: '', value: '' }))].slice(0, per));
  }
  // the call summary of a Telecaller / Business Associate (calls === undefined: not asked for or not readable by this reader)
  if (calls !== undefined) {
    w.heading('Call summary', 10.5);
    if (calls === null) w.notice('Crocodial data has not been read for this employee yet, so there is no call summary (nothing is counted as zero).', AMBER, AMBER_BG);
    else {
      const items = callSummaryItems(calls).map(i => ({ label: i.label.toUpperCase(), value: i.value }));
      w.cards(items.slice(0, 4));
      w.cards([...items.slice(4), ...Array.from({ length: 3 }, () => ({ label: '', value: '' }))]);
      w.text(CALL_SUMMARY_NOTE, { size: 8, color: GREY, lead: 11 });
    }
  }
  individualCharts(w, e);
  const missing = defs.filter(m => e.metrics[m.key] == null);
  if (missing.length) w.notice(`Not available (shown as N/A, not zero): ${missing.map(m => m.label).join(', ')}. The source could not be read for this employee, for example Crocodial is not connected or not yet synchronised for them.`, AMBER, AMBER_BG);
  w.heading('Where each figure comes from', 10.5);
  w.table([{ label: 'Parameter', width: 190 }, { label: 'Source and date rule', width: W - 190 }], defs.map(m => ({ cells: [m.label, m.source] })));
  w.text(DATE_RULES, { size: 8, color: GREY, lead: 11 });
  if (d === 'SALES_EXECUTIVE') w.text(SE_NOTE, { size: 8, color: GREY, lead: 11 });
}

/** One table: a row per employee and a total row, with the people whose figure is not available counted under it. */
function sectionTable(w: Writer, s: PerfSection) {
  const defs = PERF_METRICS[s.designation];
  const nameW = 150, other = (W - nameW) / defs.length;
  const cols = [{ label: 'Employee', width: nameW }, ...defs.map(m => ({ label: m.label, width: other, align: 'r' as const }))];
  const rows = s.employees.map(e => ({
    cells: [e.name, ...defs.map(m => val(m, e.metrics[m.key]))],
    sub: [e.teamName ?? undefined]
  }));
  rows.push({ cells: ['Total', ...defs.map(m => val(m, s.totals[m.key]))], sub: [], bold: true } as never);
  w.table(cols, rows);
  const gaps = defs.filter(m => (s.unavailable[m.key] ?? 0) > 0);
  if (gaps.length) w.text(`N/A means the figure could not be read. Totals leave those people out: ${gaps.map(m => `${m.label} (${s.unavailable[m.key]} of ${s.employeeCount})`).join(', ')}.`, { size: 8, color: AMBER, lead: 11 });
}

/** Two headline figures, the people compared on each (largest first; at most CAP shown, the totals above still count everybody). */
function comparison(w: Writer, s: PerfSection) {
  const heads: Record<PerfDesignation, string[]> = { TELECALLER: ['hotLeads', 'demosScheduled'], BUSINESS_ASSOCIATE: ['amountReceived', 'proposalsSent'], SALES_EXECUTIVE: ['amountReceived', 'shopsCovered'] };
  if (s.employees.length < 2) return;
  heads[s.designation].forEach((k, i) => {
    const m = metric(s.designation, k);
    const sorted = [...s.employees].sort((a, b) => (b.metrics[k] ?? -1) - (a.metrics[k] ?? -1));
    const shown = sorted.slice(0, CAP);
    bars(w, `${label(s.designation)}: ${m.label}${sorted.length > CAP ? ` (top ${CAP} of ${sorted.length})` : ''}`,
      shown.map(e => ({ name: e.name, value: e.metrics[k] ?? null, text: val(m, e.metrics[k]) })), i === 0 ? BRAND : GREEN);
  });
}

function sectionBlock(w: Writer, r: PerfReport, s: PerfSection, withCharts: boolean) {
  w.newPage(`${s.departmentName}  |  ${label(s.designation)}`);
  w.text(`${label(s.designation)} performance`, { size: 15, font: w.bold });
  w.gap(4);
  w.facts([['Department', s.departmentName], [r.teamName ? 'Team' : 'Designation', r.teamName ?? label(s.designation)], ['Employees', String(s.employeeCount)], ['Date range', `${crocDayText(r.from)} to ${crocDayText(r.to)} (${r.timezone})`]]);
  w.gap(6);
  sectionTable(w, s);
  if (withCharts) comparison(w, s);
  if (s.designation === 'SALES_EXECUTIVE') w.text(SE_NOTE, { size: 8, color: GREY, lead: 11 });
}

const NOTES_NOTE = 'Summaries, requirements and action items come from the Google Meet notes Gemini wrote, or from the Business Associate where they changed or added them. '
  + 'They are not used for any figure: amounts come from Quotations and Accounts only.';
const QUOTE_LABEL: Record<string, string> = { DRAFT: 'Draft', FINAL: 'Prepared, not sent', SENT: 'Sent', ACCEPTED: 'Accepted', REJECTED: 'Rejected', EXPIRED: 'Expired' };
const minutes = (s: number | null) => (s == null ? 'not recorded by Google Meet' : `${Math.max(1, Math.round(s / 60))} min`);
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n).trimEnd()}... (complete in the CRM)` : t);

/** Demo Meeting Summary: every demo meeting of the report, client by client. The longest texts are cut; the CRM has them complete. */
function demoMeetings(w: Writer, r: Pick<PerfReport, 'demoMeetings'>) {
  if (r.demoMeetings === undefined) return;
  w.newPage('Demo Meeting Summary');
  w.text('Demo Meeting Summary', { size: 15, font: w.bold });
  w.gap(4);
  if (r.demoMeetings === null) { w.notice('The demo meetings could not be read when this report was made. Download it again.', AMBER, AMBER_BG); return; }
  const { items, total } = r.demoMeetings;
  if (!items.length) { w.text('No demo meetings in this period.', { size: 9, color: GREY }); return; }
  w.text(NOTES_NOTE, { size: 8, color: GREY, lead: 11 });
  if (total > items.length) w.text('Only the latest demo meetings are listed. Choose a shorter period for the others.', { size: 8, color: AMBER, lead: 11 });
  const block = (label: string, text: string | null) => { if (text) { w.text(label, { size: 8.5, font: w.bold }); w.text(pdfSafe(cut(text, 1200)), { size: 8.5, lead: 11.5 }); } };
  items.forEach((m: DemoMeeting) => {
    w.ensure(110);
    w.gap(6);
    w.heading(pdfSafe(`${m.businessName || m.clientName || 'Client'}${m.businessName && m.clientName ? ` (${m.clientName})` : ''}`), 10.5);
    w.facts([
      ['Meeting', crocIstText(m.actualStart ?? m.scheduledStart)], ['Duration', minutes(m.durationSeconds)],
      ['Business Associate', m.businessAssociate?.name ?? '-'], ['Quotation', m.quotation ? `${m.quotation.quotationNo}: ${QUOTE_LABEL[m.quotation.status] ?? m.quotation.status}` : 'Not prepared'],
      ['Next follow-up', m.nextFollowUp ? crocDayText(m.nextFollowUp) : 'Not set'], ['Notes', m.source === 'MANUAL' ? 'Written by the Business Associate' : m.source === 'GEMINI' ? (m.edited ? 'Gemini, edited' : 'Gemini') : 'Not available']
    ]);
    block('Meeting summary', m.summary ?? 'No meeting notes are available for this demo.');
    block('Client requirements', m.requirements);
    block('Action items', m.actionItems);
  });
}

export async function renderPerformancePdf(r: PerfReport, scope: PerfPdfScope, callSummary: Record<string, CrocReportCalls | null> = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const when = new Date(r.generatedAt);
  doc.setTitle(`Employee Performance Report - ${crocDayText(r.from)} to ${crocDayText(r.to)}`);
  doc.setAuthor('Amuwa Corporation');
  doc.setCreator('Amuwa AI CRM');
  doc.setSubject('Employee performance');
  doc.setCreationDate(when);
  doc.setModificationDate(when);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64')));
  const w = new Writer(doc, regular, bold, italic, logo);
  w.title = 'Employee Performance Report';

  if (scope === 'INDIVIDUAL') {
    r.sections.flatMap(s => s.employees).forEach(e => individualPage(w, r, e, callSummary[e.profileId]));
  } else if (scope === 'TEAM') {
    r.sections.forEach(s => sectionBlock(w, r, s, true));
  } else {
    const depts = [...new Set(r.sections.map(s => s.departmentId))];
    for (const dep of depts) {
      const secs = r.sections.filter(s => s.departmentId === dep);
      const name = secs[0].departmentName;
      w.newPage(name);
      w.text(scope === 'DEPARTMENT' ? 'Complete Department Performance Report' : `${label(secs[0].designation)} Performance Report`, { size: 17, font: bold });
      w.gap(5);
      w.facts([
        ['Department', name],
        ['Designation', scope === 'DESIGNATION' ? label(secs[0].designation) : 'Telecaller, Business Associate and Sales Executive'],
        ['Date range', `${crocDayText(r.from)} to ${crocDayText(r.to)} (${r.timezone})`], ['Report generated on', crocIstText(r.generatedAt)]
      ]);
      w.gap(6);
      if (scope === 'DEPARTMENT') {
        w.heading('Designations in this department');
        w.table([{ label: 'Designation', width: 260 }, { label: 'Employees', width: W - 260, align: 'r' }],
          secs.map(s => ({ cells: [label(s.designation), String(s.employeeCount)] })));
        const once = r.departments.find(x => x.departmentId === dep)?.once;
        if (once) {
          w.heading('Department proposals and revenue (counted once)', 10.5);
          w.cards([
            { label: 'PROPOSALS SENT', value: String(once.proposalsSent) },
            { label: 'AMOUNT PROPOSED', value: formatPerf('amount', once.amountProposed) },
            { label: 'AMOUNT RECEIVED (ACCOUNTS-VERIFIED)', value: formatPerf('amount', once.amountReceived), color: GREEN }
          ]);
          w.text(ONCE_NOTE, { size: 8, color: GREY, lead: 11 });
        }
        w.text(DATE_RULES, { size: 8, color: GREY, lead: 11 });
      }
      secs.forEach(s => sectionBlock(w, r, s, true));
    }
  }

  demoMeetings(w, r);

  const who = `${r.caller.name}`;
  addFooters(w.pages, regular, bold, `Generated by ${who} on ${crocIstText(r.generatedAt)}  |  Source: Crocodial, Appointo, Sales Pipeline, Field Visit, Proposals, Accounts  |  Confidential: for HR and management`);
  return doc.save();
}

/**
 * One employee date by date, on ONE landscape A4 page (HR's Weekly report): a row for each date with only the metrics of the employee's job role, and the
 * period's own totals at the bottom (read as a period, not added up from the days). Nothing is calculated here; N/A is a figure that could not be read.
 * A Business Associate's demo meetings of the week, when there are any, follow on their own pages.
 */
export async function renderPerformanceWeeklyPdf(d: PerfDaily, meetings?: PerfReport['demoMeetings']): Promise<Uint8Array> {
  const e = d.employee!;
  const doc = await PDFDocument.create();
  const when = new Date(d.generatedAt);
  doc.setTitle(`Employee Performance Report - ${crocDayText(d.from)} to ${crocDayText(d.to)}`);
  doc.setAuthor('Amuwa Corporation');
  doc.setCreator('Amuwa AI CRM');
  doc.setSubject('Employee performance, date by date');
  doc.setCreationDate(when);
  doc.setModificationDate(when);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64')));
  const w = new Writer(doc, regular, bold, italic, logo);
  w.title = 'Employee Performance Report';
  const defs = PERF_METRICS[e.designation];
  w.newPage(`${e.name}  |  ${label(e.designation)}`);
  w.text(`${label(e.designation)} performance: date by date`, { size: 16, font: bold });
  w.gap(4);
  w.facts([
    ['Employee name', e.name], ['Job role', label(e.designation)],
    ['Department', e.departmentName], ['Team', e.teamName ?? '-'],
    ['Date range', `${crocDayText(d.from)} to ${crocDayText(d.to)} (${d.timezone})`], ['Report generated on', crocIstText(d.generatedAt)]
  ]);
  w.gap(4);
  const dateW = 112, other = (W - dateW) / defs.length;
  const cols = [{ label: 'Date', width: dateW }, ...defs.map(m => ({ label: m.label, width: other, align: 'r' as const }))];
  const rows: Parameters<Writer['table']>[1] = d.days.map(x => ({ cells: [crocDayText(x.date), ...defs.map(m => val(m, x.metrics[m.key]))] }));
  rows.push({ cells: ['Weekly Total', ...defs.map(m => val(m, e.metrics[m.key]))], bold: true });
  w.table(cols, rows);
  const gaps = defs.filter(m => e.metrics[m.key] == null || d.days.some(x => x.metrics[m.key] == null));
  w.text(`${gaps.length ? `N/A means the figure could not be read (${gaps.map(m => m.label).join(', ')}); it is never counted as zero. ` : ''}Totals are counted over the whole period, not added up from the days. ${DATE_RULES}`, { size: 7.5, color: GREY, lead: 10 });
  if (meetings === null || meetings?.items.length) demoMeetings(w, { demoMeetings: meetings });
  addFooters(w.pages, regular, bold, `Generated by ${d.caller.name} on ${crocIstText(d.generatedAt)}  |  Source: Crocodial, Appointo, Sales Pipeline, Field Visit, Proposals, Accounts  |  Confidential: for HR and management`);
  return doc.save();
}
export const performanceWeeklyFileName = (d: PerfDaily): string => `Employee-Performance-Weekly-${slug(d.employee?.name ?? 'Employee')}-${d.from}-to-${d.to}.pdf`;

/** "Employee-Performance-Sales-Telecaller-2026-12-06-to-2026-12-12.pdf" (letters, digits and hyphens only). */
export function performanceFileName(r: PerfReport, scope: PerfPdfScope): string {
  const first = r.sections[0];
  const part = scope === 'INDIVIDUAL' ? slug(first?.employees[0]?.name ?? 'Employee')
    : scope === 'TEAM' ? `${slug(first?.departmentName ?? 'Department')}-${slug(r.teamName ?? 'Team')}`
    : scope === 'DESIGNATION' ? `${slug(first?.departmentName ?? 'Department')}-${slug(label(first.designation))}`
    : `${slug(first?.departmentName ?? 'Department')}-Complete`;
  return `Employee-Performance-${part}-${r.from}-to-${r.to}.pdf`;
}
