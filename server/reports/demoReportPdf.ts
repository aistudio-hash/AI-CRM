import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { BaDemoAssociate, BaDemoFigures, BaDemoReport, BaDemoReports, ReportDemo } from '../../shared/contracts.js';
import { conductedOnly, demoState, figuresOf, minutesText, reportFigures } from '../../shared/baDemoReport.js';
import { allPoints, dayOf, demosByDay, latestDayLongestFirst, noteSections } from '../../shared/demoNotesView.js';
import type { DemoReportGroup } from '../../shared/validation.js';
import { addFooters, AMBER, crocDayText, crocIstText, GREEN, GREY, INK, LINE, M, W, Writer } from '../crocodial/reportPdf.js';
import { INVOICE_IMAGES } from '../invoices/assets.js';
import { pdfSafe } from '../reports/weeklyPdf.js';

/** The most demos one PDF holds (the latest ones); a PDF that leaves some out says so. */
export const PDF_DEMOS = 300;

export interface DemoReportSection { heading: string; figures?: Partial<BaDemoFigures>; demos: ReportDemo[]; /** which part of a demo's line the heading does not say already */ show: { day?: boolean; associate?: boolean; client?: boolean } }
export interface DemoReportDoc { title: string; period: string; fileName: string; facts: [string, string][]; figures: Partial<BaDemoFigures> | null; note?: string; sections: DemoReportSection[] }

const periodOf = (r: { from: string; to: string }) => (r.from === r.to ? crocDayText(r.from) : `${crocDayText(r.from)} to ${crocDayText(r.to)}`);
const slug = (t: string) => t.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const fileName = (what: string, r: { from: string; to: string }) => `Demo-Report-${slug(what) || 'Associate'}-${r.from}${r.from === r.to ? '' : `-to-${r.to}`}.pdf`;
const byDays = (demos: ReportDemo[], show: DemoReportSection['show'], figures = false, order: 'time' | 'duration' = 'time'): DemoReportSection[] =>
  demosByDay(demos, { order }).map(d => { const list = d.clients.flatMap(c => c.demos); return { heading: crocDayText(d.day), demos: list, show, ...(figures ? { figures: figuresOf(list) } : {}) }; });

/** People added up. */
const addFigures = (list: BaDemoAssociate[]): Partial<BaDemoFigures> => ({ demosConducted: list.reduce((n, a) => n + Number(a.summary.demosConducted), 0), durationSeconds: list.reduce((n, a) => n + Number(a.summary.durationSeconds), 0) });

/** A Business Associate's own report, or the demos stored with a submitted daily report. */
export function ownReport(r: BaDemoReport): DemoReportDoc {
  const demos = conductedOnly(r.demos);
  return {
    title: r.from === r.to ? 'Daily Demo Report' : 'Demo Report', period: periodOf(r), fileName: fileName(r.associate.name, r), figures: r.demos.length >= 300 && r.summary ? r.summary : figuresOf(demos),
    facts: [['Business Associate', r.associate.name], ['Date', periodOf(r)], ...(r.submittedAt ? [['Daily report submitted', crocIstText(r.submittedAt)] as [string, string]] : [])],
    note: r.demos.length >= 300 ? 'Only the first 300 demos are listed. Choose a shorter period for the others.' : undefined,
    sections: byDays(demos, {}, false, 'duration')
  };
}

const NAMES: Record<DemoReportGroup, string> = { ASSOCIATE: 'Business Associate-wise', DATE: 'Date-wise', CLIENT: 'Client-wise', TEAM: 'Team-wise', DEPARTMENT: 'Department-wise' };

/** HR's report of what the filters show, in the chosen arrangement. Only what the database answered for this person is in it. */
export function groupedReport(r: BaDemoReports, group: DemoReportGroup, client?: string): DemoReportDoc {
  // as on the screen: the latest day first, and within a day the longest meeting first, in every arrangement
  const items = conductedOnly(r.items).sort(latestDayLongestFirst);
  const one = r.associates.length === 1 ? r.associates[0] : null;
  const depts = [...new Set(r.associates.map(a => a.departmentName))];
  const of = (people: BaDemoAssociate[]) => { const ids = new Set(people.map(p => p.id)); return items.filter(d => d.businessAssociate && ids.has(d.businessAssociate.id)); };
  const people = (keyOf: (a: BaDemoAssociate) => string, name: (a: BaDemoAssociate) => string): DemoReportSection[] => {
    const groups = new Map<string, BaDemoAssociate[]>();
    for (const a of r.associates) groups.set(keyOf(a), [...(groups.get(keyOf(a)) ?? []), a]);
    return [...groups.values()].map(list => ({ heading: name(list[0]), figures: groups.size > 1 ? addFigures(list) : undefined, demos: of(list), show: { day: true, associate: list.length > 1 } }))
      .filter(s => s.demos.length).sort((a, b) => a.heading.localeCompare(b.heading));
  };
  const sections = group === 'DATE' ? byDays(items, { associate: !one }, true, 'duration')
    : group === 'CLIENT' ? [...items.reduce((m, d) => m.set(d.leadId, [...(m.get(d.leadId) ?? []), d]), new Map<string, ReportDemo[]>()).values()]
        .map((demos): DemoReportSection => ({ heading: clientOf(demos[0]), figures: figuresOf(demos), demos, show: { day: true, associate: !one, client: false } })).sort((a, b) => a.heading.localeCompare(b.heading))
    : group === 'TEAM' ? people(a => a.teamId ?? '', a => `${a.teamName ?? 'No team'} (${a.departmentName})`)
    : group === 'DEPARTMENT' ? people(a => a.departmentId, a => a.departmentName)
    : one ? byDays(items, {}, false, 'duration') : people(a => a.id, a => `${a.name} (${[a.teamName, a.departmentName].filter(Boolean).join(', ')})`);
  return {
    title: `Business Associate Demo Report`, period: periodOf(r), fileName: fileName(group === 'ASSOCIATE' && one ? one.name : `${NAMES[group]}${one ? ` ${one.name}` : ''}`, r), figures: r.totals,
    facts: [['Business Associate', one ? one.name : `${r.associates.length} people`], ['Date', periodOf(r)], ['Department', depts.length > 3 ? `${depts.length} departments` : depts.join(', ') || '-'], ['Arranged', NAMES[group]],
      ...(client ? [['Client or company', client] as [string, string]] : []), ['Generated', `${crocIstText(r.generatedAt)}${r.caller ? ` by ${r.caller}` : ''}`]],
    note: r.total > r.items.length ? `Only the latest ${r.items.length} of ${r.total} demos are listed. Choose a shorter period for the others.` : undefined,
    sections
  };
}
const clientOf = (d: ReportDemo) => (d.businessName && d.clientName && d.businessName !== d.clientName ? `${d.businessName} (${d.clientName})` : d.businessName || d.clientName || 'Client');

/** Each demo with its complete notes as short points; long notes go on over the next pages, nothing is cut. */
export async function renderDemoReportPdf(r: DemoReportDoc): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${r.title} - ${r.period}`);
  doc.setAuthor('Amuwa Corporation');
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const w = new Writer(doc, regular, bold, italic, await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64'))));
  w.title = r.title;
  w.newPage(r.period);
  w.text(r.title, { size: 17, font: bold });
  w.gap(4);
  w.facts(r.facts);
  w.gap(6);
  if (r.figures) {
    w.cards(reportFigures(r.figures).map(x => ({ label: x.label.toUpperCase(), value: x.value })));
  }
  if (r.note) w.text(r.note, { size: 8.5, color: AMBER });
  if (!r.sections.length) w.text('No demos were conducted in this period.', { color: GREY });
  for (const s of r.sections) {
    w.ensure(125);   // a heading keeps its first demo with it
    w.heading(s.heading, 12);
    if (s.figures) { w.text(reportFigures(s.figures).map(f => `${f.label}: ${f.value}`).join('   |   '), { size: 8.5, color: GREY }); w.gap(3); }
    for (const d of s.demos) drawDemo(w, d, s.show);
  }
  addFooters(w.pages, regular, bold, 'Notes: Amuwa meeting summary, or the Business Associate where corrected.  |  Confidential');
  return doc.save();
}

function drawDemo(w: Writer, d: ReportDemo, show: DemoReportSection['show']) {
  const state = demoState(d), label = pdfSafe(state.label);
  w.ensure(64);
  w.page.drawText(label, { x: M + W - w.bold.widthOfTextAtSize(label, 8.5), y: w.y - 9, size: 8.5, font: w.bold, color: state.label === 'Completed' ? GREEN : AMBER });
  w.text(show.client === false ? crocDayText(dayOf(d)) : clientOf(d), { size: 10.5, font: w.bold, width: W - 130 });
  w.text([show.day && show.client !== false ? crocDayText(dayOf(d)) : '', d.service ?? '', minutesText(d.durationSeconds), show.associate && d.businessAssociate ? d.businessAssociate.name : '',
    d.edited ? 'Notes corrected by the Business Associate' : ''].filter(Boolean).join('  |  '), { size: 8.5, color: GREY });
  w.gap(2);
  if (state.message) w.text(state.message, { size: 9, font: w.italic, color: GREY });
  const points = allPoints(noteSections(d));
  if (points.length && !points.some(p => /[A-Za-z0-9]/.test(pdfSafe(p.text)))) w.text('These notes are written in a script this PDF cannot print. Read them in the CRM.', { size: 9, font: w.italic, color: AMBER });
  else if (points.length) {
    w.ensure(28);
    w.text('Meeting notes', { size: 8.5, font: w.bold });
    for (const p of points) {
      w.ensure(12);
      w.page.drawText('-', { x: M + 4, y: w.y - 9, size: 9, font: w.regular, color: GREY });
      w.text(`${p.topic ? `${p.topic}: ` : ''}${p.text}${p.more ? ` ${p.more}` : ''}`, { x: M + 13, width: W - 13, size: 9, lead: 12, color: INK });
    }
    w.gap(3);
  }
  if (d.notesAddedLater) w.text('These notes became available after the daily report was submitted.', { size: 7.5, font: w.italic, color: GREY });
  w.gap(3);
  w.page.drawLine({ start: { x: M, y: w.y }, end: { x: M + W, y: w.y }, thickness: 0.4, color: LINE });
  w.gap(7);
}
