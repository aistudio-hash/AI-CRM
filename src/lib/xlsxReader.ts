import type JSZip from 'jszip';
import { loadJsZip } from './loadJsZip';

/**
 * A small .xlsx reader for the browser: sheet names and cell values (text, number or empty).
 * Enough for our import templates. Formulas give their last saved value (none when the file was
 * never opened in Excel); dates are numbers (Excel serials) unless typed as text.
 */
export type Cell = string | number | null;
export interface Workbook {
  sheets: { name: string; rows: Cell[][] }[];
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The file is damaged or is not an Excel workbook.');
  return doc;
}
const all = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagNameNS(MAIN, tag));
const textOf = (el: Element) => all(el, 't').map(t => t.textContent ?? '').join('');

/** "AB12" -> 27 (0-based column index). */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** How numbers of each cell style are shown: dates and percentages. Only for viewing (readXlsx formatted); imports get the plain values. */
function numberFormats(styles: Document): ('date' | 'percent' | null)[] {
  const custom = new Map(all(styles, 'numFmt').map(f => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '']));
  const xfs = all(styles, 'cellXfs')[0];
  return (xfs ? all(xfs, 'xf') : []).map(x => {
    const id = Number(x.getAttribute('numFmtId') ?? 0);
    // quoted words, colours and escaped characters are not part of the pattern
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dyhs]|mmm/i.test(code)) return 'date';
    return id === 9 || id === 10 || code.includes('%') ? 'percent' : null;
  });
}
function shownNumber(n: number, format: 'date' | 'percent' | null | undefined, date1904: boolean): Cell {
  if (format === 'percent') return `${Number((n * 100).toFixed(2))}%`;
  if (format !== 'date') return Number(n.toPrecision(12));
  const d = new Date(Math.round((n + (date1904 ? 1462 : 0) - 25569) * 86400) * 1000);
  const time = n % 1 ? d.toLocaleTimeString('en-IN', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }) : '';
  return n < 1 ? time || '0:00' : `${d.toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })}${time ? ` ${time}` : ''}`;
}

/** `formatted`: for showing a workbook to a person, dates and percentages come as text instead of Excel's raw numbers. */
export async function readXlsx(file: Blob, { formatted = false }: { formatted?: boolean } = {}): Promise<Workbook> {
  // fetched outside the try: a failed download of the reader must not be reported as "this is not an Excel file"
  const zipLib = await loadJsZip();
  let zip: JSZip;
  try {
    zip = await zipLib.loadAsync(file);
  } catch {
    throw new Error('This is not an Excel (.xlsx) file. Save it as "Excel Workbook (.xlsx)" and try again.');
  }
  const read = async (path: string) => zip.file(path)?.async('string') ?? null;
  const wbXml = await read('xl/workbook.xml');
  if (!wbXml) throw new Error('This is not an Excel (.xlsx) file.');

  const shared: string[] = [];
  const ss = await read('xl/sharedStrings.xml');
  if (ss) for (const si of all(xml(ss), 'si')) shared.push(textOf(si));

  const rels = new Map<string, string>();
  const relXml = await read('xl/_rels/workbook.xml.rels');
  if (relXml) {
    for (const r of Array.from(xml(relXml).getElementsByTagName('Relationship'))) {
      const target = r.getAttribute('Target') ?? '';
      rels.set(r.getAttribute('Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);
    }
  }

  const stylesXml = formatted ? await read('xl/styles.xml') : null;
  const formats = stylesXml ? numberFormats(xml(stylesXml)) : [];
  const date1904 = /^(1|true)$/.test(all(xml(wbXml), 'workbookPr')[0]?.getAttribute('date1904') ?? '');

  const sheets: Workbook['sheets'] = [];
  for (const s of all(xml(wbXml), 'sheet')) {
    const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? s.getAttribute('r:id') ?? '';
    const path = rels.get(rid);
    const body = path ? await read(path) : null;
    const rows: Cell[][] = [];
    if (body) {
      for (const row of all(xml(body), 'row')) {
        const r = Number(row.getAttribute('r')) - 1;
        const out: Cell[] = [];
        for (const c of all(row, 'c')) {
          const type = c.getAttribute('t');
          const v = all(c, 'v')[0]?.textContent ?? null;
          let value: Cell = null;
          if (type === 's') value = v === null ? null : shared[Number(v)] ?? null;
          else if (type === 'inlineStr') value = textOf(c);
          else if (type === 'str' || type === 'e') value = v;
          else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
          else if (v !== null && v !== '') value = formatted ? shownNumber(Number(v), formats[Number(c.getAttribute('s') ?? 0)], date1904) : Number(v);
          if (typeof value === 'string') value = value.trim() || null;
          out[columnIndex(c.getAttribute('r') ?? '')] = value;
        }
        rows[r] = Array.from(out, x => x ?? null);
      }
    }
    sheets.push({ name: s.getAttribute('name') ?? '', rows: Array.from(rows, x => x ?? []) });
  }
  return { sheets };
}
