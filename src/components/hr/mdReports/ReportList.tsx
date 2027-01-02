import React, { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText, Inbox, Link2, Loader2, Pencil, RefreshCw } from 'lucide-react';
import type { HrMdReport, HrMdReportList } from '../../../../shared/hrMdReports';
import { hrMdReportsApi } from '../../../lib/api/hrMdReports';
import { errorMessage } from '../../../lib/api/client';
import { useLatestRequest } from '../../../lib/latestRequest';
import { sizeText } from '../../ai-studio/evidenceText';
import { useNotifications } from '../../../context/NotificationContext';
import { hrBtn, hrCard } from '../hrUi';
import { EditReport } from './EditReport';
import { SheetViewer } from './SheetViewer';
import { typeText } from './reportFile';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** an Excel or CSV file opens in the CRM's own viewer; a PDF and a Google Sheet in a new tab */
const isSheetFile = (r: HrMdReport) => r.kind === 'FILE' && r.mimeType !== 'application/pdf';

/** The sent reports: the sender's own ("sent"), or all of them for the Super Admin ("received"). `reloadKey` changes after a new one was sent. */
export const ReportList: React.FC<{ view: 'sent' | 'received'; reloadKey?: number }> = ({ view, reloadKey = 0 }) => {
  const [data, setData] = useState<HrMdReportList | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [opening, setOpening] = useState('');
  const [editing, setEditing] = useState<HrMdReport | null>(null);
  const [viewing, setViewing] = useState<{ report: HrMdReport; url: string } | null>(null);
  // a report HR sends or edits reaches the Super Admin as a notification: an open page then shows the latest version by itself
  const { notifications } = useNotifications();
  const news = view === 'received' ? notifications.find(n => n.entityType === 'hr_md_report')?.id : undefined;
  const latest = useLatestRequest();
  const load = useCallback(async () => {
    const isLatest = latest();
    try {
      const d = await hrMdReportsApi.list(page);
      if (isLatest()) { setData(d); setError(''); }
    } catch (e) {
      if (isLatest()) setError(errorMessage(e));
    }
  }, [page, latest]);
  useEffect(() => { void load(); }, [load, reloadKey, news]);

  const open = async (r: HrMdReport, action: 'view' | 'download') => {
    if (opening) return;
    // the tab is opened by the click itself; a pop-up blocker stops one opened after the answer
    const inCrm = action === 'view' && isSheetFile(r);
    const tab = action === 'view' && !inCrm ? window.open('', '_blank') : null;
    if (tab) tab.opener = null;
    setOpening(r.id);
    setError('');
    try {
      const { url } = await hrMdReportsApi.open(r.id, action);
      if (inCrm) setViewing({ report: r, url });
      else if (tab) tab.location.href = url;
      else window.location.assign(url);
      if (view === 'received' && !r.seenAt) void load();
    } catch (e) {
      tab?.close();
      setError(errorMessage(e));
    } finally {
      setOpening('');
    }
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <section aria-label={view === 'sent' ? 'Submitted Reports' : 'Reports from HR'} className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">{view === 'sent' ? 'Submitted Reports' : 'Reports from HR'}{data ? ` (${data.total})` : ''}</h2>
        <button type="button" className={hrBtn.ghost} onClick={() => void load()}><RefreshCw className="w-4 h-4" aria-hidden /> Refresh</button>
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {!data ? !error && <p role="status" className="p-6 text-center text-sm text-slate-500">Loading…</p> : data.rows.length === 0 ? (
        <div className={`${hrCard} p-8 text-center`}>
          <Inbox className="mx-auto h-8 w-8 text-slate-300" aria-hidden />
          <p className="mt-2 text-sm text-slate-600">{view === 'sent' ? 'You have not sent a report yet.' : 'No reports from HR yet.'}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {data.rows.map(r => {
            const Icon = r.kind === 'LINK' ? Link2 : r.mimeType === 'application/pdf' ? FileText : FileSpreadsheet;
            return (
              <li key={r.id} data-testid="hr-md-report" className={`${hrCard} p-4 flex flex-col gap-3 sm:flex-row sm:items-start`}>
                <Icon className="hidden sm:block mt-0.5 h-5 w-5 shrink-0 text-blue-600" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-900 break-words">{r.title}
                    {view === 'received' && !r.seenAt && <span className="ml-2 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">{r.updatedAt ? 'Updated' : 'New'}</span>}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 break-words">
                    {typeText(r)}{r.fileName ? ` · ${r.fileName}` : ''}{r.sizeBytes ? ` · ${sizeText(r.sizeBytes)}` : ''}{view === 'received' ? ` · ${r.senderName}` : ''}
                  </p>
                  <p className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-slate-500"><span>Submitted: {when(r.sentAt)}</span><span>Last updated: {when(r.updatedAt ?? r.sentAt)}</span></p>
                  {r.note && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{r.note}</p>}
                  {view === 'sent' && <p className={`mt-2 text-xs font-semibold ${r.seenAt ? 'text-emerald-700' : 'text-slate-500'}`}>{r.seenAt ? `Opened by the Super Admin, ${when(r.seenAt)}` : 'Not opened yet'}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  {/* updatedAt is absent until the database can edit (20270720000100) */}
                  {view === 'sent' && r.updatedAt !== undefined && (
                    <button type="button" className={hrBtn.secondary} disabled={!!opening} onClick={() => setEditing(r)} aria-label={`Edit ${r.title}`}><Pencil className="w-4 h-4" aria-hidden /> Edit</button>
                  )}
                    <button type="button" className={hrBtn.secondary} disabled={!!opening} onClick={() => void open(r, 'view')} aria-label={`Open ${r.title}`}>
                      {opening === r.id ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <ExternalLink className="w-4 h-4" aria-hidden />} Open
                    </button>
                  {r.kind === 'FILE' && (
                    <button type="button" className={`${hrBtn.icon} !h-9 !w-9`} disabled={!!opening} onClick={() => void open(r, 'download')} aria-label={`Download ${r.title}`} title="Download">
                      <Download className="w-4 h-4" aria-hidden />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {data && pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm text-slate-600">
          <button type="button" className={hrBtn.secondary} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
          Page {page} of {pages}
          <button type="button" className={hrBtn.secondary} disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>
      )}
      {editing && <EditReport report={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setPage(1); void load(); }} />}
      {viewing && <SheetViewer report={viewing.report} url={viewing.url} onClose={() => setViewing(null)} onDownload={() => void open(viewing.report, 'download')} />}
    </section>
  );
};
