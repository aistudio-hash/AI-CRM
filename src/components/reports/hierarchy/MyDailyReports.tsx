import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ChevronUp, FileText, History, Pencil, Plus, Trash2 } from 'lucide-react';
import type { PreviousReportDetail, WorkReportSummary } from '../../../../shared/contracts';
import { reportStatusLabel } from '../../../../shared/reportFields';
import { ApiError } from '../../../lib/api/client';
import { previousReportsApi } from '../../../lib/api/previousReports';
import { workReportsApi } from '../../../lib/api/workReports';
import { confirmAction } from '../../feedback/AppFeedback';
import { btn, ErrorBanner, Spinner } from '../../team-member/pipeline/shared';
import { EditDialog } from '../previous/PreviousReports';
import { notifyReportsChanged } from '../reportEvents';
import { dateLabel, timeLabel, todayIso } from '../reportUi';
import { ReportBox, SubmissionPill } from './dailyReportUi';
import { DateFilter, FilterField, FilterSelect, ReportFilterBar, ReportSummary, STATUS_OPTIONS } from './ReportFilterBar';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');

/** A card of the member's own day: a report (submitted or a draft), or today with nothing sent yet. */
interface DayCard { key: string; date: string; report: WorkReportSummary | null }

/**
 * (Daily Reports redesign) A Team Member's own reports in the same card layout as their managers' view: Date and Report Submission Status
 * filters, Submit Daily Report, Previous Reports, and a card per day with View Report (the report opens inside the card) and Edit where the
 * existing rules allow it (a draft or a report sent back: the form; a submitted report: Previous Reports' edit and resubmit, which the database
 * checks). Only the member's own reports are ever listed (GET /work-reports/mine reads the login).
 */
export const MyDailyReports: React.FC<{
  reloadKey: number;
  onSubmitNew: () => void;
  onPrevious: () => void;
  onEditDraft: (id: string) => void;
  onChanged: () => void;
  /** The existing report dialog: approval history and download, kept for the member's own reports. */
  onOpenFull: (id: string) => void;
}> = ({ reloadKey, onSubmitNew, onPrevious, onEditDraft, onChanged, onOpenFull }) => {
  const uid = useId();
  const [items, setItems] = useState<WorkReportSummary[] | null>(null);
  const [error, setError] = useState('');
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<PreviousReportDetail | null>(null);
  const [banner, setBanner] = useState('');

  const load = useCallback(() => {
    let live = true;
    setError('');
    workReportsApi.mine().then(r => { if (live) setItems(r); }, e => { if (live) { setItems([]); setError(errText(e)); } });
    return () => { live = false; };
  }, []);
  useEffect(load, [load, reloadKey]);

  const today = todayIso();
  const cards = useMemo<DayCard[]>(() => {
    const list: DayCard[] = (items ?? []).map(r => ({ key: r.id, date: r.reportDate, report: r }));
    // today with nothing written yet is shown as Not Submitted, so the member sees what is still due
    if (items && !items.some(r => r.reportDate === today)) list.unshift({ key: 'today', date: today, report: null });
    return list
      .filter(c => !date || c.date === date)
      .filter(c => !status || (status === 'SUBMITTED' ? !!c.report && c.report.status !== 'DRAFT' : !c.report || c.report.status === 'DRAFT'))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [items, today, date, status]);
  const sent = cards.filter(c => c.report && c.report.status !== 'DRAFT').length;

  const toggle = (id: string) => setOpen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const edit = async (r: WorkReportSummary) => {
    if (r.status === 'DRAFT' || r.status === 'REVISION_REQUIRED') { onEditDraft(r.id); return; }
    setBusy(r.id);
    setBanner('');
    try {
      const d = await previousReportsApi.get('WORK_REPORT', r.id);
      if (d.canEdit) setEditing(d); else setBanner('This report can no longer be edited.');
    } catch (e) { setBanner(errText(e)); } finally { setBusy(null); }
  };
  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this report draft?', description: 'The draft is removed. This cannot be undone.', confirmLabel: 'Delete draft', cancelLabel: 'Keep draft', variant: 'destructive' }))) return;
    setBusy(id);
    try { await workReportsApi.deleteDraft(id); notifyReportsChanged(); load(); } catch (e) { setBanner(errText(e)); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-3" data-testid="my-daily-reports">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900">My Reports</h2>
        <span className="flex flex-wrap gap-2">
          <button type="button" className={btn.secondary} onClick={onPrevious}><History className="w-3.5 h-3.5" aria-hidden="true" /> Previous Reports</button>
          <button type="button" className={btn.primary} onClick={onSubmitNew}><Plus className="w-3.5 h-3.5" aria-hidden="true" /> Submit Daily Report</button>
        </span>
      </div>
      <ReportFilterBar canClear={!!date || !!status} onClear={() => { setDate(''); setStatus(''); }} note="Only your own reports are listed here.">
        <FilterField label="Date" htmlFor={`${uid}-date`}><DateFilter id={`${uid}-date`} value={date} onChange={setDate} allowEmpty /></FilterField>
        <FilterField label="Report Submission Status" htmlFor={`${uid}-st`}><FilterSelect id={`${uid}-st`} value={status} onChange={setStatus} options={STATUS_OPTIONS} /></FilterField>
      </ReportFilterBar>
      {banner ? <div role="status" className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">{banner}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {items === null && !error ? <Spinner label="Loading your reports..." /> : null}
      {items ? (
        <>
          <ReportSummary total={cards.length} submitted={sent} pending={cards.length - sent} totalLabel="Days shown" />
          {cards.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">{date || status ? 'No reports match these filters.' : 'You have not written a report yet.'}</p> : (
            <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3" data-testid="my-reports">
              {cards.map(c => {
                const r = c.report;
                const submitted = !!r && r.status !== 'DRAFT';
                const isOpen = !!r && open.has(r.id);
                return (
                  <li key={c.key} className={`rounded-xl border bg-white ${isOpen ? 'sm:col-span-2 xl:col-span-3 border-indigo-200 shadow-sm' : submitted ? 'border-slate-200' : 'border-rose-200'}`}
                    data-testid="my-report-card" data-status={submitted ? 'SUBMITTED' : 'PENDING'}>
                    <div className={`flex flex-col gap-2 px-3 py-2.5 ${isOpen ? '' : 'h-full'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900">{dateLabel(c.date)}{c.date === today ? <span className="ml-1 text-[11px] font-semibold text-indigo-700">Today</span> : null}</p>
                          <p className="text-[11px] text-slate-500 break-words">{r ? r.title : 'No report written yet'}</p>
                        </div>
                        <SubmissionPill state={submitted ? 'SUBMITTED' : 'NOT_SUBMITTED'} />
                      </div>
                      <dl className="grid gap-y-0.5 text-[11px] text-slate-600">
                        <div><dt className="inline">Submission time: </dt><dd className="inline font-semibold text-slate-800">{submitted ? timeLabel(r?.submittedAt) : '-'}</dd></div>
                        {r && r.status !== 'DRAFT' ? <div><dt className="inline">Review (information only): </dt><dd className="inline">{reportStatusLabel(r.status, r.kind)}</dd></div> : null}
                        {r?.status === 'DRAFT' ? <div className="text-amber-800">Saved as a draft, not submitted.</div> : null}
                      </dl>
                      <div className="mt-auto flex flex-wrap justify-end gap-1.5">
                        {!r ? <button type="button" className={btn.primary} onClick={onSubmitNew}>Submit Daily Report</button> : null}
                        {r?.status === 'DRAFT' ? <button type="button" className={btn.danger} onClick={() => void remove(r.id)} disabled={busy === r.id}><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Delete</button> : null}
                        {r ? <button type="button" className={btn.secondary} onClick={() => void edit(r)} disabled={busy === r.id} aria-label={`Edit the report of ${dateLabel(c.date)}`}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> {r.status === 'REVISION_REQUIRED' ? 'Revise' : 'Edit'}</button> : null}
                        {submitted && r ? <button type="button" className={btn.secondary} onClick={() => onOpenFull(r.id)} aria-label={`Open report ${r.title}`}><History className="w-3.5 h-3.5" aria-hidden="true" /> History</button> : null}
                        {submitted && r ? (
                          <button type="button" onClick={() => toggle(r.id)} aria-expanded={isOpen} aria-label={isOpen ? `Close the report of ${dateLabel(c.date)}` : `View the report of ${dateLabel(c.date)}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">
                            {isOpen ? <><ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> Close Report</> : <><FileText className="w-3.5 h-3.5" aria-hidden="true" /> View Report</>}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {isOpen && r ? <ReportBox reportId={r.id} onClose={() => toggle(r.id)} refreshKey={reloadKey} /> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}
      {editing ? <EditDialog source="WORK_REPORT" report={editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); setBanner('Your report was updated and resubmitted. The earlier version is kept in its history.'); load(); onChanged(); }} /> : null}
    </div>
  );
};
