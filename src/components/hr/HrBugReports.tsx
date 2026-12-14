import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bug, Download, Eye, Search, X } from 'lucide-react';
import type { BugReportPage, BugReportRecord } from '../../../shared/contracts';
import { bugsApi } from '../../lib/api/bugs';
import { savePdf } from '../../lib/api/designStudioWeekly';
import { errorMessage } from '../../lib/api/client';
import { useLatestRequest } from '../../lib/latestRequest';
import { toast } from '../feedback/AppFeedback';
import { istDateTime, pdfObjectUrl } from '../crocodial/reports/format';
import { ui } from '../crocodial/ui';

/**
 * HR > Bugs (migration 20270503000100): the bug reports the Developers team sent to HR, newest first, kept as the history. HR reads them only:
 * View PDF (inside the CRM) and Download PDF. A report is a stored copy, so deleting or changing a bug later never changes it. Which reports a
 * person sees is decided by the database (HR leadership and the Super Admin); every file is read through the API, which checks the file's checksum.
 */
const PAGE_SIZE = 25;

const PdfDialog: React.FC<{ report: BugReportRecord; onClose: () => void }> = ({ report, onClose }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    bugsApi.reportFile(report.id, 'VIEW').then(f => { if (live) { made = pdfObjectUrl(f); setUrl(made); } }).catch(e => live && setError(errorMessage(e)));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [report.id]);
  useEffect(() => {
    closeRef.current?.focus();
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  const download = async () => {
    setBusy(true);
    try { savePdf(await bugsApi.reportFile(report.id, 'DOWNLOAD')); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" role="dialog" aria-modal="true" aria-label={report.reportName} data-testid="bug-report-dialog">
      <div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
          <h2 className="min-w-0 truncate text-sm font-bold text-slate-900">{report.reportName}</h2>
          <div className="flex items-center gap-2">
            <button type="button" className={ui.btn.secondarySm} onClick={() => void download()} disabled={busy || !!error}><Download className="h-3.5 w-3.5" aria-hidden /> Download</button>
            <button type="button" ref={closeRef} className={ui.btn.ghostSm} onClick={onClose} aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-slate-100">
          {error ? <p className="m-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error}</p> : null}
          {!url && !error ? <p className="m-4 text-xs text-slate-500" role="status">Opening the report…</p> : null}
          {url ? <iframe title={report.reportName} src={url} className="h-full w-full border-0" /> : null}
        </div>
      </div>
    </div>
  );
};

export const HrBugReports: React.FC = () => {
  const [data, setData] = useState<BugReportPage | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<BugReportRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const latest = useLatestRequest();
  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(() => {
    const current = latest();
    setError('');
    bugsApi.reports({ q: q || undefined, from: from || undefined, to: to || undefined, page, pageSize: PAGE_SIZE })
      .then(r => { if (current()) setData(r); })
      .catch(e => { if (current()) setError(errorMessage(e)); });
  }, [q, from, to, page, latest]);
  useEffect(load, [load]);
  const download = async (r: BugReportRecord) => {
    setBusyId(r.id);
    try { savePdf(await bugsApi.reportFile(r.id, 'DOWNLOAD')); } catch (e) { toast.error(errorMessage(e)); } finally { setBusyId(null); }
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = !!(q || from || to);
  return (
    <section aria-label="Bugs" className="space-y-4" data-testid="hr-bug-reports">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-slate-900"><Bug className="h-5 w-5 text-rose-600" aria-hidden /> Bugs</h1>
        <p className="text-sm text-slate-500">Bug reports sent by the Developers team. Read only. Times are India time.</p>
      </div>
      <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3" role="search" aria-label="Filter reports">
        <label className="text-[11px] font-semibold text-slate-500">Search
          <span className="relative mt-0.5 block">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
            <input type="search" className={`${ui.input} pl-8`} placeholder="Report name or sender" value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Submitted from
          <input type="date" className={`${ui.input} mt-0.5`} value={from} max={to || undefined} onChange={e => { setFrom(e.target.value); setPage(1); }} />
        </label>
        <label className="text-[11px] font-semibold text-slate-500">to
          <input type="date" className={`${ui.input} mt-0.5`} value={to} min={from || undefined} onChange={e => { setTo(e.target.value); setPage(1); }} />
        </label>
      </div>
      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!data && !error ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
      {data && data.total === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="bug-reports-empty">
          {filtered ? 'No reports match these filters.' : 'No bug reports have been received yet. They appear here as soon as the Developers team sends one.'}
        </p>
      ) : null}
      {data && data.total > 0 ? (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs" aria-label="Bug reports" data-testid="bug-reports-table">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>{['Report Name', 'Sent By', 'Submitted Date', 'Total Bugs', 'Actions'].map(h => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map(r => (
                  <tr key={r.id} data-testid="bug-report-row">
                    <td className="px-3 py-2 font-semibold text-slate-800">{r.reportName}</td>
                    <td className="px-3 py-2">{r.sentBy}</td>
                    <td className="whitespace-nowrap px-3 py-2">{istDateTime(r.sentAt)}</td>
                    <td className="px-3 py-2">{r.totalBugs}<span className="block text-[11px] text-slate-500">{r.pendingBugs} pending · {r.inProgressBugs} in progress · {r.resolvedBugs} resolved</span></td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1.5">
                        <button type="button" className={ui.btn.secondarySm} onClick={() => setOpen(r)} disabled={busyId === r.id} aria-label={`View PDF ${r.reportName}`}><Eye className="h-3.5 w-3.5" aria-hidden /> View PDF</button>
                        <button type="button" className={ui.btn.secondarySm} onClick={() => void download(r)} disabled={busyId === r.id} aria-label={`Download PDF ${r.reportName}`}><Download className="h-3.5 w-3.5" aria-hidden /> Download PDF</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 ? (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <button type="button" className={ui.btn.secondarySm} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</button>
              <span>Page {page} of {pages}</span>
              <button type="button" className={ui.btn.secondarySm} disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          ) : null}
        </>
      ) : null}
      {open ? <PdfDialog report={open} onClose={() => setOpen(null)} /> : null}
    </section>
  );
};
export default HrBugReports;
