import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Eye } from 'lucide-react';
import type { DswForward, DswForwardPage, DswReportType, DswTarget } from '../../../../shared/contracts';
import { errorMessage } from '../../../lib/api/client';
import { dswApi, savePdf } from '../../../lib/api/designStudioWeekly';
import { btn, Card, Dialog, ErrorBanner, inputCls, Pager, selectCls, Spinner } from '../../team-member/pipeline/shared';
import { DSW_OPEN_EVENT, takeDswForward } from './dswEvents';
import { Badge, DswReportBody, dswPeriod, dswTime } from './DswReportView';

/**
 * The forwarded Amuwa Design Studio weekly reports (20270327000100), for whoever may read them:
 *   HR (the HR members named for it): the reports sent to HR, with HR's review status and remarks;
 *   the Super Admin: the reports sent to the Super Admin;
 *   the Department Head: every report they sent, with each recipient's status (the history).
 * The list, its filters and the report all come from the database; a recipient adds remarks and marks a report reviewed.
 */
export type DswViewer = 'HR' | 'SUPER_ADMIN' | 'HEAD';
export const TYPE_LABEL: Record<DswReportType, string> = { INDIVIDUAL: 'Individual', TEAM: 'Team', DEPARTMENT: 'Department' };
export const TARGET_LABEL: Record<DswTarget, string> = { HR: 'HR', SUPER_ADMIN: 'Superadmin' };

/** The rows of the recipients the viewer may see: their own (HR, the Super Admin), all of them (the head). */
const ownTarget = (f: DswForward, viewer: DswViewer) => (viewer === 'HEAD' ? null : f.targets.find(t => t.target === viewer) ?? null);

export const ForwardDetailDialog: React.FC<{ id: string; viewer: DswViewer; onClose: () => void; onChanged: () => void }> = ({ id, viewer, onClose, onChanged }) => {
  const [f, setF] = useState<DswForward | null>(null);
  const [error, setError] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState<'save' | 'review' | 'pdf' | null>(null);
  const [note, setNote] = useState('');
  const load = useCallback(() => {
    setError('');
    dswApi.forward1(id).then(x => { setF(x); setRemarks(ownTarget(x, viewer)?.remarks ?? ''); }, e => setError(errorMessage(e)));
  }, [id, viewer]);
  useEffect(load, [load]);
  const mine = f ? ownTarget(f, viewer) : null;
  const act = async (reviewed: boolean) => {
    if (busy) return;
    setBusy(reviewed ? 'review' : 'save'); setError(''); setNote('');
    try {
      const x = await dswApi.review(id, remarks.trim() || null, reviewed);
      setF(x);
      setNote(reviewed ? 'Marked as reviewed. The Department Head is told.' : 'Remarks saved. The Department Head is told.');
      onChanged();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };
  const pdf = async () => {
    setBusy('pdf'); setError('');
    try { savePdf(await dswApi.forwardPdf(id)); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <Dialog title={f ? `${TYPE_LABEL[f.reportType]} weekly report · ${f.subjectName}` : 'Weekly report'} description={f ? `${dswPeriod(f.periodStart, f.periodEnd)} · sent by ${f.sentBy} on ${dswTime(f.sentAt)}${f.version > 1 ? ` · version ${f.version}` : ''}` : undefined} onClose={onClose} wide>
      {error ? <ErrorBanner message={error} onRetry={f ? undefined : load} /> : null}
      {!f && !error ? <Spinner label="Loading the report…" /> : null}
      {f ? (
        <div className="space-y-4" data-testid="dsw-forward-detail">
          <div className="flex flex-wrap items-center gap-2">
            {f.targets.map(t => (
              <Badge key={t.target} tone={t.reviewStatus === 'REVIEWED' ? 'green' : 'amber'} testId={`dsw-target-${t.target}`}>
                {TARGET_LABEL[t.target]}: {t.reviewStatus === 'REVIEWED' ? `Reviewed${t.reviewedBy ? ` by ${t.reviewedBy}` : ''}` : 'Not reviewed yet'}
              </Badge>
            ))}
            <button type="button" className={`${btn.secondary} ml-auto`} onClick={() => void pdf()} disabled={busy === 'pdf'} data-testid="dsw-forward-pdf"><Download className="w-3.5 h-3.5" aria-hidden="true" /> {busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
          </div>
          {viewer === 'HEAD' ? f.targets.filter(t => t.remarks).map(t => (
            <p key={t.target} className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900"><b>{TARGET_LABEL[t.target]} remarks{t.reviewedBy ? ` (${t.reviewedBy}, ${dswTime(t.reviewedAt)})` : ''}:</b> {t.remarks}</p>
          )) : null}
          {mine ? (
            <section className="rounded-xl border border-slate-200 p-3 space-y-2" aria-label="Your review" data-testid="dsw-review">
              <label htmlFor="dsw-remarks" className="text-xs font-semibold text-slate-700">{viewer === 'HR' ? 'HR remarks' : 'Superadmin remarks'}</label>
              <textarea id="dsw-remarks" className={inputCls} rows={3} maxLength={2000} value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="Your remarks for the Department Head" disabled={!!busy} />
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
                {mine.reviewStatus === 'REVIEWED' ? <span className="mr-auto text-xs text-emerald-700"><CheckCircle2 className="inline w-3.5 h-3.5" aria-hidden="true" /> Reviewed {dswTime(mine.reviewedAt)}</span> : null}
                <button type="button" className={btn.secondary} onClick={() => void act(false)} disabled={!!busy || !remarks.trim()}>{busy === 'save' ? 'Saving…' : 'Save remarks'}</button>
                {mine.reviewStatus !== 'REVIEWED' ? <button type="button" className={btn.primary} onClick={() => void act(true)} disabled={!!busy} data-testid="dsw-mark-reviewed">{busy === 'review' ? 'Saving…' : 'Mark as reviewed'}</button> : null}
              </div>
              {note ? <p role="status" className="text-xs text-emerald-700">{note}</p> : null}
            </section>
          ) : null}
          {f.content ? <DswReportBody r={f.content} /> : null}
          <div className="flex justify-end"><button type="button" className={btn.secondary} onClick={onClose}>Close</button></div>
        </div>
      ) : null}
    </Dialog>
  );
};

interface Filters { from: string; to: string; type: string; reviewStatus: string; departmentId: string }
const NO_FILTERS: Filters = { from: '', to: '', type: '', reviewStatus: '', departmentId: '' };

export const DswForwardedReports: React.FC<{ viewer: DswViewer; title?: string; description?: string; reloadKey?: number }> = ({ viewer, title, description, reloadKey = 0 }) => {
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DswForwardPage | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(() => takeDswForward());
  const [busyPdf, setBusyPdf] = useState<string | null>(null);
  const [own, setOwn] = useState(0);
  const load = useCallback(() => {
    let live = true;
    setError('');
    dswApi.forwards({ from: f.from || undefined, to: f.to || undefined, type: (f.type || undefined) as DswReportType | undefined, reviewStatus: (f.reviewStatus || undefined) as 'PENDING' | 'REVIEWED' | undefined,
      departmentId: f.departmentId || undefined, page, pageSize: 20 })
      .then(d => { if (live) setData(d); }, e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [f, page]);
  useEffect(load, [load, reloadKey, own]);
  // a notification on a forwarded report opens it, also when this page is already on screen
  useEffect(() => {
    const on = () => { const id = takeDswForward(); if (id) setOpenId(id); };
    window.addEventListener(DSW_OPEN_EVENT, on);
    return () => window.removeEventListener(DSW_OPEN_EVENT, on);
  }, []);
  const set = (patch: Partial<Filters>) => { setF(x => ({ ...x, ...patch })); setPage(1); };
  const pdf = async (id: string) => {
    setBusyPdf(id); setError('');
    try { savePdf(await dswApi.forwardPdf(id)); } catch (e) { setError(errorMessage(e)); } finally { setBusyPdf(null); }
  };
  const items = data?.items ?? [];
  return (
    <div data-testid="dsw-forwarded"><Card className="overflow-hidden">
      <div className="p-4 border-b border-slate-100 space-y-3">
        {title ? <div><h2 className="text-base font-bold text-slate-900">{title}</h2>{description ? <p className="text-xs text-slate-500">{description}</p> : null}</div> : null}
        <div className="flex flex-wrap items-end gap-2">
          {viewer !== 'HEAD' ? (
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">Department
              <select className={selectCls} value={f.departmentId} onChange={e => set({ departmentId: e.target.value })} data-testid="dsw-filter-department">
                <option value="">All departments</option>
                {(data?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">Week from
            <input type="date" className={selectCls} value={f.from} max={f.to || undefined} onChange={e => set({ from: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">to
            <input type="date" className={selectCls} value={f.to} min={f.from || undefined} onChange={e => set({ to: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">Report type
            <select className={selectCls} value={f.type} onChange={e => set({ type: e.target.value })} data-testid="dsw-filter-type">
              <option value="">All types</option><option value="INDIVIDUAL">Individual</option><option value="TEAM">Team</option><option value="DEPARTMENT">Department</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">Review status
            <select className={selectCls} value={f.reviewStatus} onChange={e => set({ reviewStatus: e.target.value })} data-testid="dsw-filter-review">
              <option value="">All</option><option value="PENDING">Not reviewed</option><option value="REVIEWED">Reviewed</option>
            </select>
          </label>
          {f.from || f.to || f.type || f.reviewStatus || f.departmentId ? <button type="button" className={btn.secondary} onClick={() => { setF(NO_FILTERS); setPage(1); }}>Clear filters</button> : null}
        </div>
      </div>
      {error ? <div className="p-4"><ErrorBanner message={error} onRetry={load} /></div> : null}
      {!data && !error ? <Spinner label="Loading the reports…" /> : null}
      {data && items.length === 0 && !error ? <p className="py-12 px-6 text-center text-sm text-slate-500" data-testid="dsw-forwarded-empty">{viewer === 'HEAD' ? 'You have not forwarded a weekly report yet.' : 'No weekly report has been forwarded to you yet.'}</p> : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/60 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Department</th><th className="px-3 py-2">Department Head</th><th className="px-3 py-2">Reporting week</th><th className="px-3 py-2">Report type</th>
                <th className="px-3 py-2">{viewer === 'HEAD' ? 'Sent' : 'Received'}</th><th className="px-3 py-2">{viewer === 'HEAD' ? 'Recipients' : viewer === 'HR' ? 'HR review status' : 'Review status'}</th>
                <th className="px-3 py-2">{viewer === 'HEAD' ? 'Remarks' : viewer === 'HR' ? 'HR remarks' : 'Remarks'}</th><th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map(x => {
                const mine = ownTarget(x, viewer);
                const remarks = viewer === 'HEAD' ? x.targets.filter(t => t.remarks).map(t => `${TARGET_LABEL[t.target]}: ${t.remarks}`).join(' · ') : mine?.remarks;
                return (
                  <tr key={x.id} className="align-top" data-testid="dsw-forward-row" data-id={x.id}>
                    <td className="px-3 py-2.5 font-medium text-slate-900">{x.department}</td>
                    <td className="px-3 py-2.5 text-slate-700">{x.sentBy}</td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{dswPeriod(x.periodStart, x.periodEnd)}</td>
                    <td className="px-3 py-2.5 text-slate-700">{TYPE_LABEL[x.reportType]}{x.reportType !== 'DEPARTMENT' ? <div className="text-xs text-slate-500">{x.subjectName}</div> : null}{x.version > 1 ? <div className="text-xs text-slate-400">version {x.version}</div> : null}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600 whitespace-nowrap">{dswTime(x.sentAt)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-col items-start gap-1">
                        {(viewer === 'HEAD' ? x.targets : mine ? [mine] : []).map(t => (
                          <Badge key={t.target} tone={t.reviewStatus === 'REVIEWED' ? 'green' : 'amber'}>{viewer === 'HEAD' ? `${TARGET_LABEL[t.target]}: ` : ''}{t.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Not reviewed'}</Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-700 max-w-[14rem]"><span className="line-clamp-3 break-words">{remarks || '-'}</span></td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-col gap-1.5">
                        <button type="button" className={btn.secondary} onClick={() => setOpenId(x.id)}><Eye className="w-3.5 h-3.5" aria-hidden="true" /> View report</button>
                        <button type="button" className={btn.secondary} onClick={() => void pdf(x.id)} disabled={busyPdf === x.id}><Download className="w-3.5 h-3.5" aria-hidden="true" /> {busyPdf === x.id ? 'Preparing…' : 'Download PDF'}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {data && data.total > data.pageSize ? <div className="p-4 border-t border-slate-100"><Pager page={data.page} pageSize={data.pageSize} total={data.total} noun="reports" onPage={setPage} /></div> : null}
      {openId ? <ForwardDetailDialog id={openId} viewer={viewer} onClose={() => setOpenId(null)} onChanged={() => setOwn(k => k + 1)} /> : null}
    </Card></div>
  );
};
