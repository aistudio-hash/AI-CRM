import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { BaDemoReport } from '../../shared/contracts.js';
import { demoOutcome, hasNotes, lengthText, NOTE_PARTS, notesPlaceholder, summaryFigures } from '../../shared/baDemoReport.js';
import { addFooters, AMBER, crocDayText, crocIstText, GREY, INK, M, W, Writer } from '../crocodial/reportPdf.js';
import { INVOICE_IMAGES } from '../invoices/assets.js';

const LEFT = 165, GAP = 12;
const quote: Record<string, string> = { DRAFT: 'Draft', FINAL: 'Prepared, not sent', SENT: 'Sent', ACCEPTED: 'Accepted', REJECTED: 'Rejected', EXPIRED: 'Expired' };

/** The Daily Demo Report as a PDF: each demo on the left, its complete notes beside it. Long notes go on over the next pages; nothing is cut. */
export async function renderDemoReportPdf(r: BaDemoReport): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const period = r.from === r.to ? crocDayText(r.from) : `${crocDayText(r.from)} to ${crocDayText(r.to)}`;
  doc.setTitle(`Daily Demo Report - ${period}`);
  doc.setAuthor('Amuwa Corporation');
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const w = new Writer(doc, regular, bold, italic, await doc.embedPng(Uint8Array.from(Buffer.from(INVOICE_IMAGES.star.base64, 'base64'))));
  w.title = r.from === r.to ? 'Daily Demo Report' : 'Demo Report';
  w.newPage(period);
  w.text(w.title, { size: 17, font: bold });
  w.gap(4);
  w.facts([['Business Associate', r.associate.name], ['Date', period], ['Status', r.submittedAt ? `Submitted ${crocIstText(r.submittedAt)}` : 'Not submitted'], ['Demos listed', String(r.demos.length)]]);
  w.gap(6);
  if (r.summary) {
    const f = summaryFigures(r.summary).map(x => ({ label: x.label.toUpperCase(), value: x.value }));
    w.cards(f.slice(0, 4));
    w.cards(f.slice(4));
  }
  w.heading('Demo details and meeting notes');
  if (!r.demos.length) w.text('No demos in this period.', { color: GREY });
  for (const d of r.demos) {
    w.ensure(130);
    const top = w.y, page = w.pages.length;
    const left = (s: string, o: { bold?: boolean; size?: number } = {}) => w.text(s, { size: o.size ?? 8.5, font: o.bold ? bold : regular, color: o.bold ? INK : GREY, width: LEFT, lead: (o.size ?? 8.5) * 1.35 });
    left((d.businessName || d.clientName || 'Client').slice(0, 120), { bold: true, size: 10 });
    if (d.businessName && d.clientName) left(d.clientName.slice(0, 80));
    if (d.service) left(d.service.slice(0, 80));
    left(crocIstText(d.actualStart ?? d.scheduledStart));
    left(lengthText(d.durationSeconds));
    left(demoOutcome(d), { bold: true });
    left(`Quotation: ${d.quotation ? quote[d.quotation.status] ?? d.quotation.status : 'Not prepared'}`);
    const bottom = w.y;
    w.y = top;
    const x = M + LEFT + GAP, width = W - LEFT - GAP;
    if (!hasNotes(d)) w.text(notesPlaceholder(d), { x, width, size: 9, font: italic, color: AMBER });
    for (const p of NOTE_PARTS) {
      const t = d[p.key];
      if (!t) continue;
      w.ensure(26);
      w.text(p.label, { x, width, size: 8.5, font: bold });
      w.text(t, { x, width, size: 9, lead: 12 });
      w.gap(3);
    }
    if (d.notesAddedLater) w.text('These notes became available after the report was submitted.', { x, width, size: 7.5, font: italic, color: GREY });
    // on the page the demo began on, the next one starts under the longer of the two columns
    if (w.pages.length === page) w.y = Math.min(w.y, bottom);
    w.gap(6);
    w.page.drawLine({ start: { x: M, y: w.y }, end: { x: M + W, y: w.y }, thickness: 0.5, color: GREY });
    w.gap(8);
  }
  addFooters(w.pages, regular, bold, 'Notes: Google Meet (Gemini), or the Business Associate where corrected. Amounts: Quotations and Accounts.  |  Confidential');
  return doc.save();
}

export const demoReportFileName = (r: BaDemoReport): string =>
  `Demo-Report-${r.associate.name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'Associate'}-${r.from}${r.from === r.to ? '' : `-to-${r.to}`}.pdf`;
