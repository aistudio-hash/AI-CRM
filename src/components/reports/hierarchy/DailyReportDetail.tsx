import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardList, Eye } from 'lucide-react';
import type { DailyReportView } from '../../../../shared/contracts';
import { ApiError } from '../../../lib/api/client';
import { workReportsApi } from '../../../lib/api/workReports';
import { btn, Dialog, ErrorBanner, Spinner } from '../../team-member/pipeline/shared';
import { ReportContentView } from '../ReportContentView';
import { dateLabel, timeLabel } from '../reportUi';
import { ReviewChip, SubmittedPill } from './dailyReportUi';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const LEVEL_LABEL: Record<string, string> = { MEMBER: 'Team Member', TEAM_LEAD: 'Team Lead', DEPARTMENT_HEAD: 'Department Head' };
const TASK_STATUS: Record<string, string> = { COMPLETED: 'Completed', IN_PROGRESS: 'In progress', NOT_COMPLETED: 'Not completed', ASSIGNED: 'Assigned', PENDING: 'Pending' };

const Info: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="min-w-0">
    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
    <dd className="text-sm text-slate-800 break-words">{value || '-'}</dd>
  </div>
);

/** One of the three fields, in full (never truncated in this view). */
const Section: React.FC<{ title: string; limit: number; text: string | null | undefined; testId: string }> = ({ title, limit, text, testId }) => (
  <section className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4" aria-label={title} data-testid={testId}>
    <h3 className="flex items-baseline justify-between gap-2 text-xs font-bold uppercase tracking-wide text-indigo-700">
      {title}<span className="text-[10px] font-medium normal-case tracking-normal text-slate-400">up to {limit} words</span>
    </h3>
    {text && text.trim()
      ? <p className="mt-1.5 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap break-words">{text}</p>
      : <p className="mt-1.5 text-sm text-slate-400 italic">Nothing written.</p>}
  </section>
);

/**
 * (20270401000100) One daily report in full, for every higher authority of the author's hierarchy (and the author): the employee, the three
 * fields untruncated, the linked tasks, the review status (information only) and the employee's previous reports. Opening it changes nothing.
 * `onReview` opens the existing review dialog when the database says the viewer may review this report (optional; never needed to read it).
 */
export const DailyReportDetail: React.FC<{ id: string; onClose: () => void; onReview?: (id: string) => void; refreshKey?: number }> = ({ id: firstId, onClose, onReview, refreshKey = 0 }) => {
  const [id, setId] = useState(firstId);
  const [report, setReport] = useState<DailyReportView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    setReport(null);
    workReportsApi.view(id).then(setReport, e => setError(errText(e)));
  }, [id]);
  useEffect(load, [load, refreshKey]);
  useEffect(() => setId(firstId), [firstId]);

  const c = (report?.content ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');
  // an older long-form report (before the three fields) is still shown, in its own format
  const older = report && !str('workCompleted') && Object.keys(c).some(k => !['assignedTasks', 'completedTasks', 'pendingWork', 'remarks', 'workCompleted'].includes(k));

  return (
    <Dialog title={report ? `${report.employee.name} - Daily Report` : 'Daily Report'} description={report ? dateLabel(report.reportDate) : undefined} onClose={onClose} wide>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!report && !error ? <Spinner label="Loading the report..." /> : null}
      {report ? (
        <div className="space-y-4" data-testid="daily-report-detail">
          <div className="flex flex-wrap items-center gap-2">
            <SubmittedPill submitted />
            <ReviewChip reviewed={report.reviewed} by={report.reviewedBy} />
            {report.editCount > 0 ? <span className="text-[11px] text-slate-500">Edited {report.editCount} time{report.editCount === 1 ? '' : 's'}</span> : null}
          </div>

          <section aria-label="Employee information" className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4">
            <dl className="grid gap-x-4 gap-y-3 grid-cols-2 sm:grid-cols-3" data-testid="daily-report-employee">
              <Info label="Employee" value={<b>{report.employee.name}</b>} />
              <Info label="Designation" value={report.employee.designation ?? LEVEL_LABEL[report.employee.level]} />
              <Info label="Role" value={LEVEL_LABEL[report.employee.level] ?? report.employee.level} />
              <Info label="Department" value={report.employee.department} />
              <Info label="Team" value={report.employee.team ?? (report.employee.level === 'DEPARTMENT_HEAD' ? 'Whole department' : 'No team')} />
              <Info label="Reporting authority" value={report.employee.reportingAuthority} />
              <Info label="Report date" value={dateLabel(report.reportDate)} />
              <Info label="Submitted" value={timeLabel(report.firstSubmittedAt ?? report.submittedAt)} />
              <Info label="Last updated" value={report.lastEditedAt ? timeLabel(report.lastEditedAt) : 'Not edited'} />
            </dl>
          </section>

          <Section title="Work Completed" limit={150} text={str('workCompleted')} testId="detail-work-completed" />
          <div className="grid gap-4 md:grid-cols-2">
            <Section title="Work Pending" limit={100} text={str('pendingWork')} testId="detail-work-pending" />
            <Section title="Additional Note" limit={50} text={str('remarks')} testId="detail-additional-note" />
          </div>
          {older ? (
            <section aria-label="Earlier report format" className="rounded-xl border border-slate-200 p-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">Report (earlier format)</h3>
              <ReportContentView kind={report.kind} content={report.content} />
            </section>
          ) : null}

          <section aria-label="Assigned tasks" className="rounded-xl border border-slate-200 p-3 sm:p-4" data-testid="detail-tasks">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600"><ClipboardList className="w-3.5 h-3.5" aria-hidden="true" /> Assigned tasks</h3>
            {report.tasks.length === 0 ? (
              <p className="mt-1.5 text-sm text-slate-500">No assigned tasks linked to this report.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {report.tasks.map(t => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                    <span className="min-w-0 break-words text-slate-800">
                      {t.completedInReport ? <CheckCircle2 className="inline w-3.5 h-3.5 mr-1 text-emerald-600" aria-label="Reported completed" /> : null}{t.title}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {TASK_STATUS[t.status] ?? t.status}{typeof t.progress === 'number' ? ` - ${t.progress}%` : ''}{t.dueDate ? ` - due ${dateLabel(t.dueDate)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Previous daily reports" data-testid="detail-previous">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">Previous daily reports</h3>
            {report.previous.length === 0 ? <p className="text-sm text-slate-500">No earlier reports.</p> : (
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {report.previous.map(p => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setId(p.id)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:border-indigo-300 hover:bg-indigo-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                      <span className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">{dateLabel(p.reportDate)}<ReviewChip reviewed={p.reviewed} compact /></span>
                      <span className="block text-[11px] text-slate-500 truncate">{p.preview || 'Open the report'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {report.visibleTo.length ? (
            <p className="flex items-start gap-1.5 text-[11px] text-slate-500"><Eye className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
              Visible to {report.visibleTo.join(', ')} since it was submitted. Reviewing is optional and never needed to see a report.</p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
            {id !== firstId ? <button type="button" className={btn.secondary} onClick={() => setId(firstId)}>Back to the first report</button> : null}
            {report.canReview && onReview ? <button type="button" className={btn.secondary} onClick={() => onReview(report.id)} data-testid="detail-review">Review (optional)</button> : null}
            <button type="button" className={btn.primary} onClick={onClose}>Close</button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
};
