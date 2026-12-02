import React, { useCallback, useEffect, useState } from 'react';
import { Eye, Pencil, Search } from 'lucide-react';
import type { PreviousFinalStatus, PreviousReportDetail, PreviousReportItem, PreviousReportPage, PreviousReportSource, PreviousReportStage, PreviousStageStatus } from '../../../../shared/contracts';
import { FINAL_STATUS_LABEL, STAGE_STATUS_LABEL, stageColumns, stageLabel, statusTone, taskSummary, type StatusTone } from '../../../../shared/previousReports';
import { PREVIOUS_REPORT_STATUSES, previousReportEditSchema } from '../../../../shared/validation';
import { errorMessage } from '../../../lib/api/client';
import { previousReportsApi } from '../../../lib/api/previousReports';
import { ReportWordFields, reportWordsReady, type ReportWordValues } from '../../common/ReportWordFields';
import { btn, Card, Dialog, ErrorBanner, inputCls, Pager, selectCls, Spinner } from '../../team-member/pipeline/shared';

/**
 * Previous Reports (20270326000100): the signed-in employee's own submitted daily reports, whatever their approval status, with the status at each
 * reporting level, a preview of the saved report and Edit (Save & Resubmit, which sends the report for approval again). One component for every
 * department: `source` picks the report system (the work reports of every department, or AI Studio's daily reports); the database decides
 * whose reports they are and what each status is.
 */

const TONE_CLS: Record<StatusTone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
  blue: 'bg-sky-50 text-sky-700 ring-sky-200',
  orange: 'bg-orange-50 text-orange-800 ring-orange-200',
  grey: 'bg-slate-100 text-slate-500 ring-slate-200'
};
const DOT_CLS: Record<StatusTone, string> = { green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-rose-500', blue: 'bg-sky-500', orange: 'bg-orange-500', grey: 'bg-slate-300' };

const WITH_TIME = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const DATE_ONLY = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const timeText = (iso: string | null | undefined) => (iso ? WITH_TIME.format(new Date(iso)) : '-');
const dateText = (iso: string | null | undefined) => {
  if (!iso) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return DATE_ONLY.format(new Date(y, m - 1, d));
};

export const StatusBadge: React.FC<{ status: PreviousStageStatus | PreviousFinalStatus; label?: string; testId?: string; wrap?: boolean }> = ({ status, label, testId, wrap }) => {
  const tone = statusTone(status);
  return (
    <span data-testid={testId} data-status={status} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${wrap ? 'leading-tight' : 'whitespace-nowrap'} ${TONE_CLS[tone]}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLS[tone]}`} aria-hidden="true" />
      {label ?? (status in STAGE_STATUS_LABEL ? STAGE_STATUS_LABEL[status as PreviousStageStatus] : status)}
    </span>
  );
};

const stageOf = (item: PreviousReportItem, key: PreviousReportStage['key']) => item.stages.find(s => s.key === key);

/** One level's status with who decided and when (the remarks of a rejection or a return too). */
const StageCard: React.FC<{ stage: PreviousReportStage; source: PreviousReportSource }> = ({ stage, source }) => (
  <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" data-testid={`prev-stage-${stage.key}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{stageLabel(stage.key, source)}</span>
      <StatusBadge status={stage.status} />
    </div>
    {stage.by || stage.at ? (
      <p className="mt-1 text-xs text-slate-600">
        {stage.by ? <>{stage.status === 'PENDING' || stage.status === 'RESUBMITTED' ? 'With' : 'By'} <b>{stage.by}</b></> : null}
        {stage.at ? <>{stage.by ? ' on ' : ''}{timeText(stage.at)}</> : null}
      </p>
    ) : null}
    {stage.note ? <p className="mt-1 text-xs text-slate-500">{stage.note}</p> : null}
    {stage.comment ? (
      <p className={`mt-1 text-xs whitespace-pre-wrap break-words ${stage.status === 'REJECTED' || stage.status === 'RETURNED' ? 'text-rose-700' : 'text-slate-700'}`} data-testid="prev-stage-comment">
        <b>Remarks:</b> {stage.comment}
      </p>
    ) : null}
  </div>
);

const TextBlock: React.FC<{ label: string; text: string | null | undefined }> = ({ label, text }) => (
  <div>
    <div className="text-xs font-semibold text-slate-500 mb-1">{label}</div>
    <p className="text-sm text-slate-800 whitespace-pre-wrap break-words">{text?.trim() ? text : <span className="text-slate-400">-</span>}</p>
  </div>
);

const HISTORY_LABEL: Record<string, string> = {
  CREATED: 'Draft created', SUBMITTED: 'Submitted', RESUBMITTED: 'Resubmitted', APPROVED: 'Approved', REJECTED: 'Rejected',
  RETURNED: 'Returned', REVISION_REQUESTED: 'Returned for correction', EDITED: 'Edited by the Team Lead', SENT_TO_HR: 'Sent to HR'
};
const STAGE_WORD: Record<string, string> = { TEAM_LEAD: 'Team Lead', DEPARTMENT_HEAD: 'Department Head', OPERATIONS_HEAD: 'Operations Head' };

/** The saved report, in full, from the database: who, where, what, every level's decision, and every earlier version. */
export const PreviewDialog: React.FC<{
  source: PreviousReportSource;
  id: string;
  onClose: () => void;
  onEdit: (r: PreviousReportDetail) => void;
  refreshKey?: number;
}> = ({ source, id, onClose, onEdit, refreshKey = 0 }) => {
  const [r, setR] = useState<PreviousReportDetail | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    previousReportsApi.get(source, id).then(setR, e => setError(errorMessage(e)));
  }, [source, id]);
  useEffect(load, [load, refreshKey]);
  return (
    <Dialog title={r ? `Daily report · ${dateText(r.reportDate)}` : 'Daily report'} description={r ? `${r.employeeName}${r.designation ? ` · ${r.designation}` : ''}` : undefined} onClose={onClose} wide>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!r && !error ? <Spinner label="Loading the report…" /> : null}
      {r ? (
        <div className="space-y-5" data-testid="prev-preview">
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            {([
              ['Employee', r.employeeName], ['Department', [r.department, r.team].filter(Boolean).join(' / ') || '-'], ['Designation', r.designation ?? '-'],
              ['Reporting date', dateText(r.reportDate)], ['Original submission', timeText(r.firstSubmittedAt)],
              ['Last edited', r.lastEditedAt ? timeText(r.lastEditedAt) : 'Never edited'], ['Latest submission', timeText(r.submittedAt)], ['Version', String(r.revision)]
            ] as const).map(([k, v]) => (
              <div key={k} className="flex gap-2"><dt className="w-36 shrink-0 text-slate-500">{k}</dt><dd className="font-medium text-slate-800 break-words" data-testid={`prev-field-${k.toLowerCase().replace(/\s+/g, '-')}`}>{v}</dd></div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-slate-500">Final status</span><StatusBadge status={r.finalStatus} label={FINAL_STATUS_LABEL[r.finalStatus]} testId="prev-final" /></div>
          <section aria-label="Approval status">
            <h3 className="text-sm font-bold text-slate-900 mb-2">Approval at each level</h3>
            <div className="grid gap-2 sm:grid-cols-3">{r.stages.map(s => <StageCard key={s.key} stage={s} source={source} />)}</div>
          </section>
          <section aria-label="Project and tasks">
            <h3 className="text-sm font-bold text-slate-900 mb-1">Project / assigned tasks</h3>
            {r.tasks.filter(t => t.title).length === 0 ? <p className="text-sm text-slate-500">No assigned task: the work is described below.</p> : (
              <ul className="list-disc pl-5 text-sm text-slate-800">
                {r.tasks.filter(t => t.title).map((t, i) => <li key={`${t.id ?? i}`}>{t.project ? <span className="text-slate-500">{t.project}: </span> : null}{t.title}{r.completedTasks.includes(t.title ?? '') ? <span className="text-emerald-700"> (completed)</span> : null}</li>)}
              </ul>
            )}
          </section>
          <section className="space-y-3 rounded-xl border border-slate-200 p-4" aria-label="Report">
            <TextBlock label="Work Completed" text={r.workCompleted} />
            <TextBlock label="Work Pending" text={r.pendingWork} />
            <TextBlock label="Additional Note" text={r.remarks} />
          </section>
          {r.revisions.length > 0 ? (
            <details className="rounded-xl border border-slate-200 p-3" data-testid="prev-revisions">
              <summary className="cursor-pointer text-sm font-bold text-slate-900">Earlier versions ({r.revisions.length})</summary>
              <ol className="mt-3 space-y-3">
                {r.revisions.map(v => (
                  <li key={v.revision} className="rounded-lg bg-slate-50 p-3 text-sm space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <b>Version {v.revision}</b><StatusBadge status={v.finalStatus} label={FINAL_STATUS_LABEL[v.finalStatus]} />
                      <span className="text-xs text-slate-500">submitted {timeText(v.submittedAt)} · edited {timeText(v.editedAt)}{v.editedBy ? ` by ${v.editedBy}` : ''}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">{v.stages.filter(s => s.status !== 'NOT_APPLICABLE' && s.status !== 'AWAITING_PREVIOUS').map(s => (
                      <span key={s.key} className="text-xs text-slate-600">{stageLabel(s.key, source)}: <StatusBadge status={s.status} />{s.by && s.at ? ` ${s.by}, ${timeText(s.at)}` : ''}{s.comment ? ` - "${s.comment}"` : ''}</span>
                    ))}</div>
                    <TextBlock label="Work Completed" text={v.workCompleted} />
                    {v.pendingWork ? <TextBlock label="Work Pending" text={v.pendingWork} /> : null}
                    {v.remarks ? <TextBlock label="Additional Note" text={v.remarks} /> : null}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
          {r.history.length > 0 ? (
            <details className="rounded-xl border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-bold text-slate-900">Approval history ({r.history.length})</summary>
              <ol className="mt-3 space-y-1.5 border-l border-slate-200 pl-4">
                {r.history.map((h, i) => (
                  <li key={`${h.at}-${i}`} className="text-xs text-slate-700">
                    <b>{HISTORY_LABEL[h.action] ?? h.action}</b>{h.stage && STAGE_WORD[h.stage] ? ` (${STAGE_WORD[h.stage]})` : ''} by {h.by ?? 'someone'} <span className="text-slate-400">· {timeText(h.at)} · version {h.revision}</span>
                    {h.comment ? <span className="block text-slate-600 whitespace-pre-wrap break-words">"{h.comment}"</span> : null}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
            <button type="button" className={btn.secondary} onClick={onClose}>Close</button>
            {r.canEdit ? <button type="button" className={btn.primary} onClick={() => onEdit(r)} data-testid="prev-preview-edit"><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Edit</button> : null}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
};

/** Edit a submitted report: the saved text is filled in, the report date stays, Save & Resubmit sends it for approval again. */
export const EditDialog: React.FC<{
  source: PreviousReportSource;
  report: PreviousReportDetail;
  onClose: () => void;
  onSaved: (r: PreviousReportDetail) => void;
}> = ({ source, report, onClose, onSaved }) => {
  const [values, setValues] = useState<ReportWordValues>({ workCompleted: report.workCompleted ?? '', pendingWork: report.pendingWork ?? '', remarks: report.remarks ?? '' });
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const approved = report.finalStatus === 'APPROVED' || report.stages.some(s => s.status === 'APPROVED' || s.status === 'FORWARDED');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setAttempted(true);
    const parsed = previousReportEditSchema.safeParse({ workCompleted: values.workCompleted, pendingWork: values.pendingWork || null, remarks: values.remarks || null, expectedRevision: report.revision });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the report.'); return; }
    setSaving(true);
    setError('');
    try {
      const saved = await previousReportsApi.resubmit(source, report.id, { workCompleted: parsed.data.workCompleted, pendingWork: parsed.data.pendingWork ?? null, remarks: parsed.data.remarks ?? null, expectedRevision: report.revision });
      onSaved(saved);
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };
  return (
    <Dialog title={`Edit daily report · ${dateText(report.reportDate)}`} description="The reporting date stays the same. Save & Resubmit sends the report for approval again." onClose={() => { if (!saving) onClose(); }} wide persistent>
      <form onSubmit={save} noValidate className="space-y-4" aria-label="Edit daily report" data-testid="prev-edit-form">
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Reporting date: <b>{dateText(report.reportDate)}</b> · Project / task: <b>{taskSummary(report.tasks)}</b> · Version {report.revision}
        </div>
        {approved ? (
          <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            This report was already approved. After you resubmit, the approval does not apply to the edited report: it goes back to your {source === 'AI_STUDIO' && report.kind === 'LEAD' ? 'Department Head' : 'Team Lead'} for approval. The approved version stays in the history.
          </p>
        ) : null}
        <ReportWordFields idPrefix="prev-edit" values={values} inputClassName={inputCls} showMinimum={attempted} disabled={saving} onChange={(k, v) => setValues(x => ({ ...x, [k]: v }))} />
        {error ? <div role="alert"><ErrorBanner message={error} /></div> : null}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={btn.primary} disabled={saving || (attempted && !reportWordsReady(values))} data-testid="prev-edit-save">{saving ? 'Resubmitting…' : 'Save & Resubmit'}</button>
        </div>
      </form>
    </Dialog>
  );
};

interface Filters { from: string; to: string; status: string; search: string }
const NO_FILTERS: Filters = { from: '', to: '', status: '', search: '' };
const FILTER_LABEL: Record<(typeof PREVIOUS_REPORT_STATUSES)[number], string> = {
  PENDING: 'Pending (any)', APPROVED: 'Approved', REJECTED: 'Rejected', RETURNED: 'Returned for Correction', RESUBMITTED: 'Resubmitted'
};

export const PreviousReports: React.FC<{
  source: PreviousReportSource;
  /** Changes when a report changed elsewhere (a live update): the page is read again. */
  reloadKey?: number;
  /** Called after a report was resubmitted (the other tabs and badges refresh). */
  onChanged?: () => void;
}> = ({ source, reloadKey = 0, onChanged }) => {
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [data, setData] = useState<PreviousReportPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PreviousReportDetail | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [banner, setBanner] = useState('');
  const [own, setOwn] = useState(0);

  // the search is sent once the person stops typing
  useEffect(() => {
    const t = window.setTimeout(() => { setF(x => (x.search === searchText.trim() ? x : { ...x, search: searchText.trim() })); setPage(1); }, 300);
    return () => window.clearTimeout(t);
  }, [searchText]);

  const load = useCallback(() => {
    let live = true;
    setLoading(true);
    setError('');
    previousReportsApi.list(source, { from: f.from || undefined, to: f.to || undefined, status: f.status || undefined, search: f.search || undefined, page, pageSize })
      .then(d => { if (live) setData(d); }, e => { if (live) setError(errorMessage(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [source, f, page, pageSize]);
  useEffect(load, [load, reloadKey, own]);

  const set = (patch: Partial<Filters>) => { setF(x => ({ ...x, ...patch })); setPage(1); };
  const startEdit = async (id: string) => {
    setOpening(id);
    setBanner('');
    try { setEditing(await previousReportsApi.get(source, id)); } catch (e) { setError(errorMessage(e)); } finally { setOpening(null); }
  };
  const saved = (r: PreviousReportDetail) => {
    setEditing(null);
    setPreviewId(null);
    const first = r.stages.find(s => s.status === 'PENDING' || s.status === 'RESUBMITTED');
    setBanner(`Your report of ${dateText(r.reportDate)} was updated and resubmitted${first ? `: it is waiting for ${first.by ? `${first.by} (${stageLabel(first.key, source).replace(/ (Approval|Review)$/, '')})` : `the ${stageLabel(first.key, source).replace(/ (Approval|Review)$/, '')}`}` : ''}. The earlier version is kept in its history.`);
    setOwn(k => k + 1);
    onChanged?.();
  };

  const items = data?.items ?? [];
  const columns = stageColumns(items, source);
  const filtered = !!(f.from || f.to || f.status || f.search);

  return (
    <Card className="overflow-hidden">
      <div className="p-4 border-b border-slate-100 space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Previous Reports</h2>
          <p className="text-xs text-slate-500">Every daily report you submitted, latest first, with its approval at each level. Preview any report; edit it to resubmit it for approval.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="relative min-w-[12rem] flex-1">
            <span className="sr-only">Search your reports</span>
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input type="search" className={`${inputCls} pl-8`} placeholder="Search work, notes or tasks" value={searchText} maxLength={100} onChange={e => setSearchText(e.target.value)} data-testid="prev-search" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">From
            <input type="date" className={selectCls} value={f.from} max={f.to || undefined} onChange={e => set({ from: e.target.value })} data-testid="prev-from" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">To
            <input type="date" className={selectCls} value={f.to} min={f.from || undefined} onChange={e => set({ to: e.target.value })} data-testid="prev-to" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">Approval status
            <select className={selectCls} value={f.status} onChange={e => set({ status: e.target.value })} data-testid="prev-status">
              <option value="">All statuses</option>
              {PREVIOUS_REPORT_STATUSES.map(s => <option key={s} value={s}>{FILTER_LABEL[s]}</option>)}
            </select>
          </label>
          {filtered ? <button type="button" className={btn.secondary} onClick={() => { setSearchText(''); setF(NO_FILTERS); setPage(1); }}>Clear filters</button> : null}
        </div>
      </div>
      {banner ? <div role="status" className="mx-4 mt-3 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="prev-banner">{banner}</div> : null}
      {error ? <div className="p-4"><ErrorBanner message={error} onRetry={load} /></div> : null}
      {!data && loading ? <Spinner label="Loading your reports…" /> : null}
      {data && items.length === 0 && !error ? (
        <p className="py-12 px-6 text-center text-sm text-slate-500" data-testid="prev-empty">{filtered ? 'No reports match these filters.' : 'You have not submitted a daily report yet.'}</p>
      ) : null}
      {items.length > 0 ? (
        <>
          {/* wide screens: the table */}
          <div className="hidden xl:block overflow-x-auto" data-testid="prev-table">
            <table className="w-full table-fixed text-xs">
              <thead className="border-b border-slate-100 bg-slate-50/60 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-[6.5rem] px-2 py-2">Report date</th><th className="px-2 py-2">Project / task</th><th className="px-2 py-2">Work completed</th>
                  <th className="w-[6.5rem] px-2 py-2">Submitted</th>
                  {columns.map(k => <th key={k} className="w-[7.5rem] px-2 py-2">{stageLabel(k, source)}</th>)}
                  <th className="w-[7rem] px-2 py-2">Final status</th><th className="w-[6.5rem] px-2 py-2">Last updated</th><th className="w-[6rem] px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map(r => (
                  <tr key={r.id} data-testid="prev-row" data-id={r.id} className="align-top">
                    <td className="px-2 py-2.5 font-semibold text-slate-900">{dateText(r.reportDate)}{r.revision > 1 ? <div className="text-[11px] font-normal text-slate-500">version {r.revision}</div> : null}</td>
                    <td className="px-2 py-2.5 text-slate-700"><span className="line-clamp-3 break-words">{taskSummary(r.tasks)}</span></td>
                    <td className="px-2 py-2.5 text-slate-700"><span className="line-clamp-3 break-words">{r.workCompletedPreview || '-'}</span></td>
                    <td className="px-2 py-2.5 text-slate-600">{timeText(r.firstSubmittedAt)}{r.lastEditedAt ? <div className="text-slate-400">resubmitted {timeText(r.submittedAt)}</div> : null}</td>
                    {columns.map(k => { const s = stageOf(r, k); return <td key={k} className="px-2 py-2.5">{s ? <StatusBadge status={s.status} testId={`prev-cell-${k}`} wrap /> : null}</td>; })}
                    <td className="px-2 py-2.5"><StatusBadge status={r.finalStatus} label={FINAL_STATUS_LABEL[r.finalStatus]} testId="prev-cell-final" wrap /></td>
                    <td className="px-2 py-2.5 text-slate-600">{timeText(r.updatedAt)}</td>
                    <td className="px-2 py-2.5">
                      <div className="flex flex-col gap-1.5">
                        <button type="button" className={btn.secondary} onClick={() => setPreviewId(r.id)} aria-label={`Preview the report of ${dateText(r.reportDate)}`}><Eye className="w-3.5 h-3.5" aria-hidden="true" /> Preview</button>
                        {r.canEdit ? <button type="button" className={btn.primary} onClick={() => void startEdit(r.id)} disabled={opening === r.id} aria-label={`Edit the report of ${dateText(r.reportDate)}`}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Edit</button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* phones and tablets: one card per report */}
          <ul className="xl:hidden divide-y divide-slate-100" data-testid="prev-cards">
            {items.map(r => (
              <li key={r.id} className="p-4 space-y-2" data-testid="prev-card" data-id={r.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">{dateText(r.reportDate)}{r.revision > 1 ? <span className="ml-1 text-xs font-normal text-slate-500">version {r.revision}</span> : null}</p>
                    <p className="text-xs text-slate-500">{taskSummary(r.tasks)}</p>
                  </div>
                  <StatusBadge status={r.finalStatus} label={FINAL_STATUS_LABEL[r.finalStatus]} />
                </div>
                {r.workCompletedPreview ? <p className="text-sm text-slate-700 line-clamp-2 break-words">{r.workCompletedPreview}</p> : null}
                <dl className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
                  {columns.map(k => { const s = stageOf(r, k); return s ? <div key={k} className="flex items-center justify-between gap-2"><dt className="text-slate-500">{stageLabel(k, source)}</dt><dd><StatusBadge status={s.status} /></dd></div> : null; })}
                  <div className="flex items-center justify-between gap-2"><dt className="text-slate-500">Submitted</dt><dd className="text-slate-700">{timeText(r.firstSubmittedAt)}</dd></div>
                  <div className="flex items-center justify-between gap-2"><dt className="text-slate-500">Last updated</dt><dd className="text-slate-700">{timeText(r.updatedAt)}</dd></div>
                </dl>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button type="button" className={btn.secondary} onClick={() => setPreviewId(r.id)}><Eye className="w-3.5 h-3.5" aria-hidden="true" /> Preview</button>
                  {r.canEdit ? <button type="button" className={btn.primary} onClick={() => void startEdit(r.id)} disabled={opening === r.id}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Edit</button> : <span />}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {data && data.total > 0 ? (
        <div className="p-4 border-t border-slate-100">
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} noun="reports" onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} sizes={[10, 20, 50]} />
        </div>
      ) : null}
      {previewId && !editing ? <PreviewDialog source={source} id={previewId} refreshKey={reloadKey + own} onClose={() => setPreviewId(null)} onEdit={r => setEditing(r)} /> : null}
      {editing ? <EditDialog source={source} report={editing} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </Card>
  );
};
