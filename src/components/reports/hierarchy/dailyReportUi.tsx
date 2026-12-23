import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronUp, ClipboardList, FileText } from 'lucide-react';
import type { DailyReportPerson, DailyReportView, DemoMeeting } from '../../../../shared/contracts';
import { ApiError } from '../../../lib/api/client';
import { demoNotesApi } from '../../../lib/api/demoNotes';
import { workReportsApi } from '../../../lib/api/workReports';
import { btn, ErrorBanner, Spinner } from '../../team-member/pipeline/shared';
import { DemoMeetingSummaries } from '../DemoMeetingSummaries';
import { ReportContentView } from '../ReportContentView';
import { dateLabel, timeLabel } from '../reportUi';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
export const LEVEL_LABEL: Record<string, string> = { DEPARTMENT_HEAD: 'Department Head', TEAM_LEAD: 'Team Lead', MEMBER: 'Team Member' };
const TASK_STATUS: Record<string, string> = { COMPLETED: 'Completed', IN_PROGRESS: 'In progress', NOT_COMPLETED: 'Not completed', ASSIGNED: 'Assigned', PENDING: 'Pending' };

/** The primary status of a daily report: Submitted or Not Submitted (never an approval stage). */
export type SubmissionState = 'SUBMITTED' | 'NOT_SUBMITTED' | 'NOT_DUE';
export const SubmissionPill: React.FC<{ state: SubmissionState }> = ({ state }) => (
  <span data-testid="submission-status" className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 whitespace-nowrap ${
    state === 'SUBMITTED' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : state === 'NOT_SUBMITTED' ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-slate-50 text-slate-500 ring-slate-200'}`}>
    {state === 'SUBMITTED' ? 'Submitted' : state === 'NOT_SUBMITTED' ? 'Not Submitted' : 'No report due'}
  </span>
);

/** Reviewed / Not reviewed: information only, it never limits who can read the report. */
export const ReviewChip: React.FC<{ reviewed: boolean; by?: string | null }> = ({ reviewed, by }) => (
  <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${reviewed ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-500'}`}
    title="Review status is for information only">
    {reviewed ? (by ? `Reviewed by ${by}` : 'Reviewed') : 'Not reviewed'}
  </span>
);

/** A person's state for the selected date: Submitted, Not Submitted, or no report due (leave, holiday, joined later). */
export const personState = (p: DailyReportPerson): SubmissionState => (p.submitted > 0 ? 'SUBMITTED' : p.expected > 0 ? 'NOT_SUBMITTED' : 'NOT_DUE');

const Info: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="min-w-0">
    <dt className="text-[11px] font-semibold text-slate-500">{label}</dt>
    <dd className="text-sm text-slate-800 break-words">{value || '-'}</dd>
  </div>
);

/** One of the three fields, in full (never truncated). */
const Field: React.FC<{ title: string; limit: number; text: string; testId: string }> = ({ title, limit, text, testId }) => (
  <section className="rounded-lg border border-slate-200 bg-white p-3" aria-label={title} data-testid={testId}>
    <h4 className="flex items-baseline justify-between gap-2 text-xs font-bold text-slate-800">
      {title}<span className="text-[10px] font-medium text-slate-400">max {limit} words</span>
    </h4>
    {text.trim()
      ? <p className="mt-1 text-sm leading-relaxed text-slate-700 whitespace-pre-wrap break-words">{text}</p>
      : <p className="mt-1 text-sm italic text-slate-400">Nothing written.</p>}
  </section>
);

/**
 * The expanded report box, inside the page (no redirect): employee details, Work Completed, Work Pending and Additional Note in full, and the
 * assigned tasks when the report links any. A report without tasks opens the same way. Reading it changes nothing (daily_report_view).
 */
export const ReportBox: React.FC<{ reportId: string; onClose: () => void; onReview?: (id: string) => void; refreshKey?: number }> = ({ reportId, onClose, onReview, refreshKey = 0 }) => {
  const [report, setReport] = useState<DailyReportView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    let live = true;
    setError('');
    workReportsApi.view(reportId).then(r => { if (live) setReport(r); }, e => { if (live) setError(errText(e)); });
    return () => { live = false; };
  }, [reportId]);
  useEffect(load, [load, refreshKey]);
  // (20270607000200) a Business Associate's demo meetings of the day; none for anybody else. The report is complete without them
  const [demos, setDemos] = useState<DemoMeeting[]>([]);
  useEffect(() => {
    let live = true;
    setDemos([]);
    demoNotesApi.forReport(reportId).then(r => { if (live) setDemos(r); }, () => undefined);
    return () => { live = false; };
  }, [reportId, refreshKey]);

  const c = (report?.content ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');
  // an older long-form report (before the three fields) is still shown, in its own format
  const older = report && !str('workCompleted') && Object.keys(c).some(k => !['assignedTasks', 'completedTasks', 'pendingWork', 'remarks', 'workCompleted'].includes(k));

  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-3 py-3 sm:px-4 rounded-b-xl" data-testid="daily-report-detail" role="region" aria-label={report ? `${report.employee.name}'s daily report` : 'Daily report'}>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!report && !error ? <Spinner label="Loading the report..." /> : null}
      {report ? (
        <div className="space-y-3">
          <dl className="grid gap-x-4 gap-y-2 grid-cols-2 md:grid-cols-3" data-testid="daily-report-employee">
            <Info label="Employee" value={<b>{report.employee.name}</b>} />
            <Info label="Designation" value={report.employee.designation ?? LEVEL_LABEL[report.employee.level]} />
            <Info label="Department" value={report.employee.department} />
            <Info label="Team" value={report.employee.team ?? (report.employee.level === 'DEPARTMENT_HEAD' ? 'Whole department' : 'No team')} />
            <Info label="Report date" value={dateLabel(report.reportDate)} />
            <Info label="Submission time" value={timeLabel(report.firstSubmittedAt ?? report.submittedAt)} />
          </dl>
          <Field title="Work Completed" limit={150} text={str('workCompleted')} testId="detail-work-completed" />
          <div className="grid gap-3 md:grid-cols-2">
            <Field title="Work Pending" limit={100} text={str('pendingWork')} testId="detail-work-pending" />
            <Field title="Additional Note" limit={50} text={str('remarks')} testId="detail-additional-note" />
          </div>
          {demos.length ? (
            <section aria-label="Demo meeting summaries">
              <h4 className="mb-1.5 text-xs font-bold text-slate-800">Demo meeting summaries ({demos.length})</h4>
              <DemoMeetingSummaries items={demos} />
            </section>
          ) : null}
          {older ? (
            <section aria-label="Earlier report format" className="rounded-lg border border-slate-200 bg-white p-3">
              <h4 className="text-xs font-bold text-slate-800 mb-2">Report (earlier format)</h4>
              <ReportContentView kind={report.kind} content={report.content} />
            </section>
          ) : null}
          {report.tasks.length ? (
            <section aria-label="Assigned tasks" className="rounded-lg border border-slate-200 bg-white p-3" data-testid="detail-tasks">
              <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-800"><ClipboardList className="w-3.5 h-3.5" aria-hidden="true" /> Assigned Tasks</h4>
              <ul className="mt-1.5 divide-y divide-slate-100">
                {report.tasks.map(t => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                    <span className="min-w-0 break-words text-slate-800">
                      {t.completedInReport ? <CheckCircle2 className="inline w-3.5 h-3.5 mr-1 text-emerald-600" aria-label="Reported completed" /> : null}{t.title}
                    </span>
                    <span className="text-[11px] text-slate-500">{TASK_STATUS[t.status] ?? t.status}{typeof t.progress === 'number' ? ` - ${t.progress}%` : ''}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : <p className="text-xs text-slate-500" data-testid="detail-no-tasks">Submitted without assigned tasks.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ReviewChip reviewed={report.reviewed} by={report.reviewedBy} />
            <span className="flex gap-2">
              {report.canReview && onReview ? <button type="button" className={btn.secondary} onClick={() => onReview(report.id)} data-testid="detail-review">Review (optional)</button> : null}
              <button type="button" className={btn.secondary} onClick={onClose} data-testid="close-report"><ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> Close Report</button>
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
};

/**
 * One employee's card: name, designation, department, team, Submitted / Not Submitted, submission time and View Report. View Report opens the
 * full report inside the card (the card then takes the whole row); every card opens and closes on its own.
 */
export const ReportCard: React.FC<{ person: DailyReportPerson; showDepartment?: boolean; onReview?: (id: string) => void; refreshKey?: number }> = ({ person: p, showDepartment, onReview, refreshKey }) => {
  const [open, setOpen] = useState(false);
  const report = p.reports[0];
  const state = personState(p);
  const designation = p.designation ?? LEVEL_LABEL[p.level];
  return (
    <li className={`rounded-xl border bg-white ${open ? 'sm:col-span-2 xl:col-span-3 border-indigo-200 shadow-sm' : state === 'NOT_SUBMITTED' ? 'border-rose-200' : 'border-slate-200'}`}
      data-testid="daily-report-person" data-person={p.id} data-status={state === 'SUBMITTED' ? 'SUBMITTED' : 'PENDING'}>
      <div className={`flex flex-col gap-2 px-3 py-2.5 ${open ? '' : 'h-full'}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 break-words">{p.name}</p>
            <p className="text-[11px] text-slate-500 break-words">{designation}</p>
          </div>
          <SubmissionPill state={state} />
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
          {showDepartment ? <div className="min-w-0"><dt className="inline">Department: </dt><dd className="inline font-semibold text-slate-800">{p.department}</dd></div> : null}
          {p.level !== 'DEPARTMENT_HEAD' ? <div className="min-w-0"><dt className="inline">Team: </dt><dd className="inline font-semibold text-slate-800">{p.team ?? 'No team'}</dd></div> : null}
          <div className="min-w-0 col-span-2"><dt className="inline">Submission time: </dt><dd className="inline font-semibold text-slate-800">{report?.firstSubmittedAt ? timeLabel(report.firstSubmittedAt) : '-'}</dd></div>
        </dl>
        <div className="mt-auto flex justify-end">
          {report ? (
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={open ? `Close ${p.name}'s daily report` : `View ${p.name}'s daily report`}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
              {open ? <><ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> Close Report</> : <><FileText className="w-3.5 h-3.5" aria-hidden="true" /> View Report</>}
            </button>
          ) : <span className="py-1 text-[11px] text-slate-400">{state === 'NOT_DUE' ? 'Leave, holiday or not yet joined' : 'No report for this date'}</span>}
        </div>
      </div>
      {open && report ? <ReportBox reportId={report.id} onClose={() => setOpen(false)} onReview={onReview} refreshKey={refreshKey} /> : null}
    </li>
  );
};

/** A designation section: its heading with the count, then the cards. */
export const ReportSection: React.FC<{ title: string; people: DailyReportPerson[]; empty: string; showDepartment?: boolean; onReview?: (id: string) => void; refreshKey?: number; testId: string }> = ({ title, people, empty, showDepartment, onReview, refreshKey, testId }) => {
  const submitted = people.filter(p => p.submitted > 0).length;
  return (
    <section aria-label={title} className="space-y-2" data-testid={testId}>
      <h3 className="flex flex-wrap items-baseline gap-2 border-b border-slate-200 pb-1.5 text-sm font-bold text-slate-900">
        {title}
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600" data-testid="section-count">{people.length}</span>
        {people.length ? <span className="text-[11px] font-normal text-slate-500">{submitted} submitted</span> : null}
      </h3>
      {people.length === 0 ? <p className="py-1 text-sm text-slate-500">{empty}</p> : (
        <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {people.map(p => <ReportCard key={p.id} person={p} showDepartment={showDepartment} onReview={onReview} refreshKey={refreshKey} />)}
        </ul>
      )}
    </section>
  );
};
