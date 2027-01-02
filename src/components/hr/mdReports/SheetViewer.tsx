import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import type { HrMdReport } from '../../../../shared/hrMdReports';
import { errorMessage } from '../../../lib/api/client';
import { readCsv } from '../../../lib/csvReader';
import { readXlsx, type Workbook } from '../../../lib/xlsxReader';
import { hrBtn } from '../hrUi';

const MAX_ROWS = 500;
const MAX_COLUMNS = 60;

async function readSheet(url: string, mime: string | null): Promise<Workbook> {
  if (mime === 'application/vnd.ms-excel') throw new Error('An old Excel file (.xls) cannot be shown here. Download it to open it in Excel.');
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error('The file could not be loaded here. Download it to open it.');
  const book = mime === 'text/csv' ? readCsv(await res.arrayBuffer()) : await readXlsx(await res.blob(), { formatted: true });
  if (!book.sheets.length) throw new Error('This workbook cannot be shown here. Download it to open it in Excel.');
  return book;
}

/** Shows an Excel (.xlsx) or CSV report inside the CRM: the values of each sheet, without Excel's colours and charts. `url` is the short-lived file link. */
export const SheetViewer: React.FC<{ report: HrMdReport; url: string; onClose: () => void; onDownload: () => void }> = ({ report, url, onClose, onDownload }) => {
  const [book, setBook] = useState<Workbook | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let live = true;
    readSheet(url, report.mimeType).then(b => { if (live) setBook(b); }, e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [url, report.mimeType]);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); opener?.focus?.(); };
  }, []);

  const rows = book?.sheets[tab]?.rows ?? [];
  const width = Math.min(MAX_COLUMNS, rows.slice(0, MAX_ROWS).reduce((n, r) => Math.max(n, r.length), 0));
  const cut = rows.length > MAX_ROWS || rows.some(r => r.length > MAX_COLUMNS);
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-6">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={report.title} tabIndex={-1} className="relative flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl outline-none">
        <div className="flex items-start gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-base font-bold text-slate-900">{report.title}</h2>
            <p className="break-words text-xs text-slate-500">{report.fileName}</p>
          </div>
          <button type="button" className={hrBtn.secondary} onClick={onDownload}><Download className="w-4 h-4" aria-hidden /> Download</button>
          <button type="button" className={hrBtn.icon} aria-label="Close" onClick={onClose}><X className="w-4 h-4" aria-hidden /></button>
        </div>
        {error ? <p role="alert" className="p-8 text-center text-sm text-slate-700">{error}</p>
          : !book ? <p role="status" className="p-8 text-center text-sm text-slate-500">Loading…</p> : (
            <>
              {book.sheets.length > 1 && (
                <div role="tablist" aria-label="Sheets" className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 px-3 py-2">
                  {book.sheets.map((s, i) => (
                    <button key={i} type="button" role="tab" aria-selected={i === tab} onClick={() => setTab(i)}
                      className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold ${i === tab ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{s.name}</button>
                  ))}
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-auto" tabIndex={0} role="region" aria-label="Sheet contents">
                {width === 0 ? <p className="p-8 text-center text-sm text-slate-500">This sheet is empty.</p> : (
                  <table className="border-collapse text-xs text-slate-800">
                    <tbody>
                      {rows.slice(0, MAX_ROWS).map((r, i) => (
                        <tr key={i}>
                          <th scope="row" className="sticky left-0 border border-slate-200 bg-slate-50 px-2 py-1 text-right font-normal text-slate-400">{i + 1}</th>
                          {Array.from({ length: width }, (_, c) => (
                            <td key={c} className={`max-w-xs whitespace-pre-wrap break-words border border-slate-200 px-2 py-1 align-top ${typeof r[c] === 'number' ? 'text-right tabular-nums' : ''}`}>{r[c] ?? ''}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <p className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
                {cut ? `Showing the first ${MAX_ROWS} rows and ${MAX_COLUMNS} columns. ` : ''}Colours, charts and pictures are not shown. Download the file to see them.
              </p>
            </>
          )}
      </div>
    </div>,
    document.body
  );
};
