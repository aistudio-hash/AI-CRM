import type { GstRegisterPage, GstRegisterRow } from '../../../../shared/contracts';
import type { GstRegisterQuery } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { writeWorkbook, type XCell } from '../../../lib/xlsxWorkbook';
import { saveBlob } from '../../../lib/xlsxWriter';

/**
 * The GST register's Excel and PDF exports (20270422000100). Both hold exactly the filtered records: every page is read from the database
 * with the filters on screen, and the totals are the database's own summary for those filters (nothing is added up in the browser).
 */

export type GstFilters = Omit<GstRegisterQuery, 'page' | 'pageSize'>;
const STATUS_LABEL: Record<string, string> = { PAID: 'Paid', PARTIAL: 'Partially Paid', UNPAID: 'Unpaid' };
const SIDE_LABEL: Record<string, string> = { SALES: 'Sales', SUPPORT: 'Support' };
/** The most rows one export reads (100 per call); a register larger than this asks for a narrower filter. */
const MAX_ROWS = 20000;

export async function fetchAllGst(filters: GstFilters): Promise<{ rows: GstRegisterRow[]; summary: GstRegisterPage['summary'] }> {
  const first = await accountsDeskApi.gstRegister({ ...filters, page: 1, pageSize: 100 });
  if (first.total > MAX_ROWS) throw new Error(`This selection has ${first.total} invoices. Narrow the filters (for example one financial year) to export at most ${MAX_ROWS}.`);
  const rows = [...first.items];
  const pages = Math.ceil(first.total / 100);
  for (let p = 2; p <= pages; p++) rows.push(...(await accountsDeskApi.gstRegister({ ...filters, page: p, pageSize: 100 })).items);
  return { rows, summary: first.summary };
}

const HEADER = ['Customer', 'Company', 'Department', 'Sales / Support', 'GSTIN', 'Invoice No', 'Invoice Date', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total GST',
  'Invoice Amount', 'Amount Paid', 'Outstanding', 'GST Received', 'GST Outstanding', 'Payment Status'];

export async function exportGstExcel(filters: GstFilters, describe: string, fileBase: string): Promise<number> {
  const { rows, summary } = await fetchAllGst(filters);
  const lines: XCell[][] = [HEADER, ...rows.map(r => [r.customerName, r.businessName ?? '', r.department ?? '', r.division ? SIDE_LABEL[r.division] : '', r.gstin ?? '',
    r.invoiceNumber, { date: r.invoiceDate }, r.taxable, r.cgst, r.sgst, r.igst, r.totalGst, r.total, r.amountPaid, r.balance, r.gstPaid, r.gstOutstanding,
    STATUS_LABEL[r.status] ?? r.status])];
  const totals: XCell[][] = [
    ['GST register', describe],
    ['Generated', { datetime: new Date().toISOString() }],
    [],
    ['Total taxable amount', summary.taxable],
    ['Total GST', summary.gst],
    ['CGST', summary.cgst],
    ['SGST', summary.sgst],
    ['IGST', summary.igst],
    ['GST received from customers', summary.gstReceived],
    ['Outstanding customer GST', summary.gstOutstanding],
    ['Total invoice amount', summary.invoiced],
    ['Amount paid', summary.paid],
    ['Outstanding', summary.unpaid],
    ['GST invoices', summary.invoiceCount],
    [],
    ['The payment status is the customer\'s invoice payment, not a GST return or a remittance to the government.']
  ];
  saveBlob(await writeWorkbook([
    { name: 'GST invoices', rows: lines, table: true, widths: [24, 24, 18, 12, 18, 16, 12, 12, 10, 10, 10, 12, 14, 14, 14, 13, 14, 14] },
    { name: 'Summary', rows: totals, widths: [32, 40] }
  ]), `${fileBase}.xlsx`);
  return rows.length;
}

/** pdf-lib's standard fonts only know Latin-1: anything else (₹, other scripts) is replaced, never dropped silently into a broken file. */
const latin1 = (v: string) => v.replace(/₹/g, 'Rs.').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const amount = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
};

export async function exportGstPdf(filters: GstFilters, describe: string, fileBase: string): Promise<number> {
  const { rows, summary } = await fetchAllGst(filters);
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 842;
  const H = 595; // A4 landscape
  const M = 28;
  const size = 7;
  // column: header, width, right-aligned, value
  const cols: [string, number, boolean, (r: GstRegisterRow) => string][] = [
    ['Customer', 92, false, r => r.customerName],
    ['Company', 82, false, r => r.businessName ?? ''],
    ['Department', 58, false, r => [r.department, r.division ? SIDE_LABEL[r.division] : null].filter(Boolean).join(' / ')],
    ['GSTIN', 66, false, r => r.gstin ?? ''],
    ['Invoice No', 58, false, r => r.invoiceNumber],
    ['Date', 42, false, r => day(r.invoiceDate)],
    ['Taxable', 48, true, r => amount(r.taxable)],
    ['CGST', 38, true, r => amount(r.cgst)],
    ['SGST', 38, true, r => amount(r.sgst)],
    ['IGST', 38, true, r => amount(r.igst)],
    ['Total GST', 42, true, r => amount(r.totalGst)],
    ['Invoice Amt', 50, true, r => amount(r.total)],
    ['Paid', 48, true, r => amount(r.amountPaid)],
    ['Outstanding', 48, true, r => amount(r.balance)],
    ['Status', 40, false, r => STATUS_LABEL[r.status] ?? r.status]
  ];
  const fit = (text: string, width: number, f = font) => {
    let t = latin1(text);
    // too long for the column: shortened, ending in a full stop
    while (t.length > 1 && f.widthOfTextAtSize(t, size) > width - 4) t = t.slice(0, -2) + '.';
    return t;
  };
  const tone: Record<string, ReturnType<typeof rgb>> = { PAID: rgb(0.02, 0.47, 0.34), PARTIAL: rgb(0.85, 0.45, 0.04), UNPAID: rgb(0.75, 0.11, 0.2) };

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const header = () => {
    let x = M;
    page.drawRectangle({ x: M, y: y - 3, width: W - 2 * M, height: 12, color: rgb(0.94, 0.95, 0.97) });
    for (const [h, w, right] of cols) {
      const t = fit(h, w, bold);
      page.drawText(t, { x: right ? x + w - 2 - bold.widthOfTextAtSize(t, size) : x + 2, y, size, font: bold });
      x += w;
    }
    y -= 14;
  };
  page.drawText('GST register', { x: M, y, size: 14, font: bold });
  y -= 14;
  page.drawText(latin1(describe), { x: M, y, size: 8, font });
  y -= 12;
  const cards = [
    ['Total taxable', summary.taxable],
    ['Total GST', summary.gst],
    ['GST received', summary.gstReceived],
    ['Outstanding GST', summary.gstOutstanding],
    ['Invoice amount', summary.invoiced],
    ['Amount paid', summary.paid],
    ['Outstanding', summary.unpaid]
  ] as const;
  page.drawText(latin1(cards.map(([k, v]) => `${k}: Rs. ${amount(v)}`).join('   ') + `   GST invoices: ${summary.invoiceCount}`), { x: M, y, size: 7.5, font });
  y -= 10;
  page.drawText('Payment status is the customer\'s invoice payment, not a GST return or remittance.', { x: M, y, size: 6.5, font, color: rgb(0.4, 0.45, 0.5) });
  y -= 16;
  header();
  for (const r of rows) {
    if (y < M + 12) {
      page = pdf.addPage([W, H]);
      y = H - M;
      header();
    }
    let x = M;
    for (const [h, w, right, val] of cols) {
      const t = fit(val(r), w);
      page.drawText(t, { x: right ? x + w - 2 - font.widthOfTextAtSize(t, size) : x + 2, y, size, font, color: h === 'Status' ? tone[r.status] : undefined });
      x += w;
    }
    y -= 11;
  }
  if (rows.length === 0) page.drawText('No invoices match these filters.', { x: M, y, size: 8, font });
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: W - M - 50, y: 14, size: 6.5, font, color: rgb(0.4, 0.45, 0.5) }));
  const bytes = await pdf.save();
  saveBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${fileBase}.pdf`);
  return rows.length;
}
